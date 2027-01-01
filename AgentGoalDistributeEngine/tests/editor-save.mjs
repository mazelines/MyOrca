// Simulate the host's write only after the save hook returns. No user repository is touched.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, mkdir, readFile, rename, symlink, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { editorSaveStager } from '../src/editor-save.mjs';

const tmp = await realpath(await mkdtemp(join(tmpdir(), 'agoal-ctrl-s-')));
const root = join(tmp, 'work');
const row = { worktreeId: 'active', workspaceKind: 'git', hostId: 'local', path: root };
const folder = { ...row, worktreeId: 'folder', workspaceKind: 'folder-workspace' };
const logs = [];
let queries = 0;
const service = editorSaveStager(
  async () => {
    queries++;
    return [
      row,
      { ...row, hostId: 'ssh', worktreeId: 'remote' },
      { ...folder, worktreeId: 'subdir', path: join(root, 'plans') },
      { ...folder, path: join(tmp, 'folder') }
    ];
  },
  (s) => logs.push(s)
);
const path = 'plans/goal 1.agoal';
const file = join(root, path);
const event = { workspaceId: row.worktreeId, path, text: '{"goal":"new"}\n' };
const git = (...args) =>
  execFileSync('git', ['-C', root, ...args], { windowsHide: true, encoding: 'utf8', stdio: 'pipe' }).trim();
const entry = () => git('ls-files', '--stage', '--', path);
async function eventually(check) {
  const deadline = Date.now() + 6000;
  while (!check() && Date.now() < deadline) await delay(80);
  assert(check(), JSON.stringify({ logs, index: entry() }));
}
try {
  await mkdir(root);
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  git('config', 'core.hooksPath', join(tmp, 'no-hooks'));
  await mkdir(join(root, 'plans'));
  await writeFile(join(root, 'other.txt'), 'unrelated');
  git('add', '--', 'other.txt');
  const unrelated = git('ls-files', '--stage', '--', 'other.txt');
  await writeFile(join(root, 'other.txt'), 'new unstaged changes');
  for (const wrong of ['notes.txt', '../escape.agoal', '//server/share/a.agoal', 'document.agoal.bak'])
    await service.beforeSave({ ...event, path: wrong });
  assert.equal(queries, 0);
  // The host can skip the disk write on Ctrl+S after autosave. Even if no timestamp
  // changes, the explicit save must replace the older index entry with the disk bytes.
  await writeFile(file, 'staged draft');
  git('add', '--', path);
  await writeFile(file, event.text);
  await delay(180);
  assert.equal(git('show', ':' + path), 'staged draft', 'autosave alone must not stage');
  await service.beforeSave(event);
  await eventually(() => logs.some((s) => s.includes('스테이징 완료')));
  assert.equal(git('show', ':' + path), event.text.trim());
  const initial = entry();
  await writeFile(file, 'unstaged changes');
  await service.beforeSave({ ...event, text: 'cancelled edit' });
  await eventually(() => logs.some((s) => s.includes('디스크에서 확인하지 못해')));
  assert.equal(entry(), initial, 'cancelled edit is never staged');
  await service.beforeSave(event);
  await writeFile(file, 'different contents');
  await delay(180);
  assert.equal(entry(), initial, 'do not stage another edit');
  const changed = { ...event, text: '{"goal":"changed"}\n' };
  await service.beforeSave(changed);
  await writeFile(join(root, 'temp'), changed.text.replace('\n', '\r\n'));
  await rename(join(root, 'temp'), file);
  await eventually(() => entry() !== initial);
  assert.equal(git('show', ':' + path), changed.text.trim());
  const first = entry();
  await service.beforeSave({ ...event, workspaceId: 'remote' });
  await service.beforeSave({ ...event, workspaceId: 'subdir', path: 'goal 1.agoal' });
  assert(logs.some((s) => s.includes('Git 루트')));
  await service.beforeSave({ ...event, path: join(tmp, 'outside.agoal') });
  await service.beforeSave({ ...event, workspaceId: null });
  await writeFile(file, 'not the current file');
  await delay(180);
  assert.equal(entry(), first);

  // A newly created file and a subsequent rapid save must stage the most recent bytes.
  const second = join(root, 'second.agoal');
  await service.beforeSave({ ...event, workspaceId: null, path: second, text: 'draft' });
  await writeFile(second, 'draft');
  await eventually(() => !!git('ls-files', '--stage', '--', 'second.agoal'));
  assert.equal(git('show', ':second.agoal'), 'draft');
  // A folder workspace may itself be a Git root. Never stage in its parent.
  const folderRoot = join(tmp, 'folder');
  await mkdir(folderRoot);
  const folderEvent = { ...event, workspaceId: 'folder', path: 'first.AGOAL' };
  await writeFile(join(folderRoot, folderEvent.path), '\uFEFF' + event.text.replace('\n', '\r\n'));
  await service.beforeSave(folderEvent);
  assert(logs.some((s) => s.includes('Git 상태를 확인할 수 없어')));
  git('init', '-q', '-b', 'main', folderRoot);
  await service.beforeSave(folderEvent);
  await eventually(() => !!git('-C', folderRoot, 'ls-files', '--stage', '--', folderEvent.path));
  assert.equal(git('-C', folderRoot, 'show', ':' + folderEvent.path), event.text.trim());
  assert.equal(git('ls-files', '--stage', '--', folderEvent.path), '');
  await service.beforeSave({ ...event, text: 'earlier' });
  await service.beforeSave({ ...event, text: 'last' });
  await writeFile(file, 'earlier');
  await delay(160);
  assert.equal(entry(), first);
  await writeFile(file, 'last');
  await eventually(() => git('show', ':' + path) === 'last');

  // A concurrent manual Git action must win over this hook.
  await service.beforeSave({ ...event, text: 'automatic' });
  await writeFile(file, 'user stage');
  git('add', '--', path);
  await writeFile(file, 'automatic');
  await eventually(() => logs.some((s) => s.includes('Git 상태가 바뀌어')));
  assert.equal(git('show', ':' + path), 'user stage');
  await mkdir(join(tmp, 'external'));
  await symlink(
    join(tmp, 'external'),
    join(root, 'alias'),
    process.platform === 'win32' ? 'junction' : 'dir'
  );
  await service.beforeSave({ ...event, path: 'alias/out.agoal' });
  await writeFile(join(tmp, 'external', 'out.agoal'), event.text);
  await service.beforeSave(event);
  service.dispose();
  await writeFile(file, event.text);
  await delay(200);
  assert.equal(git('show', ':' + path), 'user stage');
  assert.equal(git('ls-files', '--stage', '--', 'other.txt'), unrelated);
  assert.equal(await readFile(join(root, 'other.txt'), 'utf8'), 'new unstaged changes');
  assert.equal(git('rev-list', '--all'), '');
  assert(!logs.some((l) => l.includes(event.text)));
  console.log(
    'Ctrl+S: autosaved/unchanged, CRLF/BOM, folder roots, creation, cancellation, rapid saves, index and disposal OK'
  );
} finally {
  service.dispose();
  await rm(tmp, { recursive: true, force: true });
}
