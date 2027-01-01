// Run only against an isolated local D1 database. See README.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
;(async () => {
  const browser = await chromium.launch({ channel: 'chrome' })
  const base = 'http://127.0.0.1:8793'
  const errors = []
  const practice = (p) => p.getByRole('button', {name: /^Practice$/}).click()
  async function player(width) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: true })
    const handle = 'r2' + crypto.randomUUID().slice(0, 8)
    const result = await ctx.request.post(base + '/api/players/claim', {
      data: { handle, pin: crypto.randomUUID() },
    })
    assert.equal(result.status(), 201)
    const p = await ctx.newPage()
    p.setDefaultTimeout(8000)
    p.on('dialog', async (dialog) => {
      errors.push(dialog.message())
      await dialog.dismiss()
    })
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (e) => {
      if (e.type() === 'error' && !e.text().includes('400')) errors.push(e.text())
    })
    const btn = (name) => p.getByRole('button', { name, exact: true })
    const widthCheck = async () =>
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    const api = async (data) => {
      const r = await ctx.request.post(base + '/api/mistakes', { data })
      assert.equal(r.status(), 200)
      return r.json()
    }
    await p.goto(base + '/mistake-library/')
    await p.getByText('Total mistakes').waitFor()
    await practice(p)
    await btn('Back Up Library').waitFor()
    await widthCheck()
    return { ctx, p, btn, api, handle, widthCheck }
  }
  try {
    const a = await player(1280)
    await a.p.getByText('0 matching mistakes').waitFor()
    await a.btn('Import PGN').click()
    await a.p
      .locator('input[type=file]')
      .setInputFiles({
        name: 'sample-review.pgn',
        mimeType: 'text/plain',
        buffer: fs.readFileSync('tests/fixtures/chessbase-review-3.1.pgn'),
      })
    await a.p.getByRole('button', { name: /Save 2 reviewed games/ }).click()
    const log = a.p.getByRole('region', {name:'Mistake log'})
    await log.getByRole('button', {name:'Edit', exact:true}).first().click()
    await log.locator('form select').first().selectOption('T1')
    await log.getByLabel('Comment (optional)').fill('Also missed a fork')
    await a.btn('Save mistake').click()
    await log.getByRole('cell', { name: 'Also missed a fork', exact: true }).waitFor()
    const counts = log.getByRole('group', {name:'Filter by category'})
    const threat = counts.getByRole('button', {name:/Missed threat/})
    await threat.press('Enter')
    await log.locator('tbody').nth(1).waitFor({state:'detached'})
    assert.equal(await threat.getAttribute('aria-pressed'), 'true')
    assert.deepEqual(await counts.locator('button span:last-child').allTextContents(), ['2','1','1','0'])
    await counts.getByRole('button', {name:/Total mistakes/}).tap()
    await log.locator('tbody').nth(1).waitFor()
    await practice(a.p)
    await a.p.getByText('2 matching mistakes').waitFor()
    await a.btn('Start practice').press('Enter')
    await a.p.locator('.practice-session summary').first().click()
    await a.btn('Pause').click()
    await a.btn('Continue practice').tap()
    await a.btn('Hint 1').tap()
    await a.btn('Hint 2').waitFor()
    await a.btn('Show answer').tap()
    await a.p.locator('.practice-session summary').first().click()
    assert.equal(await a.p.getByText(/Next review/).count(), 0)
    await a.btn('Next position').tap()
    await a.p.getByText('Position 2 of 2').waitFor()
    await a.p.reload()
    await practice(a.p)
    await a.p.getByText('2 matching mistakes').waitFor()
    assert.equal(await a.btn('Resume practice').count(), 0)
    await a.btn('Start practice').click()
    await a.p.getByText('Position 1 of 2').waitFor()
    await a.p.goBack()
    await a.btn('Back Up Library').waitFor()
    for (let i = 0; i < 40; i++) {
      const s = await a.api({ action: 'analysis', op: 'status' })
      if (s.summary.games === 2) break
      await a.p.waitForTimeout(500)
    }
    const download = async (p, b) => {
      const [d] = await Promise.all([p.waitForEvent('download'), b.click()])
      return fs.readFileSync(await d.path())
    }
    const buffer = await download(a.p, a.btn('Back Up Library'))
    const file = JSON.parse(buffer)
    assert.equal(file.counts.library_sets, 0)
    assert.equal(file.counts.library_encounters, 3)
    assert.ok(file.data.library_encounters.some(e => e.outcome === 'revealed' && e.hints === 1))
    assert.equal(file.analysis[0].games.filter((g) => g.run).length, 2)
    console.log('Export', buffer.length, 'bytes')
    const b = await player(390)
    const preview = async (replace = false) => {
      await b.btn('Restore Library').tap()
      if (replace) await b.p.getByLabel('Replace my Mistake Library').check()
      await b.p
        .locator('input[type=file]')
        .setInputFiles({ name: 'library.json', mimeType: 'application/json', buffer })
      await b.btn('Preview restore').click()
      await b.p.getByText(/Version 3/).waitFor()
      await b.widthCheck()
    }
    const confirm = b.btn('Confirm restore to ' + b.handle)
    await preview()
    await b.btn('Cancel restore').tap()
    await b.p.getByText('0 matching mistakes').waitFor()
    await preview()
    await confirm.tap()
    await b.p.getByText(/Restored to/).waitFor()
    await b.p.getByText('Also missed a fork').waitFor()
    await practice(b.p)
    await b.p.getByText('2 matching mistakes').waitFor()
    assert.equal(await b.btn('Resume practice').count(), 0)
    const saved = await b.api({ action: 'backup', op: 'export' })
    assert.deepEqual(saved.file.data, file.data)
    assert.deepEqual(saved.file.analysis, file.analysis)
    await b.p.setViewportSize({ width: 820, height: 1024 })
    await b.btn('Start practice').tap()
    await b.p.getByText('Position 1 of 2').waitFor()
    await b.btn('Show answer').tap()
    await b.btn('Next position').tap()
    await b.p.getByText('Position 2 of 2').waitFor()
    await b.widthCheck()
    await b.btn('Show answer').tap()
    await b.p.locator('.practice-session summary').first().click()
    await b.p.getByText('Mistake details', { exact: true }).tap()
    await b.btn('Retire position').tap()
    await b.btn('Retire position').waitFor({ state: 'detached' })
    await b.btn('Finish').tap()
    await b.btn('Back to library').tap()
    await b.p.getByRole('region', { name: 'Matching mistakes' }).locator('li button').first().click()
    await b.btn('View source game').waitFor()
    assert.doesNotMatch(await b.p.locator('body').innerText(), /Practice history|Last practiced|Discuss with coach|Prepare for Coaching/i)
    await b.btn('View source game').click()
    const source = b.p.getByRole('dialog', { name: 'Source game' })
    await source.locator('.pgn-board').waitFor()
    assert.equal(await source.locator('select').count(), 0)
    await source.getByRole('button', { name: 'Close' }).click()
    await b.btn('Back to library').tap()
    await preview(true)
    assert.ok(await confirm.isDisabled())
    const safety = await download(b.p, b.btn('Download safety backup'))
    assert.equal(JSON.parse(safety).counts.retired, 1)
    await b.p.getByLabel('I saved the safety backup').check()
    await b.p.getByLabel('Type REPLACE').fill('REPLACE')
    await confirm.click()
    await b.p.getByText('Also missed a fork').waitFor()
    await practice(b.p)
    await b.p.getByText('2 matching mistakes').waitFor()
    assert.equal(await b.btn('Resume practice').count(), 0)
    assert.deepEqual((await b.api({ action: 'backup', op: 'export' })).file.data, file.data)
    assert.deepEqual((await a.api({ action: 'backup', op: 'export' })).file.data, file.data)
    if (process.env.CB_SCALE_FIXTURE) {
      const big = await player(1280)
      const bytes = fs.readFileSync(process.env.CB_SCALE_FIXTURE)
      const source = JSON.parse(bytes)
      await big.btn('Restore Library').click()
      await big.p
        .locator('input[type=file]')
        .setInputFiles({ name: 'large.json', mimeType: 'application/json', buffer: bytes })
      await big.btn('Preview restore').click()
      await big.p.getByText(/1001 attempts/).waitFor({ timeout: 30000 })
      await big.btn('Confirm restore to ' + big.handle).click()
      await big.p.getByText(/Restored to/).waitFor({ timeout: 30000 })
      const restored = (await big.api({ action: 'backup', op: 'export' })).file
      for (const key of Object.keys(source.data)) {
        if (
          key.startsWith('mistake_practice_') &&
          source.data.mistake_practice_sessions[0].expires_at < Date.now()
        )
          assert.equal(restored.data[key].length, 0)
        else assert.deepEqual(restored.data[key], source.data[key], key)
      }
      console.log('Large browser restore passed', bytes.length, 'bytes', restored.counts.attempts, 'attempts')
    }
    assert.deepEqual(errors, [])
    console.log('Local daily review, history, analysis, merge and replacement passed')
  } finally {
    await browser.close()
  }
})()
