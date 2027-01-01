import { showDailyReviews } from '../lib/reviewSchedule'
import { shortDate } from '../lib/reportDates'
import MistakeLog, { type ReviewList } from './MistakeLog'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  accountChangeKey,
  errorMessage,
  type ImportReport,
  type LibraryRequest,
  type PracticeResult,
} from '../lib/mistakeClient'
import {
  emptyFilters,
  mistakeTypes,
  moveLabel,
  pageSize,
  thinkingErrors,
  type Detail,
  type Entry,
  type Filters,
} from '../lib/mistakeLibrary'
import { caption, field, LabelSelect, LibraryButton, LibraryFilters, panel } from './MistakeControls'
import MistakeImport from './MistakeImport'
import { DailyPractice, LibrarySettings, TimedPractice, type Today } from './DailyPractice'
import { MistakeAnalysis, SessionSummary, SolutionDetails, SourceGame } from './MistakePractice'

type Player = { handle: string; slug: string }
type List = { entries: Entry[]; total: number; page: number; activePractice: boolean }

const seconds = (ms: number | null) => (ms === null ? 'Time unknown' : (ms / 1000).toFixed(1) + ' s')

function MistakeDetail({
  detail,
  index,
  total,
  navigate,
  busy,
  close,
  request,
  changed,
}: {
  detail: Detail
  index: number
  total: number
  navigate: (index: number) => void
  busy: boolean
  close: () => void
  request: LibraryRequest
  changed: () => void
}) {
  const [type, setType] = useState(detail.type)
  const [thinking, setThinking] = useState(detail.thinking)
  const [notes, setNotes] = useState(detail.notes)
  const [error, setError] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [working, setWorking] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const dirty = type !== detail.type || thinking !== detail.thinking || notes !== detail.notes
  const leave = (target?: number) => {
    if (dirty && !window.confirm('Discard unsaved changes to this mistake?')) return
    if (target === undefined) close()
    else navigate(target)
  }
  const mutate = async (action: 'edit' | 'delete' | 'retire' | 'activate') => {
    setWorking(true)
    setError('')
    setDeleteError('')
    try {
      if (action === 'retire' || action === 'activate') {
        await request({ action: 'tools', op: action, id: detail.id, revision: detail.scheduleRevision })
      } else {
        await request({
          action,
          confirm: confirmDelete,
          id: detail.id,
          type,
          thinking,
          notes,
          revision: detail.revision,
        })
      }
      changed()
    } catch (caught) {
      if (action === 'delete') setDeleteError(errorMessage(caught))
      else setError(errorMessage(caught))
      setWorking(false)
    }
  }
  return (
    <section className={`${panel} space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold">
          {moveLabel(detail)} · {detail.opponent || 'Unknown opponent'}
        </h2>
        <nav aria-label="Review mistakes" className="flex flex-wrap items-center gap-2">
          <LibraryButton disabled={busy || working || index === 0} onClick={() => leave(index - 1)}>Previous</LibraryButton>
          <span className="text-sm tabular-nums" aria-live="polite">{index + 1} of {total}</span>
          <LibraryButton disabled={busy || working || index + 1 >= total} onClick={() => leave(index + 1)}>Next</LibraryButton>
          <LibraryButton disabled={busy || working} onClick={() => leave()}>Back to library</LibraryButton>
        </nav>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>{detail.date ? shortDate(detail.date) : 'Unknown date'}</span>
        <SourceGame detail={detail} />
      </div>
      <div className="grid min-w-0 items-start gap-5 lg:grid-cols-2">
        <MistakeAnalysis detail={detail} />
        <SolutionDetails detail={detail}>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault()
              void mutate('edit')
            }}
          >
            <fieldset disabled={busy || working} className="grid min-w-0 gap-3">
              <LabelSelect name="Mistake type" value={type} onChange={setType} options={mistakeTypes} />
              <LabelSelect name="Thinking error" value={thinking} onChange={setThinking} options={thinkingErrors} />
            </fieldset>
            <label className={caption}>
              Comment
              <textarea
                className={`${field} font-normal`}
                disabled={busy || working}
                rows={4}
                maxLength={Math.max(4000, detail.notes.length)}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
            </label>
            <LibraryButton primary type="submit" disabled={busy || working}>
              Save changes
            </LibraryButton>
            {error && <p role="alert" className="text-rose-800">{error}</p>}
          </form>
        </SolutionDetails>
      </div>
      {!confirmDelete && (
        <div className="flex flex-wrap gap-2 border-t border-stone-200 pt-4">
          <LibraryButton
            disabled={busy || working || dirty}
            onClick={() => void mutate(detail.retired ? 'activate' : 'retire')}
          >
            {detail.retired ? 'Reactivate position' : 'Retire position'}
          </LibraryButton>
          <LibraryButton disabled={busy || working} onClick={() => setConfirmDelete(true)}>
            Delete mistake
          </LibraryButton>
        </div>
      )}
      {confirmDelete && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-rose-50 p-3">
          <p className="text-sm font-bold">
            Retire to keep history. Permanently deleting removes this mistake, its notes and practice history. Its game stays. Any session containing it will end.
          </p>
          <LibraryButton onClick={() => void mutate('delete')} disabled={busy || working}>
            Confirm delete
          </LibraryButton>
          <LibraryButton onClick={() => setConfirmDelete(false)} disabled={busy || working}>
            Keep mistake
          </LibraryButton>
        </div>
      )}
      {confirmDelete && deleteError && <p role="alert" className="text-rose-800">{deleteError}</p>}
    </section>
  )
}

type ImportStatus = { added: number; pending: number; paused: number; failed: number; excluded: number }

function ImportResult({ report, request, refresh }: {
  report: ImportReport; request: LibraryRequest; refresh: () => void
}) {
  const [analysis, setAnalysis] = useState<ImportStatus>()
  const [unavailable, setUnavailable] = useState(false)
  useEffect(() => {
    if (!report.newGameIds.length) return
    const controller = new AbortController()
    let timer = 0
    let added = 0
    async function check() {
      try {
        const status = await request<ImportStatus>({ action: 'analysis', op: 'importStatus', ids: report.newGameIds }, controller.signal)
        if (controller.signal.aborted) return
        setAnalysis(status)
        if (status.added !== added) refresh()
        added = status.added
        if (status.pending) timer = window.setTimeout(check, status.paused ? 15000 : 3000)
      } catch {
        if (!controller.signal.aborted) setUnavailable(true)
      }
    }
    void check()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [report, request, refresh])
  return (
    <div role="status" className={`${panel} space-y-1`}>
      <p className="font-bold">
        {report.gamesSaved > 0
          ? report.gamesSaved === 1 ? '1 game imported' : report.gamesSaved + ' games imported'
          : report.gamesFailed || report.positionsFailed ? 'Import finished with errors' : 'Import complete'}
      </p>
      {(report.gamesSkipped > 0 || report.gamesFailed > 0) &&
        <p>Games skipped · {report.gamesSkipped} · Failed · {report.gamesFailed}</p>}
      <p>Self-identified mistakes added · {report.selfIdentified}</p>
      {report.newGameIds.length > 0 && <>
        {analysis && <p>Engine-identified mistakes added · {analysis.added}</p>}
        {(!analysis || analysis.pending > 0) && !unavailable && !analysis?.paused &&
          <p>Stockfish is checking your remaining moves in the background.</p>}
        {analysis && analysis.excluded > 0 && <p>Games excluded from analysis · {analysis.excluded}</p>}
        {(unavailable || (analysis && (analysis.failed > 0 || (analysis.pending > 0 && analysis.paused > 0)))) &&
          <p>{unavailable ? 'Analysis status unavailable.' : analysis?.failed ? 'Some games need attention.' : 'Analysis paused.'}{' '}
            <a className="underline" href="/performance/#analysis">Manage analysis</a>
          </p>}
      </>}
      {report.positionsSaved > report.selfIdentified &&
        <p>Practice-only positions added · {report.positionsSaved - report.selfIdentified}</p>}
      {(report.positionsSkipped > 0 || report.positionsFailed > 0) &&
        <p>Training positions skipped · {report.positionsSkipped}{report.positionsFailed > 0 && ` · Failed · ${report.positionsFailed}`}</p>}
      {report.stockfishSkipped !== undefined && (
        <p>
          Skipped {report.stockfishSkipped} {report.stockfishSkipped === 1 ? 'move' : 'moves'} that matched
          Stockfish’s first choice.
        </p>
      )}
      {report.failures.length > 0 && (
        <ul className="list-disc pl-5 text-rose-800">
          {report.failures.map((failure, index) => (
            <li key={index}>
              {failure.file} · PGN entry {failure.number} · {failure.error}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

type LibraryScreen =
  | { practice: PracticeResult; reviewing?: never }
  | { reviewing: { detail: Detail; index: number; list: ReviewList }; practice?: never }

// Only a navigation key goes into browser history. Keep private positions and
// the original list state in this signed-in instance, including on Forward.
function useLibraryNavigation() {
  const [screen, setScreen] = useState<LibraryScreen | null>(null)
  const entry = useRef<{ key: string; scroll: number; screen: LibraryScreen | null } | null>(null)

  useEffect(() => {
    let frame = 0
    const pop = (event: PopStateEvent) => {
      const saved = entry.current
      if (!saved) return
      const forward = event.state?.libraryPanel === saved.key
      setScreen(forward ? saved.screen : null)
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => window.scrollTo(0, forward ? 0 : saved.scroll))
    }
    window.addEventListener('popstate', pop)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('popstate', pop)
    }
  }, [])

  const show = (next: LibraryScreen) => {
    if (!screen) {
      const key = crypto.randomUUID()
      entry.current = { key, scroll: window.scrollY, screen: next }
      history.pushState({ libraryPanel: key }, '')
    } else {
      // A request can finish after the player has already gone back.
      if (!entry.current || history.state?.libraryPanel !== entry.current.key) return
      entry.current.screen = next
    }
    setScreen(next)
    if (!screen || next.reviewing) window.scrollTo(0, 0)
  }
  const close = (forwardScreen = screen) => {
    if (!screen || !entry.current || history.state?.libraryPanel !== entry.current.key) return
    // Forward must not reopen a finished single position or a deleted mistake.
    entry.current.screen = forwardScreen
    history.back()
  }
  return { practice: screen?.practice, reviewing: screen?.reviewing, show, close }
}

function SignedInLibrary({ request, handle }: { request: LibraryRequest; handle: string }) {
  const [tab, setTab] = useState(() => window.location.hash === '#practice' ? 'practice' : 'library')
  const [today, setToday] = useState<Today>()
  const [filters, setFilters] = useState<Filters>(emptyFilters)
  const [page, setPage] = useState(1)
  const [list, setList] = useState<List | null>(null)
  const [revision, setRevision] = useState(0)
  const [listError, setListError] = useState('')
  const [loading, setLoading] = useState(true)
  const [importing, setImporting] = useState(false)
  const [report, setReport] = useState<ImportReport | null>(null)
  const { practice, reviewing, show, close: closeScreen } = useLibraryNavigation()
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [practiceLimit, setPracticeLimit] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [recovering, setRecovering] = useState(false)
  const browsing = !practice && !reviewing && !importing

  // A restore advances the generation. Cancel pending reads from the old library.
  const refreshing = browsing && !recovering
  useEffect(() => {
    if (!refreshing) return
    const c = new AbortController()
    const refresh = () =>
      request<Today>(
        { action: 'tools', op: 'today', value: Intl.DateTimeFormat().resolvedOptions().timeZone },
        c.signal,
      )
        .then(setToday)
        .catch((e) => {
          if (!c.signal.aborted) setError(errorMessage(e))
        })
    void refresh()
    const timer = setInterval(refresh, 60000)
    return () => {
      clearInterval(timer)
      c.abort()
    }
  }, [refreshing, revision, request])
  useEffect(() => {
    if (!refreshing || tab !== 'practice') return
    const controller = new AbortController()
    setLoading(true)
    setListError('')
    const timeout = setTimeout(() => {
      void request<List>({ action: 'list', filters, page }, controller.signal)
        .then(setList)
        .catch((caught) => {
          if (!controller.signal.aborted) setListError(errorMessage(caught))
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false)
        })
    }, 180)
    return () => {
      clearTimeout(timeout)
      controller.abort()
    }
  }, [refreshing, tab, filters, page, request, revision])

  const run = async <Result,>(input: Record<string, unknown>, apply: (result: Result) => void) => {
    setBusy(true)
    setError('')
    try {
      apply(await request<Result>(input))
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  const update = (patch: Partial<Filters>) => {
    setLoading(true)
    setPage(1)
    setFilters((previous) => ({ ...previous, ...patch }))
  }
  const clear = () => {
    setPage(1)
    setFilters(emptyFilters)
  }
  const close = () => {
    closeScreen()
    setImporting(false)
    setError('')
  }
  const refreshLibrary = useCallback(() => setRevision(value => value + 1), [])
  useEffect(() => {
    if (!refreshing || report) return
    window.addEventListener('analysis-logged', refreshLibrary)
    return () => window.removeEventListener('analysis-logged', refreshLibrary)
  }, [refreshing, report, refreshLibrary])
  const changed = () => {
    closeScreen(null)
    setImporting(false)
    setError('')
    refreshLibrary()
  }

  const options = (input: Record<string, unknown>) => {
    if (input.action === 'practice') void run<PracticeResult>(input, (practice) => show({ practice }))
    else void run(input, changed)
  }
  const start = (mode: string, limit: number | null, positionId?: string) => {
    const active = positionId ? undefined : today?.active
    void run<PracticeResult>(
      { action: 'start', mode, filters, limit, positionId, replace: active?.id, replaceRevision: active?.revision },
      (practice) => show({ practice }),
    )
  }
  const due = today ? today.fresh + today.overdue + today.today : 0
  const open = async (index: number, list: ReviewList) => {
    setBusy(true)
    setError('')
    try {
      const page = Math.floor(index / pageSize) + 1
      const data = page === list.data.page ? list.data :
        await request<ReviewList['data']>({ ...list.query, page })
      const item = data.entries[index % pageSize]
      if (!item || data.page !== page) throw new Error('The list changed. Go back to the library to refresh it.')
      const { detail } = await request<{ detail: Detail }>({ action: 'detail', id: item.id })
      list.setPage(page)
      show({ reviewing: { detail, index, list: { ...list, data } } })
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-800">
          {error}
        </p>
      )}
      {browsing && !recovering && (
        <nav aria-label="Mistake Library" className="flex flex-wrap items-center gap-2 pt-3 max-sm:[&>button]:px-2 max-sm:[&>button]:text-xs">
          <LibraryButton primary={tab === 'library'} aria-pressed={tab === 'library'} onClick={() => setTab('library')}>View Library</LibraryButton>
          <LibraryButton onClick={() => { setReport(null); setImporting(true) }} disabled={busy}>Import PGN</LibraryButton>
          <LibraryButton primary={tab === 'practice'} aria-pressed={tab === 'practice'} onClick={() => setTab('practice')}>
            Practice{showDailyReviews && today ? ' · ' + due + ' due' : ''}
          </LibraryButton>
        </nav>
      )}
      {report && browsing && <ImportResult report={report} request={request} refresh={refreshLibrary} />}
      <MistakeLog version={revision} active={browsing && tab === 'library'} request={request} open={open} busy={busy} />
      {showDailyReviews && browsing && tab === 'practice' && today && (
        <DailyPractice data={today} start={start} busy={busy} />
      )}

      {importing && (
        <MistakeImport
          request={request}
          onClose={close}
          onSaved={(result) => {
            setTab('library')
            setReport(result)
            changed()
            window.dispatchEvent(new Event('analysis-wake'))
          }}
        />
      )}
      {reviewing && (
        <MistakeDetail
          key={reviewing.detail.id}
          detail={reviewing.detail}
          index={reviewing.index}
          total={reviewing.list.data.total}
          navigate={(index) => void open(index, reviewing.list)}
          busy={busy}
          request={request}
          close={close}
          changed={changed}
        />
      )}
      {practice &&
        ('summary' in practice ? (
          <>
            <SessionSummary summary={practice.summary} close={close} />
            {practice.breakdown && (
              <p>
                {practice.summary.firstTry} unaided · {practice.breakdown.assisted} first try with hints ·{' '}
                {practice.breakdown.retries} solved after a miss · {practice.summary.reveals} revealed ·{' '}
                {practice.breakdown.unfinished} unfinished · {practice.breakdown.wrong} wrong tries ·{' '}
                {seconds(practice.breakdown.elapsed)} active
              </p>
            )}
          </>
        ) : (
          <TimedPractice
            day={today?.day ?? ''}
            key={practice.session + practice.number}
            view={practice}
            request={request}
            apply={(result) => {
              if (practice.single && 'summary' in result) closeScreen({ practice: result })
              else show({ practice: result })
            }}
            close={close}
          />
        ))}
      {refreshing && tab === 'practice' && (
        <>
          <section className={panel + ' space-y-4'}>
            <h2 className="text-xl font-bold" id="custom-practice">{showDailyReviews ? 'Custom Practice' : 'Practice mistakes'}</h2>
            <p className="text-sm text-stone-600">Select a game to review it or practice a position from the list.</p>
            <details open={filtersOpen} onToggle={(event) => setFiltersOpen(event.currentTarget.open)}>
              <summary className="mb-3 cursor-pointer font-bold">Practice filters</summary>
              <LibraryFilters filters={filters} update={update} clear={clear} />
            </details>
          </section>
          <section className={`${panel} space-y-4`} aria-label="Matching mistakes">
            {listError && (
              <p role="alert" className="text-rose-800">
                {listError}
              </p>
            )}
            <div className="flex flex-wrap items-end justify-between gap-3">
              <p role="status" className="font-bold">
                {loading
                  ? 'Counting matches…'
                  : listError
                    ? 'Matches unavailable'
                    : `${list?.total ?? 0} matching mistake${list?.total === 1 ? '' : 's'}`}
              </p>
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  start('custom', practiceLimit ? Number(practiceLimit) : null)
                }}
              >
                <label className={caption}>
                  Practice count{' '}
                  <input
                    className={`${field} max-w-28`}
                    type="number"
                    min="1"
                    max={1000000}
                    placeholder="All"
                    value={practiceLimit}
                    onChange={(event) => setPracticeLimit(event.target.value)}
                  />
                </label>
                <LibraryButton
                  primary
                  type="submit"
                  disabled={busy || loading || Boolean(listError) || !list?.total}
                >
                  Start practice
                </LibraryButton>
              </form>
            </div>
            {!loading && !listError && list?.total === 0 && (
              <p>No mistakes match. Clear the filters or import a reviewed game.</p>
            )}
            <ul className="divide-y divide-stone-200">
              {!listError &&
                list?.entries.map((item, index) => (
                  <li key={item.id} className="flex flex-col gap-2 py-3 md:flex-row md:items-center md:gap-4">
                    <button
                      type="button"
                      disabled={busy || loading}
                      onClick={() => void open((list.page - 1) * pageSize + index, {
                        data: list, query: { action: 'list', filters }, setPage,
                      })}
                      className="grid min-w-0 grow cursor-pointer gap-1 rounded-lg px-2 py-1 text-left hover:bg-amber-50 disabled:cursor-default sm:grid-cols-[1fr_10rem] sm:gap-3"
                    >
                      <span className="break-words font-bold">
                        {item.opponent || 'Unknown opponent'}{' '}
                        <span className="font-normal text-stone-600">· {moveLabel(item)}</span>
                      </span>
                      <span className="text-sm text-stone-700">{item.date ? shortDate(item.date) : 'Unknown date'}</span>
                    </button>
                    <LibraryButton className="shrink-0" disabled={busy || loading}
                      onClick={() => start('custom', 1, item.id)}>
                      Practice this position
                    </LibraryButton>
                  </li>
                ))}
            </ul>
            {!listError && list && list.total > pageSize && (
              <div className="flex flex-wrap items-center gap-3">
                <LibraryButton disabled={loading || list.page === 1} onClick={() => setPage(list.page - 1)}>
                  Previous page
                </LibraryButton>
                <span className="text-sm">
                  Page {list.page} of {Math.ceil(list.total / pageSize)}
                </span>
                <LibraryButton
                  disabled={loading || list.page >= Math.ceil(list.total / pageSize)}
                  onClick={() => setPage(list.page + 1)}
                >
                  Next page
                </LibraryButton>
              </div>
            )}
          </section>
        </>
      )}
      {browsing && tab === 'practice' && today && (
        <LibrarySettings
          onRecovery={setRecovering}
          key={today.zone}
          data={today}
          request={request}
          handle={handle}
          run={options}
          busy={busy}
        />
      )}
    </div>
  )
}

export default function MistakeLibrary() {
  const [player, setPlayer] = useState<Player | null | undefined>(undefined)
  const [sessionError, setSessionError] = useState('')
  const generation = useRef(0)
  const active = useRef('')
  const check = useCallback(async (invalidate = false) => {
    const version = ++generation.current
    if (invalidate) {
      active.current = ''
      setPlayer(undefined)
    }
    try {
      const response = await fetch('/api/players/me', { cache: 'no-store' })
      if (!response.ok) throw new Error('Could not check your sign-in.')
      const data = (await response.json()) as { player: Player | null }
      if (version !== generation.current) return
      active.current = data.player?.slug ?? ''
      setPlayer(data.player)
      setSessionError('')
    } catch (caught) {
      if (version !== generation.current) return
      active.current = ''
      setPlayer(null)
      setSessionError(errorMessage(caught))
    }
  }, [])
  useEffect(() => {
    void check()
    const refresh = () => {
      if (document.visibilityState === 'visible') void check()
    }
    const changed = () => {
      void check(true)
    }
    const storage = (event: StorageEvent) => {
      if (event.key === accountChangeKey) changed()
    }
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) changed()
    }
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', restore)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('storage', storage)
    window.addEventListener(accountChangeKey, changed)
    const interval = setInterval(refresh, 20_000)
    return () => {
      generation.current += 1
      clearInterval(interval)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pageshow', restore)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('storage', storage)
      window.removeEventListener(accountChangeKey, changed)
    }
  }, [check])

  const slug = player?.slug
  const epoch = useRef<number | undefined>(undefined)
  const [version, bump] = useState(0)
  const [message, notify] = useState('')
  useEffect(() => {
    epoch.current = undefined
    notify('')
    const restore = (e: Event) => {
      epoch.current = undefined
      bump((n) => n + 1)
      notify((e as CustomEvent).detail)
    }
    window.addEventListener('library-restored', restore)
    return () => window.removeEventListener('library-restored', restore)
  }, [slug])
  const request: LibraryRequest = useCallback(
    async (input, signal) => {
      if (!slug || active.current !== slug) throw new Error('Your signed-in account changed.')
      const response = await fetch('/api/mistakes', {
        method: 'POST',
        cache: 'no-store',
        signal,
        headers: { 'content-type': 'application/json', 'x-chessbadger-account': slug },
        body: JSON.stringify({ ...input, generation: epoch.current }),
      })
      if (response.status === 401) {
        void check(true)
        throw new Error('Sign in again to use your library.')
      }
      if (active.current !== slug) throw new Error('Your signed-in account changed.')
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? 'The request failed.')
      if (active.current !== slug) throw Error('Account changed.')
      if (input.action === 'tools' && input.op === 'today') epoch.current = result.backup?.generation ?? 0
      return result
    },
    [check, slug],
  )

  if (player === undefined) return <p>Checking your sign-in…</p>
  if (!player)
    return (
      <div className={`${panel} space-y-3`}>
        <p>
          {sessionError ||
            'Sign in with your ChessBadger player name to import and practice mistakes from your games.'}
        </p>
        <a
          className="inline-block rounded-lg bg-amber-800 px-4 py-2 font-bold text-white"
          href="/players?return=%2Fmistake-library%2F"
        >
          Sign in or claim a name
        </a>
      </div>
    )
  return (
    <>
      {message && (
        <p role="status" className={panel}>
          Restored to {player.handle} · {message}
        </p>
      )}
      <SignedInLibrary key={player.slug + version} handle={player.handle} request={request} />
    </>
  )
}
