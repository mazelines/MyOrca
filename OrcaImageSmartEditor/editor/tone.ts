import type { Adjustments, Point } from './model'

export type Component = 'rgb' | 'red' | 'green' | 'blue'
export type Levels = { black: number, gamma: number, white: number, low: number, high: number }
export type Curve = readonly Point[]
export type Tone = {
  levels?: Partial<Record<Component, Levels>>
  curves?: Partial<Record<Component, Curve>>
}
export const standard: Levels = { black: 0, gamma: 1, white: 255, low: 0, high: 255 }
export const linear: Curve = [{ x: 0, y: 0 }, { x: 255, y: 255 }]

// Omit identity controls so resetting the last channel restores the clean layer.
export function setTone(color: Adjustments, key: Component, setting: Levels | Curve): Adjustments {
  const next = { ...color }
  if ('gamma' in setting) {
    const values = { ...color.levels, [key]: setting }
    const keys = Object.keys(standard) as (keyof Levels)[]
    if (keys.every(k => setting[k] === standard[k])) delete values[key]
    if (Object.keys(values).length) next.levels = values
    else delete next.levels
  } else {
    const values = { ...color.curves, [key]: setting }
    if (setting.length === 2 && setting.every((p, i) => p.x === linear[i].x && p.y === linear[i].y)) delete values[key]
    if (Object.keys(values).length) next.curves = values
    else delete next.curves
  }
  return next
}

export function levelTable({ black, gamma, white, low, high }: Levels) {
  const table = new Uint8ClampedArray(256)
  for (let x = 0; x <= 255; ++x) {
    const t = Math.min(1, Math.max(0, (x - black) / (white - black)))
    table[x] = low + (high - low) * t ** (1 / gamma)
  }
  return table
}

// Shape-preserving cubic Hermite segments. A change of direction has zero
// slope, so a smooth S curve never overshoots either of its control points.
export function curveTable(points: Curve) {
  const table = new Uint8ClampedArray(256)
  const last = points.length - 1
  const widths = points.slice(1).map((p, i) => p.x - points[i].x)
  const slopes = widths.map((w, i) => (points[i + 1].y - points[i].y) / w)
  const tangents = points.map((_, i) => {
    if (i === 0) return slopes[0]
    if (i === last) return slopes[last - 1]
    const a = slopes[i - 1], b = slopes[i]
    if (a * b <= 0) return 0
    const u = 2 * widths[i] + widths[i - 1], v = widths[i] + 2 * widths[i - 1]
    return (u + v) / (u / a + v / b)
  })
  table.fill(points[0].y, 0, points[0].x)
  for (let i = 0; i < last; ++i) {
    const a = points[i], b = points[i + 1], w = widths[i]
    for (let x = a.x; x < b.x; ++x) {
      const t = (x - a.x) / w
      const arc = (1 - t) * tangents[i] - t * tangents[i + 1]
      table[x] = a.y + (b.y - a.y) * t * t * (3 - 2 * t) + w * t * (1 - t) * arc
    }
  }
  table.fill(points[last].y, points[last].x)
  return table
}

// Shared 8-bit mapping for preview, CPU export and CUDA. RGB precedes the
// individual channels within each stage. Build once per layer, outside pixel loops.
export function toneTable({ levels, curves }: Tone) {
  if (!levels && !curves) return
  const identity = Uint8ClampedArray.from({ length: 256 }, (_, x) => x)
  const masterLevel = levels?.rgb ? levelTable(levels.rgb) : identity
  const masterCurve = curves?.rgb ? curveTable(curves.rgb) : identity
  const table = new Uint8ClampedArray(3 * 256)
  const components = ['red', 'green', 'blue'] as const
  components.forEach((key, i) => {
    const level = levels?.[key] ? levelTable(levels[key]) : identity
    const curve = curves?.[key] ? curveTable(curves[key]) : identity
    for (let x = 0; x < 256; ++x) table[i * 256 + x] = curve[masterCurve[level[masterLevel[x]]]]
  })
  return table
}

// Sample the input to the selected stage, independent of its output.
export function toneInput(color: Adjustments, tool: 'levels' | 'curves', key: Component) {
  const next = { ...color }
  delete next.curves
  if (tool === 'levels') {
    delete next.levels
    if (key !== 'rgb' && color.levels?.rgb) next.levels = { rgb: color.levels.rgb }
  } else if (key !== 'rgb' && color.curves?.rgb) next.curves = { rgb: color.curves.rgb }
  return next
}

export function distribution(data: Uint8ClampedArray, key: Component) {
  const bins = new Uint32Array(256)
  const offset = { rgb: 0, red: 0, green: 1, blue: 2 }[key]
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue
    if (key === 'rgb') {
      ++bins[data[i]]
      ++bins[data[i + 1]]
      ++bins[data[i + 2]]
    } else ++bins[data[i + offset]]
  }
  return bins
}

export function autoLevels(bins: Uint32Array) {
  const cutoff = bins.reduce((sum, n) => sum + n, 0) * .001
  let black = 0, white = 255, dark = 0, bright = 0
  while (black < 255 && dark + bins[black] <= cutoff) dark += bins[black++]
  while (white > 0 && bright + bins[white] <= cutoff) bright += bins[white--]
  if (black < white) return { ...standard, black, white }
}
