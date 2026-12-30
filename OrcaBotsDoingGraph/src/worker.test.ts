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
