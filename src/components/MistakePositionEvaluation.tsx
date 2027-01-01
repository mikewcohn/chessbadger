import { useEffect, useMemo, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import { colors, type Color } from '../lib/mistakeLibrary'
import { formatStockfishScore, StockfishEngine, type StockfishScore } from '../lib/stockfishEngine'

export function usePositionEvaluation(fen: string, color: Color, enabled: boolean) {
  const engine = useRef<StockfishEngine | null>(null)
  const [result, setResult] = useState<{
    fen: string
    score: StockfishScore | null
    move?: string
  } | null>(null)
  const game = useMemo(() => new Chess(fen), [fen])
  const turn = game.turn()
  const terminal = game.isCheckmate()
    ? turn === color
      ? 'You are checkmated'
      : 'You delivered checkmate'
    : game.isDraw()
      ? 'Draw'
      : null

  useEffect(
    () => () => {
      engine.current?.terminate()
      engine.current = null
    },
    [enabled],
  )

  useEffect(() => {
    if (!enabled || terminal) return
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
        void worker
          .analyze(fen, 600)
          .then((analysis) => {
            if (active)
              setResult({
                fen,
                score: analysis?.score ?? null,
                move: analysis?.move,
              })
          })
          .catch(() => {
            if (active) {
              worker.terminate()
              engine.current = null
              setResult({ fen, score: null })
            }
          })
          .finally(() => clearTimeout(deadline))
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
  }, [enabled, fen, terminal])

  const score =
    terminal ??
    (result?.fen === fen
      ? result.score
        ? formatStockfishScore(result.score, turn, color)
        : 'Unavailable'
      : 'Analyzing…')

  return {
    score,
    bestMove: enabled && result?.fen === fen && !terminal ? result.move : undefined,
  }
}

export function EvaluationScore({ score, color }: { score: string; color: Color }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-stone-100 px-3 py-2 text-sm">
      <p className="flex flex-wrap items-baseline gap-x-3">
        <span className="font-bold text-stone-700">Eval from your side ({colors[color]})</span>
        <output className="font-bold tabular-nums" aria-label="Stockfish evaluation">
          {score}
        </output>
      </p>
    </div>
  )
}

export default function MistakePositionEvaluation({ fen, color }: { fen: string; color: Color }) {
  const { score } = usePositionEvaluation(fen, color, true)
  return <EvaluationScore score={score} color={color} />
}
