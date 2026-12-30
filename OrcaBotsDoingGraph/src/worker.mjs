import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { refreshAvatars, getAvatar } from './avatars.mjs';
import { readRecords } from './records.mjs';
import { createDelegator } from './delegate.mjs';

const execute = promisify(execFile);
const env = process.env;
const cli = env.ORCA_CLI_COMMAND || join(env.LOCALAPPDATA || '', 'Programs','orca','resources','bin','orca.exe');

async function run(timeout, args) {
  const {stdout} = await execute(cli, [...args,'--environment','local','--json'],
    {windowsHide:true, timeout, maxBuffer:8*1024*1024});
  const result = JSON.parse(stdout);
  if (!result.ok) throw Error('Orca CLI');
  return result.result;
}
const call=(...args)=>run(4500,args);
// Killing a send early leaves its delivery unknown, so give it longer.
const send=(...args)=>run(15000,args);

// Even metadata can be pasted from a command. Suppress credential-like
// labels as a whole, and never use an agent's prompt-derived title as fallback.
function display(value) {
  if(typeof value!=='string') return '';
  if(/(?:bearer\s+\S+|(?:token|secret|password|api[-_ ]?key)\s*[:=]|-----BEGIN .*PRIVATE KEY|(?:gh[pousr]_|github_pat_|sk-)[\w-]{12,}|:\/\/[^/\s]+:[^/\s]+@)/i.test(value))
    return '민감 정보 숨김';
  return value;
}

// SQLite text is UTC without an offset; accepted instructions carry a number.
const stamp=t=>typeof t==='number'?t:Date.parse(String(t).replace(' ','T')+'Z') || Date.parse(t) || 0;

export function sessionState(chat, agent) {
  if (agent?.state) return agent.state;
  const turn = chat?.lastTurn;
  if (['running','working','active','in_progress'].includes(turn?.state)) return 'working';
  if (turn?.state === 'settled') return turn.outcome === 'success' ? 'done' : 'stopped';
  return turn?.state || 'unknown';
}

export function buildGraph(bots, agents, records) {
  const {groups, requests, items, workers=[], warnings} = records;
  const byId = new Map(bots.map(b => [b.id,{name:display(b.name),agent:display(b.agent)}]));
  const live = new Map(agents.filter(a=>a.orcaSessionId).map(a=>[a.orcaSessionId,a]));
  const nodes = new Map(), edges = new Map(), unresolved=[];
  const workerIds=new Set(workers.map(w=>w.dst));
  function ensure(id, botId, chat) {
    if (typeof id!=='string' || !id) return;
    const bot = byId.get(botId), agent = live.get(id);
    if (!nodes.has(id)) {
      const worker=!chat && workerIds.has(id);
      const deleted=!!botId && !bot && !worker && !records.rosterIncomplete;
      nodes.set(id,{
        id, botId:worker?null:botId, home:!!chat?.home, closed:!!chat?.closed, deleted, worker,
        name:worker?'워커 '+id.slice(-8):bot?.name ||
          (deleted?'삭제 추정 봇 ':botId?'미확인 봇 ':'세션 ')+String(botId||id).slice(-8),
        title:chat?.home ? 'Home' : display(chat?.title) || id.slice(-8),
        state:sessionState(chat,agent), provider:display(agent?.agent) || bot?.agent || '',
        updated:agent?.updatedAt || chat?.lastActivityAt || null, items:[]
      });
    }
    return nodes.get(id);
  }
  for (const bot of bots) for (const chat of bot.sessions) ensure(chat.id,bot.id,chat);
  for (const group of groups) for (const m of group.members) {
    const node = ensure(m.sessionId,m.botId);
    if (node) { node.group=group.id; node.title=display(group.name); }
  }
  for (const item of items) {
    const {number,status,updated,reason}=item;
    const links=item.links?.map(link=>({kind:link.kind,display:display(link.display)}));
    ensure(item.sessionId,item.botId)?.items.push({number,status,updated,reason,links,title:display(item.title)});
  }
  function connect(src,dst,event) {
    const key=JSON.stringify([src,dst]);
    if(!edges.has(key)) edges.set(key,{src,dst,pending:0,history:[]});
    const edge=edges.get(key);
    if(event.outcome==='pending') edge.pending++;
    edge.history.push(event);
  }
  for (const r of requests) {
    const event={id:r.id,at:r.at,kind:r.kind,subject:display(r.subject),outcome:r.outcome};
    if(r.missingMessage) event.missingMessage=true;
    for(const flag of ['canceling','silent','nudged']) if(r[flag]) event[flag]=true;
    const src=ensure(r.src,r.sender)?.id, dst=ensure(r.dst,r.recipient)?.id;
    if (!src || !dst) {
      unresolved.push({...event,src,dst,
        sender:byId.get(r.sender)?.name, recipient:byId.get(r.recipient)?.name});
    } else connect(src,dst,event);
  }
  // Follow only dispatches rooted at bots. A shared run or a matching name
  // alone is insufficient, and unrelated workspaces must stay out of the graph.
  const children=new Map();
  for(const w of workers) {
    if(!children.has(w.src)) children.set(w.src,[]);
    children.get(w.src).push(w);
  }
  const queue=[...nodes.values()].filter(n=>n.botId || n.group).map(n=>n.id);
  const visited=new Set();
  for(const id of queue) {
    if(visited.has(id)) continue;
    visited.add(id);
    for(const w of children.get(id)||[]) {
      if(!w.dst || w.dst===id) continue;
      const child=ensure(w.dst);
      if(!child) continue;
      if(child.worker && !child.dispatch) {
        child.dispatch=w.status;
        child.updated??=w.ended || w.at;
        child.state=live.get(w.dst)?.state ||
          ({completed:'done',failed:'stopped',canceled:'stopped'})[w.status] || 'unknown';
      }
      connect(id,w.dst,{id:w.id,kind:'dispatch',outcome:w.status,at:w.at,ended:w.ended});
      queue.push(w.dst);
    }
  }
  for(const edge of edges.values()) edge.history.sort((a,b)=>stamp(b.at)-stamp(a.at));
  const roles=bots.filter(b=>b.specialty).map(b=>({id:b.id,specialty:display(b.specialty)}));
  return {nodes:[...nodes.values()],edges:[...edges.values()],unresolved,roles,
    groups:groups.map(({id,name})=>({id,name:display(name)})),warnings,timestamp:Date.now()};
}

function localRecords() {
  const sqlite=process.getBuiltinModule?.('node:sqlite');
  return sqlite && env.APPDATA ? readRecords(sqlite.DatabaseSync,join(env.APPDATA,'orca'))
    : {groups:[],requests:[],items:[],warnings:['Node SQLite 또는 데이터 경로 미지원 · 세션만 표시']};
}

// Keep metadata only. Check roster and agent activity every poll. Stagger
// revalidation across the minute, invalidating immediately on chat count changes.
export function createSnapshot({invoke=call, read=localRecords, avatars=refreshAvatars, now=Date.now}={}) {
  const chats=new Map();
  return async function snapshot(force=false) {
    const records=read();
    const [roster, activity]=await Promise.all([invoke('bot','list'),invoke('agent','list').catch(()=>null)]);
    if (!activity || activity.truncated) records.warnings.push('에이전트 목록 일부 누락');
    if (roster.truncated || roster.unreachable?.length) {
      records.rosterIncomplete=true;
      records.warnings.push('봇 목록 일부 누락');
    }
    const bots=roster.bots.map(({id,name,agent,chats,specialty})=>({id,name,agent,specialty,count:chats?.count,home:chats?.home}));
    const ids=new Set(bots.map(b=>b.id));
    for(const id of chats.keys()) if(!ids.has(id)) chats.delete(id);
    let cursor=0, failed=0;
    async function collect() {
      while(cursor<bots.length) {
        const slot=cursor++, bot=bots[slot], old=chats.get(bot.id);
        if(!force && old && old.expires>now() && old.count===bot.count && old.home===bot.home) {
          bot.sessions=old.sessions;
          continue;
        }
        try {
          const result=await invoke('bot','chats','--bot',bot.id,'--all');
          bot.sessions=result.chats.map(({id,title,home,closed,lastActivityAt,lastTurn})=>({
            id,title,home,closed,lastActivityAt,lastTurn:{state:lastTurn?.state,outcome:lastTurn?.outcome}
          }));
          const ttl=old && !force ? 56000 : 8000*(1+slot%7);
          chats.set(bot.id,{sessions:bot.sessions,count:bot.count,home:bot.home,expires:now()+ttl});
        } catch {
          bot.sessions=old?.sessions || [];
          chats.delete(bot.id);
          failed++;
        }
      }
    }
    const [versions]=await Promise.all([avatars(ids).catch(()=>({})),...Array.from({length:3},collect)]);
    if(failed) records.warnings.push('채팅 조회 실패 '+failed+'개 · 일부 이전 정보');
    return {...buildGraph(bots,activity?.agents || [],records),avatars:versions};
  };
}
export const snapshot=createSnapshot();

async function openPanel(invoke) {
  const {plugins}=await invoke('plugin','list');
  const graph=plugins.find(p=>p.status==='running' &&
    ['jplee.bots-doing-graph','local.bots-doing-graph'].includes(p.pluginKey));
  if(!graph) throw Error('graph unavailable');
  await invoke('plugin','open',graph.pluginKey,'--panel','flow');
}

export async function focusBot(botId, invoke=call, surface='panel',sessionId) {
  try {
    const {bots}=await invoke('bot','list');
    if(typeof botId!=='string' || !botId || botId.startsWith('-') || !bots.some(bot=>bot.id===botId)) return {error:'현재 Bots 목록에 없는 봇입니다.'};
    const exact=sessionId!==undefined;
    const {chats}=await invoke('bot','chats','--bot',botId,...(exact?['--all']:[]));
    const target=chats.find(chat=>exact?chat.id===sessionId:chat.home && !chat.closed);
    if(typeof target?.id!=='string' || !target.id || target.id.startsWith('-')) return {error:exact?
      '해당 봇에서 세션을 찾지 못했습니다. 우클릭 메뉴에서 홈 채팅을 열 수 있습니다.':
      '열려 있는 홈 채팅을 찾지 못했습니다.'};
    await invoke('bot','chats','open',target.id,'--bot',botId,'--focus');
  } catch {
    return {error:sessionId!==undefined?'이 세션을 열 수 없습니다. 홈 채팅은 카드 메뉴에서 따로 열 수 있습니다.':
      'Orca에서 봇을 열 수 없습니다. 새로고침 후 다시 시도하세요.'};
  }
  // Focusing a bot switches the sidebar to its overview. Restore only the
  // sidebar that initiated the shortcut, without stealing focus from chat.
  if(surface==='panel') {
    try {
      await openPanel(invoke);
    } catch {
      return {error:'채팅을 열었지만 Doing Graph 패널을 복원하지 못했습니다.'};
    }
  }
  return {ok:true};
}

/** Orca refuses a panel answer holding `undefined`, even in an optional field.
 *  Every answer goes through here: a refused one looks like a failed action. */
export const plain=value=>value===undefined ? null : JSON.parse(JSON.stringify(value));
/** Say why something failed without copying message text into the log. */
const report=(what,error)=>console.error(what+' failed: '+String(error?.code || error?.name || 'unknown').slice(0,60));

// Cache the last complete result, not the last client's response. Revisions
// include warnings but exclude the clock, and are valid across worker restarts.
/** @param {(force?: boolean) => Promise<any>} load */
export function createResponder(load=snapshot, now=Date.now) {
  let cache, pending;
  return async function respond(input={}) {
    const {revision,force,part}=input || {};
    if(part!==undefined) {
      if(cache?.revision!==revision || !Number.isInteger(part) || !cache?.parts?.[part])
        return {error:'갱신 중인 그래프입니다. 다시 시도하세요.'};
      return {chunk:cache.parts[part]};
    }
    if(!cache || force===true || now()-cache.at>=3000) {
      pending??=Promise.resolve().then(()=>load(force===true)).then(value=>{
        const {timestamp,...payload}=value;
        const body=JSON.stringify(payload);
        const revision=createHash('sha256').update(body).digest('hex');
        // Orca panel replies are limited to 1 MiB and 10,000 objects. Keep
        // each JSON-string chunk small even after escaping or UTF-8 expansion.
        const objects=body.match(/[{[]/g)?.length;
        const parts=Buffer.byteLength(body)>900000 || objects>9000 ? body.match(/[\s\S]{1,150000}/g) : null;
        return {at:now(),timestamp,revision,parts,value:JSON.parse(body)};
      }).finally(()=>{pending=null;});
      try { cache=await pending; }
      catch(error) {
        cache=null;
        report('graph.snapshot',error);
        return {error:'로컬 Orca CLI에 연결할 수 없습니다. Orca 실행 상태와 설치 경로를 확인하세요.'};
      }
    }
    const meta={revision:cache.revision,timestamp:cache.timestamp};
    if(revision===cache.revision) return {...meta,unchanged:true};
    if(cache.parts) return {...meta,parts:cache.parts.length,chunk:cache.parts[0]};
    return {...cache.value,...meta};
  };
}

let handlers=[], timer;
export default function activate(orca) {
  const host=(name,input)=>{orca.host.call(name,input).catch(()=>{ /* Cosmetic, or refused by the person. */ });};
  const handle=(name,answer)=>orca.panels.handle(name,async (...args)=>{
    try { return plain(await answer(...args)); }
    catch(error) { report(name,error);throw error; }
  });
  let shown;
  const delegator=createDelegator({invoke:call,send,read:localRecords,store:orca.storage,
    notify:(title,body)=>host('notifications.show',{title,body}),
    status({active,attention,flow}) {
      const text=[flow && '흐름 '+flow.join('/'),active && '지시 '+active,attention && '확인 '+attention].filter(Boolean).join(' · ');
      if(text===shown) return;
      shown=text;
      host('statusBar.update',{id:'delegation',text:text || 'Doing Graph',tone:attention?'warning':'neutral',visible:!!text});
    }});
  const load=createSnapshot({read:()=>delegator.overlay(localRecords())});
  const respond=createResponder(async force=>{
    await delegator.load();
    const graph=await load(force);
    void delegator.tick();
    return {...graph,tracking:delegator.tracking()};
  });
  // The status bar item keeps this worker alive while the panel is closed.
  // A tick with nothing to follow reads no local data.
  timer=setInterval(()=>delegator.tick(),10000);
  timer.unref?.();
  void delegator.tick();
  handlers=[
    handle('graph.delegate',delegator.delegate),
    handle('graph.retry',delegator.retry),
    handle('graph.dismiss',delegator.dismiss),
    handle('graph.cancel',delegator.cancel),
    handle('graph.nudge',delegator.nudge),
    handle('graph.stopWorker',delegator.stopWorker),
    handle('graph.flow',delegator.control),
    orca.commands.register('open-graph',()=>openPanel(call)),
    handle('graph.focusBot',(input,{panel})=>focusBot(input?.botId,call,panel.surface,input?.sessionId)),
    handle('graph.avatar',getAvatar),
    handle('graph.surface',(_, {panel})=>({surface:panel.surface})),
    handle('graph.snapshot',respond)
  ];
}
export function deactivate() {
  clearInterval(timer);
  for(const handler of handlers) handler.dispose();
  handlers=[];
}
