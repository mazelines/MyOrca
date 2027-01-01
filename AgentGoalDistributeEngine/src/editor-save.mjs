import { lstat, realpath } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { indexState, maxBytes, readTarget, stageGoal } from './project.mjs';

// The hook gets an editor path, unrelated to the projects or recipients inside the Goal.
function under(root, file) {
  const path = relative(root, file);
  return path && !isAbsolute(path) && !path.split(sep).some((s) => s === '..' || s.toLowerCase() === '.git');
}
function localPath(value) {
  return typeof value === 'string' && !/^(?:[\\/]{2}|[a-z]+:\/\/)/i.test(value) && !value.includes('\0');
}
async function identify(rows, workspaceId, path) {
  const candidates = rows.filter(
    (w) =>
      w.hostId === 'local' &&
      (w.workspaceKind === 'git' || w.workspaceKind === 'folder-workspace') &&
      !w.bot &&
      !w.botHome &&
      !w.isArchived &&
      localPath(w.path) &&
      isAbsolute(w.path) &&
      (workspaceId ? w.worktreeId === workspaceId : isAbsolute(path) && under(w.path, path))
  );
  if (candidates.length !== 1) return;
  const root = await realpath(candidates[0].path);
  const file = resolve(root, path);
  if (!under(root, file)) return;
  const name = relative(root, file);
  if (process.platform === 'win32' && name.includes(':')) return;
  const dir = await realpath(dirname(file));
  if (relative(dir, dirname(file)) !== '') return;
  // Windows editors may pass differently cased directory names. Use the real
  // spelling for readTarget's link check. indexState still requires a Git root.
  return { root, dir, file, relative: name.split(sep).join('/'), kind: 'git' };
}
async function stamp(file) {
  try {
    const s = await lstat(file, { bigint: true });
    if (!s.isFile() || s.isSymbolicLink()) throw Error('Not a regular file');
    return [s.dev, s.ino, s.mtimeNs, s.ctimeNs, s.size].join(':');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}
const normalized = (text) => text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

// Ctrl+S after autosave may not rewrite the file. A stable matching disk copy
// also counts, even when the index still contains an earlier revision.
async function afterWrite(target, before, text, signal) {
  const expected = normalized(text);
  let checked = null;
  const waits = [45, 100, 160, 200, 260, 350, 500, 700, 900, 1100];
  for (const [attempt, ms] of waits.entries()) {
    await delay(ms, undefined, { signal });
    const next = await stamp(target.file);
    // Give a pending write a chance to replace the old copy before reading it.
    if (!next || next === checked || (attempt === 0 && next === before)) continue;
    const bytes = await readTarget(target.dir, target.file);
    checked = next;
    if (!bytes || normalized(bytes.toString('utf8')) !== expected) continue;
    if (signal.aborted) return;
    if ((await stamp(target.file)) !== next) continue;
    return stageGoal(target, bytes, signal);
  }
  return { warning: 'Goal 저장 내용을 디스크에서 확인하지 못해 스테이징을 건너뛰었습니다.' };
}

export function editorSaveStager(listWorktrees, log) {
  const pending = new Map();
  async function beforeSave({ path, workspaceId, text }) {
    // Ignore other file types before any lookup or inspection of the content.
    if (
      !localPath(path) ||
      extname(path).toLowerCase() !== '.agoal' ||
      path.split(/[\\/]/).includes('..') ||
      typeof text !== 'string'
    )
      return;
    const key = JSON.stringify([workspaceId, path]);
    pending.get(key)?.abort();
    const task = new AbortController();
    pending.set(key, task);
    const finish = () => {
      if (pending.get(key) === task) pending.delete(key);
    };
    if (Buffer.byteLength(text) >= maxBytes) {
      log('Goal 파일이 4MB 이상이어서 자동 스테이징을 건너뛰었습니다.');
      return finish();
    }
    // Leave headroom under Orca's 2 s deadline. Never delay the save for git add.
    const deadline = new AbortController();
    try {
      const snapshot = async () => {
        const target = await identify(await listWorktrees(), workspaceId, path);
        if (!target || task.signal.aborted) return;
        const [before, index] = await Promise.all([
          stamp(target.file),
          indexState(target.root, target.relative, target.kind)
        ]);
        return { target: { ...target, index }, before };
      };
      const item = await Promise.race([snapshot(), delay(1450, null, { signal: deadline.signal })]);
      if (!item || task.signal.aborted) {
        if (!task.signal.aborted)
          log(
            item === null
              ? '저장 경로 확인 시간 초과로 자동 스테이징을 건너뛰었습니다.'
              : '저장한 Goal 파일의 로컬 작업공간을 확인할 수 없어 스테이징을 건너뛰었습니다.'
          );
        task.abort();
        return finish();
      }
      if (item.target.index.warning) {
        log(item.target.index.warning);
        return finish();
      }
      void afterWrite(item.target, item.before, text, task.signal)
        .then((result) => {
          if (task.signal.aborted || !result) return;
          log(
            result.warning ||
              (result.staged ? 'Goal 파일 스테이징 완료' : 'Goal 파일에 커밋할 변경 사항이 없습니다.')
          );
        })
        .catch(() => {
          if (!task.signal.aborted) log('저장한 Goal 파일의 스테이징을 확인하세요.');
        })
        .finally(finish);
    } catch {
      finish();
      if (!task.signal.aborted) log('저장 위치를 확인할 수 없어 자동 스테이징을 건너뛰었습니다.');
    } finally {
      deadline.abort();
    }
  }
  return {
    beforeSave,
    dispose() {
      for (const task of pending.values()) task.abort();
      pending.clear();
    }
  };
}
