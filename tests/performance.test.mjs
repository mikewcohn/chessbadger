import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaults, ranges, change, outcome } from '../src/lib/performance.ts'
import { engineRates, report, sets } from '../functions/lib/performanceReport.ts'
import { timing } from '../functions/lib/performance.ts'
import { addDays } from '../src/lib/reviewSchedule.ts'
import { rate, scoreTacticalGame, tacticalPeriods, tacticalReport } from '../src/lib/tacticalPerformance.ts'
const day = '2028-03-01'
test('tactical rates keep raw score drops, opportunities and played captures distinct', () => {
  const hanging = '5r1k/8/8/8/4p3/5N2/8/K2Q4 w - - 0 1'
  const winning = '7k/8/8/3r4/8/8/8/K2Q4 w - - 0 1'
  const run = (fen, loss, played, best, history) => scoreTacticalGame({
    id: 'one',
    decisions: JSON.stringify([[1, fen, 'Kb1', 'Ng5', loss, played, best]]),
    history: JSON.stringify(history),
  }).events
  const played = ['a1b1', 'e4f3']
  const punished = run(hanging, 250, played, ['f3g5', 'h8g8'], played)
  assert.equal(punished.drop.length, 1)
  assert.equal(punished.hung[0].punished, true)
  assert.equal(punished.missed.length, 0)
  const overlooked = run(hanging, 249, played, ['f3g5', 'h8g8'], ['a1b1', 'h8g8'])
  assert.equal(overlooked.drop.length, 0)
  assert.equal(overlooked.hung[0].punished, false)
  const missed = run(winning, null, ['a1b1', 'h8g8'], ['d1d5', 'h8g7'], ['a1b1', 'h8g8'])
  assert.equal(missed.drop.length, 0)
  assert.equal(missed.missed[0].line, 'Qxd5 Kg7')
})

test('tactical periods split a game at the exact move boundary and the rolling rate pools whole games', () => {
  const games = Array.from({ length: 22 }, (_, index) => ({
    id: String(index), date: addDays(day, index - 21), time: '', rapid: true, opponent: 'Guest',
    moves: index === 21 ? 6 : 2,
  }))
  const inventory = { day, games }
  const scope = { rapid: true, compare: true }
  const periods = tacticalPeriods(inventory, { ...scope, unit: 'moves', count: 4 })
  assert.deepEqual(periods.current.map(s => [s.game.id, s.from, s.to]), [['21', 2, 6]])
  assert.deepEqual(periods.prior.map(s => [s.game.id, s.from, s.to]), [['20', 0, 2], ['21', 0, 2]])
  const records = new Map(games.map(game => [game.id, {
    plies: Array.from({ length: game.moves }, (_, index) => 2 * index + 1),
    events: { drop: [{ ply: 1 }, { ply: 9 }].slice(0, game.moves === 6 ? 2 : 1), hung: [], missed: [] },
  }]))
  const data = tacticalReport(periods, records)
  assert.equal(data.current.records.drop.length, 1)
  assert.equal(data.prior.records.drop.length, 2)
  assert.equal(data.trend[0].moves, 44)
  assert.equal(data.trend[0].totals.drop, 21)
  assert.equal(rate(21, 44), 2100 / 44)
  const days = tacticalPeriods(inventory, { ...scope, unit: 'days', count: 2 })
  assert.deepEqual(days.current.map(s => s.game.id), ['20', '21'])
  assert.deepEqual(days.prior.map(s => s.game.id), ['18', '19'])
  const single = tacticalPeriods(inventory, { ...scope, compare: false, unit: 'games', count: 5 })
  assert.equal(single.current.length, 5)
  assert.deepEqual(single.prior, [])
})

const f = (i) => ({
  g: {
    id: String(i),
    time: '',
    date: day,
    complete: true,
    coverage: 'fully reviewed',
    total: 25,
    opening: 'English',
    opponent: 'Guest',
    color: 'White',
    pool: 'Rapid',
    rating: 1600,
  },
  date: day,
})
test('engine denominators, rolling windows and manual cohorts do not multiply games', () => {
  const games = [f(1), f(2)]
  const moves = Array.from({ length: 50 }, (_, i) => ({
    ...games[i < 20 ? 0 : 1],
    grade: i < 2 ? 'Mistake' : i === 2 ? 'Blunder' : 'Acceptable',
    ply: i * 2 + 1,
  }))
  assert.deepEqual(
    engineRates(2, moves).map((n) => Number(n.toFixed(1))),
    [2, 1, 0.5, 50, 16.7, 0, 6],
  )
  const logged = Array.from({ length: 5 }, (_, i) => ({
    ...games[0],
    ply: i * 2 + 1,
    position: String(i),
    type: i === 3 ? 'FT' : 'MT',
    thinking: i === 3 ? 'T1' : 'T2',
    kind: i === 4 ? 'practice' : 'logged',
  }))
  const s = defaults(false)
  const run = (pick) => report(s, false, day, games, logged, moves, [], [], pick)
  const data = run()
  const table = (name) => data.sections.find((a) => a.title === name).rows
  const mt = table('Mistake types').find((a) => a.label.startsWith('MT'))
  assert.equal(mt.cells[2].value, 15)
  assert.equal(table('Mistake types').find((a) => a.label.startsWith('FT')).cells[2].value, 5)
  assert.equal(table('Thinking errors')[1].cells[1].value, 75)
  const key = table('Mistake type × thinking error').find((a) => a.label === 'MT').cells[1].key
  assert.equal(run(key).target.length, 3)
  s.by = 'rolling'
  assert.equal(run().series[0].length, 2)
  for (let i = 3; i <= 20; i++) games.push(f(i))
  assert.equal(run().series[0].length, 1)
  assert.equal(run().series[0][0].cell.value, 2)
  games[3].g.pool = 'Blitz'
  assert.equal(run().cards[0].cells[0].value, null)
  s.filters.type = ['FT']
  assert.equal(run().cards[4].cells[0].value, 2)
  games[19].g.complete = false
  games[19].g.state = 'pending'
  s.period = 'g10'
  assert.equal(sets(s, games, day, false).now.length, 10)
  assert.equal(run().sample, 9)
})
test('historical practice counts a position once and separates unfinished work', () => {
  const g = f(0),
    p = { ...g, position: '1', status: 'Retired', type: 'MT', thinking: 'T2' }
  const events = [0, 0, 0, 0, 1, 1, 2, 3, 4, 5, 7, 6].map((result, i) => ({
    ...p,
    result,
    mode: 'Custom practice',
    hint: [1, 2, 7].includes(result) ? 'With hints' : 'Without hints',
    session: 'a',
    ms: i === 1 ? null : 1000,
  }))
  const d = report(defaults(true), true, day, [g], [p], [], events, [])
  assert.deepEqual(
    d.cards.slice(0, 4).map((a) => a.cells[0].value),
    [1, 1, 10, 40],
  )
  assert.deepEqual(
    d.sections.find((a) => a.title === 'Independence & hints').rows.map((a) => a.cells[1].value),
    [30, 80, 30],
  )
  assert.equal(d.sections.find((a) => a.title === 'Scored outcomes').rows[4].cells[1].value, 10)
  assert.equal(outcome({ wrong: 1, hints: 2, outcome: 'revealed' }, 0), 4)
  assert.equal(outcome({ wrong: 1, hints: 2, outcome: 'solved' }, 0), 3)
  assert.equal(outcome({ wrong: 1, hints: 0, outcome: '', expires: 99 }, 100), 5)
  assert.equal(outcome({ wrong: 1, hints: 0, outcome: '', expires: 101 }, 100), 6)
})
test('clocks use strict common comparison boundaries and explicit estimates', () => {
  const t = {
    elapsed: 9900,
    before: 301000,
    uncertainty: 0,
    beforeSource: 'clk',
    flags: [],
    quality: 'recorded',
  }
  const check = (patch = {}, n = 11, forced = false, estimates = false) =>
    timing({ ...t, ...patch }, n, forced, estimates, true)
  assert.equal(check().rush, true)
  assert.equal(check({ elapsed: 10000 }).rush, false)
  for (const v of [
    check({ before: 300000 }),
    check({ before: null }),
    check({}, 10),
    check({}, 11, true),
    check({ uncertainty: 2000 }),
    check({ beforeSource: 'estimate' }),
  ])
    assert.equal(v.rush, null)
  assert.equal(check({ beforeSource: 'estimate' }, 11, false, true).rush, true)
  const games = [f(0)]
  const list = [0, 5, 10, 20, 30, 60].map((elapsed, i) => ({ ...games[0], ply: i * 2 + 1, elapsed }))
  const bins = report(defaults(false), false, day, games, [], list, [], []).sections.find((a) =>
    a.title.startsWith('Thinking time'),
  )
  assert.deepEqual(
    bins.rows.map((r) => r.cells[0].value),
    [1, 1, 1, 1, 1, 1],
  )
})
test('relative months, leap year, fixed cohorts and missing baselines', () => {
  const s = defaults(false)
  s.period = 'last'
  assert.equal(ranges(s, day).to, '2028-02-29')
  assert.equal(ranges(s, '2027-01-04').from, '2026-12-01')
  s.period = 'month'
  assert.equal(ranges(s, '2028-03-31').priorTo, '2028-02-29')
  assert.equal(change(3, 0), '+3')
  assert.equal(change(75, 65, true), '+10 pp')
  const games = Array.from({ length: 100 }, (_, i) => ({ ...f(i), date: addDays(day, -i) }))
  games[1].date = ''
  s.period = 'g20'
  const a = sets(s, games, day, false)
  assert.equal(a.now.at(0).g.id, '20')
  assert.equal(a.prior.at(-1).g.id, '21')
  assert.equal(a.unknown.length, 1)
})

test('coverage keeps pending and zero-error games, and excludes bots and fragments', () => {
  const games = Array.from({ length: 7 }, (_, i) => f(i))
  for (const [i, reason] of [
    [3, 'bot'],
    [4, 'fragment or setup'],
  ])
    games[i].g.reason = reason
  for (const i of [2, 5]) games[i].g.complete = false
  games[2].g.state = 'pending'
  games[5].g.state = 'incompatible'
  games[6].g.coverage = 'partially reviewed'
  const s = defaults(false)
  const moves = games.slice(0, 2).map((g, i) => ({ ...g, ply: 1, grade: i ? 'Acceptable' : 'Blunder' }))
  const logged = [
    { ...games[6], position: 'a', type: 'MT', thinking: 'T2' },
    { ...games[2], position: 'b', type: 'MT', thinking: 'T2' },
  ]
  const run = () => report(s, false, day, games, logged, moves, [], [])
  assert.deepEqual(
    run().coverage.map((a) => a.cells[0].value),
    [5, 3, 1, 0, 4],
  )
  const heat = () =>
    run()
      .sections.find((a) => a.style === 'heat')
      .rows.at(-1).cells[1].value
  assert.equal(heat(), 1)
  logged[1].thinking = 'T1'
  assert.equal(heat(), 0)
  assert.equal(run().cards[4].cells[0].value, 50)
  s.manual = 'all'
  assert.equal(heat(), 1)
})
test('historical labels and mastery stay in their own periods after retirement', () => {
  const g = f(1),
    p = { ...g, position: 'p', type: 'FT', thinking: 'T1', level: 'Mastered', status: 'Retired' }
  const snapshots = [
    { ...p, date: '2028-01-01', kind: 'added', level: 'New', type: 'MT' },
    { ...p, date: '2028-02-25', kind: 'change', level: 'Mastered' },
    { ...p, date: day, kind: 'change', level: 'Retired' },
  ]
  const s = { ...defaults(true), period: 'custom', from: '2028-01-01', to: '2028-01-31' }
  const d = report(s, true, day, [g], [p], [], [], snapshots)
  const old = d.sections.find((a) => a.title === 'Mastery history').rows
  assert.equal(old.length, 1)
  assert.deepEqual(
    old[0].cells.map((c) => c.value),
    [1, 0, 1, 0, 0, 0, 0],
  )
  assert.equal(d.sections[0].rows.at(-1).cells[0].value, 1)
  assert.equal(d.queue[0].value, 0)
})

import {
  reviewDate,
  shortDate,
  dateRange,
  mondayColumn,
  localDate,
  localDateTime,
} from '../src/lib/reportDates.ts'
test('scheduled reviews use weekdays through day six in the player calendar', () => {
  const today = '2026-12-30'
  assert.equal(reviewDate('2026-12-29', today), '29 December')
  assert.equal(reviewDate(today, today), 'Today')
  assert.equal(reviewDate('2026-12-31', today), 'Tomorrow')
  assert.equal(reviewDate('2027-01-01', today), 'Friday')
  assert.equal(reviewDate('2027-01-05', today), 'Tuesday')
  assert.equal(reviewDate('2027-01-06', today), '6 January 2027')
  assert.equal(reviewDate('2026-12-30', '2026-12-23'), '30 December')
  assert.equal(reviewDate('2026-03-09', '2026-03-08'), 'Tomorrow')
})

test('readable dashboard dates preserve calendar year, unequal comparisons and weekday alignment', () => {
  const now = '2026-12-30'
  const local = new Date(2026, 11, 30, 23, 45)
  assert.equal(localDate(local, now), '30 December')
  assert.equal(localDateTime(local.getTime()), '30 December 2026, ' + local.toLocaleTimeString())
  assert.equal(shortDate(now, now), '30 December')
  assert.equal(shortDate('2027-01-06', now), '6 January 2027')
  assert.equal(shortDate('2026-09', now), 'September')
  assert.equal(shortDate('2026-12-07', now), '7 December')
  assert.equal(shortDate('2025-12-07', now), '7 December 2025')
  assert.equal(dateRange('2025-12-30', '2026-01-03', now), '30 December 2025 – 3 January 2026')
  assert.equal(dateRange('2026-11-07', '2026-12-03', now), '7 November – 3 December')
  const r = ranges(defaults(true), now)
  assert.equal(r.label, '1–30 December')
  assert.equal(r.prior, '1–30 November')
  assert.equal(
    ranges({ ...defaults(true), compare: 'custom', priorFrom: '2026-11-01', priorTo: '2026-11-14' }, now)
      .prior,
    '1–14 November (14 days)',
  )
  assert.deepEqual(
    ['01', '06', '07'].map((d) => mondayColumn('2026-12-' + d)),
    [2, 7, 1],
  )
})

test('rapid overview selects the latest twenty eligible rapid games before counting classified mistakes', () => {
  const games = Array.from({ length: 22 }, (_, i) => f(i + 10))
  for (const row of games) row.g.rapid = true
  games.at(-1).g.rapid = false
  const s = { ...defaults(false), period: 'g20rapid', compare: 'off' }
  const positions = games.map((g, i) => ({
    ...g,
    position: String(i),
    kind: i === 2 ? 'practice' : 'engine',
    type: 'HP',
  }))
  const run = (pick) => report(s, false, day, games, positions, [], [], [], pick)
  const r = run()
  assert.equal(r.sample, 20)
  const cell = r.patterns[0].cells[0]
  assert.equal(cell.n, 19)
  assert.equal(run(cell.key).target[0].position, '1')
  assert.equal(run(cell.key).target.at(-1).position, '20')
})

test('training combines local days, retains first-ever puzzle outcomes, and keeps the current streak across ranges', async () => {
  const { trainingOverview } = await import('../functions/lib/trainingOverview.ts')
  const dates = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Denver' })
  const attempts = ['a', 'a', 'b', 'b', 'c'].map((puzzle_id, i) => ({
    puzzle_id,
    checked_at: i === 0 ? '2028-02-29T01:00:00Z' : '2028-03-01T03:00:00Z',
    duration_ms: 1000,
    result: i === 0 ? 'incorrect' : i === 2 ? 'answer-viewed' : 'correct',
  }))
  const result = trainingOverview(
    attempts,
    [
      { date: '2028-02-29', ms: 2000, result: 0 },
      { date: day, result: 8 },
    ],
    day,
    dates,
    { from: '2028-02-29', to: day },
  )
  assert.deepEqual(result, {
    days: 1,
    streak: 2,
    totalMs: 6000,
    puzzleMs: 4000,
    first: 2,
    accuracy: 50,
    solved: 3,
  })
})
