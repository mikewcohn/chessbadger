import { Chess, type Move } from 'chess.js'
import { captureOutcome, classifyTactic, pieceNames } from './importCriteria.ts'
import { legalLine } from './mistakePgn.ts'
import type { Answer } from './mistakeLibrary.ts'
import type { Search } from './gameAnalysis.ts'

export const practiceBudgets = [30000, 80000]
type Line = Pick<Search, 'line' | 'unit' | 'value' | 'depth' | 'nodes'>
export type PracticeCheck = { best: Line; played: Line }
export type PracticeReview = {
  alternative?: boolean
  message: string
  thinking?: '' | 'T1' | 'T2' | 'T3'
  reply?: string
}

// As with game imports, the browser supplies engine scores. Verify the move,
// budgets and legal continuations here before using them for private practice.
function validLine(fen: string, s: Line, budget: number, first?: string) {
  return (
    s &&
    Object.keys(s).every((k) => ['line', 'value', 'unit', 'nodes', 'depth'].includes(k)) &&
    ['cp', 'mate'].includes(s.unit) &&
    Number.isSafeInteger(s.value) &&
    (s.unit === 'cp' ? Math.abs(s.value) <= 32000 : !!s.value && Math.abs(s.value) <= 600) &&
    Number.isInteger(s.depth) &&
    s.depth >= 1 &&
    s.depth <= 256 &&
    Number.isInteger(s.nodes) &&
    s.nodes >= budget * 0.5 &&
    s.nodes <= budget * 2 &&
    Array.isArray(s.line) &&
    s.line.length > 0 &&
    s.line.length <= 2 &&
    !!legalLine(fen, s.line, first ?? s.line[0])
  )
}

function closeEnough(fen: string, { best, played }: PracticeCheck) {
  if (best.line[0] === played.line[0]) return best.unit === played.unit && best.value === played.value
  if (best.unit === 'mate' || played.unit === 'mate')
    return best.unit === 'mate' && played.unit === 'mate' && best.value > 1 && played.value === best.value
  if (Math.abs(best.value - played.value) > 30) return false
  const target = captureOutcome(fen, best)
  const attempt = captureOutcome(fen, played)
  if (!target || !attempt) return false
  // Don't give credit for ignoring a free capture or dropping material even
  // when a lopsided position compresses the evaluation difference.
  return attempt.safeGain >= target.safeGain
}

function material(fen: string, { best, played }: PracticeCheck): PracticeReview | undefined {
  if (best.unit !== 'cp' || played.unit !== 'cp' || best.value <= played.value) return
  const target = captureOutcome(fen, best)
  const attempt = captureOutcome(fen, played)
  if (!target || !attempt || target.safeGain <= attempt.net) return
  const { move, reply } = attempt
  if (attempt.net < 0 && target.safeGain >= 0 && reply.captured && !reply.isEnPassant()) {
    const { thinking, type } = classifyTactic(move, reply)
    return {
      message:
        `${move.san} lets your opponent play ${reply.san}, taking your ${pieceNames[reply.captured]} on ${reply.to}.` +
        (type === 'HP' ? ' You can’t recapture.' : ''),
      thinking,
      reply: reply.lan,
    }
  }
  if (target.move.captured && target.safeGain > 0)
    return { message: 'You had a chance to win material with a capture.', thinking: 'T2' }
}

const alternative = { alternative: true, message: 'That’s also a good move!' }
const fallback = { message: 'That move isn’t a saved solution.' }

// Mate in one is fully determined by the legal moves. No search is needed.
export function mateReview(move: Move, rejected: boolean): PracticeReview | undefined {
  if (move.san.endsWith('#')) return rejected ? fallback : alternative
  const mate = new Chess(move.after).moves({ verbose: true }).find((m) => m.san.endsWith('#'))
  if (mate)
    return {
      message: `After ${move.san}, your opponent can checkmate you in one move.`,
      thinking: classifyTactic(move, mate).thinking,
      reply: mate.lan,
    }
  if (new Chess(move.before).moves().some((m) => m.endsWith('#')))
    return { message: 'You had checkmate in one move.', thinking: 'T2' }
}

export function reviewAttempt(move: Move, answers: Answer[], evidence: unknown): PracticeReview {
  const fen = move.before
  const rejected = answers.some((a) => a.uci === move.lan && a.points <= 0)
  const mate = mateReview(move, rejected)
  if (mate) return mate
  if (evidence === null)
    return { message: 'Stockfish was unavailable. Only saved solutions could be checked.' }
  if (!Array.isArray(evidence) || evidence.length !== practiceBudgets.length) return fallback
  const checks: PracticeCheck[] = evidence
  if (
    !checks.every(
      (c, i) =>
        c &&
        Object.keys(c).length === 2 &&
        validLine(fen, c.best, practiceBudgets[i]) &&
        validLine(fen, c.played, practiceBudgets[i], move.lan),
    )
  )
    return fallback
  const [first, last] = checks
  const reasons = checks.map((c) => material(fen, c))
  if (
    reasons[0] &&
    reasons[0].message === reasons[1]?.message &&
    (reasons[0].reply || first.best.line[0] === last.best.line[0])
  )
    return reasons[0]
  if (!rejected && checks.every((c) => closeEnough(fen, c))) return alternative
  const reply = last.played.line[1]
  return { ...fallback, reply: reply && first.played.line[1] === reply ? reply : undefined }
}
