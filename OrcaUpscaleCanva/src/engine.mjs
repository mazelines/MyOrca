import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fsSync, { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  CHUNK_RAW_BYTES,
  MAX_BYTES,
  MAX_JOBS,
  MIN_FREE_DISK_BYTES,
  MODEL_NAMES,
  TILES,
  VALID_MODELS,
  hostError,
  idValid,
  isProcessAlive,
  nowIso,
  safeName,
} from './constants.mjs';
import { GpuFileLock } from './gpu-lock.mjs';
import { runProcess } from './runtime.mjs';

async function atomicJSON(file, data) {
  const temp = `${file}.${randomUUID()}.tmp`;
  await fs.writeFile(temp, JSON.stringify(data, null, 2), { flag: 'wx' });
  await fs.rename(temp, file);
}

function isSupportedExt(filename) {
  return /\.(png|jpe?g|webp)$/i.test(filename);
}

function defaultResultFilename(originalName, model) {
  const stem = path.parse(safeName(originalName)).name;
  return `${stem}__${model}__2x.png`;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export class UpscaleEngine extends EventEmitter {
  constructor(options) {
    super();
    this.pluginRoot = options.pluginRoot;
    this.getRuntime = options.getRuntime;
    this.dataRoot = options.dataRoot;
    this.processRunner = options.processRunner || runProcess;
    this.checkDiskSpace = options.checkDiskSpace ?? true;
    this.ownerId = options.ownerId || `proc-${process.pid}-${randomUUID().slice(0, 8)}`;

    this._setDirs(this.dataRoot);

    this.jobs = new Map();
    this.localQueue = [];
    this.uploads = new Map();
    this.waiters = new Map();
    this.activeLocalJobId = null;
    this.accepting = true;
    this.initialized = false;
    this._watchers = [];
    this._syncDebounce = null;
    this._pollTimer = null;
  }

  _setDirs(root) {
    this.dataRoot = root;
    this.inputRoot = path.join(this.dataRoot, 'input');
    this.outputRoot = path.join(this.dataRoot, 'output');
    this.jobsRoot = path.join(this.dataRoot, 'jobs');
    this.uploadsRoot = path.join(this.dataRoot, 'uploads');
    this.logsRoot = path.join(this.dataRoot, 'logs');
    this.queueRoot = path.join(this.dataRoot, 'queue');
    this.eventsRoot = path.join(this.dataRoot, 'events');
    this.revFile = path.join(this.eventsRoot, 'state.rev');
    this.gpuLock = new GpuFileLock(path.join(this.queueRoot, 'gpu.lock'));
  }

  async _ensureDirs() {
    for (const dir of [
      this.dataRoot,
      this.inputRoot,
      this.outputRoot,
      this.jobsRoot,
      this.uploadsRoot,
      this.logsRoot,
      this.queueRoot,
      this.eventsRoot,
    ]) {
      await fs.mkdir(dir, { recursive: true });
    }
  }

  async _touchRev() {
    try {
      const temp = `${this.revFile}.${randomUUID()}.tmp`;
      await fs.writeFile(temp, `${Date.now()}:${this.ownerId}`, 'utf8');
      await fs.rename(temp, this.revFile);
    } catch {
      // Best-effort revision bump for cross-process watchers
    }
  }

  async init() {
    await this._ensureDirs();
    this.jobs.clear();
    this.localQueue.length = 0;
    await this.syncFromDisk({ recoverOrphans: true, emitEvents: false });

    // Only clean stale temp upload dirs when no uploads are active in this process
    try {
      const stale = await fs.readdir(this.uploadsRoot);
      const cutoff = Date.now() - 10 * 60 * 1000;
      for (const name of stale) {
        const full = path.join(this.uploadsRoot, name);
        const stat = await fs.stat(full).catch(() => null);
        if (stat && stat.mtimeMs < cutoff) {
          await fs.rm(full, { recursive: true, force: true }).catch(() => {});
        }
      }
    } catch { /* ignore */ }
    this.initialized = true;
  }

  async syncFromDisk({ recoverOrphans = true, emitEvents = true } = {}) {
    await this._ensureDirs();
    const entries = await fs.readdir(this.jobsRoot);
    const seenIds = new Set();
    let changed = false;
    const newlyFinished = [];

    for (const name of entries) {
      if (!name.endsWith('.json')) continue;
      const fullPath = path.join(this.jobsRoot, name);
      let job;
      try {
        job = JSON.parse(await fs.readFile(fullPath, 'utf8'));
      } catch {
        continue;
      }
      if (!idValid(job.id)) continue;
      seenIds.add(job.id);

      // Recover jobs whose owning process died without finishing
      if (recoverOrphans && ['queued', 'running', 'uploading'].includes(job.status)) {
        const ownerAlive = job.ownerPid ? isProcessAlive(job.ownerPid) : false;
        const ownedBySelf = job.ownerId === this.ownerId;
        if (!ownerAlive && !ownedBySelf) {
          job.status = 'interrupted';
          job.error = '작업을 처리하던 프로세스가 종료되었습니다. 원본을 다시 등록해 주세요.';
          job.finishedAt = nowIso();
          await this._persist(job, false).catch(() => {});
        }
      }

      const prev = this.jobs.get(job.id);
      // Never overwrite an in-flight job owned by this process with an older on-disk snapshot
      if (prev && prev.ownerId === this.ownerId && (this.activeLocalJobId === job.id || this.localQueue.includes(job.id))) {
        continue;
      }
      const prevSig = prev ? JSON.stringify(prev) : null;
      const nextSig = JSON.stringify(job);
      if (prevSig !== nextSig) {
        this.jobs.set(job.id, job);
        changed = true;
        if (['completed', 'failed', 'interrupted'].includes(job.status)) {
          this._settleWaiters(job);
          const wasTerminal = prev && ['completed', 'failed', 'interrupted'].includes(prev.status);
          if (emitEvents && !wasTerminal) {
            newlyFinished.push(job);
          }
        }
      }
    }

    for (const existingId of [...this.jobs.keys()]) {
      if (!seenIds.has(existingId)) {
        if (this.activeLocalJobId === existingId || this.localQueue.includes(existingId)) continue;
        this.jobs.delete(existingId);
        changed = true;
      }
    }

    if (emitEvents) {
      for (const job of newlyFinished) {
        this.emit('externalJobFinished', { job: this.publicJob(job), rawJob: job });
      }
      if (changed) {
        this.emit('changed', { reason: 'sync' });
      }
    }
    return changed;
  }

  startWatching() {
    this.stopWatching();
    const triggerSync = () => {
      if (this._syncDebounce) clearTimeout(this._syncDebounce);
      this._syncDebounce = setTimeout(() => {
        this._syncDebounce = null;
        this.syncFromDisk({ recoverOrphans: true, emitEvents: true }).catch(() => {});
      }, 80);
    };

    for (const dir of [this.eventsRoot, this.jobsRoot]) {
      try {
        const watcher = fsSync.watch(dir, { persistent: false }, () => triggerSync());
        watcher.on('error', () => {});
        this._watchers.push(watcher);
      } catch {
        // Fallback polling timer still keeps sync alive
      }
    }

    // Light safety-net poll (3s) in case an OS drops an fs.watch event
    this._pollTimer = setInterval(() => {
      this.syncFromDisk({ recoverOrphans: true, emitEvents: true }).catch(() => {});
    }, 3000);
    this._pollTimer.unref?.();
  }

  stopWatching() {
    if (this._syncDebounce) {
      clearTimeout(this._syncDebounce);
      this._syncDebounce = null;
    }
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
    for (const w of this._watchers) {
      try { w.close(); } catch { /* ignore */ }
    }
    this._watchers = [];
  }

  async reconfigureDataRoot(newDataRoot) {
    if (path.resolve(newDataRoot) === path.resolve(this.dataRoot)) return;
    if (this.activeLocalJobId || this.localQueue.length || this.uploads.size) {
      throw hostError('conflict', '진행 중이거나 대기 중인 작업이 있어 데이터 폴더를 변경할 수 없습니다.');
    }
    const wasWatching = this._watchers.length > 0 || Boolean(this._pollTimer);
    this.stopWatching();
    this._setDirs(newDataRoot);
    await this.init();
    if (wasWatching) this.startWatching();
    this.emit('changed', { reason: 'reconfigured' });
  }

  async _persist(job, bumpRev = true) {
    await atomicJSON(path.join(this.jobsRoot, `${job.id}.json`), job);
    if (bumpRev) await this._touchRev();
  }

  async markReplyDelivered(jobId) {
    const job = this.jobs.get(jobId);
    if (!job || job.replyDelivered) return false;
    job.replyDelivered = true;
    await this._persist(job, false);
    return true;
  }

  async _assertQueueCapacity() {
    if (!this.accepting) {
      throw hostError('unavailable', '업스케일러가 종료 중입니다.');
    }
    await this.syncFromDisk({ recoverOrphans: true, emitEvents: false });
    let inFlight = this.uploads.size;
    for (const job of this.jobs.values()) {
      if (job.status === 'queued' || job.status === 'running') inFlight++;
    }
    if (inFlight >= MAX_JOBS) {
      throw hostError('rate_limited', '대기열이 가득 찼습니다. 작업 완료 후 등록해 주세요.');
    }
  }

  async _assertDiskSpace() {
    if (!this.checkDiskSpace || typeof fs.statfs !== 'function') return;
    const storage = await fs.statfs(this.outputRoot);
    if (Number(storage.bavail) * Number(storage.bsize) < MIN_FREE_DISK_BYTES) {
      throw hostError('action_failed', 'PC의 저장 공간이 부족합니다. 5GB 이상 확보해 주세요.');
    }
  }

  _validateParams(model, tile) {
    const resolvedModel = model || MODEL_NAMES[0];
    const resolvedTile = Number(tile ?? 256);
    if (!VALID_MODELS.includes(resolvedModel)) {
      throw hostError('invalid_params', `지원하지 않는 모델입니다: ${resolvedModel}`);
    }
    if (!TILES.includes(resolvedTile)) {
      throw hostError('invalid_params', `타일 크기는 ${TILES.join(', ')} 중 하나여야 합니다.`);
    }
    return { model: resolvedModel, tile: resolvedTile };
  }

  _requireReadyRuntime() {
    const runtime = this.getRuntime();
    if (!runtime?.ready) {
      throw hostError(
        'unavailable',
        runtime?.error || '로컬 CUDA AI 런타임이 준비되지 않았습니다. 먼저 런타임 설치를 완료해 주세요.'
      );
    }
    return runtime;
  }

  _globalQueuedIds() {
    return [...this.jobs.values()]
      .filter(j => j.status === 'queued')
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
      .map(j => j.id);
  }

  publicJob(job) {
    const queuedIds = job.status === 'queued' ? this._globalQueuedIds() : null;
    return {
      id: job.id,
      originalName: job.originalName,
      sourcePath: job.externalInputPath || null,
      model: job.model,
      tile: job.tile,
      status: job.status,
      createdAt: job.createdAt,
      startedAt: job.startedAt || null,
      finishedAt: job.finishedAt || null,
      image: job.image,
      error: job.error || null,
      caller: job.caller || { kind: 'panel', label: '패널' },
      queuePosition: queuedIds ? Math.max(1, queuedIds.indexOf(job.id) + 1) : null,
      results: (job.results || []).map((r, index) => ({
        index,
        model: r.model,
        outputPath: r.delivered_output || r.output,
        storedOutputPath: r.output,
        downloadName: defaultResultFilename(job.originalName, r.model),
        inputSize: r.input_size,
        nativeSize: r.native_ai_size,
        outputSize: r.output_size,
        gpu: r.gpu,
        elapsedSeconds: r.elapsed_seconds,
        cudaForwards: r.cuda_forward_calls,
        iccPreserved: r.icc_preserved,
        alpha: r.alpha,
        tileUsed: r.tile_used,
        oomRetries: r.oom_retries,
      })),
    };
  }

  listJobs(limit = 100, statusFilter = null) {
    let items = [...this.jobs.values()];
    if (statusFilter) {
      items = items.filter(j => j.status === statusFilter);
    }
    return items
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, Math.max(1, Math.min(200, Number(limit) || 100)))
      .map(j => this.publicJob(j));
  }

  getJob(jobId) {
    if (!idValid(jobId)) return null;
    const job = this.jobs.get(jobId);
    return job ? this.publicJob(job) : null;
  }

  getQueueSummary() {
    let active = null;
    let busy = 0;
    let waiting = 0;
    let completed = 0;
    for (const j of this.jobs.values()) {
      if (j.status === 'running') {
        busy++;
        if (!active) active = j.id;
      } else if (j.status === 'queued') {
        waiting++;
      } else if (j.status === 'completed') {
        completed++;
      }
    }
    return { active, busy, waiting, total: this.jobs.size, completed, maxQueued: MAX_JOBS };
  }

  async _validateImageFile(sourcePath, previewPath, runtime) {
    const script = path.join(this.pluginRoot, 'scripts', 'image_check.py');
    const res = await this.processRunner(
      runtime.pythonPath,
      ['-X', 'utf8', script, sourcePath, previewPath],
      { cwd: runtime.runtimeRoot, timeoutMs: 30000 }
    );
    let parsed;
    try {
      parsed = JSON.parse(res.stdout.trim());
    } catch {
      throw hostError('invalid_params', '이미지 파일을 읽을 수 없습니다.');
    }
    if (res.code !== 0) {
      throw hostError('invalid_params', parsed.error || '지원하지 않는 이미지입니다.');
    }
    return parsed;
  }

  async beginUpload({ name, model, tile, totalBytes }) {
    this._requireReadyRuntime();
    await this._assertQueueCapacity();
    await this._assertDiskSpace();
    const { model: validModel, tile: validTile } = this._validateParams(model, tile);
    const originalName = safeName(name);
    if (!isSupportedExt(originalName)) {
      throw hostError('invalid_params', 'PNG, JPEG, WebP를 선택해 주세요.');
    }
    const size = Number(totalBytes);
    if (!Number.isFinite(size) || size <= 0) {
      throw hostError('invalid_params', '빈 파일은 등록할 수 없습니다.');
    }
    if (size > MAX_BYTES) {
      throw hostError('too_large', '파일 크기 제한(32MB)을 초과했습니다.');
    }
    const uploadId = randomUUID();
    const tempDir = path.join(this.uploadsRoot, uploadId);
    await fs.mkdir(tempDir, { recursive: true });
    const tempFile = path.join(tempDir, `source-${originalName}`);
    await fs.writeFile(tempFile, Buffer.alloc(0));
    this.uploads.set(uploadId, {
      uploadId,
      originalName,
      model: validModel,
      tile: validTile,
      totalBytes: size,
      receivedBytes: 0,
      tempDir,
      tempFile,
    });
    return { uploadId };
  }

  async appendUploadChunk({ uploadId, dataBase64 }) {
    const session = this.uploads.get(uploadId);
    if (!session) throw hostError('invalid_params', '유효하지 않은 업로드 세션입니다.');
    if (typeof dataBase64 !== 'string' || !dataBase64.length) {
      throw hostError('invalid_params', '업로드 데이터가 비어 있습니다.');
    }
    const buf = Buffer.from(dataBase64, 'base64');
    if (session.receivedBytes + buf.length > MAX_BYTES) {
      await this.abortUpload({ uploadId });
      throw hostError('too_large', '파일 크기 제한(32MB)을 초과했습니다.');
    }
    await fs.appendFile(session.tempFile, buf);
    session.receivedBytes += buf.length;
    return { receivedBytes: session.receivedBytes, totalBytes: session.totalBytes };
  }

  async abortUpload({ uploadId }) {
    const session = this.uploads.get(uploadId);
    if (!session) return { ok: true };
    this.uploads.delete(uploadId);
    await fs.rm(session.tempDir, { recursive: true, force: true }).catch(() => {});
    return { ok: true };
  }

  async commitUpload({ uploadId }) {
    const session = this.uploads.get(uploadId);
    if (!session) throw hostError('invalid_params', '유효하지 않은 업로드 세션입니다.');
    const runtime = this._requireReadyRuntime();
    if (session.receivedBytes <= 0) {
      await this.abortUpload({ uploadId });
      throw hostError('invalid_params', '빈 파일은 등록할 수 없습니다.');
    }
    const id = randomUUID();
    const jobDir = path.join(this.inputRoot, id);
    await fs.mkdir(jobDir, { recursive: true });
    const source = path.join(jobDir, `source-${session.originalName}`);
    const preview = path.join(jobDir, 'preview.png');
    try {
      await fs.rename(session.tempFile, source);
      this.uploads.delete(uploadId);
      await fs.rm(session.tempDir, { recursive: true, force: true }).catch(() => {});
      const image = await this._validateImageFile(source, preview, runtime);
      const job = {
        id,
        ownerId: this.ownerId,
        ownerPid: process.pid,
        source,
        externalInputPath: null,
        requestedOutputPath: null,
        overwriteOutput: false,
        originalName: session.originalName,
        model: session.model,
        tile: session.tile,
        image,
        createdAt: nowIso(),
        status: 'queued',
        caller: { kind: 'panel', label: '패널' },
        replyTerminalId: null,
        replyDelivered: false,
        results: [],
      };
      await this._persist(job);
      this.jobs.set(id, job);
      this.localQueue.push(id);
      this.emit('changed', { reason: 'enqueued', jobId: id });
      setImmediate(() => this._pump());
      return this.publicJob(job);
    } catch (err) {
      this.uploads.delete(uploadId);
      await fs.rm(session.tempDir, { recursive: true, force: true }).catch(() => {});
      await fs.rm(jobDir, { recursive: true, force: true }).catch(() => {});
      throw err;
    }
  }

  async enqueueFilePath({
    inputPath,
    outputPath = null,
    model,
    tile,
    overwrite = false,
    caller = { kind: 'mcp', label: '세션/봇 MCP' },
    replyTerminalId = null,
  }) {
    const runtime = this._requireReadyRuntime();
    await this._assertQueueCapacity();
    await this._assertDiskSpace();
    const { model: validModel, tile: validTile } = this._validateParams(model, tile);

    if (!inputPath || typeof inputPath !== 'string') {
      throw hostError('invalid_params', '입력 이미지 파일 경로(inputPath)를 지정해 주세요.');
    }
    const resolvedInput = path.resolve(inputPath);
    let stat;
    try {
      stat = await fs.stat(resolvedInput);
    } catch {
      throw hostError('invalid_params', `입력 파일을 찾을 수 없습니다: ${resolvedInput}`);
    }
    if (!stat.isFile()) {
      throw hostError('invalid_params', `파일이 아닙니다: ${resolvedInput}`);
    }
    if (stat.size <= 0) {
      throw hostError('invalid_params', '빈 파일은 등록할 수 없습니다.');
    }
    if (stat.size > MAX_BYTES) {
      throw hostError('too_large', '파일 크기 제한(32MB)을 초과했습니다.');
    }
    const originalName = safeName(path.basename(resolvedInput));
    if (!isSupportedExt(originalName)) {
      throw hostError('invalid_params', 'PNG, JPEG, WebP 이미지만 지원합니다.');
    }

    const id = randomUUID();
    const jobDir = path.join(this.inputRoot, id);
    await fs.mkdir(jobDir, { recursive: true });
    const source = path.join(jobDir, `source-${originalName}`);
    const preview = path.join(jobDir, 'preview.png');
    try {
      await fs.copyFile(resolvedInput, source);
      const image = await this._validateImageFile(source, preview, runtime);
      const job = {
        id,
        ownerId: this.ownerId,
        ownerPid: process.pid,
        source,
        externalInputPath: resolvedInput,
        requestedOutputPath: outputPath ? path.resolve(String(outputPath)) : null,
        overwriteOutput: Boolean(overwrite),
        originalName,
        model: validModel,
        tile: validTile,
        image,
        createdAt: nowIso(),
        status: 'queued',
        caller,
        replyTerminalId: replyTerminalId ? String(replyTerminalId) : null,
        replyDelivered: false,
        results: [],
      };
      await this._persist(job);
      this.jobs.set(id, job);
      this.localQueue.push(id);
      this.emit('changed', { reason: 'enqueued', jobId: id });
      setImmediate(() => this._pump());
      return this.publicJob(job);
    } catch (err) {
      await fs.rm(jobDir, { recursive: true, force: true }).catch(() => {});
      throw err;
    }
  }

  async waitForJob(jobId, signal) {
    let existing = this.jobs.get(jobId);
    if (!existing || existing.ownerId !== this.ownerId) {
      await this.syncFromDisk({ recoverOrphans: true, emitEvents: false });
      existing = this.jobs.get(jobId);
    }
    if (!existing) {
      throw hostError('invalid_params', `작업을 찾을 수 없습니다: ${jobId}`);
    }
    if (['completed', 'failed', 'interrupted'].includes(existing.status)) {
      return this.publicJob(existing);
    }

    // If owned by another process (cross-process wait), poll disk until terminal
    if (existing.ownerId !== this.ownerId) {
      while (true) {
        if (signal?.aborted) throw hostError('cancelled', '작업 대기가 취소되었습니다.');
        await sleep(200);
        await this.syncFromDisk({ recoverOrphans: true, emitEvents: false });
        const latest = this.jobs.get(jobId);
        if (!latest) throw hostError('invalid_params', `작업이 삭제되었습니다: ${jobId}`);
        if (['completed', 'failed', 'interrupted'].includes(latest.status)) {
          return this.publicJob(latest);
        }
      }
    }

    return new Promise((resolve, reject) => {
      const list = this.waiters.get(jobId) || [];
      const entry = { resolve, reject };
      list.push(entry);
      this.waiters.set(jobId, list);
      if (signal) {
        if (signal.aborted) {
          this._removeWaiter(jobId, entry);
          reject(hostError('cancelled', '작업 대기가 취소되었습니다.'));
          return;
        }
        signal.addEventListener(
          'abort',
          () => {
            this._removeWaiter(jobId, entry);
            reject(hostError('cancelled', '작업 대기가 취소되었습니다.'));
          },
          { once: true }
        );
      }
    });
  }

  _removeWaiter(jobId, entry) {
    const list = this.waiters.get(jobId);
    if (!list) return;
    const next = list.filter(x => x !== entry);
    if (next.length) this.waiters.set(jobId, next);
    else this.waiters.delete(jobId);
  }

  _settleWaiters(job) {
    const list = this.waiters.get(job.id);
    if (!list?.length) return;
    this.waiters.delete(job.id);
    const pub = this.publicJob(job);
    for (const waiter of list) waiter.resolve(pub);
  }

  async _deliverRequestedOutputs(job) {
    if (!job.requestedOutputPath) return;
    const dest = job.requestedOutputPath;
    const isPngFile = /\.png$/i.test(dest);
    const singleResult = job.results.length === 1;

    for (const result of job.results) {
      let targetFile;
      if (isPngFile && singleResult) {
        targetFile = dest;
      } else {
        const dir = isPngFile ? path.dirname(dest) : dest;
        targetFile = path.join(dir, defaultResultFilename(job.originalName, result.model));
      }
      await fs.mkdir(path.dirname(targetFile), { recursive: true });
      if (!job.overwriteOutput) {
        try {
          await fs.access(targetFile);
          const parsed = path.parse(targetFile);
          targetFile = path.join(parsed.dir, `${parsed.name}-${Date.now()}${parsed.ext}`);
        } catch {
          // Safe to write
        }
      }
      await fs.copyFile(result.output, targetFile);
      result.delivered_output = targetFile;
    }
  }

  async _pump() {
    if (this.activeLocalJobId || !this.localQueue.length || !this.accepting) return;
    const jobId = this.localQueue.shift();
    const job = this.jobs.get(jobId);
    if (!job) {
      setImmediate(() => this._pump());
      return;
    }
    this.activeLocalJobId = jobId;
    let lock = null;
    try {
      // Cross-process single-GPU lock ensures UI worker & all stdio MCP processes never collide on VRAM
      lock = await this.gpuLock.acquire({ jobId: job.id, ownerId: this.ownerId });
      const runtime = this._requireReadyRuntime();
      job.status = 'running';
      job.startedAt = nowIso();
      await this._persist(job);
      this.emit('changed', { reason: 'started', jobId });

      const expectedOutDir = path.join(this.outputRoot, job.id);
      await fs.mkdir(expectedOutDir, { recursive: true });
      const script = path.join(this.pluginRoot, 'scripts', 'upscale.py');
      const args = [
        '-X', 'utf8',
        script,
        '--input', job.source,
        '--output', expectedOutDir,
        '--models-dir', runtime.modelsDir,
        '--logs-dir', this.logsRoot,
        '--model', job.model,
        '--tile', String(job.tile),
      ];
      const run = await this.processRunner(runtime.pythonPath, args, {
        cwd: runtime.runtimeRoot,
        timeoutMs: 60 * 60 * 1000,
        onLine: line => {
          try {
            const r = JSON.parse(line);
            if (r.status === 'success' && r.device === 'cuda:0' && r.cuda_forward_calls > 0) {
              job.results.push(r);
            }
          } catch {
            // Ignore non-JSON diagnostic lines
          }
        },
      });
      await fs.writeFile(path.join(this.jobsRoot, `${job.id}.log`), `${run.stdout}\n${run.stderr}`);
      const expectedCount = job.model === 'both' ? 2 : 1;
      if (run.code !== 0 || job.results.length !== expectedCount) {
        throw new Error(
          /out of memory|CUDA OOM/i.test(run.stderr)
            ? 'GPU 메모리가 부족합니다. 타일을 줄이거나 다른 GPU 작업이 끝난 뒤 다시 시도해 주세요.'
            : run.stderr.trim().split(/\r?\n/).slice(-2).join(' ') ||
              '업스케일을 완료하지 못했습니다. 작업 로그를 확인해 주세요.'
        );
      }
      for (const result of job.results) {
        if (path.dirname(path.resolve(result.output)) !== path.resolve(expectedOutDir)) {
          throw new Error('Invalid output path.');
        }
        if (result.output_size[0] !== job.image.size[0] * 2 || result.output_size[1] !== job.image.size[1] * 2) {
          throw new Error('출력 해상도 검증에 실패했습니다.');
        }
      }
      await this._deliverRequestedOutputs(job);
      job.status = 'completed';
    } catch (err) {
      job.status = 'failed';
      job.error = err instanceof Error ? err.message : String(err);
    } finally {
      job.finishedAt = nowIso();
      try {
        await this._persist(job);
      } catch { /* ignore */ }
      if (lock) await lock.release().catch(() => {});
      this.activeLocalJobId = null;
      this._settleWaiters(job);
      this.emit('jobFinished', { job: this.publicJob(job), rawJob: job });
      this.emit('changed', { reason: job.status, jobId });
      setImmediate(() => this._pump());
    }
  }

  async deleteJob(jobId) {
    if (!idValid(jobId)) throw hostError('invalid_params', '유효하지 않은 작업 ID입니다.');
    await this.syncFromDisk({ recoverOrphans: true, emitEvents: false });
    const job = this.jobs.get(jobId);
    if (!job) throw hostError('invalid_params', '작업을 찾을 수 없습니다.');
    if (this.activeLocalJobId === job.id || !['completed', 'failed', 'interrupted'].includes(job.status)) {
      throw hostError('conflict', '대기 또는 처리 중인 작업은 완료된 뒤 삭제할 수 있습니다.');
    }
    await fs.rm(path.join(this.jobsRoot, `${job.id}.json`), { force: true });
    this.jobs.delete(job.id);
    await this._touchRev();
    this.emit('changed', { reason: 'deleted', jobId });
    return { ok: true };
  }

  async clearCompletedJobs() {
    await this.syncFromDisk({ recoverOrphans: true, emitEvents: false });
    let removed = 0;
    for (const job of [...this.jobs.values()]) {
      if (this.activeLocalJobId === job.id) continue;
      if (['completed', 'failed', 'interrupted'].includes(job.status)) {
        await fs.rm(path.join(this.jobsRoot, `${job.id}.json`), { force: true });
        this.jobs.delete(job.id);
        removed++;
      }
    }
    if (removed > 0) {
      await this._touchRev();
      this.emit('changed', { reason: 'cleared' });
    }
    return { ok: true, removed };
  }

  _resolveImageAsset(jobId, kind, resultIndex = 0) {
    if (!idValid(jobId)) throw hostError('invalid_params', '유효하지 않은 작업 ID입니다.');
    const job = this.jobs.get(jobId);
    if (!job) throw hostError('invalid_params', '작업을 찾을 수 없습니다.');
    if (kind === 'preview') {
      return {
        filePath: path.join(this.inputRoot, job.id, 'preview.png'),
        mimeType: 'image/png',
        downloadName: `${path.parse(job.originalName).name}-preview.png`,
      };
    }
    if (kind === 'original') {
      if (path.dirname(path.resolve(job.source)) !== path.resolve(this.inputRoot, job.id)) {
        throw hostError('not_permitted', '잘못된 원본 경로입니다.');
      }
      const mimeType = { PNG: 'image/png', JPEG: 'image/jpeg', WEBP: 'image/webp' }[job.image?.format];
      if (!mimeType) throw hostError('invalid_params', '지원하지 않는 이미지 형식입니다.');
      return {
        filePath: job.source,
        mimeType,
        downloadName: job.originalName,
      };
    }
    if (kind === 'result') {
      const idx = Number(resultIndex ?? 0);
      const result = job.results[idx];
      if (!result || job.status !== 'completed') {
        throw hostError('invalid_params', '아직 결과가 없습니다.');
      }
      if (path.dirname(path.resolve(result.output)) !== path.resolve(this.outputRoot, job.id)) {
        throw hostError('not_permitted', '잘못된 결과 경로입니다.');
      }
      return {
        filePath: result.output,
        mimeType: 'image/png',
        downloadName: defaultResultFilename(job.originalName, result.model),
      };
    }
    throw hostError('invalid_params', `알 수 없는 이미지 종류: ${kind}`);
  }

  async getImageInfo({ jobId, kind, resultIndex = 0 }) {
    if (!this.jobs.has(jobId)) await this.syncFromDisk({ recoverOrphans: false, emitEvents: false });
    const asset = this._resolveImageAsset(jobId, kind, resultIndex);
    const stat = await fs.stat(asset.filePath);
    return {
      size: stat.size,
      mimeType: asset.mimeType,
      downloadName: asset.downloadName,
      chunkSize: CHUNK_RAW_BYTES,
    };
  }

  async readImageChunk({ jobId, kind, resultIndex = 0, offset = 0, length = CHUNK_RAW_BYTES }) {
    if (!this.jobs.has(jobId)) await this.syncFromDisk({ recoverOrphans: false, emitEvents: false });
    const asset = this._resolveImageAsset(jobId, kind, resultIndex);
    const start = Math.max(0, Number(offset) || 0);
    const len = Math.max(1, Math.min(CHUNK_RAW_BYTES, Number(length) || CHUNK_RAW_BYTES));
    const handle = await fs.open(asset.filePath, 'r');
    try {
      const stat = await handle.stat();
      if (start >= stat.size) {
        return { dataBase64: '', offset: start, bytesRead: 0, totalSize: stat.size, done: true, mimeType: asset.mimeType };
      }
      const toRead = Math.min(len, stat.size - start);
      const buf = Buffer.alloc(toRead);
      const { bytesRead } = await handle.read(buf, 0, toRead, start);
      return {
        dataBase64: buf.subarray(0, bytesRead).toString('base64'),
        offset: start,
        bytesRead,
        totalSize: stat.size,
        done: start + bytesRead >= stat.size,
        mimeType: asset.mimeType,
      };
    } finally {
      await handle.close();
    }
  }

  async shutdown() {
    this.accepting = false;
    this.stopWatching();
    for (const [jobId, list] of this.waiters.entries()) {
      for (const w of list) w.reject(hostError('unavailable', '업스케일러 프로세스가 종료되었습니다.'));
      this.waiters.delete(jobId);
    }
  }
}
