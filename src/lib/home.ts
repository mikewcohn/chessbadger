import type { homeCounts } from '../../functions/api/home'
import { accountChangeKey } from './mistakeClient'
import { gameCount, libraryCount, positionCount } from './mistakeLibrary'

type HomeData = { handle: string; counts: NonNullable<Awaited<ReturnType<typeof homeCounts>>> }
const percent = (n: number, total: number) => Math.round(n * 100 / total) + '%'

export function personalizeHome() {
  const byId = (id: string) => document.getElementById(id)!
  const fields = ['welcome', 'home-intro', 'puzzle-stat', 'library-stat', 'library-action', 'playing-stat', 'training-stat']
  const defaults = fields.map((id) => byId(id).cloneNode(true))
  const reset = () => defaults.forEach((node, i) => byId(fields[i]).replaceWith(node.cloneNode(true)))
  const stat = (id: string, value: string, label: string, detail?: string) => {
    const strong = document.createElement('strong')
    strong.textContent = value
    const field = byId(id)
    field.replaceChildren(strong, ' ' + label)
    if (detail) {
      const small = document.createElement('small')
      small.textContent = detail
      field.append(small)
    }
  }

  function render({ handle, counts: c }: HomeData) {
    const hour = new Date().getHours()
    const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
    byId('welcome').textContent = greeting + ', ' + handle + '.'
    byId('home-intro').textContent = 'Ready for today’s training?'
    if (c.attempted) {
      stat('puzzle-stat', c.solved.toLocaleString('en-US'), c.solved === 1 ? 'puzzle solved' : 'puzzles solved',
        percent(c.correct, c.attempted) + ' correct across all attempts')
    }
    if (c.positions) {
      const detail = libraryCount(c.games, c.positions)
      if (c.due) {
        stat('library-stat', String(c.due), c.due === 1 ? 'position due now' : 'positions due now', detail)
        byId('library-action').closest('a')?.setAttribute('href', '/mistake-library/#practice')
        byId('library-action').textContent = 'Practice mistakes'
      } else {
        stat('library-stat', '✓', 'All caught up', detail)
        byId('library-action').textContent = 'Review library'
      }
    } else {
      byId('library-action').textContent = c.games ? 'Add positions' : 'Import a game'
    }
    if (c.analyzed === 1) {
      stat('playing-stat', '1 game analyzed', c.clean ? '· No blunders' : '· Blunder detected')
    } else if (c.analyzed) {
      stat('playing-stat', c.clean + ' of ' + c.analyzed, 'analyzed games were blunder-free')
    } else {
      byId('playing-stat').textContent = c.games ? gameCount(c.games) + ' imported. Check analysis progress.' :
        'Import a game to see your playing patterns.'
    }
    if (c.scored) {
      stat('training-stat', percent(c.unaided, c.scored), 'solved on the first try without hints')
    } else if (c.mastered) {
      stat('training-stat', String(c.mastered), c.mastered === 1 ? 'position mastered' : 'positions mastered')
    } else {
      byId('training-stat').textContent = c.positions ? positionCount(c.positions) + ' in your library' :
        'Practice a position to start tracking accuracy.'
    }
  }

  let request: AbortController | undefined
  const clear = () => {
    request?.abort()
    reset()
  }
  async function refresh() {
    request?.abort()
    const controller = new AbortController()
    request = controller
    try {
      const response = await fetch('/api/home', { cache: 'no-store', signal: controller.signal })
      const data: HomeData | null = response.ok ? await response.json() : null
      if (controller.signal.aborted) return
      reset()
      if (data) render(data)
    } catch {
      if (!controller.signal.aborted) reset()
    }
  }
  window.addEventListener('pagehide', clear)
  window.addEventListener('pageshow', (e) => { if (e.persisted) void refresh() })
  const accountChanged = () => { clear(); void refresh() }
  window.addEventListener(accountChangeKey, accountChanged)
  window.addEventListener('storage', (e) => { if (e.key === accountChangeKey) accountChanged() })
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh() })
  void refresh()
}
