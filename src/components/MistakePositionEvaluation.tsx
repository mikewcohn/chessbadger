import { legalUci } from '../lib/mistakePgn'
import { LibraryButton } from './MistakeControls'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import { colors, type Color } from '../lib/mistakeLibrary'
import { formatStockfishScore, StockfishEngine, type StockfishScore } from '../lib/stockfishEngine'

function usePositionEvaluation(fen: string, color: Color, enabled: boolean) {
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

  const engineScore = result?.fen === fen ? result.score : null
  const score =
    terminal ??
    (result?.fen === fen
      ? result.score
        ? formatStockfishScore(result.score, turn, color)
        : 'Unavailable'
      : 'Analyzing…')

  // Express the advantage from the bottom player's perspective.
  const playerScore = engineScore && (turn === color ? engineScore.value : -engineScore.value)
  const advantage = game.isCheckmate()
    ? turn === color
      ? -1
      : 1
    : terminal || playerScore === null
      ? 0
      : engineScore?.unit === 'mate'
        ? Math.sign(playerScore)
        : 0.9 * Math.tanh(playerScore / 400)
  return {
    score,
    advantage,
    game,
    bestMove: enabled && result?.fen === fen && !terminal ? result.move : undefined,
  }
}

export function EvaluationBar({
  score,
  advantage,
  color,
}: {
  score: string
  advantage: number
  color: Color
}) {
  const bottomShare = (1 + advantage) * 50
  const bottomColor = color === 'w' ? 'bg-[#f5f2eb]' : 'bg-[#272522]'
  const topColor = color === 'w' ? 'bg-[#272522]' : 'bg-[#f5f2eb]'
  const compactScore = score.startsWith('Mate in ')
    ? 'M' + score.split(' ')[2]
    : score === 'Draw'
      ? '½'
      : Number.isFinite(Number(score))
        ? Number(score)
            .toFixed(1)
            .replace(/^-0\.0$/, '0.0')
        : '—'
  return (
    <div
      className={`relative w-7 shrink-0 overflow-hidden rounded-md border border-stone-400 sm:w-9 ${topColor}`}
    >
      <div
        aria-hidden="true"
        className={`absolute inset-x-0 bottom-0 ${bottomColor}`}
        style={{ height: bottomShare + '%' }}
      />
      <output
        aria-label="Stockfish evaluation"
        title={score}
        className="absolute inset-x-0 top-0 bg-[#272522] py-1 text-center text-[10px] font-bold tabular-nums text-white sm:text-xs"
      >
        <span aria-hidden="true">{compactScore}</span>
        <span className="sr-only">{score}</span>
      </output>
    </div>
  )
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

export function useBoardAnalysis(
  fen: string,
  color: Color,
  enabled: boolean,
  {
    canUndo,
    flat = false,
    playBest,
    canReset,
    undo,
    reset,
  }: {
    flat?: boolean
    playBest?: (uci: string) => void
    canUndo: boolean
    canReset: boolean
    undo: () => void
    reset: () => void
  },
) {
  const [showBest, setShowBest] = useState(false)
  const evaluation = usePositionEvaluation(fen, color, enabled)
  const game = evaluation.game
  const complete = game.isGameOver()
  const suggestion = legalUci(fen, evaluation.bestMove)
  const arrow = !playBest && showBest && suggestion
  const controls = (
    <div className={flat ? 'space-y-1' : 'space-y-3 border-t border-stone-200 p-4 text-center'}>
      <p className="text-sm font-semibold" aria-live="polite">
        {complete
          ? 'Game over'
          : arrow
            ? colors[game.turn()] + ' · ' + arrow.san
            : 'Play either side · ' + colors[game.turn()] + ' to move'}
      </p>
      <div className={flat ? 'flex flex-wrap gap-x-5' : 'flex flex-wrap justify-center gap-2'}>
        {!complete &&
          (playBest ? (
            <LibraryButton
              quiet={flat}
              disabled={!suggestion}
              onClick={() => suggestion && playBest(suggestion.lan)}
            >
              Play best move
            </LibraryButton>
          ) : (
            <LibraryButton
              quiet={flat}
              disabled={!suggestion}
              aria-pressed={!!arrow}
              onClick={() => setShowBest(!showBest)}
            >
              {arrow ? 'Hide arrow' : 'Show best move'}
            </LibraryButton>
          ))}
        <LibraryButton quiet={flat} disabled={!canUndo} onClick={undo}>
          Undo
        </LibraryButton>
        <LibraryButton quiet={flat} disabled={!canReset} onClick={reset}>
          Reset
        </LibraryButton>
      </div>
      {!flat && <EvaluationScore score={evaluation.score} color={color} />}
    </div>
  )
  return {
    complete,
    turn: game.turn(),
    suggestion,
    evaluation,
    arrow,
    controls,
    clear: () => setShowBest(false),
  }
}
