import TrainingBoardSettings from './TrainingBoardSettings'
import PromotionDialog, { type PendingPromotion } from './PromotionDialog'
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { Chess, type Square } from 'chess.js'
import { Chessboard, ChessboardProvider, type Arrow } from 'react-chessboard'
import { BOARD_SQUARE_STYLES, BOARD_THEMES, BOARD_THEME_STORAGE_KEY, type BoardTheme } from '../lib/boardThemes'
import { isPieceTheme, PIECE_THEMES, PIECE_THEME_STORAGE_KEY, type PieceTheme } from '../lib/pieceThemes'
import { isUci, legalUci } from '../lib/mistakePgn'
import type { Color } from '../lib/mistakeLibrary'
import { caption, field, LibraryButton } from './MistakeControls'

function ParallelArrows({ id, arrows, color }: { id: string; arrows: Arrow[]; color: Color }) {
  const center = (square: string) => {
    const file = square.charCodeAt(0) - 'a'.charCodeAt(0)
    const rank = Number(square[1]) - 1
    return color === 'w' ? [file + 0.5, 7.5 - rank] : [7.5 - file, rank + 0.5]
  }
  const [fromX, fromY] = center(arrows[0].startSquare)
  const [toX, toY] = center(arrows[0].endSquare)
  const dx = toX - fromX
  const dy = toY - fromY
  const length = Math.hypot(dx, dy)

  return <svg aria-hidden="true" viewBox="0 0 8 8" className="pointer-events-none absolute inset-0 z-20 size-full">
    {arrows.map((arrow, index) => {
      const markerId = `${id}-parallel-arrow-${index}`
      const lane = index === 0 ? -0.19 : 0.19
      const x = -dy / length * lane
      const y = dx / length * lane
      return <g key={markerId}>
        <marker id={markerId} viewBox="0 0 5 6" refX="4" refY="3" markerWidth="3" markerHeight="4" orient="auto">
          <path d="M0 0 L5 3 L0 6 Z" fill={arrow.color} />
        </marker>
        <line x1={fromX + x} y1={fromY + y} x2={toX + x - dx / length * 0.1} y2={toY + y - dy / length * 0.1}
          stroke={arrow.color} strokeWidth="0.095" markerEnd={`url(#${markerId})`} />
      </g>
    })}
  </svg>
}

export default function MistakePositionBoard({ fen, color, disabled = false, showInput = true, showSettings = false, evaluation, renderLayout, arrows, lastMove, highlight, onMove }: {
  showSettings?: boolean
  evaluation?: ReactNode
  highlight?: 'last' | 'miss' | 'correct'
  renderLayout?: (board: ReactNode, input: ReactNode) => ReactNode
  fen: string; color: Color; disabled?: boolean; showInput?: boolean; arrows?: Arrow[]; lastMove?: string; onMove: (uci: string) => void
}) {
  const id = useId()
  const [selected, setSelected] = useState('')
  const [promotion, setPromotion] = useState<PendingPromotion | null>(null)
  const [notation, setNotation] = useState('')
  const [error, setError] = useState('')
  const [board, setBoard] = useState<BoardTheme>('green')
  const [pieces, setPieces] = useState<PieceTheme>('default')
  const canMove = !disabled
  const game = useMemo(() => new Chess(fen), [fen])
  useEffect(() => {
    try {
      const theme = localStorage.getItem(BOARD_THEME_STORAGE_KEY)
      if (theme && Object.hasOwn(BOARD_THEMES, theme)) setBoard(theme as BoardTheme)
      const pieceTheme = localStorage.getItem(PIECE_THEME_STORAGE_KEY)
      if (isPieceTheme(pieceTheme)) setPieces(pieceTheme)
    } catch { /* Use site defaults. */ }
  }, [])
  useEffect(() => {
    setSelected('')
    setPromotion(null)
    setNotation('')
    setError('')
  }, [fen])
  const submit = (uci: string) => {
    if (!canMove) return false
    if (!legalUci(fen, uci)) {
      setError('Enter a legal move.')
      return false
    }
    setError('')
    setSelected('')
    setPromotion(null)
    setNotation('')
    onMove(uci)
    return true
  }
  const moveTo = (from: string, to: string | null) => {
    if (!canMove || !to) return false
    const moves = game.moves({ square: from as Square, verbose: true }).filter((move) => move.to === to)
    if (moves.length > 1 && moves.every((move) => move.promotion)) {
      setPromotion({ from, to })
      setError('')
    } else if (moves.length === 1) return submit(moves[0].lan)
    else setError('Choose a legal move.')
    return false
  }
  const theme = BOARD_THEMES[board]
  const visibleArrows = selected || promotion ? undefined : arrows
  // Distinct promotions can share a path. The board library keys arrows by their endpoints.
  const parallel = visibleArrows?.length === 2 && visibleArrows[0].startSquare === visibleArrows[1].startSquare
    && visibleArrows[0].endSquare === visibleArrows[1].endSquare ? visibleArrows : undefined

  const moveArrow = isUci(lastMove) && lastMove.slice(0, 2) !== lastMove.slice(2, 4)
    ? { startSquare: lastMove.slice(0, 2), endSquare: lastMove.slice(2, 4), color: '#e58b09' }
    : undefined
  const comparison = parallel ? undefined : visibleArrows
  const tint = highlight === 'miss' ? '#f05252' : highlight === 'correct' ? '#38d97c' : '#ffda27'
  const highlights = highlight && moveArrow ? Object.fromEntries(
    [moveArrow.startSquare, moveArrow.endSquare].map((square, i) => [
      square, { ...BOARD_SQUARE_STYLES[board][square], boxShadow: 'inset 0 0 0 100px ' + tint + (i ? '99' : '70') },
    ]),
  ) : {}
  const boardArrows = moveArrow && !highlight ? [moveArrow, ...(comparison ?? [])] : comparison

  const input = showInput && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
      event.preventDefault()
      const uci = notation.trim().toLowerCase()
      if (/^[a-h][1-8][a-h][1-8]$/.test(uci)) moveTo(uci.slice(0, 2), uci.slice(2))
      else submit(uci)
    }}>
      <label className={caption}>Enter move (UCI)
        <input className={field} placeholder="e2e4" maxLength={5} value={notation} disabled={disabled}
          onChange={(event) => setNotation(event.target.value)} />
      </label>
      <LibraryButton type="submit" disabled={disabled || !notation.trim()}>Play move</LibraryButton>
    </form>

  const savePreference = (key: string, value: string) => {
    try { localStorage.setItem(key, value) } catch { /* Keep the in-page setting. */ }
  }
  const boardView = <div className="w-full min-w-0 space-y-3">
    <div className="flex items-stretch gap-2">
      {evaluation}
      <div role="group" aria-label={moveArrow ? `Interactive chessboard, last move ${moveArrow.startSquare} to ${moveArrow.endSquare}` : 'Interactive chessboard'} className="relative min-w-0 flex-1 overflow-hidden rounded-xl">
        <ChessboardProvider options={{
          id, position: fen, boardOrientation: color === 'b' ? 'black' : 'white',
          allowDragging: canMove, allowDrawingArrows: false, arrows: boardArrows, animationDurationInMs: 0,
          canDragPiece: ({ square }) => Boolean(canMove && square && game.get(square as Square)?.color === game.turn()),
          squareStyles: { ...BOARD_SQUARE_STYLES[board], ...highlights, ...(selected ? { [selected]: { boxShadow: 'inset 0 0 0 4px #b45309' } } : {}) },
          pieces: PIECE_THEMES[pieces].pieces, lightSquareStyle: theme.light, darkSquareStyle: theme.dark,
          lightSquareNotationStyle: { color: theme.lightNotation }, darkSquareNotationStyle: { color: theme.darkNotation },
          onPieceDrop: ({ sourceSquare, targetSquare }) => moveTo(sourceSquare, targetSquare),
          onSquareClick: ({ square }) => {
            if (!canMove) return
            if (square === selected) setSelected('')
            else if (game.get(square as Square)?.color === game.turn()) setSelected(square)
            else if (selected) moveTo(selected, square)
          },
        }}><Chessboard /></ChessboardProvider>
        {parallel && <ParallelArrows id={id} arrows={parallel} color={color} />}
      </div>
    </div>
    {showSettings && <TrainingBoardSettings
      boardTheme={board}
      pieceTheme={pieces}
      updateBoardTheme={(theme) => {
        setBoard(theme)
        savePreference(BOARD_THEME_STORAGE_KEY, theme)
      }}
      updatePieceTheme={(theme) => {
        setPieces(theme)
        savePreference(PIECE_THEME_STORAGE_KEY, theme)
      }}
    />}
    {promotion && <PromotionDialog move={promotion} theme={pieces} onCancel={() => setPromotion(null)}
      onChoose={(piece) => submit(promotion.from + promotion.to + piece)} />}
    {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
  </div>
  return renderLayout ? renderLayout(boardView, input) : (
    <div className="w-full max-w-[34rem] space-y-3">{boardView}{input}</div>
  )
}
