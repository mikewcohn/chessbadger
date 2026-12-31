import { ObservationEditor } from './MistakeLog'
import { shortDate, localDateTime } from '../lib/reportDates'
import { CoachFlag } from './Coaching'
import { useState, useEffect, useCallback, useRef } from 'react'
import { rushLimits, type Timing } from '../lib/gameClock'
import type { Status, AnalysisDetail } from '../../functions/lib/gameAnalysis'
import { coverage, exclusions, profile, policy } from '../lib/gameAnalysis'
import { colors, libraryCount, mistakeTypes, thinkingErrors } from '../lib/mistakeLibrary'
import { legalUci } from '../lib/mistakePgn'
import { formatStockfishScore } from '../lib/stockfishEngine'
import { errorMessage, type LibraryRequest } from '../lib/mistakeClient'
import { LibraryButton as Button, field } from './MistakeControls'
import MistakeReviewBoard from './MistakeReviewBoard'

function Settings({
  label,
  value,
  options,
  change,
}: {
  label: string
  value: string
  options: string[]
  change: (v: string) => void
}) {
  return (
    <label className="grid gap-1 text-xs font-bold">
      {label}
      <select className={field} value={value} onChange={(e) => change(e.target.value)}>
        {options.map((v) => (
          <option key={v} value={v}>
            {v === 'w' || v === 'b' ? colors[v] : v || 'Automatic'}
          </option>
        ))}
      </select>
    </label>
  )
}
const seconds = (n: number | null) => (n === null ? 'unknown' : n / 1000 + 's')
const rate = (n: number | null) => n?.toFixed(2) ?? '—'
function Moves({ data: d, request, refresh }: { data: AnalysisDetail; request: LibraryRequest; refresh: () => void }) {
  const [editing, edit] = useState(0)
  const [board, setBoard] = useState(0)
  const timing: Timing = d.timing
  return (
    <div className="space-y-2">
      <p>
        {d.completed ? 'Completed ' + localDateTime(d.completed) : 'Partial analysis'} · {d.profile.id}{' '}
        · {d.timing.control || 'Unknown control'} · {d.metadata.opening || d.metadata.eco || 'Unknown opening'}
      </p>
      <p>
        {Object.entries(d.counts)
          .map(([k, n]) => k + ' ' + n)
          .join(' · ')}
      </p>
      {d.moves.map((m) => {
        const t = timing.readings[m.ply - 1]
        const score = (s: typeof m.best) => formatStockfishScore(s, d.side, d.side)
        return (
          <div key={m.ply} className="space-y-1 border-t border-stone-200 py-3">
            <strong>
              {m.moveNumber}
              {d.side === 'w' ? '.' : '…'} {m.playedSan} · {m.grade}
            </strong>{' '}
            {m.loss !== null && ' · ' + m.loss + ' cp loss'} {m.forced && ' · forced'} {m.reason}{' '}
            {m.verify && ' · check scores'}
            <p>
              Played move evaluation {score(m.played)} · Best {m.bestSan} {score(m.best)}
            </p>
            <p>
              {t.elapsed === null
                ? 'Elapsed time unknown'
                : seconds(t.elapsed) + ' spent (' + t.source + ', ' + t.quality + ')'}{' '}
              ·{' '}
              {t.before === null
                ? 'Clock unknown'
                : (t.beforeSource === 'estimate' ? '≈ ' : '') + seconds(t.before) + ' available'}{' '}
              · {m.phase}
            </p>
            {t.flags.length > 0 && <p className="text-amber-900">{t.flags.join(', ')}</p>}
            <p>
              {m.link}{' '}
              {m.saved &&
                [mistakeTypes[m.saved.mistake_type as keyof typeof mistakeTypes] || 'Unclassified', thinkingErrors[m.saved.thinking_error as keyof typeof thinkingErrors] || 'Unclassified'].join(' · ')}
            </p>
            {!m.saved && m.original !== 'practice' && (editing === m.ply ?
              <ObservationEditor adding initial={{type:'',thinking:'',source:'engine',notes:''}}
                cancel={() => edit(0)} save={async value => {
                  await request({action:'analysis',op:'logMove',id:d.id,ply:m.ply,value})
                  edit(0)
                  refresh()
                }} /> :
              <Button disabled={!!editing} onClick={() => edit(m.ply)}>Log mistake</Button>)}
            {m.saved && <CoachFlag id={m.saved.id} request={request} />}
            <Button aria-expanded={board === m.ply} onClick={() => setBoard(board === m.ply ? 0 : m.ply)}>
              {board === m.ply ? 'Hide board' : 'Show board'}
            </Button>
            {board === m.ply && (
              <MistakeReviewBoard
                wide
                showMoveArrows
                fen={m.fen}
                previousMove={m.previousMove}
                color={d.side}
                played={legalUci(m.fen, m.playedUci)}
                best={legalUci(m.fen, m.best.line[0])}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}

export default function GameAnalysis({ request, onLogged }: { request: LibraryRequest; onLogged: () => void }) {
  const [status, setStatus] = useState<Status>()
  const [detail, setDetail] = useState<AnalysisDetail>()
  const [error, setError] = useState('')
  const [estimates, setEstimates] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [expanded, setExpanded] = useState(() => window.location.hash === '#analysis')
  const seq = useRef(0)
  const refresh = useCallback(async () => {
    const key = ++seq.current
    try {
      const next = await request<Status>({ action: 'analysis', op: 'status', estimates })
      if (key === seq.current) setStatus(next)
    } catch (e) {
      setError(errorMessage(e))
    }
  }, [request, estimates])
  useEffect(() => {
    void refresh()
    let scheduled = 0
    const progress = () => {
      if (!scheduled)
        scheduled = window.setTimeout(() => {
          scheduled = 0
          void refresh()
        }, 500)
    }
    window.addEventListener('analysis-progress', progress)
    const timer = setInterval(refresh, 15000)
    return () => {
      clearTimeout(scheduled)
      clearInterval(timer)
      window.removeEventListener('analysis-progress', progress)
    }
  }, [refresh])
  async function act(op: string, value?: unknown, id?: string) {
    setError('')
    setDetail(undefined)
    try {
      const result = await request<AnalysisDetail>({
        action: 'analysis',
        op,
        value,
        id,
        ids: id ? undefined : selected,
      })
      if (op === 'detail') {
        setDetail(result)
        return
      }
      setSelected([])
      window.dispatchEvent(new Event(op === 'paused' && value === true ? 'analysis-cancel' : 'analysis-wake'))
      await refresh()
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  if (!status) return error ? <p role="alert">{error}</p> : null
  const { settings, games, summary: s } = status
  const count = (state: string) => games.filter((g) => g.state === state).length
  const eligible = games.length - count('excluded') - count('discover')
  const working = games.find((g) => g.state === 'running')
  const queued = count('pending') + count('running')
  return (
    <section id="analysis" className="space-y-3 px-1 text-sm break-words">
      <div className="flex flex-wrap items-center gap-3">
        <Button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Hide game analysis' : 'Game analysis'}
        </Button>
        <span className="text-stone-600">Stockfish evaluates your moves separately. Its grades never add mistakes to your log.</span>
      </div>
      {expanded && <div className="flex flex-wrap items-center gap-3">
        <strong>{libraryCount(games.length, status.positions)}</strong>
        <span role="status">
          {s.games} of {eligible} eligible {eligible === 1 ? 'game' : 'games'} analyzed ·{' '}
          {settings.paused
            ? 'Paused'
            : working
              ? 'Analyzing ' +
                (working.opponent || 'game') +
                ' · your move ' +
                (working.progress + 1) +
                ' of ' +
                working.total
              : queued + ' queued'}{' '}
          · {count('failed')} failed
        </span>
        <Button onClick={() => act('paused', !settings.paused)}>
          {settings.paused ? 'Resume' : 'Pause'} analysis
        </Button>
      </div>}
      {expanded && <p className="text-stone-600">Analysis runs while a signed-in page is active. You can pause it and resume later.</p>}
      {error && <p role="alert">{error}</p>}
      {expanded && (
        <>
          <p>
            {profile.engine} · {profile.nodes.toLocaleString()} nodes · {profile.id} · grading v{policy}. Private
            browser estimates.
          </p>
          <p>
            {queued} queued or running · {count('discover')} checking · {count('excluded')} excluded ·{' '}
            {eligible - s.games} eligible unscored · {count('outdated')} outdated
          </p>
          {games.some((g) => g.backfill === 1) && (
            <p>
              Older games · {games.filter((g) => g.backfill && g.active).length} complete ·{' '}
              {games.filter((g) => g.backfill && !g.active && g.state !== 'excluded').length} incomplete ·{' '}
              {games.filter((g) => g.backfill && g.state === 'excluded').length} excluded
            </p>
          )}
          <div className="rounded-lg bg-stone-50 p-3 leading-6">
            <strong>
              Games analyzed {s.games} · Scored moves {s.moves} · Blunder-free games {s.clean}
            </strong>
            <p>
              {rate(s.mpg)} mistakes/game · {rate(s.bpg)} blunders/game · {rate(s.b100)} blunders/100 moves
            </p>
            <p>
              Usable elapsed times {s.timed}/{s.moves} · {s.known} decisions with clock context · {s.errors}{' '}
              mistakes + blunders in {s.rush} rushed decisions
            </p>
            <p>
              Estimated clocks · {s.estimatedKnown} decisions · {s.estimatedErrors} errors in {s.estimatedRush}{' '}
              rushed decisions
            </p>
            <p>
              Rushed means after move {rushLimits.after}, under {rushLimits.under / 1000} seconds spent and over{' '}
              {rushLimits.above / 1000} seconds available.
            </p>
            <label>
              <input type="checkbox" checked={estimates} onChange={(e) => setEstimates(e.target.checked)} />{' '}
              Include estimated clocks
            </label>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <Button onClick={() => act('pause_old', !settings.pause_old)}>
              {settings.pause_old ? 'Resume' : 'Pause'} backfill
            </Button>
            <Button disabled={!count('failed')} onClick={() => act('retry')}>
              Retry failed
            </Button>
            <Button disabled={!count('outdated')} onClick={() => act('outdated')}>
              Reanalyze outdated
            </Button>
            <Settings
              label="Future imports"
              options={coverage}
              value={settings.coverage}
              change={(v) => act('default', v)}
            />
            {selected.length > 0 && (
              <Settings
                label={'Coverage for ' + selected.length + ' selected'}
                options={['Choose', ...coverage]}
                value="Choose"
                change={(v) => act('coverage', v)}
              />
            )}
          </div>
          <p>
            Automatic assumes human play unless PGN metadata identifies a computer. Check opponents here. Training
            only excludes a game from all rates. Changing side affects analysis only.
          </p>
          {games.map((g) => (
            <article key={g.id} className="space-y-3 border-t border-stone-200 pt-3">
              <label className="font-bold">
                <input
                  type="checkbox"
                  checked={selected.includes(g.id)}
                  onChange={(e) =>
                    setSelected(e.target.checked ? [...selected, g.id] : selected.filter((id) => id !== g.id))
                  }
                />{' '}
                {g.date ? shortDate(g.date) : 'Undated'} · {g.opponent || 'Unknown opponent'} · {g.state} {g.reason}{' '}
                {g.state !== 'complete' && g.total > 0 && ' · ' + g.progress + '/' + g.total}{' '}
                {g.active && g.state !== 'complete' && ' · previous run counted'}
              </label>
              <div className="flex flex-wrap items-end gap-2">
                <Settings
                  label="Analysis side"
                  value={g.side}
                  options={['w', 'b']}
                  change={(v) => act('side', v, g.id)}
                />
                <Settings
                  label="Include"
                  value={g.exclusion}
                  options={exclusions}
                  change={(v) => act('exclusion', v, g.id)}
                />
                <Settings
                  label="Manual review"
                  value={g.coverage}
                  options={coverage}
                  change={(v) => act('coverage', v, g.id)}
                />
                {(g.active || (g.progress > 0 && g.state !== 'excluded' && g.state !== 'discover')) && (
                  <Button onClick={() => (detail?.id === g.id ? setDetail(undefined) : act('detail', null, g.id))}>
                    {detail?.id === g.id ? 'Close moves' : 'View moves'}
                  </Button>
                )}
                {g.state === 'complete' && <Button onClick={() => act('again', null, g.id)}>Reanalyze</Button>}
              </div>
              {detail?.id === g.id && <Moves request={request} data={detail} refresh={() => { onLogged(); void act('detail', null, g.id) }} />}
            </article>
          ))}
        </>
      )}
    </section>
  )
}
