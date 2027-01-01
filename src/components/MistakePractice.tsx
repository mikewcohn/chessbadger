import { shortDate } from '../lib/reportDates'
import {CoachFlag} from "./Coaching"
import { useMemo, useState, type ReactNode } from 'react'
import { Chess, type Move } from 'chess.js'
import { colors, mistakeTypes, thinkingErrors, type Detail } from '../lib/mistakeLibrary'
import { legalUci } from '../lib/mistakePgn'
import type { PracticeMove, PracticeSummary, PracticeView } from '../lib/mistakeClient'
import { LibraryButton, panel } from './MistakeControls'
import PgnViewer from './PgnViewer'
import MistakePositionBoard from './MistakePositionBoard'
import MistakeReviewBoard from './MistakeReviewBoard'
import MistakePositionEvaluation from './MistakePositionEvaluation'

export function SolutionDetails({ detail, children }: { detail: Detail; children?: ReactNode }) {
  const best = detail.answers.find((answer) => answer.points > 0)
  return <div className="min-w-0 space-y-3">
    <div className="grid gap-2 text-sm sm:grid-cols-2">
      <p className={children && detail.played ? (detail.played === best?.uci ? 'text-emerald-700' : 'text-red-700') : undefined}>Played <strong>{detail.playedSan ?? 'Unknown'}</strong></p>
      <p className={children && best ? 'text-emerald-700' : undefined}>Best move <strong>{best?.san ?? 'Unknown'}</strong></p>
      {!children && <>
        <p>Mistake type <strong>{mistakeTypes[detail.type as keyof typeof mistakeTypes] ?? 'Unclassified'}</strong></p>
        <p>Thinking error <strong>{thinkingErrors[detail.thinking as keyof typeof thinkingErrors] ?? 'Unclassified'}</strong></p>
      </>}
    </div>
    {children ?? (detail.notes && <p className="whitespace-pre-wrap break-words">{detail.notes}</p>)}
    {detail.prompt && <p className="break-words">{detail.prompt}</p>}
    {detail.answers.length > 0 && <ul className="space-y-1 text-sm">
      {detail.answers.map((answer) => <li key={answer.uci} className="break-words">
        <strong>{answer.san}</strong> · {answer.points > 0 ? 'Accepted answer' : 'Rejected'}
        {answer.feedback && ` · ${answer.feedback}`}
        {answer.line.length > 1 && <span className="block text-stone-700">{answer.line.join(' ')}</span>}
      </li>)}
    </ul>}
  </div>
}

export function SourceGame({ detail }: { detail: Detail }) {
  const { metadata } = detail
  const [open, setOpen] = useState(false)
  return <details className="min-w-0 rounded-xl border border-stone-200 p-3" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-bold">{detail.standalone ? 'View original puzzle' : 'View source game'}</summary>
    {open && <SourceGameContents detail={detail} title={`${metadata.white || 'Unknown'} vs. ${metadata.black || 'Unknown'}`} />}
  </details>
}

function SourceGameContents({ detail, title }: { detail: Detail; title: string }) {
  const { metadata } = detail
  return <div className="mt-3 min-w-0 space-y-3">
    <p className="break-words">{title} · {detail.date ? shortDate(detail.date) : 'Unknown date'} · {metadata.result || 'Unknown result'}</p>
    {metadata.site && <p className="break-words text-sm text-stone-600">{metadata.site}</p>}
    <PgnViewer pgn={detail.raw} initialPly={detail.gameFocus} initialOrientation={detail.color === 'b' ? 'black' : 'white'} />
    <details><summary className="cursor-pointer text-sm font-bold">Source PGN</summary>
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all text-xs">{detail.raw}</pre>
    </details>
  </div>
}

export function MistakeAnalysis({ detail }: { detail: Detail }) {
  const best = detail.answers.find((answer) => answer.points > 0)
  return <section className="min-w-0 space-y-2" aria-label="Analyze position">
    <h3 className="text-base font-bold">Analyze position</h3>
    <MistakeReviewBoard fen={detail.fen} color={detail.color} previousMove={detail.previousMove} wide evaluate showMoveArrows
      played={legalUci(detail.fen, detail.played)} best={legalUci(detail.fen, best?.uci)} />
  </section>
}

const moveEntry = (move: Move): PracticeMove => ({
  uci: move.lan, san: move.san, color: move.color, moveNumber: Number(move.before.split(' ')[5]),
})

function PracticeMoveRows({ moves }: { moves: PracticeMove[] }) {
  const rows = new Map<number, Partial<Record<'w' | 'b', string>>>()
  for (const move of moves) {
    const row = rows.get(move.moveNumber) ?? {}
    row[move.color] = move.san
    rows.set(move.moveNumber, row)
  }

  return <table className="w-full table-fixed border-collapse text-left text-sm">
    <caption className="mb-2 text-left font-bold">Moves</caption>
    <thead className="bg-stone-100 text-stone-700">
      <tr>
        <th scope="col" className="w-12 px-2 py-2">No.</th>
        <th scope="col" className="px-3 py-2">White</th>
        <th scope="col" className="px-3 py-2">Black</th>
      </tr>
    </thead>
    <tbody>
      {[...rows].map(([number, row]) => <tr key={number} className="border-b border-stone-200">
        <th scope="row" className="px-2 py-2 font-normal text-stone-600">{number}</th>
        <td className="px-3 py-2 font-semibold">{row.w ?? '—'}</td>
        <td className="px-3 py-2 font-semibold">{row.b ?? '—'}</td>
      </tr>)}
    </tbody>
  </table>
}

const reminders = {
  T1: 'What did my opponent’s last move threaten?',
  T2: 'What checks, captures or threats could I play?',
  T3: 'After I move, what is my opponent’s strongest reply?',
}

export default function MistakePractice({ view, busy, step, request }: {
  request:import("../lib/mistakeClient").LibraryRequest
  view: PracticeView; busy: boolean; step: (step: string, uci?: string) => void
}) {
  const [showReply, setShowReply] = useState(false)
  const [pendingMove, setPendingMove] = useState<{ revision: number; move: Move } | null>(null)
  const [exploredMoves, setExploredMoves] = useState<Move[] | null>(null)
  const detail = view.outcome ? view.detail : undefined
  const originalFen = detail?.fen
  const attemptUci = view.move?.uci
  const playedUci = detail?.played
  const bestUci = detail?.answers.find((answer) => answer.points > 0)?.uci
  const openingMove = useMemo(() => originalFen ? legalUci(originalFen, attemptUci) : null, [originalFen, attemptUci])
  const originalPlayed = useMemo(() => originalFen ? legalUci(originalFen, playedUci) : null, [originalFen, playedUci])
  const best = useMemo(() => originalFen ? legalUci(originalFen, bestUci) : null, [originalFen, bestUci])
  const analysisMoves = exploredMoves ?? (openingMove ? [openingMove] : [])
  const pending = busy && pendingMove?.revision === view.revision ? pendingMove.move : null
  const incorrect = !view.outcome && Boolean(view.feedback)
  const review = view.review
  const reply = incorrect ? legalUci(view.fen, review?.reply) : null
  const shown = showReply && reply
  const boardFen = detail ? analysisMoves.at(-1)?.after ?? detail.fen : shown ? shown.after : pending?.after ?? view.fen
  const moves = detail ? analysisMoves.map(moveEntry) : pending ? [moveEntry(pending)] : view.move ? [view.move] : []
  if (shown) moves.push(moveEntry(shown))
  const analysisComplete = Boolean(detail && new Chess(boardFen).isGameOver())
  const play = (uci: string) => {
    const move = legalUci(boardFen, uci)
    if (!move) return
    if (detail) {
      setExploredMoves([...analysisMoves, move])
    } else {
      setPendingMove({ revision: view.revision, move })
      step('move', uci)
    }
  }
  const act = (action: string) => {
    setPendingMove(null)
    setShowReply(false)
    step(action)
  }

  return <section className={`${panel} space-y-4`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-bold">Position {view.number} of {view.total}</h2>
      <LibraryButton onClick={() => act('end')} disabled={busy}>End session</LibraryButton>
    </div>
    <div className="grid min-w-0 items-start gap-5 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <div className="min-w-0 max-w-[34rem] space-y-3">
        <MistakePositionBoard fen={boardFen} color={view.color}
          lastMove={moves.at(-1)?.uci ?? detail?.previousMove ?? view.previousMove}
          disabled={busy || Boolean(view.outcome && !detail) || Boolean(incorrect && view.move) || analysisComplete}
          showInput={!incorrect && !analysisComplete} onMove={play} />
        {detail && <MistakePositionEvaluation fen={boardFen} color={view.color} onBestReply={play} />}
      </div>
      <div className="min-w-0 space-y-4">
        <div role="status" className="space-y-1">
          {view.outcome === 'solved' && <p className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-2xl font-black text-emerald-950">{review?.alternative ? review.message : 'Correct!'}</p>}
          {review?.alternative && <p className="text-sm">Compare your move {openingMove?.san} with the saved move {best?.san} on the board.</p>}
          {view.outcome === 'revealed' && <p className="rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-xl font-bold">Solution revealed</p>}
          {incorrect && <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950">
            <p className="text-lg font-bold">{review?.message ?? 'That move misses the solution'}</p>
            {review?.thinking && <p className="mt-2 text-sm">
              <strong>{review.thinking} · {thinkingErrors[review.thinking]}</strong><br />
              {reminders[review.thinking]}
            </p>}
            {shown && <p className="mt-2 font-semibold">{colors[shown.color]} replies {shown.san}</p>}
          </div>}
          {pending && <p className="font-semibold">Checking {pending.san}…</p>}
          {!view.outcome && !incorrect && !pending && <>
            <p className="text-lg font-bold">{colors[view.color]} to move</p>
            <p className="text-sm">Find a good move from this position.</p>
          </>}
        </div>
        {!view.outcome && <>
          {view.visibleHints.map((hint) => <p key={hint.number} className="break-words rounded-lg bg-amber-50 p-3 text-sm"><strong>Hint {hint.number}</strong> · {hint.text}</p>)}
          <div className="flex flex-wrap gap-2">
            {reply && <LibraryButton disabled={busy} onClick={() => setShowReply(!showReply)}>
              {shown ? 'Back to my move' : 'Show me'}
            </LibraryButton>}
            {incorrect && <LibraryButton primary disabled={busy} onClick={() => act('retry')}>Retry</LibraryButton>}
            {view.nextHint !== null && <LibraryButton disabled={busy} onClick={() => act('hint')}>Hint {view.nextHint}</LibraryButton>}
            <LibraryButton disabled={busy} onClick={() => act('reveal')}>Show solution</LibraryButton>
          </div>
        </>}
        {moves.length > 0 && <PracticeMoveRows moves={moves} />}
        {view.outcome && <>
          {detail && <div className="space-y-2" aria-label="Analysis controls">
            <div className="flex flex-wrap gap-2">
              {review?.alternative && openingMove &&
                <LibraryButton onClick={() => setExploredMoves([openingMove])}>My move {openingMove.san}</LibraryButton>}
              {originalPlayed && originalPlayed.lan !== best?.lan && originalPlayed.lan !== (review?.alternative ? openingMove?.lan : undefined) &&
                <LibraryButton onClick={() => setExploredMoves([originalPlayed])}>Played {originalPlayed.san}</LibraryButton>}
              {best && <LibraryButton onClick={() => setExploredMoves([best])}>{review?.alternative ? 'Saved' : 'Best'} {best.san}</LibraryButton>}
            </div>
            <div className="flex flex-wrap gap-2">
              <LibraryButton disabled={!analysisMoves.length} onClick={() => setExploredMoves(analysisMoves.slice(0, -1))}>Undo</LibraryButton>
              <LibraryButton disabled={!analysisMoves.length} onClick={() => setExploredMoves([])}>Reset to original</LibraryButton>
            </div>
          </div>}
          <LibraryButton primary disabled={busy} onClick={() => act('next')}>{view.number < view.total ? 'Next position' : 'Finish'}</LibraryButton>
          {detail && <details className="min-w-0 rounded-lg border border-stone-200 p-3">
            <summary className="cursor-pointer font-bold">Mistake details</summary>
            <div className="mt-3"><SolutionDetails detail={detail} /></div>
          </details>}
        </>}
      </div>
    </div>
    {detail && <CoachFlag key={detail.id} id={detail.id} request={request}/>}
    {detail && <SourceGame detail={detail} />}
  </section>
}

export function SessionSummary({ summary, close, label = "Back to library" }: { summary: PracticeSummary; close: () => void; label?:string }) {
  return <section className={`${panel} space-y-3`}>
    <h2 className="text-xl font-bold">Practice summary</h2>
    <p>{summary.solved} of {summary.total} solved · {summary.firstTry} first-try successes · {summary.hints} {summary.hints === 1 ? 'hint' : 'hints'} used · {summary.reveals} {summary.reveals === 1 ? 'solution' : 'solutions'} revealed</p>
    <LibraryButton primary onClick={close}>{label}</LibraryButton>
  </section>
}
