import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findContinuePuzzle } from '../src/lib/continuePracticing.ts'

const puzzle = (id) => ({ id, title: `Puzzle ${id}` })
const collections = [{
  slug: 'book',
  title: 'Book',
  sections: [
    { slug: 'first', title: 'First chapter', puzzles: [puzzle('1'), puzzle('2')] },
    { slug: 'second', title: 'Second chapter', puzzles: [puzzle('3')] },
  ],
}, {
  slug: 'other-book',
  title: 'Other book',
  sections: [{ slug: 'first', title: 'First chapter', puzzles: [puzzle('4')] }],
}]
const attempt = (puzzleId, result, day) => ({ puzzleId, result, checkedAt: `2026-01-0${day}T00:00:00Z` })
const noProgress = { latestAttempt: null, solvedPuzzleIds: [] }

test('shows no resume link without practice history', () => {
  assert.equal(findContinuePuzzle(collections, noProgress, []), null)
})

test('resumes an unsolved position after an incorrect attempt or viewed answer', () => {
  for (const result of ['incorrect', 'answer-viewed']) {
    const next = findContinuePuzzle(collections, noProgress, [attempt('2', result, 1)])
    assert.equal(next.href, '/puzzles/book/first/puzzle/2')
  }
})

test('merges browser and saved progress and advances across chapters', () => {
  const progress = { latestAttempt: attempt('1', 'correct', 2), solvedPuzzleIds: ['1'] }
  const next = findContinuePuzzle(collections, progress, [
    attempt('4', 'incorrect', 1), attempt('2', 'correct', 3), attempt('removed', 'incorrect', 4),
  ])
  assert.deepEqual(next, {
    href: '/puzzles/book/second/puzzle/3',
    collectionTitle: 'Book',
    sectionTitle: 'Second chapter',
    puzzleTitle: 'Puzzle 3',
  })
})

test('finds an earlier unsolved puzzle after the end and hides the link when the book is solved', () => {
  const latestAttempt = attempt('3', 'correct', 1)
  const next = findContinuePuzzle(collections, { latestAttempt, solvedPuzzleIds: ['1', '3'] }, [])
  assert.equal(next.href, '/puzzles/book/first/puzzle/2')
  assert.equal(findContinuePuzzle(collections, { latestAttempt, solvedPuzzleIds: ['1', '2', '3'] }, []), null)
})
