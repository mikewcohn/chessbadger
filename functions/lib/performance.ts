import { trainingOverview, type PuzzleAttemptRow } from './trainingOverview.ts'
import { shortDate } from '../../src/lib/reportDates.ts'
import { exposures } from './performanceInsights.ts'
import type { PracticeEnv } from './practice.ts'
import { LibraryError } from './mistakeImport.ts'
import { getEntry, practiceTools, startPractice, preferences } from './mistakeLibrary.ts'
import { emptyFilters } from '../../src/lib/mistakeLibrary.ts'
import { showDailyReviews, modes, mastery, localDay, type Mode } from '../../src/lib/reviewSchedule.ts'
import { phase, policy, profile } from '../../src/lib/gameAnalysis.ts'
import { rushLimits, type Timing } from '../../src/lib/gameClock.ts'
import { defaults, validSettings, outcomes, outcome, fmt, type Settings } from '../../src/lib/performance.ts'
import { report, sets, type Game, type Fact } from './performanceReport.ts'
import type { TacticalDecisions, TacticalInventory } from '../../src/lib/tacticalPerformance.ts'
type DB = PracticeEnv['DB']
type Row = Record<string, any>
const check = (cond: unknown, message = 'Invalid performance request.') => {
  if (!cond) throw new LibraryError(message)
}
const unknown = 'Unknown'
const known = (s: string) => (s && s !== '?' ? s : unknown)
const rating = (s: string) => (/^\d{2,4}$/.test(s) ? Number(s) : null)
function game(row: Row): Game {
  const m = JSON.parse(row.metadata),
    white = row.side === 'w',
    me = rating(white ? m.whiteRating : m.blackRating),
    opp = rating(white ? m.blackRating : m.whiteRating)
  const diff = me && opp ? opp - me : null
  const tc = /^(\d+)(?:\+(\d+))?$/.exec(m.control)
  const control = tc ? Number(tc[1]) / 60 + '+' + Number(tc[2] || 0) : known(m.control)
  const seconds = tc ? Number(tc[1]) + 40 * Number(tc[2] || 0) : 0
  const site = known(
    m.site
      ?.replace(/^https?:\/\/(www\.)?/i, '')
      .split('/')[0]
      ?.toLowerCase(),
  )
  const pool =
    site !== unknown && seconds
      ? site +
        ' · ' +
        (seconds < 180 ? 'Bullet' : seconds < 600 ? 'Blitz' : seconds < 3600 ? 'Rapid' : 'Classical')
      : unknown
  const reason = row.standalone
    ? 'fragment or setup'
    : row.exclusion === 'bot' || (m.bot && row.exclusion !== 'human')
      ? 'bot'
      : row.coverage === 'training only'
        ? 'training only'
        : row.exclusion === 'excluded'
          ? 'excluded'
          : row.state === 'excluded'
            ? row.reason || 'excluded'
            : ''
  const complete =
    !!row.scored &&
    row.profile === profile.id &&
    row.grading === policy &&
    !['discover', 'excluded', 'outdated'].includes(row.state)
  const exercises = new Set<number>()
  for (const h of row.headers.matchAll(/\[GRDecision[A-Z]+\s+"\s*(\d+)\s+practice\s/g)) exercises.add(Number(h[1]))
  const time = row.headers.match(/\[Time\s+"([0-2]\d:[0-5]\d:[0-5]\d)"/i)?.[1] ?? ''
  return {
    id: row.id,
    standalone: !!row.standalone,
    date: row.date ?? '',
    time,
    color: white ? 'White' : 'Black',
    opponent: known(white ? m.black : m.white),
    control,
    rapid: seconds >= 600 && seconds < 3600,
    pool,
    strength:
      diff === null ? unknown : diff > 100 ? 'Over 100 higher' : diff < -100 ? 'Over 100 lower' : 'Within 100',
    opening: [m.eco, m.opening].filter((v) => v && v !== '?').join(' · ') || unknown,
    result:
      m.result === '1/2-1/2'
        ? 'Draw'
        : ['1-0', '0-1'].includes(m.result)
          ? (m.result === '1-0') === white
            ? 'Win'
            : 'Loss'
          : unknown,
    rating: me,
    diff,
    coverage: row.coverage,
    reason,
    state: row.scored && !complete && row.state === 'complete' ? 'incompatible' : row.state,
    profile: row.profile,
    complete,
    total: row.total ?? null,
    exercises,
  }
}
const performanceGames = `SELECT g.id,g.played_date date,g.standalone,g.metadata_json metadata,
 substr(g.pgn,1,CASE WHEN instr(replace(g.pgn,char(13),''),char(10)||char(10))>0 THEN instr(replace(g.pgn,char(13),''),char(10)||char(10))+256 ELSE 16384 END) headers,
 a.side,a.state,a.coverage,a.exclusion,a.reason,json_array_length(a.source,'$.positions') total,
 json_extract(a.totals,'$.profile') profile,json_extract(a.totals,'$.policy') grading,json_extract(a.totals,'$.scored') scored
 FROM mistake_games g JOIN game_analysis a USING(player_id,id) WHERE g.player_id=?`

async function tacticalInventory(db: DB, owner: string): Promise<TacticalInventory> {
  const day = localDay((await preferences(db, owner)).zone)
  const games: TacticalInventory['games'] = []
  const size = 100
  for (let offset = 0; ; offset += size) {
    const { results } = await db.prepare(performanceGames + `
      AND g.standalone=0 AND g.played_date<=? AND a.coverage<>'training only'
      AND json_extract(a.totals,'$.profile')=? AND json_extract(a.totals,'$.policy')=?
      ORDER BY g.id LIMIT ? OFFSET ?`)
      .bind(owner, day, profile.id, policy, size, offset).all<Row>()
    for (const row of results) {
      const g = game(row)
      if (!g.date || g.reason || !g.complete) continue
      const time = row.headers.match(/\[(?:UTCTime|StartTime)\s+"([0-2]\d:[0-5]\d:[0-5]\d)"/i)?.[1] ?? g.time
      games.push({ id: g.id, date: g.date, time, opponent: g.opponent, rapid: g.rapid, moves: row.scored })
    }
    if (results.length < size) break
  }
  games.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.id.localeCompare(b.id))
  return { day, games }
}

async function tacticalMoves(db: DB, owner: string, ids: unknown) {
  check(Array.isArray(ids) && ids.length > 0 && ids.length <= 12 &&
    ids.every(id => typeof id === 'string' && id.length <= 80))
  return (await db.prepare(`
    SELECT a.id,json_extract(a.source,'$.moves') history,
      (SELECT json_group_array(json_array(json_extract(value,'$.ply'),json_extract(value,'$.fen'),
         json_extract(value,'$.playedSan'),json_extract(value,'$.bestSan'),json_extract(value,'$.loss'),
         CASE WHEN json_extract(value,'$.method') <> 'best' THEN json_extract(value,'$.played.line') END,
         CASE WHEN json_extract(value,'$.method') <> 'best' THEN json_extract(value,'$.best.line') END
      )) FROM json_each(a.current_run,'$.moves')) decisions
    FROM game_analysis a WHERE a.player_id=? AND a.id IN (SELECT value FROM json_each(?))
      AND a.state NOT IN ('discover','excluded','outdated') AND a.coverage<>'training only'
      AND a.exclusion NOT IN ('bot','excluded') AND json_extract(a.totals,'$.profile')=?
      AND json_extract(a.totals,'$.policy')=?`)
    .bind(owner, JSON.stringify(ids), profile.id, policy).all<TacticalDecisions>()).results
}

export function timing(
  t: Timing['readings'][number] | undefined,
  number: number,
  forced: boolean,
  estimates: boolean,
  normalized: boolean,
) {
  const valid = t && t.quality !== 'suspect' && t.flags.every((f) => f.startsWith('untrusted'))
  const elapsed = valid && t.elapsed !== null ? t.elapsed / 1000 : null
  const before =
    valid && t.before !== null && (estimates || t.beforeSource !== 'estimate') ? t.before / 1000 : null
  const after = valid && t.after !== null && (estimates || t.afterSource !== 'estimate') ? t.after / 1000 : null
  const rush =
    normalized &&
    !forced &&
    number > rushLimits.after &&
    elapsed !== null &&
    before !== null &&
    before * 1000 - (t?.uncertainty ?? 0) > rushLimits.above
      ? elapsed * 1000 < rushLimits.under
      : null
  return {
    raw: t?.emt != null,
    direct: t?.clk != null,
    estimated: t?.beforeSource === 'estimate',
    elapsed,
    before,
    after,
    rush,
    source: t
      ? [t.source, 'before ' + t.beforeSource, 'after ' + t.afterSource, ...t.flags].join(' · ')
      : 'Timing unavailable',
  }
}
const revision = async (db: DB, owner: string) =>
  (
    await db
      .prepare('SELECT version FROM library_versions WHERE player_id=?')
      .bind(owner)
      .first<{ version: number }>()
  )?.version ?? 0
async function markReviewed(db: DB, owner: string, id: string, game?: string) {
  const day = localDay((await preferences(db, owner)).zone)
  await db.prepare(`INSERT INTO game_review_days (player_id, mistake_id, day)
    SELECT player_id, id, ? FROM player_mistakes
    WHERE player_id=? AND id=? AND (? IS NULL OR game_id=?)
    ON CONFLICT(player_id, mistake_id) DO UPDATE SET day=excluded.day`)
    .bind(day, owner, id, game ?? null, game ?? null).run()
}

const pageSize = 20
export async function performanceAction(db: DB, owner: string, i: Row) {
  check(['playing', 'training'].includes(i.dashboard))
  const training = i.dashboard === 'training'
  if (i.op === 'tacticsGames' || i.op === 'tacticsMoves') {
    check(!training)
    return i.op === 'tacticsGames' ? tacticalInventory(db, owner) : tacticalMoves(db, owner, i.ids)
  }
  if (i.op === 'reviewGame') {
    const detail = await getEntry(db, owner, i.id)
    if (!detail) throw new LibraryError('Mistake unavailable.')
    const { results } = await db.prepare(`SELECT id FROM player_mistakes WHERE player_id=? AND game_id=(
      SELECT game_id FROM player_mistakes WHERE player_id=? AND id=?
    ) AND (identified_by <> 'practice' OR id=?) ORDER BY ply`)
      .bind(owner, owner, detail.id, detail.id).all<{ id: string }>()
    if (detail.answers.some(answer => answer.points > 0)) await markReviewed(db, owner, detail.id)
    return { detail, mistakes: results.map(row => row.id) }
  }
  if (i.op === 'game') {
    check(typeof i.id === 'string')
    const row = await db
      .prepare('SELECT pgn,side FROM mistake_games WHERE player_id=? AND id=?')
      .bind(owner, i.id)
      .first()
    check(row, 'Game unavailable.')
    if (typeof i.answerPosition === 'string') await markReviewed(db, owner, i.answerPosition, i.id)
    return row
  }
  if (i.op === 'remove') {
    check(typeof i.id === 'string')
    await db
      .prepare("DELETE FROM performance_views WHERE player_id=? AND dashboard=? AND id=? AND name<>''")
      .bind(owner, i.dashboard, i.id)
      .run()
    return { ok: true }
  }
  if (i.op === 'save') {
    check(validSettings(i.settings, training) && typeof i.name === 'string' && i.name.length <= 80)
    const name = i.name.trim()
    await db
      .prepare(
        'INSERT INTO performance_views VALUES(?,?,?,?,?) ON CONFLICT(player_id,dashboard,name) DO UPDATE SET settings=excluded.settings WHERE settings<>excluded.settings',
      )
      .bind(owner, crypto.randomUUID(), i.dashboard, name, JSON.stringify(i.settings))
      .run()
    return { ok: true }
  }
  check(['report', 'evidence', 'start'].includes(i.op))
  const version = await revision(db, owner)
  if (i.op !== 'report')
    check(
      i.version === version && Number.isSafeInteger(i.key) && i.key > 0,
      'Your library changed. Refresh the report and choose the group again.',
    )
  const views = (
    await db
      .prepare('SELECT id,name,settings FROM performance_views WHERE player_id=? AND dashboard=? ORDER BY name')
      .bind(owner, i.dashboard)
      .all<{ id: string; name: string; settings: string }>()
  ).results
  const s: Settings = i.settings ?? JSON.parse(views.find((v) => !v.name)?.settings ?? 'null') ?? defaults(training)
  check(validSettings(s, training))
  if (training && !showDailyReviews) {
    // Ignore hidden criteria without rewriting the player's saved views.
    delete s.filters.level
    delete s.filters.mode
    if (s.breakdown === 'Prior mastery' || s.breakdown === 'Mode') s.breakdown = 'All'
  }
  // Keep saved dashboard filters working with the earlier practice labels.
  if (training && s.filters.mode) {
    s.filters.mode = s.filters.mode.map((label) =>
      label === 'Practice only' ? modes.custom : label === 'Custom · update schedule' ? modes.review : label,
    )
  }
  const now = Date.now(),
    zone = (await preferences(db, owner)).zone,
    day = localDay(zone, now)
  const dateFormat = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  async function rows<T = Row>(sql: string, limit = 500, extra: string[] = []) {
    const result: T[] = []
    for (;;) {
      const page = await db
        .prepare(sql + ' LIMIT ? OFFSET ?')
        .bind(owner, ...extra, limit, result.length)
        .all<T>()
      result.push(...page.results)
      if (page.results.length < limit) return result
      check(result.length < 100000, 'The selected collection is too large for a single report.')
    }
  }
  // Header tags supply original practice-only decisions, independent of edited labels.
  const games = (
    await rows(
      performanceGames + ' ORDER BY g.id',
      100,
    )
  ).map(game)
  const all = games.map((g) => ({ g, date: g.date }))
  const lookup = new Map(games.map((g) => [g.id, g]))
  const positions: Fact[] = (
    await rows(
      'SELECT id,game_id,ply,fen,identified_by,mistake_type,thinking_error,retired,rule,streak,due FROM player_mistakes WHERE player_id=? ORDER BY id',
    )
  ).map((p) => {
    const g = lookup.get(p.game_id)!
    return {
      g,
      date: g.date,
      due: p.due,
      position: p.id,
      ply: p.ply,
      phase: phase(p.fen, Math.ceil(p.ply / 2)),
      type: p.mistake_type || 'Unclassified',
      thinking: p.thinking_error || 'Unclassified',
      level: mastery(p.rule, p.streak),
      status: p.retired ? 'Retired' : 'Active',
      kind: g.exercises.has(p.ply) || p.identified_by === 'practice' ? 'practice' : p.identified_by === 'engine' ? 'engine' : 'logged',
    }
  })
  const pos = new Map(positions.map((f) => [f.position, f])),
    byMove = new Map(positions.map((f) => [f.g.id + '/' + f.ply, f]))
  const moves: Fact[] = [],
    encounters: Fact[] = [],
    history: Fact[] = []
  {
    for (const e of await rows(`SELECT e.id,e.schedule,e.mistake_id,
 (SELECT max(at) FROM library_events v WHERE v.player_id=e.player_id AND v.encounter_id=e.id AND v.kind IN ('move','hint','reveal')) exposed,e.session_id,e.activity,e.elapsed,e.hints,e.wrong,e.outcome,
 json_extract(e.context,'$.type') type,json_extract(e.context,'$.thinking') thinking,s.mode,s.ended,s.expires
 FROM library_encounters e JOIN library_sessions s ON s.player_id=e.player_id AND s.id=e.session_id WHERE e.player_id=? ORDER BY e.activity,e.id`)) {
      const f = pos.get(e.mistake_id)!
      const before = e.schedule && JSON.parse(e.schedule).before
      encounters.push({
        exposed: e.exposed == null ? undefined : dateFormat.format(e.exposed),
        encounter: e.id,
        beforeLevel: before ? mastery(before.rule, before.streak) : 'Unknown',
        relabeled: f.type !== (e.type || 'Unclassified') || f.thinking !== (e.thinking || 'Unclassified'),
        ...f,
        date: dateFormat.format(e.activity),
        stamp: e.activity,
        type: e.type || 'Unclassified',
        thinking: e.thinking || 'Unclassified',
        mode: modes[e.mode as Mode],
        hint: e.hints ? 'With hints' : 'Without hints',
        session: e.session_id,
        result: outcome(e as Parameters<typeof outcome>[0], now),
        ms: e.elapsed,
        attempts: e.wrong + Number(e.outcome === 'solved'),
      })
    }
    for (const h of await rows(
      'SELECT mistake_id,at,kind,category,thinking,level FROM performance_history WHERE player_id=? ORDER BY at,id',
    )) {
      history.push({
        ...pos.get(h.mistake_id)!,
        date: dateFormat.format(h.at),
        kind: h.kind,
        type: h.category || 'Unclassified',
        thinking: h.thinking || 'Unclassified',
        level: h.level,
      })
    }
    const baseline = new Set(history.filter((f) => f.kind === 'baseline').map((f) => f.position))
    for (const f of encounters) f.baseline = baseline.has(f.position)
    if (training) exposures(encounters)
  }
  if (!training) {
    const { now: curr, prior } = sets(s, all, day, false)
    // Keep the overview trend in the latest rated game's pool, even across sites.
    if (i.overview && i.op === 'report') {
      s.ratingPool = curr.findLast((f) => f.date && f.g.rating !== null && f.g.pool !== unknown)?.g.pool ?? ''
    }
    const ids = [...new Set([...curr, ...prior].filter((f) => f.g.complete).map((f) => f.g.id))]
    // Project the result grain in D1. Search lines and full PGNs stay in the database.
    if (ids.length)
      for (const r of await rows(
        `SELECT id,timing,
 (SELECT json_group_array(json_array(json_extract(value,'$.ply'),json_extract(value,'$.grade'),
 json_extract(value,'$.phase'),json_extract(value,'$.forced'),json_extract(value,'$.playedSan'),
 json_extract(value,'$.bestSan'),json_extract(value,'$.loss'))) FROM json_each(a.current_run,'$.moves')) decisions
 FROM game_analysis a WHERE player_id=? AND id IN (SELECT value FROM json_each(?)) ORDER BY id`,
        32,
        [JSON.stringify(ids)],
      )) {
        const g = lookup.get(r.id)!,
          t: Timing | null = r.timing && JSON.parse(r.timing)
        for (const [ply, grade, phaseName, forced, played, best, loss] of JSON.parse(r.decisions)) {
          const p = byMove.get(g.id + '/' + ply)
          moves.push({
            ...p,
            g,
            date: g.date,
            ply,
            phase: phaseName,
            grade,
            forced: !!forced,
            played,
            best,
            loss,
            link: g.exercises.has(ply) ? 'Practice only' : p ? 'Logged' : 'No linked entry',
            ...timing(t?.readings[ply - 1], Math.ceil(ply / 2), !!forced, s.estimates, !!t?.normalized),
          })
        }
      }
  }
  const { target, ...result } = report(s, training, day, all, positions, moves, encounters, history, i.key)
  const trainingSummary =
    training && i.overview && i.op === 'report'
      ? trainingOverview(
          await rows<PuzzleAttemptRow>(
            'SELECT puzzle_id,checked_at,result,duration_ms FROM practice_attempts WHERE player_id=? ORDER BY checked_at,rowid',
            2000,
          ),
          encounters,
          day,
          dateFormat,
          result.range,
        )
      : undefined
  const today = await practiceTools(db, owner, { op: 'today' })
  const defaultCoverage =
    (
      await db
        .prepare('SELECT coverage FROM analysis_settings WHERE player_id=?')
        .bind(owner)
        .first<{ coverage: string }>()
    )?.coverage ?? 'unknown'
  check((await revision(db, owner)) === version, 'Your library changed. Refresh to see the latest results.')
  if (training && !showDailyReviews && i.op === 'report') {
    // Keep evidence keys stable by trimming the presentation after report calculation.
    delete result.options.level
    delete result.options.mode
    result.sections = result.sections.filter(section => !['Mastery today', 'Mastery history'].includes(section.title))
    for (const section of result.sections) {
      if (section.columns.includes('Mastered now')) {
        section.note = 'Labels captured at practice time.'
        section.columns.pop()
        for (const row of section.rows) row.cells.pop()
      }
      if (section.style === 'weekly') {
        section.columns = section.columns.slice(0, 1)
        for (const row of section.rows) row.cells = row.cells.slice(0, 1)
      }
    }
  }
  if (i.op === 'report')
    return { ...result, trainingSummary, settings: s, today, defaultCoverage, zone, views: views.filter((v) => v.name), version }
  const candidates = new Set<string>()
  const gameIds = new Set(target.filter((f) => !f.position && !f.ply).map((f) => f.g.id))
  for (const f of target) if (f.position) candidates.add(f.position)
  for (const f of positions)
    if (
      gameIds.has(f.g.id) &&
      f.position &&
      ['type', 'thinking', 'phase'].every(
        (k) => !s.filters[k]?.length || s.filters[k].includes(String(f[k as 'type' | 'thinking' | 'phase'])),
      )
    )
      candidates.add(f.position)
  const includeRetired = training && i.includeRetired === true
  const ids = [...candidates].filter((id) => includeRetired || pos.get(id)?.status === 'Active')
  if (i.op === 'start') {
    check(ids.length, 'No active linked positions.')
    return startPractice(
      db,
      owner,
      includeRetired ? { ...emptyFilters, status: ['Retired', 'Due now', 'Scheduled later'] } : emptyFilters,
      i.limit,
      { mode: 'custom', replace: i.replace, replaceRevision: i.replaceRevision },
      { ids, version, shortcut: i.shortcut === true },
    )
  }
  check(Number.isSafeInteger(i.page) && i.page >= 1 && i.page <= 100000)
  if (result.patterns.some(pattern => pattern.cells[0].key === i.key))
    target.sort((a, b) => b.date.localeCompare(a.date) || a.g.id.localeCompare(b.g.id) || (a.ply ?? 0) - (b.ply ?? 0))
  const page = target.slice((i.page - 1) * pageSize, i.page * pageSize)
  const seconds = (n?: number | null) => (n == null ? '—' : fmt(n, 2) + 's')
  return {
    total: target.length,
    eligible: ids.length,
    retired: candidates.size - ids.length,
    rows: page.map((f) => ({
      game: f.g.id,
      active: pos.get(f.position)?.status === 'Active',
      standalone: f.g.standalone,
      position: f.position,
      ply: f.ply,
      name: [
        shortDate(f.date, day) || 'Undated',
        f.g.opponent,
        f.g.color,
        f.ply ? 'Move ' + Math.ceil(f.ply / 2) : f.g.result,
      ].join(' · '),
      info: [
        f.g.opening,
        f.g.control,
        f.g.rating ? 'PGN ' + f.g.rating + ' · ' + f.g.pool : '',
        f.g.standalone ? 'Standalone training position' : f.g.reason || f.g.state,
        !f.g.standalone && f.g.coverage,
        f.type,
        f.thinking,
        f.status,
        showDailyReviews && f.level,
        showDailyReviews && f.mode,
        f.previous && 'Previous · ' + f.previous,
        showDailyReviews && f.beforeLevel && 'Prior mastery · ' + f.beforeLevel,
        f.gap && 'Gap · ' + f.gap,
        f.session && 'Source · ' + (shortDate(f.g.date, day) || 'Undated'),
        f.result !== undefined
          ? outcomes[f.result] + ' · ' + f.attempts + ' attempts · ' + seconds(f.ms == null ? null : f.ms / 1000)
          : '',
      ]
        .filter(Boolean)
        .join(' · '),
      move: f.grade
        ? [
            f.grade,
            'Played ' + f.played,
            'Best ' + f.best,
            f.loss === null ? 'Mate' : f.loss + ' cp loss',
            'Spent ' + seconds(f.elapsed),
            'Before ' + seconds(f.before),
            'After ' + seconds(f.after),
            f.source,
            f.link,
          ].join(' · ')
        : undefined,
    })),
  }
}
