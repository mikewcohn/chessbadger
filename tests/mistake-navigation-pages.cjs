// Run against an isolated local Pages preview.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const base = 'http://127.0.0.1:8793'

;(async () => {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const p = await browser.newPage()
    const errors = []
    p.on('pageerror', e => errors.push(e.message))
    p.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
    p.setDefaultTimeout(6000)
    const claim = await p.request.post(base + '/api/players/claim', {
      data: { handle: 'qa' + crypto.randomUUID().slice(0, 8), pin: crypto.randomUUID() },
    })
    assert.equal(claim.status(), 201)
    // Exclude move 21 by category and move 23 by search.
    const rows = Array.from({ length: 23 }, (_, i) => ({
      ply: 2 * i + 1, answer: 'e2e4', type: 'MT', thinking: i === 20 ? 'T1' : 'T2',
      notes: i === 22 ? 'Other' : 'Review ' + (i + 1),
    }))
    const moves = rows.map((_, i) => (i + 1) + (i % 2 ? '. Ng1 Ng8' : '. Nf3 Nf6')).join(' ')
    const pgn = '[White "Player"]\n[Black "Visitor"]\n[GRSide "White"]\n\n' + moves + ' *'
    const imported = await p.request.post(base + '/api/mistakes', { data: {
      action: 'import', files: [{ name: 'review.pgn', pgn }], selection: [{ index: 0, side: 'w', rows }],
    } })
    assert.equal((await imported.json()).positionsSaved, 23)
    const button = name => p.getByRole('button', { name, exact: true })
    const comment = p.getByRole('textbox', { name: 'Comment', exact: true })
    const counter = text => p.getByText(text, { exact: true }).waitFor()
    for (const width of [1366, 390]) {
      await p.setViewportSize({ width, height: 900 })
      await p.goto(base + '/mistake-library/')
      await p.getByRole('searchbox').fill('Review')
      await p.getByRole('combobox', { name: 'Source' }).selectOption('self')
      await p.getByRole('button', { name: /Missed opportunity/ }).click()
      await button('Visitor').first().click()
      await counter('1 of 21')
      assert(await button('Previous').isDisabled())
      await button('Back to library').click()
      await button('Visitor').last().click()
      await counter('20 of 21')
      await comment.fill('Draft')
      p.once('dialog', dialog => dialog.dismiss())
      await button('Next').click()
      assert.equal(await comment.inputValue(), 'Draft')
      p.once('dialog', dialog => dialog.accept())
      await button('Next').click()
      await counter('21 of 21')
      assert.equal(await comment.inputValue(), 'Review 22')
      assert(await button('Next').isDisabled())
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await button('Previous').click()
      await counter('20 of 21')
      assert.equal(await comment.inputValue(), 'Review 20')
      await button('Next').click()
      await counter('21 of 21')
      await button('Back to library').click()
      await counter('Review 22')
      assert.equal(await button('Visitor').count(), 1)
      assert.equal(await p.getByRole('searchbox').inputValue(), 'Review')
    }
    assert.deepEqual(errors, [])
    console.log('Filtered navigation passed on desktop and mobile')
  } finally {
    await browser.close()
  }
})()
