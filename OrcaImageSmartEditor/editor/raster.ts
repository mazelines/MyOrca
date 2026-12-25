import { adjust, neutral, type Edit, type Size } from './model'
import { toneTable } from './tone'
import { cuda } from './transfer'
import { encodeTga } from './tga'

export type Source = Size & { name: string, bitmap: ImageBitmap }
export type Format = 'png' | 'jpeg' | 'webp' | 'tga'
const maxBytes = 64 * 1024 * 1024

declare module 'orca' {
  interface PluginRequests {
    'image.read': {
      input: { path: string, offset: number, stamp: string }
      output: { mime: string, name: string, total: number, data: string, stamp: string }
    }
  }
}

export async function fromPath(path: string): Promise<File> {
  let offset = 0
  let stamp = ''
  const parts: BlobPart[] = []
  while (true) {
    const chunk = await orca.plugin.request('image.read', { path, offset, stamp })
    const data = atob(chunk.data)
    if (!data.length || chunk.total > maxBytes || chunk.total < offset + data.length) {
      throw new Error('이미지를 끝까지 읽지 못했습니다.')
    }
    const bytes = new Uint8Array(data.length)
    for (let i = 0; i < data.length; ++i) bytes[i] = data.charCodeAt(i)
    parts.push(bytes)
    offset += data.length
    stamp = chunk.stamp
    if (offset === chunk.total) return new File(parts, chunk.name, { type: chunk.mime })
  }
}

export async function decode(input: File | HTMLImageElement): Promise<Source> {
  if (input instanceof File) {
    if (!/^image\/(png|jpeg|webp)$/i.test(input.type) && (input.type || !/\.(png|jpe?g|webp)$/i.test(input.name))) {
      throw new Error('PNG, JPG, WebP 이미지를 선택해 주세요.')
    }
    if (input.size > maxBytes) throw new Error('64 MiB 이하의 이미지를 선택해 주세요.')
  } else {
    await input.decode()
  }
  const bitmap = await createImageBitmap(input).catch(() => {
    throw new Error('이미지를 열 수 없습니다. 파일 형식이나 손상 여부를 확인해 주세요.')
  })
  const { width: w, height: h } = bitmap
  if (w > 16384 || h > 16384 || w * h > 64_000_000) {
    bitmap.close()
    throw new Error('한 변 16,384px, 6,400만 화소 이하의 이미지를 선택해 주세요.')
  }
  return { bitmap, w, h, name: input instanceof File ? input.name : 'sunset.png' }
}

function context(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('이미지 캔버스를 만들 수 없습니다.')
  return ctx
}

export function surface(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

export function drawLayer(ctx: CanvasRenderingContext2D, layer: Edit['layers'][number]) {
  ctx.save()
  ctx.translate(layer.x, layer.y)
  if (layer.bitmap) ctx.drawImage(layer.bitmap, 0, 0)
  if (layer.text) {
    const t = layer.text
    ctx.font = (t.bold ? 'bold ' : '') + t.size + 'px ' + t.font
    ctx.textBaseline = 'top'
    ctx.fillStyle = t.fill
    t.value.split('\n').forEach((line, i) => ctx.fillText(line, 0, i * t.size * 1.25))
  }
  for (const patch of layer.patches) {
    ctx.globalAlpha = patch.opacity / 100
    ctx.globalCompositeOperation = patch.erase ? 'destination-out' : 'source-over'
    ctx.drawImage(patch.pixels, patch.x, patch.y)
  }
  ctx.restore()
}

function correct(ctx: CanvasRenderingContext2D, color: Edit['layers'][number]['color']) {
  if (!Object.values(color).some(Boolean)) return
  const { width, height } = ctx.canvas
  const rows = Math.max(1, Math.floor(1048576 / width))
  const table = toneTable(color)
  for (let y = 0; y < height; y += rows) {
    const pixels = ctx.getImageData(0, y, width, Math.min(rows, height - y))
    adjust(pixels.data, color, table)
    ctx.putImageData(pixels, 0, y)
  }
}

export function render(canvas: HTMLCanvasElement, source: Source, edit: Edit, before?: HTMLCanvasElement) {
  const { crop, turns, mirror, layers } = edit
  const { width, height } = canvas
  const output = context(canvas)
  output.clearRect(0, 0, width, height)
  const matrix = new DOMMatrix()
    .scale(width / crop.w, height / crop.h)
    .translate(-crop.x, -crop.y)
    .translate((turns % 2 ? source.h : source.w) / 2, (turns % 2 ? source.w : source.h) / 2)
    .scale(mirror ? -1 : 1, 1).rotate(turns * 90).translate(-source.w / 2, -source.h / 2)
  if (before) {
    before.width = width
    before.height = height
    const raw = context(before)
    raw.imageSmoothingQuality = 'high'
    raw.setTransform(matrix)
    raw.drawImage(source.bitmap, 0, 0)
  }
  // Composite one isolated layer at a time. An eraser never cuts a hole in lower layers.
  const direct = layers.length === 1 && layers[0].opacity === 100
  const buffer = direct ? canvas : surface(width, height)
  const ctx = context(buffer)
  for (const layer of layers) {
    if (!layer.visible || !layer.opacity) continue
    ctx.clearRect(0, 0, width, height)
    ctx.save()
    ctx.imageSmoothingQuality = 'high'
    ctx.setTransform(matrix)
    drawLayer(ctx, layer)
    ctx.restore()
    correct(ctx, layer.color)
    if (!direct) {
      output.save()
      output.globalAlpha = layer.opacity / 100
      output.globalCompositeOperation = layer.blend
      output.drawImage(buffer, 0, 0)
      output.restore()
    }
  }
  if (!direct) buffer.width = 0
}

export function histogram(graph: HTMLCanvasElement, preview: HTMLCanvasElement) {
  const ctx = context(graph)
  const { width, height } = graph
  ctx.drawImage(preview, 0, 0, width, height)
  const pixels = ctx.getImageData(0, 0, width, height).data
  ctx.clearRect(0, 0, width, height)
  const bins = [new Uint32Array(128), new Uint32Array(128), new Uint32Array(128)]
  let peak = 1
  for (let i = 0; i < pixels.length; i += 4) {
    if (!pixels[i + 3]) continue
    for (let c = 0; c < 3; c++) peak = Math.max(peak, ++bins[c][pixels[i + c] >> 1])
  }
  bins.forEach((values, i) => {
    ctx.fillStyle = ['#fc746a99', '#49cd9c99', '#638cfe9f'][i]
    ctx.beginPath()
    ctx.moveTo(0, height)
    values.forEach((v, x) => ctx.lineTo((x + .5) * width / 128, height * (1 - Math.sqrt(v / peak))))
    ctx.lineTo(width, height)
    ctx.fill()
  })
}

async function renderExport(canvas: HTMLCanvasElement, source: Source, edit: Edit) {
  const option = document.querySelector<HTMLInputElement>('#cuda')!
  const state = document.getElementById('processor')!
  const needsColor = edit.layers.some(l => l.visible && Object.values(l.color).some(Boolean))
  if (!option.checked || !needsColor) {
    state.textContent = ''
    return render(canvas, source, edit)
  }
  state.textContent = 'CUDA 처리 중…'
  const out = context(canvas)
  const layerCanvas = surface(canvas.width, canvas.height)
  try {
    for (const layer of edit.layers) {
      if (!layer.visible || !layer.opacity) continue
      render(layerCanvas, source, { ...edit, layers: [{ ...layer, opacity: 100, color: neutral() }] })
      if (Object.values(layer.color).some(Boolean)) {
        state.textContent = 'CUDA · ' + await cuda(context(layerCanvas), layer.color)
      }
      out.save()
      out.globalAlpha = layer.opacity / 100
      out.globalCompositeOperation = layer.blend
      out.drawImage(layerCanvas, 0, 0)
      out.restore()
    }
  } catch {
    state.textContent = 'CUDA 사용 불가 · CPU 처리'
    render(canvas, source, edit)
  } finally { layerCanvas.width = 0 }
}

export async function encode(source: Source, edit: Edit, format: Format): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = edit.crop.w
  canvas.height = edit.crop.h
  try {
    await renderExport(canvas, source, edit)
    if (format === 'tga') {
      const ctx = context(canvas)
      return encodeTga(canvas.width, canvas.height,
        (y, rows) => ctx.getImageData(0, y, canvas.width, rows).data, maxBytes)
    }
    if (format === 'jpeg') {
      const ctx = context(canvas)
      ctx.globalCompositeOperation = 'destination-over'
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    const mime = 'image/' + format
    const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, mime, 0.95))
    if (!blob || blob.type !== mime) throw new Error('인코딩에 실패했습니다. 다른 형식으로 저장해 주세요.')
    if (blob.size > maxBytes) throw new Error('저장 용량이 64 MiB를 넘습니다. 영역을 줄이거나 다른 형식을 선택해 주세요.')
    return blob
  } finally {
    canvas.width = canvas.height = 0
  }
}

export function outputName(name: string, format: Format) {
  return name.replace(/\.[^.]*$/, '') + '-edited.' + (format === 'jpeg' ? 'jpg' : format)
}
