import { showDailyReviews } from '../lib/reviewSchedule'
import { useEffect, useState, type ReactNode } from 'react'
import { loadResumeCatalog, summarizePractice, type ResumeProgress } from '../lib/continuePracticing'
import { fmt, type Evidence, type Report } from '../lib/performance'
import { formatPracticeTime } from '../lib/playerDashboard'
import { Trend, Value } from './PerformanceCharts'

function Metrics({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="overviewMetrics">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function ResumePuzzles() {
  const [href, setHref] = useState('/puzzles')
  useEffect(() => {
    const controller = new AbortController()
    async function resume() {
      const response = await fetch('/api/practice/resume', { signal: controller.signal })
      if (!response.ok) return
      const progress: ResumeProgress = await response.json()
      if (!progress.latestAttempt) return
      const catalog = await loadResumeCatalog()
      if (catalog && !controller.signal.aborted)
        setHref(summarizePractice(catalog, progress, []).next?.href ?? '/puzzles')
    }
    void resume().catch(() => {}) // Keep the catalog link available offline.
    return () => controller.abort()
  }, [])
  return (
    <a className="link" href={href}>
      Continue Solving Puzzles
    </a>
  )
}

export type Shortcuts = {
  busy: boolean
  group: (key: number) => void
  practice: (id: string) => void
  review: (id: string) => void
  expand: (key: number, page: number) => void
  expanded?: { label: string; version: number; period: string; key: number; page: number; evidence: Evidence }
}

function GameList({ actions, group }: { actions: Shortcuts; group: number }) {
  const { expanded, busy, practice, review, expand } = actions
  if (expanded?.key !== group) return null
  const { page, evidence } = expanded
  return (
    <div className="gameList">
      {evidence.rows.map(
        (row) =>
          row.position && (
            <div key={row.position} className="row spread">
              <span>{row.name}</span>
              <div className="row">
                {row.active && (
                  <button disabled={busy} className="btn" onClick={() => practice(row.position!)}>
                    Practice
                  </button>
                )}
                <button disabled={busy} className="btn" onClick={() => review(row.position!)}>
                  Review game
                </button>
              </div>
            </div>
          ),
      )}
      {evidence.total > 20 && (
        <div className="row">
          <button className="btn" disabled={busy || page === 1} onClick={() => expand(group, page - 1)}>
            Previous
          </button>
          Page {page} of {Math.ceil(evidence.total / 20)}
          <button
            className="btn"
            disabled={busy || page * 20 >= evidence.total}
            onClick={() => expand(group, page + 1)}
          >
            Next
          </button>
        </div>
      )}
    </div>
  )
}

export function Overview({
  data: d,
  open,
  update,
  actions,
}: Pick<Parameters<typeof Trend>[0], 'data' | 'open' | 'update'> & { actions: Shortcuts }) {
  const card = (label: string) => {
    const c = d.cards.find((row) => row.label === label)?.cells[0]
    return c ? <Value c={c} name={label} open={open} /> : '—'
  }
  const t = d.insights.training,
    summary = d.trainingSummary
  const showTrend = d.series[0].filter((p) => p.cell.value != null).length > 1
  if (t && summary)
    return (
      <>
        <section className="box overview">
          <h2>My Training</h2>
          <Metrics
            items={[
              ['Practice days', summary.days],
              ['Total practice time', formatPracticeTime(summary.totalMs)],
              ['Current streak', summary.streak + (summary.streak === 1 ? ' day' : ' days')],
            ]}
          />
        </section>
        {showDailyReviews && (
          <section className="box overview">
            <h2>Practicing My Mistakes</h2>
            <Metrics
              items={[
                ['Positions practiced', card('Positions practiced')],
                ['First-try accuracy', card('Unaided first try')],
                ['Retention', <Value c={t.later.accuracy} name="Retention" open={open} />],
              ]}
            />
            <p>Retention counts unaided first tries on positions you revisit on a later day.</p>
            {showTrend && <Trend data={d} training open={open} update={update} compact />}
          </section>
        )}
        <section className="box overview puzzleSummary">
          <div className="row spread">
            <h2>Puzzles</h2>
            <ResumePuzzles />
          </div>
          <Metrics
            items={[
              ['Puzzles solved', summary.solved],
              ['First-try accuracy', summary.accuracy === null ? '—' : fmt(summary.accuracy) + '%'],
              ['Practice time', formatPracticeTime(summary.puzzleMs)],
            ]}
          />
          <p>
            {summary.first
              ? 'Accuracy includes only puzzles first attempted in this period.'
              : 'No new puzzles attempted in this period.'}
          </p>
        </section>
        {showDailyReviews && (
          <section className="box overview">
            <h2>Positions Needing Work</h2>
            {t.stubborn.length ? (
              t.stubborn.slice(0, 3).map((p) => (
                <button className="overviewItem" key={p.id} onClick={() => open(p.game.key!, p.name)}>
                  <span>{p.name}</span>
                  <strong>
                    {p.good}/{p.n} unaided →
                  </strong>
                </button>
              ))
            ) : (
              <p>No positions below 50% unaided after five or more attempts.</p>
            )}
          </section>
        )}
      </>
    )
  return d.insights.play ? (
    <Playing d={d} actions={actions} card={card}>
      {showTrend && <Trend data={d} training={false} open={open} update={update} compact />}
    </Playing>
  ) : null
}

function Playing({
  d,
  actions,
  card,
  children,
}: {
  d: Report
  actions: Shortcuts
  card: (label: string) => ReactNode
  children: ReactNode
}) {
  const { focus, rush } = d.insights.play!
  const top = d.patterns[0]
  const examples = focus?.examples ?? top?.cells[0]
  const count = d.coverage[0].cells[0].n ?? 0
  return (
    <>
      <section className="box focusCard">
        <h2>Focus for My Next Games</h2>
        <strong>
          {focus?.cue ??
            (rush
              ? 'When I have time, can I pause to check my move?'
              : 'Before moving, check what your opponent can take or threaten.')}
        </strong>
        {examples?.key && examples.active ? (
          <button className="link" disabled={actions.busy} onClick={() => actions.group(examples.key!)}>
            Practice {examples.active === 1 ? 'this mistake' : 'these ' + examples.active + ' mistakes'}
          </button>
        ) : (
          <a className="link" href="/mistake-library">
            Review games in the Mistake Library
          </a>
        )}
      </section>
      <section className="box overview">
        <h2>My Games</h2>
        <Metrics
          items={[
            ['Recorded rating', card('Recorded rating')],
            ['Blunders per game', card('Blunders per game')],
            ['Blunder-free games', card('Blunder-free games')],
          ]}
        />
        <p>
          {count ? (
            <>
              {d.sample} of {count} {count === 1 ? 'game' : 'games'} analyzed
              {d.settings.ratingPool && ' · ' + d.ratingNote}
            </>
          ) : (
            'No eligible games in this selection. Try All time or import games in the Mistake Library.'
          )}
        </p>
        {children}
      </section>
      <section className="box overview">
        <h2>Most Common Mistakes</h2>
        {top ? (
          d.patterns.slice(0, 3).map(({ label, cells: [c] }) => (
            <div key={label} className="mistakeGroup">
              <div className="row spread">
                <span>
                  {label}
                  {c.active !== c.n && ' · ' + c.n + (c.n === 1 ? ' mistake' : ' mistakes')}
                </span>
                <div className="row">
                  {!!c.active && (
                    <button
                      disabled={actions.busy}
                      className="btn solid"
                      onClick={() => actions.group(c.key!)}
                    >
                      Practice {c.active}
                    </button>
                  )}
                  <button
                    className="btn"
                    disabled={actions.busy}
                    aria-expanded={actions.expanded?.key === c.key}
                    onClick={() => actions.expand(c.key!, actions.expanded?.key === c.key ? 0 : 1)}
                  >
                    {actions.expanded?.key === c.key ? 'Hide games' : 'Review games'}
                  </button>
                </div>
              </div>
              <GameList actions={actions} group={c.key!} />
            </div>
          ))
        ) : (
          <p>No classified mistakes in these games yet.</p>
        )}
      </section>
    </>
  )
}
