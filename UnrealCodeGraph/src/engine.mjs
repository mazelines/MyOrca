import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { verify } from './runtime.mjs';

const operations = new Set([
  'init', 'sample', 'poll', 'cancel', 'clear', 'check', 'refresh', 'index',
  'rename', 'remove', 'source', 'asset', 'blueprint', 'database', 'recent',
  'search', 'neighbors', 'pair', 'expand', 'preview', 'editor'
]);
const MAX_RESULT = 32 * 1024 * 1024;

export function encode(command) {
  if (!operations.has(command?.op)) throw Error('unsupportedOperation');
  if (command.op === 'index' && !/^[A-Za-z]:[\\/]/.test(command.path)) throw Error('needLocal');
  if (command.op === 'blueprint' && !/^[A-Za-z]:[\\/].+\.uasset$/i.test(command.path)) throw Error('needAsset');
  if (command.op === 'search' && !['declarations', 'calls', 'related', 'compare'].includes(command.mode)) {
    throw Error('unsupportedMode');
  }
  const bytes = Buffer.from(JSON.stringify(command));
  if (bytes.length > 32768) throw Error('commandSize');
  return bytes;
}

// The session URL, token and HTTP transport never cross the Orca frame boundary.
export function endpoint(line) {
  const match = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/#([a-f0-9]{64})$/.exec(line);
  if (!match || +match[1] < 1 || +match[1] > 65535) throw Error('invalidEndpoint');
  return { port: +match[1], token: match[2] };
}

function post({ port, token }, body) {
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: '127.0.0.1', port, path: '/api', method: 'POST', agent: false,
      headers: { Origin: 'http://127.0.0.1:' + port, 'X-Ucg': token, 'Content-Length': body.length }
    }, async response => {
      try {
        if (response.statusCode !== 200) throw Error('restart');
        let length = 0;
        const chunks = [];
        for await (const chunk of response) {
          length += chunk.length;
          if (length > MAX_RESULT) throw Error('resultSize');
          chunks.push(chunk);
        }
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (e) {
        response.destroy();
        reject(e);
      }
    });
    req.setTimeout(300000, () => req.destroy(Error('restart')));
    req.on('error', () => reject(Error('restart')));
    req.end(body);
  });
}

export async function startEngine(paths) {
  if (!await verify(paths.root)) throw Error('invalidRuntime');
  const child = spawn(paths.exe, ['--no-browser', '--db', paths.db], {
    cwd: paths.root, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    // The native app derives its history and preferences from USERPROFILE.
    env: { ...process.env, USERPROFILE: join(paths.base, 'profile') }
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let address;
  const exit = once(child, 'exit').catch(() => {});
  const timeout = AbortSignal.timeout(12000);
  try {
    const first = await Promise.race([once(lines, 'line', {signal: timeout}), exit]);
    if (typeof first?.[0] !== 'string') throw Error('startupFailed');
    address = endpoint(first[0]);
  } catch (e) {
    child.kill();
    throw e;
  } finally {
    lines.close();
  }

  let tail = Promise.resolve();
  let ended = false;
  let indexing = false;
  let generation;
  let facts = [];
  function send(command) {
    // Serialize around the native generation counter, even during fast navigation.
    const next = tail.then(async () => {
      if (ended || child.exitCode !== null) throw Error('restart');
      const data = await post(address, encode(command));
      if (data.progress) indexing = true;
      if (data.labels || (data.error && ['poll', 'cancel'].includes(command.op))) indexing = false;
      if (!data.error && command.op === 'search') {
        generation = data.generation;
        facts = data.rows.map(row => row.path);
      }
      if (data.row && command.op === 'pair') facts[data.id] = data.row.path;
      if (['recent','database','rename','remove','refresh','index'].includes(command.op) && !data.error) facts = [];
      return data;
    });
    tail = next.catch(() => {});
    return next;
  }
  return {
    send, exit,
    get indexing() { return indexing; },
    // Source paths come only from verified native search results, never a document.
    source(id, expected) {
      return Number.isInteger(id) && expected === generation ? facts[id] : undefined;
    },
    async stop() {
      if (ended) return;
      ended = true;
      if (child.exitCode !== null) return;
      const killer = setTimeout(() => child.kill(), 1400);
      try {
        if (indexing) await post(address, encode({ op: 'cancel' }));
        await post(address, Buffer.from('{"op":"close"}'));
        await exit;
      } catch { child.kill(); }
      finally { clearTimeout(killer); }
    }
  };
}
