import { test, assert, mockEditorHost, mockHost, mountWorker } from 'orca/testing';
import Flow from './flow.js';
import * as worker from '../src/worker.mjs';

const example = (index = 0) => ({ ...Flow.preset(index), goal: '예외 처리 개선' });
test('each template makes independent node objects', () => {
  assert.equal(Object.keys(Flow.catalog).length, 8);
  for (const type of Object.keys(Flow.catalog)) {
    const a = Flow.node(type, 'first', 0, 0),
      b = Flow.node(type, 'second', 1, 0);
    a.prompt = '수정';
    assert.notEqual(a.prompt, b.prompt);
    assert(b.done.trim());
  }
  assert.match(Flow.catalog['Pre-Develop'].prompt, /리뷰.+생략/);
  assert.match(Flow.catalog.Polishing.prompt, /동작을 유지/);
});
test('a fork joins only after both branches and dragging preserves instructions', () => {
  const d = example(),
    text = Flow.compile(d);
  assert.match(text, /4\. Improvement[^\n]+\n선행 단계: 2, 3/);
  d.nodes[1].x = 2000;
  d.nodes[2].y = -300;
  assert.equal(text, Flow.compile(d));
  assert.equal(text, Flow.compile(Flow.arrange(d)));
  d.mode = 'adaptive';
  assert.match(Flow.compile(d), /순서는 자율/);
});
test('execution follows links even if reverse to creation order', () => {
  const d = example(1);
  d.edges = [['n1', 'n0']];
  assert.match(Flow.compile(d), /1\. Testing[\s\S]+2\. Pre-Develop/);
});
test('moving all input wires preserves all other links and validates the entire change atomically', () => {
  const graph = example();
  graph.nodes.push(Flow.node('Release', 'extra', 920, 100));
  graph.edges.push(['n3', 'extra']);
  const original = Flow.clone(graph);
  const moved = Flow.moveInputs(graph, 'n3', 'extra');
  assert.deepEqual(moved.edges, [
    ['n0', 'n1'],
    ['n0', 'n2'],
    ['n1', 'extra'],
    ['n2', 'extra'],
    ['n3', 'extra']
  ]);
  assert.deepEqual(graph, original);
  assert.throws(() => Flow.moveInputs(graph, 'n3', 'n0'), /순환/);
  assert.throws(() => Flow.moveInputs(graph, 'n3', 'n1'), /같은 노드/);
  assert.throws(() => Flow.moveInputs(graph, 'n1', 'n2'), /중복/);
  assert.throws(() => Flow.moveInputs(graph, 'n0', 'n2'), /없습니다/);
  assert.deepEqual(graph, original);
});
test('cycle, missing endpoint, duplicate, disconnected or empty flows are refused', () => {
  const d = example();
  assert.throws(() => Flow.connect(d, 'n3', 'n0'), /순환/);
  assert.throws(() => Flow.connect(d, 'n0', 'n1'), /중복/);
  assert.throws(() => Flow.connect(d, 'n0', 'x'), /연결/);
  assert.throws(() => Flow.compile({ ...d, edges: [] }), /떨어진/);
  assert.throws(() => Flow.compile(example(4)), /노드/);
  assert.throws(() => Flow.compile(Flow.preset(0)), /목표/);
  assert.throws(() => Flow.compile({ ...d, nodes: [...d.nodes, d.nodes[0]] }), /중복 ID/);
});
test('reopening documents never restores a destination or push confirmation', () => {
  const d = Flow.parse({ ...example(), id: 'chat-777', allowPush: true, command: 'anything' });
  assert(!('id' in d || 'allowPush' in d || 'command' in d));
  assert.throws(() => Flow.parse({ ...d, version: 2 }));
  assert.throws(() => Flow.parse({ ...d, goal: 'ignored\0text' }));
  assert.throws(() => Flow.parse({ ...d, nodes: [{ ...d.nodes[0], type: '__proto__' }] }));
});
test('project pins survive save and replacement without inheriting recipients or view state', async () => {
  const a = 'a'.repeat(24),
    b = 'b'.repeat(24);
  const oldView = { workspace: a, pins: [a], scope: 'workspace', keys: ['old'] };
  const host = mockEditorHost({ text: JSON.stringify(example()) });
  const doc = await host.orca.document!.session<string>({ debounceMs: 120 });
  const data = { ...Flow.projectDocument(example(), [], b), pins: [a, b, a] };
  doc.change(JSON.stringify(data));
  await host.flush();
  assert(host.text !== undefined);
  const stored = JSON.parse(host.text);
  assert.deepEqual(Flow.registration({ ...stored, keys: ['forged'], allowPush: true }, oldView), {
    pins: [a, b],
    workspace: b
  });
  host.replace(JSON.stringify({ ...stored, pins: [], workspace: '' }));
  await host.flush();
  assert.deepEqual(Flow.registration(JSON.parse(doc.value), oldView), { pins: [], workspace: '' });
  doc.dispose();
  host.dispose();
});
test('legacy tree projects are inferred only without explicit pins and invalid IDs are rejected', () => {
  const a = 'a'.repeat(24),
    b = 'b'.repeat(24);
  const legacy = { version: 2, trees: [a, a, b].map((workspace) => ({ workspace })) };
  assert.deepEqual(Flow.registration(legacy), { pins: [a, b], workspace: a });
  assert.deepEqual(Flow.registration({ ...legacy, pins: [], workspace: a }), { pins: [], workspace: '' });
  assert.deepEqual(Flow.registration({ ...legacy, pins: [b], workspace: a }), { pins: [b], workspace: b });
  assert.deepEqual(Flow.registration(example()), { pins: [], workspace: '' });
  assert.deepEqual(Flow.registration(example(), { pins: [a, 'invalid'], keys: ['private'] }), {
    pins: [a],
    workspace: a
  });
  for (const pins of [null, a, ['../path'], [a.toUpperCase()], [false], Array(Flow.MAX_PROJECTS + 1).fill(a)])
    assert.throws(() => Flow.registration({ ...legacy, pins }), /등록 목록/);
  const many = Array.from({ length: Flow.MAX_PROJECTS + 1 }, (_, i) => ({
    workspace: i.toString(16).padStart(24, '0')
  }));
  assert.equal(Flow.registration({ version: 2, trees: many }).pins.length, Flow.MAX_PROJECTS);
  assert(!Flow.validTreeKey('workspace:' + b, a));
  assert(Flow.validTreeKey('workspace:' + a, a));
});
test('push is explicitly Git, SVN or auto and release only builds', () => {
  const d = example(3);
  assert.match(Flow.compile(d), /SVN이면 커밋/);
  d.nodes[4].vcs = 'git';
  assert.match(Flow.compile(d), /Git 커밋 및 푸시/);
  d.nodes[4].vcs = 'svn';
  assert.match(Flow.compile(d), /SVN 커밋을 수행/);
  assert.match(Flow.compile(d), /게시하거나 배포하지 마세요/);
});
test('Orca save flush and external replacement keep valid graph JSON', async () => {
  const host = mockEditorHost({ text: JSON.stringify(example()) });
  const doc = await host.orca.document!.session<string>({ debounceMs: 120 });
  const next = Flow.parse(doc.value);
  next.nodes[0].prompt = '직접 작성';
  doc.change(JSON.stringify(next));
  await host.flush();
  assert.deepEqual(Flow.parse(host.text), next);
  host.replace(JSON.stringify(example(1)));
  await host.flush();
  assert.equal(Flow.parse(doc.value).nodes.length, 2);
  doc.dispose();
  host.dispose();
});
test('node clipboard projects only the selection and preserves the destination', () => {
  const graph = example(3);
  graph.nodes[4].vcs = 'svn';
  const part = Flow.copyNodes(graph, new Set(['n3', 'n4', '@projectNode']));
  assert.equal(part.nodes.length, 2);
  assert.equal(part.nodes[1].vcs, 'svn');
  assert.deepEqual(part.edges, [['n3', 'n4']]);
  const target = example(1);
  let serial = 0;
  const pasted = Flow.pasteNodes(target, part, { x: 12, y: 14 }, () => 'copy' + ++serial);
  assert.equal(pasted.graph.nodes[3].vcs, 'svn');
  assert.deepEqual(pasted.graph.edges.at(-1), ['copy1', 'copy2']);
  assert.deepEqual(target, example(1));
  assert.throws(() => Flow.copyNodes(graph, new Set(['@sessionNode'])));
  assert.throws(() => Flow.pasteNodes(target, part, { x: 0, y: 0 }, () => 'n0'), /중복/);
  assert.throws(() => Flow.nodeFragment({ ...part, edges: [['n3', 'n0']] }));
  assert.throws(
    () =>
      Flow.nodeFragment({
        ...part,
        edges: [
          ['n3', 'n4'],
          ['n4', 'n3']
        ]
      }),
    /순환/
  );
  const full = {
    ...target,
    nodes: Array.from({ length: Flow.MAX }, (_, i) => Flow.node('Testing', 'n' + i, 0, 0))
  };
  assert.throws(() => Flow.pasteNodes(full, part, { x: 0, y: 0 }, () => 'new'), /40/);
});
test('image markers bind to this goal only, and the compiler needs a prepared path for each one', () => {
  const id = '1'.repeat(32);
  const ref = { id, number: 1 };
  const flow = { ...example(), goal: 'Inspect [Image #1]', images: [ref] };
  assert.throws(() => Flow.compile(flow), /이미지/);
  assert.throws(() => Flow.parse({ ...flow, images: [ref, ref] }), /이미지/);
  assert.throws(() => Flow.parse({ ...flow, images: [{ ...ref, id: '../secret' }] }), /이미지/);
  assert.throws(() => Flow.parse({ ...flow, goal: 'no marker' }), /이미지/);
  assert.throws(() => Flow.parse({ ...flow, images: Array(9).fill(ref) }), /이미지/);
  assert.throws(() => Flow.collectImages(flow, {}), /이미지/);
  for (const url of [
    'file:///secret.png',
    'https://example.invalid/x.png',
    'data:image/svg+xml;base64,AAAA',
    'data:image/png;base64,AAAA'
  ])
    assert.throws(() => Flow.collectImages(flow, { [id]: url }), /이미지/);
  const data =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aPxkAAAAASUVORK5CYII=';
  const saved = Flow.collectImages(flow, { [id]: data, unused: 'private' });
  assert.deepEqual(saved.imageData, { [id]: data });
  assert.throws(() => Flow.collectImages(flow, { [id]: 'x'.repeat(Flow.IMAGE_BUDGET + 1) }), /용량/);
  assert(!('images' in Flow.copyNodes(flow, new Set(['n0']))));
});
test('editor hook passes other text saves through without interception', async () => {
  const instance = await mountWorker(worker, { host: mockHost() });
  const event = { workspaceId: null, path: 'notes.md', text: 'example' };
  assert.deepEqual(await instance.hooks.fire('editor.save.before', event), { kind: 'continue', event });
  assert.deepEqual(instance.logs, []);
  await instance.deactivate();
});
test('activation does not send or collect sessions', async () => {
  const instance = await mountWorker(worker, { host: mockHost() });
  assert.deepEqual(instance.posts, []);
  await instance.deactivate();
});

const repo = { id: 'repo-1', path: 'D:/demo', displayName: 'Example', kind: 'git' };
const main = {
  hostId: 'local',
  worktreeId: 'workspace1',
  repoId: repo.id,
  isMainWorktree: true,
  displayName: 'main'
};
async function fixture(index = 0, fail = false) {
  const agent = {
    kind: 'chat',
    orcaSessionId: 'session-123',
    agent: 'codex',
    hostId: 'local',
    worktreeId: 'workspace1',
    title: 'Example',
    lastAssistantMessage: 'private transcript',
    state: 'working'
  };
  const sends: string[][] = [];
  const dispatch = worker.dispatcher(async (...args: string[]) => {
    if (args[0] === 'repo') return { repos: [repo] };
    if (args[0] === 'worktree') return { worktrees: [main] };
    if (args[1] === 'list')
      return { agents: [agent, { ...agent, hostId: 'remote' }, { ...agent, kind: 'terminal' }] };
    if (args[1] === 'wait') return { status: 'done', outcome: 'success' };
    sends.push(args);
    if (fail) throw Error('timeout');
    return { requestId: 'request-123' };
  });
  const targets = await dispatch.targets(),
    flow = example(index);
  flow.goal = '따옴표 " & | --now\n테스트';
  const input = {
    ...targets[0],
    scope: 'one',
    recipients: targets,
    operation: 'operation-123',
    approved: true,
    flow,
    preview: Flow.compile(flow)
  };
  return { dispatch, targets, sends, agent, input };
}
test('only local chat metadata is returned and stale destinations fail closed', async () => {
  const { dispatch, targets, agent, sends, input } = await fixture();
  assert.equal(targets.length, 1);
  assert(!JSON.stringify(targets).includes('private transcript'));
  agent.worktreeId = 'different';
  assert((await dispatch.send(input, undefined)).error);
  assert.equal(sends.length, 0);
});
test('without review, with substituted text or unconfirmed Push, nothing goes out', async () => {
  const { dispatch, input, sends } = await fixture(3);
  for (const patch of [{ approved: false, allowPush: true }, { preview: 'other', allowPush: true }, {}]) {
    await dispatch.send(
      { ...input, operation: 'test-op-' + JSON.stringify(patch).length, ...patch },
      undefined
    );
  }
  assert.equal(sends.length, 0);
  await dispatch.send({ ...input, operation: 'test-valid', allowPush: true }, undefined);
  assert.equal(sends.length, 1);
});
test('one user action queues exactly one non-steering message as a single argument', async () => {
  const { dispatch, input, sends } = await fixture();
  await Promise.all([dispatch.send(input, undefined), dispatch.send(input, undefined)]);
  assert.deepEqual(sends, [['agent', 'send', 'orca_session_id:session-123', input.preview]]);
  assert.equal((await dispatch.check('request-123')).status, 'done');
  assert((await dispatch.check('other-id')).error);
});
test('a CLI timeout is not retried and cannot be mistaken for acceptance', async () => {
  const { dispatch, input, sends } = await fixture(0, true);
  const r = await dispatch.send(input, undefined);
  assert(r.results?.[0].uncertain);
  await dispatch.send(input, undefined);
  assert.equal(sends.length, 1);
});
test('a project broadcast requires the exact roster and excludes other projects', async () => {
  const { input, agent } = await fixture();
  const others = [
    agent,
    { ...agent, orcaSessionId: 'session-124', worktreeId: 'feature' },
    { ...agent, orcaSessionId: 'session-125', worktreeId: 'workspace2' }
  ];
  const sent: string[] = [];
  const d = worker.dispatcher(async (...args: string[]) => {
    if (args[0] === 'repo') return { repos: [repo] };
    if (args[0] === 'worktree')
      return { worktrees: [main, { ...main, isMainWorktree: false, worktreeId: 'feature' }] };
    if (args[1] === 'list') return { agents: others };
    sent.push(args[2]);
    return { requestId: 'request-aaa' };
  });
  const recipients = (await d.targets()).slice(0, 2);
  const broadcast = { ...input, scope: 'workspace', recipients, allowAll: true };
  await d.send({ ...broadcast, allowAll: false, operation: 'blocked-1' }, undefined);
  await d.send({ ...broadcast, recipients: recipients.slice(0, 1), operation: 'blocked-2' }, undefined);
  await d.send({ ...broadcast, scope: 'one', operation: 'blocked-3' }, undefined);
  assert.equal(sent.length, 0);
  await d.send(broadcast, undefined);
  assert.deepEqual(sent, ['orca_session_id:session-123', 'orca_session_id:session-124']);
  others.push({ ...agent, orcaSessionId: 'session-126' });
  assert((await d.send({ ...broadcast, operation: 'again-changed' }, undefined)).stale);
  assert.equal(sent.length, 2);
});
test('register projects by repo ID, keep sibling branches together, exclude bots and other repos', async () => {
  const { agent } = await fixture();
  const d = worker.dispatcher(async (...args: string[]) => {
    if (args[0] === 'repo') return { repos: [repo, { ...repo, id: 'repo-2', path: 'D:/other' }] };
    if (args[0] === 'worktree')
      return {
        worktrees: [
          main,
          { ...main, isMainWorktree: false, displayName: 'feature', worktreeId: 'feature' },
          { ...main, bot: true, worktreeId: 'bot' },
          { ...main, repoId: 'folder-workspace:bot', worktreeId: 'bot-folder' },
          { ...main, repoId: 'repo-2', worktreeId: 'other' }
        ]
      };
    return {
      agents: [
        agent,
        ...['feature', 'other', 'bot', 'bot-folder'].map((id) => ({
          ...agent,
          worktreeId: id,
          orcaSessionId: id + '-session'
        }))
      ]
    };
  });
  assert.equal((await d.directory({})).projects.length, 0);
  assert.equal((await d.directory({ ids: [main.worktreeId, 'feature', 'bot-folder'] })).projects.length, 0);
  assert.equal((await d.search({ query: 'Example' })).length, 2);
  const result = await d.directory({ ids: [repo.id, 'bot', 'unregistered'] });
  assert.equal(result.projects.length, 1);
  assert.equal(result.projects[0].project, 'Example');
  assert.equal(result.sessions.length, 2);
  assert.equal(result.sessions[1].branch, 'feature');
  assert.equal(result.sessions[0].id, agent.orcaSessionId);
});
test('a chat outage preserves known projects and unknown pins cannot query sessions', async () => {
  let calls = 0;
  const service = worker.dispatcher(async (...args: string[]) => {
    if (args[0] === 'repo') return { repos: [repo] };
    if (args[0] === 'worktree') return { worktrees: [main] };
    calls++;
    throw Error('chat offline');
  });
  const [{ workspace }] = await service.registry();
  const other = 'f'.repeat(24);
  assert.deepEqual((await service.directory({ pins: [other, repo.path], workspace })).projects, []);
  assert.equal(calls, 0);
  const result = await service.directory({ pins: [workspace, other], workspace });
  assert.deepEqual(result.projects, [{ workspace, project: repo.displayName }]);
  assert.deepEqual(result.sessions, []);
  assert.equal(result.sessionsUnavailable, true);
  assert.equal(calls, 1);
});
test('a workspace that is now a bot cannot receive a previously prepared Goal', async () => {
  const { input, agent } = await fixture();
  let calls = 0;
  const service = worker.dispatcher(async (...args: string[]) => {
    if (args[0] === 'repo') return { repos: [repo] };
    if (args[0] === 'worktree') return { worktrees: [{ ...main, bot: true }] };
    calls++;
    return { agents: [agent] };
  });
  assert((await service.send(input, undefined)).stale);
  assert.equal(calls, 0);
});
