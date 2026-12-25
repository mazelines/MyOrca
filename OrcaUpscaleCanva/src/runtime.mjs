import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  REQUIRED_MODEL_FILES,
  defaultBaseDir,
  defaultDataDir,
  formatShortGpu,
} from './constants.mjs';

export function pythonExecutableIn(runtimeRoot) {
  if (process.platform === 'win32') {
    return path.join(runtimeRoot, '.venv', 'Scripts', 'python.exe');
  }
  return path.join(runtimeRoot, '.venv', 'bin', 'python');
}

export function hasRuntimeFiles(dir) {
  if (!dir) return false;
  const py = pythonExecutableIn(dir);
  if (!fs.existsSync(py)) return false;
  return REQUIRED_MODEL_FILES.every(file => fs.existsSync(path.join(dir, 'models', file)));
}

export function candidateRuntimeRoots(explicitRoot, pluginRoot) {
  const candidates = [];
  const add = (dir, source) => {
    if (!dir) return;
    const normalized = path.resolve(dir);
    if (!candidates.some(c => c.dir.toLowerCase() === normalized.toLowerCase())) {
      candidates.push({ dir: normalized, source });
    }
  };
  if (explicitRoot && String(explicitRoot).trim()) {
    add(String(explicitRoot).trim(), 'setting');
    return candidates;
  }
  if (process.env.ORCA_UPSCALE_RUNTIME_ROOT) {
    add(process.env.ORCA_UPSCALE_RUNTIME_ROOT, 'env');
  }
  add(defaultBaseDir(), 'managed');
  // Auto-detect common sibling or existing Upscaler / UpscaleCanva folders on this PC
  const pluginParent = path.dirname(pluginRoot);
  const repoParent = path.dirname(pluginParent);
  for (const base of [pluginParent, repoParent]) {
    add(path.join(base, 'Upscaler'), 'auto-detected');
    add(path.join(base, 'UpscaleCanva'), 'auto-detected');
  }
  const home = os.homedir();
  add(path.join(home, 'UpscaleCanva'), 'auto-detected');
  add(path.join(home, 'Upscaler'), 'auto-detected');
  if (process.platform === 'win32') {
    add('D:\\MazeLineGit\\Upscaler', 'auto-detected');
    add('C:\\UpscaleCanva', 'auto-detected');
  }
  return candidates;
}

export function resolveDataRoot(settings) {
  const configured = settings?.dataRoot ? String(settings.dataRoot).trim() : '';
  return configured ? path.resolve(configured) : defaultDataDir();
}

export function runProcess(executable, args, options = {}) {
  const { cwd, onLine, timeoutMs = 60 * 60 * 1000, env = {} } = options;
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd,
      windowsHide: true,
      shell: false,
      env: { ...process.env, PYTHONNOUSERSITE: '1', PYTHONUNBUFFERED: '1', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let pendingOut = '';
    let pendingErr = '';
    const timer = setTimeout(() => {
      try { options.onTimeout?.(); } catch { /* ignore */ }
      try { child.kill(); } catch { /* ignore */ }
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      stdout = (stdout + chunk).slice(-1024 * 1024);
      pendingOut += chunk;
      const lines = pendingOut.split(/\r?\n/);
      pendingOut = lines.pop() ?? '';
      for (const line of lines) onLine?.(line, 'stdout');
    });
    child.stderr.on('data', chunk => {
      stderr = (stderr + chunk).slice(-64 * 1024);
      pendingErr += chunk;
      const lines = pendingErr.split(/\r?\n/);
      pendingErr = lines.pop() ?? '';
      for (const line of lines) onLine?.(line, 'stderr');
    });
    child.once('error', err => {
      clearTimeout(timer);
      reject(err);
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (pendingOut) onLine?.(pendingOut, 'stdout');
      if (pendingErr) onLine?.(pendingErr, 'stderr');
      resolve({ code, signal, stdout, stderr });
    });
  });
}

export async function detectRuntime(settings, pluginRoot, options = {}) {
  const dataRoot = resolveDataRoot(settings);
  const explicitRoot = settings?.runtimeRoot ? String(settings.runtimeRoot).trim() : '';
  const candidates = candidateRuntimeRoots(explicitRoot, pluginRoot);
  const runner = options.processRunner || runProcess;

  let chosen = candidates.find(c => hasRuntimeFiles(c.dir));
  if (!chosen) {
    // Check if any candidate at least has python so we can report missing models accurately
    chosen = candidates.find(c => fs.existsSync(pythonExecutableIn(c.dir))) || candidates[0];
  }

  const runtimeRoot = chosen.dir;
  const pythonPath = pythonExecutableIn(runtimeRoot);
  const modelsDir = path.join(runtimeRoot, 'models');
  const missingModels = REQUIRED_MODEL_FILES.filter(f => !fs.existsSync(path.join(modelsDir, f)));

  if (!fs.existsSync(pythonPath)) {
    return {
      status: 'needs_setup',
      ready: false,
      source: chosen.source,
      runtimeRoot,
      dataRoot,
      pythonPath,
      modelsDir,
      gpu: null,
      gpuShort: 'NVIDIA CUDA',
      vramBytes: null,
      python: null,
      torch: null,
      cudaRuntime: null,
      missingModels,
      error: explicitRoot
        ? `지정한 런타임 경로(${runtimeRoot})에서 Python .venv를 찾지 못했습니다.`
        : '로컬 CUDA AI 런타임이 아직 설치되지 않았습니다. 아래 자동 설치 버튼으로 설치하거나 설정에서 기존 Upscaler 경로를 지정해 주세요.',
    };
  }

  const diagScript = path.join(pluginRoot, 'scripts', 'diagnostics.py');
  try {
    let timedOut = false;
    const res = await runner(pythonPath, ['-X', 'utf8', diagScript, '--models-dir', modelsDir], {
      cwd: runtimeRoot,
      timeoutMs: 120000,
      onTimeout: () => { timedOut = true; },
    });
    let parsed = null;
    const trimmed = res.stdout.trim();
    if (trimmed) {
      const lines = trimmed.split(/\r?\n/);
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          parsed = JSON.parse(lines[i]);
          break;
        } catch { /* continue */ }
      }
    }
    if (res.code === 0 && parsed?.ready) {
      return {
        status: 'ready',
        ready: true,
        source: chosen.source,
        runtimeRoot,
        dataRoot,
        pythonPath,
        modelsDir,
        gpu: parsed.gpu,
        gpuShort: formatShortGpu(parsed.gpu),
        vramBytes: parsed.vramBytes ?? null,
        python: parsed.python ?? null,
        torch: parsed.torch ?? null,
        cudaRuntime: parsed.cudaRuntime ?? null,
        missingModels: [],
        error: null,
      };
    }
    const needSetup = (parsed?.missingModels?.length ?? 0) > 0 || missingModels.length > 0;
    return {
      status: needSetup ? 'needs_setup' : 'error',
      ready: false,
      source: chosen.source,
      runtimeRoot,
      dataRoot,
      pythonPath,
      modelsDir,
      gpu: parsed?.gpu ?? null,
      gpuShort: formatShortGpu(parsed?.gpu),
      vramBytes: parsed?.vramBytes ?? null,
      python: parsed?.python ?? null,
      torch: parsed?.torch ?? null,
      cudaRuntime: parsed?.cudaRuntime ?? null,
      missingModels: parsed?.missingModels ?? missingModels,
      error:
        parsed?.error ||
        res.stderr.trim() ||
        (timedOut
          ? 'CUDA 런타임 점검이 제한 시간(120초)을 초과했습니다. 시스템 부하가 낮아진 뒤 다시 확인해 주세요.'
          : 'CUDA 런타임 점검에 실패했습니다.'),
    };
  } catch (err) {
    return {
      status: 'error',
      ready: false,
      source: chosen.source,
      runtimeRoot,
      dataRoot,
      pythonPath,
      modelsDir,
      gpu: null,
      gpuShort: 'NVIDIA CUDA',
      vramBytes: null,
      python: null,
      torch: null,
      cudaRuntime: null,
      missingModels,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function runRuntimeSetup({ runtimeRoot, pluginRoot, repair = false, onLog, processRunner }) {
  if (process.platform !== 'win32') {
    throw new Error('자동 런타임 설치는 현재 Windows x64 + NVIDIA CUDA 환경만 지원합니다.');
  }
  const targetRoot = path.resolve(runtimeRoot || defaultBaseDir());
  const scriptPath = path.join(pluginRoot, 'scripts', 'setup-runtime.ps1');
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-RuntimeRoot', targetRoot];
  if (repair) args.push('-Repair');
  const runner = processRunner || runProcess;
  const res = await runner('powershell.exe', args, {
    cwd: pluginRoot,
    timeoutMs: 60 * 60 * 1000,
    onLine: (line, stream) => onLog?.(line, stream),
  });
  if (res.code !== 0) {
    throw new Error(res.stderr.trim() || `런타임 설치가 실패했습니다 (exit ${res.code}).`);
  }
  return { ok: true, runtimeRoot: targetRoot };
}
