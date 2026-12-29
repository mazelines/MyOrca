// Run with Node 22+ on Windows x64. Uses a separate runtime, DB, test sources and profile.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, copyFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { Runtime } from '../src/runtime.mjs';
import { createWorker } from '../src/worker.mjs';
import { blueprintFixture } from './blueprint.mjs';

const root = await mkdtemp(join(tmpdir(), 'ucg-orca-'));
const runtime = new Runtime(join(root, 'OrcaUnrealCodeGraph'));
const manifest = JSON.parse(await readFile(new URL('../orca-plugin.json', import.meta.url)));
const handlers = new Map();
const opened = [];
const stop = createWorker({
  panels: {
    handle(name, fn) { handlers.set(name, fn); return { dispose() { handlers.delete(name); } }; },
    post() {}
  },
  host: {
    async call(method, args) {
      if (method === 'workspace.readContext') return { workspaceId:'test' };
      if (method === 'workspace.list') return { workspaces:[{ id:'test', path:root, hostId:'local' }] };
      if (method === 'editor.open') { opened.push(args); return { opened:true }; }
      throw Error(method);
    }
  }
}, runtime);

async function call(op, args = {}, owner = 'tab') {
  const context = { panel: { id: owner } };
  let r = await handlers.get('graph.request')({ op, ...args }, context);
  const parts = [];
  for (;;) {
    if (r.data) return r.data;
    if (r.part) parts.push(Buffer.from(r.part, 'base64'));
    if (!r.ticket) return JSON.parse(Buffer.concat(parts));
    r = await handlers.get('graph.read')({ ticket:r.ticket }, context);
  }
}
async function index(label, path) {
  let result = await call('index', { label, path });
  for (let i=0; result.progress && i<100; ++i) {
    await wait(40);
    result = await call('poll');
  }
  assert.ok(result.labels?.some(item => item.label === label), JSON.stringify(result));
}
async function testMcp() {
  const server = manifest.contributes.mcpServers[0];
  const query = { label:'Movement', name:'SimulateMovement' };
  const payloads = [
    { method:'initialize', params:{ protocolVersion:'2025-06-18', capabilities:{}, clientInfo:{ name:'test', version:'1' } } },
    { method:'tools/list' },
    { method:'tools/call', params:{ name:'query', arguments:query } },
    { method:'tools/call', params:{ name:'index', arguments:query } }
  ];
  const input = payloads.map((p,i) => JSON.stringify({ jsonrpc:'2.0', id:i+1, ...p })).join('\n') + '\n';
  const result = spawnSync(server.command, server.args, {
    cwd:root, env:{ ...process.env, LOCALAPPDATA:root }, windowsHide:true,
    encoding:'utf8', input, timeout:15000
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  const [init, list, search, denied] = result.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.equal(init.result.serverInfo.name, 'UnrealCodeGraph');
  assert.deepEqual(list.result.tools.map(t => t.name).sort(), ['compare','explore','inspect','path','query','trace','unit']);
  assert.match(JSON.stringify(search.result.structuredContent), /Movement\.cpp/);
  assert(denied.error || denied.result.isError);
  console.log('MCP: 7 tools, shared DB query and write refusal OK');
}

try {
  assert.equal((await runtime.status()).phase, 'missing');
  if (process.argv[2]) {
    await mkdir(runtime.paths.base, {recursive:true});
    await copyFile(process.argv[2], runtime.paths.archive);
  }
  await runtime.setup();
  await runtime.task;
  const status = await runtime.status();
  assert.equal(status.phase, 'ready', status.error);
  for (const surface of ['editor', 'panel']) {
    const state = await handlers.get('runtime.status')(null, { panel: { id: surface, surface } });
    assert.equal(state.surface, surface);
    assert.equal(state.phase, 'ready');
  }
  assert.equal((await call('init')).shared, true);
  await index('Movement', (await call('sample')).path);
  const query = { name:'SimulateMovement', label:'Movement', mode:'declarations' };
  const first = await call('search', query);
  assert.deepEqual(first.graph.incoming.map(i => first.rows[i].caller).sort(), ['ReplayInput','TickComponent']);
  assert.deepEqual(first.graph.outgoing.map(i => first.rows[i].name).sort(), ['ApplyVelocity','UpdateHeading']);
  const selected = { generation:first.generation, id:first.graph.focus };
  assert.match((await call('preview', selected)).source, /SimulateMovement/);
  assert.equal((await call('init', {}, 'sidebar')).labels.length, 1);
  assert.equal((await call('search', { ...query, mode:'calls' }, 'sidebar')).count, 2);
  assert.equal((await call('editor', { ...selected, editor:'orca' })).error, undefined);
  assert.match(opened[0].path, /Movement\.cpp$/);
  const asset = join(root, 'BP_Movement.uasset');
  await writeFile(asset, blueprintFixture());
  const blueprint = await call('blueprint', { path:asset });
  assert.equal(blueprint.call_nodes?.[0]?.function, query.name, JSON.stringify(blueprint));
  assert.equal(blueprint.call_nodes[0].node_class, 'K2Node_CallFunction');
  assert.equal(blueprint.runtime, 'unverified');
  console.log('Blueprint: synthetic UE5 function reference OK');
  const version = join(root, '다른 버전.cpp');
  await writeFile(version, 'void SimulateMovement(int DeltaTime) {}\n');
  await index('New', version);
  const comparison = await call('search', { ...query, mode:'compare', other:'New' });
  assert(comparison.status.changes?.includes('parameters'), JSON.stringify(comparison.status));
  assert.equal((await call('preview',selected)).error, 'changedResults');
  await writeFile(version,'void SimulateMovement(double Step) {}');
  assert.equal((await call('check',{label:'New'})).fresh,false);
  const db = runtime.paths.db;
  assert.equal((await call('remove',{database:db,label:'New',confirm:''})).error, 'needLabel');
  assert.equal((await call('remove',{database:db,label:'New',confirm:'New'})).labels.length,1);
  assert.match(await readFile(version,'utf8'), /double Step/);
  console.log('UI worker: runtime, two views, graph, preview, versions, changes and safe removal OK');
  await testMcp();
} finally {
  await stop();
  await rm(root, { recursive:true, force:true, maxRetries:4 });
}
