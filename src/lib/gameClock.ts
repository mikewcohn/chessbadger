import type { ParsedMove } from './pgn.ts'
import { START_POSITION } from './pgn.ts'

export const rushLimits = { after: 10, under: 10000, above: 300000 }
const tolerance = 1100
function milliseconds(value: string) {
  const parts = /^(\d{1,4}):([0-5]\d):([0-5]\d(?:\.\d+)?)$/.exec(value)
  return parts ? Math.round((+parts[1] * 3600 + +parts[2] * 60 + +parts[3]) * 1000) : null
}
type Anchor = { value: number | null; source: string; uncertainty: number }
export function clocks(
  moves: Pick<ParsedMove, 'index' | 'color' | 'commentsAfter'>[],
  control: string,
  site: string,
  start: string,
) {
  const match = start === START_POSITION && /^(\d{1,6})(?:\+(\d{1,4}))?$/.exec(control)
  const normalized = match ? { base: +match[1] * 1000, inc: Number(match[2] || 0) * 1000 } : null
  const chessCom = /^(?:https?:\/\/)?(?:www\.)?chess\.com(?:\/|$)/i.test(site)
  const initial: Anchor = {
    value: normalized?.base ?? null,
    source: normalized ? 'allocation' : 'unknown',
    uncertainty: 0,
  }
  const previous = { w: initial, b: initial }
  const readings = moves.map((move) => {
    const raw = move.commentsAfter.flatMap((c) =>
      Array.from(c.matchAll(/\[%(emt|clk|timestamp)\b([^\]]*)\]/gi), (m) => m[0]),
    )
    const flags: string[] = []
    function read(key: string) {
      const values = raw
        .filter((tag) => tag.toLowerCase().startsWith('[%' + key))
        .map((tag) => tag.slice(key.length + 2, -1).trim())
      if (!values.length) return null
      if (new Set(values).size > 1) {
        flags.push('conflicting ' + key)
        return null
      }
      const v = values[0]
      const ms = key === 'timestamp' ? (chessCom && /^\d{1,8}$/.test(v) ? +v * 100 : null) : milliseconds(v)
      if (ms === null) flags.push('untrusted ' + key)
      return ms
    }
    const emt = read('emt'),
      clk = read('clk'),
      timestamp = read('timestamp')
    const anchor = previous[move.color],
      before = anchor.value
    const first = anchor === initial
    const inc = normalized?.inc ?? 0
    const difference = normalized && clk !== null && before !== null ? before + inc - clk : null
    const derived =
      difference !== null && difference >= 0 && (anchor.source === 'clk' || (first && !inc)) ? difference : null
    const elapsed: number | null = emt ?? timestamp ?? derived
    const source =
      emt !== null ? 'emt' : timestamp !== null ? 'timestamp' : derived !== null ? 'clocks' : 'unknown'
    if (first && inc && (elapsed !== null || clk !== null)) flags.push('first increment uncertain')
    if (difference !== null && difference < -tolerance) flags.push('clock reset')
    if (
      elapsed !== null &&
      [timestamp, difference].some((v) => v !== null && Math.abs(v - elapsed) > tolerance + anchor.uncertainty)
    )
      flags.push('time disagreement')
    const estimate = normalized && before !== null && elapsed !== null ? before - elapsed + inc : null
    if (estimate !== null && estimate < -tolerance) flags.push('negative estimate')
    const suspect = flags.some((f) => !f.startsWith('untrusted'))
    const after = clk ?? (estimate !== null && estimate >= 0 ? estimate : null)
    const afterSource = clk !== null ? 'clk' : after !== null ? 'estimate' : 'unknown'
    previous[move.color] = {
      value: after,
      source: afterSource,
      uncertainty: clk !== null ? 0 : anchor.uncertainty + (first ? inc : 0),
    }
    return {
      ply: move.index + 1,
      raw,
      emt,
      clk,
      timestamp,
      elapsed,
      source,
      before,
      beforeSource: anchor.source,
      uncertainty: anchor.uncertainty,
      after,
      afterSource,
      flags,
      quality:
        elapsed === null ? 'unavailable' : suspect ? 'suspect' : source === 'clocks' ? 'derived' : 'recorded',
    }
  })
  return { version: 1, control, normalized, readings }
}
export type Timing = ReturnType<typeof clocks>
export function rushed(time: Timing['readings'][number], number: number, forced: boolean) {
  if (forced || number <= rushLimits.after) return false
  const { elapsed, before, quality, uncertainty } = time
  if (elapsed === null || before === null || quality === 'suspect') return null
  if (elapsed >= rushLimits.under) return false
  if (before - uncertainty <= rushLimits.above && before + uncertainty > rushLimits.above) return null
  return before > rushLimits.above
}
