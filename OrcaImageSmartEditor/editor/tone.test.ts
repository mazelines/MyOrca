import { test, assert } from 'orca/testing'
import { History, adjust, initial, neutral, same } from './model'
import { autoLevels, curveTable, distribution, levelTable, linear, setTone, standard, toneInput, toneTable } from './tone'

test('levels map black, midtone and white to the requested output range', () => {
  const lut = levelTable({ black: 20, gamma: 2, white: 220, low: 10, high: 240 })
  assert.deepEqual([lut[0], lut[20], lut[70], lut[220], lut[255]], [10, 10, 125, 240, 240])
  const reversed = levelTable({ ...standard, low: 255, high: 0 })
  assert.deepEqual([...reversed], Array.from({ length: 256 }, (_, i) => 255 - i))
})

test('curves pass through control points, hold clipped ends and do not overshoot', () => {
  const points = [{ x: 10, y: 15 }, { x: 60, y: 55 }, { x: 61, y: 230 },
    { x: 128, y: 130 }, { x: 224, y: 130 }, { x: 240, y: 255 }]
  const lut = curveTable(points)
  assert.equal(lut[0], 15)
  assert.equal(lut[255], 255)
  for (const [i, p] of points.entries()) {
    assert.equal(lut[p.x], p.y)
    if (!i) continue
    const prev = points[i - 1]
    for (let x = prev.x; x < p.x; x++) assert.ok((lut[x + 1] - lut[x]) * Math.sign(p.y - prev.y || 1) >= 0)
  }
  assert.deepEqual([...curveTable(linear)], [...levelTable(standard)])
})

const inverse = [{ x: 0, y: 255 }, { x: 255, y: 0 }]
test('apply basic, master levels, channel levels, master curve and channel curve in order', () => {
  let c = setTone({ ...neutral(), brightness: 10 }, 'rgb', { ...standard, black: 10 })
  c = setTone(c, 'red', { ...standard, high: 125 })
  c = setTone(c, 'rgb', inverse)
  c = setTone(c, 'blue', [{ x: 0, y: 0 }, { x: 151, y: 40 }, { x: 255, y: 255 }])
  const pixels = new Uint8ClampedArray([100, 100, 100, 220, 30, 40, 50, 0])
  adjust(pixels, c)
  assert.deepEqual([...pixels], [204, 151, 40, 220, 30, 40, 50, 0])
  const lut = toneTable(c)!
  assert.equal(lut.length, 768)
  assert.deepEqual([lut[110], lut[366], lut[622]], [204, 151, 40])
  assert.deepEqual(toneInput(c, 'levels', 'rgb'), { ...neutral(), brightness: 10 })
  assert.deepEqual(toneInput(c, 'levels', 'red').levels, { rgb: c.levels!.rgb })
  assert.deepEqual(toneInput(c, 'curves', 'rgb').levels, c.levels)
  assert.deepEqual(toneInput(c, 'curves', 'blue').curves, { rgb: inverse })
})

test('histogram excludes transparent pixels and auto levels skip empty and flat inputs', () => {
  const pixels = new Uint8ClampedArray([10, 20, 30, 255, 110, 120, 130, 20, 0, 0, 255, 0])
  assert.deepEqual(autoLevels(distribution(pixels, 'rgb')), { ...standard, black: 10, white: 130 })
  assert.deepEqual(autoLevels(distribution(pixels, 'green')), { ...standard, black: 20, white: 120 })
  const bins = new Uint32Array(256)
  assert.equal(autoLevels(bins), undefined)
  bins[40] = 1500
  assert.equal(autoLevels(bins), undefined)
  bins[200] = 1500
  bins[0] = bins[255] = 1
  assert.deepEqual(autoLevels(bins), { ...standard, black: 40, white: 200 })
})

test('channel changes are isolated from duplicate layers and history, resets restore a clean edit', () => {
  const base = initial({ w: 8, h: 12 })
  const original = base.layers[0]
  const history = new History(base)
  const first = setTone(original.color, 'green', { ...standard, gamma: .75 })
  const second = setTone(first, 'blue', inverse)
  const changed = { ...base, layers: [{ ...original, color: first }, { ...original, id: 2, color: second }] }
  history.push(changed)
  assert.equal(first.curves, undefined)
  assert.deepEqual(setTone(second, 'blue', linear), first)
  const clean = setTone(first, 'green', standard)
  assert.equal(toneTable(clean), undefined)
  assert.ok(same({ ...base, layers: [{ ...original, color: clean }] }, base))
  assert.deepEqual(history.step(-1), base)
  assert.deepEqual(history.step(1).layers[1].color.curves?.blue, inverse)
})
