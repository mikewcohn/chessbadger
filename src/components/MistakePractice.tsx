import { trainingLayout, trainingBoardCard } from './TrainingBoardSettings'
import { shortDate } from '../lib/reportDates'
import { createPortal } from 'react-dom'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Move } from 'chess.js'
import { colors, mistakeTypes, thinkingErrors, type Detail } from '../lib/mistakeLibrary'
import { legalUci } from '../lib/mistakePgn'
import type { LibraryRequest, PracticeView } from '../lib/mistakeClient'
import { LibraryButton } from './MistakeControls'
import PgnViewer from './PgnViewer'
import MistakePositionBoard from './MistakePositionBoard'
import MistakeReviewBoard from './MistakeReviewBoard'
import { EvaluationBar, useBoardAnalysis } from './MistakePositionEvaluation'
import { pieceNames } from '../lib/importCriteria'

export function SolutionDetails({ detail, children }: { detail: Detail; children?: ReactNode }) {
  const best = detail.answers.find((answer) => answer.points > 0)
  return (
    <div className="min-w-0 space-y-3">
      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <p
          className={
            children && detail.played
              ? detail.played === best?.uci
                ? 'text-emerald-700'
                : 'text-red-700'
              : undefined
          }
        >
          Played <strong>{detail.playedSan ?? 'Unknown'}</strong>
        </p>
        <p className={children && best ? 'text-emerald-700' : undefined}>
          Best move <strong>{best?.san ?? 'Unknown'}</strong>
        </p>
        {!children && (
          <>
            <p>
              Mistake type{' '}
              <strong>{mistakeTypes[detail.type as keyof typeof mistakeTypes] ?? 'Unclassified'}</strong>
            </p>
            <p>
              Thinking error{' '}
              <strong>
                {thinkingErrors[detail.thinking as keyof typeof thinkingErrors] ?? 'Unclassified'}
              </strong>
            </p>
          </>
        )}
      </div>
      {children ?? (detail.notes && <p className="whitespace-pre-wrap break-words">{detail.notes}</p>)}
      {detail.prompt && <p className="break-words">{detail.prompt}</p>}
      {detail.answers.length > 0 && (
        <ul className="space-y-1 text-sm">
          {detail.answers.map((answer) => (
            <li key={answer.uci} className="break-words">
              <strong>{answer.san}</strong> · {answer.points > 0 ? 'Accepted answer' : 'Rejected'}
              {answer.feedback && ` · ${answer.feedback}`}
              {answer.line.length > 1 && (
                <span className="block text-stone-700">{answer.line.join(' ')}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function SourceGame({ detail, quiet }: { detail: Detail; quiet?: boolean }) {
  const { metadata } = detail
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const title = detail.standalone ? 'Original puzzle' : 'Source game'
  return (
    <>
      <LibraryButton
        quiet={quiet}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true)
          dialog.current?.showModal()
          dialog.current?.scrollTo(0, 0)
        }}
      >
        {detail.standalone ? 'View original puzzle' : 'View source game'}
      </LibraryButton>
      {createPortal(
        <dialog
          ref={dialog}
          aria-label={title}
          onClose={() => setOpen(false)}
          onCancel={(event) => event.stopPropagation()}
          className="m-auto max-h-[94dvh] w-[min(72rem,96vw)] max-w-none overscroll-contain rounded-2xl border border-stone-200 bg-surface px-3 pb-4 text-stone-900 shadow-xl backdrop:bg-black/60 sm:px-5"
        >
          <div className="sticky top-0 z-10 flex items-center justify-between gap-3 bg-surface py-3">
            <h2 className="text-lg font-bold">{title}</h2>
            <LibraryButton onClick={() => dialog.current?.close()}>Close</LibraryButton>
          </div>
          {open && (
            <div className="space-y-3">
              <p className="break-words text-sm">
                {metadata.white || 'Unknown'} vs. {metadata.black || 'Unknown'} ·{' '}
                {detail.date ? shortDate(detail.date) : 'Unknown date'} ·{' '}
                {metadata.result || 'Unknown result'}
              </p>
              <PgnViewer
                pgn={detail.raw}
                initialPly={detail.gameFocus}
                initialOrientation={detail.color === 'b' ? 'black' : 'white'}
                showBoardSettings={false}
              />
              {metadata.site && <p className="break-words text-sm text-stone-600">{metadata.site}</p>}
              <details>
                <summary className="cursor-pointer text-sm font-bold">Source PGN</summary>
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all text-xs">
                  {detail.raw}
                </pre>
              </details>
            </div>
          )}
        </dialog>,
        document.body,
      )}
    </>
  )
}

export function MistakeAnalysis({ detail }: { detail: Detail }) {
  const best = detail.answers.find((answer) => answer.points > 0)
  return (
    <section className="min-w-0 space-y-2" aria-label="Analyze position">
      <h3 className="text-base font-bold">Analyze position</h3>
      <MistakeReviewBoard
        fen={detail.fen}
        color={detail.color}
        previousMove={detail.previousMove}
        wide
        evaluate
        showMoveArrows
        played={legalUci(detail.fen, detail.played)}
        best={legalUci(detail.fen, best?.uci)}
      />
    </section>
  )
}

export default function MistakePractice({
  view,
  busy,
  step,
  manage,
  request,
  rehearsal,
}: {
  view: PracticeView
  busy: boolean
  step: (step: string, uci?: string) => void
  manage: ReactNode
  request?: LibraryRequest
  rehearsal?: Detail
}) {
  const [analyzing, setAnalyzing] = useState(false)
  const [loaded, setLoaded] = useState<Detail>()
  const [failed, setFailed] = useState(false)
  const analysisKey = useRef<string | null>(null)
  const detail = view.detail ?? rehearsal ?? loaded
  const incorrect = !view.outcome && Boolean(view.feedback)
  const answered = !!view.outcome || incorrect

  // Keep the parent panel's key. Only analysis adds a history entry within a set.
  useEffect(() => {
    const pop = (event: PopStateEvent) => {
      setAnalyzing(!!analysisKey.current && event.state?.practiceAnalysis === analysisKey.current)
    }
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])
  useEffect(() => {
    if (!analyzing || detail || !request || !view.mistakeId) return
    const controller = new AbortController()
    request<{ detail: Detail }>({ action: 'detail', id: view.mistakeId }, controller.signal)
      .then((result) => setLoaded(result.detail))
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [analyzing, detail, request, view.mistakeId])

  const [demonstration, setDemonstration] = useState<Move | null>(null)
  const [pendingMove, setPendingMove] = useState<{
    revision: number
    move: Move
  } | null>(null)
  const [exploredMoves, setExploredMoves] = useState<Move[] | null>(null)
  const originalFen = detail?.fen
  const attemptUci = view.move?.uci
  const playedUci = detail?.played
  const bestUci = detail?.answers.find((answer) => answer.points > 0)?.uci
  const openingMove = useMemo(
    () => (originalFen ? legalUci(originalFen, attemptUci) : null),
    [originalFen, attemptUci],
  )
  const originalPlayed = useMemo(
    () => (originalFen ? legalUci(originalFen, playedUci) : null),
    [originalFen, playedUci],
  )
  const best = useMemo(() => (originalFen ? legalUci(originalFen, bestUci) : null), [originalFen, bestUci])
  const initial = view.outcome === 'revealed' ? best : openingMove
  const line = (analyzing && exploredMoves) || (initial ? [initial] : [])
  const current = line.length === 1 ? line[0] : undefined
  const accepted = current && detail?.answers.some((a) => a.points > 0 && a.uci === current.lan)
  const attempt = current && current.lan === attemptUci
  const solved = attempt && view.outcome === 'solved'
  const comparing = !!current && !accepted && !solved
  const pending = busy && pendingMove?.revision === view.revision ? pendingMove.move : null
  const review = view.review
  const baseFen =
    detail && (analyzing || !!view.outcome)
      ? (line.at(-1)?.after ?? detail.fen)
      : (pending?.after ?? view.fen)
  const shown = analyzing && demonstration?.before === baseFen ? demonstration : null
  const boardFen = shown?.after ?? baseFen
  const lastMove =
    shown?.lan ??
    (detail && (analyzing || view.outcome) ? line.at(-1)?.lan : (pending?.lan ?? view.move?.uci))

  // Demonstrations never submit a practice move or change the recorded result.
  const analysis = useBoardAnalysis(boardFen, view.color, analyzing && !!detail, {
    flat: true,
    playBest: (uci) => play(uci),
    canUndo: !!lastMove,
    canReset: !!lastMove,
    undo: () => explore(shown ? line : line.slice(0, -1)),
    reset: () => explore([]),
  })
  const { complete, suggestion, evaluation } = analysis
  const canReply = !shown && analysis.turn !== view.color && !complete
  const reply = (attempt && comparing && !shown && legalUci(baseFen, review?.reply)) || suggestion
  const showMe = shown ? (
    <LibraryButton quiet onClick={() => explore(line)}>
      Back to my move
    </LibraryButton>
  ) : canReply && detail ? (
    <LibraryButton
      quiet
      disabled={!reply || busy}
      onClick={() => {
        analysis.clear()
        setDemonstration(reply)
      }}
    >
      {evaluation.score === 'Unavailable' && !reply ? 'Reply unavailable' : 'Show me'}
    </LibraryButton>
  ) : null
  const explore = (moves: Move[]) => {
    setDemonstration(null)
    analysis.clear()
    setExploredMoves(moves)
  }
  const play = (uci: string) => {
    const move = legalUci(boardFen, uci)
    if (!move) return
    if (analyzing) {
      explore(shown ? [...line, shown, move] : [...line, move])
    } else {
      setPendingMove({ revision: view.revision, move })
      step('move', uci)
    }
  }
  const act = (action: string) => {
    setPendingMove(null)
    setDemonstration(null)
    step(action)
  }

  const context = [view.opponent && 'vs. ' + view.opponent, view.date && shortDate(view.date)]
    .filter(Boolean)
    .join(' · ')
  const status = () => {
    if (pending) return <h2>Checking {pending.san}…</h2>
    if (shown)
      return (
        <>
          <h2>
            {colors[shown.color]} replies {shown.san}
          </h2>
          {shown.san.endsWith('#') ? (
            <p>Checkmate.</p>
          ) : (
            shown.captured && (
              <p>
                Your opponent takes your {pieceNames[shown.captured]}
                {shown.isEnPassant() ? ' en passant' : ' on ' + shown.to}.
              </p>
            )
          )}
        </>
      )
    if (incorrect && !analyzing)
      return (
        <>
          <h2 className="text-red-700">Incorrect</h2>
          <p>{view.move?.san ? view.move.san + ' is a mistake.' : 'Try another move.'}</p>
        </>
      )
    if (!answered)
      return (
        <>
          <h2>Find the best move</h2>
        </>
      )
    if (solved)
      return (
        <>
          <h2 className="text-emerald-800">{review?.alternative ? review.message : 'Correct!'}</h2>
          <p className="font-bold">{current.san}</p>
        </>
      )
    if (comparing)
      return (
        <>
          <h2>
            {current.lan === playedUci ? 'In the game you played' : 'You tried'} {current.san}.
          </h2>
          {canReply && <p>What can your opponent do now?</p>}
        </>
      )
    if (accepted)
      return (
        <>
          <h2>{view.outcome === 'revealed' ? 'Solution revealed' : 'Saved solution'}</h2>
          <p className="font-bold">{current.san}</p>
        </>
      )
    return <h2>{line.length ? 'Exploring ' + line.at(-1)?.san : 'Starting position'}</h2>
  }

  const openAnalysis = () => {
    setFailed(false)
    setExploredMoves(null)
    setDemonstration(null)
    analysis.clear()
    analysisKey.current = crypto.randomUUID()
    history.pushState({ ...history.state, practiceAnalysis: analysisKey.current }, '')
    setAnalyzing(true)
  }
  const blocked = busy || (analyzing ? !detail : answered)
  return (
    <MistakePositionBoard
      fen={boardFen}
      color={view.color}
      lastMove={lastMove ?? view.previousMove}
      highlight={analyzing ? 'last' : incorrect ? 'miss' : solved ? 'correct' : 'last'}
      disabled={blocked || complete}
      showInput={false}
      showSettings
      evaluation={
        analyzing && (
          <EvaluationBar score={evaluation.score} advantage={evaluation.advantage} color={view.color} />
        )
      }
      onMove={play}
      renderLayout={(board) => (
        <section aria-label="Practice position" className={`practice-session ${trainingLayout}`}>
          <div className={trainingBoardCard}>
            <p className="flex min-h-11 items-center justify-center gap-2 pb-2 text-sm font-bold text-stone-800 sm:text-base">
              <span
                aria-hidden="true"
                className={`size-3.5 border border-stone-700 ${analysis.turn === 'w' ? 'bg-white' : 'bg-stone-950'}`}
              />
              {colors[analysis.turn]} to move
            </p>
            {board}
          </div>
          <div className="flex min-w-0 flex-col gap-5 rounded-2xl bg-surface p-4 text-stone-900 sm:p-6 xl:p-8">
            <div className="space-y-5">
              <div
                role="status"
                className="space-y-2 break-words [&_h2]:text-2xl [&_h2]:font-bold sm:[&_h2]:text-3xl"
              >
                {!analyzing && context && <p className="text-sm font-semibold text-amber-800">{context}</p>}
                {analyzing && !detail
                  ? failed
                    ? 'Could not load analysis.'
                    : 'Loading analysis…'
                  : status()}
              </div>
              {analyzing ? (
                detail && (
                  <div
                    className="flex flex-wrap items-center gap-x-5"
                    role="group"
                    aria-label="Compare moves"
                  >
                    {openingMove && openingMove.lan !== best?.lan && openingMove.lan !== playedUci && (
                      <LibraryButton
                        quiet
                        aria-pressed={!shown && !!attempt}
                        onClick={() => explore([openingMove])}
                      >
                        My move {openingMove.san}
                      </LibraryButton>
                    )}
                    {originalPlayed && originalPlayed.lan !== best?.lan && (
                      <LibraryButton
                        quiet
                        aria-pressed={!shown && current?.lan === playedUci}
                        onClick={() => explore([originalPlayed])}
                      >
                        Played {originalPlayed.san}
                      </LibraryButton>
                    )}
                    {best && (
                      <LibraryButton
                        quiet
                        aria-pressed={!shown && current?.lan === best.lan}
                        onClick={() => explore([best])}
                      >
                        {review?.alternative ? 'Saved' : 'Best'} {best.san}
                      </LibraryButton>
                    )}
                    {showMe}
                  </div>
                )
              ) : (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                  {incorrect && (
                    <LibraryButton primary disabled={busy} onClick={() => act('retry')}>
                      Try again
                    </LibraryButton>
                  )}
                  {!view.outcome && (
                    <LibraryButton
                      primary={!incorrect}
                      quiet={incorrect}
                      className={!incorrect ? 'min-h-11 px-5' : undefined}
                      disabled={busy}
                      onClick={() => act('reveal')}
                    >
                      Show answer
                    </LibraryButton>
                  )}
                  {answered && !view.single && (
                    <LibraryButton
                      primary={!incorrect}
                      quiet={incorrect}
                      disabled={busy}
                      onClick={() => act('next')}
                    >
                      {view.number < view.total ? 'Next position' : 'Finish'}
                    </LibraryButton>
                  )}
                </div>
              )}
            </div>
            {analyzing ? (
              <>
                {detail && analysis.controls}
                <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
                  {detail && <SourceGame detail={detail} quiet />}
                  <LibraryButton primary onClick={() => history.back()}>
                    Return to practice
                  </LibraryButton>
                </div>
              </>
            ) : (
              (answered || !view.single) && (
                <div className="flex flex-wrap items-center justify-between gap-x-4 text-sm text-stone-600">
                  {answered ? (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={openAnalysis}
                        className="inline-flex min-h-11 cursor-pointer items-center gap-2 font-bold hover:underline"
                      >
                        <svg
                          aria-hidden="true"
                          width="18"
                          height="18"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.5"
                        >
                          <circle cx="10" cy="10" r="7" />
                          <path d="m15 15 6 6" />
                        </svg>
                        Analyze
                      </button>
                      {manage}
                    </>
                  ) : null}
                  {!view.single && (
                    <span className="py-2 tabular-nums">
                      <span className="sr-only">Position </span>
                      {view.number} of {view.total}
                    </span>
                  )}
                </div>
              )
            )}
          </div>
        </section>
      )}
    />
  )
}
