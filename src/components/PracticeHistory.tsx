import { reviewDate, shortDate, localDateTime } from '../lib/reportDates'
import { useEffect, useState } from 'react'
import { errorMessage, type LibraryRequest } from '../lib/mistakeClient'
import type { Detail } from '../lib/mistakeLibrary'
import { showDailyReviews, mastery, modes, type Mode } from '../lib/reviewSchedule'
import { field, LibraryButton as Button } from './MistakeControls'
type Encounter = {
  id: string
  mode: Mode
  elapsed: number | null
  activity: number
  ended: number | null
  expires: number
  wrong: number
  hints: number
  outcome: string
  context: string
  schedule: string | null
}
type Stats = { total: number; last: number; scored: number; unaided: number; rows: Encounter[] }
type Action = { kind: string; at: number; data: string }
export const seconds = (ms: number | null) => (ms === null ? 'Time unknown' : (ms / 1000).toFixed(1) + ' s')
function Events({ request, row }: { request: LibraryRequest; row: Encounter }) {
  const [page, setPage] = useState(1)
  const [events, setEvents] = useState<Action[]>([])
  const [error, setError] = useState('')
  const context = JSON.parse(row.context)
  const audit = row.schedule && JSON.parse(row.schedule)
  useEffect(() => {
    const c = new AbortController()
    request<Action[]>({ action: 'tools', op: 'events', id: row.id, page }, c.signal)
      .then(setEvents)
      .catch((e) => {
        if (!c.signal.aborted) setError(errorMessage(e))
      })
    return () => c.abort()
  }, [row.id, page, request])
  return (
    <div className="space-y-2 p-2">
      <p>
        {context.type || 'Unclassified'} · {context.thinking || 'Unclassified'} · Saved answers{' '}
        {context.answers
          .filter((a: { points: number }) => a.points > 0)
          .map((a: { san: string }) => a.san)
          .join(', ')}
      </p>
      {showDailyReviews && audit && (
        <p>
          Rule {audit.after.rule} · {audit.before.due ? shortDate(audit.before.due) : 'New'} → {shortDate(audit.after.due)} (+{audit.after.days} days)
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <ol>
        {events.map((event, i) => {
          const v = JSON.parse(event.data)
          return (
            <li key={i}>
              {new Date(event.at).toLocaleTimeString()} ·{' '}
              {event.kind === 'move'
                ? v.san + ' (' + v.uci + ') ' + (v.alternative ? 'good alternative' : v.correct ? 'correct' : 'miss')
                : event.kind === 'hint'
                  ? 'Hint ' + v.stage
                  : event.kind}
            </li>
          )
        })}
      </ol>
      {page > 1 && <Button onClick={() => setPage(page - 1)}>Previous actions</Button>}
      {events.length === 50 && <Button onClick={() => setPage(page + 1)}>More actions</Button>}
    </div>
  )
}
export default function PracticeHistory({
  detail: d,
  request,
  day,
  changed,
}: {
  detail: Detail
  request: LibraryRequest
  day: string
  changed: () => void
}) {
  const [stats, setStats] = useState<Stats>()
  const [error, setError] = useState('')
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState('')
  const [date, setDate] = useState(d.due ?? day)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const c = new AbortController()
    request<Stats>({ action: 'tools', op: 'history', id: d.id, page }, c.signal)
      .then(setStats)
      .catch((e) => {
        if (!c.signal.aborted) setError(errorMessage(e))
      })
    return () => c.abort()
  }, [request, d.id, page])
  const change = async (op: string, value?: string) => {
    setBusy(true)
    try {
      await request({ action: 'tools', op, id: d.id, revision: d.scheduleRevision, value })
      changed()
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }
  return (
    <fieldset disabled={busy} className="space-y-2 text-sm">
      <h3 className="text-lg font-bold">
        {d.retired ? 'Retired · ' : ''}
        {showDailyReviews ? <>{mastery(d.rule, d.streak)} · Streak {d.streak} · Next review {d.due ? reviewDate(d.due, day) : 'now'}</> : 'Practice history'}
      </h3>
      <div className="flex flex-wrap items-end gap-2">
        <Button onClick={() => change(d.retired ? 'activate' : 'retire')}>
          {d.retired ? 'Reactivate position' : 'Retire position'}
        </Button>
        {showDailyReviews && !d.retired && (
          <>
            <Button onClick={() => change('date', day)}>Review today</Button>
            <label>
              Next review date
              <input type="date" value={date} className={field} onChange={(e) => setDate(e.target.value)} />
            </label>
            <Button onClick={() => change('date', date)}>Set date</Button>
          </>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {stats && (
        <>
          <p>
            Last practiced {stats.last ? localDateTime(stats.last) : 'never'} · {stats.total}{' '}
            encounters · {stats.scored ? Math.round((100 * stats.unaided) / stats.scored) + '%' : '—'} unaided
            first try ({stats.unaided}/{stats.scored})
          </p>
          <p>Accuracy includes completed encounters and abandoned encounters with a miss. Each counts once.</p>
          {stats.rows.map((r) => (
            <div key={r.id} className="border-t border-stone-200">
              <button
                type="button"
                className="w-full cursor-pointer py-2 text-left font-bold"
                aria-expanded={open === r.id}
                onClick={() => setOpen(open === r.id ? '' : r.id)}
              >
                {open === r.id ? '−' : '+'} {localDateTime(r.activity)} · {showDailyReviews && modes[r.mode] + ' · '}
                {r.outcome === 'solved' && r.wrong
                  ? 'Solved after miss'
                  : r.outcome || (r.ended || r.expires <= Date.now() ? 'Abandoned' : 'In progress')}{' '}
                · {r.wrong + Number(r.outcome === 'solved')} attempts · {r.hints} hints · {seconds(r.elapsed)}
              </button>
              {open === r.id && <Events row={r} request={request} />}
            </div>
          ))}
          {page > 1 && <Button onClick={() => setPage(page - 1)}>Newer history</Button>}
          {stats.total > page * 10 && <Button onClick={() => setPage(page + 1)}>Older history</Button>}
        </>
      )}
    </fieldset>
  )
}
