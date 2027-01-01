import { reviewDate, shortDate } from '../../src/lib/reportDates.ts'
import type { Fact } from './performanceReport.ts'
import { fmt, ratio, outcomes, type Settings, type Cell, ranges } from '../../src/lib/performance.ts'
import { mistakeTypes, thinkingErrors } from '../../src/lib/mistakeLibrary.ts'
type Rows = Fact[]
type Link = (a: Rows, v?: number | null, u?: string, label?: string) => Cell
export const cues: Record<string, string> = {
  T1: 'What changed with the last move? What can my opponent take or threaten now?',
  T2: 'Which checks, captures or threats can I play? What did the last move leave undefended?',
  T3: 'After I picture my move, what is my opponent’s strongest reply?',
}
const distinct = (a: Rows) => new Set(a.map((f) => f.position)).size
const successes = (a: Rows) => a.filter((f) => f.result === 0).length
const scored = (f: Fact) => f.result! < 6
export const reviewed = (f: Fact) => !f.g.reason && f.g.coverage === 'fully reviewed'
export function leading(games: Rows, logs: Rows) {
  if (games.filter(reviewed).length < 10) return
  for (const pair of [true, false]) {
    const groups = new Map<string, Rows>()
    for (const f of logs) {
      if (!f.thinking || !Object.hasOwn(cues, f.thinking) || (pair && !Object.hasOwn(mistakeTypes, f.type!)))
        continue
      const code = pair ? f.type + ' × ' + f.thinking : f.thinking
      if (!groups.has(code)) groups.set(code, [])
      groups.get(code)!.push(f)
    }
    const top = Array.from(groups, ([code, rows]) => ({
      code,
      rows,
      count: new Set(rows.map((f) => f.g.id)).size,
    }))
      .filter((a) => a.count >= 3)
      .sort((a, b) => b.count - a.count || b.rows.length - a.rows.length || a.code.localeCompare(b.code))[0]
    if (top) return { ...top, cue: cues[top.rows[0].thinking!], pair }
  }
}
export function rushing(moves: Rows) {
  const counts = (rush: boolean) => {
    const rows = moves.filter((f) => f.rush === rush)
    return { rows, n: rows.filter((f) => ['Mistake', 'Blunder'].includes(f.grade!)).length }
  }
  const a = counts(true),
    b = counts(false)
  if (
    a.rows.length >= 20 &&
    b.rows.length >= 20 &&
    a.n >= 3 &&
    100 * (a.n * b.rows.length - b.n * a.rows.length) >= 5 * a.rows.length * b.rows.length
  )
    return [a, b]
}
export function reading(accuracy: number, rate: number) {
  const direction = (v: number, t: number) => (Math.abs(v) + 1e-10 < t ? 0 : Math.sign(v))
  const a = direction(accuracy, 5),
    b = direction(rate, 1)
  return {
    message:
      a === 1 && b === -1
        ? 'Improving in both'
        : 'Practice ' +
          ['declined', 'stayed steady', 'improved'][1 + a] +
          '. Game rate ' +
          ['fell', 'stayed steady', 'rose'][1 + b] +
          '.',
    unfamiliar: a === 1 && b >= 0,
  }
}
export const buckets = [
  'First recorded',
  'Same day',
  '1 day',
  '2–4 days',
  '5–10 days',
  '11–30 days',
  '31–60 days',
  '61+ days',
  'Unknown',
]
export function gap(days: number) {
  return days >= 0 ? buckets[[0, 1, 4, 10, 30, 60, Infinity].findIndex((n) => days <= n) + 1] : 'Unknown'
}
// Calendar labels have already been converted in the player's zone.
export function exposures(rows: Rows) {
  const last = new Map<string, Fact>()
  for (const f of [...rows].sort(
    (a, b) => a.stamp! - b.stamp! || (a.encounter ?? '').localeCompare(b.encounter ?? ''),
  )) {
    if (f.result === 8 || (f.result === 6 && !f.attempts && f.hint !== 'With hints')) continue
    const p = last.get(f.position!)
    const days = p ? (Date.parse(f.date) - Date.parse(p.exposed ?? p.date)) / 86400000 : NaN
    f.gap = !p ? (f.baseline ? 'Unknown' : buckets[0]) : days >= 0 ? gap(days) : 'Unknown'
    f.previous = p ? outcomes[p.result!] : 'Unknown'
    last.set(f.position!, f)
  }
}
export function stubborn(positions: Rows, rows: Rows, min = 5, ceiling = 50, retired = false) {
  const groups = new Map<string, Rows>()
  for (const f of rows)
    if (scored(f)) {
      if (!groups.has(f.position!)) groups.set(f.position!, [])
      groups.get(f.position!)!.push(f)
    }
  return positions
    .flatMap((p) => {
      const list = groups.get(p.position!) ?? [],
        n = list.length,
        good = successes(list)
      return (retired || p.status !== 'Retired') && n >= min && good * 100 < ceiling * n
        ? [{ p, list, n, good, wrong: list.filter((f) => f.result! >= 3).length, last: list.at(-1)!.date }]
        : []
    })
    .sort((a, b) => a.good * b.n - b.good * a.n || b.n - a.n || a.p.position!.localeCompare(b.p.position!))
}
const label = (p: Fact, day: string) =>
  [
    shortDate(p.g.date, day) || 'Undated',
    p.g.opponent,
    p.g.color,
    'Move ' + Math.ceil(p.ply! / 2),
    p.g.opening,
  ].join(' · ')
export function trainingInsights(
  s: Settings,
  inventory: Rows,
  activity: Rows,
  current: Rows,
  previous: Rows,
  cell: Link,
  day: string,
) {
  const list = stubborn(inventory, s.recentOnly ? current : activity, s.minAttempts, s.ceiling, s.showRetired)
  const key = s.breakdown
  const group = (f: Fact) =>
    key === 'Mode'
      ? f.mode
      : key === 'Previous outcome'
        ? f.previous
        : key === 'Prior mastery'
          ? f.beforeLevel
          : 'All'
  const stats = (rows: Rows) => ({
    accuracy: cell(rows, ratio(successes(rows), rows.length), '%'),
    positions: distinct(rows),
    good: successes(rows),
  })
  const a = current.filter(scored),
    b = previous.filter(scored)
  const retention = buckets.flatMap((bucket) => {
    const now = a.filter((f) => f.gap === bucket),
      prior = b.filter((f) => f.gap === bucket)
    const groups = Array.from(new Set([...now, ...prior].map(group))).sort()
    return (groups.length ? groups : ['All']).map((g) => ({
      label: bucket + (g === 'All' ? '' : ' · ' + g),
      now: stats(now.filter((f) => group(f) === g)),
      prior: stats(prior.filter((f) => group(f) === g)),
    }))
  })
  return {
    retention,
    later: stats(a.filter((f) => f.gap && buckets.slice(2, -1).includes(f.gap))),
    selection: cell(list.map((x) => x.p)),
    stubborn: list.map(({ p, list, n, good, wrong, last }) => ({
      id: p.position!,
      name: label(p, day),
      labels: [p.type, p.thinking, p.status].join(' · '),
      n,
      good,
      wrong,
      last: shortDate(last, day),
      due: p.status === 'Retired' ? 'Retired' : p.due ? reviewDate(p.due, day) : 'New',
      history: cell(list, ratio(good, n), '%'),
      game: cell([p]),
    })),
  }
}
export function playInsights(
  s: Settings,
  day: string,
  now: Rows,
  prior: Rows,
  positions: Rows,
  activity: Rows,
  moves: Rows,
  history: Rows,
  cell: Link,
  rushDecisions: Rows,
) {
  const r = ranges(s, day),
    comparable = !!(r.from && r.priorFrom && (r.priorTo < r.from || r.to < r.priorFrom))
  const population = (games: Rows, from: string, to: string) => {
    const ids = new Set(games.map((f) => f.g.id)),
      full = games.filter(reviewed)
    const logs = positions.filter((f) => ids.has(f.g.id) && reviewed(f) && f.kind === 'logged')
    const practice = activity.filter((f) => scored(f) && from && f.date >= from && f.date <= to)
    const engine = moves.filter((f) => ids.has(f.g.id) && f.g.complete)
    const analysed = games.filter((f) => f.g.complete).length
    const rate = ratio(engine.filter((f) => f.grade === 'Blunder').length, engine.length)
    return {
      logs,
      practice,
      engine,
      full,
      summary: {
        coverage: cell(full, full.length, '', full.length + '/' + games.length),
        practice: cell(practice),
        positions: distinct(practice),
        unknownPractice: practice.filter((f) => [f.type, f.thinking].includes('Unclassified')).length,
        unknown: logs.filter((f) => [f.type, f.thinking].includes('Unclassified')).length,
        engine: cell(engine, rate, '', fmt(rate) + ' · ' + analysed + '/' + games.length + ' games'),
      },
    }
  }
  const a = population(prior, r.priorFrom, r.priorTo),
    b = population(now, r.from, r.to)
  function compare(name: string, match: (f: Fact) => boolean) {
    const side = (p: typeof a, period: string) => {
      const tries = p.practice.filter(match),
        n = distinct(tries),
        games = p.full.length,
        logs = p.logs.filter(match),
        good = successes(tries)
      const missing = [
        games < 10 ? games + '/10 games' : '',
        tries.length < 10 ? tries.length + '/10 attempts' : '',
        n < 5 ? n + '/5 positions' : '',
      ].filter(Boolean)
      return {
        accuracy: cell(tries, ratio(good, tries.length), '%'),
        good,
        n,
        rate: cell(logs, ratio(logs.length, games, 10)),
        games,
        missing: missing.length ? period + ' ' + missing.join(', ') : '',
      }
    }
    const old = side(a, 'Prior'),
      current = side(b, 'Current'),
      limited = [old.missing, current.missing].filter(Boolean).join(' · ')
    const delta = (x: Cell, y: Cell) => (x.value == null || y.value == null ? null : y.value - x.value)
    const accuracy = delta(old.accuracy, current.accuracy),
      rate = delta(old.rate, current.rate)
    const trend = !limited && comparable ? reading(accuracy!, rate!) : undefined
    return { name, old, current, limited, accuracy, rate, trend }
  }
  const top = leading(now, b.logs)
  const differences = ['control', 'pool', 'strength'].filter((key) => {
    const mix = (rows: Rows) => new Set(rows.map((f) => f.g[key as 'control' | 'pool' | 'strength']))
    const x = mix(prior),
      y = mix(now)
    return x.size !== y.size || [...x].some((v) => !y.has(v))
  })
  const warnings = [
    a.full.length * now.length !== b.full.length * prior.length ? 'Review coverage changed.' : '',
    differences.includes('control') ? 'Time controls changed.' : '',
    differences.includes('pool') || differences.includes('strength') ? 'Opponent pools changed.' : '',
  ]
    .filter(Boolean)
    .join(' ')
  const focus = top && {
    code: top.code,
    cue: top.cue,
    examples: {
      ...cell(top.rows, top.count, '', top.rows.length + ' examples in ' + top.count + ' games'),
      active: top.rows.filter((f) => f.status === 'Active').length,
    },
    comparison: compare(
      top.code,
      (f) => f.thinking === top.rows[0].thinking && (!top.pair || f.type === top.rows[0].type),
    ),
  }
  const rush = rushing(rushDecisions)?.map(({ rows, n }) => cell(rows, n, '', n + '/' + rows.length))
  const table = (key: 'type' | 'thinking', items: Record<string, string>) =>
    Object.entries({ ...items, Unclassified: 'Unclassified' }).map(([code, name]) =>
      compare(code === 'Unclassified' ? name : code + ' · ' + name, (f) => f[key] === code),
    )
  const labels = new Map<string, string>()
  let edited = false
  for (const h of history) {
    const name = h.type + '/' + h.thinking
    if (labels.has(h.position!) && labels.get(h.position!) !== name) edited = true
    labels.set(h.position!, name)
  }
  return {
    comparable,
    focus,
    rush,
    warnings,
    edited: edited || activity.some((f) => f.relabeled),
    old: a.summary,
    current: b.summary,
    types: table('type', mistakeTypes),
    thinking: table('thinking', thinkingErrors),
  }
}
export type Insights = { play?: ReturnType<typeof playInsights>; training?: ReturnType<typeof trainingInsights> }
