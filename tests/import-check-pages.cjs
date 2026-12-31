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
    const warning = p.getByText(/You played Stockfish’s first choice, Qh4#/)
    await warning.waitFor()
    await btn('Exclude flagged moves').click()
    await btn('Save 2 reviewed games and 1 training position').waitFor()
    const include = p.locator('li').filter({ has: warning }).getByRole('checkbox')
    assert(!(await include.isChecked()))
    await include.check()
    await save.waitFor()
    assert(await save.isEnabled())
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await btn('Cancel import').click()
    await p.setViewportSize({ width: 390, height: 880 })
    await upload(manual)
    await p.getByLabel('Add my move numbers').fill('2')
    await btn('Add and analyze').tap()
    await warning.waitFor()
    assert.equal(await p.getByLabel('Best move in UCI').inputValue(), 'd8h4')
    await p.getByLabel('Best move in UCI').fill('b8c6')
    assert(await warning.isVisible())
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await btn('Cancel import').tap()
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
    await p.getByText(/Stockfish found no matches/).waitFor()
    assert.equal(await warning.count(), 0)
    await btn('Cancel import').tap()

    const worker = '**/stockfish-19-lite-single.js'
    await p.route(worker, (route) =>
      route.fulfill({ contentType: 'text/javascript', body: 'throw Error("Test engine failure")' }),
    )
    await upload(reviewed)
    await p.getByText(/Stockfish is unavailable/).waitFor()
    assert(await save.isEnabled())
    await btn('Cancel import').tap()
    await p.unroute(worker)
    assert.deepEqual(errors.splice(0), ['Test engine failure'])

    await upload(reviewed)
    await btn('Stop checking').tap()
    await p.getByText(/Check stopped/).waitFor()
    assert(await save.isEnabled())
    await btn('Retry check').tap()
    await warning.waitFor()
    await btn('Exclude flagged moves').tap()
    await btn('Save 2 reviewed games and 1 training position').tap()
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
    assert.deepEqual(errors, [])
    console.log('Import checks passed on desktop and mobile')
  } finally {
    await browser.close()
  }
})()
