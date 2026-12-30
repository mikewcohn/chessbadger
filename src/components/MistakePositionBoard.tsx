import { useEffect, useId, useMemo, useState } from 'react'
import { Chess, type Square } from 'chess.js'
import { Chessboard, ChessboardProvider } from 'react-chessboard'
import { BOARD_SQUARE_STYLES, BOARD_THEMES, BOARD_THEME_STORAGE_KEY, type BoardTheme } from '../lib/boardThemes'
import { isPieceTheme, PIECE_THEMES, PIECE_THEME_STORAGE_KEY, type PieceTheme } from '../lib/pieceThemes'
import { legalUci } from '../lib/mistakePgn'
import type { Color } from '../lib/mistakeLibrary'
import { caption, field, LibraryButton } from './MistakeControls'

export default function MistakePositionBoard({ fen, color, disabled = false, showInput = true, onMove }: {
  fen: string; color: Color; disabled?: boolean; showInput?: boolean; onMove: (uci: string) => void
}) {
  const id = useId()
  const [selected, setSelected] = useState('')
  const [promotion, setPromotion] = useState<string[]>([])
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
  const submit = (uci: string) => {
    if (!canMove) return
    if (!legalUci(fen, uci)) { setError('Enter a legal move. Include q, r, b or n for promotion.'); return }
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
    return false
  }
  const theme = BOARD_THEMES[board]

  return <div className="w-full max-w-[34rem] space-y-3">
    <div role="group" aria-label="Interactive chessboard" className="overflow-hidden rounded-xl">
      <ChessboardProvider options={{
        id, position: fen, boardOrientation: color === 'b' ? 'black' : 'white',
        allowDragging: canMove, allowDrawingArrows: false, animationDurationInMs: 0,
        canDragPiece: ({ square }) => Boolean(canMove && square && game.get(square as Square)?.color === game.turn()),
        squareStyles: { ...BOARD_SQUARE_STYLES[board], ...(selected ? { [selected]: { boxShadow: 'inset 0 0 0 4px #b45309' } } : {}) },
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
    </div>
    {promotion.length > 0 && <fieldset className="flex flex-wrap gap-2">
      <legend className="text-sm font-bold">Promote pawn to</legend>
      {promotion.map((uci) => <LibraryButton key={uci} onClick={() => submit(uci)}>
        {{ q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' }[uci[4]]}
      </LibraryButton>)}
      <LibraryButton onClick={() => setPromotion([])}>Cancel</LibraryButton>
    </fieldset>}
    {showInput && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); submit(notation.trim().toLowerCase()) }}>
      <label className={caption}>Enter move (UCI)
        <input className={field} placeholder="e2e4" maxLength={5} value={notation} disabled={disabled}
          onChange={(event) => setNotation(event.target.value)} />
      </label>
      <LibraryButton type="submit" disabled={disabled || !notation.trim()}>Play move</LibraryButton>
    </form>}
    {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
  </div>
}
