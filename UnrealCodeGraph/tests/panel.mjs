import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Script, runInNewContext } from 'node:vm';
import { Replies } from '../src/worker.mjs';

const read = file => readFile(new URL('../panel/' + file, import.meta.url), 'utf8');
const html = await read('index.html');
const scripts = await Promise.all([...html.matchAll(/<script src="\.\/(.*?)"/g)].map(m => read(m[1])));
const source = scripts.join('\n');
new Script(source);
const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
for (const [, id] of source.matchAll(/\bbyId\("(\w+)"\)/g)) assert(ids.has(id), 'Missing #' + id);
for (const [, id] of html.matchAll(/(?:aria-labelledby|aria-controls|for)="(\w+)"/g)) assert(ids.has(id), id);
const catalog = runInNewContext((await read('messages.js')) + '\nmessages');
const placeholders = value => (value.match(/\{\w+\}/g) || []).sort();
for (const [key, row] of Object.entries(catalog)) {
  for (const locale of ['ko','en','ja']) {
    assert(row[locale]?.trim(), key + ' ' + locale);
    assert.deepEqual(placeholders(row[locale]), placeholders(row.en), key);
  }
}
for (const [, key] of (html + source).matchAll(/(?:data-(?:text|aria|placeholder)="|\bt\(")(\w+)"/g)) {
  assert(Object.hasOwn(catalog,key), key);
}
console.log('Frame: scripts, controls, three locales and placeholders OK');

const replies = new Replies();
const content = { source:'엔진🧭 C++\n'.repeat(70000) };
const documentElement = { dataset:{}, classList:{ contains: () => true } };
const window = {
  orca: {
    plugin: {
      request(name, input) {
        return name === 'graph.request' ? replies.begin('tab', Promise.resolve(content)) :
          replies.read('tab', input.ticket);
      }
    }
  }
};
const result = await runInNewContext((await read('bridge.js')) + '\nrequest({op:"preview"})',
  { window, document:{ documentElement }, TextDecoder, atob });
assert.equal(result.source, content.source);
console.log('Frame: UTF-8 chunk transport OK');

// Orca exposes document.session in the sidebar too, but it never delivers a document there.
const startup = await read('start.js');
for (const surface of ['panel', 'editor']) {
  let sessions = 0, starts = 0;
  const orca = {
    document: { async session() { sessions++; } },
    settings: { async get() { return {}; }, onDidChange() {} },
    plugin: { on() {} }, on() {}
  };
  const frame = {
    window: { orca }, document: { addEventListener() {} },
    byId: () => ({ addEventListener() {} }), closeMenu() {},
    editorDocument: undefined, themeState: {}, locale: 'ko',
    paintLanguage() {}, applyTheme() {}, markTheme() {},
    async rpc(name) {
      assert.equal(name, 'runtime.status');
      return { surface, phase: 'ready' };
    },
    transport: {
      async start(install, state) {
        assert.equal(install, false);
        assert.equal(state.surface, surface);
        starts++;
      }
    },
    error(e) { throw e; }
  };
  await runInNewContext(startup, frame);
  assert.equal(sessions, surface === 'editor' ? 1 : 0);
  assert.equal(frame.editorDocument, surface === 'editor' ? orca.document : undefined);
  assert.equal(starts, 1);
}
console.log('Frame: sidebar starts without waiting for an editor document OK');
