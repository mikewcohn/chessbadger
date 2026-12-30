import { useEffect, useMemo, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import { colors, type Color } from '../lib/mistakeLibrary'
import { formatStockfishScore, StockfishEngine, type StockfishScore } from '../lib/stockfishEngine'

export default function MistakePositionEvaluation({ fen, color }: { fen: string; color: Color }) {
  const engine = useRef<StockfishEngine | null>(null)
  const [result, setResult] = useState<{ fen: string; score: StockfishScore | null } | null>(null)
  const game = useMemo(() => new Chess(fen), [fen])
  const turn = game.turn()
  const terminal = game.isCheckmate()
    ? turn === color ? 'You are checkmated' : 'You delivered checkmate'
    : game.isStalemate() || game.isInsufficientMaterial() ? 'Draw' : null

  useEffect(() => () => {
    engine.current?.terminate()
    engine.current = null
  }, [])

  useEffect(() => {
    if (terminal) return
    let active = true
    let deadline: ReturnType<typeof setTimeout> | undefined
    const start = setTimeout(() => {
      try {
        const worker = engine.current ?? (engine.current = new StockfishEngine())
        deadline = setTimeout(() => {
          active = false
          worker.terminate()
          engine.current = null
          setResult({ fen, score: null })
        }, 12_000)
        void worker.analyze(fen, 600).then((analysis) => {
          if (active) setResult({ fen, score: analysis?.score ?? null })
        }).catch(() => {
          if (active) {
            worker.terminate()
            engine.current = null
            setResult({ fen, score: null })
          }
        }).finally(() => clearTimeout(deadline))
      } catch {
        setResult({ fen, score: null })
      }
    }, 100)

    return () => {
      active = false
      clearTimeout(start)
      clearTimeout(deadline)
      engine.current?.stop()
    }
  }, [fen, terminal])

  const score = terminal ?? (result?.fen === fen
    ? result.score ? formatStockfishScore(result.score, turn, color) : 'Unavailable'
    : 'Analyzing…')

  return <p className="flex flex-wrap items-baseline justify-between gap-x-3 rounded-lg bg-stone-100 px-3 py-2 text-sm">
    <span className="font-bold text-stone-700">Eval from your side ({colors[color]})</span>
    <output className="font-bold tabular-nums" aria-label="Stockfish evaluation">{score}</output>
  </p>
}
