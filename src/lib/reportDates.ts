// These dates are already in the player's calendar. Never convert through browser local time.
const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')
export function shortDate(iso: string, today = '') {
  if (!/^\d{4}-\d{2}(-\d{2})?$/.test(iso)) return iso
  const [year, month, day] = iso.split('-')
  return (
    (day ? Number(day) + ' ' : '') + months[Number(month) - 1] + (year === today.slice(0, 4) ? '' : ' ' + year)
  )
}

export function dateRange(from: string, to: string, today = '') {
  if (from === to) return shortDate(from, today)
  if (from.slice(0, 7) === to.slice(0, 7)) return Number(from.slice(8)) + '–' + shortDate(to, today)
  const sameYear = from.slice(0, 4) === to.slice(0, 4)
  return shortDate(from, sameYear ? from : '') + ' – ' + shortDate(to, sameYear ? today : '')
}

export const mondayColumn = (iso: string) => ((new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7) + 1
