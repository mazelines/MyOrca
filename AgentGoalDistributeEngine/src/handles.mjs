import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';

const script = 'project-handles.ps1';
const local = fileURLToPath(new URL('../windows/' + script, import.meta.url));
const failure = '손잡이를 열 수 없습니다. 프로젝트 이름으로 검색하세요.';
const cancelled = { state: 'cancel' };
export function projectHandles(registry) {
  let current;
  function close(item = current) {
    if (!item) return;
    clearTimeout(item.timer);
    item.proc?.kill();
    if (item === current) current = null;
  }
  function renew(item) {
    clearTimeout(item.timer);
    item.timer = setTimeout(() => close(item), 7000);
    item.timer.unref?.();
  }
  async function start({ token } = {}) {
    if (process.platform !== 'win32')
      return { error: '왼쪽 손잡이는 Windows에서 지원합니다. 프로젝트 이름으로 검색하세요.' };
    if (!/^[a-f0-9]{32}$/.test(token)) return cancelled;
    close();
    const item = (current = { token, result: { state: 'starting' } });
    renew(item);
    const projects = await registry().catch(() => []);
    if (item !== current) return cancelled;
    if (!projects.length) {
      close(item);
      return { error: '등록할 로컬 프로젝트를 찾을 수 없습니다.' };
    }
    const keys = new Set(projects.map((p) => p.workspace));
    const exe = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const path = existsSync(local) ? local : join(process.cwd(), 'windows', script);
    const proc = (item.proc = spawn(exe, ['-NoProfile', '-NonInteractive', '-STA', '-File', path], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: 70000
    }));
    const fail = () => {
      if (item === current && !['drop', 'cancel'].includes(item.result.state))
        item.result = { error: failure };
    };
    proc.on('error', fail);
    proc.stdin.on('error', fail);
    proc.on('close', () => {
      if (!item.result.error) fail();
    });
    const lines = createInterface({ input: proc.stdout });
    lines.on('line', (line) => {
      if (item !== current) return;
      const [state, value] = line.trim().split(' ');
      if (state === 'ready') item.result = { state, count: Number(value) };
      if (['drag', 'drop'].includes(state) && keys.has(value)) item.result = { state, key: value };
      if (state === 'cancel') item.result = cancelled;
      if (state === 'outside') item.result = { error: 'Orca 창을 선택하고 다시 시도하세요.' };
      if (state === 'missing')
        item.result = { error: '왼쪽 워크스페이스 목록과 프로젝트 노드가 보이도록 열어 주세요.' };
    });
    const rows = projects.map((p) => p.workspace + '\t' + Buffer.from(p.project, 'utf8').toString('base64'));
    proc.stdin.end([token, ...rows, '', ''].join('\n'));
    renew(item);
    return item.result;
  }
  function status({ token, cancel } = {}) {
    if (!current || current.token !== token) return cancelled;
    const result = current.result;
    if (cancel || result.error || ['cancel', 'drop'].includes(result.state)) close();
    else renew(current);
    return cancel ? cancelled : result;
  }
  return { start, status, close };
}
