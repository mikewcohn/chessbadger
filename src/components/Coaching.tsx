import { shortDate, dateRange } from '../lib/reportDates'
import { useState, useRef, useEffect } from 'react'
import PgnViewer from './PgnViewer'
import { createPortal } from 'react-dom'
import { errorMessage, type LibraryRequest } from '../lib/mistakeClient'
import { columns, initialLayout, type Lesson, type Layout } from '../lib/coaching'
import '../styles/coaching.css'
const api = { action: 'performance', dashboard: 'playing' }
type Flag = {
  state: string
  question: string
  version: number
  notes: string
  revision: number
  type: string
  thinking: string
}
type Props = { request: LibraryRequest; changed?: () => void }
export function CoachFlag({ id, request, changed, notes = false }: Props & { id: string; notes?: boolean }) {
  const [f, set] = useState<Flag>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  async function run(input?: Record<string, unknown>) {
    wait(true)
    fail('')
    try {
      if (input) await request(input)
      set(await request<Flag>({ ...api, op: 'readFlag', id, notes }))
      if (input) changed?.()
    } catch (e) {
      fail(errorMessage(e))
      set(undefined)
    } finally {
      wait(false)
    }
  }
  const save = (state: string) =>
    run({ ...api, op: 'flag', state, id, version: f!.version, question: f!.question })
  return (
    <details
      className="coachFlag"
      onToggle={(e) => {
        if (e.currentTarget.open) void run()
      }}
    >
      <summary>
        Discuss with coach{f?.state ? ' · ' + f.state : ''}
        {notes ? ' · Private notes' : ''}
      </summary>
      {error && (
        <p role="alert">
          {error} <button onClick={() => run()}>Reload</button>
        </p>
      )}
      {f && (
        <fieldset disabled={busy}>
          <label>
            Question for coach
            <textarea
              maxLength={300}
              value={f.question}
              onChange={(e) => set({ ...f, question: e.target.value })}
            />
          </label>
          <button type="button" onClick={() => save('open')}>
            {f.state === 'discussed' ? 'Reopen' : f.state ? 'Save question' : 'Flag for coaching'}
          </button>
          {f.state === 'open' && (
            <button type="button" onClick={() => save('discussed')}>
              Mark discussed
            </button>
          )}
          {f.state && (
            <button type="button" onClick={() => save('')}>
              Clear flag and question
            </button>
          )}
          {notes && (
            <>
              <label>
                Private notes
                <textarea
                  value={f.notes}
                  maxLength={4000}
                  onChange={(e) => set({ ...f, notes: e.target.value })}
                />
              </label>
              <button
                type="button"
                onClick={() =>
                  run({
                    action: 'edit',
                    id,
                    type: f.type,
                    thinking: f.thinking,
                    notes: f.notes,
                    revision: f.revision,
                  })
                }
              >
                Save private notes
              </button>
            </>
          )}
        </fieldset>
      )}
    </details>
  )
}
function Sheet({ d, answers }: { d: Lesson; answers: boolean }) {
  return (
    <article className="lessonSheet">
      <header>
        <strong>ChessBadger</strong> / Lesson with Alessia
      </header>
      <h2>{dateRange(d.from, d.to)}</h2>
      <p>{d.coverage} · Inclusive played dates</p>
      <div className="lessonCounts">
        {['Opponent’s threat', 'My opportunity', 'Opponent’s reply'].map((n, k) => (
          <span key={n}>
            T{k + 1} · {n}
            <b>{d.counts[k]}</b>
          </span>
        ))}
      </div>
      <p>Fully reviewed games only · {d.pattern}</p>
      <h3>Games to discuss</h3>
      {d.examples.map((p, k) => (
        <section key={p.id}>
          <strong>
            {k + 1}. {p.older ? 'Older · ' : ''}
            {p.label}
          </strong>
          <p>
            {p.reason} {answers && p.answer}
          </p>
          {p.question && <div>{p.question.length > 110 ? 'Question on following page' : p.question}</div>}
        </section>
      ))}
      {!d.examples.length && <p>No examples selected.</p>}
      <footer>
        <strong>Next lesson</strong>
        <br />
        {d.cue}
      </footer>
      {d.examples.some((p) => p.question.length > 110) && (
        <div className="lessonExtra">
          <h3>Extended questions</h3>
          {d.examples.map(
            (p) =>
              p.question.length > 110 && (
                <section key={p.id}>
                  {p.label}
                  <p>{p.question}</p>
                </section>
              ),
          )}
        </div>
      )}
    </article>
  )
}
function Planner({ request, changed, close }: Props & { close: () => void }) {
  const [game, review] = useState<{ pgn: string; side: string; ply: number }>()
  const dialog = useRef<HTMLDialogElement>(null),
    serial = useRef(0)
  const [d, set] = useState<Lesson>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  const [older, include] = useState(false),
    [answers, show] = useState(false),
    [scope, choose] = useState('all')
  const [layout, arrange] = useState<Layout>(initialLayout),
    [lesson, saveDate] = useState(''),
    [from, start] = useState(''),
    [to, end] = useState('')
  const ids = d?.examples.map((p) => p.id)
  const context = { from: d?.from, to: d?.to, older, ids, page: d?.page }
  async function load(patch: Record<string, unknown> = {}, op = 'coach') {
    const token = ++serial.current
    wait(true)
    fail('')
    review(undefined)
    try {
      if (op === 'export') {
        const result = await request<{ csv: string; count: number }>({
          ...api,
          op,
          ...context,
          layout,
          scope,
          version: d!.version,
        })
        if (token !== serial.current) return
        if (result.count !== count) throw Error('Row count changed. Refresh coaching.')
        const url = URL.createObjectURL(new Blob([result.csv], { type: 'text/csv;charset=utf-8' }))
        const a = document.createElement('a')
        a.href = url
        a.download = 'ChessBadger-' + d!.to + '.csv'
        a.click()
        setTimeout(() => URL.revokeObjectURL(url), 10000)
        return
      }
      if (op === 'preferences') {
        await request({ ...api, op, lesson, layout, version: d!.version })
        changed?.()
      }
      const r = await request<Lesson>({ ...api, op: 'coach', ...context, ...patch })
      if (token !== serial.current) return
      set(r)
      start(r.from)
      end(r.to)
      include(Boolean(patch.older ?? older))
      if (!d || op === 'preferences') {
        arrange(r.layout)
        saveDate(r.lesson)
      }
    } catch (e) {
      if (token !== serial.current) return
      fail(errorMessage(e))
      if (d) {
        set(undefined)
        void request<Lesson>({ ...api, op: 'coach', from: d.from, to: d.to, older })
          .then((r) => {
            if (token === serial.current) set(r)
          })
          .catch(() => {})
      }
    } finally {
      if (token === serial.current) wait(false)
    }
  }
  useEffect(() => {
    dialog.current?.showModal()
    void load()
    return () => {
      serial.current++
    }
  }, [])
  const count = !d ? 0 : scope === 'all' ? d.total : scope === 'flagged' ? d.flagged : d.examples.length
  const fields = layout.fields
  function move(index: number, delta: number) {
    const a = fields.slice()
    a.splice(index + delta, 0, ...a.splice(index, 1))
    arrange({ ...layout, fields: a })
  }
  return createPortal(
    <>
      <dialog className="planner" ref={dialog} onCancel={close}>
        <header>
          <h2>Prepare for Coaching</h2>
          <button onClick={close}>Close coaching</button>
        </header>
        {error && (
          <p role="alert">
            {error} <button onClick={() => load({ ids: undefined })}>Refresh coaching</button>
          </p>
        )}
        {busy && <div role="status">Updating…</div>}
        {game && (
          <>
            <button onClick={() => review(undefined)}>Back to coaching</button>
            <PgnViewer
              pgn={game.pgn}
              initialPly={game.ply - 1}
              initialOrientation={game.side === 'b' ? 'black' : 'white'}
            />
          </>
        )}
        {d && (
          <fieldset hidden={!!game} disabled={busy}>
            <div className="planGrid">
              <div>
                <h3>Lesson window</h3>
                <p>
                  Inclusive game dates through today by default. All game contexts, independent of dashboard
                  filters.
                </p>
                <div className="planRow">
                  <label>
                    From
                    <input type="date" value={from} onChange={(e) => start(e.target.value)} />
                  </label>
                  <label>
                    Through
                    <input type="date" value={to} onChange={(e) => end(e.target.value)} />
                  </label>
                  <button
                    disabled={!from || !to || from > to}
                    onClick={() => load({ from, to, ids: undefined, page: 1 })}
                  >
                    Apply dates
                  </button>
                </div>
                <button onClick={() => load({ from: undefined, to: undefined, ids: undefined, page: 1 })}>
                  Last 7 days
                </button>
                <button disabled={!d.lesson} onClick={() => load({ since: true, ids: undefined, page: 1 })}>
                  Since last lesson {shortDate(d.lesson, d.day)}
                </button>
                <details>
                  <summary>Last lesson date</summary>
                  <input
                    aria-label="Last lesson date"
                    type="date"
                    max={d.day}
                    value={lesson}
                    onChange={(e) => saveDate(e.target.value)}
                  />
                  <button disabled={lesson > d.day} onClick={() => load({}, 'preferences')}>
                    Save date and layout
                  </button>
                </details>
                <h3>Choose up to three examples</h3>
                <label>
                  <input
                    type="checkbox"
                    checked={older}
                    onChange={(e) => load({ older: e.target.checked, ids: undefined, page: 1 })}
                  />{' '}
                  Include older unresolved flags
                </label>
                {d.examples.map((p, k) => (
                  <div className="planRow" key={p.id}>
                    <button
                      aria-label={'Remove example ' + (k + 1)}
                      onClick={() => load({ ids: ids!.filter((id) => id !== p.id) })}
                    >
                      Remove {k + 1}
                    </button>
                    <button
                      onClick={async () => {
                        const token = ++serial.current
                        wait(true)
                        try {
                          const g = await request<{ pgn: string; side: string }>({
                            ...api,
                            op: 'game',
                            id: p.game,
                          })
                          if (token === serial.current) {
                            review({ ...g, ply: p.ply })
                            dialog.current?.scrollTo(0, 0)
                          }
                        } catch (e) {
                          fail(errorMessage(e))
                        } finally {
                          if (token === serial.current) wait(false)
                        }
                      }}
                    >
                      Review game {k + 1}
                    </button>
                    <CoachFlag
                      id={p.id}
                      request={request}
                      changed={() => {
                        changed?.()
                        void load()
                      }}
                    />
                  </div>
                ))}
                <details>
                  <summary>
                    Browse {d.total} logged mistakes · {d.flagged} open
                  </summary>
                  {d.choices.map((p) => (
                    <div key={p.id} className="choice">
                      <label>
                        <input
                          type="checkbox"
                          disabled={ids!.length >= 3 && !ids!.includes(p.id)}
                          checked={ids!.includes(p.id)}
                          onChange={(e) =>
                            load({ ids: e.target.checked ? [...ids!, p.id] : ids!.filter((id) => id !== p.id) })
                          }
                        />{' '}
                        {p.older ? 'Older · ' : ''}
                        {p.label} · {p.state}
                      </label>
                      <CoachFlag
                        id={p.id}
                        request={request}
                        changed={() => {
                          changed?.()
                          void load()
                        }}
                      />
                    </div>
                  ))}
                  <button disabled={d.page === 1} onClick={() => load({ page: d.page - 1 })}>
                    Previous choices
                  </button>{' '}
                  {d.page}{' '}
                  <button disabled={d.page * 20 >= d.total} onClick={() => load({ page: d.page + 1 })}>
                    Next choices
                  </button>
                </details>
                <h3>CSV for Alessia</h3>
                <select aria-label="Export rows" value={scope} onChange={(e) => choose(e.target.value)}>
                  <option value="all">All matching</option>
                  <option value="flagged">Open flags</option>
                  <option value="selected">Selected examples</option>
                </select>
                <button className="primary" disabled={!count || !fields.length} onClick={() => load({}, 'export')}>
                  Download CSV · {count} rows
                </button>
                <p>{fields.join(' · ')}</p>
                {fields.includes('Private note') && <strong>Includes private notes</strong>}
                <details>
                  <summary>Choose and order columns</summary>
                  {[...fields, ...columns.filter((c) => !fields.includes(c))].map((c, k) => (
                    <div className="planRow" key={c}>
                      <label>
                        <input
                          type="checkbox"
                          checked={fields.includes(c)}
                          onChange={(e) =>
                            arrange({
                              ...layout,
                              fields: e.target.checked ? [...fields, c] : fields.filter((x) => x !== c),
                            })
                          }
                        />{' '}
                        {c}
                      </label>
                      {k < fields.length && (
                        <>
                          <button aria-label={'Move ' + c + ' up'} disabled={!k} onClick={() => move(k, -1)}>
                            ↑
                          </button>
                          <button
                            aria-label={'Move ' + c + ' down'}
                            disabled={k === fields.length - 1}
                            onClick={() => move(k, 1)}
                          >
                            ↓
                          </button>
                        </>
                      )}
                    </div>
                  ))}
                  <label>
                    <input
                      type="checkbox"
                      checked={layout.headers}
                      onChange={(e) => arrange({ ...layout, headers: e.target.checked })}
                    />{' '}
                    Include header row
                  </label>
                  <button disabled={!fields.length} onClick={() => load({}, 'preferences')}>
                    Save layout and date
                  </button>
                  <button onClick={() => arrange(initialLayout)}>Default columns</button>
                </details>
              </div>
              <div>
                <div className="planRow">
                  <b>Print preview</b>
                  <label>
                    <input type="checkbox" checked={answers} onChange={(e) => show(e.target.checked)} /> Include
                    answers
                  </label>
                  <button className="primary" onClick={() => window.print()}>
                    Print / Save PDF
                  </button>
                </div>
                <Sheet d={d} answers={answers} />
              </div>
            </div>
          </fieldset>
        )}
      </dialog>
      {d && (
        <div className="lessonPrint">
          <Sheet d={d} answers={answers} />
        </div>
      )}
    </>,
    document.body,
  )
}
export function Coaching(props: Props) {
  const [open, set] = useState(false)
  return (
    <>
      <button type="button" className="btn coachOpen" onClick={() => set(true)}>
        Prepare for Coaching
      </button>
      {open && <Planner {...props} close={() => set(false)} />}
    </>
  )
}
