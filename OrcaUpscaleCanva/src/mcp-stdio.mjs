import fsSync from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  MAX_BATCH,
  MODEL_NAMES,
  PLUGIN_VERSION,
  TILES,
  VALID_MODELS,
  clampConcurrency,
  cliShimPath,
  pointerFilePath,
  resolvePluginRoot,
} from './constants.mjs';
import { UpscaleEngine } from './engine.mjs';
import { detectRuntime, resolveDataRoot, runRuntimeSetup } from './runtime.mjs';

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'];

export function readPluginPointer() {
  try {
    const raw = fsSync.readFileSync(pointerFilePath(), 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function buildToolDefinitions() {
  return [
    {
      name: 'upscale_image',
      description:
        'Upscale a local PNG, JPEG, or WebP image by exactly 2x using local NVIDIA CUDA Real-ESRGAN. ' +
        'Jobs run in the single shared Orca UpscaleCanva plugin worker parallel GPU queue (1-8 concurrency) and automatically appear live in every open .upscalecanva tab (e.g. untitled.upscalecanva) and the UpscaleCanva sidebar panel — do NOT search for open tabs/ports or create/edit .upscalecanva files. ' +
        'Requests exceeding the parallel limit are queued automatically and notify the calling bot/agent exactly once while queued and once when promoted to GPU processing.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['inputPath'],
        properties: {
          inputPath: {
            type: 'string',
            description: 'Path to the source PNG, JPEG, or WebP image (absolute or relative to the current workspace).',
          },
          outputPath: {
            type: 'string',
            description:
              'Optional target output PNG path (for single model) or output directory (for single or both models). ' +
              'If omitted, saves to UpscaleCanva data output folder and returns the exact path.',
          },
          model: {
            type: 'string',
            enum: VALID_MODELS,
            description:
              'Model to use: RealESRGAN_x2plus (default 2x), RealESRGAN_x4plus_anime_6B (anime lineart 4x->2x), or both.',
          },
          tile: {
            type: 'integer',
            enum: TILES,
            description: 'CUDA tile size (32, 64, 128, 256, 512). Automatically retries smaller tiles on VRAM OOM.',
          },
          wait: {
            type: 'boolean',
            default: true,
            description:
              'When true (default), waits until GPU inference finishes (emitting queue wait/start notifications if queued) and returns completed output paths. ' +
              'When false, hands off to the plugin worker queue and returns immediately with jobId and queue status.',
          },
          overwrite: {
            type: 'boolean',
            default: false,
            description: 'Allow overwriting outputPath if a file already exists there (default false appends a timestamp).',
          },
          callerLabel: {
            type: 'string',
            description: 'Optional label shown in the UpscaleCanva UI job history (e.g. session or bot name).',
          },
          replyTerminalId: {
            type: 'string',
            description:
              'Optional Orca terminalId to receive queue wait (once), processing start (once), and completion messages automatically from the plugin worker.',
          },
        },
      },
    },
    {
      name: 'upscale_batch',
      description:
        `Queue up to ${MAX_BATCH} local images into the Orca plugin worker's parallel GPU queue and return all output paths.`,
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['inputPaths'],
        properties: {
          inputPaths: {
            type: 'array',
            items: { type: 'string' },
            minItems: 1,
            maxItems: MAX_BATCH,
            description: 'Array of local image file paths (PNG/JPEG/WebP).',
          },
          outputDir: {
            type: 'string',
            description: 'Optional destination directory where upscaled PNG files will also be copied.',
          },
          model: { type: 'string', enum: VALID_MODELS },
          tile: { type: 'integer', enum: TILES },
          wait: { type: 'boolean', default: true },
          overwrite: { type: 'boolean', default: false },
          callerLabel: { type: 'string' },
          replyTerminalId: { type: 'string' },
        },
      },
    },
    {
      name: 'get_upscale_job',
      description: 'Inspect the status, queue transition history, and output file paths of a queued/running/completed UpscaleCanva job.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['jobId'],
        properties: {
          jobId: { type: 'string', description: 'UUID returned by upscale_image or upscale_batch.' },
          wait: {
            type: 'boolean',
            default: false,
            description: 'When true, waits until the plugin worker finishes the job before returning.',
          },
        },
      },
    },
    {
      name: 'list_upscale_jobs',
      description:
        'List recent UpscaleCanva jobs across the single shared worker queue displayed by every open .upscalecanva tab, the sidebar panel, and all agent/bot MCP/CLI calls.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
          status: { type: 'string', enum: ['queued', 'running', 'completed', 'failed', 'interrupted'] },
        },
      },
    },
    {
      name: 'get_upscale_status',
      description:
        'Check local CUDA runtime readiness, detected GPU, plugin worker queue status, connected open .upscalecanva editor tabs/panels, concurrency limit, and CLI fallback path.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          refresh: { type: 'boolean', default: false, description: 'Re-run CUDA diagnostics instead of returning cached status.' },
        },
      },
    },
    {
      name: 'setup_upscaler_runtime',
      description:
        'Install or repair local Python 3.10 + CUDA PyTorch + Real-ESRGAN models into the configured runtime folder on Windows x64.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          repair: { type: 'boolean', default: false, description: 'Force re-verification/repair of the runtime.' },
        },
      },
    },
  ];
}

function formatJobSummary(job) {
  const queueLines = (job.queueEvents || []).map(ev => ev.message);
  const prefix = queueLines.length ? `${queueLines.join('\n')}\n` : '';
  if (job.status === 'completed') {
    const outputs = job.results
      .map(r => `- [${r.model}] ${r.outputPath} (${r.outputSize.join('x')}, ${r.elapsedSeconds}s)`)
      .join('\n');
    return `${prefix}업스케일 완료 (${job.originalName}, jobId: ${job.id})\n${outputs}`;
  }
  if (job.status === 'failed') {
    return `${prefix}업스케일 실패 (${job.originalName}, jobId: ${job.id}): ${job.error || '알 수 없는 오류'}`;
  }
  if (job.queuedDueToLimit && job.queueNotice) {
    return job.queueNotice;
  }
  return `업스케일 작업 등록됨 (${job.originalName}, jobId: ${job.id}, 상태: ${job.status}${job.queuePosition ? `, 대기 ${job.queuePosition}번째` : ''})`;
}

export function createStdioMcpHandler({
  engine,
  getRuntime,
  setRuntime = null,
  refreshRuntime,
  getSettings,
  startSetup,
  notify = null,
}) {
  const tools = buildToolDefinitions();

  async function resolveRuntime({ refresh = false } = {}) {
    if (!refresh) {
      const cached = getRuntime();
      if (cached?.ready) return cached;
      const workerInfo = await engine.getWorkerInfo();
      if (workerInfo.alive && workerInfo.runtime?.ready) {
        if (typeof setRuntime === 'function') setRuntime(workerInfo.runtime);
        return workerInfo.runtime;
      }
    }
    return refreshRuntime();
  }

  function createStageNotifier(progressToken) {
    const emitted = new Map();
    return job => {
      if (!job?.queuedDueToLimit || !Array.isArray(job.queueEvents)) return;
      let seen = emitted.get(job.id);
      if (!seen) {
        seen = new Set();
        emitted.set(job.id, seen);
      }
      for (const ev of job.queueEvents) {
        if (ev.stage !== 'queued' && ev.stage !== 'started') continue;
        if (seen.has(ev.stage)) continue;
        seen.add(ev.stage);
        if (typeof notify === 'function') {
          notify({
            jsonrpc: '2.0',
            method: 'notifications/message',
            params: {
              level: 'info',
              logger: 'upscale-canva',
              data: {
                stage: ev.stage,
                jobId: job.id,
                originalName: job.originalName,
                queuePosition: ev.queuePosition ?? null,
                gpuSlot: ev.gpuSlot ?? null,
                busy: ev.busy ?? null,
                maxConcurrency: ev.maxConcurrency ?? null,
                message: ev.message,
              },
            },
          });
          if (progressToken !== undefined && progressToken !== null) {
            notify({
              jsonrpc: '2.0',
              method: 'notifications/progress',
              params: {
                progressToken,
                progress: ev.stage === 'queued' ? 0 : 1,
                total: 2,
                message: ev.message,
              },
            });
          }
        }
      }
    };
  }

  async function executeTool(name, args = {}, meta = {}) {
    const settings = await getSettings();
    const defaultModel = VALID_MODELS.includes(settings.defaultModel) ? settings.defaultModel : MODEL_NAMES[0];
    const defaultTile = TILES.includes(Number(settings.defaultTile)) ? Number(settings.defaultTile) : 256;
    const progressToken = meta?.progressToken;

    if (name === 'get_upscale_status') {
      const runtime = await resolveRuntime({ refresh: Boolean(args.refresh) });
      await engine.syncFromDisk({ recoverOrphans: true, emitEvents: false, triggerPump: false });
      const workerInfo = await engine.getWorkerInfo();
      const payload = {
        service: 'upscale-canva',
        transport: 'stdio',
        version: PLUGIN_VERSION,
        sharedCanvasMode: 'global-worker-queue',
        queueOwner: workerInfo.alive ? 'orca-plugin-worker' : 'local-fallback',
        workerAlive: workerInfo.alive,
        connectedViews: workerInfo.connectedViews || { total: 0, editors: 0, panels: 0 },
        maxConcurrency: workerInfo.maxConcurrency,
        cliShim: cliShimPath(),
        usageNote:
          'All open .upscalecanva tabs (e.g. untitled.upscalecanva) and the sidebar panel share this single live worker queue. Call list_upscale_jobs and upscale_image directly without searching tabs or creating .upscalecanva files.',
        runtime,
        queue: { ...engine.getQueueSummary(), maxConcurrency: workerInfo.maxConcurrency },
        models: MODEL_NAMES,
        defaultModel,
        defaultTile,
      };
      return {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      };
    }

    if (name === 'setup_upscaler_runtime') {
      const result = await startSetup({ repair: Boolean(args.repair) });
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
      };
    }

    if (name === 'list_upscale_jobs') {
      await engine.syncFromDisk({ recoverOrphans: true, emitEvents: false, triggerPump: false });
      const workerInfo = await engine.getWorkerInfo();
      const jobs = engine.listJobs(args.limit ?? 20, args.status ?? null);
      const payload = {
        sharedCanvasMode: 'global-worker-queue',
        connectedViews: workerInfo.connectedViews || { total: 0, editors: 0, panels: 0 },
        jobs,
        queue: { ...engine.getQueueSummary(), maxConcurrency: workerInfo.maxConcurrency },
      };
      return {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      };
    }

    if (name === 'get_upscale_job') {
      const jobId = String(args.jobId || '');
      await engine.syncFromDisk({ recoverOrphans: true, emitEvents: false, triggerPump: false });
      let job = engine.getJob(jobId);
      if (!job) {
        return {
          isError: true,
          content: [{ type: 'text', text: `작업을 찾을 수 없습니다: ${jobId}` }],
        };
      }
      if (args.wait) {
        const emitStage = createStageNotifier(progressToken);
        job = await engine.waitForJob(jobId, undefined, emitStage);
      }
      return {
        isError: job.status === 'failed',
        content: [{ type: 'text', text: `${formatJobSummary(job)}\n\n${JSON.stringify(job, null, 2)}` }],
        structuredContent: job,
      };
    }

    if (name === 'upscale_image') {
      await resolveRuntime({ refresh: false });
      const wait = args.wait !== false;
      const emitStage = createStageNotifier(progressToken);
      const caller = {
        kind: 'mcp',
        label: args.callerLabel ? String(args.callerLabel).slice(0, 60) : '세션/봇 MCP',
      };
      const queued = await engine.enqueueFilePath({
        inputPath: args.inputPath ? path.resolve(String(args.inputPath)) : '',
        outputPath: args.outputPath ? path.resolve(String(args.outputPath)) : null,
        model: args.model || defaultModel,
        tile: args.tile ?? defaultTile,
        overwrite: Boolean(args.overwrite),
        caller,
        replyTerminalId: args.replyTerminalId || null,
        preferWorkerQueue: true,
        requireWorker: !wait,
      });
      // Notify once immediately if job entered the waiting queue due to concurrency limit
      emitStage(queued);
      const finalJob = wait ? await engine.waitForJob(queued.id, undefined, emitStage) : queued;
      return {
        isError: finalJob.status === 'failed',
        content: [{ type: 'text', text: `${formatJobSummary(finalJob)}\n\n${JSON.stringify(finalJob, null, 2)}` }],
        structuredContent: finalJob,
      };
    }

    if (name === 'upscale_batch') {
      await resolveRuntime({ refresh: false });
      const paths = Array.isArray(args.inputPaths) ? args.inputPaths : [];
      if (!paths.length || paths.length > MAX_BATCH) {
        return {
          isError: true,
          content: [{ type: 'text', text: `inputPaths는 1개 이상 ${MAX_BATCH}개 이하의 배열이어야 합니다.` }],
        };
      }
      const wait = args.wait !== false;
      const emitStage = createStageNotifier(progressToken);
      const caller = {
        kind: 'mcp',
        label: args.callerLabel ? String(args.callerLabel).slice(0, 60) : '세션/봇 배치',
      };
      const resolvedOutDir = args.outputDir ? path.resolve(String(args.outputDir)) : null;
      const queuedJobs = [];
      for (const p of paths) {
        const queued = await engine.enqueueFilePath({
          inputPath: path.resolve(String(p)),
          outputPath: resolvedOutDir,
          model: args.model || defaultModel,
          tile: args.tile ?? defaultTile,
          overwrite: Boolean(args.overwrite),
          caller,
          replyTerminalId: args.replyTerminalId || null,
          preferWorkerQueue: true,
          requireWorker: !wait,
        });
        emitStage(queued);
        queuedJobs.push(queued);
      }
      const results = wait
        ? await Promise.all(queuedJobs.map(j => engine.waitForJob(j.id, undefined, emitStage)))
        : queuedJobs;
      const failedCount = results.filter(j => j.status === 'failed').length;
      const summary = results.map(formatJobSummary).join('\n');
      const payload = { jobs: results, total: results.length, failed: failedCount };
      return {
        isError: failedCount > 0 && failedCount === results.length,
        content: [{ type: 'text', text: `${summary}\n\n${JSON.stringify(payload, null, 2)}` }],
        structuredContent: payload,
      };
    }

    return {
      isError: true,
      content: [{ type: 'text', text: `Unknown tool: ${name}` }],
    };
  }

  return async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      return {
        jsonrpc: '2.0',
        id: msg?.id ?? null,
        error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' },
      };
    }
    const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined;
    const { id, method, params } = msg;

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return null;
    }
    if (method === 'ping') {
      return hasId ? { jsonrpc: '2.0', id, result: {} } : null;
    }
    if (method === 'initialize') {
      const requestedVersion = params?.protocolVersion;
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVersion)
        ? requestedVersion
        : SUPPORTED_PROTOCOL_VERSIONS[0];
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: { tools: { listChanged: false }, logging: {} },
          serverInfo: { name: 'upscale-canva', version: PLUGIN_VERSION },
          instructions:
            'Use upscale_image or upscale_batch to upscale local PNG/JPEG/WebP images 2x on the local NVIDIA GPU via the single shared Orca UpscaleCanva plugin worker queue. ' +
            'All open .upscalecanva tabs (such as untitled.upscalecanva) and the sidebar panel are live views of this same shared queue — never search for open tabs/ports/plugin files or create/edit .upscalecanva files; call list_upscale_jobs to check existing work and upscale_image directly, and every open tab updates live automatically. ' +
            'Jobs exceeding the parallel concurrency limit are queued and emit queue notifications once while waiting and once when GPU processing begins.',
        },
      };
    }
    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools } };
    }
    if (method === 'tools/call') {
      try {
        const result = await executeTool(params?.name, params?.arguments || {}, params?._meta || {});
        return { jsonrpc: '2.0', id, result };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
          },
        };
      }
    }
    if (!hasId) return null;
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  };
}

export async function runStdioServer() {
  const pointer = readPluginPointer();
  const pluginRoot = pointer?.pluginRoot && fsSync.existsSync(pointer.pluginRoot)
    ? pointer.pluginRoot
    : resolvePluginRoot();

  const loadSettings = async () => {
    const latest = readPluginPointer();
    return latest?.settings || {};
  };

  let settings = await loadSettings();
  let runtimeState = null;
  const engine = new UpscaleEngine({
    pluginRoot,
    role: 'client',
    maxConcurrency: clampConcurrency(settings.maxConcurrency),
    dataRoot: resolveDataRoot(settings),
    getRuntime: () => runtimeState,
  });
  await engine.init();

  const refreshRuntime = async () => {
    settings = await loadSettings();
    engine.setMaxConcurrency(clampConcurrency(settings.maxConcurrency));
    runtimeState = await detectRuntime(settings, pluginRoot);
    return runtimeState;
  };

  const startSetup = async ({ repair = false } = {}) => {
    settings = await loadSettings();
    const targetRoot = settings.runtimeRoot?.trim() || runtimeState?.runtimeRoot;
    await runRuntimeSetup({
      runtimeRoot: targetRoot,
      pluginRoot,
      repair,
      onLog: line => process.stderr.write(`[upscale-canva setup] ${line}\n`),
    });
    const refreshed = await refreshRuntime();
    return { ok: true, runtime: refreshed };
  };

  const writeResponse = obj => {
    process.stdout.write(`${JSON.stringify(obj)}\n`);
  };

  const handleMessage = createStdioMcpHandler({
    engine,
    getRuntime: () => runtimeState,
    setRuntime: next => {
      runtimeState = next;
    },
    refreshRuntime,
    getSettings: loadSettings,
    startSetup,
    notify: writeResponse,
  });

  let pendingCount = 0;
  let stdinEnded = false;
  const maybeExit = async () => {
    if (stdinEnded && pendingCount === 0) {
      await engine.shutdown();
      process.exit(0);
    }
  };

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', line => {
    const trimmed = line.trim();
    if (!trimmed) return;
    pendingCount++;
    (async () => {
      try {
        const parsed = JSON.parse(trimmed);
        const isBatch = Array.isArray(parsed);
        const messages = isBatch ? parsed : [parsed];
        const replies = [];
        for (const msg of messages) {
          const reply = await handleMessage(msg);
          if (reply) replies.push(reply);
        }
        if (replies.length) {
          writeResponse(isBatch ? replies : replies[0]);
        }
      } catch (err) {
        writeResponse({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: err instanceof Error ? err.message : 'Parse error' },
        });
      } finally {
        pendingCount--;
        await maybeExit();
      }
    })();
  });

  rl.on('close', () => {
    stdinEnded = true;
    void maybeExit();
  });

  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, async () => {
      await engine.shutdown();
      process.exit(0);
    });
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint || process.env.ORCA_UPSCALE_RUN_STDIO === '1') {
  runStdioServer().catch(err => {
    process.stderr.write(`[upscale-canva stdio] fatal: ${err instanceof Error ? err.stack || err.message : err}\n`);
    process.exit(1);
  });
}
