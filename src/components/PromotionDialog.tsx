import { createPortal } from 'react-dom'
import { useEffect, useId, useRef } from 'react'
import { PIECE_THEMES, type PieceTheme } from '../lib/pieceThemes'
import type { Promotion } from '../lib/pseudoLegalMove'

export type PendingPromotion = { from: string; to: string }

const choices = [
  ['q', 'Queen'], ['r', 'Rook'], ['b', 'Bishop'], ['n', 'Knight'],
] as const

export default function PromotionDialog({ move, theme, onChoose, onCancel }: {
  move: PendingPromotion
  theme: PieceTheme
  onChoose: (piece: Promotion) => void
  onCancel: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const title = useId()
  const color = move.to[1] === '8' ? 'w' : 'b'
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])

  return createPortal(
    <dialog ref={ref} aria-labelledby={title} onCancel={onCancel} onKeyDown={(event) => event.stopPropagation()}
      className="m-auto w-[min(24rem,94vw)] rounded-2xl border border-stone-200 bg-white p-4 text-stone-950 shadow-xl backdrop:bg-stone-950/40">
      <h2 id={title} className="text-center text-lg font-bold">Promote pawn on {move.to}</h2>
      <div className="mt-4 grid grid-cols-4 gap-2">
        {choices.map(([piece, name]) => {
          const Piece = PIECE_THEMES[theme].pieces[color + piece.toUpperCase()]
          return (
            <button key={piece} type="button" onClick={() => onChoose(piece)}
              className="flex cursor-pointer flex-col items-center gap-1 rounded-xl border border-stone-300 bg-stone-50 py-2 text-sm font-bold hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-amber-700">
              <span aria-hidden="true" className="block size-11"><Piece /></span>
              {name}
            </button>
          )
        })}
      </div>
      <button type="button" onClick={onCancel} className="mt-2 min-h-11 w-full cursor-pointer font-bold text-amber-900 hover:underline">Cancel</button>
    </dialog>,
    document.body,
  )
}
