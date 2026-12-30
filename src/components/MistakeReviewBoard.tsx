import { useEffect, useRef, useState } from 'react'
import type { Move } from 'chess.js'
import { colors, isColor, type Color } from '../lib/mistakeLibrary'
import { legalUci } from '../lib/mistakePgn'
import { LibraryButton } from './MistakeControls'
import MistakePositionBoard from './MistakePositionBoard'
import MistakePositionEvaluation from './MistakePositionEvaluation'

export default function MistakeReviewBoard({ fen, color, played, best, wide, evaluate = false }: {
  fen: string; color: Color; played: Move | null; best: Move | null; wide: boolean; evaluate?: boolean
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
        {nearViewport && <MistakePositionBoard key={position} fen={position} color={color} showInput={false} onMove={play} />}
      </div>
      {evaluate && nearViewport && <MistakePositionEvaluation fen={position} color={color} />}
      <p className="text-sm text-stone-700" aria-live="polite">
        {last ? `${last.san} · ` : 'Original position · '}{isColor(turn) && `${colors[turn]} to move`}
      </p>
      <div className="flex flex-wrap gap-2">
        {played && <LibraryButton onClick={() => setMoves([played])}>Played {played.san}</LibraryButton>}
        {best && <LibraryButton onClick={() => setMoves([best])}>Best {best.san}</LibraryButton>}
        <LibraryButton onClick={() => setMoves(moves.slice(0, -1))} disabled={!last}>Undo</LibraryButton>
        <LibraryButton onClick={() => setMoves([])} disabled={!last}>Reset board</LibraryButton>
      </div>
    </div>}
  </div>
}
