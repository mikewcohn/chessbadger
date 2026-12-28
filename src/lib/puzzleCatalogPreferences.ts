import type { ResumeCollection } from './continuePracticing'
import type { PracticeAttemptSummary } from './practiceClient'

export type CatalogSort = 'title' | 'last-practiced' | 'newest'

export type CatalogPreferences = {
  sort: CatalogSort
  favorites: string[]
  favoritesOnly: boolean
  inProgressOnly: boolean
  completedOnly: boolean
  notStartedOnly: boolean
}

export type AccountCatalogPreferences = { account: string | null; preferences: CatalogPreferences | null }

export type CatalogFilterChange = { kind: 'filter' } &
  Partial<Pick<CatalogPreferences, 'favoritesOnly' | 'inProgressOnly' | 'completedOnly' | 'notStartedOnly'>> &
  ({ favoritesOnly: boolean } | { inProgressOnly: boolean } | { completedOnly: boolean } | { notStartedOnly: boolean })

export type CatalogPreferenceChange =
  | { kind: 'sort'; sort: CatalogSort }
  | { kind: 'favorite'; slug: string; favorite: boolean }
  | CatalogFilterChange

export const isCatalogSort = (value: unknown): value is CatalogSort =>
  value === 'title' || value === 'last-practiced' || value === 'newest'

export function readCatalogSort(value: string | null): CatalogSort {
  return isCatalogSort(value) ? value : 'title'
}

export function collectionPracticeDates(
  saved: Record<string, string>,
  catalog: ResumeCollection[],
  attempts: PracticeAttemptSummary[],
) {
  const dates = new Map(Object.entries(saved).map(([slug, date]) => [slug, Date.parse(date) || 0]))
  const puzzleCollections = new Map(catalog.flatMap(({ slug, sections }) =>
    sections.flatMap(({ puzzles }) => puzzles.map(({ id }) => [id, slug] as const)),
  ))
  for (const { puzzleId, checkedAt } of attempts) {
    const slug = puzzleCollections.get(puzzleId)
    const date = Date.parse(checkedAt ?? '') || 0
    if (slug && date > (dates.get(slug) ?? 0)) dates.set(slug, date)
  }
  return dates
}

export function orderCatalog<T extends { slug: string; addedAt: number }>(
  alphabetical: T[],
  sort: CatalogSort,
  lastPracticed: ReadonlyMap<string, number>,
) {
  if (sort === 'title') return alphabetical
  if (sort === 'newest') return [...alphabetical].sort((first, second) => second.addedAt - first.addedAt)
  return [...alphabetical].sort((first, second) =>
    (lastPracticed.get(second.slug) ?? 0) - (lastPracticed.get(first.slug) ?? 0),
  )
}
