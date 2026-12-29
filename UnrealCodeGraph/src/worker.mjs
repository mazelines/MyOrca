import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { win32 as path } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Runtime } from './runtime.mjs';
import { startEngine } from './engine.mjs';

const BLOCK = 96 * 1024;

// Keep long-running dialogs off the Orca RPC deadline and large replies below
// the isolated editor's message limit. A ticket belongs to exactly one view.
export class Replies {
  items = new Map();

  async begin(owner, job) {
    const key = randomUUID();
    const item = { owner, updated: Date.now() };
    this.items.set(key, item);
    item.job = job.catch(e => ({ error: e.message })).then(data => {
      if (this.items.get(key) !== item) return;
      const buffer = Buffer.from(JSON.stringify(data));
      if (buffer.length <= BLOCK) item.data = data;
      else item.buffer = buffer;
    });
    return this.read(owner, key);
  }

  async read(owner, key) {
    const item = this.items.get(key);
    if (!item || owner !== item.owner) throw Error('expired');
    item.updated = Date.now();
    if (!item.buffer && !item.data) {
      const timer = new AbortController();
      try {
        await Promise.race([item.job, delay(2500, null, { signal: timer.signal })]);
      } finally { timer.abort(); }
    }
    if (item.data) {
      this.items.delete(key);
      return { data: item.data };
    }
    if (!item.buffer) return { ticket: key };
    const part = item.buffer.subarray(0, BLOCK).toString('base64');
    item.buffer = item.buffer.subarray(BLOCK);
    if (!item.buffer.length) this.items.delete(key);
    return { ticket: item.buffer.length ? key : null, part };
  }

  sweep() {
    for (const [key,item] of this.items) {
      if (Date.now() - item.updated > 60000) this.items.delete(key);
    }
  }
}

async function currentWorkspace(orca) {
  const context = await orca.host.call('workspace.readContext');
  if (!context?.workspaceId) return null;
  const { workspaces } = await orca.host.call('workspace.list');
  return workspaces.find(item => (item.id === context.workspaceId || item.id === 'worktree:' + context.workspaceId)
    && /^[A-Za-z]:[\\/]/.test(item.path) && (!item.hostId || item.hostId === 'local')) ?? null;
}

export function inside(root, file) {
  const relative = path.relative(root, file);
  return !!relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..\\');
}

async function openSource(orca, engine, command) {
  const { id, generation } = command;
  const file = engine.source(id, generation);
  if (!file) throw Error('changedResults');
  const check = await engine.send({ op: 'preview', id, generation });
  if (check.error) return check;
  const workspace = await currentWorkspace(orca);
  if (!workspace || !inside(await realpath(workspace.path), await realpath(file))) {
    throw Error('outsideWorkspace');
  }
  await orca.host.call('editor.open', { workspaceId: workspace.id, path: file });
  return {};
}

export function createWorker(orca, runtime = new Runtime(), launch = startEngine) {
  const replies = new Replies();
  const sessions = new Map();
  const handlers = [];
  function handle(name, fn) {
    handlers.push(orca.panels.handle(name, (input, { panel }) => fn(input, panel.id, panel.surface)));
  }

  async function run(owner, command) {
    if (command?.op === 'workspace') {
      const workspace = await currentWorkspace(orca);
      if (!workspace) throw Error('outsideWorkspace');
      return { path: workspace.path };
    }
    let session = sessions.get(owner);
    if (!session) {
      if (command?.op !== 'init') throw Error('restart');
      if ((await runtime.status()).phase !== 'ready') throw Error('invalidRuntime');
      // A second init can complete its runtime check while the first launch is pending.
      session = sessions.get(owner);
      if (!session) {
        session = launch(runtime.paths);
        sessions.set(owner, session);
        const forget = () => { if (sessions.get(owner) === session) sessions.delete(owner); };
        session.then(engine => engine.exit.then(forget), e => {
          if (e.message === 'invalidRuntime') runtime.invalidate();
          forget();
        });
      }
    }
    const engine = await session;
    if (command.op === 'editor' && command.editor === 'orca') return openSource(orca, engine, command);
    if (command.op === 'index' || command.op === 'refresh' || command.op === 'remove' || command.op === 'rename') {
      if (engine.indexing) throw Error('busy');
    }
    const data = await engine.send(command);
    if (data.labels) {
      delete data.startup;
      data.view = owner;
      data.shared = path.resolve(data.database) === path.resolve(runtime.paths.db);
      if (['poll','cancel','index','refresh','rename','remove'].includes(command.op)) {
        orca.panels.post('index.changed', { database: data.database, owner });
      }
    }
    return data;
  }

  handle('runtime.status', async (_input, _owner, surface) => ({ ...await runtime.status(), surface }));
  handle('runtime.setup', () => runtime.setup());
  handle('graph.request', (command, owner) => replies.begin(owner, run(owner, command)));
  handle('graph.read', ({ ticket }, owner) => replies.read(owner, ticket));
  const timer = setInterval(() => replies.sweep(), 30000);
  timer.unref?.();
  return async () => {
    clearInterval(timer);
    handlers.forEach(handler => handler.dispose());
    replies.items.clear();
    await Promise.allSettled([runtime.stop(), ...Array.from(sessions.values(), p => p.then(engine => engine.stop()))]);
    sessions.clear();
  };
}

let shutdown;
export default function activate(orca) {
  shutdown = createWorker(orca);
}

export async function deactivate() {
  await shutdown?.();
  shutdown = undefined;
}
