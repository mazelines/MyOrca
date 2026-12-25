import type { Adjustments } from './model'
import { toneTable } from './tone'
const chunk = 384 * 1024

export type CutoutMode = 'local' | 'higgsfield'
async function send(kind: 'upscale' | 'cuda' | CutoutMode, bytes: Uint8Array, color?: Adjustments, signal?: AbortSignal) {
  if (!window.orca?.plugin) throw new Error('Orca 데스크톱에서 실행해 주세요.')
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    let text = ''
    for (let i = offset; i < Math.min(bytes.length, offset + chunk); i += 8192) {
      text += String.fromCharCode(...bytes.subarray(i, i + 8192))
    }
    await orca.plugin.request('transfer.write', { kind, offset, data: btoa(text) }, { signal })
  }
  let settings = null
  if (color) {
    const { levels, curves, ...basic } = color
    const lut = toneTable({ levels, curves })
    settings = { ...basic, lut: lut ? btoa(String.fromCharCode(...lut)) : null }
  }
  return await orca.plugin.request('transfer.finish', { kind, size: bytes.length, color: settings },
    { timeoutMs: 110000, signal }) as { id?: string, device?: string, size?: number, engine?: CutoutMode }
}

async function receive(pixels: Uint8Array, signal?: AbortSignal) {
  for (let offset = 0; offset < pixels.length; offset += chunk) {
    const text = atob(await orca.plugin.request('transfer.read', { offset }, { signal }) as string)
    if (text.length !== Math.min(chunk, pixels.length - offset)) throw new Error('이미지 전송 오류')
    for (let i = 0; i < text.length; i++) pixels[offset + i] = text.charCodeAt(i)
  }
}

export async function cutout(blob: Blob, mode: CutoutMode, signal: AbortSignal) {
  const result = await send(mode, new Uint8Array(await blob.arrayBuffer()), undefined, signal)
  if (!result.size || !Number.isSafeInteger(result.size) || result.size < 1 || result.size > 64 * 1024 * 1024) {
    throw new Error('배경 제거 결과 크기 오류')
  }
  const bytes = new Uint8Array(result.size)
  await receive(bytes, signal)
  return { file: new File([bytes], 'cutout.png', { type: 'image/png' }), engine: result.engine }
}

export async function upscale(blob: Blob) {
  if (blob.size > 32 * 1024 * 1024) throw new Error('UpscaleCanva는 32 MiB 이하의 PNG만 받을 수 있습니다.')
  const result = await send('upscale', new Uint8Array(await blob.arrayBuffer()))
  if (!result.id) throw new Error('UpscaleCanva 작업 번호를 받지 못했습니다.')
  return result.id
}

export async function cuda(ctx: CanvasRenderingContext2D, color: Adjustments) {
  const rgba = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height)
  const pixels = new Uint8Array(rgba.data.buffer)
  const result = await send('cuda', pixels, color)
  if (!result.device) throw new Error('CUDA 장치를 찾을 수 없습니다.')
  await receive(pixels)
  ctx.putImageData(rgba, 0, 0)
  return result.device
}
