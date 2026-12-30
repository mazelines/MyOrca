import { test, assert, mockHost, mountWorker } from 'orca/testing';
import * as worker from './worker.mjs';
import { readRecords } from './records.mjs';

test('activation does not read local data or post to panels', async () => {
  const instance = await mountWorker(worker, {host:mockHost()});
  assert.deepEqual(instance.posts, []);
  await instance.deactivate();
});

test('sessions of one bot remain separate and requests keep direction', () => {
  const bots = [{id:'a',name:'A',sessions:[{id:'a1',home:true},{id:'a2'}]},
                {id:'b',name:'B',sessions:[{id:'b1'}]}];
  const edge={src:'a2',dst:'b1',sender:'a',recipient:'b',kind:'question'};
  const graph=worker.buildGraph(bots,[{orcaSessionId:'b1',state:'working',lastAssistantMessage:'private'}],{
    groups:[{id:'g',name:'Team',members:[{sessionId:'a2',botId:'a'},{sessionId:'b1',botId:'b'}]}],
    items:[{botId:'a',sessionId:'a1',status:'done'}],warnings:[],
    requests:[{...edge,outcome:'pending'},{...edge,outcome:'answered'},
      {...edge,src:'b1',dst:'a2',outcome:'unanswered'}]
  });
  assert.equal(graph.nodes.length,3);
  assert.equal(graph.nodes[0].home,true);
  assert.equal(graph.nodes[1].group,'g');
  assert.equal(graph.nodes[1].items.length,0);
  assert.equal(graph.nodes[2].state,'working');
  assert.equal(graph.edges.length,2);
  assert.equal(graph.edges[0].history.length,2);
  assert.equal(graph.edges[0].pending,1);
  assert.equal(graph.edges[1].pending,0);
  assert.equal(JSON.stringify(graph).includes('private'),false);
});

test('unknown or failed turns do not count as completed work', () => {
  assert.equal(worker.sessionState({},null),'unknown');
  assert.equal(worker.sessionState({lastTurn:{state:'settled',outcome:'failed'}},null),'stopped');
  assert.equal(worker.sessionState({lastTurn:{state:'running'}},null),'working');
  assert.equal(worker.sessionState({lastTurn:{state:'running'}},{state:'blocked'}),'blocked');
});

test('unavailable databases degrade to warnings without creating files', () => {
  class Missing {
    constructor(path:string, options:{readOnly:boolean}) {
      assert.equal(options.readOnly,true);
      throw Error('missing');
    }
  }
  const data=readRecords(Missing,'unused');
  assert.equal(data.warnings.length,2);
  assert.equal(data.requests.length,0);
});

import {refreshAvatars, getAvatar} from './avatars.mjs';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('avatars only use roster uploads, reuse unchanged images and invalidate old versions', async () => {
  const root=await mkdtemp(join(tmpdir(),'doing-graph-'));
  const dir=join(root,'member');
  try {
    await mkdir(dir);
    const configure=(avatar:string)=>writeFile(join(dir,'bot.json'),JSON.stringify({id:'a',avatar}));
    await configure('upload:first');
    await writeFile(join(dir,'avatar.png'),'fixture');
    let conversions=0;
    const load=(id='a')=>refreshAvatars(new Set([id]),root,async (paths:string[])=>{
      assert.deepEqual(paths,[join(dir,'avatar.png')]);
      conversions++;
      return ['iVBORfixture'];
    });
    assert.deepEqual(await load('other'),{});
    const {a:version}=await load();
    await load();
    assert.equal(conversions,1);
    assert.equal(getAvatar({botId:'a',version}).url,'data:image/png;base64,iVBORfixture');
    await configure('upload:second');
    const updated=await load();
    assert.equal(conversions,2);
    assert.equal(getAvatar({botId:'a',version}).url,null);
    await configure('mascot:P3');
    await load();
    assert.equal(getAvatar({botId:'a',version:updated.a}).url,null);
  } finally { await rm(root,{recursive:true,force:true}); }
});

test('group node shortcut focuses the current home of the exact bot', async () => {
  const calls:string[][]=[];
  const invoke=async (...args:string[])=>{
    calls.push(args);
    if(args[0]==='plugin') return {plugins:[{pluginKey:'jplee.bots-doing-graph',status:'running'}]};
    if(args[1]==='list') return {bots:[{id:'target'}]};
    if(args[2]==='open') return {};
    return {chats:[{id:'group'},{id:'old',home:true,closed:true},{id:'home',home:true}]};
  };
  assert.deepEqual(await worker.focusBot('target',invoke),{ok:true});
  assert.deepEqual(calls,[
    ['bot','list'],['bot','chats','--bot','target'],
    ['bot','chats','open','home','--bot','target','--focus'],
    ['plugin','list'],['plugin','open','jplee.bots-doing-graph','--panel','flow']
  ]);
  calls.length=0;
  assert.deepEqual(await worker.focusBot('target',invoke,'editor'),{ok:true});
  assert.equal(calls.length,3);
  assert.equal(calls.some(args=>args[0]==='plugin'),false);
  calls.length=0;
  assert.equal(typeof (await worker.focusBot('deleted',invoke)).error,'string');
  assert.deepEqual(calls,[['bot','list']]);
});

test('missing home never opens a different chat', async () => {
  const calls:string[][]=[];
  const result=await worker.focusBot('target',async (...args:string[])=>{
    calls.push(args);
    return {bots:[{id:'target'}],chats:[{id:'group'}]};
  });
  assert.equal(typeof result.error,'string');
  assert.equal(calls.length,2);
});


test('damaged avatar retries after five minutes, on change and on converter failure',async()=>{
  const root=await mkdtemp(join(tmpdir(),'doing-graph-avatar-'));
  const dir=join(root,'member');
  try {
    await mkdir(dir);
    await writeFile(join(dir,'bot.json'),JSON.stringify({id:'x',avatar:'upload:test'}));
    await writeFile(join(dir,'avatar.png'),'corrupt');
    let count=0;
    const load=(now:number)=>refreshAvatars(new Set(['x']),root,async()=>{
      count++;
      if(count===2) throw Error('converter');
      return [count===1?'-':'iVBORfixed'];
    },now);
    assert.deepEqual(await load(0),{});
    assert.deepEqual(await load(299999),{});
    assert.equal(count,1);
    assert.deepEqual(await load(300000),{});
    assert.deepEqual(await load(300001),{});
    assert.equal(count,2);
    await writeFile(join(dir,'avatar.png'),'fixed version');
    const {x:version}=await load(300002);
    assert.equal(count,3);
    assert.equal(getAvatar({botId:'x',version}).url,'data:image/png;base64,iVBORfixed');
  } finally {await rm(root,{recursive:true,force:true});}
});

test('exact jump includes closed sessions and never substitutes the home chat',async()=>{
  const calls:string[][]=[];
  const invoke=async(...args:string[])=>{
    calls.push(args);
    return {bots:[{id:'a'}],chats:[{id:'home',home:true},{id:'group',closed:true}]};
  };
  assert.deepEqual(await worker.focusBot('a',invoke,'editor','group'),{ok:true});
  assert.deepEqual(calls[1],['bot','chats','--bot','a','--all']);
  assert.deepEqual(calls[2],['bot','chats','open','group','--bot','a','--focus']);
  calls.length=0;
  assert.equal(typeof (await worker.focusBot('a',invoke,'editor','missing')).error,'string');
  assert.equal(calls.length,2);
});

test('unknown state, closed chat and deleted bot are independent',()=>{
  const records={groups:[],items:[{botId:'gone',sessionId:'b'},{sessionId:'c'}],requests:[],warnings:[]};
  const bots=[{id:'a',sessions:[{id:'old',closed:true},{id:'open'}]}];
  const {nodes}=worker.buildGraph(bots,[],records);
  assert.deepEqual(nodes.map(n=>n.deleted),[false,false,true,false]);
  assert.deepEqual(nodes.map(n=>n.closed),[true,false,false,false]);
  assert.equal(nodes[1].state,'unknown');
  assert.equal(worker.buildGraph(bots,[],{...records,rosterIncomplete:true}).nodes[2].deleted,false);
});

test('stagger chat metadata, refresh agent states immediately and invalidate on chat count or force',async()=>{
  let now=0,count=1,lookups=0,fail=false;
  const invoke=async(...args:string[])=>{
    if(args[0]==='agent') return {agents:[{orcaSessionId:'b',state:now?'blocked':'working',lastAssistantMessage:'FORBIDDEN'}]};
    if(args[1]==='list') return {bots:['a','b','c'].map(id=>({id,chats:{count:id==='b'?count:1}}))};
    assert.equal(args.at(-1),'--all');
    lookups++;
    if(fail) throw Error('FORBIDDEN');
    return {chats:[{id:args[3],lastSaid:'FORBIDDEN',lastAsked:'FORBIDDEN'}]};
  };
  const load=worker.createSnapshot({invoke,now:()=>now,avatars:async()=>({}),read:()=>({
    groups:[],items:[],requests:[],workers:[],warnings:[]})});
  assert.equal(JSON.stringify(await load()).includes('FORBIDDEN'),false);
  assert.equal(lookups,3);
  now=8000;
  assert.equal((await load()).nodes[1].state,'blocked');
  assert.equal(lookups,4);
  count++;
  await load();
  assert.equal(lookups,5);
  await load(true);
  assert.equal(lookups,8);
  fail=true;
  const partial=await load(true);
  assert.equal(partial.nodes.length,3);
  assert.equal(partial.warnings.length,1);
  fail=false;
  assert.equal((await load()).warnings.length,0);
});

test('revision replies are per client, deduplicate loads, change with warnings and recover after failure',async()=>{
  let now=0,calls=0,fail=false;
  const warnings:string[]=[];
  const respond=worker.createResponder(async()=>{
    calls++;
    if(fail) throw Error('FORBIDDEN');
    return {timestamp:now,nodes:[{id:'a'}],warnings:[...warnings],avatars:{},edges:[],groups:[],unresolved:[]};
  },()=>now);
  const [a,b]=await Promise.all([respond({}),respond({})]);
  assert.equal(calls,1);
  assert.deepEqual(a,b);
  now=8000;
  const tiny=await respond({revision:a.revision});
  assert.equal(tiny.unchanged,true);
  assert.equal('nodes' in tiny,false);
  assert.equal(tiny.timestamp,now);
  assert.deepEqual((await respond({})).nodes,a.nodes);
  warnings.push('warning');
  now+=8000;
  const changed=await respond({revision:a.revision});
  assert.equal(changed.revision===a.revision,false);
  fail=true;
  now+=8000;
  assert.equal(JSON.stringify(await respond({})).includes('FORBIDDEN'),false);
  fail=false;
  assert.deepEqual((await respond({})).nodes,a.nodes);
});

/** What Orca accepts as a panel answer: the test host is more lenient. */
function strictJson(value:unknown,path='answer'):number {
  if(value===null || ['string','boolean'].includes(typeof value) || Number.isFinite(value)) return 0;
  assert.equal(typeof value,'object',path+' is not JSON');
  return Object.entries(value as object).reduce((n,[k,v])=>n+strictJson(v,path+'.'+k),1);
}
test('answers hold only JSON values, which Orca requires',async()=>{
  const graph=worker.buildGraph([{id:'a',name:'A',sessions:[{id:'a1'}]}],[],{
    items:[{sessionId:'a1',title:'task'}],requests:[{src:'a1',dst:'x',kind:'handoff',outcome:'pending'}],groups:[],warnings:[]});
  const respond=worker.createResponder(async()=>({...graph,extra:{reason:undefined}}));
  strictJson(await respond({}));
  strictJson(worker.plain({requestId:undefined,intent:{id:'i',links:[undefined]}}));
  assert.equal(worker.plain(undefined),null);
});
test('every panel handler answers through the JSON filter',async()=>{
  const handlers=new Map<string,Function>(),off={dispose(){}};
  const orca={host:{call:async()=>({})},storage:{get:async()=>null,set:async()=>{}},commands:{register:()=>off},
    panels:{handle(name:string,fn:Function){handlers.set(name,fn);return off;}}};
  worker.default(orca as any);
  try {
    assert.equal(await handlers.get('graph.surface')!({}, {panel:{}}).then((r:object)=>'surface' in r),false);
    for(const name of ['graph.delegate','graph.retry','graph.cancel','graph.nudge','graph.stopWorker'])
      strictJson(await handlers.get(name)!({}, {panel:{surface:'panel'}}),name);
  } finally { worker.deactivate(); }
});
test('snapshots with too many objects for one answer are split',async()=>{
  const nodes=Array.from({length:12000},(_,i)=>({id:i}));
  const respond=worker.createResponder(async()=>({timestamp:1,nodes,warnings:[]}));
  const first=await respond({});
  assert.equal(strictJson(first),1);
  let body=first.chunk;
  for(let part=1;part<first.parts;part++) body+=(await respond({part,revision:first.revision})).chunk;
  assert.equal(JSON.parse(body).nodes.length,12000);
});

test('large snapshots round trip below the frame response limit',async()=>{
  const payload='한글🌍'.repeat(140000);
  const respond=worker.createResponder(async()=>({timestamp:1,nodes:[payload],warnings:[],avatars:{},edges:[],groups:[],unresolved:[]}));
  const first=await respond({});
  let body=first.chunk;
  for(let part=1;part<first.parts;part++) {
    const result=await respond({part,revision:first.revision});
    assert.equal(Buffer.byteLength(JSON.stringify(result))<1048576,true);
    body+=result.chunk;
  }
  assert.equal(JSON.parse(body).nodes[0]===payload,true);
});


test('panel projection strips free text, sensitive-looking metadata and extra CLI fields',()=>{
  const bots=[{id:'a',name:'A',sessions:[{id:'a1',title:'password=FORBIDDEN',lastAsked:'FORBIDDEN'}]}];
  const graph=worker.buildGraph(bots,[{orcaSessionId:'b1',title:'FORBIDDEN'}],{
    items:[{sessionId:'a1',title:'task',description:'FORBIDDEN',links:[{kind:'file',display:'safe.ts',ref:'FORBIDDEN'}]}],
    requests:[{src:'a1',dst:'b1',subject:'token=FORBIDDEN',body:'FORBIDDEN',kind:'handoff',outcome:'pending'}],
    groups:[],warnings:[]
  });
  assert.equal(JSON.stringify(graph).includes('FORBIDDEN'),false);
  assert.equal(graph.nodes[0].items[0].links[0].display,'safe.ts');
  assert.equal(graph.edges[0].history[0].subject,'민감 정보 숨김');
});

import {createDelegator} from './delegate.mjs';

function delegation({groups=[],requests=[],warnings=[],agents=[],workers=[],chats={},send,store,wait}:any={}) {
  const sent:string[][]=[], notes:string[]=[], records={groups,requests,items:[],workers,warnings};
  const clock={now:Date.parse('2026-05-01T00:00:10.500Z')};
  const api=createDelegator({now:()=>clock.now,read:()=>records,store,notify:(title:string)=>notes.push(title),
    send:async(...args:string[])=>{sent.push(args);return send?.();},
    invoke:async(...args:string[])=>args[1]==='wait'?wait():args[0]==='agent'?{agents}:args[1]==='list'?
      {bots:[{id:'a',name:'A'},{id:'b',name:'B" --x `y`'}]}:
      {chats:chats[args[3]] || [{id:args[3]+'1',home:true},{id:args[3]+'2'},{id:args[3]+'3',closed:true}]}});
  let n=0;
  const input=(more={})=>({operation:'operation-'+n++,src:{botId:'a',sessionId:'a1'},dst:{botId:'b',sessionId:'b1'},
    kind:'handoff',subject:'Fix it',body:'line one\nline "two"',...more});
  return {api,sent,notes,records,clock,input,chats};
}

test('delegation instructs the source chat once and never sends in its name',async()=>{
  const {api,sent,input}=delegation();
  const request=input();
  assert.deepEqual(await Promise.all([api.delegate(request),api.delegate(request)]),[{ok:true},{ok:true}]);
  assert.equal(sent.length,1);
  assert.deepEqual(sent[0].slice(0,3),['agent','send','a1']);
  assert.equal(sent[0].length,4);
  assert.match(sent[0][3],/--to "bot:b" --type handoff --subject/);
  assert.match(sent[0][3],/line one\nline "two"/);
  assert.equal(sent[0][3].includes('`'),false);
  await api.delegate(input({dst:{botId:'b',sessionId:'b2'},kind:'question'}));
  assert.match(sent[1][3],/--type question --chat "b2"/);
});

test('delegation refuses closed, unknown, identical, cross-group and incomplete requests without sending',async()=>{
  const {api,sent,input,records}=delegation({groups:[{id:'g',members:[{sessionId:'a2'},{sessionId:'b2'}]}]});
  for(const bad of [{dst:{botId:'b',sessionId:'b3'}},{dst:{botId:'zz',sessionId:'b1'}},{dst:{botId:'a',sessionId:'a1'}},
    {src:{botId:'a',sessionId:'a2'}},{dst:{botId:'b',sessionId:'b2'}},{src:{botId:'a',sessionId:'--now'}},
    {body:' '},{kind:'status'},{operation:'x'},{body:'x'.repeat(8001)}])
    assert.equal(typeof (await api.delegate(input(bad))).error,'string');
  assert.equal(sent.length,0);
  await api.delegate(input({src:{botId:'a',sessionId:'a2'},dst:{botId:'b',sessionId:'b2'}}));
  assert.equal(sent[0][3].includes('--chat'),false);
  records.warnings.push('그룹 조회 실패 · 스키마 확인');
  assert.equal(typeof (await api.delegate(input())).error,'string');
  assert.equal(sent.length,1);
});

test('only a proven refusal may be resent; an uncertain delivery still shows its instruction',async()=>{
  const fail=(stdout?:string)=>()=>{throw Object.assign(Error('SECRET'),{stdout});};
  const refused=delegation({send:fail(JSON.stringify({ok:false,error:{code:'agent_unknown',data:{effectsApplied:false}}}))});
  const a=await refused.api.delegate(refused.input());
  assert.equal(a.uncertain,undefined);
  assert.match(a.error,/agent_unknown/);
  assert.equal(refused.api.overlay(refused.records).requests.length,0);
  const lost=delegation({send:fail()});
  const b=await lost.api.delegate(lost.input());
  assert.equal(b.uncertain,true);
  assert.equal(b.error.includes('SECRET'),false);
  assert.equal(lost.api.overlay(lost.records).requests[0].outcome,'uncertain');
});

test('each real request replaces one instruction, older requests do not, and instructions expire',async()=>{
  const {api,records,input,clock}=delegation();
  const real=(id:string,at:string)=>({id,src:'a1',dst:'b1',kind:'handoff',outcome:'pending',at});
  records.requests.push(real('old','2026-05-01 00:00:05'));
  await api.delegate(input());await api.delegate(input());
  const requested=()=>api.overlay(records).requests.filter((r:any)=>r.outcome==='requested').length;
  assert.equal(requested(),2);
  records.requests.unshift(real('new','2026-05-01 00:00:10'));
  assert.equal(requested(),1);
  assert.equal(requested(),1);
  clock.now+=86400001;
  assert.equal(requested(),0);
});

test('cancel asks the receiver to settle a pending request and steers only a running turn',async()=>{
  const requests=[{id:'msg_1',src:'a1',dst:'b1',sender:'a',recipient:'b',outcome:'pending',subject:'Fix'},
    {id:'msg_2',dst:'b1',recipient:'b',outcome:'answered'},{id:'msg_3',dst:'b3',recipient:'b',outcome:'pending'},
    {id:'msg_4',dst:null,recipient:'b',outcome:'pending'}];
  const {api,sent,records}=delegation({requests,agents:[{orcaSessionId:'b1',state:'working'}]});
  let n=0;
  const cancel=(id:string)=>api.cancel({id,operation:'operation-'+n++});
  for(const id of ['msg_2','msg_3','msg_4','none']) assert.equal(typeof (await cancel(id)).error,'string');
  assert.equal(sent.length,0);
  assert.deepEqual(await cancel('msg_1'),{ok:true});
  assert.equal(sent[0][2],'b1');
  assert.equal(sent[0][4],'--now');
  assert.match(sent[0][3],/orchestration reply --id msg_1/);
  assert.equal(typeof (await cancel('msg_1')).error,'string');
  assert.equal(api.overlay(records).requests[0].canceling,true);
  requests[0].outcome='answered';
  assert.equal(api.overlay(records).requests[0].canceling,undefined);
});

const pass=()=>new Promise(resolve=>setTimeout(resolve,5));
const operation=(()=>{let n=0;return ()=>'follow-up-'+n++;})();

test('an ended turn without a request is reported once and may be repeated or dismissed',async()=>{
  const chats:any={};
  const d=delegation({chats,send:()=>({requestId:'r1'}),wait:()=>({status:'done',outcome:'success'})});
  await d.api.delegate(d.input());
  const stage=()=>d.api.tracking().intents[0]?.stage;
  const step=async(ms:number)=>{d.clock.now+=ms;await d.api.tick();};
  await step(10000);
  assert.equal(stage(),'requested');
  const id=d.api.tracking().intents[0].id;
  assert.equal(typeof (await d.api.retry({id,operation:operation()})).error,'string');
  await step(31000);await step(31000);
  assert.equal(stage(),'missed');
  assert.equal(d.notes.length,1);
  assert.deepEqual(await d.api.retry({id,operation:operation()}),{ok:true});
  assert.equal(d.sent.length,2);
  assert.match(d.sent[1][3],/line one/);
  assert.equal(d.api.tracking().intents.length,1);
  assert.equal(JSON.stringify(d.api.tracking()).includes('line one'),false);
  await d.api.dismiss({id:d.api.tracking().intents[0].id,operation:operation()});
  assert.equal(d.api.tracking().intents.length,0);
});

test('an uncertain delivery is settled by its marker in the source chat',async()=>{
  const chats:any={};
  const d=delegation({chats,send:()=>{throw Error('timeout');}});
  await d.api.delegate(d.input());
  const marker=d.sent[0][3].match(/#(\w{8})\]/)![1];
  const asked=(text:string,state:string)=>chats.a=[{id:'a1',home:true,lastAsked:text,lastTurn:{state}}];
  const stage=()=>d.api.tracking().intents[0].stage;
  asked('other','settled');
  d.clock.now+=130000;await d.api.tick();
  assert.equal(stage(),'absent');
  const e=delegation({chats,send:()=>{throw Error('timeout');}});
  await e.api.delegate(e.input());
  asked('[Doing Graph #'+e.sent[0][3].match(/#(\w{8})\]/)![1]+'] ...','running');
  e.clock.now+=130000;await e.api.tick();
  assert.equal(e.api.tracking().intents[0].stage,'requested');
  assert.equal(marker.length,8);
});

test('a flow sends each step only after its predecessor is answered, then finishes',async()=>{
  const d=delegation();
  const at=(bot:string,n=1)=>({botId:bot,sessionId:bot+n});
  const steps=[{src:at('b'),dst:at('a',2),kind:'handoff',subject:'second',body:'x'},
    {src:at('a'),dst:at('b'),kind:'handoff',subject:'first',body:'x'}];
  const control=(action:string,more={})=>d.api.control({action,operation:operation(),...more});
  assert.match((await control('start',{steps:[...steps,{...steps[0],dst:at('a')}]})).error,/순환/);
  assert.equal(typeof (await control('start',{steps:Array(11).fill(steps[1])})).error,'string');
  assert.equal(d.sent.length,0);
  assert.deepEqual(await control('start',{steps}),{ok:true});
  await pass();await d.api.tick();
  assert.equal(d.sent.length,1);
  assert.match(d.sent[0][3],/제목: first/);
  assert.equal(typeof (await control('start',{steps})).error,'string');
  d.records.requests.push({id:'m1',src:'a1',dst:'b1',kind:'handoff',outcome:'pending',at:'2026-05-01 00:00:11'});
  await d.api.tick();await d.api.tick();
  assert.equal(d.sent.length,1);
  d.records.requests[0].outcome='answered';
  await d.api.tick();
  assert.equal(d.sent.length,2);
  assert.match(d.sent[1][3],/제목: second/);
  assert.match(d.sent[1][3],/앞 단계/);
  d.records.requests.push({id:'m2',src:'b1',dst:'a2',kind:'handoff',outcome:'unanswered',at:'2026-05-01 00:00:12'});
  await d.api.tick();
  assert.equal(d.api.tracking().flow!.status,'paused');
  d.clock.now+=60000;
  await d.api.tick();
  assert.equal(d.sent.length,2);
  assert.deepEqual(await control('skip'),{ok:true});
  await pass();await d.api.tick();
  assert.equal(d.api.tracking().flow!.status,'done');
});

test('a restart pauses a flow and never repeats a step caught while sending',async()=>{
  let kept:any={intents:[],canceling:[],nudged:[],flow:{id:'f',status:'running',at:1,resumed:1,steps:[
    {src:{botId:'a',sessionId:'a1'},dst:{botId:'b',sessionId:'b1'},kind:'handoff',subject:'s',body:'x',state:'sending'}]}};
  const store={get:async()=>structuredClone(kept),set:async(_:string,value:any)=>{kept=value;}};
  const d=delegation({store});
  await d.api.tick();
  assert.equal(d.sent.length,0);
  const flow=d.api.tracking().flow!;
  assert.deepEqual([flow.status,flow.steps[0].state],['paused','failed']);
  await d.api.control({action:'stop',operation:operation()});
  assert.equal(kept.flow.status,'stopped');
});

test('an unreadable request table never marks an instruction as missed or repeats a step',async()=>{
  const d=delegation({send:()=>({requestId:'r1'}),wait:()=>({status:'done'})});
  await d.api.delegate(d.input());
  d.records.warnings.push('요청 조회 실패 · 스키마 확인');
  for(let i=0;i<4;i++) {d.clock.now+=31000;await d.api.tick();}
  assert.equal(d.api.tracking().intents[0].stage,'requested');
});

test('nudges are limited, silent cancellations may repeat, and only live workers stop',async()=>{
  const requests=[{id:'msg_1',src:'a1',dst:'b1',recipient:'b',outcome:'pending'},{id:'msg_2',src:'a1',dst:'b1',recipient:'b',outcome:'pending'}];
  const d=delegation({requests,workers:[{id:'ctx_1',status:'dispatched'},{id:'ctx_2',status:'completed'}]});
  const run=(name:'nudge'|'cancel'|'stopWorker',id:string)=>d.api[name]({id,operation:operation()});
  assert.deepEqual(await run('nudge','msg_1'),{ok:true});
  assert.match((await run('nudge','msg_1')).error,/1시간/);
  assert.deepEqual(await run('cancel','msg_2'),{ok:true});
  assert.equal(typeof (await run('cancel','msg_2')).error,'string');
  assert.equal(typeof (await run('nudge','msg_2')).error,'string');
  d.clock.now+=900000;
  assert.equal(d.api.overlay(d.records).requests[1].silent,true);
  assert.deepEqual(await run('cancel','msg_2'),{ok:true});
  assert.equal(d.sent.length,3);
  assert.equal(typeof (await run('stopWorker','ctx_2')).error,'string');
  assert.deepEqual(await run('stopWorker','ctx_1'),{ok:true});
  assert.deepEqual(d.sent[3],['orchestration','worker-stop','--dispatch','ctx_1']);
});
