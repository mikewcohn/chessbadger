import { loadResumeCatalog } from './continuePracticing'
import { getCachedPracticeAttempts } from './practiceClient'
import {
  collectionPracticeDates,
  readCatalogSort,
  type AccountCatalogPreferences,
  type CatalogPreferenceChange,
  type CatalogPreferences,
} from './puzzleCatalogPreferences'

export const sortKey = 'chessbadger.puzzle-catalog.sort'
export const favoritesKey = 'chessbadger.puzzle-catalog.favorites'
export const favoritesOnlyKey = 'chessbadger.puzzle-catalog.favorites-only'
export const inProgressOnlyKey = 'chessbadger.puzzle-catalog.in-progress-only'
export const completedOnlyKey = 'chessbadger.puzzle-catalog.completed-only'
export const notStartedOnlyKey = 'chessbadger.puzzle-catalog.not-started-only'
export const preferencesUrl = '/api/players/catalog-preferences'

export async function loadCollectionPracticeDates(signal?: AbortSignal) {
  const attempts = getCachedPracticeAttempts()
  const [saved, catalog] = await Promise.all([
    fetch('/api/practice/collections', { signal })
      .then((response) => response.ok ? response.json() as Promise<{ lastPracticed: Record<string, string> }> : null)
      .catch(() => null),
    attempts.length ? loadResumeCatalog() : undefined,
  ])
  return collectionPracticeDates(saved?.lastPracticed ?? {}, catalog ?? [], attempts)
}

const readPreference = (key: string) => {
  try { return localStorage.getItem(key) } catch { return null }
}

export const savePreference = (key: string, value: string) => {
  try { localStorage.setItem(key, value) } catch { /* Keep the current page usable without storage. */ }
}

export const guestPreferences = (): CatalogPreferences => {
  const sort = readCatalogSort(readPreference(sortKey))
  const favoritesOnly = readPreference(favoritesOnlyKey) === 'true'
  const inProgressOnly = readPreference(inProgressOnlyKey) === 'true'
  const completedOnly = !inProgressOnly && readPreference(completedOnlyKey) === 'true'
  const notStartedOnly = !inProgressOnly && !completedOnly && readPreference(notStartedOnlyKey) === 'true'
  try {
    const value: unknown = JSON.parse(readPreference(favoritesKey) ?? '[]')
    const favorites = Array.isArray(value) ? value.filter((slug): slug is string => typeof slug === 'string') : []
    return { sort, favorites: [...new Set(favorites)], favoritesOnly, inProgressOnly, completedOnly, notStartedOnly }
  } catch {
    return { sort, favorites: [], favoritesOnly, inProgressOnly, completedOnly, notStartedOnly }
  }
}

export const writePreferences = (
  account: string,
  change: CatalogPreferenceChange | ({ kind: 'initialize' } & CatalogPreferences),
) => fetch(preferencesUrl, {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ account, ...change }),
  keepalive: true,
})

export const initializePreferences = async (account: string, visibleSlugs: string[]) => {
  const guest = guestPreferences()
  const response = await writePreferences(account, {
    kind: 'initialize',
    sort: guest.sort,
    favorites: visibleSlugs.filter((slug) => guest.favorites.includes(slug)),
    favoritesOnly: guest.favoritesOnly,
    inProgressOnly: guest.inProgressOnly,
    completedOnly: guest.completedOnly,
    notStartedOnly: guest.notStartedOnly,
  })
  if (!response.ok) throw new Error('Could not initialize preferences.')
  return response.json() as Promise<AccountCatalogPreferences>
}
