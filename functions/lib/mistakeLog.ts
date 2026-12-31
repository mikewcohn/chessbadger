import {
  categories,
  colors,
  mistakeTypes,
  pageSize,
  sources,
  validDate,
  type LogEntry,
  type LogPage,
} from '../../src/lib/mistakeLibrary.ts'
import { LibraryError } from './mistakeImport.ts'
import type { PracticeEnv } from './practice.ts'

type DB = PracticeEnv['DB']
type Input = Record<string, unknown>
const opponent =
  "coalesce(json_extract(g.metadata_json, CASE g.side WHEN 'w' THEN '$.black' ELSE '$.white' END),'')"

export async function readLog(db: DB, owner: string, input: Input): Promise<LogPage> {
  const { page = 1, search = '', from = '', to = '' } = input
  if (
    typeof page !== 'number' ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    typeof search !== 'string' ||
    search.length > 100 ||
    typeof from !== 'string' ||
    typeof to !== 'string' ||
    (from && !validDate(from)) ||
    (to && !validDate(to)) ||
    (from && to && from > to)
  ) {
    throw new LibraryError('Check your filters and dates.')
  }
  const conditions = ['l.player_id=?', "l.identified_by<>'practice'"]
  const category = input.thinking ?? ''
  if (typeof category !== 'string' || (category && category !== 'unknown' && !Object.hasOwn(categories, category)))
    throw new LibraryError('Invalid category.')
  const args = [owner]
  for (const [key, column, options] of [
    ['source', 'l.identified_by', sources],
    ['color', 'g.side', colors],
    ['type', 'l.mistake_type', mistakeTypes],
  ] as const) {
    const value = input[key]
    if (value === undefined || value === '') continue
    if (typeof value !== 'string' || !Object.hasOwn(options, value))
      throw new LibraryError('Invalid library filter.')
    conditions.push(column + '=?')
    args.push(value)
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
      `instr(lower(${opponent} || ' ' || l.notes || ' ' || coalesce(l.played_san,'')),lower(?)) > 0`,
    )
    args.push(search.trim())
  }
  const query = `FROM player_mistakes l
    JOIN mistake_games g ON g.player_id=l.player_id AND g.id=l.game_id
    WHERE ${conditions.join(' AND ')}`
  const counts = await db
    .prepare(
      `SELECT count(*) total,
    count(*) FILTER(WHERE l.thinking_error='T1') T1,
    count(*) FILTER(WHERE l.thinking_error='T2') T2,
    count(*) FILTER(WHERE l.thinking_error='T3') T3 ${query}`,
    )
    .bind(...args)
    .first<LogPage['counts']>()
  if (!counts) throw new LibraryError('Could not count mistakes.')
  // Keep the other categories available when switching between count buttons.
  const total = category === 'unknown'
    ? counts.total - counts.T1 - counts.T2 - counts.T3
    : counts[(category || 'total') as keyof typeof counts]
  if (category) args.push(category === 'unknown' ? '' : category)
  const current = Math.min(page, Math.max(1, Math.ceil(total / pageSize)))
  const rows = await db
    .prepare(
      `SELECT l.id,l.revision,l.identified_by source,
    l.mistake_type type,l.thinking_error thinking,l.notes,g.side color,g.played_date date,
    ${opponent} opponent,(l.ply+1)/2 moveNumber,l.played_san played ${query}
    ${category ? 'AND l.thinking_error=?' : ''}
    ORDER BY g.played_date DESC,g.id,l.ply LIMIT ? OFFSET ?`,
    )
    .bind(...args, pageSize, (current - 1) * pageSize)
    .all<LogEntry>()
  return { entries: rows.results, total, counts, page: current }
}
