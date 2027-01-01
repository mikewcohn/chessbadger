import { useEffect, useState } from 'react'
import { Chessboard } from 'react-chessboard'
import { useBoardAppearance } from '../hooks/useBoardAppearance'
import { BOARD_SQUARE_STYLES, BOARD_THEMES, BOARD_THEME_STORAGE_KEY, type BoardTheme } from '../lib/boardThemes'
import { PIECE_THEMES, PIECE_THEME_STORAGE_KEY, type PieceTheme } from '../lib/pieceThemes'
import { announceAccountChange } from '../lib/mistakeClient'

type Player = { handle: string; slug: string }

const control = 'min-h-11 rounded-lg border border-stone-300 bg-surface px-3 py-2 font-semibold text-stone-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 disabled:opacity-60'
const accountAction = 'inline-flex min-h-11 w-fit items-center rounded-lg border border-stone-300 px-4 py-2 text-sm font-bold text-stone-700 hover:border-amber-700 hover:text-amber-900'

export default function Settings() {
  const { boardTheme, pieceTheme, setBoardTheme, setPieceTheme, isReady } = useBoardAppearance()
  const [player, setPlayer] = useState<Player | null>()
  const [signingOut, setSigningOut] = useState(false)
  const [accountError, setAccountError] = useState('')
  const [storageError, setStorageError] = useState(false)
  const theme = BOARD_THEMES[boardTheme]

  useEffect(() => {
    const controller = new AbortController()
    void fetch('/api/players/me', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error()
        const data = await response.json() as { player: Player | null }
        setPlayer(data.player)
      })
      .catch(() => {
        if (!controller.signal.aborted) setAccountError('Could not load your account. Reload to try again.')
      })
    return () => controller.abort()
  }, [])

  function saveAppearance(key: string, value: string) {
    try {
      localStorage.setItem(key, value)
      setStorageError(false)
    } catch {
      setStorageError(true)
    }
  }

  async function signOut() {
    setSigningOut(true)
    setAccountError('')
    try {
      const response = await fetch('/api/players/logout', { method: 'POST' })
      if (!response.ok) throw new Error()
      announceAccountChange()
      window.location.assign('/players')
    } catch {
      setAccountError('Could not sign out. Try again.')
      setSigningOut(false)
    }
  }

  return (
    <div className="mt-6 grid gap-6">
      <section aria-labelledby="appearance-heading" className="grid gap-6 rounded-2xl border border-stone-200 bg-surface p-4 shadow-sm sm:grid-cols-2 sm:items-start sm:p-6">
        <div className="grid gap-4">
          <div>
            <h2 id="appearance-heading" className="text-xl font-bold text-stone-950">Board appearance</h2>
            <p className="mt-1 text-sm text-stone-600">Your choices apply to interactive boards in this browser.</p>
          </div>
          <label className="grid gap-1 text-sm font-bold text-stone-700">
            Board color
            <select className={control} value={boardTheme} disabled={!isReady} onChange={(event) => {
              const value = event.currentTarget.value as BoardTheme
              setBoardTheme(value)
              saveAppearance(BOARD_THEME_STORAGE_KEY, value)
            }}>
              {Object.entries(BOARD_THEMES).map(([value, option]) => <option key={value} value={value}>{option.label}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-bold text-stone-700">
            Piece style
            <select className={control} value={pieceTheme} disabled={!isReady} onChange={(event) => {
              const value = event.currentTarget.value as PieceTheme
              setPieceTheme(value)
              saveAppearance(PIECE_THEME_STORAGE_KEY, value)
            }}>
              {Object.entries(PIECE_THEMES).map(([value, option]) => <option key={value} value={value}>{option.label}</option>)}
            </select>
          </label>
          {storageError ? <p role="status" className="text-sm text-rose-800">This browser could not save your choice.</p> : null}
        </div>
        <div role="img" aria-label="Board appearance preview" className="overflow-hidden rounded-xl">
          <Chessboard options={{
            id: 'settings-board-preview',
            allowDragging: false,
            allowDrawingArrows: false,
            showNotation: true,
            squareStyles: BOARD_SQUARE_STYLES[boardTheme],
            pieces: PIECE_THEMES[pieceTheme].pieces,
            lightSquareStyle: theme.light,
            darkSquareStyle: theme.dark,
            lightSquareNotationStyle: { color: theme.lightNotation },
            darkSquareNotationStyle: { color: theme.darkNotation },
          }} />
        </div>
      </section>

      <section aria-labelledby="settings-account-heading" className="rounded-2xl border border-stone-200 bg-surface p-4 shadow-sm sm:p-6">
        <h2 id="settings-account-heading" className="text-xl font-bold text-stone-950">Account</h2>
        {player ? (
          <>
            <p className="mt-1 text-sm text-stone-600">Signed in as {player.handle}</p>
            <div className="mt-4 flex flex-wrap gap-3">
              <a className={accountAction} href={`/players/${player.slug}`}>View public progress</a>
              <button type="button" className={`${accountAction} cursor-pointer disabled:cursor-wait disabled:opacity-60`} disabled={signingOut} onClick={() => void signOut()}>
                {signingOut ? 'Signing out…' : 'Sign out'}
              </button>
            </div>
          </>
        ) : player === null ? (
          <a className={`${accountAction} mt-4`} href="/players">Sign in</a>
        ) : !accountError ? (
          <p role="status" className="mt-1 text-sm text-stone-600">Loading account…</p>
        ) : null}
        {accountError ? <p role="alert" className="mt-3 text-sm text-rose-800">{accountError}</p> : null}
      </section>
    </div>
  )
}
