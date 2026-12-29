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
