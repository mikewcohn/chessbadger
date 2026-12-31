import { useEffect, useRef, useState } from 'react'
import type { Move } from 'chess.js'
import type { Arrow } from 'react-chessboard'
import { colors, isColor, type Color } from '../lib/mistakeLibrary'
import { copyTextToClipboard } from '../lib/clipboard'
import { legalUci } from '../lib/mistakePgn'
import { LibraryButton } from './MistakeControls'
import MistakePositionBoard from './MistakePositionBoard'
import MistakePositionEvaluation from './MistakePositionEvaluation'

const playedColor = '#b91c1c'
const bestColor = '#047857'
const moveArrow = (move: Move, color: string): Arrow => ({ startSquare: move.from, endSquare: move.to, color })

function CopyFen({ position }: { position: string }) {
  const [status, setStatus] = useState('Copy FEN')
  const copy = async () => {
    setStatus('Copying…')
    setStatus(await copyTextToClipboard(position) ? 'FEN copied' : 'Copy failed')
  }
  return <LibraryButton onClick={copy} disabled={status === 'Copying…'} aria-live="polite">{status}</LibraryButton>
}

export default function MistakeReviewBoard({ fen, color, previousMove, played, best, wide, evaluate = false, showMoveArrows = false, answerLabel }: {
  fen: string; color: Color; previousMove?: string; played: Move | null; best: Move | null; wide: boolean; evaluate?: boolean; showMoveArrows?: boolean; answerLabel?: string
}) {
  const [showOnPhone, setShowOnPhone] = useState(false)
  const [moves, setMoves] = useState<Move[]>([])
  const [nearViewport, setNearViewport] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const show = wide || showOnPhone

  useEffect(() => {
    if (!show || !container.current) return
    if (typeof IntersectionObserver === 'undefined') {
      setNearViewport(true)
      return
    }
    const observer = new IntersectionObserver(([entry]) => setNearViewport(entry.isIntersecting), { rootMargin: '420px' })
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [show])

  const last = moves.at(-1)
  const sameMove = Boolean(showMoveArrows && played && best && played.lan === best.lan)
  const arrows = showMoveArrows && !last ? [
    ...(played && !sameMove ? [moveArrow(played, playedColor)] : []),
    ...(best ? [moveArrow(best, bestColor)] : []),
  ] : undefined
  const position = last?.after ?? fen
  const turn = position.split(' ')[1]
  const play = (uci: string) => {
    const move = legalUci(position, uci)
    if (move) setMoves([...moves, move])
  }

  return <div className="min-w-0">
    {!wide && <LibraryButton onClick={() => setShowOnPhone(!showOnPhone)} aria-expanded={showOnPhone}>
      {showOnPhone ? 'Hide board' : 'Show board'}
    </LibraryButton>}
    {show && <div className={`mt-2 w-full space-y-2 md:mt-0 ${evaluate ? 'max-w-[34rem]' : 'max-w-80'}`}>
      <div ref={container} className={nearViewport ? undefined : 'aspect-square rounded-xl bg-stone-200'}>
        {nearViewport && <MistakePositionBoard key={position} fen={position} color={color} showInput={false} lastMove={last?.lan ?? previousMove} arrows={arrows} onMove={play} />}
      </div>
      {evaluate && nearViewport && <MistakePositionEvaluation fen={position} color={color} />}
      <p className="text-sm text-stone-700" aria-live="polite">
        {last ? `${last.san} · ` : 'Original position · '}{isColor(turn) && `${colors[turn]} to move`}
      </p>
      <div className="flex flex-wrap gap-2">
        {played && !sameMove && <LibraryButton onClick={() => setMoves([played])}
          className={showMoveArrows ? 'border-l-4 border-l-red-700' : undefined}>Played {played.san}</LibraryButton>}
        {best && <LibraryButton onClick={() => setMoves([best])} className={showMoveArrows ? 'border-l-4 border-l-emerald-700' : undefined}>
          {sameMove ? (answerLabel ? 'Played and ' + answerLabel : 'Played and best') : answerLabel ?? 'Best'} {best.san}
        </LibraryButton>}
        <LibraryButton onClick={() => setMoves(moves.slice(0, -1))} disabled={!last}>Undo</LibraryButton>
        <LibraryButton onClick={() => setMoves([])} disabled={!last}>Reset board</LibraryButton>
        {evaluate && <CopyFen key={position} position={position} />}
      </div>
    </div>}
  </div>
}
