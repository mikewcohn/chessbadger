import { Chess } from 'chess.js'
import { grade, type Search } from './gameAnalysis.ts'
import { isUci, legalUci } from './mistakePgn.ts'

export type Comparison = { best: Search; played: Search }
export const reviewNodes = { fixed: 310_000, fresh: 610_000, mate: 2_600_000 }
export const reviewLineLimit = 24

// Keep performance grades independent of the stricter practice criteria.
export function reviewKind({ best, played }: Comparison) {
  if (best.line[0] === played.line[0]) return
  const result = grade(best, played)
  if (result.grade !== 'Mistake' && result.grade !== 'Blunder') return
  return best.unit === 'mate' || played.unit === 'mate' ? 'mate' : 'material'
}

const points = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }

// Score three moves per player, finishing exchanges and replies to checks.
// Counting captured pieces also handles en passant. A promotion replaces a pawn.
function material(fen: string, line: string[]) {
  const board = new Chess(fen)
  const side = board.turn()
  let net = 0
  for (const [index, uci] of line.entries()) {
    if (!isUci(uci)) throw Error('Invalid analysis move')
    const checked = board.inCheck()
    const move = board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
    if (move.lan !== uci) throw Error('Invalid analysis move')
    if (index >= 6 && !checked && !move.captured && !move.promotion) break
    const gain = (move.captured ? points[move.captured] : 0) + (move.promotion ? points[move.promotion] - 1 : 0)
    net += move.color === side ? gain : -gain
  }
  return net
}

function materialVote(fen: string, { best, played }: Comparison) {
  return best.unit === 'cp' && played.unit === 'cp' && best.value > played.value &&
    best.line[0] !== played.line[0] && material(fen, best.line) > material(fen, played.line)
}

// Only the server's decision is checkpointed. Never promote a grade alone,
// including from an older browser that did not send the follow-up searches.
export function qualifiesForImport(fen: string, initial: Comparison, checks?: Comparison[]) {
  const kind = reviewKind(initial)
  if (!kind || !Array.isArray(checks) || checks.length !== (kind === 'mate' ? 1 : 2)) return false
  for (const { best, played } of checks) {
    for (const search of [best, played]) {
      if (!['cp', 'mate'].includes(search.unit) || !Number.isSafeInteger(search.value) ||
          Math.abs(search.value) > (search.unit === 'mate' ? 600 : 32000) ||
          (search.unit === 'mate' && search.value === 0) ||
          !Array.isArray(search.line) || !search.line.length || search.line.length > reviewLineLimit ||
          !legalUci(fen, search.line[0])) return false
    }
    if (played.line[0] !== initial.played.line[0]) return false
  }
  if (kind === 'mate') {
    const [{ best, played }] = checks
    if (best.line[0] === played.line[0]) return false
    if (initial.played.unit === 'mate' && initial.played.value < 0)
      return played.unit === 'mate' && played.value < 0 && !(best.unit === 'mate' && best.value < 0)
    return best.unit === 'mate' && best.value > 0 && !(played.unit === 'mate' && played.value > 0)
  }
  if (checks[0].best.line[0] !== initial.best.line[0]) return false
  return [initial, ...checks].filter(pair => materialVote(fen, pair)).length >= 2
}
