import type { Color } from './mistakeLibrary.ts'

export const STOCKFISH_WORKER_URL = '/vendor/stockfish/stockfish-19-lite-single.js'

export type StockfishScore = { unit: 'cp' | 'mate'; value: number }

type Analysis = { move: string; line: string[]; score: StockfishScore | null }

type PendingSearch = {
  resolve: (analysis: Analysis | null) => void
  line: string[]
  score: StockfishScore | null
  reject: (error: Error) => void
}

export const parseStockfishBestMove = (line: string) => {
  const match = line.match(/^bestmove\s+(\S+)/)
  if (!match || match[1] === '(none)') return null
  return match[1]
}

export const parseStockfishScore = (line: string): StockfishScore | null => {
  if (!line.startsWith('info depth ') || /\b(?:upperbound|lowerbound)\b/.test(line)) return null
  const match = line.match(/\bscore (cp|mate) (-?\d+)\b/)
  if (!match) return null
  return { unit: match[1] === 'mate' ? 'mate' : 'cp', value: Number(match[2]) }
}

export const formatStockfishScore = (score: StockfishScore, sideToMove: Color, playerColor: Color) => {
  const value = sideToMove === playerColor ? score.value : -score.value
  if (score.unit === 'mate') {
    if (value === 0) return 'Checkmate'
    return `Mate in ${Math.abs(value)} ${value > 0 ? 'for you' : 'against you'}`
  }
  return `${value > 0 ? '+' : ''}${(value / 100).toFixed(2)}`
}

const foreground = new Set<object>()
export function interactiveSearch(engine: object) {
  foreground.add(engine)
  window.dispatchEvent(new CustomEvent('engine-focus', { detail: true }))
  return () => {
    foreground.delete(engine)
    if (!hasInteractiveEngine()) window.dispatchEvent(new CustomEvent('engine-focus', { detail: false }))
  }
}
export const hasInteractiveEngine = () => foreground.size > 0

export class StockfishEngine {
  private release: () => void
  private worker: Worker
  private readyPromise: Promise<void>
  private pendingSearch: PendingSearch | null = null
  private ignoredBestMoves = 0
  private resolveReady: (() => void) | null = null
  private rejectReady: ((error: Error) => void) | null = null
  private initialized = false
  private failedError: Error | null = null

  constructor() {
    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve
      this.rejectReady = reject
    })

    this.worker = new Worker(STOCKFISH_WORKER_URL)
    this.release = interactiveSearch(this)
    this.worker.addEventListener('message', this.handleMessage)
    this.worker.addEventListener('error', this.handleError)
    this.worker.postMessage('uci')
  }

  private handleMessage = (event: MessageEvent<string>) => {
    const lines = String(event.data).split(/\r?\n/)

    lines.forEach((line) => {
      if (line === 'uciok') {
        this.worker.postMessage('setoption name Hash value 16')
        this.worker.postMessage('isready')
        return
      }

      if (line === 'readyok' && !this.initialized) {
        this.initialized = true
        this.resolveReady?.()
        this.resolveReady = null
        this.rejectReady = null
        return
      }

      if (this.pendingSearch && !this.ignoredBestMoves && line.startsWith('info ')) {
        const pv = line.match(/\spv\s+(.+)$/)?.[1]
        if (pv) this.pendingSearch.line = pv.trim().split(/\s+/).slice(0, 24)
        const score = parseStockfishScore(line)
        if (score) this.pendingSearch.score = score
      }
      if (!line.startsWith('bestmove ')) return
      if (this.ignoredBestMoves > 0) {
        this.ignoredBestMoves -= 1
        return
      }
      if (!this.pendingSearch) return
      const pending = this.pendingSearch
      this.pendingSearch = null
      const move = parseStockfishBestMove(line)
      pending.resolve(move ? { move, line: pending.line[0] === move ? pending.line : [move], score: pending.score } : null)
    })
  }

  private handleError = () => {
    const error = new Error('Stockfish could not start in this browser.')
    this.failedError = error
    this.rejectReady?.(error)
    this.rejectReady = null
    this.resolveReady = null
    this.pendingSearch?.reject(error)
    this.pendingSearch = null
  }

  async ready() {
    await this.readyPromise
  }

  async findBestMove(fen: string, moveTimeMs = 500) {
    return (await this.analyze(fen, moveTimeMs))?.move ?? null
  }

  async analyze(fen: string, moveTimeMs = 500) {
    await this.ready()
    if (this.failedError) throw this.failedError
    this.stop()

    return new Promise<Analysis | null>((resolve, reject) => {
      this.pendingSearch = { resolve, reject, line: [], score: null }
      this.worker.postMessage(`position fen ${fen}`)
      this.worker.postMessage(`go movetime ${moveTimeMs}`)
    })
  }

  stop() {
    if (!this.pendingSearch) return
    const pending = this.pendingSearch
    this.pendingSearch = null
    this.ignoredBestMoves += 1
    this.worker.postMessage('stop')
    pending.resolve(null)
  }

  terminate() {
    this.stop()
    this.resolveReady?.()
    this.failedError ??= new Error('Stockfish analysis ended.')
    this.worker.removeEventListener('message', this.handleMessage)
    this.worker.removeEventListener('error', this.handleError)
    this.worker.terminate()
    this.release()
  }
}
