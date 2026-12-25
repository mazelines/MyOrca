import type { Adjustments } from './model'
import { toneTable } from './tone'
const chunk = 384 * 1024

async function send(kind: 'upscale' | 'cuda', bytes: Uint8Array, color?: Adjustments) {
  if (!window.orca?.plugin) throw new Error('Orca 데스크톱에서 실행해 주세요.')
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    let text = ''
    for (let i = offset; i < Math.min(bytes.length, offset + chunk); i += 8192) {
      text += String.fromCharCode(...bytes.subarray(i, i + 8192))
    }
    await orca.plugin.request('transfer.write', { kind, offset, data: btoa(text) })
  }
  let settings = null
  if (color) {
    const { levels, curves, ...basic } = color
    const lut = toneTable({ levels, curves })
    settings = { ...basic, lut: lut ? btoa(String.fromCharCode(...lut)) : null }
  }
  return await orca.plugin.request('transfer.finish', { kind, size: bytes.length, color: settings },
    { timeoutMs: 110000 }) as { id?: string, device?: string }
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
  for (let offset = 0; offset < pixels.length; offset += chunk) {
    const text = atob(await orca.plugin.request('transfer.read', { offset }) as string)
    if (text.length !== Math.min(chunk, pixels.length - offset)) throw new Error('CUDA 전송 오류')
    for (let i = 0; i < text.length; i++) pixels[offset + i] = text.charCodeAt(i)
  }
  ctx.putImageData(rgba, 0, 0)
  return result.device
}
