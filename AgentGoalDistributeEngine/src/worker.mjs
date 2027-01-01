import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isAbsolute, join } from 'node:path';
import { createHash } from 'node:crypto';
import Flow from '../editor/flow.js';
import { projectSaver } from './project.mjs';
import { editorSaveStager } from './editor-save.mjs';
import { projectHandles } from './handles.mjs';
import { imageBridge } from './images.mjs';

const execute = promisify(execFile);
function executable(env) {
  if (env.ORCA_CLI_COMMAND && isAbsolute(env.ORCA_CLI_COMMAND)) return env.ORCA_CLI_COMMAND;
  if (process.platform === 'win32' && env.LOCALAPPDATA)
    return join(env.LOCALAPPDATA, 'Programs', 'orca', 'resources', 'bin', 'orca.exe');
  return 'orca';
}

// No shell or terminal. A lost response to a send must never cause a retry.
export async function cli(...args) {
  const wait = args[1] === 'wait';
  let raw;
  try {
    raw = (
      await execute(executable(process.env), [...args, '--environment', 'local', '--json'], {
        timeout: args[1] === 'send' ? 20000 : 9000,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024
      })
    ).stdout;
  } catch (e) {
    if (!e.stdout) throw Error('unavailable');
    raw = e.stdout;
  }
  const data = JSON.parse(raw);
  if (wait && data.result?.status) return data.result;
  if (!data.ok || !data.result) {
    const error = Error('refused');
    error.unsent = data.error?.data?.effectsApplied === false;
    throw error;
  }
  return data.result;
}
const idOK = (id) => typeof id === 'string' && /^[\w-]{6,128}$/.test(id);
const digest = (id) => createHash('sha256').update(id).digest('hex').slice(0, 24);
const clean = (s) =>
  typeof s === 'string' ? s.replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, 96) : '';
const signature = (a) =>
  createHash('sha256')
    .update(JSON.stringify([a.orcaSessionId, a.worktreeId, a.agent, a.paneKey, a.title, a.repo, a.workspace]))
    .digest('hex')
    .slice(0, 24);
const unknown = {
  error: '수신 여부를 확인하지 못했습니다. 다시 전송하기 전에 대상 채팅을 확인하세요.',
  uncertain: true
};

export function dispatcher(run = cli, images = imageBridge()) {
  const recent = new Map(),
    active = new Set(),
    receipts = new Set();
  async function targets() {
    const data = await run('agent', 'list');
    const rows = new Map();
    for (const a of data.agents) {
      if (a.kind !== 'chat' || a.hostId !== 'local' || !idOK(a.orcaSessionId) || rows.has(a.orcaSessionId))
        continue;
      // Use the host's exact workspace identity. Labels and branches can repeat.
      const workspace = typeof a.worktreeId === 'string' && a.worktreeId.trim() ? digest(a.worktreeId) : '';
      rows.set(a.orcaSessionId, {
        id: a.orcaSessionId,
        key: signature(a),
        tree: digest(JSON.stringify([a.worktreeId, a.orcaSessionId])),
        agent: clean(a.agent),
        state: clean(a.state),
        title: clean(a.title) || '제목 없는 채팅',
        workspace,
        project: [clean(a.repo), clean(a.workspace)].filter(Boolean).join(' / ') || '워크스페이스 정보 없음',
        updated: Number(a.updatedAt) || 0
      });
    }
    return [...rows.values()].sort((a, b) => b.updated - a.updated);
  }
  async function registry() {
    const [{ repos }, { worktrees }] = await Promise.all([
      run('repo', 'list'),
      run('worktree', 'ps', '--limit', '1000')
    ]);
    // Only actual project rows can be registered. Synthetic bot folders have no repo entry.
    const members = new Map();
    for (const w of worktrees) {
      if (
        w.hostId !== 'local' ||
        w.bot ||
        w.botHome ||
        w.isArchived ||
        !w.repoId ||
        typeof w.worktreeId !== 'string' ||
        !w.worktreeId
      )
        continue;
      if (!members.has(w.repoId)) members.set(w.repoId, []);
      members.get(w.repoId).push(w);
    }
    const result = [];
    for (const repo of repos) {
      if (
        !repo.id ||
        !repo.path ||
        !repo.displayName ||
        repo.hidden ||
        (repo.hostId && repo.hostId !== 'local')
      )
        continue;
      const rows = members.get(repo.id);
      if (!rows?.length) continue;
      const main = rows.find((w) => w.isMainWorktree);
      // Keep the file keys from the first release for projects already bound on main.
      const workspace = digest(main?.worktreeId || 'project:' + repo.id);
      result.push({
        workspace,
        repoId: repo.id,
        root: repo.path,
        kind: repo.kind,
        project: clean(repo.displayName),
        branches: new Map(rows.map((w) => [digest(w.worktreeId), clean(w.displayName || w.branch)]))
      });
    }
    return result;
  }
  async function search(input) {
    const q = clean(input?.query).trim().toLowerCase();
    if (!q) return [];
    const hits = (await registry()).filter((p) => p.project.toLowerCase().includes(q) || p.workspace === q);
    return hits
      .slice(0, 12)
      .map(({ workspace, project, root }) => ({ workspace, project, root: clean(root) }));
  }
  async function projectSessions(project) {
    return (await targets())
      .filter((s) => project.branches.has(s.workspace))
      .map((s) => ({
        ...s,
        branch: project.branches.get(s.workspace),
        workspace: project.workspace,
        project: project.project
      }));
  }
  async function directory(input) {
    const ids = Array.isArray(input?.ids) ? input.ids : [];
    const pins = new Set(
      Array.isArray(input?.pins) ? input.pins.filter(Flow.validWorkspace).slice(0, Flow.MAX_PROJECTS) : []
    );
    if (!ids.length && !pins.size) return { sessions: [], projects: [], matched: [] };
    const incoming = new Set(ids.filter((id) => typeof id === 'string' && id.length <= 2048).slice(0, 100));
    const registryRows = await registry();
    const matched = registryRows
      .filter((p) => incoming.has(p.repoId) || incoming.has(p.workspace) || incoming.has(p.root))
      .map((p) => p.workspace);
    const projects = registryRows
      .filter((p) => matched.includes(p.workspace) || pins.has(p.workspace))
      .map(({ project, workspace }) => ({ project, workspace }));
    const chosen = matched[0] || input.workspace;
    const selected = registryRows.find(
      (p) => p.workspace === chosen && projects.some((row) => row.workspace === chosen)
    );
    // Project registration and project saves still work when the chat CLI is unavailable.
    if (!selected) return { sessions: [], projects, matched };
    try {
      return { sessions: await projectSessions(selected), projects, matched };
    } catch {
      return { sessions: [], projects, matched, sessionsUnavailable: true };
    }
  }
  async function deliver(current, text) {
    try {
      const result = await run('agent', 'send', 'orca_session_id:' + current.id, text);
      const requestId = result.requestId ?? result.request?.id;
      if (idOK(requestId)) {
        receipts.add(requestId);
        if (receipts.size > 200) receipts.delete(receipts.values().next().value);
        return { accepted: true, requestId };
      }
      return { accepted: true };
    } catch (e) {
      return e.unsent ? { error: 'Orca가 요청을 거절했습니다.' } : unknown;
    }
  }
  async function dispatch(input, signal, panel) {
    let d, text;
    try {
      d = Flow.parse(input.flow);
      text = Flow.compile(d, await images.paths(d, panel));
    } catch {
      return {
        error: d?.images
          ? '첨부 파일과 목표를 확인하고 지시문을 다시 열어 주세요.'
          : '목표, 연결 상태와 노드 내용을 확인하세요.'
      };
    }
    if (input.approved !== true || input.preview !== text)
      return { error: '대상 채팅과 최종 지시문을 다시 확인하세요.' };
    if (d.nodes.some((n) => n.type === 'Push') && input.allowPush !== true)
      return { error: '저장소 반영 지시를 별도로 확인하세요.' };
    const { scope, recipients } = input;
    if (
      !Array.isArray(recipients) ||
      !recipients.length ||
      !recipients.every((a) => idOK(a?.id) && idOK(a.key)) ||
      new Set(recipients.map((a) => a.id)).size !== recipients.length ||
      !['one', 'workspace'].includes(scope) ||
      (scope === 'one' && recipients.length !== 1)
    )
      return { error: '수신 대상을 다시 지정하세요.' };
    if (!idOK(input.workspace)) return { error: '프로젝트를 확인하세요.' };
    if (scope === 'workspace' && input.allowAll !== true)
      return { error: '프로젝트 전체 전달을 확인하세요.' };
    if (recipients.some((a) => active.has(a.id))) return { error: '대상 중 하나에 이미 전송 중입니다.' };
    recipients.forEach((a) => active.add(a.id));
    try {
      let current;
      try {
        const project = (await registry()).find((p) => p.workspace === input.workspace);
        if (!project) return { stale: true, error: '등록된 로컬 프로젝트를 다시 선택하세요.' };
        current = await projectSessions(project);
      } catch {
        return { error: '채팅 목록을 확인할 수 없어 전송하지 않았습니다.' };
      }
      const roster = current.filter((a) => a.workspace === input.workspace);
      // Never add new sessions implicitly, and never deliver to a partial or renamed roster.
      if (
        (scope === 'workspace' && roster.length !== recipients.length) ||
        recipients.some((a) => !roster.some((s) => s.id === a.id && s.key === a.key))
      ) {
        return { stale: true, error: '담당 세션이 바뀌었습니다. 수신 대상을 다시 지정하세요.' };
      }
      if (signal?.aborted) return { error: '취소되어 전송하지 않았습니다.' };
      const results = [];
      for (let start = 0; start < recipients.length; start += 4) {
        const chunk = recipients.slice(start, start + 4);
        results.push(
          ...(await Promise.all(
            chunk.map(async (a) => ({
              id: a.id,
              ...(signal?.aborted ? { error: '취소되어 미전송' } : await deliver(a, text))
            }))
          ))
        );
      }
      return { results };
    } finally {
      recipients.forEach((a) => active.delete(a.id));
    }
  }
  function send(input, signal, panel = undefined) {
    if (!idOK(input?.operation)) return { error: '요청 ID가 올바르지 않습니다.' };
    if (!recent.has(input.operation)) {
      if (recent.size >= 200) recent.delete(recent.keys().next().value);
      recent.set(input.operation, dispatch(input, signal, panel));
    }
    return recent.get(input.operation);
  }
  async function check(id) {
    if (!receipts.has(id)) return { error: '현재 워커의 전송 기록이 없습니다. 채팅을 직접 확인하세요.' };
    try {
      const result = await run('agent', 'wait', id, '--timeout', '1');
      return { status: clean(result.status), outcome: clean(result.outcome) };
    } catch {
      return { error: '상태를 조회하지 못했습니다. 대상 채팅을 확인하세요.' };
    }
  }
  return { targets, directory, search, registry, send, check };
}
export default function activate(orca) {
  return registerWorker(orca, cli);
}
export function registerWorker(orca, run, images = imageBridge()) {
  const service = dispatcher(run, images);
  const handles = projectHandles(service.registry);
  const saver = projectSaver(service.registry);
  const stager = editorSaveStager(
    async () => (await run('worktree', 'ps', '--limit', '1000')).worktrees,
    (message) => orca.log(message)
  );
  const saving = (fn) => async (input, context) => {
    try {
      return await fn(input, context.panel.id);
    } catch (error) {
      return { error: error.message };
    }
  };
  const handlers = [
    orca.hooks.on('editor.save.before', stager.beforeSave),
    orca.panels.handle('projects.pick', (input) => handles.start(input)),
    orca.panels.handle('projects.pickStatus', (input) => handles.status(input)),
    orca.panels.handle('project.prepare', saving(saver.prepare)),
    orca.panels.handle('images.chunk', saving(images.chunk)),
    orca.panels.handle('images.prepare', saving(images.prepare)),
    orca.panels.handle(
      'project.save',
      saving((input, panel) => {
        if (!input.upload) return saver.save(input);
        const data = { ...input.data, imageData: images.take(input.upload, panel) };
        return saver.save({ ...input, data });
      })
    ),
    orca.panels.handle('projects.search', async (input) => ({ projects: await service.search(input) })),
    orca.panels.handle('sessions', async (input) => {
      try {
        return await service.directory(input);
      } catch {
        return { error: '로컬 Orca CLI에 연결하지 못했습니다. 지시문을 복사해 사용할 수 있습니다.' };
      }
    }),
    orca.panels.handle('deliver', (input, context) => service.send(input, context.signal, context.panel.id)),
    orca.panels.handle('receipt', (input) => service.check(input?.id))
  ];
  return () => {
    stager.dispose();
    images.dispose();
    handles.close();
    handlers.forEach((h) => h.dispose());
  };
}
