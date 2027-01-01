// A disposable repository pair isolates real Git operations from the user's projects.
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { projectSaver } from '../src/project.mjs';
import Flow from '../editor/flow.js';
const scratch = await mkdtemp(join(tmpdir(), 'agoal-git-'));
const root = join(scratch, 'work'),
  remote = join(scratch, 'local.git');
const git = (dir, ...args) =>
  execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
const g = (...args) => git(root, ...args);
const workspace = 'a'.repeat(24);
const saver = projectSaver(async () => [{ workspace, root, kind: 'git' }]);
const data = Flow.preset(0);
data.goal = '결제 재시도 중복 방지';
const input = { workspace, name: '기능 개발', data, confirmed: true };
const run = async () => saver.save({ ...input, ...(await saver.prepare(input)) });
try {
  git(scratch, 'init', '--bare', '--initial-branch=main', remote);
  git(scratch, 'init', '--initial-branch=main', root);
  g('config', 'user.email', 'test@example.invalid');
  g('config', 'user.name', 'Goal Test');
  g('config', 'commit.gpgSign', 'false');
  g('config', 'core.hooksPath', join(scratch, 'no-hooks'));
  g('config', 'core.autocrlf', 'false');
  g('commit', '--allow-empty', '-m', 'Initial');
  g('remote', 'add', 'origin', remote);
  g('push', '-u', 'origin', 'main');
  await writeFile(join(root, 'keep.txt'), 'staged contents');
  g('add', 'keep.txt');
  const staged = g('ls-files', '--stage', 'keep.txt');
  await writeFile(join(root, 'keep.txt'), 'unstaged contents');
  const check = () => {
    assert.equal(g('ls-files', '--stage', 'keep.txt'), staged);
    assert.equal(g('status', '--porcelain', '--', 'keep.txt'), 'AM keep.txt');
    assert.equal(g('rev-parse', 'HEAD'), git(remote, 'rev-parse', 'refs/heads/main'));
    assert.equal(
      g('-c', 'core.quotePath=false', 'diff', '--name-only', 'HEAD^', 'HEAD'),
      'AgentGoals/기능 개발.agoal'
    );
  };
  await assert.rejects(saver.prepare({ ...input, name: '../outside' }));
  await assert.rejects(saver.prepare({ ...input, workspace: 'unregistered' }));
  g('remote', 'set-url', '--push', 'origin', join(scratch, 'other.git'));
  await assert.rejects(saver.prepare(input), /푸시 주소/);
  g('config', '--unset', 'remote.origin.pushurl');
  const first = await run();
  check();
  const draft = () => ({ version: 2, base: data, trees: [], pins: [workspace], workspace });
  assert.deepEqual(JSON.parse(await readFile(first.file, 'utf8')), draft());
  assert.equal((await run()).unchanged, true);
  const old = await saver.prepare(input);
  data.goal = '갱신';
  await run();
  check();
  await assert.rejects(saver.save({ ...input, ...old }), /변경/);
  data.goal = '문서 편집기에서 저장';
  await writeFile(first.file, JSON.stringify(data) + '\n');
  g('add', '--', first.file);
  await assert.rejects(run(), /스테이징/);
  g('restore', '--staged', '--', first.file);
  await run();
  check();
  assert.deepEqual(JSON.parse(await readFile(first.file, 'utf8')), draft());
  data.goal = '등록된 초안 저장';
  await writeFile(first.file, JSON.stringify(draft()) + '\n');
  await run();
  check();
  assert.equal((await run()).unchanged, true);
  const original = await readFile(first.file);
  for (const changed of [
    { ...data, note: 'user edit' },
    { ...draft(), pins: [], workspace: '' }
  ]) {
    const contents = JSON.stringify(changed);
    await writeFile(first.file, contents);
    await assert.rejects(run(), /별도 변경/);
    assert.equal(await readFile(first.file, 'utf8'), contents);
  }
  await writeFile(first.file, 'manual edit');
  await assert.rejects(run(), /별도 변경/);
  assert.equal(await readFile(first.file, 'utf8'), 'manual edit');
  await writeFile(first.file, original);
  const tree = { key: 'one:' + 'b'.repeat(24), workspace, name: '리뷰', flow: Flow.preset(2) };
  input.data = { version: 2, base: data, trees: [tree] };
  await writeFile(first.file, JSON.stringify(input.data));
  await run();
  check();
  const scoped = { ...draft(), trees: [tree] };
  assert.deepEqual(JSON.parse(await readFile(first.file, 'utf8')), scoped);
  const other = 'd'.repeat(24);
  input.data = { ...input.data, pins: [other], workspace: other, keys: ['session'], allowPush: true };
  assert.equal((await run()).unchanged, true);
  assert.deepEqual(JSON.parse(g('show', 'HEAD:AgentGoals/기능 개발.agoal')), scoped);
  input.data.trees.push({ ...tree, key: 'workspace:' + other });
  await assert.rejects(run(), /프로젝트가 일치하지/);
  input.data.trees.pop();
  input.data.trees.push({ ...tree, key: 'one:' + 'c'.repeat(24), workspace: 'd'.repeat(24) });
  await assert.rejects(run(), /프로젝트가 일치하지/);
  input.data.trees.pop();
  g('commit', '--allow-empty', '--only', '-m', 'Local work');
  const before = git(remote, 'rev-parse', 'main');
  data.goal = '세 번째 작업';
  await assert.rejects(run(), /동기화/);
  assert.equal(git(remote, 'rev-parse', 'main'), before);
  assert.equal(g('ls-files', '--stage', 'keep.txt'), staged);
  console.log(
    'Git: scoped drafts and trees, legacy upgrades, isolated push, unchanged save, index/worktree and conflict guards OK'
  );
} finally {
  await rm(scratch, { recursive: true, force: true });
}
