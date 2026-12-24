import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assert, mockHost, mountWorker, test } from 'orca/testing';
import { UpscaleEngine } from './engine.mjs';
import { createMcpServer } from './mcp-server.mjs';
import * as workerMain from './worker.mjs';

// Minimal valid 1x1 PNG bytes for deterministic mock tests
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

async function makeTempDir(prefix: string) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

function createFakeProcessRunner() {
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
    }
    return { code: 0, signal: null, stdout: '', stderr: '' };
  };
}

test('worker activates, serves studio.state and commands with zero host refusals', async () => {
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
      mcpPort: 47861,
    },
  });
  const worker = await mountWorker(workerMain, { host });
  try {
    const state = (await worker.request('studio.state')) as Record<string, any>;
    assert.equal(state.maxQueued, 8);
    assert.equal(state.defaultModel, 'RealESRGAN_x2plus');
    assert.equal(state.runtime.status, 'needs_setup');
    assert.deepEqual(state.jobs, []);

    const statusText = (await worker.command('upscale-canva.status')) as string;
    assert.match(statusText, /UpscaleCanva/);

    const clearText = (await worker.command('upscale-canva.clearCompleted')) as string;
    assert.match(clearText, /0건/);

    assert.deepEqual(worker.refusals, []);
  } finally {
    await worker.deactivate();
    process.env.ORCA_PLUGIN_TEST = prevTestEnv;
    await fs.rm(tempData, { recursive: true, force: true });
  }
});

test('engine handles chunked panel upload, GPU queue, chunked result read, and history deletion', async () => {
  const tempDir = await makeTempDir('orca-uc-engine-');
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
    dataRoot: path.join(tempDir, 'data'),
    getRuntime: () => runtime,
    processRunner: createFakeProcessRunner(),
    checkDiskSpace: false,
  });
  try {
    await engine.init();
    const { uploadId } = await engine.beginUpload({
      name: 'character.png',
      model: 'both',
      tile: 256,
      totalBytes: TINY_PNG.length,
    });
    await engine.appendUploadChunk({ uploadId, dataBase64: TINY_PNG.toString('base64') });
    const queued = await engine.commitUpload({ uploadId });
    assert.equal(queued.originalName, 'character.png');
    assert.equal(queued.model, 'both');

    const completed = await engine.waitForJob(queued.id);
    assert.equal(completed.status, 'completed');
    assert.equal(completed.results.length, 2);
    assert.deepEqual(completed.results[0].outputSize, [128, 128]);

    const info = await engine.getImageInfo({ jobId: completed.id, kind: 'result', resultIndex: 0 });
    assert.equal(info.mimeType, 'image/png');
    assert.equal(info.size, TINY_PNG.length);
    const chunk = await engine.readImageChunk({ jobId: completed.id, kind: 'result', resultIndex: 0, offset: 0 });
    assert.equal(chunk.done, true);
    assert.deepEqual(Buffer.from(chunk.dataBase64, 'base64'), TINY_PNG);

    // Delete history entry; disk file stays preserved
    await engine.deleteJob(completed.id);
    assert.equal(engine.getJob(completed.id), null);
    const stat = await fs.stat(completed.results[0].storedOutputPath);
    assert.equal(stat.isFile(), true);
  } finally {
    await engine.shutdown();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('embedded MCP Streamable HTTP server executes upscale_image and returns output path to caller', async () => {
  const tempDir = await makeTempDir('orca-uc-mcp-');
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

  const mcp = createMcpServer({
    engine,
    getRuntime: () => runtime,
    refreshRuntime: async () => runtime,
    getSettings: async () => ({ defaultModel: 'RealESRGAN_x2plus', defaultTile: 256 }),
    startSetup: async () => ({ ok: true }),
    port: 0,
  });

  try {
    const url = await mcp.start(0);
    const base = url.replace(/\/mcp$/, '');

    // Health check
    const healthRes = await fetch(`${base}/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as Record<string, any>;
    assert.equal(health.ok, true);

    // MCP initialize
    const initRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test-bot', version: '1.0' } },
      }),
    });
    assert.equal(initRes.status, 200);
    const sid = initRes.headers.get('mcp-session-id');
    assert.ok(sid);
    const initJson = (await initRes.json()) as Record<string, any>;
    assert.equal(initJson.result.serverInfo.name, 'upscale-canva');

    // MCP tools/list
    const listRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'MCP-Session-Id': sid! },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    });
    const listJson = (await listRes.json()) as Record<string, any>;
    const toolNames = listJson.result.tools.map((t: any) => t.name);
    assert.ok(toolNames.includes('upscale_image'));
    assert.ok(toolNames.includes('upscale_batch'));
    assert.ok(toolNames.includes('get_upscale_job'));

    // MCP tools/call -> upscale_image (waits and returns directly to session/bot)
    const callRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'MCP-Session-Id': sid! },
      body: JSON.stringify({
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
      }),
    });
    assert.equal(callRes.status, 200);
    const callJson = (await callRes.json()) as Record<string, any>;
    assert.equal(callJson.result.isError, false);
    assert.equal(callJson.result.structuredContent.status, 'completed');
    assert.equal(callJson.result.structuredContent.results[0].outputPath, requestedOut);
    assert.equal(callJson.result.structuredContent.caller.label, '테스트 봇');

    // Verify file was delivered to requestedOut
    const outStat = await fs.stat(requestedOut);
    assert.equal(outStat.size, TINY_PNG.length);
  } finally {
    await mcp.stop();
    await engine.shutdown();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
