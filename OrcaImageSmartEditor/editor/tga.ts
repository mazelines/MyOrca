// Truevision TGA 2.0. Read the final canvas in strips to bound temporary memory.
const headerSize = 18, extensionSize = 495, footerSize = 26
const overhead = headerSize + extensionSize + footerSize
type ReadRows = (y: number, rows: number) => Uint8ClampedArray

function tail(offset: number, alpha: boolean) {
  const bytes = new Uint8Array(extensionSize + footerSize)
  const view = new DataView(bytes.buffer)
  view.setUint16(0, extensionSize, true)
  bytes[494] = alpha ? 3 : 0 // useful, straight alpha
  view.setUint32(extensionSize, offset, true)
  bytes.set(new TextEncoder().encode('TRUEVISION-XFILE.\0'), extensionSize + 8)
  return bytes
}

function encodeStrip(rgba: Uint8ClampedArray, width: number, bytes: number, rle: boolean) {
  const count = rgba.length / 4
  const output = new Uint8Array(count * (bytes + (rle ? 1 : 0)))
  let dest = 0
  function pixel(i: number) {
    const pos = i * 4
    output[dest++] = rgba[pos + 2]
    output[dest++] = rgba[pos + 1]
    output[dest++] = rgba[pos]
    if (bytes === 4) output[dest++] = rgba[pos + 3]
  }
  if (!rle) {
    for (let i = 0; i < count; ++i) pixel(i)
    return output
  }
  // Each run or literal packet is confined to one scanline and at most 128 pixels.
  const words = new Uint32Array(rgba.buffer, rgba.byteOffset, count)
  for (let i = 0; i < count;) {
    const end = Math.min(i + 128, i + width - i % width)
    const start = i++
    if (i < end && words[i] === words[start]) {
      while (i < end && words[i] === words[start]) i++
      output[dest++] = 0x80 | (i - start - 1)
      pixel(start)
    } else {
      while (i < end && (i + 1 === end || words[i] !== words[i + 1])) i++
      output[dest++] = i - start - 1
      for (let j = start; j < i; ++j) pixel(j)
    }
  }
  return output.slice(0, dest)
}

export function encodeTga(width: number, height: number, read: ReadRows, limit: number) {
  const rowCount = Math.max(1, Math.floor(262144 / width))
  const pixels = width * height
  // Preserve the 32-bit format normally. Only omit the alpha plane when the
  // full image is opaque and the 32-bit file would exceed Orca's save limit.
  let bytes = 4
  if (overhead + pixels * 4 > limit) {
    bytes = 3
    for (let y = 0; y < height && bytes === 3; y += rowCount) {
      const strip = read(y, Math.min(rowCount, height - y))
      for (let i = 3; i < strip.length; i += 4) {
        if (strip[i] !== 255) { bytes = 4; break }
      }
    }
  }
  const rle = overhead + pixels * bytes > limit
  const header = new Uint8Array(headerSize)
  const view = new DataView(header.buffer)
  header[2] = rle ? 10 : 2
  view.setUint16(12, width, true)
  view.setUint16(14, height, true)
  header[16] = bytes * 8
  header[17] = bytes === 4 ? 0x28 : 0x20 // top-left origin, 8 or 0 attribute bits
  const parts: BlobPart[] = [header]
  let size = overhead
  for (let y = 0; y < height; y += rowCount) {
    const strip = read(y, Math.min(rowCount, height - y))
    const encoded = encodeStrip(strip, width, bytes, rle)
    size += encoded.length
    if (size > limit) throw new Error('TGA 무손실 압축 후에도 64 MiB를 넘습니다. 영역을 줄이거나 PNG로 저장하세요.')
    parts.push(encoded)
  }
  parts.push(tail(size - extensionSize - footerSize, bytes === 4))
  return new Blob(parts, { type: 'image/x-tga' })
}
