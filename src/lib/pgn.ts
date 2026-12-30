import { Chess } from 'chess.js'

export type PgnToken = { type: 'word' | 'comment' | 'open' | 'close' | 'header'; value: string; offset: number }

export type ParsedMove = {
  id: string
  lineId: string
  index: number
  san: string
  color: 'w' | 'b'
  moveNumber: number
  before: string
  after: string
  from: string
  to: string
  lan: string
  commentsBefore: string[]
  commentsAfter: string[]
  nags: string[]
  variations: ParsedLine[]
}

export type ParsedLine = { id: string; startFen: string; moves: ParsedMove[] }
export type ParsedPgn = { mainline: ParsedLine; lines: Map<string, ParsedLine>; error: string | null }

export type PgnHeaders = {
  white?: string
  black?: string
  event?: string
  site?: string
  date?: string
  round?: string
  result?: string
}

export const START_POSITION = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

export const pgnHeader = /^\[([A-Za-z0-9_]+)\s+"((?:\\.|[^"\\\r\n])*)"[^\S\r\n]*\]/
export const decodePgnHeader = (value: string) => value.replace(/\\(["\\])/g, '$1')
export const isPgnResult = (value: string) => /^(?:\*|1-0|0-1|1\/2-1\/2)$/.test(value)
const trainingTagPattern = /\[%tqu\b\s*((?:"(?:\\.|[^"\\])*"|[^\]"{}])+)\]/sy
export const readTrainingTag = (text: string, offset: number) => {
  trainingTagPattern.lastIndex = offset
  return trainingTagPattern.exec(text)
}

export function* tokenizePgn(pgn: string): Generator<PgnToken> {
  for (let index = 0; index < pgn.length;) {
    const character = pgn[index]
    if (/\s/.test(character)) { index += 1; continue }

    if (character === '[') {
      const header = pgn.slice(index, index + 8192).match(pgnHeader)
      if (header) {
        yield { type: 'header', value: header[0], offset: index }
        index += header[0].length
        continue
      }
    }

    if (character === '{') {
      let end = index + 1
      while (end < pgn.length && pgn[end] !== '}') {
        if (pgn.startsWith('[%tqu', end)) {
          const tag = readTrainingTag(pgn, end)
          if (tag) { end += tag[0].length; continue }
        }
        end += 1
      }
      if (end === pgn.length) throw new Error('Unclosed PGN comment.')
      yield { type: 'comment', value: pgn.slice(index + 1, end).trim(), offset: index }
      index = end + 1
      continue
    }

    if (character === ';' || character === '%' && (index === 0 || pgn[index - 1] === '\n')) {
      const end = pgn.indexOf('\n', index + 1)
      const commentEnd = end === -1 ? pgn.length : end
      if (character === ';') yield { type: 'comment', value: pgn.slice(index + 1, commentEnd).trim(), offset: index }
      index = commentEnd
      continue
    }

    if (character === '(' || character === ')') {
      yield { type: character === '(' ? 'open' : 'close', value: character, offset: index }
      index += 1
      continue
    }

    const boundary = pgn[index] === '$' ? /[0-9]/ : /[^\s{}();$]/
    let end = index + 1
    while (end < pgn.length && boundary.test(pgn[end])) end += 1
    yield { type: 'word', value: pgn.slice(index, end), offset: index }
    index = end
  }
}

const cleanMoveToken = (value: string) => value
  .replace(/^\d+\.(?:\.\.)?/, '')
  .replace(/[!?]+$/g, '')
  .trim()

export function parsePgn(pgn: string, { strict = false } = {}): ParsedPgn {
  try {
    const allTokens = Array.from(tokenizePgn(pgn))
    const tokens = allTokens.filter((token) => token.type !== 'header')
    const lines = new Map<string, ParsedLine>()
    const fenHeader = allTokens.find((token) => token.type === 'header' && /^\[FEN\s/i.test(token.value))
    const startFen = fenHeader ? decodePgnHeader(fenHeader.value.match(pgnHeader)![2]) : START_POSITION
    let cursor = 0
    let moveId = 0

    const parseLine = (startFen: string, lineId: string): ParsedLine => {
      if (lineId.split('.').length > 32) throw new Error('PGN variations are nested too deeply.')
      const game = new Chess(startFen)
      const line: ParsedLine = { id: lineId, startFen: game.fen(), moves: [] }
      const pendingComments: string[] = []
      lines.set(lineId, line)

      let closed = false
      while (cursor < tokens.length) {
        const token = tokens[cursor]
        if (token.type === 'close') {
          if (strict && lineId === 'main') throw new Error('Unexpected end of PGN variation.')
          cursor += 1
          closed = true
          break
        }

        if (token.type === 'comment') {
          const previousMove = line.moves.at(-1)
          if (previousMove) previousMove.commentsAfter.push(token.value)
          else pendingComments.push(token.value)
          cursor += 1
          continue
        }

        if (token.type === 'open') {
          cursor += 1
          const previousMove = line.moves.at(-1)
          const variationStart = previousMove?.before ?? game.fen()
          const variationNumber = (previousMove?.variations.length ?? 0) + 1
          const variation = parseLine(variationStart, `${lineId}.${line.moves.length}v${variationNumber}`)
          if (previousMove) previousMove.variations.push(variation)
          continue
        }

        cursor += 1
        const rawValue = token.value
        if (/^(?:\d+\.{1,3}|e\.p\.)$/.test(rawValue) || isPgnResult(rawValue)) continue
        if (/^\$\d+$/.test(rawValue) || /^[!?]{1,2}$/.test(rawValue)) {
          line.moves.at(-1)?.nags.push(rawValue)
          continue
        }

        const annotation = rawValue.match(/([!?]{1,2})$/)?.[1]
        const san = cleanMoveToken(rawValue)
        if (!san || /^(?:\*|1-0|0-1|1\/2-1\/2)$/.test(san)) continue

        if (strict && lineId === 'main' && line.moves.length >= 600) throw new Error('The game exceeds 600 plies.')
        const before = game.fen()
        const beforeParts = before.split(' ')
        const move = game.move(san)
        line.moves.push({
          id: `move-${moveId++}`,
          lineId,
          index: line.moves.length,
          san: move.san,
          color: move.color,
          moveNumber: Number(beforeParts[5]),
          before,
          after: game.fen(),
          from: move.from,
          to: move.to,
          lan: move.lan,
          commentsBefore: pendingComments.splice(0),
          commentsAfter: [],
          nags: annotation ? [annotation] : [],
          variations: [],
        })
      }

      if (strict && !closed && lineId !== 'main') throw new Error('Unclosed PGN variation.')
      return line
    }

    const mainline = parseLine(startFen, 'main')
    if (!strict && mainline.moves.length === 0) throw new Error('The PGN does not contain any moves.')
    return { mainline, lines, error: null }
  } catch (error) {
    return {
      mainline: { id: 'main', startFen: START_POSITION, moves: [] },
      lines: new Map(),
      error: error instanceof Error ? error.message : 'Invalid PGN',
    }
  }
}

export const readPgnHeaders = (pgn: string): PgnHeaders => {
  const headers: Record<string, string> = {}
  for (const match of pgn.matchAll(/^\[([A-Za-z0-9_]+)\s+"((?:\\.|[^"])*)"\]\s*$/gm)) {
    headers[match[1].toLowerCase()] = match[2].replace(/\\"/g, '"').replace(/\\\\/g, '\\')
  }
  return {
    white: headers.white,
    black: headers.black,
    event: headers.event,
    site: headers.site,
    date: headers.date,
    round: headers.round,
    result: headers.result,
  }
}

export const positionAtPly = (parsed: ParsedPgn, ply: number) => {
  if (ply <= 0) return parsed.mainline.startFen
  return parsed.mainline.moves[Math.min(ply, parsed.mainline.moves.length) - 1]?.after
    ?? parsed.mainline.startFen
}
