import { Chess, type Move } from 'chess.js'
import { addDays } from './reviewSchedule.ts'

export const tacticalMetrics = {
  drop: '250+ centipawn drops',
  hung: 'Pieces hung',
  missed: 'Missed chances to win a piece',
} as const
export type TacticalMetric = keyof typeof tacticalMetrics
export const metricKeys = Object.keys(tacticalMetrics) as TacticalMetric[]
export const rollingGames = 20

export type TacticalGame = {
  id: string
  date: string
  time: string
  opponent: string
  rapid: boolean
  moves: number
}
export type TacticalInventory = { day: string; games: TacticalGame[] }
export const periodLimits = { games: 1000, moves: 100000, days: 3650 }
export type TacticalSettings = {
  unit: keyof typeof periodLimits
  count: number
  rapid: boolean
  compare: boolean
}
export type TacticalDecisions = {
  id: string
  history: string
  // The engine stores legal UCI lines of up to six plies.
  decisions: string
}
type Decision = [ply: number, fen: string, playedSan: string, bestSan: string, loss: number | null,
  played: string[] | null, best: string[] | null]
export type TacticalEvent = {
  ply: number
  move: string
  better: string
  loss: number | null
  line?: string
  punished?: boolean
}
type Events = Record<TacticalMetric, TacticalEvent[]>
export type ScoredGame = { plies: number[]; events: Events }

const worth = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }
function shortLine(fen: string, line: string[], side: string) {
  const board = new Chess(fen)
  const moves: Move[] = []
  let net = 0
  let pieces = 0
  function score(move: Move) {
    const sign = move.color === side ? 1 : -1
    if (move.captured) {
      net += sign * worth[move.captured]
      if (move.captured !== 'p') pieces += sign
    }
    if (move.promotion) net += sign * (worth[move.promotion] - 1)
  }
  for (const uci of line) {
    const move = board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
    moves.push(move)
    score(move)
  }
  const last = moves.at(-1)
  // Give the other side an immediate recapture if the stored line ends mid-exchange.
  if (last?.captured) {
    const replies = board.moves({ verbose: true }).filter(move => move.to === last.to && move.captured)
    const recapture = replies.reduce<Move | undefined>((cheapest, move) =>
      !cheapest || worth[move.piece] < worth[cheapest.piece] ? move : cheapest, undefined)
    if (recapture) score(recapture)
  }
  const swings = (color: string, sign: number) =>
    (sign * net >= 3 || (sign * net >= 2 && sign * pieces > 0)) &&
    moves.some(move => move.color === color && move.captured && move.captured !== 'p')
  const opponent = side === 'w' ? 'b' : 'w'
  return {
    gain: swings(side, 1),
    loss: swings(opponent, -1),
    targets: moves.filter(move => move.color === opponent && move.captured && move.captured !== 'p'),
    san: moves.map(move => move.san).join(' '),
    mate: moves.at(-1)?.san.endsWith('#') ? moves.at(-1)?.color : undefined,
  }
}

export function scoreTacticalGame(row: TacticalDecisions): ScoredGame {
  const events: Events = { drop: [], hung: [], missed: [] }
  const plies: number[] = []
  const history: string[] = JSON.parse(row.history)
  for (const [ply, fen, playedSan, bestSan, loss, played, best] of JSON.parse(row.decisions) as Decision[]) {
    plies.push(ply)
    const event = { ply, move: playedSan, better: bestSan, loss }
    if (loss !== null && loss >= 250) events.drop.push(event)
    if (!played || !best || played[0] === best[0]) continue
    const side = fen.split(' ')[1]
    const actualLine = shortLine(fen, played, side)
    const bestLine = shortLine(fen, best, side)
    if (actualLine.loss && !bestLine.loss && actualLine.mate !== side) {
      const continuation = shortLine(fen, history.slice(ply - 1, ply + 5), side)
      const punished = continuation.loss && continuation.targets.some(target =>
        actualLine.targets.some(expected => expected.to === target.to && expected.captured === target.captured))
      events.hung.push({ ...event, line: actualLine.san, punished })
    }
    if (bestLine.gain && !actualLine.gain && bestLine.mate !== side && actualLine.mate !== side) {
      events.missed.push({ ...event, line: bestLine.san })
    }
  }
  return { plies, events }
}

type Slice = { game: TacticalGame; from: number; to: number }
const full = (game: TacticalGame): Slice => ({ game, from: 0, to: game.moves })

export function tacticalPeriods(inventory: TacticalInventory, settings: TacticalSettings) {
  const games = inventory.games.filter(game => !settings.rapid || game.rapid)
  const { unit, count, compare } = settings
  let current: Slice[]
  let prior: Slice[] = []
  if (unit === 'days') {
    const start = addDays(inventory.day, 1 - count)
    const earlier = addDays(start, -count)
    current = games.filter(game => game.date >= start && game.date <= inventory.day).map(full)
    if (compare) prior = games.filter(game => game.date >= earlier && game.date < start).map(full)
  } else if (unit === 'games') {
    current = games.slice(-count).map(full)
    if (compare) prior = games.slice(-2 * count, -count).map(full)
  } else {
    let end = 0
    const newest = [...games].reverse()
    current = []
    for (const game of newest) {
      const start = end
      end += game.moves
      if (start < count) current.push({ game, from: Math.max(0, end - count), to: game.moves })
      if (compare && end > count && start < 2 * count) {
        prior.push({ game, from: Math.max(0, end - 2 * count), to: Math.min(game.moves, end - count) })
      }
      if (end >= count * (compare ? 2 : 1)) break
    }
    current.reverse()
    prior.reverse()
  }
  const first = current.length ? games.indexOf(current[0].game) : -1
  const last = current.length ? games.indexOf(current[current.length - 1].game) : -1
  const warmup = first < 0 ? [] : games.slice(Math.max(0, first - rollingGames + 1), last + 1)
  const needed = [...new Set([...current.map(s => s.game.id), ...prior.map(s => s.game.id), ...warmup.map(g => g.id)])]
  return { current, prior, warmup, needed }
}

export type TacticalRecord = TacticalEvent & { game: TacticalGame }
export const rate = (events: number, moves: number) => moves ? 100 * events / moves : null
function summarize(slices: Slice[], games: Map<string, ScoredGame>) {
  const records: Record<TacticalMetric, TacticalRecord[]> = { drop: [], hung: [], missed: [] }
  let moves = 0
  for (const { game, from, to } of slices) {
    const scored = games.get(game.id)!
    moves += to - from
    const first = scored.plies[from], last = scored.plies[to - 1]
    for (const key of metricKeys) {
      for (const event of scored.events[key]) {
        if (event.ply >= first && event.ply <= last) records[key].push({ ...event, game })
      }
    }
  }
  return { moves, games: slices.length, records }
}

export function tacticalReport(periods: ReturnType<typeof tacticalPeriods>, games: Map<string, ScoredGame>) {
  const ends = new Set(periods.current.map(slice => slice.game.id))
  const trend = []
  const totals = { drop: 0, hung: 0, missed: 0 }
  let moves = 0
  for (const [index, game] of periods.warmup.entries()) {
    const previous = periods.warmup[index - rollingGames]
    const added = games.get(game.id)!
    const removed = previous && games.get(previous.id)!
    moves += game.moves - (previous?.moves ?? 0)
    for (const key of metricKeys) totals[key] += added.events[key].length - (removed ? removed.events[key].length : 0)
    if (index >= rollingGames - 1 && ends.has(game.id)) {
      trend.push({ game, moves, totals: { ...totals } })
    }
  }
  return { current: summarize(periods.current, games), prior: summarize(periods.prior, games), trend }
}
export type TacticalReport = ReturnType<typeof tacticalReport>
