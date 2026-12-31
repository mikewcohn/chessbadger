import { useEffect, useState } from 'react'
import {
  categories,
  colors,
  mistakeTypes,
  pageSize,
  sources,
  type LogEntry,
  type LogPage,
  type Observation,
} from '../lib/mistakeLibrary'
import { errorMessage, type LibraryRequest } from '../lib/mistakeClient'
import { shortDate } from '../lib/reportDates'
import { LibraryButton as Button, caption, field, panel } from './MistakeControls'

const defaults = { search: '', source: '', thinking: '', type: '', color: '', from: '', to: '', since: false }
const options = (items: Record<string, string>) =>
  Object.entries(items).map(([key, text]) => (
    <option key={key} value={key}>
      {text}
    </option>
  ))
const heading = 'px-2 py-3 text-left text-xs font-bold text-stone-600'
const link =
  'cursor-pointer font-bold text-amber-900 underline decoration-amber-800/30 underline-offset-4 hover:decoration-amber-800'

export function ObservationEditor({
  initial,
  adding,
  cancel,
  save,
  remove,
}: {
  initial: Observation
  adding: boolean
  cancel: () => void
  save: (value: Observation) => Promise<void>
  remove?: () => Promise<void>
}) {
  const [value, set] = useState<Observation>(() => {
    const { type, thinking, source, notes } = initial
    return { type, thinking, source, notes }
  })
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const run = async (action: () => Promise<void>) => {
    wait(true)
    try {
      await action()
    } catch (e) {
      fail(errorMessage(e))
      wait(false)
    }
  }
  return (
    <form
      className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-3"
      onSubmit={(e) => {
        e.preventDefault()
        void run(() => save(value))
      }}
    >
      <h3 className="font-bold">{adding ? 'Add an observation for this move' : 'Edit observation'}</h3>
      <div className="grid gap-3 md:grid-cols-3">
        <label className={caption}>
          Category
          <select
            autoFocus
            className={field}
            value={value.thinking}
            onChange={(e) => set({ ...value, thinking: e.target.value })}
          >
            <option value="">Unclassified</option>
            {options(categories)}
          </select>
        </label>
        <label className={caption}>
          Mistake type
          <select
            className={field}
            value={value.type}
            onChange={(e) => set({ ...value, type: e.target.value })}
          >
            <option value="">Unclassified</option>
            {options(mistakeTypes)}
          </select>
        </label>
        <label className={caption}>
          Source
          <select
            className={field}
            value={value.source}
            onChange={(e) => set({ ...value, source: e.target.value as Observation['source'] })}
          >
            {options(sources)}
          </select>
        </label>
      </div>
      <label className={caption}>
        Comment (optional)
        <textarea
          className={field}
          rows={2}
          maxLength={4000}
          value={value.notes}
          onChange={(e) => set({ ...value, notes: e.target.value })}
        />
      </label>
      {error && (
        <p role="alert" className="text-rose-800">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button primary type="submit" disabled={busy}>
          Save observation
        </Button>
        <Button onClick={cancel} disabled={busy}>
          Cancel
        </Button>
        {remove && (
          <Button
            disabled={busy}
            className="ml-auto text-rose-800"
            onClick={() => {
              if (window.confirm('Remove this observation and its comment? The practice position will stay.'))
                void run(remove)
            }}
          >
            Remove observation
          </Button>
        )}
      </div>
    </form>
  )
}

export default function MistakeLog({
  request,
  version,
  open,
  active,
  busy,
}: {
  request: LibraryRequest
  version: number
  open: (id: string) => void
  active: boolean
  busy: boolean
}) {
  const [filters, setFilters] = useState(defaults)
  const [page, setPage] = useState(1)
  const [data, setData] = useState<LogPage>()
  const [loading, load] = useState(true)
  const [error, fail] = useState('')
  const [revision, refresh] = useState(0)
  const [lesson, setLesson] = useState<string | null>(null)
  const [editing, edit] = useState<{ row: LogEntry; adding: boolean }>()
  const update = (patch: Partial<typeof defaults>) => {
    setFilters({ ...filters, ...patch })
    setPage(1)
  }
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    load(true)
    fail('')
    const timeout = setTimeout(() => {
      request<LogPage>({ action: 'log', ...filters, page }, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) setData(result)
        })
        .catch((e) => {
          if (!controller.signal.aborted) fail(errorMessage(e))
        })
        .finally(() => {
          if (!controller.signal.aborted) load(false)
        })
    }, 180)
    return () => {
      clearTimeout(timeout)
      controller.abort()
    }
  }, [request, filters, page, revision, active, version])

  const saveLesson = async () => {
    try {
      await request({ action: 'lesson', lesson })
      setLesson(null)
      update({ since: true, from: '', to: '' })
    } catch (e) {
      fail(errorMessage(e))
    }
  }
  const save = async (row: LogEntry, op: string, value?: Observation) => {
    await request({
      action: 'observation',
      id: row.id,
      revision: row.revision,
      observation: row.observation,
      op,
      value,
    })
    edit(undefined)
    refresh((n) => n + 1)
  }
  const filtered = Object.values(filters).some(Boolean)
  const locked = busy || loading || !!editing
  const counts = data?.counts
  const missing = counts && data ? data.total - counts.T1 - counts.T2 - counts.T3 : 0
  return (
    <section aria-label="Mistake log" className={panel + ' space-y-4'} hidden={!active}>
      <fieldset disabled={!!editing} className="flex min-w-0 flex-wrap items-end gap-3">
        <label className={caption + ' min-w-0 flex-1 basis-56'}>
          Search
          <input
            className={field + ' font-normal'}
            type="search"
            maxLength={100}
            placeholder="Opponent, comment or move"
            value={filters.search}
            onChange={(e) => update({ search: e.target.value })}
          />
        </label>
        <label className={caption}>
          Source
          <select
            className={field}
            value={filters.source}
            onChange={(e) => update({ source: e.target.value })}
          >
            <option value="">All sources</option>
            {options(sources)}
          </select>
        </label>
        <Button
          primary={filters.since}
          aria-pressed={filters.since}
          onClick={() => {
            if (!data?.lesson) setLesson('')
            else update({ since: !filters.since, from: '', to: '' })
          }}
        >
          Since last lesson
        </Button>
        <Button onClick={() => setLesson(data?.lesson ?? '')}>
          {data?.lesson ? 'Lesson · ' + shortDate(data.lesson) : 'Set lesson date'}
        </Button>
        {filtered && <Button onClick={() => update(defaults)}>Clear filters</Button>}
      </fieldset>
      {lesson !== null && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void saveLesson()
          }}
        >
          <label className={caption}>
            Last lesson date
            <input
              required
              type="date"
              max={data?.day}
              value={lesson}
              className={field}
              onChange={(e) => setLesson(e.target.value)}
            />
          </label>
          <Button primary type="submit">
            Save and show since lesson
          </Button>
          <Button onClick={() => setLesson(null)}>Cancel</Button>
        </form>
      )}
      <details>
        <summary className="cursor-pointer text-sm font-bold">
          Filters
          {filters.from || filters.to || filters.color || filters.type || filters.thinking ? ' applied' : ''}
        </summary>
        <fieldset disabled={!!editing} className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className={caption}>
            From
            <input
              className={field}
              type="date"
              value={filters.since ? (data?.lesson ?? '') : filters.from}
              onChange={(e) =>
                update({ since: false, from: e.target.value, to: filters.since ? data?.day ?? '' : filters.to })
              }
            />
          </label>
          <label className={caption}>
            Through
            <input
              className={field}
              type="date"
              value={filters.since ? (data?.day ?? '') : filters.to}
              onChange={(e) =>
                update({
                  since: false,
                  to: e.target.value,
                  from: filters.since ? data?.lesson ?? '' : filters.from,
                })
              }
            />
          </label>
          <label className={caption}>
            Category
            <select
              className={field}
              value={filters.thinking}
              onChange={(e) => update({ thinking: e.target.value })}
            >
              <option value="">All categories</option>
              {options(categories)}
              <option value="unknown">Unclassified</option>
            </select>
          </label>
          <label className={caption}>
            Mistake type
            <select className={field} value={filters.type} onChange={(e) => update({ type: e.target.value })}>
              <option value="">All types</option>
              {options(mistakeTypes)}
            </select>
          </label>
          <label className={caption}>
            My color
            <select
              className={field}
              value={filters.color}
              onChange={(e) => update({ color: e.target.value })}
            >
              <option value="">Either</option>
              {options(colors)}
            </select>
          </label>
        </fieldset>
      </details>
      {error && (
        <p role="alert" className="text-rose-800">
          {error}
        </p>
      )}
      {loading && !data && <p>Loading mistakes…</p>}
      {data && counts && !error && (
        <div aria-busy={loading} className={loading ? 'opacity-50' : ''}>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-live="polite">
            {Object.entries({ total: 'Total mistakes', ...categories }).map(([key, label]) => (
              <div
                key={key}
                className={
                  'flex flex-col-reverse rounded-xl px-3 py-3 sm:px-4 ' +
                  (key === 'total' ? 'bg-stone-900 text-white' : 'bg-stone-100 text-stone-800')
                }
              >
                <dt className="text-sm font-semibold">{label}</dt>
                <dd className="text-3xl font-black tabular-nums">
                  {key === 'total' ? data.total : counts[key as keyof typeof counts]}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-sm text-stone-600">
            {filters.since &&
              data.lesson &&
              shortDate(data.lesson) + ' through ' + shortDate(data.day) + ' · '}
            Each observation counts once. {missing > 0 && <strong>{missing} unclassified.</strong>}
          </p>
          {!data.total && (
            <p className="mt-6">
              {filtered
                ? 'No mistakes match these filters.'
                : 'Import a reviewed PGN to start your mistake log.'}
            </p>
          )}
          {data.total > 0 && (
            <table className="mt-4 block w-full table-fixed text-left text-sm lg:table">
              <thead className="hidden border-b border-stone-300 lg:table-header-group">
                <tr>
                  {['Opponent', 'My color', 'Date', 'Category', 'Move', 'Comment', ''].map((name, i) => (
                    <th
                      key={name}
                      className={heading}
                      style={{ width: ['15%', '8%', '14%', '19%', '9%', '23%', '12%'][i] }}
                    >
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              {data.entries.map((row) => {
                const selected = editing?.row.id === row.id && editing.row.observation === row.observation
                const category = categories[row.thinking as keyof typeof categories]
                const type = mistakeTypes[row.type as keyof typeof mistakeTypes]
                const show = () => open(row.id)
                return (
                  <tbody
                    key={row.id + ':' + row.observation}
                    className="block border-t border-stone-200 lg:table-row-group"
                  >
                    <tr className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-3 align-top wrap-anywhere hover:bg-amber-50/50 lg:table-row [&>td]:lg:px-2 [&>td]:lg:py-3">
                      <td>
                        <button className={link} disabled={locked} onClick={show}>
                          {row.opponent || 'Unknown opponent'}
                        </button>
                      </td>
                      <td>{colors[row.color]}</td>
                      <td className="text-stone-600">{row.date ? shortDate(row.date) : 'Undated'}</td>
                      <td className="order-2 w-full">
                        <strong>{category || 'Unclassified'}</strong>
                        {type && <span className="block text-xs text-stone-600">{type}</span>}
                        <span className="block text-xs text-stone-600">{sources[row.source]}</span>
                      </td>
                      <td>
                        <button className={link} disabled={locked} onClick={show}>
                          {row.moveNumber}
                          {row.color === 'b' ? '…' : '.'} {row.played}
                        </button>
                      </td>
                      <td className="order-3 w-full whitespace-pre-wrap">
                        {row.notes || <span className="text-stone-400">—</span>}
                      </td>
                      <td className="order-4">
                        <div className="flex flex-wrap gap-x-4 gap-y-2">
                          <button
                            className={link}
                            disabled={locked}
                            onClick={() => edit({ row, adding: false })}
                          >
                            Edit
                          </button>
                          <button
                            className={link + ' text-left'}
                            disabled={locked}
                            onClick={() => edit({ row, adding: true })}
                          >
                            + Observation
                          </button>
                        </div>
                      </td>
                    </tr>
                    {selected && (
                      <tr className="block lg:table-row">
                        <td colSpan={7} className="block py-2 lg:table-cell">
                          <ObservationEditor
                            adding={editing.adding}
                            initial={
                              editing.adding ? { type: '', thinking: '', source: 'self', notes: '' } : row
                            }
                            cancel={() => edit(undefined)}
                            save={(v) => save(row, editing.adding ? 'add' : 'edit', v)}
                            remove={
                              !editing.adding && row.observation > 0 ? () => save(row, 'remove') : undefined
                            }
                          />
                        </td>
                      </tr>
                    )}
                  </tbody>
                )
              })}
            </table>
          )}
          {data.total > pageSize && (
            <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
              <Button disabled={locked || data.page === 1} onClick={() => setPage(data.page - 1)}>
                Previous page
              </Button>
              Page {data.page} of {Math.ceil(data.total / pageSize)}
              <Button
                disabled={locked || data.page * pageSize >= data.total}
                onClick={() => setPage(data.page + 1)}
              >
                Next page
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
