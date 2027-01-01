import { reviewAttempt } from '../../src/lib/practiceReview.ts'
import { validLayout } from '../../src/lib/coaching.ts'
import { validSettings } from '../../src/lib/performance.ts'
import { masteryLevels } from '../../src/lib/reviewSchedule.ts'
import { Chess } from 'chess.js'
import type { PracticeEnv, D1Statement } from './practice.ts'
import { LibraryError, gameIdentity } from './mistakeImport.ts'
import { checkSet, guard, validZone } from './mistakeLibrary.ts'
import { exportAnalysis, planAnalysisRestore } from './analysisBackup.ts'
import { parseReviewGame, legalUci, positionKey } from '../../src/lib/mistakePgn.ts'
import { validMistakeFields, sources, isLabel, mistakeTypes, thinkingErrors, validDate, isColor } from '../../src/lib/mistakeLibrary.ts'
import { modes } from '../../src/lib/reviewSchedule.ts'
type DB = PracticeEnv['DB']
// Only the following named columns may cross the account boundary.
const columns = {
  mistake_games: 'id identity fingerprint source_key context_key standalone side played_date metadata_json pgn',
  player_mistakes:
    'id game_id source_game_id ply fen played played_san prompt hints_json answers_json mistake_type thinking_error notes revision due streak rule retired schedule_revision identified_by',
  library_preferences: 'zone daily',
  library_sets: 'id name settings',
  library_sessions: 'id mode started expires ended',
  library_encounters:
    'id session_id mistake_id number started activity day context outcome hints wrong elapsed schedule',
  library_events: 'id encounter_id seq at kind data',
  mistake_practice_sessions: 'id expires_at revision state_json',
  mistake_practice_order: 'number mistake_id',
  performance_views: 'id dashboard name settings',
  coach_flags: 'mistake_id state question',
  coach_settings: 'lesson layout',
  performance_history: 'id mistake_id at kind category thinking level',
}
type Table = keyof typeof columns
type Row = Record<string, any>
type Tables = Record<Table, Row[]>
const tables = Object.keys(columns) as Table[]
const format = 'ChessBadger-Mistake-Library'
const json = JSON.stringify
const bytes = (s: string) => new TextEncoder().encode(s)
const max = 12 * 1024 * 1024
const id = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v)
const int = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const str = (v: unknown, n = 4000) => typeof v === 'string' && v.length <= n
const hash = async (value: unknown) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(json(value)))), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('')
function check(
  ok: unknown,
  message = 'Invalid record or missing reference in backup. Choose a complete original file.',
): asserts ok {
  if (!ok) throw new LibraryError(message)
}
const versionSQL = 'coalesce((SELECT version FROM library_versions WHERE player_id=?),0)'
async function revision(db: DB, owner: string) {
  return (await db
    .prepare('SELECT ' + versionSQL + ' AS n')
    .bind(owner)
    .first<{ n: number }>())!.n
}
async function readTables(db: DB, owner: string) {
  const data = {} as Tables
  let size = 0
  for (const table of tables) {
    const rows: Row[] = []
    const limit =
      table === 'mistake_games' || table === 'player_mistakes' || table === 'library_encounters' ? 16 : 500
    for (;;) {
      const part = await db
        .prepare(
          'SELECT ' +
            columns[table].split(' ').join(',') +
            ' FROM ' +
            table +
            ' WHERE player_id=? ORDER BY 1 LIMIT ? OFFSET ?',
        )
        .bind(owner, limit, rows.length)
        .all<Row>()
      size += bytes(json(part.results)).length
      check(size <= max, 'Library exceeds the 12 MiB recovery limit. No data was truncated.')
      rows.push(...part.results)
      if (part.results.length < limit) break
    }
    data[table] = rows
  }
  return data
}
function counts(data: Tables) {
  return {
    ...Object.fromEntries(tables.map((t) => [t, data[t].length])),
    attempts: data.library_events.filter((e) => e.kind === 'move').length,
    retired: data.player_mistakes.filter((m) => m.retired).length,
  }
}
export async function snapshot(db: DB, owner: string, ticket?: string) {
  const version = await revision(db, owner)
  const data = await readTables(db, owner)
  const analysis = []
  let size = bytes(json(data)).length
  for await (const chunk of exportAnalysis(db, owner)) {
    size += bytes(json(chunk)).length
    check(size <= max, 'Backup exceeds 12 MiB. No partial file generated.')
    analysis.push(chunk)
  }
  const payload = { format, version: 3, created: Date.now(), counts: counts(data), data, analysis }
  const file = { ...payload, checksum: await hash(payload) }
  const length = bytes(json(file)).length
  check(length <= max, 'Backup exceeds 12 MiB.')
  const safety = crypto.randomUUID()
  const saved = await db
    .prepare(
      `INSERT INTO library_versions(player_id,generated,bytes,safety)
 SELECT ?,?,?,? WHERE ${versionSQL}=? ON CONFLICT(player_id) DO UPDATE SET generated=excluded.generated,bytes=excluded.bytes,safety=excluded.safety RETURNING version`,
    )
    .bind(owner, payload.created, length, await hash([safety, version, ticket]), owner, version)
    .first()
  check(saved, 'Library changed during export. Try again when analysis is idle.')
  return { file, safety, version, length }
}
function validateAnswers(fen: string, answers: Row[], hints: string[]) {
  check(Array.isArray(answers) && answers.length > 0 && answers.length <= 32 && answers.some((a) => a.points > 0))
  unique(answers, (a) => a.uci)
  for (const a of answers) {
    const move = legalUci(fen, a.uci)
    check(
      move &&
        move.san === a.san &&
        Number.isFinite(a.points) &&
        str(a.feedback) &&
        Array.isArray(a.line) &&
        a.line[0] === a.san &&
        a.line.length <= 24 &&
        a.line.every((v: unknown) => str(v, 32)),
    )
    const board = new Chess(fen)
    for (const san of a.line) check(board.move(san).san === san)
  }
  check(Array.isArray(hints) && hints.length === 2 && hints.every((s) => str(s)))
}
function unique(rows: Row[], key: (r: Row) => string) {
  const map = new Map(rows.map((r) => [key(r), r]))
  check(map.size === rows.length, 'Duplicate identities in backup.')
  return map
}
async function validate(data: Tables) {
  const legacyPositions = new Set<Row>()
  for (const t of tables) {
    const fields = columns[t].split(' ')
    check(Array.isArray(data[t]))
    for (const r of data[t]) {
      if (t === 'player_mistakes' && r && !Object.hasOwn(r, 'identified_by') && !Object.hasOwn(r, 'observations_json')) {
        legacyPositions.add(r)
        r.identified_by = 'self'
      }
      if (t === 'player_mistakes' && r && Object.hasOwn(r, 'observations_json')) {
        const extra = JSON.parse(r.observations_json)
        check(Array.isArray(extra) && extra.every(validMistakeFields) && typeof r.notes === 'string')
        r.notes = [r.notes, ...extra.map((item) => item.notes)].filter(Boolean).join('\n\n')
        delete r.observations_json
      }
      check(
        r &&
          Object.keys(r).length === fields.length &&
          fields.every((k) => Object.hasOwn(r, k) && (r[k] === null || typeof r[k] === 'string' || int(r[k]))),
      )
      for (const field of fields) if (field === 'id' || field.endsWith('_id')) check(id(r[field]))
    }
    if (fields.includes('id')) unique(data[t], (r) => r.id)
  }
  check(Object.keys(data).length === tables.length)
  const games = new Map<string, ReturnType<typeof parseReviewGame>>()
  unique(data.mistake_games, (r) => r.identity)
  const sides = new Map(data.mistake_games.map((g) => [g.id, g.side]))
  for (const g of data.mistake_games) {
    check(typeof g.pgn === 'string' && bytes(g.pgn).length <= 250000)
    const parsed = parseReviewGame(g.pgn, 0, { legacyStandalone: !!g.standalone })
    const keys = await gameIdentity(parsed)
    check(
      keys.identity === g.identity &&
        keys.fingerprint === g.fingerprint &&
        keys.source === g.source_key &&
        keys.context === g.context_key &&
        Number(parsed.standalone) === g.standalone &&
        isColor(g.side) &&
        parsed.metadata.date === g.played_date,
    )
    const meta = JSON.parse(g.metadata_json)
    check(
      meta &&
        typeof meta === 'object' &&
        typeof meta.white === 'string' &&
        typeof meta.black === 'string' &&
        Object.entries(meta).every(([k, v]) => v === parsed.metadata[k as keyof typeof parsed.metadata]),
    )
    games.set(g.id, parsed)
  }
  const positions = unique(data.player_mistakes, (r) => r.id)
  unique(data.player_mistakes, (r) => r.game_id + '/' + r.ply)
  for (const m of data.player_mistakes) {
    check(m.identified_by === 'practice' || Object.hasOwn(sources, m.identified_by))
    if (legacyPositions.has(m) && games.get(m.game_id)?.questions.some((q) => q.ply === m.ply && q.kind === 'practice'))
      m.identified_by = 'practice'
    const p = games.get(m.game_id)?.positions.find((v) => v.ply === m.ply)
    const src = games.get(m.source_game_id)?.positions.find((v) => v.ply === m.ply)
    check(
      p &&
        src &&
        p.color === sides.get(m.game_id) &&
        positionKey(p.fen) === positionKey(m.fen) &&
        positionKey(src.fen) === positionKey(m.fen) &&
        str(m.notes, 1_600_000) &&
        str(m.prompt) &&
        isLabel(m.mistake_type, mistakeTypes) &&
        isLabel(m.thinking_error, thinkingErrors),
    )
    check(games.get(m.game_id)?.standalone || m.played === p.played)
    check(m.played === null ? m.played_san === null : legalUci(m.fen, m.played)?.san === m.played_san)
    check(m.rule || !m.streak)
    check(
      [0, 1].includes(m.rule) &&
        [0, 1].includes(m.retired) &&
        int(m.streak) &&
        int(m.revision) &&
        int(m.schedule_revision) &&
        (m.due === null ? !m.rule : validDate(m.due)),
    )
    validateAnswers(m.fen, JSON.parse(m.answers_json), JSON.parse(m.hints_json))
  }
  check(data.library_preferences.length <= 1 && data.mistake_practice_sessions.length <= 1)
  for (const p of data.library_preferences) check(validZone(p.zone) && int(p.daily) && p.daily <= 1000000)
  unique(data.library_sets, (r) => r.name)
  for (const p of data.library_sets) {
    check(str(p.name, 80) && p.name.trim())
    checkSet(JSON.parse(p.settings))
  }
  unique(data.coach_flags, (r) => r.mistake_id)
  for (const f of data.coach_flags)
    check(positions.has(f.mistake_id) && ['open', 'discussed'].includes(f.state) && str(f.question, 300))
  check(data.coach_settings.length <= 1)
  for (const c of data.coach_settings)
    check(
      str(c.lesson, 10) &&
        (!c.lesson || validDate(c.lesson)) &&
        str(c.layout, 1000) &&
        validLayout(JSON.parse(c.layout)),
    )
  unique(data.performance_views, (r) => r.dashboard + '/' + r.name)
  for (const v of data.performance_views)
    check(
      ['training', 'playing'].includes(v.dashboard) &&
        str(v.name, 80) &&
        str(v.settings, 16000) &&
        validSettings(JSON.parse(v.settings), v.dashboard === 'training'),
    )
  for (const h of data.performance_history)
    check(
      positions.has(h.mistake_id) &&
        int(h.at) &&
        ['baseline', 'added', 'change'].includes(h.kind) &&
        [...masteryLevels, 'Retired'].includes(h.level) &&
        isLabel(h.category, mistakeTypes) &&
        isLabel(h.thinking, thinkingErrors),
    )
  const sessions = unique(data.library_sessions, (r) => r.id)
  for (const s of sessions.values())
    check(
      Object.hasOwn(modes, s.mode) &&
        int(s.started) &&
        int(s.expires) &&
        s.expires - s.started === 28800000 &&
        (s.ended === null || int(s.ended)),
    )
  const encounters = unique(data.library_encounters, (r) => r.id)
  unique(data.library_encounters, (r) => r.session_id + '/' + r.number)
  for (const e of encounters.values()) {
    const c = JSON.parse(e.context)
    check(
      e.number > 0 &&
        sessions.has(e.session_id) &&
        positions.get(e.mistake_id)?.fen === c.fen &&
        int(e.started) &&
        int(e.activity) &&
        validDate(e.day) &&
        int(e.hints) &&
        e.hints <= 2 &&
        int(e.wrong) &&
        int(e.number) &&
        (e.elapsed === null || int(e.elapsed)) &&
        ['', 'revealed', 'solved'].includes(e.outcome),
    )
    check(e.schedule === null || str(e.schedule, 2048))
    check(isLabel(c.type, mistakeTypes) && isLabel(c.thinking, thinkingErrors))
    validateAnswers(c.fen, c.answers, c.hints)
    if (e.schedule) {
      const a = JSON.parse(e.schedule)
      check(
        validDate(a.after.due) &&
          int(a.after.streak) &&
          a.after.rule === 1 &&
          int(a.before.streak) &&
          int(a.after.days) &&
          [0, 1].includes(a.before.rule) &&
          (a.before.due === null || validDate(a.before.due)),
      )
    }
  }
  unique(data.library_events, (r) => r.encounter_id + '/' + r.seq)
  for (const a of data.library_events) {
    const e = encounters.get(a.encounter_id),
      v = JSON.parse(a.data)
    check(e && int(a.seq) && int(a.at) && ['hint', 'move', 'retry', 'reveal'].includes(a.kind) && int(v.elapsed))
    if (a.kind === 'move') {
      const c = JSON.parse(e.context)
      const move = legalUci(c.fen, v.uci)
      check(move && move.san === v.san)
      if (v.alternative === true) {
        check(v.correct === true && e.outcome === 'solved' &&
          !c.answers.some((x: Row) => x.uci === v.uci) &&
          reviewAttempt(move, c.answers, v.checks).alternative === true)
      } else check(v.correct === c.answers.some((x: Row) => x.uci === v.uci && x.points > 0))
    }
    if (a.kind === 'hint') check([1, 2].includes(v.stage))
  }
  const active = data.mistake_practice_sessions[0]
  check(
    data.library_sessions.every((s) => s.ended || s.expires <= Date.now() || s.id === active?.id),
    'Missing unfinished session data.',
  )
  unique(data.mistake_practice_order, (r) => r.mistake_id)
  for (const [i, row] of data.mistake_practice_order.entries())
    check(active && row.number === i + 1 && positions.has(row.mistake_id))
  if (active) {
    const s = JSON.parse(active.state_json),
      c = s.current
    const pos = positions.get(data.mistake_practice_order[c.number - 1]?.mistake_id)
    check(s.retired === undefined || (typeof s.retired === 'boolean' && (!s.retired || s.mode === 'custom')))
    check(
      [s.assisted, s.retries, s.elapsed, s.wrong, c.wrong].every((v) => v === undefined || int(v)) &&
        (c.scheduled === undefined || typeof c.scheduled === 'boolean'),
    )
    check(
      int(active.expires_at) &&
        int(active.revision) &&
        pos &&
        int(c.number) &&
        int(c.hintStage) &&
        c.hintStage <= 2 &&
        typeof c.tried === 'boolean' &&
        str(c.feedback) &&
        ['', 'solved', 'revealed'].includes(c.outcome) &&
        [s.solved, s.firstTry, s.reveals, s.hints].every(int),
    )
    if (s.mode !== undefined)
      check(
        typeof s.mode === 'string' &&
          Object.hasOwn(modes, s.mode) &&
          !sessions.get(active.id)?.ended &&
          sessions.get(active.id)?.mode === s.mode &&
          sessions.get(active.id)?.expires === active.expires_at,
      )
    if (s.mode !== undefined) {
      const encounter = data.library_encounters.find((e) => e.session_id === active.id && e.number === c.number)
      check(
        encounter &&
          encounter.mistake_id === pos.id &&
          encounter.outcome === c.outcome &&
          encounter.hints === c.hintStage &&
          !!encounter.schedule === !!c.scheduled,
      )
    }
    check(active.expires_at <= Date.now() + 28800000 && s.solved + s.reveals <= data.mistake_practice_order.length)
    if (c.review !== undefined) {
      check(c.review && str(c.review.message, 300) &&
        (c.review.thinking === undefined || isLabel(c.review.thinking, thinkingErrors)) &&
        (c.review.reply === undefined || legalUci(c.shownFen, c.review.reply)) &&
        (c.review.alternative === undefined || (c.review.alternative === true && c.outcome === 'solved')))
    }
    if (c.shownFen !== undefined) {
      const answers = JSON.parse(pos.answers_json)
      check(
        str(c.shownFen, 128) &&
          (c.shownUci
            ? legalUci(pos.fen, c.shownUci)?.after === c.shownFen
            : s.mode === undefined && answers.some((a: Row) => legalUci(pos.fen, a.uci)?.after === c.shownFen)),
      )
    }
  }
}

function writeRows(db: DB, owner: string, table: Table, rows: Row[], out: D1Statement[]) {
  const fields = columns[table].split(' ')
  const key =
    table === 'mistake_practice_sessions'
      ? ''
      : table === 'coach_flags'
        ? ',mistake_id'
        : fields.includes('id')
          ? ',id'
          : table === 'mistake_practice_order'
            ? ',number'
            : ''
  const sql =
    'INSERT INTO ' +
    table +
    '(player_id,' +
    fields.join(',') +
    ') SELECT ?,' +
    fields.map((k) => "json_extract(value,'$." + k + "')").join(',') +
    ' FROM json_each(?) WHERE true ON CONFLICT(player_id' +
    key +
    ') DO UPDATE SET ' +
    fields.map((k) => k + '=excluded.' + k).join(',')
  let chunk: Row[] = [],
    length = 0
  const flush = () => {
    if (chunk.length) out.push(db.prepare(sql).bind(owner, json(chunk)))
    chunk = []
    length = 0
  }
  for (const row of rows) {
    const n = bytes(json(row)).length
    if (n + length > 500000) flush()
    chunk.push(row)
    length += n + 1
  }
  flush()
}

// Two copies of a resumed session can independently answer the same slot.
// Keep shared event IDs once and put a distinct continuation in a historical
// encounter keyed by its first independent event, stable on repeated merges.
function splitDivergentHistory(current: Tables, data: Tables, now: number, takeLive: boolean) {
  const bySlot = new Map(current.library_encounters.map((e) => [e.session_id + '/' + e.number, e]))
  const known = new Map(current.library_events.map((e) => [e.id, e]))
  const group = new Map<string, Row[]>()
  for (const event of data.library_events) {
    const events = group.get(event.encounter_id) ?? []
    events.push(event)
    group.set(event.encounter_id, events)
  }
  const sessions = new Map(data.library_sessions.map((s) => [s.id, s]))
  for (const row of data.library_encounters) {
    const other = bySlot.get(row.session_id + '/' + row.number)
    if (!other) continue
    const events = (group.get(row.id) ?? []).sort((a, b) => a.seq - b.seq)
    const independent = events.filter((e) => !known.has(e.id) || known.get(e.id)?.encounter_id !== row.id)
    const active = current.mistake_practice_sessions[0]?.id === row.session_id
    if (other.id === row.id && (!independent.length || (!other.outcome && !active))) continue
    if (
      other.id === row.id &&
      takeLive &&
      active &&
      !other.outcome &&
      !current.library_events.some((e) => e.encounter_id === other.id && !events.some((x) => x.id === e.id))
    )
      continue
    if (takeLive && data.mistake_practice_sessions[0]?.id === row.session_id)
      throw new LibraryError(
        'The same unfinished session has different answers. Keep the current session or recover the copy separately.',
      )
    const fork = independent[0]?.id ?? row.id
    check(!sessions.has(fork))
    const session = sessions.get(row.session_id)!
    data.library_sessions.push({ ...session, id: fork, ended: session.ended ?? Math.min(now, session.expires) })
    row.id = fork
    row.session_id = fork
    if (other.schedule === row.schedule) row.schedule = null
    for (const event of independent) event.encounter_id = fork
    row.wrong = independent.filter((e) => e.kind === 'move' && !JSON.parse(e.data).correct).length
    row.elapsed = independent.reduce((sum, e) => sum + JSON.parse(e.data).elapsed, 0)
  }
}
async function restore(db: DB, owner: string, input: Row, file: Row) {
  const { checksum, ...payload } = file
  check(
    file.format === format && file.version === 3,
    'Unsupported backup. Choose a ChessBadger version 3 library file.',
  )
  check(
    int(file.created) && checksum === (await hash(payload)),
    'Checksum failed. Choose an intact copy of your file.',
  )
  const data: Tables = file.data
  // Pre-dashboard v3 archives have neither collection. Verify their original checksum first.
  const legacy = !Object.hasOwn(data, 'performance_views') && !Object.hasOwn(data, 'performance_history')
  if (legacy) {
    data.performance_views = []
    data.performance_history = []
  }
  const preCoach = !Object.hasOwn(data, 'coach_flags') && !Object.hasOwn(data, 'coach_settings')
  if (preCoach) {
    data.coach_flags = []
    data.coach_settings = []
  }
  const expectedCounts: Record<string, number> = counts(data)
  if (preCoach) {
    delete expectedCounts.coach_flags
    delete expectedCounts.coach_settings
  }
  if (legacy) {
    delete expectedCounts.performance_views
    delete expectedCounts.performance_history
  }
  check(
    Array.isArray(file.analysis) && json(expectedCounts) === json(file.counts),
    'Incomplete backup. Check the original file.',
  )
  await validate(data)
  const version = await revision(db, owner)
  const current = await readTables(db, owner)
  const replace = input.replace === true,
    incoming = input.incoming === true,
    schedule = input.schedule === true
  const now = Date.now()
  const ticket = await hash([
    owner,
    input.id,
    version,
    checksum,
    replace,
    incoming,
    schedule,
    data.mistake_practice_sessions[0]?.expires_at > now,
    current.mistake_practice_sessions[0]?.expires_at > now,
  ])
  const plan = [guard(db, versionSQL + '=?', owner, version)]
  plan.push(db.prepare('INSERT INTO library_guard VALUES(1)'))
  const oldCount = tables.reduce((n, t) => n + current[t].length, 0)
  const stats = {
    additions: 0,
    duplicates: 0,
    changes: 0,
    conflicts: 0,
    removals: replace ? oldCount : 0,
    preserved: replace ? 0 : oldCount,
  }
  const remove = (t: string) => db.prepare('DELETE FROM ' + t + ' WHERE player_id=?').bind(owner)
  if (replace) for (const t of [...tables].reverse()) plan.push(remove(t))
  if (replace || incoming) plan.push(remove('analysis_settings'))
  const games = new Map<string, string>(),
    positions = new Map<string, string>()
  const targets = new Map<string, { pgn: string; standalone: number }>()
  const live = data.mistake_practice_sessions[0]
  const prior = current.mistake_practice_sessions[0]
  const closed = live && current.library_sessions.find((s) => s.id === live.id)?.ended
  const takeLive =
    live && live.expires_at > now && (replace || (!closed && (!prior || prior.expires_at <= now || incoming)))
  if (!replace && takeLive && prior && prior.id !== live.id)
    plan.push(
      db
        .prepare('UPDATE library_sessions SET ended=min(?,expires) WHERE player_id=? AND id=?')
        .bind(now, owner, prior.id),
    )
  if (!replace) splitDivergentHistory(current, data, now, !!takeLive)

  const conflicts = new Set<string>()
  if (!replace && prior && live && prior.id !== live.id && prior.expires_at > now && live.expires_at > now) {
    stats.conflicts++
    conflicts.add('unfinished session')
  }
  if (!replace && takeLive && prior) plan.push(remove('mistake_practice_sessions'))
  for (const t of tables) {
    if (legacy && t === 'performance_history') continue
    const active = t.startsWith('mistake_practice_')
    if (active && !takeLive) {
      if (!replace && prior && prior.id === live?.id) stats.duplicates += data[t].length
      continue
    }
    // A suggested browser zone on a newly claimed destination should not
    // override the saved zone and count in a recovery file.
    const newAccount =
      t === 'library_preferences' &&
      !current.mistake_games.length &&
      !current.library_sets.length &&
      !current.library_sessions.length &&
      data[t].length > 0
    const existing = replace || active || newAccount ? [] : current[t]
    const byId = new Map(existing.map((r) => [r.id, r]))
    const identity = (r: Row) =>
      t === 'coach_flags'
        ? r.mistake_id
        : t === 'player_mistakes'
          ? r.game_id + '/' + r.ply
          : t === 'mistake_games'
            ? r.identity
            : t === 'performance_views'
              ? r.dashboard + '/' + r.name
              : t === 'library_sets'
                ? r.name
                : r.id
    const byIdentity = new Map(existing.map((r) => [identity(r), r]))
    const rows: Row[] = []
    for (const row of data[t]) {
      if (t === 'player_mistakes') {
        row.game_id = games.get(row.game_id)
        row.source_game_id = games.get(row.source_game_id)
      }
      if (row.mistake_id) row.mistake_id = positions.get(row.mistake_id)
      const same = t === 'coach_flags' ? undefined : byId.get(row.id),
        other = byIdentity.get(identity(row))
      const match = same ?? other
      check(!same || !other || same === other, 'Conflicting portable identities. Use a new account.')
      if (t === 'mistake_games') {
        check(
          !match ||
            (match.identity === row.identity && match.fingerprint === row.fingerprint && match.side === row.side),
          'Incompatible game or reviewed side. Restore to a new account.',
        )
        const target = match?.id ?? row.id
        games.set(row.id, target)
        const g = match && !incoming ? match : row
        targets.set(target, { pgn: g.pgn, standalone: g.standalone })
      }
      if (t === 'player_mistakes') {
        check(
          !match || (identity(match) === identity(row) && positionKey(match.fen) === positionKey(row.fen)),
          'Position conflict. Restore to a new account.',
        )
        positions.set(row.id, match?.id ?? row.id)
      }
      if (
        t === 'library_sessions' &&
        !row.ended &&
        row.expires > now &&
        (!takeLive || live.id !== row.id) &&
        !match
      )
        row.ended = now
      if (!match) {
        stats.additions++
        rows.push(row)
        continue
      }
      if (row.id) row.id = match.id
      const differs = () => columns[t].split(' ').some((k) => row[k] !== match[k])
      if (!differs()) {
        stats.duplicates++
        continue
      }
      check(t !== 'library_events', 'An event ID has conflicting content.')
      stats.conflicts++
      conflicts.add(t)
      if (t === 'player_mistakes') {
        const keys = ['due', 'rule', 'streak', 'schedule_revision']
        for (const k of columns[t].split(' ')) if (!(keys.includes(k) ? schedule : incoming)) row[k] = match[k]
      } else if (t === 'library_encounters') {
        check(
          row.session_id === match.session_id &&
            row.mistake_id === match.mistake_id &&
            row.number === match.number,
        )
        // Conflict preferences cannot downgrade a completed encounter.
        if (
          match.outcome ||
          row.activity < match.activity ||
          (row.activity === match.activity && !row.outcome && row.wrong <= match.wrong && row.hints <= match.hints)
        )
          continue
      } else if (t === 'library_sessions') {
        check(match.started === row.started && match.mode === row.mode)
        if (!incoming || (match.ended && !row.ended) || (prior?.id === row.id && !takeLive)) continue
      } else if (!incoming) continue
      if (differs()) {
        rows.push(row)
        stats.changes++
      }
    }
    writeRows(db, owner, t, rows, plan)
    const expected =
      existing.length +
      rows.filter((r) => (t === 'coach_flags' ? !byIdentity.has(identity(r)) : !byId.has(r.id)) || active).length
    plan.push(guard(db, '(SELECT count(*) FROM ' + t + ' WHERE player_id=?)=?', owner, expected))
  }
  // No historical dates can be inferred for a pre-dashboard archive.
  if (legacy)
    plan.push(
      db
        .prepare(
          `INSERT INTO performance_history
    SELECT player_id,id,id,unixepoch()*1000,'baseline',mistake_type,thinking_error,level FROM performance_inventory p
    WHERE p.player_id=? AND NOT EXISTS(SELECT 1 FROM performance_history h WHERE h.player_id=p.player_id AND h.mistake_id=p.id)`,
        )
        .bind(owner),
    )
  plan.push(db.prepare('DELETE FROM library_guard WHERE ok=1'))
  const analysis = await planAnalysisRestore(db, owner, file.analysis, games, targets)
  plan.push(...analysis.statements)
  check((await revision(db, owner)) === version, 'Library changed. Pause analysis and preview again.')
  const preview = {
    ...stats,
    ticket,
    created: file.created,
    // Preserve the raw record counts in the checksummed backup format.
    games: data.mistake_games.filter((g) => !g.standalone).length,
    counts: file.counts,
    analysis: analysis.counts,
    conflictTypes: [...conflicts],
    session: takeLive
      ? 'Resume from file'
      : !replace && prior?.expires_at > now
        ? 'Keep current session'
        : 'History only',
  }
  if (input.op === 'preview') return preview
  check(input.op === 'commit' && ticket === input.ticket, 'Library or choices changed. Preview again.')
  if (replace) {
    check(
      input.confirm === 'REPLACE' && input.ack === true && id(input.safety),
      'Download and save a fresh safety copy before replacing.',
    )
    plan.unshift(
      guard(
        db,
        'EXISTS(SELECT 1 FROM library_versions WHERE player_id=? AND safety=?)',
        owner,
        await hash([input.safety, version, ticket]),
      ),
    )
  }
  plan.push(
    db
      .prepare(
        'INSERT INTO library_versions(player_id,generation,version) VALUES(?,1,1) ON CONFLICT(player_id) DO UPDATE SET generation=generation+1,version=version+1,safety=NULL',
      )
      .bind(owner),
    db.prepare('DELETE FROM library_uploads WHERE player_id=? AND id=?').bind(owner, input.id),
  )
  try {
    await db.batch(plan)
  } catch {
    throw new LibraryError(
      'Restore could not be confirmed. Refresh and check for changes or conflicting history before retrying.',
    )
  }
  return preview
}
export async function backupAction(db: DB, owner: string, input: Row) {
  const { op, id: key, part, value } = input
  if (op === 'export') return snapshot(db, owner, input.ticket)
  check(id(key), 'Invalid upload.')
  await db.prepare('DELETE FROM library_uploads WHERE expires<=?').bind(Date.now()).run()
  if (op === 'cancel') {
    await db.prepare('DELETE FROM library_uploads WHERE player_id=? AND id=?').bind(owner, key).run()
    return { ok: true }
  }
  if (op === 'part') {
    check(int(part) && part < 56 && str(value, 240000))
    await db
      .prepare('INSERT OR REPLACE INTO library_uploads VALUES(?,?,?,?,?)')
      .bind(owner, key, part, value, Date.now() + 3600000)
      .run()
    return { ok: true }
  }
  check(int(input.parts) && input.parts > 0 && input.parts <= 56)
  let source = '',
    size = 0
  for (let i = 0; i < input.parts; i += 6) {
    const rows = await db
      .prepare(
        'SELECT part,payload FROM library_uploads WHERE player_id=? AND id=? AND part>=? ORDER BY part LIMIT 6',
      )
      .bind(owner, key, i)
      .all<{ part: number; payload: string }>()
    check(
      rows.results.length === Math.min(input.parts - i, 6) && rows.results.every((r, j) => r.part === i + j),
      'Missing or expired upload. Select the file again.',
    )
    for (const r of rows.results) {
      size += bytes(r.payload).length
      check(size <= max, 'File exceeds 12 MiB.')
      source += r.payload
    }
  }
  try {
    return await restore(db, owner, input, JSON.parse(source))
  } catch (e) {
    if (e instanceof LibraryError) throw e
    throw new LibraryError('Invalid or truncated backup. Check the original file and analysis records.')
  }
}
