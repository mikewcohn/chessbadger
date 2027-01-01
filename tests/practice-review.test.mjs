import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Chess } from 'chess.js'
import { practiceBudgets, reviewAttempt } from '../src/lib/practiceReview.ts'

function play(...moves) {
  const board = new Chess()
  return moves.map((m) => board.move(m)).at(-1)
}

function checks(best, played, loss = 150) {
  return practiceBudgets.map((nodes) => ({
    best: { line: best, unit: 'cp', value: 120, nodes, depth: 12 },
    played: { line: played, unit: 'cp', value: 120 - loss, nodes, depth: 12 },
  }))
}

test('existing and newly created threats use the attempted position and correct reply', () => {
  const missed = reviewAttempt(play('e4', 'f5', 'a3'), [], checks(['e4e5', 'a7a6'], ['a2a3', 'f5e4']))
  assert.equal(missed.thinking, 'T1')
  assert.equal(missed.reply, 'f5e4')
  assert.match(missed.message, /pawn on e4/)
  const created = reviewAttempt(play('e4', 'e5', 'Ba6'), [], checks(['g1f3', 'b8c6'], ['f1a6', 'b8a6']))
  assert.equal(created.thinking, 'T3')
  assert.equal(created.reply, 'b8a6')
  assert.match(created.message, /bishop on a6/)
})

test('missed captures stay hidden and cannot earn credit from a small score difference', () => {
  const move = play('e4', 'f5', 'a3')
  const r = reviewAttempt(move, [], checks(['e4f5', 'a7a6'], ['a2a3', 'a7a6'], 10))
  assert.equal(r.thinking, 'T2')
  assert.equal(r.alternative, undefined)
  assert.doesNotMatch(JSON.stringify(r), /f5/)
  const trade = reviewAttempt(play('e4', 'd5', 'd3'), [], checks(['e4d5', 'd8d5'], ['d2d3', 'd5e4']))
  assert.doesNotMatch(trade.message, /can’t recapture/)
})

test('mate in one is checked directly and a missed mate stays hidden', () => {
  const allowed = reviewAttempt(play('f3', 'e5', 'g4'), [], null)
  assert.equal(allowed.reply, 'd8h4')
  assert.equal(allowed.thinking, 'T3')
  const missed = reviewAttempt(play('f3', 'e5', 'g4', 'Nc6'), [], null)
  assert.equal(missed.thinking, 'T2')
  assert.match(missed.message, /checkmate/)
  assert.doesNotMatch(JSON.stringify(missed), /h4/)
  assert.equal(reviewAttempt(play('f3', 'e5', 'g4', 'Qh4#'), [], null).alternative, true)
})

test('credit requires agreement, legal evidence and no explicit rejection', () => {
  const move = play('e4', 'e5', 'Bc4')
  const evidence = checks(['g1f3', 'b8c6'], ['f1c4', 'g8f6'], 30)
  assert.equal(reviewAttempt(move, [], evidence).alternative, true)
  assert.equal(reviewAttempt(move, [{ uci: move.lan, points: 0 }], evidence).alternative, undefined)
  assert.equal(reviewAttempt(move, [], [evidence[0]]).alternative, undefined)
  evidence[1].played.value--
  assert.equal(reviewAttempt(move, [], evidence).alternative, undefined)
  evidence[1].played.value++
  evidence[1].played.line = ['f1c4', 'a1a8']
  assert.equal(reviewAttempt(move, [], evidence).alternative, undefined)
  assert.equal(reviewAttempt(move, [], null).alternative, undefined)
})
