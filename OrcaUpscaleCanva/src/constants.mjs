import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLUGIN_VERSION = '0.7.1';
export const MODEL_NAMES = ['RealESRGAN_x2plus', 'RealESRGAN_x4plus_anime_6B'];
export const VALID_MODELS = [...MODEL_NAMES, 'both'];
export const TILES = [32, 64, 128, 256, 512];
export const MAX_BYTES = 32 * 1024 * 1024;
export const MAX_PIXELS = 16_000_000;
export const MAX_JOBS = 32;
export const MAX_BATCH = 8;
export const MIN_CONCURRENCY = 1;
export const MAX_CONCURRENCY = 8;
export const DEFAULT_CONCURRENCY = 2;
export const CHUNK_RAW_BYTES = 128 * 1024;
export const MIN_FREE_DISK_BYTES = 5 * 1024 ** 3;
export const REQUIRED_MODEL_FILES = MODEL_NAMES.map(name => `${name}.pth`);

export function clampConcurrency(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_CONCURRENCY;
  return Math.max(MIN_CONCURRENCY, Math.min(MAX_CONCURRENCY, Math.round(n)));
}

export const nowIso = () => new Date().toISOString();

export const idValid = value => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);

export function safeName(value) {
  const base = String(value || 'image.png').split(/[\\/]/).pop().normalize('NFC');
  return base.replace(/[^\p{L}\p{N}_. ()-]/gu, '_').slice(0, 100) || 'image.png';
}

export function hostError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

export function resolvePluginRoot() {
  const fromModule = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  if (fs.existsSync(path.join(fromModule, 'orca-plugin.json'))) return fromModule;
  const fromCwd = process.cwd();
  if (fs.existsSync(path.join(fromCwd, 'orca-plugin.json'))) return fromCwd;
  return fromModule;
}

export function defaultBaseDir() {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'OrcaUpscaleCanva');
  }
  return path.join(os.homedir(), '.local', 'share', 'orca-upscale-canva');
}

export function defaultDataDir() {
  return path.join(defaultBaseDir(), 'data');
}

export function pointerFilePath() {
  return path.join(defaultBaseDir(), 'plugin-pointer.json');
}

export function cliShimPath() {
  return path.join(defaultBaseDir(), process.platform === 'win32' ? 'upscale-canva.cmd' : 'upscale-canva');
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

export function formatShortGpu(gpu) {
  if (!gpu) return 'NVIDIA CUDA';
  return String(gpu).replace(/^NVIDIA GeForce\s+/i, '').trim() || String(gpu);
}
