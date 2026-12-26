import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { Chess } from 'chess.js'
import { readPuzzleCatalog } from '../src/lib/puzzleCatalog.ts'

function database(t, seed = true) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(readFileSync(new URL('../migrations/0001_d1_schema.sql', import.meta.url), 'utf8'))
  if (seed) db.exec(readFileSync(new URL('../migrations/0002_seed_puzzles.sql', import.meta.url), 'utf8'))
  const calls = []
  const query = async (sql, params = []) => {
    calls.push({ sql, params })
    return db.prepare(sql).all(...params)
  }
  return { db, query, calls }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
  }
  return value
}

test('seed migration preserves every original puzzle and metadata field', async (t) => {
  const { query } = database(t)
  const catalog = await readPuzzleCatalog(query)
  assert.deepEqual(catalog.map(({ slug, puzzles }) => [slug, puzzles.length]), [
    ['steps-2-workbook', 527], ['polgar-5334', 4462],
  ])
  assert.equal(catalog.flatMap(({ puzzles }) => puzzles).length, 4989)
  // Captured independently from the original TypeScript catalog before removal.
  // Sorting object keys ignores serialization details while preserving array order.
  const hash = createHash('sha256').update(JSON.stringify(canonical(catalog))).digest('hex')
  assert.equal(hash, '622cb7ee8193d1a63eed741b3a07ad023a94f221406decfbd502f45f427d6e80')
})

test('collection and section order preserve routes, empty sections, and puzzle order', async (t) => {
  const { query } = database(t)
  // SQL transport order must not determine editorial ordering.
  const [steps, polgar] = await readPuzzleCatalog(async (sql, params) => (await query(sql, params)).reverse())
  const reorderedHash = createHash('sha256').update(JSON.stringify(canonical([steps, polgar]))).digest('hex')
  assert.equal(reorderedHash, '622cb7ee8193d1a63eed741b3a07ad023a94f221406decfbd502f45f427d6e80')
  assert.equal(steps.slug, 'steps-2-workbook')
  assert.deepEqual(steps.sections.map(({ slug }) => slug), [
    'step-1-review', 'double-attack-queen', 'the-pin', 'eliminating-the-defence',
    'opening-principles', 'mixed-review-1', 'mate-in-two', 'double-attack-knight',
    'mixed-review-2', 'double-attack-other-pieces', 'discovered-attack',
    'defending-against-mate', 'notation-and-final-review',
  ])
  assert.equal(steps.sections[0].workbookPages, 'Pages 3–4')
  assert.equal(steps.sections[0].puzzles.length, 22)
  assert.equal(steps.puzzles[0].id, 'page-3-puzzle-01')
  assert.equal(steps.puzzles.at(-1).id, 'page-56-puzzle-12')
  assert.deepEqual(polgar.sections.map(({ slug }) => slug), [
    'mate-in-one', 'white-to-move-mate-in-two', 'mate-in-two-451-3514',
    'mate-in-two-3515-3718', 'mate-in-three', 'miniatures-f3-f6', 'miniatures-g3-g6',
    'miniatures-f3-f6-second-set', 'miniatures-f2-f7', 'miniatures-g2-g7',
    'miniatures-h2-h7', 'miniature-games-diagrams', 'simple-endgames-white-draws',
    'simple-endgames-white-wins', 'polgar-sisters-combinations', 'mate-in-two-reference',
  ])
  assert.ok(polgar.sections.slice(5).every(({ puzzles }) => puzzles.length === 0))
  assert.equal(polgar.puzzles[0].id, 'polgar-puzzle-0001')
  assert.equal(polgar.puzzles.at(-1).id, 'polgar-puzzle-4462')
  for (const collection of [steps, polgar]) {
    assert.deepEqual(
      collection.sections.flatMap(({ puzzles }) => puzzles.map(({ id }) => id)).sort(),
      collection.puzzles.map(({ id }) => id).sort(),
    )
  }
})

test('solution variants remain available to the trainer', async (t) => {
  const { query } = database(t)
  const catalog = await readPuzzleCatalog(query)
  const puzzles = new Map(catalog.flatMap(({ puzzles }) => puzzles.map((puzzle) => [puzzle.id, puzzle])))
  const placement = puzzles.get('page-6-puzzle-01')
  assert.equal(placement.type, 'placement')
  assert.equal(placement.piece, 'wQ')
  assert.deepEqual(placement.answers, ['d7', 'f7'])
  const composition = puzzles.get('page-31-puzzle-01')
  assert.equal(composition.type, 'composition')
  assert.deepEqual(composition.pieces, ['wQ', 'wP'])
  assert.deepEqual(composition.placements, [{ piece: 'wQ', square: 'b7' }, { piece: 'wP', square: 'c6' }])
  const move = puzzles.get('page-16-puzzle-01')
  assert.deepEqual(move.answerMoves, ['e8b5'])
  assert.equal(move.sideToMove, 'black')
  const no = puzzles.get('page-51-puzzle-01')
  assert.equal(no.canAnswerNo, true)
  assert.deepEqual(no.answers, ['No'])
  const multipleLines = puzzles.get('page-32-puzzle-01')
  assert.equal(multipleLines.playThrough, true)
  assert.deepEqual(multipleLines.solutionLines, [['Rf7+', 'Kb8', 'Rg8#'], ['Rb5', 'Ka8', 'Ra6#']])
  assert.deepEqual(puzzles.get('polgar-puzzle-0307').solutionLines, [['Kc3', 'Ka2', 'Qb2#']])
})

test('Chess Steps 2 10th edition preserves printed sections, diagrams, and playable solutions', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0070_add_chess_steps_2_10th_edition.sql', import.meta.url), 'utf8'))
  const collection = (await readPuzzleCatalog(query)).find(({ slug }) => slug === 'chess-steps-2')
  assert.ok(collection)
  assert.equal(collection.puzzles.length, 89)
  assert.deepEqual(collection.sections.map(({ slug, puzzles }) => [slug, puzzles.length]), [
    ['page-14', 11], ['page-15', 12], ['page-16', 8], ['page-17', 12], ['page-18', 0],
    ['page-19', 12], ['page-20', 10], ['page-21', 12], ['page-22', 12],
  ])
  assert.equal(collection.sections[4].workedExamples?.length, 6)
  assert.equal(collection.sections[8].title, 'Elimination of the Defence - Luring away + material')
  assert.deepEqual(collection.sections[2].puzzles.map(({ pagePosition }) => pagePosition), [1, 2, 3, 4, 5, 6, 9, 12])
  assert.deepEqual(collection.sections[6].puzzles.map(({ pagePosition }) => pagePosition), [1, 2, 3, 4, 5, 6, 9, 10, 11, 12])
  const placement = collection.sections[1].puzzles[4]
  assert.equal(placement.placementMode, 'any')
  assert.deepEqual(placement.answers, ['c5', 'd4'])

  for (const puzzle of collection.puzzles) {
    if (puzzle.type === 'placement' || puzzle.answerMoves) continue
    const lines = puzzle.solutionLines ?? puzzle.answers.map((move) => [move])
    for (const line of lines) {
      const game = new Chess(puzzle.fen)
      for (const move of line) assert.equal(game.move(move).san, move, puzzle.id)
    }
  }
})

test('the complete 10th edition groups worksheets and preserves every puzzle and lesson', async (t) => {
  const { db, query } = database(t)
  for (const name of [
    '0070_add_chess_steps_2_10th_edition.sql',
    '0071_complete_chess_steps_2_10th_edition.sql',
  ]) db.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'))
  const before = (await readPuzzleCatalog(query)).find(({ slug }) => slug === 'chess-steps-2')
  db.exec(readFileSync(new URL('../migrations/0072_group_chess_steps_2_10th_edition_sections.sql', import.meta.url), 'utf8'))
  db.exec(`
    INSERT INTO practice_attempts (id, puzzle_id, puzzle_title, move, result, checked_at)
    VALUES ('before-split', 'chess-steps-2-page-55-puzzle-01', 'Puzzle 55.1', 'Rg8+', 'incorrect', '2026-12-05T00:00:00Z');
  `)
  db.exec(readFileSync(new URL('../migrations/0073_split_nonconsecutive_chess_steps_2_sections.sql', import.meta.url), 'utf8'))
  const collection = (await readPuzzleCatalog(query)).find(({ slug }) => slug === 'chess-steps-2')
  assert.ok(collection)
  assert.equal(collection.sections.length, 39)
  assert.equal(collection.puzzles.length, 516)
  assert.deepEqual(collection.puzzles, before.puzzles)
  assert.deepEqual(collection.sections.flatMap(({ puzzles }) => puzzles.map(({ id }) => id)).sort(),
    before.puzzles.map(({ id }) => id).sort())
  assert.deepEqual(collection.sections.filter(({ workedExamples }) => workedExamples).map(({ slug, workedExamples }) => [slug, workedExamples]),
    before.sections.filter(({ workedExamples }) => workedExamples).map(({ slug, workedExamples }) => [slug, workedExamples]))
  assert.equal(db.prepare("SELECT puzzle_id FROM practice_attempts WHERE id = 'before-split'").get().puzzle_id,
    'chess-steps-2-page-55-puzzle-01')
  const pagesInOrder = []
  for (const { slug, workbookPages, puzzles } of collection.sections) {
    const firstPage = Number(slug.slice('page-'.length))
    const pages = puzzles.length ? [...new Set(puzzles.map(({ sourcePage }) => sourcePage))] : [firstPage]
    assert.deepEqual(pages, Array.from({ length: pages.length }, (_, index) => firstPage + index), slug)
    assert.equal(workbookPages, pages.length === 1 ? `Page ${firstPage}` : `Pages ${firstPage}–${pages.at(-1)}`)
    pagesInOrder.push(...pages)
  }
  assert.deepEqual(pagesInOrder, Array.from({ length: 56 }, (_, index) => index + 1))
  const section = (page) => collection.sections.find(({ slug }) => slug === `page-${page}`)
  for (const [firstPage, title, label, pages] of [
    [6, 'Double Attack - Queen', 'Pages 6–7', [6, 7]],
    [9, 'Double Attack - Queen', 'Page 9', [9]],
    [11, 'Double Attack - Queen', 'Pages 11–12', [11, 12]],
    [25, 'Test - Repetition', 'Page 25', [25]],
    [26, 'Test - Mix', 'Pages 26–27', [26, 27]],
    [29, 'Mate in 2', 'Pages 29–32', [29, 30, 31, 32]],
    [36, 'Double Attack', 'Pages 36–37', [36, 37]],
    [38, 'Double Attack - Cooperation of Two Pieces', 'Page 38', [38]],
    [39, 'Mate in 2 (Rook)', 'Page 39', [39]],
    [40, 'Test - Mix', 'Pages 40–41', [40, 41]],
    [54, 'Test - Repetition', 'Page 54', [54]],
    [55, 'Test - Mix', 'Pages 55–56', [55, 56]],
  ]) {
    const { title: actualTitle, workbookPages, puzzles } = section(firstPage)
    assert.equal(actualTitle, title)
    assert.equal(workbookPages, label)
    assert.deepEqual(puzzles, before.puzzles.filter(({ sourcePage }) => pages.includes(sourcePage)))
  }
  assert.equal(section(1).workedExamples?.[0]?.fen, undefined)
  assert.equal(section(33).workedExamples?.length, 8)
  assert.equal(new Chess(section(33).workedExamples[1].fen).get('e5')?.type, 'p')
  assert.equal(new Chess(section(33).workedExamples[2].fen).get('f6')?.type, 'p')
  assert.equal(new Chess(section(51).puzzles.find(({ sourcePage, pagePosition }) => sourcePage === 53 && pagePosition === 7).fen).get('b8')?.type, 'r')
  assert.deepEqual(section(34).puzzles[5].solutionLines, [
    ['f4', 'Nxc4', 'Bxc4'],
    ['f4', 'Nxc4', 'Rxc4'],
  ])

  for (const puzzle of collection.puzzles) {
    const diagram = new Chess(puzzle.fen, { skipValidation: true })
    if (puzzle.type === 'placement' || puzzle.type === 'composition') {
      const squares = puzzle.type === 'placement' ? puzzle.answers : puzzle.placements.map(({ square }) => square)
      assert.ok(squares.every((square) => !diagram.get(square)), puzzle.id)
      continue
    }
    if (puzzle.answerMoves) continue
    const choices = puzzle.choices?.map((move) => [move]) ?? []
    const solutions = puzzle.solutionLines ?? puzzle.answers.filter((move) => move !== 'No').map((move) => [move])
    for (const line of [...choices, ...solutions]) {
      const game = new Chess(puzzle.fen)
      for (const move of line) assert.doesNotThrow(() => game.move(move), `${puzzle.id} ${line.join(' ')}`)
    }
  }
})

test('Steps 2 continuations require the student to complete every keyed combination', async (t) => {
  const { db, query } = database(t)
  const migrationDirectory = new URL('../migrations/', import.meta.url)
  for (const migration of readdirSync(migrationDirectory)
    .filter((name) => name.endsWith('.sql') && name > '0002_seed_puzzles.sql')
    .sort()) {
    db.exec(readFileSync(new URL(migration, migrationDirectory), 'utf8'))
  }
  const catalog = await readPuzzleCatalog(query)
  const puzzles = new Map(catalog.flatMap(({ puzzles }) => puzzles.map((puzzle) => [puzzle.id, puzzle])))
  const expectedIds = [
    ...Array.from({ length: 12 }, (_, index) => `page-21-puzzle-${String(index + 1).padStart(2, '0')}`),
    'page-39-puzzle-01', 'page-39-puzzle-02', 'page-39-puzzle-04',
    'page-39-puzzle-07', 'page-39-puzzle-09',
    'page-40-puzzle-04', 'page-40-puzzle-06', 'page-40-puzzle-10',
    'page-43-puzzle-01', 'page-43-puzzle-02', 'page-43-puzzle-04',
    'page-43-puzzle-06', 'page-43-puzzle-07', 'page-43-puzzle-08',
  ]

  assert.equal(expectedIds.length, 26)
  for (const id of expectedIds) {
    const puzzle = puzzles.get(id)
    assert.equal(puzzle?.playThrough, true, id)
    assert.ok(puzzle?.solutionLines?.some((line) => line.length === 3), id)
    for (const line of puzzle?.solutionLines ?? []) {
      const game = new Chess(puzzle.fen)
      for (const move of line) assert.doesNotThrow(() => game.move(move), `${id}: ${line.join(' ')}`)
    }
  }

  assert.deepEqual(puzzles.get('page-21-puzzle-08')?.solutionLines, [
    ['Nxc5', 'bxc5', 'Bxd7'],
    ['Nxc5', 'Bxa4', 'Nxa4'],
  ])
  assert.deepEqual(puzzles.get('page-39-puzzle-07')?.solutionLines, [
    ['Rxh6+', 'Bxh6', 'Qxe5+'],
    ['Qxe5'],
  ])
})

test('page 31 moves into Composing Mate without losing attempt history', async (t) => {
  const { db, query } = database(t)
  db.exec(`
    INSERT INTO practice_attempts (
      id, puzzle_id, puzzle_title, move, result, checked_at
    ) VALUES (
      'attempt-before-section-move',
      'page-31-puzzle-01',
      'Page 31, Puzzle 1',
      'Qb7, c6',
      'correct',
      '2026-10-08T00:00:00.000Z'
    )
  `)
  db.exec(readFileSync(new URL('../migrations/0026_create_composing_mate_section.sql', import.meta.url), 'utf8'))

  const catalog = await readPuzzleCatalog(query)
  const collection = catalog.find(({ slug }) => slug === 'steps-2-workbook')
  const composingMate = collection?.sections.find(({ slug }) => slug === 'composing-mate')
  const mateInTwo = collection?.sections.find(({ slug }) => slug === 'mate-in-two')

  assert.deepEqual(collection?.sections.slice(5, 8).map(({ slug }) => slug), [
    'mixed-review-1', 'composing-mate', 'mate-in-two',
  ])
  assert.equal(composingMate?.title, 'Composing Mate')
  assert.equal(composingMate?.workbookPages, 'Page 31')
  assert.deepEqual(
    composingMate?.puzzles.map(({ id }) => id),
    Array.from({ length: 12 }, (_, index) => `page-31-puzzle-${String(index + 1).padStart(2, '0')}`),
  )
  assert.equal(mateInTwo?.workbookPages, 'Pages 32–35 and 38')
  assert.equal(mateInTwo?.puzzles[0]?.id, 'page-32-puzzle-01')
  assert.ok(mateInTwo?.puzzles.every(({ id }) => !id.startsWith('page-31-puzzle-')))
  assert.deepEqual(
    { ...db.prepare("SELECT puzzle_id, result FROM practice_attempts WHERE id = 'attempt-before-section-move'").get() },
    { puzzle_id: 'page-31-puzzle-01', result: 'correct' },
  )
})

test('page 38 moves into Mate in 2 (Rook) without losing attempt history', async (t) => {
  const { db, query } = database(t)
  db.exec(`
    INSERT INTO practice_attempts (
      id, puzzle_id, puzzle_title, move, result, checked_at
    ) VALUES (
      'attempt-before-rook-section-move',
      'page-38-puzzle-01',
      'Page 38, Puzzle 1',
      'Rf1',
      'correct',
      '2026-10-12T00:00:00.000Z'
    )
  `)
  db.exec(readFileSync(new URL('../migrations/0026_create_composing_mate_section.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0045_split_rook_mate_section.sql', import.meta.url), 'utf8'))

  const catalog = await readPuzzleCatalog(query)
  const collection = catalog.find(({ slug }) => slug === 'steps-2-workbook')
  const mateInTwo = collection?.sections.find(({ slug }) => slug === 'mate-in-two')
  const rookMate = collection?.sections.find(({ slug }) => slug === 'mate-in-two-rook')
  const defendingAgainstMate = collection?.sections.find(({ slug }) => slug === 'defending-against-mate')

  assert.deepEqual(collection?.sections.slice(7, 10).map(({ slug }) => slug), [
    'mate-in-two', 'double-attack-knight', 'mate-in-two-rook',
  ])
  assert.equal(mateInTwo?.workbookPages, 'Pages 32–35')
  assert.ok(mateInTwo?.puzzles.every(({ id }) => !id.startsWith('page-38-puzzle-')))
  assert.equal(rookMate?.title, 'Mate in 2 (Rook)')
  assert.equal(rookMate?.workbookPages, 'Page 38')
  assert.deepEqual(
    rookMate?.puzzles.map(({ id }) => id),
    Array.from({ length: 11 }, (_, index) => `page-38-puzzle-${String(index + 1).padStart(2, '0')}`),
  )
  assert.equal(defendingAgainstMate?.workbookPages, 'Pages 50–51')
  assert.deepEqual(
    { ...db.prepare("SELECT puzzle_id, result FROM practice_attempts WHERE id = 'attempt-before-rook-section-move'").get() },
    { puzzle_id: 'page-38-puzzle-01', result: 'correct' },
  )
})

test('Chess Steps 2 Mix migration adds the first twelve puzzles and last-move context', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0024_add_chess_steps_2_mix.sql', import.meta.url), 'utf8'))
  const catalog = await readPuzzleCatalog(query)
  const collection = catalog.find(({ slug }) => slug === 'chess-steps-2-mix')

  assert.equal(collection?.title, 'Chess Steps 2 Mix')
  assert.deepEqual(collection?.sections.map(({ title }) => title), ['Puzzles 1–100'])
  assert.equal(collection?.puzzles.length, 12)
  assert.deepEqual(collection?.puzzles[4].lastMove, {
    san: 'Rxe4',
    from: 'e1',
    to: 'e4',
    previousFen: 'r1bqk2r/ppppbppp/2n5/8/2Bpn3/5N2/PPP2PPP/RNBQR1K1 w kq - 0 1',
  })
  assert.deepEqual(collection?.puzzles[6].routeMoves, ['e8d7', 'd7h3', 'h3f1', 'f1e2', 'e2f3'])
  assert.deepEqual(collection?.puzzles[6].answers, ['Bd7-h3-f1-e2-f3+'])
})

test('workbook numbering uses printed page positions and Mix omits the page 3 answer examples', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0024_add_chess_steps_2_mix.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0052_align_workbook_puzzle_numbers.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0055_align_workbook_numbering_and_add_mix_pages_5_to_8.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0056_add_special_workbook_exercise_formats.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0057_refine_mix_exercise_instructions.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0058_make_line_exercises_strict_notation.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0059_format_line_exercises_as_scoresheets.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0060_remove_redundant_mix_7_8_instruction.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0061_add_remaining_chess_steps_2_mix.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0062_correct_reviewed_mix_puzzles.sql', import.meta.url), 'utf8'))
  const catalog = await readPuzzleCatalog(query)
  const workbook = catalog.find(({ slug }) => slug === 'steps-2-workbook')
  const collection = catalog.find(({ slug }) => slug === 'chess-steps-2-mix')
  const puzzles = new Map(collection?.puzzles.map((puzzle) => [puzzle.id, puzzle]))

  assert.equal(workbook?.puzzles[0].title, 'Puzzle 3.1')
  assert.equal(workbook?.puzzles[0].sourcePage, 3)
  assert.equal(workbook?.puzzles[0].pagePosition, 1)
  assert.equal(workbook?.puzzles.find(({ id }) => id === 'page-22-puzzle-07')?.title, 'Puzzle 22.9')
  assert.deepEqual(collection?.sections.map(({ slug, title }) => ({ slug, title })), [
    { slug: 'workbook-puzzles', title: 'Workbook Puzzles' },
    { slug: 'mate-in-two', title: 'Mate in Two' },
  ])
  assert.equal(collection?.puzzles.length, 719)
  assert.equal(collection?.sections[0]?.puzzles.length, 672)
  assert.equal(collection?.sections[1]?.puzzles.length, 47)
  assert.deepEqual(collection?.puzzles.slice(11, 20).map(({ title }) => title), [
    'Puzzle 4.12', 'Puzzle 5.1', 'Puzzle 5.2', 'Puzzle 5.3', 'Puzzle 5.4',
    'Puzzle 5.5', 'Puzzle 5.6', 'Puzzle 5.8', 'Puzzle 5.9',
  ])
  assert.deepEqual(puzzles.get('chess-steps-2-mix-page-5-puzzle-03')?.placements, [
    { piece: 'wQ', square: 'e7' },
    { piece: 'wN', square: 'c6' },
    { piece: 'wB', square: 'e4' },
    { piece: 'bK', square: 'd6' },
  ])
  assert.equal(puzzles.get('chess-steps-2-mix-page-5-puzzle-03')?.validation, 'checkmate')
  assert.equal(
    puzzles.get('chess-steps-2-mix-page-4-puzzle-07')?.instruction,
    'Move the bishop, avoiding capture, until playing a check.',
  )
  assert.deepEqual(puzzles.get('chess-steps-2-mix-page-5-puzzle-09')?.choices, ['Nxd5', 'Rxd5', 'Rxa8'])
  assert.deepEqual(puzzles.get('chess-steps-2-mix-page-6-puzzle-03')?.choices, ['gxh4', 'Rxf2', 'Re1+'])
  assert.deepEqual(puzzles.get('chess-steps-2-mix-page-6-puzzle-07')?.givenMoves, ['Ne5'])
  assert.equal(puzzles.get('chess-steps-2-mix-page-6-puzzle-07')?.answerMode, 'notation')
  assert.equal(puzzles.get('chess-steps-2-mix-page-6-puzzle-07')?.givenLine, '1.Ne5\n1..._____')
  assert.equal(puzzles.get('chess-steps-2-mix-page-7-puzzle-08')?.fen, '8/1Q3ppk/P4p2/5P1K/5R1P/8/6q1/8 b - - 0 1')
  assert.deepEqual(puzzles.get('chess-steps-2-mix-page-7-puzzle-08')?.givenMoves, ['g6+', 'fxg6+'])
  assert.equal(puzzles.get('chess-steps-2-mix-page-7-puzzle-08')?.givenLine, '1...g6+\n2.fxg6+ _____')
  assert.equal(puzzles.get('chess-steps-2-mix-page-7-puzzle-08')?.instruction, undefined)
  assert.equal(puzzles.get('chess-steps-2-mix-page-7-puzzle-08')?.answerMode, 'notation')
  assert.deepEqual(puzzles.get('chess-steps-2-mix-page-7-puzzle-08')?.answers, ['Qxg6#'])
  assert.deepEqual(puzzles.get('chess-steps-2-mix-page-8-puzzle-04')?.choices, ['Qc8+', 'Nxd5', 'Qxf6'])
  assert.deepEqual(puzzles.get('chess-steps-2-mix-page-8-puzzle-08')?.givenMoves, ['Bxc6+', 'bxc6'])
  assert.equal(puzzles.get('chess-steps-2-mix-page-8-puzzle-08')?.givenLine, '1.Bxc6+\n1...bxc6\n2._____')
  assert.deepEqual(puzzles.get('chess-steps-2-mix-page-8-puzzle-08')?.answers, ['dxe5'])
  assert.deepEqual(puzzles.get('chess-steps-2-mix-page-13-puzzle-06')?.choices, ['Be6', 'Qxf3', 'Bxf2+'])
  assert.equal(puzzles.get('chess-steps-2-mix-page-31-puzzle-02')?.answerMode, 'notation')
  assert.equal(puzzles.get('chess-steps-2-mix-page-31-puzzle-02')?.givenLine, '1.Qa8+')
  assert.deepEqual(puzzles.get('chess-steps-2-mix-page-31-puzzle-02')?.notationFields, [
    { prefix: '1...Kxa8 2.', answers: ['c8=Q#'] },
    { prefix: '1...Kb6 2.', answers: ['c8=N#'] },
  ])
  assert.deepEqual(puzzles.get('chess-steps-2-mix-page-34-puzzle-05')?.notationFields, [
    { prefix: '1...Nc5? 2.', answers: ['Qa3'] },
    { prefix: '1...', answers: ['Nf6', 'Nf6!'] },
  ])
  assert.equal(puzzles.get('chess-steps-2-mix-page-35-puzzle-12')?.fen, '5rk1/3RQppp/2p5/1p6/p7/1P2P1PP/q4PK1/8 w - - 0 1')
  assert.deepEqual(puzzles.get('chess-steps-2-mix-page-35-puzzle-12')?.answers, ['Rd8'])
  assert.deepEqual(puzzles.get('chess-steps-2-mix-page-43-puzzle-01')?.answers, ['Bxa2'])
  assert.deepEqual(puzzles.get('chess-steps-2-mix-page-46-puzzle-08')?.answers, ['c8=N+'])
  assert.deepEqual(puzzles.get('chess-steps-2-mix-page-40-puzzle-09')?.routeLines?.map((line) => line.length), [8, 8])
  assert.equal(puzzles.get('chess-steps-2-mix-page-47-puzzle-07')?.type, 'composition')
  assert.equal(puzzles.get('chess-steps-2-mix-page-61-puzzle-02')?.playThrough, true)
  assert.equal(collection?.puzzles.at(-1)?.title, 'Puzzle 64.12')

  for (const puzzle of collection?.puzzles ?? []) {
    if (puzzle.type === 'placement' || puzzle.type === 'composition' || puzzle.routeMoves || puzzle.answerMode === 'notation') continue
    if (puzzle.playThrough && puzzle.solutionLines) {
      for (const line of puzzle.solutionLines) {
        const game = new Chess(puzzle.fen)
        for (const move of puzzle.givenMoves ?? []) game.move(move)
        assert.deepEqual(line.map((move) => game.move(move).san), line, puzzle.id)
      }
    } else {
      const game = new Chess(puzzle.fen)
      for (const move of puzzle.givenMoves ?? []) game.move(move)
      assert.equal(game.move(puzzle.answers[0]).san, puzzle.answers[0], puzzle.id)
    }
  }
})

test('page 27 placement puzzles match the workbook instructions and piece colors', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0020_correct_steps_page_27_placement_puzzles.sql', import.meta.url), 'utf8'))
  const catalog = await readPuzzleCatalog(query)
  const puzzles = new Map(catalog.flatMap(({ puzzles }) => puzzles.map((puzzle) => [puzzle.id, puzzle])))

  assert.equal(puzzles.get('page-27-puzzle-02')?.instruction, 'Set up a pin.')
  assert.equal(puzzles.get('page-27-puzzle-02')?.piece, 'wR')
  assert.equal(puzzles.get('page-27-puzzle-06')?.piece, 'wQ')
})

test('page 27 puzzle 11 has the Black queen on d7', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0017_audit_steps_pages_21_56.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0021_correct_steps_page_27_puzzle_11_queen.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0022_correct_steps_page_27_puzzle_11_answer.sql', import.meta.url), 'utf8'))
  const catalog = await readPuzzleCatalog(query)
  const puzzle = catalog.flatMap(({ puzzles }) => puzzles).find(({ id }) => id === 'page-27-puzzle-11')

  assert.equal(puzzle?.fen, 'r3k2r/pp1q1ppp/4bn2/2p1p3/4P3/2NB4/PPP2PPP/3QK2R w - - 0 1')
  assert.deepEqual(puzzle?.answers, ['Bb5'])
})

test('page 29 puzzle 2 has the White bishop on a1 and White rook on e2', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0028_correct_steps_page_29_puzzle_02.sql', import.meta.url), 'utf8'))
  const catalog = await readPuzzleCatalog(query)
  const puzzle = catalog.flatMap(({ puzzles }) => puzzles).find(({ id }) => id === 'page-29-puzzle-02')

  assert.equal(puzzle?.fen, '4n3/1p3rkp/p1b2qp1/5p2/P2Qp3/1P5P/2P1RPP1/B4NK1 w - - 0 1')
  assert.deepEqual(puzzle?.answers, ['Qd1'])
})

test('page 29 puzzle 5 has the Black queen on d5', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0017_audit_steps_pages_21_56.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0023_correct_steps_page_29_puzzle_05_queen.sql', import.meta.url), 'utf8'))
  const catalog = await readPuzzleCatalog(query)
  const puzzle = catalog.flatMap(({ puzzles }) => puzzles).find(({ id }) => id === 'page-29-puzzle-05')

  assert.equal(puzzle?.fen, '5b2/p4p1p/1p2knp1/3q4/3QpP2/1P2P3/P5KP/3R4 w - - 0 1')
  assert.deepEqual(puzzle?.answers, ['Qxf6+'])
})

test('catalog reads all D1 pages using bounded 500-row queries', async (t) => {
  const { query, calls } = database(t)
  const catalog = await readPuzzleCatalog(query)
  assert.equal(catalog.flatMap(({ puzzles }) => puzzles).length, 4989)
  const puzzleCalls = calls.filter(({ sql }) => /FROM puzzles /.test(sql))
  assert.deepEqual(puzzleCalls.map(({ params }) => params),
    Array.from({ length: 10 }, (_, index) => [500, index * 500]))
  assert.ok(calls.every(({ sql, params }) => /LIMIT \? OFFSET \?/.test(sql) && params[0] === 500))
})

test('empty D1 fails with migration instructions instead of generating empty pages', async (t) => {
  const { query } = database(t, false)
  await assert.rejects(readPuzzleCatalog(query), /D1 puzzle catalog is empty.*Apply the D1 migrations/)
})


test('follow-up migration preserves the upstream page 10 puzzle 12 correction', async (t) => {
  const { db, query } = database(t)
  const before = await readPuzzleCatalog(query)
  db.exec(readFileSync(new URL('../migrations/0003_correct_steps_page_10_puzzle_12.sql', import.meta.url), 'utf8'))
  const after = await readPuzzleCatalog(query)
  const expected = structuredClone(before)
  for (const collection of expected) {
    for (const puzzle of [...collection.puzzles, ...collection.sections.flatMap((section) => section.puzzles)]) {
      if (puzzle.id !== 'page-10-puzzle-12') continue
      puzzle.fen = 'r1bqkb1r/pppp1pp1/8/5P1p/3Q4/1B4n1/PPP3PP/RNB1K2R w - - 0 1'
      puzzle.answers = ['Qe3+']
    }
  }
  assert.deepEqual(after, expected)
})

test('follow-up migrations put the queen on c2 and king on c1 in page 16 puzzle 8', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0006_correct_steps_page_16_puzzle_08.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0008_correct_steps_page_16_puzzle_08_piece_order.sql', import.meta.url), 'utf8'))
  const catalog = await readPuzzleCatalog(query)
  const puzzle = catalog.flatMap(({ puzzles }) => puzzles).find(({ id }) => id === 'page-16-puzzle-08')

  assert.equal(puzzle?.fen, '6b1/8/8/8/7r/8/2Q5/2K5 b - - 0 1')
})

test('follow-up migration makes the queen on g3 White in page 16 puzzle 11', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0009_correct_steps_page_16_puzzle_11_queen.sql', import.meta.url), 'utf8'))
  const catalog = await readPuzzleCatalog(query)
  const puzzle = catalog.flatMap(({ puzzles }) => puzzles).find(({ id }) => id === 'page-16-puzzle-11')

  assert.equal(puzzle?.fen, '8/6b1/2n5/8/8/6Q1/7K/8 b - - 0 1')
})

test('page 17 positions match the workbook reference', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0007_correct_steps_page_17_positions.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0010_correct_steps_page_17_puzzle_05_queen.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0042_correct_page_17_puzzle_05_answer.sql', import.meta.url), 'utf8'))
  const catalog = await readPuzzleCatalog(query)
  const puzzles = new Map(catalog.flatMap(({ puzzles }) => puzzles.map((puzzle) => [puzzle.id, puzzle])))
  const expected = {
    'page-17-puzzle-01': ['1n2k1nr/5ppp/4p3/3p4/3P4/2PB1N2/5PPP/6K1 w - - 0 1', 'wR'],
    'page-17-puzzle-02': ['7k/pp1b2rp/2p5/3p1q2/3P4/3Q4/PPP4P/2KR4 w - - 0 1', 'wB'],
    'page-17-puzzle-03': ['8/ppk1nppp/8/8/4BP2/8/PP4PP/R3K2R b - - 0 1', 'bQ'],
    'page-17-puzzle-04': ['5bk1/pp1R2p1/2n4p/8/5P2/2N3P1/PP1K2B1/8 b - - 0 1', 'bR'],
    'page-17-puzzle-05': ['2q2r1k/p5p1/1p5p/4p3/7P/5N2/PP2RQP1/6K1 b - - 0 1', 'bB'],
    'page-17-puzzle-06': ['6k1/1R3p2/p5p1/7p/8/6P1/1P3PKP/R7 b - - 0 1', 'bQ'],
    'page-17-puzzle-07': ['k7/p7/1pr1p3/5p1b/8/6Pp/PP3P1P/5RK1 w - - 0 1', 'wB'],
    'page-17-puzzle-08': ['2R5/1p2kppp/4b3/3p4/1n1P3P/1P3BP1/5PK1/8 w - - 0 1', 'wQ'],
    'page-17-puzzle-09': ['2k4r/pb3ppp/8/2b2B2/8/2N4P/PP4P1/7K w - - 0 1', 'wR'],
    'page-17-puzzle-10': ['4k2r/1p2pp1p/3p1np1/1rp5/4Pq2/5N2/PP3PPP/R4RK1 w - - 0 1', 'wQ'],
    'page-17-puzzle-11': ['5r2/5pk1/1p4pp/pP3n2/P1B2N2/5P2/5P1P/2R3K1 b - - 0 1', 'bB'],
    'page-17-puzzle-12': ['k2r4/qp3pp1/2p1bn2/7r/8/P1B2N2/1PQ2PPP/5RK1 w - - 0 1', 'wR'],
  }

  for (const [id, [fen, piece]] of Object.entries(expected)) {
    const puzzle = puzzles.get(id)
    assert.deepEqual([puzzle?.fen, puzzle?.piece], [fen, piece], id)
  }
  assert.deepEqual(puzzles.get('page-17-puzzle-05')?.answers, ['c5'])
})

test('page 18 and 19 positions match the rendered workbook pages', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0011_correct_steps_pages_18_19_positions.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0014_correct_steps_page_18_puzzle_04_queen.sql', import.meta.url), 'utf8'))
  const catalog = await readPuzzleCatalog(query)
  const puzzles = new Map(catalog.flatMap(({ puzzles }) => puzzles.map((puzzle) => [puzzle.id, puzzle])))
  const expected = {
    'page-18-puzzle-01': ['k6r/p4p2/3p2p1/3r3p/8/2P2PP1/1P2Q2P/6K1 w - - 0 1', 'Qe4'],
    'page-18-puzzle-04': ['4r3/3q1kpp/p3rp2/2R5/3pP3/1RbP2QP/P4BP1/7K w - - 0 1', 'Rc7'],
    'page-19-puzzle-04': ['r4rk1/pp3ppp/8/2PR4/b4B2/6P1/1P3PKP/5R2 b - - 0 1', 'Bc6'],
    'page-19-puzzle-05': ['7k/1p4p1/p6p/2b1pP2/2Pq4/1B6/P4QPP/5RK1 b - - 0 1', 'Qd6'],
    'page-19-puzzle-06': ['4r1k1/2q1bppp/p7/1p3P2/2p5/P1P1QB1P/1P4P1/5RK1 b - - 0 1', 'Bc5'],
    'page-19-puzzle-08': ['7r/1r2npp1/k2p3p/pq1Pp3/1p2P3/7B/PP2QP1P/2R1R1K1 w - - 0 1', 'Bf1'],
    'page-19-puzzle-10': ['5rk1/ppq2ppp/2pn4/6N1/2P5/3r1P2/PP3RPP/R3Q1K1 w - - 0 1', 'Qb1'],
  }

  for (const [id, [fen, answer]] of Object.entries(expected)) {
    const puzzle = puzzles.get(id)
    assert.deepEqual([puzzle?.fen, puzzle?.answers[0]], [fen, answer], id)
  }
})

test('page 21 puzzles 4 and 5 match the workbook reference', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0015_correct_steps_page_21_puzzle_04_bishop.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0016_correct_steps_page_21_puzzle_05_rook.sql', import.meta.url), 'utf8'))
  const catalog = await readPuzzleCatalog(query)
  const puzzles = new Map(catalog.flatMap(({ puzzles }) => puzzles.map((puzzle) => [puzzle.id, puzzle])))

  assert.equal(puzzles.get('page-21-puzzle-04')?.fen, '8/1p4Bk/2p4p/2Pn4/8/1P6/r5RP/7K b - - 0 1')
  assert.equal(puzzles.get('page-21-puzzle-05')?.fen, '6k1/6pb/1p3p2/8/4r3/2P2KB1/1P3P2/7R w - - 0 1')
})

test('page 24 puzzle 1 has the White rook shown on a1', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0012_correct_steps_page_24_puzzle_01_rook.sql', import.meta.url), 'utf8'))
  const catalog = await readPuzzleCatalog(query)
  const puzzle = catalog.flatMap(({ puzzles }) => puzzles).find(({ id }) => id === 'page-24-puzzle-01')

  assert.equal(puzzle?.fen, '1r3rk1/1pb2ppp/8/1P2n3/2p5/2B4P/5PP1/R2R1BK1 w - - 0 1')
})

test('page 24 puzzle 6 accepts d4 without a check suffix', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0017_audit_steps_pages_21_56.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0019_correct_steps_page_24_puzzle_06_answer.sql', import.meta.url), 'utf8'))
  const catalog = await readPuzzleCatalog(query)
  const puzzle = catalog.flatMap(({ puzzles }) => puzzles).find(({ id }) => id === 'page-24-puzzle-06')

  assert.deepEqual(puzzle?.answers, ['d4'])
})

test('page 24 puzzles 7 through 12 require the complete workbook combinations', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0017_audit_steps_pages_21_56.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0018_add_page_24_solution_lines.sql', import.meta.url), 'utf8'))
  const catalog = await readPuzzleCatalog(query)
  const puzzles = new Map(catalog.flatMap(({ puzzles }) => puzzles.map((puzzle) => [puzzle.id, puzzle])))

  const expectedLines = {
    'page-24-puzzle-07': [['Bxc5', 'dxc5', 'Rxe5']],
    'page-24-puzzle-08': [['Rxf2', 'Bxf2', 'Kxg5']],
    'page-24-puzzle-09': [['Rxd1', 'Qxd1', 'Qxf2']],
    'page-24-puzzle-10': [['b5', 'Qxb5', 'Rxe4']],
    'page-24-puzzle-11': [['Ra1+', 'Bxa1', 'Qxc5'], ['Ra1+', 'Bg1', 'Qxc5']],
    'page-24-puzzle-12': [['Ng5+', 'Bxg5', 'Rxc7+']],
  }

  for (const [id, solutionLines] of Object.entries(expectedLines)) {
    const puzzle = puzzles.get(id)
    assert.equal(puzzle?.playThrough, true)
    assert.deepEqual(puzzle?.solutionLines, solutionLines)
    for (const line of solutionLines) {
      const game = new Chess(puzzle.fen)
      assert.deepEqual(line.map((move) => game.move(move).san), line)
    }
  }
  assert.equal(puzzles.get('page-24-puzzle-11')?.solutionNote, 'Also shown: 1...Qxc5? 2.Bxc5 Ra1+ 3.Bg1.')
  assert.equal(puzzles.get('page-24-puzzle-12')?.solutionNote, 'If Black does not play 1...Bxg5, White continues with 2.Nxe6.')
})

test('page 40 puzzle 12 answers the check from the queen on e3', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0013_correct_steps_page_40_puzzle_12_answer.sql', import.meta.url), 'utf8'))
  const catalog = await readPuzzleCatalog(query)
  const puzzle = catalog.flatMap(({ puzzles }) => puzzles).find(({ id }) => id === 'page-40-puzzle-12')

  assert.deepEqual(puzzle?.answers, ['Rxe3'])
  assert.deepEqual(puzzle?.answerMoves, ['e1e3'])
  assert.equal(puzzle?.sideToMove, 'white')
})

test('page 43 puzzle 5 has a White queen on a8', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0017_audit_steps_pages_21_56.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0047_correct_page_43_puzzle_05_queen.sql', import.meta.url), 'utf8'))
  const catalog = await readPuzzleCatalog(query)
  const puzzle = catalog.flatMap(({ puzzles }) => puzzles).find(({ id }) => id === 'page-43-puzzle-05')

  assert.equal(puzzle?.fen, 'Q7/5ppk/1p5p/b2N1q2/4p3/P3P2P/2r2PP1/5RK1 w - - 0 1')
})

test('page 53 puzzle 4 requires the complete mate-in-two continuation', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0048_add_page_53_puzzle_04_continuation.sql', import.meta.url), 'utf8'))
  const catalog = await readPuzzleCatalog(query)
  const puzzle = catalog.flatMap(({ puzzles }) => puzzles).find(({ id }) => id === 'page-53-puzzle-04')

  assert.equal(puzzle?.fen, '8/6k1/1B4p1/P1ppb3/6Pq/1P1P3P/2PK4/5q2 b - - 0 1')
  assert.equal(puzzle?.playThrough, true)
  assert.deepEqual(puzzle?.solutionLines, [['Bf4+', 'Kc3', 'Qa1#']])

  const game = new Chess(puzzle.fen)
  assert.deepEqual(puzzle.solutionLines[0].map((move) => game.move(move).san), puzzle.solutionLines[0])
})

test('page 54 puzzle 11 has Black to move', async (t) => {
  const { db, query } = database(t)
  db.exec(readFileSync(new URL('../migrations/0049_correct_page_54_puzzle_11_turn.sql', import.meta.url), 'utf8'))
  const catalog = await readPuzzleCatalog(query)
  const puzzle = catalog.flatMap(({ puzzles }) => puzzles).find(({ id }) => id === 'page-54-puzzle-11')

  assert.equal(puzzle?.fen, '5r1k/2b3pp/1p6/2p2n2/8/1Q1P4/1PP3NP/7K b - - 0 1')
  assert.equal(puzzle?.sideToMove, 'black')
  assert.deepEqual(puzzle?.answers, ['Nd4'])
  assert.deepEqual(puzzle?.answerMoves, ['f5d4'])
  assert.equal(new Chess(puzzle.fen).move(puzzle.answers[0]).san, 'Nd4')
})

test('temporary notation review puzzle is appended with the full avoid-mate line', async (t) => {
  const { db, query } = database(t)
  const attemptCountBefore = db.prepare('SELECT COUNT(*) AS count FROM practice_attempts').get().count
  db.exec(readFileSync(new URL('../migrations/0053_add_temporary_notation_review_puzzle.sql', import.meta.url), 'utf8'))

  const collection = (await readPuzzleCatalog(query)).find(({ slug }) => slug === 'steps-2-workbook')
  const section = collection?.sections.find(({ slug }) => slug === 'notation-and-final-review')
  const puzzle = section?.puzzles.at(-1)

  assert.equal(puzzle?.id, 'notation-final-review-test-puzzle')
  assert.equal(puzzle?.fen, '1k1q4/p6p/1pQ5/8/4p3/bP2B1P1/P4P1P/2K5 w - - 0 1')
  assert.deepEqual(puzzle?.solutionLines, [['Kb1', 'Qd1+', 'Bc1']])
  const game = new Chess(puzzle.fen)
  assert.deepEqual(puzzle.solutionLines[0].map((move) => game.move(move).san), ['Kb1', 'Qd1+', 'Bc1'])
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM practice_attempts').get().count, attemptCountBefore)
})

test('temporary notation review puzzle removal preserves all attempt history', async (t) => {
  const { db } = database(t)
  db.exec(readFileSync(new URL('../migrations/0053_add_temporary_notation_review_puzzle.sql', import.meta.url), 'utf8'))
  db.exec(`
    INSERT INTO practice_attempts (
      id, puzzle_id, puzzle_title, move, result, checked_at
    ) VALUES (
      'attempt-before-temporary-puzzle-removal',
      'page-56-puzzle-12',
      'Page 56, Puzzle 12',
      'Nf3+',
      'correct',
      '2026-10-14T00:00:00.000Z'
    )
  `)
  const attemptCountBefore = db.prepare('SELECT COUNT(*) AS count FROM practice_attempts').get().count

  db.exec(readFileSync(new URL('../migrations/0054_remove_temporary_notation_review_puzzle.sql', import.meta.url), 'utf8'))

  assert.equal(
    db.prepare("SELECT COUNT(*) AS count FROM puzzles WHERE id = 'notation-final-review-test-puzzle'").get().count,
    0,
  )
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM practice_attempts').get().count, attemptCountBefore)
  assert.equal(
    db.prepare("SELECT puzzle_id FROM practice_attempts WHERE id = 'attempt-before-temporary-puzzle-removal'").get().puzzle_id,
    'page-56-puzzle-12',
  )
})

test('workbook drawings create display-number gaps without changing puzzle IDs or attempts', async (t) => {
  const { db, query } = database(t)
  const migrationDirectory = new URL('../migrations/', import.meta.url)
  for (const migration of readdirSync(migrationDirectory)
    .filter((name) => name.endsWith('.sql') && name > '0002_seed_puzzles.sql' && name < '0052_align_workbook_puzzle_numbers.sql')
    .sort()) {
    db.exec(readFileSync(new URL(migration, migrationDirectory), 'utf8'))
  }
  db.exec(`
    INSERT INTO practice_attempts (
      id, puzzle_id, puzzle_title, move, result, checked_at
    ) VALUES (
      'attempt-before-workbook-renumbering',
      'page-22-puzzle-07',
      'Page 22, Puzzle 7',
      'Qa4',
      'correct',
      '2026-10-13T00:00:00.000Z'
    )
  `)
  db.exec(readFileSync(new URL('../migrations/0052_align_workbook_puzzle_numbers.sql', import.meta.url), 'utf8'))

  const catalog = await readPuzzleCatalog(query)
  const puzzles = new Map(catalog.flatMap(({ puzzles }) => puzzles.map((puzzle) => [puzzle.id, puzzle])))
  const expectedNumbers = {
    4: [1, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    8: [1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12],
    12: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    16: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    18: [1, 2, 3, 4, 5, 6, 9, 12],
    22: [1, 2, 3, 4, 5, 6, 9, 10, 11, 12],
    27: [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12],
    30: [1, 2, 3, 4, 5, 6, 7, 8, 10, 11],
    32: [1, 2, 3, 4, 5, 7, 8, 10, 11, 12],
    35: [1, 2, 3, 4, 5, 6, 7, 10, 11, 12],
    38: [1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12],
    42: [1, 2, 3, 4, 5, 6, 7, 10],
    50: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    54: [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  }

  for (const [page, workbookNumbers] of Object.entries(expectedNumbers)) {
    const pagePuzzles = [...puzzles.values()].filter(({ id }) => id.startsWith(`page-${page}-puzzle-`))
    assert.deepEqual(pagePuzzles.map(({ workbookPuzzleNumber }) => workbookPuzzleNumber), workbookNumbers, `page ${page}`)
    assert.deepEqual(
      pagePuzzles.map(({ id }) => id),
      workbookNumbers.map((_, index) => `page-${page}-puzzle-${String(index + 1).padStart(2, '0')}`),
      `stable IDs on page ${page}`,
    )
    assert.deepEqual(
      pagePuzzles.map(({ title }) => title),
      workbookNumbers.map((number) => `Page ${page}, Puzzle ${number}`),
      `titles on page ${page}`,
    )
  }

  assert.deepEqual(
    { ...db.prepare("SELECT puzzle_id, puzzle_title FROM practice_attempts WHERE id = 'attempt-before-workbook-renumbering'").get() },
    { puzzle_id: 'page-22-puzzle-07', puzzle_title: 'Page 22, Puzzle 7' },
  )
  assert.equal(puzzles.get('page-22-puzzle-07')?.title, 'Page 22, Puzzle 9')
})

test('audited workbook pages 21 through 56 match the approved catalog', async (t) => {
  const { db, query } = database(t)
  const migrationDirectory = new URL('../migrations/', import.meta.url)
  for (const migration of readdirSync(migrationDirectory)
    .filter((name) => name.endsWith('.sql') && name > '0002_seed_puzzles.sql')
    .sort()) {
    db.exec(readFileSync(new URL(migration, migrationDirectory), 'utf8'))
  }

  const catalog = await readPuzzleCatalog(query)
  const auditedPuzzles = catalog
    .find(({ slug }) => slug === 'steps-2-workbook')
    .puzzles
    .filter(({ id }) => {
      const page = Number(id.split('-')[1])
      return page >= 21 && page <= 56
    })
    .map((puzzle) => [puzzle.id, puzzle])
    .sort(([left], [right]) => left.localeCompare(right))

  assert.equal(auditedPuzzles.length, 368)
  const hash = createHash('sha256')
    .update(JSON.stringify(canonical(auditedPuzzles)))
    .digest('hex')
  assert.equal(hash, '3ae1db324cf4029440970c7ae9e65f797b4917bcb71c05b66c149db7e5c13346')

  const puzzles = new Map(auditedPuzzles)
  assert.deepEqual(
    [puzzles.get('page-46-puzzle-01')?.fen, puzzles.get('page-46-puzzle-01')?.answerMoves],
    ['8/1r6/1B6/4k3/8/8/4K3/1R6 w - - 0 1', ['b6d4']],
  )
  const page34Puzzle12 = puzzles.get('page-34-puzzle-12')
  assert.deepEqual(
    [page34Puzzle12?.fen, page34Puzzle12?.solutionLines],
    ['6r1/1p1q1p1k/2p3p1/8/1P3PRp/P1Q1b2P/4N1KP/4R3 b - - 0 1', [['Qd5+', 'Kf1', 'Qf3#']]],
  )
  const page34Puzzle12Game = new Chess(page34Puzzle12.fen)
  assert.deepEqual(
    page34Puzzle12.solutionLines[0].map((move) => page34Puzzle12Game.move(move).san),
    page34Puzzle12.solutionLines[0],
  )
  const page35Puzzle09 = puzzles.get('page-35-puzzle-09')
  assert.deepEqual(
    [page35Puzzle09?.fen, page35Puzzle09?.solutionLines],
    ['8/6k1/1B4p1/P1ppb3/6PQ/1P1P3P/2PK4/5q2 b - - 0 1', [['Bf4+', 'Kc3', 'Qa1#']]],
  )
  const page35Puzzle09Game = new Chess(page35Puzzle09.fen)
  assert.deepEqual(
    page35Puzzle09.solutionLines[0].map((move) => page35Puzzle09Game.move(move).san),
    page35Puzzle09.solutionLines[0],
  )
  assert.equal(
    puzzles.get('page-39-puzzle-11')?.fen,
    '1k6/p4p2/Bp5p/2p5/8/P1Q2q1P/1PP2rr1/1KR5 w - - 0 1',
  )
  assert.equal(
    puzzles.get('page-40-puzzle-12')?.fen,
    '1r4k1/2q2p2/p5pp/nppr1b1N/5P1P/P3Q3/1PP5/2K1RBR1 w - - 0 1',
  )
  const page38Puzzle01 = puzzles.get('page-38-puzzle-01')
  assert.deepEqual(page38Puzzle01?.answers, ['Rf1', 'Rf2', 'Rf3', 'Rf4', 'Rf5'])
  for (const [index, answer] of page38Puzzle01.answers.entries()) {
    const game = new Chess(page38Puzzle01.fen)
    const move = game.move(answer)
    assert.deepEqual([move.san, move.from, move.to], [answer, 'f7', `f${index + 1}`])
  }
  const page38Puzzle03 = puzzles.get('page-38-puzzle-03')
  assert.deepEqual(
    [page38Puzzle03?.fen, page38Puzzle03?.answers],
    ['8/8/8/8/8/2k5/Q7/2r5 b - - 0 1', ['Rd1']],
  )
  const page38Puzzle09 = puzzles.get('page-38-puzzle-09')
  assert.deepEqual(
    [page38Puzzle09?.fen, page38Puzzle09?.answers],
    ['5k2/8/8/3K2R1/8/8/8/8 w - - 0 1', ['Ke6']],
  )
  assert.equal(new Chess(page38Puzzle09.fen).move(page38Puzzle09.answers[0]).san, 'Ke6')
  const page42Puzzle03 = puzzles.get('page-42-puzzle-03')
  assert.deepEqual(page42Puzzle03?.answers, ['Rd7+'])
  assert.equal(new Chess(page42Puzzle03.fen).move(page42Puzzle03.answers[0]).san, 'Rd7+')
  const page45Puzzle06 = puzzles.get('page-45-puzzle-06')
  assert.deepEqual(
    [page45Puzzle06?.fen, page45Puzzle06?.answers],
    ['k5q1/p4R2/1p1r4/8/8/1Q3P2/8/5K2 w - - 0 1', ['Rxa7+']],
  )
  assert.equal(new Chess(page45Puzzle06.fen).move(page45Puzzle06.answers[0]).san, 'Rxa7+')
  const page45Puzzle08 = puzzles.get('page-45-puzzle-08')
  assert.deepEqual(
    [page45Puzzle08?.fen, page45Puzzle08?.answers],
    ['8/8/2qkp3/4b3/3p4/4P3/4K3/Q5R1 b - - 0 1', ['d3+']],
  )
  assert.equal(new Chess(page45Puzzle08.fen).move(page45Puzzle08.answers[0]).san, 'd3+')
  assert.deepEqual(puzzles.get('page-50-puzzle-02')?.answers, ['Qd5'])
  assert.deepEqual(puzzles.get('page-51-puzzle-07')?.answers, ['e8=N+'])
  assert.deepEqual(puzzles.get('page-54-puzzle-08')?.answers, ['Qh4+'])
  assert.deepEqual(puzzles.get('page-55-puzzle-10')?.answers, ['Nxg3+'])
  assert.deepEqual(puzzles.get('page-56-puzzle-12')?.answers, ['Nf3+'])
})

test('Mastering Defensive Technique contains 500 puzzles with playable book solutions', async (t) => {
  const { db, query } = database(t)
  const migrationDirectory = new URL('../migrations/', import.meta.url)
  for (const migration of readdirSync(migrationDirectory)
    .filter((name) => name.endsWith('.sql') && name > '0002_seed_puzzles.sql')
    .sort()) {
    db.exec(readFileSync(new URL(migration, migrationDirectory), 'utf8'))
  }

  const catalog = await readPuzzleCatalog(query)
  const book = catalog.find(({ slug }) => slug === 'mastering-defensive-technique')
  assert.ok(book)
  const chapters = [
    ['Run!', 100],
    ['Getting Out of Check', 60],
    ['Protect Each Other!', 60],
    ['Avoid Checkmate!', 60],
    ['Counterattack!', 60],
    ['Escaping by Stalemate', 40],
    ['Escaping by Perpetual Check', 20],
    ['Stop the Promotion!', 20],
    ['Avoid Being Trapped!', 20],
    ['Various Saving Moves', 60],
  ]
  assert.deepEqual(book.sections.map(({ title }) => title), chapters.map(([title]) => title))
  assert.deepEqual(book.puzzles.map(({ workbookPuzzleNumber }) => workbookPuzzleNumber),
    Array.from({ length: 500 }, (_, index) => index + 1))
  assert.equal(new Set(book.puzzles.map(({ id }) => id)).size, 500)

  const puzzle16 = book.puzzles.find(({ workbookPuzzleNumber }) => workbookPuzzleNumber === 16)
  assert.equal(puzzle16?.playThrough, true)
  assert.deepEqual(puzzle16?.solutionLines, [['Qf4', 'Qxf4', 'Bxf4']])

  let nextNumber = 1
  for (const [index, section] of book.sections.entries()) {
    const [title, count] = chapters[index]
    const chapterPuzzles = section.puzzles
    assert.deepEqual(chapterPuzzles.map(({ workbookPuzzleNumber }) => workbookPuzzleNumber),
      Array.from({ length: count }, (_, offset) => nextNumber + offset), title)
    nextNumber += count
  }

  let solutionCount = 0
  for (const puzzle of book.puzzles) {
    const label = `Puzzle ${puzzle.workbookPuzzleNumber}`
    assert.equal(puzzle.allowAnalysis, false, label)
    assert.ok(puzzle.answers?.length, label)
    const position = new Chess(puzzle.fen)
    const waitingColor = position.turn() === 'w' ? 'b' : 'w'
    const waitingKing = position.findPiece({ type: 'k', color: waitingColor })[0]
    assert.equal(position.isAttacked(waitingKing, position.turn()), false, label)

    const lines = puzzle.solutionLines ?? puzzle.answers.map((move) => [move])
    assert.deepEqual(new Set(lines.map(([firstMove]) => firstMove)), new Set(puzzle.answers), label)
    for (const line of lines) {
      if (line.length > 1) assert.equal(puzzle.playThrough, true, label)
      const game = new Chess(puzzle.fen)
      for (const move of line) {
        assert.doesNotThrow(() => game.move(move, { strict: true }), `${label}, ${line.join(' ')}`)
      }
      solutionCount += 1
    }
  }
  t.diagnostic(`Replayed ${solutionCount} stored answer lines across 500 positions`)
})
