import { brushScale, matchPressure, type Sample } from './pen'
import { readAbr, type Tip } from './abr'
import { clamp, sourcePoint, type Edit, type Layer, type Point, type Rect, type Size } from './model'
import { drawLayer, surface } from './raster'
import { button, element, input } from './viewport'
import { notify } from './files'

export type Mask = { shape: string, points: Point[] }

export function bounds(points: Point[]): Rect {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const { x, y } of points) {
    left = Math.min(left, Math.floor(x))
    top = Math.min(top, Math.floor(y))
    right = Math.max(right, Math.ceil(x))
    bottom = Math.max(bottom, Math.ceil(y))
  }
  return { x: left, y: top, w: right - left, h: bottom - top }
}

function outline(mask: Mask) {
  const { x, y, w, h } = bounds(mask.points)
  if (mask.shape === 'oval') return 'M'+x+' '+(y+h/2)+'a'+w/2+' '+h/2+' 0 1 0 '+w+' 0a'+w/2+' '+h/2+' 0 1 0 '+(-w)+' 0Z'
  if (mask.shape === 'lasso') return 'M' + mask.points.map(p => p.x + ' ' + p.y).join('L') + 'Z'
  return 'M'+x+' '+y+'h'+w+'v'+h+'h-'+w+'Z'
}

export function showMask(edit: Edit, mask?: Mask) {
  const svg = element('marquee')
  svg.setAttribute('viewBox', '0 0 ' + edit.crop.w + ' ' + edit.crop.h)
  const d = mask ? outline(mask) : ''
  svg.querySelectorAll('path').forEach(path => path.setAttribute('d', d))
  element('selectionTools').hidden = !mask
}

function toSource(size: Size, edit: Edit, mask: Mask) {
  return { shape: mask.shape, points: mask.points.map(p => sourcePoint(size, edit, p)) }
}

// Sample only the selected area. Erasing uses the same mask as copying.
export function extract(size: Size, edit: Edit, mask: Mask, layer: Layer, erase: boolean) {
  const region = toSource(size, edit, mask)
  const { x, y, w, h } = bounds(region.points)
  const pixels = surface(w, h)
  const ctx = pixels.getContext('2d')!
  ctx.translate(-x, -y)
  ctx.clip(new Path2D(outline(region)))
  if (erase) ctx.fillRect(x, y, w, h)
  else drawLayer(ctx, layer)
  return { x, y, pixels }
}

const preset = element<HTMLSelectElement>('preset')
const tips = new Map<string, Tip>()
const brushes = [[3, 91, 88, 10, 20, 20, 5], [18, 65, 82, 14, 16, 20, 14], [24, 100, 100, 10, 24, 10, 0], [105, 10, 32, 20, 36, 22, 22]]
const settings = new Map<string, number[]>()
const options = ['diameter', 'hardness', 'flow', 'spacing', 'stabilizer', 'minimum', 'sensitivity']

function stamp() {
  const key = preset.value
  const shape = tips.get(key)
  const size = Math.min(768, Math.max(64, input('diameter').valueAsNumber))
  const hardness = input('hardness').valueAsNumber / 100
  // A large imported tip need not allocate a full-resolution RGBA canvas on
  // every slider input. Keep the original mask and sample it at brush scale.
  const factor = shape ? Math.min(1, 1024 / Math.max(shape.width, shape.height)) : 1
  const w = shape ? Math.max(1, Math.round(shape.width * factor)) : size
  const h = shape ? Math.max(1, Math.round(shape.height * factor)) : size
  const texture = surface(w, h)
  const ctx = texture.getContext('2d')!
  const pixels = ctx.createImageData(w, h)
  let seed = 781
  for (let i = 0; i < w * h; i++) {
    const d = Math.hypot((i % w + .5) / w - .5, (Math.floor(i / w) + .5) / h - .5) * 2
    const softness = clamp((1 - d) / Math.max(.012, 1 - hardness), 0, 1)
    const noise = (seed = seed * 16807 % 2147483647) / 2147483647
    let alpha = softness
    if (shape) {
      const x = Math.floor((i % w + .5) * shape.width / w)
      const y = Math.floor((Math.floor(i / w) + .5) * shape.height / h)
      alpha = shape.alpha[y * shape.width + x] / 255 * (hardness + (1 - hardness) * softness)
    }
    else if (key === '4B 연필') alpha *= noise ** 4 * .75
    else if (key === '워터컬러') alpha *= (.14 + noise * .10) * (1 + .6 * Math.sin(d * 10))
    else if (key === '샤프펜스') alpha *= .28 + .32 * noise
    pixels.data[i * 4 + 3] = alpha * 255
  }
  ctx.putImageData(pixels, 0, 0)
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = input('ink').value
  ctx.fillRect(0, 0, w, h)
  return texture
}

function stroke(ctx: CanvasRenderingContext2D, tip: HTMLCanvasElement, diameter: number) {
  const scale = diameter / Math.max(tip.width, tip.height)
  const w = scale * tip.width, h = scale * tip.height
  const spacing = input('spacing').valueAsNumber / 100
  let last: Point | undefined
  let next = 0, previousSize = 1
  return (point: Point, factor = 1) => {
    if (!last) { last = point; previousSize = factor }
    const dx = point.x - last.x, dy = point.y - last.y
    const length = Math.hypot(dx, dy)
    while (next <= length) {
      const t = next / (length || 1)
      const f = previousSize + (factor - previousSize) * t
      ctx.drawImage(tip, last.x + t * dx - w*f/2, last.y + t * dy - h*f/2, w*f, h*f)
      next += Math.max(.35, diameter * f * spacing)
    }
    previousSize = factor
    next -= length
    last = point
  }
}

let brush: HTMLCanvasElement
function sample() {
  settings.set(preset.value, options.map(key => input(key).valueAsNumber))
  brush = stamp()
  const canvas = element<HTMLCanvasElement>('strokeSample')
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.globalAlpha = input('flow').valueAsNumber / 100
  const line = stroke(ctx, brush, clamp(input('diameter').valueAsNumber, 5, 52))
  for (let x = 30; x <= canvas.width - 30; x++) line({ x, y: 42 + 13 * Math.sin(x / 62) })
  for (const key of options) input(key).nextElementSibling!.textContent = input(key).value + (key === 'diameter' ? 'px' : '%')
}
preset.onchange = () => {
  const defaults = settings.get(preset.value) || brushes[preset.selectedIndex] || [96, 100, 100, 18, 24, 10, 0]
  options.forEach((key, index) => input(key).value = String(defaults[index]))
  sample()
}
for (const key of [...options, 'ink']) input(key).oninput = sample
button('abrOpen').onclick = () => input('abr').click()
input('abr').onchange = async () => {
  const file = input('abr').files?.[0]
  if (!file) return
  input('abr').value = ''
  try {
    if (file.size > 128 * 1024 * 1024) throw new Error('ABR은 128 MiB까지 열 수 있습니다.')
    const result = readAbr(await file.arrayBuffer())
    tips.clear()
    preset.options.length = brushes.length
    result.tips.forEach((tip, i) => {
      const name = file.name.replace(/\.abr$/i, '') + ' ' + (i + 1)
      tips.set(name, tip)
      preset.add(new Option(name))
    })
    preset.selectedIndex = brushes.length
    preset.dispatchEvent(new Event('change'))
    notify('브러시 ' + tips.size + '개를 불러왔습니다.' + (result.skipped ? ' 일부 항목은 건너뛰었습니다.' : ''))
  } catch (err) { notify(err instanceof Error ? err.message : 'ABR을 읽지 못했습니다.') }
}
sample()

export function startStroke(size: Size, edit: Edit, layer: Layer, erase: boolean, mask?: Mask) {
  const pixels = surface(size.w, size.h)
  const ctx = pixels.getContext('2d')!
  if (mask) ctx.clip(new Path2D(outline(toSource(size, edit, mask))))
  const diameter = input('diameter').valueAsNumber
  let paint = stroke(ctx, brush, diameter)
  const opacity = input('flow').valueAsNumber
  const points: Point[] = []
  const samples: Sample[] = []
  const smooth = input('stabilizer').valueAsNumber / 100
  let factor = 1
  function add(p: Sample, done: boolean) {
    const point = sourcePoint(size, edit, p)
    const previous = points.at(-1)
    const target = done ? factor : brushScale(p.pressure)
    if (previous && !done) {
      const weight = 1 / (1 + 10 * smooth ** 1.7)
      point.x = previous.x + (point.x - previous.x) * weight
      point.y = previous.y + (point.y - previous.y) * weight
      factor += (target - factor) * Math.max(.22, weight)
    } else factor = target
    points.push(point)
    paint(point, factor)
  }
  return (p: Sample, done: boolean): Layer => {
    samples.push(p)
    if (done && matchPressure(samples)) {
      ctx.clearRect(0, 0, size.w, size.h)
      points.length = 0
      paint = stroke(ctx, brush, diameter)
      if (samples.some(s => s.eraser)) erase = true
      samples.forEach((sample, index) => add(sample, index === samples.length - 1))
    } else add(p, done)
    let patch = { x: -layer.x, y: -layer.y, pixels, erase, opacity }
    if (done) {
      // Only retain the touched rectangle for history, never a canvas per pointer move.
      const b = bounds(points), margin = Math.ceil(diameter / 2) + 2
      const x = Math.max(0, b.x - margin), y = Math.max(0, b.y - margin)
      const w = Math.min(size.w, b.x + b.w + margin) - x
      const h = Math.min(size.h, b.y + b.h + margin) - y
      const small = surface(w, h)
      small.getContext('2d')!.drawImage(pixels, x, y, w, h, 0, 0, w, h)
      patch = { ...patch, pixels: small, x: x - layer.x, y: y - layer.y }
      pixels.width = 0
    }
    return { ...layer, patches: [...layer.patches, patch] }
  }
}
