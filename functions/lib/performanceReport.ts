import { shortDate } from '../../src/lib/reportDates.ts'
import { playInsights, trainingInsights, type Insights } from './performanceInsights.ts'
import { addDays, masteryLevels, modes } from '../../src/lib/reviewSchedule.ts'
import { mistakeTypes, thinkingErrors } from '../../src/lib/mistakeLibrary.ts'
import {
  change,
  fmt,
  median,
  ratio,
  ranges,
  trends,
  outcomes,
  type Cell,
  type Line,
  type Settings,
  type Point,
  type Section,
} from '../../src/lib/performance.ts'
import { rushLimits } from '../../src/lib/gameClock.ts'

export type Game = {
  standalone: boolean
  id: string
  date: string
  time: string
  color: string
  opponent: string
  rapid: boolean
  control: string
  pool: string
  strength: string
  opening: string
  result: string
  rating: number | null
  diff: number | null
  coverage: string
  reason: string
  state: string
  profile: string
  complete: boolean
  total: number | null
  exercises: Set<number>
}
export type Fact = {
  g: Game
  date: string
  exposed?: string
  encounter?: string
  gap?: string
  previous?: string
  beforeLevel?: string
  baseline?: boolean
  relabeled?: boolean
  due?: string | null
  position?: string
  ply?: number
  type?: string
  thinking?: string
  level?: string
  status?: string
  phase?: string
  mode?: string
  hint?: string
  session?: string
  result?: number
  ms?: number | null
  attempts?: number
  grade?: string
  raw?: boolean
  direct?: boolean
  estimated?: boolean
  forced?: boolean
  elapsed?: number | null
  before?: number | null
  after?: number | null
  rush?: boolean | null
  source?: string
  best?: string
  played?: string
  loss?: number | null
  kind?: string
  stamp?: number
  link?: string
}
type Rows = Fact[]
const text = (v: string | number): Cell => ({ text: String(v) })
const lines = (label: string, ...cells: Cell[]): Line => ({ label, cells })
const get = (f: Fact, k: string) => String((f as any)[k] ?? (f.g as any)[k] ?? 'Unclassified')
const groups = (a: Rows, k: string) => [...new Set(a.map((f) => get(f, k)))].sort()
const unique = (a: Rows, k: keyof Fact) => [...new Map(a.map((f) => [f[k], f])).values()]
const subset = (a: Rows, k: string, v: string) => a.filter((f) => get(f, k) === v)
const dates = (a: Rows, from: string, to: string) => (from ? a.filter((f) => f.date >= from && f.date <= to) : a)
const error = (f: Fact) => f.grade === 'Mistake' || f.grade === 'Blunder'
const time = (a: Rows) => a.flatMap((f) => (f.ms == null ? [] : [f.ms / 1000]))
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0)
const week = (day: string) => addDays(day, -((new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7))
const names = [...Object.keys(mistakeTypes), 'Unclassified'],
  causes = [...Object.keys(thinkingErrors), 'Unclassified']
const levels = [...masteryLevels, 'Retired']
const gameFields = ['color', 'opponent', 'control', 'pool', 'strength', 'opening', 'result']
const categories = ['phase', 'type', 'thinking']
const sorted = (a: Rows) =>
  a
    .slice()
    .sort(
      (x, y) => x.date.localeCompare(y.date) || x.g.time.localeCompare(y.g.time) || x.g.id.localeCompare(y.g.id),
    )
export function engineRates(games: number, moves: Rows) {
  const errors = moves.filter(error),
    blunders = errors.filter((f) => f.grade === 'Blunder'),
    n = moves.length
  return [
    ratio(blunders.length, n),
    ratio(errors.length - blunders.length, games, 1),
    ratio(blunders.length, games, 1),
    ratio(games - new Set(blunders.map((f) => f.g.id)).size, games),
    ratio(n, errors.length, 1),
    ratio(moves.filter((m) => m.grade === 'Inaccuracy').length, games, 1),
    ratio(errors.length, n),
  ]
}
export function sets(s: Settings, all: Rows, day: string, training: boolean) {
  const range = ranges(s, day)
  const match = (f: Fact, keys: string[]) =>
    keys.every((k) => !s.filters[k]?.length || s.filters[k].includes(get(f, k)))
  const base = sorted(all.filter((f) => match(f, gameFields) &&
    (s.period !== 'g20rapid' || f.g.rapid)))
  const unknown = base.filter((f) => !f.date)
  const excluded = training ? [] : base.filter((f) => !f.g.standalone && f.g.reason)
  const eligible = training ? base : base.filter((f) => !f.g.reason)
  const dated = eligible.filter((f) => f.date)
  const now = range.n
    ? dated.slice(-range.n)
    : s.period === 'unknown'
      ? eligible.filter((f) => !f.date)
      : dates(eligible, range.from, range.to)
  const prior = !range.prior
    ? []
    : range.priorFrom
      ? dates(eligible, range.priorFrom, range.priorTo)
      : dated.slice(-range.n * 2, -range.n)
  return { range, match, unknown: unknown.filter((f) => !f.g.reason), excluded, now, prior }
}
export function report(
  s: Settings,
  training: boolean,
  day: string,
  all: Rows,
  positions: Rows,
  moves: Rows,
  encounters: Rows,
  history: Rows,
  pick?: number,
) {
  const { range, match, unknown, excluded, now, prior } = sets(s, all, day, training)
  const pools = groups(
    [...now, ...prior].filter((f) => f.date && f.g.rating !== null && f.g.pool !== 'Unknown'),
    'pool',
  )
  const ratingPool = s.ratingPool || (pools.length === 1 ? pools[0] : '')
  const latest = now.filter((f) => f.g.pool === ratingPool && f.date && f.g.rating !== null).at(-1)
  const ratingNote = ratingPool
    ? 'PGN · ' + ratingPool + (latest ? ' · ' + shortDate(latest.date, day) : ' · No dated rating')
    : pools.length
      ? 'Choose a rating pool'
      : 'No dated PGN rating in a known pool'
  const insights: Insights = {}
  const patterns: Line[] = []
  const queue: Cell[] = []
  const cards: Line[] = [],
    sections: Section[] = [],
    coverage: Line[] = [],
    series: Point[][] = []
  let target: Rows = [],
    seq = 0,
    sample = 0,
    priorSample = 0
  // Deterministic cell numbers are resolved again on the server against the same owner and revision.
  const cell = (a: Rows, value: number | null = a.length, unit = '', label?: string): Cell => {
    const key = ++seq
    if (key === pick) target = a
    return {
      key: a.length ? key : undefined,
      n: a.length,
      value,
      text: label ?? (value === null ? '—' : fmt(value, unit === '' && value < 2 ? 2 : 1) + unit),
    }
  }
  function section(title: string, note: string, columns: string[], rows: Line[], style = 'table') {
    sections.push({ title, note, columns, rows, style })
  }
  const pair = (a: Cell, b: Cell, percent = false) =>
    range.prior ? [a, b, text(change(a.value ?? null, b.value ?? null, percent))] : [a]
  const cols = (label: string) => (range.prior ? [label, 'Prior', 'Change'] : [label])
  const headline = (label: string, a: Cell, b: Cell, percent = false) =>
    cards.push(lines(label, ...pair(a, b, percent)))
  const pct = (a: Rows, b: Rows) => cell(a, ratio(a.length, b.length), '%')
  const options: Record<string, string[]> = {}
  for (const k of gameFields) options[k] = groups(all, k)
  Object.assign(options, { type: names, thinking: causes, phase: ['opening', 'middlegame', 'endgame'] })
  const filtered = (a: Rows) => a.filter((f) => match(f, categories))
  function trend(rows: Rows, calculate: (a: Rows) => Cell, previous = false, by = s.by) {
    const ordered = sorted(
      rows.filter((f) => f.date && (by !== 'rolling' || s.metric === trends[7] || f.g.complete)),
    )
    const points: Point[] = []
    if (by === 'game' || by === 'rolling') {
      for (let i = 0; i < ordered.length; i++) {
        if (by === 'rolling' && i < 19 && ordered.length >= 20) continue
        const items = ordered.slice(by === 'rolling' && ordered.length >= 20 ? i - 19 : i, i + 1)
        points.push({ label: ordered[i].date + ' · ' + ordered[i].g.opponent, cell: calculate(items) })
      }
    } else {
      const period = (d: string) => (by === 'month' ? d.slice(0, 7) + '-01' : by === 'week' ? week(d) : d)
      const buckets = new Map<string, Rows>()
      for (const f of ordered) {
        const d = period(f.date)
        if (!buckets.has(d)) buckets.set(d, [])
        buckets.get(d)!.push(f)
      }
      const start = (previous ? range.priorFrom : range.from) || ordered[0]?.date
      const end = (previous ? range.priorTo : range.to) || ordered.at(-1)?.date
      if (start && end) {
        const gap = (Date.parse(end) - Date.parse(start)) / 86400000
        if (gap > 3660) {
          for (const [label, a] of buckets) points.push({ label, cell: calculate(a) })
        } else
          for (
            let d = period(start);
            d <= end;
            d = by === 'month' ? period(addDays(d, 32)) : addDays(d, by === 'week' ? 7 : 1)
          )
            points.push({ label: d, cell: calculate(buckets.get(d) ?? []) })
      }
    }
    return points
  }
  if (!training) {
    const cohort = (games: Rows) => {
      const ids = new Set(games.map((f) => f.g.id)),
        complete = games.filter((f) => f.g.complete),
        full = games.filter((f) => f.g.coverage === 'fully reviewed')
      const scored = moves.filter((f) => ids.has(f.g.id) && f.g.complete),
        logged = positions.filter((f) => ids.has(f.g.id) && f.kind !== 'practice')
      const manual = s.manual === 'all' ? games : full
      const entries = filtered(logged.filter((f) => f.kind !== 'engine' && (s.manual === 'all' || f.g.coverage === 'fully reviewed')))
      const total = manual.every((f) => f.g.total !== null) ? sum(manual.map((f) => f.g.total!)) : 0
      const byGame = new Map<string, Rows>()
      for (const m of scored) {
        if (!byGame.has(m.g.id)) byGame.set(m.g.id, [])
        byGame.get(m.g.id)!.push(m)
      }
      const metric = (i: number, a = games) => {
        if (i === 7) {
          const rated = a.filter((f) => f.date && f.g.rating !== null && f.g.pool === ratingPool)
          const last = groups(rated, 'pool').length === 1 ? rated.slice(-1) : []
          return cell(last, last[0]?.g.rating ?? null)
        }
        const pool = a === games ? complete : a.filter((f) => f.g.complete)
        const ms = a === games ? scored : pool.flatMap((f) => byGame.get(f.g.id) ?? [])
        const v = engineRates(pool.length, ms)[i]
        return cell(
          i === 3 ? pool.filter((g) => !byGame.get(g.g.id)?.some((m) => m.grade === 'Blunder')) : ms,
          v,
          i === 3 ? '%' : '',
          i === 4 && ms.length && !v ? 'No errors in ' + ms.length + ' scored moves' : undefined,
        )
      }
      return { complete, full, scored, logged, manual, entries, total, metric, byGame }
    }
    const a = cohort(now),
      b = cohort(prior)
    for (const [code, label] of Object.entries(mistakeTypes)) {
      const examples = subset(filtered(a.logged), 'type', code)
      if (examples.length) patterns.push(lines(label, {
        ...cell(examples),
        active: examples.filter((f) => f.status === 'Active').length,
      }))
    }
    patterns.sort((x, y) => y.cells[0].n! - x.cells[0].n!)
    sample = a.complete.length
    priorSample = b.complete.length
    const gaps = (rows: Rows, state: string) => rows.filter((f) => !f.g.complete && f.g.state === state)
    const pending = (rows: Rows) =>
      rows.filter((f) => !f.g.complete && !['failed', 'outdated', 'incompatible'].includes(f.g.state))
    const cov = (label: string, x: Rows, y: Rows) => coverage.push(lines(label, ...pair(cell(x), cell(y))))
    cov('eligible', now, prior)
    cov('analyzed', a.complete, b.complete)
    cov('pending', pending(now), pending(prior))
    cov('failed', gaps(now, 'failed'), gaps(prior, 'failed'))
    cov('fully reviewed', a.full, b.full)
    headline('Recorded rating', a.metric(7), b.metric(7))
    headline('Games reviewed', cell(a.full), cell(b.full))
    for (const i of [1, 2, 0, 3]) headline(trends[i], a.metric(i), b.metric(i), i === 3)
    const metric = trends.indexOf(s.metric)
    series.push(trend(now, (r) => a.metric(metric, r)))
    if (range.prior) series.push(trend(prior, (r) => b.metric(metric, r), true))
    const rate = (list: Rows, c: typeof a, unit = s.unit) =>
      cell(list, unit === 'games' ? ratio(list.length, c.manual.length, 10) : ratio(list.length, c.total))
    const unit = s.unit === 'games' ? 'Per 10 games' : 'Per 100 moves'
    const label = (k: string, v: string) =>
      v === 'Unclassified'
        ? v
        : v + ' · ' + ((k === 'type' ? mistakeTypes : thinkingErrors) as Record<string, string>)[v]
    for (const [k, keys] of [
      ['type', names],
      ['thinking', causes],
    ] as const) {
      section(
        k === 'type' ? 'Mistake types' : 'Thinking errors',
        a.entries.length +
          ' logged · ' +
          a.manual.length +
          (s.manual === 'full' ? ' fully reviewed' : ' eligible') +
          ' games. Current labels, including retired positions. Practice exercises excluded.',
        ['Count', 'Share', ...cols(unit), ...(s.unit === 'games' ? ['Per 100 moves'] : [])],
        keys.map((v) => {
          const x = subset(a.entries, k, v),
            y = subset(b.entries, k, v)
          return lines(
            label(k, v),
            cell(x),
            pct(x, a.entries),
            ...pair(rate(x, a), rate(y, b)),
            ...(s.unit === 'games' ? [rate(x, a, 'moves')] : []),
          )
        }),
        'bars',
      )
    }
    const allKey = 'Total'
    section(
      'Mistake type × thinking error',
      'Select a cell to review its positions or start a focused session.',
      [...causes, allKey],
      [...names, allKey].map((t) =>
        lines(
          t,
          ...[...causes, allKey].map((c) =>
            cell(
              a.entries.filter(
                (f) => (t === allKey || get(f, 'type') === t) && (c === allKey || get(f, 'thinking') === c),
              ),
            ),
          ),
        ),
      ),
      'heat',
    )
    const months = groups(a.manual, 'date').map((d) => d.slice(0, 7))
    section(
      'Monthly log',
      'Current classifications by played month.',
      ['Games', ...names],
      [...new Set(months)].map((m) =>
        lines(
          shortDate(m, day) || 'Unknown',
          cell(a.manual.filter((f) => f.date.slice(0, 7) === m)),
          ...names.map((t) =>
            cell(
              subset(
                a.entries.filter((f) => f.date.slice(0, 7) === m),
                'type',
                t,
              ),
            ),
          ),
        ),
      ),
      'fold',
    )
    insights.play = playInsights(
      s,
      day,
      now,
      prior,
      filtered(positions),
      filtered(encounters.filter((f) => match(f, gameFields))),
      moves,
      history,
      cell,
      filtered(a.scored),
    )
    const details = filtered(a.scored)
    const raw = details.filter((f) => f.raw)
    const direct = details.filter((f) => f.direct)
    const estimated = details.filter((f) => f.estimated)
    const errors = details.filter(error)
    const linked = new Set(errors.map((f) => f.g.id + '/' + f.ply))
    section(
      'Review coverage',
      'Links use game and ply. An unlinked move may have been deliberately omitted. All eligible review states included.',
      ['Errors', 'Logged', 'Practice only', 'No linked entry'],
      ['Mistake', 'Blunder'].map((v) => {
        const list = subset(errors, 'grade', v)
        return lines(
          v,
          cell(list),
          ...['Logged', 'Practice only', 'No linked entry'].map((k) => cell(subset(list, 'link', k))),
        )
      }),
    )
    section(
      'Analysis & manual coverage',
      'Whole games ignore position filters. Exclusions and undated games use game filters before date selection.',
      ['Records'],
      [
        lines('All logged examples', cell(filtered(a.logged))),
        lines(
          'Logged without matching engine error',
          cell(filtered(a.logged).filter((f) => !linked.has(f.g.id + '/' + f.ply))),
        ),
        ...['partially reviewed', 'unknown'].map((c) => lines(c, cell(subset(now, 'coverage', c)))),
        ...['outdated', 'incompatible'].map((c) => lines(c, cell(gaps(now, c)))),
        lines('Unknown date', cell(unknown)),
        ...groups(excluded, 'reason').map((r) => lines('Excluded · ' + r, cell(subset(excluded, 'reason', r)))),
      ],
    )
    const timed = details.filter((f) => f.elapsed != null),
      clock = details.filter((f) => f.before != null),
      known = details.filter((f) => f.rush != null)
    const breakdown = (label: string, list: Rows) => {
      const mistakes = subset(list, 'grade', 'Mistake'),
        blunders = subset(list, 'grade', 'Blunder')
      return lines(
        label + (list.length < 10 ? ' · small sample' : ''),
        cell(list),
        cell(mistakes),
        cell(blunders),
        pct(list.filter(error), list),
      )
    }
    const headers = ['Moves', 'Mistakes', 'Blunders', 'Error rate']
    section(
      'Clock use',
      'After move ' +
        rushLimits.after +
        ', more than ' +
        rushLimits.above / 1000 +
        's before moving, non-forced. Rushed means under ' +
        rushLimits.under / 1000 +
        's. Difficult positions can take longer. Comparisons are descriptive.',
      headers,
      [
        breakdown(
          'Rushed',
          known.filter((f) => f.rush),
        ),
        breakdown(
          'Other comparable',
          known.filter((f) => !f.rush),
        ),
      ],
    )
    section(
      'Timing coverage',
      'Excludes suspect readings and ambiguous thresholds. Estimates are labeled in move details.',
      ['Scored', 'Elapsed', 'Before move', 'Comparable'],
      [lines('Decisions', cell(details), cell(timed), cell(clock), cell(known))],
    )
    section(
      'Time sources',
      'Raw readings include flagged observations. Only usable times enter the charts.',
      ['Elapsed tags', 'Direct clock tags', 'Estimated before'],
      [lines('Decisions', cell(raw), cell(direct), cell(estimated))],
    )
    for (const [k, title, bins, list] of [
      ['elapsed', 'Thinking time · seconds', [0, 5, 10, 20, 30, 60], timed],
      ['before', 'Clock before move · minutes', [0, 1, 3, 5, 10], clock],
    ] as const) {
      section(
        title,
        'Bars show the combined error rate. Upper bound excluded.',
        headers,
        bins.map((v, i) =>
          breakdown(
            v + (bins[i + 1] ? ' – <' + bins[i + 1] : '+'),
            list.filter((f) => {
              const n = f[k]! / (k === 'elapsed' ? 1 : 60)
              return n >= v && n < (bins[i + 1] ?? Infinity)
            }),
          ),
        ),
        'clock',
      )
    }
    const lost = now
      .filter((f) => f.g.result === 'Loss')
      .flatMap((f) => (a.byGame.get(f.g.id) ?? []).filter((m) => m.after != null).slice(-1))
    section(
      'Time left in losses',
      'After your last recorded clock reading, which may precede game end.',
      ['Seconds'],
      lost.map((f) => lines(shortDate(f.date, day) + ' · ' + f.g.opponent, cell([f], f.after!))),
      'fold',
    )
    section(
      'By color',
      'Whole-game rates use only comparable completed games.',
      ['Eligible', 'Analyzed', 'Scored moves', 'Mistakes / game', 'Blunders / game', 'Blunders / 100'],
      ['White', 'Black'].map((color) => {
        const g = subset(now, 'color', color),
          side = cohort(g)
        return lines(
          color,
          cell(g),
          cell(side.complete),
          cell(side.scored),
          side.metric(1),
          side.metric(2),
          side.metric(0),
        )
      }),
      'fold',
    )
    const bands = [...new Set(details.map((f) => Math.floor((f.ply! - 1) / 10) * 5 + 1))].sort((a, b) => a - b)
    for (const [title, groups] of [
      ['Phases', ['opening', 'middlegame', 'endgame']],
      ['Five-move bands', bands],
    ] as const) {
      section(
        title,
        'Phase rule 1. Rates use only moves reached.',
        ['Moves', 'Errors', 'Errors / 100', 'Median seconds'],
        groups.map((v) => {
          const list = details.filter((f) =>
            typeof v === 'string' ? f.phase === v : Math.floor((f.ply! - 1) / 10) * 5 + 1 === v,
          )
          const times = list.filter((f) => f.elapsed != null)
          return lines(
            typeof v === 'string' ? v : v + '–' + (v + 4),
            cell(list),
            cell(list.filter(error)),
            cell(list.filter(error), ratio(list.filter(error).length, list.length)),
            cell(times, median(times.map((f) => f.elapsed!))),
          )
        }),
        title === 'Phases' ? 'table' : 'fold',
      )
    }
    const openings = [...new Set(now.map((f) => f.g.opening + ' · ' + f.g.color))]
    section(
      'Openings by color',
      'Whole games. Win rate uses known results. Engine columns use comparable games. Rating difference is opponent minus you.',
      [
        'Games',
        'W',
        'D',
        'L',
        'Win %',
        'Mean Elo Δ',
        'Analyzed',
        'Mistakes / game',
        'Blunders / game',
        'First error · median',
        'Clean',
      ],
      openings.map((name) => {
        const games = now.filter((f) => f.g.opening + ' · ' + f.g.color === name)
        const c = cohort(games),
          wins = subset(games, 'result', 'Win'),
          rated = games.filter((f) => f.g.diff !== null)
        const first = unique(c.scored.filter(error), 'g')
        return lines(
          name,
          cell(games),
          cell(wins),
          cell(subset(games, 'result', 'Draw')),
          cell(subset(games, 'result', 'Loss')),
          pct(
            wins,
            games.filter((f) => f.g.result !== 'Unknown'),
          ),
          cell(rated, ratio(sum(rated.map((f) => f.g.diff!)), rated.length, 1)),
          cell(c.complete),
          c.metric(1),
          c.metric(2),
          cell(first, median(first.map((f) => Math.ceil(f.ply! / 2)))),
          cell(c.complete.filter((f) => !first.some((m) => m.g === f.g))),
        )
      }),
      'sort',
    )
  } else {
    const available = positions.filter((f) => f.status === 'Active' && (!f.due || f.due <= day))
    queue.push(
      cell(available),
      cell(available.filter((f) => f.level !== 'New' && f.due! < day)),
      cell(available.filter((f) => f.level !== 'New' && f.due === day)),
      cell(available.filter((f) => f.level === 'New')),
    )
    Object.assign(options, {
      mode: Object.values(modes),
      hint: ['With hints', 'Without hints'],
      level: levels.slice(0, 4),
      status: ['Active', 'Retired'],
    })
    const inventory = positions.filter((f) => match(f, [...gameFields, ...categories, 'level', 'status']))
    const activity = encounters.filter((f) =>
      match(f, [...gameFields, ...categories, 'mode', 'hint', 'level', 'status']),
    )
    const current = dates(activity, range.from, range.to),
      previous = range.prior ? dates(activity, range.priorFrom, range.priorTo) : []
    insights.training = trainingInsights(s, inventory, activity, current, previous, cell, day)
    const scored = (a: Rows) => a.filter((f) => f.result! < 6)
    const good = (a: Rows) => a.filter((f) => f.result === 0)
    const accuracy = (a: Rows) => cell(a, ratio(good(a).length, a.length), '%')
    const med = (a: Rows) =>
      cell(
        a.filter((f) => f.ms != null),
        median(time(a)),
        ' s',
      )
    const duration = (a: Rows) =>
      cell(
        a.filter((f) => f.ms != null),
        time(a).length ? sum(time(a)) / 60 : null,
        ' min',
      )
    const x = scored(current),
      y = scored(previous)
    sample = x.length
    priorSample = y.length
    headline('Sessions practiced', cell(unique(current, 'session')), cell(unique(previous, 'session')))
    headline('Positions practiced', cell(unique(current, 'position')), cell(unique(previous, 'position')))
    headline('Scored encounters', cell(x), cell(y))
    headline('Unaided first try', accuracy(x), accuracy(y), true)
    headline('Active time', duration(current), duration(previous))
    headline('Median active time', med(x), med(y))
    series.push(trend(x, accuracy))
    if (range.prior) series.push(trend(y, accuracy, true))
    coverage.push(
      lines('encounters', cell(current)),
      lines('timed scores', cell(x.filter((f) => f.ms !== null))),
      lines('legal attempts', cell(current, sum(current.map((f) => f.attempts ?? 0)))),
    )
    section(
      'Mastery today',
      'Current inventory only. Date, hint and mode filters do not apply.',
      ['Positions', 'Share'],
      levels.map((v) => {
        const list = inventory.filter((f) => (f.status === 'Retired' ? 'Retired' : f.level) === v)
        return lines(v, cell(list), pct(list, inventory))
      }),
      'bars',
    )
    const measures = (title: string, note: string, tests: [string, (f: Fact) => boolean][]) =>
      section(
        title,
        note,
        ['Encounters', ...cols('Share')],
        tests.map(([label, test]) =>
          lines(label, cell(x.filter(test)), ...pair(pct(x.filter(test), x), pct(y.filter(test), y), true)),
        ),
        'bars',
      )
    measures(
      'Scored outcomes',
      'One final result per encounter. Reveals take precedence over misses.',
      outcomes.slice(0, 6).map((label, i) => [label, (f) => f.result === i]),
    )
    measures('Independence & hints', 'Hint use can overlap solves or reveals.', [
      ['Assisted first try', (f) => [1, 2].includes(f.result!)],
      ['Eventually solved', (f) => f.result! < 4],
      ['Any hint', (f) => f.hint === 'With hints'],
    ])
    section(
      'Outside the score',
      'Live work is provisional. Unattempted endings do not count against accuracy.',
      ['Encounters'],
      outcomes.slice(6).map((label, i) => lines(label, cell(current.filter((f) => f.result === i + 6)))),
    )
    const failures = (a: Rows) => a.filter((f) => f.result! >= 3)
    for (const [k, values] of [
      ['type', names],
      ['thinking', causes],
    ] as const) {
      section(
        k === 'type' ? 'Accuracy by mistake type' : 'Accuracy by thinking error',
        'Labels captured at practice time. Mastery is current among distinct positions in this row.',
        ['Positions', 'Scored', 'Unaided', 'Median', 'Hints', 'Mastered now'],
        values.map((v) => {
          const z = subset(x, k, v),
            p = unique(z, 'position')
          return lines(
            v,
            cell(p),
            cell(z),
            accuracy(z),
            med(z),
            pct(
              z.filter((f) => f.hint === 'With hints'),
              z,
            ),
            pct(
              p.filter((f) => f.level === 'Mastered' && f.status !== 'Retired'),
              p,
            ),
          )
        }),
      )
    }
    const weeks = trend(current, duration, false, 'week')
    section(
      'Weekly activity',
      'Monday start · active minutes only. Missing timing stays unavailable.',
      ['Minutes', ...Object.values(modes)],
      weeks.map((w) => {
        const a = current.filter((f) => week(f.date) === w.label)
        return lines(
          shortDate(w.label, day),
          w.cell,
          ...Object.values(modes).map((m) => cell(subset(a, 'mode', m))),
        )
      }),
      'weekly',
    )
    const days = trend(current, duration, false, 'day')
    section(
      'Activity calendar',
      'Encounters and active minutes per day. Select a day for details.',
      ['Encounters', 'Minutes'],
      days.map((d) => lines(d.label, cell(subset(current, 'date', d.label)), d.cell)),
      'calendar',
    )
    const first = history.map((f) => f.date).sort()[0]
    const snapshots: Line[] = []
    const tracked = history.filter((f) => match(f, gameFields) && (!range.to || f.date <= range.to))
    const latest = new Map<string, Fact>(),
      mastered = new Set<string>()
    let i = 0
    for (const month of [...new Set(tracked.map((f) => f.date.slice(0, 7)))].sort()) {
      const added: Rows = [],
        gained: Rows = []
      while (i < tracked.length && tracked[i].date.slice(0, 7) <= month) {
        const f = tracked[i++]
        latest.set(f.position!, f)
        if (f.kind === 'added' && (!range.from || f.date >= range.from) && match(f, categories)) added.push(f)
        if (f.level === 'Mastered' && !mastered.has(f.position!)) {
          if (f.kind === 'change' && (!range.from || f.date >= range.from) && match(f, categories)) gained.push(f)
          mastered.add(f.position!)
        }
      }
      const rows = filtered([...latest.values()])
      if (range.from && (month < range.from.slice(0, 7) || month > range.to.slice(0, 7))) continue
      snapshots.push(
        lines(
          shortDate(month, day),
          cell(added),
          cell(gained),
          ...levels.map((v) => cell(subset(rows, 'level', v))),
        ),
      )
    }
    section(
      'Mastery history',
      first
        ? 'Recorded from ' +
            shortDate(first, day) +
            '. Month-end state in months with changes, or latest available. Baseline positions are not additions. Uses historical labels and ignores activity and current status filters.'
        : 'No reliable inventory snapshots yet.',
      ['Added', 'First observed mastery', ...levels],
      snapshots,
      'fold',
    )
    const grouped = new Map<string, Rows>()
    for (const f of x) {
      if (!grouped.has(f.position!)) grouped.set(f.position!, [])
      grouped.get(f.position!)!.push(f)
    }
    section(
      'Positions needing work',
      'Sorted by failed encounters, including retries. Filter by a category to rank just that group.',
      ['Failures', 'Scored', 'Last practice', 'Unaided', 'Active time'],
      [...grouped.values()]
        .sort((a, b) => failures(b).length - failures(a).length)
        .map((a) => {
          const last = a.at(-1)!
          return lines(
            [last.type, last.thinking, last.g.opponent, '#' + Math.ceil(last.ply! / 2)].join(' · '),
            cell(failures(a)),
            cell(a),
            cell([last], null, '', shortDate(last.date, day)),
            accuracy(a),
            duration(a),
          )
        }),
      'sort',
    )
  }
  return {
    insights,
    patterns,
    inventory: { games: all.filter((f) => !f.g.standalone).length, positions: positions.length },
    queue,
    ratingNote,
    undated: cell(unknown),
    cards,
    coverage,
    series,
    sections,
    options,
    range,
    sample,
    priorSample,
    target,
  }
}
