// Keep scheduling and saved history available while the UI focuses on on-demand practice.
export const showDailyReviews = false

export const intervals = { miss: 1, two: 2, one: 4, success: [7, 21, 60, 120] }
export function localDay(zone: string, now = Date.now()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}
export function addDays(day: string, n: number) {
  const d = new Date(day + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
export function schedule(day: string, streak: number, miss: boolean, hints: number) {
  const days = miss
    ? intervals.miss
    : hints >= 2
      ? intervals.two
      : hints
        ? intervals.one
        : intervals.success[Math.min(3, streak)]
  return { rule: 1, days, due: addDays(day, days), streak: miss || hints ? 0 : streak + 1 }
}
export const masteryLevels = ['New', 'Learning', 'Reinforcing', 'Mastered']
export const mastery = (rule: number, streak: number) =>
  masteryLevels[!rule ? 0 : streak < 2 ? 1 : streak < 4 ? 2 : 3]
export const statuses = ['Due now', 'Overdue', 'Due today', 'Scheduled later', 'New', 'Retired']
export const modes = { daily: "Today's Practice", custom: 'Custom practice', review: 'Past custom reviews' }
export type Mode = keyof typeof modes
