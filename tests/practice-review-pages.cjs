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
      if (training) await p.goto('/performance/training/')
      else {
        await p.goto('/mistake-library/')
        await p.getByRole('button', { name: /^Practice ·/ }).click()
      }
      await btn("Start Today's Practice").click()
      async function move(uci) {
        await p.getByPlaceholder('e2e4').fill(uci)
        await btn('Play move').click()
      }
      await move('f1a6')
      await p.getByText(/taking your bishop on a6/).waitFor()
      await p.getByText(/T3 · Missed/).waitFor()
      await shot('mistake')
      await btn('Show me').click()
      await p.getByRole('group', { name: /last move b8 to a6/ }).waitFor()
      await shot('reply')
      await btn('Back to my move').click()
      await p.getByRole('group', { name: /last move f1 to a6/ }).waitFor()
      await btn('Retry').click()
      await move('g1f3')
      await p.getByText('That’s also a good move!').waitFor()
      await shot('alternative')
      await btn('Saved Bc4').click()
      await p.getByRole('group', { name: /last move f1 to c4/ }).waitFor()
      await btn('My move Nf3').click()
      await p.getByRole('group', { name: /last move g1 to f3/ }).waitFor()
      await btn('Finish').click()
      await p.getByText(/1 of 1 solved · 0 first-try successes/).waitFor()
      assert.deepEqual(errors, [])
      console.log('Practice review passed', training ? 'training' : 'library', width)
      await ctx.close()
    }
  } finally {
    await browser.close()
  }
})()
