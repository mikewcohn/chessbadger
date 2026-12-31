import { useEffect, useState, type ReactNode } from 'react'
import { loadResumeCatalog, summarizePractice, type ResumeProgress } from '../lib/continuePracticing'
import { fmt, type Report } from '../lib/performance'
import { formatPracticeTime } from '../lib/playerDashboard'
import { Trend, Value, type Open } from './PerformanceCharts'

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

export function Overview({
  data: d,
  open,
  update,
}: Pick<Parameters<typeof Trend>[0], 'data' | 'open' | 'update'>) {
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
      </>
    )
  return d.insights.play ? (
    <Playing d={d} open={open} card={card}>
      {showTrend && <Trend data={d} training={false} open={open} update={update} compact />}
    </Playing>
  ) : null
}

function Playing({
  d,
  open,
  card,
  children,
}: {
  d: Report
  open: Open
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
        {examples?.key ? (
          <button className="link" onClick={() => open(examples.key!, focus ? 'Focus examples' : top.label)}>
            Review and practice {focus ? examples.text : examples.n === 1 ? 'this mistake' : 'these mistakes'}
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
            <button key={label} className="overviewItem" onClick={() => open(c.key!, label)}>
              <span>{label}</span>
              <strong>
                {c.n} {c.n === 1 ? 'mistake' : 'mistakes'} →
              </strong>
            </button>
          ))
        ) : (
          <p>No classified mistakes in these games yet.</p>
        )}
      </section>
    </>
  )
}
