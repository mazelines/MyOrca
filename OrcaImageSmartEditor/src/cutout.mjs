import { execFile } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const model = 'image_background_remover'
// Cost requires one reference. A UUID requests a quote without uploading a file.
const quoteRef = '00000000-0000-4000-8000-000000000000'
const root = path.join(process.env.LOCALAPPDATA || os.homedir(), 'OrcaImageSmartEditor')
const python = path.join(root, 'cutout', 'Scripts', 'python.exe')
const script = fileURLToPath(new URL('./cutout.py', import.meta.url))
const maxSize = 64 * 1024 * 1024
const isPng = bytes => bytes.toString('hex', 0, 8) === '89504e470d0a1a0a'
const localReady = () => existsSync(python) && existsSync(path.join(root, 'birefnet-v2-lite.onnx'))

function executable() {
  // Use the native binary directly. Never pass paths or a CLI argument through cmd.exe.
  const candidates = [
    process.env.APPDATA && path.join(process.env.APPDATA, 'npm', 'node_modules', '@higgsfield', 'cli', 'vendor', 'hf.exe'),
    ...String(process.env.PATH || '').split(path.delimiter).filter(dir => path.isAbsolute(dir))
      .map(dir => path.join(dir, process.platform === 'win32' ? 'higgsfield.exe' : 'higgsfield'))
  ]
  return candidates.find(file => file && existsSync(file))
}

function command(signal) {
  const cli = executable()
  return async args => {
    if (!cli) throw new Error('Higgsfield CLI를 찾지 못했습니다. npm install -g @higgsfield/cli 설치를 확인하세요.')
    try {
      const result = exec(cli, [...args, '--json'], {
        windowsHide: true, signal, timeout: args[1] === 'create' ? 80000 : 12000, maxBuffer: 1024 * 1024
      })
      // The CLI also accepts piped input and waits for EOF in a worker.
      result.child.stdin?.end()
      const { stdout } = await result
      return JSON.parse(stdout)
    } catch (error) {
      if (/not authenticated|session expired|unauthorized|auth login/i.test(error.stderr || '')) {
        throw new Error('터미널에서 higgsfield auth login으로 로그인하세요.')
      }
      // Do not reflect raw CLI output (account details, signed URLs) into the frame.
      throw new Error(args[0] === 'upload' ? 'Higgsfield 업로드에 실패했습니다.' :
        args[1] === 'cost' ? 'Higgsfield 견적을 확인할 수 없습니다.' :
          'Higgsfield 작업 결과를 받지 못했습니다. 다시 실행하기 전에 작업 기록을 확인하세요.')
    }
  }
}

async function estimate(run, id) {
  const result = await run(['generate', 'cost', model, '--image', id])
  if (!Number.isFinite(result?.credits) || result.credits < 0) throw new Error('Higgsfield 견적을 확인할 수 없습니다.')
  return result.credits
}

export async function cutoutOptions(signal) {
  const local = localReady()
  try {
    return { local, credits: await estimate(command(signal), quoteRef) }
  } catch (err) {
    return { local, credits: null, message: err.message }
  }
}

// A missing or changed quote always routes to local processing. No cloud job
// is retried when the result of a submission is unknown.
export async function freeJob(file, run) {
  if (await estimate(run, quoteRef).catch(() => null) !== 0) return null
  const uploaded = await run(['upload', 'create', file])
  const id = uploaded?.id ?? uploaded?.upload_id
  if (typeof id !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error('업로드한 이미지의 ID를 받지 못했습니다.')
  }
  if (await estimate(run, id).catch(() => null) !== 0) return null
  const response = await run(['generate', 'create', model, '--image', id, '--wait', '--wait-timeout', '65s'])
  const job = Array.isArray(response) ? response[0] : response?.jobs?.[0] ?? response
  if (job?.status !== 'completed' || typeof job.result_url !== 'string') throw new Error('Higgsfield 배경 제거가 완료되지 않았습니다.')
  const url = new URL(job.result_url)
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !(url.hostname === 'd8j0ntlcm91z4.cloudfront.net' || url.hostname.endsWith('.higgsfield.ai'))) {
    throw new Error('Higgsfield 결과 주소를 확인할 수 없습니다.')
  }
  return url
}

async function download(url, signal) {
  const timeout = AbortSignal.timeout(20000)
  const response = await fetch(url, { redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxSize) {
    await response.body?.cancel()
    throw new Error('Higgsfield 결과를 내려받을 수 없습니다.')
  }
  const chunks = []
  let size = 0
  for await (const part of response.body) {
    size += part.length
    if (size > maxSize) throw new Error('배경 제거 결과가 64 MiB를 넘습니다.')
    chunks.push(part)
  }
  return Buffer.concat(chunks)
}

export async function removeBackground(bytes, kind, signal) {
  if (!isPng(bytes) || bytes.length < 33 || bytes.length > maxSize) throw new Error('배경 제거에는 PNG 이미지가 필요합니다.')
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'image-smart-cutout-'))
  const file = path.join(dir, 'input.png'), out = path.join(dir, 'output.png')
  try {
    await fs.writeFile(file, bytes, { flag: 'wx' })
    const url = kind === 'higgsfield' ? await freeJob(file, command(signal)) : null
    signal?.throwIfAborted()
    let result
    if (url) {
      result = await download(url, signal)
    } else if (kind === 'local' || kind === 'higgsfield') {
      if (!localReady()) throw new Error('README의 로컬 배경 제거 설치 절차를 확인하세요.')
      await exec(python, ['-I', script, file, out], { windowsHide: true, signal, timeout: 90000 })
        .catch(() => { throw new Error('로컬 배경 제거에 실패했습니다. 모델과 Python 환경을 확인하세요.') })
      if ((await fs.stat(out)).size > maxSize) throw new Error('배경 제거 결과가 64 MiB를 넘습니다.')
      result = await fs.readFile(out)
    } else throw new Error('지원하지 않는 배경 제거 방식입니다.')
    if (!isPng(result) || result.length < 33) throw new Error('투명 PNG 결과를 받지 못했습니다.')
    const w = result.readUInt32BE(16), h = result.readUInt32BE(20)
    if (!w || !h || Math.max(w, h) > 16384 || w * h > 64000000) throw new Error('배경 제거 결과 크기가 올바르지 않습니다.')
    return { bytes: result, engine: url ? 'higgsfield' : 'local' }
  } finally {
    for (const name of [file, out]) await fs.unlink(name).catch(() => {})
    await fs.rmdir(dir).catch(() => {})
  }
}
