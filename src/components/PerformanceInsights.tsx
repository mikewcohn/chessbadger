import { showDailyReviews } from '../lib/reviewSchedule'
import { useState } from 'react'
import { fmt, type Report, type Settings } from '../lib/performance'
import type { LibraryRequest } from '../lib/mistakeClient'
import { Value, type Open } from './PerformanceCharts'
import { CoachFlag } from './Coaching'
type Props = { d: Report; open: Open }
export function Focus({ d, open }: Props) {
  const { focus: f, rush, current: c, comparable } = d.insights.play!
  const t = comparable && f?.comparison.trend
  return (
    <section className="box focusCard">
      <div className="row spread">
        <h2>Focus for My Next Games</h2>
        <p>
          {Object.values(d.settings.filters).some((a) => a.length > 0) ? 'Filtered · ' : ''}
          {d.range.label} · <Value c={c.coverage} open={open} name="Fully reviewed" /> fully reviewed
        </p>
      </div>
      <strong>
        {f?.cue ??
          (rush
            ? 'When I have time, can I pause to check my move?'
            : c.unknown
              ? 'Review unclassified mistakes before choosing a pattern.'
              : 'No recurring pattern yet. Finish reviewing games or practice your mistakes.')}
      </strong>
      {f && (
        <p>
          {f.code} · <Value c={f.examples} open={open} name="Leading pattern" />{' '}
          {t && (
            <>
              {' '}
              · {t.message} {t.unfamiliar && 'Try this thought process in unfamiliar positions.'}{' '}
              <Value open={open} c={f.comparison.old.accuracy} name="Prior practice" /> →{' '}
              <Value open={open} c={f.comparison.current.accuracy} name="Current practice" /> ·{' '}
              <Value open={open} c={f.comparison.old.rate} name="Prior logs" /> →{' '}
              <Value open={open} c={f.comparison.current.rate} name="Current logs" /> per 10 games
            </>
          )}
        </p>
      )}
      {rush && (
        <p>
          Errors on <Value c={rush[0]} open={open} name="Rushed" /> rushed vs{' '}
          <Value c={rush[1]} open={open} name="Unrushed" /> unrushed decisions. This association cannot
          establish cause.
        </p>
      )}
      <details>
        <summary>How I chose this focus</summary>
        <p>
          After 10 full reviews, a pair must appear in at least three games. Rank by games, then examples,
          then code. Try thinking errors alone next. A rushing signal needs 20 decisions on each side, at
          least three rushed errors and a gap of at least five percentage points.
        </p>
      </details>
    </section>
  )
}
type Extra = Props & { update: (s: Partial<Settings>) => void; request: LibraryRequest; changed: () => void }
function delta(n: number | null, threshold: number) {
  if (n === null) return '—'
  const abs = Math.abs(n)
  if (abs > 0 && abs < 0.01) return n < 0 ? '−<0.01' : '+<0.01'
  if (abs < threshold && threshold - abs < 0.005 && threshold - abs > 1e-10)
    return (n < 0 ? '−<' : '+<') + threshold
  return (n > 0 ? '+' : '') + fmt(n, 2)
}
export function Insights({ d, open, update, request, changed }: Extra) {
  const [thinking, group] = useState(false),
    [page, go] = useState(0)
  const { play: p, training: t } = d.insights,
    s = d.settings
  if (p)
    return (
      <section className="box transfer">
        <div className="row spread">
          <h2>Practice vs. Play</h2>
          <div className="group">
            <button aria-pressed={!thinking} onClick={() => group(false)}>
              Mistake types
            </button>
            <button aria-pressed={thinking} onClick={() => group(true)}>
              Thinking errors
            </button>
          </div>
        </div>
        {!p.comparable ? (
          <div>
            Choose two non-overlapping calendar periods.{' '}
            <button className="btn" onClick={() => update({ period: '30', compare: 'previous' })}>
              Compare last 30 days
            </button>
          </div>
        ) : (
          <>
            <p>
              Prior {d.range.prior} → current {d.range.label} · {d.zone}
            </p>
            <div className="row cohort">
              {[p.old, p.current].map((a, i) => (
                <span key={i}>
                  {i ? 'Current' : 'Prior'} · <Value name="Fully reviewed games" c={a.coverage} open={open} />{' '}
                  reviewed · <Value name="Scored encounters" c={a.practice} open={open} /> attempts ·{' '}
                  {a.positions} positions · {a.unknownPractice}/{a.unknown} incomplete labels (practice/play)
                </span>
              ))}
            </div>
            <div className="scroll" tabIndex={0}>
              <table>
                <thead>
                  <tr>
                    <th>Category</th>
                    <th>Unaided accuracy</th>
                    <th>Logged per 10 games</th>
                    <th>Reading</th>
                  </tr>
                </thead>
                <tbody>
                  {(thinking ? p.thinking : p.types).map((l) => (
                    <tr key={l.name}>
                      <th>{l.name}</th>
                      <td>
                        <Value open={open} name={l.name + ' prior practice'} c={l.old.accuracy} /> →{' '}
                        <Value open={open} name={l.name + ' current practice'} c={l.current.accuracy} />{' '}
                        <b>
                          {delta(l.accuracy, 5)}
                          {l.accuracy !== null ? ' pp' : ''}
                        </b>
                        <small>
                          {l.old.good}/{l.old.accuracy.n} → {l.current.good}/{l.current.accuracy.n} ·{' '}
                          {l.old.n} → {l.current.n} positions
                        </small>
                      </td>
                      <td>
                        <Value open={open} name={l.name + ' prior logs'} c={l.old.rate} /> →{' '}
                        <Value open={open} name={l.name + ' current logs'} c={l.current.rate} />{' '}
                        <b>{delta(l.rate, 1)}</b>
                        <small>
                          {l.old.rate.n}/{l.old.games} → {l.current.rate.n}/{l.current.games} games
                        </small>
                      </td>
                      <td>
                        {l.trend?.message ?? (
                          <details>
                            <summary>Limited data</summary>
                            {l.limited}
                          </details>
                        )}
                        {l.current.rate.key && (
                          <button
                            className="link"
                            onClick={() => open(l.current.rate.key!, l.name + ' · logged positions')}
                          >
                            Practice positions
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              Practice uses source color and opening regardless of game date. Practice uses recorded labels.
              Play uses current logs in fully reviewed human games, including zero-log games.{' '}
              {p.edited && 'Labels changed. '}
              {p.warnings} Check for shifts in coverage, time controls and opponent pools.
            </p>
            <details>
              <summary>Reading the changes and engine context</summary>
              <p>
                Each period needs 10 reviewed games, 10 scored encounters and 5 positions. Changes below 5
                percentage points or 1 mistake per 10 games count as steady. Difficulty and repeated exposure
                can affect results. These thresholds describe patterns without proving an effect.
              </p>
              <p>
                Overall blunders per 100 moves · comparable analysis coverage ·{' '}
                <Value name="Prior engine moves" c={p.old.engine} open={open} /> →{' '}
                <Value name="Current engine moves" c={p.current.engine} open={open} />
              </p>
            </details>
          </>
        )}
      </section>
    )
  if (!t) return null
  const pages = Math.ceil(t.stubborn.length / 10),
    index = Math.min(page, Math.max(0, pages - 1))
  return (
    <>
      <section className="box retention">
        <div className="row spread">
          <h2>Retention</h2>
          <label>
            Break down by{' '}
            <select value={s.breakdown ?? 'All'} onChange={(e) => update({ breakdown: e.target.value })}>
              {(showDailyReviews
                ? ['All', 'Mode', 'Previous outcome', 'Prior mastery']
                : ['All', 'Previous outcome']
              ).map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
        </div>
        <p>
          Local days since the last attempt, hint or reveal in any mode. First encounters are separate. Harder
          positions may return more often.
        </p>
        <div className="scroll" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>Actual gap</th>
                <th>Scored</th>
                <th>Positions</th>
                <th>Unaided</th>
                <th>Accuracy</th>
                {d.range.prior && <th>Prior · solved / scored · positions</th>}
              </tr>
            </thead>
            <tbody>
              {t.retention.map(({ label, now: a, prior: b }) => (
                <tr key={label}>
                  <th>{label}</th>
                  <td>{a.accuracy.n}</td>
                  <td>{a.positions}</td>
                  <td>{a.good}</td>
                  <td>
                    <span className="gapBar">
                      <i style={{ width: (a.accuracy.value ?? 0) + '%' }} />
                    </span>
                    <Value open={open} name={label + ' returns'} c={a.accuracy} />
                    {!!a.accuracy.n && a.accuracy.n < 10 && ' *'}
                  </td>
                  {d.range.prior && (
                    <td>
                      <Value open={open} name={label + ' prior'} c={b.accuracy} /> · {b.good}/{b.accuracy.n} ·{' '}
                      {b.positions}
                      {!!b.accuracy.n && b.accuracy.n < 10 && ' *'}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          * Fewer than 10 encounters. Unknown indicates missing history or an unavailable pre-review snapshot.
        </p>
      </section>
      <section className="box stubborn">
        <div className="row spread">
          <h2>Stubborn Positions · {t.stubborn.length}</h2>
          {t.selection.key && (
            <button className="btn" onClick={() => open(t.selection.key!, 'Stubborn positions')}>
              Practice selection
            </button>
          )}
        </div>
        <form
          className="row"
          key={JSON.stringify(s)}
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            go(0)
            update({
              minAttempts: Number(f.get('min')),
              ceiling: Number(f.get('max')),
              showRetired: f.has('retired'),
              recentOnly: f.get('period') === 'recent',
            })
          }}
        >
          <select aria-label="Stubborn scope" name="period" defaultValue={s.recentOnly ? 'recent' : 'all'}>
            <option value="all">Lifetime</option>
            <option value="recent">Selected period</option>
          </select>
          <label>
            At least{' '}
            <input type="number" required min={1} max={100000} name="min" defaultValue={s.minAttempts ?? 5} />{' '}
            scored
          </label>
          <label>
            Below <input type="number" required min={1} max={100} name="max" defaultValue={s.ceiling ?? 50} />
            % unaided
          </label>
          <label>
            <input name="retired" type="checkbox" defaultChecked={s.showRetired} /> Include retired
          </label>
          <button className="btn">Apply thresholds</button>
        </form>
        <p>
          {s.recentOnly ? d.range.label : 'Lifetime'} · A miss and reveal count once. A correct move with
          hints alone is assisted, without a wrong move. Select accuracy for history.
        </p>
        {t.stubborn.slice(index * 10, index * 10 + 10).map((p) => (
          <article key={p.id}>
            <div className="row spread">
              <strong>{p.name}</strong>
              <button className="btn" onClick={() => open(p.game.key!, p.name)}>
                Game & practice
              </button>
            </div>
            <div className="row">
              <Value open={open} name={p.name + ' history'} c={p.history} /> {p.good}/{p.n} unaided ·{' '}
              {p.wrong} wrong or revealed · Last {p.last}
              {showDailyReviews && ' · Due ' + p.due} · {p.labels}
            </div>
            <CoachFlag notes id={p.id} request={request} changed={changed} />
          </article>
        ))}
        {pages > 1 && (
          <div className="row">
            <button className="btn" disabled={!index} onClick={() => go(index - 1)}>
              Previous positions
            </button>
            {index + 1} / {pages}
            <button className="btn" disabled={index + 1 >= pages} onClick={() => go(index + 1)}>
              Next positions
            </button>
          </div>
        )}
      </section>
    </>
  )
}
