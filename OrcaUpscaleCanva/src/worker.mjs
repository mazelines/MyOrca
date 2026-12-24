import {
  DEFAULT_MCP_PORT,
  MAX_BYTES,
  MAX_JOBS,
  MAX_PIXELS,
  MODEL_NAMES,
  PLUGIN_VERSION,
  TILES,
  VALID_MODELS,
  hostError,
  resolvePluginRoot,
} from './constants.mjs';
import { UpscaleEngine } from './engine.mjs';
import { createMcpServer } from './mcp-server.mjs';
import { detectRuntime, resolveDataRoot, runRuntimeSetup } from './runtime.mjs';

let activeCleanup = null;

function isTestRun() {
  return process.env.ORCA_PLUGIN_TEST === '1';
}

export default async function activate(orca) {
  const pluginRoot = resolvePluginRoot();
  const disposables = [];
  let cachedSettings = {};
  let runtimeState = null;
  let setupInProgress = false;
  let setupLogs = [];
  let mcpServer = null;
  let mcpError = null;

  async function loadSettings() {
    try {
      cachedSettings = (await orca.settings.get()) || {};
    } catch {
      cachedSettings = {};
    }
    return cachedSettings;
  }

  await loadSettings();
  const engine = new UpscaleEngine({
    pluginRoot,
    dataRoot: resolveDataRoot(cachedSettings),
    getRuntime: () => runtimeState,
  });
  await engine.init();

  function getMcpStatus() {
    const port = Number(cachedSettings.mcpPort) || DEFAULT_MCP_PORT;
    return {
      running: Boolean(mcpServer?.listening),
      url: mcpServer?.listening ? mcpServer.url : `http://127.0.0.1:${port}/mcp`,
      port: mcpServer?.port || port,
      error: mcpError,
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
    let tooltip = 'UpscaleCanva 로컬 AI 2배 업스케일러';

    if (setupInProgress) {
      text = 'Upscale 설치 중…';
      tone = 'accent';
      tooltip = 'UpscaleCanva 로컬 CUDA 런타임 설치 진행 중';
    } else if (!runtimeState?.ready) {
      text = runtimeState?.status === 'needs_setup' ? 'Upscale 설치 필요' : 'Upscale 런타임 오류';
      tone = runtimeState?.status === 'needs_setup' ? 'warning' : 'danger';
      tooltip = runtimeState?.error || 'CUDA 런타임 설정이 필요합니다.';
    } else if (queue.busy > 0 || queue.waiting > 0) {
      text = queue.waiting > 0 ? `Upscale ${queue.busy} 처리 · ${queue.waiting} 대기` : 'Upscale AI 처리 중';
      tone = 'accent';
      tooltip = `${runtimeState.gpuShort} · 처리 중 ${queue.busy}건, 대기 ${queue.waiting}건`;
    } else {
      text = `UpscaleCanva`;
      tone = 'success';
      tooltip = `${runtimeState.gpuShort} 준비됨 · MCP ${getMcpStatus().running ? '활성' : '비활성'}`;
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
      // statusBar.update is desktop-only; ignore when unavailable
    }
  }

  function postPanels(event, payload) {
    try {
      orca.panels.post(event, payload);
    } catch {
      // Ignore post errors if no panels are listening
    }
  }

  async function refreshRuntime() {
    await loadSettings();
    runtimeState = await detectRuntime(cachedSettings, pluginRoot);
    await updateStatusBar();
    postPanels('runtime.changed', {
      runtime: runtimeState,
      mcp: getMcpStatus(),
      setup: { running: setupInProgress, logs: setupLogs.slice(-80) },
    });
    return runtimeState;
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

    // Run asynchronously so panel/MCP gets immediate acknowledgement while logs stream
    const runPromise = runRuntimeSetup({
      runtimeRoot: targetRoot,
      pluginRoot,
      repair,
      onLine: undefined,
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
              body: runtimeState?.gpu ? `${runtimeState.gpu}에서 AI 2배 업스케일이 준비되었습니다.` : '런타임 설치가 완료되었습니다.',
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

  async function startMcpIfNeeded() {
    const port = Number(cachedSettings.mcpPort) || DEFAULT_MCP_PORT;
    if (mcpServer?.listening && mcpServer.port === port) return;
    if (mcpServer) await mcpServer.stop().catch(() => {});
    mcpError = null;
    mcpServer = createMcpServer({
      engine,
      getRuntime: () => runtimeState,
      refreshRuntime,
      getSettings: loadSettings,
      startSetup,
      port,
      log: msg => orca.log(msg),
    });
    try {
      await mcpServer.start(port);
    } catch (err) {
      mcpError = err instanceof Error ? err.message : String(err);
      orca.log(`MCP server failed on 127.0.0.1:${port}: ${mcpError}`);
    }
  }

  engine.on('changed', () => {
    void updateStatusBar();
    postPanels('jobs.changed', {
      queue: engine.getQueueSummary(),
      jobs: engine.listJobs(100),
    });
  });

  engine.on('jobFinished', async ({ job, replyTerminalId }) => {
    if (cachedSettings.notifyOnComplete !== false) {
      const title = job.status === 'completed' ? 'UpscaleCanva 확대 완료' : 'UpscaleCanva 작업 실패';
      const body =
        job.status === 'completed'
          ? `${job.originalName} → ${job.results.map(r => r.outputSize.join('×')).join(', ')}`
          : `${job.originalName}: ${job.error || '처리 실패'}`;
      await orca.host.call('notifications.show', { title, body }).catch(() => {});
    }
    if (replyTerminalId) {
      const lines =
        job.status === 'completed'
          ? `[UpscaleCanva 완료] ${job.originalName} -> ${job.results.map(r => r.outputPath).join(', ')}`
          : `[UpscaleCanva 실패] ${job.originalName}: ${job.error || '오류'}`;
      await orca.host
        .call('terminal.sendText', { terminalId: replyTerminalId, text: lines, enter: true })
        .catch(() => {});
    }
  });

  // Panel <-> Worker RPC handlers
  disposables.push(
    orca.panels.handle('studio.state', async () => {
      if (!runtimeState) await refreshRuntime();
      return buildSessionState();
    }),
    orca.panels.handle('runtime.refresh', async () => {
      await refreshRuntime();
      return buildSessionState();
    }),
    orca.panels.handle('runtime.setup', async input => startSetup({ repair: Boolean(input?.repair) })),
    orca.panels.handle('runtime.setRoot', async input => {
      const nextRoot = typeof input?.runtimeRoot === 'string' ? input.runtimeRoot.trim() : '';
      await orca.settings.set('runtimeRoot', nextRoot);
      await refreshRuntime();
      return buildSessionState();
    }),
    orca.panels.handle('jobs.list', async input => ({
      queue: engine.getQueueSummary(),
      jobs: engine.listJobs(input?.limit ?? 100, input?.status ?? null),
    })),
    orca.panels.handle('jobs.get', async input => {
      const job = engine.getJob(input?.jobId);
      if (!job) throw hostError('invalid_params', '작업을 찾을 수 없습니다.');
      return job;
    }),
    orca.panels.handle('jobs.delete', async input => engine.deleteJob(input?.jobId)),
    orca.panels.handle('jobs.clearCompleted', async () => engine.clearCompletedJobs()),
    orca.panels.handle('jobs.enqueuePath', async input => {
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
    orca.panels.handle('upload.commit', async input => engine.commitUpload(input || {})),
    orca.panels.handle('upload.abort', async input => engine.abortUpload(input || {})),
    orca.panels.handle('image.info', async input => engine.getImageInfo(input || {})),
    orca.panels.handle('image.chunk', async input => engine.readImageChunk(input || {}))
  );

  // Worker commands
  disposables.push(
    orca.commands.register('upscale-canva.status', async () => {
      await refreshRuntime();
      const mcp = getMcpStatus();
      const q = engine.getQueueSummary();
      return [
        `UpscaleCanva v${PLUGIN_VERSION}`,
        `런타임: ${runtimeState?.ready ? `준비됨 (${runtimeState.gpu})` : `${runtimeState?.status} — ${runtimeState?.error || ''}`}`,
        `런타임 경로: ${runtimeState?.runtimeRoot || '-'}`,
        `데이터 경로: ${runtimeState?.dataRoot || '-'}`,
        `내장 MCP: ${mcp.running ? `활성 (${mcp.url})` : `비활성 (${mcp.error || '중지'})`}`,
        `작업 큐: 처리 중 ${q.busy} · 대기 ${q.waiting} · 총 ${q.total}건 (${q.completed}건 완료)`,
      ].join('\n');
    }),
    orca.commands.register('upscale-canva.setup', async args => startSetup({ repair: Boolean(args?.repair) })),
    orca.commands.register('upscale-canva.upscale', async args => {
      const inputPath = args?.inputPath;
      if (!inputPath) {
        return '사용법: upscale-canva.upscale 에 { "inputPath": "C:\\\\path\\\\image.png" } 인자를 전달하거나, 세션/봇에서 upscale-canva MCP의 upscale_image 도구를 호출하세요.';
      }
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
      if (key === 'dataRoot') {
        await engine.reconfigureDataRoot(resolveDataRoot(cachedSettings)).catch(err => {
          orca.log(`dataRoot reconfigure skipped: ${err.message}`);
        });
      }
      if (key === 'runtimeRoot' || key === 'dataRoot') {
        await refreshRuntime();
      }
      if (key === 'mcpPort' && !isTestRun()) {
        await startMcpIfNeeded();
        await updateStatusBar();
      }
    })
  );

  // Initial diagnostics & MCP startup
  runtimeState = await detectRuntime(cachedSettings, pluginRoot);
  if (!isTestRun()) {
    await startMcpIfNeeded();
  }
  await updateStatusBar();
  orca.log(
    `UpscaleCanva worker ready (runtime=${runtimeState.status}, root=${runtimeState.runtimeRoot}, mcp=${getMcpStatus().running ? getMcpStatus().url : 'off'})`
  );

  activeCleanup = async () => {
    for (const d of disposables) {
      try { d?.dispose?.(); } catch { /* ignore */ }
    }
    await engine.shutdown();
    if (mcpServer) await mcpServer.stop().catch(() => {});
  };
}

export async function deactivate() {
  if (activeCleanup) {
    const fn = activeCleanup;
    activeCleanup = null;
    await fn();
  }
}
