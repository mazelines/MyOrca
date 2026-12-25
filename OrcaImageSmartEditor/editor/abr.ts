// Big-endian ABR mask records. All lengths, including a PackBits row, are bounded
// by their own container. Ignore descriptors and embedded texture collections.
export type Tip = { width: number, height: number, alpha: Uint8Array }
class Reader {
  pos = 0
  constructor(private data: DataView) {}
  get left() { return this.data.byteLength - this.pos }
  take(n: number) {
    if (n < 0 || n > this.left) throw new Error('잘린 ABR 데이터입니다.')
    const view = new DataView(this.data.buffer, this.data.byteOffset + this.pos, n)
    this.pos += n
    return new Reader(view)
  }
  u8() { return this.data.getUint8(this.pos++) }
  u16() { this.pos += 2; return this.data.getUint16(this.pos - 2) }
  u32() { this.pos += 4; return this.data.getUint32(this.pos - 4) }
  i32() { return this.u32() | 0 }
  tag() { return String.fromCharCode(this.u8(), this.u8(), this.u8(), this.u8()) }
}

function unpack(input: Reader, pixels: Uint8Array) {
  let i = 0
  while (i < pixels.length) {
    const n = input.u8()
    if (n === 128) continue
    const count = n < 128 ? n + 1 : 257 - n
    if (count > pixels.length - i) throw new Error('잘못된 브러시 압축 데이터입니다.')
    if (n < 128) {
      for (let j = 0; j < count; ++j) pixels[i++] = input.u8()
    } else {
      pixels.fill(input.u8(), i, i + count)
      i += count
    }
  }
}

function mask(r: Reader, budget: number): Tip {
  const top = r.i32(), left = r.i32()
  const height = r.i32() - top, width = r.i32() - left
  const depth = r.u16(), compression = r.u8()
  if (width < 1 || height < 1 || Math.max(width, height) > 8192 || width * height > budget ||
      (depth !== 8 && depth !== 16) || compression > 1) throw new Error('지원하지 않는 브러시 형식입니다.')
  const row = new Uint8Array(width * depth / 8)
  const lengths = compression ? Array.from({ length: height }, () => r.u16()) : []
  if (!compression && r.left < row.length * height) throw new Error('브러시 데이터가 부족합니다.')
  const alpha = new Uint8Array(width * height)
  for (let y = 0; y < height; ++y) {
    if (compression) unpack(r.take(lengths[y]), row)
    else for (let i = 0; i < row.length; ++i) row[i] = r.u8()
    if (depth === 8) alpha.set(row, y * width)
    else for (let x = 0; x < width; ++x) alpha[y * width + x] = row[x * 2]
  }
  return { width, height, alpha }
}

export function readAbr(data: ArrayBuffer) {
  const r = new Reader(new DataView(data))
  const tips: Tip[] = []
  let skipped = 0
  let budget = 64000000
  function add(item: Reader, header: number) {
    try {
      if (tips.length >= 256) throw new Error()
      item.take(header)
      const tip = mask(item, budget)
      budget -= tip.alpha.length
      tips.push(tip)
    } catch { skipped++ }
  }
  if (r.left < 4) throw new Error('올바른 ABR 파일이 아닙니다.')
  const version = r.u16(), sub = r.u16()
  if (version === 1 || version === 2) {
    for (let i = 0; i < sub && r.left >= 6; i++) {
      const type = r.u16(), item = r.take(r.u32())
      if (type !== 2) { skipped++; continue }
      item.take(6)
      if (version === 2) item.take(item.u32() * 2)
      add(item, 9)
    }
  } else if ([6, 7, 10].includes(version) && [1, 2].includes(sub)) {
    while (r.left >= 12 && r.tag() === '8BIM') {
      const key = r.tag(), length = r.u32(), block = r.take(length)
      if (key === 'samp') {
        while (block.left >= 4) {
          const bytes = block.u32()
          if (!bytes || bytes > block.left) break
          add(block.take(bytes), sub === 1 ? 47 : 301)
          block.take(Math.min((-bytes) & 3, block.left))
          if (tips.length >= 256 || !budget) { skipped += Number(block.left > 0); break }
        }
      }
      r.take(Math.min((-length) & 3, r.left))
    }
  } else throw new Error('지원하지 않는 ABR 버전입니다.')
  if (!tips.length) throw new Error('사용 가능한 샘플 브러시가 없습니다. 이미지 팁이 들어 있는 ABR을 선택해 주세요.')
  return { tips, skipped }
}
