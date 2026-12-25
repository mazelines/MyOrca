import { test, assert } from 'orca/testing'
import { makeLayer, sourcePoint, same, adjust, centered, History, initial, move, oriented, resize, transform } from './model'
import { outputName } from './raster'

const size = { w: 1200, h: 800 }

test('color controls preserve alpha, transparent pixels and neutral values', () => {
  const bytes = new Uint8ClampedArray([240, 90, 30, 128, 80, 52, 90, 0])
  const color = initial(size).layers[0].color
  adjust(bytes, color)
  assert.deepEqual([...bytes], [240, 90, 30, 128, 80, 52, 90, 0])
  adjust(bytes, { ...color, brightness: 25 })
  assert.deepEqual([...bytes], [255, 115, 55, 128, 80, 52, 90, 0])
  adjust(bytes, { ...color, saturation: -100 })
  assert.equal(bytes[0], bytes[1])
  assert.equal(bytes[1], bytes[2])
})

test('black and white points respond to the right tonal control', () => {
  const pixels = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255])
  adjust(pixels, { ...initial(size).layers[0].color, highlights: -22, shadows: 17 })
  assert.deepEqual([...pixels], [17, 17, 17, 255, 233, 233, 233, 255])
})

test('ratio crops center and stay inside the original, even at edges', () => {
  const crop = centered(size, 1)
  assert.deepEqual(crop, { x: 200, y: 0, w: 800, h: 800 })
  assert.deepEqual(move(crop, 999, -3, size), { x: 400, y: 0, w: 800, h: 800 })
  assert.deepEqual(resize(crop, 'nw', 100, 100, size, 1), { x: 300, y: 100, w: 700, h: 700 })
  for (const ratio of [0, .75, 1, 16 / 9, 9 / 16]) {
    for (const grip of ['nw', 'ne', 'sw', 'se']) {
      for (const d of [-2400, -30, 0, 450, 2400]) {
        const r = resize(crop, grip, d, -d, size, ratio)
        assert.ok(r.x >= 0 && r.y >= 0 && r.w >= 1 && r.h >= 1)
        assert.ok(r.x + r.w <= size.w && r.y + r.h <= size.h)
      }
    }
  }
})

test('rotation and reflection map the same selected pixels into the new bounds', () => {
  const start = { ...initial(size), crop: { x: 100, y: 20, w: 600, h: 700 } }
  const rotated = transform(size, start, 'rotate')
  assert.deepEqual(oriented(size, rotated.turns), { w: 800, h: 1200 })
  assert.deepEqual(rotated.crop, { x: 80, y: 100, w: 700, h: 600 })
  const flipped = transform(size, start, 'flip')
  assert.equal(flipped.crop.x, 500)
  let result = flipped
  for (let i = 0; i < 4; ++i) result = transform(size, result, 'rotate')
  assert.deepEqual(transform(size, result, 'flip'), start)
})

test('undo, redo and branching edits do not retain stale redo entries', () => {
  const start = initial(size)
  const h = new History(start)
  h.push(initial(size))
  assert.equal(h.canUndo, false)
  const next = transform(size, start, 'rotate')
  h.push(next)
  assert.deepEqual(h.step(-1), start)
  assert.deepEqual(h.step(1), next)
  h.step(-1)
  h.push(transform(size, start, 'flip'))
  assert.equal(h.canRedo, false)
})

test('Save As suggests a distinct filename and the actual encoding', () => {
  assert.equal(outputName('원화.v2.PNG', 'jpeg'), '원화.v2-edited.jpg')
  assert.equal(outputName('image', 'webp'), 'image-edited.webp')
})

test('layer-only changes are captured, and undo restores the previous stack', () => {
  const base = initial(size)
  const h = new History(base)
  const top = makeLayer(2, 'ink')
  h.push({ ...base, layers: [...base.layers, top] })
  const hidden = { ...base, layers: [...base.layers, { ...top, visible: false }] }
  assert.equal(same(hidden, h.current), false)
  h.push(hidden)
  assert.equal(h.step(-1).layers[1].visible, true)
  assert.deepEqual(h.step(-1), base)
})

test('brush coordinates undo crop offsets, quarter turns and reflection', () => {
  const edit = { ...initial(size), crop: { x: 40, y: 70, w: 200, h: 300 } }
  assert.deepEqual(sourcePoint(size, edit, { x: 15, y: 20 }), { x: 55, y: 90 })
  assert.deepEqual(sourcePoint(size, transform(size, edit, 'rotate'), { x: 280, y: 15 }), { x: 55, y: 90 })
  assert.deepEqual(sourcePoint(size, transform(size, edit, 'flip'), { x: 185, y: 20 }), { x: 55, y: 90 })
})
