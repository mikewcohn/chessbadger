import { Chess, type Move } from 'chess.js'
import { grade, type Search } from './gameAnalysis.ts'
import { legalUci } from './mistakePgn.ts'

export type Comparison = { best: Search; played: Search }
export const reviewNodes = { fixed: 310_000, fresh: 610_000, mate: 2_600_000 }
export const reviewLineLimit = 24

// Performance keeps every grade. Practice needs an immediate, explainable tactic.
export function reviewKind({ best, played }: Comparison) {
  if (best.line[0] === played.line[0]) return
  const result = grade(best, played)
  if (result.grade !== 'Mistake' && result.grade !== 'Blunder') return
  if (best.unit === 'mate' || played.unit === 'mate') {
    if ((best.unit === 'mate' && best.value === 1) || (played.unit === 'mate' && played.value === -1)) return 'mate'
    return
  }
  return 'material'
}

const points = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }
const names = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }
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

function label(move: Move) {
  return move.before.split(' ')[5] + (move.color === 'w' ? '.' : '...') + move.san
}

function outcome(fen: string, search: Search) {
  const move = legalUci(fen, search.line[0])
  if (!move) throw Error('Invalid analysis move')
  const reply = legalUci(move.after, search.line[1])
  if (!reply) return
  // A capture elsewhere can compensate for a loss too (e.g. pawn for pawn).
  const net = gain(move) - Math.max(0, exchange(reply))
  return { move, reply, net, safeGain: Math.min(net, exchange(move)) }
}

function materialReason(fen: string, pair: Comparison, answer: string) {
  const { best, played } = pair
  if (best.unit !== 'cp' || played.unit !== 'cp' || best.value <= played.value ||
    best.line[0] === played.line[0]) return
  const alternative = outcome(fen, best)
  const actual = outcome(fen, played)
  if (!alternative || !actual || alternative.safeGain <= actual.net) return
  const take = alternative.move
  if (take.lan === answer && take.captured && alternative.safeGain > 0 &&
      gain(take) > gain(alternative.reply)) {
    return `Missed ${label(take)}, taking the ${names[take.captured]} on ${take.to}.`
  }
  const { move, reply } = actual
  if (actual.net < 0 && alternative.safeGain >= 0 && reply.captured) {
    return `${label(move)} allows ${label(reply)}, taking your ${names[reply.captured]} on ${reply.to}.`
  }
}

// Return the explanation itself so an unexplained position cannot be logged.
export function importExplanation(fen: string, initial: Comparison, checks?: Comparison[]): string | undefined {
  const kind = reviewKind(initial)
  if (!kind || !Array.isArray(checks) || checks.length !== (kind === 'mate' ? 1 : 2)) return
  for (const { best, played } of checks) {
    for (const search of [best, played]) {
      if (!['cp', 'mate'].includes(search.unit) || !Number.isSafeInteger(search.value) ||
          Math.abs(search.value) > (search.unit === 'mate' ? 600 : 32000) ||
          (search.unit === 'mate' && search.value === 0) ||
          !Array.isArray(search.line) || !search.line.length || search.line.length > reviewLineLimit ||
          !legalUci(fen, search.line[0])) return
    }
    if (played.line[0] !== initial.played.line[0]) return
  }
  if (kind === 'mate') {
    const [{ best, played }] = checks
    if (best.line[0] === played.line[0]) return
    const answer = legalUci(fen, initial.best.line[0])
    if (answer?.san.endsWith('#') && best.unit === 'mate' && best.value === 1 &&
        !(played.unit === 'mate' && played.value > 0)) return `Missed checkmate in one with ${label(answer)}.`
    const move = legalUci(fen, played.line[0])
    const reply = move && legalUci(move.after, played.line[1])
    if (move && reply?.san.endsWith('#') && played.unit === 'mate' && played.value === -1 &&
        !(best.unit === 'mate' && best.value < 0)) return `${label(move)} allows checkmate in one with ${label(reply)}.`
    return
  }
  if (checks[0].best.line[0] !== initial.best.line[0]) return
  const reasons = new Set<string>()
  for (const pair of [initial, ...checks]) {
    const reason = materialReason(fen, pair, initial.best.line[0])
    if (!reason) continue
    if (reasons.has(reason)) return reason
    reasons.add(reason)
  }
}
