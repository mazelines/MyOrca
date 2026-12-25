import { execFile, spawn } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { createInterface } from 'node:readline'
import { cutoutOptions, removeBackground } from './cutout.mjs'

const run = promisify(execFile)
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
const pointerPath = path.join(local, 'OrcaUpscaleCanva', 'plugin-pointer.json')
const script = fileURLToPath(new URL('./color.py', import.meta.url))
const block = 384 * 1024
const max = { cuda: 64000000 * 4, upscale: 32 * 1024 * 1024, local: 64 * 1024 * 1024, higgsfield: 64 * 1024 * 1024 }

async function pointer() {
  try { return JSON.parse(await fs.readFile(pointerPath, 'utf8')) } catch { return {} }
}

async function runtimePython() {
  const runtime = (await pointer()).settings?.runtimeRoot
  const roots = [runtime, path.join(local, 'OrcaUpscaleCanva'), path.join(os.homedir(), 'Upscaler'), 'D:/MazeLineGit/Upscaler']
  return roots.filter(root => root && path.isAbsolute(root)).map(root => path.join(root, '.venv', 'Scripts', 'python.exe')).find(existsSync)
}

export async function cudaColor(bytes, color, signal) {
  const python = await runtimePython()
  if (!python) throw new Error('CUDA Python 환경이 없습니다.')
  const values = ['brightness','contrast','highlights','shadows','saturation','warmth','tint'].map(k => color?.[k])
  if (values.some(n => !Number.isFinite(n) || Math.abs(n) > 100) || bytes.length % 4) throw new Error('잘못된 색 보정 값입니다.')
  if (color.lut != null) {
    if (typeof color.lut !== 'string' || color.lut.length !== 1024 || !/^[A-Za-z0-9+/]+$/.test(color.lut)) {
      throw new Error('잘못된 색상 변환표입니다.')
    }
    values.push(color.lut)
  }
  return new Promise((resolve, reject) => {
    const proc = spawn(python, ['-I', script, ...values.map(String)], {
      windowsHide: true, signal, timeout: 90000, stdio: ['pipe','pipe','pipe']
    })
    const chunks = []
    let device = '', size = 0
    proc.on('error', reject)
    proc.stderr.on('data', part => { if (device.length < 2048) device += part })
    proc.stdout.on('data', part => {
      size += part.length
      if (size > bytes.length) proc.kill()
      else chunks.push(part)
    })
    proc.on('close', code => {
      if (code !== 0 || size !== bytes.length) return reject(new Error('CUDA 실행 실패'))
      resolve({ bytes: Buffer.concat(chunks), device: device.trim().split('\n').pop() })
    })
    proc.stdin.on('error', () => proc.kill())
    proc.stdin.end(bytes)
  })
}

export async function sendToUpscale(bytes, signal) {
  if (bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a') throw new Error('PNG 작업본이 필요합니다.')
  const { cliEntry } = await pointer()
  if (!cliEntry || path.basename(cliEntry) !== 'cli.mjs' || !existsSync(cliEntry)) {
    throw new Error('UpscaleCanva를 설치하고 작업실을 한 번 열어 주세요.')
  }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'image-smart-editor-'))
  const filename = path.join(dir, 'ImageSmartEditor-' + Date.now() + '.png')
  try {
    await fs.writeFile(filename, bytes, { flag: 'wx' })
    // The shared queue copies the input before acknowledging the job.
    const { stdout } = await run('node', [cliEntry, 'upscale', filename, '--no-wait', '--caller', 'ImageSmartEditor', '--json'],
      { windowsHide: true, timeout: 90000, signal })
    const job = JSON.parse(stdout)
    if (!job.id) throw new Error('대기열 응답 오류')
    return { id: job.id, status: job.status }
  } catch (e) {
    throw new Error((e.stderr || 'UpscaleCanva의 런타임과 대기열 상태를 확인해 주세요.').trim().slice(0, 300))
  } finally {
    await fs.unlink(filename).catch(() => {})
    await fs.rmdir(dir).catch(() => {})
  }
}

// A transfer belongs to the originating editor frame, and expires on abandonment.
export function attachTransfers(orca) {
  orca.panels.handle('cutout.options', (_, { signal }) => cutoutOptions(signal))
  const sessions = new Map()
  function clear(id) {
    clearTimeout(sessions.get(id)?.timer)
    sessions.delete(id)
  }
  function keep(id, state) {
    clear(id)
    state.timer = setTimeout(() => clear(id), 120000)
    state.timer.unref()
    sessions.set(id, state)
  }
  orca.panels.handle('transfer.write', (input, { panel }) => {
    const { kind, offset, data } = input
    if (!Object.hasOwn(max, kind) || typeof data !== 'string' || data.length > block * 4 / 3) throw new Error('지원하지 않는 전송 형식입니다.')
    const s = offset === 0 ? { kind, chunks: [], size: 0 } : sessions.get(panel.id)
    const part = Buffer.from(data, 'base64')
    if (!s?.chunks || s.kind !== kind || offset !== s.size || !part.length || s.size + part.length > max[kind]) {
      throw new Error('이미지 전송 크기 또는 순서 오류입니다.')
    }
    s.chunks.push(part)
    s.size += part.length
    keep(panel.id, s)
    return s.size
  })
  orca.panels.handle('transfer.finish', async (input, { panel, signal }) => {
    const s = sessions.get(panel.id)
    if (!s?.chunks || s.size !== input.size || s.kind !== input.kind) throw new Error('전송이 완료되지 않았습니다.')
    clear(panel.id)
    const bytes = Buffer.concat(s.chunks)
    s.chunks = []
    if (s.kind === 'upscale') return sendToUpscale(bytes, signal)
    if (s.kind === 'local' || s.kind === 'higgsfield') {
      const result = await removeBackground(bytes, s.kind, signal)
      signal.throwIfAborted()
      keep(panel.id, result)
      return { size: result.bytes.length, engine: result.engine }
    }
    const result = await cudaColor(bytes, input.color, signal)
    keep(panel.id, result)
    return { device: result.device }
  })
  orca.panels.handle('transfer.read', ({ offset }, { panel }) => {
    const s = sessions.get(panel.id)
    if (!s?.bytes || !Number.isInteger(offset) || offset < 0 || offset >= s.bytes.length) throw new Error('전송 범위 오류입니다.')
    const result = s.bytes.toString('base64', offset, offset + block)
    if (offset + block >= s.bytes.length) clear(panel.id)
    return result
  })
}

// WinTab is active only while a painting frame is focused. The short lease also
// covers a closed/crashed frame that cannot send a final blur notification.
let pen
export function stopPen() {
  if (!pen) return
  clearTimeout(pen.expiry)
  clearInterval(pen.flush)
  pen.proc.kill()
  pen = undefined
}

export function attachPen(orca) {
  orca.panels.handle('pen.enable', async ({ enabled }, { panel }) => {
    if (!enabled) {
      if (pen?.owner === panel.id) stopPen()
      return false
    }
    if (process.platform !== 'win32') return false
    if (pen?.owner !== panel.id) {
      const python = await runtimePython()
      stopPen()
      const proc = spawn(python || 'python', ['-I', fileURLToPath(new URL('./wintab.py', import.meta.url))],
        { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
      const session = { proc, owner: panel.id, pending: [], ready: false }
      pen = session
      const post = data => orca.panels.post('pen.pressure', data, { panel: panel.id })
      createInterface({ input: proc.stdout }).on('line', line => {
        if (pen !== session) return
        const [pressure, inverted, at] = line.split(' ')
        if (pressure === 'ready') {
          session.ready = true
          post({ ready: true, max: Number(inverted) })
        } else session.pending.push({ value: Number(pressure), eraser: inverted === '1', at: Number(at) })
      })
      // Orca allows at most 200 panel events in 10 seconds.
      session.flush = setInterval(() => {
        if (session.pending.length) post({ samples: session.pending.splice(0) })
      }, 60)
      function ended() {
        if (pen !== session) return
        stopPen()
        post({ ready: false })
      }
      proc.once('error', ended)
      proc.once('close', ended)
    }
    clearTimeout(pen.expiry)
    pen.expiry = setTimeout(stopPen, 12000)
    return pen.ready
  })
}
