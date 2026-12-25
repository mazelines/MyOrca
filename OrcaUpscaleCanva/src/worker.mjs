import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  MAX_BYTES,
  MAX_JOBS,
  MAX_PIXELS,
  MODEL_NAMES,
  PLUGIN_VERSION,
  TILES,
  VALID_MODELS,
  clampConcurrency,
  cliShimPath,
  hostError,
  pointerFilePath,
  resolvePluginRoot,
} from './constants.mjs';
import { UpscaleEngine } from './engine.mjs';
import { detectRuntime, resolveDataRoot, runRuntimeSetup } from './runtime.mjs';

let activeCleanup = null;

function isTestRun() {
  return process.env.ORCA_PLUGIN_TEST === '1';
}

async function writePluginPointer({ pluginRoot, settings }) {
  const file = pointerFilePath();
  const shimFile = cliShimPath();
  const cliEntry = path.join(pluginRoot, 'src', 'cli.mjs');
  await fs.mkdir(path.dirname(file), { recursive: true });
  const payload = {
    version: PLUGIN_VERSION,
    pluginRoot,
    mcpEntry: path.join(pluginRoot, 'src', 'mcp-stdio.mjs'),
    cliEntry,
    cliShim: shimFile,
    updatedAt: new Date().toISOString(),
    settings: {
      runtimeRoot: settings.runtimeRoot ?? '',
      dataRoot: settings.dataRoot ?? '',
      defaultModel: settings.defaultModel ?? MODEL_NAMES[0],
      defaultTile: Number(settings.defaultTile) || 256,
      maxConcurrency: clampConcurrency(settings.maxConcurrency),
      notifyOnComplete: settings.notifyOnComplete !== false,
    },
  };
  const temp = `${file}.${randomUUID()}.tmp`;
  await fs.writeFile(temp, JSON.stringify(payload, null, 2), { flag: 'wx' });
  await fs.rename(temp, file);

  const shimContent =
    process.platform === 'win32'
      ? `@echo off\r\nnode "${cliEntry}" %*\r\n`
      : `#!/bin/sh\nexec node "${cliEntry}" "$@"\n`;
  const shimTemp = `${shimFile}.${randomUUID()}.tmp`;
  await fs.writeFile(shimTemp, shimContent, { flag: 'wx' });
  if (process.platform !== 'win32') {
    await fs.chmod(shimTemp, 0o755).catch(() => {});
  }
  await fs.rename(shimTemp, shimFile);
  return file;
}

export default async function activate(orca) {
  const pluginRoot = resolvePluginRoot();
  const disposables = [];
  let cachedSettings = {};
  let runtimeState = null;
  let runtimeRefreshPromise = null;
  let deactivated = false;
  let setupInProgress = false;
  let setupLogs = [];
  let pointerPath = pointerFilePath();
  let pointerReady = false;
  let pointerError = null;
  const connectedViews = new Map();
  const VIEW_TTL_MS = 45_000;

  function getConnectedViewsSummary() {
    const cutoff = Date.now() - VIEW_TTL_MS;
    let editors = 0;
    let panels = 0;
    for (const [id, info] of connectedViews.entries()) {
      if (info.lastSeenAt < cutoff) {
        connectedViews.delete(id);
        continue;
      }
      if (info.surface === 'editor') editors++;
      else panels++;
    }
    return { total: editors + panels, editors, panels };
  }

  function touchView(context) {
    const panel = context?.panel;
    if (!panel?.id) return;
    const prev = connectedViews.get(panel.id);
    connectedViews.set(panel.id, {
      id: panel.id,
      surface: panel.surface || 'panel',
      contributionId: panel.contributionId || '',
      lastSeenAt: Date.now(),
    });
    if (!prev && !isTestRun()) {
      void engine.refreshWorkerHeartbeat();
    }
  }

  async function loadSettings() {
    try {
      cachedSettings = (await orca.settings.get()) || {};
    } catch {
      cachedSettings = {};
    }
    return cachedSettings;
  }

  async function syncPointer() {
    if (isTestRun()) return;
    try {
      pointerPath = await writePluginPointer({ pluginRoot, settings: cachedSettings });
      pointerReady = true;
      pointerError = null;
    } catch (err) {
      pointerReady = false;
      pointerError = err instanceof Error ? err.message : String(err);
      orca.log(`Failed to update MCP pointer file: ${pointerError}`);
    }
  }

  await loadSettings();
  await syncPointer();

  const engine = new UpscaleEngine({
    pluginRoot,
    role: 'worker',
    maxConcurrency: clampConcurrency(cachedSettings.maxConcurrency),
    dataRoot: resolveDataRoot(cachedSettings),
    getRuntime: () => runtimeState,
    getConnectedViews: () => getConnectedViewsSummary(),
  });
  await engine.init();

  function getMcpStatus() {
    return {
      transport: 'stdio',
      mode: 'worker-queue',
      maxConcurrency: engine.maxConcurrency,
      ready: pointerReady || isTestRun(),
      pointerPath,
      error: pointerError,
    };
  }

  function buildSessionState() {
    const defaultModel = VALID_MODELS.includes(cachedSettings.defaultModel)
      ? cachedSettings.defaultModel
      : MODEL_NAMES[0];
    const defaultTile = TILES.includes(Number(cachedSettings.defaultTile))
      ? Number(cachedSettings.defaultTile)
      : 256;
    return {
      version: PLUGIN_VERSION,
      maxBytes: MAX_BYTES,
      maxPixels: MAX_PIXELS,
      maxQueued: MAX_JOBS,
      maxConcurrency: engine.maxConcurrency,
      models: MODEL_NAMES,
      tiles: TILES,
      defaultModel,
      defaultTile,
      runtime: runtimeState,
      mcp: getMcpStatus(),
      setup: { running: setupInProgress, logs: setupLogs.slice(-80) },
      queue: engine.getQueueSummary(),
      jobs: engine.listJobs(100),
    };
  }

  async function updateStatusBar() {
    const queue = engine.getQueueSummary();
    let text = 'UpscaleCanva';
    let tone = 'neutral';
    let tooltip = 'UpscaleCanva 로컬 AI 2배 업스케일러 (병렬 워커 큐)';

    if (setupInProgress) {
      text = 'Upscale 설치 중…';
      tone = 'accent';
      tooltip = 'UpscaleCanva 로컬 CUDA 런타임 설치 진행 중';
    } else if (!runtimeState) {
      text = 'Upscale 확인 중…';
      tone = 'neutral';
      tooltip = '로컬 NVIDIA CUDA 런타임을 백그라운드에서 확인하고 있습니다.';
    } else if (!runtimeState.ready) {
      text = runtimeState?.status === 'needs_setup' ? 'Upscale 설치 필요' : 'Upscale 런타임 오류';
      tone = runtimeState?.status === 'needs_setup' ? 'warning' : 'danger';
      tooltip = runtimeState?.error || 'CUDA 런타임 설정이 필요합니다.';
    } else if (queue.busy > 0 || queue.waiting > 0) {
      text = queue.waiting > 0
        ? `Upscale ${queue.busy} 처리 · ${queue.waiting} 대기`
        : `Upscale ${queue.busy}건 병렬 처리 중`;
      tone = 'accent';
      tooltip = `${runtimeState.gpuShort} · 동시 최대 ${queue.maxConcurrency}건 · 처리 중 ${queue.busy}건, 대기 ${queue.waiting}건`;
    } else {
      text = 'UpscaleCanva';
      tone = 'success';
      tooltip = `${runtimeState.gpuShort} 준비됨 · 워커 병렬 큐 (최대 ${queue.maxConcurrency}건) · 무포트 stdio MCP`;
    }

    try {
      await orca.host.call('statusBar.update', {
        id: 'upscale-status',
        text,
        icon: 'zap',
        tone,
        tooltip,
      });
    } catch {
      // statusBar.update is desktop-only
    }
  }

  function postPanels(event, payload) {
    try {
      orca.panels.post(event, payload);
    } catch {
      // Ignore if no panels are open
    }
  }

  async function refreshRuntime() {
    if (runtimeRefreshPromise) return runtimeRefreshPromise;
    runtimeRefreshPromise = (async () => {
      try {
        await loadSettings();
        const detected = await detectRuntime(cachedSettings, pluginRoot);
        if (deactivated) return detected;
        runtimeState = detected;
        if (!isTestRun()) {
          await engine.refreshWorkerHeartbeat();
        }
        await updateStatusBar();
        postPanels('runtime.changed', {
          runtime: runtimeState,
          mcp: getMcpStatus(),
          setup: { running: setupInProgress, logs: setupLogs.slice(-80) },
        });
        if (runtimeState?.ready) {
          await engine.syncFromDisk({ recoverOrphans: true, emitEvents: true, triggerPump: true }).catch(() => {});
        }
        return runtimeState;
      } finally {
        runtimeRefreshPromise = null;
      }
    })();
    return runtimeRefreshPromise;
  }

  async function ensureRuntime() {
    if (runtimeState) return runtimeState;
    return refreshRuntime();
  }

  async function startSetup({ repair = false } = {}) {
    if (setupInProgress) {
      return { ok: true, alreadyRunning: true, runtimeRoot: runtimeState?.runtimeRoot };
    }
    setupInProgress = true;
    setupLogs = [];
    await updateStatusBar();
    postPanels('setup.state', { running: true, logs: [] });
    const targetRoot = cachedSettings.runtimeRoot?.trim() || runtimeState?.runtimeRoot;

    const runPromise = runRuntimeSetup({
      runtimeRoot: targetRoot,
      pluginRoot,
      repair,
      onLog: (line, stream) => {
        const entry = `[${stream}] ${line}`;
        setupLogs.push(entry);
        if (setupLogs.length > 200) setupLogs.shift();
        orca.log(`[setup] ${line}`);
        postPanels('setup.log', { line: entry, running: true });
      },
    })
      .then(async () => {
        setupInProgress = false;
        await refreshRuntime();
        postPanels('setup.state', { running: false, ok: true, logs: setupLogs.slice(-80) });
        if (cachedSettings.notifyOnComplete !== false) {
          await orca.host
            .call('notifications.show', {
              title: 'UpscaleCanva 런타임 준비 완료',
              body: runtimeState?.gpu
                ? `${runtimeState.gpu}에서 AI 2배 업스케일이 준비되었습니다.`
                : '런타임 설치가 완료되었습니다.',
            })
            .catch(() => {});
        }
      })
      .catch(async err => {
        setupInProgress = false;
        const message = err instanceof Error ? err.message : String(err);
        setupLogs.push(`[error] ${message}`);
        await refreshRuntime();
        postPanels('setup.state', { running: false, ok: false, error: message, logs: setupLogs.slice(-80) });
      });

    void runPromise;
    return {
      ok: true,
      started: true,
      runtimeRoot: targetRoot,
      message: '로컬 CUDA 런타임 설치를 시작했습니다. 첫 설치는 PyTorch 및 모델 다운로드로 수 분이 걸릴 수 있습니다.',
    };
  }

  async function handleJobCompleted({ job, rawJob }) {
    if (cachedSettings.notifyOnComplete !== false && ['completed', 'failed'].includes(job.status)) {
      const title = job.status === 'completed' ? 'UpscaleCanva 확대 완료' : 'UpscaleCanva 작업 실패';
      const body =
        job.status === 'completed'
          ? `${job.originalName} → ${job.results.map(r => r.outputSize.join('×')).join(', ')}`
          : `${job.originalName}: ${job.error || '처리 실패'}`;
      await orca.host.call('notifications.show', { title, body }).catch(() => {});
    }
    if (rawJob?.replyTerminalId && !rawJob.replyDelivered) {
      const claimed = await engine.markReplyDelivered(job.id).catch(() => false);
      if (claimed) {
        const lines =
          job.status === 'completed'
            ? `[UpscaleCanva 완료] ${job.originalName} -> ${job.results.map(r => r.outputPath).join(', ')}`
            : `[UpscaleCanva 실패] ${job.originalName}: ${job.error || '오류'}`;
        await orca.host
          .call('terminal.sendText', { terminalId: rawJob.replyTerminalId, text: lines, enter: true })
          .catch(() => {});
      }
    }
  }

  async function handleQueueEvent({ stage, event, job, rawJob }) {
    if (!event?.message || !rawJob?.replyTerminalId) return;
    if (stage !== 'queued' && stage !== 'started') return;
    const claimed = await engine.markQueueStageNotified(job.id, stage).catch(() => false);
    if (!claimed) return;
    await orca.host
      .call('terminal.sendText', { terminalId: rawJob.replyTerminalId, text: event.message, enter: true })
      .catch(() => {});
  }

  engine.on('queueEvent', payload => {
    void handleQueueEvent(payload);
  });

  engine.on('changed', () => {
    void updateStatusBar();
    const queue = engine.getQueueSummary();
    let list = engine.listJobs(50);
    while (list.length > 1 && Buffer.byteLength(JSON.stringify({ queue, jobs: list }), 'utf8') > 220 * 1024) {
      list = list.slice(0, Math.max(1, Math.floor(list.length / 2)));
    }
    postPanels('jobs.changed', { queue, jobs: list });
  });

  engine.on('jobFinished', payload => {
    void handleJobCompleted(payload);
  });

  engine.on('externalJobFinished', payload => {
    void handleJobCompleted(payload);
  });

  // Publish worker heartbeat and watch shared queue dir so stdio MCP jobs (including async wait=false) are owned and executed by this plugin worker
  if (!isTestRun()) {
    await engine.startWorkerHeartbeat();
    engine.startWatching();
  }

  // Panel <-> Worker RPC handlers
  disposables.push(
    orca.panels.handle('studio.state', async (_input, context) => {
      touchView(context);
      await ensureRuntime();
      await engine.syncFromDisk({ recoverOrphans: true, emitEvents: false, triggerPump: true });
      return buildSessionState();
    }),
    orca.panels.handle('panel.heartbeat', async (_input, context) => {
      touchView(context);
      return { ok: true, queue: engine.getQueueSummary(), connectedViews: getConnectedViewsSummary() };
    }),
    orca.panels.handle('runtime.refresh', async (_input, context) => {
      touchView(context);
      await refreshRuntime();
      await engine.syncFromDisk({ recoverOrphans: true, emitEvents: false, triggerPump: true });
      return buildSessionState();
    }),
    orca.panels.handle('runtime.setup', async input => startSetup({ repair: Boolean(input?.repair) })),
    orca.panels.handle('runtime.setRoot', async input => {
      const nextRoot = typeof input?.runtimeRoot === 'string' ? input.runtimeRoot.trim() : '';
      await orca.settings.set('runtimeRoot', nextRoot);
      await loadSettings();
      await syncPointer();
      await refreshRuntime();
      return buildSessionState();
    }),
    orca.panels.handle('settings.update', async input => {
      if (input && Object.prototype.hasOwnProperty.call(input, 'maxConcurrency')) {
        const next = clampConcurrency(input.maxConcurrency);
        await orca.settings.set('maxConcurrency', next);
        await loadSettings();
        engine.setMaxConcurrency(next);
        await syncPointer();
        await updateStatusBar();
        postPanels('runtime.changed', {
          runtime: runtimeState,
          mcp: getMcpStatus(),
          setup: { running: setupInProgress, logs: setupLogs.slice(-80) },
        });
      }
      return buildSessionState();
    }),
    orca.panels.handle('jobs.list', async (input, context) => {
      touchView(context);
      await engine.syncFromDisk({ recoverOrphans: true, emitEvents: false, triggerPump: true });
      return {
        queue: engine.getQueueSummary(),
        jobs: engine.listJobs(input?.limit ?? 100, input?.status ?? null),
      };
    }),
    orca.panels.handle('jobs.get', async input => {
      await engine.syncFromDisk({ recoverOrphans: true, emitEvents: false, triggerPump: false });
      const job = engine.getJob(input?.jobId);
      if (!job) throw hostError('invalid_params', '작업을 찾을 수 없습니다.');
      return job;
    }),
    orca.panels.handle('jobs.delete', async input => engine.deleteJob(input?.jobId)),
    orca.panels.handle('jobs.clearCompleted', async () => engine.clearCompletedJobs()),
    orca.panels.handle('jobs.enqueuePath', async input => {
      await ensureRuntime();
      const job = await engine.enqueueFilePath({
        inputPath: input?.inputPath,
        outputPath: input?.outputPath || null,
        model: input?.model || cachedSettings.defaultModel || MODEL_NAMES[0],
        tile: input?.tile ?? cachedSettings.defaultTile ?? 256,
        overwrite: Boolean(input?.overwrite),
        caller: { kind: 'panel', label: '패널 경로' },
      });
      return job;
    }),
    orca.panels.handle('upload.begin', async input => engine.beginUpload(input || {})),
    orca.panels.handle('upload.chunk', async input => engine.appendUploadChunk(input || {})),
    orca.panels.handle('upload.commit', async input => {
      await ensureRuntime();
      return engine.commitUpload(input || {});
    }),
    orca.panels.handle('upload.abort', async input => engine.abortUpload(input || {})),
    orca.panels.handle('image.info', async input => engine.getImageInfo(input || {})),
    orca.panels.handle('image.chunk', async input => engine.readImageChunk(input || {}))
  );

  // Worker commands
  disposables.push(
    orca.commands.register('upscale-canva.status', async () => {
      await refreshRuntime();
      await engine.syncFromDisk({ recoverOrphans: true, emitEvents: false, triggerPump: true });
      const q = engine.getQueueSummary();
      return [
        `UpscaleCanva v${PLUGIN_VERSION}`,
        `런타임: ${runtimeState?.ready ? `준비됨 (${runtimeState.gpu})` : `${runtimeState?.status} — ${runtimeState?.error || ''}`}`,
        `런타임 경로: ${runtimeState?.runtimeRoot || '-'}`,
        `데이터 경로: ${runtimeState?.dataRoot || '-'}`,
        `큐/MCP: 플러그인 워커 병렬 큐 (최대 동시 ${q.maxConcurrency}건) · 무포트 온디맨드 stdio MCP`,
        `작업 큐: 처리 중 ${q.busy} · 대기 ${q.waiting} · 총 ${q.total}건 (${q.completed}건 완료)`,
      ].join('\n');
    }),
    orca.commands.register('upscale-canva.setup', async args => startSetup({ repair: Boolean(args?.repair) })),
    orca.commands.register('upscale-canva.upscale', async args => {
      const inputPath = args?.inputPath;
      if (!inputPath) {
        return '사용법: upscale-canva.upscale 에 { "inputPath": "C:\\\\path\\\\image.png" } 인자를 전달하거나, 세션/봇에서 upscale-canva MCP의 upscale_image 도구를 호출하세요.';
      }
      await ensureRuntime();
      const queued = await engine.enqueueFilePath({
        inputPath,
        outputPath: args?.outputPath || null,
        model: args?.model || cachedSettings.defaultModel || MODEL_NAMES[0],
        tile: args?.tile ?? cachedSettings.defaultTile ?? 256,
        overwrite: Boolean(args?.overwrite),
        caller: { kind: 'command', label: '명령어' },
      });
      return args?.wait === false ? queued : engine.waitForJob(queued.id);
    }),
    orca.commands.register('upscale-canva.clearCompleted', async () => {
      const res = await engine.clearCompletedJobs();
      return `완료된 작업 내역 ${res.removed}건을 정리했습니다. (디스크의 원본/결과 파일은 보존됨)`;
    })
  );

  // React to settings updates
  disposables.push(
    orca.settings.onDidChange(async ({ key }) => {
      await loadSettings();
      await syncPointer();
      if (key === 'maxConcurrency') {
        engine.setMaxConcurrency(clampConcurrency(cachedSettings.maxConcurrency));
        await updateStatusBar();
        postPanels('runtime.changed', {
          runtime: runtimeState,
          mcp: getMcpStatus(),
          setup: { running: setupInProgress, logs: setupLogs.slice(-80) },
        });
      }
      if (key === 'dataRoot') {
        await engine.reconfigureDataRoot(resolveDataRoot(cachedSettings)).catch(err => {
          orca.log(`dataRoot reconfigure skipped: ${err.message}`);
        });
      }
      if (key === 'runtimeRoot' || key === 'dataRoot') {
        await refreshRuntime();
      }
    })
  );

  // Return immediately from activate() so cold PyTorch/CUDA import (>10s) never hits Orca's 10s worker startup timeout.
  await updateStatusBar();
  orca.log(
    `UpscaleCanva worker started (concurrency=${engine.maxConcurrency}, mcp=stdio-worker-queue); probing CUDA runtime in background`
  );

  let runtimeRetryTimer = null;

  if (!isTestRun()) {
    const scheduleStartupProbe = (attempt = 1) => {
      void refreshRuntime()
        .then(rt => {
          if (deactivated || !rt) return;
          orca.log(
            `UpscaleCanva worker ready (runtime=${rt.status}, root=${rt.runtimeRoot}, concurrency=${engine.maxConcurrency}, mcp=stdio-worker-queue)`
          );
          if (rt.status === 'error' && attempt < 3) {
            runtimeRetryTimer = setTimeout(() => {
              runtimeRetryTimer = null;
              if (!deactivated && !runtimeState?.ready) scheduleStartupProbe(attempt + 1);
            }, 15_000);
            runtimeRetryTimer.unref?.();
          }
        })
        .catch(err => {
          if (deactivated) return;
          orca.log(`UpscaleCanva runtime probe error: ${err instanceof Error ? err.message : String(err)}`);
        });
    };
    scheduleStartupProbe(1);
  }

  activeCleanup = async () => {
    deactivated = true;
    if (runtimeRetryTimer) {
      clearTimeout(runtimeRetryTimer);
      runtimeRetryTimer = null;
    }
    for (const d of disposables) {
      try { d?.dispose?.(); } catch { /* ignore */ }
    }
    await engine.shutdown();
  };
}

export async function deactivate() {
  if (activeCleanup) {
    const fn = activeCleanup;
    activeCleanup = null;
    await fn();
  }
}
