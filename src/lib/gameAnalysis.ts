import { Chess } from 'chess.js'
import { legalLine, legalUci } from './mistakePgn.ts'
import type { StockfishScore as Score } from './stockfishEngine.ts'
import type { Color, Position, ReviewGame } from './mistakeLibrary.ts'
import { START_POSITION } from './pgn.ts'
import { rushed, type Timing } from './gameClock.ts'

export const profile = {
  id: 'sf19-lite-50k-1',
  engine: 'Stockfish 19 Lite WASM',
  asset: 'stockfish@19.0.1 lite-single',
  threads: 1,
  hashMB: 16,
  nodes: 50000,
  method: 'startpos history / searchmoves / reset each search',
}
export const policy = 1
export const coverage = ['unknown', 'fully reviewed', 'partially reviewed', 'training only']
export const exclusions = ['', 'bot', 'excluded', 'human']
export type Search = {
  unit: Score['unit']
  value: number
  line: string[]
  nodes: number
  depth: number
  ms: number
  recovered?: boolean
}
export type Result = { ply: number; best: Search; played: Search }
export function grade(best: Score, played: Score) {
  const a = best.value,
    b = played.value
  const loss = best.unit === 'cp' && played.unit === 'cp' ? Math.max(0, a - b) : null
  const result = (grade: string, reason = '', verify = false) => ({ loss, grade, reason, verify, policy })
  if (played.unit === 'mate') {
    if (best.unit === 'mate' && Math.sign(a) === Math.sign(b)) return result('Acceptable', 'mate retained')
    return b < 0 ? result('Blunder', 'allowed mate') : result('Acceptable', 'unexpected mate', true)
  }
  if (best.unit === 'mate') {
    if (a < 0) return result('Acceptable', 'unexpected escape', true)
    if (b <= 0) return result('Blunder', 'missed mate')
    return a > 3 && b >= 800 ? result('Acceptable', 'long mate missed') : result('Mistake', 'missed mate')
  }
  const verify = b - a >= 50
  if (Math.min(a, b) >= 800 || Math.max(a, b) <= -800) return result('Acceptable', 'decisive', verify)
  return result(
    loss! >= 250 ? 'Blunder' : loss! >= 100 ? 'Mistake' : loss! >= 50 ? 'Inaccuracy' : 'Acceptable',
    verify ? 'search disagreement' : '',
    verify,
  )
}
export function phase(fen: string, number: number) {
  let material = 0
  for (const piece of fen.split(' ')[0].toLowerCase())
    material += piece === 'q' ? 9 : piece === 'r' ? 5 : 'bn'.includes(piece) ? 3 : 0
  return material <= 20 ? 'endgame' : number <= 10 ? 'opening' : 'middlegame'
}
export function eligibility(game: ReviewGame, side: Color, exclusion: string, manual: string) {
  const m = game.metadata
  if (game.standalone || game.startFen !== START_POSITION) return 'fragment or setup'
  const repeats = new Map<string, number>()
  for (const p of game.positions) {
    if (!p.played || p.played.slice(0, 2) === p.played.slice(2, 4)) return 'invalid main line'
    const board = p.fen.split(' ').slice(0, 4).join(' ')
    const visits = (repeats.get(board) ?? 0) + 1
    repeats.set(board, visits)
    if (
      visits >= 5 ||
      Number(p.fen.split(' ')[4]) >= 150 ||
      (!/[pqr]/i.test(board.split(' ')[0]) && new Chess(p.fen).isInsufficientMaterial())
    )
      return 'move after automatic draw'
  }
  if (m.variant && !/^(standard|normal|chess)$/i.test(m.variant)) return 'unsupported variant'
  if ((m.bot && exclusion !== 'human') || exclusion === 'bot') return 'bot'
  if (exclusion === 'excluded' || manual === 'training only') return exclusion === 'excluded' ? exclusion : manual
  if (
    !game.positions.some((p) => p.color === side) ||
    game.positions.length < 2 ||
    !(
      m.reviewed ||
      m.link ||
      m.sourceId ||
      ([m.white, m.black].every((v) => v && v !== '?') &&
        (m.date || (m.result && m.result !== '*') || (m.site && m.site !== '?')))
    )
  )
    return 'incomplete game context'
  return ''
}
export function sourceFor(game: ReviewGame, side: Color) {
  return {
    side,
    startFen: game.startFen,
    moves: game.positions.map((p) => p.played!),
    positions: game.positions.filter((p) => p.color === side),
  }
}
export type Source = ReturnType<typeof sourceFor>
function validateSearch(fen: string, s: Search) {
  const valid = (v: number, max: number, min = 1) => Number.isSafeInteger(v) && v >= min && v <= max
  if (
    !s ||
    !['mate', 'cp'].includes(s.unit) ||
    !Number.isSafeInteger(s.value) ||
    !valid(Math.abs(s.value), s.unit === 'mate' ? 600 : 32000, s.unit === 'mate' ? 1 : 0) ||
    !valid(s.depth, 256) ||
    !valid(s.nodes, 100000) ||
    !valid(s.ms, 60000, 0) ||
    !Array.isArray(s.line) ||
    !s.line.length ||
    s.line.length > 6 ||
    !legalLine(fen, s.line, s.line[0])
  )
    throw Error('Invalid search')
  return {
    unit: s.unit,
    value: s.value,
    depth: s.depth,
    nodes: s.nodes,
    ms: s.ms,
    line: s.line,
    ...(s.recovered === true ? { recovered: true } : {}),
  }
}
export function validateResult(position: Position, row: Result) {
  if (!position || !row || row.ply !== position.ply) throw Error('Wrong ply')
  const { fen, played, moveNumber } = position
  const best = validateSearch(fen, row.best)
  const same = best.line[0] === played
  const actual = validateSearch(fen, row.played)
  if (actual.line[0] !== played || (same && JSON.stringify(actual) !== JSON.stringify(best)))
    throw Error('Wrong move')
  return {
    ...position,
    playedUci: played,
    after: legalUci(fen, played)!.after,
    bestSan: legalUci(fen, best.line[0])!.san,
    forced: new Chess(fen).moves().length === 1,
    phase: phase(fen, moveNumber),
    phaseVersion: 1,
    method: same ? 'best' : 'searchmoves',
    best,
    played: actual,
    ...grade(best, actual),
  }
}
export type Decision = ReturnType<typeof validateResult>
export type Run = { profile: typeof profile; policy: number; completed: number; moves: Decision[] }
export function totals(moves: Decision[], timing: Timing, profileId = profile.id) {
  const bucket = () => ({ timed: 0, known: 0, rushed: 0, errors: 0 })
  const measured = bucket(),
    estimated = bucket()
  const counts: Record<string, number> = { Acceptable: 0, Inaccuracy: 0, Mistake: 0, Blunder: 0 }
  for (const m of moves) {
    counts[m.grade]++
    const t = timing.readings[m.ply - 1]
    const group = t.beforeSource === 'estimate' ? estimated : measured
    if (t.elapsed !== null && t.quality !== 'suspect') measured.timed++
    if (m.forced || !timing.normalized || t.before === null || t.elapsed === null || t.quality === 'suspect')
      continue
    const rush = rushed(t, m.moveNumber, m.forced)
    if (rush === null) continue
    group.known++
    if (rush) {
      group.rushed++
      if (['Mistake', 'Blunder'].includes(m.grade)) group.errors++
    }
  }
  return { profile: profileId, policy, counts, measured, estimated, scored: moves.length }
}
export type Totals = ReturnType<typeof totals>
export function summary(all: Totals[], estimates: boolean) {
  const games = all.length
  let mistakes = 0,
    blunders = 0,
    clean = 0,
    moves = 0,
    timed = 0,
    rush = 0,
    errors = 0,
    known = 0,
    estimatedKnown = 0,
    estimatedRush = 0,
    estimatedErrors = 0
  for (const t of all) {
    moves += t.scored
    mistakes += t.counts.Mistake
    blunders += t.counts.Blunder
    if (!t.counts.Blunder) clean++
    estimatedKnown += t.estimated.known
    estimatedRush += t.estimated.rushed
    estimatedErrors += t.estimated.errors
    for (const b of estimates ? [t.measured, t.estimated] : [t.measured]) {
      timed += b.timed
      known += b.known
      rush += b.rushed
      errors += b.errors
    }
  }
  return {
    estimatedKnown,
    estimatedRush,
    estimatedErrors,
    games,
    moves,
    clean,
    timed,
    rush,
    errors,
    known,
    mistakes,
    blunders,
    mpg: games ? mistakes / games : null,
    bpg: games ? blunders / games : null,
    b100: moves ? (100 * blunders) / moves : null,
  }
}
