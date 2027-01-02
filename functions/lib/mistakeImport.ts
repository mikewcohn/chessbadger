import type { D1Statement, PracticeEnv } from './practice.ts'
import {
  importLimits, isColor, isLabel, mistakeTypes, thinkingErrors,
  type Choice, type Color, type GameChoice, type ImportFile, type Question, type ReviewGame,
} from '../../src/lib/mistakeLibrary.ts'
import { legalLine, legalUci, manualQuestion, parseReviewGame, positionKey, splitReviewPgn } from '../../src/lib/mistakePgn.ts'

export class LibraryError extends Error {}

type Database = PracticeEnv['DB']
type GameRow = {
  id: string; identity: string; fingerprint: string; standalone: number; side: Color; source_key: string | null
  chesscom_alias: string | null; chesscom_import: number; context_key: string | null; link: string | null
  pgn: string; ply: number | null; fen: string | null
}
type SavedPosition = {
  id: string; game_id: string; ply: number; fen: string; played: string | null; answers_json: string
  mistake_type: string; thinking_error: string; notes: string; revision: number
}

const key = async (value: unknown) => {
  const data = new TextEncoder().encode(JSON.stringify(value))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}
const normalize = (value: string) => value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()
const known = (value: string) => Boolean(value.trim() && value.trim() !== '?')

function chesscomLinkId(link: string) {
  try {
    const url = new URL(link)
    if (!['https:', 'http:'].includes(url.protocol) || !['www.chess.com', 'chess.com'].includes(url.hostname)) return ''
    return url.pathname.match(/^\/(?:analysis\/)?game\/(?:(?:live|daily)\/)?(\d+)(?:\/review)?\/?$/i)?.[1]
      ?? url.pathname.match(/^\/live\/game\/(\d+)\/?$/i)?.[1] ?? ''
  } catch {
    return ''
  }
}

export const gameIdentity = async (game: ReviewGame) => {
  const { metadata: m, standalone, positions } = game
  let host = normalize(m.site)
  let link = m.link.trim()
  try {
    const url = new URL(link)
    if (url.protocol === 'https:' || url.protocol === 'http:') {
      host = url.hostname.toLowerCase().replace(/^www\./, '')
      link = host + url.pathname.replace(/\/$/, '') + url.search
    }
  } catch { /* A non-URL source label can still accompany a GameId. */ }
  host = host.replace(/^www\./, '')
  const pathId = link.match(/\/(?:game\/(?:live|daily)|live\/game)\/([0-9]+)$/)?.[1]
  const chesscomId = chesscomLinkId(m.link)
  const identifier = chesscomId || (known(m.sourceId) ? m.sourceId.trim() : pathId || (known(link) ? link : ''))
  const source = identifier && (known(host) || pathId || known(link)) ? await key([host, identifier]) : null
  const context = m.date && known(m.white) && known(m.black)
    ? await key([normalize(m.white), normalize(m.black), m.date])
    : null
  const fingerprint = await key([
    normalize(m.event), normalize(m.round), normalize(m.site), normalize(m.white), normalize(m.black),
    m.date, m.result, game.startFen, positions.map((pos) => pos.played),
    standalone ? game.questions[0]?.answers.find((answer) => answer.points > 0)?.uci : null,
  ])
  const fragment = positions[0]
  const sourceId = known(m.sourceId) ? m.sourceId.trim() : null
  const provisionalSource = sourceId && !source ? await key(['unknown-site', sourceId]) : null
  const identity = standalone
    ? 'position:' + await key([source || provisionalSource || context || fingerprint, fragment.ply, positionKey(fragment.fen)])
    : source ? 'source:' + source : 'game:' + fingerprint
  return { source, sourceId, context, fingerprint, identity, chesscom: host === 'chess.com', chesscomId }
}

const compatible = (other: GameRow, position: { ply: number; fen: string }) =>
  parseReviewGame(other.pgn, 0).positions.some((move) => move.ply === position.ply
    && positionKey(move.fen) === positionKey(position.fen))

const sameMainLine = (saved: ReviewGame, incoming: ReviewGame) =>
  saved.startFen === incoming.startFen && saved.positions.length === incoming.positions.length &&
  saved.positions.every((position, index) => position.played === incoming.positions[index].played)

const sameResult = (saved: ReviewGame, incoming: ReviewGame) =>
  new Set([saved.metadata.result, incoming.metadata.result].filter(result => known(result) && result !== '*')).size <= 1

function sameChesscomGame(saved: ReviewGame, incoming: ReviewGame, savedLink: string | null) {
  // The archive's canonical link is stored separately from the PGN's UUID link.
  const first = chesscomLinkId(savedLink ?? saved.metadata.link)
  const second = chesscomLinkId(incoming.metadata.link)
  // A ChessBase GameId alone can be local. Two public game links identify separate games.
  if (first && second && first !== second) return false
  return sameResult(saved, incoming) && sameMainLine(saved, incoming)
}

const chesscomPath = (id: string) => id ? '/' + id : null
const hasChesscomId = (id: string, link: string | null) => !!id && chesscomLinkId(link ?? '') === id

const resolveGame = async (db: Database, owner: string, game: ReviewGame) => {
  const keys = await gameIdentity(game)
  const { results: candidates } = await db.prepare(`
    SELECT g.id, g.standalone, g.identity, g.source_key, g.fingerprint, g.side, g.pgn, m.ply, m.fen, g.context_key,
      json_extract(g.metadata_json, '$.link') link,
      json_extract(g.metadata_json, '$.chesscomAlias') chesscom_alias,
      json_type(g.metadata_json, '$.chesscomAlias') IS NOT NULL chesscom_import
    FROM mistake_games g
    LEFT JOIN player_mistakes m ON g.standalone = 1 AND m.player_id = g.player_id AND m.game_id = g.id
    WHERE g.player_id = ? AND (
      g.identity = ? OR g.source_key = ?
      OR (g.standalone = 0 AND json_extract(g.metadata_json, '$.chesscomAlias') = ?)
      OR (g.standalone = 0 AND ? = 0 AND instr(json_extract(g.metadata_json, '$.link'), ?) > 0)
      OR (g.standalone = 0 AND g.context_key = ? AND ? = 0 AND
        (? = 1 OR json_type(g.metadata_json, '$.chesscomAlias') IS NOT NULL))
      OR ((g.source_key IS NULL OR ? IS NULL) AND (g.context_key = ? OR trim(json_extract(g.metadata_json, '$.sourceId')) = ?))
    )
    LIMIT 101
  `).bind(owner, keys.identity, keys.source, keys.source, Number(game.standalone), chesscomPath(keys.chesscomId), keys.context,
    Number(game.standalone), Number(keys.chesscom), keys.source, keys.context, keys.sourceId).all<GameRow>()
  const matchesLink = (row: GameRow) => !row.standalone && hasChesscomId(keys.chesscomId, row.link)
  let existing = candidates.find((row) => row.identity === keys.identity)
  let conflict = candidates.length > 100 ? 'Too many games match this source or date and players.' : ''
  const fragments: GameRow[] = []

  if (game.standalone) {
    const initial = game.positions[0]
    if (existing && existing.side !== initial.color) conflict = 'The matching position has a different reviewed side.'
    const matching = candidates.filter((row) => !row.standalone && row.side === initial.color && compatible(row, initial))
    if (matching.length > 1) conflict = 'Multiple full games match this position.'
    if (matching.length === 1) existing = matching[0]
    if (!matching.length && candidates.some((row) => !row.standalone && row.source_key && row.source_key === keys.source)) {
      conflict = 'The full game with this source ID does not verify the position and reviewed side.'
    }
  } else {
    if (!existing && keys.source) existing = candidates.find(row => !row.standalone && row.chesscom_alias === keys.source)
    // Older source keys may differ even when the stored link identifies the same game.
    const linked = candidates.filter(matchesLink)
    if (!existing || existing.chesscom_import) {
      existing = linked.find(row => !row.chesscom_import) ?? existing ?? linked[0]
    }
    if (!linked.length && (!existing || existing.chesscom_import) && keys.context) {
      const matches = candidates.filter(row => !row.standalone && row.context_key === keys.context &&
        (keys.chesscom || row.chesscom_import) && sameChesscomGame(parseReviewGame(row.pgn, 0), game, row.link))
      const direct = matches.filter(row => !row.chesscom_import)
      if (direct.length === 1) existing = direct[0]
      else if (!existing && matches.length === 1) existing = matches[0]
    }
    if (existing && existing.fingerprint !== keys.fingerprint) {
      const saved = parseReviewGame(existing.pgn, 0)
      const sameMoves = sameMainLine(saved, game)
      const normalized = [saved.metadata, game.metadata].map((metadata) => [metadata.white, metadata.black, metadata.date, metadata.result])
      const sameContext = normalized[0].every((value, index) =>
        !known(value ?? '') || !known(normalized[1][index] ?? '') || normalize(value!) === normalize(normalized[1][index]!))
      const verifiedContext = matchesLink(existing) ? sameResult(saved, game) : sameContext
      if (!sameMoves || !verifiedContext) conflict = 'This source ID is already saved with different game data.'
    }
    const incoming = new Map(game.positions.map((pos) => [pos.ply, pos]))
    for (const row of candidates) {
      if (!row.standalone || !row.ply || !row.fen) continue
      const pos = incoming.get(row.ply)
      if (!pos || pos.color !== row.side || positionKey(pos.fen) !== positionKey(row.fen)) {
        if (row.source_key && row.source_key === keys.source) {
          conflict = 'A saved fragment with this source ID has an unverified ply or board.'
        }
        continue
      }
      if (!row.source_key && candidates.some((candidate) =>
        !candidate.standalone && candidate.id !== existing?.id && candidate.side === row.side && compatible(candidate, pos))) {
        conflict = 'A saved fragment matches multiple full games.'
        continue
      }
      fragments.push(row)
    }
  }

  const gameIds = [...new Set([...(existing ? [existing.id] : []), ...fragments.map((row) => row.id)])]
  const saved = gameIds.length ? (await db.prepare(`
    SELECT id, game_id, ply, fen, played, answers_json, mistake_type, thinking_error, notes, revision
    FROM player_mistakes WHERE player_id = ? AND game_id IN (SELECT value FROM json_each(?))
  `).bind(owner, JSON.stringify(gameIds)).all<SavedPosition>()).results : []
  return { keys, existing, conflict, fragments, saved }
}

export async function planChesscomGame(db: Database, owner: string, lease: string, game: ReviewGame, side: Color, alias: string | null) {
  const keys = await gameIdentity(game)
  const { results } = await db.prepare(`
    SELECT identity,source_key,pgn,json_extract(metadata_json,'$.link') link FROM mistake_games
    WHERE player_id=? AND standalone=0 AND (
      identity=? OR source_key=? OR context_key=?
    )
  `).bind(owner, keys.identity, alias, keys.context).all<{
    identity: string; source_key: string | null; pgn: string; link: string | null
  }>()
  if (results.some(row => {
    if (row.identity === keys.identity || (alias && row.source_key === alias)) return true
    return sameChesscomGame(parseReviewGame(row.pgn, 0), game, row.link)
  })) return null
  if (keys.chesscomId) {
    // Check legacy links only after the indexed source and context lookups miss.
    const { results: links } = await db.prepare(`
      SELECT json_extract(metadata_json,'$.link') link FROM mistake_games
      WHERE player_id=? AND standalone=0 AND instr(json_extract(metadata_json,'$.link'),?) > 0
    `).bind(owner, chesscomPath(keys.chesscomId)).all<{ link: string }>()
    if (links.some(row => hasChesscomId(keys.chesscomId, row.link))) return null
  }
  return db.prepare(`
    INSERT INTO mistake_games(player_id,id,identity,fingerprint,source_key,context_key,standalone,side,played_date,metadata_json,pgn)
    SELECT ?,?,?,?,?,?,0,?,?,?,?
    WHERE EXISTS (SELECT 1 FROM chesscom_connections WHERE player_id=? AND lease=?)
      AND NOT EXISTS (SELECT 1 FROM mistake_games WHERE player_id=? AND standalone=0 AND source_key=?)
    ON CONFLICT (player_id,identity) DO NOTHING
  `).bind(owner, crypto.randomUUID(), keys.identity, keys.fingerprint, keys.source, keys.context,
    side, game.metadata.date, JSON.stringify({ ...game.metadata, chesscomAlias: alias }), game.raw, owner, lease, owner, alias)
}

type LocatedGame = { file: string; number: number; index: number; game?: ReviewGame; bot?: boolean; error?: string }
const gameError = (error: unknown) => error instanceof LibraryError ? error.message : 'This game could not be saved. Refresh the preview and retry.'

export const readFiles = (value: unknown): ImportFile[] => {
  if (!Array.isArray(value) || !value.length || value.length > importLimits.files) throw new LibraryError('Select 1 to 12 PGN files.')
  let bytes = 0
  for (const file of value) {
    if (!file || typeof file.name !== 'string' || file.name.length > 255 || typeof file.pgn !== 'string') {
      throw new LibraryError('Invalid PGN file upload.')
    }
    bytes += new TextEncoder().encode(file.pgn).length
    if (bytes > importLimits.bytes) throw new LibraryError('Select at most 750 KB of PGN files per batch.')
  }
  return value
}

const locateGames = (files: ImportFile[]) => {
  const located: LocatedGame[] = []
  for (const file of files) {
    const segments = splitReviewPgn(file.pgn)
    if (!segments.length) segments.push({ raw: '', error: 'This file contains no PGN games.' })
    for (const [number, segment] of segments.entries()) {
      const index = located.length
      if (index >= importLimits.games) throw new LibraryError('Select at most 60 PGN entries per batch.')
      const location: LocatedGame = { file: file.name, number: number + 1, index }
      try {
        if (segment.error) throw new Error(segment.error)
        location.game = parseReviewGame(segment.raw, index, { legacyStandalone: /-mistakes\.pgn$/i.test(file.name) })
        if (location.game.metadata.bot) {
          location.bot = true
          location.error = 'Skipped computer game identified by PGN metadata.'
          delete location.game
        }
      } catch (error) { location.error = error instanceof Error ? error.message : 'Invalid PGN.' }
      located.push(location)
    }
  }
  return located
}

const matchesSaved = (saved: SavedPosition, row: Question) => {
  const accepted = (answers: Question['answers']) => answers.filter((answer) => answer.points > 0).map((answer) => answer.uci).sort().join(',')
  return positionKey(saved.fen) === positionKey(row.fen)
    && (!saved.played || !row.played || saved.played === row.played)
    && saved.mistake_type === row.type && saved.thinking_error === row.thinking
    && accepted(JSON.parse(saved.answers_json)) === accepted(row.answers)
}

export const previewImport = async (db: Database, owner: string, files: ImportFile[]) => {
  const located = locateGames(files)
  const seen = new Map<string, { fingerprint: string; index: number }>()
  const games = []
  for (const item of located) {
    if (!item.game) { games.push(item); continue }
    const game = item.game
    const match = await resolveGame(db, owner, game)
    const duplicate = seen.get(match.keys.identity)
    seen.set(match.keys.identity, { fingerprint: match.keys.fingerprint, index: item.index })
    const inBatch = duplicate && duplicate.index + 1
    const conflict = match.conflict || (duplicate && duplicate.fingerprint !== match.keys.fingerprint
      ? 'Conflicting game identity within this batch.' : '')
    const questions = game.questions.map((row) => {
      const saved = match.saved.filter((candidate) => candidate.ply === row.ply)
      const identical = saved.length === 1 && matchesSaved(saved[0], row)
      return {
        ...row, include: row.include && !saved.length && !conflict,
        duplicate: identical,
        conflict: saved.length && !identical
          ? `Saved as ${saved[0].mistake_type || 'unclassified'} / ${saved[0].thinking_error || 'unclassified'}; saved labels, notes, and answers take precedence.`
          : undefined,
      }
    })
    const linkedPlies = new Set(match.fragments.map((row) => row.ply))
    const needsReview = questions.some((row) => Boolean(row.conflict))
      || match.saved.some((row) => linkedPlies.has(row.ply)
        && game.positions.some((pos) => pos.ply === row.ply && pos.played && row.played && row.played !== pos.played))
      || [...linkedPlies].some((ply) => match.saved.filter((row) => row.ply === ply).length > 1)
    // The browser already holds the selected files. Keep the response limited to review data.
    const { raw: _raw, timing: _timing, ...review } = game
    games.push({
      ...item, game: { ...review, questions }, existing: Boolean(match.existing),
      ...(inBatch ? { inBatch } : {}), conflict, needsReview,
    })
  }
  return games
}

const boundedText = (value: unknown, length: number): value is string => typeof value === 'string' && value.length <= length

const validateChoice = (game: ReviewGame, side: Color, input: Choice): Question => {
  if (!input || !Number.isSafeInteger(input.ply)) throw new LibraryError('Invalid move number.')
  const pos = game.positions.find((row) => row.ply === input.ply)
  if (!pos || pos.color !== side) throw new LibraryError(`Ply ${input.ply} is not a move by the reviewed side.`)
  const original = game.questions.find((row) => row.ply === input.ply)
  const row = original ? { ...original } : manualQuestion(pos)
  if (!isLabel(input.type, mistakeTypes) || !isLabel(input.thinking, thinkingErrors)) throw new LibraryError('Invalid classification.')
  if (input.notes !== undefined) {
    if (!boundedText(input.notes, 4000)) throw new LibraryError('Comments must be at most 4,000 characters.')
    row.notes = input.notes.trim()
  }
  row.type = input.type
  row.thinking = input.thinking
  if (input.played !== undefined) {
    if (!game.standalone) throw new LibraryError('The original move must match the mainline.')
    const move = legalUci(pos.fen, input.played)
    if (!move) throw new LibraryError('The confirmed original move is illegal.')
    row.played = move.lan
    row.playedSan = move.san
  }
  if (input.answer !== undefined || input.hints !== undefined || input.line !== undefined) {
    if (original) throw new LibraryError('Imported questions must use their original answers and hints.')
    const answer = legalUci(pos.fen, input.answer)
    const line = answer && legalLine(pos.fen, input.line ?? [answer.lan], answer.lan)
    if (!answer || !line) throw new LibraryError('Enter a legal answer and continuation in UCI notation.')
    if (input.hints !== undefined && (!Array.isArray(input.hints) || input.hints.length !== 2
      || !input.hints.every((hint) => boundedText(hint, 4000)))) throw new LibraryError('Invalid hints.')
    row.hints = input.hints ?? ['', '']
    row.answers = [{ uci: answer.lan, san: answer.san, line, points: 10, feedback: '' }]
  }
  if (!row.answers.some((answer) => answer.points > 0)) throw new LibraryError('This question has no valid imported answer. Leave it unchecked.')
  return row
}

async function saveGame(db: Database, owner: string, game: ReviewGame, choice: GameChoice) {
  const { side } = choice
  if (!isColor(side) || game.side && game.side !== side || !Array.isArray(choice.rows)
    || choice.rows.length > importLimits.positions || new Set(choice.rows.map((row) => row?.ply)).size !== choice.rows.length) {
    throw new LibraryError('Confirm a valid reviewed side and select each mistake only once.')
  }
  const rows = choice.rows.map((row) => {
    try { return validateChoice(game, side, row) }
    catch (error) { throw new LibraryError(`Ply ${row?.ply ?? '?'}: ${gameError(error)}`) }
  })
  const { keys, existing, conflict, fragments, saved } = await resolveGame(db, owner, game)
  if (conflict) throw new LibraryError(conflict)
  if (existing && existing.side !== side) throw new LibraryError('This game is already saved for a different reviewed side.')
  if (fragments.some((fragment) => fragment.side !== side)) {
    throw new LibraryError('A matching saved position has a different reviewed side.')
  }
  const statements: D1Statement[] = []
  const gameId = existing?.id ?? crypto.randomUUID()
  if (!existing) {
    statements.push(db.prepare(`
      INSERT INTO mistake_games (player_id, id, identity, fingerprint, source_key, context_key, standalone, side, played_date, metadata_json, pgn)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(owner, gameId, keys.identity, keys.fingerprint, keys.source, keys.context, Number(game.standalone), side,
      game.metadata.date, JSON.stringify(game.metadata), game.raw))
  }

  // Preserve the original review text and decisions. Clocks can be enriched independently.
  if (existing && !game.standalone) {
    const timing = JSON.stringify(game.timing)
    const previous = await db.prepare('SELECT timing FROM game_analysis WHERE player_id=? AND id=?')
      .bind(owner, gameId).first<{timing:string|null}>()
    const savedTiming = previous?.timing ?? JSON.stringify(parseReviewGame(existing.pgn, 0).timing)
    const count = (data: ReviewGame['timing']) => data.readings.reduce((n, t) => n + t.raw.length, 0)
    if (timing !== savedTiming && count(game.timing) >= count(JSON.parse(savedTiming))) {
      statements.push(db.prepare(`UPDATE game_analysis SET timing=?,state='discover',revision=revision+1,lease=NULL,expires=NULL
        WHERE player_id=? AND id=? AND timing IS ?`).bind(timing, owner, gameId, previous?.timing ?? null))
    }
  }

  const known = new Map(saved.filter((row) => row.game_id === gameId).map((row) => [row.ply, row]))
  for (const fragment of fragments) {
    const row = saved.find((candidate) => candidate.game_id === fragment.id && candidate.ply === fragment.ply)
    if (!row) continue
    const actual = game.positions.find((pos) => pos.ply === row.ply)!
    const conflictingMove = row.played && row.played !== actual.played
    if (known.has(row.ply) || conflictingMove) {
      if (choice.keepExisting !== true) throw new LibraryError(`Review the saved fragment conflict at ply ${row.ply}.`)
      continue
    }
    statements.push(db.prepare(`
      UPDATE player_mistakes SET game_id = ?, played = COALESCE(played, ?), played_san = COALESCE(played_san, ?)
      WHERE player_id = ? AND id = ? AND game_id = ?
    `).bind(gameId, actual.played, actual.playedSan, owner, row.id, row.game_id))
    known.set(row.ply, row)
  }

  const newRows: Question[] = []
  for (const row of rows) {
    const previous = known.get(row.ply)
    if (previous) {
      if (!matchesSaved(previous, row) && choice.keepExisting !== true) {
        throw new LibraryError(`Review the saved position conflict at ply ${row.ply}.`)
      }
    } else newRows.push(row)
  }
  const attachedFragment = game.standalone && existing && !existing.standalone
  if (attachedFragment && newRows.length) {
    // Retain the original fragment when the verified full game supplies context.
    statements.push(db.prepare(`
      INSERT INTO mistake_games (player_id, id, identity, fingerprint, source_key, context_key, standalone, side, played_date, metadata_json, pgn)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
      ON CONFLICT (player_id, identity) DO NOTHING
    `).bind(owner, crypto.randomUUID(), keys.identity, keys.fingerprint, keys.source, keys.context, side,
      game.metadata.date, JSON.stringify(game.metadata), game.raw))
  }
  if (newRows.length) {
    const records = newRows.map((row) => ({
      id: crypto.randomUUID(), ply: row.ply, fen: row.fen, played: row.played, playedSan: row.playedSan,
      prompt: row.prompt, hints: row.hints, answers: row.answers, type: row.type, thinking: row.thinking,
      notes: row.notes ?? '', source: row.kind === 'practice' ? 'practice' : 'self',
    }))
    statements.push(db.prepare(`
      INSERT INTO player_mistakes (
        player_id, id, game_id, source_game_id, ply, fen, played, played_san,
        prompt, hints_json, answers_json, mistake_type, thinking_error, identified_by, notes
      )
      SELECT ?, json_extract(item.value, '$.id'), ?,
        (SELECT id FROM mistake_games WHERE player_id = ? AND identity = ?),
        json_extract(item.value, '$.ply'), json_extract(item.value, '$.fen'),
        json_extract(item.value, '$.played'), json_extract(item.value, '$.playedSan'),
        json_extract(item.value, '$.prompt'), json_extract(item.value, '$.hints'), json_extract(item.value, '$.answers'),
        json_extract(item.value, '$.type'), json_extract(item.value, '$.thinking'), json_extract(item.value, '$.source'), json_extract(item.value, '$.notes')
      FROM json_each(?) item
    `).bind(owner, gameId, owner, attachedFragment ? keys.identity : existing?.identity ?? keys.identity, JSON.stringify(records)))
  }
  if (statements.length) await db.batch(statements)
  return { gameId, newGame: !existing, self: newRows.filter(row => row.kind !== 'practice').length, saved: !existing || statements.length > 0, newPositions: newRows.length, skippedPositions: rows.length - newRows.length }
}

export const commitImport = async (db: Database, owner: string, files: ImportFile[], selection: unknown) => {
  if (!Array.isArray(selection) || selection.length > importLimits.games
    || !selection.every((choice) => choice && Number.isSafeInteger(choice.index))
    || new Set(selection.map((choice) => choice.index)).size !== selection.length) throw new LibraryError('Invalid game selection.')
  const located = locateGames(files)
  if (selection.some((choice) => !located.some((item) => item.index === choice.index))) throw new LibraryError('An unknown game was selected.')
  const choices = new Map<number, GameChoice>(selection.map((choice) => [choice.index, choice]))
  const report = { newGameIds: [] as string[], selfIdentified: 0, gameIds: [] as string[], gamesSaved: 0, gamesSkipped: 0, gamesFailed: 0, positionsSaved: 0, positionsSkipped: 0, positionsFailed: 0,
    failures: [] as { file: string; number: number; error: string }[] }
  for (const { file, number, index, game, error, bot } of located) {
    const choice = choices.get(index)
    if (bot) {
      report.gamesSkipped += 1
      report.failures.push({ file, number, error: error! })
    } else if (!game) {
      report.gamesFailed += 1
      report.failures.push({ file, number, error: error ?? 'Invalid PGN.' })
    } else if (!choice) {
      if (!game.standalone) report.gamesSkipped += 1
      report.positionsSkipped += game.questions.length
    } else {
      try {
        const result = await saveGame(db, owner, game, choice)
        if (!game.standalone) {
          report.gameIds.push(result.gameId)
          if (result.newGame) report.newGameIds.push(result.gameId)
          if (result.saved) report.gamesSaved += 1
          else report.gamesSkipped += 1
        }
        report.selfIdentified += result.self
        report.positionsSaved += result.newPositions
        report.positionsSkipped += result.skippedPositions + game.questions.filter((row) => !choice.rows.some((selected) => selected.ply === row.ply)).length
      } catch (error) {
        if (!game.standalone) report.gamesFailed += 1
        report.positionsFailed += Array.isArray(choice.rows) ? choice.rows.length : 0
        report.failures.push({ file, number, error: gameError(error) })
      }
    }
  }
  return report
}
