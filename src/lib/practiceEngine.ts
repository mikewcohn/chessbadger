import { FixedEngine } from './analysisWorker.ts'
import { interactiveSearch } from './stockfishEngine.ts'
import { practiceBudgets, type PracticeCheck } from './practiceReview.ts'

// Two independent searches from the same side of the board, with the attempted
// move forced at the root. Keep the solution out of the practice UI.
export async function checkAttempt(fen: string, uci: string, signal: AbortSignal) {
  const engine = new FixedEngine()
  const release = interactiveSearch(engine)
  const stop = () => engine.close()
  const timeout = setTimeout(stop, 12000)
  signal.addEventListener('abort', stop)
  try {
    await engine.start()
    const checks: PracticeCheck[] = []
    for (const budget of practiceBudgets) {
      const search = async (only?: string) => {
        const { line, value, unit, nodes, depth } = await engine.search(fen, only, budget)
        return { line: line.slice(0, 2), value, unit, nodes, depth }
      }
      const best = await search()
      const played = best.line[0] === uci ? best : await search(uci)
      checks.push({ best, played })
    }
    return checks
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', stop)
    engine.close()
    release()
  }
}
