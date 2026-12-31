import { importFinding, type Finding } from '../../src/lib/importCriteria.ts'
import type { PracticeEnv } from './practice.ts'
import { LibraryError } from './mistakeImport.ts'
import { parseReviewGame } from '../../src/lib/mistakePgn.ts'
import { importLimits, isColor, validMistakeFields, type Color } from '../../src/lib/mistakeLibrary.ts'
import {
  coverage,
  exclusions,
  eligibility,
  sourceFor,
  policy,
  profile,
  validateResult,
  totals,
  summary,
  type Run,
  type Source,
  type Decision,
  type Totals,
} from '../../src/lib/gameAnalysis.ts'

type DB = PracticeEnv['DB']
type Job = {
  id: string
  revision: number
  side: Color
  backfill: number
  import_skips: string | null
  coverage: string
  exclusion: string
  state: string
  reason: string
  source: string | null
  timing: string | null
  draft: string
  current_run: string | null
  profile: string | null
  lease: string | null
  expires: number | null
  updated: number
}
type Settings = { paused: number; pause_old: number; coverage: string }
const bad = () => new LibraryError('Analysis changed or input was invalid. Refresh and try again.')
const json = JSON.stringify
const fields = 'player_id=? AND id=? AND revision=?'
export const defaults = { paused: 0, pause_old: 0, coverage: 'unknown' }
const settingsFor = async (db: DB, owner: string) =>
  (await db
    .prepare('SELECT paused,pause_old,coverage FROM analysis_settings WHERE player_id=?')
    .bind(owner)
    .first<Settings>()) ?? defaults
async function discover(db: DB, owner: string) {
  const { results } = await db
    .prepare(
      `SELECT a.*,g.pgn,g.standalone FROM game_analysis a JOIN mistake_games g USING(player_id,id)
 WHERE a.player_id=? AND state='discover' ORDER BY backfill,created DESC LIMIT 3`,
    )
    .bind(owner)
    .all<Job & { pgn: string; standalone: number }>()
  for (const row of results) {
    let game
    try {
      game = parseReviewGame(row.pgn, 0, { legacyStandalone: !!row.standalone })
    } catch {
      await db
        .prepare(
          "UPDATE game_analysis SET state='excluded',reason='invalid main line',revision=revision+1 WHERE " +
            fields,
        )
        .bind(owner, row.id, row.revision)
        .run()
      continue
    }
    const source = sourceFor(game, row.side)
    const same = row.source === json(source)
    const previous: Source | null = row.source ? JSON.parse(row.source) : null
    const sameLine =
      !previous || (previous.startFen === game.startFen && json(previous.moves) === json(source.moves))
    const timing = row.timing && sameLine ? JSON.parse(row.timing) : game.timing
    const reason = eligibility(game, row.side, row.exclusion, row.coverage)
    const run: Run | null = same && row.current_run ? JSON.parse(row.current_run) : null
    if (run && run.policy !== policy) {
      run.moves = run.moves.map((move, i) => validateResult(source.positions[i], move))
      run.policy = policy
    }
    const draft = same && row.profile === profile.id ? row.draft : '[]'
    const state = reason
      ? 'excluded'
      : run && run.profile.id !== profile.id
        ? 'outdated'
        : run && draft === '[]'
          ? 'complete'
          : 'pending'
    await db
      .prepare(
        `UPDATE game_analysis SET source=?,timing=?,state=?,reason=?,draft=?,current_run=?,totals=?,profile=?,revision=revision+1,updated=unixepoch()
 WHERE ${fields}`,
      )
      .bind(
        json(source),
        json(timing),
        state,
        reason,
        draft,
        run ? json(run) : null,
        run ? json(totals(run.moves, timing, run.profile.id)) : null,
        run?.profile.id ?? profile.id,
        owner,
        row.id,
        row.revision,
      )
      .run()
  }
  return results.length === 3
}
async function claim(db: DB, owner: string) {
  await db
    .prepare(
      "UPDATE game_analysis SET state='pending',lease=NULL,expires=NULL,revision=revision+1 WHERE player_id=? AND expires<=unixepoch()",
    )
    .bind(owner)
    .run()
  const lease = crypto.randomUUID()
  const job = await db
    .prepare(
      `UPDATE game_analysis SET state='running',lease=?,expires=unixepoch()+iif(import_skips IS NULL,90,300),updated=unixepoch(),revision=revision+1
 WHERE player_id=? AND id=(SELECT id FROM game_analysis WHERE player_id=? AND state='pending' AND profile=?
 AND NOT EXISTS(SELECT 1 FROM analysis_settings WHERE player_id=? AND (paused=1 OR (pause_old=1 AND backfill=1)))
 ORDER BY backfill,(draft<>'[]') DESC,created DESC,id LIMIT 1)
 AND NOT EXISTS(SELECT 1 FROM game_analysis WHERE player_id=? AND lease IS NOT NULL)
 RETURNING id,revision,source,import_skips,json_array_length(draft) AS offset`,
    )
    .bind(lease, owner, owner, profile.id, owner, owner)
    .first<{ id: string; revision: number; source: string; import_skips: string | null; offset: number }>()
  if (!job) return null
  const source: Source = JSON.parse(job.source)
  const { ply } = source.positions[job.offset]
  const skipped: number[] | null = job.import_skips == null ? null : JSON.parse(job.import_skips)
  return {
    id: job.id,
    revision: job.revision,
    lease,
    profile: profile.id,
    reviewPlies: skipped === null ? [] : source.positions.slice(job.offset, job.offset + 4)
      .map(p => p.ply).filter(ply => !skipped.includes(ply)),
    history: source.moves.slice(0, ply - 1),
    moves: source.moves.slice(ply - 1, ply + 6),
    offset: job.offset,
    total: source.positions.length,
  }
}
export type Work = NonNullable<Awaited<ReturnType<typeof claim>>>
async function checkpoint(db: DB, owner: string, input: Record<string, unknown>) {
  const { id, revision, lease, results, op } = input
  if (
    typeof id !== 'string' ||
    typeof lease !== 'string' ||
    typeof revision !== 'number' ||
    input.profile !== profile.id
  )
    throw bad()
  const where = fields + " AND lease=? AND expires>unixepoch() AND state='running' AND profile=?"
  const args = [owner, id, revision, lease, profile.id]
  const job = await db
    .prepare('SELECT * FROM game_analysis WHERE ' + where)
    .bind(...args)
    .first<Job>()
  if (!job) throw bad()
  const source: Source = JSON.parse(job.source!)
  const draft: (Decision & Partial<Finding>)[] = JSON.parse(job.draft)
  const handled = new Set<number>(JSON.parse(job.import_skips ?? '[]'))
  let state = op === 'fail' ? 'failed' : 'pending'
  let run: Run | null = null
  if (op === 'save') {
    if (!Array.isArray(results) || !results.length || results.length > 4) throw bad()
    try {
      for (const row of results) {
        const move = validateResult(source.positions[draft.length], row)
        const finding = job.import_skips != null && !handled.has(move.ply) &&
          importFinding(move.fen, move, row.checks)
        draft.push(finding ? { ...move, ...finding } : move)
      }
    } catch {
      throw bad()
    }
    if (draft.length === source.positions.length) {
      state = 'complete'
      run = { profile, policy, completed: Date.now(), moves: draft.map(({ explanation, type, thinking, ...move }) => move) }
    }
  }
  const finish = db
    .prepare(
      `UPDATE game_analysis SET draft=?,state=?,reason=?,lease=NULL,expires=NULL,updated=unixepoch(),
 import_skips=CASE WHEN ?='complete' THEN NULL ELSE import_skips END, current_run=coalesce(?,current_run),totals=coalesce(?,totals),revision=revision+1 WHERE ${where} RETURNING id`,
    )
    .bind(
      run ? '[]' : json(draft),
      state,
      state === 'failed' ? 'Engine failed or returned no usable line' : '',
      state, run ? json(run) : null,
      run ? json(totals(draft, JSON.parse(job.timing!))) : null,
      ...args,
    )
  if (run && job.import_skips != null) {
    const records = draft.filter(m => m.explanation).map(m => ({
        type: m.type ?? '', thinking: m.thinking ?? '',
        id: crypto.randomUUID(), notes: m.explanation, ply: m.ply, fen: m.fen, played: m.playedUci, san: m.playedSan,
        answers: [{ uci: m.best.line[0], san: m.bestSan, feedback: '', points: 10, line: [m.bestSan] }],
      }))
    // The final checkpoint and new positions commit together. A stale lease
    // cannot write either, and the unique game/ply key protects manual edits.
    const insert = db.prepare(`INSERT INTO player_mistakes
      (player_id,id,game_id,source_game_id,ply,fen,played,played_san,prompt,hints_json,answers_json,identified_by,notes,mistake_type,thinking_error)
      SELECT a.player_id, json_extract(r.value,'$.id'),a.id,a.id,json_extract(r.value,'$.ply'),
        json_extract(r.value,'$.fen'),json_extract(r.value,'$.played'),json_extract(r.value,'$.san'),
        '','["",""]',json_extract(r.value,'$.answers'),'engine',json_extract(r.value,'$.notes'),
        json_extract(r.value,'$.type'),json_extract(r.value,'$.thinking')
      FROM (SELECT * FROM game_analysis WHERE ${where}) a
      JOIN mistake_games g USING(player_id,id), json_each(?) r
      WHERE a.side=g.side AND g.standalone=0 AND a.import_skips IS NOT NULL
      ON CONFLICT(player_id,game_id,ply) DO NOTHING`).bind(...args, json(records))
    const [added, result] = await db.batch([insert, finish])
    if (!(result.meta?.changes ?? result.changes)) throw bad()
    return { state, added: added.meta?.changes ?? added.changes }
  } else if (!await finish.first()) throw bad()
  return { state }
}
async function status(db: DB, owner: string, estimates: boolean) {
  const settings = await settingsFor(db, owner)
  const { results } = await db
    .prepare(
      `SELECT a.id,a.side,a.state,a.reason,a.coverage,a.exclusion,a.backfill,json_extract(a.totals,'$.profile') AS activeProfile,json_extract(a.totals,'$.policy') AS grading,a.profile,g.played_date AS date,
 json_extract(g.metadata_json,iif(a.side='w','$.black','$.white')) AS opponent,
 json_array_length(a.source,'$.positions') AS total,json_array_length(a.draft) AS progress,a.totals
 FROM game_analysis a JOIN mistake_games g USING(player_id,id) WHERE a.player_id=? AND g.standalone=0 ORDER BY a.created DESC,g.played_date DESC`,
    )
    .bind(owner)
    .all<
      Pick<Job, 'id' | 'side' | 'state' | 'reason' | 'coverage' | 'exclusion' | 'backfill' | 'profile'> & {
        date: string | null
        opponent: string
        total: number
        progress: number
        totals: string | null
        activeProfile: string | null
        grading: number | null
      }
    >()
  const comparable: Totals[] = []
  const games = results.map(({ totals, ...g }) => {
    const active =
      !!totals &&
      g.activeProfile === profile.id &&
      g.grading === policy &&
      !['excluded', 'discover', 'outdated'].includes(g.state)
    if (active) comparable.push(JSON.parse(totals!))
    return { ...g, active }
  })
  // Count the saved positions themselves, not the PGNs retained as their sources.
  const inventory = await db
    .prepare('SELECT count(*) AS positions FROM player_mistakes WHERE player_id=?')
    .bind(owner)
    .first<{ positions: number }>()
  return { settings, games, positions: inventory!.positions, summary: summary(comparable, estimates) }
}
export type Status = Awaited<ReturnType<typeof status>>
async function detail(db: DB, owner: string, id: string) {
  const job = await db
    .prepare(
      `SELECT a.*,g.pgn,g.metadata_json FROM game_analysis a JOIN mistake_games g USING(player_id,id) WHERE a.player_id=? AND a.id=? AND a.state<>'discover'`,
    )
    .bind(owner, id)
    .first<Job & { pgn: string; metadata_json: string }>()
  if (!job || !job.timing || job.state === 'excluded') throw bad()
  const { results } = await db
    .prepare('SELECT id,ply,mistake_type,thinking_error FROM player_mistakes WHERE player_id=? AND game_id=?')
    .bind(owner, id)
    .all<{ id:string; ply: number; mistake_type: string; thinking_error: string }>()
  const { questions, positions } = parseReviewGame(job.pgn, 0)
  const run: Run | null = job.current_run ? JSON.parse(job.current_run) : null
  const moves: Decision[] = run?.moves ?? JSON.parse(job.draft)
  return {
    id,
    side: job.side,
    metadata: JSON.parse(job.metadata_json),
    timing: JSON.parse(job.timing!),
    profile: run?.profile ?? profile,
    completed: run?.completed ?? null,
    counts: totals(moves, JSON.parse(job.timing!)).counts,
    moves: moves.map((m) => {
      const saved = results.find((r) => r.ply === m.ply)
      const original = questions.find((q) => q.ply === m.ply)?.kind
      return {
        ...m,
        previousMove: positions.find((p) => p.ply === m.ply - 1)?.played ?? undefined,
        saved,
        original,
        link: original === 'practice' ? 'Practice only' : saved ? 'Logged mistake' : 'No linked entry',
      }
    }),
  }
}
export type AnalysisDetail = Awaited<ReturnType<typeof detail>>
export async function analysisAction(db: DB, owner: string, input: Record<string, unknown>) {
  const { op, id, value } = input
  if (op === 'importStatus') {
    const ids = input.ids
    if (!Array.isArray(ids) || ids.length > importLimits.games || !ids.every(id => typeof id === 'string')) throw bad()
    return db.prepare(`SELECT count(*) FILTER (WHERE state IN ('discover','pending','running')) pending,
      count(*) FILTER (WHERE state IN ('failed','outdated')) failed,
      count(*) FILTER (WHERE state='excluded') excluded,
      coalesce(sum((SELECT count(*) FROM player_mistakes m WHERE m.player_id=a.player_id AND m.game_id=a.id
        AND m.identified_by='engine')),0) added,
      coalesce((SELECT paused FROM analysis_settings WHERE player_id=?),0) paused
      FROM game_analysis a WHERE player_id=? AND id IN (SELECT value FROM json_each(?))`)
      .bind(owner, owner, json(ids)).first()
  }
  if (op === 'work') {
    if (
      !(await db
        .prepare(
          `SELECT 1 FROM game_analysis WHERE player_id=? AND (state IN ('discover','pending','running') OR (state IN ('complete','failed') AND (profile<>? OR json_extract(totals,'$.policy')<>?))) LIMIT 1`,
        )
        .bind(owner, profile.id, policy)
        .first())
    )
      return { job: null, more: false }
    await db
      .prepare(
        "UPDATE game_analysis SET state='outdated',lease=NULL,expires=NULL,revision=revision+1 WHERE player_id=? AND profile<>? AND state IN ('pending','complete','running','failed')",
      )
      .bind(owner, profile.id)
      .run()
    await db
      .prepare(
        "UPDATE game_analysis SET state='discover',revision=revision+1 WHERE player_id=? AND state='complete' AND json_extract(totals,'$.policy')<>?",
      )
      .bind(owner, policy)
      .run()
    const more = await discover(db, owner)
    return { job: await claim(db, owner), more }
  }
  if (op === 'logMove' && typeof id === 'string') {
    if (!validMistakeFields(value)) throw bad()
    const game = await detail(db, owner, id)
    const move = game.moves.find(m => m.ply === input.ply)
    if (!move || move.saved || move.original === 'practice') throw bad()
    // Manual additions use the answer from this owner’s analysis.
    const answer = { uci: move.best.line[0], san: move.bestSan, feedback: '', points: 10, line: [move.bestSan] }
    const saved = await db.prepare(`INSERT INTO player_mistakes
      (player_id,id,game_id,source_game_id,ply,fen,played,played_san,prompt,hints_json,answers_json,
       mistake_type,thinking_error,notes,identified_by)
      SELECT player_id,?,id,id,?,?,?,?,'','["",""]',?,?,?,?,? FROM mistake_games
      WHERE player_id=? AND id=? AND side=? ON CONFLICT DO NOTHING RETURNING id`)
      .bind(crypto.randomUUID(),move.ply,move.fen,move.playedUci,move.playedSan,json([answer]),
        value.type,value.thinking,value.notes,value.source,owner,id,game.side).first()
    if (!saved) throw new LibraryError('Check the reviewed side or reopen this game to see saved moves.')
    return saved
  }
  if (op === 'status') return status(db, owner, input.estimates === true)
  if (op === 'detail' && typeof id === 'string') return detail(db, owner, id)
  if (op === 'save' || op === 'fail' || op === 'release') return checkpoint(db, owner, input)
  if (op === 'paused' || op === 'pause_old' || op === 'default') {
    const column = op === 'default' ? 'coverage' : op
    if (op === 'default' ? typeof value !== 'string' || !coverage.includes(value) : typeof value !== 'boolean')
      throw bad()
    const statements = [
      db
        .prepare(
          `INSERT INTO analysis_settings(player_id,${column}) VALUES(?,?) ON CONFLICT(player_id) DO UPDATE SET ${column}=excluded.${column}`,
        )
        .bind(owner, typeof value === 'string' ? value : Number(value)),
    ]
    if (value === true)
      statements.push(
        db
          .prepare(
            `UPDATE game_analysis SET lease=NULL,expires=NULL,state='pending',revision=revision+1 WHERE player_id=? AND lease IS NOT NULL AND (?='paused' OR backfill=1)`,
          )
          .bind(owner, op),
      )
    await db.batch(statements)
  } else if (op === 'retry' || op === 'outdated') {
    await db
      .prepare(
        `UPDATE game_analysis SET state='pending',reason='',draft=iif(state='outdated','[]',draft),profile=?,revision=revision+1 WHERE player_id=? AND state=?`,
      )
      .bind(profile.id, owner, op === 'retry' ? 'failed' : 'outdated')
      .run()
  } else if (op === 'again' && typeof id === 'string') {
    if (
      !(await db
        .prepare(
          `UPDATE game_analysis SET draft='[]',profile=?,state='pending',reason='',revision=revision+1 WHERE player_id=? AND id=? AND state IN ('complete','failed','outdated') RETURNING id`,
        )
        .bind(profile.id, owner, id)
        .first())
    )
      throw bad()
  } else if (op === 'coverage' || op === 'side' || op === 'exclusion') {
    if (
      typeof value !== 'string' ||
      !(op === 'side' ? isColor(value) : op === 'coverage' ? coverage.includes(value) : exclusions.includes(value))
    )
      throw bad()
    const ids = op === 'coverage' && Array.isArray(input.ids) ? input.ids : [id]
    if (!ids.length || ids.length > 1000 || ids.some((i) => typeof i !== 'string' || i.length > 64)) throw bad()
    const changed = await db
      .prepare(
        `UPDATE game_analysis SET ${op}=?,revision=revision+1,lease=NULL,expires=NULL,state='discover' WHERE player_id=? AND id IN (SELECT value FROM json_each(?)) RETURNING id`,
      )
      .bind(value, owner, json(ids))
      .all()
    if (!changed.results.length) throw bad()
  } else throw bad()
  return { ok: true }
}
