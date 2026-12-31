import { shortDate } from '../lib/reportDates'
import { useEffect, useRef, useState } from 'react'
import { caption, field, LabelSelect, LibraryButton, panel } from './MistakeControls'
import { errorMessage, type ImportReport, type LibraryRequest, type PreviewGame } from '../lib/mistakeClient'
import {
  colors, importLimits, libraryCount, positionCount, mistakeTypes, moveLabel, thinkingErrors,
  type Choice, type Color, type GameChoice, type ImportFile, type Question,
} from '../lib/mistakeLibrary'
import { legalLine, legalUci, manualQuestion } from '../lib/mistakePgn'
import MistakeReviewBoard from './MistakeReviewBoard'
import type { StockfishEngine } from '../lib/stockfishEngine'

type DraftRow = Question & { duplicate?: boolean; answer?: string; line?: string[]; continuation?: string; confirmedPlayed?: string }
type GameDraft = { save: boolean; side: Color | ''; keepExisting: boolean; questions: DraftRow[] }

function QuestionEditor({ row, side, wide, previousMove, onChange }: { row: DraftRow; previousMove?: string; side: GameDraft['side']; wide: boolean; onChange: (patch: Partial<DraftRow>) => void }) {
  const best = row.answers.find((answer) => answer.points > 0)
  const manual = row.kind === 'manual'
  const proposed = manual && legalUci(row.fen, row.answer)
  const line = proposed && legalLine(row.fen, row.line ?? [proposed.lan], proposed.lan)
  const played = legalUci(row.fen, row.confirmedPlayed || row.played)
  const valid = manual ? Boolean(line) : Boolean(best)
  const allowed = Boolean(side && row.color === side && valid && !row.duplicate)
  return <li className="min-w-0 space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <label className="flex items-center gap-2 font-bold">
        <input type="checkbox" disabled={!allowed} checked={allowed && row.include}
          onChange={(event) => onChange({ include: event.target.checked })} />
        Include {moveLabel(row)}
      </label>
      <span className="text-sm text-stone-600">
        {row.duplicate ? 'Already saved' : ({ log: 'Log', practice: 'Practice only', unlabelled: 'Review labels', standalone: 'Standalone', manual: 'Extra position' })[row.kind]}
      </span>
    </div>
    <div className="grid min-w-0 items-start gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)] lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
      <MistakeReviewBoard fen={row.fen} color={row.color} previousMove={previousMove} wide={wide} showMoveArrows played={played}
        best={proposed || legalUci(row.fen, best?.uci)} />
      <div className="min-w-0 space-y-2">
        <p className="text-sm">Played <strong>{played?.san ?? row.playedSan ?? 'Unknown'}</strong> · Best answer <strong>{proposed ? proposed.san : best?.san ?? 'Unavailable'}</strong>
          {row.answers.filter((answer) => answer.points > 0).length > 1 && ` · Also credited: ${row.answers.filter((answer) => answer.points > 0 && answer !== best).map((answer) => answer.san).join(', ')}`}
        </p>
        {row.warnings.map((warning) => <p key={warning} className="text-sm text-amber-900">{warning}</p>)}
        {row.conflict && <p className="text-sm font-bold text-amber-900">{row.conflict}</p>}
        {row.kind === 'standalone' && !row.played && (
          <label className={caption}>Confirm played move in UCI (optional)
            <input className={field} placeholder="e7e5" maxLength={5} value={row.confirmedPlayed ?? ''} onChange={(event) =>
              onChange({ confirmedPlayed: event.target.value.trim().toLowerCase() })} />
            {row.confirmedPlayed && !played && <span className="text-rose-800">Enter a legal move from this position.</span>}
          </label>
        )}
        {manual && <>
          <div className="grid gap-2 lg:grid-cols-2">
            <label className={caption}>Best move in UCI
              <input className={field} placeholder="e7e5" maxLength={5} value={row.answer ?? ''} onChange={(event) =>
                onChange({ answer: event.target.value.trim().toLowerCase(), line: undefined, continuation: '' })} />
            </label>
            <label className={caption}>Continuation in UCI (optional)
              <input className={field} placeholder="Moves after the answer" maxLength={150} value={row.continuation ?? ''}
                onChange={(event) => onChange({
                  continuation: event.target.value,
                  line: [row.answer ?? '', ...event.target.value.toLowerCase().split(/\s+/).filter(Boolean)],
                })} />
            </label>
          </div>
          {line && <p className="text-sm">Verified line · {line.join(' ')}</p>}
          {row.answer && !line && <p className="text-sm text-rose-800">Check the answer and continuation for legal moves.</p>}
          <div className="grid gap-2 lg:grid-cols-2">
            <label className={caption}>Hint 1<input className={field} maxLength={4000} value={row.hints[0]}
              onChange={(event) => onChange({ hints: [event.target.value, row.hints[1]] })} /></label>
            <label className={caption}>Hint 2<input className={field} maxLength={4000} value={row.hints[1]}
              onChange={(event) => onChange({ hints: [row.hints[0], event.target.value] })} /></label>
          </div>
        </>}
        <div className="grid gap-2 lg:grid-cols-2">
          <LabelSelect name="Mistake type" value={row.type} onChange={(type) => onChange({ type })} options={mistakeTypes} />
          <LabelSelect name="Thinking error" value={row.thinking} onChange={(thinking) => onChange({ thinking })} options={thinkingErrors} />
        </div>
      </div>
    </div>
  </li>
}

function GameReview({ item, game, draft, wide, update }: {
  item: PreviewGame; game: NonNullable<PreviewGame['game']>; draft: GameDraft; wide: boolean
  update: (fn: (previous: GameDraft) => GameDraft) => void
}) {
  const [moves, setMoves] = useState('')
  const [notice, setNotice] = useState('')
  const [progress, setProgress] = useState('')
  const job = useRef<AbortController | null>(null)
  useEffect(() => () => job.current?.abort(), [])
  const changeRow = (ply: number, patch: Partial<DraftRow>) => update((prev) => ({
    ...prev, questions: prev.questions.map((row) => row.ply === ply ? { ...row, ...patch } : row),
  }))

  const addMoves = async () => {
    setNotice('')
    const numbers = [...new Set(moves.trim().split(/[\s,]+/))]
    if (!draft.side || numbers.some((number) => !/^[1-9]\d{0,4}$/.test(number))) {
      setNotice('Choose your color and enter move numbers such as 8, 11, 14.')
      return
    }
    const positions = numbers.map((number) => game.positions.find((pos) => pos.color === draft.side && pos.moveNumber === Number(number)))
    const missing = numbers.filter((_, index) => !positions[index])
    if (missing.length) { setNotice(`You did not play moves ${missing.join(', ')} as ${colors[draft.side]} in this game.`); return }
    const rows = positions.filter((position) => position && !draft.questions.some((row) => row.ply === position.ply))
      .flatMap((position) => position ? [manualQuestion(position)] : [])
    if (!rows.length) { setNotice('Those positions are already in the review.'); return }
    if (draft.questions.length + rows.length > importLimits.positions) { setNotice('Select at most 80 positions per game.'); return }
    update((prev) => ({ ...prev, questions: [...prev.questions, ...rows] }))
    setMoves('')
    const controller = new AbortController()
    job.current = controller
    let worker: StockfishEngine | undefined
    let timeout: ReturnType<typeof setTimeout> | undefined
    const stop = () => { worker?.terminate(); worker = undefined }
    controller.signal.addEventListener('abort', stop, { once: true })
    try {
      setProgress(`Analyzing 1 of ${rows.length}…`)
      const { StockfishEngine: Engine } = await import('../lib/stockfishEngine')
      if (controller.signal.aborted) return
      worker = new Engine()
      for (const [index, row] of rows.entries()) {
        setProgress(`Analyzing ${index + 1} of ${rows.length}…`)
        const result = await Promise.race([
          worker.analyze(row.fen, 650),
          new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new Error('Engine timed out.')), 12_000)
          }),
        ])
        clearTimeout(timeout)
        if (controller.signal.aborted) break
        if (result && legalLine(row.fen, result.line, result.move)) {
          update((prev) => ({
            ...prev, questions: prev.questions.map((item) =>
              item.ply === row.ply && !item.answer ? { ...item, answer: result.move, line: result.line, continuation: result.line.slice(1).join(' ') } : item),
          }))
        } else {
          setNotice('Stockfish did not return a usable line for every position. Enter any missing answers manually.')
        }
      }
    } catch {
      if (!controller.signal.aborted) setNotice('Stockfish is unavailable. Enter legal answers manually.')
    } finally {
      clearTimeout(timeout)
      stop()
      if (!controller.signal.aborted) setProgress('')
      if (job.current === controller) job.current = null
    }
  }

  return <article className="space-y-3 rounded-xl border border-stone-200 p-3 sm:p-4">
    <h3 className="break-words font-bold">{item.file} · {game.standalone ? 'Position' : 'Game'} {item.number} · {game.metadata.white || 'Unknown'} vs. {game.metadata.black || 'Unknown'}</h3>
    <p className="text-sm text-stone-600">
      {game.metadata.date ? shortDate(game.metadata.date) : 'Unknown date'} · {game.standalone ? 'Standalone position' : 'Full game'}
      {item.existing && ' · Already in the library'}{item.inBatch && ` · Also appears as entry ${item.inBatch} in this batch`}
    </p>
    {item.conflict && <p className="font-bold text-rose-800">{item.conflict} This entry will be skipped.</p>}
    {game.warnings.map((warning, index) => <p key={index} className="text-sm text-amber-900">{warning}</p>)}
    <div className="flex flex-wrap items-end gap-3">
      <label className="flex items-center gap-2 text-sm font-bold">
        <input type="checkbox" checked={draft.save} disabled={Boolean(item.conflict)}
          onChange={(event) => update((prev) => ({ ...prev, save: event.target.checked }))} /> {game.standalone ? 'Save training position' : 'Save reviewed game'}
      </label>
      <label className={caption}>My color
        <select className={field} aria-label="My color" value={draft.side} disabled={Boolean(game.side)} onChange={(event) => {
          const side = event.target.value as GameDraft['side']
          update((prev) => ({ ...prev, side }))
        }}>
          <option value="">Choose a color</option><option value="w">White</option><option value="b">Black</option>
        </select>
      </label>
    </div>
    {item.needsReview && <label className="flex items-center gap-2 text-sm text-amber-900">
      <input type="checkbox" checked={draft.keepExisting} onChange={(event) =>
        update((prev) => ({ ...prev, keepExisting: event.target.checked }))} />
      Keep saved positions and classifications if there is a conflict.
    </label>}
    {draft.questions.length > 0 && <ul className="grid gap-3">
      {draft.questions.map((row) => <QuestionEditor key={row.ply} previousMove={game.positions.find((p) => p.ply === row.ply - 1)?.played ?? undefined} row={row} side={draft.side} wide={wide} onChange={(patch) => changeRow(row.ply, patch)} />)}
    </ul>}
    {!draft.questions.length && <p className="text-sm">No training questions in this game.</p>}
    {!game.standalone && <div className="flex flex-wrap items-end gap-2">
      <label className={caption}>Add my move numbers
        <input className={field} placeholder="8, 11, 14, 15" maxLength={400} value={moves} disabled={Boolean(progress)}
          onChange={(event) => setMoves(event.target.value)} />
      </label>
      <LibraryButton onClick={() => void addMoves()} disabled={!moves.trim() || Boolean(progress)}>Add and analyze</LibraryButton>
      {progress && <LibraryButton onClick={() => {
        job.current?.abort(); setProgress(''); setNotice('Analysis canceled. Enter any remaining answers manually.')
      }}>Cancel analysis</LibraryButton>}
    </div>}
    {progress && <p role="status">{progress}</p>}
    {notice && <p role="status" className="text-sm text-amber-900">{notice}</p>}
  </article>
}

export default function MistakeImport({ request, onClose, onSaved }: {
  request: LibraryRequest; onClose: () => void; onSaved: (report: ImportReport) => void
}) {
  const [files, setFiles] = useState<ImportFile[]>([])
  const [items, setItems] = useState<PreviewGame[]>([])
  const [drafts, setDrafts] = useState<Record<number, GameDraft>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 48rem)').matches)
  useEffect(() => {
    const query = window.matchMedia('(min-width: 48rem)')
    const update = () => setWide(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])

  const upload = async (selected: File[]) => {
    if (!selected.length || busy) return
    setError('')
    if (selected.length > importLimits.files || selected.reduce((size, file) => size + file.size, 0) > importLimits.bytes) {
      setError('Select up to 12 files totaling 750 KB or less.')
      return
    }
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    try {
      const input = await Promise.all(selected.map(async (file): Promise<ImportFile> => {
        try {
          const pgn = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer())
          return { name: file.name, pgn }
        } catch { return { name: file.name, pgn: '' } }
      }))
      const preview = await request<{ games: PreviewGame[] }>({ action: 'preview', files: input }, controller.signal)
      setFiles(input)
      setItems(preview.games)
      setDrafts(Object.fromEntries(preview.games.flatMap((item) => item.game ? [[item.index, {
        save: !item.conflict && !item.inBatch, side: item.game.side, questions: item.game.questions, keepExisting: false,
      }]] : [])))
    } catch (caught) { if (!controller.signal.aborted) setError(errorMessage(caught)) }
    finally { if (!controller.signal.aborted) setBusy(false) }
  }

  const selection: GameChoice[] = Object.entries(drafts).flatMap(([index, draft]) => {
    if (!draft.save || !draft.side) return []
    const rows: Choice[] = draft.questions.flatMap((row) => {
      if (!row.include || row.color !== draft.side || row.duplicate) return []
      if (row.kind === 'manual' && (!row.answer || !legalLine(row.fen, row.line ?? [row.answer], row.answer))) return []
      if (row.kind !== 'manual' && !row.answers.some((answer) => answer.points > 0)) return []
      return [{
        ply: row.ply, type: row.type, thinking: row.thinking,
        ...(row.confirmedPlayed ? { played: row.confirmedPlayed } : {}),
        ...(row.kind === 'manual' ? { answer: row.answer, line: row.line, hints: row.hints } : {}),
      }]
    })
    if (!rows.length && items[Number(index)]?.game?.standalone) return []
    return [{ index: Number(index), side: draft.side, rows, keepExisting: draft.keepExisting }]
  })
  const save = async () => {
    setError('')
    setBusy(true)
    try {
      const report = await request<ImportReport>({ action: 'import', files, selection })
      onSaved(report)
    } catch (caught) { setError(errorMessage(caught)); setBusy(false) }
  }
  const changeFiles = (list: FileList | null) => { if (list) void upload(Array.from(list)) }
  const standalone = new Set(items.filter(item => item.game?.standalone).map(item => item.index))
  const gameTotal = items.filter(item => item.game && !item.game.standalone).length
  const selectedGames = selection.filter(item => !standalone.has(item.index)).length
  const selectedPositions = selection.reduce((sum, game) => sum + game.rows.length, 0)
  const needsColor = Object.values(drafts).some((draft) => draft.save && !draft.side)

  return <section className={panel} aria-labelledby="import-heading">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="import-heading" className="text-xl font-bold">Import PGN</h2>
      <LibraryButton onClick={onClose} disabled={busy && items.length > 0}>Cancel import</LibraryButton>
    </div>
    {error && <p role="alert" className="my-3 text-rose-800">{error}</p>}
    {!items.length ? <div className={`mt-4 rounded-xl border-2 border-dashed p-5 ${dragging ? 'border-amber-700 bg-amber-50' : 'border-stone-300 bg-stone-50'}`}
      onDragOver={(event) => { event.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)}
      onDrop={(event) => { event.preventDefault(); setDragging(false); changeFiles(event.dataTransfer.files) }}>
      <label className={caption}>Drop PGN files here or choose files
        <input type="file" className="mt-3 block max-w-full text-sm" accept=".pgn,application/x-chess-pgn,text/plain"
          multiple disabled={busy} onChange={(event) => { changeFiles(event.target.files); event.target.value = '' }} />
      </label>
      {busy && <p role="status" className="mt-2">Reading PGN entries…</p>}
    </div> : <div className="mt-4 space-y-4">
      <p aria-live="polite">{libraryCount(gameTotal, items.reduce((sum, item) => sum + (item.game?.questions.length ?? 0), 0))} found · {items.filter((item) => item.error).length} skipped or invalid</p>
      {items.map((item) => item.game
        ? <GameReview key={item.index} item={item} game={item.game} wide={wide} draft={drafts[item.index]} update={(fn) =>
          setDrafts((previous) => ({ ...previous, [item.index]: fn(previous[item.index]) }))} />
        : <p key={item.index} role="alert" className="break-words rounded-lg bg-rose-50 p-3 text-rose-900">{item.file} · PGN entry {item.number} · {item.error}</p>)}
      {needsColor && <p className="text-sm text-amber-900">Choose your color for each game you want to save.</p>}
      <LibraryButton primary disabled={busy || needsColor || (!selectedGames && !selectedPositions)} onClick={() => void save()}>
        {busy ? 'Saving…' : `Save ${selectedGames ? selectedGames + ' reviewed game' + (selectedGames === 1 ? '' : 's') + ' and ' : ''}${positionCount(selectedPositions)}`}
      </LibraryButton>
    </div>}
  </section>
}
