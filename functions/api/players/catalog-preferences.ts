import { json, readJson, type FunctionContext, type PracticeEnv } from '../../lib/practice.ts'
import { currentPlayer } from '../../lib/players.ts'
import { isCatalogSort, type CatalogSort } from '../../../src/lib/puzzleCatalogPreferences.ts'

type PreferenceRow = {
  sort_mode: CatalogSort
  favorites_json: string
  favorites_only: number
  in_progress_only: number
  completed_only: number
  not_started_only: number
}

type PreferenceBody = {
  account?: unknown
  kind?: unknown
  sort?: unknown
  favorites?: unknown
  slug?: unknown
  favorite?: unknown
  favoritesOnly?: unknown
  inProgressOnly?: unknown
  completedOnly?: unknown
  notStartedOnly?: unknown
}

const loadPreferences = async (env: PracticeEnv, playerId: string) => {
  const row = await env.DB.prepare(`
    SELECT sort_mode, favorites_json, favorites_only, in_progress_only, completed_only, not_started_only
    FROM player_catalog_preferences
    WHERE player_id = ?
  `).bind(playerId).first<PreferenceRow>()
  return row ? {
    sort: row.sort_mode,
    favorites: JSON.parse(row.favorites_json) as string[],
    favoritesOnly: row.favorites_only === 1,
    inProgressOnly: row.in_progress_only === 1,
    completedOnly: row.completed_only === 1,
    notStartedOnly: row.not_started_only === 1,
  } : null
}

const isCollectionSlug = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 100

export const onRequestGet = async ({ request, env }: FunctionContext) => {
  const player = await currentPlayer(env, request)
  if (!player) return json({ account: null, preferences: null })
  return json({ account: player.slug, preferences: await loadPreferences(env, player.id) })
}

export const onRequestPut = async ({ request, env }: FunctionContext) => {
  const player = await currentPlayer(env, request)
  if (!player) return json({ error: 'Sign in to sync catalog preferences.' }, 401)

  const body = await readJson<PreferenceBody>(request)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'Invalid catalog preferences.' }, 400)
  }
  if (body.account !== player.slug) return json({ error: 'The signed-in player changed.' }, 409)

  const progressFilters = [body.inProgressOnly, body.completedOnly, body.notStartedOnly]
  const filters = [body.favoritesOnly, ...progressFilters]
  const validFilters = filters.every((value) => value === undefined || typeof value === 'boolean') &&
    progressFilters.filter((value) => value === true).length <= 1

  if (body.kind === 'initialize' && isCatalogSort(body.sort) &&
      validFilters &&
      Array.isArray(body.favorites) && body.favorites.length <= 500 && body.favorites.every(isCollectionSlug)) {
    await env.DB.prepare(`
      INSERT INTO player_catalog_preferences (
        player_id, sort_mode, favorites_json, favorites_only, in_progress_only, completed_only, not_started_only
      )
      VALUES (?, ?, (
        SELECT json_group_array(slug)
        FROM puzzle_collections
        WHERE slug IN (SELECT value FROM json_each(?))
      ), ?, ?, ?, ?)
      ON CONFLICT (player_id) DO NOTHING
    `).bind(player.id, body.sort, JSON.stringify(body.favorites), ...filters.map((value) => Number(value === true))).run()
  } else if (body.kind === 'sort' && isCatalogSort(body.sort)) {
    await env.DB.prepare(`
      INSERT INTO player_catalog_preferences (player_id, sort_mode)
      VALUES (?, ?)
      ON CONFLICT (player_id) DO UPDATE SET sort_mode = excluded.sort_mode
    `).bind(player.id, body.sort).run()
  } else if (body.kind === 'filter' && validFilters && filters.some((value) => value !== undefined)) {
    await env.DB.prepare(`
      INSERT INTO player_catalog_preferences (player_id, favorites_only, in_progress_only, completed_only, not_started_only)
      VALUES (?1, COALESCE(?2, 0), COALESCE(?3, 0), COALESCE(?4, 0), COALESCE(?5, 0))
      ON CONFLICT (player_id) DO UPDATE SET
        favorites_only = COALESCE(?2, player_catalog_preferences.favorites_only),
        in_progress_only = CASE WHEN ?4 = 1 OR ?5 = 1 THEN 0 ELSE COALESCE(?3, player_catalog_preferences.in_progress_only) END,
        completed_only = CASE WHEN ?3 = 1 OR ?5 = 1 THEN 0 ELSE COALESCE(?4, player_catalog_preferences.completed_only) END,
        not_started_only = CASE WHEN ?3 = 1 OR ?4 = 1 THEN 0 ELSE COALESCE(?5, player_catalog_preferences.not_started_only) END
    `).bind(player.id, ...filters.map((value) => value === undefined ? null : Number(value))).run()
  } else if (body.kind === 'favorite' && isCollectionSlug(body.slug) && typeof body.favorite === 'boolean') {
    const collection = await env.DB.prepare('SELECT slug FROM puzzle_collections WHERE slug = ?')
      .bind(body.slug).first<{ slug: string }>()
    if (!collection) return json({ error: 'Unknown puzzle collection.' }, 400)

    await env.DB.prepare(`
      INSERT INTO player_catalog_preferences (player_id, favorites_json)
      VALUES (?1, CASE WHEN ?3 THEN json_array(?2) ELSE '[]' END)
      ON CONFLICT (player_id) DO UPDATE SET favorites_json = CASE
        WHEN NOT ?3 THEN (
          SELECT json_group_array(value)
          FROM json_each(player_catalog_preferences.favorites_json)
          WHERE value != ?2
        )
        WHEN ?2 IN (SELECT value FROM json_each(player_catalog_preferences.favorites_json))
          THEN player_catalog_preferences.favorites_json
        ELSE json_insert(player_catalog_preferences.favorites_json, '$[#]', ?2)
      END
    `).bind(player.id, body.slug, body.favorite ? 1 : 0).run()
  } else {
    return json({ error: 'Invalid catalog preferences.' }, 400)
  }

  return json({ account: player.slug, preferences: await loadPreferences(env, player.id) })
}
