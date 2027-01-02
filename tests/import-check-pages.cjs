// Run only against an isolated local Pages preview. Uses the bundled Stockfish worker.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')

const base = 'http://127.0.0.1:8793'
const fixture = readFileSync('tests/fixtures/chessbase-review-3.1.pgn', 'utf8')
// The played move mates, although the PGN mistakenly credits only Nc6.
const reviewed = fixture
  .replace('4 log MT T2 b8c6', '4 log MT T2 d8h4')
  .replace('b8c6","Try again.",0', 'b8c6","Good.",10')
  .replace('d8h4","Good. 2...Qh4#. Engine evaluation: mate in 1 for you.",10', 'd8h4","Try again.",0')
  .replace('2... Nc6 ( 2... Qh4# )', '2... Qh4# ( 2... Nc6 )')
const manual = '[White "Guest"]\n[Black "Player"]\n[GRSide "Black"]\n\n1. f3 e5 2. g4 Qh4# 0-1'

;(async () => {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const p = await browser.newPage({ hasTouch: true })
    await p.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: {
        writeText: async value => { window.copiedFen = value },
      } })
    })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    p.setDefaultTimeout(10000)
    const claim = await p.request.post(base + '/api/players/claim', {
      data: { handle: 'qa' + crypto.randomUUID().slice(0, 8), pin: crypto.randomUUID() },
    })
    assert.equal(claim.status(), 201)
    const btn = (name) => p.getByRole('button', { name, exact: true })
    const upload = async (pgn) => {
      await btn('Import PGN').click()
      await p.locator('input[type=file]').setInputFiles({
        name: 'review.pgn',
        mimeType: 'text/plain',
        buffer: Buffer.from(pgn),
      })
    }
    await p.goto(base + '/mistake-library/')
    await upload(reviewed)
    const save = btn('Save 2 reviewed games and 2 training positions')
    await btn('Stop checking').waitFor()
    assert(await save.isDisabled())
    const warning = p.getByText(/matches Stockfish’s first choice and will be skipped/)
    const skipped = p.getByText('Skipped 1 move that matched Stockfish’s first choice.', { exact: true })
    await warning.waitFor()
    const filteredSave = btn('Save 2 reviewed games and 1 training position')
    await filteredSave.waitFor()
    assert.equal(await p.locator('li').filter({ has: warning }).getByRole('checkbox').count(), 0)
    assert.equal(await btn('Exclude flagged moves').count(), 0)
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await btn('Cancel import').click()

    const worker = '**/stockfish-19-lite-single.js'
    await p.route(worker, (route) =>
      route.fulfill({ contentType: 'text/javascript', body: 'throw Error("Test engine failure")' }),
    )
    await upload(reviewed)
    await p.getByText(/Stockfish is unavailable/).waitFor()
    assert(await save.isEnabled())
    await btn('Cancel import').click()
    await p.unroute(worker)
    assert.deepEqual(errors.splice(0), ['Test engine failure'])

    await p.setViewportSize({ width: 390, height: 880 })
    await upload(manual)
    await p.getByLabel('Add my move numbers').fill('2')
    await btn('Add and analyze').tap()
    await warning.waitFor()
    assert.equal(await p.getByLabel('Best move in UCI').count(), 0)
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await btn('Save 1 reviewed game and 0 training positions').tap()
    await skipped.waitFor()
    await p.getByText(/Training positions skipped · 1/).waitFor()
    const standalone = `[Event "Example"]
[SetUp "1"]
[FEN "rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2"]
[ThinkingError "T2"]

2... Qh4# 0-1`
    await upload(standalone)
    await p.getByText(/Enter the original move to check/).waitFor()
    assert.equal(await warning.count(), 0)
    const played = p.getByLabel(/Confirm played move/)
    await played.fill('d8h4')
    await warning.waitFor()
    await played.fill('b8c6')
    await btn('Save 1 training position').waitFor()
    assert.equal(await warning.count(), 0)
    await played.fill('d8h4')
    await btn('Finish import').tap()
    await skipped.waitFor()
    await p.getByText(/Training positions skipped · 1/).waitFor()

    await upload(reviewed)
    await btn('Stop checking').tap()
    await p.getByText(/Check stopped/).waitFor()
    assert(await save.isEnabled())
    await btn('Retry check').tap()
    await warning.waitFor()
    await filteredSave.tap()
    await skipped.waitFor()
    // The PGN also contains one unselected practice question.
    await p.getByText(/Training positions skipped · 2/).waitFor()
    await p
      .getByRole('region', { name: 'Mistake log' })
      .getByText('Missed opportunity', { exact: true })
      .last()
      .waitFor()
    const log = await p.request.post(base + '/api/mistakes', { data: { action: 'log' } })
    const result = await log.json()
    assert.deepEqual(
      result.entries.map((row) => row.played),
      ['Nc3'],
    )
    await upload('[White "Player"]\n[Black "Guest2"]\n[GRSide "White"]\n\n1. f3 e5 2. g4 Qh4# 0-1')
    const moves = p.getByLabel('Add my move numbers')
    const analyze = btn('Add and analyze')
    await moves.fill('1 First\n1 Again')
    await analyze.tap()
    await p.getByText(/Combine your comments/).waitFor()
    await moves.fill('3')
    await analyze.tap()
    await p.getByText(/You did not play move 3/).waitFor()
    const note = "I didn't see 2... Qh4#, mate in 1."
    await moves.fill('1\n\n2 ' + note)
    assert(await btn('Save 1 reviewed game and 0 training positions').isDisabled())
    await analyze.tap()
    const comments = p.getByLabel('Comment (optional)')
    assert.equal(await comments.nth(1).inputValue(), note)
    await comments.nth(1).fill(note + ' Ouch!')
    const saveNotes = btn('Save 1 reviewed game and 2 training positions')
    await saveNotes.waitFor()
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await saveNotes.tap()
    await p.getByText(/Self-identified mistakes added · 2/).waitFor()
    const saved = await p.request.post(base + '/api/mistakes', { data: { action: 'log' } })
    const { entries } = await saved.json()
    assert.equal(entries.length, 3)
    assert.equal(entries.find(row => row.played === 'g4').notes, note + ' Ouch!')
    assert.equal(entries.find(row => row.played === 'g4').source, 'self')
    assert.equal(entries.find(row => row.played === 'f3').notes, '')
    const libraryLog = async () => (await (await p.request.post(base + '/api/mistakes', {
      data: { action: 'log' },
    })).json()).entries
    const analysis = async (op, fields = {}) => {
      const response = await p.request.post(base + '/api/mistakes', { data: { action: 'analysis', op, ...fields } })
      assert(response.ok())
      return response.json()
    }
    // A missed mate and a material blunder count for Performance with no saved positions.
    await upload('[White "Guest3"]\n[Black "Player"]\n[GRSide "Black"]\n[Date "2026.11.04"]\n\n1. f3 e5 2. g4 Nc6 *')
    await btn('Save 1 reviewed game and 0 training positions').tap()
    await p.getByText('Performance analysis complete.', { exact: true }).waitFor({ timeout: 60000 })
    await upload('[White "Player"]\n[Black "Guest4"]\n[GRSide "White"]\n[Date "2026.11.05"]\n\n1. e4 e5 2. Qh5 Nc6 3. Qxe5+ Nxe5 *')
    await btn('Save 1 reviewed game and 0 training positions').tap()
    await p.getByText('Performance analysis complete.', { exact: true }).waitFor({ timeout: 60000 })
    assert.equal((await libraryLog()).length, entries.length)
    const { games } = await analysis('status')
    const mateGame = games.find(game => game.opponent === 'Guest3')
    const materialGame = games.find(game => game.opponent === 'Guest4')
    const mateDetail = await analysis('detail', { id: mateGame.id })
    const materialDetail = await analysis('detail', { id: materialGame.id })
    const missedMate = mateDetail.moves.find(move => move.playedSan === 'Nc6')
    assert.equal(missedMate.reason, 'missed mate')
    assert(materialDetail.moves.some(move => move.playedSan === 'Qxe5+' && move.grade === 'Blunder'))
    const savedNote = 'I missed checkmate in one with 2...Qh4#.'
    await analysis('logMove', {
      id: mateGame.id, ply: missedMate.ply,
      value: { source: 'engine', type: 'MT', thinking: 'T2', notes: savedNote },
    })
    await p.reload()
    await btn('Guest3').tap()
    const comment = p.getByRole('textbox', { name: 'Comment', exact: true })
    const type = p.getByRole('combobox', { name: 'Mistake type' })
    const thinking = p.getByRole('combobox', { name: 'Thinking error' })
    const review = p.getByRole('region', { name: 'Analyze position' })
    const arrow = (path, color) => review.locator(`marker[id$="-${path}"] polygon[fill="${color}"]`)
    const checkArrows = async () => {
      await arrow('g2-g4', '#e58b09').waitFor({ state: 'attached' })
      assert.equal(await arrow('b8-c6', '#b91c1c').count(), 1)
      assert.equal(await arrow('d8-h4', '#047857').count(), 1)
    }
    await comment.waitFor()
    assert.equal(await comment.inputValue(), savedNote)
    for (const width of [390, 1366]) {
      await p.setViewportSize({ width, height: 900 })
      await checkArrows()
      await btn('Copy FEN').tap()
      await btn('FEN copied').waitFor()
      assert.equal(await p.evaluate(() => window.copiedFen), 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2')
      await btn('Played Nc6').tap()
      await arrow('b8-c6', '#e58b09').waitFor({ state: 'attached' })
      assert.equal(await arrow('d8-h4', '#047857').count(), 0)
      await btn('Copy FEN').tap()
      await btn('FEN copied').waitFor()
      assert.equal(await p.evaluate(() => window.copiedFen), 'r1bqkbnr/pppp1ppp/2n5/4p3/6P1/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3')
      await btn('Reset board').tap()
      await checkArrows()
      const editor = await type.boundingBox()
      const board = await btn('Played Nc6').boundingBox()
      assert(width === 390 ? editor.y > board.y : editor.x > board.x + board.width)
      const labels = width === 390 ? ['CE', 'T3'] : ['MT', 'T2']
      await type.selectOption(labels[0])
      await thinking.selectOption(labels[1])
      await comment.fill('Reviewed at ' + width)
      await btn('Save changes').tap()
      await btn('Guest3').tap()
      await comment.waitFor()
      assert.equal(await comment.inputValue(), 'Reviewed at ' + width)
      assert.equal(await type.inputValue(), labels[0])
      assert.equal(await thinking.inputValue(), labels[1])
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    assert.deepEqual(errors, [])
    console.log('Import checks passed on desktop and mobile')
  } finally {
    await browser.close()
  }
})()
