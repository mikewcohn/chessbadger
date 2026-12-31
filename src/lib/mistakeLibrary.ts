export const mistakeTypes = {
  HP: 'Hanging a piece', MC: 'Missing a free capture', MT: 'Missing a tactical opportunity',
  FT: 'Falling for a tactic', CE: 'Calculation error', KS: 'King safety', OP: 'Opening mistake',
  PS: 'Positional mistake', EG: 'Endgame mistake',
}

export const thinkingErrors = {
  T1: 'Missed the opponent’s threat', T2: 'Missed my own opportunity', T3: 'Missed the opponent’s reply',
}

export const colors = { w: 'White', b: 'Black' }
export type Color = keyof typeof colors

export const gameCount = (n: number) => n + (n === 1 ? ' game' : ' games')
export const positionCount = (n: number) => n + (n === 1 ? ' training position' : ' training positions')
export const libraryCount = (games: number, positions: number) => gameCount(games) + ' · ' + positionCount(positions)

export const importLimits = { files: 12, games: 60, bytes: 750_000, gameBytes: 250_000, positions: 80 }
export const pageSize = 20

export type Answer = { uci: string; san: string; feedback: string; points: number; line: string[] }
export type Position = { ply: number; fen: string; color: Color; moveNumber: number; played: string | null; playedSan: string | null }
export type Question = Position & {
  include: boolean
  kind: 'log' | 'practice' | 'unlabelled' | 'standalone' | 'manual'
  type: string
  thinking: string
  prompt: string
  hints: [string, string]
  answers: Answer[]
  warnings: string[]
  conflict?: string
}
export type ReviewGame = {
  index: number
  raw: string
  timing: import("./gameClock.ts").Timing
  standalone: boolean
  side: Color | ''
  metadata: {
    date: string | null; site: string; sourceId: string; link: string; white: string; black: string
    whiteRating: string; blackRating: string; event: string; round: string; result: string
    bot: boolean; variant: string; opening: string; eco: string; control: string; reviewed: boolean
  }
  startFen: string
  positions: Position[]
  questions: Question[]
  warnings: string[]
}
export type ImportFile = { name: string; pgn: string }
export type Choice = {
  ply: number; type: string; thinking: string; played?: string; answer?: string; line?: string[]
  hints?: [string, string]
}
export type GameChoice = { index: number; side: Color; keepExisting?: boolean; rows: Choice[] }
export type Filters = {
  search: string; opponent: string; type: string[]; thinking: string[]; color: Color[]
  period?:'any'|'last'|'this'|'custom'
  status?:string[]; levels?:string[]; failed?:'ever'|'last'|''; minimum?:number
  practicedFrom?:string; practicedTo?:string; never?:boolean; inactive?:number
  from: string; to: string; unknown: 'include' | 'only' | 'exclude'
}
export const emptyFilters: Filters = { search: '', opponent: '', type: [], thinking: [], color: [], from: '', to: '', unknown: 'include' }

export const isColor = (value: unknown): value is Color => value === 'w' || value === 'b'
export const isLabel = (value: unknown, options: Record<string, string>): value is string =>
  typeof value === 'string' && (value === '' || Object.hasOwn(options, value))

export const validDate = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match || match[1] === '0000') return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export const monthRange = (today: Date, offset: number) => {
  const format = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  return {
    from: format(new Date(today.getFullYear(), today.getMonth() + offset, 1)),
    to: format(new Date(today.getFullYear(), today.getMonth() + offset + 1, 0)),
  }
}

export const opponentOf = (game: ReviewGame['metadata'], side: Color) => side === 'w' ? game.black : game.white
export const moveLabel = (position: Pick<Position, 'color' | 'moveNumber'>) =>
  `${position.moveNumber}${position.color === 'w' ? '.' : '…'} ${colors[position.color]}`

export type Entry = {
  due:string|null;streak:number;rule:number;retired:number;scheduleRevision:number
  id: string; date: string | null; opponent: string; color: Color; ply: number; moveNumber: number
  type: string; thinking: string; notes: string; revision: number
}
export type Detail = Entry & {
  observations?: Observation[]
  previousMove?: string
  fen: string; played: string | null; playedSan: string | null; hints: Question['hints']
  answers: Answer[]; prompt: string; raw: string; gameFocus: number; standalone: boolean
  metadata: ReviewGame['metadata']
}

export const sources = { self: 'Self-identified', coach: 'Coach-identified', engine: 'Engine-identified' }
export const categories = { T1: 'Missed threat', T2: 'Missed opportunity', T3: 'Missed reply' }
export type Observation = {
  source: keyof typeof sources
  thinking: string
  type: string
  notes: string
}
export type LogEntry = Observation & Pick<Entry, 'id' | 'opponent' | 'date' | 'color' | 'moveNumber' | 'revision'> & {
  observation: number
  played: string | null
}
export type LogPage = {
  entries: LogEntry[]
  page: number
  total: number
  counts: Record<keyof typeof categories, number>
  lesson: string
  day: string
}
export function validObservation(value: unknown): value is Observation {
  if (!value || typeof value !== 'object') return false
  const row = value as Observation
  return Object.keys(row).length === 4 && typeof row.source === 'string' && Object.hasOwn(sources, row.source)
    && isLabel(row.type, mistakeTypes) && isLabel(row.thinking, thinkingErrors)
    && typeof row.notes === 'string' && row.notes.length <= 4000
}
