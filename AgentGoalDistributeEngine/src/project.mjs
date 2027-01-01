import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { join, isAbsolute } from 'node:path';
import {
  constants,
  copyFile,
  lstat,
  realpath,
  readFile,
  writeFile,
  mkdir,
  rename,
  link,
  unlink
} from 'node:fs/promises';
import Flow from '../editor/flow.js';

const execute = promisify(execFile);
const digest = (s) => createHash('sha256').update(s).digest('hex');
function ensure(condition, message) {
  if (!condition) throw new Error(message);
}
async function stat(path) {
  try {
    return await lstat(path);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}
function serialize(data, workspace) {
  const keys = new Set();
  const rows = data?.version === 2 ? data.trees : [];
  ensure(Array.isArray(rows), '세션 트리 목록을 확인하세요.');
  const trees = rows.map((row) => {
    ensure(
      row?.workspace === workspace &&
        Flow.validTreeKey(row.key, workspace) &&
        !keys.has(row.key) &&
        typeof row.name === 'string' &&
        row.name.length <= 300,
      '세션 트리와 프로젝트가 일치하지 않습니다.'
    );
    keys.add(row.key);
    return { key: row.key, workspace, name: row.name, flow: Flow.parse(row.flow) };
  });
  // The confirmed destination is authoritative, even for a draft with no session tree.
  const base = Flow.parse(data?.version === 2 ? data.base : data);
  return Flow.collectImages(Flow.projectDocument(base, trees, workspace), data.imageData);
}

async function git(root, ...args) {
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_LITERAL_PATHSPECS: '1',
    GIT_NO_LAZY_FETCH: '1'
  };
  // A worker launched from a Git command must not inherit another repository's index.
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[key];
  const { stdout } = await execute('git', ['-C', root, ...args], {
    env,
    windowsHide: true,
    timeout: 5000,
    maxBuffer: 1024 * 1024
  });
  return stdout.trim();
}
export async function indexState(root, relative, kind) {
  if (kind !== 'git') return { warning: 'Git 프로젝트가 아니어서 로컬 파일만 저장합니다.' };
  try {
    if ((await realpath(await git(root, 'rev-parse', '--show-toplevel'))) !== root)
      return { warning: 'Git 루트가 달라 이 폴더에는 파일만 저장합니다.' };
    const entries = await git(root, 'ls-files', '--stage', '--', relative);
    if (/^\d+ [a-f0-9]+ [123]\t/m.test(entries))
      return { warning: '이 파일에 병합 충돌이 있어 자동 스테이징을 건너뜁니다.' };
    const staged = !!(await git(root, 'diff', '--cached', '--name-only', '--', relative));
    return { entries, staged };
  } catch {
    return { warning: 'Git 상태를 확인할 수 없어 로컬 파일만 저장합니다.' };
  }
}
function cleanFilename(name) {
  ensure(
    typeof name === 'string' &&
      /^[\p{L}\p{N}_-][\p{L}\p{N}_ .-]{0,78}[\p{L}\p{N}_-]$|^[\p{L}\p{N}_-]$/u.test(name) &&
      !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name),
    '파일 이름에는 문자, 숫자, 공백, 점, 밑줄과 하이픈을 사용하세요.'
  );
  return name + '.agoal';
}

export const maxBytes = 4 * 1024 * 1024;
export async function readTarget(dir, file) {
  const folder = await stat(dir);
  if (!folder) return null;
  ensure(
    folder.isDirectory() && !folder.isSymbolicLink() && (await realpath(dir)) === dir,
    'AgentGoals가 실제 프로젝트 폴더인지 확인하세요.'
  );
  const existing = await stat(file);
  if (!existing) return null;
  ensure(
    existing.isFile() && !existing.isSymbolicLink() && existing.size < maxBytes,
    '4MB 미만의 일반 Goal 파일만 저장할 수 있습니다.'
  );
  return readFile(file);
}
async function writeGoal({ dir, file, prev }, bytes) {
  if (!(await stat(dir))) await mkdir(dir);
  ensure((await realpath(dir)) === dir, '프로젝트 경로가 변경되었습니다.');
  const tmp = join(dir, '.' + randomUUID() + '.tmp');
  try {
    await writeFile(tmp, bytes, { flag: 'wx' });
    const now = await readTarget(dir, file);
    ensure(prev ? now?.equals(prev) : !now, '저장 중 파일이 변경되었습니다. 다시 확인하세요.');
    // A new name must never replace a file created after the confirmation.
    if (prev) await rename(tmp, file);
    else {
      try {
        await link(tmp, file);
      } catch (error) {
        // Some removable drives and shared folders do not support hard links.
        if (!['ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EPERM'].includes(error.code)) throw error;
        await copyFile(tmp, file, constants.COPYFILE_EXCL);
      }
    }
  } finally {
    await unlink(tmp).catch(() => {});
  }
}
export async function stageGoal({ root, dir, file, relative, kind, index }, bytes, signal) {
  if (index.warning) return { staged: false, warning: index.warning };
  try {
    const current = await indexState(root, relative, kind);
    if (
      current.warning ||
      current.entries !== index.entries ||
      current.staged !== index.staged ||
      !(await readTarget(dir, file))?.equals(bytes) ||
      signal?.aborted
    )
      return { staged: false, warning: '저장 중 파일 또는 Git 상태가 바뀌어 스테이징을 건너뛰었습니다.' };
    await git(root, 'add', '--', relative);
    const staged = !!(await git(root, 'diff', '--cached', '--name-only', '--', relative));
    return { staged };
  } catch {
    return { staged: false, warning: '스테이징 실패 · Git 잠금, 쓰기 권한과 .gitignore를 확인하세요.' };
  }
}
export function projectSaver(registry) {
  const active = new Set();
  async function inspect({ workspace, name }) {
    const row = (await registry()).find((w) => w.workspace === workspace);
    ensure(
      row && ['git', 'folder'].includes(row.kind) && isAbsolute(row.root),
      '등록된 로컬 프로젝트를 선택하세요.'
    );
    const root = await realpath(row.root);
    const filename = cleanFilename(name);
    const dir = join(root, 'AgentGoals'),
      file = join(dir, filename),
      relative = 'AgentGoals/' + filename;
    const prev = await readTarget(dir, file);
    const index = await indexState(root, relative, row.kind);
    const token = digest(JSON.stringify([root, workspace, relative, prev && digest(prev), index]));
    return {
      workspace,
      root,
      dir,
      file,
      relative,
      kind: row.kind,
      prev,
      index,
      token,
      exists: !!prev || !!index.staged
    };
  }
  async function prepare(input) {
    const { workspace, file, token, exists, index } = await inspect(input);
    return {
      workspace,
      file,
      token,
      exists,
      staged: !!index.staged,
      warning: index.warning || '',
      stageOnly: true
    };
  }
  async function save(input) {
    const { workspace } = input;
    ensure(
      input.confirmed === true && !active.has(workspace),
      '저장을 먼저 확인하세요. 다른 저장이 진행 중일 수 있습니다.'
    );
    active.add(workspace);
    try {
      const target = await inspect(input);
      ensure(
        target.token === input.token,
        '저장 대상이나 파일 또는 스테이징 내용이 변경되었습니다. 다시 확인하세요.'
      );
      ensure(!target.exists || input.overwrite === true, '기존 파일을 덮어쓸지 확인하세요.');
      const bytes = Buffer.from(JSON.stringify(serialize(input.data, workspace), null, 2) + '\n');
      ensure(bytes.length < maxBytes, 'Goal 파일은 4MB 미만으로 저장하세요.');
      const unchanged = !!target.prev?.equals(bytes);
      if (!unchanged) await writeGoal(target, bytes);
      // A failed Git operation never rolls back a successful local save.
      const result = await stageGoal(target, bytes);
      return { file: target.file, saved: true, unchanged, ...result };
    } finally {
      active.delete(workspace);
    }
  }
  return { prepare, save };
}
