// Browser regression test: fake host only. No real chats, network calls or writes to Orca.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { readFileSync } = require('node:fs');
const Flow = require('../editor/flow.js');
const initial = readFileSync(join(__dirname, '../templates/design.agoal'), 'utf8');
assert.deepEqual(JSON.parse(initial), Flow.preset(0));

async function testSelection(page, { loc, click, file, size, drag, snap }) {
  const originalFlow = await file();
  const box = await loc('#canvas').boundingBox();
  const chosen = () =>
    loc('.node.selected, .routeNode.selected').evaluateAll((nodes) => nodes.map((n) => n.dataset.id || n.id));
  const selectMore = (s) => loc(s).click({ modifiers: ['Control'] });
  const first = '[data-id="n1"]',
    second = '[data-id="n2"]';
  const originalText = await page.evaluate(() => window.file);
  const edits = () => page.evaluate(() => window.changes);
  const originalEdits = await edits();
  await click(first);
  await selectMore(second);
  assert.deepEqual(await chosen(), ['n1', 'n2']);
  assert.equal(await loc('.step.active').count(), 2);
  assert(await loc('#fields').isHidden());
  await selectMore(first);
  assert.deepEqual(await chosen(), ['n2']);
  await selectMore(first);
  assert.equal(await page.evaluate(() => window.file), originalText);
  assert.equal(await edits(), originalEdits);

  // Dragging a selected member keeps the entire group, even with Ctrl still down.
  const anchor = await size(first);
  await page.mouse.move(...anchor);
  await page.mouse.down();
  await page.mouse.move(anchor[0] + 25, anchor[1] + 35, { steps: 5 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.deepEqual(await file(), originalFlow);
  assert.equal(await edits(), originalEdits);
  await page.keyboard.down('Control');
  await drag(first, [anchor[0] + 30, anchor[1] - 18]);
  await page.keyboard.up('Control');
  const moved = await file();
  assert.equal(await edits(), originalEdits + 1);
  const dx = moved.nodes[1].x - originalFlow.nodes[1].x,
    dy = moved.nodes[1].y - originalFlow.nodes[1].y;
  assert(dx > 0 && dy < 0);
  assert.deepEqual(moved, {
    ...originalFlow,
    nodes: originalFlow.nodes.map((n, i) => (i === 1 || i === 2 ? { ...n, x: n.x + dx, y: n.y + dy } : n))
  });
  await page.keyboard.press('Control+z');
  assert.deepEqual(await file(), originalFlow);
  assert.deepEqual(await chosen(), ['n1', 'n2']);
  await page.keyboard.press('Control+y');
  assert.deepEqual(await file(), moved);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Delete');
  assert.deepEqual(
    (await file()).nodes.map((n) => n.id),
    ['n0', 'n3']
  );
  assert.deepEqual((await file()).edges, []);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await file(), originalFlow);
  await click(second);
  assert.deepEqual(await chosen(), ['n2']);
  await page.mouse.click(box.x + 8, box.y + 8);
  assert.deepEqual(await chosen(), []);

  // Reverse selection after panning and zooming. Fully enclose n1 and clip n2.
  await click('#minus');
  await page.mouse.move(box.x + 8, box.y + 8);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(box.x + 35, box.y + 16);
  await page.mouse.up({ button: 'right' });
  const a = await loc(first).boundingBox(),
    b = await loc(second).boundingBox();
  const view = await page.evaluate(() => ({ ...viewport }));
  async function startRect(from, to) {
    await page.keyboard.down('Control');
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 6 });
  }
  async function endRect() {
    await page.mouse.up();
    await page.keyboard.up('Control');
    assert(await loc('#selectionRect').isHidden());
  }
  await startRect([b.x + b.width + 18, b.y + 6], [a.x - 18, a.y - 12]);
  assert(await loc('#selectionRect').isVisible());
  assert.equal(await loc('#selectionRect').evaluate((el) => getComputedStyle(el).borderStyle), 'dashed');
  assert.deepEqual(await chosen(), ['n1', 'n2']);
  await snap('marquee');
  await endRect();
  assert.deepEqual(await chosen(), ['n1', 'n2']);
  assert.deepEqual(await page.evaluate(() => window.view.selected), ['n1', 'n2']);
  assert.deepEqual(await page.evaluate(() => viewport), view);
  const grabbed = await size(second);
  await drag(second, [grabbed[0] - 22, grabbed[1] + 10]);
  const shifted = await file();
  assert(shifted.nodes[1].x < originalFlow.nodes[1].x);
  assert.equal(shifted.nodes[1].x, shifted.nodes[2].x);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await file(), originalFlow);
  await startRect([a.x - 20, a.y - 12], [a.x + 2, a.y + 2]);
  assert.deepEqual(await chosen(), ['n1']);
  await page.keyboard.press('Escape');
  await endRect();
  assert.deepEqual(await chosen(), ['n1', 'n2']);
  await startRect([a.x - 20, a.y - 12], [a.x + 2, a.y + 2]);
  await endRect();
  assert.deepEqual(await chosen(), ['n1']);
  await startRect([a.x - 20, a.y - 12], [a.x - 8, a.y - 4]);
  await endRect();
  assert.deepEqual(await chosen(), []);
  await startRect([a.x - 20, a.y - 12], [a.x + 4, a.y + 4]);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await endRect();
  assert.deepEqual(await chosen(), []);

  // Align with physical mouse coordinates to distinguish touching from a one-pixel gap.
  await page.evaluate(() => {
    const r = canvas.getBoundingClientRect();
    viewport = { x: Math.round(r.left) - r.left, y: 270 + Math.round(r.top) - r.top, z: 1 };
    transform();
  });
  const edge = await loc(first).boundingBox();
  for (const gap of [1, 0]) {
    await startRect([edge.x - 33, edge.y - 12], [edge.x - gap, edge.y + 24]);
    await endRect();
    assert.deepEqual(await chosen(), gap ? [] : ['n1']);
  }

  // Routing cards are view state. A mixed selection must not change the recipient.
  await click('#fit');
  const projectHeader = '#projectNode .routeHead b';
  const projectStart = await size(projectHeader);
  await click(projectHeader);
  await selectMore('#sessionNode .routeHead b');
  const beforeViewMove = await edits();
  await drag(projectHeader, [projectStart[0] + 12, projectStart[1] + 23]);
  assert((await size(projectHeader))[0] > projectStart[0]);
  await page.keyboard.press('Control+z');
  assert.equal(await edits(), beforeViewMove);
  assert.deepEqual(await size(projectHeader), projectStart);
  await selectMore(first);
  assert.deepEqual(await chosen(), ['n1', 'projectNode', 'sessionNode']);
  assert(await loc('#remove').isDisabled());
  await drag(projectHeader, [projectStart[0] + 15, projectStart[1] + 20]);
  assert((await file()).nodes[1].y > 0);
  assert.equal(await loc('.sessionRow:first-child').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await file(), originalFlow);
  assert.deepEqual(await size(projectHeader), projectStart);
  await click(first);
  assert.deepEqual(await chosen(), ['n1']);
  assert.equal(await page.evaluate(() => window.sent.length), 0);
  console.log('UI: Ctrl selection, marquee, group move, routing, cancellation and undo/redo OK');
}

async function testClipboard(page, { loc, click, file }) {
  const original = await file();
  await click('[data-id="n0"]');
  await loc('[data-id="n1"]').click({ modifiers: ['Control'] });
  await page.keyboard.press('Control+c');
  const part = await page.evaluate(() => window.orca.storage.get('clipboard.nodes.v1'));
  assert.deepEqual(Object.keys(part).sort(), ['edges', 'nodes', 'version']);
  assert.equal(part.nodes.length, 2);
  assert.deepEqual(part.edges, [['n0', 'n1']]);
  // A fresh editor frame can only share plugin storage, not graph or session state.
  const tab = await page.context().newPage();
  try {
    tab.setDefaultTimeout(3500);
    await tab.exposeFunction('readStorage', (key) => page.evaluate((id) => window.orca.storage.get(id), key));
    await tab.addInitScript(
      (value) => {
        window.orca = {
          storage: { get: window.readStorage },
          document: {
            session: async () => ({
              value,
              readOnly: false,
              change(text) {
                window.savedText = text;
              },
              onReplace() {}
            })
          }
        };
      },
      JSON.stringify({ ...Flow.preset(4), goal: 'Other tab' })
    );
    await tab.goto(page.url());
    await tab.locator('#pasteNodes').click();
    await tab.waitForFunction(() => !!window.savedText);
    const saved = await tab.evaluate(() => JSON.parse(window.savedText));
    assert.equal(saved.nodes.length, 2);
    assert.equal(saved.goal, 'Other tab');
    assert.equal(saved.version, 1);
    assert.deepEqual(saved.edges, [[saved.nodes[0].id, saved.nodes[1].id]]);
  } finally {
    await tab.close();
  }
  await click('.sessionRow:last-child');
  const destination = await file();
  await page.keyboard.press('Control+v');
  await page.waitForFunction(() => document.querySelectorAll('.node.selected').length === 2);
  const next = await file(),
    added = next.nodes.slice(destination.nodes.length);
  assert.equal(added.length, 2);
  assert.equal(next.goal, destination.goal);
  assert.equal(next.mode, destination.mode);
  assert.equal(added[1].x - added[0].x, part.nodes[1].x - part.nodes[0].x);
  assert.equal(added[1].y - added[0].y, part.nodes[1].y - part.nodes[0].y);
  assert.deepEqual(next.edges.slice(destination.edges.length), [[added[0].id, added[1].id]]);
  assert.deepEqual(next.nodes.slice(0, destination.nodes.length), destination.nodes);
  assert.equal(await loc('.sessionRow:last-child').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await file(), destination);
  await page.keyboard.press('Control+y');
  assert.deepEqual(await file(), next);
  await page.keyboard.press('Control+z');
  await click('.sessionRow:first-child');
  assert.deepEqual(await file(), original);
  await click('[data-id="n1"]');
  await click('#copyNodes');
  await loc('#goal').focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+c');
  assert.equal(await page.evaluate(() => window.orca.storage.get('clipboard.nodes.v1').nodes.length), 1);
  await click('.sessionRow:last-child');
  await click('#pasteNodes');
  assert.equal((await file()).nodes.length, destination.nodes.length + 1);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await file(), destination);
  assert.equal(await page.evaluate(() => window.sent.length), 0);
  console.log('UI: cross-session copy and paste, links, text editing, selection, undo and redo OK');
}

async function testSaveChoices(page, { loc, click }) {
  const count = () => page.evaluate(() => window.saveCalls || 0);
  const before = await count();
  await click('#export');
  await loc('#saveAs').waitFor();
  assert.match(await loc('#saveNotice').innerText(), /스테이징 내용/);
  assert.equal(await loc('#saveConfirm').innerText(), '덮어쓰기');
  assert.equal(await loc('#saveCancel').innerText(), '저장 안 함');
  await click('#saveCancel');
  assert.equal(await count(), before);
  await click('#export');
  await click('#saveAs');
  assert(await loc('#saveName').evaluate((el) => el === document.activeElement));
  assert(await loc('#saveConfirm').isDisabled());
  await loc('#saveName').fill('workflow');
  await loc('#saveAs').waitFor();
  assert.equal(await loc('#saveConfirm').innerText(), '덮어쓰기');
  await loc('#saveName').fill('새 이름.agoal');
  assert(await loc('#saveConfirm').isDisabled());
  await page.waitForFunction(() => !document.querySelector('#saveConfirm').disabled);
  assert.equal(await loc('#saveConfirm').innerText(), '저장');
  assert(await loc('#saveAs').isHidden());
  assert.match(await loc('#savePath').innerText(), /새 이름\.agoal$/);
  assert.equal(await count(), before);
  await page.evaluate(() => (window.nextSave = { error: '파일이 변경되었습니다.' }));
  await click('#saveConfirm');
  assert.equal(await loc('#saveConfirm').innerText(), '다시 확인');
  await click('#saveConfirm');
  assert.equal(await count(), before + 1);
  await page.evaluate(() => (window.nextSave = { saved: true, staged: false, warning: 'Git 잠금' }));
  await click('#saveConfirm');
  assert.equal(await count(), before + 2);
  const request = await page.evaluate(() => window.savedRequest);
  assert.equal(request.name, '새 이름');
  assert.equal(request.overwrite, false);
  assert.equal(request.token, 'checked:새 이름');
  assert.match(await loc('#saveResult').innerText(), /파일 저장 완료[\s\S]*Git 잠금/);
  assert(await loc('#saveConfirm').isHidden());
  await click('#saveCancel');
  await page.evaluate(() => (window.legacyWorker = true));
  await click('#export');
  assert.match(await loc('#savePath').innerText(), /업데이트/);
  assert(await loc('#saveConfirm').isDisabled());
  await page.keyboard.press('Escape');
  await page.evaluate(() => (window.legacyWorker = false));
  assert.equal(await count(), before + 2);
  console.log('UI: overwrite prompt, cancel, save as, collision, staging warning and legacy worker guard OK');
}

async function testReopen(page, { loc, click }) {
  const a = 'a'.repeat(24),
    b = 'd'.repeat(24);
  const base = Flow.preset(0);
  const file = () => page.evaluate(() => JSON.parse(window.file));
  const replace = (data) => page.evaluate((value) => window.replaceFile(JSON.stringify(value)), data);
  const open = { version: 2, base, trees: [], pins: [a, b], workspace: b };
  const legacy = {
    version: 2,
    base,
    trees: [{ key: 'one:' + 'b'.repeat(24), name: 'test', workspace: a, flow: base }]
  };
  await page.setViewportSize({ width: 1420, height: 860 });
  await page.evaluate((workspace) => {
    const request = window.orca.plugin.request;
    window.orca.plugin.request = async (name, input) => {
      if (name !== 'sessions') return request(name, input);
      const result = await request(name, input);
      if (window.offline) throw Error('offline');
      if (window.delay)
        await new Promise((resolve) => {
          window.resumeLookup = resolve;
        });
      if (!window.missing) result.projects.push({ workspace, project: 'Second' });
      return result;
    };
  }, b);
  await replace({ ...open, scope: 'workspace', keys: ['test1'], allowPush: true });
  await loc('.projectRow[aria-pressed=true]').waitFor();
  assert.equal(await loc('.projectRow').count(), 2);
  assert.match(await loc('.projectRow[aria-pressed=true]').textContent(), /Second/);
  assert.equal(await loc('.sessionRow').count(), 0);
  await click('#export');
  await click('#saveConfirm');
  assert.deepEqual(await page.evaluate(() => window.savedRequest.data), { ...open, pins: [b] });
  await click('#saveDialog .dialogActions .close');
  await testSaveChoices(page, { loc, click });
  await click('.projectItem:first-child .projectRow');
  assert.deepEqual(await file(), { ...open, workspace: a });
  await click('.projectItem:last-child .square');
  const single = { ...open, pins: [a], workspace: a };
  assert.deepEqual(await file(), single);
  await replace(legacy);
  await loc('.sessionRow').first().waitFor();
  assert.equal(await loc('.projectRow').count(), 1);
  assert.equal(await loc('.sessionRow[aria-pressed=true]').count(), 0);
  await click('.projectItem .square');
  assert.deepEqual(await file(), { ...legacy, pins: [], workspace: '' });
  await replace(await file());
  assert.equal(await loc('.projectRow').count(), 0);
  await loc('#filter').fill('OrcaCustom');
  await click('.projectRow');
  assert.deepEqual(await file(), { ...legacy, pins: [a], workspace: a });
  await page.evaluate(() => (window.missing = true));
  await replace(open);
  assert.match(await loc('.projectRow:disabled').textContent(), /확인 필요/);
  assert.equal(await loc('.sessionRow').count(), 0);
  await page.evaluate(() => (window.offline = true));
  await click('#refresh');
  assert.equal(await loc('.projectRow:disabled').count(), 2);
  await loc('#goal').fill('offline edit');
  assert.deepEqual(await file(), { ...open, base: { ...base, goal: 'offline edit' } });
  await page.evaluate(() => {
    window.missing = window.offline = false;
  });
  await click('#refresh');
  assert.match(await loc('.projectRow[aria-pressed=true]').textContent(), /Second/);
  await page.evaluate(() => (window.delay = true));
  await replace(single);
  await page.waitForFunction(() => !!window.resumeLookup);
  await replace(base);
  await page.evaluate(() => window.resumeLookup());
  assert.equal(await loc('.sessionRow, .projectRow').count(), 0);
  const changes = await page.evaluate(() => window.changes);
  for (const invalid of [
    { ...single, pins: ['../repo'] },
    { ...legacy, trees: [{ ...legacy.trees[0], key: 'workspace:' + b }] }
  ]) {
    await replace(invalid);
    assert(await loc('#goal').isDisabled());
    assert(await loc('#deliver').isDisabled());
  }
  assert.equal(await page.evaluate(() => window.changes), changes);
  assert.equal(await page.evaluate(() => window.sent.length), 1);
  console.log(
    'UI: scoped project save, legacy recovery, unpin, missing projects, offline retry and stale lookup OK'
  );
}

async function run() {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1420, height: 860 } });
    const page = await context.newPage();
    const errors = [];
    page.setDefaultTimeout(3500);
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e);
    });
    await page.addInitScript((text) => {
      const saved = new Map();
      window.sent = [];
      window.file = sessionStorage.getItem('reopen') || text;
      sessionStorage.removeItem('reopen');
      window.changes = 0;
      window.orca = {
        document: {
          setViewState(value) {
            window.view = structuredClone(value);
          },
          session: async () => ({
            value: window.file,
            readOnly: false,
            change(value) {
              window.changes++;
              window.file = value;
            },
            onReplace(fn) {
              window.replaceFile = fn;
            }
          })
        },
        storage: {
          get: (key) => saved.get(key),
          set: (key, value) => saved.set(key, value),
          keys: () => [...saved.keys()],
          delete: (key) => saved.delete(key)
        },
        plugin: {
          async request(name, input) {
            const workspace = 'a'.repeat(24),
              project = 'OrcaCustomPlugins';
            if (name === 'projects.pick') {
              window.pickToken = input.token;
              return { state: 'ready', count: 1 };
            }
            if (name === 'projects.pickStatus') {
              if (input.cancel) {
                if (window.pickToken === input.token) window.pickToken = null;
                return { state: 'cancel' };
              }
              if (input.token !== window.pickToken) return { state: 'cancel' };
              return { state: 'drop', key: workspace };
            }
            if (name === 'projects.search') return { projects: [{ workspace, project, root: 'D:/demo' }] };
            if (name === 'project.prepare')
              return {
                token: 'checked:' + input.name,
                file: 'D:/demo/AgentGoals/' + input.name + '.agoal',
                stageOnly: !window.legacyWorker,
                exists: input.name === 'workflow',
                staged: input.name === 'workflow'
              };
            if (name === 'project.save') {
              window.savedRequest = input;
              window.saveCalls = (window.saveCalls || 0) + 1;
              const result = window.nextSave || { saved: true, staged: true };
              window.nextSave = null;
              return result;
            }
            if (name === 'sessions')
              return {
                projects: [{ workspace, project }],
                matched: input.ids.includes(workspace) ? [workspace] : [],
                sessions: [
                  {
                    id: 'session1',
                    branch: 'main',
                    title: '결제 기능 개발',
                    project,
                    workspace,
                    agent: 'codex',
                    key: 'test1',
                    tree: 'b'.repeat(24),
                    state: 'working'
                  },
                  {
                    id: 'session2',
                    branch: 'release',
                    title: '코드 리뷰',
                    project,
                    workspace,
                    agent: 'claude',
                    key: 'test2',
                    tree: 'c'.repeat(24),
                    state: 'done'
                  }
                ]
              };
            if (name === 'deliver') {
              window.sent.push(input);
              return {
                results: input.recipients.map((r) => ({ id: r.id, accepted: true, requestId: 'request-1' }))
              };
            }
            if (name === 'receipt') return { status: 'done', outcome: 'success' };
            throw Error('unexpected call');
          }
        }
      };
    }, initial);
    await page.goto(pathToFileURL(join(__dirname, '../editor/index.html')).href);
    const loc = (s) => page.locator(s),
      click = (s) => loc(s).click();
    const file = () => page.evaluate(() => JSON.parse(JSON.stringify(graph)));
    const size = async (s) => {
      const box = await loc(s).boundingBox();
      return [box.x + box.width / 2, box.y + box.height / 2];
    };
    async function drag(from, to) {
      await page.mouse.move(...(await size(from)));
      await page.mouse.down();
      await page.mouse.move(...to, { steps: 10 });
      await page.mouse.up();
    }
    const snap = async (name) => {
      if (process.env.SNAPSHOTS) await page.screenshot({ path: join(process.env.SNAPSHOTS, name + '.png') });
    };
    await loc('.node').first().waitFor();
    assert.equal(await loc('#rebuild + #export').count(), 1);
    assert.equal(await loc('#rebuild').innerText(), '다시 구성하기');
    assert.equal(await loc('.projectRow').count(), 0);
    assert.equal(await loc('.sessionRow').count(), 0);
    await click('#pickProject');
    assert(await loc('.pickArea').isVisible());
    await page.keyboard.press('Escape');
    assert.equal(await loc('.pickArea').count(), 0);
    assert.equal(await loc('.projectRow').count(), 0);
    assert.equal(await page.evaluate(() => window.pickToken), null);
    await click('#pickProject');
    await loc('.sessionRow').first().waitFor();
    assert.equal(await loc('.pickArea').count(), 0);
    assert.equal(await loc('.projectRow').count(), 1);
    assert.equal(await loc('.sessionRow').count(), 2);
    // Close the tab before editing any node, and reopen from document bytes alone.
    const workspace = 'a'.repeat(24);
    assert.equal(await page.evaluate(() => window.changes), 1);
    assert.deepEqual(
      await page.evaluate(() => JSON.parse(window.file)),
      Flow.projectDocument(Flow.preset(0), [], workspace)
    );
    await page.evaluate(() => sessionStorage.setItem('reopen', window.file));
    await page.reload();
    await loc('.sessionRow').first().waitFor();
    assert.equal(await page.evaluate(() => window.changes), 0);
    assert.equal(await loc('.projectRow[aria-pressed=true]').count(), 1);
    assert.equal(await loc('.sessionRow[aria-pressed=true]').count(), 0);
    assert.match(await loc('.sessionRow:last-child').textContent(), /release/);
    assert.equal(await page.evaluate(() => window.sent.length), 0);
    assert.deepEqual(await file(), Flow.preset(0));
    await click('.sessionRow:first-child');
    await loc('#goal').fill('결제 재시도 시 중복 주문 방지');
    await testClipboard(page, { loc, click, file });
    assert.equal(await loc('#goal').inputValue(), '');
    await loc('#goal').fill('리뷰 전용');
    await click('.tile[data-type="Polishing"]');
    await click('#adaptive');
    const review = await file();
    assert.equal(review.nodes.length, 5);
    await click('#rebuild');
    assert.deepEqual(await file(), { ...Flow.preset(0), goal: '리뷰 전용' });
    assert.equal(await loc('.sessionRow:last-child').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => window.sent.length), 0);
    assert.equal(await page.evaluate(() => window.savedRequest), undefined);
    await page.keyboard.press('Control+z');
    assert.deepEqual(await file(), review);
    await click('.sessionRow:first-child');
    assert.equal(await loc('#goal').inputValue(), '결제 재시도 시 중복 주문 방지');
    assert.equal((await file()).nodes.length, 4);
    await page.evaluate(() => (document.getElementById('toast').hidden = true));
    await snap('routing');
    const originalFlow = await file();
    const box = await loc('#canvas').boundingBox();
    await testSelection(page, { loc, click, file, size, drag, snap });
    const emptyDrop = [box.x + box.width - 20, box.y + box.height * 0.67];
    const output = '[data-id="n3"] .out',
      input = '[data-id="n3"] .in';
    await drag(output, emptyDrop);
    assert.equal(await loc('#nodeMenu button').count(), 8);
    assert(await loc('#nodeMenu').isVisible());
    const popup = await loc('#nodeMenu').boundingBox();
    assert(
      popup.x >= box.x &&
        popup.y >= box.y &&
        popup.x + popup.width <= box.x + box.width &&
        popup.y + popup.height <= box.y + box.height
    );
    await snap('connect');
    await page.keyboard.press('Escape');
    assert.deepEqual(await file(), originalFlow);
    assert(await loc('#nodeMenu').isHidden());
    await drag(output, emptyDrop);
    await click('#nodeMenu [data-type="Release"]');
    const linked = await file(),
      extra = linked.nodes.at(-1);
    assert.equal(extra.type, 'Release');
    assert.deepEqual(linked.edges, [...originalFlow.edges, ['n3', extra.id]]);
    await page.keyboard.down('Shift');
    await drag(input, await size('[data-id="n0"] .in'));
    assert.deepEqual(await file(), linked);
    await drag(input, [box.x + 20, box.y + 35]);
    assert.deepEqual(await file(), linked);
    assert(await loc('#nodeMenu').isHidden());
    const dropAt = await size('.node:last-child .in');
    await page.mouse.move(...(await size(input)));
    await page.mouse.down();
    await page.mouse.move(...dropAt, { steps: 8 });
    assert.equal(await loc('.previewLine').count(), 2);
    assert.deepEqual(await file(), linked);
    await page.mouse.up();
    await page.keyboard.up('Shift');
    assert.deepEqual(await file(), Flow.moveInputs(linked, 'n3', extra.id));
    await page.keyboard.press('Control+z');
    assert.deepEqual(await file(), linked);
    await page.keyboard.press('Control+z');
    assert.deepEqual(await file(), originalFlow);
    await click('#fit');
    await click('#all');
    assert.equal(await loc('.node.selected').getAttribute('data-id'), 'n0');
    assert.equal(await loc('#goal').inputValue(), '');
    await loc('#goal').fill('공통 Goal');
    await click('#deliver');
    assert(await loc('#confirm').isDisabled());
    await loc('#allowAll').check();
    assert(await loc('#confirm').isEnabled());
    await page.keyboard.press('Escape');
    await click('.sessionRow:first-child');
    await click('#export');
    await click('#saveConfirm');
    await page.waitForFunction(() =>
      document.querySelector('#saveResult').textContent.includes('스테이징 완료')
    );
    assert.equal(await page.evaluate(() => window.savedRequest.overwrite), true);
    assert.equal(await page.evaluate(() => window.savedRequest.data.trees.length), 3);
    assert.deepEqual(await page.evaluate(() => window.savedRequest.data.base), await file());
    await click('#saveDialog .dialogActions .close');
    const center = await size('[data-id="n1"]');
    const before = await file();
    await page.mouse.move(...center);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(center[0] + 30, center[1] + 15, { steps: 4 });
    await page.mouse.up({ button: 'right' });
    assert.deepEqual(await file(), before);
    assert(Math.abs((await size('[data-id="n1"]'))[0] - center[0] - 30) < 2);
    await click('#fit');
    assert.equal(await loc('.tile').count(), 8);
    assert.equal(await loc('.wire:not(.previewLine)').count(), 8);
    const start = await size('[data-id="n1"]');
    await drag('[data-id="n1"]', [start[0] + 20, start[1] + 30]);
    assert((await file()).nodes[1].y > 0);
    await click('#undo');
    assert.equal((await file()).nodes[1].y, 0);
    await click('#redo');
    assert((await file()).nodes[1].y > 0);
    await click('#arrange');
    await loc('#goal').fill('동시 요청 시 주문 중복 결제 방지');
    await click('#adaptive');
    assert.equal((await file()).mode, 'adaptive');
    await click('#templates');
    await loc('#templateName').fill('품질 검증');
    await click('#saveTemplate');
    await loc('#mine .item').waitFor();
    await click('#builtins .item:last-child button');
    assert.equal((await file()).nodes.length, 0);
    await click('.tile[data-type="Pre-Develop"]');
    await click('.tile[data-type="Testing"]');
    assert.equal((await file()).edges.length, 1);
    const mid = await loc('.hit').evaluate((e) => {
      const p = e.getPointAtLength(e.getTotalLength() / 2).matrixTransform(e.getScreenCTM());
      return [p.x, p.y];
    });
    await page.keyboard.down('Alt');
    await page.mouse.click(...mid);
    await page.keyboard.up('Alt');
    assert.equal((await file()).edges.length, 0);
    assert.equal((await file()).nodes.length, 2);
    await click('#undo');
    assert.equal((await file()).edges.length, 1);
    await page.mouse.click(...mid);
    await click('.tile[data-type="Polishing"]');
    assert.deepEqual(
      Flow.plan(await file()).order.map((n) => n.type),
      ['Pre-Develop', 'Polishing', 'Testing']
    );
    await click('#undo');
    await page.mouse.click(...mid);
    await page.keyboard.press('Delete');
    assert.equal((await file()).edges.length, 0);
    await click('#deliver');
    assert(!(await loc('#sendDialog').isVisible()));
    await click('.node:first-child .out');
    await click('.node:last-child .in');
    assert.equal((await file()).edges.length, 1);
    await click('.node:last-child .out');
    await click('.node:first-child .in');
    assert.equal((await file()).edges.length, 1);
    await loc('.tile[data-type="Push"]').dragTo(loc('#canvas'), { targetPosition: { x: 715, y: 415 } });
    assert.equal((await file()).nodes.length, 3);
    assert.equal((await file()).edges.length, 1);
    await drag('.node:nth-child(2) .out', await size('.node:last-child .in'));
    assert.equal((await file()).edges.length, 2);
    await loc('#vcs').selectOption('svn');
    await loc('#prompt').fill('소스 변경 내역을 점검하세요.');
    await click('#deliver');
    assert.match(await loc('#recipientInfo').textContent(), /결제 기능 개발/);
    assert(await loc('#confirm').isDisabled());
    await loc('#allowPush').check();
    assert(await loc('#confirm').isEnabled());
    assert.match(await loc('#output').inputValue(), /SVN 커밋을 수행/);
    await snap('delivery');
    await click('#confirm');
    await click('#check');
    assert.match(await loc('#delivery').textContent(), /응답/);
    const sent = await page.evaluate(() => window.sent);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].preview, Flow.compile(await file()));
    assert(await loc('#confirm').isDisabled());
    await click('#sendDialog .dialogActions .close');
    await loc('#goal').fill('두 번째 작업');
    await click('#templates');
    await click('#mine .item button:first-child');
    assert.equal((await file()).goal, '두 번째 작업');
    assert.equal((await file()).nodes.length, 4);
    await click('#deliver');
    assert.match(await loc('#recipientInfo').textContent(), /session1/);
    await page.keyboard.press('Escape');
    await click('#templates');
    await click('#builtins .item:nth-child(4) button');
    await click('.tile[data-type="Improvement"]');
    await click('.tile[data-type="Polishing"]');
    await click('.tile[data-type="Testing"]');
    assert.equal((await file()).nodes.length, 8);
    assert.equal(await loc('.flip').count(), 3);
    await page.mouse.move(150, 10);
    await page.evaluate(() => (document.getElementById('toast').hidden = true));
    await snap('wrapped');
    await click('#templates');
    await click('#mine .item button:first-child');
    await page.setViewportSize({ width: 850, height: 660 });
    await loc('.node').first().click();
    assert(await loc('#inspector').isVisible());
    await click('#inspector .closeDrawer');
    await page.setViewportSize({ width: 420, height: 710 });
    await page.evaluate(() => document.documentElement.classList.add('light'));
    await page.waitForTimeout(250);
    await click('#fit');
    await snap('small');
    assert(await loc('#rebuild').isVisible());
    assert(await loc('#export').isVisible());
    assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await page.evaluate(() => window.replaceFile('invalid json'));
    assert(await loc('#deliver').isDisabled());
    assert(await loc('#rebuild').isDisabled());
    assert.equal(await loc('.node').count(), 0);
    await page.evaluate(() => window.replaceFile(JSON.stringify(window.savedRequest.data)));
    await loc('.sessionRow').first().waitFor();
    assert.equal(await loc('.projectRow[aria-pressed=true]').count(), 1);
    assert.equal(await loc('.sessionRow').count(), 2);
    assert.equal(await loc('.sessionRow[aria-pressed=true]').count(), 0);
    assert.equal(await loc('#goal').inputValue(), '결제 재시도 시 중복 주문 방지');
    await click('.sessionRow:last-child');
    assert.deepEqual(await file(), review);
    await click('#rebuild');
    assert.equal((await file()).nodes.length, 4);
    await click('.sessionRow:first-child');
    assert.equal(await loc('#goal').inputValue(), '결제 재시도 시 중복 주문 방지');
    await click('#all');
    assert.equal(await loc('#goal').inputValue(), '공통 Goal');
    await click('.projectItem .square');
    assert.equal(await loc('.sessionRow').count(), 0);
    assert.equal(await loc('.projectRow').count(), 0);
    assert.equal(await page.evaluate(() => window.sent.length), 1);
    await page.evaluate(() => window.replaceFile(''));
    assert.equal(await loc('.node').count(), 4);
    assert.equal((await file()).edges.length, 4);
    assert.equal(await loc('.projectRow').count(), 0);
    await page.evaluate(() => window.replaceFile(JSON.stringify(GoalFlow.preset(4))));
    assert.equal(await loc('.node').count(), 0);
    await testReopen(page, { loc, click });
    assert.deepEqual(errors, []);
    console.log(
      'UI: drag/drop, edges, history, templates, targets, guarded send, status, compact and invalid documents OK'
    );
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
