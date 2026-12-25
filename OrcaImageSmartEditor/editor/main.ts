import './icons'
import './palette'
import { enablePen, type Sample } from './pen'
import { bounds, extract, showMask, startStroke, type Mask } from './paint'
import { History, centered, clamp, controls, fitRatio, initial, oriented, transform,
  makeLayer, same, sourcePoint, type Channel, type Edit, type Layer, type Point, type Caption } from './model'
import { drawLayer, encode, surface, type Source } from './raster'
import { upscale } from './transfer'
import { bindOpen, discardPrepared, exportImage, format, notify } from './files'
import { Viewport, button, element, input } from './viewport'
import { bindTones } from './tonePanel'
import { cutoutDialog } from './cutout'

let source: Source | undefined
let edit = initial({ w: 1, h: 1 })
let history = new History(edit)
let saved = edit
let cutting = false
let stack = false
let tool = 'pan'
let active = 1, nextId = 2
let mask: Mask | undefined
const layer = () => edit.layers.find(l => l.id === active) ?? edit.layers[edit.layers.length - 1]
const changeLayer = (next: Layer, base = edit) => ({ ...base, layers: base.layers.map(l => l.id === next.id ? next : l) })
const toolButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-tool]'))
let original = false
let comparing = false
let ratioKey = '0'
let exporting = false
const channels = Object.keys(controls) as Channel[]
const dimensions = ['w', 'h', 'x', 'y'] as const
const ratios = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-ratio]'))
const size = () => oriented(source!, edit.turns)

function ratio() {
  if (ratioKey === 'source') return source ? size().w / size().h : 0
  const [w, h = 1] = ratioKey.split('/').map(Number)
  return w / h
}

const view = new Viewport((crop, done) => {
  edit = { ...edit, crop }
  view.selection(crop, ratio())
  updateSize()
  if (done) commit(edit)
})

const syncTones = bindTones(layer, (color, live) => {
  const next = changeLayer({ ...layer(), color })
  if (!live) return commit(next)
  original = false
  edit = next
  view.show(source!, edit, false, 0, false, comparing)
}, refresh)

function updateSize() {
  const { w, h } = size()
  const c = edit.crop
  const max = { w, h, x: w - c.w, y: h - c.h }
  for (const key of dimensions) {
    input(key).value = String(c[key])
    input(key).max = String(max[key])
  }
  element('size').textContent = original ? source!.w + ' × ' + source!.h : c.w + ' × ' + c.h
}

function refresh() {
  button('adjust').setAttribute('aria-pressed', String(!cutting && !stack))
  button('crop').setAttribute('aria-pressed', String(cutting))
  button('layers').setAttribute('aria-pressed', String(stack))
  element('stack').hidden = !stack
  element('colors').hidden = cutting || stack
  view.tool = original || comparing || cutting ? 'pan' : tool
  enablePen(!!source && ['brush','erase'].includes(view.tool))
  for (const item of toolButtons) {
    item.disabled = !source
    item.setAttribute('aria-pressed', String(item.dataset.tool === view.tool))
  }
  element('cut').hidden = !cutting
  for (const option of ratios) option.setAttribute('aria-pressed', String(option.dataset.ratio === ratioKey))
  button('compare').setAttribute('aria-pressed', String(comparing))
  button('originalView').setAttribute('aria-pressed', String(original))
  button('compare').disabled = button('originalView').disabled = !source
  button('undo').disabled = !history.canUndo
  button('redo').disabled = !history.canRedo
  button('cutout').disabled = button('save').disabled = button('copy').disabled = button('upscale').disabled = !source || exporting
  for (const id of ['colors', 'cut', 'stack', 'layerDock']) element<HTMLFieldSetElement>(id).disabled = !source
  if (!source) return
  active = layer().id
  element('target').textContent = edit.layers.length > 1 ? '보정 대상 · ' + layer().name : ''
  if (!cutting && !stack) syncTones(source, edit)
  renderPanel()
  showMask(edit, cutting || original || comparing ? undefined : mask)
  button('reset').disabled = same(edit, initial(source))
  for (const key of channels) {
    const v = layer().color[key]
    input(key).value = input(key + 'Number').value = String(v)
    if (input(key).closest('#light')) {
      const a = Math.min(50, 50 + v / 2), b = Math.max(50, 50 + v / 2)
      input(key).style.setProperty('--rail', 'linear-gradient(90deg,var(--track) ' + a +
        '%,var(--active) ' + a + '% ' + b + '%,var(--track) ' + b + '%)')
    }
  }
  updateSize()
  view.show(source, edit, cutting, ratio(), original, comparing)
}

function commit(next: Edit) {
  original = false
  history.push(next)
  edit = history.current
  discardPrepared()
  refresh()
}

function setColor(key: Channel, value: number) {
  commit(changeLayer({ ...layer(), color: { ...layer().color, [key]: value } }))
}
function chooseMode(crop: boolean) {
  document.body.classList.remove('hide-left')
  stack = false
  tool = 'pan'
  if (crop) mask = undefined
  original = false
  if (crop) comparing = false
  cutting = crop
  refresh()
  if (source && crop) element('selection').focus({ preventScroll: true })
}
button('adjust').onclick = button('apply').onclick = () => chooseMode(false)
button('crop').onclick = () => chooseMode(true)

for (const key of channels) {
  const row = document.createElement('div')
  row.className = 'control'
  const label = document.createElement('label')
  label.textContent = controls[key]
  label.htmlFor = key
  const number = document.createElement('input')
  const slider = document.createElement('input')
  number.type = 'number'
  number.id = key + 'Number'
  slider.type = 'range'
  slider.id = key
  for (const el of [number, slider]) {
    el.min = '-100'
    el.max = '100'
    el.value = '0'
    el.setAttribute('aria-label', controls[key] + (el === number ? ' 수치' : ''))
    el.onchange = () => {
      const value = el.value === '' ? layer().color[key] : clamp(Math.round(Number(el.value)), -100, 100)
      setColor(key, value)
    }
    el.ondblclick = () => setColor(key, 0)
  }
  slider.oninput = () => {
    original = false
    edit = changeLayer({ ...layer(), color: { ...layer().color, [key]: Number(slider.value) } })
    refresh()
  }
  row.append(label, number, slider)
  element(['saturation', 'warmth', 'tint'].includes(key) ? 'color' : 'light').append(row)
}
for (const group of ['light', 'color']) {
  button(group + 'Reset').onclick = () => {
    const color = { ...layer().color }
    for (const key of channels) if (input(key).closest('#' + group)) color[key] = 0
    commit(changeLayer({ ...layer(), color }))
  }
}

for (const option of ratios) {
  option.onclick = () => {
    ratioKey = option.dataset.ratio!
    commit({ ...edit, crop: ratio() ? centered(size(), ratio()) : edit.crop })
  }
}
for (const key of dimensions) {
  const field = input(key)
  field.onchange = () => {
    const c = { ...edit.crop }
    const value = Math.round(field.valueAsNumber)
    if (!Number.isFinite(value)) return updateSize()
    c[key] = clamp(value, Number(field.min), Number(field.max))
    const { w, h } = size()
    const r = ratio()
    if (r && (key === 'w' || key === 'h')) {
      const target = key === 'w' ? fitRatio(c.w, h, r) : fitRatio(w, c.h, r)
      Object.assign(c, target)
    }
    c.x = Math.min(c.x, w - c.w)
    c.y = Math.min(c.y, h - c.h)
    commit({ ...edit, crop: c })
  }
}
button('rotate').onclick = () => {
  ratioKey = '0'
  commit(transform(source!, edit, 'rotate'))
}
button('flip').onclick = () => commit(transform(source!, edit, 'flip'))
button('uncrop').onclick = () => {
  ratioKey = '0'
  commit({ ...edit, crop: centered(size(), 0) })
}
button('reset').onclick = () => {
  mask = undefined
  ratioKey = '0'
  view.fit()
  commit(initial(source!))
}

function step(delta: -1 | 1) {
  const next = history.step(delta)
  if (next.crop !== edit.crop) ratioKey = '0'
  mask = undefined
  original = false
  edit = next
  discardPrepared()
  refresh()
}
button('undo').onclick = () => step(-1)
button('redo').onclick = () => step(1)
button('compare').onclick = () => {
  original = cutting = false
  comparing = !comparing
  refresh()
  if (comparing) element('split').focus({ preventScroll: true })
}
button('originalView').onclick = () => {
  comparing = false
  original = !original
  refresh()
}

bindOpen(() => !same(saved, edit), (next, insert) => {
  if (insert && source) {
    const item = makeLayer(nextId++, next.name, next.bitmap)
    item.x = Math.round((source.w - next.w) / 2)
    item.y = Math.round((source.h - next.h) / 2)
    addLayer(item)
    chooseTool('move')
    return
  }
  stack = false
  tool = 'pan'
  mask = undefined
  active = 1
  nextId = 2
  source?.bitmap.close()
  source = next
  saved = edit = initial(next)
  history = new History(edit)
  ratioKey = '0'
  cutting = comparing = original = false
  view.setSplit(.5)
  discardPrepared()
  element('name').textContent = element('name').title = next.name
  view.fit()
  refresh()
})

async function output(copy: boolean) {
  if (!source || exporting) return
  const snapshot = edit
  const image = source
  original = false
  exporting = true
  refresh()
  try {
    if (await exportImage(image, snapshot, copy) && source === image) saved = snapshot
  } finally {
    exporting = false
    refresh()
  }
}
button('save').onclick = () => void output(false)
button('copy').onclick = () => void output(true)
input('cuda').onchange = discardPrepared
button('cutout').onclick = async () => {
  if (!source || exporting) return
  const snapshot = edit, image = source
  exporting = true
  refresh()
  try {
    const next = await cutoutDialog(image, snapshot, layer(), nextId)
    if (!next || source !== image || edit !== snapshot) return
    active = nextId++
    original = comparing = cutting = stack = false
    tool = 'pan'
    mask = undefined
    if (format() === 'jpeg') element<HTMLSelectElement>('format').value = 'png'
    commit(next)
    notify('배경 제거 레이어를 추가했습니다. PNG, WebP 또는 TGA로 저장하면 투명도가 유지됩니다.')
  } finally {
    exporting = false
    refresh()
  }
}
button('upscale').onclick = async () => {
  if (!source || exporting) return
  if (edit.crop.w * edit.crop.h > 16000000) return notify('UpscaleCanva 전송 한도는 1,600만 화소입니다.')
  exporting = true
  refresh()
  notify('UpscaleCanva로 작업본을 보내는 중…', 0)
  try {
    const job = await upscale(await encode(source, edit, 'png'))
    notify('UpscaleCanva에 등록했습니다. 작업 번호 ' + job.slice(0, 8), 7000)
  } catch (err) {
    notify(err instanceof Error ? err.message : 'UpscaleCanva로 전송하지 못했습니다.')
  } finally {
    exporting = false
    refresh()
  }
}
element('format').onchange = () => {
  discardPrepared()
  notify(format() === 'jpeg' ? 'JPG는 투명한 부분을 흰색으로 저장합니다.' : '')
}
document.addEventListener('keydown', e => {
  if (e.isComposing || document.querySelector('dialog[open]')) return
  const key = e.key.toLowerCase()
  if (e.target instanceof HTMLTextAreaElement) return
  if (source && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (key === 'l' || key === 'm')) {
    e.preventDefault()
    if (e.target instanceof HTMLInputElement) e.target.blur()
    document.body.classList.remove('hide-palettes')
    chooseMode(false)
    const tab = button(key === 'l' ? 'levels' : 'curves')
    tab.click()
    tab.focus({ preventScroll: true })
    return
  }
  if (e.target instanceof HTMLSelectElement && !(e.ctrlKey || e.metaKey)) return
  if (e.target instanceof HTMLInputElement && e.target.type === 'number') {
    if (key === 'enter') e.target.blur()
    if (key !== 's') return
    e.target.blur()
  }
  if (source && shortcuts(e, key)) { e.preventDefault(); return }
  let action: string | undefined
  if (e.ctrlKey || e.metaKey) {
    if (key === '0') action = 'fit'
    if (key === '1') action = 'zoom'
    if (key === '+' || key === '=') action = 'plus'
    if (key === '-') action = 'minus'
    if (key === 'z') action = e.shiftKey ? 'redo' : 'undo'
    if (key === 'y') action = 'redo'
    if (key === 's') action = 'save'
    if (key === 'o') action = 'open'
  } else if (key === 'escape' && comparing) action = 'compare'
  else if (key === 'escape' && original) action = 'originalView'
  else if (key === 'enter' && cutting && e.target === element('selection')) action = 'apply'
  if (action) {
    e.preventDefault()
    button(action).click()
  }
})

function chooseTool(name: string) {
  if (!source) return
  tool = name
  cutting = original = comparing = false
  stack = !['pan', 'zoom'].includes(name) || stack
  if (stack) document.body.classList.remove('hide-left')
  refresh()
  element('stage').focus()
  if (stack) document.querySelector('.scroll')!.scrollTop = 0
}
for (const item of toolButtons) item.onclick = () => chooseTool(item.dataset.tool!)
button('layers').onclick = () => { stack = true; chooseTool('pan') }

function addLayer(item: Layer, base = edit) {
  const layers = base.layers.slice()
  layers.splice(layers.findIndex(l => l.id === active) + 1, 0, item)
  active = item.id
  commit({ ...base, layers })
}
button('blank').onclick = () => {
  const id = nextId++
  addLayer(makeLayer(id, '레이어 ' + id))
}
button('duplicate').onclick = () => addLayer({ ...layer(), id: nextId++, name: layer().name + ' 복사' })
button('remove').onclick = () => {
  const layers = edit.layers.filter(l => l.id !== active)
  if (!layers.length) return
  active = layers[layers.length - 1].id
  commit({ ...edit, layers })
}
function reorder(delta: number) {
  const layers = edit.layers.slice(), i = layers.indexOf(layer())
  layers.splice(i + delta, 0, ...layers.splice(i, 1))
  commit({ ...edit, layers })
}
button('raise').onclick = () => reorder(1)
button('lower').onclick = () => reorder(-1)
const blend = element<HTMLSelectElement>('blend')
blend.onchange = () => commit(changeLayer({ ...layer(), blend: blend.value as GlobalCompositeOperation }))
input('opacity').oninput = () => {
  edit = changeLayer({ ...layer(), opacity: input('opacity').valueAsNumber })
  refresh()
}
input('opacity').onchange = () => commit(edit)

const words = element<HTMLTextAreaElement>('words')
const font = element<HTMLSelectElement>('font')
const caption = (): Caption => ({
  value: words.value, font: font.value, size: clamp(Number(input('fontSize').value) || 64, 1, 2048),
  fill: input('fontColor').value, bold: button('bold').getAttribute('aria-pressed') === 'true'
})
function newText(position: Point) {
  const text = { ...caption(), value: '' }
  addLayer({ ...makeLayer(nextId++, '텍스트'), ...position, text })
  words.focus()
}
button('newText').onclick = () => newText({ x: Math.round(source!.w * .15), y: Math.round(source!.h * .45) })
function setText(live = false) {
  const text = caption()
  if (!layer().text) {
    if (!text.value) return
    const item = makeLayer(nextId++, '텍스트')
    addLayer({ ...item, text, x: 16, y: 16 })
    return
  }
  const next = changeLayer({ ...layer(), text, name: text.value.trim().split('\n')[0].slice(0, 32) || '텍스트' })
  if (live) { edit = next; repaint() }
  else commit(next)
}
words.oninput = () => setText(true)
for (const control of [words, font, input('fontSize'), input('fontColor')]) control.onchange = () => setText()
button('bold').onclick = () => {
  button('bold').setAttribute('aria-pressed', String(!caption().bold))
  setText()
}

function renderPanel() {
  const current = layer(), index = edit.layers.indexOf(current)
  element('panOptions').hidden = tool !== 'pan' && tool !== 'zoom'
  element('paintOptions').hidden = tool !== 'brush' && tool !== 'erase'
  element('paintTitle').textContent = tool === 'erase' ? '지우개' : '브러시'
  element('typeOptions').hidden = tool !== 'text'
  element('moveOptions').hidden = tool !== 'move'
  element('selectOptions').hidden = tool !== 'select'
  if (tool === 'text') {
    const t = current.text
    if (words !== document.activeElement) words.value = t?.value ?? ''
    if (t) {
      font.value = t.font
      input('fontSize').value = String(t.size)
      input('fontColor').value = t.fill
      button('bold').setAttribute('aria-pressed', String(t.bold))
    }
  }
  element('count').textContent = String(edit.layers.length)
  button('remove').disabled = edit.layers.length <= 1
  button('raise').disabled = index === edit.layers.length - 1
  button('lower').disabled = index === 0
  blend.value = current.blend
  input('opacity').value = String(current.opacity)
  input('opacity').nextElementSibling!.textContent = current.opacity + '%'
  const list = element('layerList')
  list.replaceChildren()
  for (const l of [...edit.layers].reverse()) {
    const row = document.createElement('div')
    row.className = l.id === active ? 'active' : ''
    const eye = document.createElement('button')
    eye.className = 'layerEye'
    eye.title = l.name + (l.visible ? ' 숨기기' : ' 표시')
    eye.setAttribute('aria-label', eye.title)
    if (l.visible) eye.append(button('originalView').firstElementChild!.cloneNode(true))
    else eye.textContent = '—'
    eye.onclick = () => commit(changeLayer({ ...l, visible: !l.visible }))
    const name = document.createElement('button')
    name.className = 'layerName'
    name.textContent = (l.text ? 'T  ' : '') + l.name
    name.title = l.name
    name.onclick = () => {
      active = l.id
      if (l.text && tool === 'pan') tool = 'text'
      refresh()
    }
    const thumb = surface(72, 56)
    const ctx = thumb.getContext('2d')!
    const scale = Math.min(72 / source!.w, 56 / source!.h)
    ctx.translate((72 - source!.w * scale) / 2, (56 - source!.h * scale) / 2)
    ctx.scale(scale, scale)
    drawLayer(ctx, l)
    thumb.onclick = () => name.click()
    row.append(eye, thumb, name)
    list.append(row)
  }
}

function repaint() {
  view.show(source!, edit, false, 0, false, false)
}
function setMask(next?: Mask) {
  mask = next
  showMask(edit, mask)
}
button('selectAll').onclick = () => setMask({ shape: 'rect', points: [{ x: 0, y: 0 }, { x: edit.crop.w, y: edit.crop.h }] })
button('deselect').onclick = () => setMask()
button('trim').onclick = () => {
  if (!mask) return
  const r = bounds(mask.points)
  if (!r.w || !r.h) return
  r.x += edit.crop.x
  r.y += edit.crop.y
  setMask()
  ratioKey = '0'
  commit({ ...edit, crop: r })
}
function removeSelection() {
  const current = layer()
  const cut = extract(source!, edit, mask!, current, true)
  const patch = { ...cut, x: cut.x - current.x, y: cut.y - current.y, opacity: 100, erase: true }
  return changeLayer({ ...current, patches: [...current.patches, patch] })
}
button('clearPixels').onclick = () => { if (mask) commit(removeSelection()) }
function lift(cut: boolean): Edit {
  const l = layer()
  const { x, y, pixels } = extract(source!, edit, mask!, l, false)
  const base = cut ? removeSelection() : edit
  const item = { ...makeLayer(nextId++, '선택 영역', pixels), x, y, color: l.color, blend: l.blend, opacity: l.opacity }
  const layers = base.layers.slice()
  layers.splice(layers.findIndex(entry => entry.id === active) + 1, 0, item)
  active = item.id
  setMask()
  return { ...base, layers }
}
button('lift').onclick = () => {
  if (!mask) return
  commit(lift(false))
  chooseTool('move')
}

function beginMove(start: Point) {
  const a = sourcePoint(source!, edit, start)
  let base: Edit | undefined
  return (point: Point, done: boolean) => {
    const b = sourcePoint(source!, edit, point)
    const dx = Math.round(b.x - a.x), dy = Math.round(b.y - a.y)
    if (!base && !dx && !dy) return
    base ??= mask ? lift(true) : edit
    const old = base.layers.find(l => l.id === active)!
    edit = changeLayer({ ...old, x: old.x + dx, y: old.y + dy }, base)
    if (done) commit(edit)
    else repaint()
  }
}

view.interact = start => {
  if (!source) return
  if (tool === 'select') {
    const shape = element<HTMLSelectElement>('shape').value
    const points = [start]
    return (p, done) => {
      if (shape === 'lasso') points.push(p)
      else points[1] = p
      const rect = bounds(points)
      setMask(done && (!rect.w || !rect.h || (shape === 'lasso' && points.length < 3)) ? undefined : { shape, points })
    }
  }
  if (tool === 'text') return newText(sourcePoint(source, edit, start))
  if (!layer().visible) return notify('숨겨진 레이어입니다. 눈 아이콘을 눌러 표시하세요.')
  if (tool === 'move') return beginMove(start)
  if (tool === 'brush' || tool === 'erase') {
    const draw = startStroke(source, edit, layer(), tool === 'erase' || !!start.eraser, mask)
    const run = (p: Sample, done: boolean) => {
      edit = changeLayer(draw(p, done))
      if (done) commit(edit)
      else repaint()
    }
    run(start, false)
    return run
  }
}

function shortcuts(e: KeyboardEvent, key: string) {
  if (key === 'tab' && !e.ctrlKey && e.target === element('stage')) {
    document.body.classList.toggle('hide-palettes')
    return true
  }
  if (e.ctrlKey || e.metaKey) {
    if (key === 'd') setMask()
    else if (key === 'a') { chooseTool('select'); button('selectAll').click() }
    else if (key === 'j') { stack = true; button(mask ? 'lift' : 'duplicate').click() }
    else if (e.shiftKey && key === 'n') { chooseTool('brush'); button('blank').click() }
    else return false
    return true
  }
  if (e.altKey) return false
  const mapping: Record<string, string> = { h: 'pan', z: 'zoom', b: 'brush', m: 'select', e: 'erase', t: 'text', v: 'move' }
  if (mapping[key]) chooseTool(mapping[key])
  else if (key === 'c') chooseMode(true)
  else if (key === 'escape' && mask && !comparing && !original) setMask()
  else if ((key === 'delete' || key === 'backspace') && mask) button('clearPixels').click()
  else if ((key === '[' || key === ']') && ['brush','erase'].includes(tool)) {
    const field = input('diameter')
    const n = field.valueAsNumber
    field.valueAsNumber = clamp(n + (key === '[' ? -1 : 1) * (n < 20 ? 1 : 5), 1, 600)
    field.dispatchEvent(new Event('input'))
  } else if (view.tool === 'move' && key.startsWith('arrow') && layer().visible) {
    const n = e.shiftKey ? 10 : 1
    beginMove({ x: 0, y: 0 })({
      x: key === 'arrowleft' ? -n : key === 'arrowright' ? n : 0,
      y: key === 'arrowup' ? -n : key === 'arrowdown' ? n : 0
    }, true)
  } else return false
  return true
}

// As with UpscaleCanva the new-file document is just a launcher. No image data or
// user paths are written to its text, and the worker never reads from that text.
void window.orca?.document?.get()
refresh()
