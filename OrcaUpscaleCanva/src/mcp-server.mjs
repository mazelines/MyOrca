import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { once } from 'node:events';
import {
  DEFAULT_MCP_PORT,
  MAX_BATCH,
  MODEL_NAMES,
  PLUGIN_VERSION,
  TILES,
  VALID_MODELS,
} from './constants.mjs';

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'];

function isLoopback(address) {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function buildToolDefinitions() {
  return [
    {
      name: 'upscale_image',
      description:
        'Upscale a local PNG, JPEG, or WebP image by exactly 2x using local NVIDIA CUDA Real-ESRGAN. ' +
        'Preserves 8-bit RGB/RGBA ICC profile and upscales alpha channel separately. ' +
        'By default waits for GPU completion and returns the output file path(s) and metadata directly to the calling session or bot.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['inputPath'],
        properties: {
          inputPath: {
            type: 'string',
            description: 'Absolute path to the source PNG, JPEG, or WebP image on this machine.',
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
              'When true (default), waits until GPU inference finishes and returns the completed output paths directly. ' +
              'When false, returns immediately with jobId so you can check later via get_upscale_job.',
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
              'Optional Orca terminalId to receive a completion message automatically when wait=false.',
          },
        },
      },
    },
    {
      name: 'upscale_batch',
      description:
        `Upscale up to ${MAX_BATCH} local images sequentially on the local GPU and return all output paths directly to the calling session or bot.`,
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
            description: 'Array of absolute local image file paths (PNG/JPEG/WebP).',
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
      description: 'Inspect the status and output file paths of a previously queued UpscaleCanva job.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['jobId'],
        properties: {
          jobId: { type: 'string', description: 'UUID returned by upscale_image or upscale_batch.' },
          wait: {
            type: 'boolean',
            default: false,
            description: 'When true, waits until the job finishes before returning.',
          },
        },
      },
    },
    {
      name: 'list_upscale_jobs',
      description: 'List recent UpscaleCanva jobs (from both the sidebar UI and agent/bot MCP calls).',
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
      description: 'Check local CUDA runtime readiness, detected GPU, queue state, and configured data/runtime directories.',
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
        'Start local Python 3.10 + CUDA PyTorch + Real-ESRGAN model installation into the configured runtime folder on Windows x64.',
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
  if (job.status === 'completed') {
    const outputs = job.results.map(r => `- [${r.model}] ${r.outputPath} (${r.outputSize.join('x')}, ${r.elapsedSeconds}s)`).join('\n');
    return `업스케일 완료 (${job.originalName}, jobId: ${job.id})\n${outputs}`;
  }
  if (job.status === 'failed') {
    return `업스케일 실패 (${job.originalName}, jobId: ${job.id}): ${job.error || '알 수 없는 오류'}`;
  }
  return `업스케일 작업 등록됨 (${job.originalName}, jobId: ${job.id}, 상태: ${job.status}${job.queuePosition ? `, 대기 ${job.queuePosition}번째` : ''})`;
}

export function createMcpServer({ engine, getRuntime, refreshRuntime, getSettings, startSetup, port = DEFAULT_MCP_PORT, log }) {
  const tools = buildToolDefinitions();
  const sessions = new Map();
  let server = null;
  let boundPort = port;

  async function executeTool(name, args = {}) {
    const settings = await getSettings();
    const defaultModel = VALID_MODELS.includes(settings.defaultModel) ? settings.defaultModel : MODEL_NAMES[0];
    const defaultTile = TILES.includes(Number(settings.defaultTile)) ? Number(settings.defaultTile) : 256;

    if (name === 'get_upscale_status') {
      const runtime = args.refresh ? await refreshRuntime() : getRuntime();
      const summary = engine.getQueueSummary();
      const payload = {
        service: 'upscale-canva',
        version: PLUGIN_VERSION,
        mcpUrl: `http://127.0.0.1:${boundPort}/mcp`,
        runtime,
        queue: summary,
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
      const jobs = engine.listJobs(args.limit ?? 20, args.status ?? null);
      const payload = { jobs, queue: engine.getQueueSummary() };
      return {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      };
    }

    if (name === 'get_upscale_job') {
      const jobId = String(args.jobId || '');
      let job = engine.getJob(jobId);
      if (!job) {
        return {
          isError: true,
          content: [{ type: 'text', text: `작업을 찾을 수 없습니다: ${jobId}` }],
        };
      }
      if (args.wait) {
        job = await engine.waitForJob(jobId);
      }
      return {
        isError: job.status === 'failed',
        content: [
          { type: 'text', text: `${formatJobSummary(job)}\n\n${JSON.stringify(job, null, 2)}` },
        ],
        structuredContent: job,
      };
    }

    if (name === 'upscale_image') {
      const caller = {
        kind: 'mcp',
        label: args.callerLabel ? String(args.callerLabel).slice(0, 60) : '세션/봇 MCP',
      };
      const queued = await engine.enqueueFilePath({
        inputPath: args.inputPath,
        outputPath: args.outputPath || null,
        model: args.model || defaultModel,
        tile: args.tile ?? defaultTile,
        overwrite: Boolean(args.overwrite),
        caller,
        replyTerminalId: args.replyTerminalId || null,
      });
      const wait = args.wait !== false;
      const finalJob = wait ? await engine.waitForJob(queued.id) : queued;
      return {
        isError: finalJob.status === 'failed',
        content: [
          { type: 'text', text: `${formatJobSummary(finalJob)}\n\n${JSON.stringify(finalJob, null, 2)}` },
        ],
        structuredContent: finalJob,
      };
    }

    if (name === 'upscale_batch') {
      const paths = Array.isArray(args.inputPaths) ? args.inputPaths : [];
      if (!paths.length || paths.length > MAX_BATCH) {
        return {
          isError: true,
          content: [{ type: 'text', text: `inputPaths는 1개 이상 ${MAX_BATCH}개 이하의 배열이어야 합니다.` }],
        };
      }
      const caller = {
        kind: 'mcp',
        label: args.callerLabel ? String(args.callerLabel).slice(0, 60) : '세션/봇 배치',
      };
      const queuedJobs = [];
      for (const p of paths) {
        queuedJobs.push(
          await engine.enqueueFilePath({
            inputPath: p,
            outputPath: args.outputDir || null,
            model: args.model || defaultModel,
            tile: args.tile ?? defaultTile,
            overwrite: Boolean(args.overwrite),
            caller,
            replyTerminalId: args.replyTerminalId || null,
          })
        );
      }
      const wait = args.wait !== false;
      const results = wait
        ? await Promise.all(queuedJobs.map(j => engine.waitForJob(j.id)))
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

  async function handleJsonRpcMessage(msg) {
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
      const sessionId = randomUUID();
      sessions.set(sessionId, { createdAt: Date.now(), protocolVersion });
      return {
        __sessionId: sessionId,
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'upscale-canva', version: PLUGIN_VERSION },
          instructions:
            'Use upscale_image or upscale_batch to upscale local PNG/JPEG/WebP images 2x on the local NVIDIA GPU. ' +
            'Call get_upscale_status to check CUDA runtime readiness.',
        },
      };
    }
    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools } };
    }
    if (method === 'tools/call') {
      try {
        const result = await executeTool(params?.name, params?.arguments || {});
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
  }

  async function readJsonBody(req) {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      total += chunk.length;
      if (total > 2 * 1024 * 1024) {
        throw Object.assign(new Error('Request body too large'), { status: 413 });
      }
      chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString('utf8');
    return text ? JSON.parse(text) : null;
  }

  function allowedHostHeader(hostHeader) {
    if (!hostHeader) return false;
    return hostHeader === `127.0.0.1:${boundPort}` || hostHeader === `localhost:${boundPort}`;
  }

  async function onRequest(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (!isLoopback(req.socket.remoteAddress || '')) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Loopback access only' }));
      return;
    }
    if (!allowedHostHeader(req.headers.host)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Invalid Host header' }));
      return;
    }

    const url = new URL(req.url || '/', `http://${req.headers.host}`);

    if (url.pathname === '/health' && req.method === 'GET') {
      const runtime = getRuntime();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          ok: true,
          service: 'orca-upscale-canva',
          version: PLUGIN_VERSION,
          mcpUrl: `http://127.0.0.1:${boundPort}/mcp`,
          runtimeStatus: runtime?.status || 'unknown',
          gpu: runtime?.gpu || null,
          queue: engine.getQueueSummary(),
        })
      );
      return;
    }

    if (url.pathname !== '/mcp') {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }

    if (req.method === 'GET') {
      res.writeHead(405, { Allow: 'POST, DELETE', 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method Not Allowed' }));
      return;
    }

    if (req.method === 'DELETE') {
      const sid = req.headers['mcp-session-id'];
      if (typeof sid === 'string') sessions.delete(sid);
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST, DELETE' });
      res.end();
      return;
    }

    try {
      const body = await readJsonBody(req);
      const isBatch = Array.isArray(body);
      const messages = isBatch ? body : [body];
      const replies = [];
      let newSessionId = null;

      for (const msg of messages) {
        const reply = await handleJsonRpcMessage(msg);
        if (!reply) continue;
        if (reply.__sessionId) {
          newSessionId = reply.__sessionId;
          delete reply.__sessionId;
        }
        replies.push(reply);
      }

      if (!replies.length) {
        res.writeHead(202);
        res.end();
        return;
      }

      const payload = isBatch ? replies : replies[0];
      const accept = String(req.headers.accept || '');
      const wantsSseOnly = accept.includes('text/event-stream') && !accept.includes('application/json') && !accept.includes('*/*');
      const headers = {};
      if (newSessionId) headers['MCP-Session-Id'] = newSessionId;

      if (wantsSseOnly) {
        headers['Content-Type'] = 'text/event-stream; charset=utf-8';
        res.writeHead(200, headers);
        res.write(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
        res.end();
      } else {
        headers['Content-Type'] = 'application/json; charset=utf-8';
        res.writeHead(200, headers);
        res.end(JSON.stringify(payload));
      }
    } catch (err) {
      const status = err.status || (err instanceof SyntaxError ? 400 : 500);
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: err instanceof Error ? err.message : 'Parse error' },
        })
      );
    }
  }

  return {
    get url() {
      return `http://127.0.0.1:${boundPort}/mcp`;
    },
    get port() {
      return boundPort;
    },
    get listening() {
      return Boolean(server?.listening);
    },
    async start(listenPort = port) {
      if (server?.listening) return this.url;
      server = http.createServer({ maxHeaderSize: 16384 }, onRequest);
      server.keepAliveTimeout = 10000;
      server.requestTimeout = 0; // Allow long GPU upscale tool calls
      server.listen(listenPort, '127.0.0.1');
      await once(server, 'listening');
      const addr = server.address();
      boundPort = typeof addr === 'object' && addr ? addr.port : listenPort;
      log?.(`MCP Streamable HTTP ready at http://127.0.0.1:${boundPort}/mcp`);
      return this.url;
    },
    async stop() {
      if (!server) return;
      const closing = server;
      server = null;
      await new Promise(resolve => {
        closing.close(() => resolve());
        closing.closeIdleConnections?.();
      });
    },
  };
}
