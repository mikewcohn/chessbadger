// Run only against an isolated local Pages database.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
;(async () => {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    for (const width of [1280, 390]) {
      const ctx = await browser.newContext({
        baseURL: 'http://127.0.0.1:8793',
        viewport: { width, height: 900 },
        colorScheme: width === 390 ? 'dark' : 'light',
      })
      const post = async (data, url = '/api/mistakes') => {
        const r = await ctx.request.post(url, { data })
        const v = await r.json()
        assert(r.ok(), v.error)
        return v
      }
      await post(
        { handle: 'rook' + String(Date.now()).slice(-7), pin: crypto.randomUUID() },
        '/api/players/claim',
      )
      const pgn =
        '[Event "Training"]\n[Date "2026.12.20"]\n[TimeControl "900+10"]\n[White "Player"]\n[Black "Guest"]\n[Result "*"]\n\n1. e4 e5 2. h3 Nc6 3. a3 Nf6 4. b3 d6 5. d3 Be7 *'
      const saved = await post({
        action: 'import',
        files: [{ name: 'demo.pgn', pgn }],
        selection: [
          {
            index: 0,
            side: 'w',
            rows: [
              { ply: 3, type: 'MC', thinking: 'T2', answer: 'g1f3' },
              { ply: 5, type: 'MC', thinking: 'T2', answer: 'f1c4' },
              { ply: 7, type: 'MC', thinking: 'T2', answer: 'g1f3' },
              { ply: 9, type: 'MC', thinking: 'T2', answer: 'g1f3' },
            ],
          },
        ],
      })
      assert.equal(saved.positionsSaved, 4, JSON.stringify(saved))
      const daily = await post({ action: 'start', mode: 'daily', limit: 4 })
      const p = await ctx.newPage()
      p.setDefaultTimeout(9000)
      const errors = []
      p.on('dialog', async (dialog) => {
        errors.push(dialog.message())
        await dialog.dismiss()
      })
      p.on('pageerror', (e) => errors.push(e.message))
      p.on('console', (m) => {
        if (['error', 'warning'].includes(m.type())) errors.push(m.text().slice(0, 160))
      })
      const btn = (name) => p.getByRole('button', { name, exact: true }).first()
      const shot = async (label) => {
        assert(
          await p.evaluate(() =>
            [document.documentElement, ...document.querySelectorAll('dialog[open]')].every(
              (el) => el.scrollWidth <= el.clientWidth + 1,
            ),
          ),
        )
        if (process.env.CB_SHOTS)
          await p.screenshot({ path: process.env.CB_SHOTS + '/' + label + width + '.png' })
      }
      const move = async (uci) => {
        for (const square of [uci.slice(0, 2), uci.slice(2)])
          await p.locator('[data-square="' + square + '"]').click()
      }
      const practice = p.locator('.practice-session')
      const reportLink = p.getByRole('link', { name: 'Back to report', exact: true })
      const gameLink = p.getByRole('link', { name: 'Back to game', exact: true })
      const ready = async () => {
        await p.locator('dialog[open]').waitFor({ state: 'detached' })
        await p.locator('.dashboard[aria-busy=false]').waitFor()
      }
      const verifyBack = async (trigger, { detail = false } = {}) => {
        await trigger.evaluate(el => el.scrollIntoView({ block: 'center' }))
        const y = await p.evaluate(() => window.scrollY)
        const period = await p.getByLabel('Period', { exact: true }).inputValue()
        await trigger.click()
        if (detail) await btn('Practice These Positions').click()
        await practice.waitFor()
        assert.equal(await reportLink.count(), 0)
        await p.goBack()
        await ready()
        await trigger.waitFor()
        assert.equal(await p.getByLabel('Period', { exact: true }).inputValue(), period)
        await p.waitForFunction(scroll => Math.abs(window.scrollY - scroll) < 3, y)
      }
      try {
        const noQueue = async () =>
          assert.doesNotMatch(await p.locator('body').innerText(), /coach|Resume practice|Resume \d+\/\d+|Today.s Practice|overdue|due today|due now|next review|mastery|mastered now/i)
        await p.goto('/')
        await p.locator('#library-stat strong').waitFor()
        assert.equal(await p.locator('#library-stat strong').innerText(), '4')
        assert.equal(await p.locator('#library-stat small').innerText(), 'From 1 game')
        await noQueue()
        await shot('home')
        await p.getByRole('link', { name: 'Browse mistakes' }).click()
        await p.getByText('Total mistakes').waitFor()
        await noQueue()
        await btn('Practice').click()
        await btn('Start practice').waitFor()
        await p.getByText('Practice filters', {exact:true}).click()
        await p.getByLabel('Opponent', { exact:true }).fill('Guest')
        await p.getByText('4 matching mistakes').waitFor()
        await noQueue()
        await shot('practice')
        await p.goto('/performance/training/')
        await p.locator('.puzzleSummary').waitFor()
        await noQueue()
        await shot('training')
        await btn('Detailed Analysis').click()
        await p.locator('.retention').waitFor()
        await noQueue()
        await shot('training-detail')
        await p.goto('/performance/')
        await btn('Detailed Analysis').click()
        await p.locator('.cards').waitFor()
        await noQueue()
        await shot('playing-detail')
        await btn('Overview').click()
        await btn('Review games').click()
        await btn('Review game').waitFor()
        await shot('expanded')
        const before = (await post({ action: 'tools', op: 'today' })).fresh
        const row = p.locator('.gameList > .row').filter({ hasText: 'Move 2' })
        await row.getByRole('button', { name: 'Review game' }).click()
        await btn('Better Nf3').waitFor()
        await shot('review')
        await btn('Previous move').click()
        await btn('Next move').click()
        await btn('Played h3').click()
        await p.locator('[data-square=h3] [data-piece=wP]').waitFor()
        await btn('Better Nf3').click()
        await btn('Show best move').click()
        await p.locator('[stroke="#1677df"]').first().waitFor()
        await move('a7a6')
        await btn('Undo').click()
        await btn('Reset').click()
        await btn('Next mistake').click()
        await btn('Better Bc4').waitFor()
        await btn('Previous mistake').click()
        await btn('Better Nf3').waitFor()
        await btn('Practice this position').click()
        await practice.waitFor()
        assert.equal(await gameLink.count(), 0)
        await p.goBack()
        await btn('Better Nf3').waitFor()
        await btn('Practice this position').click()
        await p.getByText('Find the best move').waitFor()
        await move('g1f3')
        await p.getByText('Correct!').waitFor()
        await btn('Analyze').click()
        assert.equal(await practice.locator('table, .coachFlag, input[type=text]').count(), 0)
        await move('a7a6')
        await p.getByText('Play either side · White to move').waitFor()
        await shot('explore')
        await btn('View source game').click()
        const source = p.getByRole('dialog', { name: 'Source game' })
        await source.locator('.pgn-board [data-square="a7"]').waitFor()
        assert.equal(await source.locator('select').count(), 0)
        assert(await source.locator('.pgn-board').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight))
        await shot('source')
        await source.getByRole('button', { name: 'Next', exact: true }).click()
        if (width === 390) await source.getByRole('button', { name: 'Close' }).click()
        else await p.keyboard.press('Escape')
        await source.waitFor({ state: 'hidden' })
        await practice.locator('[data-square="a6"] [data-piece="bP"]').waitFor()
        await p.goBack()
        await btn('Analyze').waitFor()
        await p.goBack()
        await btn('Back to report').click()
        await p.locator('.dashboard[aria-busy=false]').waitFor()
        assert.equal((await post({ action: 'tools', op: 'today' })).fresh, before)
        const single = row.getByRole('button', { name: 'Practice' })
        await verifyBack(single)
        await single.click()
        await p.getByText('Find the best move').waitFor()
        await move('g1f3')
        await p.getByText('Correct!').waitFor()
        await btn('Analyze').click()
        await btn('Return to practice').waitFor()
        await p.goBack()
        await btn('Analyze').waitFor()
        await p.goBack()
        await ready()
        assert.equal((await post({ action: 'tools', op: 'today' })).fresh, before)
        await single.waitFor()
        await row.getByRole('button', { name: 'Review game' }).click()
        await btn('Better Nf3').waitFor()
        await btn('Back to report').click()
        await ready()
        await verifyBack(btn('Practice 4'))
        // Forward can revisit a closed panel entry. A fresh set still exits in one step.
        await p.goForward()
        await verifyBack(btn('Practice 4'))
        await verifyBack(p.locator('.focusCard button.link'))
        await btn('Practice 4').click()
        for (let n = 1; n <= 4; n++) {
          await p.getByText('Position ' + n + ' of 4').waitFor()
          await p.getByText('Find the best move').waitFor()
          assert.equal(await practice.getByText('Review', { exact: true }).count(), 0)
          assert.doesNotMatch(await practice.innerText(), /Pause|End session/)
          if (n === 1) await shot('shortcut')
          await btn('Show answer').click()
          await btn(n === 4 ? 'Finish' : 'Next position').click()
        }
        await p.locator('dialog[open]').waitFor({ state: 'detached' })
        await btn('Practice 4').waitFor()
        assert.equal(await p.getByText('Practice summary').count(), 0)
        assert.equal((await post({ action: 'tools', op: 'today' })).fresh, before - 2)
        assert.deepEqual(await post({ action: 'practice', step: 'resume' }), daily)
        await btn('Detailed Analysis').click()
        await p.locator('.cards').waitFor()
        await p.locator('select').filter({ hasText: 'All eligible games' }).selectOption('all')
        await ready()
        await verifyBack(p.getByRole('button', { name: /^MC · T2 · 4$/ }), { detail: true })
        await p.goto('/performance/training/')
        await btn('Detailed Analysis').click()
        await p.locator('.cards').waitFor()
        await verifyBack(p.locator('.cards strong button').nth(2), { detail: true })
        await p.goto('/mistake-library/#practice')
        await p.getByText('Practice filters', { exact: true }).click()
        await p.getByLabel('Opponent', { exact: true }).fill('Gue')
        await p.getByText('4 matching mistakes').waitFor()
        const attempts = async () => (await post({ action: 'backup', op: 'export' })).file.data.library_encounters
          .filter(row => row.outcome === 'revealed').length
        const recorded = await attempts()
        await btn('Start practice').click()
        const back = p.getByRole('link', { name: 'Back to list' })
        for (let n = 1; n <= 3; n++) {
          await p.getByText('Position ' + n + ' of 4').waitFor()
          assert.equal(await back.count(), 0)
          if (n === 1) await shot('list-practice')
          await btn('Show answer').click()
          await btn('Next position').waitFor()
          if (n < 3) await btn('Next position').click()
        }
        await btn('Analyze').click()
        await btn('Return to practice').waitFor()
        await p.goBack()
        await p.getByText('Position 3 of 4').waitFor()
        await p.goBack()
        await p.getByText('4 matching mistakes').waitFor()
        assert.equal(await p.getByLabel('Opponent', { exact: true }).inputValue(), 'Gue')
        assert.equal(await attempts(), recorded + 3)
        assert.equal(await p.getByText('Practice summary').count(), 0)
        assert.deepEqual(errors, [])
        console.log('Passed shortcuts, review, rehearsal, practice', width)
      } catch (e) {
        console.log((await p.locator('body').innerText()).slice(-950), errors)
        throw e
      }
      await ctx.close()
    }
  } finally {
    await browser.close()
  }
})()
