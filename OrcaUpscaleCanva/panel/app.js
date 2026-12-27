'use strict';

const $ = id => document.getElementById(id);
const CHUNK_UPLOAD_BYTES = 128 * 1024;
const MIN_CHUNK_BYTES = 16 * 1024;
let activeUploadChunkBytes = CHUNK_UPLOAD_BYTES;
let activeDownloadChunkBytes = CHUNK_UPLOAD_BYTES;

function isTooLargeError(err) {
  if (!err) return false;
  if (err.code === 'too_large') return true;
  return /too[_\s-]?large/i.test(String(err.message || err));
}

let selected = [];
let jobs = [];
let runtimeInfo = null;
let mcpInfo = null;
let setupRunning = false;
let focusedJob = null;
let focusedResult = 0;
let submitting = false;
let lastJobsSignature = '';
let reviewLoadToken = 0;
let activeResultBuffer = null;
let activeResultBlob = null;
let activeResultMeta = null;

const deletingJobs = new Set();
const MAX_CACHED_ASSETS = 60;
const blobUrlCache = new Map();
const blobDataCache = new Map();
const pendingAssetLoads = new Map();

function revokeJobCache(jobId) {
  const prefix = `${jobId}:`;
  for (const key of [...blobUrlCache.keys()]) {
    if (!key.startsWith(prefix)) continue;
    URL.revokeObjectURL(blobUrlCache.get(key));
    blobUrlCache.delete(key);
    blobDataCache.delete(key);
  }
}

function pruneBlobCache() {
  while (blobUrlCache.size > MAX_CACHED_ASSETS) {
    const oldestKey = blobUrlCache.keys().next().value;
    if (!oldestKey) break;
    if (focusedJob && oldestKey.startsWith(`${focusedJob}:`)) {
      // Move active review entry to the end to keep it alive
      const url = blobUrlCache.get(oldestKey);
      const data = blobDataCache.get(oldestKey);
      blobUrlCache.delete(oldestKey);
      blobDataCache.delete(oldestKey);
      blobUrlCache.set(oldestKey, url);
      blobDataCache.set(oldestKey, data);
      if (blobUrlCache.size <= MAX_CACHED_ASSETS + 4) break;
      continue;
    }
    URL.revokeObjectURL(blobUrlCache.get(oldestKey));
    blobUrlCache.delete(oldestKey);
    blobDataCache.delete(oldestKey);
  }
}

const modelLabel = {
  RealESRGAN_x2plus: '기본 2배',
  RealESRGAN_x4plus_anime_6B: '애니메이션 선화',
  both: '두 모델 비교',
};
const statusLabel = {
  queued: '대기 중',
  running: 'AI 처리 중',
  completed: '완료',
  failed: '실패',
  interrupted: '중단됨',
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { $('toast').hidden = true; }, 6500);
}

const comparison = new ComparisonViewer({
  onToast: toast,
  getResultBlob: () => activeResultBlob,
});

function bytesToBase64(uint8) {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < uint8.length; i += step) {
    binary += String.fromCharCode(...uint8.subarray(i, i + step));
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function workerRequest(name, input, options) {
  if (!window.orca?.plugin?.request) {
    throw new Error('Orca 플러그인 브리지를 찾을 수 없습니다.');
  }
  return window.orca.plugin.request(name, input, options);
}

async function loadImageAsset(jobId, kind, resultIndex = 0) {
  const key = `${jobId}:${kind}:${resultIndex}`;
  if (blobDataCache.has(key)) return blobDataCache.get(key);
  if (pendingAssetLoads.has(key)) return pendingAssetLoads.get(key);

  const promise = (async () => {
    const info = await workerRequest('image.info', { jobId, kind, resultIndex });
    const chunks = [];
    let offset = 0;
    let totalBytes = 0;
    let chunkSize = Math.min(info.chunkSize || CHUNK_UPLOAD_BYTES, activeDownloadChunkBytes);
    while (true) {
      let part;
      try {
        part = await workerRequest('image.chunk', {
          jobId,
          kind,
          resultIndex,
          offset,
          length: chunkSize,
        });
      } catch (err) {
        if (isTooLargeError(err) && chunkSize > MIN_CHUNK_BYTES) {
          chunkSize = Math.max(MIN_CHUNK_BYTES, Math.floor(chunkSize / 2));
          activeDownloadChunkBytes = chunkSize;
          continue;
        }
        throw err;
      }
      if (part.bytesRead > 0) {
        const bytes = base64ToBytes(part.dataBase64);
        chunks.push(bytes);
        totalBytes += bytes.length;
        offset += part.bytesRead;
      }
      if (part.done || part.bytesRead === 0) break;
    }
    const merged = new Uint8Array(totalBytes);
    let pos = 0;
    for (const chunk of chunks) {
      merged.set(chunk, pos);
      pos += chunk.length;
    }
    const blob = new Blob([merged], { type: info.mimeType || 'image/png' });
    const url = URL.createObjectURL(blob);
    const entry = { url, blob, bytes: merged, downloadName: info.downloadName, mimeType: info.mimeType };
    blobUrlCache.set(key, url);
    blobDataCache.set(key, entry);
    pruneBlobCache();
    return entry;
  })();

  pendingAssetLoads.set(key, promise);
  try {
    return await promise;
  } finally {
    pendingAssetLoads.delete(key);
  }
}

function renderRuntimeBanner() {
  const ready = Boolean(runtimeInfo?.ready);
  $('gpu-name').textContent = runtimeInfo?.gpuShort || 'NVIDIA CUDA';
  $('gpu-sub').textContent = ready ? '내 PC에서 AI 처리' : setupRunning ? '런타임 설치 중…' : '런타임 설정 필요';

  const pill = $('mcp-pill');
  const pillText = $('mcp-pill-text');
  pill.classList.remove('is-warn', 'is-error');
  if (mcpInfo?.ready) {
    const conc = mcpInfo.maxConcurrency || 2;
    pillText.textContent = `stdio MCP · 병렬 ${conc}×`;
    $('footer-mcp-info').textContent = `무포트 stdio MCP · 워커 병렬 GPU 큐 (최대 동시 ${conc}건)`;
    if ($('max-concurrency')) $('max-concurrency').value = String(conc);
  } else if (mcpInfo?.error) {
    pill.classList.add('is-error');
    pillText.textContent = 'MCP 포인터 오류';
    $('footer-mcp-info').textContent = `MCP 오류: ${mcpInfo.error}`;
  } else {
    pill.classList.add('is-warn');
    pillText.textContent = 'Orca 로컬 플러그인';
  }

  const showBanner = !ready || setupRunning;
  $('runtime-banner').hidden = !showBanner;
  if (showBanner) {
    $('runtime-message').textContent = setupRunning
      ? '로컬 Python 3.10 + CUDA PyTorch + Real-ESRGAN 모델을 설치하고 있습니다. 완료되면 자동으로 준비됩니다.'
      : runtimeInfo?.error || '로컬 CUDA 런타임이 준비되지 않았습니다.';
    if (!$('runtime-root-input').value && runtimeInfo?.runtimeRoot) {
      $('runtime-root-input').value = runtimeInfo.runtimeRoot;
    }
    $('runtime-setup-btn').disabled = setupRunning;
    $('runtime-apply-root').disabled = setupRunning;
    $('runtime-setup-btn').firstElementChild.textContent = setupRunning
      ? '런타임 설치 진행 중…'
      : '로컬 AI 런타임 자동 설치';
  }
  renderSelected();
}

function appendSetupLog(line) {
  const pre = $('setup-log');
  pre.hidden = false;
  pre.textContent += (pre.textContent ? '\n' : '') + line;
  pre.scrollTop = pre.scrollHeight;
}

function applyStudioState(state) {
  if (!state) return;
  runtimeInfo = state.runtime || null;
  mcpInfo = state.mcp || null;
  setupRunning = Boolean(state.setup?.running);
  if (state.setup?.logs?.length) {
    $('setup-log').hidden = false;
    $('setup-log').textContent = state.setup.logs.join('\n');
    $('setup-log').scrollTop = $('setup-log').scrollHeight;
  }
  if (state.defaultModel) {
    const radio = document.querySelector(`input[name="model"][value="${state.defaultModel}"]`);
    if (radio && !selected.length) radio.checked = true;
  }
  if (state.defaultTile && !selected.length) {
    $('tile').value = String(state.defaultTile);
  }
  if (state.maxConcurrency && $('max-concurrency')) {
    $('max-concurrency').value = String(state.maxConcurrency);
  }
  renderRuntimeBanner();
  if (Array.isArray(state.jobs)) {
    renderJobs(state.jobs);
  }
}

function renderSelected() {
  $('selected-files').replaceChildren();
  for (const item of selected) {
    const row = el('div', 'selected-file');
    const img = el('img');
    img.src = item.url;
    img.alt = '';
    const info = el('div');
    info.append(
      el('strong', '', item.file.name),
      el('small', '', `${(item.file.size / 1024 / 1024).toFixed(2)} MB`)
    );
    const remove = el('button', '', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', `${item.file.name} 선택 해제`);
    remove.disabled = submitting;
    remove.onclick = () => {
      selected = selected.filter(x => x !== item);
      URL.revokeObjectURL(item.url);
      renderSelected();
    };
    row.append(img, info, remove);
    $('selected-files').append(row);
  }
  const canSubmit = Boolean(selected.length && !submitting && runtimeInfo?.ready);
  $('submit-job').disabled = !canSubmit;
  $('paste-target').setAttribute('aria-disabled', String(submitting));
  $('upload-paste').disabled = submitting || readingClipboard;
  $('drop-zone').classList.toggle('is-uploading', submitting);
  $('submit-job').firstElementChild.textContent = submitting
    ? '이미지 등록 중…'
    : !runtimeInfo?.ready
      ? '런타임 준비 후 확대 가능'
      : selected.length > 1
        ? `${selected.length}장 AI 2배 확대하기`
        : 'AI 2배 확대하기';
}

function addFiles(files) {
  if (submitting) return 0;
  const before = selected.length;
  for (const file of files) {
    if (selected.length >= 8) {
      toast('한 번에 최대 8장까지 선택할 수 있습니다.');
      break;
    }
    if (!/\.(png|jpe?g|webp)$/i.test(file.name) || file.size > 32 * 1024 * 1024) {
      toast(`${file.name}: PNG/JPG/WebP, 32MB 이하 파일을 선택해 주세요.`);
      continue;
    }
    if (selected.some(x => x.file.name === file.name && x.file.size === file.size && x.file.lastModified === file.lastModified)) {
      continue;
    }
    selected.push({ file, url: URL.createObjectURL(file) });
  }
  $('file-input').value = '';
  renderSelected();
  return selected.length - before;
}

$('file-input').addEventListener('change', event => addFiles(event.target.files));
function chooseFiles() { if (!submitting) $('file-input').click(); }
$('drop-zone').addEventListener('click', chooseFiles);
$('drop-zone').addEventListener('keydown', event => {
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    event.preventDefault();
    const bounds = $('drop-zone').getBoundingClientRect();
    openUploadMenu(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    chooseFiles();
  }
});

const pasteShortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘V' : 'Ctrl+V';
$('paste-shortcut').textContent = pasteShortcut;
$('paste-hint').textContent = `클립보드 이미지: 우클릭 → 붙여넣기 · ${pasteShortcut}`;
let readingClipboard = false;

function closeUploadMenu(restoreFocus = false) {
  const wasOpen = !$('upload-menu').hidden;
  $('upload-menu').hidden = true;
  $('paste-target').setAttribute('aria-expanded', 'false');
  if (restoreFocus && wasOpen) $('paste-target').focus({ preventScroll: true });
}

function openUploadMenu(x, y) {
  comparison.hideMenu();
  const menu = $('upload-menu');
  $('upload-paste').disabled = submitting || readingClipboard;
  menu.hidden = false;
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8))}px`;
  $('paste-target').setAttribute('aria-expanded', 'true');
  ($('upload-paste').disabled ? $('paste-target') : $('upload-paste')).focus({ preventScroll: true });
}

$('drop-zone').addEventListener('contextmenu', event => {
  event.preventDefault();
  event.stopPropagation();
  const bounds = $('drop-zone').getBoundingClientRect();
  openUploadMenu(event.clientX || bounds.left + bounds.width / 2, event.clientY || bounds.top + bounds.height / 2);
});
$('upload-menu').addEventListener('contextmenu', event => event.preventDefault());
$('upload-menu').addEventListener('keydown', event => {
  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    $('upload-paste').focus();
  }
});
document.addEventListener('keydown', event => {
  if ($('upload-menu').hidden) return;
  if (event.key === 'Escape') { event.preventDefault(); closeUploadMenu(true); }
  else if (event.key === 'Tab') closeUploadMenu(true);
});
document.addEventListener('pointerdown', event => { if (!$('upload-menu').contains(event.target)) closeUploadMenu(); });
document.addEventListener('contextmenu', event => { if (!$('upload-menu').contains(event.target)) closeUploadMenu(); });
document.addEventListener('focusin', event => {
  if (!$('upload-menu').contains(event.target) && event.target !== $('paste-target')) closeUploadMenu();
});
document.addEventListener('scroll', () => closeUploadMenu(true), true);
window.addEventListener('resize', () => closeUploadMenu(true));
window.addEventListener('blur', () => closeUploadMenu());

$('upload-paste').addEventListener('click', async () => {
  if (submitting || readingClipboard) return;
  closeUploadMenu(true);
  if (typeof navigator.clipboard?.read !== 'function') {
    const message = `이 환경에서는 ${pasteShortcut}를 눌러 클립보드 이미지를 붙여넣어 주세요.`;
    $('upload-status').textContent = message;
    toast(message);
    return;
  }
  readingClipboard = true;
  $('upload-paste').disabled = true;
  try {
    const items = await navigator.clipboard.read();
    const images = [];
    for (const item of items) {
      const type = ['image/png', 'image/jpeg', 'image/webp'].find(fmt => item.types.includes(fmt));
      if (type) images.push(await item.getType(type));
    }
    addClipboardImages(images);
  } catch {
    const message = `클립보드를 읽지 못했습니다. ${pasteShortcut}로 붙여넣어 주세요.`;
    $('upload-status').textContent = message;
    toast(message);
  } finally {
    readingClipboard = false;
    $('upload-paste').disabled = submitting;
  }
});

$('paste-target').addEventListener('beforeinput', event => event.preventDefault());
$('paste-target').addEventListener('input', () => $('paste-target').replaceChildren());

let clipboardSequence = 0;
document.addEventListener('paste', event => {
  const editable = event.target instanceof Element
    ? event.target.closest('input, textarea, [contenteditable]:not([contenteditable="false"])')
    : null;
  if (editable && editable !== $('paste-target')) return;
  const clipboard = event.clipboardData;
  if (!clipboard) return;
  const items = [...clipboard.items].filter(item => item.kind === 'file').map(item => item.getAsFile()).filter(Boolean);
  const files = items.length ? items : [...clipboard.files];
  if (!files.length) {
    if (editable === $('paste-target')) {
      event.preventDefault();
      toast('클립보드에 이미지가 없습니다. 이미지를 복사한 뒤 붙여넣어 주세요.');
    }
    return;
  }
  event.preventDefault();
  closeUploadMenu(true);
  addClipboardImages(files);
});

function addClipboardImages(files) {
  if (submitting) { toast('이미지 등록이 끝난 뒤 붙여넣어 주세요.'); return; }
  if (!files.length) { toast('클립보드에 이미지가 없습니다. 이미지를 복사한 뒤 붙여넣어 주세요.'); return; }
  const formats = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
  const images = files.filter(file => formats[file.type] || (!file.type && /\.(png|jpe?g|webp)$/i.test(file.name)));
  if (!images.length) { toast('PNG, JPG, WebP 이미지를 복사한 뒤 붙여넣어 주세요.'); return; }
  const named = images.map(file => {
    if (file.name && !/^(image|blob)(\.(png|jpe?g|webp))?$/i.test(file.name) && /\.(png|jpe?g|webp)$/i.test(file.name)) {
      return file;
    }
    const ext = formats[file.type] || file.name.split('.').pop().toLowerCase();
    const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
    return new File([file], `클립보드-${stamp}-${++clipboardSequence}.${ext}`, {
      type: file.type,
      lastModified: file.lastModified,
    });
  });
  const added = addFiles(named);
  if (added) $('upload-status').textContent = `클립보드 이미지 ${added}장을 추가했습니다. 모델을 선택하고 확대하기를 눌러 주세요.`;
  $('paste-target').replaceChildren();
}

for (const evt of ['dragenter', 'dragover']) {
  $('drop-zone').addEventListener(evt, event => { event.preventDefault(); $('drop-zone').classList.add('dragging'); });
}
for (const evt of ['dragleave', 'drop']) {
  $('drop-zone').addEventListener(evt, event => { event.preventDefault(); $('drop-zone').classList.remove('dragging'); });
}
$('drop-zone').addEventListener('drop', event => addFiles(event.dataTransfer.files));

async function uploadFileViaWorker(item, model, tile, current, total) {
  const buffer = new Uint8Array(await item.file.arrayBuffer());
  const { uploadId } = await workerRequest('upload.begin', {
    name: item.file.name,
    model,
    tile: Number(tile),
    totalBytes: buffer.length,
  });
  try {
    let offset = 0;
    while (offset < buffer.length) {
      const len = Math.min(activeUploadChunkBytes, buffer.length - offset);
      const slice = buffer.subarray(offset, offset + len);
      try {
        await workerRequest('upload.chunk', {
          uploadId,
          dataBase64: bytesToBase64(slice),
        });
      } catch (err) {
        if (isTooLargeError(err) && activeUploadChunkBytes > MIN_CHUNK_BYTES) {
          activeUploadChunkBytes = Math.max(MIN_CHUNK_BYTES, Math.floor(activeUploadChunkBytes / 2));
          continue;
        }
        throw err;
      }
      offset += slice.length;
      const pct = Math.min(100, Math.round((offset / buffer.length) * 100));
      $('upload-status').textContent = `${current}/${total} · ${item.file.name} · 업로드 ${pct}%`;
    }
    return await workerRequest('upload.commit', { uploadId }, { timeoutMs: 60000 });
  } catch (err) {
    await workerRequest('upload.abort', { uploadId }).catch(() => {});
    throw err;
  }
}

$('submit-job').addEventListener('click', async () => {
  if (submitting || !selected.length || !runtimeInfo?.ready) return;
  const batch = [...selected];
  const model = document.querySelector('input[name="model"]:checked').value;
  const tile = $('tile').value;
  submitting = true;
  renderSelected();
  let done = 0;
  try {
    for (const item of batch) {
      await uploadFileViaWorker(item, model, tile, done + 1, batch.length);
      done++;
      selected = selected.filter(x => x !== item);
      URL.revokeObjectURL(item.url);
      renderSelected();
      await refreshJobs();
    }
    $('upload-status').textContent = `${done}장을 등록했습니다. 아래 작업 내역에서 결과를 확인하세요.`;
  } catch (err) {
    const msg = done > 0 ? `${done}장 등록 완료, 이후 실패: ${err.message}` : `등록 실패: ${err.message}`;
    $('upload-status').textContent = msg;
    toast(msg);
  } finally {
    submitting = false;
    renderSelected();
  }
});

function duration(job) {
  if (!job.startedAt) {
    return new Date(job.createdAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  }
  const endMs = job.finishedAt ? new Date(job.finishedAt).getTime() : Date.now();
  const seconds = Math.max(0, Math.round((endMs - new Date(job.startedAt).getTime()) / 1000));
  return seconds < 60 ? `${seconds}초` : `${Math.floor(seconds / 60)}분 ${seconds % 60}초`;
}

async function deleteJob(job, button) {
  if (deletingJobs.has(job.id)) return;
  deletingJobs.add(job.id);
  button.disabled = true;
  button.textContent = '삭제 중';
  try {
    await workerRequest('jobs.delete', { jobId: job.id });
    revokeJobCache(job.id);
    await refreshJobs();
    toast('작업 내역을 삭제했습니다.');
  } catch (err) {
    toast(err.message);
  } finally {
    deletingJobs.delete(job.id);
    button.disabled = false;
    button.textContent = '삭제';
  }
}

function renderJobs(nextJobs) {
  jobs = nextJobs;
  const signature = JSON.stringify(jobs);
  if (signature === lastJobsSignature) {
    updateRunningTimers();
    return;
  }
  lastJobsSignature = signature;

  const busy = jobs.filter(x => x.status === 'running').length;
  const waiting = jobs.filter(x => x.status === 'queued').length;
  $('queue-summary').textContent = busy || waiting
    ? `${busy}장 처리 중 · ${waiting}장 대기`
    : `총 ${jobs.length}개 작업 · ${jobs.filter(x => x.status === 'completed').length}개 완료`;
  $('empty-state').hidden = jobs.length > 0;

  const fragment = document.createDocumentFragment();
  for (const job of jobs) {
    const card = el('article', 'job-card');
    card.dataset.jobId = job.id;
    const content = el(job.status === 'completed' ? 'button' : 'div', 'job-content');
    if (job.status === 'completed') {
      content.type = 'button';
      content.classList.add('job-open');
      content.setAttribute('aria-label', `${job.originalName} 완료 · 비교 및 다운로드`);
      content.onclick = () => {
        focusedJob = job.id;
        focusedResult = 0;
        renderReview();
        $('review').scrollIntoView({
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
          block: 'start',
        });
      };
    }

    const top = el('span', 'job-top');
    const thumb = el('img', 'job-thumb');
    thumb.alt = '';
    thumb.loading = 'lazy';
    const previewKey = `${job.id}:preview:0`;
    if (blobUrlCache.has(previewKey)) {
      thumb.src = blobUrlCache.get(previewKey);
    } else {
      loadImageAsset(job.id, 'preview', 0)
        .then(entry => { thumb.src = entry.url; })
        .catch(() => {});
    }

    const info = el('span', 'job-info');
    const nameRow = el('span', 'job-name-row');
    const name = el('strong', '', job.originalName);
    name.title = job.originalName;
    nameRow.append(name);
    if (job.caller && job.caller.kind && job.caller.kind !== 'panel') {
      nameRow.append(el('span', 'caller-badge', job.caller.label || job.caller.kind.toUpperCase()));
    }
    const sizeText = job.image?.size
      ? `${job.image.size.join(' × ')} → ${job.image.size.map(v => v * 2).join(' × ')}`
      : '';
    info.append(nameRow, el('small', '', `${sizeText} · ${modelLabel[job.model] || job.model}`));
    top.append(thumb, info);

    const meta = el('span', 'job-meta');
    meta.append(
      el('span', `status ${job.status}`, job.status === 'queued' ? `대기 ${job.queuePosition}번째` : statusLabel[job.status]),
      el('span', 'job-time', duration(job))
    );
    if (job.status === 'completed') meta.append(el('span', 'job-link', '비교 · 다운로드 ↗'));
    content.append(top, meta);
    card.append(content);
    if (job.error) card.append(el('p', 'job-error', job.error));

    const canDelete = ['completed', 'failed', 'interrupted'].includes(job.status);
    const remove = el('button', 'job-delete', deletingJobs.has(job.id) ? '삭제 중' : '삭제');
    remove.type = 'button';
    remove.disabled = !canDelete || deletingJobs.has(job.id);
    remove.title = canDelete ? '작업 내역 삭제' : '작업이 완료된 뒤 삭제할 수 있습니다.';
    remove.setAttribute('aria-label', `${job.originalName} 작업 내역 삭제`);
    remove.onclick = event => {
      event.stopPropagation();
      deleteJob(job, remove);
    };
    card.append(remove);
    fragment.append(card);
  }

  $('jobs-list').replaceChildren(fragment);
  if (focusedJob) renderReview();
}

function updateRunningTimers() {
  for (const card of $('jobs-list').children) {
    const job = jobs.find(x => x.id === card.dataset.jobId);
    if (job?.status === 'running') {
      const timeEl = card.querySelector('.job-time');
      if (timeEl) timeEl.textContent = duration(job);
    }
  }
}

async function renderReview() {
  const job = jobs.find(x => x.id === focusedJob);
  if (!job || job.status !== 'completed') {
    focusedJob = null;
    focusedResult = 0;
    activeResultBuffer = null;
    activeResultBlob = null;
    activeResultMeta = null;
    $('review').hidden = true;
    comparison.clear();
    $('source-image').removeAttribute('src');
    $('result-image').removeAttribute('src');
    $('download').disabled = true;
    $('copy-path').disabled = true;
    return;
  }
  const r = job.results[focusedResult];
  if (!r) return;

  $('review').hidden = false;
  $('review-name').textContent = job.originalName;
  $('result-tabs').replaceChildren();
  job.results.forEach((result, i) => {
    const button = el('button', i === focusedResult ? 'active' : '', modelLabel[result.model] || result.model);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(i === focusedResult));
    button.onclick = () => {
      focusedResult = i;
      renderReview();
    };
    $('result-tabs').append(button);
  });

  $('source-size').textContent = r.inputSize.join(' × ');
  $('result-size').textContent = r.outputSize.join(' × ');
  $('result-facts').replaceChildren();
  const facts = [
    ['AI 처리', `${r.elapsedSeconds.toFixed(2)}초`],
    ['GPU', String(r.gpu || '').replace('NVIDIA GeForce ', '')],
    ['색 프로파일', r.iccPreserved ? 'ICC 보존' : '원본에 없음'],
    ['출력', '2배 PNG'],
  ];
  if (r.oomRetries?.length) facts.push(['타일 자동조정', `${r.tileUsed}`]);
  for (const [label, value] of facts) {
    const fact = el('span', '', label);
    fact.append(el('b', '', value));
    $('result-facts').append(fact);
  }

  activeResultMeta = r;
  $('copy-path').disabled = !r.outputPath;
  comparison.setJob(job.id, r.inputSize);

  const token = ++reviewLoadToken;
  activeResultBuffer = null;
  activeResultBlob = null;
  $('download').disabled = true;
  comparison.setLoading(true);
  try {
    const [sourceAsset, resultAsset] = await Promise.all([
      loadImageAsset(job.id, 'original', 0),
      loadImageAsset(job.id, 'result', focusedResult),
    ]);
    if (token !== reviewLoadToken) return;
    $('source-image').src = sourceAsset.url;
    $('result-image').src = resultAsset.url;
    activeResultBuffer = resultAsset.bytes;
    activeResultBlob = resultAsset.blob;
    $('download').disabled = false;
    comparison.setLoading(false);
  } catch (err) {
    if (token !== reviewLoadToken) return;
    comparison.setLoading(false);
    toast(`이미지를 불러오지 못했습니다: ${err.message}`);
  }
}

$('download').addEventListener('click', async () => {
  if (!activeResultBuffer || !activeResultMeta) return;
  const suggestedName = activeResultMeta.downloadName || 'upscalecanva-result.png';
  try {
    if (window.orca?.files?.saveAs) {
      const res = await window.orca.files.saveAs({
        suggestedName,
        mimeType: 'image/png',
        data: activeResultBuffer.buffer.slice(
          activeResultBuffer.byteOffset,
          activeResultBuffer.byteOffset + activeResultBuffer.byteLength
        ),
      });
      if (res?.status === 'saved') toast('결과 PNG를 저장했습니다.');
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(activeResultBlob);
    a.download = suggestedName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } catch (err) {
    toast(`저장에 실패했습니다: ${err.message}`);
  }
});

$('copy-path').addEventListener('click', async () => {
  if (!activeResultMeta?.outputPath) return;
  try {
    await navigator.clipboard.writeText(activeResultMeta.outputPath);
    toast('결과 파일 경로를 클립보드에 복사했습니다.');
  } catch {
    toast(`결과 경로: ${activeResultMeta.outputPath}`);
  }
});

$('refresh').addEventListener('click', () => refreshJobs().catch(err => toast(err.message)));
$('max-concurrency').addEventListener('change', async event => {
  const next = Number(event.target.value);
  try {
    const state = await workerRequest('settings.update', { maxConcurrency: next });
    applyStudioState(state);
    toast(`동시 GPU 병렬 리미트를 ${next}건으로 저장했습니다.`);
  } catch (err) {
    toast(`설정 저장 실패: ${err.message}`);
  }
});
$('runtime-refresh').addEventListener('click', async () => {
  try {
    const state = await workerRequest('runtime.refresh');
    applyStudioState(state);
    toast(state.runtime?.ready ? 'CUDA 런타임이 준비되었습니다.' : '런타임 상태를 갱신했습니다.');
  } catch (err) {
    toast(err.message);
  }
});
$('runtime-apply-root').addEventListener('click', async () => {
  const runtimeRoot = $('runtime-root-input').value.trim();
  try {
    const state = await workerRequest('runtime.setRoot', { runtimeRoot });
    applyStudioState(state);
    toast(state.runtime?.ready ? '런타임 경로가 준비되었습니다.' : '설치 경로를 저장했습니다. 자동 설치를 눌러 구성해 주세요.');
  } catch (err) {
    toast(err.message);
  }
});
$('runtime-setup-btn').addEventListener('click', async () => {
  if (setupRunning) return;
  try {
    const repair = runtimeInfo?.status === 'error';
    const res = await workerRequest('runtime.setup', { repair });
    setupRunning = true;
    $('setup-log').hidden = false;
    $('setup-log').textContent = res.message || '설치를 시작했습니다…';
    renderRuntimeBanner();
  } catch (err) {
    toast(err.message);
  }
});

let lastSyncAt = 0;
let syncInFlight = false;

async function refreshJobs() {
  const res = await workerRequest('jobs.list', { limit: 100 });
  lastSyncAt = Date.now();
  renderJobs(res.jobs || []);
}

async function silentSyncJobs({ force = false } = {}) {
  if (syncInFlight) return;
  if (!force && Date.now() - lastSyncAt < 2000) return;
  syncInFlight = true;
  try {
    await refreshJobs();
  } catch {
    // Silent resilience sync; ignore transient worker restarts
  } finally {
    syncInFlight = false;
  }
}

async function sendPanelHeartbeat() {
  if (document.visibilityState === 'hidden') return;
  if (Date.now() - lastSyncAt >= 3500) {
    await silentSyncJobs({ force: true });
    return;
  }
  try {
    await workerRequest('panel.heartbeat');
  } catch {
    // Ignore transient heartbeat errors
  }
}

async function boot() {
  // Complete document handshake cleanly when opened as a main editor tab via the + menu
  if (window.orca?.document?.onDidChange) {
    window.orca.document.onDidChange(() => {
      void silentSyncJobs({ force: true });
    });
  }
  if (window.orca?.plugin?.on) {
    window.orca.plugin.on('jobs.changed', payload => {
      lastSyncAt = Date.now();
      if (Array.isArray(payload?.jobs)) renderJobs(payload.jobs);
    });
    window.orca.plugin.on('runtime.changed', payload => {
      if (payload?.runtime) runtimeInfo = payload.runtime;
      if (payload?.mcp) mcpInfo = payload.mcp;
      if (payload?.setup) setupRunning = Boolean(payload.setup.running);
      renderRuntimeBanner();
    });
    window.orca.plugin.on('setup.log', payload => {
      if (payload?.line) appendSetupLog(payload.line);
    });
    window.orca.plugin.on('setup.state', payload => {
      setupRunning = Boolean(payload?.running);
      if (payload?.error) toast(`런타임 설치 실패: ${payload.error}`);
      else if (payload?.ok) toast('로컬 CUDA 런타임 설치가 완료되었습니다!');
      renderRuntimeBanner();
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void silentSyncJobs({ force: true });
    }
  });
  window.addEventListener('focus', () => {
    void silentSyncJobs({ force: false });
  });

  try {
    const state = await workerRequest('studio.state', undefined, { timeoutMs: 60000 });
    lastSyncAt = Date.now();
    applyStudioState(state);
  } catch (err) {
    toast(`워커 연결 오류: ${err.message}`);
  }

  setInterval(updateRunningTimers, 1000);
  setInterval(() => {
    void sendPanelHeartbeat();
  }, 4000);
}

boot();
