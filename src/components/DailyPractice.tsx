import { reviewDate, shortDate } from '../lib/reportDates'
import { useEffect, useRef, useState } from 'react'
import { field, caption, panel, LibraryButton as Button } from './MistakeControls'
import LibraryRecovery from './LibraryRecovery'
import { errorMessage, type LibraryRequest, type PracticeView, type PracticeResult } from '../lib/mistakeClient'
import { modes } from '../lib/reviewSchedule'
import MistakePractice from './MistakePractice'
import type { Filters } from '../lib/mistakeLibrary'

export type Today = {
  zone: string
  daily: number
  day: string
  today: number
  overdue: number
  fresh: number
  upcoming: string
  active?: { id: string; number: number; total: number; revision: number }
  sets: { id: string; name: string; settings: string }[]
  backup: { generated: number; bytes: number; generation: number }
}
export function DailyPractice({
  onRecovery,
  data: d,
  request,
  handle,
  run,
  start,
  busy,
}: {
  onRecovery: (open: boolean) => void
  data: Today
  request: LibraryRequest
  handle: string
  run: (input: Record<string, unknown>) => void
  start: (mode: string, limit: number | null) => void
  busy: boolean
}) {
  const count = d.fresh + d.overdue + d.today
  const [custom, setCustom] = useState(![0, 5, 10, 20].includes(d.daily))
  const [limit, setLimit] = useState(String(d.daily))
  const [zone, setZone] = useState(d.zone)
  return (
    <section className={panel + ' space-y-3'}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl font-bold">Today's Practice · {count} available</h2>
        <span className="text-sm">
          {shortDate(d.day, d.day)} · {d.zone}
        </span>
      </div>
      {d.active && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 p-3">
          <Button primary disabled={busy} onClick={() => run({ action: 'practice', step: 'resume' })}>
            Resume practice
          </Button>
          Position {d.active.number} of {d.active.total}
        </div>
      )}
      <p>
        {d.overdue} overdue · {d.today} due today · {d.fresh} new
      </p>
      {!count && (
        <p>
          Nothing due. {d.upcoming ? 'Next review ' + reviewDate(d.upcoming, d.day) + '. ' : ''}Try Custom Practice or import a game.
        </p>
      )}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          start('daily', Number(limit) || null)
        }}
      >
        <label className={caption}>
          Daily count
          <select
            className={field}
            value={custom ? 'custom' : limit}
            onChange={(e) => {
              setCustom(e.target.value === 'custom')
              setLimit(e.target.value === 'custom' ? '' : e.target.value)
            }}
          >
            {[5, 10, 20, 0].map((n) => (
              <option key={n} value={n}>
                {n || 'All'}
              </option>
            ))}
            <option value="custom">Custom</option>
          </select>
        </label>
        {custom && (
          <input
            className={field + ' max-w-28'}
            type="number"
            required
            min={1}
            max={1000000}
            aria-label="Custom daily count"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
          />
        )}
        <Button primary type="submit" disabled={!count || busy}>
          Start Today's Practice
        </Button>
        <Button onClick={() => document.getElementById('custom-practice')?.scrollIntoView()}>
          Custom Practice
        </Button>
      </form>
      <details>
        <summary className="cursor-pointer text-sm font-bold">Change time zone</summary>
        <div className="flex flex-wrap items-end gap-2 pt-2">
          <label className={caption}>
            IANA time zone
            <input list="zones" className={field} value={zone} onChange={(e) => setZone(e.target.value)} />
          </label>
          <datalist id="zones">
            {['UTC', ...Intl.supportedValuesOf('timeZone')].map((z) => (
              <option key={z}>{z}</option>
            ))}
          </datalist>
          <Button disabled={busy} onClick={() => run({ action: 'tools', op: 'zone', value: zone })}>
            Save time zone
          </Button>
        </div>
      </details>
      <LibraryRecovery onRecovery={onRecovery} request={request} handle={handle} last={d.backup} />
    </section>
  )
}

type Settings = { filters: Filters; limit: number | null; review: boolean }
export function Sets({
  data,
  settings,
  load,
  run,
}: {
  data: Today
  settings: Settings
  load: (s: Settings) => void
  run: (input: Record<string, unknown>) => void
}) {
  const [id, select] = useState('')
  const [name, rename] = useState('')
  const current = data.sets.find((s) => s.id === id)
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className={caption}>
        Saved practice sets
        <select
          className={field + ' max-w-64'}
          value={id}
          onChange={(e) => {
            const set = data.sets.find((s) => s.id === e.target.value)
            select(set?.id ?? '')
            rename(set?.name ?? '')
            if (set) load(JSON.parse(set.settings))
          }}
        >
          <option value="">Choose a set</option>
          {data.sets.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <label className={caption}>
        Set name
        <input maxLength={80} className={field} value={name} onChange={(e) => rename(e.target.value)} />
      </label>
      <Button disabled={!name.trim()} onClick={() => run({ action: 'tools', op: 'set', name, value: settings })}>
        Save new set
      </Button>
      {current && (
        <>
          <Button onClick={() => run({ action: 'tools', op: 'set', id, name, value: settings })}>
            Update set
          </Button>
          <Button
            onClick={() => run({ action: 'tools', op: 'set', id, name, value: JSON.parse(current.settings) })}
          >
            Rename
          </Button>
          <Button
            onClick={() => {
              run({ action: 'tools', op: 'removeSet', id })
              select('')
              rename('')
            }}
          >
            Delete set
          </Button>
        </>
      )}
    </div>
  )
}

export function TimedPractice({
  day,
  view,
  request,
  apply,
  close,
}: {
  day: string
  view: PracticeView
  request: LibraryRequest
  apply: (v: PracticeResult) => void
  close: () => void
}) {
  const [paused, pause] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [retired, retire] = useState(false)
  const pending = useRef(false)
  const last = useRef(performance.now())
  const activity = useRef(performance.now())
  const retry = useRef<() => void>(() => {})
  const save = async (input: Record<string, unknown>) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      if (input.action === 'tools') {
        await request(input)
        retire(true)
      } else apply(await request<PracticeResult>(input))
    } catch (e) {
      setError(errorMessage(e))
      retry.current = () => void save(input)
    } finally {
      pending.current = false
      last.current = performance.now()
      setBusy(false)
    }
  }
  const step = (step: string, uci?: string) =>
    void save({
      action: 'practice',
      step,
      uci,
      session: view.session,
      revision: view.revision,
      number: view.number,
      elapsed: view.outcome
        ? 0
        : Math.max(0, Math.round(Math.min(performance.now(), activity.current + 300000) - last.current)),
    })
  const hold = () => {
    pause(true)
    step('tick')
  }
  const tick = useRef(() => {})
  tick.current = () => {
    if (paused || view.outcome || error) return
    if (document.hidden || performance.now() - activity.current >= 300000) hold()
    else if (performance.now() - last.current >= 15000) step('tick')
  }
  useEffect(() => {
    const update = () => {
      if (performance.now() - activity.current >= 300000) tick.current()
      activity.current = performance.now()
    }
    const visibility = () => tick.current()
    const interval = setInterval(visibility, 1000)
    document.addEventListener('visibilitychange', visibility)
    document.addEventListener('pointerdown', update)
    document.addEventListener('keydown', update)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', visibility)
      document.removeEventListener('pointerdown', update)
      document.removeEventListener('keydown', update)
    }
  }, [])
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 font-bold">
        {modes[view.mode]}
        {!view.outcome && !paused && (
          <Button disabled={busy || !!error} onClick={hold}>
            Pause
          </Button>
        )}
        {paused && (
          <Button
            disabled={busy || !!error}
            onClick={() => {
              last.current = activity.current = performance.now()
              pause(false)
            }}
          >
            Continue practice
          </Button>
        )}
        {view.detail && (
          <>
            <span>{view.mode === 'custom' ? 'Schedule unchanged' : 'Next review ' + (view.detail.due ? reviewDate(view.detail.due, day) : 'now')}</span>
            {view.detail.retired || retired ? (
              <span>Retired</span>
            ) : (
              <Button
                disabled={busy}
                onClick={() =>
                  save({
                    action: 'tools',
                    op: 'retire',
                    id: view.detail!.id,
                    revision: view.detail!.scheduleRevision,
                  })
                }
              >
                Retire position
              </Button>
            )}
          </>
        )}
      </div>
      {error && (
        <div role="alert">
          {error} <Button onClick={() => retry.current()}>Retry save</Button>{' '}
          <Button onClick={close}>Back to library</Button>
        </div>
      )}
      {!paused && <MistakePractice request={request} view={view} busy={busy || !!error} step={step} />}
    </>
  )
}
