// Only run against an isolated local Pages binding. See README.
const { chromium } = require('playwright-core'),
  fs = require('fs'),
  assert = require('node:assert/strict')
const base = 'http://127.0.0.1:8793',
  out = process.env.CB_SHOTS
;(async () => {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 }, hasTouch: true })
    const post = async (data) => {
      const r = await ctx.request.post(base + '/api/mistakes', { data, timeout: 90000 })
      const body = await r.json()
      assert.equal(r.status(), 200, body.error)
      return body
    }
    const name = 'rook' + Date.now().toString().slice(-6)
    const claim = await ctx.request.post(base + '/api/players/claim', {
      data: { handle: name, pin: crypto.randomUUID() },
    })
    assert.equal(claim.status(), 201)
    const file = fs.readFileSync(process.env.CB_PERFORMANCE_FIXTURE, 'utf8')
    const id = crypto.randomUUID()
    const chunks = file.match(/[\s\S]{1,220000}/gu)
    for (const [part, value] of chunks.entries()) await post({ action: 'backup', op: 'part', id, part, value })
    const stage = { action: 'backup', id, parts: chunks.length }
    const preview = await post({ ...stage, op: 'preview' })
    await post({ ...stage, op: 'commit', ticket: preview.ticket })
    console.log('restored', preview.counts.mistake_games, preview.counts.library_encounters)
    const p = await ctx.newPage()
    p.setDefaultTimeout(12000)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (m) => {
      if (['error', 'warning'].includes(m.type())) errors.push(m.text().slice(0, 110))
    })
    p.on('request', (r) => {
      if (r.url().endsWith('/api/mistakes') && r.postDataJSON().op === 'work')
        errors.push('Dashboard started analysis')
    })
    const btn = (name) => p.getByRole('button', { name, exact: true }).first()
    const ready = async () => {
      await p.locator('.dashboard[aria-busy=false]').waitFor()
      await p.evaluate(() => document.fonts.ready)
      await p.waitForTimeout(150)
    }
    const shot = async (key, fullPage = false) => {
      if (out) await p.screenshot({ path: out + '/' + key + '.png', fullPage })
    }
    const width = async () => assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    for (const kind of ['playing', 'training']) {
      const t = Date.now()
      await p.goto(base + '/performance/' + (kind === 'training' ? 'training/' : ''))
      await ready()
      await p.locator('.overviewMetrics').first().waitFor()
      assert.equal(await p.locator('.cards').count(), 0)
      assert.equal(await p.locator('.puzzleSummary').count(), kind === 'training' ? 1 : 0)
      await width()
      await shot(kind + '-overview', true)
      await btn('Detailed Analysis').click()
      await ready()
      console.log(kind, Date.now() - t, 'ms', await p.locator('.cards').innerText())
      await width()
      await shot(kind)
      await shot(kind + '-full', true)
      if (kind === 'playing') {
        if (out) await p.locator('.transfer').screenshot({ path: out + '/transfer.png' })
        await btn('Thinking errors').tap()
        assert.equal(await p.locator('.transfer tbody tr').count(), 4)
        await btn('Mistake types').tap()
        await p.locator('.transfer tbody button.pv').first().press('Enter')
        await btn('Review game').waitFor()
        await btn('Back to report').click()
        await ready()
        const api = { action: 'performance', dashboard: 'playing' }
        const weekly = await post({ ...api, op: 'coach' })
        for (const [k, f] of weekly.choices.slice(0, 3).entries()) {
          const { version } = await post({ ...api, op: 'readFlag', id: f.id })
          await post({
            ...api,
            op: 'flag',
            version,
            id: f.id,
            state: 'open',
            question: [
              'How do I spot the threat earlier?',
              'What candidate moves did I miss?',
              'When should I pause to calculate?',
            ][k],
          })
        }
        await btn('Prepare for Coaching').tap()
        await p.locator('.planner .lessonSheet').waitFor()
        assert.equal(await p.locator('.planner .lessonSheet section').count(), 3)
        await btn('Review game 1').click()
        await btn('Back to coaching').click()
        await shot('coaching')
        if (out)
          await p.pdf({
            path: out + '/lesson.pdf',
            format: 'Letter',
            margin: { top: '0.5in', bottom: '0.5in', left: '0.5in', right: '0.5in' },
          })
        const dl = p.waitForEvent('download')
        await p.getByRole('button', { name: /Download CSV/ }).click()
        const file = await dl
        if (out) await file.saveAs(out + '/example.csv')
        await p.locator('summary').filter({ hasText: 'Choose and order' }).click()
        await p.getByLabel('Include header row').uncheck()
        await btn('Save layout').click()
        await p.locator('.planner fieldset:not([disabled])').waitFor()
        await btn('Close coaching').click()
        await ready()
        await btn('Prepare for Coaching').click()
        await p.locator('summary').filter({ hasText: 'Choose and order' }).click()
        assert.equal(await p.getByLabel('Include header row').isChecked(), false)
        await p.setViewportSize({ width: 390, height: 844 })
        await width()
        assert(await p.locator('.planner').evaluate((e) => e.scrollWidth <= e.clientWidth))
        await btn('Close coaching').click()
        await p.setViewportSize({ width: 1440, height: 1100 })
        await ready()
      } else {
        const calendar = p.locator('.box').filter({ has: p.locator('.activityMonth') })
        const dates = calendar.locator('time')
        assert.equal(await dates.count(), 30)
        assert(
          await dates.evaluateAll((days) =>
            days.every((d) => {
              const col = (new Date(d.dateTime + 'T00:00:00Z').getUTCDay() + 6) % 7
              const header = d.closest('.calendar').querySelectorAll('span')[col]
              return (
                Math.abs(d.parentElement.getBoundingClientRect().left - header.getBoundingClientRect().left) < 1
              )
            }),
          ),
        )
        if (out) await calendar.screenshot({ path: out + '/calendar.png' })
        await p.setViewportSize({ width: 390, height: 844 })
        await p.emulateMedia({ colorScheme: 'dark' })
        await width()
        if (out) await calendar.screenshot({ path: out + '/phone.png' })
        await calendar.locator('button:enabled').first().tap()
        await btn('Review game').waitFor()
        await btn('Back to report').click()
        await ready()
        await p.emulateMedia({ colorScheme: 'light' })
        await p.setViewportSize({ width: 1440, height: 1100 })
        await p.getByLabel('Period', { exact: true }).selectOption('90')
        await ready()
        assert.equal(await dates.count(), 90)
        assert((await calendar.locator('.activityMonth').count()) >= 3)
        await p.getByLabel('Period', { exact: true }).selectOption('30')
        await ready()
        if (out) await p.locator('.retention').screenshot({ path: out + '/retention.png' })
        await p.locator('.stubborn').scrollIntoViewIfNeeded()
        if (out) await p.locator('.stubborn').screenshot({ path: out + '/stubborn.png' })
        await p.locator('.stubborn input[name=max]').fill('70')
        await btn('Apply thresholds').tap()
        await ready()
        const stubborn = p.locator('.stubborn article').first()
        await stubborn.locator('summary').click()
        await stubborn.getByLabel('Question for coach').fill('What would you look at first?')
        await stubborn.getByRole('button', { name: 'Flag for coaching' }).click()
        await stubborn.getByRole('button', { name: 'Mark discussed' }).click()
        await stubborn.getByRole('button', { name: 'Reopen' }).click()
        await stubborn.getByRole('button', { name: 'Mark discussed' }).waitFor()
        await ready()
        await stubborn.locator('.pv').click()
        await btn('Review game').waitFor()
        await btn('Back to report').click()
        await ready()
        await p.locator('.stubborn input[name=max]').fill('50')
        await btn('Apply thresholds').tap()
        await ready()
        await p.locator('.retention select').selectOption('Previous outcome')
        await ready()
        await p.locator('.retention select').selectOption('All')
        await ready()
      }
      await p.locator('.point').first().press('Enter')
      await btn('Review game').waitFor()
      await btn('Review game').click()
      await btn('Back to records').waitFor()
      await btn('Back to records').click()
      await p.goBack()
      await ready()
      if (kind === 'training') {
        const before = await post({ action: 'tools', op: 'today' })
        await p.locator('.cards strong button').nth(2).click()
        await btn('Next records').click()
        await p.getByText(/Page 2 of/).waitFor()
        await p.getByLabel('Practice count').fill('25')
        assert.equal(await p.locator('dialog[open] select[aria-label="Practice mode"]').count(), 0)
        await btn('Practice These Positions').click()
        await p.getByText('Position 1 of 25').waitFor()
        await p.reload()
        await btn('Detailed Analysis').click()
        await ready()
        await btn('Resume 1/25').tap()
        assert.equal(await p.locator('dialog[open] .coachFlag').count(), 0)
        await btn('Show answer').tap()
        await p.locator('.practice-session summary').first().click()
        await p.locator('dialog[open] .coachFlag').waitFor()
        await p.getByRole('button', { name: /^(End session|Finish)$/ }).first().tap()
        await btn('Back to report').tap()
        await ready()
        const after = await post({ action: 'tools', op: 'today' })
        for (const k of ['overdue', 'today', 'fresh']) assert.equal(before[k], after[k])
      }
      await p.setViewportSize({ width: 820, height: 1050 })
      await width()
      await shot(kind + '-tablet')
      await btn('Week').tap()
      await ready()
      await p.reload()
      await btn('Detailed Analysis').click()
      await ready()
      assert.equal(await btn('Week').getAttribute('aria-pressed'), 'true')
      await p.setViewportSize({ width: 390, height: 844 })
      await width()
      await shot(kind + '-phone', true)
      await p.emulateMedia({ colorScheme: 'dark' })
      await width()
      await shot(kind + '-dark')
      await p.emulateMedia({ colorScheme: 'light' })
      await p.getByRole('button', { name: 'Filters', exact: true }).tap()
      await p.getByLabel('View name').fill('Weekly')
      await btn('Save view').tap()
      await btn('Weekly').waitFor()
      await p.locator('summary').filter({ hasText: 'My color' }).first().tap()
      await p.getByLabel('White', { exact: true }).first().check()
      await ready()
      await btn('Clear all').tap()
      await ready()
      await p.setViewportSize({ width: 1440, height: 1100 })
      if (kind === 'playing') {
        const cell = p.getByRole('button', { name: /^MT · T2 ·/ }).first()
        await cell.click()
        await btn('Practice These Positions').waitFor()
        assert.equal(await p.locator('dialog[open] select[aria-label="Practice mode"]').count(), 0)
        await btn('Practice These Positions').click()
        await btn('Show answer').waitFor()
        assert.equal(await p.getByText('Review game', { exact: true }).count(), 0)
        await btn('Show answer').tap()
        await p.locator('.practice-session summary').first().click()
        await p.getByRole('button', { name: /^(End session|Finish)$/ }).first().tap()
        await btn('Back to report').tap()
        await ready()
      }
    }
    const fresh = await browser.newContext({ viewport: { width: 1280, height: 900 }, hasTouch: true })
    const user = 'test' + Date.now().toString().slice(-6)
    const a = await fresh.request.post(base + '/api/players/claim', {
      data: { handle: user, pin: crypto.randomUUID() },
    })
    assert.equal(a.status(), 201)
    const tab = await fresh.newPage()
    tab.setDefaultTimeout(10000)
    tab.on('pageerror', (e) => errors.push(e.message))
    tab.on('console', (m) => {
      if (['warning', 'error'].includes(m.type())) errors.push(m.text().slice(0, 120))
    })
    const button = (name) => tab.getByRole('button', { name, exact: true }).first()
    const rpc = async (data) => (await fresh.request.post(base + '/api/mistakes', { data })).json()
    await tab.goto(base + '/performance/')
    await button('Detailed Analysis').click()
    await tab.locator('.cards').waitFor()
    await tab.getByText(/No eligible games/).waitFor()
    await tab.getByLabel('New game coverage').selectOption('fully reviewed')
    await tab.locator('.dashboard[aria-busy=false]').waitFor()
    await tab.getByRole('link', { name: 'Mistake Library', exact: true }).first().click()
    await button('Import PGN').click()
    await tab.locator('input[type=file]').setInputFiles({
      name: 'sample-review.pgn',
      mimeType: 'text/plain',
      buffer: fs.readFileSync('tests/fixtures/chessbase-review-3.1.pgn'),
    })
    await tab.getByRole('button', { name: /Save 2 reviewed games/ }).click()
    await tab.getByText(/Self-identified mistakes added/).waitFor()
    for (let i = 0; i < 50; i++) {
      const status = await rpc({ action: 'analysis', op: 'status' })
      if (status.summary.games === 2) break
      await tab.waitForTimeout(300)
    }
    assert.equal((await rpc({ action: 'analysis', op: 'status' })).summary.games, 2)
    await tab.getByRole('link', { name: 'Performance', exact: true }).first().click()
    await button('Detailed Analysis').click()
    await tab.locator('.cards').waitFor()
    await tab.getByLabel('Period', { exact: true }).selectOption('all')
    await tab.locator('.dashboard[aria-busy=false]').waitFor()
    await button('Filters').click()
    await tab.locator('summary').filter({ hasText: 'My color' }).first().click()
    await tab.getByLabel('White', { exact: true }).check()
    await tab.locator('.dashboard[aria-busy=false]').waitFor()
    await button('MT · T2 · 1').click()
    await button('Practice These Positions').click()
    await button('Show answer').click()
    await button('Finish').click()
    await button('Back to report').click()
    await tab.getByRole('link', { name: 'Training Performance' }).click()
    await button('Detailed Analysis').click()
    await tab.locator('.cards').waitFor()
    assert.equal(await tab.locator('.cards strong').nth(2).innerText(), '1')
    assert.equal(await tab.locator('.cards strong').nth(3).innerText(), '0%')
    const today = await rpc({ action: 'tools', op: 'today' })
    assert.equal(today.fresh, 2)
    const second = await fresh.newPage()
    await second.goto(base + '/players/' + user)
    await button('Prepare for Coaching').click()
    await tab.locator('.planner .lessonSheet').waitFor()
    await second.getByRole('button', { name: 'Sign out' }).click()
    await tab.getByText('Sign in or claim a name').waitFor()
    assert.equal(await tab.locator('.cards,.planner,.lessonPrint').count(), 0)
    console.log('Real PGN → Stockfish → filtered practice → training → logout passed')

    assert.deepEqual(errors, [])
    console.log('Browser tests passed')
  } finally {
    await browser.close()
  }
})()
