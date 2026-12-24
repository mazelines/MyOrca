import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isProcessAlive } from './constants.mjs';

const DEFAULT_STALE_MS = 60_000;
const DEFAULT_HEARTBEAT_MS = 5_000;
const DEFAULT_POLL_MS = 100;

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error('대기가 취소되었습니다.'), { code: 'cancelled' }));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error('대기가 취소되었습니다.'), { code: 'cancelled' }));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Cross-process exclusive file lock using atomic O_CREAT|O_EXCL ('wx'),
 * with heartbeat updates and automatic stale-lock recovery for dead PIDs.
 */
export class GpuFileLock {
  constructor(lockFilePath, options = {}) {
    this.lockFilePath = lockFilePath;
    this.staleMs = options.staleMs ?? DEFAULT_STALE_MS;
    this.heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
    this.pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  }

  async _readLockInfo() {
    try {
      const raw = await fs.readFile(this.lockFilePath, 'utf8');
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  async _isStale() {
    const info = await this._readLockInfo();
    if (!info) {
      try {
        const stat = await fs.stat(this.lockFilePath);
        return Date.now() - stat.mtimeMs > this.staleMs;
      } catch {
        return false;
      }
    }
    if (!isProcessAlive(info.pid)) return true;
    const lastBeat = Number(info.heartbeatAt || info.acquiredAt || 0);
    return Date.now() - lastBeat > this.staleMs;
  }

  async _tryReclaimStale() {
    if (!(await this._isStale())) return false;
    const staleTemp = `${this.lockFilePath}.stale-${randomUUID()}`;
    try {
      await fs.rename(this.lockFilePath, staleTemp);
      await fs.rm(staleTemp, { force: true });
      return true;
    } catch {
      return false;
    }
  }

  async tryAcquire({ jobId, ownerId } = {}) {
    await fs.mkdir(path.dirname(this.lockFilePath), { recursive: true });
    const token = randomUUID();
    const payload = JSON.stringify({
      token,
      pid: process.pid,
      ownerId: ownerId || `pid-${process.pid}`,
      jobId: jobId || null,
      acquiredAt: Date.now(),
      heartbeatAt: Date.now(),
    });

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const handle = await fs.open(this.lockFilePath, 'wx');
        try {
          await handle.writeFile(payload, 'utf8');
        } finally {
          await handle.close();
        }
        return this._makeHandle(token);
      } catch (err) {
        if (err?.code !== 'EEXIST') throw err;
        const reclaimed = await this._tryReclaimStale();
        if (!reclaimed) return null;
      }
    }
    return null;
  }

  async acquire({ jobId, ownerId, signal } = {}) {
    while (true) {
      if (signal?.aborted) {
        throw Object.assign(new Error('GPU 잠금 대기가 취소되었습니다.'), { code: 'cancelled' });
      }
      const handle = await this.tryAcquire({ jobId, ownerId });
      if (handle) return handle;
      await sleep(this.pollMs, signal);
    }
  }

  _makeHandle(token) {
    let released = false;
    const timer = setInterval(async () => {
      if (released) return;
      try {
        const current = await this._readLockInfo();
        if (current?.token !== token) return;
        const temp = `${this.lockFilePath}.${token}.tmp`;
        await fs.writeFile(temp, JSON.stringify({ ...current, heartbeatAt: Date.now() }), 'utf8');
        await fs.rename(temp, this.lockFilePath);
      } catch {
        // Ignore transient heartbeat errors
      }
    }, this.heartbeatMs);
    timer.unref?.();

    return {
      token,
      release: async () => {
        if (released) return;
        released = true;
        clearInterval(timer);
        try {
          const current = await this._readLockInfo();
          if (!current || current.token === token) {
            await fs.rm(this.lockFilePath, { force: true });
          }
        } catch {
          // Ignore if already removed
        }
      },
    };
  }
}

/**
 * Cross-process parallel GPU slot pool (N concurrent lock slots: slot-0.lock .. slot-(N-1).lock).
 * Bounds total concurrent CUDA jobs to maxConcurrency across processes without blocking parallelism.
 */
export class GpuSlotPool {
  constructor(slotsDir, options = {}) {
    this.slotsDir = slotsDir;
    this.maxConcurrency = Math.max(1, Math.min(4, Number(options.maxConcurrency) || 2));
    this.staleMs = options.staleMs ?? DEFAULT_STALE_MS;
    this.heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
    this.pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  }

  setMaxConcurrency(n) {
    this.maxConcurrency = Math.max(1, Math.min(4, Number(n) || 2));
  }

  async acquire({ jobId, ownerId, signal } = {}) {
    await fs.mkdir(this.slotsDir, { recursive: true });
    while (true) {
      if (signal?.aborted) {
        throw Object.assign(new Error('GPU 슬롯 대기가 취소되었습니다.'), { code: 'cancelled' });
      }
      for (let slot = 0; slot < this.maxConcurrency; slot++) {
        const lock = new GpuFileLock(path.join(this.slotsDir, `slot-${slot}.lock`), {
          staleMs: this.staleMs,
          heartbeatMs: this.heartbeatMs,
          pollMs: this.pollMs,
        });
        const handle = await lock.tryAcquire({ jobId, ownerId });
        if (handle) return { ...handle, slot };
      }
      await sleep(this.pollMs, signal);
    }
  }
}
