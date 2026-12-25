import { assert, test } from 'orca/testing'
import { readAbr } from './abr'

const u16 = (n: number) => [n >>> 8, n & 255]
const u32 = (n: number) => [...u16(n >>> 16), ...u16(n)]
const rect = [...u32(0), ...u32(0), ...u32(2), ...u32(3), ...u16(8)]
const header = [56, 66, 73, 77, 115, 97, 109, 112] // 8BIM samp
function file(bytes: number[]) { return Uint8Array.from(bytes).buffer }

test('ABR 1 and 2 sampled tips with optional UTF-16BE name', () => {
  for (const version of [1, 2]) {
    const name = version === 1 ? [] : [...u32(2), ...u16(65), ...u16(0)]
    const tip = [...Array(6).fill(0), ...name, ...Array(9).fill(0), ...rect, 0, 0, 50, 100, 150, 200, 250]
    const { tips } = readAbr(file([...u16(version), ...u16(1), ...u16(2), ...u32(tip.length), ...tip]))
    assert.deepEqual([...tips[0].alpha], [0, 50, 100, 150, 200, 250])
  }
})

test('ABR modern sampled blocks decode per-row PackBits repeats and literals', () => {
  for (const [version, sub] of [[6, 1], [7, 2], [10, 2]]) {
    const item = [...Array(sub === 1 ? 47 : 301).fill(0), ...rect, 1, ...u16(2), ...u16(4), 254, 200, 2, 7, 12, 55]
    const record = [...u32(item.length), ...item, ...Array(-item.length & 3).fill(0)]
    const data = file([...u16(version), ...u16(sub), ...header, ...u32(record.length * 2), ...record, ...record])
    const { tips } = readAbr(data)
    assert.equal(tips.length, 2)
    assert.deepEqual([...tips[1].alpha], [200, 200, 200, 7, 12, 55])
  }
})

test('malformed ABR lengths and unsupported versions are refused', () => {
  assert.throws(() => readAbr(file([0, 6, 0, 2, ...header, ...u32(2048)])))
  assert.throws(() => readAbr(file([0, 1, 0, 1, 0, 2, ...u32(1), 0])))
  assert.throws(() => readAbr(file([0, 11, 0, 3])))
})
