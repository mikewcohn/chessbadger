import { useEffect, useMemo, useState, type ReactNode, type SyntheticEvent } from 'react'
import type { PuzzleCollection, PuzzleSection } from '../types/puzzleCollections'
import { getCachedPracticeAttempts, removeCachedPracticeAttemptsForPuzzles } from '../lib/practiceClient'
import {
  getPuzzleStatuses,
  summarizePuzzleStatuses,
  type PracticeAttempt,
  type PuzzleProgressStatus,
} from '../lib/puzzleProgress'
import { retryPuzzleHref, retrySearch, saveRetryQueue, type RetryStatus } from '../lib/retryQueue'
import PuzzleProgressBar from './PuzzleProgressBar'
import ResetAttempts from './ResetAttempts'
import StudentPuzzleResults from './StudentPuzzleResults'
import type { Puzzle } from '../types/puzzles'
import { getCachedPuzzleNotes, type PuzzleNotes } from '../lib/puzzleNotes'

type PuzzleSectionProgressProps = {
  collection: Pick<PuzzleCollection, 'slug'>
  section: PuzzleSection
}

const RANGE_SIZE = 100

const puzzleNumberLabel = (puzzle: Puzzle) => {
  if (puzzle.sourcePage && puzzle.pagePosition) return `${puzzle.sourcePage}.${puzzle.pagePosition}`
  return puzzle.title.replace(/^(?:Puzzle|Problem)\s+/, '').replace(/^Page (\d+), Puzzle (\d+)$/, '$1.$2')
}

const statusLabel: Record<PuzzleProgressStatus, string> = {
  clean: 'First try',
  retried: 'After retry',
  missed: 'Not solved',
  'not-attempted': 'Not attempted',
}

function StatusIcon({ status }: { status: PuzzleProgressStatus }) {
  if (status === 'not-attempted') return null
  const iconColor = status === 'missed' ? 'text-rose-800' : 'text-emerald-800'

  return (
    <span className={`grid size-6 place-items-center rounded-full bg-surface ${iconColor}`} aria-hidden="true">
      {status === 'clean' || status === 'retried' ? (
        <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current" strokeWidth="3">
          <path d="m5 12 4 4L19 6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current" strokeWidth="3">
          <path d="m7 7 10 10M17 7 7 17" strokeLinecap="round" />
        </svg>
      )}
    </span>
  )
}

function NoteIcon({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`size-3.5 fill-none stroke-current ${className}`} strokeWidth="2" aria-hidden="true">
      <path d="M15.5 5.5 18.5 8.5M4 20l3.75-.75L19 8a2.12 2.12 0 0 0-3-3L4.75 16.25 4 20Z" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function LegendItem({ status, children }: { status: PuzzleProgressStatus; children: ReactNode }) {
  const color = status === 'clean'
    ? 'bg-emerald-800 text-emerald-800'
    : status === 'retried'
      ? 'bg-emerald-100 text-emerald-800 ring-1 ring-emerald-300'
      : status === 'missed'
        ? 'bg-rose-800 text-rose-800'
        : 'bg-stone-300 text-stone-500'

  return (
    <span className="inline-flex items-center gap-2 text-sm font-bold text-stone-600">
      <span className={`grid size-7 place-items-center rounded-full ${color}`}>
        <StatusIcon status={status} />
      </span>
      {children}
    </span>
  )
}

export default function PuzzleSectionProgress({ collection, section }: PuzzleSectionProgressProps) {
  const [attempts, setAttempts] = useState<PracticeAttempt[]>([])
  const [notes, setNotes] = useState<PuzzleNotes>({})
  const [signedIn, setSignedIn] = useState<boolean | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [rangeStart, setRangeStart] = useState(0)
  const [jumpValue, setJumpValue] = useState('')
  const [jumpError, setJumpError] = useState('')
  const [includeUnsolved, setIncludeUnsolved] = useState(true)
  const [includeRetried, setIncludeRetried] = useState(true)

  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([
      fetch('/api/practice/attempts', { signal: controller.signal }),
      fetch('/api/practice/notes', { signal: controller.signal }),
      fetch('/api/players/me', { signal: controller.signal }),
    ])
      .then(async ([attemptsResponse, notesResponse, playerResponse]) => {
        const data = await attemptsResponse.json() as {
          attempts?: PracticeAttempt[]
          error?: string
        }
        const playerData = await playerResponse.json() as { player: { handle: string } | null }
        const notesData = await notesResponse.json() as { notes?: PuzzleNotes; error?: string }
        if (!attemptsResponse.ok || !data.attempts) throw new Error(data.error ?? 'Could not load puzzle progress.')
        if (!notesResponse.ok || !notesData.notes) throw new Error(notesData.error ?? 'Could not load puzzle notes.')
        setAttempts([...data.attempts, ...getCachedPracticeAttempts()])
        setNotes({ ...notesData.notes, ...getCachedPuzzleNotes() })
        setSignedIn(Boolean(playerData.player))
      })
      .catch((caught: unknown) => {
        if (caught instanceof DOMException && caught.name === 'AbortError') return
        setError(caught instanceof Error ? caught.message : 'Could not load puzzle progress.')
      })
      .finally(() => setLoading(false))

    return () => controller.abort()
  }, [])

  const statuses = useMemo(
    () => getPuzzleStatuses(section.puzzles, attempts),
    [attempts, section.puzzles],
  )
  const progress = summarizePuzzleStatuses(statuses)
  const showSavedProgress = signedIn !== false || attempts.length > 0
  const sectionPuzzleIds = useMemo(
    () => new Set(section.puzzles.map((puzzle) => puzzle.id)),
    [section.puzzles],
  )
  const sectionAttemptCount = attempts.filter((attempt) => sectionPuzzleIds.has(attempt.puzzleId)).length

  const resetSectionAttempts = () => {
    const puzzleIds = [...sectionPuzzleIds]
    setAttempts((currentAttempts) => currentAttempts.filter((attempt) => !sectionPuzzleIds.has(attempt.puzzleId)))
    removeCachedPracticeAttemptsForPuzzles(puzzleIds)
  }

  const puzzleHref = (index: number) => {
    const puzzle = section.puzzles[index]
    return `/puzzles/${collection.slug}/${section.slug}/puzzle/${puzzle.id}`
  }

  if (section.puzzles.length === 0) {
    return (
      <section className="rounded-2xl border border-stone-200 bg-surface p-8 text-center shadow-sm sm:p-12">
        <span className="text-xs font-bold uppercase tracking-[0.12em] text-stone-500">Coming soon</span>
        <h2 className="mt-4 text-3xl font-bold text-stone-950">No puzzles have been added here yet.</h2>
        <p className="mx-auto mt-3 max-w-xl text-stone-600">This section is ready for its workbook puzzles when they are added.</p>
        <a href={`/puzzles/${collection.slug}`} className="mt-7 inline-flex rounded-lg bg-amber-800 px-5 py-3 text-sm font-bold text-white hover:bg-amber-700">Back to all sections</a>
      </section>
    )
  }

  const rangeStarts = Array.from(
    { length: Math.ceil(section.puzzles.length / RANGE_SIZE) },
    (_, index) => index * RANGE_SIZE,
  )
  const rangeEnd = Math.min(rangeStart + RANGE_SIZE, section.puzzles.length)
  const visiblePuzzleIndices = Array.from({ length: rangeEnd - rangeStart }, (_, index) => rangeStart + index)
  const firstPuzzleNumber = section.puzzles[0] ? puzzleNumberLabel(section.puzzles[0]) : '1'
  const jumpPlaceholder = `e.g. ${firstPuzzleNumber}`
  const retryIndices = statuses.flatMap((status, index) => (
    (includeUnsolved && status === 'missed') || (includeRetried && status === 'retried') ? [index] : []
  ))
  const selectedRetryStatuses = [includeUnsolved ? 'missed' : null, includeRetried ? 'retried' : null]
    .filter((status): status is RetryStatus => status !== null)
  const retryEntries = retryIndices.map((index) => ({ puzzleId: section.puzzles[index].id, sectionSlug: section.slug }))
  const retryQuery = selectedRetryStatuses.length > 0 ? retrySearch(selectedRetryStatuses, 'section') : ''
  const retryHref = retryEntries.length > 0
    ? retryPuzzleHref(collection.slug, retryEntries[0], retryQuery)
    : null
  const hasAnyNotes = section.puzzles.some((puzzle) => Boolean(notes[puzzle.id]?.trim()))

  const beginRetry = () => saveRetryQueue({
    collectionSlug: collection.slug,
    scope: 'section',
    sectionSlug: section.slug,
    statuses: selectedRetryStatuses,
    entries: retryEntries,
  })

  const handleJump = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault()
    const requestedLabel = jumpValue.trim().replace(/^Puzzle\s+/i, '')
    if (!requestedLabel) {
      setJumpError(`Enter a puzzle number such as ${firstPuzzleNumber}.`)
      return
    }

    const bookIndex = section.puzzles.findIndex((puzzle) => puzzleNumberLabel(puzzle) === requestedLabel)
    const requestedIndex = Number(requestedLabel)
    const puzzleIndex = bookIndex >= 0
      ? bookIndex
      : Number.isInteger(requestedIndex) && requestedIndex >= 1 && requestedIndex <= section.puzzles.length
        ? requestedIndex - 1
        : -1

    if (puzzleIndex < 0) {
      setJumpError('That puzzle is not in this section.')
      return
    }

    window.location.assign(puzzleHref(puzzleIndex))
  }

  return (
    <section className="grid min-w-0 gap-6">
      <div className="overflow-hidden rounded-2xl border border-stone-200 bg-surface shadow-sm">
        <div className={`${showSavedProgress ? 'border-b border-stone-200' : ''} px-5 py-5 sm:px-7`}>
          <div className="min-h-7">
            {loading
              ? <span className="block h-5 w-48 animate-pulse rounded bg-stone-200"><span className="sr-only">Loading progress</span></span>
              : <h2 className="text-2xl font-bold tracking-[-0.02em] text-stone-950">{signedIn === false ? attempts.length > 0 ? 'This session’s progress' : 'See your saved progress' : 'Your section progress'}</h2>}
            {error ? <p className="mt-1 text-sm font-semibold text-rose-800">{error}</p> : null}
          </div>
          {signedIn === false ? (
            <p className="mt-2 text-sm leading-relaxed text-stone-600">
              {attempts.length > 0 ? 'These results are only saved in this browser session. ' : null}
              <a href="/players" className="font-bold text-amber-900 underline decoration-2 underline-offset-2 hover:text-amber-700">Sign in or claim a name</a>{' '}
              {attempts.length > 0 ? 'to keep them and see your full history.' : 'to see your puzzle history and continue where you left off.'}
            </p>
          ) : <p className="mt-1 text-sm text-stone-500">Progress shows both completion and outcome.</p>}
        </div>
        {showSavedProgress ? <div className="grid grid-cols-3 gap-4 px-5 py-5 sm:grid-cols-[minmax(260px,1.4fr)_repeat(3,minmax(90px,0.6fr))] sm:items-center sm:px-7">
          <div className="col-span-3 sm:col-span-1">
            <div className="flex items-baseline justify-between gap-3">
              <p className="font-bold text-stone-950">Overall completion</p>
              <p className="text-sm font-bold text-stone-700">{progress.total === 0 ? 0 : Math.round((progress.attempted / progress.total) * 100)}%</p>
            </div>
            <div className="mt-2"><PuzzleProgressBar progress={progress} /></div>
            <p className="mt-1.5 text-xs font-medium text-stone-500">{progress.attempted} of {progress.total} puzzles attempted</p>
          </div>
          {([
            [progress.clean, 'First try', 'text-emerald-800'],
            [progress.retried, 'After retry', 'text-emerald-700'],
            [progress.missed, 'Not solved', 'text-rose-800'],
          ] as const).map(([value, label, color]) => (
            <div key={label} className="border-l border-stone-200 pl-4">
              <p className={`text-2xl font-bold ${color}`}>{value}</p>
              <p className="text-sm text-stone-500">{label}</p>
            </div>
          ))}
        </div> : null}
        {signedIn && sectionAttemptCount > 0 ? (
          <div className="px-5 pb-5 sm:px-7">
            <ResetAttempts
              attemptCount={sectionAttemptCount}
              scopeLabel="section"
              request={{ scope: 'section', collectionSlug: collection.slug, sectionSlug: section.slug }}
              onReset={resetSectionAttempts}
            />
          </div>
        ) : null}
      </div>

      <div className="rounded-2xl border border-stone-200 bg-surface p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-xl font-bold tracking-[-0.015em] text-stone-950">
              Puzzles {puzzleNumberLabel(section.puzzles[rangeStart])}–{puzzleNumberLabel(section.puzzles[rangeEnd - 1])}
            </h2>
            {rangeStarts.length > 1 ? (
              <div className="mt-3 flex max-w-full gap-2 overflow-x-auto pb-1" aria-label="Browse puzzle ranges">
                {rangeStarts.map((start) => {
                  const end = Math.min(start + RANGE_SIZE, section.puzzles.length)
                  return (
                    <button key={start} type="button" onClick={() => setRangeStart(start)} aria-pressed={rangeStart === start} className={`shrink-0 cursor-pointer rounded-lg border px-3 py-2 text-sm font-semibold transition ${rangeStart === start ? 'border-amber-800 bg-amber-800 text-white' : 'border-stone-300 bg-surface text-stone-700 hover:border-stone-500'}`}>
                      {puzzleNumberLabel(section.puzzles[start])}–{puzzleNumberLabel(section.puzzles[end - 1])}
                    </button>
                  )
                })}
              </div>
            ) : null}
          </div>
          <form onSubmit={handleJump} className="w-full sm:w-56">
            <label htmlFor="puzzle-jump" className="mb-2 block text-sm font-bold text-amber-900">Go to problem</label>
            <div className="flex gap-2">
              <input id="puzzle-jump" inputMode="decimal" value={jumpValue} onChange={(event) => { setJumpValue(event.target.value); setJumpError('') }} placeholder={jumpPlaceholder} className="min-w-0 flex-1 rounded-lg border border-stone-300 px-3 py-2 text-sm text-stone-900 outline-none placeholder:text-stone-400 focus:border-amber-700 focus:ring-2 focus:ring-amber-200" />
              <button type="submit" className="cursor-pointer rounded-lg bg-amber-800 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700">Go</button>
            </div>
            {jumpError ? <p className="mt-1 text-xs font-semibold text-rose-800" role="alert">{jumpError}</p> : null}
          </form>
        </div>
        {progress.missed + progress.retried > 0 ? (
          <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:flex sm:items-center sm:justify-between sm:gap-5">
            <div>
              <h3 className="font-bold text-amber-950">Retry puzzles</h3>
              <p className="mt-1 text-sm text-amber-900">Clear the red puzzles, then turn every result dark green.</p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:gap-x-5">
                <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-stone-800">
                  <input type="checkbox" checked={includeUnsolved} onChange={(event) => setIncludeUnsolved(event.currentTarget.checked)} className="size-4 cursor-pointer accent-amber-800" />
                  Unsolved or skipped ({progress.missed})
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-stone-800">
                  <input type="checkbox" checked={includeRetried} onChange={(event) => setIncludeRetried(event.currentTarget.checked)} className="size-4 cursor-pointer accent-amber-800" />
                  Solved after multiple attempts ({progress.retried})
                </label>
              </div>
            </div>
            {retryHref ? (
              <a href={retryHref} onClick={beginRetry} className="mt-4 inline-flex w-full justify-center rounded-lg bg-amber-800 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-amber-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-800 sm:mt-0 sm:w-auto sm:shrink-0">
                Retry {retryIndices.length} {retryIndices.length === 1 ? 'puzzle' : 'puzzles'}
              </a>
            ) : (
              <button type="button" disabled className="mt-4 w-full cursor-not-allowed rounded-lg bg-stone-300 px-5 py-2.5 text-sm font-bold text-stone-600 sm:mt-0 sm:w-auto sm:shrink-0">
                Select puzzles
              </button>
            )}
          </div>
        ) : null}
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-8 lg:grid-cols-12">
          {visiblePuzzleIndices.map((index) => {
          const puzzle = section.puzzles[index]
          const status = showSavedProgress ? statuses[index] : 'not-attempted'
          const hasNote = Boolean(notes[puzzle.id]?.trim())
          const style = status === 'clean'
            ? 'border-emerald-800 bg-emerald-800 text-white hover:bg-emerald-700'
            : status === 'retried'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-950 hover:bg-emerald-100'
              : status === 'missed'
                ? 'border-rose-800 bg-rose-800 text-white hover:bg-rose-700'
                : 'border-stone-300 bg-stone-100 text-stone-700 hover:border-stone-500 hover:bg-surface'

          return (
            <a key={puzzle.id} href={puzzleHref(index)} className={`relative grid min-h-11 place-items-center rounded-lg border px-2 py-2 text-center transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-800 ${style}`} aria-label={`${showSavedProgress ? `${puzzle.title}: ${statusLabel[status]}` : puzzle.title}${hasNote ? ', has note' : ''}`}>
              <span className="flex items-center justify-center gap-1.5">
                <strong className="text-sm font-bold">{puzzleNumberLabel(puzzle)}</strong>
                <StatusIcon status={status} />
              </span>
              {hasNote ? (
                <span className={`absolute right-1.5 top-1.5 ${status === 'clean' || status === 'missed' ? 'text-white/90' : 'text-amber-800'}`} title="Has note">
                  <NoteIcon />
                </span>
              ) : null}
            </a>
          )
          })}
        </div>

        {showSavedProgress || hasAnyNotes ? <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-stone-200 pt-4">
          {showSavedProgress ? (
            <>
              <LegendItem status="clean">First try</LegendItem>
              <LegendItem status="retried">After retry</LegendItem>
              <LegendItem status="missed">Not solved</LegendItem>
              <LegendItem status="not-attempted">Not attempted</LegendItem>
            </>
          ) : null}
          <span className="inline-flex items-center gap-2 text-sm font-bold text-stone-600">
            <span className="grid size-7 place-items-center rounded-full bg-amber-50 text-amber-800 ring-1 ring-amber-200">
              <NoteIcon />
            </span>
            Has note
          </span>
        </div> : null}
      </div>

      {showSavedProgress ? <StudentPuzzleResults
        collectionSlug={collection.slug}
        sectionSlug={section.slug}
        puzzles={section.puzzles}
        attempts={attempts}
        notes={notes}
      /> : null}
    </section>
  )
}
