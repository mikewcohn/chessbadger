import { test } from 'node:test'
import assert from 'node:assert/strict'
import { report } from '../functions/lib/performanceReport.ts'
import { leading, reading, rushing, exposures, gap, stubborn } from '../functions/lib/performanceInsights.ts'
import { defaults } from '../src/lib/performance.ts'
import { localDay, modes } from '../src/lib/reviewSchedule.ts'
import { encodeCSV, dropdown, initialLayout, validLayout } from '../src/lib/coaching.ts'
const day = '2026-12-30',
  prior = '2026-11-29'
const array = (n, fn) => Array.from({ length: n }, (_, i) => fn(i))
const game = (id, date = day) => ({
  date,
  g: {
    id: String(id),
    date,
    coverage: 'fully reviewed',
    complete: true,
    time: '',
    color: 'White',
    opening: 'Ruy Lopez',
    pool: 'Rapid',
    rating: null,
  },
})
const position = (f, i) => ({
  ...f,
  position: f.g.id + '-' + i,
  type: 'HP',
  thinking: 'T1',
  kind: 'logged',
  status: 'Active',
  ply: 2 * i + 1,
})
test('independent transfer populations, denominators, sparse readings, thresholds and drill-downs', () => {
  const a = array(20, (i) => game(i, prior)),
    b = array(20, (i) => game(i + 20))
  const partial = game(50)
  partial.g.coverage = 'partially reviewed'
  const old = position(game(51, '2025-09-01'), 0)
  const logs = [
    ...array(28, (i) => position(a[i % 18], i)),
    ...array(12, (i) => position(b[i], i)),
    position(partial, 0),
    { ...position(b[15], 0), kind: 'practice' },
    old,
  ]
  logs[30].status = 'Retired'
  const tries = (date, n) => array(20, (i) => ({ ...old, position: String(i % 5), date, result: i < n ? 0 : 3 }))
  const practice = [...tries(prior, 13), ...tries(day, 17), { ...old, date: day, result: 6 }]
  const run = (patch = {}, games = b, events = practice, key) =>
    report(
      { ...defaults(false), ...patch },
      false,
      day,
      [...a, ...games, partial, { g: old.g, date: old.date }],
      logs,
      [{ ...b[17], grade: 'Blunder' }],
      events,
      [],
      key,
    )
  const p = run().insights.play,
    hp = p.types[0]
  assert.deepEqual(
    [hp.old.rate.value, hp.current.rate.value, hp.old.accuracy.value, hp.current.accuracy.value, hp.accuracy],
    [14, 6, 65, 85, 20],
  )
  assert.equal(hp.trend.message, 'Improving in both')
  assert.equal(run({}, b, practice, hp.current.rate.key).target.length, 12)
  assert.equal(run({}, b, practice, hp.current.accuracy.key).target.length, 20)
  assert.equal(p.types[1].current.rate.value, 0)
  assert.equal(p.types[1].current.accuracy.value, null)
  assert.equal(p.current.engine.value, 100)
  assert.equal(p.thinking[0].current.rate.n, 12)
  assert.match(run({}, b.slice(0, 9)).insights.play.types[0].limited, /9\/10 games/)
  assert.match(
    run(
      {},
      b,
      practice.filter((f) => f.position !== '4'),
    ).insights.play.types[0].limited,
    /4\/5 positions/,
  )
  assert.equal(run({}, []).insights.play.types[0].current.rate.value, null)
  for (const patch of [
    { compare: 'off' },
    { period: 'g10' },
    { period: 'unknown' },
    { period: 'all' },
    { compare: 'custom', priorFrom: prior, priorTo: day },
  ]) {
    const result = run(patch).insights.play
    assert.equal(result.comparable, false)
    assert.equal(result.types[0].trend, undefined)
  }
  assert.equal(run({ filters: { opening: ['Other'] } }).insights.play.current.practice.n, 0)
})
test('all nine inclusive direction combinations and a rounded near miss', () => {
  for (const [a, x] of [
    [-5, 'declined'],
    [0, 'stayed steady'],
    [5, 'improved'],
  ])
    for (const [b, y] of [
      [-1, 'fell'],
      [0, 'stayed steady'],
      [1, 'rose'],
    ]) {
      const t = reading(a, b)
      assert.equal(
        t.message,
        a === 5 && b === -1 ? 'Improving in both' : 'Practice ' + x + '. Game rate ' + y + '.',
      )
      assert.equal(t.unfamiliar, a === 5 && b >= 0)
    }
  assert.equal(reading(4.999, -0.999).message, 'Practice stayed steady. Game rate stayed steady.')
})
test('exposure history precedes mode and range selection, including hints and local DST', () => {
  const p = position(game(1), 0)
  const event = (date, result = 0, mode = modes.daily) => ({ ...p, mode, date, stamp: Date.parse(date), result })
  const events = [
    event('2026-12-01'),
    event('2026-12-05', 0, modes.custom),
    event('2026-12-11', 8),
    event('2026-12-12'),
  ]
  exposures(events)
  assert.deepEqual(
    events.map((e) => e.gap),
    ['First recorded', '2–4 days', undefined, '5–10 days'],
  )
  const s = { ...defaults(true), period: 'custom', from: '2026-12-10', to: day, filters: { mode: [modes.daily] } }
  const r = report(s, true, day, [game(1)], [p], [], events, [])
  assert.equal(r.insights.training.retention.find((x) => x.label === '5–10 days').now.accuracy.n, 1)
  events[1].result = 7
  events[2].result = 6
  exposures(events)
  assert.equal(events[3].gap, '5–10 days')
  const local = (t) => localDay('America/Denver', Date.parse(t))
  const dst = [event(local('2026-03-08T07:30Z')), event(local('2026-03-09T06:15Z')), event('2026-03-09')]
  dst[0].baseline = true
  exposures(dst)
  assert.deepEqual(
    dst.map((f) => f.gap),
    ['Unknown', '1 day', 'Same day'],
  )
  assert.deepEqual([1, 2, 4, 5, 10, 11, 30, 31, 60, 61].map(gap), [
    '1 day',
    '2–4 days',
    '2–4 days',
    '5–10 days',
    '5–10 days',
    '11–30 days',
    '11–30 days',
    '31–60 days',
    '31–60 days',
    '61+ days',
  ])
})
test('stubborn thresholds, assisted success vs failures, lifetime ordering', () => {
  const positions = array(5, (i) => position(game(i), 0))
  positions[4].status = 'Retired'
  const attempts = [
    [0, 0, 3, 4, 1, 6],
    [0, 0, 0, 1, 1, 1],
    [0, 3, 4, 5],
    [0, 0, 2, 4, 3],
    [4, 4, 4, 4, 4],
  ].flatMap((a, i) => a.map((result) => ({ ...positions[i], result })))
  const r = stubborn(positions, attempts)
  assert.deepEqual(
    r.map((x) => [x.p.g.id, x.n, x.good, x.wrong]),
    [
      ['0', 5, 2, 2],
      ['3', 5, 2, 2],
    ],
  )
  assert.equal(stubborn(positions, attempts, 4, 51, true).length, 5)
})
test('pattern ranks distinct games then count and code, rush fractions use only eligible moves', () => {
  const games = array(10, (i) => game(i)),
    p = games.map((g, i) => position(g, i))
  assert.equal(leading(games, [p[0], p[0], p[0]]), undefined)
  assert.equal(leading(games.slice(1), p), undefined)
  const alternate = p.slice(3, 6).map((f) => ({ ...f, type: 'CE', thinking: 'T2' }))
  assert.equal(leading(games, [...p.slice(0, 3), ...alternate]).code, 'CE × T2')
  assert.equal(leading(games, [...p.slice(0, 4), ...alternate, ...alternate]).code, 'HP × T1')
  for (const thinking of ['T1', 'T2', 'T3'])
    assert.ok(
      leading(
        games,
        p.map((f) => ({ ...f, type: 'Unclassified', thinking })),
      ).cue,
    )
  const moves = [
    ...array(20, (i) => ({ rush: true, grade: i < 3 ? 'Blunder' : 'Good' })),
    ...array(20, (i) => ({ rush: false, grade: i < 2 ? 'Mistake' : 'Good' })),
  ]
  assert.equal(rushing(moves)[0].n, 3)
  moves[0].rush = null
  assert.equal(rushing(moves), undefined)
})
test('exact dropdown text, ordered CSV fields, UTF-8, escaping and formula guards', () => {
  assert.deepEqual(Object.values(dropdown), [
    "Tactical Mistake 1: Missed the opponent's threat",
    'Tactical Mistake 2: Missed my own opportunity',
    "Tactical Mistake 3: Missed the opponent's reply",
  ])
  const layout = { headers: false, fields: ['Opponent', 'Date played'] }
  assert.ok(validLayout(layout))
  assert.ok(!validLayout({ ...initialLayout, fields: ['FEN', 'FEN'] }))
  assert.equal(encodeCSV(layout, [['2026-12-01', 'Zoë, "♞"\nCafé']]), '"Zoë, ""♞""\nCafé","2026-12-01"\r\n')
  for (const v of ['=1', '+1', '-1', '\t1', ' @name', '\uFEFF=1'])
    assert.ok(encodeCSV(layout, [['', v]]).startsWith('"' + String.fromCharCode(39)))
})
