import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, mkdir, mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

export const VERSION = '0.1.0';
const archive = 'UnrealCodeGraph-' + VERSION + '-windows-x64.zip';
const url = 'https://github.com/Naotsun19B/UnrealCodeGraph/releases/download/v' + VERSION + '/' + archive;
const sha = '5f515be10f9272d3bd3a5682f445681d720a686abfc9709a2833bee0d421b97c';
const files = {
  'ucg-desktop.exe': 'ff6f319d650544987d8fdabd386581817155bddf14ceda60da4dfd2984b441c0',
  'ucg.exe': 'de0a78d6b7b60c6032b2a415b68da51d1f13522993539310541ea0a1a247123a'
};

export function locations(base) {
  const root = join(base, VERSION);
  return {
    base, root, archive: join(base, archive), db: join(base, 'workspace.db'),
    exe: join(root, 'bin', 'ucg-desktop.exe'), cli: join(root, 'bin', 'ucg.exe')
  };
}

async function hash(file) {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}

export async function verify(root) {
  try {
    await access(join(root, 'examples', 'Movement.cpp'));
    await access(join(root, 'lib', 'clang', '20', 'include', 'stddef.h'));
    for (const [name, expected] of Object.entries(files)) {
      if (await hash(join(root, 'bin', name)) !== expected) return false;
    }
    return true;
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
}

// Never extract unverified bytes. Keep prior versions and user databases out of staging.
export async function install(paths, progress, signal) {
  if (await verify(paths.root)) return;
  await mkdir(paths.base, { recursive: true });
  const temp = await mkdtemp(join(paths.base, 'setup-'));
  const stage = join(temp, 'unpacked');
  try {
    let zip = paths.archive;
    if (!(await stat(zip).catch(e => { if (e.code !== 'ENOENT') throw e; }))) {
      zip = join(temp, archive);
      progress('download', 0);
      const network = AbortSignal.any([signal, AbortSignal.timeout(240000)]);
      const res = await fetch(url, { signal: network });
      if (!res.ok || !res.body) throw Error('GitHub HTTP ' + res.status);
      let received = 0;
      await pipeline(res.body, async function* (input) {
        for await (const chunk of input) {
          received += chunk.length;
          if (received > 31947163) throw Error('Unexpected ZIP size');
          progress('download', received);
          yield chunk;
        }
      }, createWriteStream(zip, { flags: 'wx' }), { signal: network });
    }
    progress('verify', 0);
    if (await hash(zip) !== sha) throw Error('ZIP SHA-256 mismatch');
    signal.throwIfAborted();
    progress('extract', 0);
    await mkdir(stage);
    await promisify(execFile)(join(process.env.SystemRoot, 'System32', 'tar.exe'),
      ['-xf', zip, '-C', stage], { windowsHide: true, timeout: 90000, signal });
    if (!await verify(stage)) throw Error('UCG SHA-256 mismatch');
    signal.throwIfAborted();
    if (await verify(paths.root)) return;
    // Preserve an incomplete install for troubleshooting. Never replace the DB.
    try { await rename(paths.root, paths.root + '.old-' + Date.now()); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    await rename(stage, paths.root);
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

export class Runtime {
  constructor(base = process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'OrcaUnrealCodeGraph')) {
    this.supported = process.platform === 'win32' && process.arch === 'x64' && !!base;
    this.paths = base && locations(base);
    this.state = { phase: this.supported ? 'idle' : 'unsupported' };
  }

  async status() {
    if (this.state.phase === 'idle') {
      this.check ??= verify(this.paths.root);
      try {
        const ready = await this.check;
        if (this.state.phase === 'idle') this.state = { phase: ready ? 'ready' : 'missing' };
      } finally { this.check = null; }
    }
    return { ...this.state, version: VERSION, offline: this.paths?.archive ?? '', db: this.paths?.db ?? '' };
  }

  invalidate() {
    if (this.state.phase === 'ready') this.state = { phase: 'idle' };
  }

  async setup() {
    const { phase } = await this.status();
    if (!this.task && ['missing', 'failed'].includes(phase)) {
      this.abort = new AbortController();
      this.state = { phase: 'verify' };
      this.task = install(this.paths, (phase, bytes) => { this.state = { phase, bytes }; }, this.abort.signal)
        .then(() => { this.state = { phase: 'ready' }; })
        .catch(error => { this.state = { phase: 'failed', error: error.message }; })
        .finally(() => { this.task = null; });
    }
    return this.status();
  }

  stop() {
    this.abort?.abort();
    return this.task;
  }
}
