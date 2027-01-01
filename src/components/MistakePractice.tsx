import { shortDate } from '../lib/reportDates'
import { CoachFlag } from './Coaching'
import { useMemo, useState, type ReactNode } from 'react'
import { Chess, type Move } from 'chess.js'
import { colors, mistakeTypes, thinkingErrors, type Detail } from '../lib/mistakeLibrary'
import { legalUci } from '../lib/mistakePgn'
import type { PracticeMove, PracticeSummary, PracticeView } from '../lib/mistakeClient'
import { LibraryButton, panel } from './MistakeControls'
import PgnViewer from './PgnViewer'
import MistakePositionBoard from './MistakePositionBoard'
import MistakeReviewBoard from './MistakeReviewBoard'
import { EvaluationScore, usePositionEvaluation } from './MistakePositionEvaluation'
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
  const [open, setOpen] = useState(false)
  return (
    <details
      className="min-w-0 rounded-xl border border-stone-200 p-3"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer font-bold">
        {detail.standalone ? 'View original puzzle' : 'View source game'}
      </summary>
      {open && (
        <SourceGameContents
          detail={detail}
          title={`${metadata.white || 'Unknown'} vs. ${metadata.black || 'Unknown'}`}
        />
      )}
    </details>
  )
}

function SourceGameContents({ detail, title }: { detail: Detail; title: string }) {
  const { metadata } = detail
  return (
    <div className="mt-3 min-w-0 space-y-3">
      <p className="break-words">
        {title} · {detail.date ? shortDate(detail.date) : 'Unknown date'} ·{' '}
        {metadata.result || 'Unknown result'}
      </p>
      {metadata.site && <p className="break-words text-sm text-stone-600">{metadata.site}</p>}
      <PgnViewer
        pgn={detail.raw}
        initialPly={detail.gameFocus}
        initialOrientation={detail.color === 'b' ? 'black' : 'white'}
      />
      <details>
        <summary className="cursor-pointer text-sm font-bold">Source PGN</summary>
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all text-xs">{detail.raw}</pre>
      </details>
    </div>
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

const moveEntry = (move: Move): PracticeMove => ({
  uci: move.lan,
  san: move.san,
  color: move.color,
  moveNumber: Number(move.before.split(' ')[5]),
})

function PracticeMoveRows({ moves }: { moves: PracticeMove[] }) {
  const rows = new Map<number, Partial<Record<'w' | 'b', string>>>()
  for (const move of moves) {
    const row = rows.get(move.moveNumber) ?? {}
    row[move.color] = move.san
    rows.set(move.moveNumber, row)
  }

  return (
    <table className="w-full table-fixed border-collapse text-left text-sm">
      <caption className="mb-2 text-left font-bold">Moves</caption>
      <thead className="bg-stone-100 text-stone-700">
        <tr>
          <th scope="col" className="w-12 px-2 py-2">
            No.
          </th>
          <th scope="col" className="px-3 py-2">
            White
          </th>
          <th scope="col" className="px-3 py-2">
            Black
          </th>
        </tr>
      </thead>
      <tbody>
        {[...rows].map(([number, row]) => (
          <tr key={number} className="border-b border-stone-200">
            <th scope="row" className="px-2 py-2 font-normal text-stone-600">
              {number}
            </th>
            <td className="px-3 py-2 font-semibold">{row.w ?? '—'}</td>
            <td className="px-3 py-2 font-semibold">{row.b ?? '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const reminders = {
  T1: 'What did my opponent’s last move threaten?',
  T2: 'What checks, captures or threats could I play?',
  T3: 'After I move, what is my opponent’s strongest reply?',
}

export default function MistakePractice({
  view,
  busy,
  step,
  request,
  manage,
  sessionInfo,
  pause,
}: {
  sessionInfo: ReactNode
  pause: ReactNode
  manage: ReactNode
  request: import('../lib/mistakeClient').LibraryRequest
  view: PracticeView
  busy: boolean
  step: (step: string, uci?: string) => void
}) {
  const [demonstration, setDemonstration] = useState<Move | null>(null)
  const [showBest, setShowBest] = useState(false)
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
  const moves = detail ? line.map(moveEntry) : pending ? [moveEntry(pending)] : view.move ? [view.move] : []
  if (shown) moves.push(moveEntry(shown))

  // Demonstrations never submit a practice move or change the recorded result.
  const game = useMemo(() => new Chess(boardFen), [boardFen])
  const complete = game.isGameOver()
  const canReply = !shown && game.turn() !== view.color && !complete
  const evaluation = usePositionEvaluation(boardFen, view.color, !!detail)
  const suggestion = legalUci(boardFen, evaluation.bestMove)
  const arrow = showBest && suggestion
  const reply = (attempt && comparing && !shown && legalUci(baseFen, review?.reply)) || suggestion
  const showMe = shown ? (
    <LibraryButton onClick={() => explore(line)}>Back to my move</LibraryButton>
  ) : canReply && detail ? (
    <LibraryButton
      primary={!!detail && comparing}
      disabled={!reply || busy}
      onClick={() => {
        setShowBest(false)
        setDemonstration(reply)
      }}
    >
      {evaluation.score === 'Unavailable' && !reply ? 'Reply unavailable' : 'Show me'}
    </LibraryButton>
  ) : null
  const explore = (moves: Move[]) => {
    setDemonstration(null)
    setShowBest(false)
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
      lastMove={arrow ? undefined : (moves.at(-1)?.uci ?? detail?.previousMove ?? view.previousMove)}
      arrows={arrow ? [{ startSquare: arrow.from, endSquare: arrow.to, color: '#1677df' }] : undefined}
      disabled={busy || !!(view.outcome && !detail) || incorrect || complete}
      showInput={!incorrect && !complete}
      onMove={play}
      renderLayout={(board, input) => (
        <section
          aria-label="Practice position"
          className="practice-session mx-auto grid items-center gap-4 md:grid-cols-[minmax(0,1.8fr)_minmax(19rem,1fr)] md:gap-6"
        >
          <div className="mx-auto w-full max-w-[min(42rem,78svh)] md:sticky md:top-4">{board}</div>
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
                    {view.single ? 'Back to matches' : view.number < view.total ? 'Next position' : 'Finish'}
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
                  Back to matches
                </button>
              </div>
            )}
            {detail && (
              <div className="space-y-3 border-t border-stone-200 p-4 text-center">
                <p className="text-sm font-semibold" aria-live="polite">
                  {complete
                    ? 'Game over'
                    : arrow
                      ? colors[game.turn()] + ' · ' + arrow.san
                      : 'Play either side · ' + colors[game.turn()] + ' to move'}
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  {!complete && (
                    <LibraryButton
                      disabled={!suggestion}
                      aria-pressed={!!arrow}
                      onClick={() => setShowBest(!showBest)}
                    >
                      {arrow ? 'Hide arrow' : 'Show best move'}
                    </LibraryButton>
                  )}
                  <LibraryButton
                    disabled={!moves.length}
                    onClick={() => explore(shown ? line : line.slice(0, -1))}
                  >
                    Undo
                  </LibraryButton>
                  <LibraryButton disabled={!moves.length} onClick={() => explore([])}>
                    Reset
                  </LibraryButton>
                </div>
                <EvaluationScore score={evaluation.score} color={view.color} />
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
                {input}
                {moves.length > 0 && <PracticeMoveRows moves={moves} />}

                {detail && (
                  <>
                    <details>
                      <summary className="cursor-pointer font-bold">Mistake details</summary>
                      <div className="mt-3">
                        <SolutionDetails detail={detail} />
                        {manage}
                      </div>
                    </details>
                    <CoachFlag key={detail.id} id={detail.id} request={request} />
                    <SourceGame detail={detail} />
                  </>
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
