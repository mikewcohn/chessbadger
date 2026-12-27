import type { PracticeAttemptSummary } from './practiceClient'
import type { PuzzleCollection } from '../types/puzzleCollections'

export type ResumeCollection = Pick<PuzzleCollection, 'slug' | 'title'> & {
  sections: { slug: string; title: string; puzzles: { id: string; title: string }[] }[]
}

export type ResumeProgress = {
  latestAttempt: Pick<PracticeAttemptSummary, 'puzzleId' | 'checkedAt'> | null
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

export function findContinuePuzzle(
  collections: ResumeCollection[],
  progress: ResumeProgress,
  cachedAttempts: PracticeAttemptSummary[],
) {
  const solved = new Set(progress.solvedPuzzleIds)
  const puzzleIds = new Set(collections.flatMap(({ sections }) =>
    sections.flatMap(({ puzzles }) => puzzles.map(({ id }) => id)),
  ))
  let latest = progress.latestAttempt
  let latestTime = Date.parse(latest?.checkedAt ?? '') || 0
  for (const attempt of cachedAttempts) {
    if (!puzzleIds.has(attempt.puzzleId)) continue
    if (attempt.result === 'correct') solved.add(attempt.puzzleId)
    const time = Date.parse(attempt.checkedAt ?? '') || 0
    if (!latest || time >= latestTime) {
      latest = attempt
      latestTime = time
    }
  }
  if (!latest) return null

  for (const collection of collections) {
    const puzzles = collection.sections.flatMap((section) =>
      section.puzzles.map((puzzle) => ({ section, puzzle })),
    )
    const index = puzzles.findIndex(({ puzzle }) => puzzle.id === latest.puzzleId)
    if (index < 0) continue

    const next = puzzles.slice(index).find(({ puzzle }) => !solved.has(puzzle.id))
      ?? puzzles.slice(0, index).find(({ puzzle }) => !solved.has(puzzle.id))
    if (!next) return null

    return {
      href: `/puzzles/${collection.slug}/${next.section.slug}/puzzle/${next.puzzle.id}`,
      collectionTitle: collection.title,
      sectionTitle: next.section.title,
      puzzleTitle: next.puzzle.title,
    }
  }
  return null
}
