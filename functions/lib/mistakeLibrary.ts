import type { PracticeEnv } from './practice.ts'
import { LibraryError } from './mistakeImport.ts'
import { legalUci } from '../../src/lib/mistakePgn.ts'
import {
  isColor, isLabel, mistakeTypes, pageSize, thinkingErrors, validDate,
  type Color, type Detail, type Entry, type Filters, type Question, type ReviewGame,
} from '../../src/lib/mistakeLibrary.ts'

type Database = PracticeEnv['DB']
type Inputs = (string | number | null)[]
const join = 'FROM player_mistakes m JOIN mistake_games g ON g.player_id = m.player_id AND g.id = m.game_id'
const opponent = "CASE g.side WHEN 'w' THEN json_extract(g.metadata_json, '$.black') ELSE json_extract(g.metadata_json, '$.white') END"
const columns = `m.id, m.ply, g.side, g.played_date, ${opponent} AS opponent, m.mistake_type,
  m.thinking_error, m.notes, m.revision`

type ListRow = {
  id: string; ply: number; side: Color; played_date: string | null; opponent: string
  mistake_type: string; thinking_error: string; notes: string; revision: number
}
type DetailRow = ListRow & {
  fen: string; played: string | null; played_san: string | null; hints_json: string; answers_json: string
  prompt: string; pgn: string; standalone: number; metadata_json: string
}

const entry = (row: ListRow): Entry => ({
  id: row.id, ply: row.ply, color: row.side, moveNumber: Math.ceil(row.ply / 2),
  date: row.played_date, opponent: row.opponent, type: row.mistake_type,
  thinking: row.thinking_error, notes: row.notes, revision: row.revision,
})

const firstPly = (fen: string) => {
  const [, side, , , , move] = fen.split(' ')
  return Number(move) * 2 - (side === 'w' ? 1 : 0)
}
const detail = (row: DetailRow): Detail => {
  const start = row.pgn.match(/^\s*\[FEN\s+"([^"]+)"/im)?.[1]
  return {
    ...entry(row), fen: row.fen, played: row.played, playedSan: row.played_san,
    hints: JSON.parse(row.hints_json), answers: JSON.parse(row.answers_json), prompt: row.prompt,
    raw: row.pgn, gameFocus: row.standalone ? 0 : row.ply - (start ? firstPly(start) : 1),
    standalone: Boolean(row.standalone), metadata: JSON.parse(row.metadata_json) as ReviewGame['metadata'],
  }
}

const safeText = (value: unknown, length: number): value is string => typeof value === 'string' && value.length <= length
const safeId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)

const filterQuery = (owner: string, input: unknown) => {
  const f = input as Filters | null
  if (!f || !safeText(f.search, 100) || !safeText(f.opponent, 100)
    || !Array.isArray(f.type) || f.type.length > 10 || !f.type.every((value) => isLabel(value, mistakeTypes))
    || !Array.isArray(f.thinking) || f.thinking.length > 4 || !f.thinking.every((value) => isLabel(value, thinkingErrors))
    || !Array.isArray(f.color) || f.color.length > 2 || !f.color.every(isColor)
    || typeof f.from !== 'string' || f.from && !validDate(f.from)
    || typeof f.to !== 'string' || f.to && !validDate(f.to)
    || f.from && f.to && f.from > f.to
    || !['include', 'only', 'exclude'].includes(f.unknown)) throw new LibraryError('Check your filters and date range.')
  const conditions = ['m.player_id = ?']
  const params: Inputs = [owner]
  for (const [column, values] of [
    ['m.mistake_type', f.type], ['m.thinking_error', f.thinking], ['g.side', f.color],
  ] as const) {
    if (!values.length) continue
    conditions.push(`${column} IN (${values.map(() => '?').join(',')})`)
    params.push(...values)
  }
  if (f.opponent.trim()) {
    conditions.push(`instr(lower(${opponent}), lower(?)) > 0`)
    params.push(f.opponent.trim())
  }
  if (f.search.trim()) {
    conditions.push(`instr(lower(${opponent} || ' ' || m.notes || ' ' || COALESCE(m.played_san, '') ||
      ' ' || m.mistake_type || ' ' || m.thinking_error || ' ' || COALESCE(g.played_date, '')), lower(?)) > 0`)
    params.push(f.search.trim())
  }
  if (f.unknown === 'only') conditions.push('g.played_date IS NULL')
  else {
    if (f.unknown === 'exclude' || f.from || f.to) conditions.push('g.played_date IS NOT NULL')
    if (f.from) { conditions.push('g.played_date >= ?'); params.push(f.from) }
    if (f.to) { conditions.push('g.played_date <= ?'); params.push(f.to) }
  }
  return { where: 'WHERE ' + conditions.join(' AND '), params }
}

export const listEntries = async (db: Database, owner: string, filters: unknown, page: unknown) => {
  if (typeof page !== 'number' || !Number.isSafeInteger(page) || page < 1 || page > 1_000_000) {
    throw new LibraryError('Invalid page number.')
  }
  const { where, params } = filterQuery(owner, filters)
  const count = await db.prepare(`SELECT count(*) AS total ${join} ${where}`).bind(...params).first<{ total: number }>()
  const total = count?.total ?? 0
  const currentPage = Math.min(page, Math.max(1, Math.ceil(total / pageSize)))
  const result = await db.prepare(`
    SELECT ${columns} ${join} ${where} ORDER BY g.played_date DESC, m.id DESC LIMIT ? OFFSET ?
  `).bind(...params, pageSize, (currentPage - 1) * pageSize).all<ListRow>()
  const activePractice = await db.prepare('SELECT 1 FROM mistake_practice_sessions WHERE player_id = ? AND expires_at > ?')
    .bind(owner, Date.now()).first()
  return { total, page: currentPage, entries: result.results.map(entry), activePractice: Boolean(activePractice) }
}

const fetchEntry = (db: Database, owner: string, id: string) => db.prepare(`
  SELECT ${columns}, m.fen, m.played, m.played_san, m.prompt, m.hints_json, m.answers_json,
    g.pgn, g.standalone, g.metadata_json ${join} WHERE m.player_id = ? AND m.id = ?
`).bind(owner, id).first<DetailRow>()

export const getEntry = async (db: Database, owner: string, id: unknown) => {
  if (!safeId(id)) return null
  const row = await fetchEntry(db, owner, id)
  return row ? detail(row) : null
}

export const editEntry = async (db: Database, owner: string, input: Record<string, unknown>) => {
  const { id, type, thinking, notes, revision } = input
  if (!safeId(id) || !isLabel(type, mistakeTypes) || !isLabel(thinking, thinkingErrors)
    || !safeText(notes, 4000) || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
    throw new LibraryError('Invalid classification, note or revision.')
  }
  const result = await db.prepare(`
    UPDATE player_mistakes SET mistake_type = ?, thinking_error = ?, notes = ?, revision = revision + 1
    WHERE player_id = ? AND id = ? AND revision = ? RETURNING revision
  `).bind(type, thinking, notes, owner, id, revision).first<{ revision: number }>()
  if (!result) return await fetchEntry(db, owner, id) ? 'changed' : 'missing'
  return result
}

export const deleteEntry = async (db: Database, owner: string, id: unknown) => {
  if (!safeId(id)) return false
  return Boolean(await db.prepare('DELETE FROM player_mistakes WHERE player_id = ? AND id = ? RETURNING id')
    .bind(owner, id).first())
}

type Current = {
  number: number; tried: boolean; hintStage: number; outcome: '' | 'solved' | 'revealed'; feedback: string; shownFen?: string; shownUci?: string
}
type PracticeState = { firstTry: number; hints: number; reveals: number; solved: number; current: Current }
type Session = { id: string; revision: number; state_json: string }
type PracticePosition = {
  number: number; mistake_id: string; fen: string; side: Color; hints_json: string; answers_json: string
}
const initialPosition = (number: number): Current => ({ number, tried: false, hintStage: 0, outcome: '', feedback: '' })

const nextPosition = (db: Database, owner: string, session: string, number: number) => db.prepare(`
  SELECT o.number, o.mistake_id, m.fen, g.side, m.hints_json, m.answers_json
  ${join} JOIN mistake_practice_order o ON o.player_id = m.player_id AND o.mistake_id = m.id
  JOIN mistake_practice_sessions s ON s.player_id = o.player_id
  WHERE o.player_id = ? AND s.id = ? AND o.number >= ? ORDER BY o.number LIMIT 1
`).bind(owner, session, number).first<PracticePosition>()

const sessionCount = async (db: Database, owner: string, session: string) =>
  (await db.prepare(`
    SELECT count(*) AS total FROM mistake_practice_order o
    JOIN mistake_practice_sessions s ON s.player_id = o.player_id WHERE o.player_id = ? AND s.id = ?
  `).bind(owner, session).first<{ total: number }>())?.total ?? 0

const summary = (state: PracticeState, total: number) => ({
  total, firstTry: state.firstTry, hints: state.hints, reveals: state.reveals, solved: state.solved,
})

const hintsAt = (pos: PracticePosition) => (JSON.parse(pos.hints_json) as Question['hints'])
  .map((text, index) => ({ number: index + 1, text })).filter((hint) => hint.text.trim())

const practiceView = async (db: Database, owner: string, session: Session, state: PracticeState, pos: PracticePosition, total: number) => {
  const current = state.current
  const hints = hintsAt(pos)
  // Sessions saved before the move was recorded can recover it from the credited answers.
  const shownUci = current.shownUci ?? (current.outcome && current.shownFen
    ? (JSON.parse(pos.answers_json) as Question['answers']).find((answer) =>
      answer.points > 0 && legalUci(pos.fen, answer.uci)?.after === current.shownFen)?.uci
    : undefined)
  const move = legalUci(pos.fen, shownUci)
  return {
    session: session.id, revision: session.revision, number: pos.number, total,
    fen: current.shownFen ?? pos.fen, color: pos.side,
    ...(move ? { move: { uci: move.lan, san: move.san, color: move.color, moveNumber: Number(move.before.split(' ')[5]) } } : {}),
    nextHint: hints[current.hintStage]?.number ?? null, visibleHints: hints.slice(0, current.hintStage), outcome: current.outcome,
    tried: current.tried, feedback: current.feedback,
    ...(current.outcome ? { detail: await getEntry(db, owner, pos.mistake_id) } : {}),
  }
}

export const startPractice = async (db: Database, owner: string, filters: unknown, limit: unknown) => {
  const { where, params } = filterQuery(owner, filters)
  if (limit !== null && (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 1_000_000)) {
    throw new LibraryError('Choose a positive number of positions or all matches.')
  }
  const state: PracticeState = { firstTry: 0, hints: 0, reveals: 0, solved: 0, current: initialPosition(1) }
  const session = { id: crypto.randomUUID(), revision: 0, state_json: JSON.stringify(state) }
  await db.batch([
    db.prepare('DELETE FROM mistake_practice_sessions WHERE player_id = ?').bind(owner),
    db.prepare('INSERT INTO mistake_practice_sessions (player_id, id, expires_at, state_json) VALUES (?, ?, ?, ?)')
      .bind(owner, session.id, Date.now() + 8 * 60 * 60 * 1000, session.state_json),
    db.prepare(`
      INSERT INTO mistake_practice_order (player_id, number, mistake_id)
      SELECT ?, row_number() OVER (ORDER BY random()) AS number, m.id ${join} ${where} ORDER BY number LIMIT ?
    `).bind(owner, ...params, limit === null ? -1 : limit as number),
  ])
  const pos = await nextPosition(db, owner, session.id, 1)
  if (!pos) {
    await db.prepare('DELETE FROM mistake_practice_sessions WHERE player_id = ? AND id = ?').bind(owner, session.id).run()
    return { summary: summary(state, 0) }
  }
  return practiceView(db, owner, session, state, pos, await sessionCount(db, owner, session.id))
}

export const practiceAction = async (db: Database, owner: string, input: Record<string, unknown>) => {
  const resume = input.step === 'resume'
  if (!resume && !safeId(input.session)) return null
  const session = await db.prepare(`
    SELECT id, revision, state_json FROM mistake_practice_sessions
    WHERE player_id = ? AND expires_at > ? ${resume ? '' : 'AND id = ?'}
  `).bind(owner, Date.now(), ...(resume ? [] : [input.session as string])).first<Session>()
  if (!session) return null
  const state: PracticeState = JSON.parse(session.state_json)
  const total = await sessionCount(db, owner, session.id)
  const finish = async () => {
    await db.prepare('DELETE FROM mistake_practice_sessions WHERE player_id = ? AND id = ? AND revision = ?')
      .bind(owner, session.id, session.revision).run()
    return { summary: summary(state, total) }
  }
  if (input.step === 'end') return finish()
  let pos = await nextPosition(db, owner, session.id, state.current.number)
  if (!pos) return finish()
  if (resume || input.revision !== session.revision || input.number !== pos.number || pos.number !== state.current.number) {
    if (pos.number === state.current.number) return practiceView(db, owner, session, state, pos, total)
    state.current = initialPosition(pos.number)
  } else {
    const current = state.current
    if (input.step === 'next' && current.outcome) {
      pos = await nextPosition(db, owner, session.id, current.number + 1)
      if (!pos) return finish()
      state.current = initialPosition(pos.number)
    } else if (!current.outcome && input.step === 'hint') {
      const hintCount = hintsAt(pos).length
      if (current.hintStage < hintCount) { current.hintStage += 1; state.hints += 1 }
    } else if (!current.outcome && input.step === 'retry') {
      current.feedback = ''
      delete current.shownFen
      delete current.shownUci
    } else if (!current.outcome && input.step === 'reveal') {
      state.reveals += 1
      current.outcome = 'revealed'
      if (!current.shownFen) {
        const best = (JSON.parse(pos.answers_json) as Question['answers']).find((answer) => answer.points > 0)
        const move = legalUci(pos.fen, best?.uci)
        current.shownFen = move?.after
        current.shownUci = move?.lan
      }
    } else if (!current.outcome && input.step === 'move') {
      if (current.shownFen) throw new LibraryError('Choose Retry to return to the starting position.')
      const move = legalUci(pos.fen, input.uci)
      if (!move) throw new LibraryError('Choose a legal move.')
      current.shownFen = move.after
      current.shownUci = move.lan
      const answer = (JSON.parse(pos.answers_json) as Question['answers']).find((item) => item.uci === move.lan)
      if (answer && answer.points > 0) {
        state.solved += 1
        if (!current.tried && !current.hintStage) state.firstTry += 1
        current.outcome = 'solved'
        current.feedback = answer.feedback
      } else {
        current.tried = true
        current.feedback = 'Choose Retry to return to the starting position.'
      }
    } else {
      throw new LibraryError('That action is unavailable for this position.')
    }
  }
  const updated = await db.prepare(`
    UPDATE mistake_practice_sessions SET state_json = ?, revision = revision + 1
    WHERE player_id = ? AND id = ? AND revision = ? RETURNING revision
  `).bind(JSON.stringify(state), owner, session.id, session.revision).first<{ revision: number }>()
  if (!updated) throw new LibraryError('This session changed. Start a new session to continue.')
  return practiceView(db, owner, { ...session, revision: updated.revision }, state, pos, total)
}
