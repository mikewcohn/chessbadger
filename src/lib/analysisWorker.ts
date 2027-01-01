import {
  hasInteractiveEngine,
  parseStockfishBestMove,
  parseStockfishScore,
  STOCKFISH_WORKER_URL,
} from './stockfishEngine.ts'
import { reviewKind, reviewNodes, reviewLineLimit, type Comparison } from './importCriteria.ts'
import { profile, type Search, type Result } from './gameAnalysis.ts'
import type { Work } from '../../functions/lib/gameAnalysis.ts'
import { accountChangeKey } from './mistakeClient.ts'

export class FixedEngine {
  worker = new Worker(STOCKFISH_WORKER_URL)
  reject?: () => void
  async command<T>(command: string, parse: (line: string) => T | undefined, timeout = 30000) {
    return new Promise<T>((resolve, reject) => {
      const fail = () => {
        clearTimeout(timer)
        reject(Error('Engine unavailable'))
      }
      const timer = setTimeout(fail, timeout)
      this.reject = fail
      this.worker.onerror = fail
      this.worker.onmessage = (e) => {
        for (const line of String(e.data).split(/\r?\n/)) {
          try {
            const result = parse(line)
            if (result !== undefined) {
              clearTimeout(timer)
              resolve(result)
              return
            }
          } catch {
            fail()
          }
        }
      }
      this.worker.postMessage(command)
    })
  }
  async start() {
    let identity = ''
    await this.command('uci', (line) => {
      if (line.startsWith('id name ')) identity = line.slice(8)
      if (line === 'uciok') {
        if (identity !== profile.engine) throw Error()
        return true
      }
    })
    this.worker.postMessage('setoption name Hash value ' + profile.hashMB)
  }
  async search(history: string[] | string, only?: string, budget = profile.nodes): Promise<Search> {
    this.worker.postMessage('ucinewgame')
    await this.command('isready', (line) => (line === 'readyok' ? true : undefined))
    this.worker.postMessage(typeof history === 'string'
      ? 'position fen ' + history
      : 'position startpos' + (history.length ? ' moves ' + history.join(' ') : ''))
    let exact: Search | undefined
    const start = performance.now()
    const answer = await this.command<Search | string>(
      'go nodes ' + budget + (only ? ' searchmoves ' + only : ''),
      (line) => {
        const score = parseStockfishScore(line)
        const pv = line
          .match(/\spv\s+(.+)$/)?.[1]
          .trim()
          .split(/\s+/)
          .slice(0, budget === profile.nodes ? 6 : reviewLineLimit)
        if (score && pv?.length) {
          const depth = Number(line.match(/depth (\d+)/)?.[1]),
            nodes = Number(line.match(/nodes (\d+)/)?.[1])
          if (depth && nodes) exact = { ...score, line: pv, depth, nodes, ms: 0 }
        }
        if (!line.startsWith('bestmove ')) return
        const move = parseStockfishBestMove(line)
        if (!move || (only && move !== only)) throw Error()
        if (!exact || exact.line[0] !== move) {
          if (only) throw Error()
          return move
        }
        return { ...exact, ms: Math.round(performance.now() - start) }
      },
      budget === profile.nodes ? 30000 : 90000,
    )
    // Stockfish can change its choice on a bound at the node cutoff.
    if (typeof answer !== 'string') return answer
    const recovered: Search = await this.search(history, answer, budget)
    return { ...recovered, recovered: true, ms: Math.round(performance.now() - start) }
  }
  async verify(history: string[], initial: Comparison): Promise<Comparison[] | undefined> {
    const kind = reviewKind(initial)
    if (!kind) return
    const move = initial.played.line[0]
    const compare = async (nodes: number, fixed?: string) => {
      const best = await this.search(history, fixed, nodes)
      const played = best.line[0] === move ? best : await this.search(history, move, nodes)
      return { best, played }
    }
    if (kind === 'mate') return [await compare(reviewNodes.mate)]
    return [await compare(reviewNodes.fixed, initial.best.line[0]), await compare(reviewNodes.fresh)]
  }
  close() {
    this.reject?.()
    this.worker.terminate()
  }
}

type ImportResult = Result & { checks?: Comparison[] }

export function processGames(slug: string) {
  let engine: FixedEngine | undefined
  let timer: number,
    stopped = false,
    busy = false,
    again = false,
    interactive = hasInteractiveEngine()
  let generation = 0
  let active: Work | undefined
  const call = async (
    op: string,
    work?: Work,
    results?: ImportResult[],
  ): Promise<{ job: Work | null; more: boolean; added?: number }> => {
    const response = await fetch('/api/mistakes', {
      method: 'POST',
      cache: 'no-store',
      keepalive: op === 'release',
      signal: AbortSignal.timeout(20000),
      headers: { 'content-type': 'application/json', 'x-chessbadger-account': slug },
      body: JSON.stringify({
        action: 'analysis',
        op,
        id: work?.id,
        lease: work?.lease,
        profile: work?.profile,
        revision: work?.revision,
        results,
      }),
    })
    if (response.status === 401) stop()
    if (!response.ok) {
      if (op === 'save' && response.status === 400 && work) await call('fail', work)
      throw Error()
    }
    return response.json()
  }
  const notify = () => window.dispatchEvent(new Event('analysis-progress'))
  const idle = () => {
    engine?.close()
    engine = undefined
  }
  async function run() {
    if (stopped || interactive || busy) return
    busy = true
    again = false
    const version = generation
    let delay = 30000
    try {
      const { job, more } = await call('work')
      if (more) delay = 200
      if (!job) {
        idle()
        notify()
        return
      }
      notify()
      active = job
      const results: ImportResult[] = []
      let op = 'save'
      try {
        if (version !== generation || job.profile !== profile.id) throw Error()
        if (!engine) {
          engine = new FixedEngine()
          await engine.start()
        }
        const history = job.history.slice()
        for (let i = 0; i < job.moves.length; i += 2) {
          const move = job.moves[i]
          const best = await engine.search(history)
          const played = best.line[0] === move ? best : await engine.search(history, move)
          const ply = history.length + 1
          const checks = job.reviewPlies?.includes(ply) ? await engine.verify(history, { best, played }) : undefined
          results.push({ ply, best, played, checks })
          // Checkpoint after a deep comparison to bound work per lease.
          if (checks) break
          history.push(...job.moves.slice(i, i + 2))
        }
      } catch {
        idle()
        op = version !== generation ? 'release' : 'fail'
      }
      if (!stopped && active) {
        const { added } = await call(op, job, results)
        if (added) window.dispatchEvent(new Event('analysis-logged'))
      }
      notify()
      delay = 150
    } catch {
      idle()
      delay = 10000
    } finally {
      active = undefined
      busy = false
      if (!stopped && !interactive) timer = window.setTimeout(run, again ? 0 : delay)
    }
  }
  function wake() {
    clearTimeout(timer)
    if (busy) again = true
    else void run()
  }
  function cancel() {
    generation++
    idle()
    clearTimeout(timer)
    if (active && !stopped) void call('release', active).catch(() => {})
    active = undefined
  }
  function invalidate() {
    generation++
    active = undefined
    idle()
    wake()
  }
  function focus(e: Event) {
    interactive = (e as CustomEvent).detail
    if (interactive) cancel()
    else wake()
  }
  function storage(e: StorageEvent) {
    if (e.key === accountChangeKey) stop()
  }
  function stop() {
    stopped = true
    cancel()
    window.removeEventListener('storage', storage)
    window.removeEventListener(accountChangeKey, stop)
    window.removeEventListener('analysis-wake', wake)
    window.removeEventListener('analysis-cancel', invalidate)
    window.removeEventListener('engine-focus', focus)
    window.removeEventListener('pagehide', cancel)
    window.removeEventListener('pageshow', wake)
  }
  window.addEventListener('storage', storage)
  window.addEventListener(accountChangeKey, stop)
  window.addEventListener('analysis-wake', wake)
  window.addEventListener('analysis-cancel', invalidate)
  window.addEventListener('engine-focus', focus)
  window.addEventListener('pagehide', cancel)
  window.addEventListener('pageshow', wake)
  wake()
  return stop
}
