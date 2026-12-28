import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { onRequestGet, onRequestPut } from '../functions/api/players/catalog-preferences.ts'

function database(t, { legacyPreferences = false } = {}) {
  const sqlite = new DatabaseSync(':memory:')
  t.after(() => sqlite.close())
  for (const migration of ['0001_d1_schema', '0004_players', '0087_add_player_catalog_preferences']) {
    sqlite.exec(readFileSync(new URL(`../migrations/${migration}.sql`, import.meta.url), 'utf8'))
  }
  sqlite.exec(`
    INSERT INTO puzzle_collections VALUES ('one', 'One', '', 0), ('two', 'Two', '', 1);
    INSERT INTO players VALUES
      ('player-first', 'First', 'first', 'salt', 'hash', '2026-01-01T00:00:00Z'),
      ('player-second', 'Second', 'second', 'salt', 'hash', '2026-01-01T00:00:00Z');
  `)
  sqlite.exec(readFileSync(new URL('../migrations/0088_add_player_catalog_favorites_filter.sql', import.meta.url), 'utf8'))
  sqlite.exec(readFileSync(new URL('../migrations/0089_add_player_catalog_in_progress_filter.sql', import.meta.url), 'utf8'))
  if (legacyPreferences) {
    sqlite.exec(`
      INSERT INTO player_catalog_preferences (player_id, sort_mode, favorites_json, favorites_only, in_progress_only)
      VALUES ('player-first', 'newest', '["one"]', 1, 1)
    `)
  }
  sqlite.exec(readFileSync(new URL('../migrations/0090_add_player_catalog_completed_filter.sql', import.meta.url), 'utf8'))
  sqlite.exec(readFileSync(new URL('../migrations/0091_add_player_catalog_not_started_filter.sql', import.meta.url), 'utf8'))
  for (const [token, player] of [['desktop', 'first'], ['mobile', 'first'], ['other', 'second']]) {
    sqlite.prepare('INSERT INTO player_sessions VALUES (?, ?, ?, ?)').run(
      createHash('sha256').update(token).digest('hex'), 'player-' + player,
      '2026-01-01T00:00:00Z', '2099-01-01T00:00:00Z',
    )
  }
  return {
    DB: {
      prepare(query) {
        const statement = sqlite.prepare(query)
        let values = []
        const args = () => query.includes('?1')
          ? [Object.fromEntries(values.map((value, i) => ['?' + (i + 1), value]))]
          : values
        const bound = {
          bind(...params) { values = params; return bound },
          async first() { return statement.get(...args()) ?? null },
          async run() { return statement.run(...args()) },
        }
        return bound
      },
    },
  }
}

function request(session, body) {
  return new Request('https://chessbadger.com/api/players/catalog-preferences', {
    method: body ? 'PUT' : 'GET',
    headers: {
      ...(session ? { cookie: 'cb_session=' + session } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
}

test('initialization keeps the first device preferences and filters unknown or duplicate collections', async (t) => {
  const env = database(t)
  const save = (session, body) => onRequestPut({ env, request: request(session, { account: 'first', ...body }) })
  const expected = { account: 'first', preferences: { sort: 'newest', favorites: ['one'], favoritesOnly: true, inProgressOnly: false, completedOnly: false, notStartedOnly: true } }
  const first = await save('desktop', {
    kind: 'initialize', sort: 'newest', favorites: ['one', 'one', 'unknown'], favoritesOnly: true, notStartedOnly: true,
  })
  assert.deepEqual(await first.json(), expected)
  const second = await save('mobile', { kind: 'initialize', sort: 'title', favorites: ['two'] })
  assert.deepEqual(await second.json(), expected)
})

test('star, sort, and filter updates merge across sessions, including retries and removals', async (t) => {
  const env = database(t)
  const save = (session, body) => onRequestPut({ env, request: request(session, { account: 'first', ...body }) })
  for (const [session, body] of [
    ['desktop', { kind: 'favorite', slug: 'one', favorite: true }],
    ['desktop', { kind: 'filter', favoritesOnly: true }],
    ['mobile', { kind: 'filter', inProgressOnly: true }],
    ['mobile', { kind: 'sort', sort: 'last-practiced' }],
    ['desktop', { kind: 'favorite', slug: 'two', favorite: true }],
    ['mobile', { kind: 'favorite', slug: 'two', favorite: true }],
    ['desktop', { kind: 'favorite', slug: 'one', favorite: false }],
  ]) {
    assert.equal((await save(session, body)).status, 200)
  }
  const saved = await onRequestGet({ env, request: request('mobile') })
  const expected = { sort: 'last-practiced', favorites: ['two'], favoritesOnly: true, inProgressOnly: true, completedOnly: false, notStartedOnly: false }
  assert.deepEqual(await saved.json(), { account: 'first', preferences: expected })
  const progressOff = await save('mobile', { kind: 'filter', inProgressOnly: false })
  assert.deepEqual(await progressOff.json(), { account: 'first', preferences: { ...expected, inProgressOnly: false } })
  const favoritesOff = await save('desktop', { kind: 'filter', favoritesOnly: false, inProgressOnly: true })
  assert.deepEqual(await favoritesOff.json(), { account: 'first', preferences: { ...expected, favoritesOnly: false } })
  const completed = await save('mobile', { kind: 'filter', completedOnly: true })
  assert.deepEqual(await completed.json(), { account: 'first', preferences: { ...expected, favoritesOnly: false, inProgressOnly: false, completedOnly: true } })
  const notStarted = await save('mobile', { kind: 'filter', notStartedOnly: true })
  assert.deepEqual(await notStarted.json(), { account: 'first', preferences: { ...expected, favoritesOnly: false, inProgressOnly: false, notStartedOnly: true } })
  const legacyProgress = await save('desktop', { kind: 'filter', inProgressOnly: true })
  assert.deepEqual(await legacyProgress.json(), { account: 'first', preferences: { ...expected, favoritesOnly: false } })
  const showAll = await save('mobile', { kind: 'filter', favoritesOnly: false, inProgressOnly: false, completedOnly: false, notStartedOnly: false })
  assert.deepEqual(await showAll.json(), { account: 'first', preferences: { ...expected, favoritesOnly: false, inProgressOnly: false } })
  assert.deepEqual(await (await onRequestGet({ env, request: request('other') })).json(), { account: 'second', preferences: null })
})

test('existing preferences keep Favorites and In progress when Completed is added', async (t) => {
  const env = database(t, { legacyPreferences: true })
  const existing = await onRequestGet({ env, request: request('desktop') })
  assert.deepEqual(await existing.json(), { account: 'first', preferences: { sort: 'newest', favorites: ['one'], favoritesOnly: true, inProgressOnly: true, completedOnly: false, notStartedOnly: false } })
  const initialized = await onRequestPut({ env, request: request('other', {
    account: 'second', kind: 'initialize', sort: 'title', favorites: ['two'],
  }) })
  assert.deepEqual(await initialized.json(), { account: 'second', preferences: { sort: 'title', favorites: ['two'], favoritesOnly: false, inProgressOnly: false, completedOnly: false, notStartedOnly: false } })
})

test('guest, stale-account, and invalid updates cannot change a player’s preferences', async (t) => {
  const env = database(t)
  const sort = { account: 'first', kind: 'sort', sort: 'newest' }
  assert.deepEqual(await (await onRequestGet({ env, request: request() })).json(), { account: null, preferences: null })
  assert.equal((await onRequestPut({ env, request: request(undefined, sort) })).status, 401)
  assert.equal((await onRequestPut({ env, request: request('other', sort) })).status, 409)
  assert.equal((await onRequestPut({ env, request: request('desktop', { ...sort, sort: 'unknown' }) })).status, 400)
  assert.equal((await onRequestPut({ env, request: request('desktop', { account: 'first', kind: 'favorite', slug: 'unknown', favorite: true }) })).status, 400)
  assert.equal((await onRequestPut({ env, request: request('desktop', { account: 'first', kind: 'filter', favoritesOnly: 'true' }) })).status, 400)
  assert.equal((await onRequestPut({ env, request: request('desktop', { account: 'first', kind: 'filter', inProgressOnly: 'true' }) })).status, 400)
  assert.equal((await onRequestPut({ env, request: request('desktop', { account: 'first', kind: 'filter', completedOnly: 'true' }) })).status, 400)
  assert.equal((await onRequestPut({ env, request: request('desktop', { account: 'first', kind: 'filter', notStartedOnly: 'true' }) })).status, 400)
  assert.equal((await onRequestPut({ env, request: request('desktop', { account: 'first', kind: 'filter', completedOnly: true, notStartedOnly: true }) })).status, 400)
  assert.equal((await onRequestPut({ env, request: request('desktop', { account: 'first', kind: 'filter', inProgressOnly: true, completedOnly: true }) })).status, 400)
  assert.equal((await onRequestPut({ env, request: request('desktop', { account: 'first', kind: 'filter' }) })).status, 400)
  assert.deepEqual(await (await onRequestGet({ env, request: request('desktop') })).json(), { account: 'first', preferences: null })
})
