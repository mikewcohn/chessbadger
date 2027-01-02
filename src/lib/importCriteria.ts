import { Chess, type Move } from 'chess.js'
import type { mistakeTypes, thinkingErrors } from './mistakeLibrary.ts'
import type { Search } from './gameAnalysis.ts'
import { legalUci } from './mistakePgn.ts'

const points = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }
export const pieceNames = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }
const gain = (move: Move) => (move.captured ? points[move.captured] : 0) +
  (move.promotion ? points[move.promotion] - 1 : 0)

// Only direct recaptures can change the price of a capture. Never credit a
// later tactic elsewhere. Each side can stop instead of recapturing at a loss.
function exchange(move: Move): number {
  if (!move.captured && !move.promotion) return 0
  const board = new Chess(move.after)
  const replies = board.moves({ verbose: true }).filter(m => m.captured && m.to === move.to)
  if (!replies.length) return gain(move)
  const cheapest = replies.reduce((a, b) => points[a.piece] <= points[b.piece] ? a : b)
  return gain(move) - Math.max(0, exchange(cheapest))
}

export function captureOutcome(fen: string, search: Pick<Search, 'line'>) {
  const move = legalUci(fen, search.line[0])
  if (!move) throw Error('Invalid analysis move')
  const reply = legalUci(move.after, search.line[1])
  if (!reply) return
  // A capture elsewhere can compensate for a loss too (e.g. pawn for pawn).
  const net = gain(move) - Math.max(0, exchange(reply))
  return { move, reply, net, safeGain: Math.min(net, exchange(move)) }
}

type Classification = {
  type: keyof typeof mistakeTypes | ''
  thinking: keyof typeof thinkingErrors | ''
}

// A single move is a missed opportunity. A pair is the played move and
// the specific winning reply confirmed by the searches.
export function classifyTactic(move: Move, reply?: Move): Classification {
  const tactic = reply ?? move
  const mate = tactic.san.endsWith('#')
  const free = tactic.captured && !new Chess(tactic.after).moves({ verbose: true })
    .some(m => m.captured && m.to === tactic.to)
  if (!reply) return { type: mate ? 'MT' : free ? 'MC' : 'MT', thinking: 'T2' }

  const type = mate ? 'KS' : free ? 'HP' : 'FT'
  // Passing lets us test the identical reply before the player's move.
  // A pass in check is illegal, so don't infer intent in that case.
  const before = new Chess(move.before)
  if (before.isCheck()) return { type, thinking: '' }
  before.move(null)
  const prior = legalUci(before.fen(), reply.lan)
  const threatened = mate ? prior?.san.endsWith('#') :
    prior?.captured && move.to !== reply.to && exchange(prior) > 0
  return { type, thinking: threatened ? 'T1' : 'T3' }
}
