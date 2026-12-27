import assert from 'node:assert/strict'
import { test } from 'node:test'
import { collectionPracticeDates, orderCatalog, readCatalogSort } from '../src/lib/puzzleCatalogPreferences.ts'

const cards = [
  { slug: 'alpha', addedAt: 200 },
  { slug: 'beta', addedAt: 300 },
  { slug: 'gamma', addedAt: 100 },
  { slug: 'omega', addedAt: 100 },
]
const slugs = (items) => items.map(({ slug }) => slug)

test('an absent or invalid sort preference defaults to alphabetical order', () => {
  assert.equal(readCatalogSort(null), 'title')
  assert.equal(readCatalogSort('date'), 'title')
  assert.deepEqual(slugs(orderCatalog(cards, 'title', new Map())), ['alpha', 'beta', 'gamma', 'omega'])
})

test('newest uses collection dates and breaks ties alphabetically', () => {
  assert.deepEqual(slugs(orderCatalog(cards, 'newest', new Map())), ['beta', 'alpha', 'gamma', 'omega'])
})

test('last practiced merges saved and guest attempts, leaving unpracticed collections alphabetized', () => {
  const catalog = [
    { slug: 'gamma', title: 'Gamma', sections: [{ slug: 'chapter', title: 'Chapter', puzzles: [{ id: 'g', title: 'Puzzle G' }] }] },
    { slug: 'beta', title: 'Beta', sections: [{ slug: 'chapter', title: 'Chapter', puzzles: [{ id: 'b', title: 'Puzzle B' }] }] },
  ]
  const dates = collectionPracticeDates(
    { beta: '2026-01-02T00:00:00Z' },
    catalog,
    [
      { puzzleId: 'b', checkedAt: '2026-01-01T00:00:00Z', result: 'correct' },
      { puzzleId: 'g', checkedAt: '2026-01-03T00:00:00Z', result: 'incorrect' },
      { puzzleId: 'absent', checkedAt: '2026-01-04T00:00:00Z', result: 'correct' },
    ],
  )
  assert.equal(dates.get('beta'), Date.parse('2026-01-02T00:00:00Z'))
  assert.deepEqual(slugs(orderCatalog(cards, 'last-practiced', dates)), ['gamma', 'beta', 'alpha', 'omega'])
})
