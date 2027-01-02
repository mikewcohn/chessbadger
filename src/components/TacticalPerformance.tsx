import { useEffect, useRef, useState } from 'react'
import PgnViewer from './PgnViewer'
import { errorMessage, type LibraryRequest } from '../lib/mistakeClient'
import {
  metricKeys, periodLimits, rate, rollingGames, scoreTacticalGame, tacticalMetrics, tacticalPeriods, tacticalReport,
  type ScoredGame, type TacticalDecisions, type TacticalInventory, type TacticalMetric, type TacticalRecord,
  type TacticalReport, type TacticalSettings,
} from '../lib/tacticalPerformance'

const requestBase = { action: 'performance', dashboard: 'playing' }
const initial: TacticalSettings = { unit: 'games', count: 20, rapid: true, compare: false }
const defaultCounts = { games: 20, days: 30, moves: 500 }
const detailPageSize = 20
const formatRate = (value: number | null) => value === null ? '—' : value.toFixed(2)
const periodText = (s: TacticalSettings) => s.count + ' ' + (s.count === 1 ? s.unit.slice(0, -1) : s.unit)
const moveLabel = (r: TacticalRecord) => Math.ceil(r.ply / 2) + (r.ply % 2 ? '. ' : '… ') + r.move

function RollingTrend({ points, metric, setMetric }: {
  points: TacticalReport['trend']
  metric: TacticalMetric
  setMetric: (metric: TacticalMetric) => void
}) {
  const values = points.map(point => ({ ...point, value: rate(point.totals[metric], point.moves) ?? 0 }))
  const max = Math.max(1, ...values.map(point => point.value))
  const x = (index: number) => 43 + 421 * index / Math.max(1, values.length - 1)
  const y = (value: number) => 110 - (96 * value) / max
  const latest = values.at(-1)
  return (
    <div className="tacticalTrend">
      <div className="row spread">
        <h3>Rolling {rollingGames}-game rate</h3>
        <label>
          Trend metric{' '}
          <select value={metric} onChange={(event) => setMetric(event.target.value as TacticalMetric)}>
            {metricKeys.map(key => <option key={key} value={key}>{tacticalMetrics[key]}</option>)}
          </select>
        </label>
      </div>
      {latest ? (
        <>
          <p>{formatRate(latest.value)} per 100 moves through {latest.game.date}</p>
          <div className="tacticalPlot">
            <svg viewBox="0 0 480 130" role="img" aria-label={tacticalMetrics[metric] + ' rolling rate per 100 moves'}>
              {[0, max / 2, max].map(value => (
                <g key={value}>
                  <text x="36" y={y(value) + 5} textAnchor="end" className="tacticalAxis">{formatRate(value)}</text>
                  <line x1="43" x2="464" y1={y(value)} y2={y(value)} className="tacticalGrid" />
                </g>
              ))}
              <polyline className="tacticalLine" points={values.map((p, i) => x(i) + ',' + y(p.value)).join(' ')} />
              <circle className="tacticalPoint" cx={x(values.length - 1)} cy={y(latest.value)} r="4" />
            </svg>
            <div className="row spread fine"><span>{values[0].game.date}</span><span>{latest.game.date}</span></div>
          </div>
          <details>
            <summary>Rolling trend values</summary>
            <div className="tacticalTrendValues">
              <table>
                <thead><tr><th scope="col">Game ending the window</th><th scope="col">Events / moves</th><th scope="col">Per 100 moves</th></tr></thead>
                <tbody>{values.map(point => (
                  <tr key={point.game.id}>
                    <th scope="row">{point.game.date} vs {point.game.opponent}</th>
                    <td>{point.totals[metric]} / {point.moves}</td>
                    <td>{formatRate(point.value)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </details>
        </>
      ) : <p>The trend needs {rollingGames} analyzed games in this game pool.</p>}
      <p>Each point uses all analyzed moves from the {rollingGames} games ending there, including earlier games when needed.</p>
    </div>
  )
}

type Selected = { metric: TacticalMetric; label: string; records: TacticalRecord[] }
type Pgn = { pgn: string; side: string }
function TacticalDetails({ selection, close, request }: { selection: Selected; close: () => void; request: LibraryRequest }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [page, setPage] = useState(0)
  const [record, setRecord] = useState<TacticalRecord>()
  const [pgn, setPgn] = useState<Pgn>()
  const [error, setError] = useState('')
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  useEffect(() => {
    if (!record) return
    const controller = new AbortController()
    setError('')
    setPgn(undefined)
    void request<Pgn>({ ...requestBase, op: 'game', id: record.game.id }, controller.signal)
      .then(result => { if (!controller.signal.aborted) setPgn(result) })
      .catch(reason => { if (!controller.signal.aborted) setError(errorMessage(reason)) })
    return () => controller.abort()
  }, [record, request])
  const start = page * detailPageSize
  return (
    <dialog ref={dialog} aria-label={tacticalMetrics[selection.metric]} onCancel={(event) => {
      event.preventDefault()
      close()
    }}>
      <div className="row spread">
        <h2>{tacticalMetrics[selection.metric]} · {selection.label}</h2>
        <button className="btn" onClick={close}>Close</button>
      </div>
      {record ? (
        <>
          <button className="btn" onClick={() => { setRecord(undefined); setPgn(undefined) }}>Back to positions</button>
          <p>{record.game.date} vs {record.game.opponent} · {moveLabel(record)}</p>
          {error ? <p role="alert">{error}</p> : pgn ? (
            <PgnViewer pgn={pgn.pgn} initialPly={record.ply - 1} initialOrientation={pgn.side === 'b' ? 'black' : 'white'} />
          ) : <p role="status">Loading board…</p>}
        </>
      ) : (
        <>
          <p>{selection.records.length ? selection.records.length + ' matching positions' : 'No matching positions in this period.'}</p>
          {selection.records.slice(start, start + detailPageSize).map(entry => (
            <article key={entry.game.id + '/' + entry.ply}>
              <div className="row spread">
                <strong>{moveLabel(entry)} · {entry.game.opponent}</strong>
                <button className="btn" onClick={() => setRecord(entry)}>View position</button>
              </div>
              <p>{entry.game.date} · Engine choice {entry.better}
                {entry.loss !== null && <> · {entry.loss} cp drop</>}
              </p>
              {entry.line && <p>{selection.metric === 'hung' ? 'Punishing line' : 'Winning line'} · {entry.line}</p>}
              {entry.punished !== undefined && (
                <p>{entry.punished ? 'Opponent took the piece in the game' : 'The game did not follow this material loss'}</p>
              )}
            </article>
          ))}
          {selection.records.length > detailPageSize && (
            <div className="row">
              <button className="btn" disabled={!page} onClick={() => setPage(page - 1)}>Previous positions</button>
              <span>{start + 1}–{Math.min(selection.records.length, start + detailPageSize)}</span>
              <button className="btn" disabled={start + detailPageSize >= selection.records.length} onClick={() => setPage(page + 1)}>Next positions</button>
            </div>
          )}
        </>
      )}
    </dialog>
  )
}

export default function TacticalPerformance({ request, version }: { request: LibraryRequest; version: number }) {
  const [settings, apply] = useState(initial)
  const [draft, setDraft] = useState(initial)
  const [count, setCount] = useState(String(initial.count))
  const [trendMetric, setTrendMetric] = useState<TacticalMetric>('drop')
  const [inventory, setInventory] = useState<{ data: TacticalInventory; version: number }>()
  const [report, setReport] = useState<TacticalReport>()
  const [selection, select] = useState<Selected>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const cache = useRef(new Map<string, ScoredGame>())

  useEffect(() => {
    const controller = new AbortController()
    cache.current.clear()
    setError('')
    void request<TacticalInventory>({ ...requestBase, op: 'tacticsGames' }, controller.signal)
      .then(data => { if (!controller.signal.aborted) setInventory({ data, version }) })
      .catch(reason => { if (!controller.signal.aborted) setError(errorMessage(reason)) })
    return () => controller.abort()
  }, [version, request, retry])

  useEffect(() => {
    if (!inventory || inventory.version !== version) return
    const controller = new AbortController()
    const { data } = inventory
    const periods = tacticalPeriods(data, settings)
    const games = cache.current
    setReport(undefined)
    setError('')
    async function load() {
      const missing = periods.needed.filter(id => !games.has(id))
      for (let offset = 0; offset < missing.length; offset += 36) {
        const batches = [0, 12, 24].map(start => missing.slice(offset + start, offset + start + 12))
        const results = await Promise.all(batches.filter(ids => ids.length).map(ids =>
          request<TacticalDecisions[]>({ ...requestBase, op: 'tacticsMoves', ids }, controller.signal)))
        if (controller.signal.aborted) return
        for (const row of results.flat()) games.set(row.id, scoreTacticalGame(row))
      }
      const expected = new Map(data.games.map(game => [game.id, game.moves]))
      if (!periods.needed.every(id => games.get(id)?.plies.length === expected.get(id))) {
        throw Error('Game analysis changed. Refresh the rates to try again.')
      }
      setReport(tacticalReport(periods, games))
    }
    void load().catch(reason => { if (!controller.signal.aborted) setError(errorMessage(reason)) })
    return () => controller.abort()
  }, [inventory, version, settings, request])

  const renderCount = (metric: TacticalMetric, group: 'current' | 'prior') => {
    if (!report) return null
    const totals = report[group]
    const records = totals.records[metric]
    const label = group === 'current' ? 'Selected period' : 'Prior period'
    return (
      <>
        <strong>{formatRate(rate(records.length, totals.moves))}</strong>{' '}
        <button className="link" aria-label={label + ' ' + tacticalMetrics[metric] + ', ' + records.length + ' positions'}
          onClick={() => select({ metric, label, records: [...records].reverse() })}>
          {records.length} {records.length === 1 ? 'position' : 'positions'}
        </button>
      </>
    )
  }

  return (
    <section className="box tacticalPerformance" aria-labelledby="tactical-performance-title">
      <h2 id="tactical-performance-title">Engine mistake rates</h2>
      <form className="row tacticalFilters" onSubmit={(event) => {
        event.preventDefault()
        apply({ ...draft, count: Number(count) })
      }}>
        <label>Last <input aria-label="Period length" type="number" value={count} min={1} max={periodLimits[draft.unit]} required
          onChange={event => setCount(event.target.value)} /></label>
        <select aria-label="Period unit" value={draft.unit} onChange={event => {
          const unit = event.target.value as TacticalSettings['unit']
          setDraft({ ...draft, unit })
          setCount(String(defaultCounts[unit]))
        }}>
          <option value="games">Games</option><option value="moves">Analyzed moves</option><option value="days">Days</option>
        </select>
        <select aria-label="Game speed" value={draft.rapid ? 'rapid' : 'all'}
          onChange={event => setDraft({ ...draft, rapid: event.target.value === 'rapid' })}>
          <option value="rapid">Rapid</option><option value="all">All speeds</option>
        </select>
        <label><input type="checkbox" checked={draft.compare}
          onChange={event => setDraft({ ...draft, compare: event.target.checked })} /> Compare with prior period</label>
        <button className="btn" type="submit">Apply</button>
      </form>
      {error ? <p role="alert">{error} <button className="link" onClick={() => setRetry(value => value + 1)}>Refresh rates</button></p>
        : !report ? <p role="status">Loading engine rates…</p> : (
          <>
            <p>Last {periodText(settings)} · {settings.rapid ? 'Rapid' : 'All speeds'} · {report.current.moves} analyzed moves in {report.current.games} games
              {settings.compare && <> · Prior {periodText(settings)} · {report.prior.moves} analyzed moves in {report.prior.games} games</>}
            </p>
            <table>
              <caption>Rates per 100 analyzed moves</caption>
              <thead><tr><th scope="col">Metric</th><th scope="col">Selected period</th>
                {settings.compare && <th scope="col">Prior period</th>}
              </tr></thead>
              <tbody>{metricKeys.map(metric => (
                <tr key={metric}>
                  <th scope="row">{tacticalMetrics[metric]}</th><td>{renderCount(metric, 'current')}</td>
                  {settings.compare && <td>{renderCount(metric, 'prior')}</td>}
                </tr>
              ))}</tbody>
            </table>
            <RollingTrend points={report.trend} metric={trendMetric} setMetric={setTrendMetric} />
            <details>
              <summary>How the engine counts these moves</summary>
              <p>Centipawn drops compare the actual move against Stockfish’s best move when both have centipawn scores. This includes already decisive positions.</p>
              <p>Piece metrics look for a net material swing involving a knight, bishop, rook or queen within three moves, allowing an immediate recapture. A piece can be hung even if the opponent misses it. A missed chance means the better line wins material and the played line does not.</p>
              <p>Dated, analyzed games contribute to these rates. The move period counts only your analyzed moves and can split a game between periods.</p>
            </details>
          </>
        )}
      {selection && <TacticalDetails selection={selection} close={() => select(undefined)} request={request} />}
    </section>
  )
}
