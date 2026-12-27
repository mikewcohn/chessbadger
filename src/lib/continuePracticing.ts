import type { PracticeAttemptSummary } from './practiceClient'
import type { PuzzleCollection } from '../types/puzzleCollections'

export type ResumeCollection = Pick<PuzzleCollection, 'slug' | 'title'> & {
  sections: { slug: string; title: string; puzzles: { id: string; title: string }[] }[]
}

type ResumeAttempt = Pick<PracticeAttemptSummary, 'puzzleId' | 'checkedAt'>

export type ResumeProgress = {
  latestAttempt: ResumeAttempt | null
  latestAttemptsByCollection?: Record<string, ResumeAttempt>
  solvedPuzzleIds: string[]
}

let resumeCatalogRequest: Promise<ResumeCollection[] | undefined> | undefined

export function loadResumeCatalog() {
  resumeCatalogRequest ??= fetch('/puzzles/resume-catalog.json')
    .then((response) => {
      if (!response.ok) throw new Error('Could not load puzzle catalog.')
      return response.json() as Promise<ResumeCollection[]>
    })
    .catch(() => {
      resumeCatalogRequest = undefined
      return undefined
    })
  return resumeCatalogRequest
}

type ResumePuzzle = {
  href: string
  collectionTitle: string
  sectionTitle: string
  puzzleTitle: string
}

export type CollectionPracticeProgress = {
  solved: number
  total: number
  next: ResumePuzzle | null
}

const attemptTime = (attempt: ResumeAttempt) => Date.parse(attempt.checkedAt ?? '') || 0

export function summarizePractice(
  collections: ResumeCollection[],
  progress: ResumeProgress,
  cachedAttempts: PracticeAttemptSummary[],
) {
  const solved = new Set(progress.solvedPuzzleIds)
  const catalog = collections.map(({ slug, title, sections }) => ({
    slug, title, puzzles: sections.flatMap((section) => section.puzzles.map((puzzle) => ({ section, puzzle }))),
  }))
  const collectionByPuzzle = new Map(catalog.flatMap(({ slug, puzzles }) =>
    puzzles.map(({ puzzle }) => [puzzle.id, slug] as const),
  ))
  const latestByCollection = new Map(Object.entries(progress.latestAttemptsByCollection ?? {}))
  let latest = progress.latestAttempt
  if (latest) {
    const slug = collectionByPuzzle.get(latest.puzzleId)
    if (slug && !latestByCollection.has(slug)) latestByCollection.set(slug, latest)
  }
  for (const attempt of cachedAttempts) {
    const slug = collectionByPuzzle.get(attempt.puzzleId)
    if (!slug) continue
    if (attempt.result === 'correct') solved.add(attempt.puzzleId)
    if (!latest || attemptTime(attempt) >= attemptTime(latest)) latest = attempt
    const previous = latestByCollection.get(slug)
    if (!previous || attemptTime(attempt) >= attemptTime(previous)) latestByCollection.set(slug, attempt)
  }

  const summaries = new Map<string, CollectionPracticeProgress>()
  for (const { slug, title, puzzles } of catalog) {
    const attempt = latestByCollection.get(slug)
    const index = attempt ? puzzles.findIndex(({ puzzle }) => puzzle.id === attempt.puzzleId) : -1
    if (index < 0) continue

    const next = puzzles.slice(index).find(({ puzzle }) => !solved.has(puzzle.id))
      ?? puzzles.slice(0, index).find(({ puzzle }) => !solved.has(puzzle.id))
    summaries.set(slug, {
      solved: puzzles.filter(({ puzzle }) => solved.has(puzzle.id)).length,
      total: puzzles.length,
      next: next ? {
        href: `/puzzles/${slug}/${next.section.slug}/puzzle/${next.puzzle.id}`,
        collectionTitle: title,
        sectionTitle: next.section.title,
        puzzleTitle: next.puzzle.title,
      } : null,
    })
  }
  const latestCollection = latest ? collectionByPuzzle.get(latest.puzzleId) : undefined
  return { summaries, next: latestCollection ? summaries.get(latestCollection)?.next ?? null : null }
}
