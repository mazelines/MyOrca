import { assert, test } from 'orca/testing'
import { encodeTga } from './tga'
import { outputName } from './raster'

test('TGA writes top-left BGRA with an 8-bit alpha channel and a valid extension offset', async () => {
  const rgba = new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 128, 7, 8, 9, 0, 10, 11, 12, 64])
  const file = encodeTga(2, 2, () => rgba, 1024)
  assert.equal(outputName('원화.v2.PNG', 'tga'), '원화.v2-edited.tga')
  assert.equal(file.type, 'image/x-tga')
  const data = new Uint8Array(await file.arrayBuffer())
  assert.equal(data[2], 2)
  assert.deepEqual([...data.slice(12, 18)], [2, 0, 2, 0, 32, 0x28])
  assert.deepEqual([...data.slice(18, 34)], [3, 2, 1, 255, 6, 5, 4, 128, 9, 8, 7, 0, 12, 11, 10, 64])
  assert.equal(new DataView(data.buffer).getUint32(data.length - 26, true), 34)
  assert.equal(data[34 + 494], 3)
  assert.equal(new TextDecoder().decode(data.slice(-18)), 'TRUEVISION-XFILE.\0')
})

test('large opaque TGA can omit its fully opaque alpha plane', async () => {
  const data = new Uint8ClampedArray([254, 1, 2, 255, 3, 4, 5, 255])
  const file = encodeTga(2, 1, () => data, 545)
  const bytes = new Uint8Array(await file.arrayBuffer())
  assert.equal(bytes.length, 545)
  assert.equal(bytes[2], 2)
  assert.deepEqual([...bytes.slice(16, 24)], [24, 0x20, 2, 1, 254, 5, 4, 3])
  data[7] = 254
  assert.throws(() => encodeTga(2, 1, () => data, 545))
})

test('TGA RLE splits at scanlines and 128 pixels and retains semitransparent runs', async () => {
  const pixels = new Uint8ClampedArray(130 * 2 * 4).fill(128)
  pixels.set([1, 2, 3, 0], 128 * 4)
  const file = encodeTga(130, 2, () => pixels, 600)
  const bytes = new Uint8Array(await file.arrayBuffer())
  assert.equal(bytes[2], 10)
  assert.equal(bytes[16], 32)
  assert.deepEqual([...bytes.slice(18, 42)], [
    255, 128, 128, 128, 128, 1, 3, 2, 1, 0, 128, 128, 128, 128,
    255, 128, 128, 128, 128, 129, 128, 128, 128, 128
  ])
})
