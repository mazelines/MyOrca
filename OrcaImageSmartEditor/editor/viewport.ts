import { centered, clamp, initial, move, oriented, resize, type Edit, type Rect } from './model'
import { histogram, render, type Source } from './raster'
import { samplePen, type Sample } from './pen'

export const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export const button = (id: string) => element<HTMLButtonElement>(id)
export const input = (id: string) => element<HTMLInputElement>(id)
const stage = element('stage')
const picture = element('picture')
const tip = element('tipCursor')
const box = element('selection')
const preview = element<HTMLCanvasElement>('preview')
const before = element<HTMLCanvasElement>('before')
const comparison = element('comparison')
const split = element('split')
const graph = element<HTMLCanvasElement>('histogram')
const zoomTools = ['minus', 'plus', 'fit', 'zoom'].map(button)

export class Viewport {
  tool = 'pan'
  interact?: (start: Sample) => ((p: Sample, done: boolean) => void) | void
  private space = false
  private pointer?: { clientX: number, clientY: number }
  private scale = 1
  private zoom = 0 // zero follows panel size
  private pan = { x: 0, y: 0 }
  private size = { w: 1, h: 1 }
  private image?: { source: Source, view: Edit }
  private frame = 0
  private crop?: Rect
  private ratio = 0
  private position = .5
  private drag?: (event: PointerEvent, done: boolean) => void

  constructor(private onCrop: (r: Rect, done: boolean) => void) {
    new ResizeObserver(() => this.layout()).observe(stage)
    document.addEventListener('keydown', e => {
      if (e.code === 'Space' && !(e.target as Element).closest('input,textarea,select,button,dialog')) {
        this.setSpace(true)
        e.preventDefault()
      }
    })
    document.addEventListener('keyup', e => {
      if (e.code === 'Space') this.setSpace(false)
    })
    window.addEventListener('blur', () => this.setSpace(false))
    input('diameter').addEventListener('input', () => this.updateTip())
    split.onpointerdown = e => {
      if (e.button !== 0) return
      split.setPointerCapture(e.pointerId)
      split.focus({ preventScroll: true })
      e.preventDefault()
    }
    split.onpointermove = e => {
      if (!split.hasPointerCapture(e.pointerId)) return
      const bounds = comparison.getBoundingClientRect()
      this.setSplit((e.clientX - bounds.left) / bounds.width)
    }
    split.ondblclick = () => this.setSplit(.5)
    split.onkeydown = e => {
      const delta = e.shiftKey ? .1 : .01
      const positions: Record<string, number> = {
        ArrowLeft: this.position - delta, ArrowRight: this.position + delta, Home: 0, End: 1
      }
      if (!(e.key in positions)) return
      e.preventDefault()
      this.setSplit(positions[e.key])
    }
    button('minus').onclick = () => this.magnify(this.scale / 1.25)
    button('plus').onclick = () => this.magnify(this.scale * 1.25)
    button('zoom').onclick = () => this.magnify(1)
    button('fit').onclick = () => this.fit()
    input('navZoom').oninput = () => this.magnify(2 ** input('navZoom').valueAsNumber)
    const mini = element('mini')
    const navigate = (e: PointerEvent) => {
      if (!this.image || this.crop) return
      const r = mini.getBoundingClientRect()
      this.pan.x = (.5 - (e.clientX - r.left) / r.width) * this.size.w * this.scale
      this.pan.y = (.5 - (e.clientY - r.top) / r.height) * this.size.h * this.scale
      this.layout()
    }
    mini.onpointerdown = e => { mini.setPointerCapture(e.pointerId); navigate(e) }
    mini.onpointermove = e => { if (mini.hasPointerCapture(e.pointerId)) navigate(e) }
    stage.onwheel = e => {
      if (picture.hidden || this.crop) return
      e.preventDefault()
      this.magnify(this.scale * (e.deltaY < 0 ? 1.12 : 1 / 1.12), e)
    }
    picture.onpointerenter = e => this.updateTip(e)
    picture.onpointerdown = e => this.begin(e)
    picture.onpointermove = e => {
      this.updateTip(e)
      if (picture.hasPointerCapture(e.pointerId)) {
        const samples = ['brush','erase'].includes(this.tool) ? e.getCoalescedEvents?.() : undefined
        if (samples?.length) for (const sample of samples) this.drag?.(sample, false)
        else this.drag?.(e, false)
      }
    }
    picture.onpointerleave = () => { this.pointer = undefined; tip.hidden = true }
    picture.onpointercancel = e => { this.drag?.(e, true); this.drag = undefined }
    picture.onpointerup = e => {
      if (!picture.hasPointerCapture(e.pointerId)) return
      this.drag?.(e, true)
      this.drag = undefined
    }
    picture.onlostpointercapture = () => {
      if (this.drag && this.crop) this.onCrop(this.crop, true)
      this.drag = undefined
    }
    box.onkeydown = e => {
      if (!this.crop || !e.key.startsWith('Arrow')) return
      e.preventDefault()
      const n = e.shiftKey ? 10 : 1
      const dx = e.key === 'ArrowLeft' ? -n : e.key === 'ArrowRight' ? n : 0
      const dy = e.key === 'ArrowUp' ? -n : e.key === 'ArrowDown' ? n : 0
      this.onCrop(move(this.crop, dx, dy, this.size), true)
    }
  }

  private setSpace(pressed: boolean) {
    if (this.space === pressed) return
    this.space = pressed
    this.layout()
  }

  private updateTip(event?: PointerEvent) {
    if (event) this.pointer = { clientX: event.clientX, clientY: event.clientY }
    tip.hidden = !this.pointer || this.space || !!this.crop || !['brush','erase'].includes(this.tool)
    if (!this.pointer || tip.hidden) return
    const r = picture.getBoundingClientRect()
    const diameter = Math.max(2, input('diameter').valueAsNumber * this.scale)
    Object.assign(tip.style, {
      left: this.pointer.clientX - r.left + 'px', top: this.pointer.clientY - r.top + 'px',
      width: diameter + 'px', height: diameter + 'px'
    })
  }

  // Move only the CSS clipping boundary while dragging. Neither bitmap changes.
  setSplit(fraction: number) {
    this.position = clamp(fraction, 0, 1)
    if (comparison.hidden) return
    const visible = comparison.getBoundingClientRect()
    const canvas = preview.getBoundingClientRect()
    const x = visible.left + this.position * visible.width - canvas.left
    split.style.left = this.position * 100 + '%'
    split.setAttribute('aria-valuenow', String(Math.round(this.position * 100)))
    before.style.clipPath = 'inset(0 ' + Math.max(0, canvas.width - x) + 'px 0 0)'
    preview.style.clipPath = 'inset(0 0 0 ' + Math.max(0, x) + 'px)'
    element('beforeLabel').hidden = this.position * visible.width < 82
    element('afterLabel').hidden = (1 - this.position) * visible.width < 94
  }

  private begin(e: PointerEvent) {
    if ((e.button > 1 && e.button !== 5) || this.drag) return
    stage.focus({ preventScroll: true })
    const dx = (evt: PointerEvent) => evt.clientX - e.clientX
    const dy = (evt: PointerEvent) => evt.clientY - e.clientY
    const rect = this.crop
    if (rect) {
      const target = e.target as HTMLElement
      const grip = target.dataset.grip
      const bounds = picture.getBoundingClientRect()
      const x = clamp(Math.round((e.clientX - bounds.left) / this.scale), 0, this.size.w - 1)
      const y = clamp(Math.round((e.clientY - bounds.top) / this.scale), 0, this.size.h - 1)
      box.focus({ preventScroll: true })
      this.drag = (evt, done) => {
        const u = dx(evt) / this.scale, v = dy(evt) / this.scale
        if (grip) this.onCrop(resize(rect, grip, u, v, this.size, this.ratio), done)
        else if (target === box) this.onCrop(move(rect, u, v, this.size), done)
        else {
          if (Math.abs(dx(evt)) + Math.abs(dy(evt)) < 3) return this.onCrop(rect, done)
          const direction = (v < 0 ? 'n' : 's') + (u < 0 ? 'w' : 'e')
          this.onCrop(resize({ x, y, w: 1, h: 1 }, direction, u, v, this.size, this.ratio), done)
        }
      }
    } else if (!this.space && !e.button && this.tool === 'zoom') {
      this.magnify(this.scale * (e.altKey ? .5 : 2), e)
      return
    } else if (!this.space && e.button !== 1 && this.tool !== 'pan' && this.interact) {
      const r = picture.getBoundingClientRect()
      const point = (ev: PointerEvent) => ({
        ...samplePen(ev),
        x: clamp((ev.clientX - r.left) / this.scale, 0, this.size.w),
        y: clamp((ev.clientY - r.top) / this.scale, 0, this.size.h)
      })
      const run = this.interact(point(e))
      if (!run) return
      this.drag = (event, done) => run(point(event), done)
    } else {
      const { x, y } = this.pan
      this.drag = evt => {
        this.pan = { x: x + dx(evt), y: y + dy(evt) }
        this.layout()
      }
    }
    picture.setPointerCapture(e.pointerId)
    e.preventDefault()
  }

  private magnify(scale: number, event?: MouseEvent) {
    this.zoom = clamp(scale, .01, 32)
    const bounds = stage.getBoundingClientRect()
    const x = event ? event.clientX - bounds.left - bounds.width / 2 : 0
    const y = event ? event.clientY - bounds.top - bounds.height / 2 : 0
    this.pan.x = x - (x - this.pan.x) * this.zoom / this.scale
    this.pan.y = y - (y - this.pan.y) * this.zoom / this.scale
    this.layout()
  }

  fit() {
    this.zoom = 0
    this.pan = { x: 0, y: 0 }
    this.layout()
  }

  private layout() {
    if (picture.hidden) return
    const { w, h } = this.size
    const sw = stage.clientWidth, sh = stage.clientHeight
    this.scale = this.zoom || Math.max(.001, Math.min((sw - 48) / w, (sh - 48) / h, 2))
    const width = w * this.scale, height = h * this.scale
    const mx = Math.max(0, (width - sw) / 2), my = Math.max(0, (height - sh) / 2)
    this.pan.x = clamp(this.pan.x, -mx, mx)
    this.pan.y = clamp(this.pan.y, -my, my)
    Object.assign(picture.style, {
      width: width + 'px', height: height + 'px',
      left: (sw - width) / 2 + this.pan.x + 'px', top: (sh - height) / 2 + this.pan.y + 'px',
      cursor: this.crop ? 'crosshair' : this.tool === 'brush' ? (this.space ? 'grab' : 'none') :
        this.tool === 'pan' ? (mx || my ? 'grab' : 'default') :
        this.tool === 'zoom' ? 'zoom-in' : this.tool === 'move' ? 'move' : this.tool === 'text' ? 'text' : 'crosshair'
    })
    this.updateTip()
    if (!comparison.hidden) {
      Object.assign(comparison.style, {
        left: Math.max(0, (sw - width) / 2) + 'px', top: Math.max(0, (sh - height) / 2) + 'px',
        width: Math.min(width, sw) + 'px', height: Math.min(height, sh) + 'px'
      })
    }
    button('zoom').textContent = Math.round(this.scale * 100) + '%'
    input('navZoom').disabled = !!this.crop
    input('navZoom').value = String(Math.log2(this.scale))
    for (const tool of zoomTools) tool.disabled = !!this.crop
    button('fit').setAttribute('aria-pressed', String(!this.zoom))
    cancelAnimationFrame(this.frame)
    this.frame = requestAnimationFrame(() => this.paint())
  }

  private paint() {
    if (!this.image) return
    const { source, view } = this.image
    const { x, y, w, h } = view.crop
    // Crop the viewport in source coordinates before sampling. At 100% a large
    // original shows real pixels without allocating a full-size preview.
    const halfW = stage.clientWidth / 2, halfH = stage.clientHeight / 2
    const cx = w / 2 - this.pan.x / this.scale, cy = h / 2 - this.pan.y / this.scale
    const left = Math.max(0, Math.floor(cx - halfW / this.scale))
    const top = Math.max(0, Math.floor(cy - halfH / this.scale))
    const width = Math.min(w, Math.ceil(cx + halfW / this.scale)) - left
    const height = Math.min(h, Math.ceil(cy + halfH / this.scale)) - top
    if (width <= 0 || height <= 0) return
    const sampling = Math.min(1, Math.max(this.scale * devicePixelRatio, Math.sqrt(2000000 / (width * height))))
    preview.width = Math.max(1, Math.round(width * sampling))
    preview.height = Math.max(1, Math.round(height * sampling))
    const bounds = {
      left: left * this.scale + 'px', top: top * this.scale + 'px',
      width: width * this.scale + 'px', height: height * this.scale + 'px'
    }
    Object.assign(preview.style, bounds)
    preview.style.imageRendering = before.style.imageRendering = this.scale >= 4 ? 'pixelated' : 'auto'
    const visibleEdit = { ...view, crop: { x: x + left, y: y + top, w: width, h: height } }
    render(preview, source, visibleEdit, comparison.hidden ? undefined : before)
    if (!comparison.hidden) {
      Object.assign(before.style, bounds)
      this.setSplit(this.position)
    }
    histogram(graph, preview)
    const mini = element<HTMLCanvasElement>('mini')
    const map = element('map')
    if (map.clientWidth) {
      const ratio = Math.min((map.clientWidth - 12) / w, (map.clientHeight - 12) / h)
      mini.width = Math.max(1, Math.round(w * ratio))
      mini.height = Math.max(1, Math.round(h * ratio))
      render(mini, source, view)
      const rect = element('visibleRect')
      rect.hidden = false
      Object.assign(rect.style, {
        left: (map.clientWidth - mini.width)/2 + left * ratio + 'px',
        top: (map.clientHeight - mini.height)/2 + top * ratio + 'px',
        width: width * ratio + 'px', height: height * ratio + 'px'
      })
    }
  }

  selection(rect: Rect | undefined, ratio: number) {
    this.crop = rect
    this.ratio = ratio
    box.hidden = !rect
    picture.classList.toggle('cutting', !!rect)
    box.classList.toggle('locked', !!ratio)
    if (rect) Object.assign(box.style, {
      left: 100 * rect.x / this.size.w + '%', top: 100 * rect.y / this.size.h + '%',
      width: 100 * rect.w / this.size.w + '%', height: 100 * rect.h / this.size.h + '%'
    })
  }

  show(source: Source, edit: Edit, cutting: boolean, ratio: number, original: boolean, compare: boolean) {
    const view = original ? initial(source) : cutting
      ? { ...edit, crop: centered(oriented(source, edit.turns), 0) } : edit
    const { w, h } = view.crop
    picture.hidden = false
    element('welcome').hidden = true
    element('original').hidden = !original
    comparison.hidden = before.hidden = !compare
    if (!compare) {
      preview.style.clipPath = ''
      if (before.width) before.width = 0
    }
    graph.hidden = false
    if (this.size.w !== w || this.size.h !== h || cutting) {
      this.zoom = 0
      this.pan = { x: 0, y: 0 }
    }
    this.image = { source, view }
    this.size = { w, h }
    this.selection(cutting && !original ? edit.crop : undefined, ratio)
    this.layout()
  }
}
