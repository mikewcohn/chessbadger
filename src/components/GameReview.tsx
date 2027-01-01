import { useEffect, useMemo, useRef, useState } from 'react'
import type { Move } from 'chess.js'
import { colors, mistakeTypes, type Detail } from '../lib/mistakeLibrary'
import { legalUci } from '../lib/mistakePgn'
import { parsePgn } from '../lib/pgn'
import { checkAttempt } from '../lib/practiceEngine'
import { reviewAttempt } from '../lib/practiceReview'
import { shortDate } from '../lib/reportDates'
import type { LibraryRequest, PracticeView } from '../lib/mistakeClient'
import MistakePractice from './MistakePractice'
import MistakePositionBoard from './MistakePositionBoard'
import { useBoardAnalysis } from './MistakePositionEvaluation'
import { LibraryButton as Button } from './MistakeControls'

export type ReviewData = { detail: Detail; mistakes: string[] }

// The solution is already visible in game review. Reuse the practice UI, but
// keep this rehearsal local so it cannot affect history or a running session.
function Rehearsal({
  detail,
  request,
  close,
}: {
  detail: Detail
  request: LibraryRequest
  close: () => void
}) {
  const hints = detail.hints.map((text, i) => ({ text, number: i + 1 })).filter((h) => h.text.trim())
  const [view, set] = useState<PracticeView>({
    single: true,
    mode: 'review',
    session: '',
    revision: 0,
    number: 1,
    total: 1,
    fen: detail.fen,
    color: detail.color,
    previousMove: detail.previousMove,
    opponent: detail.opponent,
    date: detail.date,
    nextHint: hints[0]?.number ?? null,
    visibleHints: [],
    outcome: '',
    tried: false,
    feedback: '',
  })
  const [busy, wait] = useState(false)
  const engine = useRef<AbortController | null>(null)
  useEffect(() => () => engine.current?.abort(), [])
  async function step(action: string, uci?: string) {
    if (action === 'end' || action === 'next') return close()
    if (action === 'reveal') return set({ ...view, detail, outcome: 'revealed' })
    if (action === 'retry')
      return set({ ...view, fen: detail.fen, move: undefined, review: undefined, feedback: '' })
    if (action === 'hint') {
      const count = view.visibleHints.length + 1
      return set({ ...view, visibleHints: hints.slice(0, count), nextHint: hints[count]?.number ?? null })
    }
    const move = legalUci(detail.fen, uci)
    if (!move || busy) return
    const saved = detail.answers.some((a) => a.points > 0 && a.uci === move.lan)
    const controller = new AbortController()
    engine.current = controller
    wait(true)
    const review = saved
      ? undefined
      : reviewAttempt(
          move,
          detail.answers,
          await checkAttempt(detail.fen, move.lan, controller.signal).catch(() => null),
        )
    if (controller.signal.aborted) return
    const solved = saved || review?.alternative
    set({
      ...view,
      fen: move.after,
      move: { uci: move.lan, san: move.san, color: move.color, moveNumber: detail.moveNumber },
      review,
      detail: solved ? detail : undefined,
      outcome: solved ? 'solved' : '',
      feedback: solved ? '' : 'Try again',
      tried: true,
    })
    wait(false)
  }
  return (
    <>
      <p className="text-center text-sm">Game review · This practice won’t change your schedule.</p>
      <MistakePractice
        view={view}
        busy={busy}
        step={step}
        request={request}
        singleLabel="Back to game"
        pause={null}
        manage={null}
        sessionInfo={null}
      />
    </>
  )
}

export default function GameReview({
  data: { detail, mistakes },
  jump,
  close,
  busy,
  request,
}: {
  data: ReviewData
  jump: (id: string) => void
  close: () => void
  busy: boolean
  request: LibraryRequest
}) {
  const [testing, test] = useState(false)
  const { mainline, error } = useMemo(() => parsePgn(detail.raw), [detail.raw])
  const focus = detail.gameFocus
  const [ply, go] = useState(focus)
  const [line, explore] = useState<Move[]>([])
  const previous = mainline.moves[ply - 1]
  const last = line.at(-1)
  const fen = last?.after ?? (ply === focus ? detail.fen : (previous?.after ?? mainline.startFen))
  const index = mistakes.indexOf(detail.id)
  const best = detail.answers.find((a) => a.points > 0)
  const analysis = useBoardAnalysis(fen, detail.color, !testing, {
    canUndo: !!last,
    canReset: !!last || ply !== focus,
    undo: () => change(ply, line.slice(0, -1)),
    reset: () => change(focus),
  })
  function change(at: number, moves: Move[] = []) {
    analysis.clear()
    go(at)
    explore(moves)
  }
  const arrow = analysis.arrow
  if (testing) return <Rehearsal detail={detail} request={request} close={() => test(false)} />
  const label = mistakeTypes[detail.type as keyof typeof mistakeTypes] || 'Mistake'
  return (
    <>
      <div className="row spread">
        <strong className="break-words min-w-0">
          vs. {detail.opponent} · {detail.date && shortDate(detail.date) + ' · '}
          {colors[detail.color]} · Move {detail.moveNumber}
        </strong>
        <button className="btn" onClick={close}>
          Back to report
        </button>
      </div>
      <MistakePositionBoard
        fen={fen}
        color={detail.color}
        disabled={analysis.complete}
        showInput={false}
        lastMove={arrow ? undefined : (last?.lan ?? previous?.lan)}
        arrows={arrow ? [{ startSquare: arrow.from, endSquare: arrow.to, color: '#1677df' }] : undefined}
        onMove={(uci) => {
          const move = legalUci(fen, uci)
          if (move) change(ply, [...line, move])
        }}
        renderLayout={(board) => (
          <section
            aria-label="Game review"
            className="grid items-start gap-4 md:grid-cols-[minmax(0,1.6fr)_minmax(19rem,1fr)]"
          >
            <div className="md:sticky md:top-0 mx-auto w-full max-w-[min(38rem,65svh)]">
              {board}
              {!error && !detail.standalone && (
                <div className="flex items-center justify-between gap-1 bg-surface py-2 text-sm">
                  <Button disabled={!ply && !last} onClick={() => change(last ? ply : ply - 1)}>
                    {last ? 'Back to game' : 'Previous move'}
                  </Button>
                  <span aria-live="polite">
                    {last
                      ? 'Variation · ' + last.san
                      : previous
                        ? previous.moveNumber + (previous.color === 'w' ? '. ' : '... ') + previous.san
                        : 'Start'}
                  </span>
                  <Button disabled={ply >= mainline.moves.length} onClick={() => change(ply + 1)}>
                    Next move
                  </Button>
                </div>
              )}
            </div>
            <div className="rounded-xl border border-stone-200 bg-surface text-center">
              <div className="space-y-3 p-4">
                <h2>{label}</h2>
                <div className="flex flex-wrap justify-center gap-2">
                  {detail.played && (
                    <Button onClick={() => change(focus + 1)}>Played {detail.playedSan}</Button>
                  )}
                  {best && (
                    <Button
                      onClick={() => {
                        const move = legalUci(detail.fen, best.uci)
                        if (move) change(focus, [move])
                      }}
                    >
                      Better {best.san}
                    </Button>
                  )}
                </div>
                <Button
                  primary
                  onClick={() => {
                    change(focus)
                    test(true)
                  }}
                >
                  Practice this position
                </Button>
              </div>
              {analysis.controls}
              {mistakes.length > 1 && (
                <div className="flex flex-wrap justify-center gap-2 border-t border-stone-200 p-3">
                  <Button disabled={busy || index <= 0} onClick={() => jump(mistakes[index - 1])}>
                    Previous mistake
                  </Button>
                  <Button
                    disabled={busy || index >= mistakes.length - 1}
                    onClick={() => jump(mistakes[index + 1])}
                  >
                    Next mistake
                  </Button>
                </div>
              )}
            </div>
          </section>
        )}
      />
    </>
  )
}
