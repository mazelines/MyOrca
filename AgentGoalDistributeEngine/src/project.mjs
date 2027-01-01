import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { join, isAbsolute } from 'node:path';
import { lstat, realpath, readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises';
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
  return Flow.projectDocument(base, trees, workspace);
}
function matchesLegacy(previous, next) {
  // Allow only a lossless registration upgrade. Never drop unknown fields or existing pins.
  if (previous?.version === 1)
    return !next.trees.length && JSON.stringify(previous) === JSON.stringify(next.base);
  if (previous?.version !== 2) return false;
  const { base, trees } = next;
  return JSON.stringify(previous) === JSON.stringify({ version: 2, base, trees });
}
async function git(root, ...args) {
  try {
    const { stdout } = await execute('git', ['-C', root, ...args], {
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_LITERAL_PATHSPECS: '1' },
      windowsHide: true,
      timeout: 25000,
      maxBuffer: 1024 * 1024
    });
    return stdout.trim();
  } catch {
    throw Error('Git ' + args[0] + ' 실패 · 현재 브랜치, 저장소 상태와 원격 인증을 확인하세요.');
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
export function projectSaver(registry) {
  const active = new Set();
  async function inspect(input) {
    const { workspace } = input;
    const row = (await registry()).find((w) => w.workspace === workspace);
    ensure(row && row.kind === 'git' && isAbsolute(row.root), '등록된 로컬 Git 워크스페이스를 선택하세요.');
    const root = await realpath(row.root);
    ensure(
      (await realpath(await git(root, 'rev-parse', '--show-toplevel'))) === root,
      '선택한 폴더가 Git 루트와 다릅니다.'
    );
    const name = cleanFilename(input.name);
    const dir = join(root, 'AgentGoals'),
      file = join(dir, name),
      relative = 'AgentGoals/' + name;
    const folder = await stat(dir);
    ensure(
      !folder || (folder.isDirectory() && !folder.isSymbolicLink() && (await realpath(dir)) === dir),
      'AgentGoals가 실제 프로젝트 폴더인지 확인하세요.'
    );
    const existing = await stat(file);
    ensure(
      !existing || (existing.isFile() && !existing.isSymbolicLink() && existing.size < 4 * 1024 * 1024),
      '일반 Goal 파일만 저장할 수 있습니다.'
    );
    const prev = existing ? await readFile(file) : null;
    const branch = await git(root, 'branch', '--show-current');
    ensure(branch, '작업 브랜치를 체크아웃하세요.');
    const [remote, ref] = (
      await git(
        root,
        'for-each-ref',
        '--format=%(upstream:remotename)%09%(upstream:remoteref)',
        'refs/heads/' + branch
      )
    ).split('\t');
    ensure(
      remote && remote !== '.' && !remote.startsWith('-') && ref === 'refs/heads/' + branch,
      '같은 이름의 원격 추적 브랜치를 연결하세요.'
    );
    const remoteUrl = await git(root, 'remote', 'get-url', '--push', '--all', remote);
    ensure(
      remoteUrl && !remoteUrl.includes('\n') && !remoteUrl.startsWith('-'),
      '원격 푸시 주소가 하나인 저장소만 지원합니다.'
    );
    ensure(
      remoteUrl === (await git(root, 'remote', 'get-url', remote)),
      '조회 주소와 푸시 주소가 다릅니다. 같은 원격 저장소를 사용하세요.'
    );
    const head = await git(root, 'rev-parse', 'HEAD');
    const token = digest(
      JSON.stringify([root, workspace, relative, branch, head, remote, remoteUrl, prev ? digest(prev) : null])
    );
    return { workspace, root, file, relative, branch, remote, ref, head, token, exists: !!prev, prev, dir };
  }
  async function prepare(input) {
    const { workspace, file, branch, remote, token, exists } = await inspect(input);
    return { workspace, file, branch, remote, token, exists };
  }
  async function save(input) {
    const { workspace } = input;
    ensure(
      input.confirmed === true && !active.has(workspace),
      '프로젝트 저장을 먼저 확인하세요. 다른 저장이 진행 중일 수 있습니다.'
    );
    active.add(workspace);
    try {
      const { root, file, dir, relative, branch, remote, ref, head, token, prev } = await inspect(input);
      ensure(token === input.token, '저장 대상이나 파일이 변경되었습니다. 다시 확인하세요.');
      const data = serialize(input.data, workspace);
      const text = JSON.stringify(data, null, 2) + '\n';
      const g = (...args) => git(root, ...args);
      // A Ctrl+S in the editor may have saved the same document in compact JSON.
      let same = false,
        upgrade = false;
      if (prev) {
        try {
          const previous = JSON.parse(prev.toString('utf8'));
          same = JSON.stringify(previous, null, 2) + '\n' === text;
          upgrade = !same && matchesLegacy(previous, data);
        } catch {
          /* The normal dirty-file check will protect a manual edit. */
        }
      }
      const subject = 'Save Goal ' + relative;
      const upstream = (await g('ls-remote', '--exit-code', '--heads', remote, ref)).split(/\s/)[0];
      let commit;
      if (upstream !== head) {
        // Retrying a failed push is safe only for an exact one-file, one-parent save.
        ensure(
          same &&
            (await g('show', '-s', '--format=%P', head)) === upstream &&
            (await g('show', '-s', '--format=%s', head)) === subject &&
            (await g('diff', '--name-only', '--no-renames', upstream, head)) ===
              (await g('ls-files', '--error-unmatch', '--', relative)) &&
            !(await g('status', '--porcelain', '--', relative)),
          '원격과 로컬 커밋이 다릅니다. 기존 커밋을 함께 푸시하지 않도록 중단했습니다. 먼저 동기화하세요.'
        );
        commit = head;
      } else {
        const dirty = await g('status', '--porcelain', '--untracked-files=all', '--', relative);
        if (same && !dirty) return { unchanged: true, file, branch, commit: head };
        ensure(
          !dirty || same || upgrade,
          '이 파일에 별도 변경이 있습니다. 다른 이름을 사용하거나 먼저 기존 변경을 정리하세요.'
        );
        if (dirty && (await g('diff', '--cached', '--name-only', '--', relative)))
          ensure(
            !upgrade && !(await g('diff', '--name-only', '--', relative)),
            'Goal 파일의 스테이징 내용이 다릅니다. 먼저 변경을 정리하세요.'
          );
        ensure(
          !prev || (await g('ls-files', '--', relative)),
          '같은 이름의 미추적 파일이 있습니다. 다른 이름을 사용하세요.'
        );
        if (!same) {
          if (!(await stat(dir))) await mkdir(dir);
          ensure((await realpath(dir)) === dir, '프로젝트 경로가 변경되었습니다.');
          const tmp = join(dir, '.' + randomUUID() + '.tmp');
          await writeFile(tmp, text, { flag: 'wx' });
          try {
            const now = await stat(file);
            ensure(
              prev ? now?.isFile() && prev.equals(await readFile(file)) : !now,
              '저장 중 파일이 변경되었습니다.'
            );
            await rename(tmp, file);
          } catch (e) {
            await unlink(tmp).catch(() => {});
            throw e;
          }
        }
        await g('add', '--', relative);
        ensure(
          (await g('rev-parse', 'HEAD')) === head && (await g('branch', '--show-current')) === branch,
          '저장 도중 브랜치가 바뀌었습니다.'
        );
        if (!(await g('diff', '--cached', '--name-only', '--', relative)))
          return { unchanged: true, file, branch, commit: head };
        await g('commit', '--only', '-m', subject, '--', relative);
        commit = await g('rev-parse', 'HEAD');
        ensure(
          (await g('show', '-s', '--format=%P', commit)) === head &&
            (await g('diff', '--name-only', '--no-renames', head, commit)) ===
              (await g('ls-files', '--error-unmatch', '--', relative)),
          '예상하지 않은 커밋입니다. 푸시하지 않았습니다.'
        );
      }
      try {
        await g('push', '--no-follow-tags', '--recurse-submodules=no', remote, commit + ':' + ref);
        ensure((await g('ls-remote', '--heads', remote, ref)).split(/\s/)[0] === commit, 'remote');
      } catch {
        throw Error(
          '로컬 커밋 ' +
            commit.slice(0, 8) +
            ' 완료 · 원격 반영을 확인하지 못했습니다. 같은 내용으로 다시 저장하면 확인 후 푸시합니다.'
        );
      }
      return { file, commit, branch, remote };
    } finally {
      active.delete(workspace);
    }
  }
  return { prepare, save };
}
