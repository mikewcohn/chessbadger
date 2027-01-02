import { eligibility } from '../../src/lib/gameAnalysis.ts'
import { importLimits } from '../../src/lib/mistakeLibrary.ts'
import { parseReviewGame } from '../../src/lib/mistakePgn.ts'
import { START_POSITION } from '../../src/lib/pgn.ts'
import { gameIdentity, LibraryError, planChesscomGame } from './mistakeImport.ts'
import type { D1Statement, PracticeEnv } from './practice.ts'

type Database = PracticeEnv['DB']
type Connection = {
  username: string
  months: string
  archive_offset: number
  newest_month: string
  last_synced: number | null
  error: string
}
const origin = 'https://api.chess.com'
const batchSize = 8
const maxResponseBytes = 12 * 1024 * 1024
const gameLink = /^https:\/\/(?:www\.)?chess\.com\/game\/(live|daily)\/([0-9]+)\/?$/i
const monthSuffix = /^(\d{4})\/(0[1-9]|1[0-2])$/
const finished = new Set(['1-0', '0-1', '1/2-1/2'])
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const normalize = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase() : ''

async function chesscomJson(path: string) {
  const response = await fetch(origin + path, {
    redirect: 'manual',
    headers: { 'user-agent': 'ChessBadger (https://chessbadger.com)', accept: 'application/json' },
    signal: AbortSignal.timeout(12_000),
  })
  if (response.status === 404) throw new LibraryError('Chess.com could not find this username or archive.')
  if (response.status === 429) throw new LibraryError('Chess.com asked us to wait. Import will retry automatically.')
  if (!response.ok || !response.body) throw new Error(`Chess.com archive returned HTTP ${response.status}`)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let content = ''
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxResponseBytes) {
        await reader.cancel()
        throw new LibraryError('This Chess.com archive is too large to import automatically.')
      }
      content += decoder.decode(value, { stream: true })
    }
  } finally {
    reader.releaseLock()
  }
  return record(JSON.parse(content + decoder.decode()))
}

const gamesPath = (username: string) => '/pub/player/' + username + '/games/'
async function archives(username: string, newestMonth: string) {
  const path = gamesPath(username)
  const { archives } = await chesscomJson(path + 'archives')
  if (!Array.isArray(archives)) throw new Error('Invalid Chess.com archive index')
  const months = [...new Set(archives.flatMap(value => {
    const prefix = origin + path
    if (typeof value !== 'string' || !value.toLowerCase().startsWith(prefix)) return []
    const month = value.slice(prefix.length)
    return monthSuffix.test(month) ? [month] : []
  }))].sort().reverse()
  // Rescan the two most recent archives to pick up late results near month boundaries.
  return months.filter((month, index) => !newestMonth || month >= newestMonth || index < 2)
}

async function eligibleGame(value: unknown, username: string) {
  const row = record(value)
  if (row.rated !== true || row.rules !== 'chess' || typeof row.end_time !== 'number' ||
    !Number.isSafeInteger(row.end_time) || row.end_time <= 0 ||
    (row.initial_setup && row.initial_setup !== START_POSITION) ||
    typeof row.pgn !== 'string' || new TextEncoder().encode(row.pgn).length > importLimits.gameBytes) return null
  const white = record(row.white)
  const black = record(row.black)
  if ([row, white, black].some(item => item.bot === true || item.is_bot === true ||
    /^(bot|computer|engine|program)$/i.test(normalize(item.type)))) return null
  const isWhite = normalize(white.username) === username
  const isBlack = normalize(black.username) === username
  if (isWhite === isBlack || !normalize(white.username) || !normalize(black.username)) return null
  const link = typeof row.url === 'string' && row.url.match(gameLink)
  if (!link) return null
  const side = isWhite ? 'w' : 'b'
  let game
  try {
    game = parseReviewGame(row.pgn, 0)
  } catch {
    return null
  }
  if (!finished.has(game.metadata.result) || normalize(game.metadata.white) !== normalize(white.username) ||
    normalize(game.metadata.black) !== normalize(black.username) || (game.side && game.side !== side) ||
    eligibility(game, side, '', '')) return null
  const alias = (await gameIdentity(game)).source
  game.metadata = { ...game.metadata, site: 'Chess.com', sourceId: link[2],
    link: 'https://www.chess.com/game/' + link[1].toLowerCase() + '/' + link[2] }
  return { game, side, alias } as const
}

async function status(db: Database, owner: string) {
  const row = await db.prepare(`
    SELECT username, months, last_synced, error FROM chesscom_connections WHERE player_id=?
  `).bind(owner).first<Connection>()
  return { username: row?.username ?? '', lastSynced: row?.last_synced ?? null,
    importing: !!row && (row.last_synced === null || row.months !== '[]'), error: row?.error ?? '' }
}

export async function chesscomAction(db: Database, owner: string, input: Record<string, unknown>) {
  if (input.op === 'status') return status(db, owner)
  if (input.op === 'disconnect') {
    await db.prepare('DELETE FROM chesscom_connections WHERE player_id=?').bind(owner).run()
    return status(db, owner)
  }
  if (input.op !== 'connect') throw new LibraryError('Unknown Chess.com action.')
  const username = normalize(input.username)
  if (!/^[a-z0-9][a-z0-9_-]{1,24}$/.test(username)) throw new LibraryError('Enter a valid Chess.com username.')
  await db.prepare(`
    INSERT INTO chesscom_connections(player_id,username) VALUES(?,?)
    ON CONFLICT(player_id) DO UPDATE SET username=excluded.username,months='[]',archive_offset=0,
      newest_month='',last_synced=NULL,error='',lease=NULL
    WHERE username<>excluded.username
  `).bind(owner, username).run()
  return status(db, owner)
}

export async function syncChesscom(db: Database, owner: string) {
  const lease = crypto.randomUUID()
  const row = await db.prepare(`
    UPDATE chesscom_connections SET lease=?,next_sync=unixepoch()+45
    WHERE player_id=? AND next_sync<=unixepoch()
    RETURNING username,months,archive_offset,newest_month
  `).bind(lease, owner).first<Connection>()
  if (!row) return
  try {
    const queued = JSON.parse(row.months) as string[]
    const months = queued.length ? queued : await archives(row.username, row.newest_month)
    const newest = queued.length ? row.newest_month : months[0] ?? row.newest_month
    const statements: D1Statement[] = []
    let offset = row.archive_offset
    if (months.length) {
      const { games } = await chesscomJson(gamesPath(row.username) + months[0])
      if (!Array.isArray(games)) throw new Error('Invalid Chess.com game archive')
      // Work through the archive in the API's end-time order using bounded batches.
      const batch = games.slice(offset, offset + batchSize)
      for (const value of batch) {
        const next = await eligibleGame(value, row.username)
        if (!next) continue
        const insert = await planChesscomGame(db, owner, lease, next.game, next.side, next.alias)
        if (insert) statements.push(insert)
      }
      offset += batch.length
      if (offset >= games.length) {
        months.shift()
        offset = 0
      }
    }
    statements.push(db.prepare(`
      UPDATE chesscom_connections SET months=?,archive_offset=?,newest_month=?,lease=NULL,error='',
        last_synced=CASE WHEN ? THEN last_synced ELSE unixepoch() END,
        next_sync=unixepoch()+CASE WHEN ? THEN 5 ELSE 1800 END
      WHERE player_id=? AND lease=?
    `).bind(JSON.stringify(months), offset, newest, Number(!!months.length), Number(!!months.length), owner, lease))
    await db.batch(statements)
  } catch (error) {
    console.warn('Chess.com archive sync failed:', error instanceof Error ? error.message : 'Unknown error')
    await db.prepare(`
      UPDATE chesscom_connections SET lease=NULL,next_sync=unixepoch()+900,error=?
      WHERE player_id=? AND lease=?
    `).bind(error instanceof LibraryError ? error.message : 'Chess.com import is temporarily unavailable. It will retry automatically.',
      owner, lease).run()
  }
}
