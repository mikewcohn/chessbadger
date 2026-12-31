import { addDays } from '../../src/lib/reviewSchedule.ts'
import { ratio } from '../../src/lib/performance.ts'
import type { Fact } from './performanceReport.ts'

export type PuzzleAttemptRow = { puzzle_id: string; checked_at: string; result: string; duration_ms: number | null }

// Read attempts oldest first. A retry in this period must never become a new puzzle.
export function trainingOverview(
  attempts: PuzzleAttemptRow[],
  encounters: Fact[],
  day: string,
  dates: Intl.DateTimeFormat,
  { from, to }: { from: string; to: string },
) {
  const active = new Set<string>(),
    seen = new Set<string>(),
    solved = new Set<string>()
  const inPeriod = (date: string) => !from || (date >= from && date <= to)
  let puzzleMs = 0,
    mistakeMs = 0,
    first = 0,
    correct = 0
  for (const a of attempts) {
    const date = dates.format(Date.parse(a.checked_at))
    const fresh = !seen.has(a.puzzle_id)
    seen.add(a.puzzle_id)
    active.add(date)
    if (!inPeriod(date)) continue
    puzzleMs += a.duration_ms ?? 0
    if (a.result === 'correct') solved.add(a.puzzle_id)
    if (fresh) {
      first++
      if (a.result === 'correct') correct++
    }
  }
  for (const f of encounters) {
    if (f.result === 8 || (f.result === 6 && !f.attempts && f.hint !== 'With hints')) continue
    active.add(f.date)
    if (inPeriod(f.date)) mistakeMs += f.ms ?? 0
  }
  let streak = 0
  for (let date = active.has(day) ? day : addDays(day, -1); active.has(date); date = addDays(date, -1))
    streak++
  return {
    days: [...active].filter(inPeriod).length,
    streak,
    totalMs: puzzleMs + mistakeMs,
    puzzleMs,
    solved: solved.size,
    first,
    accuracy: ratio(correct, first),
  }
}
