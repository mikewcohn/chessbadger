import { shortDate, mondayColumn } from '../lib/reportDates'
import { useState, useEffect, useRef, useId } from 'react'
import {
  fmt,
  trends,
  type Cell,
  type Report,
  type Settings,
  type Section,
  type Line,
} from '../lib/performance'
export type Open = (key: number, title: string) => void
export function Value({ c, name, open }: { c: Cell; name: string; open: Open }) {
  return c.key ? (
    <button
      type="button"
      className="pv"
      aria-label={name + ' · ' + c.text}
      onClick={() => open(c.key!, name)}
    >
      {c.text}
    </button>
  ) : (
    <span>{c.text}</span>
  )
}
export function Trend({
  data: d,
  training,
  open,
  update,
  compact = false,
}: {
  compact?: boolean
  data: Report
  training: boolean
  open: Open
  update: (s: Partial<Settings>) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, set] = useState(950)
  const id = useId()
  useEffect(() => {
    const o = new ResizeObserver(([e]) => set(Math.max(220, Math.floor(e.contentRect.width))))
    o.observe(ref.current!)
    return () => o.disconnect()
  }, [])
  const s = d.settings,
    all = d.series.flat().flatMap((p) => (p.cell.value == null ? [] : [p.cell.value]))
  const rating = s.metric === trends[7],
    percent = training || s.metric === trends[3]
  const low = rating && all.length ? Math.floor((Math.min(...all) - 10) / 20) * 20 : 0
  const top = percent ? 100 : Math.max(low + 1, ...all)
  const unit = Math.pow(10, Math.floor(Math.log10((top - low) / 4)))
  const step = percent ? 25 : Math.ceil((top - low) / (4 * unit)) * unit
  const left = rating ? 50 : 40,
    span = width - left - 16,
    h = 190
  const y = (v: number) => h + 18 - ((v - low) / (4 * step)) * h
  const x = (i: number, n: number) => left + (n === 1 ? 0.5 : i / (n - 1)) * span
  const color = ['var(--line)', 'var(--sea)']
  const current = d.series[0],
    ticks = current.length ? current : (d.series[1] ?? [])
  const count = Math.min(ticks.length, Math.max(1, Math.floor(span / 145)))
  const label = (date: string) => shortDate(date.slice(0, s.by === 'month' ? 7 : 10), d.today.day)
  const pointName = (value: string) => label(value) + value.slice(10)
  return (
    <section className={compact ? 'trend compact' : 'box trend'}>
      <div className="row spread">
        {compact ? (
          <h3>{training ? 'First-try accuracy' : 'Rating'} over time</h3>
        ) : training ? (
          <h2>Unaided first-try accuracy</h2>
        ) : (
          <select
            className="metric"
            aria-label="Trend measure"
            value={s.metric}
            onChange={(e) => update({ metric: e.target.value })}
          >
            {trends.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        )}
        {!compact && (
          <div className="group">
            {(training ? ['day', 'week', 'month'] : ['game', 'week', 'month', 'rolling']).map((k) => (
              <button key={k} type="button" aria-pressed={s.by === k} onClick={() => update({ by: k })}>
                {k === 'rolling' ? 'Rolling 20' : k[0].toUpperCase() + k.slice(1)}
              </button>
            ))}
          </div>
        )}
      </div>
      <div ref={ref}>
        {all.length ? (
          <svg
            width="100%"
            height="247"
            viewBox={`0 0 ${width} 247`}
            aria-label={s.metric + ' trend. Select a point or use the data table.'}
            role="group"
          >
            <defs>
              <linearGradient id={id} x2="0" y2="1">
                <stop stopColor="#ed942b" stopOpacity=".27" />
                <stop offset="100%" stopColor="#ed942b" stopOpacity=".035" />
              </linearGradient>
            </defs>
            {Array.from({ length: 5 }, (_, i) => {
              const v = low + step * i
              return (
                <g key={i}>
                  <line x1={left} x2={width - 16} y1={y(v)} y2={y(v)} stroke="var(--edge)" />
                  <text x={left - 9} y={y(v) + 4} textAnchor="end">
                    {fmt(v, 2)}
                    {percent ? '%' : ''}
                  </text>
                </g>
              )
            })}
            {Array.from({ length: count }, (_, i) => {
              const n =
                count === 1
                  ? Math.floor(ticks.length / 2)
                  : Math.round((i * (ticks.length - 1)) / (count - 1))
              return (
                <text
                  key={i}
                  x={count === 1 ? left + span / 2 : x(n, ticks.length)}
                  y="232"
                  textAnchor={count === 1 ? 'middle' : i === 0 ? 'start' : i === count - 1 ? 'end' : 'middle'}
                >
                  {label(ticks[n].label)}
                </text>
              )
            })}
            {d.series.map((a, j) => {
              const paths: string[][] = []
              a.forEach((p, i) => {
                if (p.cell.value == null) return
                if (!i || a[i - 1].cell.value == null) paths.push([])
                paths.at(-1)!.push(x(i, a.length) + ',' + y(p.cell.value))
              })
              return (
                <g key={j}>
                  {paths.map((path, k) => (
                    <g key={k}>
                      {!j && (
                        <polygon
                          points={
                            path.join(' ') +
                            ' ' +
                            path.at(-1)!.split(',')[0] +
                            ',208 ' +
                            path[0].split(',')[0] +
                            ',208'
                          }
                          fill={'url(#' + id + ')'}
                        />
                      )}
                      <polyline
                        points={path.join(' ')}
                        stroke={color[j]}
                        strokeWidth={j ? 2 : 3}
                        strokeDasharray={j ? '7 5' : undefined}
                        strokeLinejoin="round"
                        fill="none"
                      />
                    </g>
                  ))}
                </g>
              )
            })}
            {d.series.map((a, j) =>
              a.map(({ label: raw, cell: c }, i) => {
                const label = pointName(raw)
                const name = (j ? 'Prior · ' : '') + label + ' · ' + c.text
                return c.value != null && c.key ? (
                  <g
                    key={i}
                    className="point"
                    role="button"
                    tabIndex={0}
                    aria-label={name}
                    onClick={() => open(c.key!, name)}
                    onKeyDown={(e) => {
                      if (['Enter', ' '].includes(e.key)) {
                        e.preventDefault()
                        open(c.key!, name)
                      }
                    }}
                    transform={`translate(${x(i, a.length)},${y(c.value)})`}
                  >
                    <title>{name}</title>
                    <circle r="11" fill="transparent" />
                    <circle
                      r={a.length > 90 ? 2 : j ? 3 : 4.5}
                      stroke={color[j]}
                      strokeWidth="2.5"
                      fill="var(--paper)"
                    />
                  </g>
                ) : null
              }),
            )}
          </svg>
        ) : (
          <p className="empty">
            {rating
              ? 'Choose a single site and speed pool with dated PGN ratings.'
              : training
                ? 'No scored encounters in this period. Practice a position or expand the date range.'
                : 'No comparable values for this selection. Check coverage, dates and the data table.'}
          </p>
        )}
      </div>
      {!compact && (
        <div className="legend">
          <span>Current period</span>
          {d.range.prior && <span>Comparison</span>}
        </div>
      )}
      {s.by === 'rolling' && (
        <p>Complete 20-game windows. Fewer than 20 games show individual observations.</p>
      )}
      <details>
        <summary>Trend data and sample sizes</summary>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Period</th>
                <th>Observation</th>
                <th>Value</th>
                <th>Records</th>
              </tr>
            </thead>
            <tbody>
              {d.series.map((a, j) =>
                a.map((p, i) => (
                  <tr key={i}>
                    <td>{j ? 'Prior' : 'Current'}</td>
                    <td>{pointName(p.label)}</td>
                    <td>
                      <Value c={p.cell} name={pointName(p.label)} open={open} />
                    </td>
                    <td>{p.cell.n}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  )
}
function Table({ section: s, open }: { section: Section; open: Open }) {
  const [sort, set] = useState(-2),
    [dir, direction] = useState(1),
    [page, go] = useState(0)
  const ordered =
    sort === -2
      ? s.rows
      : s.rows
          .slice()
          .sort(
            (a, b) =>
              dir *
              (sort === -1
                ? a.label.localeCompare(b.label)
                : (a.cells[sort].value ?? -1) - (b.cells[sort].value ?? -1)),
          )
  const max = Math.max(1, ...s.rows.flatMap((r) => r.cells.map((c) => c.value ?? 0)))
  const heading = (name: string, i: number) =>
    s.style === 'sort' ? (
      <button
        onClick={() => {
          direction(sort === i ? -dir : i === -1 ? 1 : -1)
          set(i)
          go(0)
        }}
      >
        {name} {i === sort ? (dir > 0 ? '↑' : '↓') : '↕'}
      </button>
    ) : (
      name
    )
  const line = (r: Line, index: number) => (
    <tr key={index}>
      <th scope="row">{r.label}</th>
      {r.cells.map((c, i) => (
        <td
          key={i}
          style={
            s.style === 'clock' && i === 3 && c.value != null
              ? {
                  background:
                    'linear-gradient(to right,rgba(214,121,12,.32) ' +
                    c.value +
                    '%,transparent ' +
                    c.value +
                    '%)',
                }
              : s.style === 'heat' && c.value
                ? { background: 'rgba(212,125,31,' + (0.09 + 0.55 * Math.sqrt(c.value / max)) + ')' }
                : undefined
          }
        >
          <Value c={c} open={open} name={r.label + ' · ' + s.columns[i]} />
        </td>
      ))}
    </tr>
  )
  return (
    <>
      <div className="scroll" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th>{heading('Group', -1)}</th>
              {s.columns.map((c, i) => (
                <th key={i}>{heading(c, i)}</th>
              ))}
            </tr>
          </thead>
          <tbody>{ordered.slice(page * 25, page * 25 + 25).map(line)}</tbody>
        </table>
      </div>
      {ordered.length > 25 && (
        <div className="row">
          <button className="btn" disabled={!page} onClick={() => go(page - 1)}>
            Previous
          </button>
          Page {page + 1} of {Math.ceil(ordered.length / 25)}
          <button className="btn" disabled={(page + 1) * 25 >= ordered.length} onClick={() => go(page + 1)}>
            Next
          </button>
        </div>
      )}
    </>
  )
}
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
function ActivityCalendar({ rows, open, max }: { rows: Line[]; open: Open; max: number }) {
  const months = new Map<string, Line[]>()
  for (const row of rows) {
    const month = row.label.slice(0, 7)
    if (!months.has(month)) months.set(month, [])
    months.get(month)!.push(row)
  }
  return (
    <>
      {Array.from(months, ([month, days]) => (
        <section key={month} className="activityMonth" aria-label={shortDate(month)}>
          <h3>{shortDate(month)}</h3>
          <div className="calendar">
            {weekdays.map((day) => (
              <span key={day}>{day}</span>
            ))}
            {days.map(({ label, cells }) => {
              const col = mondayColumn(label)
              const title = weekdays[col - 1] + ' ' + shortDate(label)
              const [count, time] = cells
              const minutes = time.value == null ? '—' : time.text
              return (
                <button
                  key={label}
                  disabled={!count.key}
                  onClick={() => open(count.key!, title)}
                  aria-label={
                    title +
                    ' · ' +
                    count.text +
                    ' encounters · ' +
                    (time.value == null ? 'No timing' : minutes)
                  }
                  style={{
                    gridColumn: col,
                    background: 'rgba(15,155,133,' + (0.04 + (0.4 * (count.value ?? 0)) / max) + ')',
                  }}
                >
                  <time dateTime={label}>{Number(label.slice(8))}</time>
                  <b>{count.text}</b>
                  <small>{minutes}</small>
                </button>
              )
            })}
          </div>
        </section>
      ))}
    </>
  )
}
export function Panel({ section: s, open, today }: { section: Section; open: Open; today: string }) {
  const bars = ['bars', 'weekly'].includes(s.style),
    calendar = s.style === 'calendar'
  const max = Math.max(1, ...s.rows.map((r) => r.cells[0].value ?? 0))
  const body = (
    <>
      <p>
        {s.note}
        {s.style === 'bars' && s.columns.includes('Prior') ? ' Teal markers compare prior rates.' : ''}
      </p>
      {!s.rows.length ? (
        <p>No matching records.</p>
      ) : (
        <>
          {bars && (
            <div className="bars">
              {(s.style === 'weekly' ? s.rows.slice(-12) : s.rows).map((r, i) => {
                const c = r.cells[0],
                  prior = r.cells[3],
                  v = r.cells[2]
                return (
                  <button
                    key={i}
                    disabled={!c.key}
                    aria-label={r.label + ' · ' + c.text}
                    onClick={() => open(c.key!, r.label)}
                  >
                    <span>{r.label}</span>
                    <span className="track">
                      <i style={{ width: (100 * (c.value ?? 0)) / max + '%' }} />
                      {prior?.value != null && !!v?.value && (
                        <b
                          style={{
                            left:
                              Math.min(100, (((100 * (c.value ?? 0)) / max) * prior.value) / v.value) + '%',
                          }}
                        />
                      )}
                    </span>
                    <strong>{c.text}</strong>
                  </button>
                )
              })}
            </div>
          )}
          {calendar && <ActivityCalendar rows={s.rows} open={open} max={max} />}
          {bars || calendar ? (
            <details>
              <summary>View data table</summary>
              <Table
                section={
                  calendar
                    ? { ...s, rows: s.rows.map((r) => ({ ...r, label: shortDate(r.label, today) })) }
                    : s
                }
                open={open}
              />
            </details>
          ) : (
            <Table section={s} open={open} />
          )}
        </>
      )}
    </>
  )
  return s.style === 'fold' ? (
    <details className="box wide">
      <summary>{s.title}</summary>
      {body}
    </details>
  ) : (
    <section
      className={
        'box ' +
        (bars ||
        s.title.includes(' · ') ||
        s.title === 'Phases' ||
        s.title === 'Timing coverage' ||
        s.title === 'Time sources'
          ? ''
          : 'wide')
      }
    >
      <h2>{s.title}</h2>
      {body}
    </section>
  )
}
