import { makeLayer, sourcePoint, type Edit, type Layer, type Size } from './model'
import { decode, encode, surface, type Source } from './raster'
import { cutout } from './transfer'
import { button, element } from './viewport'

type Options = { local: boolean, credits: number | null, message?: string }

// The PNG is in cropped view coordinates. Undo the view transform on the new
// bitmap so rotations, translations and flips are not applied twice.
function place(source: Size, edit: Edit, bitmap: ImageBitmap, id: number) {
  const { w, h } = edit.crop
  const origin = sourcePoint(source, edit, { x: 0, y: 0 })
  const end = sourcePoint(source, edit, { x: w, y: h })
  const right = sourcePoint(source, edit, { x: 1, y: 0 })
  const down = sourcePoint(source, edit, { x: 0, y: 1 })
  const x = Math.min(origin.x, end.x), y = Math.min(origin.y, end.y)
  const pixels = surface(Math.abs(end.x - origin.x), Math.abs(end.y - origin.y))
  const ctx = pixels.getContext('2d', { willReadFrequently: true })!
  ctx.setTransform(right.x - origin.x, right.y - origin.y, down.x - origin.x, down.y - origin.y, origin.x - x, origin.y - y)
  ctx.drawImage(bitmap, 0, 0, w, h)
  let transparent = false, visible = false
  for (let row = 0; row < pixels.height && !(transparent && visible); row += 64) {
    const data = ctx.getImageData(0, row, pixels.width, Math.min(64, pixels.height - row)).data
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 255) transparent = true
      if (data[i] > 0) visible = true
    }
  }
  if (!transparent || !visible) throw new Error('피사체와 투명 배경을 구분하지 못했습니다. 다른 이미지나 레이어를 선택하세요.')
  return { ...makeLayer(id, '배경 제거', pixels), x, y }
}

export function cutoutDialog(source: Source, edit: Edit, current: Layer, id: number) {
  const dialog = element<HTMLDialogElement>('cutoutBox')
  const target = element<HTMLSelectElement>('cutoutTarget')
  const start = button('cutoutRun')
  const cancel = button('cutoutCancel'), status = element('cutoutStatus')
  const quote = element('cutoutQuote'), info = element('cutoutCloudInfo')
  const controller = new AbortController()
  const { signal } = controller
  const selected = () => target.value === 'selected'
  let options: Options | undefined
  let running = false
  function update() {
    const empty = !edit.layers.some(l => l.visible && l.opacity && (!selected() || l.id === current.id))
    element('cutoutHint').textContent = empty ? '대상 레이어가 숨겨져 있거나 불투명도가 0입니다.' :
      '현재 자르기 범위에서 배경을 제거합니다. ' + (selected() ? '선택한 레이어' : '기존 레이어') +
      '는 숨기고 결과를 새 레이어로 추가합니다.'
    target.disabled = running
    start.disabled = running || empty || !(options?.local || options?.credits === 0)
  }
  return new Promise<Edit | undefined>(resolve => {
    function close(result?: Edit) {
      controller.abort()
      dialog.close()
      start.onclick = cancel.onclick = target.onchange = dialog.oncancel = null
      resolve(result)
    }
    async function run() {
      if (running || start.disabled || !options) return
      const mode = options.credits === 0 ? 'higgsfield' : 'local'
      running = true
      update()
      try {
        const single = selected()
        const input = single ? { ...edit, layers: [{ ...current, opacity: 100 }] } : edit
        status.textContent = '이미지를 준비하고 있습니다…'
        const png = await encode(source, input, 'png')
        signal.throwIfAborted()
        status.textContent = mode === 'local' ? '이 PC에서 배경을 제거하고 있습니다…' : 'Higgsfield 처리 중입니다. 취소해도 전송된 작업은 남을 수 있습니다.'
        const { file, engine } = await cutout(png, mode, signal)
        const output = await decode(file)
        try {
          signal.throwIfAborted()
          const item = place(source, edit, output.bitmap, id)
          item.name += engine === 'higgsfield' ? ' · Higgsfield' : ' · 이 PC'
          const layers = edit.layers.map(l => !single || l === current ? { ...l, visible: false } : l)
          if (single) {
            item.opacity = current.opacity
            item.blend = current.blend
            layers.splice(edit.layers.indexOf(current) + 1, 0, item)
          } else layers.push(item)
          close({ ...edit, layers })
        } finally { output.bitmap.close() }
      } catch (err) {
        if (signal.aborted) return
        status.textContent = err instanceof Error ? err.message : '배경 제거에 실패했습니다.'
        running = false
        update()
      }
    }
    target.value = 'merged'
    target.options[1].textContent = '선택한 레이어 · ' + current.name
    target.onchange = update
    start.onclick = () => void run()
    cancel.onclick = () => close()
    dialog.oncancel = e => { e.preventDefault(); close() }
    status.textContent = ''
    quote.textContent = '견적 확인 중…'
    info.textContent = '이미지를 보내지 않고 비용만 확인합니다.'
    start.textContent = '처리 방법 확인 중…'
    update()
    dialog.showModal()
    void orca.plugin.request('cutout.options', {}, { signal, timeoutMs: 20000 }).then(value => {
      if (signal.aborted) return
      options = value as Options
      const price = options.credits
      quote.textContent = price == null ? '확인 불가' : price + '크레딧'
      if (price === 0) {
        info.textContent = 'PNG 한 장을 Higgsfield에 전송합니다. 0크레딧 견적일 때만 실행하며 비용이 바뀌면 이 PC에서 처리합니다.'
        start.textContent = 'Higgsfield로 무료 배경 제거'
      } else {
        info.textContent = (options.message || 'Higgsfield 견적이 유료입니다.') + (options.local
          ? ' 이미지 전송 없이 이 PC에서 BiRefNet으로 처리합니다.'
          : ' README의 로컬 배경 제거 설치 절차를 확인하세요.')
        start.textContent = '이 PC에서 무료 배경 제거'
      }
      update()
    }).catch(() => {
      if (signal.aborted) return
      quote.textContent = '확인 불가'
      info.textContent = 'Orca 플러그인 워커에 연결할 수 없습니다.'
    })
  })
}
