import { useEffect, useState } from 'react'
import { BOARD_THEMES, BOARD_THEME_STORAGE_KEY, type BoardTheme } from '../lib/boardThemes'
import { isPieceTheme, PIECE_THEME_STORAGE_KEY, type PieceTheme } from '../lib/pieceThemes'

export function useBoardAppearance() {
  const [boardTheme, setBoardTheme] = useState<BoardTheme>('green')
  const [pieceTheme, setPieceTheme] = useState<PieceTheme>('default')
  const [isReady, setIsReady] = useState(false)

  useEffect(() => {
    const read = (event?: StorageEvent) => {
      if (event && event.key !== null && event.key !== BOARD_THEME_STORAGE_KEY && event.key !== PIECE_THEME_STORAGE_KEY) return
      try {
        const board = localStorage.getItem(BOARD_THEME_STORAGE_KEY)
        const pieces = localStorage.getItem(PIECE_THEME_STORAGE_KEY)
        setBoardTheme(board && Object.hasOwn(BOARD_THEMES, board) ? board as BoardTheme : 'green')
        setPieceTheme(isPieceTheme(pieces) ? pieces : 'default')
      } catch {
        // Keep the current appearance when browser storage is unavailable.
      }
    }

    read()
    setIsReady(true)
    window.addEventListener('storage', read)
    return () => window.removeEventListener('storage', read)
  }, [])

  return { boardTheme, pieceTheme, setBoardTheme, setPieceTheme, isReady }
}
