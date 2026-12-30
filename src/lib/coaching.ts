export const columns = [
  'Date played',
  'Opponent',
  'My color',
  'Move number',
  'Move played',
  'Best move',
  'Thinking error',
  'Mistake type',
  'Question for coach',
  'Game link',
  'Thinking code',
  'Mistake code',
  'FEN',
  'Engine grade',
  'Elapsed seconds',
  'Clock provenance',
  'Private note',
]
export type Layout = { fields: string[]; headers: boolean }
export const initialLayout: Layout = { fields: columns.slice(0, 10), headers: true }
export function validLayout(l: Layout) {
  return (
    !!l &&
    Object.keys(l).length === 2 &&
    typeof l.headers === 'boolean' &&
    Array.isArray(l.fields) &&
    l.fields.length > 0 &&
    l.fields.length <= columns.length &&
    l.fields.every((f) => columns.includes(f)) &&
    new Set(l.fields).size === l.fields.length
  )
}
export const dropdown: Record<string, string> = {
  T1: "Tactical Mistake 1: Missed the opponent's threat",
  T2: 'Tactical Mistake 2: Missed my own opportunity',
  T3: "Tactical Mistake 3: Missed the opponent's reply",
}
export function encodeCSV(layout: Layout, rows: unknown[][]) {
  const quote = (v: unknown) => {
    let s = String(v ?? '')
    if (/^[\s\p{Cf}\p{Cc}]*[=+@\-＝＋－＠]|^[\t\r\n]/u.test(s)) s = "'" + s
    return '"' + s.replaceAll('"', '""') + '"'
  }
  const indexes = layout.fields.map((f) => columns.indexOf(f))
  return (
    [...(layout.headers ? [layout.fields] : []), ...rows.map((r) => indexes.map((i) => r[i]))]
      .map((row) => row.map(quote).join(','))
      .join('\r\n') + '\r\n'
  )
}
export type Example = {
  id: string
  game: string
  ply: number
  label: string
  reason: string
  question: string
  answer: string
  older: boolean
  state: string
}
export type Lesson = {
  version: number
  day: string
  from: string
  to: string
  lesson: string
  layout: Layout
  coverage: string
  pattern: string
  cue: string
  counts: number[]
  examples: Example[]
  choices: Example[]
  total: number
  flagged: number
  page: number
}
