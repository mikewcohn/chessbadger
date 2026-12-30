import GameAnalysis from './GameAnalysis'
import { useCallback, useEffect, useRef, useState } from 'react'
import { accountChangeKey, errorMessage, type ImportReport, type LibraryRequest, type PracticeResult } from '../lib/mistakeClient'
import {
  emptyFilters, mistakeTypes, moveLabel, pageSize, thinkingErrors, type Detail, type Entry, type Filters,
} from '../lib/mistakeLibrary'
import { caption, field, LabelSelect, LibraryButton, LibraryFilters, panel } from './MistakeControls'
import MistakeImport from './MistakeImport'
import MistakePractice, { MistakeAnalysis, SessionSummary, SolutionDetails, SourceGame } from './MistakePractice'

type Player = { handle: string; slug: string }
type List = { entries: Entry[]; total: number; page: number; activePractice: boolean }

function MistakeDetail({ detail, close, request, changed }: {
  detail: Detail; close: () => void; request: LibraryRequest; changed: () => void
}) {
  const [type, setType] = useState(detail.type)
  const [thinking, setThinking] = useState(detail.thinking)
  const [notes, setNotes] = useState(detail.notes)
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const mutate = async (action: string) => {
    setWorking(true)
    setError('')
    try {
      await request({ action, id: detail.id, type, thinking, notes, revision: detail.revision })
      changed()
    } catch (caught) { setError(errorMessage(caught)); setWorking(false) }
  }
  return <section className={`${panel} space-y-4`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-bold">{moveLabel(detail)} · {detail.opponent || 'Unknown opponent'}</h2>
      <LibraryButton onClick={close}>Back to library</LibraryButton>
    </div>
    <p className="text-sm">{detail.date ?? 'Unknown date'}</p>
    <div className="grid min-w-0 items-start gap-5 lg:grid-cols-2">
      <MistakeAnalysis detail={detail} />
      <SolutionDetails detail={detail} />
    </div>
    <SourceGame detail={detail} />
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void mutate('edit') }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <LabelSelect name="Mistake type" value={type} onChange={setType} options={mistakeTypes} />
        <LabelSelect name="Thinking error" value={thinking} onChange={setThinking} options={thinkingErrors} />
      </div>
      <label className={caption}>Notes<textarea className={field} rows={4} maxLength={4000} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
      <div className="flex flex-wrap gap-2">
        <LibraryButton primary type="submit" disabled={working}>Save changes</LibraryButton>
        {!confirmDelete && <LibraryButton disabled={working} onClick={() => setConfirmDelete(true)}>Delete mistake</LibraryButton>}
      </div>
    </form>
    {confirmDelete && <div className="flex flex-wrap items-center gap-2 rounded-lg bg-rose-50 p-3">
      <p className="text-sm font-bold">Delete this mistake from your library?</p>
      <LibraryButton onClick={() => void mutate('delete')} disabled={working}>Confirm delete</LibraryButton>
      <LibraryButton onClick={() => setConfirmDelete(false)} disabled={working}>Keep mistake</LibraryButton>
    </div>}
    {error && <p role="alert" className="text-rose-800">{error}</p>}
  </section>
}

function ImportResult({ report }: { report: ImportReport }) {
  return <div role="status" className={`${panel} space-y-1`}>
    <p><strong>Games</strong> · {report.gamesSaved} saved, {report.gamesSkipped} skipped, {report.gamesFailed} failed</p>
    <p><strong>Positions</strong> · {report.positionsSaved} saved, {report.positionsSkipped} skipped, {report.positionsFailed} failed</p>
    {report.failures.length > 0 && <ul className="list-disc pl-5 text-rose-800">
      {report.failures.map((failure, index) => <li key={index}>{failure.file} · Game {failure.number} · {failure.error}</li>)}
    </ul>}
  </div>
}

function SignedInLibrary({ request }: { request: LibraryRequest }) {
  const [filters, setFilters] = useState<Filters>(emptyFilters)
  const [page, setPage] = useState(1)
  const [list, setList] = useState<List | null>(null)
  const [revision, setRevision] = useState(0)
  const [listError, setListError] = useState('')
  const [loading, setLoading] = useState(true)
  const [importing, setImporting] = useState(false)
  const [report, setReport] = useState<ImportReport | null>(null)
  const [practice, setPractice] = useState<PracticeResult | null>(null)
  const [practiceLimit, setPracticeLimit] = useState('')
  const [detail, setDetail] = useState<Detail | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const browsing = !practice && !detail && !importing

  useEffect(() => {
    if (!browsing) return
    const controller = new AbortController()
    setLoading(true)
    setListError('')
    const timeout = setTimeout(() => {
      void request<List>({ action: 'list', filters, page }, controller.signal).then(setList)
        .catch((caught) => { if (!controller.signal.aborted) setListError(errorMessage(caught)) })
        .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    }, 180)
    return () => { clearTimeout(timeout); controller.abort() }
  }, [browsing, filters, page, request, revision])

  const run = async <Result,>(input: Record<string, unknown>, apply: (result: Result) => void) => {
    setBusy(true)
    setError('')
    try { apply(await request<Result>(input)) }
    catch (caught) { setError(errorMessage(caught)) }
    finally { setBusy(false) }
  }

  const update = (patch: Partial<Filters>) => { setLoading(true); setPage(1); setFilters((previous) => ({ ...previous, ...patch })) }
  const clear = () => { setPage(1); setFilters(emptyFilters) }
  const close = () => { setPractice(null); setDetail(null); setImporting(false); setError('') }
  const changed = () => { close(); setRevision((value) => value + 1) }

  return <div className="space-y-4">
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-800">{error}</p>}
    {report && browsing && <ImportResult report={report} />}
    {browsing && <GameAnalysis request={request} />}
    {importing && <MistakeImport request={request} onClose={close} onSaved={(result) => { setReport(result); changed(); window.dispatchEvent(new Event('analysis-wake')) }} />}
    {detail && <MistakeDetail detail={detail} request={request} close={close} changed={changed} />}
    {practice && ('summary' in practice ? <SessionSummary summary={practice.summary} close={close} />
      : <MistakePractice key={`${practice.session}:${practice.number}`} view={practice} busy={busy} step={(step, uci) =>
        void run<PracticeResult>({ action: 'practice', step, uci, session: practice.session, revision: practice.revision, number: practice.number }, setPractice)} />)}
    {browsing && <>
      <section className={`${panel} space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-bold">Your mistakes</h2>
          <LibraryButton primary onClick={() => { setReport(null); setImporting(true) }} disabled={busy}>Import PGN</LibraryButton>
        </div>
        <LibraryFilters filters={filters} update={update} clear={clear} />
      </section>
      <section className={`${panel} space-y-4`} aria-label="Matching mistakes">
        {listError && <p role="alert" className="text-rose-800">{listError}</p>}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <p role="status" className="font-bold">{loading ? 'Counting matches…' : listError ? 'Matches unavailable' : `${list?.total ?? 0} matching mistake${list?.total === 1 ? '' : 's'}`}</p>
          <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
            event.preventDefault()
            void run<PracticeResult>({ action: 'start', filters, limit: practiceLimit ? Number(practiceLimit) : null }, setPractice)
          }}>
            <label className={caption}>Practice count <input className={`${field} max-w-28`} type="number" min="1" max={list?.total || 1}
              placeholder="All" value={practiceLimit} onChange={(event) => setPracticeLimit(event.target.value)} /></label>
            <LibraryButton primary type="submit" disabled={busy || loading || Boolean(listError) || !list?.total}>Start practice</LibraryButton>
            {list?.activePractice && <LibraryButton disabled={busy} onClick={() =>
              void run<PracticeResult>({ action: 'practice', step: 'resume' }, setPractice)}>Resume practice</LibraryButton>}
          </form>
        </div>
        {!loading && !listError && list?.total === 0 && <p>No mistakes match. Clear the filters or import a reviewed game.</p>}
        <ul className="divide-y divide-stone-200">
          {!listError && list?.entries.map((item) => <li key={item.id}>
            <button type="button" disabled={busy || loading} onClick={() => void run<{ detail: Detail }>({ action: 'detail', id: item.id }, (result) => setDetail(result.detail))}
              className="grid w-full cursor-pointer gap-1 rounded-lg px-2 py-3 text-left hover:bg-amber-50 disabled:cursor-default sm:grid-cols-[minmax(10rem,1fr)_minmax(8rem,1fr)_minmax(12rem,1.6fr)] sm:gap-3">
              <span className="break-words font-bold">{item.opponent || 'Unknown opponent'} <span className="font-normal text-stone-600">· {moveLabel(item)}</span></span>
              <span className="text-sm text-stone-700">{item.date ?? 'Unknown date'}</span>
              <span className="text-sm">{item.type || 'Unclassified'} · {item.thinking || 'Unclassified'}</span>
            </button>
          </li>)}
        </ul>
        {!listError && list && list.total > pageSize && <div className="flex flex-wrap items-center gap-3">
          <LibraryButton disabled={loading || list.page === 1} onClick={() => setPage(list.page - 1)}>Previous page</LibraryButton>
          <span className="text-sm">Page {list.page} of {Math.ceil(list.total / pageSize)}</span>
          <LibraryButton disabled={loading || list.page >= Math.ceil(list.total / pageSize)} onClick={() => setPage(list.page + 1)}>Next page</LibraryButton>
        </div>}
      </section>
    </>}
  </div>
}

export default function MistakeLibrary() {
  const [player, setPlayer] = useState<Player | null | undefined>(undefined)
  const [sessionError, setSessionError] = useState('')
  const generation = useRef(0)
  const active = useRef('')
  const check = useCallback(async (invalidate = false) => {
    const version = ++generation.current
    if (invalidate) { active.current = ''; setPlayer(undefined) }
    try {
      const response = await fetch('/api/players/me', { cache: 'no-store' })
      if (!response.ok) throw new Error('Could not check your sign-in.')
      const data = await response.json() as { player: Player | null }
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
    const refresh = () => { if (document.visibilityState === 'visible') void check() }
    const changed = () => { void check(true) }
    const storage = (event: StorageEvent) => { if (event.key === accountChangeKey) changed() }
    const restore = (event: PageTransitionEvent) => { if (event.persisted) changed() }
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
  const request: LibraryRequest = useCallback(async (input, signal) => {
    if (!slug || active.current !== slug) throw new Error('Your signed-in account changed.')
    const response = await fetch('/api/mistakes', {
      method: 'POST', cache: 'no-store', signal,
      headers: { 'content-type': 'application/json', 'x-chessbadger-account': slug },
      body: JSON.stringify(input),
    })
    if (response.status === 401) { void check(true); throw new Error('Sign in again to use your library.') }
    if (active.current !== slug) throw new Error('Your signed-in account changed.')
    const result = await response.json()
    if (!response.ok) throw new Error(result.error ?? 'The request failed.')
    return result
  }, [check, slug])

  if (player === undefined) return <p>Checking your sign-in…</p>
  if (!player) return <div className={`${panel} space-y-3`}>
    <p>{sessionError || 'Sign in with your ChessBadger player name to import and practice mistakes from your games.'}</p>
    <a className="inline-block rounded-lg bg-amber-800 px-4 py-2 font-bold text-white" href="/players?return=%2Fmistake-library%2F">Sign in or claim a name</a>
  </div>
  return <SignedInLibrary key={player.slug} request={request} />
}
