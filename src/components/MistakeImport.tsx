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
import { StockfishEngine } from '../lib/stockfishEngine'

type DraftRow = Question & { engineMove?: string; duplicate?: boolean; answer?: string; line?: string[]; continuation?: string; confirmedPlayed?: string }
type GameDraft = { moves: string; save: boolean; side: Color | ''; keepExisting: boolean; questions: DraftRow[] }

type Drafts = Record<number, GameDraft>

function importSide(game: NonNullable<PreviewGame['game']>, handle: string): GameDraft['side'] {
  if (game.side) return game.side
  const username = handle.trim().toLowerCase()
  if (!username) return ''
  const white = game.metadata.white.trim().toLowerCase() === username
  const black = game.metadata.black.trim().toLowerCase() === username
  if (white === black) return ''
  return white ? 'w' : 'b'
}

function mapQuestions(drafts: Drafts, change: (row: DraftRow) => DraftRow): Drafts {
  return Object.fromEntries(Object.entries(drafts).map(([index, draft]) => [
    index, { ...draft, questions: draft.questions.map(change) },
  ]))
}

function playedBest(row: DraftRow) {
  return row.kind !== 'practice' && !!row.engineMove && row.engineMove === (row.confirmedPlayed || row.played)
}

function selectedMistakes(draft: GameDraft) {
  if (!draft.save || !draft.side) return []
  return draft.questions.filter(row => row.include && !row.duplicate && row.color === draft.side &&
    row.kind !== 'practice' && (row.kind === 'manual' || row.answers.some(answer => answer.points > 0)))
}

// Share one foreground engine across the batch. Editing a label or a PGN answer
// must not restart a search or change which move Stockfish actually preferred.
function useImportCheck(fen: string | undefined, setDrafts: React.Dispatch<React.SetStateAction<Drafts>>) {
  const engine = useRef<StockfishEngine | null>(null)
  const [paused, pause] = useState('')
  const active = !!fen && !paused
  useEffect(() => {
    if (!active) return
    try {
      engine.current = new StockfishEngine()
    } catch {
      pause('Stockfish is unavailable.')
    }
    return () => {
      engine.current?.terminate()
      engine.current = null
    }
  }, [active])

  useEffect(() => {
    const worker = engine.current
    if (!active || !worker || !fen) return
    let canceled = false
    const timer = setTimeout(() => pause('Stockfish timed out.'), 12_000)
    void worker.analyze(fen, 650).then(result => {
      if (canceled) return
      if (!result || !legalLine(fen, result.line, result.move)) {
        pause('Stockfish could not verify this position.')
        return
      }
      setDrafts(previous => mapQuestions(previous, row => {
        if (row.fen !== fen || row.kind === 'practice' || row.duplicate || row.engineMove) return row
        const checked = { ...row, engineMove: result.move }
        if (row.kind !== 'manual' || row.answer !== undefined) return checked
        return { ...checked, answer: result.move, line: result.line, continuation: result.line.slice(1).join(' ') }
      }))
    }).catch(() => {
      if (!canceled) pause('Stockfish is unavailable.')
    }).finally(() => clearTimeout(timer))
    return () => {
      canceled = true
      clearTimeout(timer)
      worker.stop()
    }
  }, [fen, active, setDrafts])
  return { checking: active, paused, pause }
}

function QuestionEditor({ row, side, wide, previousMove, onChange }: { row: DraftRow; previousMove?: string; side: GameDraft['side']; wide: boolean; onChange: (patch: Partial<DraftRow>) => void }) {
  const best = row.answers.find((answer) => answer.points > 0)
  const manual = row.kind === 'manual'
  const answerLabel = manual ? 'Answer' : 'PGN answer'
  const proposed = manual && legalUci(row.fen, row.answer)
  const line = proposed && legalLine(row.fen, row.line ?? [proposed.lan], proposed.lan)
  const played = legalUci(row.fen, row.confirmedPlayed || row.played)
  const confirmMove = row.kind === 'standalone' && !row.played && (
    <label className={caption}>Confirm played move in UCI (optional)
      <input className={field} placeholder="e7e5" maxLength={5} value={row.confirmedPlayed ?? ''} onChange={(event) =>
        onChange({ confirmedPlayed: event.target.value.trim().toLowerCase() })} />
      {row.confirmedPlayed && !played && <span className="text-rose-800">Enter a legal move from this position.</span>}
    </label>
  )
  if (playedBest(row) && side === row.color) {
    return <li className="space-y-2 rounded-lg bg-stone-50 p-3 text-sm text-stone-700">
      <p><strong>{moveLabel(row)} · {played?.san}</strong> matches Stockfish’s first choice and will be skipped.</p>
      {confirmMove}
    </li>
  }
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
      <MistakeReviewBoard fen={row.fen} color={row.color} previousMove={previousMove} wide={wide} showMoveArrows played={played} answerLabel={answerLabel}
        best={proposed || legalUci(row.fen, best?.uci)} />
      <div className="min-w-0 space-y-2">
        <p className="text-sm">Played <strong>{played?.san ?? row.playedSan ?? 'Unknown'}</strong> · {answerLabel} <strong>{proposed ? proposed.san : best?.san ?? 'Unavailable'}</strong>
          {row.answers.filter((answer) => answer.points > 0).length > 1 && ` · Also credited: ${row.answers.filter((answer) => answer.points > 0 && answer !== best).map((answer) => answer.san).join(', ')}`}
        </p>
        {row.warnings.map((warning) => <p key={warning} className="text-sm text-amber-900">{warning}</p>)}
        {row.conflict && <p className="text-sm font-bold text-amber-900">{row.conflict}</p>}
        {confirmMove}
        {!row.duplicate && row.kind !== 'practice' && <label className={caption}>Comment (optional)
          <textarea className={field} rows={2} maxLength={4000} value={row.notes ?? ''}
            onChange={(event) => onChange({ notes: event.target.value })} />
        </label>}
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
  const [notice, setNotice] = useState('')
  const changeRow = (ply: number, patch: Partial<DraftRow>) => update((prev) => ({
    ...prev, questions: prev.questions.map((row) => row.ply === ply ? { ...row, ...patch } : row),
  }))

  const addMoves = () => {
    setNotice('')
    if (!draft.side) return setNotice('Choose your color first.')
    const rows: DraftRow[] = []
    const text = draft.moves.trim()
    // Preserve the original shorthand for a single list of bare move numbers.
    const lines = /^\d+(?:[ ,\t]+\d+)*$/.test(text) ? text.split(/[ ,\t]+/) : text.split('\n')
    for (const [index, line] of lines.entries()) {
      if (!line.trim()) continue
      const match = /^([1-9]\d{0,4})(?:\s+(.+))?$/.exec(line.trim())
      if (!match) return setNotice(`Start line ${index + 1} with a move number, followed by an optional comment.`)
      const number = Number(match[1])
      const notes = match[2] ?? ''
      if (notes.length > 4000) return setNotice(`Keep the comment for move ${number} to 4,000 characters or fewer.`)
      const position = game.positions.find(pos => pos.color === draft.side && pos.moveNumber === number)
      if (!position) return setNotice(`You did not play move ${number} as ${colors[draft.side]} in this game.`)
      if (draft.questions.some(row => row.ply === position.ply))
        return setNotice(`Move ${number} is already in the review. Remove that line before adding more moves.`)
      if (rows.some(row => row.ply === position.ply)) return setNotice(`Combine your comments for move ${number} on one line.`)
      rows.push({ ...manualQuestion(position), notes })
    }
    if (draft.questions.length + rows.length > importLimits.positions) { setNotice('Select at most 80 positions per game.'); return }
    update((prev) => ({ ...prev, moves: '', questions: [...prev.questions, ...rows] }))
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
      {!(game.standalone && draft.questions.some(playedBest)) && <label className="flex items-center gap-2 text-sm font-bold">
        <input type="checkbox" checked={draft.save} disabled={Boolean(item.conflict)}
          onChange={(event) => update((prev) => ({ ...prev, save: event.target.checked }))} /> {game.standalone ? 'Save training position' : 'Save reviewed game'}
      </label>}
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
      <label className={`${caption} min-w-0 flex-auto`}>Add my move numbers
        <span className="block font-normal">Enter one move number per line, followed by an optional comment.</span>
        <textarea className={`${field} mt-1 font-normal`} rows={4} placeholder={'25 I missed a chance to win a pawn with Rxf2\n48'}
          value={draft.moves} onChange={(event) => {
            const moves = event.target.value
            setNotice('')
            update(prev => ({ ...prev, moves }))
          }} />
      </label>
      <LibraryButton onClick={addMoves} disabled={!draft.moves.trim() || !draft.save}>Add and analyze</LibraryButton>
    </div>}
    {notice && <p role="status" className="text-sm text-amber-900">{notice}</p>}
  </article>
}

export default function MistakeImport({ request, handle, onClose, onSaved }: {
  request: LibraryRequest; handle: string; onClose: () => void; onSaved: (report: ImportReport) => void
}) {
  const [files, setFiles] = useState<ImportFile[]>([])
  const [items, setItems] = useState<PreviewGame[]>([])
  const [drafts, setDrafts] = useState<Drafts>({})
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
        moves: '', save: !item.conflict && !item.inBatch, side: importSide(item.game, handle), questions: item.game.questions, keepExisting: false,
      }]] : [])))
    } catch (caught) { if (!controller.signal.aborted) setError(errorMessage(caught)) }
    finally { if (!controller.signal.aborted) setBusy(false) }
  }

  const mistakes = Object.values(drafts).flatMap(selectedMistakes)
  const candidates = mistakes.filter(row => row.played || legalUci(row.fen, row.confirmedPlayed))
  const unchecked = candidates.filter(row => !row.engineMove)
  const matches = candidates.filter(playedBest)
  const { checking, paused, pause } = useImportCheck(unchecked[0]?.fen, setDrafts)
  const selection: GameChoice[] = Object.entries(drafts).flatMap(([index, draft]) => {
    if (!draft.save || !draft.side) return []
    const rows: Choice[] = draft.questions.flatMap((row) => {
      if (!row.include || row.color !== draft.side || row.duplicate || playedBest(row)) return []
      if (row.kind === 'manual' && (!row.answer || !legalLine(row.fen, row.line ?? [row.answer], row.answer))) return []
      if (row.kind !== 'manual' && !row.answers.some((answer) => answer.points > 0)) return []
      return [{
        ply: row.ply, type: row.type, thinking: row.thinking, notes: row.notes,
        ...(row.confirmedPlayed ? { played: row.confirmedPlayed } : {}),
        ...(row.kind === 'manual' ? { answer: row.answer, line: row.line, hints: row.hints } : {}),
      }]
    })
    if (!rows.length && items[Number(index)]?.game?.standalone) return []
    const skippedPlies = draft.questions.filter(row => row.color === draft.side && row.kind === 'manual' &&
      !rows.some(saved => saved.ply === row.ply)).map(row => row.ply)
    return [{ index: Number(index), side: draft.side, rows, skippedPlies, keepExisting: draft.keepExisting }]
  })
  const save = async () => {
    setError('')
    setBusy(true)
    try {
      const report = await request<ImportReport>({ action: 'import', files, selection })
      // The importer already counts omitted PGN questions. Manually added moves
      // are only in this preview, so include their skips once in the total.
      onSaved({
        ...report,
        positionsSkipped: report.positionsSkipped + matches.filter(row => row.kind === 'manual').length,
        stockfishSkipped: candidates.length > unchecked.length ? matches.length : undefined,
      })
    } catch (caught) { setError(errorMessage(caught)); setBusy(false) }
  }
  const changeFiles = (list: FileList | null) => { if (list) void upload(Array.from(list)) }
  const standalone = new Set(items.filter(item => item.game?.standalone).map(item => item.index))
  const gameTotal = items.filter(item => item.game && !item.game.standalone).length
  const selectedGames = selection.filter(item => !standalone.has(item.index)).length
  const selectedPositions = selection.reduce((sum, game) => sum + game.rows.length, 0)
  const pendingMoves = Object.values(drafts).some(draft => draft.save && draft.moves.trim())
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
      <p aria-live="polite">
        {libraryCount(gameTotal, items.reduce((sum, item) => sum + (item.game?.questions.length ?? 0), 0))} found
        {' · '}<strong>{positionCount(selectedPositions)} selected</strong>
        {' · '}{items.filter((item) => item.error).length} skipped or invalid
      </p>
      {items.map((item) => item.game
        ? <GameReview key={item.index} item={item} game={item.game} wide={wide} draft={drafts[item.index]} update={(fn) =>
          setDrafts((previous) => ({ ...previous, [item.index]: fn(previous[item.index]) }))} />
        : <p key={item.index} role="alert" className="break-words rounded-lg bg-rose-50 p-3 text-rose-900">{item.file} · PGN entry {item.number} · {item.error}</p>)}
      <div aria-live="polite" className="space-y-2 text-sm">
        {checking && <div className="flex flex-wrap items-center gap-2">
          <span>Stockfish is checking move {candidates.length - unchecked.length + 1} of {candidates.length}…</span>
          <LibraryButton onClick={() => pause('Check stopped.')}>Stop checking</LibraryButton>
        </div>}
        {paused && unchecked.length > 0 && <div className="space-y-2 text-amber-900">
          <p>{paused} {unchecked.length} unchecked. You can save without checking or enter missing answers manually.</p>
          <LibraryButton onClick={() => pause('')}>Retry check</LibraryButton>
        </div>}
        {mistakes.length > candidates.length && <p>Enter the original move to check standalone positions with unknown moves.</p>}
      </div>
      {needsColor && <p className="text-sm text-amber-900">Choose your color for each game you want to save.</p>}
      {pendingMoves && <p className="text-sm">Select Add and analyze or clear the move numbers before saving.</p>}
      <LibraryButton primary disabled={busy || checking || pendingMoves || needsColor || (!selectedGames && !selectedPositions && !matches.length)} onClick={() => void save()}>
        {busy ? 'Saving…' : !selection.length ? 'Finish import' : `Save ${selectedGames ? selectedGames + ' reviewed game' + (selectedGames === 1 ? '' : 's') + ' and ' : ''}${positionCount(selectedPositions)}`}
      </LibraryButton>
    </div>}
  </section>
}
