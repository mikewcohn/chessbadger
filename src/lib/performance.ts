import { dateRange } from './reportDates.ts'
import { addDays } from './reviewSchedule.ts'
import { validDate } from './mistakeLibrary.ts'
export const periods: Record<string, string> = {
  '7': 'Last 7 days',
  '30': 'Last 30 days',
  '90': 'Last 90 days',
  '180': 'Last 180 days',
  '365': 'Last 365 days',
  month: 'This month',
  last: 'Last calendar month',
  all: 'All time',
  custom: 'Custom dates',
  unknown: 'Unknown date',
  g10: 'Last 10 games',
  g20rapid: 'Last 20 rapid games',
  g20: 'Last 20 games',
  g50: 'Last 50 games',
  g100: 'Last 100 games',
}
export const trends = [
  'Blunders per 100 moves',
  'Mistakes per game',
  'Blunders per game',
  'Blunder-free games',
  'Moves per error',
  'Inaccuracies per game',
  'Errors per 100 moves',
  'Recorded rating',
]
export const fields: Record<string, string> = {
  color: 'My color',
  opponent: 'Opponent',
  control: 'Time control',
  pool: 'Rating pool',
  strength: 'Opponent strength',
  opening: 'Opening / ECO',
  result: 'Result',
  phase: 'Game phase',
  type: 'Mistake type',
  thinking: 'Thinking error',
  mode: 'Practice mode',
  level: 'Current mastery',
  status: 'Inventory status',
  hint: 'Hint use',
}
export type Settings = {
  minAttempts?: number
  ceiling?: number
  recentOnly?: boolean
  showRetired?: boolean
  breakdown?: string
  ratingPool?: string
  period: string
  compare: string
  from: string
  to: string
  priorFrom: string
  priorTo: string
  by: string
  metric: string
  estimates: boolean
  manual: string
  unit: string
  filters: Record<string, string[]>
}
export function defaults(training: boolean): Settings {
  return {
    minAttempts: 5,
    ceiling: 50,
    recentOnly: false,
    showRetired: false,
    breakdown: 'All',
    ratingPool: '',
    period: '30',
    compare: 'previous',
    from: '',
    to: '',
    priorFrom: '',
    priorTo: '',
    by: training ? 'day' : 'game',
    metric: training ? 'Unaided accuracy' : trends[0],
    estimates: false,
    manual: 'full',
    unit: 'games',
    filters: {},
  }
}
export function validSettings(s: Settings, training: boolean) {
  return (
    !!s &&
    [s.minAttempts, s.ceiling].every(
      (n, i) => n === undefined || (Number.isInteger(n) && n >= 1 && n <= (i ? 100 : 100000)),
    ) &&
    [s.recentOnly, s.showRetired].every((b) => b === undefined || typeof b === 'boolean') &&
    (s.breakdown === undefined || ['All', 'Mode', 'Previous outcome', 'Prior mastery'].includes(s.breakdown)) &&
    (s.ratingPool === undefined || (typeof s.ratingPool === 'string' && s.ratingPool.length <= 500)) &&
    JSON.stringify(s).length < 16000 &&
    Object.keys(s).every((k) => Object.hasOwn(defaults(training), k)) &&
    Object.hasOwn(periods, s.period) &&
    typeof s.period === 'string' &&
    !(training && (s.period.startsWith('g') || s.period === 'unknown')) &&
    ['off', 'previous', 'custom'].includes(s.compare) &&
    [s.from, s.to, s.priorFrom, s.priorTo].every((v) => typeof v === 'string' && (!v || validDate(v))) &&
    (s.period !== 'custom' || (!!s.from && !!s.to && s.from <= s.to)) &&
    (s.compare !== 'custom' || (!!s.priorFrom && !!s.priorTo && s.priorFrom <= s.priorTo)) &&
    ['games', 'moves'].includes(s.unit) &&
    ['full', 'all'].includes(s.manual) &&
    typeof s.estimates === 'boolean' &&
    (training ? ['day', 'week', 'month'] : ['game', 'week', 'month', 'rolling']).includes(s.by) &&
    (training ? s.metric === 'Unaided accuracy' : trends.includes(s.metric)) &&
    !!s.filters &&
    typeof s.filters === 'object' &&
    !Array.isArray(s.filters) &&
    Object.entries(s.filters).every(
      ([k, v]) =>
        Object.hasOwn(fields, k) &&
        Array.isArray(v) &&
        v.length <= 100 &&
        v.every((i) => typeof i === 'string' && i.length <= 500),
    )
  )
}
export function ranges(s: Settings, day: string) {
  const first = day.slice(0, 7) + '-01',
    last = addDays(first, -1),
    prev = last.slice(0, 7) + '-01'
  let from = '',
    to = '',
    n = 0
  if (s.period === 'month') {
    from = first
    to = day
  } else if (s.period === 'last') {
    from = prev
    to = last
  } else if (s.period === 'custom') {
    from = s.from
    to = s.to
  } else if (s.period.startsWith('g')) n = s.period === 'g20rapid' ? 20 : Number(s.period.slice(1))
  else if (Number(s.period)) {
    from = addDays(day, 1 - Number(s.period))
    to = day
  }
  const size = from ? 1 + (Date.parse(to) - Date.parse(from)) / 86400000 : 0
  let priorFrom = '',
    priorTo = ''
  if (s.compare === 'custom') {
    priorFrom = s.priorFrom
    priorTo = s.priorTo
  } else if (s.compare === 'previous' && size) {
    priorTo = addDays(from, -1)
    priorFrom = addDays(from, -size)
    if (s.period === 'month') {
      priorFrom = prev
      priorTo = [last, addDays(prev, size - 1)].sort()[0]
    }
    if (s.period === 'last') priorFrom = priorTo.slice(0, 7) + '-01'
  }
  const length = (a: string, b: string) => 1 + (Date.parse(b) - Date.parse(a)) / 86400000
  const unequal = from && priorFrom && size !== length(priorFrom, priorTo)
  const label = (a: string, b: string) => {
    if (!a) return periods[s.period]
    const n = length(a, b)
    return dateRange(a, b, day) + (unequal ? ' (' + n + (n === 1 ? ' day)' : ' days)') : '')
  }
  return {
    from,
    to,
    priorFrom,
    priorTo,
    n,
    label: label(from, to),
    prior: priorFrom ? label(priorFrom, priorTo) : n && s.compare === 'previous' ? 'Previous ' + n + ' games' : '',
  }
}
export const outcomes = [
  'Unaided first try',
  'One hint',
  'Two hints',
  'Solved after a miss',
  'Revealed',
  'Missed and abandoned',
  'Active',
  'Hints only · abandoned',
  'Unattempted · abandoned',
]
export function outcome(
  e: { outcome: string; hints: number; wrong: number; ended: number | null; expires: number },
  now: number,
) {
  return e.outcome === 'revealed'
    ? 4
    : e.outcome === 'solved'
      ? e.wrong
        ? 3
        : e.hints
      : !e.ended && e.expires > now
        ? 6
        : e.wrong
          ? 5
          : e.hints
            ? 7
            : 8
}
export function median(nums: number[]) {
  const sorted = nums.slice().sort((a, b) => a - b),
    n = sorted.length
  return n ? (sorted[Math.floor(n / 2)] + sorted[Math.floor((n - 1) / 2)]) / 2 : null
}
export const ratio = (n: number, d: number, scale = 100) => (d ? (n / d) * scale : null)
export const fmt = (v: number | null, d = 1) =>
  v === null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: d })
export function change(v: number | null, b: number | null, pct = false) {
  if (v === null || b === null) return '—'
  const delta = v - b,
    sign = delta > 0 ? '+' : ''
  return sign + fmt(delta) + (pct ? ' pp' : b ? ' (' + sign + fmt((delta / b) * 100) + '%)' : '')
}
export type Cell = { active?: number; text: string; key?: number; value?: number | null; n?: number }
export type Line = { label: string; cells: Cell[] }
export type Section = { title: string; note: string; columns: string[]; rows: Line[]; style: string }
export type Point = { label: string; cell: Cell }
export type Report = {
  trainingSummary?: ReturnType<typeof import('../../functions/lib/trainingOverview').trainingOverview>
  patterns: Line[]
  inventory: { games: number; positions: number }
  insights: import('../../functions/lib/performanceInsights').Insights
  queue: Cell[]
  ratingNote: string
  undated: Cell
  range: ReturnType<typeof ranges>
  cards: Line[]
  sections: Section[]
  series: Point[][]
  coverage: Line[]
  options: Record<string, string[]>
  sample: number
  priorSample: number
  version: number
  today: import('../components/DailyPractice').Today
  zone: string
  views: { id: string; name: string; settings: string }[]
  settings: Settings
  defaultCoverage: string
}
export type Evidence = {
  total: number
  eligible: number
  retired: number
  rows: { active?: boolean; game: string; standalone: boolean; position?: string; ply?: number; name: string; info: string; move?: string }[]
}
