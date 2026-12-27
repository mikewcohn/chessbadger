import assert from 'node:assert/strict'
import { test } from 'node:test'
import { summarizePractice } from '../src/lib/continuePracticing.ts'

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

const findContinuePuzzle = (...args) => summarizePractice(...args).next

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

test('counts unique solves and resumes each started collection independently', () => {
  const first = attempt('1', 'correct', 1)
  const second = attempt('4', 'incorrect', 3)
  const progress = {
    latestAttempt: second,
    latestAttemptsByCollection: { book: first, 'other-book': second },
    solvedPuzzleIds: ['1', '1', 'removed'],
  }
  const { summaries, next } = summarizePractice(collections, progress, [
    attempt('1', 'correct', 1), attempt('2', 'incorrect', 2),
  ])
  assert.equal(summaries.get('book').solved, 1)
  assert.equal(summaries.get('book').total, 3)
  assert.equal(summaries.get('book').next.href, '/puzzles/book/first/puzzle/2')
  assert.equal(summaries.get('other-book').solved, 0)
  assert.equal(summaries.get('other-book').next.href, '/puzzles/other-book/first/puzzle/4')
  assert.equal(next.href, '/puzzles/other-book/first/puzzle/4')

  const finished = summarizePractice(collections, progress, [attempt('4', 'correct', 4)])
  assert.equal(finished.summaries.get('other-book').solved, 1)
  assert.equal(finished.summaries.get('other-book').next, null)
  assert.equal(finished.next, null)
  assert.equal(summarizePractice(collections, noProgress, [first]).summaries.has('other-book'), false)
})
