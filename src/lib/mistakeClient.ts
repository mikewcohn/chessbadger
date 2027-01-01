import type { Color, Detail, Question, ReviewGame } from './mistakeLibrary'

export type LibraryRequest = <Result>(input: Record<string, unknown>, signal?: AbortSignal) => Promise<Result>
export type PreviewGame = {
  file: string; number: number; index: number; error?: string; conflict?: string; existing?: boolean; inBatch?: number; needsReview?: boolean
  game?: Omit<ReviewGame, 'raw' | 'timing' | 'questions'> & { questions: (Question & { duplicate?: boolean })[] }
}
export type ImportReport = {
  newGameIds: string[]; selfIdentified: number
  gameIds: string[]; gamesSaved: number; gamesSkipped: number; gamesFailed: number
  positionsSaved: number; positionsSkipped: number; positionsFailed: number; stockfishSkipped?: number
  failures: { file: string; number: number; error: string }[]
}
export type PracticeMove = { uci: string; san: string; color: Color; moveNumber: number }
export type PracticeView = {
  single?: boolean
  review?: import('./practiceReview').PracticeReview
 mode:import('./reviewSchedule').Mode
  session: string; revision: number; number: number; total: number; fen: string; color: Color
  nextHint: number | null; visibleHints: { number: number; text: string }[]; outcome: '' | 'solved' | 'revealed'; tried: boolean; feedback: string
  opponent?: string | null; date?: string | null; gameMistake?: string
  previousMove?: string
  move?: PracticeMove
  detail?: Detail
}
export type PracticeSummary = { total: number; firstTry: number; hints: number; reveals: number; solved: number }
export type PracticeResult = PracticeView | { summary: PracticeSummary; breakdown?:{wrong:number;assisted:number;retries:number;elapsed:number|null;unfinished:number} }

export const accountChangeKey = 'chessbadger:account-changed'
export function announceAccountChange() {
  try { localStorage.setItem(accountChangeKey, crypto.randomUUID()) } catch { /* Session checks still run. */ }
  window.dispatchEvent(new Event(accountChangeKey))
}

export const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong.'
