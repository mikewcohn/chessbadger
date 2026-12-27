import { json, readJson, type FunctionContext, type PracticeEnv } from '../../lib/practice.ts'
import { currentPlayer } from '../../lib/players.ts'
import { isCatalogSort, type CatalogSort } from '../../../src/lib/puzzleCatalogPreferences.ts'

type PreferenceRow = {
  sort_mode: CatalogSort
  favorites_json: string
  favorites_only: number
  in_progress_only: number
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
}

const loadPreferences = async (env: PracticeEnv, playerId: string) => {
  const row = await env.DB.prepare(`
    SELECT sort_mode, favorites_json, favorites_only, in_progress_only
    FROM player_catalog_preferences
    WHERE player_id = ?
  `).bind(playerId).first<PreferenceRow>()
  return row ? {
    sort: row.sort_mode,
    favorites: JSON.parse(row.favorites_json) as string[],
    favoritesOnly: row.favorites_only === 1,
    inProgressOnly: row.in_progress_only === 1,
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

  const { favoritesOnly, inProgressOnly } = body
  const validFilters = (favoritesOnly === undefined || typeof favoritesOnly === 'boolean') &&
    (inProgressOnly === undefined || typeof inProgressOnly === 'boolean')

  if (body.kind === 'initialize' && isCatalogSort(body.sort) &&
      validFilters &&
      Array.isArray(body.favorites) && body.favorites.length <= 500 && body.favorites.every(isCollectionSlug)) {
    await env.DB.prepare(`
      INSERT INTO player_catalog_preferences (player_id, sort_mode, favorites_json, favorites_only, in_progress_only)
      VALUES (?, ?, (
        SELECT json_group_array(slug)
        FROM puzzle_collections
        WHERE slug IN (SELECT value FROM json_each(?))
      ), ?, ?)
      ON CONFLICT (player_id) DO NOTHING
    `).bind(player.id, body.sort, JSON.stringify(body.favorites), Number(favoritesOnly === true), Number(inProgressOnly === true)).run()
  } else if (body.kind === 'sort' && isCatalogSort(body.sort)) {
    await env.DB.prepare(`
      INSERT INTO player_catalog_preferences (player_id, sort_mode)
      VALUES (?, ?)
      ON CONFLICT (player_id) DO UPDATE SET sort_mode = excluded.sort_mode
    `).bind(player.id, body.sort).run()
  } else if (body.kind === 'filter' && validFilters && (favoritesOnly !== undefined || inProgressOnly !== undefined)) {
    await env.DB.prepare(`
      INSERT INTO player_catalog_preferences (player_id, favorites_only, in_progress_only)
      VALUES (?1, COALESCE(?2, 0), COALESCE(?3, 0))
      ON CONFLICT (player_id) DO UPDATE SET
        favorites_only = COALESCE(?2, player_catalog_preferences.favorites_only),
        in_progress_only = COALESCE(?3, player_catalog_preferences.in_progress_only)
    `).bind(player.id, favoritesOnly === undefined ? null : Number(favoritesOnly), inProgressOnly === undefined ? null : Number(inProgressOnly)).run()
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
