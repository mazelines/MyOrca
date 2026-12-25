import { open, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { attachPen, attachTransfers, stopPen } from './process.mjs'

// The panel bridge carries JSON and caps each reply at 1 MiB including base64.
const chunkSize = 512 * 1024
const invalidPath = '로컬 이미지 한 장의 전체 경로를 입력해 주세요.'

export function localPath(input) {
  if (typeof input !== 'string' || input.length > 32768) throw new Error(invalidPath)
  let value = input.trim().replace(/^(["'])(.*)\1$/, '$2')
  if (/^file:/i.test(value)) {
    try {
      const url = new URL(value)
      if (url.hostname || url.search || url.hash) throw new Error()
      value = fileURLToPath(url)
    } catch {
      throw new Error(invalidPath)
    }
  }
  if (!path.isAbsolute(value) || /[\x00-\x1f]/.test(value) || /^[\\/]{2}/.test(value)) {
    throw new Error(invalidPath)
  }
  if (process.platform === 'win32') {
    if (!/^[a-z]:[\\/]/i.test(value) || /[:*?"<>|]/.test(value.slice(2)) ||
        /[\\/](con|prn|aux|nul|com\d|lpt\d)(?:[. /\\]|$)/i.test(value)) throw new Error(invalidPath)
  }
  if (!/\.(png|jpe?g|webp)$/i.test(value)) throw new Error('PNG, JPG, WebP 파일을 선택해 주세요.')
  return value
}

function detectType(bytes) {
  if (bytes.toString('hex', 0, 8) === '89504e470d0a1a0a') return 'image/png'
  if (bytes.toString('hex', 0, 3) === 'ffd8ff') return 'image/jpeg'
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  throw new Error('올바른 PNG, JPG, WebP 파일이 아닙니다.')
}

export async function readImage({ path: input, offset = 0, stamp } = {}) {
  const requested = localPath(input)
  const file = localPath(await realpath(requested))
  if (!(await stat(file)).isFile()) throw new Error(invalidPath)
  // Each request is self-contained. Closing a tab never leaves a file open in the worker.
  const handle = await open(file, 'r')
  try {
    const info = await handle.stat()
    if (!info.isFile() || !info.size || info.size > 64 * 1024 * 1024) {
      throw new Error('비어 있지 않은 64 MiB 이하의 이미지가 필요합니다.')
    }
    const version = [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join('-')
    const changed = '읽는 중 파일이 변경되었습니다. 다시 열어 주세요.'
    if (offset && stamp !== version) throw new Error(changed)
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= info.size) throw new Error(invalidPath)
    const header = Buffer.alloc(12)
    await handle.read(header, 0, header.length, 0)
    const mime = detectType(header)
    const bytes = Buffer.alloc(Math.min(chunkSize, info.size - offset))
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, offset)
    if (!bytesRead) throw new Error(changed)
    return {
      name: path.basename(requested), mime, total: info.size, stamp: version,
      data: bytes.toString('base64', 0, bytesRead)
    }
  } finally {
    await handle.close()
  }
}

export default function activate(orca) {
  attachTransfers(orca)
  attachPen(orca)
  orca.panels.handle('image.read', async input => {
    try {
      return await readImage(input)
    } catch (error) {
      if (error.code === 'ENOENT') throw new Error('이미지를 찾을 수 없습니다. 경로를 확인해 주세요.')
      if (error.code) throw new Error('파일을 읽을 수 없습니다. 경로와 읽기 권한을 확인해 주세요.')
      throw error
    }
  })
}

export function deactivate() { stopPen() }
