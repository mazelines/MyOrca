import { clamp, type Adjustments, type Edit, type Layer, type Point } from './model'
import { autoLevels, curveTable, distribution, linear, setTone, standard, toneInput,
  type Component, type Curve, type Levels } from './tone'
import { render, surface, type Source } from './raster'
import { button, element, input } from './viewport'

type Tool = 'basic' | 'levels' | 'curves'
type Handle = keyof Levels
const colors = { rgb: '#eeeeef', red: '#ff8b86', green: '#7fdba0', blue: '#86b7ff' }
const presets: Record<string, Curve> = {
  linear,
  contrast: [linear[0], { x: 64, y: 43 }, { x: 191, y: 212 }, linear[1]],
  soft: [linear[0], { x: 64, y: 85 }, { x: 191, y: 170 }, linear[1]],
  lift: [linear[0], { x: 128, y: 163 }, linear[1]],
  dark: [linear[0], { x: 128, y: 93 }, linear[1]],
  negative: [{ x: 0, y: 255 }, { x: 255, y: 0 }]
}

// Keep the input histogram stable while dragging. Only the active layer within
// the crop is sampled, with the adjustments preceding this channel applied.
function sample(source: Source, edit: Edit, layer: Layer, tool: Exclude<Tool, 'basic'>, key: Component) {
  const { w, h } = edit.crop
  const scale = Math.min(1, 640 / Math.max(w, h))
  const buffer = surface(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)))
  const color = toneInput(layer.color, tool, key)
  render(buffer, source, { ...edit, layers: [{ ...layer, visible: true, opacity: 100, color }] })
  const pixels = buffer.getContext('2d')!.getImageData(0, 0, buffer.width, buffer.height)
  buffer.width = 0
  return distribution(pixels.data, key)
}

function histogram(ctx: CanvasRenderingContext2D, bins: Uint32Array, key: Component, curve: boolean) {
  const { width, height } = ctx.canvas
  ctx.clearRect(0, 0, width, height)
  // Leave space around the curve so endpoint handles are fully visible.
  const pad = curve ? 16 : 0
  const w = width - 2 * pad, h = height - 2 * pad
  ctx.save()
  ctx.translate(pad, pad)
  const peak = Math.max(1, ...bins)
  ctx.fillStyle = colors[key] + (curve ? '3b' : '99')
  bins.forEach((n, i) => {
    ctx.fillRect(i * w / 256, h, w / 256, -Math.sqrt(n / peak) * (h - 4))
  })
  ctx.lineWidth = 2
  ctx.strokeStyle = '#ffffff30'
  ctx.beginPath()
  for (let i = 0; i <= 4; ++i) {
    ctx.moveTo(i * w / 4, 0)
    ctx.lineTo(i * w / 4, h)
    ctx.moveTo(0, i * h / 4)
    ctx.lineTo(w, i * h / 4)
  }
  ctx.stroke()
  ctx.restore()
}

function drawCurve(graph: HTMLCanvasElement, bins: Uint32Array, key: Component, points: Curve, selected: number) {
  const ctx = graph.getContext('2d')!
  histogram(ctx, bins, key, true)
  const x = (n: number) => 16 + 512 * n / 255
  const y = (n: number) => x(255 - n)
  ctx.lineWidth = 2
  ctx.strokeStyle = '#ffffff65'
  ctx.setLineDash([8, 8])
  ctx.beginPath()
  ctx.moveTo(x(0), y(0))
  ctx.lineTo(x(255), y(255))
  ctx.stroke()
  ctx.setLineDash([])
  ctx.lineWidth = 4
  ctx.strokeStyle = colors[key]
  ctx.beginPath()
  curveTable(points).forEach((value, i) => ctx.lineTo(x(i), y(value)))
  ctx.stroke()
  points.forEach((p, i) => {
    ctx.beginPath()
    ctx.arc(x(p.x), y(p.y), i === selected ? 11 : 8, 0, 2 * Math.PI)
    ctx.fillStyle = i === selected ? '#3a81c7' : '#242426'
    ctx.fill()
    ctx.stroke()
  })
}

// One history entry per gesture, including release outside the graph.
function bindDrag(target: HTMLElement, begin: (e: PointerEvent) => ((e: PointerEvent) => void) | void, finish: () => void) {
  let move: ((e: PointerEvent) => void) | void
  target.onpointerdown = e => {
    if (e.button || !e.isPrimary || move) return
    move = begin(e)
    if (!move) return
    e.preventDefault()
    target.setPointerCapture(e.pointerId)
  }
  target.onpointermove = e => {
    if (target.hasPointerCapture(e.pointerId)) move?.(e)
  }
  target.onlostpointercapture = () => {
    if (!move) return
    move = undefined
    finish()
  }
}

export function bindTones(layer: () => Layer, write: (color: Adjustments, live: boolean) => void, refresh: () => void) {
  const graph = element<HTMLCanvasElement>('curveGraph')
  const preset = element<HTMLSelectElement>('curvePreset')
  const components = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-channel]'))
  const tabs = ['basic', 'levels', 'curves'] as const
  const handles = new Map<Handle, HTMLButtonElement>()
  let tool: Tool = 'basic'
  let channel: Component = 'rgb'
  let selected = 0
  let bins: Uint32Array = new Uint32Array(256)
  const levels = () => layer().color.levels?.[channel] ?? standard
  const curve = () => layer().color.curves?.[channel] ?? linear
  const interior = () => selected > 0 && selected < curve().length - 1

  function choose(next: Tool) {
    tool = next
    channel = 'rgb'
    selected = 0
    element('basicPanel').hidden = tool !== 'basic'
    element('tonePanel').hidden = tool === 'basic'
    element('levelPanel').hidden = tool !== 'levels'
    element('curvePanel').hidden = tool !== 'curves'
    button('toolReset').textContent = tool === 'levels' ? '레벨 초기화' : '곡선 초기화'
    for (const tab of tabs) button(tab).setAttribute('aria-pressed', String(tool === tab))
    document.querySelector('.scroll')!.scrollTop = 0
    refresh()
  }
  for (const tab of tabs) button(tab).onclick = () => choose(tab)
  for (const b of components) {
    const key = b.dataset.channel as Component
    b.style.setProperty('--channel', key === 'rgb' ? 'var(--fg)' : colors[key])
    b.onclick = () => {
      channel = key
      selected = 0
      refresh()
    }
  }

  function position(k: Handle) {
    const v = levels()
    if (k !== 'gamma') return v[k]
    return v.black + (v.white - v.black) * (.5 - Math.log10(v.gamma) / 2)
  }

  function paint() {
    if (tool === 'basic') return
    const state = layer().color[tool]
    button('channelReset').disabled = !state?.[channel]
    button('toolReset').disabled = !state
    for (const b of components) {
      const k = b.dataset.channel as Component
      b.setAttribute('aria-pressed', String(k === channel))
      b.classList.toggle('changed', !!state?.[k])
    }
    if (tool === 'levels') {
      const v = levels()
      input('black').max = String(v.white - 1)
      input('white').min = String(v.black + 1)
      for (const [k, handle] of handles) {
        input(k).value = k === 'gamma' ? v[k].toFixed(2) : String(v[k])
        handle.style.left = position(k) * 100 / 255 + '%'
        handle.title = input(k).getAttribute('aria-label') + ' ' + input(k).value
      }
    } else {
      const points = curve()
      selected = Math.min(selected, points.length - 1)
      const p = points[selected]
      preset.value = Object.keys(presets).find(k => JSON.stringify(presets[k]) === JSON.stringify(points)) ?? 'custom'
      input('curveX').min = String(selected ? points[selected - 1].x + 1 : 0)
      input('curveX').max = String(selected < points.length - 1 ? points[selected + 1].x - 1 : 255)
      input('curveX').value = String(p.x)
      input('curveY').value = String(p.y)
      button('deletePoint').disabled = !interior()
      drawCurve(graph, bins, channel, points, selected)
    }
  }

  function put(value: Levels | Curve, live = false) {
    write(setTone(layer().color, channel, value), live)
    if (live) paint()
  }
  const finish = () => write(layer().color, false)
  button('channelReset').onclick = () => {
    selected = 0
    put(tool === 'levels' ? standard : linear)
  }
  button('toolReset').onclick = () => {
    if (tool === 'basic') return
    const next = { ...layer().color }
    delete next[tool]
    selected = 0
    write(next, false)
  }
  button('autoLevels').onclick = () => {
    const next = autoLevels(bins)
    if (next) put(next)
  }

  function setLevel(k: Handle, n: number, live = false) {
    if (!Number.isFinite(n)) return paint()
    const v = k === 'gamma' ? Math.round(n * 100) / 100 : Math.round(n)
    put({ ...levels(), [k]: clamp(v, +input(k).min, +input(k).max) }, live)
  }
  function scale(id: string, keys: Handle[]) {
    const track = element(id)
    for (const k of keys) {
      const handle = document.createElement('button')
      handle.dataset.handle = k
      handle.style.setProperty('--fill', k === 'black' || k === 'low' ? '#111' : k === 'gamma' ? '#909090' : '#fff')
      handle.setAttribute('aria-label', input(k).getAttribute('aria-label')! + ' 조절')
      handle.onkeydown = e => {
        if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return
        e.preventDefault()
        const step = (k === 'gamma' ? -.01 : 1) * (e.shiftKey ? 10 : 1)
        setLevel(k, levels()[k] + (e.key === 'ArrowRight' ? step : -step))
      }
      handle.ondblclick = () => setLevel(k, standard[k])
      handles.set(k, handle)
      track.querySelector('.levelHandles')!.append(handle)
      input(k).onchange = () => setLevel(k, input(k).valueAsNumber)
    }
    bindDrag(track, e => {
      const rect = track.getBoundingClientRect()
      const value = (event: PointerEvent) => (event.clientX - rect.left) * 255 / rect.width
      const x = value(e)
      const hit = (e.target as HTMLElement).dataset.handle as Handle | undefined
      const k = hit ?? keys.reduce((a, b) => Math.abs(x - position(a)) <= Math.abs(x - position(b)) ? a : b)
      const offset = hit ? position(k) - x : 0
      const { black, white } = levels()
      const drag = (event: PointerEvent) => {
        const n = value(event) + offset
        setLevel(k, k === 'gamma' ? 10 ** clamp(1 - 2 * (n - black) / (white - black), -1, 1) : n, true)
      }
      handles.get(k)!.focus({ preventScroll: true })
      if (!hit) drag(e)
      return drag
    }, finish)
  }
  scale('inScale', ['black', 'gamma', 'white'])
  scale('outScale', ['low', 'high'])

  function movePoint(p: Point, live = false) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return paint()
    const next = [...curve()]
    const x = clamp(Math.round(p.x), +input('curveX').min, +input('curveX').max)
    next[selected] = { x, y: clamp(Math.round(p.y), 0, 255) }
    put(next, live)
  }
  function removePoint() {
    if (!interior()) return
    const next = curve().filter((_, i) => i !== selected)
    selected--
    put(next)
  }
  function at(e: MouseEvent) {
    const r = graph.getBoundingClientRect()
    const axis = (n: number) => clamp(Math.round((n * 544 - 16) * 255 / 512), 0, 255)
    return { x: axis((e.clientX - r.left) / r.width), y: axis((r.bottom - e.clientY) / r.height) }
  }
  function nearby(p: Point) {
    const distance = (q: Point) => Math.hypot(p.x - q.x, p.y - q.y)
    const closest = curve().reduce((a, b) => distance(a) < distance(b) ? a : b)
    return distance(closest) <= 9 * 255 / graph.clientWidth ? curve().indexOf(closest) : -1
  }
  bindDrag(graph, e => {
    graph.focus({ preventScroll: true })
    const p = at(e)
    const next = [...curve()]
    const hit = nearby(p)
    if (hit >= 0) {
      selected = hit
      paint()
    } else {
      const sameX = next.findIndex(q => q.x === p.x)
      if (sameX >= 0) next[sameX] = p
      else next.push(p)
      next.sort((a, b) => a.x - b.x)
      selected = next.indexOf(p)
      put(next, true)
    }
    const start = next[selected]
    return event => {
      const q = at(event)
      movePoint({ x: start.x + q.x - p.x, y: start.y + q.y - p.y }, true)
    }
  }, finish)
  graph.oncontextmenu = e => {
    e.preventDefault()
    const i = nearby(at(e))
    if (i > 0 && i < curve().length - 1) { selected = i; removePoint() }
  }
  graph.onkeydown = e => {
    const { x, y } = curve()[selected]
    const step = e.shiftKey ? 10 : 1
    if (e.key === 'Delete' || e.key === 'Backspace') removePoint()
    else if (e.key === 'ArrowLeft') movePoint({ x: x - step, y })
    else if (e.key === 'ArrowRight') movePoint({ x: x + step, y })
    else if (e.key === 'ArrowUp') movePoint({ x, y: y + step })
    else if (e.key === 'ArrowDown') movePoint({ x, y: y - step })
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  input('curveX').onchange = input('curveY').onchange = () => {
    movePoint({ x: input('curveX').valueAsNumber, y: input('curveY').valueAsNumber })
  }
  button('deletePoint').onclick = removePoint
  preset.onchange = () => {
    const next = presets[preset.value]
    selected = next.length > 2 ? 1 : 0
    put(next)
  }

  return function sync(source: Source, edit: Edit) {
    for (const k of ['levels', 'curves'] as const) button(k).classList.toggle('changed', !!layer().color[k])
    if (tool === 'basic') return
    bins = sample(source, edit, layer(), tool, channel)
    if (tool === 'levels') {
      const ctx = element<HTMLCanvasElement>('levelHist').getContext('2d')!
      histogram(ctx, bins, channel, false)
      button('autoLevels').disabled = !autoLevels(bins)
    }
    paint()
  }
}
