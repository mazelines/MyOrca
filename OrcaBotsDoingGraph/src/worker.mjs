import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { refreshAvatars, getAvatar } from './avatars.mjs';
import { readRecords } from './records.mjs';

const execute = promisify(execFile);
const env = process.env;
const cli = env.ORCA_CLI_COMMAND || join(env.LOCALAPPDATA || '', 'Programs','orca','resources','bin','orca.exe');

async function call(...args) {
  const {stdout} = await execute(cli, [...args,'--environment','local','--json'],
    {windowsHide:true, timeout:4500, maxBuffer:8*1024*1024});
  const result = JSON.parse(stdout);
  if (!result.ok) throw Error('Orca CLI');
  return result.result;
}

export function sessionState(chat, agent) {
  if (agent?.state) return agent.state;
  const turn = chat?.lastTurn;
  if (['running','working','active','in_progress'].includes(turn?.state)) return 'working';
  if (turn?.state === 'settled') return turn.outcome === 'success' ? 'done' : 'stopped';
  return turn?.state || 'unknown';
}

export function buildGraph(bots, agents, records) {
  const {groups, requests, items, warnings} = records;
  const byId = new Map(bots.map(b => [b.id,b]));
  const live = new Map(agents.filter(a=>a.orcaSessionId).map(a=>[a.orcaSessionId,a]));
  const nodes = new Map();
  function ensure(id, botId, chat) {
    if (!id) return;
    const bot = byId.get(botId), agent = live.get(id);
    if (!nodes.has(id)) nodes.set(id, {
      id, botId, home:!!chat?.home, name:bot?.name || ('봇 ' + String(botId).slice(0,8)),
      title:chat?.home ? 'Home' : chat?.title || agent?.title || id.slice(-8),
      state:sessionState(chat,agent), provider:agent?.agent || bot?.agent || '',
      updated:agent?.updatedAt || chat?.lastActivityAt || null, items:[]
    });
    return nodes.get(id);
  }
  for (const bot of bots) for (const chat of bot.sessions) ensure(chat.id,bot.id,chat);
  for (const group of groups) for (const m of group.members) {
    const node = ensure(m.sessionId,m.botId);
    if (node) { node.group=group.id; node.title=group.name; }
  }
  for (const item of items) ensure(item.sessionId,item.botId)?.items.push(item);
  const edges = new Map();
  for (const r of requests) {
    if (!r.src || !r.dst) continue;
    ensure(r.src,r.sender);
    ensure(r.dst,r.recipient);
    const key = JSON.stringify([r.src,r.dst]);
    if (!edges.has(key)) edges.set(key,{src:r.src,dst:r.dst,pending:0,history:[]});
    const edge = edges.get(key);
    if (r.outcome === 'pending') edge.pending++;
    edge.history.push({at:r.at,kind:r.kind,subject:r.subject,outcome:r.outcome});
  }
  return {nodes:[...nodes.values()],edges:[...edges.values()],
    groups:groups.map(({id,name})=>({id,name})),warnings, timestamp:Date.now()};
}

export async function snapshot() {
  const records = process.getBuiltinModule?.('node:sqlite')
    ? readRecords(process.getBuiltinModule('node:sqlite').DatabaseSync,join(env.APPDATA,'orca'))
    : {groups:[],requests:[],items:[],warnings:['Node SQLite 미지원 · 세션만 표시']};
  const [roster, activity] = await Promise.all([call('bot','list'),call('agent','list').catch(()=>null)]);
  if (!activity || activity.truncated) records.warnings.push('에이전트 목록 일부 누락');
  const bots = roster.bots;
  let cursor = 0;
  async function collect() {
    while (cursor < bots.length) {
      const bot = bots[cursor++];
      try {
        bot.sessions = (await call('bot','chats','--bot',bot.id)).chats;
      } catch {
        bot.sessions = [];
        records.warnings.push(bot.name + ' 채팅 조회 실패');
      }
    }
  }
  const [avatars] = await Promise.all([
    refreshAvatars(new Set(bots.map(bot=>bot.id))).catch(()=>({})),
    ...Array.from({length:3},collect)
  ]);
  return {...buildGraph(bots,activity?.agents || [],records),avatars};
}

export async function focusBot(botId, invoke=call, surface='panel') {
  try {
    const {bots}=await invoke('bot','list');
    if(!botId || !bots.some(bot=>bot.id===botId)) return {error:'현재 Bots 목록에 없는 봇입니다.'};
    const {chats}=await invoke('bot','chats','--bot',botId);
    const home=chats.find(chat=>chat.home && !chat.closed);
    if(!home?.id) return {error:'열려 있는 홈 채팅을 찾지 못했습니다.'};
    await invoke('bot','chats','open',home.id,'--bot',botId,'--focus');
  } catch {
    return {error:'Orca에서 봇을 열 수 없습니다. 새로고침 후 다시 시도하세요.'};
  }
  // Focusing a bot switches the sidebar to its overview. Restore only the
  // sidebar that initiated the shortcut, without stealing focus from chat.
  if(surface==='panel') {
    try {
      const {plugins}=await invoke('plugin','list');
      const graph=plugins.find(p=>p.status==='running' &&
        ['jplee.bots-doing-graph','local.bots-doing-graph'].includes(p.pluginKey));
      if(!graph) throw Error('graph unavailable');
      await invoke('plugin','open',graph.pluginKey,'--panel','flow');
    } catch {
      return {error:'봇 홈을 열었지만 Doing Graph 패널을 복원하지 못했습니다.'};
    }
  }
  return {ok:true};
}

let handler, surfaceHandler, avatarHandler, focusHandler;
export default function activate(orca) {
  let pending, cache;
  focusHandler = orca.panels.handle('graph.focusBot', (input,{panel})=>focusBot(input?.botId,call,panel.surface));
  avatarHandler = orca.panels.handle('graph.avatar', getAvatar);
  surfaceHandler = orca.panels.handle('graph.surface', (_, {panel}) => ({surface:panel.surface}));
  handler = orca.panels.handle('graph.snapshot', async () => {
    if (cache && Date.now()-cache.timestamp < 3000) return cache;
    pending ??= snapshot().then(value => cache=value).catch(()=>({
      error:'로컬 Orca CLI에 연결할 수 없습니다. Orca 실행 상태와 설치 경로를 확인하세요.'
    })).finally(()=>{pending=null;});
    return pending;
  });
}
export function deactivate() {
  handler?.dispose();
  surfaceHandler?.dispose();
  avatarHandler?.dispose();
  focusHandler?.dispose();
}
