// Real browser and worker, disposable Git project. No system clipboard or live sessions.
const { chromium } = require('playwright');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { tmpdir } = require('node:os');
const { mkdtemp, mkdir, realpath, readFile, rm, writeFile } = require('node:fs/promises');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const Flow = require('../editor/flow.js');

async function run() {
  const { registerWorker } = await import('../src/worker.mjs');
  const { imageBridge } = await import('../src/images.mjs');
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'agoal-paste-')));
  const root = join(temp, 'project'),
    images = imageBridge(temp);
  const git = (...args) =>
    execFileSync('git', ['-C', root, ...args], {
      windowsHide: true,
      encoding: 'utf8',
      stdio: 'pipe',
      maxBuffer: 5 * 1024 * 1024
    }).trim();
  const handlers = new Map(),
    sent = [],
    errors = [];
  const row = {
    repoId: 'repo-1',
    worktreeId: 'branch-test',
    hostId: 'local',
    path: root,
    isMainWorktree: true
  };
  const deactivate = registerWorker(
    {
      panels: {
        handle(key, fn) {
          handlers.set(key, fn);
          return { dispose() {} };
        }
      },
      hooks: {
        on() {
          return { dispose() {} };
        }
      }
    },
    async (...args) => {
      if (args[0] === 'repo')
        return { repos: [{ id: row.repoId, path: root, displayName: 'Example', kind: 'git' }] };
      if (args[0] === 'worktree') return { worktrees: [row] };
      if (args[1] === 'list')
        return {
          agents: ['A', 'B'].map((label) => ({
            kind: 'chat',
            worktreeId: row.worktreeId,
            hostId: 'local',
            agent: 'codex',
            title: 'Session ' + label,
            orcaSessionId: 'session-' + label
          }))
        };
      assert.equal(args[1], 'send');
      sent.push(args);
      return { requestId: 'receipt-123' };
    },
    images
  );
  const request = (key, payload, id = 'one') => handlers.get(key)(payload, { panel: { id } });
  let browser;
  try {
    await mkdir(root);
    git('init', '-q', '-b', 'main');
    git('config', 'core.hooksPath', join(temp, 'no-hooks'));
    const { projects } = await request('projects.search', { query: 'Example' });
    const initial = Flow.projectDocument(Flow.preset(0), [], projects[0].workspace);
    const screenshot = await readFile(join(__dirname, '../assets/designer.png'));
    const icon = await readFile(join(__dirname, '../assets/icon.png'));
    let chunks = 0,
      delivery;
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1340, height: 820 } });
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.exposeFunction('workerRequest', (name, input) => {
      assert(Buffer.byteLength(JSON.stringify(input)) < 256 * 1024);
      if (name === 'images.chunk') chunks++;
      if (name === 'deliver') delivery = input;
      return request(name, input);
    });
    await page.addInitScript((text) => {
      window.file = text;
      window.orca = {
        on(event, fn) {
          if (event === 'editor.flush') window.flushImages = fn;
        },
        document: {
          session: async () => ({
            value: window.file,
            change(value) {
              window.file = value;
            },
            flush() {},
            onReplace(fn) {
              window.reopen = fn;
            }
          }),
          setViewState() {}
        },
        storage: {
          keys: async () => [],
          set: async (key, val) => {
            window.template = val;
          }
        },
        plugin: { request: window.workerRequest }
      };
    }, JSON.stringify(initial));
    await page.goto(pathToFileURL(join(__dirname, '../editor/index.html')).href);
    const goal = page.locator('#goal'),
      chips = page.locator('#goalImages .imageChip');
    const paste = async (files) =>
      goal.evaluate(
        async (el, items) => {
          const clipboardData = new DataTransfer();
          for (const [type, b64] of items) {
            const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
            clipboardData.items.add(new File([bytes], 'clip', { type }));
          }
          const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true });
          el.dispatchEvent(event);
          await window.flushImages();
          return event.defaultPrevented;
        },
        files.map(([type, b]) => [type, b.toString('base64')])
      );
    const doc = () => page.evaluate(() => JSON.parse(window.file));
    await page.click('.sessionRow:first-child');
    await goal.fill('Compare here please');
    await goal.evaluate((el) => el.setSelectionRange(8, 12));
    assert.equal(await paste([]), false);
    await paste([['image/svg+xml', icon]]);
    assert.equal(await chips.count(), 0);
    assert.equal(await goal.inputValue(), 'Compare here please');
    assert(
      await paste([
        ['image/png', screenshot],
        ['image/png', icon]
      ])
    );
    assert.equal(await goal.inputValue(), 'Compare [Image #1] [Image #2] please');
    assert.equal(await chips.count(), 2);
    assert.equal(Object.keys((await doc()).imageData).length, 2);
    await chips.first().locator('img').click();
    await page.waitForFunction(() => document.getElementById('fullImage').naturalWidth > 0);
    await page.keyboard.press('Escape');
    await chips.first().locator('.square').click();
    assert.equal(await chips.count(), 1);
    assert(!JSON.stringify((await doc()).imageData).includes(screenshot.toString('base64')));
    await page.keyboard.press('Control+z');
    assert.equal(await chips.count(), 2);
    await page.keyboard.press('Control+y');
    assert.equal(await chips.count(), 1);
    await page.keyboard.press('Control+z');
    await page.click('#rebuild');
    assert.equal(await chips.count(), 2);
    await page.click('#templates');
    await page.fill('#templateName', 'Flow');
    await page.click('#saveTemplate');
    assert.equal(await page.evaluate(() => window.template.flow.images), undefined);
    await page.keyboard.press('Escape');
    await page.click('.sessionRow:last-child');
    assert.equal(await chips.count(), 0);
    await page.click('.sessionRow:first-child');
    assert.equal(await chips.count(), 2);
    await page.click('#export');
    await page.click('#saveConfirm');
    await page.waitForFunction(() =>
      document.querySelector('#saveResult').textContent.includes('스테이징 완료')
    );
    const saved = JSON.parse(git('show', ':AgentGoals/workflow.agoal'));
    assert.deepEqual(saved.imageData, (await doc()).imageData);
    assert.equal(git('ls-files'), 'AgentGoals/workflow.agoal');
    assert(chunks > 1);
    await page.keyboard.press('Escape');
    await page.evaluate((data) => window.reopen(JSON.stringify(data)), saved);
    assert.equal(await chips.count(), 2);
    await page.click('.sessionRow:first-child');
    await page.click('#deliver');
    await page.waitForSelector('#sendDialog[open]');
    assert.equal(sent.length, 0);
    const output = await page.inputValue('#output');
    const lines = output.split('\n').filter((s) => s.startsWith('[Image #'));
    assert.equal(lines.length, 2);
    const paths = lines.map((s) => s.slice(s.indexOf('] ') + 2));
    assert.deepEqual(await readFile(paths[0]), screenshot);
    assert.deepEqual(await readFile(paths[1]), icon);
    assert.equal(await page.locator('#previewImages img').count(), 2);
    await page.click('#confirm');
    await page.waitForFunction(() => document.querySelector('#delivery').textContent.includes('전달 접수'));
    assert.deepEqual(sent, [['agent', 'send', 'orca_session_id:session-A', output]]);
    assert((await request('deliver', { ...delivery, operation: 'other-panel' }, 'two')).error);
    await writeFile(paths[0], 'replaced');
    assert((await request('deliver', { ...delivery, operation: 'tampered' })).error);
    assert.equal(sent.length, 1);
    await page.keyboard.press('Escape');
    await goal.fill('Text only');
    assert.equal(await chips.count(), 0);
    await goal.fill('업무 화면을 참고해서 개선해 주세요.');
    await page.setInputFiles('#imagePicker', join(__dirname, '../assets/routing.png'));
    await chips.first().waitFor();
    if (process.env.SNAPSHOTS)
      await page.screenshot({ path: join(process.env.SNAPSHOTS, 'goal-images.png') });
    await page.evaluate(() => window.reopen(''));
    await goal.fill('Test');
    await paste([['image/png', icon]]);
    assert.equal((await doc()).version, 1);
    await goal.press('Backspace');
    await goal.press('Backspace');
    assert.equal((await doc()).imageData, undefined);
    await paste([['image/png', Buffer.concat([screenshot, Buffer.alloc(1024 * 1024)])]]);
    assert.match(Object.values((await doc()).imageData)[0], /^data:image\/webp;base64,/);
    await page.evaluate(() => window.reopen(''));
    await goal.focus();
    await paste([
      ['image/png', icon],
      ['image/png', icon]
    ]);
    assert.equal(await chips.count(), 2);
    assert.equal(Object.keys((await doc()).imageData).length, 1);
    const previous = await doc();
    await paste(Array(7).fill(['image/png', icon]));
    assert.deepEqual(await doc(), previous);
    assert.throws(() => images.chunk({ token: 'a'.repeat(32), offset: 8, part: 'x' }, 'one'));
    assert.throws(() => images.take('token', 'other-panel'));
    await page.evaluate((data) => window.reopen(JSON.stringify({ ...data, imageData: {} })), previous);
    assert(await goal.isDisabled());
    assert.deepEqual(errors, []);
    console.log(
      'Images: paste, picker, undo/redo, templates, trees, chunking, Git save, reopen, preview, delivery and integrity OK'
    );
  } finally {
    await browser?.close();
    deactivate();
    await rm(temp, { recursive: true, force: true });
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
