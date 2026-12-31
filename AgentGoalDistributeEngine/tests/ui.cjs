// Browser regression test: fake host only. No real chats, network calls or writes to Orca.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { readFileSync } = require('node:fs');
const Flow = require('../editor/flow.js');
const initial = readFileSync(join(__dirname, '../templates/design.agoal'), 'utf8');
assert.deepEqual(JSON.parse(initial), Flow.preset(0));

async function run() {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1420, height: 860 } });
    const errors = [];
    page.setDefaultTimeout(3500);
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e);
    });
    await page.addInitScript((text) => {
      const saved = new Map();
      window.sent = [];
      window.file = text;
      window.orca = {
        document: {
          session: async () => ({
            value: text,
            readOnly: false,
            change(value) {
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
                token: 'abc',
                file: 'D:/demo/AgentGoals/workflow.agoal',
                branch: 'main',
                remote: 'origin'
              };
            if (name === 'project.save') {
              window.savedRequest = input;
              return { commit: '0123456789' };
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
    assert.match(await loc('.sessionRow:last-child').textContent(), /release/);
    assert.equal(await page.evaluate(() => window.sent.length), 0);
    assert.deepEqual(await file(), Flow.preset(0));
    await click('.sessionRow:first-child');
    await loc('#goal').fill('결제 재시도 시 중복 주문 방지');
    await click('.sessionRow:last-child');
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
    await page.waitForFunction(() => document.querySelector('#saveResult').textContent.includes('01234567'));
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
    assert.equal(await loc('.projectRow').count(), 0);
    assert.equal(await loc('.sessionRow').count(), 0);
    assert.equal(await loc('#goal').inputValue(), '결제 재시도 시 중복 주문 방지');
    await loc('#filter').fill('OrcaCustom');
    await click('.projectRow');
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
