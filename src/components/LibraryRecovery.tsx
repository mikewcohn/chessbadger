import { showDailyReviews } from '../lib/reviewSchedule'
import { localDateTime } from '../lib/reportDates'
import { libraryCount } from '../lib/mistakeLibrary'
import { useState, useEffect } from 'react'
import { errorMessage, type LibraryRequest } from '../lib/mistakeClient'
import { field, LibraryButton as Button } from './MistakeControls'

type Preview = {
  created: number
  ticket: string
  games: number
  counts: Record<string, number>
  conflictTypes: string[]
  session: string
  additions: number
  changes: number
  duplicates: number
  conflicts: number
  removals: number
  preserved: number
  analysis: Record<string, number>
}
type ExportInfo = { generated: number; bytes: number; generation: number }
const report = (p: Preview) =>
  [
    p.additions + ' additions',
    p.duplicates + ' exact duplicates',
    p.changes + ' updates',
    p.conflicts + ' conflicts',
    p.removals + ' removals',
    p.preserved - p.changes + ' retained',
  ].join(' · ')
export default function LibraryRecovery({
  onRecovery,
  request,
  handle,
  last,
}: {
  onRecovery: (open: boolean) => void
  request: LibraryRequest
  handle: string
  last?: ExportInfo
}) {
  const [info, setInfo] = useState(last)
  useEffect(() => () => onRecovery(false), [onRecovery])
  const [open, show] = useState(false)
  const setOpen = (value: boolean) => {
    show(value)
    onRecovery(value)
  }
  const [file, setFile] = useState<File>()
  const [replace, setReplace] = useState(false)
  const [incoming, setIncoming] = useState(false)
  const [schedule, setSchedule] = useState(false)
  const [stage, setStage] = useState<{ id: string; parts: number }>()
  const [preview, setPreview] = useState<Preview>()
  const [safety, setSafety] = useState('')
  const [ack, setAck] = useState(false)
  const [confirm, setConfirm] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState('')
  const send = <T,>(op: string, data = {}) => request<T>({ action: 'backup', op, ...data })
  const run = async (label: string, fn: () => Promise<void>) => {
    setStatus(label)
    setError('')
    setResult('')
    try {
      await fn()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setStatus('')
    }
  }
  const reset = () => {
    if (stage) void send('cancel', stage).catch(() => {})
    setStage(undefined)
    setPreview(undefined)
    setSafety('')
    setAck(false)
    setConfirm('')
    setError('')
  }
  const download = (protect = false) =>
    run('Generating complete backup…', async () => {
      const r = await send<{ file: { created: number }; safety: string; length: number }>('export', {
        ticket: protect ? preview?.ticket : undefined,
      })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([JSON.stringify(r.file)], { type: 'application/json' }))
      link.download =
        'ChessBadger-Mistake-Library-' + new Date(r.file.created).toISOString().replace(/[:.]/g, '-') + '.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
      setInfo({ generated: r.file.created, bytes: r.length, generation: 0 })
      setSafety(protect ? r.safety : '')
      setAck(false)
    })
  const options = { replace, incoming: !replace && incoming, schedule: !replace && schedule }
  const validate = () =>
    run('Reading file…', async () => {
      if (!file || !file.size || file.size > 12 * 1024 * 1024)
        throw Error('Choose a nonempty JSON file up to 12 MiB.')
      reset()
      const source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      const id = crypto.randomUUID()
      let parts = 0
      for (let offset = 0; offset < source.length; ) {
        let end = Math.min(source.length, offset + 240000)
        if (/[\ud800-\udbff]/.test(source[end - 1])) end--
        setStatus('Uploading ' + Math.floor((offset / source.length) * 100) + '%…')
        setStage({ id, parts: parts + 1 })
        await send('part', { id, part: parts++, value: source.slice(offset, end) })
        offset = end
      }
      setStatus('Checking integrity and comparing records…')
      setPreview(await send<Preview>('preview', { id, parts, ...options }))
    })
  const commit = () =>
    run('Restoring library…', async () => {
      const p = await send<Preview>('commit', {
        ...stage,
        ...options,
        ticket: preview?.ticket,
        safety,
        ack,
        confirm,
      })
      setResult(report(p))
      setStage(undefined)
      setOpen(false)
      setPreview(undefined)
      window.dispatchEvent(new CustomEvent('library-restored', { detail: report(p) }))
    })
  return (
    <fieldset className="space-y-3 border-t border-stone-200 pt-3 text-sm" disabled={!!status}>
      <p>
        Backups contain unencrypted private games, notes, coaching questions and history. Store a copy securely outside your account.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => download()}>Back Up Library</Button>
        {!open && (
          <Button
            onClick={() => {
              setOpen(true)
              setReplace(false)
              setIncoming(false)
              setSchedule(false)
            }}
          >
            Restore Library
          </Button>
        )}
        {info?.generated && (
          <span>
            Generated {localDateTime(info.generated)} · {info.bytes.toLocaleString()} bytes
          </span>
        )}
      </div>
      {open && (
        <div className="space-y-3 rounded-lg bg-stone-50 p-3">
          <strong>Restore to {handle}</strong>
          <label className="block">
            Library backup (JSON)
            <input
              type="file"
              className={field}
              accept=".json"
              onChange={(e) => {
                reset()
                setFile(e.target.files?.[0])
              }}
            />
          </label>
          <label className="block">
            <input
              type="radio"
              checked={!replace}
              onChange={() => {
                reset()
                setReplace(false)
              }}
            />{' '}
            Merge
          </label>
          <label className="block text-rose-900">
            <input
              type="radio"
              checked={replace}
              onChange={() => {
                reset()
                setReplace(true)
              }}
            />{' '}
            Replace my Mistake Library
          </label>
          {replace ? (
            <p>
              This removes all your current private games, analysis, mistakes, schedules, history, sets and
              preferences. Your sign-in and public puzzles stay intact.
            </p>
          ) : (
            <>
              <p>
                Keep current records on conflicts and combine distinct attempts. Newer completed analysis takes
                priority. Change these choices before previewing.
              </p>
              <label className="block">
                <input
                  type="checkbox"
                  checked={incoming}
                  onChange={() => {
                    reset()
                    setIncoming(!incoming)
                  }}
                />{' '}
                Prefer file notes, labels, retirement, sets, preferences and unfinished session
              </label>
              {showDailyReviews && <label className="block">
                <input
                  type="checkbox"
                  checked={schedule}
                  onChange={() => {
                    reset()
                    setSchedule(!schedule)
                  }}
                />{' '}
                Prefer file review dates and streaks
              </label>}
            </>
          )}
          <Button disabled={!file} onClick={validate}>
            Preview restore
          </Button>
          {preview && (
            <>
              <p>
                Version 3 · {localDateTime(preview.created)} · {libraryCount(preview.games, preview.counts.player_mistakes)} · {preview.counts.retired} retired ·{' '}
                {preview.counts.library_encounters} encounters · {preview.counts.attempts} attempts ·{' '}
                {preview.counts.library_sets} sets · {preview.analysis.complete} analyzed ·{' '}
                {preview.analysis.partial} partial · {preview.analysis.moves} analyzed moves ·{' '}
                {preview.analysis.stale} stale · {preview.analysis.outdated} outdated
              </p>
              <p>
                {report(preview)} · {preview.session}
              </p>
              {!!preview.conflicts && (
                <p>
                  Conflicting records in {preview.conflictTypes.map((t) => t.replaceAll('_', ' ')).join(', ')}.
                </p>
              )}
              {!!(preview.analysis.outdated + preview.analysis.stale) && <p>Some analysis needs to run again.</p>}
              {replace && (
                <>
                  <Button onClick={() => download(true)}>Download safety backup</Button>
                  <label className="block">
                    <input type="checkbox" disabled={!safety} checked={ack} onChange={() => setAck(!ack)} /> I
                    saved the safety backup
                  </label>
                  <label>
                    Type REPLACE to confirm
                    <input className={field} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                  </label>
                </>
              )}
              <Button primary disabled={replace && (!safety || !ack || confirm !== 'REPLACE')} onClick={commit}>
                Confirm restore to {handle}
              </Button>
            </>
          )}
          <Button
            onClick={() => {
              reset()
              setFile(undefined)
              setOpen(false)
            }}
          >
            Cancel restore
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-rose-800">
          {error}
        </p>
      )}
      <p role="status">{status || result}</p>
    </fieldset>
  )
}
