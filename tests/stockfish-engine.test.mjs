import assert from 'node:assert/strict'
import test from 'node:test'

import { formatStockfishScore, parseStockfishBestMove, parseStockfishScore } from '../src/lib/stockfishEngine.ts'

test('parses a UCI best move including promotion', () => {
  assert.equal(parseStockfishBestMove('bestmove e7e8q ponder a7a6'), 'e7e8q')
})

test('returns null when Stockfish has no legal move', () => {
  assert.equal(parseStockfishBestMove('bestmove (none)'), null)
  assert.equal(parseStockfishBestMove('info depth 12 score cp 34'), null)
})

test('reads published Stockfish centipawn and mate scores, excluding search bounds', () => {
  assert.deepEqual(parseStockfishScore('info depth 14 multipv 1 score cp -72 nodes 23 pv d8h4'), { unit: 'cp', value: -72 })
  assert.deepEqual(parseStockfishScore('info depth 5 score mate 3 pv e2e4'), { unit: 'mate', value: 3 })
  assert.equal(parseStockfishScore('info depth 9 score cp 150 lowerbound pv d8h4'), null)
  assert.equal(parseStockfishScore('info string score cp 150'), null)
})

test('normalizes evaluations to a fixed player perspective as the turn changes', () => {
  assert.equal(formatStockfishScore({ unit: 'cp', value: 125 }, 'b', 'b'), '+1.25')
  assert.equal(formatStockfishScore({ unit: 'cp', value: -125 }, 'w', 'b'), '+1.25')
  assert.equal(formatStockfishScore({ unit: 'cp', value: 52 }, 'w', 'b'), '-0.52')
  assert.equal(formatStockfishScore({ unit: 'cp', value: 0 }, 'w', 'b'), '0.00')
  assert.equal(formatStockfishScore({ unit: 'mate', value: 2 }, 'w', 'w'), 'Mate in 2 for you')
  assert.equal(formatStockfishScore({ unit: 'mate', value: 2 }, 'w', 'b'), 'Mate in 2 against you')
  assert.equal(formatStockfishScore({ unit: 'mate', value: -2 }, 'b', 'w'), 'Mate in 2 for you')
})
