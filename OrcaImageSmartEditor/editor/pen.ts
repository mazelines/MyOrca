import { clamp, type Point } from './model'

export type Sample = Point & { pressure?: number, eraser?: boolean, time?: number }
type Packet = { value: number, eraser: boolean, at: number }
const packets: Packet[] = []
let native = 0, eraser = false, armed = false, connected = false, timer = 0
const input = (id: string) => document.getElementById(id) as HTMLInputElement
const status = document.getElementById('penStatus')!
const meter = document.getElementById('pressure') as HTMLMeterElement
function update() {
  window.clearTimeout(timer)
  if (!window.orca?.plugin) return
  const enabled = armed && document.hasFocus() && !document.hidden
  if (!enabled) { native = meter.value = 0; eraser = false; packets.length = 0; connected = false }
  void orca.plugin.request('pen.enable', { enabled }).catch(() => { status.textContent = '펜 입력' })
  if (enabled) timer = window.setTimeout(update, 6000)
}
export function enablePen(on: boolean) {
  if (armed === on) return
  armed = on
  update()
}
window.addEventListener('focus', () => { if (armed) update() })
window.addEventListener('blur', () => { if (armed) update() })
document.addEventListener('visibilitychange', () => { if (armed) update() })
window.orca?.plugin?.on('pen.pressure', data => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return
  if (typeof data.ready === 'boolean') {
    connected = data.ready
    status.textContent = connected ? 'WinTab · ' + data.max : '펜 입력'
  } else if (Array.isArray(data.samples) && armed) {
    const samples = data.samples as Packet[]
    packets.push(...samples)
    if (packets.length > 4096) packets.splice(0, packets.length - 4096)
    const last = samples.at(-1)!
    native = meter.value = clamp(last.value, 0, 1)
    eraser = last.eraser
  }
})

export function samplePen(e: PointerEvent): Omit<Sample, 'x' | 'y'> {
  const pen = e.pointerType === 'pen'
  const pressure = pen && e.pressure > 0 && (e.pressure !== .5 || !native) ? e.pressure : native || undefined
  if (pen && !connected) status.textContent = '펜 입력'
  meter.value = pressure ?? 0
  const time = !pen && connected ? performance.timeOrigin + e.timeStamp : undefined
  return { pressure, time, eraser: e.button === 5 || !!(e.buttons & 32) || (eraser && !!native) }
}

// When Windows Ink is off, Chromium may label the stylus as a mouse. Match the
// delayed WinTab packet batches to the original pointer timestamps at pen-up.
export function matchPressure(samples: Sample[]) {
  const start = samples[0]?.time
  if (!start || !packets.length) return false
  const batch = packets.filter(p => p.at >= start - 35 && p.at <= samples.at(-1)!.time! + 10)
  if (!batch.some(p => p.value > 0)) return false
  let i = 0
  for (const point of samples) {
    while (i < batch.length - 1 && batch[i+1].at <= point.time!) i++
    const a = batch[i], b = batch[i+1] || a
    const t = clamp((point.time! - a.at) / (b.at - a.at || 1), 0, 1)
    point.pressure = a.value + (b.value - a.value) * t
    point.eraser = a.eraser
  }
  return true
}

export function brushScale(pressure: number | undefined) {
  if (pressure === undefined) return 1
  const minimum = input('minimum').valueAsNumber / 100
  const exponent = 2 ** (-input('sensitivity').valueAsNumber / 60)
  return minimum + (1 - minimum) * clamp(pressure, 0, 1) ** exponent
}
