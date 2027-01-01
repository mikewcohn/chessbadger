import { mateReview, reviewAttempt, type PracticeReview } from '../../src/lib/practiceReview.ts'
import { addDays, localDay, masteryLevels, statuses, schedule, type Mode } from '../../src/lib/reviewSchedule.ts'
import { emptyFilters } from '../../src/lib/mistakeLibrary.ts'
import type { PracticeEnv } from './practice.ts'
import { LibraryError } from './mistakeImport.ts'
import { parsePgn } from '../../src/lib/pgn.ts'
import { legalUci } from '../../src/lib/mistakePgn.ts'
import {
  isColor,
  isLabel,
  sources,
  mistakeTypes,
  pageSize,
  thinkingErrors,
  validDate,
  type Color,
  type Detail,
  type Entry,
  type Filters,
  type Question,
  type ReviewGame,
} from '../../src/lib/mistakeLibrary.ts'

type Database = PracticeEnv['DB']
type Inputs = (string | number | null)[]
const join = 'FROM player_mistakes m JOIN mistake_games g ON g.player_id = m.player_id AND g.id = m.game_id'
const opponent =
  "CASE g.side WHEN 'w' THEN json_extract(g.metadata_json, '$.black') ELSE json_extract(g.metadata_json, '$.white') END"
const columns = `m.id, m.ply, g.side, g.played_date, ${opponent} AS opponent, m.mistake_type,
  m.thinking_error, m.notes, m.revision, m.due,m.rule,m.streak,m.retired,m.schedule_revision`

type ListRow = {
  due: string | null
  rule: number
  streak: number
  retired: number
  schedule_revision: number
  id: string
  ply: number
  side: Color
  played_date: string | null
  opponent: string
  mistake_type: string
  thinking_error: string
  notes: string
  revision: number
}
type DetailRow = ListRow & {
  fen: string
  played: string | null
  played_san: string | null
  hints_json: string
  answers_json: string
  prompt: string
  pgn: string
  standalone: number
  metadata_json: string
}

const entry = (row: ListRow): Entry => ({
  due: row.due,
  rule: row.rule,
  streak: row.streak,
  retired: row.retired,
  scheduleRevision: row.schedule_revision,
  id: row.id,
  ply: row.ply,
  color: row.side,
  moveNumber: Math.ceil(row.ply / 2),
  date: row.played_date,
  opponent: row.opponent,
  type: row.mistake_type,
  thinking: row.thinking_error,
  notes: row.notes,
  revision: row.revision,
})

const firstPly = (fen: string) => {
  const [, side, , , , move] = fen.split(' ')
  return Number(move) * 2 - (side === 'w' ? 1 : 0)
}
// The full FEN includes the side and move number, so repeated positions remain distinct.
const previousMove = (pgn: string | null, fen: string) =>
  pgn ? parsePgn(pgn).mainline.moves.find((move) => move.after === fen)?.lan : undefined

const detail = (row: DetailRow): Detail => {
  const start = row.pgn.match(/^\s*\[FEN\s+"([^"]+)"/im)?.[1]
  return {
    ...entry(row),
    previousMove: row.standalone ? undefined : previousMove(row.pgn, row.fen),
    fen: row.fen,
    played: row.played,
    playedSan: row.played_san,
    hints: JSON.parse(row.hints_json),
    answers: JSON.parse(row.answers_json),
    prompt: row.prompt,
    raw: row.pgn,
    gameFocus: row.standalone ? 0 : row.ply - (start ? firstPly(start) : 1),
    standalone: Boolean(row.standalone),
    metadata: JSON.parse(row.metadata_json) as ReviewGame['metadata'],
  }
}

const safeText = (value: unknown, length: number): value is string =>
  typeof value === 'string' && value.length <= length
const safeId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)

export const filterQuery = (owner: string, input: unknown, today = localDay('UTC')) => {
  const f = { ...(input as Filters) }
  if (
    !f ||
    !safeText(f.search, 100) ||
    !safeText(f.opponent, 100) ||
    !Array.isArray(f.type) ||
    f.type.length > 10 ||
    !f.type.every((value) => isLabel(value, mistakeTypes)) ||
    !Array.isArray(f.thinking) ||
    f.thinking.length > 4 ||
    !f.thinking.every((value) => isLabel(value, thinkingErrors)) ||
    !Array.isArray(f.color) ||
    f.color.length > 2 ||
    !f.color.every(isColor) ||
    typeof f.from !== 'string' ||
    (f.from && !validDate(f.from)) ||
    typeof f.to !== 'string' ||
    (f.to && !validDate(f.to)) ||
    (f.from && f.to && f.from > f.to) ||
    !['include', 'only', 'exclude'].includes(f.unknown)
  )
    throw new LibraryError('Check your filters and date range.')
  if (
    (f.period !== undefined && !['any', 'this', 'last', 'custom'].includes(f.period)) ||
    (f.failed !== undefined && !['', 'ever', 'last'].includes(f.failed)) ||
    (f.never !== undefined && typeof f.never !== 'boolean') ||
    (f.practicedFrom && f.practicedTo && f.practicedFrom > f.practicedTo)
  )
    throw new LibraryError('Check practice filters.')
  if (f.period === 'this' || f.period === 'last') {
    const first = today.slice(0, 7) + '-01'
    f.from = f.period === 'this' ? first : addDays(first, -1).slice(0, 7) + '-01'
    f.to = addDays(addDays(f.from, 32).slice(0, 7) + '-01', -1)
    f.unknown = 'exclude'
  }
  const conditions = ['m.player_id = ?']
  const params: Inputs = [owner]
  for (const [column, values] of [
    ['m.mistake_type', f.type],
    ['m.thinking_error', f.thinking],
    ['g.side', f.color],
  ] as const) {
    if (!values.length) continue
    conditions.push(`${column} IN (${values.map(() => '?').join(',')})`)
    params.push(...values)
  }
  if (f.opponent.trim()) {
    conditions.push(`instr(lower(${opponent}), lower(?)) > 0`)
    params.push(f.opponent.trim())
  }
  if (f.search.trim()) {
    conditions.push(`instr(lower(${opponent} || ' ' || m.notes || ' ' || COALESCE(m.played_san, '') ||
      ' ' || m.mistake_type || ' ' || m.thinking_error || ' ' || COALESCE(g.played_date, '')), lower(?)) > 0`)
    params.push(f.search.trim())
  }
  if (f.unknown === 'only') conditions.push('g.played_date IS NULL')
  else {
    if (f.unknown === 'exclude' || f.from || f.to) conditions.push('g.played_date IS NOT NULL')
    if (f.from) {
      conditions.push('g.played_date >= ?')
      params.push(f.from)
    }
    if (f.to) {
      conditions.push('g.played_date <= ?')
      params.push(f.to)
    }
  }
  const due = [
    '(m.due IS NULL OR m.due<=?)',
    '(m.rule>0 AND m.due<?)',
    '(m.rule>0 AND m.due=?)',
    'm.due>?',
    'm.rule=0',
    'm.retired=1',
  ]
  const levels = ['m.rule=0', '(m.rule>0 AND m.streak<2)', 'm.streak BETWEEN 2 AND 3', 'm.streak>=4']
  for (const [choices, options, sql] of [
    [f.status, statuses, due],
    [f.levels, masteryLevels, levels],
  ] as const) {
    if (choices === undefined) continue
    if (!Array.isArray(choices) || choices.length > options.length || choices.some((v) => !options.includes(v)))
      throw new LibraryError('Check review filters.')
    if (choices.length)
      conditions.push(
        '(' +
          choices
            .map((v) => {
              const clause = sql[options.indexOf(v)]
              if (clause.includes('?')) params.push(today)
              return clause
            })
            .join(' OR ') +
          ')',
      )
  }
  if (!f.status?.includes('Retired')) conditions.push('m.retired=0')
  const history = 'FROM library_encounters e WHERE e.player_id=m.player_id AND e.mistake_id=m.id'
  const last = '(SELECT day ' + history + ' ORDER BY activity DESC,id DESC LIMIT 1)'
  const failed = "(e.wrong>0 OR e.outcome='revealed')"
  for (const n of [f.minimum, f.inactive])
    if (n !== undefined && (!Number.isSafeInteger(n) || n < 0 || n > 100000))
      throw new LibraryError('Check number filters.')
  if (f.failed === 'last')
    conditions.push('(SELECT ' + failed + ' ' + history + ' ORDER BY activity DESC,id DESC LIMIT 1)')
  if (f.minimum || f.failed === 'ever') {
    conditions.push('(SELECT count(*) ' + history + ' AND ' + failed + ')>=?')
    params.push(f.minimum || 1)
  }
  if (f.never) conditions.push(last + ' IS NULL')
  if (f.inactive) {
    conditions.push('(' + last + ' IS NULL OR ' + last + '<?)')
    params.push(addDays(today, -f.inactive))
  }
  for (const [date, op] of [
    [f.practicedFrom, '>='],
    [f.practicedTo, '<='],
  ] as const)
    if (date) {
      if (typeof date !== 'string' || !validDate(date)) throw new LibraryError('Check practice dates.')
      conditions.push(last + op + '?')
      params.push(date)
    }
  return { where: 'WHERE ' + conditions.join(' AND '), params }
}

export const listEntries = async (db: Database, owner: string, filters: unknown, page: unknown) => {
  if (typeof page !== 'number' || !Number.isSafeInteger(page) || page < 1 || page > 1_000_000) {
    throw new LibraryError('Invalid page number.')
  }
  const { where, params } = filterQuery(owner, filters, localDay((await preferences(db, owner)).zone))
  const count = await db
    .prepare(`SELECT count(*) AS total ${join} ${where}`)
    .bind(...params)
    .first<{ total: number }>()
  const total = count?.total ?? 0
  const currentPage = Math.min(page, Math.max(1, Math.ceil(total / pageSize)))
  const result = await db
    .prepare(
      `
    SELECT ${columns} ${join} ${where} ORDER BY g.played_date DESC, m.id DESC LIMIT ? OFFSET ?
  `,
    )
    .bind(...params, pageSize, (currentPage - 1) * pageSize)
    .all<ListRow>()
  const activePractice = await db
    .prepare('SELECT 1 FROM mistake_practice_sessions WHERE player_id = ? AND expires_at > ?')
    .bind(owner, Date.now())
    .first()
  return { total, page: currentPage, entries: result.results.map(entry), activePractice: Boolean(activePractice) }
}

const fetchEntry = (db: Database, owner: string, id: string) =>
  db
    .prepare(
      `
  SELECT ${columns}, m.fen, m.played, m.played_san, m.prompt, m.hints_json, m.answers_json,
    g.pgn, g.standalone, g.metadata_json ${join} WHERE m.player_id = ? AND m.id = ?
`,
    )
    .bind(owner, id)
    .first<DetailRow>()

export const getEntry = async (db: Database, owner: string, id: unknown) => {
  if (!safeId(id)) return null
  const row = await fetchEntry(db, owner, id)
  return row ? detail(row) : null
}

export const editEntry = async (db: Database, owner: string, input: Record<string, unknown>) => {
  const { id, type, thinking, notes, revision, source } = input
  if (
    !safeId(id) ||
    !isLabel(type, mistakeTypes) ||
    !isLabel(thinking, thinkingErrors) ||
    (source !== undefined && (typeof source !== 'string' || !Object.hasOwn(sources, source))) ||
    typeof notes !== 'string' ||
    typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) ||
    revision < 0
  ) {
    throw new LibraryError('Invalid classification, note or revision.')
  }
  // Earlier comments combined by migration 0099 can exceed the normal edit limit.
  if (notes.length > 4000 && notes.length > ((await fetchEntry(db, owner, id))?.notes.length ?? 0))
    throw new LibraryError('Comments can be up to 4,000 characters.')
  const result = await db
    .prepare(
      `
    UPDATE player_mistakes SET mistake_type = ?, thinking_error = ?, notes = ?,
      identified_by = CASE WHEN identified_by = 'practice' THEN identified_by ELSE coalesce(?, identified_by) END,
      revision = revision + 1
    WHERE player_id = ? AND id = ? AND revision = ? RETURNING revision
  `,
    )
    .bind(type, thinking, notes, source ?? null, owner, id, revision)
    .first<{ revision: number }>()
  if (!result) return (await fetchEntry(db, owner, id)) ? 'changed' : 'missing'
  return result
}

export const deleteEntry = async (db: Database, owner: string, id: unknown, confirmed: boolean) => {
  if (!safeId(id) || !(await fetchEntry(db, owner, id))) return false
  if (!confirmed) throw new LibraryError('Confirm permanent deletion of the mistake and all its practice history.')
  const contains = 'EXISTS(SELECT 1 FROM mistake_practice_order WHERE player_id=? AND mistake_id=?)'
  await db.batch([
    db
      .prepare(
        'UPDATE library_sessions SET ended=min(expires,?) WHERE player_id=? AND ended IS NULL AND ' + contains,
      )
      .bind(Date.now(), owner, owner, id),
    db.prepare('DELETE FROM mistake_practice_sessions WHERE player_id=? AND ' + contains).bind(owner, owner, id),
    db.prepare('DELETE FROM player_mistakes WHERE player_id=? AND id=?').bind(owner, id),
  ])
  return true
}

type Current = {
  review?: PracticeReview
  previousMove?: string | null
  scheduled?: boolean
  wrong?: number
  number: number
  tried: boolean
  hintStage: number
  outcome: '' | 'solved' | 'revealed'
  feedback: string
  shownFen?: string
  shownUci?: string
}
type PracticeState = {
  remaining?: string[]
  mode?: Mode
  retired?: boolean
  wrong?: number
  assisted?: number
  retries?: number
  elapsed?: number
  firstTry: number
  hints: number
  reveals: number
  solved: number
  current: Current
}
type Session = { single?: boolean; id: string; revision: number; state_json: string }
type PracticePosition = {
  retired: number
  opponent: string | null
  played_date: string | null
  mistake_type: string
  pgn: string | null
  due: string | null
  streak: number
  rule: number
  schedule_revision: number
  number: number
  mistake_id: string
  fen: string
  side: Color
  hints_json: string
  answers_json: string
}
const initialPosition = (number: number): Current => ({
  number,
  tried: false,
  hintStage: 0,
  outcome: '',
  feedback: '',
})

const nextPosition = (db: Database, owner: string, session: string, number: number) =>
  db
    .prepare(
      `
  SELECT ${opponent} AS opponent,g.played_date,m.mistake_type,m.due,m.streak,m.rule,m.retired,m.schedule_revision,o.number, o.mistake_id, m.fen, g.side, m.hints_json, m.answers_json,
    CASE WHEN NOT g.standalone AND (o.number <> json_extract(s.state_json, '$.current.number')
      OR json_type(s.state_json, '$.current.previousMove') IS NULL) THEN g.pgn END AS pgn
  ${join} JOIN mistake_practice_order o ON o.player_id = m.player_id AND o.mistake_id = m.id
  JOIN mistake_practice_sessions s ON s.player_id = o.player_id
  WHERE o.player_id = ? AND s.id = ? AND o.number >= ? AND (m.retired=0 OR json_extract(s.state_json,'$.retired')=1 OR
 (json_extract(s.state_json,'$.current.outcome')<>'' AND json_extract(s.state_json,'$.current.number')=o.number)) ORDER BY o.number LIMIT 1
`,
    )
    .bind(owner, session, number)
    .first<PracticePosition>()

const sessionCount = async (db: Database, owner: string, session: string) =>
  (
    await db
      .prepare(
        `
    SELECT count(*) AS total FROM mistake_practice_order o
    JOIN mistake_practice_sessions s ON s.player_id = o.player_id WHERE o.player_id = ? AND s.id = ?
  `,
      )
      .bind(owner, session)
      .first<{ total: number }>()
  )?.total ?? 0

const summary = (state: PracticeState, total: number) => ({
  total,
  firstTry: state.firstTry,
  hints: state.hints,
  reveals: state.reveals,
  solved: state.solved,
})

const hintsAt = (pos: PracticePosition) =>
  (JSON.parse(pos.hints_json) as Question['hints'])
    .map((text, index) => ({ number: index + 1, text }))
    .filter((hint) => hint.text.trim())

const practiceView = async (
  db: Database,
  owner: string,
  session: Session,
  state: PracticeState,
  pos: PracticePosition,
  total: number,
) => {
  const current = state.current
  const hints = hintsAt(pos)
  // Sessions saved before the move was recorded can recover it from the credited answers.
  const shownUci =
    current.shownUci ??
    (current.outcome && current.shownFen
      ? (JSON.parse(pos.answers_json) as Question['answers']).find(
          (answer) => answer.points > 0 && legalUci(pos.fen, answer.uci)?.after === current.shownFen,
        )?.uci
      : undefined)
  const move = legalUci(pos.fen, shownUci)
  return {
    mode: state.mode ?? 'custom',
    ...(session.single ? { single: true } : {}),
    session: session.id,
    revision: session.revision,
    number: pos.number,
    total,
    fen: current.shownFen ?? pos.fen,
    previousMove: current.previousMove ?? previousMove(pos.pgn, pos.fen),
    color: pos.side,
    opponent: pos.opponent,
    date: pos.played_date,
    ...(move
      ? {
          move: { uci: move.lan, san: move.san, color: move.color, moveNumber: Number(move.before.split(' ')[5]) },
        }
      : {}),
    nextHint: hints[current.hintStage]?.number ?? null,
    visibleHints: hints.slice(0, current.hintStage),
    outcome: current.outcome,
    tried: current.tried,
    feedback: current.feedback,
    review: current.review,
    ...(!current.outcome && move ? { mistakeId: pos.mistake_id } : {}),
    ...(current.outcome ? { detail: await getEntry(db, owner, pos.mistake_id) } : {}),
  }
}

const encounterContext = `json_object('fen',m.fen,'type',m.mistake_type,'thinking',m.thinking_error,
  'answers',json(m.answers_json),'hints',json(m.hints_json))`

function presentation(db: Database, owner: string, session: string, number: number, day: string, now: number) {
  return db
    .prepare(
      `INSERT OR IGNORE INTO library_encounters(player_id,id,session_id,mistake_id,number,started,activity,day,context)
 SELECT ?,?,?,m.id,?,?,?,?,${encounterContext}
 FROM mistake_practice_order o JOIN player_mistakes m ON o.player_id=m.player_id AND o.mistake_id=m.id
 WHERE o.player_id=? AND o.number=?`,
    )
    .bind(owner, crypto.randomUUID(), session, number, now, now, day, owner, number)
}
export const guard = (db: Database, condition: string, ...params: Inputs) =>
  db.prepare('INSERT INTO library_guard SELECT 0 WHERE NOT (' + condition + ')').bind(...params)

// Dashboard shortcuts and individual positions keep their state on the current
// encounter. They never claim or replace the player's resumable practice queue.
const shortcutPosition = (db: Database, owner: string, id: string) =>
  db.prepare(`SELECT ${opponent} AS opponent,g.played_date,m.mistake_type,m.due,m.streak,m.rule,
    m.retired,m.schedule_revision,e.number,m.id AS mistake_id,m.fen,g.side,m.hints_json,m.answers_json,
    CASE WHEN NOT g.standalone AND json_type(e.context,'$.single.current.previousMove') IS NULL THEN g.pgn END AS pgn,
    e.session_id AS id,json_extract(e.context,'$.revision') AS revision,json_extract(e.context,'$.single') AS state_json
    ${join} JOIN library_encounters e ON e.player_id=m.player_id AND e.mistake_id=m.id
    JOIN library_sessions s ON s.player_id=e.player_id AND s.id=e.session_id
    WHERE e.player_id=? AND e.session_id=? AND s.mode='custom' AND s.ended IS NOT NULL
      AND s.expires>? AND json_type(e.context,'$.single')='object' ORDER BY e.number DESC LIMIT 1`)
    .bind(owner,id,Date.now()).first<PracticePosition & Session>()

export const startPractice = async (
  db: Database,
  owner: string,
  filters: unknown,
  limit: unknown,
  input: Record<string, unknown> = {},
  selection?: { ids: string[]; version: number; shortcut?: boolean },
) => {
  const mode: Mode = input.mode === 'daily' ? 'daily' : 'custom'
  const now = Date.now(),
    pref = await preferences(db, owner),
    day = localDay(pref.zone, now)
  const daily = mode === 'daily'
  let { where, params } = filterQuery(owner, daily ? emptyFilters : filters, day)
  if (input.positionId !== undefined) {
    if (!safeId(input.positionId) || input.mode !== 'custom' || limit !== 1)
      throw new LibraryError('Choose one position for custom practice.')
    where += ' AND m.id = ?'
    params.push(input.positionId)
  }
  if (selection) {
    where += ' AND m.id IN (SELECT value FROM json_each(?))'
    params.push(JSON.stringify(selection.ids))
  }
  if (
    limit !== null &&
    (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000000)
  )
    throw new LibraryError('Choose a positive practice count or all matches.')
  const retired = !daily && !!(filters as Filters).status?.includes('Retired')
  const state: PracticeState = {
    mode,
    retired,
    firstTry: 0,
    hints: 0,
    reveals: 0,
    solved: 0,
    current: initialPosition(1),
    wrong: 0,
    assisted: 0,
    retries: 0,
    elapsed: 0,
  }
  if (selection?.shortcut) {
    const { results } = await db.prepare(`SELECT m.id ${join} ${where} ORDER BY random() LIMIT ?`)
      .bind(...params, limit === null ? -1 : (limit as number)).all<{ id: string }>()
    if (!results.length) throw new LibraryError('No active linked positions.')
    state.remaining = results.slice(1).map((row) => row.id)
    where = 'WHERE m.player_id=? AND m.id=?'
    params = [owner, results[0].id]
  }
  const session = { id: crypto.randomUUID(), revision: 0, state_json: JSON.stringify(state) }
  const expires = now + 8 * 3600000
  if (input.positionId !== undefined || selection?.shortcut) {
    try {
      await db.batch([
        ...(selection ? [guard(db, 'EXISTS(SELECT 1 FROM library_versions WHERE player_id=? AND version=?)',
          owner, selection.version)] : []),
        db.prepare("INSERT INTO library_sessions VALUES(?,?,'custom',?,?,?)")
          .bind(owner, session.id, now, expires, now),
        db.prepare(`INSERT INTO library_encounters(player_id,id,session_id,mistake_id,number,started,activity,day,context)
          SELECT ?,?,?,m.id,1,?,?,?,json_set(${encounterContext},'$.single',json(?),'$.revision',0)
          ${join} ${where} AND (m.retired=0 OR ?=1)`)
          .bind(owner, crypto.randomUUID(), session.id, now, now, day, session.state_json, ...params, Number(retired)),
        guard(db, 'EXISTS(SELECT 1 FROM library_encounters WHERE player_id=? AND session_id=?)', owner, session.id),
      ])
    } catch {
      throw new LibraryError('This position is unavailable. Refresh the matches and try again.')
    }
    const pos = await shortcutPosition(db, owner, session.id)
    if (!pos) throw new LibraryError('This position is no longer available.')
    return practiceView(db, owner, { ...session, single: state.remaining === undefined }, state, pos, 1 + (state.remaining?.length ?? 0))
  }
  const replace = typeof input.replace === 'string' ? input.replace : ''
  const priority = daily
    ? ' AND (m.due IS NULL OR m.due<=?) ORDER BY (m.rule=0),m.due,random()'
    : ' ORDER BY random()'
  const statements = [
    guard(
      db,
      'NOT EXISTS(SELECT 1 FROM mistake_practice_sessions WHERE player_id=? AND expires_at>? AND (id<>? OR revision<>?))',
      owner,
      now,
      replace,
      typeof input.replaceRevision === 'number' ? input.replaceRevision : -1,
    ),
    db
      .prepare('UPDATE library_sessions SET ended=min(expires,?) WHERE player_id=? AND ended IS NULL')
      .bind(now, owner),
    db.prepare('DELETE FROM mistake_practice_sessions WHERE player_id=?').bind(owner),
    db.prepare('INSERT INTO library_sessions VALUES(?,?,?,?,?,NULL)').bind(owner, session.id, mode, now, expires),
    db
      .prepare('INSERT INTO mistake_practice_sessions(player_id,id,expires_at,state_json) VALUES(?,?,?,?)')
      .bind(owner, session.id, expires, session.state_json),
    db
      .prepare(
        `INSERT INTO mistake_practice_order(player_id,number,mistake_id)
 SELECT ?,row_number() OVER(ORDER BY random()),chosen.id FROM (SELECT m.id ${join} ${where} ${priority} LIMIT ?) chosen`,
      )
      .bind(owner, ...params, ...(daily ? [day] : []), limit === null ? -1 : (limit as number)),
    presentation(db, owner, session.id, 1, day, now),
  ]
  if (selection)
    statements.unshift(
      guard(
        db,
        'EXISTS(SELECT 1 FROM library_versions WHERE player_id=? AND version=?)',
        owner,
        selection.version,
      ),
    )
  if (daily)
    statements.push(
      db
        .prepare(
          'INSERT INTO library_preferences VALUES(?,?,?) ON CONFLICT(player_id) DO UPDATE SET daily=excluded.daily',
        )
        .bind(owner, pref.zone, Number(limit)),
    )
  try {
    await db.batch(statements)
  } catch {
    throw new LibraryError('Could not start practice. Refresh the page and try again.')
  }
  const pos = await nextPosition(db, owner, session.id, 1)
  if (!pos) {
    await db.batch([
      db.prepare('DELETE FROM mistake_practice_sessions WHERE player_id=? AND id=?').bind(owner, session.id),
      db.prepare('DELETE FROM library_sessions WHERE player_id=? AND id=?').bind(owner, session.id),
    ])
    return { summary: summary(state, 0) }
  }
  return practiceView(db, owner, session, state, pos, await sessionCount(db, owner, session.id))
}

export const practiceAction = async (db: Database, owner: string, input: Record<string, unknown>) => {
  const resume = input.step === 'resume'
  if (!resume && !safeId(input.session)) return null
  const queue = await db
    .prepare(
      `
    SELECT id, revision, state_json FROM mistake_practice_sessions
    WHERE player_id = ? AND expires_at > ? ${resume ? '' : 'AND id = ?'}
  `,
    )
    .bind(owner, Date.now(), ...(resume ? [] : [input.session as string]))
    .first<Session>()
  const shortcut = !resume && !queue ? await shortcutPosition(db, owner, input.session as string) : null
  const session = shortcut ?? queue
  if (!session) return null
  const state: PracticeState = JSON.parse(session.state_json)
  if (shortcut) {
    state.mode = 'custom'
    session.single = state.remaining === undefined
    state.current.number = shortcut.number
  }
  const total = shortcut ? shortcut.number + (state.remaining?.length ?? 0) : await sessionCount(db, owner, session.id)
  const now = Date.now(),
    day = localDay((await preferences(db, owner)).zone, now)
  const statements = shortcut ? [
    guard(db, `EXISTS(SELECT 1 FROM library_encounters WHERE player_id=? AND session_id=? AND number=?
      AND json_extract(context,'$.revision')=?)`, owner, session.id, shortcut.number, session.revision),
    db.prepare('UPDATE library_sessions SET ended=? WHERE player_id=? AND id=?').bind(now, owner, session.id),
  ] : [
    guard(
      db,
      'EXISTS(SELECT 1 FROM mistake_practice_sessions WHERE player_id=? AND id=? AND revision=? AND expires_at>?)',
      owner,
      session.id,
      session.revision,
      now,
    ),
    db
      .prepare(
        "INSERT OR IGNORE INTO library_sessions SELECT player_id,id,'custom',expires_at-28800000,expires_at,NULL FROM mistake_practice_sessions WHERE player_id=?",
      )
      .bind(owner),
  ]
  const commit = async () => {
    try {
      await db.batch(statements)
    } catch {
      throw new LibraryError('Save failed or session changed. Resume to check progress before retrying.')
    }
  }
  const clearShortcut = () => db.prepare(`UPDATE library_encounters SET context=json_remove(context,'$.single','$.revision')
    WHERE player_id=? AND session_id=? AND number=?`).bind(owner, session.id, state.current.number)
  const finish = async () => {
    if (shortcut) statements.push(clearShortcut())
    else statements.push(
      db
        .prepare('UPDATE library_sessions SET ended=? WHERE player_id=? AND id=?')
        .bind(Date.now(), owner, session.id),
      db.prepare('DELETE FROM mistake_practice_sessions WHERE player_id=? AND id=?').bind(owner, session.id),
    )
    await commit()
    return {
      summary: summary(state, total),
      breakdown: {
        wrong: state.wrong ?? 0,
        assisted: state.assisted ?? 0,
        retries: state.retries ?? 0,
        elapsed: state.elapsed ?? null,
        unfinished: total - state.solved - state.reveals,
      },
    }
  }
  if (input.step === 'end' && (input.revision === undefined || input.revision === session.revision)) {
    if (
      !state.current.outcome &&
      typeof input.elapsed === 'number' &&
      Number.isSafeInteger(input.elapsed) &&
      input.elapsed >= 0 &&
      input.elapsed <= 300000
    ) {
      state.elapsed = (state.elapsed ?? 0) + input.elapsed
      statements.push(
        db
          .prepare(
            'UPDATE library_encounters SET activity=?,day=?,elapsed=coalesce(elapsed,0)+? WHERE player_id=? AND session_id=? AND number=?',
          )
          .bind(now, day, input.elapsed, owner, session.id, state.current.number),
      )
    }
    return finish()
  }
  let pos = shortcut ?? await nextPosition(db, owner, session.id, state.current.number)
  if (!pos) return finish()
  const previousNumber = state.current.number
  const firstAttempt = !state.current.tried && !state.current.outcome
  const delta =
    typeof input.elapsed === 'number' &&
    Number.isSafeInteger(input.elapsed) &&
    input.elapsed >= 0 &&
    input.elapsed <= 300000
      ? input.elapsed
      : 0
  if (
    resume ||
    input.revision !== session.revision ||
    input.number !== pos.number ||
    pos.number !== state.current.number
  ) {
    if (pos.number === state.current.number) return practiceView(db, owner, session, state, pos, total)
    state.current = initialPosition(pos.number)
  } else {
    const current = state.current
    if (input.step === 'next' && (current.outcome || (current.tried && current.shownFen))) {
      if (shortcut) {
        if (!state.remaining?.length) return finish()
        const id = state.remaining.shift()!
        statements.push(clearShortcut())
        state.current = initialPosition(current.number + 1)
        statements.push(
          db.prepare(`INSERT INTO library_encounters(player_id,id,session_id,mistake_id,number,started,activity,day,context)
            SELECT ?,?,?,m.id,?,?,?,?,json_set(${encounterContext},'$.single',json(?),'$.revision',?)
            FROM player_mistakes m WHERE m.player_id=? AND m.id=? AND (m.retired=0 OR ?=1)`)
            .bind(owner, crypto.randomUUID(), session.id, state.current.number, now, now, day,
              JSON.stringify(state), session.revision + 1, owner, id, Number(state.retired)),
          guard(db, 'EXISTS(SELECT 1 FROM library_encounters WHERE player_id=? AND session_id=? AND number=?)',
            owner, session.id, state.current.number),
        )
        await commit()
        const next = await shortcutPosition(db, owner, session.id)
        if (!next) throw new LibraryError('Position unavailable. Return to the report and try again.')
        return practiceView(db, owner, next, state, next, total)
      }
      pos = await nextPosition(db, owner, session.id, current.number + 1)
      if (!pos) return finish()
      state.current = initialPosition(pos.number)
    } else if (!current.outcome && input.step === 'tick') {
      if (!delta) return practiceView(db, owner, session, state, pos, total)
    } else if (!current.outcome && input.step === 'hint') {
      const hintCount = hintsAt(pos).length
      if (current.hintStage >= hintCount) throw new LibraryError('No more hints.')
      if (current.hintStage < hintCount) {
        current.hintStage += 1
        state.hints += 1
      }
    } else if (!current.outcome && input.step === 'retry') {
      current.feedback = ''
      delete current.review
      delete current.shownFen
      delete current.shownUci
    } else if (!current.outcome && input.step === 'reveal') {
      state.reveals += 1
      current.outcome = 'revealed'
      if (!current.shownFen) {
        const best = (JSON.parse(pos.answers_json) as Question['answers']).find((answer) => answer.points > 0)
        const move = legalUci(pos.fen, best?.uci)
        current.shownFen = move?.after
        current.shownUci = move?.lan
      }
    } else if (!current.outcome && input.step === 'move') {
      if (current.shownFen) throw new LibraryError('Choose Try again to return to the starting position.')
      const move = legalUci(pos.fen, input.uci)
      if (!move) throw new LibraryError('Choose a legal move.')
      current.shownFen = move.after
      current.shownUci = move.lan
      const answers = JSON.parse(pos.answers_json) as Question['answers']
      const answer = answers.find((item) => item.uci === move.lan)
      if (!answer || answer.points <= 0) {
        // Ask for local analysis before recording a miss or scheduling a review.
        // Never send the stored answers or hints with this request.
        if (input.check === true) {
          current.review = mateReview(move, !!answer)
          if (!current.review) return { analyze: true }
        } else current.review = reviewAttempt(move, answers, input.checks)
      }
      if ((answer && answer.points > 0) || current.review?.alternative) {
        state.solved += 1
        if (!current.tried && !current.hintStage) state.firstTry += 1
        current.outcome = 'solved'
        current.feedback = answer?.feedback ?? ''
      } else {
        current.tried = true
        current.feedback = 'Choose Try again to return to the starting position.'
      }
    } else {
      throw new LibraryError('That action is unavailable for this position.')
    }
  }
  const c = state.current
  if (!shortcut) statements.push(presentation(db, owner, session.id, pos.number, day, now))
  if (pos.number === previousNumber) {
    const event: Record<string, unknown> = { elapsed: delta }
    if (input.step === 'move') {
      const move = legalUci(pos.fen, input.uci)!
      Object.assign(event, { uci: move.lan, san: move.san, correct: c.outcome === 'solved' })
      if (c.review?.alternative) {
        event.alternative = true
        if (!move.san.endsWith('#')) event.checks = input.checks
      }
      if (!c.outcome) {
        state.wrong = (state.wrong ?? 0) + 1
        c.wrong = (c.wrong ?? 0) + 1
      } else if (c.tried) state.retries = (state.retries ?? 0) + 1
      else if (c.hintStage) state.assisted = (state.assisted ?? 0) + 1
    }
    if (input.step === 'hint') event.stage = c.hintStage
    let audit = null
    if (
      firstAttempt && !pos.retired && !c.scheduled &&
      (state.mode === 'daily' || state.mode === 'custom') &&
      (input.step === 'move' || input.step === 'reveal') &&
      // An encounter's activity day can change on a later retry. Recover the
      // original scheduling day from the immutable interval, including old backups.
      !(await db.prepare(`SELECT 1 FROM game_review_days
        WHERE player_id=?1 AND mistake_id=?2 AND day=?3
        UNION ALL
        SELECT 1 FROM library_encounters
        WHERE player_id=?1 AND mistake_id=?2 AND schedule IS NOT NULL
        AND date(json_extract(schedule,'$.after.due'), '-' || json_extract(schedule,'$.after.days') || ' days')=?3
        LIMIT 1`).bind(owner, pos.mistake_id, day).first())
    ) {
      const after = schedule(day, pos.streak, c.tried || c.outcome === 'revealed', c.hintStage)
      audit = JSON.stringify({ before: { due: pos.due, streak: pos.streak, rule: pos.rule }, after })
      c.scheduled = true
      statements.push(
        guard(
          db,
          'EXISTS(SELECT 1 FROM player_mistakes WHERE player_id=? AND id=? AND retired=0 AND schedule_revision=?)',
          owner,
          pos.mistake_id,
          pos.schedule_revision,
        ),
        db
          .prepare(
            'UPDATE player_mistakes SET due=?,streak=?,rule=?,schedule_revision=schedule_revision+1 WHERE player_id=? AND id=?',
          )
          .bind(after.due, after.streak, after.rule, owner, pos.mistake_id),
      )
    }
    state.elapsed = (state.elapsed ?? 0) + delta
    statements.push(
      db
        .prepare(
          `UPDATE library_encounters SET outcome=?,wrong=?,hints=?,activity=?,day=?,elapsed=iif(? IS NULL,elapsed,coalesce(elapsed,0)+?),schedule=coalesce(schedule,?)
      WHERE player_id=? AND session_id=? AND number=?`,
        )
        .bind(
          c.outcome,
          c.wrong ?? Number(c.tried),
          c.hintStage,
          now,
          day,
          input.elapsed === undefined ? null : delta,
          delta,
          audit,
          owner,
          session.id,
          pos.number,
        ),
    )
    if (input.step !== 'tick')
      statements.push(
        db
          .prepare(
            `INSERT INTO library_events SELECT player_id,?,id,?,?,?,? FROM library_encounters WHERE player_id=? AND session_id=? AND number=?`,
          )
          .bind(
            crypto.randomUUID(),
            session.revision + 1,
            now,
            String(input.step),
            JSON.stringify(event),
            owner,
            session.id,
            pos.number,
          ),
      )
  }
  // Cache only the preceding move so timer ticks don't reload and replay the entire game.
  if (state.current.previousMove === undefined) state.current.previousMove = previousMove(pos.pgn, pos.fen) ?? null
  if (shortcut) {
    statements.push(db.prepare(`UPDATE library_encounters SET context=json_set(context,'$.single',json(?),'$.revision',?)
      WHERE player_id=? AND session_id=? AND number=?`).bind(JSON.stringify(state), session.revision + 1, owner, session.id, shortcut.number))
  } else statements.push(
    db
      .prepare('UPDATE mistake_practice_sessions SET state_json=?,revision=revision+1 WHERE player_id=? AND id=?')
      .bind(JSON.stringify(state), owner, session.id),
  )
  await commit()
  return practiceView(db, owner, { ...session, revision: session.revision + 1 }, state, pos, total)
}
export const preferences = async (db: Database, owner: string) =>
  (await db
    .prepare('SELECT zone,daily FROM library_preferences WHERE player_id=?')
    .bind(owner)
    .first<{ zone: string; daily: number }>()) ?? { zone: 'UTC', daily: 10 }
export function validZone(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 80 || !/^[a-zA-Z][a-zA-Z0-9_+\/-]*$/.test(value)) return false
  try {
    localDay(value)
    return true
  } catch {
    return false
  }
}
export function checkSet(settings: unknown) {
  const set = settings as { filters: Filters; limit: number | null; review: boolean }
  if (
    !set ||
    !set.filters ||
    Object.keys(set).some((k) => !['filters', 'limit', 'review'].includes(k)) ||
    Object.keys(set.filters).some(
      (k) =>
        !Object.hasOwn(emptyFilters, k) &&
        ![
          'status',
          'levels',
          'minimum',
          'inactive',
          'never',
          'period',
          'failed',
          'practicedFrom',
          'practicedTo',
        ].includes(k),
    ) ||
    typeof set.review !== 'boolean' ||
    (set.limit !== null && (!Number.isInteger(set.limit) || set.limit < 1 || set.limit > 1000000)) ||
    JSON.stringify(set).length > 8000
  )
    throw new LibraryError('Invalid saved set.')
  filterQuery('', set.filters)
  return set
}
export async function practiceTools(db: Database, owner: string, input: Record<string, unknown>) {
  const { op, id, value } = input
  if (op === 'today' || op === 'zone') {
    if (op === 'zone' && !validZone(value)) throw new LibraryError('Choose a valid IANA time zone.')
    if (validZone(value))
      await db
        .prepare(
          'INSERT INTO library_preferences(player_id,zone) VALUES(?,?) ON CONFLICT(player_id) DO ' +
            (op === 'zone' ? 'UPDATE SET zone=excluded.zone' : 'NOTHING'),
        )
        .bind(owner, value)
        .run()
    const pref = await preferences(db, owner),
      day = localDay(pref.zone)
    const counts = await db
      .prepare(
        `SELECT count(*) FILTER(WHERE rule=0 AND (due IS NULL OR due<=?)) AS fresh,
 count(*) FILTER(WHERE rule>0 AND due<?) AS overdue,count(*) FILTER(WHERE rule>0 AND due=?) AS today,
 min(due) FILTER(WHERE due>?) AS upcoming FROM player_mistakes WHERE player_id=? AND retired=0`,
      )
      .bind(day, day, day, day, owner)
      .first<object>()
    const active = await db
      .prepare(
        `SELECT id,revision,json_extract(state_json,'$.current.number') AS number,
 (SELECT count(*) FROM mistake_practice_order WHERE player_id=?) AS total FROM mistake_practice_sessions WHERE player_id=? AND expires_at>?`,
      )
      .bind(owner, owner, Date.now())
      .first()
    const sets = (
      await db
        .prepare('SELECT id,name,settings FROM library_sets WHERE player_id=? ORDER BY name')
        .bind(owner)
        .all()
    ).results
    const backup = await db
      .prepare('SELECT generated,bytes,generation FROM library_versions WHERE player_id=?')
      .bind(owner)
      .first()
    return { ...counts, ...pref, day, active, sets, backup }
  }
  if (op === 'set') {
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    if (!name || name.length > 80 || (id !== undefined && !safeId(id)))
      throw new LibraryError('Enter a set name up to 80 characters.')
    const settings = JSON.stringify(checkSet(value))
    try {
      if (id)
        await db
          .prepare('UPDATE library_sets SET name=?,settings=? WHERE player_id=? AND id=?')
          .bind(name, settings, owner, id as string)
          .run()
      else
        await db
          .prepare('INSERT INTO library_sets VALUES(?,?,?,?)')
          .bind(owner, crypto.randomUUID(), name, settings)
          .run()
    } catch {
      throw new LibraryError('Could not save. Choose a unique name.')
    }
    return { ok: true }
  }
  if (!safeId(id)) throw new LibraryError('Invalid position.')
  if (op === 'removeSet') {
    await db.prepare('DELETE FROM library_sets WHERE player_id=? AND id=?').bind(owner, id).run()
    return { ok: true }
  }
  if (op === 'retire' || op === 'date' || op === 'activate') {
    const due = op === 'date' ? value : localDay((await preferences(db, owner)).zone)
    if (typeof due !== 'string' || !validDate(due) || typeof input.revision !== 'number')
      throw new LibraryError('Check the review date.')
    const change = op === 'retire' ? 'retired=1' : op === 'activate' ? 'retired=0,due=?' : 'due=?'
    if (
      !(await db
        .prepare(
          'UPDATE player_mistakes SET ' +
            change +
            ',schedule_revision=schedule_revision+1 WHERE player_id=? AND id=? AND schedule_revision=? RETURNING id',
        )
        .bind(...(op === 'retire' ? [] : [due]), owner, id, input.revision)
        .first())
    )
      throw new LibraryError('This position changed. Reopen it.')
    return { ok: true }
  }
  if (op === 'history') {
    const page = Number(input.page ?? 1)
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) throw new LibraryError('Invalid page.')
    const from =
      ' FROM library_encounters e JOIN library_sessions s ON s.player_id=e.player_id AND s.id=e.session_id WHERE e.player_id=? AND e.mistake_id=?'
    const stats = await db
      .prepare(
        `SELECT count(*) AS total,max(activity) AS last,
 count(*) FILTER(WHERE outcome<>'' OR (wrong>0 AND (ended IS NOT NULL OR expires<=?))) AS scored,
 count(*) FILTER(WHERE outcome='solved' AND hints=0 AND wrong=0) AS unaided` + from,
      )
      .bind(Date.now(), owner, id)
      .first<object>()
    const rows = (
      await db
        .prepare(
          `SELECT e.id,e.activity,e.elapsed,e.outcome,e.schedule,e.hints,e.wrong,s.mode,s.ended,s.expires,e.context` +
            from +
            ' ORDER BY e.activity DESC,e.id DESC LIMIT 10 OFFSET ?',
        )
        .bind(owner, id, (page - 1) * 10)
        .all()
    ).results
    return { ...stats, rows }
  }
  if (op === 'events') {
    const page = Number(input.page ?? 1)
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) throw new LibraryError('Invalid page.')
    return (
      await db
        .prepare(
          'SELECT kind,at,data FROM library_events WHERE player_id=? AND encounter_id=? ORDER BY seq LIMIT 50 OFFSET ?',
        )
        .bind(owner, id, (page - 1) * 50)
        .all()
    ).results
  }
  throw new LibraryError('Unknown practice option.')
}
