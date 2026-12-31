// Opt-in real engine test. Run only against the isolated local preview described in README.
const { chromium } = require('playwright-core'),
  assert = require('node:assert/strict')
;(async () => {
  const browser = await chromium.launch({ channel: 'chrome' })
  const base = 'http://127.0.0.1:8793'
  console.log('Chrome', browser.version())
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, hasTouch: true })
  const p = await ctx.newPage()
  const btn = (name) => p.getByRole('button', { name, exact: true }).first()
  const post = async (url, data) => {
    const res = await ctx.request.post(base + '/api/' + url, { data })
    return [res.status(), await res.json()]
  }
  const status = async () => (await post('mistakes', { action: 'analysis', op: 'status' }))[1]
  p.on('console', (m) => {
    if (['warning', 'error'].includes(m.type())) console.log(m.type(), m.text().slice(0, 130))
  })
  const exceptions = []
  p.on('pageerror', (e) => exceptions.push(e.name))
  const checkWidth = async () => assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  p.setDefaultTimeout(8000)
  try {
    const handle = 'qa' + Date.now().toString().slice(-9)
    assert.equal((await post('players/claim', { handle, pin: crypto.randomUUID() }))[0], 201)
    await p.goto(base + '/mistake-library/')
    console.log(p.url(), await p.title())
    await btn('Import PGN').click()
    const pgn =
      '[White "Visitor"]\n[Black "Test"]\n[TimeControl "900+10"]\n[GRVersion "1"]\n[GRSide "White"]\n\n1. e4 {[%emt 0:00:05]} e5 2. Nf3 {[%emt 0:00:03.60]} Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Nb8 10. d4 Nbd7 11. c4 c6 12. Nc3 Bb7 13. Be3 *'
    await p.locator('input[type=file]').setInputFiles([
      { name: 'example-review.pgn', mimeType: 'text/plain', buffer: Buffer.from(pgn) },
      {
        name: 'sample-review.pgn',
        mimeType: 'text/plain',
        buffer: require('fs').readFileSync('tests/fixtures/chessbase-review-3.1.pgn'),
      },
    ])
    const start = Date.now()
    await btn('Save 3 reviewed games and 2 training positions').click()
    await p.getByText(/Self-identified mistakes added/).waitFor()
    assert.equal(await btn('Game analysis').count(), 0)
    console.log('import ms', Date.now() - start)
    await p.goto(base + '/performance/')
    await btn('Detailed Analysis').click()
    await btn('Manage analysis').press('Enter')
    await checkWidth()
    for (let i = 0; i < 50; i++) {
      const s = await status()
      if (s.summary.games === 3 || s.games.some((g) => g.state === 'failed')) {
        console.log('elapsed', Date.now() - start, s.summary)
        break
      }
      await p.waitForTimeout(350)
    }
    await p.reload()
    await p.setViewportSize({ width: 390, height: 844 })
    await btn('Manage analysis').tap()
    await checkWidth()
    await btn('View moves').tap()
    await btn('Show board').tap()
    await p
      .getByText(/Original position/)
      .first()
      .waitFor()
    await checkWidth()
    await btn('Hide analysis').tap()
    await p.goto(base + '/mistake-library/')
    await p.getByRole('button', {name: /^Practice ·/}).tap()
    await btn('Start practice').tap()
    await btn('Show solution').waitFor()
    assert.equal(await btn('View moves').count(), 0)
    // The shuffled first position may be an engine finding with no PGN hints.
    if (await btn('Hint 1').isVisible()) await btn('Hint 1').tap()
    await btn('Show solution').tap()
    await p.getByText('Solution revealed').waitFor()
    console.log('practice passes')
    await p.goto(base + '/performance/')
    await btn('Detailed Analysis').click()
    await btn('Manage analysis').click()
    assert.equal((await status()).summary.moves, 18)
    const testGame = (await status()).games.find((g) => g.opponent === 'Test')
    const saved = (await post('mistakes', { action: 'analysis', op: 'detail', id: testGame.id }))[1]
    assert.equal(saved.timing.readings[2].elapsed, 3600)
    assert.equal(saved.moves.length, 13)
    assert(saved.moves.every((m) => m.best.line.length && m.playedUci === m.played.line[0]))
    await btn('Pause analysis').tap()
    await btn('Resume analysis').waitFor()
    const row = p.locator('article').filter({ hasText: 'Test' })
    await row.getByText('Reanalyze').tap()
    await row.getByText(/previous run counted/).waitFor()
    await p.reload()
    await btn('Manage analysis').tap()
    await btn('Resume analysis').waitFor()
    assert.equal((await status()).summary.moves, 18)
    console.log('paused across reload')
    await p.route('**/stockfish-19-lite-single.js', (route) => route.abort())
    await btn('Resume analysis').tap()
    await p
      .getByText(/Engine failed/)
      .first()
      .waitFor()
    await p.unroute('**/stockfish-19-lite-single.js')
    assert.equal((await status()).summary.games, 3)
    await btn('Retry failed').tap()
    await p.waitForResponse((r) => r.url().endsWith('mistakes') && r.request().postDataJSON().op === 'save')
    await p.reload()
    assert((await status()).games.find((g) => g.id === testGame.id).progress >= 4)
    await btn('Manage analysis').tap()
    await row.getByText('Reanalyze').waitFor({ timeout: 35000 })
    console.log('resumed after interruption')
    const other = await ctx.newPage()
    await other.goto(base + '/players/' + handle)
    await other.getByRole('button', { name: 'Sign out' }).waitFor()
    await Promise.all([
      p.waitForResponse((r) => r.url().endsWith('mistakes') && r.request().postDataJSON().op === 'work'),
      row.getByText('Reanalyze').tap(),
    ])
    await other.getByRole('button', { name: 'Sign out' }).click()
    await p.getByText(/Sign in or claim a name/).waitFor()
    assert.equal((await post('mistakes', { action: 'analysis', op: 'status' }))[0], 401)
    console.log('cross-tab signout cleared data')
    await other.close()

    await p.goto(base + '/puzzles?collection=steps-2-workbook&puzzle=1')
    await p.waitForURL('**/puzzle/**')
    await p.getByText('Interactive chessboard').first().waitFor({ state: 'attached' })
    assert.deepEqual(exceptions, [])
  } finally {
    await browser.close()
  }
})()
