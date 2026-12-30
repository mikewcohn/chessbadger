import { useEffect, useMemo, useState } from 'react'
import { Chess, type Square } from 'chess.js'
import { Chessboard, ChessboardProvider } from 'react-chessboard'
import { BOARD_SQUARE_STYLES, BOARD_THEMES, BOARD_THEME_STORAGE_KEY, type BoardTheme } from '../lib/boardThemes'
import { isPieceTheme, PIECE_THEMES, PIECE_THEME_STORAGE_KEY, type PieceTheme } from '../lib/pieceThemes'
import { colors, mistakeTypes, thinkingErrors, type Detail } from '../lib/mistakeLibrary'
import { legalUci } from '../lib/mistakePgn'
import type { PracticeSummary, PracticeView } from '../lib/mistakeClient'
import { caption, field, LibraryButton, panel } from './MistakeControls'
import PgnViewer from './PgnViewer'

export function SolutionDetails({ detail }: { detail: Detail }) {
  const best = detail.answers.find((answer) => answer.points > 0)
  return <div className="min-w-0 space-y-3">
    <div className="grid gap-2 text-sm sm:grid-cols-2">
      <p>Played <strong>{detail.playedSan ?? 'Unknown'}</strong></p>
      <p>Best move <strong>{best?.san ?? 'Unknown'}</strong></p>
      <p>Mistake type <strong>{mistakeTypes[detail.type as keyof typeof mistakeTypes] ?? 'Unclassified'}</strong></p>
      <p>Thinking error <strong>{thinkingErrors[detail.thinking as keyof typeof thinkingErrors] ?? 'Unclassified'}</strong></p>
    </div>
    {detail.prompt && <p className="break-words">{detail.prompt}</p>}
    {detail.answers.length > 0 && <ul className="space-y-1 text-sm">
      {detail.answers.map((answer) => <li key={answer.uci} className="break-words">
        <strong>{answer.san}</strong> · {answer.points > 0 ? 'Credited' : 'Rejected'}
        {answer.feedback && ` · ${answer.feedback}`}
        {answer.line.length > 1 && <span className="block text-stone-700">{answer.line.join(' ')}</span>}
      </li>)}
    </ul>}
  </div>
}

export function SourceGame({ detail }: { detail: Detail }) {
  const { metadata } = detail
  const [open, setOpen] = useState(false)
  return <details className="min-w-0 rounded-xl border border-stone-200 p-3" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-bold">{detail.standalone ? 'Inspect source position' : 'Inspect source game'}</summary>
    {open && <SourceGameContents detail={detail} title={`${metadata.white || 'Unknown'} vs. ${metadata.black || 'Unknown'}`} />}
  </details>
}

function SourceGameContents({ detail, title }: { detail: Detail; title: string }) {
  const { metadata } = detail
  return <div className="mt-3 min-w-0 space-y-3">
    <p className="break-words">{title} · {detail.date ?? 'Unknown date'} · {metadata.result || 'Unknown result'}</p>
    {metadata.site && <p className="break-words text-sm text-stone-600">{metadata.site}</p>}
    <PgnViewer pgn={detail.raw} initialPly={detail.gameFocus} initialOrientation={detail.color === 'b' ? 'black' : 'white'} />
    <details><summary className="cursor-pointer text-sm font-bold">Source PGN</summary>
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all text-xs">{detail.raw}</pre>
    </details>
  </div>
}

function PracticeBoard({ view, busy, onMove }: { view: PracticeView; busy: boolean; onMove: (uci: string) => void }) {
  const [selected, setSelected] = useState('')
  const [promotion, setPromotion] = useState<string[]>([])
  const [notation, setNotation] = useState('')
  const [error, setError] = useState('')
  const [board, setBoard] = useState<BoardTheme>('green')
  const [pieces, setPieces] = useState<PieceTheme>('default')
  const canMove = !view.outcome && !busy
  const game = useMemo(() => new Chess(view.fen), [view.fen])
  useEffect(() => {
    try {
      const theme = localStorage.getItem(BOARD_THEME_STORAGE_KEY)
      if (theme && Object.hasOwn(BOARD_THEMES, theme)) setBoard(theme as BoardTheme)
      const pieceTheme = localStorage.getItem(PIECE_THEME_STORAGE_KEY)
      if (isPieceTheme(pieceTheme)) setPieces(pieceTheme)
    } catch { /* Use site defaults. */ }
  }, [])
  const submit = (uci: string) => {
    if (!canMove) return
    if (!legalUci(view.fen, uci)) { setError('Enter a legal move. Include q, r, b or n for promotion.'); return }
    setError('')
    setSelected('')
    setPromotion([])
    setNotation('')
    onMove(uci)
  }
  const moveTo = (from: string, to: string | null) => {
    if (!canMove || !to) return false
    const moves = game.moves({ square: from as Square, verbose: true }).filter((move) => move.to === to)
    if (moves.length > 1 && moves.every((move) => move.promotion)) {
      setPromotion(moves.map((move) => move.lan))
      setError('')
    } else if (moves.length === 1) submit(moves[0].lan)
    else if (from !== to) setError('Choose a legal move.')
    // The server supplies the new board only after a credited move or reveal.
    return false
  }
  const theme = BOARD_THEMES[board]

  return <div className="w-full max-w-[34rem] space-y-3">
    <div role="group" aria-label="Interactive chessboard" className="overflow-hidden rounded-xl">
      <ChessboardProvider options={{
        id: 'mistake-practice-board', position: view.fen, boardOrientation: view.color === 'b' ? 'black' : 'white',
        allowDragging: canMove, allowDrawingArrows: false, animationDurationInMs: 0,
        canDragPiece: ({ square }) => Boolean(canMove && square && game.get(square as Square)?.color === view.color),
        squareStyles: { ...BOARD_SQUARE_STYLES[board], ...(selected ? { [selected]: { boxShadow: 'inset 0 0 0 4px #b45309' } } : {}) },
        pieces: PIECE_THEMES[pieces].pieces, lightSquareStyle: theme.light, darkSquareStyle: theme.dark,
        lightSquareNotationStyle: { color: theme.lightNotation }, darkSquareNotationStyle: { color: theme.darkNotation },
        onPieceDrop: ({ sourceSquare, targetSquare }) => moveTo(sourceSquare, targetSquare),
        onSquareClick: ({ square }) => {
          if (!canMove) return
          if (square === selected) setSelected('')
          else if (game.get(square as Square)?.color === view.color) setSelected(square)
          else if (selected) moveTo(selected, square)
        },
      }}><Chessboard /></ChessboardProvider>
    </div>
    {promotion.length > 0 && <fieldset className="flex flex-wrap gap-2">
      <legend className="text-sm font-bold">Promote pawn to</legend>
      {promotion.map((uci) => <LibraryButton key={uci} onClick={() => submit(uci)}>
        {{ q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' }[uci[4]]}
      </LibraryButton>)}
      <LibraryButton onClick={() => setPromotion([])}>Cancel</LibraryButton>
    </fieldset>}
    {!view.outcome && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); submit(notation.trim().toLowerCase()) }}>
      <label className={caption}>Enter move (UCI)
        <input className={field} placeholder="e2e4" maxLength={5} value={notation} disabled={busy}
          onChange={(event) => setNotation(event.target.value)} />
      </label>
      <LibraryButton type="submit" disabled={busy || !notation.trim()}>Play move</LibraryButton>
    </form>}
    {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
  </div>
}

export default function MistakePractice({ view, busy, step }: {
  view: PracticeView; busy: boolean; step: (step: string, uci?: string) => void
}) {
  return <section className={`${panel} space-y-4`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-bold">Position {view.number} of {view.total}</h2>
      <LibraryButton onClick={() => step('end')} disabled={busy}>End session</LibraryButton>
    </div>
    <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <PracticeBoard key={view.number} view={view} busy={busy} onMove={(uci) => step('move', uci)} />
      <div className="min-w-0 space-y-3">
        <p className="font-bold">{colors[view.color]} to move</p>
        <p>Find a good move from this position.</p>
        {view.visibleHints.map((hint) => <p key={hint.number} className="break-words rounded-lg bg-amber-50 p-3"><strong>Hint {hint.number}</strong> · {hint.text}</p>)}
        <div role="status" aria-live="polite">
          {view.outcome === 'solved' && <p className="font-bold text-emerald-800">Correct.</p>}
          {view.outcome === 'revealed' && <p className="font-bold">Solution revealed.</p>}
          {view.feedback && <p className="break-words">{view.feedback}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {!view.outcome && view.nextHint !== null && <LibraryButton disabled={busy} onClick={() => step('hint')}>Hint {view.nextHint}</LibraryButton>}
          {!view.outcome && view.feedback && <LibraryButton disabled={busy} onClick={() => step('retry')}>Retry</LibraryButton>}
          {!view.outcome && <LibraryButton disabled={busy} onClick={() => step('reveal')}>Show solution</LibraryButton>}
          {view.outcome && <LibraryButton primary disabled={busy} onClick={() => step('next')}>{view.number < view.total ? 'Next' : 'Finish'}</LibraryButton>}
        </div>
        {view.detail && <SolutionDetails detail={view.detail} />}
      </div>
    </div>
    {view.detail && <SourceGame detail={view.detail} />}
  </section>
}

export function SessionSummary({ summary, close }: { summary: PracticeSummary; close: () => void }) {
  return <section className={`${panel} space-y-3`}>
    <h2 className="text-xl font-bold">Practice summary</h2>
    <p>{summary.solved} of {summary.total} solved · {summary.firstTry} first-try successes · {summary.hints} {summary.hints === 1 ? 'hint' : 'hints'} used · {summary.reveals} {summary.reveals === 1 ? 'solution' : 'solutions'} revealed</p>
    <LibraryButton primary onClick={close}>Back to library</LibraryButton>
  </section>
}
