import type { Edit } from './model'
import { decode, encode, fromPath, outputName, type Format, type Source } from './raster'
import { button, element, input } from './viewport'

let noticeTimer = 0
export function notify(message: string, duration = 3600) {
  const notice = element('notice')
  notice.hidden = !message
  notice.textContent = message
  window.clearTimeout(noticeTimer)
  if (duration) noticeTimer = window.setTimeout(() => { notice.hidden = true }, duration)
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

const pathBox = element<HTMLDialogElement>('pathBox')
const replace = element<HTMLDialogElement>('replace')

function confirmReplace() {
  return new Promise<boolean>(resolve => {
    replace.returnValue = ''
    replace.onclose = () => resolve(replace.returnValue === 'replace')
    replace.showModal()
  })
}

export function bindOpen(isDirty: () => boolean, load: (source: Source, insert: boolean) => void) {
  let busy = false
  const picker = input('file')
  const path = input('path')
  const error = element('pathError')

  async function open(item: File | HTMLImageElement | string, insert = !element('stack').hidden) {
    if (busy || replace.open || element<HTMLDialogElement>('cutoutBox').open) return
    busy = true
    try {
      error.hidden = true
      notify('이미지를 여는 중…', 0)
      const source = await decode(typeof item === 'string' ? await fromPath(item) : item)
      notify('')
      pathBox.close()
      if (!insert && isDirty() && !await confirmReplace()) {
        source.bitmap.close()
        return
      }
      load(source, insert)
      path.value = ''
      element('stage').focus()
    } catch (err) {
      if (pathBox.open) {
        notify('')
        error.textContent = message(err)
        error.hidden = false
        path.select()
      } else notify(message(err))
    } finally {
      busy = false
    }
  }

  function openOne(files: FileList, insert?: boolean) {
    if (files.length === 1) void open(files[0], insert)
    else notify('한 번에 이미지 한 장을 놓아 주세요.')
  }

  let asLayer = false
  button('open').onclick = button('choose').onclick = () => { asLayer = false; picker.click() }
  button('insert').onclick = () => { asLayer = true; picker.click() }
  picker.onchange = () => {
    if (picker.files?.length) openOne(picker.files, asLayer)
    picker.value = ''
  }
  button('example').onclick = button('art').onclick = () => void open(element<HTMLImageElement>('sample'))
  button('openPath').onclick = () => {
    error.hidden = true
    pathBox.showModal()
    path.select()
  }
  pathBox.querySelector('form')!.onsubmit = event => {
    event.preventDefault()
    if ((event.submitter as HTMLButtonElement)?.value === 'cancel') pathBox.close()
    else void open(path.value, false)
  }
  path.onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault()
      void open(path.value, false)
    }
  }

  // Read the actual paste event so there is no background clipboard access.
  document.addEventListener('paste', e => {
    const data = e.clipboardData
    if (!data || replace.open || e.target instanceof HTMLTextAreaElement) return
    if (data.files.length) {
      e.preventDefault()
      openOne(data.files)
    } else if (!pathBox.open) {
      const text = data.getData('text/plain').trim()
      if (!text || (e.target instanceof HTMLInputElement && !/[\\/]/.test(text))) return
      e.preventDefault()
      void open(text)
    }
  })
  document.addEventListener('dragover', event => {
    event.preventDefault()
    if (event.dataTransfer && !replace.open && !pathBox.open) {
      event.dataTransfer.dropEffect = 'copy'
      document.body.classList.add('over')
    }
  })
  document.addEventListener('dragleave', event => {
    if (!event.relatedTarget) document.body.classList.remove('over')
  })
  document.addEventListener('drop', event => {
    event.preventDefault()
    document.body.classList.remove('over')
    if (!event.dataTransfer || pathBox.open || replace.open) return
    const data = event.dataTransfer
    if (data.files.length) openOne(data.files)
    else void open(data.getData('text/plain') || data.getData('text/uri-list'))
  })
}

export const format = () => element<HTMLSelectElement>('format').value as Format

// Keep a prepared file if a large encode outlasts Orca's user gesture window.
let prepared: { source: Source, edit: Edit, type: Format, mimeType: string, data: ArrayBuffer } | undefined
export function discardPrepared() { prepared = undefined }

export async function exportImage(source: Source, edit: Edit, copy: boolean) {
  const type = copy ? 'png' : format()
  const suggestedName = outputName(source.name, type)
  try {
    if (copy) {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error()
      const item = new ClipboardItem({ 'image/png': encode(source, edit, type) })
      await navigator.clipboard.write([item])
      notify('이미지를 클립보드에 복사했습니다.')
      return false
    }
    notify('저장 준비 중…', 0)
    if (prepared?.source !== source || prepared.edit !== edit || prepared.type !== type) {
      const blob = await encode(source, edit, type)
      prepared = { source, edit, type, mimeType: blob.type, data: await blob.arrayBuffer() }
    }
    const files = window.orca?.files
    if (!files) throw new Error('Orca 데스크톱 앱에서 저장해 주세요.')
    const result = await files.saveAs({
      suggestedName, mimeType: prepared.mimeType, data: prepared.data.slice(0)
    })
    discardPrepared()
    notify(result.status === 'saved' ? '이미지를 저장했습니다.' : '저장을 취소했습니다.')
    return result.status === 'saved'
  } catch (err) {
    if (copy) notify('클립보드에 복사할 수 없습니다. 저장 버튼으로 파일을 저장해 주세요.')
    else if (prepared && /gesture|not_permitted|consent_required/i.test(message(err) + (err as Error & { code?: string })?.code)) {
      notify('이미지 준비가 끝났습니다. 저장을 한 번 더 눌러 주세요.', 7000)
    } else notify(message(err))
    return false
  }
}
