import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_BATCH,
  MODEL_NAMES,
  PLUGIN_VERSION,
  TILES,
  VALID_MODELS,
  clampConcurrency,
  cliShimPath,
  resolvePluginRoot,
} from './constants.mjs';
import { UpscaleEngine } from './engine.mjs';
import { readPluginPointer } from './mcp-stdio.mjs';
import { detectRuntime, resolveDataRoot } from './runtime.mjs';

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (!token.startsWith('--')) {
      positional.push(token);
      continue;
    }
    const eq = token.indexOf('=');
    if (eq !== -1) {
      flags[token.slice(2, eq)] = token.slice(eq + 1);
      continue;
    }
    const key = token.slice(2);
    if (['json', 'wait', 'no-wait', 'overwrite', 'refresh', 'help'].includes(key)) {
      flags[key] = true;
      continue;
    }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags[key] = next;
      i++;
    } else {
      flags[key] = true;
    }
  }
  return { command: positional[0] || 'help', args: positional.slice(1), flags };
}

function usageText() {
  return [
    `UpscaleCanva CLI v${PLUGIN_VERSION} (Orca shared plugin worker queue)`,
    '',
    'Usage:',
    '  upscale-canva status [--refresh] [--json]',
    '  upscale-canva list [--limit 20] [--status queued|running|completed|failed|interrupted] [--json]',
    '  upscale-canva job <jobId> [--wait] [--json]',
    '  upscale-canva upscale <inputPath> [--output <pathOrDir>] [--model <model>] [--tile <32|64|128|256|512>] [--overwrite] [--no-wait] [--caller <label>] [--reply-terminal <id>] [--json]',
    `  upscale-canva batch <input1> [input2 ...] [--output-dir <dir>] [--model <model>] [--tile <tile>] [--overwrite] [--no-wait] [--caller <label>] [--reply-terminal <id>] [--json]  (max ${MAX_BATCH})`,
    '',
    'Notes:',
    '  - All open .upscalecanva tabs and the sidebar panel mirror this single shared queue live.',
    '  - Useful for Codex/Copilot/Claude bots or terminals where the upscale-canva MCP server is not attached.',
  ].join('\n');
}

function formatJobText(job) {
  const queueLines = (job.queueEvents || []).map(ev => ev.message);
  const prefix = queueLines.length ? `${queueLines.join('\n')}\n` : '';
  if (job.status === 'completed') {
    const outputs = (job.results || [])
      .map(r => `- [${r.model}] ${r.outputPath} (${r.outputSize.join('x')}, ${r.elapsedSeconds}s)`)
      .join('\n');
    return `${prefix}업스케일 완료 (${job.originalName}, jobId: ${job.id})\n${outputs}`;
  }
  if (job.status === 'failed') {
    return `${prefix}업스케일 실패 (${job.originalName}, jobId: ${job.id}): ${job.error || '알 수 없는 오류'}`;
  }
  if (job.queuedDueToLimit && job.queueNotice) return job.queueNotice;
  return `업스케일 작업 등록됨 (${job.originalName}, jobId: ${job.id}, 상태: ${job.status}${job.queuePosition ? `, 대기 ${job.queuePosition}번째` : ''})`;
}

export async function runCli(argv, deps = {}) {
  const { command, args, flags } = parseArgs(argv);
  const out = deps.stdout || (text => process.stdout.write(`${text}\n`));
  const errOut = deps.stderr || (text => process.stderr.write(`${text}\n`));

  if (flags.help || command === 'help' || command === '-h') {
    out(usageText());
    return 0;
  }

  const pointer = deps.pointer !== undefined ? deps.pointer : readPluginPointer();
  const pluginRoot =
    deps.pluginRoot ||
    (pointer?.pluginRoot && fsSync.existsSync(pointer.pluginRoot) ? pointer.pluginRoot : resolvePluginRoot());
  const settings = deps.settings || pointer?.settings || {};
  const defaultModel = VALID_MODELS.includes(settings.defaultModel) ? settings.defaultModel : MODEL_NAMES[0];
  const defaultTile = TILES.includes(Number(settings.defaultTile)) ? Number(settings.defaultTile) : 256;

  let runtimeState = deps.runtime || null;
  const ownEngine = !deps.engine;
  const engine =
    deps.engine ||
    new UpscaleEngine({
      pluginRoot,
      role: 'client',
      maxConcurrency: clampConcurrency(settings.maxConcurrency),
      dataRoot: resolveDataRoot(settings),
      getRuntime: () => runtimeState,
    });

  if (ownEngine) await engine.init();

  const resolveRuntime = async ({ refresh = false } = {}) => {
    if (!refresh) {
      if (runtimeState?.ready) return runtimeState;
      const workerInfo = await engine.getWorkerInfo();
      if (workerInfo.alive && workerInfo.runtime?.ready) {
        runtimeState = workerInfo.runtime;
        return runtimeState;
      }
    }
    runtimeState = deps.detectRuntime
      ? await deps.detectRuntime(settings, pluginRoot)
      : await detectRuntime(settings, pluginRoot);
    return runtimeState;
  };

  const emitQueueStage = (() => {
    const seen = new Map();
    return job => {
      if (!job?.queuedDueToLimit || !Array.isArray(job.queueEvents)) return;
      let stages = seen.get(job.id);
      if (!stages) {
        stages = new Set();
        seen.set(job.id, stages);
      }
      for (const ev of job.queueEvents) {
        if (ev.stage !== 'queued' && ev.stage !== 'started') continue;
        if (stages.has(ev.stage)) continue;
        stages.add(ev.stage);
        if (!flags.json && ev.message) errOut(ev.message);
      }
    };
  })();

  try {
    if (command === 'status') {
      const runtime = await resolveRuntime({ refresh: Boolean(flags.refresh) });
      await engine.syncFromDisk({ recoverOrphans: true, emitEvents: false, triggerPump: false });
      const workerInfo = await engine.getWorkerInfo();
      const payload = {
        service: 'upscale-canva',
        transport: 'cli',
        version: PLUGIN_VERSION,
        sharedCanvasMode: 'global-worker-queue',
        queueOwner: workerInfo.alive ? 'orca-plugin-worker' : 'local-fallback',
        workerAlive: workerInfo.alive,
        connectedViews: workerInfo.connectedViews || { total: 0, editors: 0, panels: 0 },
        maxConcurrency: workerInfo.maxConcurrency,
        cliShim: cliShimPath(),
        runtime,
        queue: { ...engine.getQueueSummary(), maxConcurrency: workerInfo.maxConcurrency },
        models: MODEL_NAMES,
        defaultModel,
        defaultTile,
      };
      if (flags.json) {
        out(JSON.stringify(payload, null, 2));
      } else {
        out(
          [
            `UpscaleCanva v${PLUGIN_VERSION} (공유 워커 큐 · ${payload.queueOwner})`,
            `런타임: ${runtime?.ready ? `준비됨 (${runtime.gpu})` : `${runtime?.status || 'unknown'} — ${runtime?.error || ''}`}`,
            `열린 뷰: 총 ${payload.connectedViews.total}개 (에디터 탭 ${payload.connectedViews.editors}, 사이드바 ${payload.connectedViews.panels})`,
            `병렬 큐: 동시 최대 ${payload.maxConcurrency}건 · 처리 중 ${payload.queue.busy} · 대기 ${payload.queue.waiting} · 완료 ${payload.queue.completed}`,
          ].join('\n')
        );
      }
      return 0;
    }

    if (command === 'list') {
      await engine.syncFromDisk({ recoverOrphans: true, emitEvents: false, triggerPump: false });
      const workerInfo = await engine.getWorkerInfo();
      const limit = flags.limit ? Math.max(1, Math.min(100, Number(flags.limit) || 20)) : 20;
      const status = typeof flags.status === 'string' ? flags.status : null;
      const jobs = engine.listJobs(limit, status);
      const payload = {
        sharedCanvasMode: 'global-worker-queue',
        connectedViews: workerInfo.connectedViews || { total: 0, editors: 0, panels: 0 },
        jobs,
        queue: { ...engine.getQueueSummary(), maxConcurrency: workerInfo.maxConcurrency },
      };
      if (flags.json) {
        out(JSON.stringify(payload, null, 2));
      } else if (!jobs.length) {
        out('등록된 UpscaleCanva 작업이 없습니다.');
      } else {
        out(
          jobs
            .map(j => `${j.id} | ${j.status} | ${j.originalName} | ${j.model}${j.results?.[0]?.outputPath ? ` -> ${j.results[0].outputPath}` : ''}`)
            .join('\n')
        );
      }
      return 0;
    }

    if (command === 'job') {
      const jobId = args[0];
      if (!jobId) {
        errOut('jobId를 지정해 주세요. 예: upscale-canva job <jobId> [--wait]');
        return 2;
      }
      await engine.syncFromDisk({ recoverOrphans: true, emitEvents: false, triggerPump: false });
      let job = engine.getJob(jobId);
      if (!job) {
        errOut(`작업을 찾을 수 없습니다: ${jobId}`);
        return 1;
      }
      if (flags.wait) {
        job = await engine.waitForJob(jobId, undefined, emitQueueStage);
      }
      out(flags.json ? JSON.stringify(job, null, 2) : formatJobText(job));
      return job.status === 'failed' ? 1 : 0;
    }

    if (command === 'upscale') {
      const inputArg = args[0] || flags.input;
      if (!inputArg) {
        errOut('입력 이미지 경로를 지정해 주세요. 예: upscale-canva upscale image.png [--output out.png]');
        return 2;
      }
      await resolveRuntime({ refresh: false });
      const wait = !flags['no-wait'];
      const model = typeof flags.model === 'string' ? flags.model : defaultModel;
      const tile = flags.tile !== undefined ? Number(flags.tile) : defaultTile;
      const outputArg = flags.output || flags.out || null;
      const caller = {
        kind: 'cli',
        label: typeof flags.caller === 'string' ? flags.caller.slice(0, 60) : '세션/봇 CLI',
      };
      const queued = await engine.enqueueFilePath({
        inputPath: path.resolve(String(inputArg)),
        outputPath: outputArg ? path.resolve(String(outputArg)) : null,
        model,
        tile,
        overwrite: Boolean(flags.overwrite),
        caller,
        replyTerminalId: typeof flags['reply-terminal'] === 'string' ? flags['reply-terminal'] : null,
        preferWorkerQueue: true,
        requireWorker: !wait,
      });
      emitQueueStage(queued);
      const finalJob = wait ? await engine.waitForJob(queued.id, undefined, emitQueueStage) : queued;
      out(flags.json ? JSON.stringify(finalJob, null, 2) : formatJobText(finalJob));
      return finalJob.status === 'failed' ? 1 : 0;
    }

    if (command === 'batch') {
      if (!args.length || args.length > MAX_BATCH) {
        errOut(`1개 이상 ${MAX_BATCH}개 이하의 이미지 경로를 지정해 주세요.`);
        return 2;
      }
      await resolveRuntime({ refresh: false });
      const wait = !flags['no-wait'];
      const model = typeof flags.model === 'string' ? flags.model : defaultModel;
      const tile = flags.tile !== undefined ? Number(flags.tile) : defaultTile;
      const outDir = flags['output-dir'] || flags.output ? path.resolve(String(flags['output-dir'] || flags.output)) : null;
      const caller = {
        kind: 'cli',
        label: typeof flags.caller === 'string' ? flags.caller.slice(0, 60) : '세션/봇 CLI 배치',
      };
      const queuedJobs = [];
      for (const p of args) {
        const queued = await engine.enqueueFilePath({
          inputPath: path.resolve(String(p)),
          outputPath: outDir,
          model,
          tile,
          overwrite: Boolean(flags.overwrite),
          caller,
          replyTerminalId: typeof flags['reply-terminal'] === 'string' ? flags['reply-terminal'] : null,
          preferWorkerQueue: true,
          requireWorker: !wait,
        });
        emitQueueStage(queued);
        queuedJobs.push(queued);
      }
      const results = wait
        ? await Promise.all(queuedJobs.map(j => engine.waitForJob(j.id, undefined, emitQueueStage)))
        : queuedJobs;
      const failedCount = results.filter(j => j.status === 'failed').length;
      const payload = { jobs: results, total: results.length, failed: failedCount };
      out(flags.json ? JSON.stringify(payload, null, 2) : results.map(formatJobText).join('\n'));
      return failedCount > 0 && failedCount === results.length ? 1 : 0;
    }

    errOut(`알 수 없는 명령입니다: ${command}\n\n${usageText()}`);
    return 2;
  } catch (err) {
    errOut(err instanceof Error ? err.message : String(err));
    return 1;
  } finally {
    if (ownEngine) await engine.shutdown();
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  runCli(process.argv.slice(2))
    .then(code => {
      process.exit(code);
    })
    .catch(err => {
      process.stderr.write(`[upscale-canva cli] fatal: ${err instanceof Error ? err.stack || err.message : err}\n`);
      process.exit(1);
    });
}
