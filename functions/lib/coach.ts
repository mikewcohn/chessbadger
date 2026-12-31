import { shortDate } from '../../src/lib/reportDates.ts'
import type { PracticeEnv } from './practice.ts'
import { LibraryError } from './mistakeImport.ts'
import { guard } from './mistakeLibrary.ts'
import { leading, stubborn, reviewed } from './performanceInsights.ts'
import type { Fact } from './performanceReport.ts'
import { addDays } from '../../src/lib/reviewSchedule.ts'
import { validDate, mistakeTypes, categories } from '../../src/lib/mistakeLibrary.ts'
import { initialLayout, validLayout, dropdown, encodeCSV, type Lesson } from '../../src/lib/coaching.ts'
type Row = Record<string, any>
type Data = {
  day: string
  all: Fact[]
  positions: Fact[]
  encounters: Fact[]
  rows: (sql: string, limit?: number, params?: string[]) => Promise<Row[]>
}
const check = (ok: unknown, message = 'Invalid coaching request.') => {
  if (!ok) throw new LibraryError(message)
}
const date = (s: string) => typeof s === 'string' && validDate(s)
function safeLink(value: string) {
  try {
    const u = new URL(value)
    if (
      ['https:', 'http:'].includes(u.protocol) &&
      !u.username &&
      !u.password &&
      u.pathname !== '/' &&
      !/(^|\.)chessbadger\.|localhost|^127\./i.test(u.hostname) &&
      !u.hash &&
      !u.search
    )
      return value
  } catch {}
  return ''
}
export async function coachAction(db: PracticeEnv['DB'], owner: string, i: Row, version: number, data?: Data) {
  const stale = 'Your library changed. Refresh coaching.'
  const locked = guard(
    db,
    'coalesce((select version from library_versions where player_id=?),0)=?',
    owner,
    version,
  )
  if (i.op === 'flag' || i.op === 'readFlag') {
    check(typeof i.id === 'string')
    const row = await db
      .prepare(
        `SELECT coalesce(c.state,'') state,coalesce(c.question,'') question${i.notes === true ? ',m.notes,m.revision,m.mistake_type type,m.thinking_error thinking' : ''} FROM player_mistakes m LEFT JOIN coach_flags c ON c.player_id=m.player_id AND c.mistake_id=m.id WHERE m.player_id=? AND m.id=?`,
      )
      .bind(owner, i.id)
      .first<Row>()
    check(row)
    if (i.op === 'readFlag') return { ...row, version }
    check(i.version === version, stale)
    check(
      ['open', 'discussed', ''].includes(i.state) && typeof i.question === 'string' && i.question.length <= 300,
    )
    await db.batch([
      locked,
      i.state
        ? db
            .prepare(
              'INSERT INTO coach_flags VALUES(?,?,?,?) ON CONFLICT(player_id,mistake_id) DO UPDATE SET state=excluded.state,question=excluded.question',
            )
            .bind(owner, i.id, i.state, i.question)
        : db.prepare('DELETE FROM coach_flags WHERE player_id=? AND mistake_id=?').bind(owner, i.id),
    ])
    return { ok: true }
  }
  if (i.op === 'preferences') {
    check(i.version === version, stale)
    check(validLayout(i.layout) && (i.lesson === '' || date(i.lesson)))
    await db.batch([
      locked,
      db
        .prepare(
          'INSERT INTO coach_settings VALUES(?,?,?) ON CONFLICT(player_id) DO UPDATE SET lesson=excluded.lesson,layout=excluded.layout',
        )
        .bind(owner, i.lesson, JSON.stringify(i.layout)),
    ])
    return { ok: true }
  }
  check([i.older, i.since].every((v) => v === undefined || typeof v === 'boolean'))
  const { day, positions, all, encounters, rows } = data!
  const prefs = await db
    .prepare('SELECT lesson,layout FROM coach_settings WHERE player_id=?')
    .bind(owner)
    .first<{ lesson: string; layout: string }>()
  const lesson = prefs?.lesson ?? '',
    layout = prefs ? JSON.parse(prefs.layout) : initialLayout
  const from = i.since ? lesson : (i.from ?? addDays(day, -6)),
    to = i.since ? day : (i.to ?? day),
    page = i.page ?? 1
  check(date(from) && date(to) && from <= to && Number.isInteger(page) && page >= 1 && page <= 100000)
  if (i.op === 'export') check(i.version === version && i.from === from && i.to === to, stale)
  const within = (f: Fact) => f.date >= from && f.date <= to
  const games = all.filter((f) => !f.g.reason && within(f))
  const flags = new Map(
    (await rows('SELECT mistake_id,state,question FROM coach_flags WHERE player_id=? ORDER BY mistake_id')).map(
      (f) => [f.mistake_id, f],
    ),
  )
  const pool = positions
    .filter(
      (f) =>
        f.kind === 'logged' &&
        !f.g.reason &&
        (within(f) || (i.older === true && f.date && f.date < from && flags.get(f.position)?.state === 'open')),
    )
    .sort((a, b) => b.date.localeCompare(a.date) || a.g.id.localeCompare(b.g.id) || a.ply! - b.ply!)
  const logs = pool.filter((f) => within(f) && reviewed(f)),
    top = leading(games, logs)
  const observations = new Map<string, Row[]>()
  const includeNotes = i.op === 'export' && validLayout(i.layout) && i.layout.fields.includes('Private note')
  for (const row of await rows(`SELECT id,thinking_error thinking,mistake_type type${includeNotes ? ',notes' : ''}
    FROM mistake_log WHERE player_id=? ORDER BY id,observation`, includeNotes ? 100 : 500)) {
    if (!observations.has(row.id)) observations.set(row.id, [])
    observations.get(row.id)!.push(row)
  }
  const flagged = pool.filter((f) => flags.get(f.position)?.state === 'open')
  const available = new Map(pool.map((p) => [p.position!, p]))
  const reasons = new Map<string, string>(),
    suggested: Fact[] = [],
    seen = new Set<string>()
  function suggest(p: Fact, reason: string) {
    if (!reasons.has(p.position!)) reasons.set(p.position!, reason)
    if (!seen.has(p.g.id) && suggested.length < 3) {
      seen.add(p.g.id)
      suggested.push(p)
    }
  }
  for (const p of flagged) suggest(p, 'Flagged for discussion.')
  for (const p of top?.rows ?? []) suggest(p, 'Example of ' + top!.code + ' across ' + top!.count + ' games.')
  for (const { p, n, good } of stubborn(pool, encounters))
    suggest(p, good + ' of ' + n + ' unaided over its lifetime.')
  const ids: string[] = i.ids ?? suggested.map((p) => p.position!)
  check(
    Array.isArray(ids) &&
      ids.length <= 3 &&
      new Set(ids).size === ids.length &&
      ids.every((id) => available.has(id)),
  )
  const selected = ids.map((id) => available.get(id)!)
  const choices = pool.slice((page - 1) * 20, page * 20)
  const exporting = i.op === 'export'
  if (exporting)
    check(validLayout(i.layout) && ['selected', 'all', 'flagged'].includes(i.scope) && Array.isArray(i.ids))
  const target = exporting
    ? i.scope === 'all'
      ? pool
      : i.scope === 'flagged'
        ? flagged
        : selected
    : [...choices, ...selected]
  const details = new Map(
    (
      await rows(
        `SELECT m.id,m.played_san,m.fen,
 (SELECT json_extract(value,'$.san') FROM json_each(m.answers_json) WHERE json_extract(value,'$.points')>0 LIMIT 1) best,
 json_extract(g.metadata_json,'$.link') link,
 json_extract(a.timing,'$.readings['||(m.ply-1)||']') clock,
 (SELECT json_extract(value,'$.grade') FROM json_each(a.current_run,'$.moves') WHERE json_extract(value,'$.ply')=m.ply LIMIT 1) grade
 FROM player_mistakes m JOIN mistake_games g ON g.player_id=m.player_id AND g.id=m.game_id JOIN game_analysis a ON a.player_id=m.player_id AND a.id=m.game_id
 WHERE m.player_id=? AND m.id IN (SELECT value FROM json_each(?)) ORDER BY m.id`,
        100,
        [JSON.stringify(target.map((p) => p.position))],
      )
    ).map((d) => [d.id, d]),
  )
  check(
    target.every((p) => details.has(p.position)),
    stale,
  )
  if (exporting) {
    const records = target.flatMap(p => (observations.get(p.position!) ?? []).map(row => ({ p, row })))
    const csv = encodeCSV(
      i.layout,
      records.map(({p, row}) => {
        const d = details.get(p.position)!,
          clock = d.clock && JSON.parse(d.clock)
        const valid =
          clock && clock.quality !== 'suspect' && clock.flags.every((x: string) => x.startsWith('untrusted'))
        const {type, thinking} = row
        return [
          p.date,
          p.g.opponent === 'Unknown' ? '' : p.g.opponent,
          p.g.color,
          Math.ceil(p.ply! / 2),
          d.played_san,
          d.best,
          dropdown[thinking],
          mistakeTypes[type as keyof typeof mistakeTypes],
          flags.get(p.position)?.question,
          safeLink(d.link),
          thinking,
          type,
          d.fen,
          p.g.complete ? d.grade : '',
          valid && clock.elapsed != null ? clock.elapsed / 1000 : '',
          clock ? [clock.source, clock.quality, ...clock.flags].join(' · ') : '',
          row.notes,
        ]
      }),
    )
    return { csv, count: records.length }
  }
  const example = (p: Fact) => {
    const id = p.position!,
      f = flags.get(id),
      d = details.get(id)!
    return {
      id,
      game: p.g.id,
      ply: p.ply!,
      label: [
        shortDate(p.date, day),
        p.g.opponent,
        p.g.color,
        'Move ' + Math.ceil(p.ply! / 2),
        mistakeTypes[p.type as keyof typeof mistakeTypes] || 'Unclassified',
        categories[p.thinking as keyof typeof categories] || 'Unclassified',
      ].join(' · '),
      answer: [d.played_san, d.best].filter(Boolean).join(' → '),
      older: !within(p),
      state: f?.state ?? '',
      reason: reasons.get(id) ?? 'Selected from my logged mistakes.',
      question: f?.question ?? '',
    }
  }
  return {
    version,
    day,
    lesson,
    layout,
    from,
    to,
    page,
    coverage: games.filter(reviewed).length + ' of ' + games.length + (games.length === 1 ? ' game fully reviewed' : ' games fully reviewed'),
    pattern: top
      ? top.code + ' · ' + top.rows.length + ' examples in ' + top.count + ' games'
      : 'No qualifying recurring pattern',
    cue: top?.cue ?? 'Review the decisions behind my logged mistakes.',
    counts: ['T1', 'T2', 'T3'].map((t) => logs.flatMap(p => observations.get(p.position!) ?? []).filter(row => row.thinking === t).length),
    examples: selected.map(example),
    choices: choices.map(example),
    total: pool.length,
    flagged: flagged.length,
  } satisfies Lesson
}
