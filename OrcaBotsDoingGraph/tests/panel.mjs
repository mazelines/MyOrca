// HTML frames aren't rendered by 'orca plugin check'. These tests load only
// the local HTML, with a synthetic Orca bridge and a deterministic clock.
import {createRequire} from 'node:module';
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const url=new URL('../panel/index.html',import.meta.url).href;
let browser;
before(async()=>{browser=await chromium.launch({headless:true});});
after(async()=>{await browser?.close();});

const hour=3600000, now=Date.parse('2026-03-08T10:01:00Z');
function fixture() {
  const groups=[{id:'g1',name:'Alpha'},{id:'g2',name:'Beta'}];
  const nodes=['a','b','c','d'].map((id,i)=>({id,botId:id,name:'Bot '+id,title:'session '+id,
    state:['unknown','working','blocked','done'][i],group:groups[i%2].id,updated:now,
    closed:id==='d',deleted:id==='c',items:[]}));
  nodes[0].items=[{number:1,status:'needs_you',updated:now,title:'<script>ignored</script>',
    reason:'사용자 답변 대기',links:[{kind:'pr',display:'org/repo#123'},{kind:'file',display:'demo.ts'}]}];
  const edges=[['a','b','pending'],['c','d','posted'],['d','a','dropped']].map(([src,dst,outcome],i)=>({
    src,dst,history:[{id:'m'+i,kind:'status',subject:'Request '+i,outcome,at:i?now:now-24*hour+1}]
  }));
  return {nodes,edges,groups,unresolved:[{kind:'handoff',at:now,missingMessage:true,outcome:'answered'}],
    warnings:[],revision:'r1',timestamp:now};
}

async function frame(t,{width=1220,initialFailure=false,surface='panel',demo=false}={}) {
  const page=await browser.newPage({viewport:{width,height:880},timezoneId:'America/Los_Angeles'});
  page.setDefaultTimeout(3500);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  t.after(async()=>{await page.close();assert.deepEqual(errors,[]);});
  if(!demo) await page.addInitScript(({now,graph,initialFailure,surface})=>{
    window.tick=now;Date.now=()=>window.tick;
    window.calls=[];window.graph=graph;window.fail=initialFailure;
    window.sessionCalls=0;
    window.orca={
      document:{session:async()=>{window.sessionCalls++;}},
      storage:{get:async k=>JSON.parse(localStorage.getItem(k)),
        set:async (k,v)=>localStorage.setItem(k,JSON.stringify(v))},
      plugin:{request:async(name,input)=>{
        window.calls.push({name,input});
        if(name==='graph.surface') return {surface};
        if(name==='graph.focusBot') return {ok:true};
        if(!['graph.snapshot','graph.avatar'].includes(name)) return window.reply || {ok:true};
        if(window.fail) throw Error('FORBIDDEN');
        if(input.revision===graph.revision) return {unchanged:true,timestamp:window.tick,revision:graph.revision};
        return structuredClone(graph);
      }}
    };
  },{now,graph:fixture(),initialFailure,surface});
  await page.goto(url);
  await page.waitForSelector(initialFailure?'#warning':'.card');
  return page;
}
const poll=page=>page.evaluate(()=>update());
const count=(page,selector)=>page.locator(selector).count();
const text=(page,selector)=>page.locator(selector).textContent();
const card=id=>'.card[data-key="'+id+'"]';

test('initial failure retries, recovery preserves zoom, pan and selection, refresh re-requests data',async t=>{
  const p=await frame(t,{initialFailure:true,surface:'editor'});
  assert.doesNotMatch(await text(p,'body'),/FORBIDDEN/);
  await p.evaluate(()=>window.fail=false);
  await poll(p);
  assert.equal(await count(p,'.card'),4);
  assert.equal(await p.evaluate(()=>window.sessionCalls),1);
  await p.click(card('a'));
  await p.click('#plus');
  await p.evaluate(()=>{x+=34;y-=11;transform();window.fail=true;});
  const transform=()=>p.locator('#world').evaluate(el=>el.style.transform);
  const before=await transform();
  await poll(p);
  assert.equal(await text(p,'#signal'),'연결 끊김');
  await p.evaluate(()=>window.fail=false);
  await poll(p);
  assert.equal(await text(p,'#signal'),'LIVE');
  assert.equal(await transform(),before);
  assert.equal(await count(p,card('a')+'.selected'),1);
  assert.equal(await p.evaluate(()=>window.calls.at(-1).input.revision),undefined);
  await p.click('#refresh');
  assert.equal(await p.evaluate(()=>window.calls.at(-1).input.force),true);
});

test('24-hour boundary reprojects unchanged data and working does not animate an unproven request',async t=>{
  const p=await frame(t);
  assert.equal(await count(p,'.edge[data-mode=pending]'),1);
  assert.equal(await count(p,'animateMotion'),0);
  await p.locator('.edge').first().press('Space');
  assert.match(await text(p,'article'),/상태 보고 · 응답 대기/);
  await p.evaluate(()=>window.tick++);
  await poll(p);
  assert.equal(await count(p,'.edge[data-mode=stale]'),1);
  assert.match(await text(p,'article'),/오래된 응답 대기/);
  assert.equal(await p.evaluate(()=>window.calls.at(-1).input.revision),'r1');
  await p.locator('.edge').nth(1).press('Enter');
  assert.match(await text(p,'article'),/게시 완료/);
  await p.locator('.edge').nth(2).press('Space');
  assert.match(await text(p,'article'),/전달 중단/);
});

test('keyed renders retain DOM identity, keyboard focus and animation on unrelated changes',async t=>{
  const p=await frame(t);
  await p.locator(card('b')).focus();
  await p.evaluate(()=>{
    window.retained=[document.activeElement,document.activeElement.firstChild,document.querySelector('.wire')];
    window.graph.revision='r2';
    window.graph.nodes[0].state='done';
  });
  await poll(p);
  assert.deepEqual(await p.evaluate(()=>window.retained.map(n=>n.isConnected)),[true,true,true]);
  assert.equal(await p.evaluate(()=>document.activeElement===window.retained[0]),true);
  assert.match(await text(p,card('a')),/턴 완료/);
  assert.equal(await p.evaluate(()=>window.sessionCalls),0);
});

test('attention, search, status, closed and deleted filters remain independent',async t=>{
  const p=await frame(t);
  await p.evaluate(()=>window.tick++);
  await poll(p);
  await p.click('#attention');
  assert.equal(await count(p,'.card'),3);
  await p.selectOption('#state','blocked');
  assert.equal(await count(p,'.card'),1);
  await p.check('#hideDeleted');
  assert.equal(await count(p,'.card'),0);
  await p.click('#reset');
  await p.check('#hideClosed');await p.check('#hideDeleted');
  assert.equal(await count(p,'.card'),2);
  assert.equal(await count(p,card('a')),1);
  await p.fill('#search','IGNORED');
  assert.equal(await count(p,'.card'),1);
  await p.click(card('a'));
  assert.match(await text(p,'article'),/확인 필요.*org\/repo#123.*demo.ts/);
  assert.equal(await count(p,'article script, article a'),0);
  await p.click('.jump');
  assert.deepEqual(await p.evaluate(()=>window.calls.at(-1).input),{botId:'a',sessionId:'a'});
  await p.click('#reset');await p.click('#unresolved');
  assert.match(await text(p,'article'),/원본 메시지 없음/);
});

test('collapsed directions aggregate, expand to session history and retain saved view on reload',async t=>{
  const p=await frame(t);
  await p.locator('.group button').first().click();
  await p.locator('.group button').last().click();
  assert.equal(await count(p,'.edge'),2);
  assert.equal(await count(p,'.card'),0);
  await p.locator('.edge').first().press('Space');
  assert.match(await text(p,'article'),/2 연결 · 2건/);
  await p.locator('article button').first().click();
  assert.match(await text(p,'article'),/Request 0/);
  await p.click('#close');
  await p.selectOption('#scope','g1');
  await p.click('#plus');
  await p.waitForFunction(()=>Object.values(localStorage).some(v=>JSON.parse(v).view));
  const before=await text(p,'#fit');
  await p.reload();await p.waitForSelector('.card');
  assert.equal(await p.inputValue('#scope'),'g1');
  assert.equal(await text(p,'#fit'),before);
  await p.selectOption('#scope','all');
  assert.equal(await count(p,'.group.folded'),2);
});

test('time filtering uses inclusive local midnight, DST and elapsed hour, excluding future events',async t=>{
  const p=await frame(t);
  const result=await p.evaluate(()=>{
    const start=GraphModel.boundary('today',window.tick);
    const hour=GraphModel.boundary('hour',window.tick);
    const history=[start-1,start,hour-1,hour,window.tick,window.tick+1].map(at=>({at,outcome:'answered'}));
    window.graph.edges=[{src:'a',dst:'b',history}];
    return [start,hour,GraphModel.time('2026-03-08 08:00:00'),
      ...['today','hour'].map(range=>GraphModel.project(window.graph,{...defaults(),range},window.tick).edges[0].history.length)];
  });
  assert.deepEqual(result,[Date.parse('2026-03-08T08:00:00Z'),now-hour,Date.parse('2026-03-08T08:00:00Z'),4,2]);
  await p.selectOption('#range','hour');
  assert.equal(await count(p,'.edge[data-mode=pending]'),0);
});

test('large layout has no card collisions and uses more than three columns',async t=>{
  const p=await frame(t);
  const result=await p.evaluate(()=>{
    const nodes=Array.from({length:90},(_,i)=>({id:String(i),name:String(i),degree:i}));
    const {positions}=GraphLayout.layout([{id:'wide',nodes}],false);
    const values=[...positions.values()];
    return [new Set(values.map(p=>p.x)).size, new Set(values.map(p=>p.x+','+p.y)).size];
  });
  assert.ok(result[0]>3);assert.equal(result[1],90);
  await p.evaluate(()=>{
    window.graph.nodes=Array.from({length:90},(_,i)=>({...window.graph.nodes[0],id:String(i)}));
    window.graph.edges=[];
    window.graph.revision='large';
  });
  await poll(p);
  await p.click('#fit');
  const fits=await p.evaluate(()=>{
    const bounds=document.querySelector('main').getBoundingClientRect();
    return [...document.querySelectorAll('.card')].every(n=>{
      const r=n.getBoundingClientRect();
      return r.left>=bounds.left && r.right<=bounds.right && r.top>=bounds.top && r.bottom<=bounds.bottom;
    });
  });
  assert.equal(fits,true);
});

test('narrow offline demo, light theme, pause and keyboard menu',async t=>{
  const p=await frame(t,{width:355,demo:true});
  await p.evaluate(()=>document.documentElement.classList.add('light'));
  assert.equal(await p.evaluate(()=>document.body.scrollWidth<=innerWidth),true);
  assert.equal(await p.evaluate(()=>getComputedStyle(document.body).colorScheme),'light');
  await p.click('#pause');
  assert.equal(await text(p,'#signal'),'일시정지');
  await p.locator('.card').first().press('Shift+F10');
  assert.ok(await p.isVisible('#botMenu'));
  assert.ok(await p.isDisabled('#goBot'));
  await p.keyboard.press('Escape');
  assert.ok(await p.isHidden('#botMenu'));
});


test('pause suppresses polling and mode switches do not resubscribe an editor',async t=>{
  const p=await frame(t,{surface:'editor'});
  await p.click('#pause');
  const calls=await p.evaluate(()=>window.calls.length);
  await poll(p);
  assert.equal(await p.evaluate(()=>window.calls.length),calls);
  await p.click('#pause');
  await p.click('#mode');
  assert.equal(await text(p,'#signal'),'DEMO');
  await p.click('#mode');
  assert.equal(await text(p,'#signal'),'LIVE');
  assert.equal(await p.evaluate(()=>window.sessionCalls),1);
});

test('failed bridge startup allows a demo, then recovers on return to live mode',async t=>{
  const p=await browser.newPage();
  t.after(async()=>p.close());
  await p.addInitScript(graph=>{
    window.orca={plugin:{request:async name=>{
      if(!window.ready) throw Error('FORBIDDEN');
      return name==='graph.surface'?{surface:'panel'}:graph;
    }}};
  },fixture());
  await p.goto(url);
  await p.waitForSelector('#warning');
  await p.click('#mode');
  assert.equal(await text(p,'#signal'),'DEMO');
  await p.evaluate(()=>window.ready=true);
  await p.click('#mode');
  assert.equal(await text(p,'#signal'),'LIVE');
  assert.equal(await count(p,'.card'),4);
});

const place=(page,id)=>page.locator(card(id)).evaluate(el=>[parseFloat(el.style.left),parseFloat(el.style.top)]);
async function drag(page,from,to,steps=6) {
  await page.mouse.move(...from);await page.mouse.down();
  await page.mouse.move(...to,{steps});await page.mouse.up();
}
async function middle(page,selector) {
  const b=await page.locator(selector).boundingBox();
  return [b.x+b.width/2,b.y+b.height/2];
}

test('dragging moves one card and its wires, keeps others, saves, and can be reset and undone',async t=>{
  const p=await frame(t);
  const [a,c]=[await place(p,'a'),await place(p,'c')];
  const wire=await p.locator('.edge .wire').first().getAttribute('d');
  const [mx,my]=await middle(p,card('a'));
  const scale=await p.evaluate(()=>zoom);
  await drag(p,[mx,my],[mx+30,my+200]);
  const after=await place(p,'a');
  assert.ok(Math.abs(after[0]-a[0]-30/scale)<=2 && Math.abs(after[1]-a[1]-200/scale)<=2);
  assert.deepEqual(await place(p,'c'),c);
  assert.notEqual(await p.locator('.edge .wire').first().getAttribute('d'),wire);
  assert.equal(await p.isHidden('aside'),true);
  await p.click(card('a'));
  assert.equal(await p.isVisible('aside'),true);
  await p.click('#close');
  await p.waitForFunction(()=>Object.values(localStorage).some(v=>JSON.parse(v).pins?.wide.length));
  await p.reload();await p.waitForSelector('.card');
  assert.deepEqual(await place(p,'a'),after);
  await p.click('#arrange');
  assert.deepEqual(await place(p,'a'),a);
  await p.click('#arrange');
  assert.deepEqual(await place(p,'a'),after);
});

test('a dragged card stays in its group, displaces only a covered card, and moves by keyboard',async t=>{
  const p=await frame(t);
  const [mx,my]=await middle(p,card('b'));
  await drag(p,[mx,my],[mx,5]);
  const inside=await p.evaluate(()=>{
    const at=layout.positions.get('b'),f=layout.frames.find(f=>f.section.id===at.section);
    return at.y>=f.y+46 && at.y+118<=f.y+f.height;
  });
  assert.equal(inside,true);
  const overlap=await p.evaluate(()=>{
    const nodes=Array.from({length:12},(_,i)=>({id:String(i),name:String(i),degree:0}));
    const run=pins=>GraphLayout.layout([{id:'g',nodes}],false,pins).positions;
    const before=run(new Map()), spot=before.get('5');
    const next=run(new Map([['0',[spot.x+20,spot.y+10]]]));
    const list=[...next.values()];
    return {moved:nodes.filter(n=>n.id!=='0' && JSON.stringify(before.get(n.id))!==JSON.stringify(next.get(n.id))).length,
      hit:list.some((a,i)=>list.some((b,j)=>i<j && Math.abs(a.x-b.x)<244 && Math.abs(a.y-b.y)<118))};
  });
  assert.equal(overlap.hit,false);
  assert.ok(overlap.moved<=2);
  const before=await place(p,'a');
  await p.locator(card('a')).press('Alt+ArrowRight');
  assert.equal((await place(p,'a'))[0],before[0]+16);
});

test('dragging a port to a bot of the same group opens a composer that sends once',async t=>{
  const p=await frame(t);
  await p.evaluate(()=>{window.graph.nodes[2].deleted=false;window.graph.revision='r2';});
  await poll(p);
  const at=await place(p,'a');
  await drag(p,await middle(p,card('a')+' .port.right'),await middle(p,card('c')));
  assert.deepEqual(await place(p,'a'),at);
  assert.equal(await text(p,'#composerTitle'),'Bot a → Bot c');
  await p.click('#composerSend');
  assert.equal(await p.isVisible('#composerError'),true);
  await p.fill('#composerSubject','Task');await p.fill('#composerBody','Do <b>it</b>');
  await p.evaluate(()=>window.reply={error:'uncertain',uncertain:true});
  await p.click('#composerSend');
  await p.waitForFunction(()=>document.getElementById('composerError').textContent==='uncertain');
  assert.equal(await p.isDisabled('#composerSend'),true);
  await p.click('#composerCancel');
  await p.evaluate(()=>window.reply=null);
  // The keyboard route: menu, then Enter on the receiver.
  await p.locator(card('a')).press('Shift+F10');
  await p.click('#linkBot');
  await p.locator(card('c')).press('Enter');
  await p.fill('#composerSubject','Task');await p.fill('#composerBody','Do it');
  await p.click('#composerSend');
  await p.waitForFunction(()=>!document.getElementById('composer').open);
  const sent=await p.evaluate(()=>window.calls.filter(c=>c.name==='graph.delegate').map(c=>c.input));
  assert.equal(sent.length,2);
  assert.notEqual(sent[0].operation,sent[1].operation);
  assert.deepEqual([sent[1].src,sent[1].dst,sent[1].kind],[{botId:'a',sessionId:'a'},{botId:'c',sessionId:'c'},'handoff']);
});

test('refused receivers and Escape never open the composer',async t=>{
  const p=await frame(t);
  await drag(p,await middle(p,card('a')+' .port.right'),await middle(p,card('b')));
  assert.equal(await p.locator('#composer').evaluate(d=>d.open),false);
  assert.match(await text(p,'#notice'),/그룹 채팅 안팎/);
  assert.equal(await count(p,card('d')+' .port'),0);
  await p.locator(card('a')).press('Shift+F10');
  await p.click('#linkBot');
  assert.equal(await p.isVisible('#linkHint'),true);
  await p.keyboard.press('Escape');
  assert.equal(await p.isHidden('#linkHint'),true);
  await p.click(card('b'));
  assert.equal(await p.isVisible('aside'),true);
});

test('records hide locally and return; cancelling asks first',async t=>{
  const p=await frame(t);
  await p.locator('.edge[data-mode=pending]').press('Enter');
  await p.getByRole('button',{name:'위임 취소 요청'}).click();
  assert.equal(await p.evaluate(()=>window.calls.some(c=>c.name==='graph.cancel')),false);
  await p.click('#confirmYes');
  await p.waitForFunction(()=>window.calls.some(c=>c.name==='graph.cancel' && c.input.id==='m0'));
  await p.getByRole('button',{name:'그래프에서 숨기기'}).click();
  assert.equal(await count(p,'.edge'),2);
  await p.click('#hidden');
  await p.getByRole('button',{name:'다시 표시',exact:true}).click();
  assert.equal(await count(p,'.edge'),3);
  assert.equal(await p.isHidden('#hidden'),true);
});

test('demo delegation only changes the demo graph',async t=>{
  const p=await frame(t,{demo:true});
  const before=await count(p,'.edge');
  await drag(p,await middle(p,card('1')+' .port.left'),await middle(p,card('2')));
  await p.fill('#composerSubject','Demo');await p.fill('#composerBody','Demo');
  await p.click('#composerSend');
  assert.equal(await count(p,'.edge'),before+1);
});

// Bots a and c share a group and have homes; b works in another group.
async function team(t,options) {
  const p=await frame(t,options);
  await p.evaluate(()=>{
    const g=window.graph;
    g.nodes[2].deleted=false;
    for(const id of ['a','b','c']) g.nodes.push({id:id+'-home',botId:id,name:'Bot '+id,title:'Home',home:true,state:'done',updated:window.tick,items:[]});
    g.roles=[{id:'b',specialty:'서버와 데이터베이스 개발'},{id:'c',specialty:'화면 디자인과 아이콘 제작'}];
    g.revision='team';
  });
  await poll(p);
  return p;
}
const sent=(page,name)=>page.evaluate(name=>window.calls.filter(c=>c.name===name).map(c=>c.input),name);

test('a link across groups falls back to both home chats and says so',async t=>{
  const p=await team(t);
  await drag(p,await middle(p,card('a')+' .port.right'),await middle(p,card('b')));
  assert.match(await text(p,'#composerNote'),/홈 채팅으로 보냅니다/);
  await p.fill('#composerSubject','Task');await p.fill('#composerBody','Do it');
  await p.click('#composerSend');
  await p.waitForFunction(()=>!document.getElementById('composer').open);
  const [input]=await sent(p,'graph.delegate');
  assert.deepEqual([input.src.sessionId,input.dst.sessionId],['a-home','b-home']);
});

test('recommendations follow roles, and templates never overwrite typed text',async t=>{
  const p=await team(t);
  await p.locator(card('a')).press('Shift+F10');
  await p.click('#adviseBot');
  await p.fill('#composerSubject','데이터베이스 서버를 점검');
  assert.match(await text(p,'#advice button'),/^Bot b/);
  await p.fill('#composerSubject','아이콘을 제작');
  await p.click('#advice button');
  assert.equal(await text(p,'#composerTitle'),'Bot a → Bot c');
  await p.fill('#composerBody','typed');
  await p.selectOption('#template','0');
  assert.equal(await p.inputValue('#composerBody'),'typed');
  await p.click('#saveTemplate');
  await p.waitForFunction(()=>[...document.querySelectorAll('#template option')].some(o=>o.textContent.startsWith('아이콘을 제작')));
  await p.fill('#composerBody','');
  await p.selectOption('#template','4');
  assert.equal(await p.inputValue('#composerBody'),'typed');
  await p.click('#dropTemplate');
  await p.waitForFunction(()=>document.querySelectorAll('#template option').length===5);
});

test('flow steps draw as drafts, refuse cycles, survive reload and start only when confirmed',async t=>{
  const p=await team(t);
  const add=async(from,to)=>{
    await p.locator(card(from)).press('Shift+F10');
    await p.click('#linkBot');await p.locator(card(to)).press('Enter');
    await p.fill('#composerSubject',from+to);await p.fill('#composerBody','x');
    await p.click('#composerFlow');
  };
  await add('a','c');
  assert.equal(await count(p,'.edge[data-mode=requested]'),1);
  await add('c','a');
  assert.match(await text(p,'#composerError'),/순환/);
  await p.click('#composerCancel');
  await p.waitForFunction(()=>Object.values(localStorage).some(v=>JSON.parse(v).draft?.length));
  await p.click('#track');
  await p.getByRole('button',{name:'흐름 실행'}).click();
  assert.equal((await sent(p,'graph.flow')).length,0);
  await p.click('#confirmYes');
  await p.waitForFunction(()=>!options.draft.length);
  const [input]=await sent(p,'graph.flow');
  assert.deepEqual([input.action,input.steps.length,input.steps[0].subject],['start',1,'ac']);
});

test('tracking lists failed instructions and a paused flow with their actions',async t=>{
  const p=await team(t);
  await p.evaluate(()=>{
    window.graph.tracking={intents:[{id:'intent:1',src:'a',dst:'c',kind:'handoff',subject:'Lost',stage:'missed',at:window.tick}],
      flow:{id:'f',status:'paused',note:'stopped',at:window.tick,steps:[{src:'a',dst:'c',kind:'handoff',subject:'One',state:'failed',note:'no reply'}]}};
    window.graph.revision='tracked';
  });
  await poll(p);
  assert.match(await text(p,'#track'),/확인 2/);
  await p.click('#track');
  await p.getByRole('button',{name:'다시 지시'}).click();
  await p.waitForFunction(()=>window.calls.some(c=>c.name==='graph.retry' && c.input.id==='intent:1'));
  await p.getByRole('button',{name:'이어서 실행'}).click();
  assert.match(await text(p,'#confirmText'),/중복/);
  await p.click('#confirmYes');
  await p.waitForFunction(()=>window.calls.some(c=>c.name==='graph.flow' && c.input.action==='resume'));
});

test('old requests are picked and nudged together after one confirmation; live workers can stop',async t=>{
  const p=await team(t);
  await p.evaluate(()=>{
    window.tick+=2;
    window.graph.edges[1].history=[{id:'old2',kind:'handoff',subject:'Old two',outcome:'pending',at:window.tick-3*86400000}];
    window.graph.edges[2].history=[{id:'ctx_1',kind:'dispatch',outcome:'dispatched',at:window.tick}];
    window.graph.revision='stale';
  });
  await poll(p);
  await p.click('#stale');
  await p.getByLabel('모두 선택').check();
  await p.getByRole('button',{name:'재촉',exact:true}).click();
  assert.match(await text(p,'#confirmText'),/2개 채팅에 메시지 2건/);
  await p.click('#confirmYes');
  await p.waitForFunction(()=>window.calls.filter(c=>c.name==='graph.nudge').length===2);
  assert.deepEqual((await sent(p,'graph.nudge')).map(i=>i.id).sort(),['m0','old2']);
  await p.waitForFunction(()=>/2건 전송/.test(document.getElementById('notice').textContent));
  await p.evaluate(()=>select(GraphModel.keyOf(window.graph.edges[2])));
  await p.getByRole('button',{name:'워커 중지'}).click();
  await p.click('#confirmYes');
  await p.waitForFunction(()=>window.calls.some(c=>c.name==='graph.stopWorker' && c.input.id==='ctx_1'));
});

test('layout presets restore card positions and folded groups',async t=>{
  const p=await frame(t);
  const start=await place(p,'a');
  await p.locator(card('a')).press('Alt+Shift+ArrowDown');
  const moved=await place(p,'a');
  await p.click('#layouts');
  await p.getByLabel('프리셋 이름').fill('Mine');
  await p.keyboard.press('Enter');
  await p.click('#arrange');
  assert.deepEqual(await place(p,'a'),start);
  await p.getByRole('button',{name:'적용'}).click();
  assert.deepEqual(await place(p,'a'),moved);
});
