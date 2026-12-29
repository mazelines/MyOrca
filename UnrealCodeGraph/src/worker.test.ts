import { test, assert, mountWorker, mockHost } from 'orca/testing';
import { mkdtemp, writeFile, readFile, rm, access } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { encode, endpoint } from './engine.mjs';
import { Runtime } from './runtime.mjs';
import { Replies, inside } from './worker.mjs';
import * as main from './worker.mjs';

test('activation is offline and rejects queries until a view connects', async () => {
  const worker = await mountWorker(main, { host: mockHost() });
  try {
    const result = await worker.request('graph.request', { op: 'search' });
    assert.deepEqual(result, { data: { error: 'restart' } });
    assert.deepEqual(worker.refusals, []);
  } finally { await worker.deactivate(); }
});

test('the native endpoint must be a private ephemeral loopback session', () => {
  const token = 'a'.repeat(64);
  assert.deepEqual(endpoint('http://127.0.0.1:47112/#' + token), { port:47112, token });
  for (const invalid of ['http://localhost:85/#', 'https://example.com/#', 'http://127.0.0.1:65536/#']) {
    assert.throws(() => endpoint(invalid + token), /invalidEndpoint/);
  }
  assert.throws(() => endpoint('http://127.0.0.1:54/#bad'), /invalidEndpoint/);
});

test('rejects arbitrary commands, non-local paths, wrong assets and oversized frames', () => {
  assert.throws(() => encode({ op:'close' }), /unsupportedOperation/);
  assert.throws(() => encode({ op:'index', path:'../somewhere' }), /needLocal/);
  assert.throws(() => encode({ op:'blueprint', path:'C:/game.exe' }), /needAsset/);
  assert.throws(() => encode({ op:'search', mode:'raw' }), /unsupportedMode/);
  assert.throws(() => encode({ op:'index', path:'D:/' + '한'.repeat(12000) }), /commandSize/);
  const command = { op:'blueprint', path:'D:/자료/게임/BP_Actor.uasset' };
  assert.deepEqual(JSON.parse(encode(command).toString()), command);
});

test('a result can only open in the active workspace', () => {
  assert(inside('D:/UE/Game', 'd:/ue/game/Source/Actor.cpp'));
  for (const invalid of ['D:/UE/Game2/Actor.cpp', 'D:/UE/Game/../foo.cpp', 'C:/UE/Game/a.h']) {
    assert(!inside('D:/UE/Game', invalid));
  }
});

test('chunked responses round-trip Unicode and cannot leak to other views', async () => {
  const store = new Replies();
  const data = { source: '테스트🧭한글 C++\n'.repeat(56000) };
  let item = await store.begin('tab', Promise.resolve(data));
  const first = item.ticket;
  await assert.rejects(store.read('other', first), /expired/);
  const parts = [];
  while (true) {
    assert(Buffer.byteLength(JSON.stringify(item)) < 150000);
    parts.push(Buffer.from(item.part, 'base64'));
    if (!item.ticket) break;
    item = await store.read('tab', item.ticket);
  }
  assert.deepEqual(JSON.parse(Buffer.concat(parts).toString()), data);
  await assert.rejects(store.read('tab', first), /expired/);
});

test('corrupt offline ZIP cannot install or modify the existing database', async () => {
  if (process.platform !== 'win32' || process.arch !== 'x64') return;
  const dir = await mkdtemp(join(tmpdir(), 'ucg-check-'));
  try {
    const rt = new Runtime(dir);
    await writeFile(rt.paths.archive, 'broken');
    await writeFile(rt.paths.db, 'preserved');
    await Promise.all([rt.setup(), rt.setup()]);
    await rt.task;
    const status = await rt.status();
    assert.equal(status.phase, 'failed');
    assert.match(status.error, /SHA-256/);
    await assert.rejects(access(rt.paths.exe));
    assert.equal(await readFile(rt.paths.db, 'utf8'), 'preserved');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
