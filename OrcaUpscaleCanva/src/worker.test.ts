import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assert, mockHost, mountWorker, test } from 'orca/testing';
import { UpscaleEngine } from './engine.mjs';
import { GpuFileLock } from './gpu-lock.mjs';
import { createStdioMcpHandler } from './mcp-stdio.mjs';
import * as workerMain from './worker.mjs';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

async function makeTempDir(prefix: string) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

function createFakeProcessRunner(hooks: { onGpuStart?: () => void; onGpuEnd?: () => void; delayMs?: number } = {}) {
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

test('worker activates in zero-port stdio MCP mode with zero host refusals', async () => {
  const prevTestEnv = process.env.ORCA_PLUGIN_TEST;
  process.env.ORCA_PLUGIN_TEST = '1';
  const tempData = await makeTempDir('orca-uc-worker-');
  const host = mockHost({
    settings: {
      runtimeRoot: path.join(tempData, 'missing-runtime'),
      dataRoot: path.join(tempData, 'data'),
      defaultModel: 'RealESRGAN_x2plus',
      defaultTile: 256,
      notifyOnComplete: false,
    },
  });
  const worker = await mountWorker(workerMain, { host });
  try {
    const state = (await worker.request('studio.state')) as Record<string, any>;
    assert.equal(state.maxQueued, 8);
    assert.equal(state.defaultModel, 'RealESRGAN_x2plus');
    assert.equal(state.mcp.transport, 'stdio');
    assert.equal(state.mcp.mode, 'on-demand');
    assert.equal(state.runtime.status, 'needs_setup');
    assert.deepEqual(state.jobs, []);

    const statusText = (await worker.command('upscale-canva.status')) as string;
    assert.match(statusText, /stdio/);

    const clearText = (await worker.command('upscale-canva.clearCompleted')) as string;
    assert.match(clearText, /0건/);

    assert.deepEqual(worker.refusals, []);
  } finally {
    await worker.deactivate();
    process.env.ORCA_PLUGIN_TEST = prevTestEnv;
    await fs.rm(tempData, { recursive: true, force: true });
  }
});

test('GpuFileLock recovers stale locks left by dead PIDs and serializes concurrent holders', async () => {
  const tempDir = await makeTempDir('orca-uc-lock-');
  const lockPath = path.join(tempDir, 'gpu.lock');
  try {
    // Seed a stale lock with a dead PID
    await fs.writeFile(
      lockPath,
      JSON.stringify({ token: 'dead', pid: 999999, acquiredAt: Date.now() - 120_000, heartbeatAt: Date.now() - 120_000 }),
      'utf8'
    );
    const lock = new GpuFileLock(lockPath, { pollMs: 20, staleMs: 5000 });
    const h1 = await lock.acquire({ jobId: 'job-1', ownerId: 'owner-1' });
    let secondAcquired = false;
    const p2 = lock.acquire({ jobId: 'job-2', ownerId: 'owner-2' }).then(h2 => {
      secondAcquired = true;
      return h2;
    });
    await new Promise(r => setTimeout(r, 60));
    assert.equal(secondAcquired, false);
    await h1.release();
    const h2 = await p2;
    assert.equal(secondAcquired, true);
    await h2.release();
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('two engines sharing dataRoot serialize GPU via file lock and sync bot jobs live to UI worker', async () => {
  const tempDir = await makeTempDir('orca-uc-shared-');
  const dataRoot = path.join(tempDir, 'data');
  const pluginRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const srcA = path.join(tempDir, 'panel-art.png');
  const srcB = path.join(tempDir, 'bot-art.png');
  await fs.writeFile(srcA, TINY_PNG);
  await fs.writeFile(srcB, TINY_PNG);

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
  const runner = createFakeProcessRunner({
    delayMs: 80,
    onGpuStart: () => {
      concurrentGpu++;
      if (concurrentGpu > maxConcurrentGpu) maxConcurrentGpu = concurrentGpu;
    },
    onGpuEnd: () => {
      concurrentGpu--;
    },
  });

  const uiEngine = new UpscaleEngine({
    pluginRoot,
    dataRoot,
    ownerId: 'ui-worker',
    getRuntime: () => runtime,
    processRunner: runner,
    checkDiskSpace: false,
  });
  const botEngine = new UpscaleEngine({
    pluginRoot,
    dataRoot,
    ownerId: 'bot-mcp-stdio',
    getRuntime: () => runtime,
    processRunner: runner,
    checkDiskSpace: false,
  });

  try {
    await uiEngine.init();
    await botEngine.init();

    const externalFinished: string[] = [];
    uiEngine.on('externalJobFinished', ({ job }) => externalFinished.push(job.id));

    const [jobUi, jobBot] = await Promise.all([
      uiEngine.enqueueFilePath({ inputPath: srcA, model: 'RealESRGAN_x2plus', tile: 256, caller: { kind: 'panel', label: '패널' } }),
      botEngine.enqueueFilePath({ inputPath: srcB, model: 'RealESRGAN_x2plus', tile: 256, caller: { kind: 'mcp', label: '봇 A' } }),
    ]);

    const [doneUi, doneBot] = await Promise.all([
      uiEngine.waitForJob(jobUi.id),
      botEngine.waitForJob(jobBot.id),
    ]);
    assert.equal(doneUi.status, 'completed');
    assert.equal(doneBot.status, 'completed');
    // Crucial: file lock guaranteed strictly 1 GPU inference at a time across both engines
    assert.equal(maxConcurrentGpu, 1);

    // Syncing UI engine from disk discovers the bot job live and fires externalJobFinished
    await uiEngine.syncFromDisk({ recoverOrphans: true, emitEvents: true });
    assert.ok(uiEngine.getJob(jobBot.id));
    assert.equal(uiEngine.getJob(jobBot.id)?.caller.label, '봇 A');
    assert.ok(externalFinished.includes(jobBot.id));
  } finally {
    await uiEngine.shutdown();
    await botEngine.shutdown();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('on-demand stdio MCP handler executes upscale_image and returns output path directly', async () => {
  const tempDir = await makeTempDir('orca-uc-mcp-stdio-');
  const pluginRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const sourceImage = path.join(tempDir, 'hero.png');
  const requestedOut = path.join(tempDir, 'out', 'hero_2x.png');
  await fs.writeFile(sourceImage, TINY_PNG);

  const runtime = {
    ready: true,
    status: 'ready',
    runtimeRoot: tempDir,
    dataRoot: path.join(tempDir, 'data'),
    pythonPath: 'python',
    modelsDir: path.join(tempDir, 'models'),
    gpu: 'NVIDIA GeForce RTX 4090',
    gpuShort: 'RTX 4090',
  };
  const engine = new UpscaleEngine({
    pluginRoot,
    dataRoot: path.join(tempDir, 'data'),
    getRuntime: () => runtime,
    processRunner: createFakeProcessRunner(),
    checkDiskSpace: false,
  });
  await engine.init();

  const handle = createStdioMcpHandler({
    engine,
    getRuntime: () => runtime,
    refreshRuntime: async () => runtime,
    getSettings: async () => ({ defaultModel: 'RealESRGAN_x2plus', defaultTile: 256 }),
    startSetup: async () => ({ ok: true }),
  });

  try {
    const init = (await handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test-bot', version: '1.0' } },
    })) as Record<string, any>;
    assert.equal(init.result.serverInfo.name, 'upscale-canva');

    const list = (await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })) as Record<string, any>;
    const toolNames = list.result.tools.map((t: any) => t.name);
    assert.ok(toolNames.includes('upscale_image'));
    assert.ok(toolNames.includes('upscale_batch'));

    const call = (await handle({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'upscale_image',
        arguments: {
          inputPath: sourceImage,
          outputPath: requestedOut,
          model: 'RealESRGAN_x2plus',
          callerLabel: '테스트 봇',
          wait: true,
        },
      },
    })) as Record<string, any>;
    assert.equal(call.result.isError, false);
    assert.equal(call.result.structuredContent.status, 'completed');
    assert.equal(call.result.structuredContent.results[0].outputPath, requestedOut);
    const outStat = await fs.stat(requestedOut);
    assert.equal(outStat.size, TINY_PNG.length);
  } finally {
    await engine.shutdown();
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
  assert.ok(lines[1].result.tools.some((t: any) => t.name === 'upscale_image'));
});
