import { clocks } from './gameClock.ts'
import { Chess } from 'chess.js'
import { decodePgnHeader, isPgnResult, parsePgn, pgnHeader, readTrainingTag, tokenizePgn, type ParsedMove } from './pgn.ts'
import {
  importLimits, isLabel, mistakeTypes, thinkingErrors, validDate,
  type Answer, type Color, type Position, type Question, type ReviewGame,
} from './mistakeLibrary.ts'

export const absolutePly = (moveNumber: number, color: Color) => moveNumber * 2 - (color === 'w' ? 1 : 0)
export const positionKey = (fen: string) => fen.split(' ').slice(0, 4).join(' ')
export const isUci = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(value)

export const legalUci = (fen: string, uci: unknown) => {
  if (!isUci(uci)) return null
  try {
    const move = new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
    return move.lan === uci ? move : null
  } catch {
    return null
  }
}

export const legalLine = (fen: string, uciMoves: unknown, first: string) => {
  if (!Array.isArray(uciMoves) || uciMoves.length > 24 || uciMoves[0] !== first) return null
  const san: string[] = []
  for (const uci of uciMoves) {
    const move = legalUci(fen, uci)
    if (!move) return null
    fen = move.after
    san.push(move.san)
  }
  return san
}

type Segment = { raw: string; error?: string }

// Split only at top-level game boundaries. Headers inside comments and RAVs are data.
export function splitReviewPgn(pgn: string): Segment[] {
  const segments: Segment[] = []
  let start = 0
  let depth = 0
  let moves = false
  let ended = false
  try {
    for (const token of tokenizePgn(pgn)) {
      if (depth === 0 && (token.type === 'header' && moves || ended && token.type === 'word')) {
        segments.push({ raw: pgn.slice(start, token.offset) })
        if (segments.length >= importLimits.games) throw new Error('Too many PGN entries in this file.')
        start = token.offset
        moves = false
        ended = false
      }
      if (token.type === 'open') depth += 1
      if (token.type === 'close' && depth > 0) depth -= 1
      if (token.type === 'word' && depth === 0) {
        moves = true
        ended = isPgnResult(token.value)
      }
    }
    if (pgn.slice(start).trim()) segments.push({ raw: pgn.slice(start) })
  } catch (error) {
    segments.push({ raw: pgn.slice(start), error: error instanceof Error ? error.message : 'Invalid PGN.' })
  }
  return segments
}

const position = (move: ParsedMove, standalone: boolean): Position => ({
  ply: absolutePly(move.moveNumber, move.color),
  fen: move.before, color: move.color, moveNumber: move.moveNumber,
  played: standalone ? null : move.lan, playedSan: standalone ? null : move.san,
})

const continuations = (move: ParsedMove, mainline: ParsedMove[]) => {
  const lines = move.variations.map((line) => line.moves)
  lines.unshift(mainline.slice(move.index))
  return new Map(lines.flatMap((line) => line[0] ? [[line[0].lan, line.map((item) => item.san).slice(0, 24)] as const] : []))
}

export const parseTraining = (comments: string[], fen: string, lines: Map<string, string[]>) => {
  const tags: RegExpExecArray[] = []
  for (const comment of comments) {
    let from = 0
    for (;;) {
      const offset = comment.indexOf('[%tqu', from)
      if (offset === -1) break
      const tag = readTrainingTag(comment, offset)
      if (!tag) throw new Error('Malformed training question.')
      tags.push(tag)
      from = offset + tag[0].length
    }
  }
  if (!tags.length) return null
  if (tags.length !== 1) throw new Error('Expected one training question before this move.')
  let values: unknown
  try { values = JSON.parse('[' + tags[0][1] + ']') }
  catch { throw new Error('Malformed training question.') }
  if (!Array.isArray(values) || values.length < 7 || values.length > 100 || (values.length - 4) % 3 !== 0
    || !values.slice(0, 4).every((value) => typeof value === 'string' && value.length <= 4000)) {
    throw new Error('Invalid training question fields.')
  }
  const answers: Answer[] = []
  for (let index = 4; index < values.length; index += 3) {
    const [uci, feedback, points] = values.slice(index, index + 3)
    const move = legalUci(fen, uci)
    if (!move || typeof feedback !== 'string' || feedback.length > 4000
      || typeof points !== 'number' || !Number.isFinite(points) || answers.some((answer) => answer.uci === uci)) {
      throw new Error('The training question contains an invalid or duplicate answer.')
    }
    answers.push({ uci: move.lan, san: move.san, feedback, points, line: lines.get(uci) ?? [move.san] })
  }
  if (!answers.some((answer) => answer.points > 0)) throw new Error('The question has no credited answer.')
  return { prompt: values[1] as string, hints: [values[2], values[3]] as [string, string], answers }
}

const label = (value: string, options: Record<string, string>) => {
  const key = value.trim().toUpperCase()
  return isLabel(key, options) ? key : Object.keys(options).find((code) =>
    options[code].toLowerCase() === value.trim().toLowerCase()) ?? ''
}

export const manualQuestion = (move: Position): Question => ({
  ...move, kind: 'manual', include: true, type: '', thinking: '', prompt: '', hints: ['', ''], answers: [], warnings: [],
})

export function parseReviewGame(raw: string, index: number, { legacyStandalone = false } = {}): ReviewGame {
  if (new TextEncoder().encode(raw).length > importLimits.gameBytes) throw new Error('This game is too large.')
  const headers: Record<string, string> = Object.create(null)
  const decisions = new Map<number, { value: string; warnings: string[] }>()
  const keys = new Map<string, number>()
  const warnings: string[] = []
  let result = ''
  let depth = 0
  for (const token of tokenizePgn(raw)) {
    if (token.type === 'open') depth += 1
    if (token.type === 'close') depth -= 1
    if (token.type === 'word' && depth === 0 && isPgnResult(token.value)) result = token.value
    if (token.type !== 'header' || depth !== 0) continue
    const [, key, encoded] = token.value.match(pgnHeader)!
    const value = decodePgnHeader(encoded)
    if (value.length > 2048) throw new Error('A PGN header is too long.')
    if (/^GRDecision[A-Z]+$/.test(key)) {
      const ply = Number(value.trim().split(/\s+/)[0])
      if (!Number.isSafeInteger(ply) || ply < 1) {
        warnings.push(`${key} has an invalid absolute ply.`)
      } else if (decisions.has(ply)) {
        decisions.get(ply)!.warnings.push('Multiple decision headers name this ply.')
      } else {
        decisions.set(ply, { value, warnings: keys.has(key) ? ['Repeated decision header key.'] : [] })
      }
      const priorPly = keys.get(key)
      if (priorPly !== undefined) {
        warnings.push(`${key} appears more than once.`)
        if (priorPly !== ply) decisions.get(priorPly)?.warnings.push('Repeated decision header key.')
      } else keys.set(key, ply)
    } else {
      const normalizedKey = key.toLowerCase()
      if (Object.hasOwn(headers, normalizedKey) && headers[normalizedKey] !== value) {
        throw new Error(`Conflicting ${key} headers.`)
      }
      headers[normalizedKey] = value
    }
  }

  const parsed = parsePgn(raw, { strict: true })
  if (parsed.error) throw new Error(parsed.error)
  const { startFen, moves } = parsed.mainline
  const versioned = Object.hasOwn(headers, 'grversion') || Object.hasOwn(headers, 'grside') || keys.size > 0
  const standalone = Boolean(headers.fen && !versioned && (
    Object.hasOwn(headers, 'mistaketype') || Object.hasOwn(headers, 'thinkingerror')
    || legacyStandalone
  ))
  if (standalone && !moves.length) throw new Error('The standalone position is missing its solution.')
  if (!moves.length && !versioned) throw new Error('The PGN has no moves.')
  if (headers.grversion && headers.grversion !== '1') warnings.push('Unsupported Game Review version. Verify all decisions.')
  if (headers.grside && !/^(black|white)$/i.test(headers.grside)) warnings.push('Invalid reviewed side. Choose your color.')
  const side = standalone ? moves[0].color : /^white$/i.test(headers.grside) ? 'w' : /^black$/i.test(headers.grside) ? 'b' : ''
  const date = headers.date?.replaceAll('.', '-') ?? ''
  const site = headers.site ?? ''
  const explicitLink = headers.gamelink || headers.gameurl || headers.link || headers.url || (/^https?:\/\//i.test(site) ? site : '')
  const metadata = {
    date: validDate(date) ? date : null, site, sourceId: headers.gameid ?? '', link: explicitLink,
    white: headers.white ?? '', black: headers.black ?? '', whiteRating: headers.whiteelo ?? '',
    blackRating: headers.blackelo ?? '', event: headers.event ?? '', round: headers.round ?? '',
    bot: [headers.whitetype, headers.blacktype, headers.playertype].some(value => /^(?:program|computer|bot|engine)$/i.test(value))
      || /^(?:yes|true|1)$/i.test(headers.bot) || /^(?:vs\.? computer|computer game|bot game|play vs bots)$/i.test(headers.event),
    variant: headers.variant ?? '', opening: headers.opening ?? '', eco: headers.eco ?? '',
    control: headers.timecontrol ?? '', reviewed: headers.grversion === '1',
    result: headers.result || result,
  }
  const positions = (standalone ? moves.slice(0, 1) : moves).map((move) => position(move, standalone))
  if (positions.some((item) => !Number.isSafeInteger(item.ply) || item.ply > 100_000)) throw new Error('Invalid move number.')
  const questions: Question[] = []

  for (const [i, pos] of positions.entries()) {
    const move = moves[i]
    const comments = i === 0 ? move.commentsBefore : moves[i - 1].commentsAfter
    const decision = decisions.get(pos.ply)
    decisions.delete(pos.ply)
    let question = {
      ...manualQuestion(pos),
      kind: 'unlabelled' as Question['kind'],
      include: standalone || !versioned,
    }
    if (decision) {
      const fields = decision.value.trim().split(/\s+/)
      const [, kind, type, thinking, played] = fields
      question.kind = kind === 'log' || kind === 'practice' ? kind : 'unlabelled'
      question.include = kind === 'log'
      question.type = label(type ?? '', mistakeTypes)
      question.thinking = label(thinking ?? '', thinkingErrors)
      question.warnings.push(...decision.warnings)
      if (fields.length !== 5 || question.kind === 'unlabelled' || played !== move.lan
        || !side || side !== pos.color || !isLabel(type === '?' ? '' : type, mistakeTypes)
        || !isLabel(thinking === '?' ? '' : thinking, thinkingErrors)) {
        question.warnings.push('Decision does not match the mainline move, reviewed side or classification fields.')
      }
      if (headers.grversion !== '1') question.warnings.push('Review this decision’s interchange version.')
    } else if (standalone) {
      question.kind = 'standalone'
      question.type = label(headers.mistaketype ?? '', mistakeTypes)
      question.thinking = label(headers.thinkingerror ?? '', thinkingErrors)
    }
    try {
      const training = parseTraining(comments, pos.fen, continuations(move, moves))
      if (training) {
        question = { ...question, ...training }
        if (!decision && !standalone) question.warnings.push('No decision header. Review inclusion and classifications.')
      } else if (standalone && !comments.some((comment) => /\[%tqu\b/.test(comment))) {
        question.answers = [{ uci: move.lan, san: move.san, feedback: '', points: 10, line: moves.slice(0, 24).map((item) => item.san) }]
        question.warnings.push('No root training question. The first mainline move is the solution.')
      } else if (!decision) {
        continue
      } else {
        question.warnings.push('No training question directly before this move.')
      }
    } catch (error) {
      question.warnings.push(error instanceof Error ? error.message : 'Invalid training question.')
    }
    if (standalone) {
      const rejected = question.answers.filter((answer) => answer.points === 0)
      if (rejected.length === 1 && rejected[0].uci !== move.lan) {
        question.played = rejected[0].uci
        question.playedSan = rejected[0].san
      } else {
        question.warnings.push('Original move unknown. Confirm it if you have the game.')
      }
      if (!question.answers.some((answer) => answer.uci === move.lan && answer.points > 0)) {
        question.warnings.push('The first mainline solution is missing from the credited answers.')
        question.answers = []
      } else {
        question.answers.sort((a, b) => Number(b.uci === move.lan) - Number(a.uci === move.lan))
      }
    }
    if (question.warnings.some((warning) => !warning.startsWith('No decision header') && !warning.startsWith('Original move unknown')
      && !warning.startsWith('No root training question'))) question.include = false
    questions.push(question)
    if (questions.length > importLimits.positions) throw new Error('Too many training questions in this game.')
  }
  for (const ply of decisions.keys()) warnings.push(`Decision at absolute ply ${ply} has no matching mainline move.`)
  if (!standalone && moves.at(-1)?.commentsAfter.some((comment) => /\[%tqu\b/.test(comment))) {
    warnings.push('A training question at the end has no following mainline move.')
  }
  return { index, raw, timing: clocks(moves, metadata.control, site, startFen), standalone, side, metadata, startFen, positions, questions, warnings }
}
