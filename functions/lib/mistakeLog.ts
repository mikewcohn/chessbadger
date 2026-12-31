import {
  categories,
  colors,
  mistakeTypes,
  pageSize,
  sources,
  validDate,
  validObservation,
  type LogEntry,
  type LogPage,
} from '../../src/lib/mistakeLibrary.ts'
import { initialLayout } from '../../src/lib/coaching.ts'
import { localDay } from '../../src/lib/reviewSchedule.ts'
import { preferences } from './mistakeLibrary.ts'
import { LibraryError } from './mistakeImport.ts'
import type { PracticeEnv } from './practice.ts'

type DB = PracticeEnv['DB']
type Input = Record<string, unknown>
const opponent =
  "coalesce(json_extract(g.metadata_json, CASE g.side WHEN 'w' THEN '$.black' ELSE '$.white' END),'')"

export async function readLog(db: DB, owner: string, input: Input): Promise<LogPage> {
  const { page = 1, search = '', since = false } = input
  const day = localDay((await preferences(db, owner)).zone)
  const lesson =
    (
      await db
        .prepare('SELECT lesson FROM coach_settings WHERE player_id=?')
        .bind(owner)
        .first<{ lesson: string }>()
    )?.lesson ?? ''
  const from = since ? lesson : (input.from ?? '')
  const to = since ? day : (input.to ?? '')
  if (
    typeof page !== 'number' ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    typeof search !== 'string' ||
    search.length > 100 ||
    typeof since !== 'boolean' ||
    typeof from !== 'string' ||
    typeof to !== 'string' ||
    (since && !lesson) ||
    (from && !validDate(from)) ||
    (to && !validDate(to)) ||
    (from && to && from > to)
  ) {
    throw new LibraryError('Check your filters and lesson date.')
  }
  const conditions = ['l.player_id=?']
  const args = [owner]
  for (const [key, column, options] of [
    ['source', 'l.identified_by', sources],
    ['color', 'g.side', colors],
    ['thinking', 'l.thinking_error', categories],
    ['type', 'l.mistake_type', mistakeTypes],
  ] as const) {
    const value = input[key]
    if (value === undefined || value === '') continue
    if (
      typeof value !== 'string' ||
      (!Object.hasOwn(options, value) && !(value === 'unknown' && key === 'thinking'))
    )
      throw new LibraryError('Invalid library filter.')
    conditions.push(column + '=?')
    args.push(value === 'unknown' ? '' : value)
  }
  if (from) {
    conditions.push('g.played_date>=?')
    args.push(from)
  }
  if (to) {
    conditions.push('g.played_date<=?')
    args.push(to)
  }
  if (search.trim()) {
    conditions.push(
      `instr(lower(${opponent} || ' ' || l.notes || ' ' || coalesce(m.played_san,'')),lower(?)) > 0`,
    )
    args.push(search.trim())
  }
  const query = `FROM mistake_log l
    JOIN mistake_games g ON g.player_id=l.player_id AND g.id=l.game_id
    JOIN player_mistakes m ON m.player_id=l.player_id AND m.id=l.id
    WHERE ${conditions.join(' AND ')}`
  const counts = await db
    .prepare(
      `SELECT count(*) total,
    count(*) FILTER(WHERE l.thinking_error='T1') T1,
    count(*) FILTER(WHERE l.thinking_error='T2') T2,
    count(*) FILTER(WHERE l.thinking_error='T3') T3 ${query}`,
    )
    .bind(...args)
    .first<LogPage['counts'] & { total: number }>()
  const { total, T1, T2, T3 } = counts!
  const current = Math.min(page, Math.max(1, Math.ceil(total / pageSize)))
  const rows = await db
    .prepare(
      `SELECT l.id,l.revision,l.observation,l.identified_by source,
    l.mistake_type type,l.thinking_error thinking,l.notes,g.side color,g.played_date date,
    ${opponent} opponent,(l.ply+1)/2 moveNumber,m.played_san played ${query}
    ORDER BY g.played_date DESC,g.id,l.ply,l.observation LIMIT ? OFFSET ?`,
    )
    .bind(...args, pageSize, (current - 1) * pageSize)
    .all<LogEntry>()
  return { entries: rows.results, total, counts: { T1, T2, T3 }, page: current, lesson, day }
}

export async function saveLesson(db: DB, owner: string, lesson: unknown) {
  if (
    typeof lesson !== 'string' ||
    !validDate(lesson) ||
    lesson > localDay((await preferences(db, owner)).zone)
  )
    throw new LibraryError('Choose a lesson date no later than today.')
  await db
    .prepare(
      `INSERT INTO coach_settings(player_id,lesson,layout) VALUES(?,?,?)
    ON CONFLICT(player_id) DO UPDATE SET lesson=excluded.lesson`,
    )
    .bind(owner, lesson, JSON.stringify(initialLayout))
    .run()
  return { lesson }
}

// The position revision protects both the primary row and all its additional observations.
export async function writeObservation(db: DB, owner: string, input: Input) {
  const { id, revision, observation, value, op } = input
  if (
    typeof id !== 'string' ||
    typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) ||
    typeof observation !== 'number' ||
    !Number.isSafeInteger(observation) ||
    observation < 0 ||
    typeof op !== 'string' || !['add', 'edit', 'remove'].includes(op) ||
    (op === 'remove' && !observation)
  )
    throw new LibraryError('Invalid observation.')
  const old = await db
    .prepare("SELECT observations_json FROM player_mistakes WHERE player_id=? AND id=? AND revision=? AND identified_by<>'practice'")
    .bind(owner, id, revision)
    .first<{ observations_json: string }>()
  if (!old) return null
  const extra = JSON.parse(old.observations_json)
  if (observation > extra.length) throw new LibraryError('Unknown observation.')
  let patch = 'observations_json=?'
  let args: string[]
  if (op === 'remove') {
    extra.splice(observation - 1, 1)
    args = [JSON.stringify(extra)]
  } else {
    if (!validObservation(value)) throw new LibraryError('Check the category, source and comment.')
    if (op === 'edit' && observation === 0) {
      patch = 'mistake_type=?,thinking_error=?,notes=?,identified_by=?'
      args = [value.type, value.thinking, value.notes, value.source]
    } else {
      if (op === 'add') extra.push(value)
      else extra[observation - 1] = value
      args = [JSON.stringify(extra)]
    }
  }
  return db
    .prepare(
      `UPDATE player_mistakes SET ${patch}, revision=revision+1
    WHERE player_id=? AND id=? AND revision=? RETURNING revision`,
    )
    .bind(...args, owner, id, revision)
    .first()
}
