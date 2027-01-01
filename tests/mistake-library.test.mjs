import { onRequestGet as getHome, homeCounts } from '../functions/api/home.ts'
import { exportAnalysis, planAnalysisRestore } from '../functions/lib/analysisBackup.ts'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { Chess } from 'chess.js'
import { onRequestPost } from '../functions/api/mistakes/index.ts'
import { onRequestGet as getPublicProgress } from '../functions/api/players/[handle]/progress.ts'
import { parseReviewGame, splitReviewPgn } from '../src/lib/mistakePgn.ts'
import { emptyFilters, monthRange } from '../src/lib/mistakeLibrary.ts'

const fixture = readFileSync(new URL('./fixtures/chessbase-review-3.1.pgn', import.meta.url), 'utf8')
const [black, white] = splitReviewPgn(fixture).map((segment) => segment.raw)
const files = [{ name: 'review.pgn', pgn: '\uFEFF' + fixture.replaceAll('\n', '\r\n') }]
const choice = (index, side, ...rows) => ({ index, side, rows })
const selected = (ply, type = 'MT', thinking = 'T2') => ({ ply, type, thinking })
const normalChoices = [choice(0, 'b', selected(4)), choice(1, 'w', selected(5))]

function database(t, migrate = true) {
  const sqlite = new DatabaseSync(':memory:')
  t.after(() => sqlite.close())
  for (const name of ['0001_d1_schema', '0004_players', '0027_add_practice_sessions', '0093_add_private_mistake_library', '0094_game_analysis', '0095_daily_practice','0096_performance','0097_coaching','0098_mistake_log', ...(migrate ? ['0099_one_mistake_per_move'] : []), '0100_import_analysis','0101_game_review_days']) {
    sqlite.exec(readFileSync(new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8'))
  }
  for (const token of ['one', 'two']) {
    sqlite.prepare('INSERT INTO players VALUES (?, ?, ?, ?, ?, ?)').run(token, token, token, 'salt', 'hash', '2026-01-01')
    sqlite.prepare('INSERT INTO player_sessions VALUES (?, ?, ?, ?)').run(
      createHash('sha256').update(token).digest('hex'), token, '2026-01-01', '2099-01-01',
    )
  }
  const DB = {
    prepare(sql) {
      const statement = sqlite.prepare(sql)
      let args = []
      const wrapper = {
        bind(...values) { args = values; return wrapper },
        async all() { return { results: statement.all(...args) } },
        async first() { return statement.get(...args) ?? null },
        async run() { return statement.run(...args) },
      }
      return wrapper
    },
    async batch(statements) {
      sqlite.exec('BEGIN')
      try {
        const results = []
        for (const statement of statements) results.push(await statement.run())
        sqlite.exec('COMMIT')
        return results
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  }
  const call = async (action, input = {}, token = 'one', headers = {}) => {
    const request = new Request('https://chessbadger.com/api/mistakes', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { cookie: `cb_session=${token}` } : {}), ...headers },
      body: JSON.stringify({ action, ...input }),
    })
    const response = await onRequestPost({ env: { DB }, request })
    return { status: response.status, body: await response.json(), cache: response.headers.get('cache-control') }
  }
  const list = async (filters = {}, token = 'one', page = 1) =>
    (await call('list', { page, filters: { ...emptyFilters, ...filters } }, token)).body
  return { call, list, sqlite, env: { DB } }
}

test('v3.1 examples individually and together preserve raw text and exact decision plies', () => {
  assert.equal(splitReviewPgn(black).length, 1)
  assert.equal(splitReviewPgn(white).length, 1)
  const joined = splitReviewPgn(files[0].pgn)
  assert.equal(joined.length, 2)
  assert.equal(joined.map((item) => item.raw).join(''), files[0].pgn)
  const games = joined.map((item, index) => parseReviewGame(item.raw, index))
  assert.deepEqual(games.map((game) => game.questions.map(({ ply, include, playedSan, answers }) =>
    [ply, include, playedSan, answers.filter((a) => a.points > 0).map((a) => a.san)])), [
    [[2, false, 'e5', ['e5', 'd5']], [4, true, 'Nc6', ['Qh4#']]],
    [[5, true, 'Nc3', ['Qh5#']]],
  ])
  assert.equal(games[0].questions[1].thinking, 'T2')
  assert.equal(games[0].questions[1].hints[0], 'Look for mate in one.')
})

test('training tags remain tied to absolute ply across repeated boards, RAVs, and clocks', () => {
  const pgn = `[GRVersion "1"]
[GRSide "Black"]
[GRDecisionA "2 log ? T2 g8f6"]
[GRDecisionAA "6 practice MT ? g8f6"]
[GRDecisionAB "9 log MT T3 g1f3"]
[GRDecisionAC "6 log HP T1 g8f6"]

1.Nf3 { [%clk 0:03:15] }{[%tqu "En","Find it, now. \\"Think!\\"","","","g8f6","Yes, correct.",10]}
1...Nf6$1 (1...d5 {[%tqu "En","Side variation","","","b8c6","ignore",10]} (1...c5))
2.Ng1 Ng8 3.Nf3 {[%tqu "En","Again","","","g8f6","Yes.",10]} 3...Nf6 *`
  const parsed = parseReviewGame(pgn, 0)
  assert.deepEqual(parsed.questions.map(({ ply, type, thinking, include }) => [ply, type, thinking, include]),
    [[2, '', 'T2', true], [6, 'MT', '', false]])
  assert.equal(parsed.questions[0].prompt, 'Find it, now. "Think!"')
  assert.match(parsed.questions[1].warnings[0], /Multiple decision/)
  assert.match(parsed.warnings[0], /absolute ply 9/)
})

test('FEN starts support Black move numbers, castling, en passant and underpromotion', () => {
  const cases = [
    ['r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 8', '8... O-O', 'e8g8', 16],
    ['4k3/8/8/8/3pP3/8/8/4K3 b - e3 0 11', '11... dxe3', 'd4e3', 22],
    ['4k3/8/8/8/8/8/p7/4K3 b - - 0 14', '14... a1=N', 'a2a1n', 28],
  ]
  for (const [fen, san, uci, ply] of cases) {
    const game = parseReviewGame(`[SetUp "1"]\n[FEN "${fen}"]\n[GRVersion "1"]\n[GRSide "Black"]\n[GRDecisionA "${ply} log ? ? ${uci}"]\n\n{[%tqu "En","","","","${uci}","",10]} ${san} *`, 0)
    assert.equal(game.questions[0].ply, ply)
    assert.equal(game.questions[0].played, uci)
    assert.equal(game.questions[0].kind, 'log')
    assert.equal(game.questions[0].include, true)
  }
  assert.throws(() => parseReviewGame('[White "Guest"]\n\n1. e5 *', 0), /Invalid move/)
  assert.throws(() => parseReviewGame('1. e4 (1. d4 *', 0), /Unclosed PGN variation/)
  assert.equal(splitReviewPgn('1. e4 *\n[FEN "foo"]\n{broken').length, 2)
})

test('local SQL imports atomically, persists raw games, and filters across both axes and local dates', async (t) => {
  const { call, list, sqlite } = database(t)
  const preview = await call('preview', { files })
  assert.equal(preview.status, 200)
  assert.equal(preview.cache, 'private, no-store')
  assert.equal(preview.body.games.reduce((count, item) => count + item.game.questions.filter((row) => row.include).length, 0), 2)
  assert.equal((await list()).total, 0, 'preview and cancellation save nothing')

  const failed = await call('import', { files, selection: [choice(0, 'b', selected(4), selected(3)), normalChoices[1]] })
  assert.equal(failed.body.gamesFailed, 1)
  assert.match(failed.body.failures[0].error, /Ply 3/)
  assert.equal(failed.body.positionsSaved, 1)
  assert.equal((await list()).total, 1)
  const saved = (await call('import', { files, selection: normalChoices })).body
  assert.equal(saved.gamesSaved, 1)
  assert.equal(saved.positionsSaved, 1)
  assert.equal(saved.gamesSkipped, 1)
  assert.equal(sqlite.prepare("SELECT pgn FROM mistake_games WHERE side = 'b'").get().pgn, splitReviewPgn(files[0].pgn)[0].raw)
  assert.equal((await list({ color: ['b'], thinking: ['T2'], from: '2026-11-01', to: '2026-11-30' })).total, 1)
  assert.equal((await list({ ...monthRange(new Date(2026, 11, 15), -1), type: ['MT', 'HP'], opponent: 'guest' })).total, 2)
  assert.equal((await list({ from: '2026-11-02', to: '2026-11-02' })).total, 1)
  assert.equal((await list({ unknown: 'only' })).total, 0)
  assert.equal((await call('import', { files, selection: normalChoices })).body.positionsSaved, 0)

  const item = (await list({ color: ['b'] })).entries[0]
  assert.equal((await call('edit', { ...item, type: '', thinking: 'T3', notes: 'Look for checks.' })).status, 200)
  assert.equal((await list({ type: [''], thinking: ['T3'], search: 'checks' })).total, 1)
  assert.equal((await call('edit', item)).status, 409)
  const conflict = (await call('preview', { files })).body.games[0]
  assert.equal(conflict.needsReview, true)
  assert.match(conflict.game.questions[1].conflict, /unclassified \/ T3/)
  assert.equal((await call('import', { files, selection: normalChoices })).body.gamesFailed, 1)
  assert.equal((await call('import', { files, selection: [{ ...normalChoices[0], keepExisting: true }] })).body.positionsSaved, 0)
  const edited = (await call('detail', { id: item.id })).body.detail
  assert.equal(edited.notes, 'Look for checks.')
  assert.equal(edited.thinking, 'T3')
})

test('no-question games are retained and older full games can add legal manual Black moves', async (t) => {
  const { call, list, sqlite } = database(t)
  const pgn = '[White "First"]\n[Black "Second"]\n\n1. f3 e5 2. g4 Nc6 *'
  const legacy = [{ name: 'older.pgn', pgn }]
  assert.equal((await call('import', { files: legacy, selection: [choice(0, 'b')] })).body.gamesSaved, 1)
  assert.equal((await list()).total, 0)
  const row = { ...selected(4, '', 'T1'), answer: 'd8h4', line: ['d8h4'], hints: ['Check forcing moves.', ''] }
  assert.equal((await call('import', { files: legacy, selection: [choice(0, 'b', { ...row, answer: 'd8g2' })] })).body.gamesFailed, 1)
  assert.equal((await call('import', { files: legacy, selection: [choice(0, 'b', row)] })).body.positionsSaved, 1)
  assert.equal((await list({ unknown: 'only', color: ['b'] })).total, 1)
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS total FROM mistake_games').get().total, 1)
  const withTag = pgn.replace('Nc6', '{[%tqu "En","","","","d8h4","",10]} Nc6')
  assert.equal(parseReviewGame(withTag, 0).questions[0].kind, 'unlabelled')
  assert.equal((await call('import', { files: [{ name: 'tagged.pgn', pgn: withTag }], selection: [choice(0, 'b', row)] })).body.gamesFailed, 1)
})

test('standalone fragments can share source ID and enrich to verified full context with stable mistake IDs', async (t) => {
  const { call, list, sqlite } = database(t)
  const game = new Chess()
  game.move('f3')
  const firstFen = game.fen()
  game.move('e5'); game.move('g4')
  const secondFen = game.fen()
  const full = black.replace('[Site "Example"]', '[Site "Example"]\n[GameId "shared"]')
  const fragment = (fen, played, answer, san) => `[Site "Example"]
[GameId "shared"]
[Date "2026.11.01"]
[Black "ExamplePlayer"]
[White "Guest"]
[SetUp "1"]
[FEN "${fen}"]
[MistakeType "MT"]
[ThinkingError "T2"]

{[%tqu "En","Solve","","","${played}","Try again.",0,"${answer}","Correct.",10]} ${san} *`
  const fragments = [{ name: '-mistakes.pgn', pgn: fragment(firstFen, 'e7e5', 'd7d5', '1...d5') + '\n' + fragment(secondFen, 'b8c6', 'd8h4', '2...Qh4#') }]
  const result = await call('import', { files: fragments, selection: [choice(0, 'b', selected(2)), choice(1, 'b', selected(4))] })
  assert.equal(result.body.positionsSaved, 2)
  const fragmentDetail = (await call('detail', { id: (await list()).entries[0].id })).body.detail
  assert.equal(fragmentDetail.previousMove, undefined)
  const saved=await exportFile(call)
  const stage=await upload(call,saved)
  const plan=await call('backup',{op:'preview',...stage},'two')
  assert.equal(plan.status,200,JSON.stringify(plan.body))
  assert.equal((await call('backup',{op:'commit',...stage,ticket:plan.body.ticket},'two')).status,200)
  assert.deepEqual((await exportFile(call,'two')).data,saved.data)
  const before = (await list()).entries
  const importFull = await call('import', { files: [{ name: 'full.pgn', pgn: full }], selection: [choice(0, 'b', selected(4))] })
  assert.equal(importFull.body.gamesFailed, 0)
  assert.equal(importFull.body.positionsSaved, 0)
  assert.deepEqual((await list()).entries.map((item) => item.id), before.map((item) => item.id))
  assert.equal((await call('detail', { id: before[0].id })).body.detail.standalone, false)
  const again = await call('import', { files: fragments, selection: [choice(0, 'b', selected(2)), choice(1, 'b', selected(4))] })
  assert.equal(again.body.positionsSaved, 0)
  assert.equal(sqlite.prepare('SELECT count(*) AS total FROM mistake_games WHERE standalone = 0').get().total, 1)
  const changedGame = full.replace('2... Nc6', '2... a6')
  const collision = await call('preview', { files: [{ name: 'collision.pgn', pgn: changedGame }] })
  assert.match(collision.body.games[0].conflict, /different game data/)
})

test('all matching mistakes are shuffled without replacement, with server-gated hints and answers', async (t) => {
  const { call } = database(t)
  await call('import', { files, selection: [choice(0, 'b', selected(2, '', ''), selected(4)), normalChoices[1]] })
  let view = (await call('start', { filters: emptyFilters, limit: null })).body
  const positions = new Set()
  const step = async (action, params = {}) => {
    const result = await call('practice', { session: view.session, revision: view.revision, number: view.number, step: action, ...params })
    assert.equal(result.status, 200, JSON.stringify(result.body))
    view = result.body
  }
  const start = view
  assert.equal((await call('practice', { session: start.session, step: 'reveal' }, 'two')).status, 404)
  while (!view.summary) {
    assert.equal(view.total, 3)
    assert.equal(view.detail, undefined)
    assert.equal(view.visibleHints.length, 0)
    assert.equal(view.fen.includes('MT'), false)
    assert.equal(view.previousMove, view.fen.includes(' w ') ? 'g7g5' : view.fen.endsWith(' 1') ? 'f2f3' : 'g2g4')
    assert.equal(view.pgn, undefined)
    positions.add(view.fen)
    const fen = view.fen
    if (fen.includes(' b ') && fen.endsWith(' 1')) {
      await step('move', { uci: 'd7d5' })
      assert.equal(view.outcome, 'solved')
      assert.equal(view.detail.playedSan, 'e5')
    } else if (fen.includes(' b ')) {
      await step('hint')
      assert.deepEqual(view.visibleHints[0], { number: 1, text: 'Look for mate in one.' })
      await step('move', { uci: 'b8c6', check: true })
      assert.equal(view.review.thinking, 'T2')
      assert.doesNotMatch(JSON.stringify(view.review), /h4/)
      assert.equal(view.outcome, '')
      assert.equal(view.detail, undefined)
      assert.equal(view.move.san, 'Nc6')
      assert.notEqual(view.fen, fen)
      const resumed = await call('practice', { step: 'resume' })
      assert.equal(resumed.body.fen, view.fen)
      assert.equal(resumed.body.move.uci, 'b8c6')
      assert.equal((await call('practice', {
        session: view.session, revision: view.revision, number: view.number, step: 'move', uci: 'd8h4',
      })).status, 400)
      await step('retry')
      assert.equal(view.fen, fen)
      assert.equal(view.review, undefined)
      assert.equal(view.move, undefined)
      assert.equal(view.previousMove, 'g2g4')
      await step('move', { uci: 'd8h4' })
      assert.equal(view.outcome, 'solved')
      assert.equal(view.move.san, 'Qh4#')
      assert.notEqual(view.fen, fen)
      assert.equal(view.detail.playedSan, 'Nc6')
      assert.equal(view.detail.previousMove, 'g2g4')
    } else {
      await step('reveal')
      assert.equal(view.outcome, 'revealed')
      assert.equal(view.move.san, 'Qh5#')
      assert.equal(view.detail.answers.find((answer) => answer.points > 0).san, 'Qh5#')
    }
    await step('next')
  }
  assert.equal(positions.size, 3)
  assert.deepEqual(view.summary, { total: 3, firstTry: 1, hints: 1, reveals: 1, solved: 2 })
})

test('starting a fresh set keeps a wrong move even when the player leaves before retrying', async (t) => {
  const { call } = database(t)
  await call('import', { files, selection: normalChoices })
  const first = (await call('start', { filters: { ...emptyFilters, color: ['b'] }, limit: null })).body
  const attempt = await call('practice', {
    session: first.session, revision: first.revision, number: 1, step: 'move', uci: 'b8c6',
  })
  assert.equal(attempt.status, 200)
  const before = await exportFile(call)
  assert.equal(before.counts.attempts, 1)
  const fresh = await call('start', {
    filters: emptyFilters, limit: null, replace: first.session, replaceRevision: attempt.body.revision,
  })
  assert.equal(fresh.status, 200)
  assert.notEqual(fresh.body.session, first.session)
  assert.equal(fresh.body.number, 1)
  const after = await exportFile(call)
  assert.deepEqual(after.data.library_events, before.data.library_events)
  assert.equal(after.data.library_encounters.find(e => e.session_id === first.session).wrong, 1)
})

test('revealing after a missed attempt keeps that move on the board for analysis', async (t) => {
  const { call } = database(t)
  await call('import', { files, selection: normalChoices })
  let view = (await call('start', { filters: { ...emptyFilters, color: ['b'] }, limit: null })).body
  const step = async (action, extra = {}) => {
    const response = await call('practice', { session: view.session, number: view.number, revision: view.revision, step: action, ...extra })
    assert.equal(response.status, 200)
    view = response.body
  }

  await step('move', { uci: 'b8c6' })
  const afterAttempt = view.fen
  assert.equal(view.detail, undefined)
  await step('reveal')
  assert.equal(view.outcome, 'revealed')
  assert.equal(view.fen, afterAttempt)
  assert.deepEqual(view.move, { uci: 'b8c6', san: 'Nc6', color: 'b', moveNumber: 2 })
  assert.equal(view.detail.answers.find((answer) => answer.points > 0).uci, 'd8h4')
})

test('private preview, reads, mutations and practice use the signed-in owner only', async (t) => {
  const { call, list, env } = database(t)
  for (const action of ['preview', 'import', 'list', 'detail', 'edit', 'delete', 'start', 'practice','tools','backup']) {
    assert.equal((await call(action, {}, '')).status, 401)
  }
  assert.equal((await call('preview', { files }, 'one', { origin: 'https://other.example' })).status, 403)
  assert.equal((await call('preview', { files }, 'two', { 'x-chessbadger-account': 'one' })).status, 401)
  await call('import', { files, selection: normalChoices, playerId: 'two' })
  assert.equal((await list({}, 'two')).total, 0)
  assert.equal((await call('preview', { files }, 'two')).body.games[0].existing, false)
  const item = (await list()).entries[0]
  for (const action of ['detail', 'edit', 'delete']) assert.equal((await call(action, item, 'two')).status, 404)
  assert.equal((await call('start', { filters: emptyFilters, limit: null, playerId: 'one' }, 'two')).body.summary.total, 0)
  assert.equal((await call('import', { files, selection: normalChoices }, 'two')).body.positionsSaved, 2)
  assert.equal((await call('delete', { id: item.id })).status, 400)
  assert.equal((await call('delete', { id: item.id, confirm:true })).status, 200)
  assert.equal((await list()).total, 1)
  assert.equal((await list({}, 'two')).total, 2)
  const progress = await getPublicProgress({ env, params: { handle: 'one' }, request: new Request('https://chessbadger.com/api/players/one/progress') })
  assert.equal(progress.status, 200)
  assert.ok(!(await progress.text()).includes('ExamplePlayer'))
})

test('practice includes every matching page and the active order survives a reload', async (t) => {
  const { call, list } = database(t)
  const turns = Array.from({ length: 24 }, (_, index) =>
    `${index + 1}. ${index % 2 === 0 ? 'Nf3 Nf6' : 'Ng1 Ng8'}`).join(' ')
  const pgn = `[White "Across Pages"]\n\n${turns} *`
  const rows = Array.from({ length: 24 }, (_, index) => ({
    ...selected(index * 2 + 1, 'OP', ''), answer: index % 2 === 0 ? 'g1f3' : 'f3g1',
  }))
  assert.equal((await call('import', { files: [{ name: 'pages.pgn', pgn }], selection: [choice(0, 'w', ...rows)] })).body.positionsSaved, 24)
  assert.equal((await list({ type: ['OP'] })).entries.length, 20)
  assert.equal((await list({ type: ['OP'] }, 'one', 2)).entries.length, 4)
  const session = (await call('start', { filters: { ...emptyFilters, type: ['OP'] }, limit: null })).body
  assert.equal(session.total, 24)
  assert.equal((await list()).activePractice, true)
  const resume = (await call('practice', { step: 'resume' })).body
  assert.deepEqual(resume, session)
  assert.equal((await call('practice', { step: 'resume' }, 'two')).status, 404)
  await call('practice', { session: session.session, step: 'end' })
  assert.equal((await list()).activePractice, false)
  const short = (await call('start', { filters: { ...emptyFilters, type: ['OP'] }, limit: 3 })).body
  assert.equal(short.total, 3)
  assert.equal(short.number, 1)
})

test('an ID-less fragment with multiple verified full-game matches is flagged', async (t) => {
  const { call, list } = database(t)
  const headers = '[Site "Example"]\n[Date "2026.11.01"]\n[White "Guest"]\n[Black "ExamplePlayer"]\n'
  const played = '1. f3 e5 2. g4 Nc6 *'
  const full = [1, 2].map((index) => ({ name: `source-${index}.pgn`, pgn: headers + `[GameId "${index}"]\n\n` + played }))
  await call('import', { files: full, selection: [choice(0, 'b'), choice(1, 'b')] })
  const board = new Chess()
  board.move('f3'); board.move('e5'); board.move('g4')
  const pgn = headers + `[FEN "${board.fen()}"]\n[MistakeType "?"]\n\n2...Qh4# *`
  const data = { files: [{ name: 'unknown-mistakes.pgn', pgn }] }
  assert.match((await call('preview', data)).body.games[0].conflict, /Multiple full games/)
  const { body } = await call('import', { ...data, selection: [choice(0, 'b', selected(4))] })
  assert.equal(body.gamesFailed, 0)
  assert.equal(body.positionsFailed, 1)
  assert.equal((await list()).total, 0)
})

test('malformed tags are flagged, quoted delimiters survive, and unsupported editions require review', () => {
  const game = black.replace('"Find a better move."', '"Look at this } and ] plus [%tqu as text."')
    .replace('[GRVersion "1"]', '[GRVersion "17"]')
  const parsed = parseReviewGame(game, 0)
  assert.match(parsed.questions[1].prompt, /this } and \] plus \[%tqu/)
  assert.equal(parsed.questions[1].include, false)
  assert.match(parsed.warnings[0], /Unsupported/)
  const broken = black.replace('"d8h4","Good.', '"d8h9","Good.')
  const invalid = parseReviewGame(broken, 0).questions[1]
  assert.equal(invalid.include, false)
  assert.match(invalid.warnings[0], /invalid or duplicate answer/)
})

const analysis = (call, op, data = {}, who = 'one') => call('analysis', { op, ...data }, who)
const resultsFor = (job) =>
  job.moves.flatMap((move, i) => {
    const score = { line: [move], unit: 'cp', value: 100, depth: 12, nodes: 49000, ms: 50 }
    return i % 2 ? [] : [{ ply: job.history.length + 1 + i, best: score, played: score, grade: 'Blunder' }]
  })
const submit = (call, job, who) => analysis(call, 'save', { ...job, results: resultsFor(job) }, who)
const next = async (call) => (await analysis(call, 'work')).body.job
const ordinary =
  '[GRVersion "1"]\n[GRSide "White"]\n[TimeControl "900+10"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O *'
const batch = (pgn) => ({ files: [{ name: 'test.pgn', pgn }], selection: [choice(0, 'w')] })

test('automatic queue, lease race, pause, exclusion, crash, invalid results, expiry and owner isolation', async (t) => {
  const { call, sqlite, list } = database(t)
  await call('preview', batch(ordinary))
  assert.equal(await next(call), null)
  assert.equal((await call('import', batch('[BlackType "program"]\n' + ordinary))).body.gamesSkipped, 1)
  assert.equal(await next(call), null)
  const {
    gameIds: [id],
    positionsSaved,
  } = (await call('import', batch(ordinary))).body
  assert.equal(positionsSaved, 0)
  assert.equal((await list()).total, 0)
  assert.equal((await analysis(call, 'status', {}, '')).status, 401)
  const pair = await Promise.all([next(call), next(call)])
  assert.equal(pair.filter(Boolean).length, 1)
  const first = pair.find(Boolean)
  assert.equal(first.id, id)
  assert.equal((await analysis(call, 'detail', { id }, 'two')).status, 400)
  assert.equal((await submit(call, first, 'two')).status, 400)
  assert.equal((await analysis(call, 'status', {}, 'two')).body.games.length, 0)
  assert.equal((await analysis(call, 'save', { ...first, results: [{ ply: 100 }] })).status, 400)
  assert.equal((await submit(call, first)).body.state, 'pending')
  assert.equal((await submit(call, first)).status, 400)
  const second = await next(call)
  assert.equal(second.offset, 4)
  await analysis(call, 'fail', second)
  assert.equal(await next(call), null)
  await analysis(call, 'retry')
  const retry = await next(call)
  sqlite.exec('UPDATE game_analysis SET expires=0')
  const resumed = await next(call)
  assert.equal(resumed.offset, 4)
  assert.equal((await submit(call, retry)).status, 400)
  await analysis(call, 'paused', { value: true })
  assert.equal((await submit(call, resumed)).status, 400)
  assert.equal(await next(call), null)
  await analysis(call, 'paused', { value: false })
  const last = await next(call)
  assert.equal((await submit(call, last)).body.state, 'complete')
  const summary = async () => (await analysis(call, 'status')).body.summary
  assert.equal((await summary()).blunders, 0)
  assert.equal((await summary()).moves, 5)
  await analysis(call, 'again', { id })
  assert.equal((await summary()).games, 1)
  const replace = await next(call)
  await analysis(call, 'exclusion', { id, value: 'bot' })
  assert.equal((await submit(call, replace)).status, 400)
  assert.equal((await summary()).games, 0)
  assert.equal(await next(call), null)
  await analysis(call, 'exclusion', { id, value: 'human' })
  assert.equal(await next(call), null)
  assert.equal((await summary()).games, 1)
  await call('import', batch(ordinary.replace('e4', 'e4 {[%emt 0:00:03.6]}')))
  assert.equal(await next(call), null)
  assert.equal((await analysis(call, 'detail', { id })).body.timing.readings[0].elapsed, 3600)
  await call('import', batch(ordinary))
  assert.equal(await next(call), null)
  await analysis(call, 'coverage', { ids: [id], value: 'training only' })
  assert.equal(await next(call), null)
  assert.equal((await summary()).games, 0)
  await analysis(call, 'coverage', { id, value: 'fully reviewed' })
  await analysis(call, 'side', { id, value: 'b' })
  assert.equal((await next(call)).history.length, 1)
  assert.equal((await summary()).games, 0)
})
test('adapter streams complete, partial and legacy records across owners without leases or double counts', async (t) => {
  const {
    call,
    env: { DB },
    sqlite,
  } = database(t)
  const ids = new Map()
  for (let i = 0; i < 18; i++) {
    const data = batch(
      '[Site "Example"]\n[GameId "' + i + '"]\n' + ordinary.replace('e4', 'e4 {[%clk 0:15:07.3]}'),
    )
    const imported = async (who) => (await call('import', data, who)).body.gameIds[0]
    ids.set(await imported('one'), await imported('two'))
  }
  for (let i = 0; i < 3; i++) await submit(call, await next(call))
  const live = await next(call)
  const chunks = await Array.fromAsync(exportAnalysis(DB, 'one', 4))
  assert.equal(chunks.length, 5)
  assert(!JSON.stringify(chunks).includes(live.lease))
  assert.deepEqual((await planAnalysisRestore(DB, 'two', undefined, ids)).statements, [])
  await assert.rejects(planAnalysisRestore(DB, 'two', chunks.slice(0, -1), ids))
  const damaged = structuredClone(chunks)
  damaged[0].count = 100
  await assert.rejects(planAnalysisRestore(DB, 'two', damaged, ids))
  for (let i = 0; i < 2; i++) {
    const plan = await planAnalysisRestore(DB, 'two', chunks, ids)
    assert.deepEqual(plan.counts, { complete: 1, partial: 1, moves: 9, outdated: 0, stale: 0 })
    await DB.batch(plan.statements)
    const status = (await analysis(call, 'status', {}, 'two')).body
    assert.equal(status.summary.games, 1)
    assert.equal(status.games.find((g) => g.id === ids.get(live.id)).progress, 4)
    assert.equal(status.games.length, 18)
  }
  const saved = sqlite.prepare("SELECT * FROM game_analysis WHERE player_id='one' AND state='complete'").get()
  const restored = sqlite
    .prepare("SELECT * FROM game_analysis WHERE player_id='two' AND id=?")
    .get(ids.get(saved.id))
  assert.equal(restored.current_run, saved.current_run)
  assert.equal(restored.timing, saved.timing)
  assert.equal(restored.lease, null)
})
test('migrated games backfill after new imports, link current manual entries, invalidate changed source', async (t) => {
  const { call, sqlite } = database(t)
  await call('import', { files, selection: normalChoices })
  sqlite.exec(
    'DROP TRIGGER analysis_import; DROP TRIGGER analysis_change; DROP TABLE game_analysis; DROP TABLE analysis_settings',
  )
  sqlite.exec(readFileSync(new URL('../migrations/0094_game_analysis.sql', import.meta.url), 'utf8'))
  sqlite.exec(readFileSync(new URL('../migrations/0100_import_analysis.sql', import.meta.url), 'utf8'))
  await analysis(call, 'pause_old', { value: true })
  assert.equal(await next(call), null)
  const id = (await call('import', batch(ordinary))).body.gameIds[0]
  assert.equal((await next(call)).id, id)
  await analysis(call, 'exclusion', { id, value: 'excluded' })
  await analysis(call, 'pause_old', { value: false })
  for (let i = 0; i < 2; i++) {
    const j = await next(call)
    await submit(call, j)
    const d = (await analysis(call, 'detail', { id: j.id })).body
    assert.equal(d.moves.at(-1).link, 'Logged mistake')
    assert.equal(d.moves.at(-1).saved.thinking_error, 'T2')
    if (d.side === 'b') assert.equal(d.moves[0].link, 'Practice only')
  }
  sqlite.exec("UPDATE mistake_games SET pgn=replace(pgn,'1. f3','1. f4') WHERE side='b'")
  assert.equal((await analysis(call, 'status')).body.summary.games, 1)
  assert.equal((await next(call)).history[0], 'f2f4')
})

test('manual edits and compatible duplicates preserve the engine run and the original decision', async (t) => {
  const { call, list, sqlite } = database(t)
  await analysis(call, 'default', { value: 'fully reviewed' })
  const report = (await call('import', { files, selection: normalChoices })).body
  for (let i = 0; i < 2; i++) await submit(call, await next(call))
  const item = (await list()).entries.find((row) => row.color === 'w')
  await call('edit', { id: item.id, revision: item.revision, notes: 'Plan', type: 'OP', thinking: 'T1' })
  await call('import', { files, selection: normalChoices.map((c) => ({ ...c, keepExisting: true })) })
  assert.equal(await next(call), null)
  const id = report.gameIds[1]
  const d = (await analysis(call, 'detail', { id })).body
  assert.equal(d.moves.at(-1).saved.thinking_error, 'T1')
  assert.equal(d.moves.at(-1).original, 'log')
  assert.equal((await analysis(call, 'status')).body.games[0].coverage, 'fully reviewed')
  sqlite
    .prepare(
      "UPDATE game_analysis SET profile='old',totals=json_set(totals,'$.profile','old'),current_run=json_set(current_run,'$.profile.id','old') WHERE id=?",
    )
    .run(id)
  assert.equal(await next(call), null)
  assert.equal((await analysis(call, 'status')).body.summary.games, 1)
  await analysis(call, 'outdated')
  const job = await next(call)
  assert.equal(job.id, id)
  assert.equal((await analysis(call, 'status')).body.summary.games, 1)
  await submit(call, job)
  assert.equal((await analysis(call, 'status')).body.summary.games, 2)
})

import { localDay, schedule, mastery } from '../src/lib/reviewSchedule.ts'
test('calendar intervals and mastery cross DST and midnight', () => {
  const day = localDay('America/Denver', Date.parse('2026-03-08T06:59Z'))
  assert.equal(day, '2026-03-07')
  assert.equal(localDay('America/Denver', Date.parse('2026-03-08T07:00Z')), '2026-03-08')
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((n) => schedule(day, n, false, 0).days),
    [7, 21, 60, 120, 120],
  )
  assert.deepEqual(
    [1, 2].map((n) => schedule(day, 3, false, n).days),
    [4, 2],
  )
  assert.deepEqual(schedule('2026-12-31', 4, true, 2), { days: 1, rule: 1, due: '2027-01-01', streak: 0 })
  assert.equal(mastery(1, 4), 'Mastered')
})
async function upload(call, file, token = 'two') {
  const id = crypto.randomUUID(),
    chunks = JSON.stringify(file).match(/[\s\S]{1,200000}/gu)
  for (const [part, value] of chunks.entries())
    assert.equal((await call('backup', { op: 'part', id, part, value }, token)).status, 200)
  return { id, parts: chunks.length }
}
const exportFile = async (call, token = 'one') => (await call('backup', { op: 'export' }, token)).body.file
test('daily miss, retry, timing, recovery, merge, replace and rollback', async (t) => {
  const { call, list, sqlite } = database(t)
  await call('import', { files, selection: normalChoices })
  const today = await call('tools', { op: 'today', value: 'America/Denver' })
  assert.equal(today.body.fresh, 2)
  const [item] = (await list({ color: ['w'] })).entries
  await call('tools', { op: 'retire', id: item.id, revision: 0 })
  const v = (await call('start', { mode: 'daily', limit: 10 })).body
  assert.equal(v.total, 1)
  const act = (view, step, uci, token) =>
    call('practice', { session: view.session, revision: view.revision, number: 1, step, uci, elapsed: 700 }, token)
  const hint = (await act(v, 'hint')).body
  const miss = (await act(hint, 'move', 'b8c6')).body
  await act(hint, 'move', 'b8c6')
  const retry = (await act(miss, 'retry')).body
  const pos = (await list({ failed: 'last' })).entries[0]
  assert.equal(pos.scheduleRevision, 1)
  const file = await exportFile(call)
  assert.equal(file.counts.attempts, 1)
  const input = await upload(call, file)
  const backup = (op, extra = {}, token = 'two') => call('backup', { op, ...input, ...extra }, token)
  assert.equal((await backup('preview', {}, 'one')).status, 400)
  const preview = await backup('preview')
  assert.equal(preview.status, 200, JSON.stringify(preview.body))
  const commit = await backup('commit', { ticket: preview.body.ticket })
  assert.equal(commit.status, 200, JSON.stringify(commit.body))
  assert.deepEqual((await exportFile(call, 'two')).data, file.data)
  const solved = (await act(retry, 'move', 'd8h4', 'two')).body
  assert.equal(solved.detail.due, pos.due)
  assert.equal(solved.detail.scheduleRevision, 1)
  assert.equal((await act(solved, 'next', undefined, 'two')).body.breakdown.retries, 1)
  assert.equal((await exportFile(call)).counts.attempts, 1)
  await call('edit', { ...pos, notes: '♞ café' }, 'two')
  Object.assign(input, await upload(call, file))
  const merge = (await backup('preview')).body
  assert.ok(merge.conflicts)
  assert.equal((await backup('commit', { ticket: merge.ticket })).status, 200)
  const newer = await exportFile(call, 'two')
  assert.equal(newer.counts.attempts, 2)
  assert.equal((await list({}, 'two')).entries[0].notes, '♞ café')
  Object.assign(input, await upload(call, file))
  const replace = { replace: true, ack: true, confirm: 'REPLACE' }
  const p = (await backup('preview', replace)).body
  assert.equal((await backup('commit', { ...replace, ticket: p.ticket })).status, 400)
  replace.safety = (await backup('export', { ticket: p.ticket })).body.safety
  sqlite.exec("CREATE TRIGGER interrupt BEFORE INSERT ON library_events BEGIN SELECT RAISE(ABORT,'fail'); END;")
  assert.equal((await backup('commit', { ...replace, ticket: p.ticket })).status, 400)
  assert.deepEqual((await exportFile(call, 'two')).data, newer.data)
  sqlite.exec('DROP TRIGGER interrupt')
  const safety = (await backup('export', { ticket: p.ticket })).body
  replace.safety = safety.safety
  assert.equal((await backup('commit', { ...replace, ticket: p.ticket })).status, 200)
  assert.deepEqual((await exportFile(call, 'two')).data, file.data)
  Object.assign(input, await upload(call, safety.file))
  const undo = (await backup('preview', replace)).body
  replace.safety = (await backup('export', { ticket: undo.ticket })).body.safety
  assert.equal((await backup('commit', { ...replace, ticket: undo.ticket })).status, 200)
  assert.deepEqual((await exportFile(call, 'two')).data, newer.data)
  assert.deepEqual((await exportFile(call)).data, file.data)
})

test('large portable library includes relative sets, later pages, zero-position games and all attempts', async (t) => {
  const { call, sqlite, list } = database(t)
  const clock=t.mock.method(Date, 'now', () => Date.parse('2026-12-03T16:00Z'))
  await call('tools', { op: 'today', value: 'America/Denver' })
  const filters = { ...emptyFilters, color: ['b'], thinking: ['T2'], period: 'last', failed: 'ever' }
  const turns = Array.from({ length: 24 }, (_, i) => i + 1 + '. ' + (i % 2 ? 'Ng1 Ng8' : 'Nf3 Nf6')).join(' ')
  const rows = Array.from({ length: 24 }, (_, i) => ({ ...selected(2 * i + 2), answer: i % 2 ? 'f6g8' : 'g8f6' }))
  const pgn = '[White "Across pages"]\n[Date "2026.11.21"]\n\n' + turns + ' *'
  assert.equal(
    (await call('import', { files: [{ name: 'p.pgn', pgn }], selection: [choice(0, 'b', ...rows)] })).body
      .positionsSaved,
    24,
  )
  const item = (await list({}, 'one', 2)).entries[0]
  await call('edit', { ...item, notes: '♞ 🧩 café' })
  await call('tools', { op: 'set', name: 'Black T2', value: { filters, limit: 5, review: false } })
  for (let i = 0; i < 8; i++) {
    const padded =
      '[White "Game ' + i + '"]\n[GRVersion "1"]\n[GRSide "White"]\n\n1. e4 {' + 'x'.repeat(210000) + '} *'
    const r = await call('import', { files: [{ name: 'empty.pgn', pgn: padded }], selection: [choice(0, 'w')] })
    assert.equal(r.body.gamesSaved, 1, JSON.stringify(r.body))
  }
  const v = (await call('start', { filters: { ...emptyFilters, search: 'café' }, limit: 1 })).body
  assert.equal(v.total, 1)
  const encounter = sqlite.prepare('SELECT id FROM library_encounters').get().id
  const stmt = sqlite.prepare("INSERT INTO library_events VALUES('one',?,?,?,?,?,?)")
  for (let i = 1; i <= 1001; i++) {
    const uci = 'e7e5'
    stmt.run(
      crypto.randomUUID(),
      encounter,
      2 * i - 1,
      Date.now(),
      'move',
      JSON.stringify({ uci, san: 'e5', correct: false, elapsed: 2 }),
    )
    stmt.run(crypto.randomUUID(), encounter, 2 * i, Date.now(), 'retry', '{"elapsed":0}')
  }
  sqlite.exec(
    "UPDATE library_encounters SET wrong=1001,elapsed=2002; UPDATE mistake_practice_sessions SET revision=2002,state_json=json_set(state_json,'$.current.tried',json('true'),'$.current.wrong',1001,'$.wrong',1001,'$.elapsed',2002)",
  )
  assert.equal((await list(filters)).entries[0].id, item.id)
  const file = await exportFile(call)
  assert.ok(Buffer.byteLength(JSON.stringify(file)) > 1600000)
  if (process.env.CB_SCALE_FIXTURE) writeFileSync(process.env.CB_SCALE_FIXTURE, JSON.stringify(file))
  assert.equal(file.counts.attempts, 1001)
  assert.equal(file.counts.mistake_games, 9)
  for (let n = 0; n < 2; n++) {
    const parts = await upload(call, file)
    const p = await call('backup', { op: 'preview', ...parts }, 'two')
    assert.equal(p.status, 200, JSON.stringify(p.body))
    assert.equal((await call('backup', { op: 'commit', ...parts, ticket: p.body.ticket }, 'two')).status, 200)
    assert.deepEqual((await exportFile(call, 'two')).data, file.data)
  }
  assert.equal((await list(filters, 'two')).total, 1)
  clock.mock.mockImplementation(() => Date.parse('2027-01-01T16:00Z'))
  assert.equal((await list(filters, 'two')).total, 0)
  assert.equal((await call('practice', { step: 'resume' }, 'two')).status, 404)
  assert.equal((await exportFile(call, 'two')).counts.attempts, 1001)
})

test('validation rejects corruption, broken references, expired staging and stale confirmations', async (t) => {
  const { call, sqlite } = database(t)
  await call('import', { files, selection: normalChoices })
  const original = await exportFile(call)
  const corrupt = structuredClone(original)
  corrupt.data.player_mistakes[0].game_id = crypto.randomUUID()
  for (const file of [{ ...original, version: 4 }, { ...original, checksum: 'bad' }, corrupt]) {
    if (file === corrupt) {
      const { checksum, ...payload } = file
      file.checksum = createHash('sha256').update(JSON.stringify(payload)).digest('hex')
    }
    const parts = await upload(call, file)
    assert.equal((await call('backup', { op: 'preview', ...parts }, 'two')).status, 400)
    await call('backup', { op: 'cancel', ...parts }, 'two')
    assert.equal((await call('backup', { op: 'preview', ...parts }, 'two')).status, 400)
  }
  const stage = await upload(call, original)
  const preview = await call('backup', { op: 'preview', ...stage }, 'two')
  await call('tools', { op: 'zone', value: 'UTC' }, 'two')
  assert.equal((await call('backup', { op: 'commit', ...stage, ticket: preview.body.ticket }, 'two')).status, 400)
  sqlite.exec('UPDATE library_uploads SET expires=0')
  assert.equal((await call('backup', { op: 'preview', ...stage }, 'two')).status, 400)
  assert.equal((await exportFile(call, 'two')).counts.mistake_games, 0)
  assert.deepEqual((await exportFile(call)).data, original.data)
})

test('queue priority, manual override, hint-only end, custom practice, retirement and stale revisions', async (t) => {
  const { call, list, sqlite } = database(t)
  t.mock.method(Date, 'now', () => Date.parse('2026-12-31T16:00Z'))
  await call('import', { files, selection: [choice(0, 'b', selected(2), selected(4)), normalChoices[1]] })
  sqlite.exec(
    "UPDATE player_mistakes SET rule=1,due=CASE ply WHEN 2 THEN '2026-12-30' ELSE '2026-12-31' END WHERE ply<>5",
  )
  const q = (await call('tools', { op: 'today', value: 'UTC' })).body
  assert.deepEqual([q.overdue, q.today, q.fresh], [1, 1, 1])
  let v = (await call('start', { mode: 'daily', limit: 1 })).body
  assert.ok(v.fen.endsWith(' 1'))
  const action = (v, step, uci) =>
    call('practice', { session: v.session, number: v.number, revision: v.revision, step, uci, elapsed: 321 })
  assert.equal((await action(v, 'move', 'a1a8')).status, 400)
  v = (await action(v, 'hint')).body
  await action(v, 'end')
  const m = (await list({ status: ['Overdue'] })).entries[0]
  assert.equal(m.scheduleRevision, 0)
  const history = (await call('tools', { op: 'history', id: m.id })).body
  assert.equal(history.rows[0].elapsed, 642)
  assert.equal(history.scored, 0)
  await call('tools', { op: 'date', value: '2027-02-01', id: m.id, revision: 0 })
  assert.equal((await list({ status: ['Due now'] })).total, 2)
  const filters = { ...emptyFilters, status: ['Scheduled later'] }
  v = (await call('start', { filters, limit: null })).body
  v = (await action(v, 'reveal')).body
  assert.equal(v.detail.due, '2027-01-01')
  await action(v, 'next')
  v = (await call('start', { mode: 'review', filters, limit: null })).body
  assert.equal(v.mode, 'custom')
  // Simulate resuming a custom review created before the mode selector was removed.
  sqlite.exec(`UPDATE mistake_practice_sessions SET state_json=json_set(state_json,'$.mode','review');
    UPDATE library_sessions SET mode='review' WHERE ended IS NULL`)
  const results = await Promise.all([action(v, 'move', 'd7d5'), action(v, 'reveal')])
  assert.equal(new Set(results.filter((r) => r.status === 200).map((r) => r.body.outcome)).size, 1)
  assert.equal(
    sqlite
      .prepare(
        'SELECT count(*) n FROM library_events a JOIN library_encounters e ON e.id=a.encounter_id WHERE session_id=?',
      )
      .get(v.session).n,
    1,
  )
  const later = (await list({ status: ['Scheduled later'] })).entries[0]
  assert.equal(later.scheduleRevision, 2)
  assert.equal(later.due, '2027-01-01')
  await call('tools', { op: 'retire', id: m.id, revision: 2 })
  assert.equal((await list()).total, 2)
  await call('tools', { op: 'activate', id: m.id, revision: 3 })
  assert.equal((await list({ status: ['Due now'] })).total, 3)
})

test('portable example, two independent continuations and repeat merge', async (t) => {
  const { call } = database(t)
  const load = async (file, owner) => {
    const stage = await upload(call, file, owner)
    const plan = await call('backup', { op: 'preview', ...stage }, owner)
    assert.equal(plan.status, 200, JSON.stringify(plan.body))
    const result = await call('backup', { op: 'commit', ...stage, ticket: plan.body.ticket }, owner)
    assert.equal(result.status, 200, JSON.stringify(result.body))
  }
  await call('import', { files, selection: normalChoices })
  const white = (await call('list', { filters: { ...emptyFilters, color: ['w'] }, page: 1 })).body.entries[0]
  await call('tools', { op: 'retire', id: white.id, revision: 0 })
  const start = (await call('start', { mode: 'daily', limit: 1 })).body
  const site = await exportFile(call)
  await load(site, 'two')
  for (const [token, uci] of [
    ['one', 'b8c6'],
    ['two', 'd8h4'],
  ]) {
    const progress = await call(
      'practice',
      { step: 'move', session: start.session, revision: 0, number: 1, uci },
      token,
    )
    await call('practice', { step: 'end', session: start.session, revision: progress.body.revision }, token)
  }
  const example = await exportFile(call)
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/library-v3.json', import.meta.url), 'utf8'))
  const preview = await call('backup', { op: 'preview', ...(await upload(call, fixture)) }, 'two')
  assert.equal(preview.status, 200)
  await load(example, 'two')
  await load(example, 'two')
  const merged = await exportFile(call, 'two')
  assert.equal(merged.counts.attempts, 2)
  assert.equal(merged.counts.library_encounters, 2)
  assert.equal(merged.data.player_mistakes.find((m) => m.rule).streak, 1)
})

import { defaults as reportDefaults } from '../src/lib/performance.ts'
test('private performance views, practice, isolation and backup round trip', async (t) => {
  const { call, sqlite } = database(t)
  const dashboard = 'playing',
    settings = { ...reportDefaults(false), period: 'all', compare: 'off' }
  const perf = (op, args = {}, token = 'one') => call('performance', { dashboard, op, ...args }, token)
  await call('import', { files, selection: [choice(0, 'b', selected(2), selected(4)), normalChoices[1]] })
  await call('import', { files, selection: normalChoices }, 'two')
  while (true) {
    const job = await next(call)
    if (!job) break
    await submit(call, job)
  }
  sqlite.exec("UPDATE game_analysis SET coverage='fully reviewed' WHERE player_id='one'")
  await perf('save', { name: 'Entire history', settings })
  await perf('save', { name: '', settings })
  const r = await perf('report')
  assert.equal(r.status, 200, JSON.stringify(r.body.error))
  assert.equal(r.body.sample, 2)
  assert.equal((await perf('report', {}, '')).status, 401)
  assert.equal((await perf('report', {}, 'two')).body.views.length, 0)
  const key = r.body.sections
    .find((s) => s.style === 'heat')
    .rows.at(-1)
    .cells.at(-1).key
  const group = { version: r.body.version, key, page: 1 }
  const ev = await perf('evidence', group)
  assert.equal(ev.body.total, 2)
  assert.equal((await perf('game', { id: ev.body.rows[0].game }, 'two')).status, 400)
  assert.equal((await perf('start', { ...group, limit: null }, 'two')).status, 400)
  const start = await perf('start', { ...group, limit: null, review: true })
  assert.equal(start.body.total, 2)
  assert.equal(start.body.mode, 'custom')
  assert.equal(start.body.detail, undefined)
  const before = await exportFile(call)
  await perf('report')
  assert.deepEqual((await exportFile(call)).data, before.data)
  const parts = await upload(call, before)
  const p = await call('backup', { op: 'preview', ...parts }, 'two')
  const result = await call('backup', { op: 'commit', ...parts, ticket: p.body.ticket }, 'two')
  assert.equal(result.status, 200, JSON.stringify(result.body))
  const b = (await perf('report', {}, 'two')).body
  assert.equal(b.views[0].name, 'Entire history')
  assert.equal(b.settings.period, 'all')
  assert.equal(b.sample, 2)
})

import { sourceFor, profile, policy, totals, validateResult } from '../src/lib/gameAnalysis.ts'
import { localDay as reportDay, addDays } from '../src/lib/reviewSchedule.ts'
test('weekly review at scale, paged evidence and blind selection across pages', async (t) => {
  const { call, sqlite } = database(t)
  const now = Date.now(),
    today = reportDay('UTC', now),
    json = JSON.stringify
  const types = ['MT', 'FT', 'MT', 'HP', 'CE', 'PS', 'KS', 'MT', 'OP', 'EG', 'MC']
  const moves = 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Nb8 d4 Nbd7 c4 c6 Nc3 Bb7 Be3'.split(
    ' ',
  )
  const store = sqlite.prepare(
    "UPDATE game_analysis SET state=?,coverage=?,source=?,current_run=?,timing=?,totals=?,profile=? WHERE player_id='one' AND id=?",
  )
  await call('tools', { op: 'today', value: 'UTC' })
  for (let i = 0; i < 108; i++) {
    const days = i < 22 ? Math.floor(i * 1.35) : i < 45 ? 30 + Math.floor((i - 22) * 1.29) : i + 17
    const side = i % 3 ? 'w' : 'b'
    const date = addDays(today, -days).replaceAll('-', '.')
    const name = 'Guest ' + (i + 1)
    const pgn =
      '[White "' +
      (side === 'w' ? 'Sample' : name) +
      '"]\n[Black "' +
      (side === 'w' ? name : 'Sample') +
      '"]\n[WhiteElo "' +
      (1610 - i) +
      '"]\n[BlackElo "' +
      (1615 - i) +
      '"]\n[Event "Practice ' +
      i +
      '"]\n[Site "Example"]\n[Date "' +
      date +
      '"]\n[TimeControl "900+10"]\n[ECO "C92"]\n[Opening "Ruy Lopez"]\n[Result "' +
      ['1-0', '0-1', '1/2-1/2'][i % 3] +
      '"]\n\n' +
      moves
        .map(
          (m, j) =>
            (j % 2 ? '' : j / 2 + 1 + '. ') +
            m +
            ' {[%clk 0:' +
            new Date(
              900000 -
                Math.floor(j / 2) * 7000 -
                8000 -
                (j >= 20 ? [-14000, -10000, 0, 6000, 18000, 51000][i % 6] : 0),
            )
              .toISOString()
              .slice(14, 19) +
            ']}',
        )
        .join(' ') +
      ' *'
    const parsed = parseReviewGame(pgn, 0)
    const source = sourceFor(parsed, side)
    const pos = source.positions[0],
      alt = new Chess(pos.fen).moves({ verbose: true }).find((m) => m.lan !== pos.played)
    const row = {
      ...selected(pos.ply, types[i % 11], ['T2', 'T1', 'T2', 'T3', 'T2'][i % 5]),
      answer: alt.lan,
      hints: ['Look for threats', 'Consider the center'],
    }
    const r = (await call('import', { files: [{ name: 'example.pgn', pgn }], selection: [choice(0, side, row)] }))
      .body
    assert.equal(r.positionsSaved, 1, json(r))
    const decisions = source.positions.map((p, j) => {
      const score = { unit: 'cp', value: 20, nodes: 49999, depth: 12, ms: 180, line: [p.played] }
      const loss =
        j === 0 && i % 4 === 0
          ? 120
          : j === 10 && i % 6 === 0
            ? 275
            : j === 10 && i % 4 === 0
              ? 120
              : j === 5 && i % 2
                ? 115
                : (j === 3 && i % 5 === 1) || (j === 8 && i % 7 === 2) || (i > 22 && j === 6 && i % 4 === 0)
                  ? 275
                  : 0
      const best = loss
        ? { ...score, line: [new Chess(p.fen).moves({ verbose: true }).find((m) => m.lan !== p.played).lan] }
        : score
      return validateResult(p, { best, played: { ...score, value: 20 - loss }, ply: p.ply })
    })
    const complete = ![6, 14].includes(i)
    store.run(
      complete ? 'complete' : 'pending',
      i % 9 ? 'fully reviewed' : 'partially reviewed',
      json(source),
      complete ? json({ profile, policy, completed: now, moves: decisions }) : null,
      json(parsed.timing),
      complete ? json(totals(decisions, parsed.timing)) : null,
      profile.id,
      r.gameIds[0],
    )
  }
  const items = sqlite.prepare("SELECT * FROM player_mistakes WHERE player_id='one' ORDER BY rowid").all()
  sqlite.prepare('UPDATE performance_history SET at=?').run(now - 130 * 86400000)
  for (const [i, m] of items.entries()) {
    if (i % 7)
      sqlite
        .prepare('UPDATE player_mistakes SET rule=1,streak=?,retired=?,due=? WHERE id=?')
        .run(i % 6, i % 25 === 0 ? 1 : 0, addDays(today, (i % 14) - 2), m.id)
    sqlite
      .prepare("UPDATE performance_history SET at=? WHERE mistake_id=? AND kind='change'")
      .run(now - (i % 90) * 86400000, m.id)
  }
  const insert = sqlite.prepare("INSERT INTO library_encounters VALUES('one',?,?,?,?,?,?,?,?,?,?,?,?,?)")
  const event = sqlite.prepare("INSERT INTO library_events VALUES('one',?,?,?,?,?,?)")
  let total = 0
  for (let d = 0; d < 100; d++) {
    const at = now - d * 86400000 - 120000,
      session = crypto.randomUUID()
    sqlite
      .prepare("INSERT INTO library_sessions VALUES('one',?,?,?,?,?)")
      .run(session, ['daily', 'daily', 'review', 'custom'][d % 4], at, at + 28800000, at + 60000)
    for (let j = 0; j < 10 + (d % 7); j++) {
      const m = items[(d * 13 + j) % items.length],
        a = JSON.parse(m.answers_json),
        id = crypto.randomUUID()
      const hints = j === 8 || (j === 7 && d % 2) ? 1 : 0,
        miss = j === 5 || (j === 6 && d % 3) || (j === 3 && d > 30) ? 1 : 0
      const reveal = j === 9 && d % 2,
        elapsed = 7200 + ((d * 173 + j * 521) % 24000)
      insert.run(
        id,
        session,
        m.id,
        j + 1,
        at,
        at + j * 1000,
        reportDay('UTC', at),
        json({
          fen: m.fen,
          type: m.mistake_type,
          thinking: m.thinking_error,
          answers: a,
          hints: JSON.parse(m.hints_json),
        }),
        reveal ? 'revealed' : 'solved',
        hints,
        miss,
        elapsed,
        null,
      )
      const act = (seq, kind, data) =>
        event.run(crypto.randomUUID(), id, seq, at + j * 1000, kind, json({ elapsed: 0, ...data }))
      if (hints) act(1, 'hint', { stage: 1 })
      if (miss) {
        act(2, 'move', { uci: m.played, san: m.played_san, correct: false })
        act(3, 'retry', {})
      }
      if (reveal) act(4, 'reveal', { elapsed })
      else act(4, 'move', { uci: a[0].uci, san: a[0].san, correct: true, elapsed })
      total++
    }
  }
  const settings = { ...reportDefaults(true), period: 'all', compare: 'off' }
  const input = { dashboard: 'training', settings, op: 'report' }
  const r = (await call('performance', input)).body
  assert.equal(r.cards[1].cells[0].value, 108)
  assert.equal(r.cards[2].cells[0].value, total)
  const group = { ...input, version: r.version, key: r.cards[2].cells[0].key }
  const page = (await call('performance', { ...group, op: 'evidence', page: 31 })).body
  assert.equal(page.rows.length, 20)
  assert.equal(page.eligible, 104)
  const coach = { dashboard: 'playing', from: addDays(today, -150), to: today }
  const lesson = (await call('performance', { ...coach, op: 'coach', page: 5 })).body
  assert.equal(lesson.total, 108)
  assert.equal(lesson.choices.length, 20)
  const downloaded = (
    await call('performance', {
      ...coach,
      op: 'export',
      scope: 'all',
      layout: initialLayout,
      ids: [],
      version: lesson.version,
    })
  ).body
  assert.equal(downloaded.count, 108)
  assert.equal(new Set(downloaded.csv.trim().split('\r\n')).size, 109)
  if (process.env.CB_PERFORMANCE_FIXTURE)
    writeFileSync(process.env.CB_PERFORMANCE_FIXTURE, json(await exportFile(call)))
  const start = (await call('performance', { ...group, op: 'start', limit: null })).body
  assert.equal(start.total, 104)
  assert.equal(start.detail, undefined)
  assert.equal(sqlite.prepare('SELECT count(distinct mistake_id) n FROM mistake_practice_order').get().n, 104)
})

import { initialLayout } from '../src/lib/coaching.ts'
test('private coaching, two flags per game, resolved state, older flags, CSV and portable recovery', async (t) => {
  const { call, sqlite, list } = database(t)
  const coach = (op, args = {}, owner = 'one') => call('performance', { op, dashboard: 'playing', ...args }, owner)
  const input = {
    files: [{ name: 'review.pgn', pgn: fixture.replace('2 practice ? ?', '2 log MT T2') }],
    selection: [choice(0, 'b', selected(2), selected(4)), normalChoices[1]],
  }
  assert.equal((await call('import', input)).body.positionsSaved, 3)
  sqlite.exec("UPDATE game_analysis SET coverage='fully reviewed'")
  const entries = (await list()).entries
  const pos = entries[0]
  await call('edit', { ...pos, notes: 'private ♞' })
  const before = (await exportFile(call)).data
  const period = { from: '2026-11-01', to: '2026-11-02' }
  const read = async (id) => (await coach('readFlag', { id })).body
  const flag = async (id, state) =>
    coach('flag', { id, state, question: '=SUM(1,2)', version: (await read(id)).version })
  assert.equal((await coach('coach', period, '')).status, 401)
  assert.equal((await coach('readFlag', { id: pos.id }, 'two')).status, 400)
  assert.equal((await coach('flag', { id: pos.id, version: 0, state: 'open', question: '' }, 'two')).status, 400)
  for (const { id } of entries) assert.equal((await flag(id, 'open')).status, 200)
  const r = await coach('coach', period)
  assert.equal(r.cache, 'private, no-store')
  assert.equal(r.body.examples.length, 2)
  assert.equal(r.body.flagged, 3)
  const exp = {
    ...period,
    layout: initialLayout,
    scope: 'all',
    ids: r.body.examples.map((p) => p.id),
    version: r.body.version,
  }
  const download = await coach('export', exp)
  assert.equal(download.body.count, 3)
  assert.match(download.body.csv, /"2026-11-01","Guest","Black","2","Nc6","Qh4#"/)
  assert.ok(download.body.csv.includes("'=SUM"))
  assert.ok(!download.body.csv.includes('private'))
  assert.equal((await coach('export', { ...exp, scope: 'selected' })).body.count, 2)
  assert.equal((await coach('export', { ...exp, ids: ['other'] })).status, 400)
  assert.equal((await coach('export', exp, 'two')).status, 400)
  const narrow = { from: period.to, to: period.to }
  const base = (await coach('coach', narrow)).body,
    older = (await coach('coach', { ...narrow, older: true })).body
  assert.equal(older.total, 3)
  assert.equal(base.total, 1)
  assert.deepEqual(base.counts, older.counts)
  assert.equal(older.examples.filter((p) => p.older).length, 1)
  await flag(pos.id, 'discussed')
  assert.equal((await read(pos.id)).state, 'discussed')
  assert.equal((await coach('export', exp)).status, 400)
  await flag(pos.id, 'open')
  assert.equal((await read(pos.id)).state, 'open')
  await flag(pos.id, 'discussed')
  const layout = { fields: ['Opponent', 'FEN'], headers: false }
  await coach('preferences', { layout, version: (await read(pos.id)).version })
  await coach('save', {
    name: 'Recent',
    settings: { ...reportDefaults(true), minAttempts: 8, ceiling: 35 },
    dashboard: 'training',
  })
  const file = await exportFile(call)
  assert.deepEqual(file.data.player_mistakes, before.player_mistakes)
  assert.deepEqual(file.data.library_encounters, before.library_encounters)
  assert.equal(file.data.coach_flags.length, 3)
  const restore = async (replace = false) => {
    const parts = await upload(call, file)
    const input = { ...parts, ...(replace ? { replace, ack: true, confirm: 'REPLACE' } : {}) }
    const backup = (op, args = {}) => call('backup', { op, ...input, ...args }, 'two')
    const { ticket } = (await backup('preview')).body
    const safety = replace ? (await backup('export', { ticket })).body.safety : undefined
    const result = await backup('commit', { ticket, safety })
    assert.equal(result.status, 200, JSON.stringify(result.body))
    assert.deepEqual((await exportFile(call, 'two')).data, file.data)
  }
  await restore()
  await restore()
  await restore(true)
  const recovered = (await coach('coach', period, 'two')).body
  assert.equal(recovered.from, period.from)
  assert.deepEqual(recovered.layout, layout)
  await flag(pos.id, '')
  assert.equal((await read(pos.id)).question, '')
})

test('reimport and merge into a library with different position IDs preserve one flag per game and ply', async (t) => {
  const { call, list } = database(t)
  for (const owner of ['one', 'two']) await call('import', { files, selection: normalChoices }, owner)
  const a = (await list({ color: ['b'] })).entries[0],
    b = (await list({ color: ['b'] }, 'two')).entries[0]
  assert.notEqual(a.id, b.id)
  const req = { dashboard: 'playing', op: 'readFlag', id: a.id }
  const { version } = (await call('performance', req)).body
  const flagged = await call('performance', {
    ...req,
    op: 'flag',
    state: 'open',
    version,
    question: 'How do I anticipate mate?',
  })
  assert.equal(flagged.status, 200)
  await call('import', { files, selection: normalChoices })
  const snapshot = await exportFile(call)
  assert.equal(snapshot.data.coach_flags.length, 1)
  const legacy = structuredClone(snapshot)
  for (const key of ['coach_flags', 'coach_settings']) {
    delete legacy.data[key]
    delete legacy.counts[key]
  }
  const { checksum, ...payload } = legacy
  legacy.checksum = createHash('sha256').update(JSON.stringify(payload)).digest('hex')
  for (const file of [legacy, snapshot, snapshot, legacy]) {
    const parts = await upload(call, file)
    const preview = await call('backup', { op: 'preview', ...parts }, 'two')
    assert.equal(preview.status, 200, preview.body.error)
    const result = await call('backup', { op: 'commit', ...parts, ticket: preview.body.ticket }, 'two')
    assert.equal(result.status, 200, result.body.error)
  }
  const restored = await exportFile(call, 'two')
  assert.equal(restored.data.player_mistakes.length, 2)
  assert.deepEqual(restored.data.coach_flags, [
    { mistake_id: b.id, state: 'open', question: 'How do I anticipate mate?' },
  ])
})

test('four standalone positions linked to one reviewed game count once across library reports', async (t) => {
  const { call, list, env } = database(t)
  const name = 'counts-review.pgn'
  const pgn = readFileSync(new URL('./fixtures/' + name, import.meta.url), 'utf8')
  const selection = [3, 5, 7, 9].map((ply, index) => choice(index, 'w', selected(ply)))
  selection.push(choice(4, 'w'))
  const input = { files: [{ name, pgn }], selection }
  const { body } = await call('import', input)
  assert.deepEqual(body.failures, [])
  assert.equal(body.gamesSaved, 1)
  assert.equal(body.gameIds.length, 1)
  assert.equal(body.positionsSaved, 4)
  const again = await call('import', input)
  assert.equal(again.body.gamesSkipped, 1)
  assert.equal(again.body.positionsSkipped, 4)
  assert.equal((await list()).total, 4)
  const status = (await analysis(call, 'status')).body
  assert.equal(status.games.length, 1)
  assert.equal(status.positions, 4)
  const home = await homeCounts(env.DB, 'one')
  assert.deepEqual([home.games, home.positions, home.due], [1, 4, 4])
  for (const dashboard of ['playing', 'training']) {
    const settings = { ...reportDefaults(dashboard === 'training'), period: 'all', compare: 'off' }
    const r = await call('performance', { dashboard, op: 'report', settings })
    assert.deepEqual(r.body.inventory, { games: 1, positions: 4 })
    assert.ok(!r.body.sections.some((s) => s.rows.some((row) => row.label === 'Excluded · fragment or setup')))
  }
  const stage = await upload(call, await exportFile(call))
  const plan = await call('backup', { op: 'preview', ...stage }, 'two')
  assert.equal(plan.body.games, 1)
  assert.equal(plan.body.counts.mistake_games, 5)
  assert.equal(plan.body.counts.player_mistakes, 4)
})


test('home stats are private, account-specific and follow the review day and dashboard scoring', async (t) => {
  const { call, env, sqlite } = database(t)
  const get = (token) => getHome({ env, request: new Request('https://chessbadger.com/api/home', {
    headers: { cookie: 'cb_session=' + token },
  }) })
  const guest = await get('')
  assert.equal(await guest.json(), null)
  assert.equal(guest.headers.get('cache-control'), 'private, no-store')
  await call('import', { files, selection: normalChoices })
  sqlite.exec(`
    INSERT INTO library_preferences VALUES ('one','America/Denver',10);
    UPDATE player_mistakes SET due='2026-12-31', rule=1, streak=4 WHERE ply=4;
    INSERT INTO library_sessions VALUES ('one','s','daily',1,2,2);
    INSERT INTO library_encounters(player_id,id,session_id,mistake_id,number,started,activity,day,context,outcome,hints,wrong)
      SELECT 'one','e'||ply,'s',id,ply,1,2,'2026-12-30','{}','solved',ply-4,0 FROM player_mistakes;
    INSERT INTO puzzle_collections VALUES ('a','a','',1);
    INSERT INTO puzzle_sections VALUES ('a','b','b','','',1);
    INSERT INTO puzzles VALUES ('p','a','b',1,1,'{"id":"p"}');
    INSERT INTO practice_attempts(id,puzzle_id,puzzle_title,move,result,checked_at,player_id) VALUES
      ('x','p','','','incorrect','2026-12-30','one'), ('y','p','','','correct','2026-12-30','one'),
      ('z','p','','','correct','2026-12-30','one');
  `)
  const counts = await homeCounts(env.DB, 'one', Date.parse('2026-12-31T01:00Z'))
  assert.deepEqual({ ...counts }, {
    solved: 1, attempted: 3, correct: 2, games: 2, analyzed: 0, clean: 0,
    positions: 2, mistakes: 2, mistakeGames: 2, due: 1, mastered: 1, scored: 2, unaided: 1,
  })
  sqlite.exec('UPDATE player_mistakes SET retired=1 WHERE ply=5')
  assert.equal((await homeCounts(env.DB, 'one', Date.parse('2026-12-31T01:00Z'))).due, 0)
  while (true) {
    const job = await next(call)
    if (!job) break
    await submit(call, job)
  }
  const { handle, counts: updated } = await (await get('one')).json()
  assert.equal(handle, 'one')
  assert.equal(updated.analyzed, 2)
  assert.equal(updated.clean, (await analysis(call, 'status')).body.summary.clean)
  sqlite.exec("UPDATE player_mistakes SET identified_by='practice' WHERE ply=4")
  const logged = await homeCounts(env.DB, 'one')
  assert.deepEqual([logged.mistakes, logged.mistakeGames, logged.positions], [1, 1, 2])
  const other = await (await get('two')).json()
  assert.ok(Object.values(other.counts).every((n) => n === 0))
})

test('one mistake per move, stable category totals and filtered log rows', async (t) => {
  const { call, list, sqlite } = database(t)
  const log = async (filters = {}, who = 'one') => {
    const r = await call('log', filters, who)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    return r.body
  }
  await call('import', { files, selection: [choice(0, 'b', selected(2, '', ''), selected(4)), normalChoices[1]] })
  assert.equal((await list()).total, 3)
  const first = await log()
  assert.equal(first.total, 2)
  assert.deepEqual(first.counts, { total: 2, T1: 0, T2: 2, T3: 0 })
  const row = first.entries.find(e => e.color === 'b')
  assert.equal(row.moveNumber, 2)
  assert.equal(row.played, 'Nc6')
  const value = { type: 'FT', thinking: 'T1', notes: 'Missed the fork', source: 'coach' }
  const change = { id: row.id, revision: row.revision, ...value }
  assert.equal((await call('edit', change, 'two')).status, 404)
  assert.equal((await call('edit', change)).status, 200)
  assert.equal((await call('edit', change)).status, 409)
  assert.equal((await list()).total, 3)
  const counts = { total: 2, T1: 1, T2: 1, T3: 0 }
  assert.deepEqual((await log()).counts, counts)
  const threats = await log({thinking:'T1', page:2})
  assert.deepEqual(threats.counts, counts)
  assert.equal(threats.total, 1)
  assert.equal(threats.entries[0].id, row.id)
  assert.equal(threats.page, 1)
  assert.equal((await log({thinking:'T3'})).total, 0)
  assert.equal((await log({search:'fork',source:'coach',color:'b',thinking:'T1',type:'FT'})).total, 1)
  assert.deepEqual((await log({source:'self',thinking:'T1'})).counts,{total:1,T1:0,T2:1,T3:0})
  assert.equal((await log({}, 'two')).total, 0)
  assert.equal((await log({from:'2026-11-02',to:'2026-11-02'})).total, 1)
  sqlite.exec("UPDATE game_analysis SET coverage='fully reviewed'")
  const period = {dashboard:'playing',from:'2026-11-01',to:'2026-11-02'}
  const sheet = (await call('performance',{op:'coach',...period})).body
  assert.deepEqual(sheet.counts,[1,1,0])
  const csv = (await call('performance',{op:'export',...period,version:sheet.version,ids:[],scope:'all',layout:initialLayout})).body
  assert.equal(csv.count,2)
  assert.ok(!csv.csv.includes(value.notes))
  const file = await exportFile(call)
  const stage = await upload(call,file)
  const { ticket } = (await call('backup',{op:'preview',...stage},'two')).body
  assert.equal((await call('backup',{op:'commit',...stage,ticket},'two')).status,200)
  assert.deepEqual(await log({},'two'),await log())
  assert.equal((await call('edit',{...change,revision:1,thinking:''})).status,200)
  assert.equal((await log({thinking:'unknown'})).total,1)
  assert.equal((await log()).total,2)
})

test('migration and older backups keep the primary category and combine comments', async (t) => {
  const { call, sqlite } = database(t, false)
  await call('import', { files, selection: normalChoices })
  const extra = JSON.stringify([{type:'FT',thinking:'T1',source:'coach',notes:'Second comment'}])
  sqlite.prepare("UPDATE player_mistakes SET notes='First comment', observations_json=?").run(extra)
  const file = await exportFile(call)
  for (const row of file.data.player_mistakes) row.observations_json = extra
  const {checksum, ...payload} = file
  file.checksum = createHash('sha256').update(JSON.stringify(payload)).digest('hex')
  sqlite.exec(readFileSync(new URL('../migrations/0099_one_mistake_per_move.sql',import.meta.url),'utf8'))
  const stage = await upload(call,file)
  const { ticket } = (await call('backup',{op:'preview',...stage},'two')).body
  assert.equal((await call('backup',{op:'commit',...stage,ticket},'two')).status,200)
  for (const who of ['one','two']) {
    const result = (await call('log',{},who)).body
    assert.deepEqual(result.counts,{total:2,T1:0,T2:2,T3:0})
    assert.equal(result.entries[0].notes,'First comment\n\nSecond comment')
  }
})

test('analyzed moves can be individually saved with a comment', async (t) => {
  const { call } = database(t)
  const id = (await call('import',batch(ordinary))).body.gameIds[0]
  await submit(call,await next(call))
  assert.equal((await call('log')).body.total,0)
  const value = {type:'',thinking:'T2',source:'engine',notes:'Review this opening'}
  const input = {id,ply:1,value}
  assert.equal((await analysis(call,'logMove',input,'two')).status,400)
  assert.equal((await analysis(call,'logMove',input)).status,200)
  assert.equal((await analysis(call,'logMove',input)).status,400)
  const log = (await call('log',{source:'engine'})).body
  assert.equal(log.total,1)
  assert.equal(log.entries[0].notes,value.notes)
})

test('first completed analysis adds only new errors and preserves manual notes and coaching totals', async (t) => {
  const { call, sqlite } = database(t)
  await analysis(call, 'default', { value: 'fully reviewed' })
  const input = batch('[Date "2026.11.01"]\n' + ordinary.replace('e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O', 'e4 f5 2. a3 a6 3. b3 b6 4. h3 h6 5. d3'))
  input.selection[0].rows.push({ ...selected(1), answer: 'd2d4', notes: 'My own note' })
  input.selection[0].skippedPlies = [7]
  const { newGameIds: ids, selfIdentified } = (await call('import', input)).body
  assert.equal(selfIdentified, 1)
  const status = async () => (await analysis(call, 'importStatus', { ids })).body
  assert.equal((await status()).pending, 1)
  async function firstBatch() {
    const job = await next(call)
    const results = resultsFor(job)
    for (const [i, row] of results.entries()) {
      row.best = { ...row.played, line: ['d2d4'], value: [300, 200, 350, 450][i] }
      if (i === 1 || i === 2) {
        const reply = i === 1 ? 'a7a6' : 'b7b6'
        row.best.line = ['e4f5', reply]
        row.played.line.push(reply)
        const pair = { best: row.best, played: row.played }
        row.checks = [pair, pair]
      }
    }
    assert.equal((await analysis(call, 'save', { ...job, results })).body.state, 'pending')
  }
  await firstBatch()
  assert.equal((await status()).added, 0)
  const last = await next(call)
  assert.equal((await submit(call, last)).body.state, 'complete')
  assert.equal((await submit(call, last)).status, 400)
  assert.equal((await status()).added, 2)
  assert.equal((await analysis(call,'importStatus',{ids},'two')).body.added, 0)
  const saved = sqlite.prepare('SELECT * FROM player_mistakes ORDER BY ply').all()
  assert.deepEqual(saved.map(r => [r.ply,r.identified_by,r.notes]), [[1,'self','My own note'],[3,'engine','Missed 2.exf5, taking the pawn on f5.'],[5,'engine','Missed 3.exf5, taking the pawn on f5.']])
  assert.deepEqual(saved.map(r => [r.mistake_type, r.thinking_error]), [['MT','T2'],['MC','T2'],['MC','T2']])
  assert.equal(JSON.parse(saved[1].answers_json)[0].uci, 'e4f5')
  sqlite.exec("UPDATE player_mistakes SET thinking_error='T1' WHERE identified_by='engine'")
  const sheet = (await call('performance',{op:'coach',dashboard:'playing',from:'2026-11-01',to:'2026-11-02'})).body
  assert.deepEqual(sheet.counts,[0,1,0])
  assert.equal(sheet.total,1)
  assert.equal((await call('log',{source:'engine'})).body.total,2)
  sqlite.exec("DELETE FROM player_mistakes WHERE identified_by='engine'")
  await analysis(call,'again',{id:ids[0]})
  await firstBatch()
  await submit(call,await next(call))
  assert.equal((await call('log')).body.total,1)
})

test('alternative credit is atomic, survives resume and backup, and leaves saved answers unchanged', async (t) => {
  const {call,sqlite} = database(t)
  await call('import',{files,selection:[choice(0,'b',selected(2,'',''))]})
  const view = (await call('start',{mode:'daily',limit:1})).body
  const input = {step:'move',session:view.session,revision:view.revision,number:1,uci:'g8f6',elapsed:500}
  assert.deepEqual((await call('practice',{...input,check:true})).body,{analyze:true})
  assert.equal(sqlite.prepare('SELECT count(*) n FROM library_events').get().n,0)
  const checks = [30000,80000].map(nodes => ({
    best:{unit:'cp',value:40,depth:11,nodes,line:['e7e5','e2e4']},
    played:{unit:'cp',value:30,depth:12,nodes,line:['g8f6','e2e4']},
  }))
  const solved = (await call('practice',{...input,checks})).body
  assert.equal(solved.outcome,'solved')
  assert.equal(solved.review.alternative,true)
  assert(!solved.detail.answers.some(a=>a.uci===input.uci))
  assert.equal((await call('practice',{step:'resume'})).body.review.alternative,true)
  await call('practice',{...input,checks})
  assert.equal(sqlite.prepare('SELECT count(*) n FROM library_events').get().n,1)
  assert.equal(sqlite.prepare('SELECT streak FROM player_mistakes').get().streak,1)
  const file = await exportFile(call)
  const preview = await call('backup',{op:'preview',...await upload(call,file)},'two')
  assert.equal(preview.status,200,JSON.stringify(preview.body))
  const end = (await call('practice',{...input,step:'next',revision:solved.revision})).body
  assert.equal(end.summary.firstTry,1)
  assert.equal(end.summary.solved,1)
})

test('single-position practice schedules only the requested match and preserves unrelated sessions', async (t) => {
  const { call, list, sqlite } = database(t)
  await call('import', { files, selection: normalChoices })
  const [white] = (await list({ color: ['w'] })).entries
  const input = { filters: emptyFilters, mode: 'custom', positionId: white.id, limit: 1 }
  const view = (await call('start', input)).body
  assert.equal(view.total, 1)
  assert.equal(view.color, 'w')
  assert.equal(view.mode, 'custom')
  assert.equal(view.opponent, white.opponent)
  assert.equal(view.date, white.date)
  assert.equal(view.gameMistake, undefined)
  assert.equal(view.detail, undefined)
  assert.equal((await call('start', { ...input, mode: 'review' })).status, 400)
  assert.equal(view.single, true)
  assert.equal((await call('practice', { step: 'resume' })).status, 404)
  const daily = (await call('start', { mode: 'daily', limit: 2 })).body
  const replace = { ...input, replace: daily.session, replaceRevision: daily.revision }
  assert.equal((await call('start', { ...replace, filters: { ...emptyFilters, color: ['b'] } })).status, 400)
  const another = (await call('start', replace)).body
  assert.equal(another.single, true)
  assert.notEqual(another.session, view.session)
  const end = { session: another.session, number: 1, revision: 0, step: 'end' }
  assert.equal((await call('practice', end, 'two')).status, 404)
  assert.equal((await call('practice', end)).body.breakdown.unfinished, 1)
  assert.equal((await call('practice', end)).status, 404)
  assert.deepEqual((await call('practice', { step: 'resume' })).body, daily)
  assert.equal((await call('start', input, 'two')).status, 400)
  const solved = (await call('practice', {
    session: view.session, number: 1, revision: view.revision, step: 'move', uci: 'd1h5',
  })).body
  assert.equal(solved.outcome, 'solved')
  assert.equal(solved.detail.id, white.id)
  assert.equal(solved.single, true)
  assert.equal((await call('practice', {session:view.session, number:1, revision:solved.revision, step:'next'})).body.summary.solved, 1)
  assert.equal((await call('tools', {op:'history', id:white.id})).body.scored, 1)
  assert.deepEqual((await call('practice', {step:'resume'})).body, daily)
  assert.equal((await call('tools', {op:'today'})).body.active.id, daily.session)
  assert.equal((await call('start', {mode:'daily',limit:1})).status, 400)
  assert.equal(sqlite.prepare('SELECT sum(schedule_revision) n FROM player_mistakes').get().n, 1)
})

test('one schedule change per local day across single, custom and daily practice, including midnight retries', async (t) => {
  const {call, list, sqlite} = database(t)
  let now = Date.parse('2027-01-01T06:50Z')
  t.mock.method(Date, 'now', () => now)
  await call('tools', {op:'zone', value:'America/Denver'})
  await call('import', {files, selection: [normalChoices[1]]})
  const [white] = (await list()).entries
  const single = () => call('start', {filters:emptyFilters, mode:'custom', positionId:white.id, limit:1})
  const act = async (v,step,uci) => {
    const r = await call('practice', {session:v.session,revision:v.revision,number:1,step,uci})
    assert.equal(r.status,200,r.body.error)
    return r.body
  }
  const daily = (await call('start',{mode:'daily', limit:1})).body
  const miss = await act((await single()).body,'move','b1c3')
  const solved = await act(daily,'move','d1h5')
  assert.equal(solved.detail.due,'2027-01-01')
  assert.equal(solved.detail.streak,0)
  assert.equal(solved.detail.scheduleRevision,1)
  await act(solved,'next')
  now += 20 * 60 * 1000
  const retried = await act(await act(miss,'retry'),'move','d1h5')
  assert.equal(retried.detail.scheduleRevision,1)
  const custom = (await call('start',{mode:'custom',filters:emptyFilters,limit:null})).body
  const success = await act(custom,'move','d1h5')
  assert.equal(success.detail.streak,1)
  assert.equal(success.detail.due,'2027-01-08')
  const repeat = await act((await single()).body,'move','b1c3')
  const reveal = await act(repeat,'reveal')
  assert.equal(reveal.detail.scheduleRevision,2)
  assert.equal(reveal.detail.due,success.detail.due)
  assert.equal(sqlite.prepare('SELECT count(schedule) n FROM library_encounters').get().n,2)
})

test('game review is private, starts before the selected move and finds other mistakes without recording practice', async (t) => {
  const {call, list, sqlite} = database(t)
  const pgn = '[Event "Review"]\n[Date "2026.12.20"]\n[TimeControl "900+10"]\n[White "Player"]\n[Black "Guest"]\n[Result "*"]\n\n1. e4 e5 2. h3 Nc6 3. a3 Nf6 *'
  const imported = await call('import',{files:[{name:'review.pgn',pgn}],selection:[choice(0,'w',
    {...selected(3),answer:'g1f3'}, {...selected(5),answer:'f1c4'})]})
  assert.equal(imported.body.positionsSaved,2,JSON.stringify(imported.body))
  const entries = (await list()).entries.sort((a,b)=>a.ply-b.ply)
  const params={dashboard:'playing',op:'reviewGame',id:entries[1].id}
  assert.equal((await call('performance',params,'two')).status,400)
  const review=(await call('performance',params)).body
  assert.deepEqual(review.mistakes, entries.map(m=>m.id))
  assert.equal(review.detail.gameFocus,4)
  assert.equal(review.detail.playedSan,'a3')
  assert.equal(sqlite.prepare('SELECT count(*) n FROM library_encounters').get().n,0)
  assert.equal(sqlite.prepare('SELECT sum(schedule_revision) n FROM player_mistakes').get().n,0)

  await call('tools',{op:'retire',id:entries[1].id,revision:0})
  const settings={...reportDefaults(false),period:'all',compare:'off'}
  const api={dashboard:'playing',settings}
  const report=(await call('performance',{...api,op:'report',overview:true})).body
  const cell=report.patterns[0].cells[0]
  assert.equal(cell.n,2)
  assert.equal(cell.active,1)
  const group={...api,key:cell.key,version:report.version}
  const rows=(await call('performance',{...group,op:'evidence',page:1})).body.rows
  assert.deepEqual(rows.map(r=>[r.ply,r.active]),[[3,true],[5,false]])
  const view=(await call('performance',{...group,op:'start',limit:null})).body
  assert.equal(view.total,1)
  const solved=(await call('practice',{session:view.session,revision:view.revision,number:1,step:'move',uci:'g1f3'})).body
  assert.equal(solved.detail.scheduleRevision,1)
  assert.equal(solved.detail.id,entries[0].id)
})

test('reviewing an answer protects that position until local midnight, including sessions already open', async (t) => {
  const { call, list, sqlite } = database(t)
  let now = Date.parse('2027-01-01T06:55Z')
  t.mock.method(Date, 'now', () => now)
  await call('tools', { op: 'zone', value: 'America/Denver' })
  await call('import', { files, selection: [normalChoices[1]] })
  const [white] = (await list()).entries
  const daily = (await call('start', { mode: 'daily', limit: 1 })).body
  const single = async () => (await call('start', {
    mode: 'custom', filters: emptyFilters, positionId: white.id, limit: 1,
  })).body
  const act = async (v, step, uci) => {
    const r = await call('practice', { session: v.session, revision: v.revision, number: 1, step, uci })
    assert.equal(r.status, 200, r.body.error)
    return r.body
  }
  const review = { dashboard: 'playing', op: 'reviewGame', id: white.id }
  assert.equal((await call('performance', review)).status, 200)
  assert.equal((await call('performance', review)).status, 200)
  assert.equal((await act(await single(), 'move', 'd1h5')).detail.scheduleRevision, 0)
  const miss = await act(daily, 'move', 'b1c3')
  const revealed = await act(miss, 'reveal')
  assert.equal(revealed.detail.due, null)
  await act(revealed, 'next')
  assert.equal((await act(await single(), 'reveal')).detail.scheduleRevision, 0)
  assert.equal(sqlite.prepare('SELECT count(schedule) n FROM library_encounters').get().n, 0)
  now += 10 * 60 * 1000
  const tomorrow = await act(await single(), 'move', 'd1h5')
  assert.equal(tomorrow.detail.scheduleRevision, 1)
  assert.equal(tomorrow.detail.streak, 1)
  assert.equal(tomorrow.detail.due, '2027-01-08')
})

test('dashboard shortcuts leave the resumable queue alone even when abandoned partway through', async (t) => {
  const { call, sqlite } = database(t)
  await call('import', { files, selection: normalChoices })
  const api = { dashboard: 'playing', settings: { ...reportDefaults(false), period: 'all', compare: 'off' } }
  const shortcut = async () => {
    const report = (await call('performance', { ...api, op: 'report' })).body
    const result = await call('performance', {
      ...api, op: 'start', shortcut: true, key: report.patterns[0].cells[0].key,
      version: report.version, limit: null,
    })
    assert.equal(result.status, 200, result.body.error)
    return result.body
  }
  const step = async (v, step) => (await call('practice', {
    session: v.session, number: v.number, revision: v.revision, step,
  })).body
  const first = await shortcut()
  assert.equal(first.total, 2)
  const next = await step(await step(first, 'reveal'), 'next')
  assert.equal(next.number, 2)
  assert.equal(next.total, 2)
  assert.notEqual(next.fen, first.fen)
  assert.equal((await call('practice', { step: 'resume' })).status, 404)
  const daily = (await call('start', { mode: 'daily', limit: 1 })).body
  const paused = await step(daily, 'hint')
  const another = await shortcut()
  assert.notEqual(another.session, first.session)
  assert.equal((await step(another, 'end')).breakdown.unfinished, 2)
  assert.deepEqual((await call('practice', { step: 'resume' })).body, paused)
  assert.equal(sqlite.prepare('SELECT count(*) n FROM library_encounters WHERE outcome=?').get('revealed').n, 1)
})
