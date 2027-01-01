// Run only against an isolated local Pages database with the bundled Stockfish worker.
const { chromium } = require('playwright-core'),
  assert = require('node:assert/strict')
;(async () => {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    for (const [width, training] of [
      [1280, false],
      [390, false],
      [1280, true],
      [390, true],
    ]) {
      const ctx = await browser.newContext({
        baseURL: 'http://127.0.0.1:8793',
        viewport: { width, height: 900 },
        colorScheme: training ? 'dark' : 'light',
      })
      async function post(data, url = '/api/mistakes') {
        const r = await ctx.request.post(url, { data })
        const val = await r.json()
        assert(r.ok(), JSON.stringify(val).slice(0, 160))
        return val
      }
      await post(
        { handle: 'rook' + String(Date.now()).slice(-7), pin: crypto.randomUUID() },
        '/api/players/claim',
      )
      const pgn =
        '[Event "Training"]\n[White "Player"]\n[Black "Guest"]\n[Result "*"]\n\n1. e4 e5 2. Ba6 Nxa6 *'
      const result = await post({
        action: 'import',
        files: [{ name: 'demo.pgn', pgn }],
        selection: [{ index: 0, side: 'w', rows: [{ ply: 3, type: 'HP', thinking: 'T3', answer: 'f1c4' }] }],
      })
      assert.equal(result.positionsSaved, 1, JSON.stringify(result))
      const p = await ctx.newPage(),
        errors = []
      p.on('console', (m) => {
        if (['error', 'warning'].includes(m.type())) errors.push(m.text().slice(0, 120))
      })
      p.on('pageerror', (e) => errors.push(e.message))
      p.setDefaultTimeout(15000)
      const btn = (name) => p.getByRole('button', { name, exact: true }).first()
      const shot = async (name) => {
        assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        if (process.env.CB_SHOTS)
          await p.screenshot({
            path:
              process.env.CB_SHOTS + '/' + name + (training ? '-training-' : '-library-') + width + '.png',
          })
      }
      p.on('dialog', async (dialog) => {
        errors.push(dialog.message())
        await dialog.dismiss()
      })
      const daily = training ? null : await post({ action: 'start', mode: 'daily', limit: 1 })
      if (training) await p.goto('/performance/training/')
      else {
        await p.goto('/')
        await p.goto('/mistake-library/')
        await p.getByRole('button', { name: /^Practice$/ }).click()
      }
      if (training) {
        await p.getByRole('link', {name: 'Practice mistakes'}).click()
        await btn('Start practice').click()
        await p.locator('.practice-session').waitFor()
        assert.equal(await p.getByRole('link', { name: 'Back to list' }).count(), 0)
        await p.goBack()
        await btn('Start practice').waitFor()
        await p.goBack()
        await p.getByRole('link', {name: 'Practice mistakes'}).click()
        await btn('Start practice').click()
      }
      else {
        await btn('Start practice').waitFor()
        assert.equal(await btn('Resume practice').count(), 0)
        await p.getByText('Practice filters', { exact: true }).click()
        await p.getByLabel('Opponent', { exact: true }).fill('Gue')
        assert.equal(await p.getByLabel('Mode', { exact: true }).count(), 0)
        const shortcut = btn('Practice this position')
        await shortcut.scrollIntoViewIfNeeded()
        const scroll = await p.evaluate(() => window.scrollY)
        await shortcut.click()
        await p.locator('.practice-session').waitFor()
        assert.equal(await p.getByRole('link', { name: 'Back to list' }).count(), 0)
        await p.goBack()
        await p.getByLabel('Opponent', { exact: true }).waitFor()
        assert.equal(await p.getByLabel('Opponent', { exact: true }).inputValue(), 'Gue')
        await p.waitForFunction((y) => Math.abs(window.scrollY - y) < 3, scroll)
        await p.goForward()
        await btn('Show answer').waitFor()
        await p.goBack()
        await shortcut.waitFor()
        await p.getByRole('region', { name: 'Matching mistakes' }).locator('li button').first().click()
        await btn('Back to library').waitFor()
        await p.goBack()
        await p.getByLabel('Opponent', { exact: true }).waitFor()
        assert.equal(await p.getByLabel('Opponent', { exact: true }).inputValue(), 'Gue')
        await btn('Practice this position').click()
      }
      const review = p.locator('.practice-session').getByText('Review', { exact: true })
      await p.locator('.practice-session').waitFor()
      const category = p.getByRole('status').getByText('Hanging a piece')
      await p.getByText('Find the best move', { exact: true }).waitFor()
      await shot('start')
      await p.getByRole('group', { name: /last move e7 to e5/ }).waitFor()
      assert.equal(await p.locator('[stroke="#e58b09"]').count(), 0)
      assert.equal(await p.locator('.practice-session a').count(), 0)
      assert.equal(await p.getByPlaceholder('e2e4').isVisible(), false)
      assert.equal(await review.count(), 0)
      assert.equal(await p.getByPlaceholder('e2e4').count(), 0)
      assert.equal(await category.count(), 0)
      assert.equal(await p.getByLabel('Stockfish evaluation').count(), 0)
      async function move(uci) {
        await p.locator('[data-square="' + uci.slice(0, 2) + '"]').click()
        await p.locator('[data-square="' + uci.slice(2) + '"]').click()
      }
      await move('f1a6')
      await p.getByText('Incorrect', { exact: true }).waitFor()
      await shot('mistake')
      await p.getByText('Ba6 is a mistake.').waitFor()
      assert.doesNotMatch(await p.locator('.practice-session').innerText(), /Pause|End session/)
      assert.equal(await category.count(), 0)
      assert.equal(await btn('Show me').count(), 0)
      assert.equal(await btn('Play best move').count(), 0)
      assert.doesNotMatch(await p.locator('.practice-session').innerText(), /Bc4|T3|Nxa6/)
      await btn('Analyze').click()
      await btn('Best Bc4').waitFor()
      await btn('Best Bc4').click()
      await p.goBack()
      await p.locator('[data-square="a6"] [data-piece="wB"]').waitFor()
      await btn('Try again').click()
      await p.getByText('Find the best move', { exact: true }).waitFor()
      assert.equal(await category.count(), 0)
      await move('g1f3')
      await p.getByText('That’s also a good move!').waitFor()
      assert.equal(await category.count(), 0)
      await shot('alternative')
      await btn('Retire position').click()
      await btn('Retired · Undo').click()
      await btn('Retire position').waitFor()
      await btn('Analyze').click()
      await btn('Play best move').waitFor()
      const board = p.locator('.practice-session')
      const pieces = () => board.locator('[data-piece]').evaluateAll(nodes =>
        nodes.map(n => n.closest('[data-square]').dataset.square + n.dataset.piece).sort())
      const evaluation = board.getByLabel('Stockfish evaluation')
      await evaluation.waitFor()
      assert.equal(await board.getByText(/Eval from your side/).count(), 0)
      assert.equal(await board.getByLabel('Always show White on bottom').count(), 0)
      const before = await pieces()
      await btn('Play best move').click()
      await p.getByText('Play either side · White to move').waitFor()
      await p.waitForFunction((initial) => {
        const pieces = [...document.querySelectorAll('.practice-session [data-piece]')]
          .map(node => node.closest('[data-square]').dataset.square + node.dataset.piece).sort()
        return JSON.stringify(pieces) !== JSON.stringify(initial)
      }, before)
      await shot('engine-move')
      await btn('Undo').click()
      await p.getByText('Play either side · Black to move').waitFor()
      await p.waitForFunction((initial) => {
        const pieces = [...document.querySelectorAll('.practice-session [data-piece]')]
          .map(node => node.closest('[data-square]').dataset.square + node.dataset.piece).sort()
        return JSON.stringify(pieces) === JSON.stringify(initial)
      }, before)
      await move('a7a6')
      await p.getByText('Play either side · White to move').waitFor()
      await btn('Play best move').click()
      await p.getByText('Play either side · Black to move').waitFor()
      await btn('Undo').click()
      await p.getByText('Play either side · White to move').waitFor()
      await move('d2d4')
      await p.getByText('Play either side · Black to move').waitFor()
      await btn('Undo').click()
      await btn('Undo').click()
      await board.locator('[data-square="a7"] [data-piece="bP"]').waitFor()
      assert.deepEqual(await pieces(), before)
      await btn('Saved Bc4').click()
      await p.getByRole('group', { name: /last move f1 to c4/ }).waitFor()
      await btn('My move Nf3').click()
      await p.getByRole('group', { name: /last move g1 to f3/ }).waitFor()
      await btn('Played Ba6').click()
      assert.equal(await p.getByText('That’s also a good move!').isVisible(), false)
      await btn('Show me').click()
      await p.getByText('Black replies Nxa6').waitFor()
      await btn('Back to my move').click()
      await btn('My move Nf3').click()
      await p.getByText('That’s also a good move!').waitFor()
      await p.getByLabel('Stockfish evaluation').waitFor()
      await btn('Reset').click()
      await p.getByText('Starting position', { exact: true }).waitFor()
      await move('f1c4')
      await p.getByRole('group', { name: /last move f1 to c4/ }).waitFor()
      await btn('Undo').click()
      await p.getByText('Starting position', { exact: true }).waitFor()
      await btn('Return to practice').click()
      await btn('Analyze').waitFor()
      assert.equal(await btn('Play best move').count(), 0)
      if (training) {
        await btn('Finish').click()
        await btn('Start practice').waitFor()
        assert.equal(await p.getByText('Practice summary').count(), 0)
      } else {
        await p.goBack()
        await p.getByLabel('Opponent', { exact: true }).waitFor()
        assert.equal(await p.getByLabel('Opponent', { exact: true }).inputValue(), 'Gue')
        assert.deepEqual(await post({ action: 'practice', step: 'resume' }), daily)
        await btn('Start practice').click()
        await btn('Show answer').waitFor()
        await p.goBack()
        await btn('Start practice').waitFor()
        assert.equal(await btn('Resume practice').count(), 0)
        await btn('Start practice').click()
        await btn('Show answer').click()
        await btn('Finish').click()
        await btn('Start practice').click()
        await btn('Show answer').waitFor()
        await move('f1a6')
        await btn('Try again').waitFor()
        await btn('Finish').click()
        await btn('Start practice').click()
        await btn('Show answer').waitFor()
        await move('f1a6')
        await btn('Try again').waitFor()
        await btn('Show answer').click()
        await p.getByText('Solution revealed').waitFor()
        assert.equal(await category.count(), 0)
        await p.getByRole('group', { name: /last move f1 to c4/ }).waitFor()
        assert.equal(await p.getByText(/Next review|Practice only/).count(), 0)
        await p.goBack()
        await p.getByLabel('Opponent', { exact: true }).waitFor()
        assert.equal(await p.getByLabel('Opponent', { exact: true }).inputValue(), 'Gue')
        await p.goBack()
        await p.waitForURL('http://127.0.0.1:8793/')
      }
      if (!training && width === 1280) {
        const blackPgn =
          '[Event "Orientation"]\n[White "Orientation test"]\n[Black "Player"]\n[Result "*"]\n\n1. d4 e5 *'
        const black = await post({
          action: 'import',
          files: [{ name: 'orientation.pgn', pgn: blackPgn }],
          selection: [{ index: 0, side: 'b', rows: [{ ply: 2, type: 'HP', thinking: 'T3', answer: 'd7d5' }] }],
        })
        assert.equal(black.positionsSaved, 1)
        await p.addInitScript(() => localStorage.setItem('chessbadger.always-white-on-bottom.v1', 'true'))
        await p.goto('/mistake-library/#practice')
        const row = p.locator('li').filter({ hasText: 'Orientation test' })
        await row.getByRole('button', { name: 'Practice this position' }).click()
        const board = p.locator('.practice-session')
        await board.locator('[data-square="h1"]').waitFor()
        assert.equal(await board.locator('[data-square]').first().getAttribute('data-square'), 'h1')
        assert.equal(await board.getByLabel('Always show White on bottom').count(), 0)
      }
      assert.deepEqual(errors, [])
      console.log('Practice review passed', training ? 'training' : 'library', width)
      await ctx.close()
    }
  } finally {
    await browser.close()
  }
})()
