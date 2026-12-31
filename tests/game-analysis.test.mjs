import assert from 'node:assert/strict'
import test from 'node:test'
import { Chess } from 'chess.js'
import { parseReviewGame } from '../src/lib/mistakePgn.ts'
import { grade, summary, phase, validateResult, eligibility, totals } from '../src/lib/gameAnalysis.ts'
import {timing as dashboardTime} from '../functions/lib/performance.ts'
import { rushed } from '../src/lib/gameClock.ts'
import { FixedEngine } from '../src/lib/analysisWorker.ts'

const cp = (value) => ({ unit: 'cp', value })
const mate = (value) => ({ unit: 'mate', value })
test('integer grades, precedence, raw losses and disputed evaluations', () => {
  const a = 'Acceptable',
    i = 'Inaccuracy',
    m = 'Mistake',
    b = 'Blunder'
  assert.deepEqual(
    [0, 49, 50, 99, 100, 249, 250].map((n) => grade(cp(0), cp(-n)).grade),
    [a, a, i, i, m, m, b],
  )
  for (const [best, played, expected] of [
    [cp(1100), cp(800), a],
    [cp(-800), cp(-1100), a],
    [cp(1100), cp(799), b],
    [mate(1), mate(8), a],
    [mate(-7), mate(-1), a],
    [cp(-999), mate(-2), b],
    [mate(2), mate(-1), b],
    [mate(3), cp(900), m],
    [mate(3), cp(0), b],
    [mate(4), cp(800), a],
    [mate(4), cp(799), m],
    [mate(4), cp(-1), b],
  ]) {
    assert.equal(grade(best, played).grade, expected)
  }
  assert.equal(grade(cp(120), cp(-30)).loss, 150)
  assert.equal(grade(cp(1100), cp(800)).loss, 300)
  assert.equal(grade(cp(1), mate(-3)).loss, null)
  assert(grade(cp(0), cp(50)).verify)
  assert(grade(mate(-1), cp(0)).verify)
})
const search = (move, value = 0) => ({ ...cp(value), line: [move], ms: 10, nodes: 49000, depth: 14 })
test('player-relative black and white scores, identity, forced moves, phase and bounded legal lines', () => {
  const game = parseReviewGame('1. e4 e5 *', 0)
  for (const [i, best] of ['d2d4', 'c7c5'].entries()) {
    const pos = game.positions[i]
    const row = { ply: i + 1, best: search(best, 120), played: search(pos.played, -30) }
    assert.equal(validateResult(pos, row).loss, 150)
    for (const invalid of [
      { played: null },
      { best: search('e1e7') },
      { ply: 4 },
      { played: search(best) },
      { best: { ...row.best, nodes: 1e7 } },
      { best: { ...row.best, line: [best, best] } },
    ])
      assert.throws(() => validateResult(pos, { ...row, ...invalid }))
  }
  const fen = '7k/8/8/6Q1/8/8/8/K7 b - - 0 1'
  const legal = new Chess(fen).moves({ verbose: true })
  assert.equal(legal.length, 1)
  const best = search(legal[0].lan)
  const forced = validateResult(
    { fen, ply: 2, played: legal[0].lan, moveNumber: 1 },
    { ply: 2, best, played: best },
  )
  assert.equal(forced.forced, true)
  assert.equal(forced.loss, 0)
  assert.equal(phase(fen, 1), 'endgame')
  assert.equal(phase(new Chess().fen(), 10), 'opening')
  assert.equal(phase(new Chess().fen(), 11), 'middlegame')
})
test('summary weights completed games and all scored moves separately', () => {
  const sample = (n, m, b) =>
    totals(
      Array.from({ length: n }, (_, i) => ({
        grade: i < m ? 'Mistake' : i < m + b ? 'Blunder' : 'Acceptable',
        ply: i + 1,
        forced: true,
      })),
      { readings: Array(n).fill({ elapsed: null }) },
    )
  const s = summary([sample(20, 2, 1), sample(30, 0, 0)], false)
  assert.deepEqual([s.mpg, s.bpg, s.b100, s.clean / s.games], [1, 0.5, 2, 0.5])
  assert.equal(summary([], true).mpg, null)
})
const header = '[Site "Chess.com"]\n[TimeControl "900+10"]\n[GRVersion "1"]\n[GRSide "White"]\n'
test('clock discrepancy and re-anchor beside a practice question, ignored nested variation', () => {
  const g = parseReviewGame(
    '\ufeff' +
      header.replaceAll('\n', '\r\n') +
      '[GRDecisionC "3 practice ? ? d2d4"]\n\n1. e4 {[%emt 0:00:12.74][%clk 0:15:07.3][%timestamp 27]} c6 {[%emt 0:00:14.64]} {[%tqu "En","Find a move.","","","d2d4","Good.",10]} 2. d4 $1 {[%emt 0:00:03.60][%clk 0:15:13.7][%timestamp 36]} (2. Nf3 {[%emt 0:00:59.00]} (2. Nc3)) d5 {[%emt 0:00:01.60]} *',
    0,
  )
  assert.equal(g.questions[0].kind, 'practice')
  const [a, , c] = g.timing.readings
  assert.equal(a.emt, 12740)
  assert(a.flags.includes('time disagreement'))
  assert.deepEqual(
    [c.before, c.after, c.elapsed, c.timestamp, c.quality],
    [907300, 913700, 3600, 3600, 'recorded'],
  )
  assert.equal(eligibility(g, 'w', '', 'unknown'), '')
  assert(eligibility(parseReviewGame('1. e4 c6 *', 0), 'w', '', 'unknown'))
})
test('independent anchors, broken chains, malformed, zero, unknown conventions and controls', () => {
  const moves =
    '1. e4 {[%clk 0:15:07.3]} c6 2. d4 {[%clk 0:15:13.7]} d5 3. e5 Bf5 4. Nf3 {[%emt 0:00:00]} e6 5. Be2 {[%clk 0:14:59]} c5 6. O-O {[%timestamp 36]} *'
  const times = (h) => parseReviewGame(h + '\n' + moves, 0).timing.readings
  const t = times(header)
  assert.equal(t[0].elapsed, null)
  assert.equal(t[2].elapsed, 3600)
  assert.equal(t[6].elapsed, 0)
  assert.equal(t[6].before, null)
  assert.equal(t[10].before, 899000)
  assert.equal(t[10].elapsed, 3600)
  assert.equal(times(header.replace('Chess.com', 'Other'))[10].elapsed, null)
  assert.equal(times(header.replace('900+10', '40/7200:3600'))[2].elapsed, null)
  const bad = parseReviewGame(header + '\n1. e4 {[%emt wrong]} e5 {[%clk 0:19:00]} *', 0).timing.readings
  assert.equal(bad[0].elapsed, null)
  assert(bad[1].flags.includes('clock reset'))
})
test('rushed thresholds are strict and uncertainty is not a decision', () => {
  const t = { elapsed: 9900, before: 301000, quality: 'recorded', uncertainty: 0 }
  assert.equal(rushed(t, 11, false), true)
  for (const [patch, n, forced] of [
    [{}, 10, false],
    [{}, 11, true],
    [{ elapsed: 10000 }, 11, false],
    [{ before: 300000 }, 11, false],
  ])
    assert.equal(rushed({ ...t, ...patch }, n, forced), false)
  assert.equal(rushed({ ...t, uncertainty: 10000 }, 11, false), null)
})
test('two synthetic emt exports with 81 observations and seven selected questions', () => {
  for (const [side, n, total, selected] of [
    ['White', 32, 426040, { 8: 53100, 11: 12800, 14: 57500, 15: 80200 }],
    ['Black', 49, 726640, { 17: 66100, 20: 46600, 24: 19000 }],
  ]) {
    const chess = new Chess()
    let pgn = header.replace('White', side) + '\n'
    const other = total - Object.values(selected).reduce((a, b) => a + b, 0)
    const count = Math.floor(n / 2) - Object.keys(selected).length
    let left = other
    for (let i = 0; i < n; i++) {
      const mine = chess.turn() === side[0].toLowerCase(),
        number = Math.floor(i / 2) + 1
      const move = chess.moves({ verbose: true })[(i * 7 + 3) % chess.moves().length]
      if (mine && selected[number]) pgn += '{[%tqu "En","Choose","","","' + move.lan + '","Good",10]} '
      const ms = mine ? (selected[number] ?? Math.min(left, Math.ceil(other / count))) : 1500
      if (mine && !selected[number]) left -= ms
      pgn +=
        chess.move(move).san +
        ' {[%emt 0:' +
        String(Math.floor(ms / 60000)).padStart(2, '0') +
        ':' +
        ((ms % 60000) / 1000).toFixed(3).padStart(6, '0') +
        ']} '
    }
    const g = parseReviewGame(pgn + '*', 0),
      t = g.timing.readings
    assert.equal(t.length, n)
    const player=t.filter((_,i)=>g.positions[i].color===g.side)
    assert.equal(player.length,side==='White'?16:24)
    const measures=est=>player.map(r=>dashboardTime(r,Math.ceil(r.ply/2),false,est,true))
    assert.equal(measures(false).filter(x=>x.raw).length,player.length)
    assert.equal(measures(false).filter(x=>x.direct||x.before!==null).length,0)
    assert.equal(measures(true).filter(x=>x.before!==null).length,player.length-1)
    assert(t.every((r) => r.emt !== null && r.clk === null))
    assert.equal(
      t.filter((_, i) => g.positions[i].color === g.side).reduce((s, r) => s + r.emt, 0),
      total,
    )
    assert.equal(g.questions.length, Object.keys(selected).length)
    for (const q of g.questions) assert.equal(t[q.ply - 1].emt, selected[q.moveNumber])
  }
})
test('UCI double ignores bounds, recovers changed bestmove, rejects wrong restricted line and worker failure', async (t) => {
  const sent = []
  let wrong = false
  class Worker {
    postMessage(cmd) {
      sent.push(cmd)
      const lines =
        cmd === 'uci'
          ? ['id name Stockfish 19 Lite WASM', 'uciok']
          : cmd === 'isready'
            ? ['readyok']
            : cmd.startsWith('go')
              ? [
                  cmd.includes('searchmoves')
                    ? 'info depth 12 score cp 30 nodes 49800 pv e2e4'
                    : 'info depth 11 score cp 22 nodes 40000 pv d2d4',
                  'info depth 13 score cp 40 lowerbound nodes 50000 pv e2e4',
                  wrong ? 'bestmove d2d4' : 'bestmove e2e4',
                ]
              : []
      for (const data of lines) queueMicrotask(() => this.onmessage({ data }))
    }
    terminate() {}
  }
  globalThis.Worker = Worker
  t.after(() => delete globalThis.Worker)
  const e = new FixedEngine()
  await e.start()
  assert.equal((await e.search([])).value, 30)
  assert(sent.includes('go nodes 50000 searchmoves e2e4'))
  wrong = true
  await assert.rejects(e.search([], 'e2e4'))
  const pending = e.command('fake', () => undefined)
  e.worker.onerror()
  await assert.rejects(pending)
  e.close()
})

test('clock-only no-increment math, missing time and measured vs estimated rushing populations', () => {
  const g = parseReviewGame(
    header.replace('900+10', '900') + '\n1. e4 {[%clk 0:14:56.5]} e5 2. Nf3 {[%clk 0:14:53]} Nc6 *',
    0,
  )
  assert.equal(g.timing.readings[0].elapsed, 3500)
  assert.equal(g.timing.readings[2].elapsed, 3500)
  const reading = { before: 350000, elapsed: 5000, quality: 'recorded', beforeSource: 'clk', uncertainty: 0 }
  const data = totals(
    ['Acceptable', 'Mistake', 'Blunder', 'Blunder'].map((grade, i) => ({
      grade,
      ply: i + 1,
      moveNumber: 11,
      forced: i === 3,
    })),
    { normalized: {}, readings: [reading, reading, { ...reading, beforeSource: 'estimate' }, reading] },
  )
  const measured = summary([data], false),
    combined = summary([data], true)
  assert.deepEqual([measured.rush, measured.errors, combined.rush, combined.errors], [2, 1, 3, 2])
  assert.equal(combined.b100, 50)
})
test('repetition history, automatic draw, setup, variant and incomplete sources', () => {
  const cycles = 'Nf3 Nf6 Ng1 Ng8 '
  const reason = (pgn) => eligibility(parseReviewGame(header + '\n' + pgn, 0), 'w', '', 'unknown')
  assert.equal(reason(cycles.repeat(2) + 'e4 *'), '')
  assert.equal(reason(cycles.repeat(4) + 'e4 *'), 'move after automatic draw')
  assert.equal(reason('[Variant "Chess960"]\n\n1. e4 c5 *'), 'unsupported variant')
  assert.equal(reason('[FEN "7k/8/8/6Q1/8/8/8/K7 b - - 0 1"]\n\n1... Kh7 *'), 'fragment or setup')
  assert.equal(reason('1. e4 *'), 'incomplete game context')
})


import { classifyTactic, importFinding, reviewKind } from '../src/lib/importCriteria.ts'

const importExplanation = (...args) => importFinding(...args)?.explanation

test('only immediate material with two agreeing lines earns a comment', () => {
  const board = new Chess()
  board.move('e4')
  board.move('f5')
  const fen = board.fen()
  const played = { ...cp(0), line: ['a2a3','a7a6'] }
  const pawn = { best: { ...cp(150), line: ['e4f5','a7a6'] }, played }
  const later = { best: { ...cp(150), line: ['d2d3','a7a6','e4f5'] }, played }
  const explain = (initial, ...checks) => importExplanation(fen, initial, checks)
  assert.equal(explain(pawn, pawn, later), 'Missed 2.exf5, taking the pawn on f5.')
  assert.equal(explain(pawn, pawn), undefined)
  assert.equal(explain(pawn, later, later), undefined)
  assert.equal(explain(later, later, later), undefined)
  assert.equal(reviewKind({ ...pawn, best: { ...pawn.best, value: 99 } }), undefined)
  const loss = { best: { ...cp(150), line: ['e4e5','a7a6'] }, played: { ...cp(0), line: ['a2a3','f5e4'] } }
  assert.equal(explain(loss, loss, loss), '2.a3 allows 2...fxe4, taking your pawn on e4.')
})

test('a recaptured pawn and a later pawn loss do not qualify on move 10', () => {
  const fen = 'rn1qk1nr/1b1pbpp1/p1p1p2p/3P4/2B1P3/2N2N2/PP3PPP/R1BQ1RK1 w kq - 0 10'
  const pair = { best: { ...cp(572), line: ['d5d6','e7f8'] },
    played: { ...cp(206), line: ['c1e3','c6d5','e4d5','g8f6','d1b3','b7d5'] } }
  assert.equal(importExplanation(fen, pair, [pair,pair]), undefined)
})

test('verify actual mate in one, excluding slower wins and unavoidable mates', () => {
  const board = new Chess()
  board.move('f3')
  board.move('e5')
  const allowed = {best: {...cp(0), line:['e2e4']}, played: {...mate(-1), line:['g2g4','d8h4']}}
  assert.equal(importExplanation(board.fen(), allowed, [allowed]), '2.g4 allows checkmate in one with 2...Qh4#.')
  assert.equal(importExplanation(board.fen(), allowed, [{...allowed,best:{...allowed.best,value:-6,unit:'mate'}}]), undefined)
  assert.equal(reviewKind({...allowed,played:{...allowed.played,value:-2}}), undefined)
  board.move('g4')
  const missed = {best: {...mate(1), line:['d8h4']}, played: {...cp(0), line:['b8c6']}}
  assert.equal(importExplanation(board.fen(), missed, [missed]), 'Missed checkmate in one with 2...Qh4#.')
  assert.equal(importExplanation(board.fen(), missed, [{...missed,played:{...missed.played,value:10,unit:'mate'}}]), undefined)
  assert.equal(reviewKind({...missed,best:{...missed.best,value:3}}), undefined)
})

test('classify the verified tactic using the position before the move', () => {
  const board = new Chess()
  board.move('e4')
  board.move('f5')
  assert.deepEqual(classifyTactic(board.move('a3'), board.move('fxe4')), { type: 'HP', thinking: 'T1' })
  board.reset()
  board.move('e4')
  board.move('d5')
  assert.deepEqual(classifyTactic(board.move('Bc4'), board.move('dxc4')), { type: 'HP', thinking: 'T3' })
  board.reset()
  board.move('f3')
  board.move('e5')
  const played = board.move('g4')
  const mate = board.move('Qh4#')
  assert.deepEqual(classifyTactic(played, mate), { type: 'KS', thinking: 'T3' })
  assert.deepEqual(classifyTactic(mate), { type: 'MT', thinking: 'T2' })
  const checked = new Chess('8/pppk1p2/7Q/6p1/8/P2P1R1b/2Pq1KRP/8 w - - 7 36')
  assert.deepEqual(classifyTactic(checked.move('Kg3'), checked.move('Qxg2#')), { type: 'KS', thinking: '' })
})
