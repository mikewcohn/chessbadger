import { shortDate } from '../lib/reportDates'
import { createPortal } from 'react-dom'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import type { Move } from 'chess.js'
import { colors, mistakeTypes, thinkingErrors, type Detail } from '../lib/mistakeLibrary'
import { legalUci } from '../lib/mistakePgn'
import type { PracticeSummary, PracticeView } from '../lib/mistakeClient'
import { LibraryButton, panel } from './MistakeControls'
import PgnViewer from './PgnViewer'
import MistakePositionBoard from './MistakePositionBoard'
import MistakeReviewBoard from './MistakeReviewBoard'
import { useBoardAnalysis } from './MistakePositionEvaluation'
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

export function SourceGame({ detail }: { detail: Detail }) {
  const { metadata } = detail
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const title = detail.standalone ? 'Original puzzle' : 'Source game'
  return (
    <>
      <LibraryButton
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
                {detail.date ? shortDate(detail.date) : 'Unknown date'} · {metadata.result || 'Unknown result'}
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
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all text-xs">{detail.raw}</pre>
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

const reminders = {
  T1: 'What did my opponent’s last move threaten?',
  T2: 'What checks, captures or threats could I play?',
  T3: 'After I move, what is my opponent’s strongest reply?',
}

export default function MistakePractice({
  singleLabel = 'Back to matches',
  view,
  busy,
  step,
  manage,
  sessionInfo,
  pause,
}: {
  singleLabel?: string
  sessionInfo: ReactNode
  pause: ReactNode
  manage: ReactNode
  view: PracticeView
  busy: boolean
  step: (step: string, uci?: string) => void
}) {
  const [demonstration, setDemonstration] = useState<Move | null>(null)
  const [pendingMove, setPendingMove] = useState<{
    revision: number
    move: Move
  } | null>(null)
  const [exploredMoves, setExploredMoves] = useState<Move[] | null>(null)
  const detail = view.outcome ? view.detail : undefined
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
  const line = exploredMoves ?? (initial ? [initial] : [])
  const current = line.length === 1 ? line[0] : undefined
  const accepted = current && detail?.answers.some((a) => a.points > 0 && a.uci === current.lan)
  const attempt = current && current.lan === attemptUci
  const solved = attempt && view.outcome === 'solved'
  const comparing = !!current && !accepted && !solved
  const pending = busy && pendingMove?.revision === view.revision ? pendingMove.move : null
  const incorrect = !view.outcome && Boolean(view.feedback)
  const review = view.review
  const baseFen = detail ? (line.at(-1)?.after ?? detail.fen) : (pending?.after ?? view.fen)
  const shown = demonstration?.before === baseFen ? demonstration : null
  const boardFen = shown?.after ?? baseFen
  const lastMove = shown?.lan ?? (detail ? line.at(-1)?.lan : pending?.lan ?? view.move?.uci)

  // Demonstrations never submit a practice move or change the recorded result.
  const analysis = useBoardAnalysis(boardFen, view.color, !!detail, {
    canUndo: !!lastMove,
    canReset: !!lastMove,
    undo: () => explore(shown ? line : line.slice(0, -1)),
    reset: () => explore([]),
  })
  const { complete, arrow, suggestion, evaluation } = analysis
  const canReply = !shown && analysis.turn !== view.color && !complete
  const reply = (attempt && comparing && !shown && legalUci(baseFen, review?.reply)) || suggestion
  const showMe = shown ? (
    <LibraryButton onClick={() => explore(line)}>Back to my move</LibraryButton>
  ) : canReply && detail ? (
    <LibraryButton
      primary={!!detail && comparing}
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
    if (detail) {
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

  const category = mistakeTypes[detail?.type as keyof typeof mistakeTypes]
  const context = [view.opponent && 'vs. ' + view.opponent, view.date && shortDate(view.date)]
    .filter(Boolean)
    .join(' · ')
  const hints = view.visibleHints.map((hint) => (
    <p key={hint.number} className="break-words text-sm">
      <strong>Hint {hint.number}</strong> · {hint.text}
    </p>
  ))
  const hintButton = view.nextHint !== null && (
    <LibraryButton disabled={busy} onClick={() => act('hint')}>
      Hint {view.nextHint}
    </LibraryButton>
  )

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
    if (incorrect)
      return (
        <>
          <h2>Not quite.</h2>
          <p>Take another look at the position.</p>
        </>
      )
    if (!view.outcome)
      return (
        <>
          <h2>Find the best move</h2>
          <p>{colors[view.color]} to move</p>
          {context && <p className="text-sm text-stone-500">{context}</p>}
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

  return (
    <MistakePositionBoard
      fen={boardFen}
      color={view.color}
      lastMove={arrow ? undefined : (lastMove ?? detail?.previousMove ?? view.previousMove)}
      arrows={arrow ? [{ startSquare: arrow.from, endSquare: arrow.to, color: '#1677df' }] : undefined}
      disabled={busy || !!(view.outcome && !detail) || incorrect || complete}
      showInput={false}
      onMove={play}
      renderLayout={(board) => (
        <section
          aria-label="Practice position"
          className="practice-session mx-auto grid items-center gap-4 md:grid-cols-[minmax(0,1.8fr)_minmax(19rem,1fr)] md:gap-6"
        >
          <div className="mx-auto w-full max-w-[min(42rem,78svh)] md:sticky md:top-4 md:self-start">{board}</div>
          <div className="min-w-0 rounded-2xl border border-stone-200 bg-surface text-stone-900">
            <div className="space-y-4 px-4 py-5 text-center md:py-8">
              <div role="status" className="space-y-2 break-words [&_h2]:text-2xl [&_h2]:font-bold">
                {status()}
                {detail && category && (
                  <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-sm font-semibold text-amber-900">
                    In your game · {category}
                  </span>
                )}
              </div>
              {!view.outcome && !incorrect && hints}
              <div className="flex flex-wrap items-center justify-center gap-2">
                {(comparing || shown) && showMe}
                {view.outcome ? (
                  <LibraryButton primary disabled={busy} onClick={() => act('next')}>
                    {view.single ? singleLabel : view.number < view.total ? 'Next position' : 'Finish'}
                  </LibraryButton>
                ) : (
                  <>
                    {incorrect ? (
                      <LibraryButton primary disabled={busy} onClick={() => act('retry')}>
                        Try again
                      </LibraryButton>
                    ) : (
                      hintButton
                    )}
                    <LibraryButton disabled={busy} onClick={() => act('reveal')}>
                      Show answer
                    </LibraryButton>
                  </>
                )}
              </div>
            </div>
            {view.single && !view.outcome && (
              <div className="pb-4 text-center">
                <button
                  type="button"
                  disabled={busy}
                  className="cursor-pointer text-sm font-semibold text-stone-600 underline underline-offset-4"
                  onClick={() => act('end')}
                >
                  {singleLabel}
                </button>
              </div>
            )}
            {detail && analysis.controls}
            {detail && (
              <div className="border-t border-stone-200 p-3 text-center text-sm">
                <SourceGame key={detail.id} detail={detail} />
              </div>
            )}
            <details className="border-t border-stone-200 p-4">
              <summary className="cursor-pointer text-sm font-semibold">
                {!view.single && (
                  <span className="float-right font-normal text-stone-500">
                    Position {view.number} of {view.total}
                  </span>
                )}
                Review
              </summary>
              <div className="mt-4 min-w-0 space-y-4 break-words text-sm">
                {sessionInfo && <div className="font-semibold">{sessionInfo}</div>}
                {incorrect && (
                  <>
                    {hints}
                    {hintButton}
                  </>
                )}
                {detail && review && !review.alternative && (
                  <div className="space-y-1">
                    <p>{review.message}</p>
                    {review.thinking && (
                      <strong>
                        {review.thinking} · {thinkingErrors[review.thinking]} · {reminders[review.thinking]}
                      </strong>
                    )}
                  </div>
                )}
                {detail && (
                  <div
                    className="flex flex-wrap gap-2 [&_button[aria-pressed=true]]:border-amber-800 [&_button[aria-pressed=true]]:bg-amber-50"
                    role="group"
                    aria-label="Compare moves"
                  >
                    {openingMove && openingMove.lan !== best?.lan && openingMove.lan !== playedUci && (
                      <LibraryButton
                        aria-pressed={!shown && !!attempt}
                        onClick={() => explore([openingMove])}
                      >
                        My move {openingMove.san}
                      </LibraryButton>
                    )}
                    {originalPlayed && originalPlayed.lan !== best?.lan && (
                      <LibraryButton
                        aria-pressed={!shown && current?.lan === playedUci}
                        onClick={() => explore([originalPlayed])}
                      >
                        Played {originalPlayed.san}
                      </LibraryButton>
                    )}
                    {best && (
                      <LibraryButton
                        aria-pressed={!shown && current?.lan === best.lan}
                        onClick={() => explore([best])}
                      >
                        {review?.alternative ? 'Saved' : 'Best'} {best.san}
                      </LibraryButton>
                    )}
                  </div>
                )}
                {!comparing && !shown && showMe}
                {detail && (
                  <details>
                    <summary className="cursor-pointer font-bold">Mistake details</summary>
                    <div className="mt-3">
                      <SolutionDetails detail={detail} />
                      {manage}
                    </div>
                  </details>
                )}
                {(!view.outcome || view.number < view.total) && (
                  <div className="flex flex-wrap gap-2">
                    {pause}
                    {!view.single && (
                      <LibraryButton onClick={() => act('end')} disabled={busy}>
                        End session
                      </LibraryButton>
                    )}
                  </div>
                )}
              </div>
            </details>
          </div>
        </section>
      )}
    />
  )
}

export function SessionSummary({
  summary,
  close,
  label = 'Back to library',
}: {
  summary: PracticeSummary
  close: () => void
  label?: string
}) {
  return (
    <section className={`${panel} space-y-3`}>
      <h2 className="text-xl font-bold">Practice summary</h2>
      <p>
        {summary.solved} of {summary.total} solved · {summary.firstTry} first-try successes · {summary.hints}{' '}
        {summary.hints === 1 ? 'hint' : 'hints'} used · {summary.reveals}{' '}
        {summary.reveals === 1 ? 'solution' : 'solutions'} revealed
      </p>
      <LibraryButton primary onClick={close}>
        {label}
      </LibraryButton>
    </section>
  )
}
