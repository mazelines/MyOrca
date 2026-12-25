import { toneTable, type Tone } from './tone'

export type Size = { w: number, h: number }
export type Rect = Size & { x: number, y: number }
export type Point = { x: number, y: number }
export const controls = {
  brightness: '밝기', contrast: '대비', highlights: '하이라이트', shadows: '그림자',
  saturation: '채도', warmth: '색온도', tint: '색조'
}
export type Channel = keyof typeof controls
export type Adjustments = Record<Channel, number> & Tone
export type Patch = Point & { pixels: HTMLCanvasElement, erase: boolean, opacity: number }
export type Caption = { value: string, font: string, size: number, fill: string, bold: boolean }
export type Layer = Point & {
  id: number, name: string, bitmap: ImageBitmap | HTMLCanvasElement | null,
  visible: boolean, opacity: number, blend: GlobalCompositeOperation, color: Adjustments, patches: Patch[]
  text?: Caption
}
export type Edit = {
  crop: Rect
  turns: number
  mirror: boolean
  layers: Layer[]
}

export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))

export function neutral(): Adjustments {
  return { brightness: 0, contrast: 0, highlights: 0, shadows: 0, saturation: 0, warmth: 0, tint: 0 }
}
export function makeLayer(id: number, name: string, bitmap: Layer['bitmap'] = null): Layer {
  return { id, name, bitmap, x: 0, y: 0, visible: true, opacity: 100, blend: 'source-over', color: neutral(), patches: [] }
}
export function initial(source: Size & { bitmap?: ImageBitmap }): Edit {
  return {
    crop: { x: 0, y: 0, w: source.w, h: source.h }, turns: 0, mirror: false,
    layers: [makeLayer(1, '배경', source.bitmap)]
  }
}

export function same(a: Edit, b: Edit) {
  if (a.turns !== b.turns || a.mirror !== b.mirror || JSON.stringify(a.crop) !== JSON.stringify(b.crop)) return false
  return a.layers.length === b.layers.length && a.layers.every((layer, i) => {
    const other = b.layers[i]
    return layer === other || (layer.bitmap === other.bitmap && layer.patches.length === other.patches.length &&
      layer.patches.every((patch, j) => patch === other.patches[j]) &&
      JSON.stringify(layer) === JSON.stringify(other))
  })
}

// Inverse of the canvas rotation and horizontal reflection, including a crop offset.
export function sourcePoint(size: Size, edit: Edit, p: Point): Point {
  let x = edit.crop.x + p.x
  const y = edit.crop.y + p.y
  if (edit.mirror) x = oriented(size, edit.turns).w - x
  if (edit.turns === 1) return { x: y, y: size.h - x }
  if (edit.turns === 2) return { x: size.w - x, y: size.h - y }
  if (edit.turns === 3) return { x: size.w - y, y: x }
  return { x, y }
}

export function oriented(size: Size, turns: number): Size {
  return turns % 2 ? { w: size.h, h: size.w } : size
}

// The selection lives in oriented source pixels, independent of the preview scale.
export function transform(size: Size, edit: Edit, action: 'rotate' | 'flip'): Edit {
  const { w, h } = oriented(size, edit.turns)
  const c = edit.crop
  if (action === 'flip') {
    return { ...edit, mirror: !edit.mirror, crop: { ...c, x: w - c.x - c.w } }
  }
  return {
    ...edit, turns: (edit.turns + (edit.mirror ? 3 : 1)) % 4,
    crop: { x: h - c.y - c.h, y: c.x, w: c.h, h: c.w }
  }
}

export function move(rect: Rect, dx: number, dy: number, size: Size): Rect {
  return {
    ...rect, x: clamp(rect.x + Math.round(dx), 0, size.w - rect.w),
    y: clamp(rect.y + Math.round(dy), 0, size.h - rect.h)
  }
}

export function fitRatio(w: number, h: number, ratio: number): Size {
  if (!ratio) return { w, h }
  return {
    w: Math.max(1, Math.round(Math.min(w, h * ratio))),
    h: Math.max(1, Math.round(Math.min(h, w / ratio)))
  }
}

export function centered(size: Size, ratio: number): Rect {
  const { w, h } = fitRatio(size.w, size.h, ratio)
  return { x: Math.floor((size.w - w) / 2), y: Math.floor((size.h - h) / 2), w, h }
}

export function resize(start: Rect, grip: string, dx: number, dy: number, bounds: Size, ratio: number): Rect {
  const left = grip.includes('w')
  const top = grip.includes('n')
  const anchorX = left ? start.x + start.w : start.x
  const anchorY = top ? start.y + start.h : start.y
  const maxW = left ? anchorX : bounds.w - anchorX
  const maxH = top ? anchorY : bounds.h - anchorY
  let w = clamp(start.w + (/[ew]/.test(grip) ? Math.round(dx) * (left ? -1 : 1) : 0), 1, maxW)
  let h = clamp(start.h + (/[ns]/.test(grip) ? Math.round(dy) * (top ? -1 : 1) : 0), 1, maxH)
  // Locked crops only expose corners. Project the dragged corner onto the ratio diagonal.
  if (ratio) {
    const height = (w * ratio + h) / (1 + ratio * ratio)
    const limit = Math.min(maxH, maxW / ratio)
    h = Math.min(limit, Math.max(height, 1, 1 / ratio))
    w = Math.max(1, Math.round(h * ratio))
    h = Math.max(1, Math.round(h))
  }
  return { x: left ? anchorX - w : anchorX, y: top ? anchorY - h : anchorY, w, h }
}

export class History {
  private edits: Edit[]
  private index = 0

  constructor(first: Edit) { this.edits = [first] }
  get current() { return this.edits[this.index] }
  get canUndo() { return this.index > 0 }
  get canRedo() { return this.index < this.edits.length - 1 }

  push(next: Edit) {
    if (same(this.current, next)) return
    this.edits.splice(this.index + 1)
    this.edits.push(next)
    if (this.edits.length > 100) this.edits.shift()
    this.index = this.edits.length - 1
  }
  step(delta: -1 | 1) {
    this.index = clamp(this.index + delta, 0, this.edits.length - 1)
    return this.current
  }
}

// Same sRGB math for preview and export. Leave alpha and hidden RGB untouched.
export function adjust(pixels: Uint8ClampedArray, a: Adjustments, lut = toneTable(a)) {
  const basic = a.brightness || a.contrast || a.highlights || a.shadows || a.saturation || a.warmth || a.tint
  const contrast = 2 ** (a.contrast / 75)
  const offset = 127.5 * (1 - contrast) + a.brightness
  const sat = (1 + a.saturation / 100) * contrast
  const red = a.warmth * 0.52 + a.tint * 0.16
  const green = -a.tint * 0.4
  const blue = -a.warmth * 0.52 + a.tint * 0.16
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) continue
    if (basic) {
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2]
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
      const v = luma / 255
      const tone = a.shadows * (1 - v) * (1 - v) + a.highlights * v * v
      const base = luma * contrast + offset + tone
      pixels[i] = base + (r - luma) * sat + red
      pixels[i + 1] = base + (g - luma) * sat + green
      pixels[i + 2] = base + (b - luma) * sat + blue
    }
    if (lut) {
      pixels[i] = lut[pixels[i]]
      pixels[i + 1] = lut[256 + pixels[i + 1]]
      pixels[i + 2] = lut[512 + pixels[i + 2]]
    }
  }
}
