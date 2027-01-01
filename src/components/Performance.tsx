import { showDailyReviews } from '../lib/reviewSchedule'
import GameReview, { type ReviewData } from './GameReview'
import { Overview, type Shortcuts } from './PerformanceOverview'
import { emptyFilters, gameCount, libraryCount } from '../lib/mistakeLibrary'
import { reviewDate } from '../lib/reportDates'
import { CoachFlag, Coaching } from './Coaching'
import { Focus, Insights } from './PerformanceInsights'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  accountChangeKey,
  errorMessage,
  type LibraryRequest,
  type PracticeResult,
} from '../lib/mistakeClient'
import {
  defaults,
  fields,
  periods,
  validSettings,
  type Cell,
  type Report,
  type Evidence,
  type Settings,
} from '../lib/performance'
import { profile, policy, coverage } from '../lib/gameAnalysis'
import { TimedPractice } from './DailyPractice'
import { SessionSummary } from './MistakePractice'
import GameAnalysis from './GameAnalysis'
import PgnViewer from './PgnViewer'
import { Panel, Trend, Value, type Open } from './PerformanceCharts'
import '../styles/performance.css'

type Player = { slug: string; handle: string }
type Picked = { key: number; title: string; page: number }
type Source = { pgn: string; side: string; ply?: number; move?: string; info?: string }
function Filters({
  data: d,
  training,
  update,
  save,
  remove,
  detailed,
}: {
  detailed: boolean
  data: Report
  training: boolean
  update: (p: Partial<Settings>) => void
  save: (name: string) => void
  remove: (id: string) => void
}) {
  const s = d.settings
  const [name, setName] = useState('')
  const [draft, edit] = useState(s)
  const [expanded, show] = useState(false)
  const [dates, toggle] = useState(false)
  useEffect(() => edit(s), [s])
  const date = (k: 'from' | 'to' | 'priorFrom' | 'priorTo', label: string) => (
    <label>
      {label}
      <input type="date" value={draft[k]} onChange={(e) => edit({ ...draft, [k]: e.target.value })} />
    </label>
  )
  const active = Object.entries(s.filters).filter(([, v]) => v.length)
  return (
    <>
      <div className="row spread tabs">
        <nav aria-label="Performance">
          <a href="/performance/" aria-current={!training ? 'page' : undefined}>
            Playing Performance
          </a>
          <a href="/performance/training/" aria-current={training ? 'page' : undefined}>
            Training Performance
          </a>
        </nav>
        <div className="row">
          <select
            aria-label="Period"
            value={s.period}
            onChange={(e) => {
              const period = e.target.value
              if (period === 'custom') {
                edit({ ...s, period })
                toggle(true)
              } else {
                toggle(false)
                update({
                  period,
                  compare: ['all', 'unknown'].includes(period)
                    ? 'off'
                    : ['all', 'unknown'].includes(s.period)
                      ? 'previous'
                      : s.compare,
                })
              }
            }}
          >
            {Object.entries(periods)
              .filter(([k]) => !training || !(k.startsWith('g') || k === 'unknown'))
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
          </select>
          {detailed && (
            <select
              aria-label="Comparison"
              value={s.compare}
              onChange={(e) => {
                const compare = e.target.value
                if (compare === 'custom') {
                  edit({ ...s, compare })
                  toggle(true)
                } else {
                  toggle(false)
                  update({ compare })
                }
              }}
            >
              <option value="off">Compare off</option>
              {!['all', 'unknown'].includes(s.period) && <option value="previous">Previous period</option>}
              <option value="custom">Compare dates</option>
            </select>
          )}
          {(s.period === 'custom' || s.compare === 'custom') && (
            <button className="btn" onClick={() => toggle(!dates)}>
              Dates
            </button>
          )}
          {detailed && (
            <button className="btn" aria-expanded={expanded} onClick={() => show(!expanded)}>
              <svg
                width="16"
                height="16"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                aria-hidden="true"
              >
                <path d="M2 3h16l-6 7v6l-4 2v-8z" />
              </svg>{' '}
              Filters{active.length ? ' · ' + active.length : ''}
            </button>
          )}
        </div>
      </div>
      {dates && (
        <div className="box row">
          {draft.period === 'custom' && (
            <>
              {date('from', 'From')}
              {date('to', 'Through')}
            </>
          )}
          {draft.compare === 'custom' && (
            <>
              {date('priorFrom', 'Compare from')}
              {date('priorTo', 'Compare through')}
            </>
          )}
          <button
            className="btn solid"
            disabled={!validSettings(draft, training)}
            onClick={() => {
              toggle(false)
              update(draft)
            }}
          >
            Apply dates
          </button>
          <button
            onClick={() => {
              edit(s)
              toggle(false)
            }}
          >
            Cancel
          </button>
        </div>
      )}
      {expanded && (
        <div className="box filters">
          <div className="row spread">
            <h2>Filters & saved views</h2>
            <button className="btn" onClick={() => update(defaults(training))}>
              Reset dashboard
            </button>
          </div>
          <p>
            Choose any values within a field. Different fields narrow the selection.{' '}
            {training
              ? 'Hint filters apply to practice attempts.'
              : 'Phase and classification filters apply to move and position breakdowns. Whole-game rates and trends stay fixed.'}
          </p>
          <div className="choices">
            {Object.entries(d.options).map(([k, values]) => (
              <details key={k}>
                <summary>
                  {fields[k]} · {s.filters[k]?.length || 'Any'}
                </summary>
                {values.map((v) => (
                  <label key={v}>
                    <input
                      type="checkbox"
                      checked={s.filters[k]?.includes(v) ?? false}
                      onChange={(e) => {
                        const a = s.filters[k] ?? []
                        update({
                          filters: {
                            ...s.filters,
                            [k]: e.target.checked ? [...a, v] : a.filter((x) => x !== v),
                          },
                        })
                      }}
                    />{' '}
                    {v}
                  </label>
                ))}
                {!values.length && <p>No records</p>}
              </details>
            ))}
          </div>
          <div className="row">
            <input
              value={name}
              aria-label="View name"
              maxLength={80}
              placeholder="Name this view"
              onChange={(e) => setName(e.target.value)}
            />
            <button className="btn solid" disabled={!name.trim()} onClick={() => save(name.trim())}>
              Save view
            </button>
            {d.views.map((v) => (
              <span key={v.id} className="group">
                <button
                  onClick={() => {
                    update(JSON.parse(v.settings))
                    setName(v.name)
                  }}
                >
                  {v.name}
                </button>
                <button aria-label={'Delete ' + v.name} onClick={() => remove(v.id)}>
                  ×
                </button>
              </span>
            ))}
          </div>
        </div>
      )}
      {active.length > 0 && (
        <div className="row">
          {active.map(([k, v]) => (
            <button key={k} className="btn" onClick={() => update({ filters: { ...s.filters, [k]: [] } })}>
              {fields[k]} · {v.join(', ')} ×
            </button>
          ))}
          <button onClick={() => update({ filters: {} })}>Clear all</button>
        </div>
      )}
    </>
  )
}

function Dashboard({
  training,
  request,
  slug,
}: {
  training: boolean
  request: LibraryRequest
  slug: string
}) {
  const [manage, setManage] = useState(() => !training && location.hash === '#analysis')
  const dashboard = training ? 'training' : 'playing'
  const [data, set] = useState<Report & { detailed: boolean }>()
  const overview = useRef<Settings>({
    ...defaults(training),
    compare: 'off',
    ...(training ? {} : { period: 'g20rapid', metric: 'Recorded rating' }),
  })
  const mode = useRef(manage)
  const [busy, wait] = useState(true)
  const [error, fail] = useState('')
  const [selected, pick] = useState<Picked>()
  const [evidence, list] = useState<Evidence>()
  const [source, view] = useState<Source>()
  const [gameReview, setReview] = useState<ReviewData>()
  const [expanded, expand] = useState<Shortcuts['expanded']>()
  const [practice, play] = useState<PracticeResult>()
  const [limit, size] = useState('')
  const [includeRetired, retired] = useState(false)
  const [checked, choose] = useState<string[]>([])
  const [bulk, mark] = useState('fully reviewed')
  const [daily, count] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const serial = useRef(0)
  const scroll = useRef(0)
  const api = { action: 'performance', dashboard }
  const run = async <T,>(fn: () => Promise<T>, done: (result: T) => void) => {
    const token = ++serial.current
    wait(true)
    fail('')
    try {
      const r = await fn()
      if (serial.current === token) done(r)
    } catch (e) {
      if (serial.current === token) {
        const message = errorMessage(e)
        if (message.includes('library changed')) {
          if (dialog.current?.open) close()
          else load()
        }
        fail(message)
      }
    } finally {
      if (serial.current === token) wait(false)
    }
  }
  const load = (before?: Record<string, unknown>, detailed = mode.current) =>
    run(
      async () => {
        if (before) await request(before)
        return request<Report>({
          ...api,
          op: 'report',
          overview: !detailed,
          settings: detailed ? undefined : overview.current,
        })
      },
      (r) => {
        expand((previous) =>
          !detailed && previous?.version === r.version && previous.period === r.settings.period
            ? previous
            : undefined,
        )
        mode.current = detailed
        set({ ...r, detailed })
        count(String(r.today.daily || ''))
      },
    )
  useEffect(() => {
    load()
    const refresh = () => {
      if (
        !document.hidden &&
        !dialog.current?.open &&
        !document.querySelector('.planner[open]') &&
        !document.querySelector(
          '.performance input:focus,.performance select:focus,.dashboard[aria-busy=true]',
        )
      )
        load()
    }
    const timer = setInterval(refresh, 45000)
    window.addEventListener('focus', refresh)
    return () => {
      serial.current++
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  const s = data?.settings
  const update = (patch: Partial<Settings>) => {
    if (!data) return
    const settings = { ...data.settings, ...patch }
    if (!data.detailed) {
      overview.current = { ...settings, compare: 'off' }
      load()
      return
    }
    set({ ...data, settings })
    load({ ...api, op: 'save', settings, name: '', generation: data.today.backup?.generation ?? 0 })
  }
  const back = () => {
    serial.current++
    wait(false)
    fail('')
    pick(undefined)
    list(undefined)
    view(undefined)
    play(undefined)
    setReview(undefined)
    dialog.current?.close()
    requestAnimationFrame(() => window.scrollTo(0, scroll.current))
  }
  useEffect(() => {
    const pop = () => {
      if (dialog.current?.open) {
        back()
        load()
      }
    }
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])
  const present = () => {
    if (!dialog.current?.open) {
      scroll.current = window.scrollY
      history.pushState({ panel: true }, '')
      dialog.current?.showModal()
    }
    dialog.current!.scrollTop = 0
  }
  const close = () => {
    if (history.state?.panel) history.back()
    else back()
  }
  const evidenceInput = {
    ...api,
    settings: s,
    version: data?.version,
    generation: data?.today.backup?.generation ?? 0,
  }
  const page = (p: Picked) => {
    pick(p)
    list(undefined)
    view(undefined)
    present()
    run(() => request<Evidence>({ ...evidenceInput, op: 'evidence', key: p.key, page: p.page }), list)
  }
  const open: Open = (key, title) => {
    if (busy) return
    retired(false)
    size('')
    choose([])
    page({ title, key, page: 1 })
  }
  const value = (c: Cell, name: string) => <Value c={c} open={open} name={name} />
  const today = data?.today
  const active = today?.active
  const start = (kind: string, groupKey?: number) => {
    if (
      kind === 'daily' &&
      active &&
      !window.confirm('Replace the unfinished session? Previous attempts stay in history.')
    )
      return
    const replace = { replace: active?.id, replaceRevision: active?.revision }
    const input =
      kind === 'resume'
        ? { action: 'practice', step: 'resume' }
        : kind === 'daily'
          ? { action: 'start', mode: 'daily', limit: Number(daily) || null, ...replace }
          : {
              ...evidenceInput,
              op: 'start',
              key: groupKey ?? selected?.key,
              limit: groupKey ? null : Number(limit) || null,
              includeRetired: !groupKey && includeRetired,
              shortcut: groupKey !== undefined || !!active,
            }
    run(
      () => request<PracticeResult>(input),
      (r) => {
        present()
        play(r)
      },
    )
  }
  const actions: Shortcuts = {
    expanded,
    busy,
    group: (key) => start('group', key),
    expand: (key, page) => {
      if (!page) return expand(undefined)
      run(
        () => request<Evidence>({ ...evidenceInput, op: 'evidence', key, page }),
        (evidence) => expand({ key, page, evidence, version: data!.version, period: data!.settings.period }),
      )
    },
    practice: (id) =>
      run(
        () =>
          request<PracticeResult>({
            action: 'start',
            mode: 'custom',
            positionId: id,
            filters: emptyFilters,
            limit: 1,
          }),
        (result) => {
          present()
          play(result)
        },
      ),
    review: (id) =>
      run(
        () => request<ReviewData>({ ...api, op: 'reviewGame', id }),
        (result) => {
          present()
          setReview(result)
        },
      ),
  }
  const notice = error && (
    <p role="alert">
      {error}{' '}
      <button
        className="btn"
        onClick={() => {
          if (dialog.current?.open) close()
          else load()
        }}
      >
        Refresh
      </button>
    </p>
  )
  if (!data || !s || !today) return <>{notice || <p role="status">Loading private results…</p>}</>
  const detailed = data.detailed
  const d = data,
    r = d.range,
    total = today.today + today.fresh + today.overdue
  const n = d.coverage[0].cells[0].n || 0
  const k = d.coverage[1].cells[0].n || 0
  const groupSize = r.n && n < r.n ? ' · incomplete set' : ''
  const priorN = d.coverage[0].cells[1]?.n
  return (
    <>
      <div aria-busy={busy} className="dashboard">
        <div className="row spread">
          <div>
            <h1>Performance</h1>
            <p>Library · {libraryCount(d.inventory.games, d.inventory.positions)}</p>
          </div>
          <div className="group">
            <button
              disabled={busy}
              aria-pressed={!detailed}
              onClick={() => detailed && load(undefined, false)}
            >
              Overview
            </button>
            <button
              disabled={busy}
              aria-pressed={detailed}
              onClick={() => !detailed && load(undefined, true)}
            >
              Detailed Analysis
            </button>
          </div>
          {detailed && <Coaching request={request} changed={() => load()} />}
          <button className="refresh" onClick={() => load()}>
            {busy ? 'Updating…' : '↻ Refresh'}
          </button>
        </div>
        <Filters
          key={String(detailed)}
          detailed={detailed}
          data={d}
          training={training}
          update={update}
          remove={(id) => load({ ...api, op: 'remove', id })}
          save={(name) => load({ ...api, op: 'save', settings: s, name })}
        />
        {!detailed && s.period === 'custom' && <p className="scope">{r.label}</p>}
        {detailed && (
          <div className="scope">
            {r.label}
            {groupSize}
            {r.prior && (
              <>
                {' '}
                vs {r.prior}
                {!!r.n && priorN != null && priorN < r.n ? ' · incomplete set' : ''}
              </>
            )}{' '}
            · {training ? 'Practice dates' : 'Played dates'} · {d.zone}
            {!training && r.label !== 'All time' && r.label !== 'Unknown date' && !!d.undated.n && (
              <> · {value(d.undated, 'Undated games')} undated omitted</>
            )}
          </div>
        )}
        {!selected && !practice && notice}
        {detailed && d.insights.play && <Focus d={d} open={open} />}
        {training ? (
          !showDailyReviews ? (
            <div className="row">
              <a className="btn" href="/mistake-library/#practice">
                Practice mistakes
              </a>
              {active && (
                <button className="btn" onClick={() => start('resume')}>
                  Resume {active.number}/{active.total}
                </button>
              )}
            </div>
          ) : (
            <section className="box row spread queue">
              <div>
                <h2>
                  Today · {value(d.queue[0], 'Available today')} {total === 1 ? 'position' : 'positions'}{' '}
                  available
                </h2>
                {detailed && (
                  <p>
                    {value(d.queue[1], 'Overdue')} overdue · {value(d.queue[2], 'Due today')} due today ·{' '}
                    {value(d.queue[3], 'New positions')} new · Next review{' '}
                    {today.upcoming ? reviewDate(today.upcoming, today.day) : '—'}
                  </p>
                )}
              </div>
              <div className="row">
                {active && (
                  <button className="btn" onClick={() => start('resume')}>
                    Resume {active.number}/{active.total}
                  </button>
                )}
                {detailed && (
                  <input
                    type="number"
                    aria-label="Daily count"
                    min={1}
                    placeholder="All"
                    value={daily}
                    onChange={(e) => count(e.target.value)}
                  />
                )}
                <button className="btn solid" disabled={!total || busy} onClick={() => start('daily')}>
                  Start Today's Practice
                </button>
              </div>
            </section>
          )
        ) : (
          detailed && (
            <section className="box row coverage">
              <strong>Coverage</strong>
              <progress max={n || 1} value={k} aria-label="Engine analysis coverage" />
              <span>
                {value(d.coverage[1].cells[0], 'Analyzed games')} of{' '}
                {value(d.coverage[0].cells[0], 'Eligible games')} eligible {n === 1 ? 'game' : 'games'}{' '}
                analyzed
              </span>
              {d.coverage.slice(2).map((l) => (
                <span key={l.label}>
                  {value(l.cells[0], l.label)} {l.label}
                </span>
              ))}
              <button className="link" aria-expanded={manage} onClick={() => setManage(!manage)}>
                {manage ? 'Hide analysis' : 'Manage analysis'}
              </button>
            </section>
          )
        )}
        {!detailed ? (
          <Overview actions={actions} data={d} open={open} update={update} />
        ) : (
          <>
            {manage && <GameAnalysis slug={slug} request={request} onLogged={() => load()} />}
            {!n && !training && (
              <p>No eligible games in this selection. Try All time or open Manage analysis above.</p>
            )}
            <div className="cards">
              {d.cards.map((l) => (
                <div className="box card" key={l.label}>
                  <h3>{l.label}</h3>
                  <strong>{value(l.cells[0], l.label)}</strong>
                  {r.prior ? (
                    <small>
                      <b>{l.cells[2].text}</b> vs {value(l.cells[1], 'Prior ' + l.label)}
                    </small>
                  ) : (
                    <small>{l.cells[0].n} records</small>
                  )}
                </div>
              ))}
            </div>
            <div className="row spread fine">
              <span>
                {training &&
                  d.coverage.map((l) => (
                    <span key={l.label}>
                      {value(l.cells[0], l.label)} {l.label} ·{' '}
                    </span>
                  ))}
                {d.sample}
                {r.prior ? ' vs ' + d.priorSample : ''} {training ? 'scored encounters' : 'comparable games'}
                {d.sample < 10 || (r.prior && d.priorSample < 10) ? ' · Small sample, directional only' : ''}
              </span>
              <details>
                <summary>How to read these numbers</summary>
                <p>
                  — means unavailable. Changes use percentage points for percentages and omit relative change
                  for a zero baseline. Select a value for the contributing records.{' '}
                  {training
                    ? 'Encounters use completion or last activity in your saved time zone. Scored means solved, revealed or ended with a wrong attempt. A session counts once if active in the period. Active time excludes missing readings. Median uses timed scored encounters. Session summaries also include unfinished slots.'
                    : 'Engine rates divide by comparable completed games or all scored player moves, including forced moves. Errors are Mistakes plus Blunders. Clean here means no blunders for blunder-free percentage. Rating is the latest dated PGN observation in a single site and speed pool. Choose one pool if mixed. Games reviewed requires full manual coverage. ' +
                      profile.id +
                      ' · policy ' +
                      policy +
                      '. Other profiles are omitted.'}
                </p>
                {d.coverage.map((l) => (
                  <p key={l.label}>
                    {l.label} · {value(l.cells[0], l.label)}
                    {l.cells[1] && <> vs {value(l.cells[1], 'Prior ' + l.label)}</>}
                  </p>
                ))}
              </details>
            </div>
            {!training && (
              <div className="row rating">
                <span>{d.ratingNote}</span>
                {d.options.pool.filter((v) => v !== 'Unknown').length > 1 && (
                  <select
                    aria-label="Rating metric pool"
                    value={s.ratingPool ?? ''}
                    onChange={(e) => update({ ratingPool: e.target.value })}
                  >
                    <option value="">Choose rating pool</option>
                    {d.options.pool
                      .filter((v) => v !== 'Unknown')
                      .map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                  </select>
                )}
              </div>
            )}
            <Trend training={training} data={d} open={open} update={update} />
            <Insights d={d} open={open} update={update} request={request} changed={() => load()} />
            {!training && (
              <div className="row settings">
                <label>
                  Manual rates
                  <select value={s.manual} onChange={(e) => update({ manual: e.target.value })}>
                    <option value="full">Fully reviewed</option>
                    <option value="all">All eligible games</option>
                  </select>
                </label>
                <label>
                  Units
                  <select value={s.unit} onChange={(e) => update({ unit: e.target.value })}>
                    <option value="games">Per 10 games</option>
                    <option value="moves">Per 100 moves</option>
                  </select>
                </label>
                <label>
                  New game coverage
                  <select
                    value={d.defaultCoverage}
                    onChange={(e) => load({ action: 'analysis', op: 'default', value: e.target.value })}
                  >
                    {coverage.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={s.estimates}
                    onChange={(e) => update({ estimates: e.target.checked })}
                  />{' '}
                  Include clock estimates
                </label>
              </div>
            )}
            <div className="panels">
              {d.sections.map((a) => (
                <Panel today={today.day} key={a.title + JSON.stringify(s)} section={a} open={open} />
              ))}
            </div>
          </>
        )}
      </div>
      <dialog
        ref={dialog}
        aria-label="Performance details"
        onCancel={(e) => {
          e.preventDefault()
          close()
        }}
      >
        {notice}
        {gameReview ? (
          <GameReview
            key={gameReview.detail.id}
            data={gameReview}
            jump={actions.review}
            close={close}
            busy={busy}
            request={request}
          />
        ) : practice ? (
          'summary' in practice ? (
            <SessionSummary summary={practice.summary} close={close} label="Back to report" />
          ) : (
            <TimedPractice
              day={today.day}
              key={practice.session + practice.number}
              view={practice}
              request={request}
              singleLabel="Back to report"
              apply={(result) => (practice.single && 'summary' in result ? close() : play(result))}
              close={close}
            />
          )
        ) : (
          <>
            <div className="row spread">
              <h2>{selected?.title}</h2>
              <button className="btn" onClick={close}>
                Back to report
              </button>
            </div>
            {busy && <p role="status">Loading…</p>}
            {source ? (
              <>
                <button className="btn" onClick={() => view(undefined)}>
                  Back to records
                </button>
                <p>{source.info}</p>
                <strong>{source.move}</strong>
                <PgnViewer
                  pgn={source.pgn}
                  initialPly={Math.max(0, (source.ply ?? 1) - 1)}
                  initialOrientation={source.side === 'b' ? 'black' : 'white'}
                />
              </>
            ) : (
              evidence &&
              selected && (
                <>
                  <p>
                    {evidence.total} matching records · {evidence.eligible} distinct active positions ·{' '}
                    {evidence.retired} retired. Repeated or unlinked records add no practice targets.
                  </p>
                  {training && evidence.retired > 0 && (
                    <label>
                      <input
                        type="checkbox"
                        checked={includeRetired}
                        onChange={(e) => retired(e.target.checked)}
                      />{' '}
                      Include {evidence.retired} retired positions
                    </label>
                  )}
                  {(!!evidence.eligible || includeRetired) && (
                    <div className="row queue">
                      <input
                        aria-label="Practice count"
                        type="number"
                        min={1}
                        max={evidence.eligible + (includeRetired ? evidence.retired : 0)}
                        placeholder="All"
                        value={limit}
                        onChange={(e) => size(e.target.value)}
                      />
                      <button disabled={busy} className="btn solid" onClick={() => start('group')}>
                        Practice These Positions
                      </button>
                    </div>
                  )}
                  {!training && evidence.rows.some((f) => !f.standalone) && (
                    <details>
                      <summary>Update review coverage</summary>
                      <div className="row">
                        <button
                          className="btn"
                          onClick={() =>
                            choose([
                              ...new Set([
                                ...checked,
                                ...evidence.rows.filter((f) => !f.standalone).map((f) => f.game),
                              ]),
                            ])
                          }
                        >
                          Select page
                        </button>
                        <select
                          aria-label="Coverage for selected games"
                          value={bulk}
                          onChange={(e) => mark(e.target.value)}
                        >
                          {coverage.map((v) => (
                            <option key={v}>{v}</option>
                          ))}
                        </select>
                        <button
                          className="btn"
                          disabled={!checked.length}
                          onClick={() =>
                            run(
                              () =>
                                request({ action: 'analysis', op: 'coverage', ids: checked, value: bulk }),
                              close,
                            )
                          }
                        >
                          Apply to {gameCount(checked.length)}
                        </button>
                      </div>
                    </details>
                  )}
                  {evidence.rows.map((f, i) => (
                    <article key={i}>
                      <div className="row spread">
                        <strong>
                          {!training && !f.standalone && (
                            <input
                              type="checkbox"
                              aria-label={'Select ' + f.name}
                              checked={checked.includes(f.game)}
                              onChange={(e) =>
                                choose(
                                  e.target.checked
                                    ? [...checked, f.game]
                                    : checked.filter((x) => x !== f.game),
                                )
                              }
                            />
                          )}{' '}
                          {f.name}
                        </strong>
                        <button
                          className="btn"
                          onClick={() =>
                            run(
                              () =>
                                request<Source>({
                                  ...api,
                                  op: 'game',
                                  id: f.game,
                                  answerPosition: f.move ? f.position : undefined,
                                }),
                              (g) => {
                                view({ ...g, ply: f.ply, move: f.move, info: f.info })
                                present()
                              },
                            )
                          }
                        >
                          {f.standalone ? 'Review position' : 'Review game'}
                        </button>
                      </div>
                      {f.move && <strong>{f.move}</strong>}
                      <p>{f.info}</p>
                      {f.position && (
                        <CoachFlag
                          key={f.position}
                          id={f.position}
                          request={request}
                          notes
                          changed={() => load()}
                        />
                      )}
                    </article>
                  ))}
                  <div className="row">
                    <button
                      className="btn"
                      disabled={selected.page === 1}
                      onClick={() => page({ ...selected, page: selected.page - 1 })}
                    >
                      Previous records
                    </button>
                    Page {selected.page} of {Math.ceil(evidence.total / 20)}
                    <button
                      className="btn"
                      disabled={selected.page * 20 >= evidence.total}
                      onClick={() => page({ ...selected, page: selected.page + 1 })}
                    >
                      Next records
                    </button>
                  </div>
                </>
              )
            )}
          </>
        )}
      </dialog>
    </>
  )
}

export default function Performance({ training }: { training: boolean }) {
  const [player, set] = useState<Player | null>()
  const active = useRef(''),
    serial = useRef(0)
  const check = useCallback(async () => {
    const n = ++serial.current
    try {
      const r = await fetch('/api/players/me', { cache: 'no-store' })
      const p = r.ok ? (await r.json()).player : null
      if (n === serial.current) {
        active.current = p?.slug ?? ''
        set(p)
      }
    } catch {
      if (n === serial.current) {
        active.current = ''
        set(null)
      }
    }
  }, [])
  useEffect(() => {
    const clear = () => {
      active.current = ''
      set(undefined)
      void check()
    }
    const storage = (e: StorageEvent) => {
      if (e.key === accountChangeKey) clear()
    }
    const focus = () => {
      if (!document.hidden) void check()
    }
    void check()
    const timer = setInterval(focus, 20000)
    window.addEventListener('storage', storage)
    window.addEventListener(accountChangeKey, clear)
    window.addEventListener('focus', focus)
    window.addEventListener('pageshow', focus)
    document.addEventListener('visibilitychange', focus)
    return () => {
      clearInterval(timer)
      serial.current++
      window.removeEventListener('storage', storage)
      window.removeEventListener(accountChangeKey, clear)
      window.removeEventListener('focus', focus)
      window.removeEventListener('pageshow', focus)
      document.removeEventListener('visibilitychange', focus)
    }
  }, [check])
  const slug = player?.slug
  const request: LibraryRequest = useCallback(
    async (input, signal) => {
      if (!slug || active.current !== slug) throw Error('Account changed.')
      const r = await fetch('/api/mistakes', {
        method: 'POST',
        cache: 'no-store',
        signal,
        headers: { 'Content-Type': 'application/json', 'x-chessbadger-account': slug },
        body: JSON.stringify(input),
      })
      if (active.current !== slug) throw Error('Account changed.')
      if (r.status === 401) {
        active.current = ''
        set(null)
        void check()
        throw Error('Sign in again.')
      }
      const data = await r.json()
      if (active.current !== slug) throw Error('Account changed.')
      if (!r.ok) throw Error(data.error)
      return data
    },
    [slug, check],
  )
  return (
    <div className="performance">
      {player === undefined ? (
        'Checking your sign-in…'
      ) : player ? (
        <Dashboard slug={player.slug} key={player.slug} training={training} request={request} />
      ) : (
        <div className="box">
          <h1>Performance</h1>
          <a className="link" href={'/players?return=' + encodeURIComponent(location.pathname)}>
            Sign in or claim a name
          </a>
        </div>
      )}
    </div>
  )
}
