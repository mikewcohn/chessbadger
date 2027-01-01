import { accountChangeKey } from '../lib/mistakeClient'
import { useEffect, useState } from 'react'

type Player = { handle: string; slug: string }

export default function PlayerNav() {
  const [player, setPlayer] = useState<Player | null>(null)

  useEffect(() => {
    let version = 0
    const refresh = () => {
      const current = ++version
      setPlayer(null)
      void fetch('/api/players/me', { cache: 'no-store' })
        .then((response) => response.json() as Promise<{ player: Player | null }>)
        .then((data) => {
          if (current === version) setPlayer(data.player)
        })
        .catch(() => {})
    }
    const storage = (e: StorageEvent) => {
      if (e.key === accountChangeKey) refresh()
    }
    refresh()
    window.addEventListener('storage', storage)
    window.addEventListener(accountChangeKey, refresh)
    return () => {
      version++
      window.removeEventListener('storage', storage)
      window.removeEventListener(accountChangeKey, refresh)
    }
  }, [])

  useEffect(() => {
    if (!player || location.pathname.startsWith('/performance')) return
    let closed = false
    let stop: (() => void) | undefined
    void import('../lib/analysisWorker').then(({ processGames }) => {
      if (!closed) stop = processGames(player.slug)
    })
    return () => {
      closed = true
      stop?.()
    }
  }, [player])

  return (
    <a
      className="player-account rounded-lg border border-stone-300 px-3 py-2 text-sm font-bold text-stone-700 transition hover:border-amber-700 hover:text-amber-900"
      href={player ? '/settings' : '/players'}
      title={player ? 'Settings' : undefined}
    >
      {player?.handle ?? 'Sign in'}
    </a>
  )
}
