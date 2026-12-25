import { clamp } from './model'

const byId = (id: string) => document.getElementById(id)!
const color = byId('ink') as HTMLInputElement
const wheel = byId('wheel') as HTMLCanvasElement
const ctx = wheel.getContext('2d', { willReadFrequently: true })!
const r = wheel.width / 2
let hue = 17, sat = .69, value = 1

function paintWheel() {
  ctx.clearRect(0, 0, r*2, r*2)
  ctx.lineWidth = 36
  for (let i = 0; i < 360; i++) {
    ctx.strokeStyle = 'hsl(' + i + ',100%,50%)'
    ctx.beginPath()
    ctx.arc(r, r, r - 20, (i - 1) * Math.PI / 180, (i + 1) * Math.PI / 180)
    ctx.stroke()
  }
  const gradient = ctx.createLinearGradient(r-100, 0, r+100, 0)
  gradient.addColorStop(0, 'white')
  gradient.addColorStop(1, 'hsl(' + hue + ',100%,50%)')
  const shade = ctx.createLinearGradient(0, r-100, 0, r+100)
  shade.addColorStop(0, 'transparent')
  shade.addColorStop(1, 'black')
  for (const fill of [gradient, shade]) {
    ctx.fillStyle = fill
    ctx.fillRect(r-100, r-100, 200, 200)
  }
  function circle(x: number, y: number) {
    ctx.beginPath()
    ctx.arc(x, y, 8, 0, Math.PI*2)
    ctx.lineWidth = 5
    ctx.strokeStyle = 'black'
    ctx.stroke()
    ctx.lineWidth = 3
    ctx.strokeStyle = 'white'
    ctx.stroke()
  }
  const angle = hue * Math.PI / 180
  circle(r + Math.cos(angle)*(r-20), r + Math.sin(angle)*(r-20))
  circle(r - 100 + sat * 200, r + 100 - value * 200)
}

function readColor() {
  const [red, green, blue] = color.value.slice(1).match(/../g)!.map(s => parseInt(s, 16) / 255)
  value = Math.max(red, green, blue)
  const diff = value - Math.min(red, green, blue)
  sat = value ? diff / value : 0
  if (diff) hue = 60 * (value === red ? (green-blue)/diff : value === green ? 2 + (blue-red)/diff : 4 + (red-green)/diff)
  paintWheel()
}
let ring = false
function pick(e: PointerEvent, start: boolean) {
  const rect = wheel.getBoundingClientRect()
  const x = (e.clientX - rect.left) * wheel.width / rect.width - r
  const y = (e.clientY - rect.top) * wheel.height / rect.height - r
  if (start) ring = Math.hypot(x, y) > r - 43
  if (ring) hue = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360
  else {
    sat = clamp((x + 100) / 200, 0, 1)
    value = clamp((100 - y) / 200, 0, 1)
  }
  const rgb = [5,3,1].map(n => {
    const k = (n + (hue+360)/60) % 6
    return Math.round(255 * value * (1 - sat * clamp(Math.min(k, 4-k), 0, 1)))
  })
  color.value = '#' + rgb.map(n => n.toString(16).padStart(2,'0')).join('')
  color.dispatchEvent(new Event('input'))
}
wheel.onpointerdown = e => { wheel.setPointerCapture(e.pointerId); pick(e, true) }
wheel.onpointermove = e => { if (wheel.hasPointerCapture(e.pointerId)) pick(e, false) }
color.addEventListener('input', readColor)
readColor()

for (const hex of ['17171b','ffffff','898989','e65757','ff9750','ffd63a','76bf52','45b8bc','5a7de9','a269dd','e58da9']) {
  const btn = document.createElement('button')
  btn.title = '#' + hex
  btn.style.background = '#' + hex
  btn.onclick = () => { color.value = '#' + hex; color.dispatchEvent(new Event('input')) }
  byId('swatches').append(btn)
}
document.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(b => b.onclick = () => byId(b.dataset.action!).click())
for (const side of ['left','right']) byId(side+'Toggle').onclick = () => {
  document.body.classList.remove('hide-palettes')
  if (side === 'right' && innerWidth < 940) document.body.classList.toggle('float-right')
  else document.body.classList.toggle('hide-' + side)
}
