import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assert, mockHost, mountWorker, test } from 'orca/testing';
import { runCli } from './cli.mjs';
import { CHUNK_RAW_BYTES } from './constants.mjs';
import { UpscaleEngine } from './engine.mjs';
import { GpuFileLock, GpuSlotPool } from './gpu-lock.mjs';
import { createStdioMcpHandler } from './mcp-stdio.mjs';
import { candidateRuntimeRoots } from './runtime.mjs';
import * as workerMain from './worker.mjs';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

async function makeTempDir(prefix: string) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

function createFakeProcessRunner(
  hooks: { onGpuStart?: () => void; onGpuEnd?: () => void; delayMs?: number; waitGate?: () => Promise<void> } = {}
) {
  return async (_exe: string, args: string[], opts: { onLine?: (line: string, stream: string) => void } = {}) => {
    const joined = args.join(' ');
    if (joined.includes('image_check.py')) {
      const previewPath = args[args.length - 1];
      await fs.mkdir(path.dirname(previewPath), { recursive: true });
      await fs.writeFile(previewPath, TINY_PNG);
      const out = JSON.stringify({ size: [64, 64], format: 'PNG', hasAlpha: true, hasICC: true });
      opts.onLine?.(out, 'stdout');
      return { code: 0, signal: null, stdout: `${out}\n`, stderr: '' };
    }
    if (joined.includes('upscale.py')) {
      hooks.onGpuStart?.();
      try {
        if (hooks.waitGate) await hooks.waitGate();
        if (hooks.delayMs) await new Promise(r => setTimeout(r, hooks.delayMs));
        const outIdx = args.indexOf('--output');
        const modelIdx = args.indexOf('--model');
        const tileIdx = args.indexOf('--tile');
        const outDir = args[outIdx + 1];
        const modelArg = args[modelIdx + 1];
        const tileArg = Number(args[tileIdx + 1] || 256);
        await fs.mkdir(outDir, { recursive: true });
        const models = modelArg === 'both' ? ['RealESRGAN_x2plus', 'RealESRGAN_x4plus_anime_6B'] : [modelArg];
        const lines: string[] = [];
        for (const m of models) {
          const outFile = path.join(outDir, `result__${m}__2x.png`);
          await fs.writeFile(outFile, TINY_PNG);
          const rec = {
            status: 'success',
            output: outFile,
            input_size: [64, 64],
            native_ai_size: m.includes('x4') ? [256, 256] : [128, 128],
            output_size: [128, 128],
            model: m,
            device: 'cuda:0',
            gpu: 'NVIDIA GeForce RTX 4090',
            cuda_forward_calls: 1,
            elapsed_seconds: 0.42,
            icc_preserved: true,
            alpha: 'Lanczos 2x, separate from RGB AI',
            tile_used: tileArg,
            oom_retries: [],
          };
          const line = JSON.stringify(rec);
          lines.push(line);
          opts.onLine?.(line, 'stdout');
        }
        return { code: 0, signal: null, stdout: `${lines.join('\n')}\n`, stderr: '' };
      } finally {
        hooks.onGpuEnd?.();
      }
    }
    return { code: 0, signal: null, stdout: '', stderr: '' };
  };
}

test('worker activates with parallel queue (1-8 configurable) and zero host refusals', async () => {
  const prevTestEnv = process.env.ORCA_PLUGIN_TEST;
  process.env.ORCA_PLUGIN_TEST = '1';
  const tempData = await makeTempDir('orca-uc-worker-');
  const host = mockHost({
    settings: {
      runtimeRoot: path.join(tempData, 'missing-runtime'),
      dataRoot: path.join(tempData, 'data'),
      defaultModel: 'RealESRGAN_x2plus',
      defaultTile: 256,
      maxConcurrency: 6,
      notifyOnComplete: false,
    },
  });
  const worker = await mountWorker(workerMain, { host });
  try {
    const state = (await worker.request('studio.state')) as Record<string, any>;
    assert.equal(state.maxQueued, 32);
    assert.equal(state.maxConcurrency, 6);
    assert.equal(state.mcp.transport, 'stdio');
    assert.equal(state.mcp.mode, 'worker-queue');
    assert.equal(state.runtime.status, 'needs_setup');

    const statusText = (await worker.command('upscale-canva.status')) as string;
    assert.match(statusText, /최대 동시 6건/);

    const updatedState = (await worker.request('settings.update', { maxConcurrency: 4 })) as Record<string, any>;
    assert.equal(updatedState.maxConcurrency, 4);
    assert.equal(host.data().settings.maxConcurrency, 4);
    assert.deepEqual(worker.refusals, []);
  } finally {
    await worker.deactivate();
    process.env.ORCA_PLUGIN_TEST = prevTestEnv;
    await fs.rm(tempData, { recursive: true, force: true });
  }
});

test('GpuSlotPool allows up to maxConcurrency parallel holders and recovers dead-PID locks', async () => {
  const tempDir = await makeTempDir('orca-uc-slots-');
  const slotsDir = path.join(tempDir, 'slots');
  await fs.mkdir(slotsDir, { recursive: true });
  try {
    // Seed a stale lock in slot 0 from a dead PID
    await fs.writeFile(
      path.join(slotsDir, 'slot-0.lock'),
      JSON.stringify({ token: 'dead', pid: 999999, acquiredAt: Date.now() - 120_000, heartbeatAt: Date.now() - 120_000 }),
      'utf8'
    );
    const pool = new GpuSlotPool(slotsDir, { maxConcurrency: 2, pollMs: 20, staleMs: 5000 });
    const h0 = await pool.acquire({ jobId: 'j0', ownerId: 'o0' });
    const h1 = await pool.acquire({ jobId: 'j1', ownerId: 'o1' });
    assert.notEqual(h0.slot, h1.slot);

    let thirdAcquired = false;
    const p2 = pool.acquire({ jobId: 'j2', ownerId: 'o2' }).then(h2 => {
      thirdAcquired = true;
      return h2;
    });
    await new Promise(r => setTimeout(r, 60));
    assert.equal(thirdAcquired, false);

    await h0.release();
    const h2 = await p2;
    assert.equal(thirdAcquired, true);
    await h1.release();
    await h2.release();

    // Also verify single GpuFileLock basic acquisition
    const singleLock = new GpuFileLock(path.join(tempDir, 'single.lock'), { pollMs: 20 });
    const s = await singleLock.acquire({ jobId: 's1' });
    await s.release();
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('plugin worker executes up to maxConcurrency=2 jobs in parallel and finishes async wait=false bot jobs after client exits', async () => {
  const tempDir = await makeTempDir('orca-uc-parallel-');
  const dataRoot = path.join(tempDir, 'data');
  const pluginRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const srcs = await Promise.all(
    [1, 2, 3].map(async i => {
      const f = path.join(tempDir, `art-${i}.png`);
      await fs.writeFile(f, TINY_PNG);
      return f;
    })
  );
  const asyncBotOut = path.join(tempDir, 'out', 'art-3_2x.png');

  const runtime = {
    ready: true,
    status: 'ready',
    runtimeRoot: tempDir,
    pythonPath: 'python',
    modelsDir: path.join(tempDir, 'models'),
    gpu: 'NVIDIA GeForce RTX 4090',
    gpuShort: 'RTX 4090',
  };

  let concurrentGpu = 0;
  let maxConcurrentGpu = 0;
  let releaseBatch!: () => void;
  const batchGate = new Promise<void>(resolve => { releaseBatch = resolve; });
  const runner = createFakeProcessRunner({
    onGpuStart: () => {
      concurrentGpu++;
      if (concurrentGpu > maxConcurrentGpu) maxConcurrentGpu = concurrentGpu;
      if (concurrentGpu >= 2) releaseBatch();
    },
    waitGate: async () => {
      if (maxConcurrentGpu < 2) await batchGate;
    },
    onGpuEnd: () => {
      concurrentGpu--;
    },
  });

  // Plugin worker owns and executes the parallel GPU queue (maxConcurrency = 2)
  const workerEngine = new UpscaleEngine({
    pluginRoot,
    dataRoot,
    role: 'worker',
    maxConcurrency: 2,
    ownerId: 'plugin-worker',
    getRuntime: () => runtime,
    processRunner: runner,
    checkDiskSpace: false,
  });

  // Bot stdio MCP client submits async wait=false jobs and immediately exits!
  const botClient = new UpscaleEngine({
    pluginRoot,
    dataRoot,
    role: 'client',
    ownerId: 'ephemeral-bot-stdio',
    getRuntime: () => runtime,
    processRunner: runner,
    checkDiskSpace: false,
  });

  try {
    await workerEngine.init();
    await workerEngine.startWorkerHeartbeat();
    workerEngine.startWatching();
    await botClient.init();

    const mcpHandle = createStdioMcpHandler({
      engine: botClient,
      getRuntime: () => runtime,
      refreshRuntime: async () => runtime,
      getSettings: async () => ({ defaultModel: 'RealESRGAN_x2plus', defaultTile: 256, maxConcurrency: 2 }),
      startSetup: async () => ({ ok: true }),
    });

    // Bot submits 3 jobs asynchronously (wait: false)
    const r1 = (await mcpHandle({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'upscale_image', arguments: { inputPath: srcs[0], wait: false, callerLabel: '봇 A' } },
    })) as Record<string, any>;
    const r2 = (await mcpHandle({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'upscale_image', arguments: { inputPath: srcs[1], wait: false, callerLabel: '봇 B' } },
    })) as Record<string, any>;
    const r3 = (await mcpHandle({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'upscale_image', arguments: { inputPath: srcs[2], outputPath: asyncBotOut, wait: false, callerLabel: '봇 C' } },
    })) as Record<string, any>;

    assert.equal(r1.result.isError, false);
    assert.equal(r2.result.isError, false);
    assert.equal(r3.result.isError, false);
    assert.equal(r1.result.structuredContent.status, 'queued');
    assert.equal(r3.result.structuredContent.dispatchMode, 'worker');

    // Immediately shut down the stdio client (simulating ephemeral MCP process exit!)
    await botClient.shutdown();

    // Plugin worker must still pick up & finish ALL 3 jobs in parallel (concurrency = 2)
    await workerEngine.syncFromDisk({ recoverOrphans: true, emitEvents: true, triggerPump: true });
    const [d1, d2, d3] = await Promise.all([
      workerEngine.waitForJob(r1.result.structuredContent.id),
      workerEngine.waitForJob(r2.result.structuredContent.id),
      workerEngine.waitForJob(r3.result.structuredContent.id),
    ]);
    assert.equal(d1.status, 'completed');
    assert.equal(d2.status, 'completed');
    assert.equal(d3.status, 'completed');
    assert.equal(maxConcurrentGpu, 2);

    // Verify requested outputPath was delivered even after bot client exited
    const outStat = await fs.stat(asyncBotOut);
    assert.equal(outStat.size, TINY_PNG.length);
  } finally {
    await workerEngine.shutdown();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('overflow requests beyond maxConcurrency notify caller exactly once when queued and once when processing starts', async () => {
  const tempDir = await makeTempDir('orca-uc-queue-notify-');
  const dataRoot = path.join(tempDir, 'data');
  const pluginRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const srcs = await Promise.all(
    [1, 2, 3].map(async i => {
      const f = path.join(tempDir, `q-${i}.png`);
      await fs.writeFile(f, TINY_PNG);
      return f;
    })
  );

  const runtime = {
    ready: true,
    status: 'ready',
    runtimeRoot: tempDir,
    pythonPath: 'python',
    modelsDir: path.join(tempDir, 'models'),
    gpu: 'NVIDIA GeForce RTX 4090',
    gpuShort: 'RTX 4090',
  };
  let startedCount = 0;
  let releaseFirstTwo!: () => void;
  const holdFirstTwo = new Promise<void>(resolve => { releaseFirstTwo = resolve; });
  const runner = createFakeProcessRunner({
    waitGate: async () => {
      const idx = ++startedCount;
      if (idx <= 2) await holdFirstTwo;
    },
  });

  const workerEngine = new UpscaleEngine({
    pluginRoot,
    dataRoot,
    role: 'worker',
    maxConcurrency: 2,
    ownerId: 'notify-worker',
    getRuntime: () => runtime,
    processRunner: runner,
    checkDiskSpace: false,
  });
  const botClient = new UpscaleEngine({
    pluginRoot,
    dataRoot,
    role: 'client',
    ownerId: 'notify-bot',
    getRuntime: () => runtime,
    processRunner: runner,
    checkDiskSpace: false,
  });

  const mcpNotifications: Array<Record<string, any>> = [];
  const workerQueueEvents: Array<{ stage: string; jobId: string; message: string }> = [];

  try {
    await workerEngine.init();
    await workerEngine.startWorkerHeartbeat();
    workerEngine.startWatching();
    workerEngine.on('queueEvent', ({ stage, event, job }) => {
      workerQueueEvents.push({ stage, jobId: job.id, message: event.message });
    });

    await botClient.init();
    const mcpHandle = createStdioMcpHandler({
      engine: botClient,
      getRuntime: () => runtime,
      refreshRuntime: async () => runtime,
      getSettings: async () => ({ defaultModel: 'RealESRGAN_x2plus', defaultTile: 256, maxConcurrency: 2 }),
      startSetup: async () => ({ ok: true }),
      notify: msg => {
        mcpNotifications.push(msg);
        if (msg?.method === 'notifications/message' && msg?.params?.data?.stage === 'queued') {
          releaseFirstTwo();
        }
      },
    });

    // Fill 2 parallel slots first
    const r1 = (await mcpHandle({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'upscale_image', arguments: { inputPath: srcs[0], wait: false, callerLabel: '봇 1' } },
    })) as Record<string, any>;
    const r2 = (await mcpHandle({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'upscale_image', arguments: { inputPath: srcs[1], wait: false, callerLabel: '봇 2' } },
    })) as Record<string, any>;
    assert.equal(r1.result.isError, false);
    assert.equal(r2.result.isError, false);
    await workerEngine.syncFromDisk({ recoverOrphans: true, emitEvents: true, triggerPump: true });

    // 3rd request exceeds maxConcurrency=2 -> waits in queue, then promotes to running -> completes
    const thirdRes = (await mcpHandle({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'upscale_image',
        _meta: { progressToken: 'tok-3' },
        arguments: { inputPath: srcs[2], wait: true, callerLabel: '봇 3' },
      },
    })) as Record<string, any>;

    assert.equal(thirdRes.result.isError, false);
    const job3 = thirdRes.result.structuredContent;
    assert.equal(job3.status, 'completed');
    assert.equal(job3.queuedDueToLimit, true);
    assert.deepEqual(
      job3.queueEvents.map((e: any) => e.stage),
      ['queued', 'started']
    );

    // Check MCP notifications/message for job3: EXACTLY 1 queued + 1 started
    const msgEvents = mcpNotifications
      .filter(n => n.method === 'notifications/message' && n.params?.data?.jobId === job3.id)
      .map(n => n.params.data.stage);
    assert.deepEqual(msgEvents, ['queued', 'started']);

    // Check MCP notifications/progress for progressToken 'tok-3': EXACTLY 2 (progress 0 -> queued, progress 1 -> started)
    const progEvents = mcpNotifications
      .filter(n => n.method === 'notifications/progress' && n.params?.progressToken === 'tok-3')
      .map(n => n.params.progress);
    assert.deepEqual(progEvents, [0, 1]);

    // Check worker-side queueEvents for job3 (used for replyTerminalId delivery): started event fired once
    const workerStarted = workerQueueEvents.filter(e => e.jobId === job3.id && e.stage === 'started');
    assert.equal(workerStarted.length, 1);
  } finally {
    releaseFirstTwo();
    await botClient.shutdown();
    await workerEngine.shutdown();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('mcp-stdio.mjs responds cleanly over real child-process stdin/stdout with no HTTP ports', async () => {
  const pluginRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const script = path.join(pluginRoot, 'src', 'mcp-stdio.mjs');
  const child = spawn(process.execPath, [script], {
    cwd: pluginRoot,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => { out += chunk; });

  const reqs = [
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
  ].join('\n') + '\n';
  child.stdin.end(reqs);

  const code = await new Promise<number | null>(resolve => child.once('close', resolve));
  assert.equal(code, 0);
  const lines = out.trim().split(/\r?\n/).map(l => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].result.serverInfo.name, 'upscale-canva');
  assert.match(lines[0].result.instructions, /shared/i);
  assert.ok(lines[1].result.tools.some((t: any) => t.name === 'upscale_image'));
});

test('worker heartbeat caches runtime and connectedViews so MCP and CLI reuse it instantly without redundant Python diagnostics', async () => {
  const tempDir = await makeTempDir('orca-uc-fast-cli-');
  const dataRoot = path.join(tempDir, 'data');
  const pluginRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const srcImg = path.join(tempDir, 'hero.png');
  const cliOut = path.join(tempDir, 'hero-2x.png');
  await fs.writeFile(srcImg, TINY_PNG);

  const runtime = {
    ready: true,
    status: 'ready',
    runtimeRoot: tempDir,
    pythonPath: 'python',
    modelsDir: path.join(tempDir, 'models'),
    gpu: 'NVIDIA GeForce RTX 4090',
    gpuShort: 'RTX 4090',
  };
  const runner = createFakeProcessRunner({ delayMs: 25 });

  const workerEngine = new UpscaleEngine({
    pluginRoot,
    dataRoot,
    role: 'worker',
    maxConcurrency: 4,
    ownerId: 'fast-worker',
    getRuntime: () => runtime,
    getConnectedViews: () => ({ total: 2, editors: 1, panels: 1 }),
    processRunner: runner,
    checkDiskSpace: false,
  });

  const clientEngine = new UpscaleEngine({
    pluginRoot,
    dataRoot,
    role: 'client',
    ownerId: 'fast-client',
    getRuntime: () => cachedClientRuntime,
    processRunner: runner,
    checkDiskSpace: false,
  });
  let cachedClientRuntime: any = null;
  let refreshCalls = 0;

  try {
    await workerEngine.init();
    await workerEngine.startWorkerHeartbeat();
    workerEngine.startWatching();
    await clientEngine.init();

    const mcpHandle = createStdioMcpHandler({
      engine: clientEngine,
      getRuntime: () => cachedClientRuntime,
      setRuntime: next => {
        cachedClientRuntime = next;
      },
      refreshRuntime: async () => {
        refreshCalls++;
        cachedClientRuntime = runtime;
        return runtime;
      },
      getSettings: async () => ({ defaultModel: 'RealESRGAN_x2plus', defaultTile: 256, maxConcurrency: 4 }),
      startSetup: async () => ({ ok: true }),
    });

    const statusRes = (await mcpHandle({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'get_upscale_status', arguments: {} },
    })) as Record<string, any>;

    assert.equal(refreshCalls, 0);
    assert.equal(statusRes.result.structuredContent.sharedCanvasMode, 'global-worker-queue');
    assert.deepEqual(statusRes.result.structuredContent.connectedViews, { total: 2, editors: 1, panels: 1 });
    assert.equal(statusRes.result.structuredContent.runtime.gpuShort, 'RTX 4090');

    // Run CLI fallback against the exact same live worker queue
    const cliStdout: string[] = [];
    const cliEngine = new UpscaleEngine({
      pluginRoot,
      dataRoot,
      role: 'client',
      ownerId: 'cli-client',
      getRuntime: () => runtime,
      processRunner: runner,
      checkDiskSpace: false,
    });
    await cliEngine.init();
    try {
      const codeStatus = await runCli(['status', '--json'], {
        engine: cliEngine,
        pluginRoot,
        settings: { defaultModel: 'RealESRGAN_x2plus', defaultTile: 256, maxConcurrency: 4 },
        stdout: s => cliStdout.push(s),
        detectRuntime: async () => {
          throw new Error('should reuse worker cached runtime');
        },
      });
      assert.equal(codeStatus, 0);
      const parsedStatus = JSON.parse(cliStdout.join('\n'));
      assert.equal(parsedStatus.sharedCanvasMode, 'global-worker-queue');
      assert.equal(parsedStatus.connectedViews.editors, 1);

      cliStdout.length = 0;
      const codeUp = await runCli(['upscale', srcImg, '--output', cliOut, '--caller', 'Codex 봇', '--json'], {
        engine: cliEngine,
        pluginRoot,
        settings: { defaultModel: 'RealESRGAN_x2plus', defaultTile: 256, maxConcurrency: 4 },
        stdout: s => cliStdout.push(s),
        detectRuntime: async () => {
          throw new Error('should reuse worker cached runtime');
        },
      });
      assert.equal(codeUp, 0);
      const parsedJob = JSON.parse(cliStdout.join('\n'));
      assert.equal(parsedJob.status, 'completed');
      assert.equal(parsedJob.results[0].outputPath, cliOut);
      const outStat = await fs.stat(cliOut);
      assert.equal(outStat.size, TINY_PNG.length);
    } finally {
      await cliEngine.shutdown();
    }

    // Verify self-describing .upscalecanva template JSON
    const tplRaw = await fs.readFile(path.join(pluginRoot, 'templates', 'studio.upscalecanva'), 'utf8');
    const tpl = JSON.parse(tplRaw);
    assert.equal(tpl.app, 'UpscaleCanva');
    assert.equal(tpl.mode, 'shared-worker-queue');
  } finally {
    await clientEngine.shutdown();
    await workerEngine.shutdown();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('chunked upload and image download keep every RPC message well under 256 KiB isolated-frame limit', async () => {
  assert.ok(CHUNK_RAW_BYTES <= 128 * 1024, `CHUNK_RAW_BYTES (${CHUNK_RAW_BYTES}) must stay <= 128 KiB`);
  const encodedSize = Math.ceil(CHUNK_RAW_BYTES / 3) * 4;
  assert.ok(encodedSize < 200 * 1024, `Base64 chunk (${encodedSize}) must stay comfortably below 256 KiB`);

  const tempDir = await makeTempDir('orca-uc-chunk-');
  const dataRoot = path.join(tempDir, 'data');
  const pluginRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const runtime = {
    ready: true,
    status: 'ready',
    runtimeRoot: tempDir,
    pythonPath: 'python',
    modelsDir: path.join(tempDir, 'models'),
    gpu: 'NVIDIA GeForce RTX 4090',
    gpuShort: 'RTX 4090',
  };
  const engine = new UpscaleEngine({
    pluginRoot,
    dataRoot,
    role: 'worker',
    maxConcurrency: 2,
    getRuntime: () => runtime,
    processRunner: createFakeProcessRunner({ delayMs: 10 }),
    checkDiskSpace: false,
  });

  try {
    await engine.init();
    // Create a ~300 KiB payload split into CHUNK_RAW_BYTES pieces
    const bigPayload = Buffer.concat([TINY_PNG, Buffer.alloc(300 * 1024, 0x42)]);
    const { uploadId } = await engine.beginUpload({
      name: 'large-art.png',
      model: 'RealESRGAN_x2plus',
      tile: 256,
      totalBytes: bigPayload.length,
    });
    let chunksSent = 0;
    for (let offset = 0; offset < bigPayload.length; offset += CHUNK_RAW_BYTES) {
      const slice = bigPayload.subarray(offset, Math.min(bigPayload.length, offset + CHUNK_RAW_BYTES));
      const b64 = slice.toString('base64');
      assert.ok(b64.length < 200 * 1024);
      await engine.appendUploadChunk({ uploadId, dataBase64: b64 });
      chunksSent++;
    }
    assert.ok(chunksSent >= 3);
    const committed = await engine.commitUpload({ uploadId });
    const done = await engine.waitForJob(committed.id);
    assert.equal(done.status, 'completed');

    const info = await engine.getImageInfo({ jobId: done.id, kind: 'original', resultIndex: 0 });
    assert.equal(info.size, bigPayload.length);
    assert.equal(info.chunkSize, CHUNK_RAW_BYTES);
    const reassembled: Buffer[] = [];
    let readOffset = 0;
    while (true) {
      const part = await engine.readImageChunk({
        jobId: done.id,
        kind: 'original',
        resultIndex: 0,
        offset: readOffset,
        length: info.chunkSize,
      });
      assert.ok(part.dataBase64.length < 200 * 1024);
      if (part.bytesRead > 0) {
        reassembled.push(Buffer.from(part.dataBase64, 'base64'));
        readOffset += part.bytesRead;
      }
      if (part.done || part.bytesRead === 0) break;
    }
    assert.equal(Buffer.concat(reassembled).equals(bigPayload), true);
  } finally {
    await engine.shutdown();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('runtime discovery is strictly self-contained with zero hardcoded legacy dev paths', () => {
  const prevEnv = process.env.ORCA_UPSCALE_RUNTIME_ROOT;
  delete process.env.ORCA_UPSCALE_RUNTIME_ROOT;
  try {
    const roots = candidateRuntimeRoots('');
    assert.equal(roots.length, 1);
    assert.equal(roots[0].source, 'managed');
    assert.equal(
      roots.some(r => /MazeLineGit[\\/]+Upscaler|[\\/]+Upscaler$/i.test(r.dir)),
      false
    );
  } finally {
    if (prevEnv !== undefined) process.env.ORCA_UPSCALE_RUNTIME_ROOT = prevEnv;
  }
});
