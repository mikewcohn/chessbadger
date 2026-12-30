import { useState } from 'react'
import { colors, mistakeTypes, thinkingErrors, type Detail } from '../lib/mistakeLibrary'
import { legalUci } from '../lib/mistakePgn'
import type { PracticeSummary, PracticeView } from '../lib/mistakeClient'
import { LibraryButton, panel } from './MistakeControls'
import PgnViewer from './PgnViewer'
import MistakePositionBoard from './MistakePositionBoard'
import MistakeReviewBoard from './MistakeReviewBoard'

export function SolutionDetails({ detail }: { detail: Detail }) {
  const best = detail.answers.find((answer) => answer.points > 0)
  return <div className="min-w-0 space-y-3">
    <div className="grid gap-2 text-sm sm:grid-cols-2">
      <p>Played <strong>{detail.playedSan ?? 'Unknown'}</strong></p>
      <p>Best move <strong>{best?.san ?? 'Unknown'}</strong></p>
      <p>Mistake type <strong>{mistakeTypes[detail.type as keyof typeof mistakeTypes] ?? 'Unclassified'}</strong></p>
      <p>Thinking error <strong>{thinkingErrors[detail.thinking as keyof typeof thinkingErrors] ?? 'Unclassified'}</strong></p>
    </div>
    {detail.prompt && <p className="break-words">{detail.prompt}</p>}
    {detail.answers.length > 0 && <ul className="space-y-1 text-sm">
      {detail.answers.map((answer) => <li key={answer.uci} className="break-words">
        <strong>{answer.san}</strong> · {answer.points > 0 ? 'Credited' : 'Rejected'}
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
    <p className="break-words">{title} · {detail.date ?? 'Unknown date'} · {metadata.result || 'Unknown result'}</p>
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
    <MistakeReviewBoard fen={detail.fen} color={detail.color} wide evaluate
      played={legalUci(detail.fen, detail.played)} best={legalUci(detail.fen, best?.uci)} />
  </section>
}

export default function MistakePractice({ view, busy, step }: {
  view: PracticeView; busy: boolean; step: (step: string, uci?: string) => void
}) {
  return <section className={`${panel} space-y-4`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-bold">Position {view.number} of {view.total}</h2>
      <LibraryButton onClick={() => step('end')} disabled={busy}>End session</LibraryButton>
    </div>
    <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      {view.outcome && view.detail
        ? <MistakeAnalysis key={view.detail.id} detail={view.detail} />
        : <MistakePositionBoard key={view.number} fen={view.fen} color={view.color}
          disabled={Boolean(view.outcome) || busy} showInput={!view.outcome} onMove={(uci) => step('move', uci)} />}
      <div className="min-w-0 space-y-3">
        {!view.outcome && <>
          <p className="font-bold">{colors[view.color]} to move</p>
          <p>Find a good move from this position.</p>
        </>}
        {view.visibleHints.map((hint) => <p key={hint.number} className="break-words rounded-lg bg-amber-50 p-3"><strong>Hint {hint.number}</strong> · {hint.text}</p>)}
        <div role="status" aria-live="polite">
          {view.outcome === 'solved' && <p className="font-bold text-emerald-800">Correct.</p>}
          {view.outcome === 'revealed' && <p className="font-bold">Solution revealed.</p>}
          {view.outcome !== 'revealed' && view.feedback && <p className="break-words">{view.feedback}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {!view.outcome && view.nextHint !== null && <LibraryButton disabled={busy} onClick={() => step('hint')}>Hint {view.nextHint}</LibraryButton>}
          {!view.outcome && view.feedback && <LibraryButton disabled={busy} onClick={() => step('retry')}>Retry</LibraryButton>}
          {!view.outcome && <LibraryButton disabled={busy} onClick={() => step('reveal')}>Show solution</LibraryButton>}
          {view.outcome && <LibraryButton primary disabled={busy} onClick={() => step('next')}>{view.number < view.total ? 'Next' : 'Finish'}</LibraryButton>}
        </div>
        {view.detail && <SolutionDetails detail={view.detail} />}
      </div>
    </div>
    {view.detail && <SourceGame detail={view.detail} />}
  </section>
}

export function SessionSummary({ summary, close }: { summary: PracticeSummary; close: () => void }) {
  return <section className={`${panel} space-y-3`}>
    <h2 className="text-xl font-bold">Practice summary</h2>
    <p>{summary.solved} of {summary.total} solved · {summary.firstTry} first-try successes · {summary.hints} {summary.hints === 1 ? 'hint' : 'hints'} used · {summary.reveals} {summary.reveals === 1 ? 'solution' : 'solutions'} revealed</p>
    <LibraryButton primary onClick={close}>Back to library</LibraryButton>
  </section>
}
