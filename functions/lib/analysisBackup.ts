// Extension records for the portable backup. No independent download or restore endpoint.
// The caller supplies a consistent snapshot and stages all returned statements before commit.
import type { PracticeEnv, D1Statement } from './practice.ts'
import { defaults } from './gameAnalysis.ts'
import {
  coverage,
  exclusions,
  sourceFor,
  validateResult,
  profile,
  policy,
  totals,
  eligibility,
  type Run,
  type Decision,
} from '../../src/lib/gameAnalysis.ts'
import { parseReviewGame } from '../../src/lib/mistakePgn.ts'
import { isColor, type Color } from '../../src/lib/mistakeLibrary.ts'
import { clocks, type Timing } from '../../src/lib/gameClock.ts'

type DB = PracticeEnv['DB']
type Portable = {
  id: string
  side: Color
  coverage: string
  exclusion: string
  backfill: number
  updated: number
  startFen: string | null
  sourceSide: Color | null
  moves: string[]
  timing: Timing | null
  run: Run | null
  draft: Decision[]
  profile: typeof profile
}
type Settings = typeof defaults
const json = JSON.stringify
async function digest(value: unknown) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json(value)))
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('')
}
async function pack(index: number, settings: Settings, games: Portable[], last: boolean) {
  const data = {
    version: 3,
    index,
    settings,
    games,
    last,
    count: games.length,
    moves: games.reduce((n, g) => n + (g.run?.moves.length ?? 0) + g.draft.length, 0),
  }
  return { ...data, checksum: await digest(data) }
}
export async function* exportAnalysis(db: DB, owner: string, size = 8) {
  if (!Number.isInteger(size) || size < 1 || size > 16) throw Error('Invalid analysis chunk size')
  const settings =
    (await db
      .prepare('SELECT paused,pause_old,coverage FROM analysis_settings WHERE player_id=?')
      .bind(owner)
      .first<Settings>()) ?? defaults
  let after = '',
    index = 0
  for (;;) {
    const { results } = await db
      .prepare(
        `SELECT a.id,a.side,a.coverage,a.exclusion,a.backfill,a.updated,a.source,a.timing,a.current_run,a.draft,a.state,a.profile
 FROM game_analysis a WHERE player_id=? AND id>? ORDER BY id LIMIT ?`,
      )
      .bind(owner, after, size)
      .all<{
        id: string
        side: Color
        coverage: string
        exclusion: string
        backfill: number
        updated: number
        source: string | null
        timing: string | null
        current_run: string | null
        draft: string
        state: string
        profile: string | null
      }>()
    const games = results.map(({ source, timing, current_run, draft, state, profile: version, ...row }) => {
      const parsed = source ? JSON.parse(source) : null
      return {
        ...row,
        startFen: parsed?.startFen ?? null,
        sourceSide: parsed?.side ?? null,
        moves: parsed?.moves ?? [],
        timing: timing ? JSON.parse(timing) : null,
        run: current_run ? JSON.parse(current_run) : null,
        draft: JSON.parse(draft),
        profile: version && version !== profile.id ? { ...profile, id: version } : profile,
      }
    })
    yield await pack(index++, settings, games, games.length < size)
    if (games.length < size) return
    after = games.at(-1)!.id
  }
}
type Chunk = Awaited<ReturnType<typeof pack>>
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Invalid or incomplete analysis backup')
}

export async function planAnalysisRestore(
  db: DB,
  owner: string,
  chunks: AsyncIterable<Chunk> | Iterable<Chunk> | undefined,
  ids: Map<string, string>,
  staged?: Map<string, { pgn: string; standalone: number }>,
) {
  const statements: D1Statement[] = []
  const counts = { complete: 0, partial: 0, moves: 0, outdated: 0, stale: 0 }
  if (chunks === undefined) return { counts, statements } // Release 2 inserts already trigger discovery.
  const seen = new Set<string>()
  let index = 0,
    last = false
  let settings: Settings | undefined
  for await (const chunk of chunks) {
    const { checksum, ...data } = chunk
    check(!last && data.version === 3 && data.index === index++ && checksum === (await digest(data)))
    check((await pack(data.index, data.settings, data.games, data.last)).checksum === checksum)
    last = data.last
    if (!settings) {
      settings = data.settings
      check(
        [0, 1].includes(settings.paused) &&
          [0, 1].includes(settings.pause_old) &&
          coverage.includes(settings.coverage),
      )
      statements.push(
        db
          .prepare('INSERT OR IGNORE INTO analysis_settings(player_id,paused,pause_old,coverage) VALUES(?,?,?,?)')
          .bind(owner, settings.paused, settings.pause_old, settings.coverage),
      )
    } else check(json(settings) === json(data.settings))
    for (const g of data.games) {
      const id = ids.get(g.id)
      check(
        id &&
          !seen.has(id) &&
          isColor(g.side) &&
          coverage.includes(g.coverage) &&
          exclusions.includes(g.exclusion) &&
          [0, 1].includes(g.backfill) &&
          Number.isSafeInteger(g.updated),
      )
      seen.add(id)
      const target = staged?.get(id) ?? await db
        .prepare('SELECT pgn,standalone FROM mistake_games WHERE player_id=? AND id=?')
        .bind(owner, id)
        .first<{ pgn: string; standalone: number }>()
      check(target)
      const game = parseReviewGame(target.pgn, 0, { legacyStandalone: !!target.standalone })
      const source = sourceFor(game, g.side)
      const stale =
        g.startFen !== null &&
        (g.startFen !== game.startFen || g.sourceSide !== g.side || json(source.moves) !== json(g.moves))
      check(g.startFen !== null || (!g.run && !g.draft.length))
      const incompatible = g.profile.id !== profile.id || (g.run && g.run.profile.id !== profile.id)
      const reason = eligibility(game, g.side, g.exclusion, g.coverage)
      let timing = game.timing
      if (!stale && g.timing) {
        check(g.timing.readings.length === game.timing.readings.length && typeof g.timing.control === 'string')
        timing = clocks(
          g.timing.readings.map((r, i) => ({
            index: i,
            color: game.startFen.split(' ')[1] === (i % 2 ? 'b' : 'w') ? 'w' : 'b',
            commentsAfter: r.raw,
          })),
          g.timing.control,
          game.metadata.site,
          game.startFen,
        )
        check(json(timing) === json(g.timing))
      }
      let run: Run | null = null,
        draft: Decision[] = []
      if (stale) counts.stale++
      else if (incompatible) counts.outdated++
      else {
        check(json(g.profile) === json(profile))
        const rebuild = (rows: Decision[]) => rows.map((row, i) => validateResult(source.positions[i], row))
        if (g.run) {
          check(
            json(g.run.profile) === json(profile) &&
              g.run.moves.length === source.positions.length &&
              g.run.moves.length &&
              Number.isSafeInteger(g.run.completed),
          )
          run = { profile, policy, completed: g.run.completed, moves: rebuild(g.run.moves) }
          counts.complete++
          counts.moves += run.moves.length
        }
        if (g.draft.length) {
          check(g.draft.length < source.positions.length)
          draft = rebuild(g.draft)
          counts.partial++
          counts.moves += draft.length
        }
      }
      const state = reason
        ? 'excluded'
        : stale
          ? 'pending'
          : incompatible
            ? 'outdated'
            : run && !draft.length
              ? 'complete'
              : 'pending'
      // A newer complete target wins. A repeated merge cannot shorten a checkpoint or steal a live lease.
      statements.push(
        db
          .prepare(
            `UPDATE game_analysis SET side=?,coverage=?,exclusion=?,backfill=?,source=?,timing=?,current_run=?,draft=?,totals=?,state=?,reason=?,profile=?,updated=?,revision=revision+1,lease=NULL,expires=NULL
 WHERE player_id=? AND id=? AND lease IS NULL AND
 ((current_run IS NULL AND (revision=0 OR (updated<=? AND json_array_length(draft)<?) OR ? IS NOT NULL))
 OR json_extract(current_run,'$.completed')<?)`,
          )
          .bind(
            g.side,
            g.coverage,
            g.exclusion,
            g.backfill,
            json(source),
            json(timing),
            run ? json(run) : null,
            json(draft),
            run ? json(totals(run.moves, timing)) : null,
            state,
            reason || (stale ? 'Source changed' : incompatible ? 'Incompatible profile' : ''),
            profile.id,
            g.updated,
            owner,
            id,
            g.updated,
            draft.length,
            run?.completed ?? null,
            run?.completed ?? null,
          ),
      )
    }
  }
  check(last === true && seen.size === ids.size)
  return { counts, statements }
}
