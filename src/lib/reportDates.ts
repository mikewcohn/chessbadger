// These dates are already in the player's calendar. Never convert through browser local time.
const months = 'January February March April May June July August September October November December'.split(' ')
export function shortDate(iso: string, today = '') {
  if (!/^\d{4}-\d{2}(-\d{2})?$/.test(iso)) return iso
  const [year, month, day] = iso.split('-')
  if (!months[Number(month) - 1]) return iso
  return (
    (day ? Number(day) + ' ' : '') + months[Number(month) - 1] + (year === today.slice(0, 4) ? '' : ' ' + year)
  )
}

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export function reviewDate(due: string, today: string) {
  // ISO calendar dates parse at UTC midnight, even across daylight saving changes.
  const target = Date.parse(due)
  const days = (target - Date.parse(today)) / 86_400_000
  if (days === 0) return 'Today'
  if (days === 1) return 'Tomorrow'
  if (days >= 2 && days <= 6) return weekdays[new Date(target).getUTCDay()]
  return shortDate(due, today)
}

// Timestamps represent instants, so display them in the viewer's local time.
export function localDate(date: Date, today = '') {
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: String(date.getFullYear()) === today.slice(0, 4) ? undefined : 'numeric',
  })
}

export function localDateTime(value: string | number) {
  const date = new Date(value)
  return localDate(date) + ', ' + date.toLocaleTimeString()
}

export function dateRange(from: string, to: string, today = '') {
  if (from === to) return shortDate(from, today)
  if (from.slice(0, 7) === to.slice(0, 7)) return Number(from.slice(8)) + '–' + shortDate(to, today)
  const sameYear = from.slice(0, 4) === to.slice(0, 4)
  return shortDate(from, sameYear ? from : '') + ' – ' + shortDate(to, sameYear ? today : '')
}

export const mondayColumn = (iso: string) => ((new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7) + 1
