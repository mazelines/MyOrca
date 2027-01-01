// A disposable repository pair isolates real Git operations from the user's projects.
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile, symlink, unlink } from 'node:fs/promises';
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
const relative = 'AgentGoals/기능 개발.agoal';
const draft = () => ({ version: 2, base: data, trees: [], pins: [workspace], workspace });
async function save(request = input, overwrite = false) {
  const { token } = await saver.prepare(request);
  return saver.save({ ...request, token, overwrite });
}
try {
  git(scratch, 'init', '--bare', '--initial-branch=main', remote);
  git(scratch, 'init', '--initial-branch=main', root);
  g('config', 'user.email', 'test@example.invalid');
  g('config', 'user.name', 'Goal Test');
  g('config', 'commit.gpgSign', 'false');
  g('config', 'core.hooksPath', join(scratch, 'no-hooks'));
  g('config', 'core.autocrlf', 'false');
  for (const name of ['../outside', 'a/b', 'CON', 'NUL.txt', '', 'x'.repeat(81)])
    await assert.rejects(saver.prepare({ ...input, name }), /파일 이름/);
  await assert.rejects(saver.prepare({ ...input, workspace: 'unregistered' }));
  const fresh = await saver.prepare(input);
  assert.equal(fresh.exists, false);
  assert.equal(fresh.stageOnly, true);
  await assert.rejects(saver.save({ ...input, token: fresh.token, confirmed: false }), /확인/);
  await assert.rejects(readFile(fresh.file), { code: 'ENOENT' });

  // No branch history, upstream or remote. Even the first commit must belong to the user.
  const first = await save();
  assert.equal(first.saved, true);
  assert.equal(first.staged, true);
  assert.equal(g('remote'), '');
  assert.equal(g('rev-list', '--all'), '');
  assert.deepEqual(JSON.parse(g('show', ':' + relative)), draft());
  assert.deepEqual(JSON.parse(await readFile(first.file, 'utf8')), draft());
  await assert.rejects(save(), /덮어쓸지/);
  assert.equal((await save(input, true)).unchanged, true);
  g('commit', '-m', 'User initial commit');
  assert.equal((await save(input, true)).staged, false);
  g('remote', 'add', 'origin', remote);
  g('push', '-u', 'origin', 'main');
  const published = git(remote, 'rev-parse', 'main');
  g('commit', '--allow-empty', '-m', 'Unpublished user work');
  const head = g('rev-parse', 'HEAD');
  assert.notEqual(head, published);
  await writeFile(join(root, 'keep.txt'), 'staged contents');
  g('add', 'keep.txt');
  const staged = g('ls-files', '--stage', 'keep.txt');
  await writeFile(join(root, 'keep.txt'), 'unstaged contents');
  const check = () => {
    assert.equal(g('ls-files', '--stage', 'keep.txt'), staged);
    assert.equal(g('status', '--porcelain', '--', 'keep.txt'), 'AM keep.txt');
    assert.equal(g('rev-parse', 'HEAD'), head);
    assert.equal(git(remote, 'rev-parse', 'main'), published);
  };

  data.goal = '아직 푸시하지 않은 작업';
  const previous = await saver.prepare(input);
  const result = await save(input, true);
  assert(result.saved && result.staged);
  assert.equal((await saver.prepare(input)).staged, true);
  assert.deepEqual(JSON.parse(g('show', ':' + relative)), draft());
  assert.deepEqual(g('-c', 'core.quotePath=false', 'diff', '--cached', '--name-only').split('\n'), [
    relative,
    'keep.txt'
  ]);
  await assert.rejects(saver.save({ ...input, token: previous.token, overwrite: true }), /변경/);
  check();

  // Protect both sides of a partially staged edit, including changes after the prompt.
  const old = await saver.prepare(input);
  await writeFile(first.file, 'manual edit');
  await assert.rejects(saver.save({ ...input, token: old.token, overwrite: true }), /변경/);
  const beforeStage = await saver.prepare(input);
  g('add', '--', relative);
  await assert.rejects(saver.save({ ...input, token: beforeStage.token, overwrite: true }), /변경/);
  await writeFile(first.file, 'another edit');
  await assert.rejects(save(), /덮어쓸지/);
  assert.equal(g('show', ':' + relative), 'manual edit');
  assert.equal(await readFile(first.file, 'utf8'), 'another edit');
  const alt = { ...input, name: '다른 이름' };
  const copy = await save(alt);
  assert(copy.saved && copy.staged);
  assert.deepEqual(JSON.parse(g('show', ':AgentGoals/다른 이름.agoal')), draft());
  assert.equal(g('show', ':' + relative), 'manual edit');
  assert.equal(await readFile(first.file, 'utf8'), 'another edit');
  assert((await save(input, true)).staged);
  assert.deepEqual(JSON.parse(g('show', ':' + relative)), draft());
  check();

  // A previously untracked file, or one that appeared after preparation, also needs consent.
  const vacant = { ...input, name: 'untracked' };
  const prompt = await saver.prepare(vacant);
  await writeFile(prompt.file, 'external contents');
  await assert.rejects(saver.save({ ...vacant, token: prompt.token, overwrite: false }), /변경/);
  await assert.rejects(save(vacant), /덮어쓸지/);
  assert.equal(await readFile(prompt.file, 'utf8'), 'external contents');
  assert((await save(vacant, true)).staged);

  const tree = { key: 'one:' + 'b'.repeat(24), workspace, name: '리뷰', flow: Flow.preset(2) };
  const other = 'd'.repeat(24);
  input.data = {
    version: 2,
    base: data,
    trees: [tree],
    pins: [other],
    workspace: other,
    keys: ['session'],
    allowPush: true
  };
  g('remote', 'set-url', 'origin', join(scratch, 'missing.git'));
  const scoped = { ...draft(), trees: [tree] };
  assert((await save(input, true)).staged);
  assert.deepEqual(JSON.parse(g('show', ':' + relative)), scoped);
  for (const bad of [
    { ...tree, key: 'workspace:' + other },
    { ...tree, workspace: other, key: 'one:' + 'c'.repeat(24) }
  ]) {
    input.data.trees.push(bad);
    await assert.rejects(save(input, true), /프로젝트가 일치하지/);
    input.data.trees.pop();
  }
  assert.deepEqual(JSON.parse(await readFile(first.file, 'utf8')), scoped);

  // Failure to stage must leave the file on disk and allow a retry without any edits.
  await writeFile(join(root, '.gitignore'), 'AgentGoals/ignored.agoal\n');
  const ignored = await save({ ...input, name: 'ignored' });
  assert(ignored.saved && !ignored.staged && ignored.warning);
  assert.deepEqual(JSON.parse(await readFile(ignored.file, 'utf8')), scoped);
  assert.equal(g('ls-files', '--', 'AgentGoals/ignored.agoal'), '');
  const lock = join(root, '.git', 'index.lock');
  await writeFile(lock, '', { flag: 'wx' });
  let locked;
  try {
    locked = await save({ ...input, name: 'locked' });
    assert(locked.saved && !locked.staged && locked.warning);
    assert.deepEqual(JSON.parse(await readFile(locked.file, 'utf8')), scoped);
  } finally {
    await unlink(lock);
  }
  const retry = await save({ ...input, name: 'locked' }, true);
  assert(retry.saved && retry.staged && retry.unchanged);
  check();

  const folder = join(scratch, 'local');
  await mkdir(folder);
  const local = projectSaver(async () => [{ workspace, root: folder, kind: 'folder' }]);
  await symlink(root, join(folder, 'AgentGoals'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(local.prepare(input), /실제 프로젝트/);
  await unlink(join(folder, 'AgentGoals'));
  const plain = await local.save({ ...input, ...(await local.prepare(input)) });
  assert(plain.saved && !plain.staged && plain.warning);
  assert.deepEqual(JSON.parse(await readFile(plain.file, 'utf8')), scoped);
  check();
  console.log(
    'Project: local save, only Goal staged, no commit or push, overwrite, save as, cancel, conflicts and retry OK'
  );
} finally {
  await rm(scratch, { recursive: true, force: true });
}
