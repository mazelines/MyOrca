"use strict";
const $ = id => document.getElementById(id);
const main = document.querySelector('main'), aside = document.querySelector('aside');
const svg = $('links'), cards = $('cards'), world = $('world');
const {project,groupsFor,withSteps}=GraphModel;
const renderer=GraphRender.create({cards,svg,aside,article:document.querySelector('article'),select,toggle,menu:showMenu,open:openChat,
  conceal:ids=>GraphEdit.conceal(ids),reveal:ids=>GraphEdit.reveal(ids),cancel:r=>GraphEdit.cancel(r),
  nudge:r=>GraphEdit.nudge(r),stopWorker:r=>GraphEdit.stopWorker(r),pane:key=>GraphPanes.pane(key)});
const filters=['state','range','search','hideClosed','hideDeleted','attention'];
const defaults=()=>({scope:'all',state:'all',range:'all',search:'',hideClosed:false,hideDeleted:false,attention:false,
  foldedResults:new Set(),collapsed:new Set(['home','other','workers']),
  hidden:new Set(),pins:{wide:new Map(),narrow:new Map()},draft:[],presets:[]});
let data,view,selected,paused=false,demo=!window.orca?.plugin,busy=false,failed=false;
let options=defaults(),width=0,height=0,revision,generation=0;
let narrow=main.clientWidth<620,zoom=1,x=0,y=0,drag,manualView=false;
let surface,savedView,saveTimer,groupsKey,initialized=false;
const preferenceKey=()=>'graph.view.v1.'+(surface||'panel')+(demo?'.demo':'.live');

function preferences() {
  const {scope,collapsed,hideClosed,hideDeleted,hidden,pins,draft,presets}=options;
  // Bound what is kept: the oldest entries go first.
  const recent=list=>[...list].slice(-1000);
  return {draft,presets,hidden:recent(hidden),pins:{wide:recent(pins.wide),narrow:recent(pins.narrow)},scope,collapsed:[...collapsed],hideClosed,hideDeleted,view:manualView?{zoom,x,y,narrow}:null};
}
function save() {
  if(!initialized) return;
  clearTimeout(saveTimer);
  const value=preferences(),key=preferenceKey();
  saveTimer=setTimeout(async ()=>{
    try {
      if(window.orca?.storage) await window.orca.storage.set(key,value);
      else localStorage.setItem(key,JSON.stringify(value));
    } catch { notify('보기 설정을 저장할 수 없습니다.'); }
  },200);
}
function readPins(saved) {
  const read=list=>new Map((Array.isArray(list)?list:[]).filter(p=>Array.isArray(p) && typeof p[0]==='string' &&
    Array.isArray(p[1]) && p[1].length===2 && p[1].every(Number.isFinite)));
  return {wide:read(saved?.wide),narrow:read(saved?.narrow)};
}
async function restore() {
  const ticket=generation;
  try {
    const key=preferenceKey();
    const state=window.orca?.storage?await window.orca.storage.get(key):JSON.parse(localStorage.getItem(key));
    if(ticket!==generation || !state) return;
    if(typeof state.scope==='string') options.scope=state.scope;
    if(Array.isArray(state.collapsed)) options.collapsed=new Set(state.collapsed.filter(id=>typeof id==='string'));
    for(const k of ['hideClosed','hideDeleted']) options[k]=state[k]===true;
    if(Array.isArray(state.hidden)) options.hidden=new Set(state.hidden.filter(id=>typeof id==='string'));
    options.pins=readPins(state.pins);
    if(Array.isArray(state.presets)) options.presets=state.presets.filter(p=>typeof p?.name==='string').slice(0,20);
    if(Array.isArray(state.draft)) options.draft=state.draft.filter(s=>[s?.src?.botId,s?.src?.sessionId,s?.dst?.botId,s?.dst?.sessionId,
      s?.subject,s?.body].every(v=>typeof v==='string')).slice(0,10);
    const v=state.view;
    if(v && [v.zoom,v.x,v.y].every(Number.isFinite) && v.zoom>=.1 && v.zoom<=2.5 && v.narrow===narrow) savedView=v;
  } catch { /* Storage may be disabled in an offline file preview. */ }
}

function example() {
  const groups=[{id:'studio',name:'스튜디오 · 개발팀'},{id:'release',name:'릴리스 · 검증팀'}];
  const names=['프로젝트 리드','클라이언트','서버','UI 디자인','테크니컬 아트','QA 리드','빌드 검증','플레이 테스트'];
  const states=['working','working','working','blocked','done','working','done','working'];
  const nodes=names.map((name,i)=>({id:String(i),botId:'demo-'+i,name,state:states[i],group:groups[i<5?0:1].id,
    provider:i%2?'claude':'codex',title:['기능 통합','전투 입력','상태 동기화','HUD 검토','머티리얼','검증 계획','패키징','회귀 테스트'][i],
    items:['사양 확인','구현','검증'].map((title,j)=>({title,number:j+1,status:j<(states[i]==='done'?3:1+i%2)?'done':'planned'}))}));
  const edges=[[0,1],[0,2],[0,3],[4,0],[5,6],[5,7]].map(([a,b],i)=>({
    src:String(a),dst:String(b),pending:+(i!==3&&i!==4),
    history:[{kind:i===2?'question':'handoff',subject:nodes[b].title,at:'',outcome:i===3||i===4?'answered':'pending'}]}));
  nodes[1].items[2].status='needs_you';
  nodes[1].items[2].links=[{kind:'pr',display:'studio/game#42'},{kind:'file',display:'input.ts'}];
  nodes[2].items[2].status='waiting';
  nodes[2].items[2].reason='검토 대기';
  edges[1].history[0].at=Date.now()-25*3600000;
  edges.push({src:'0',dst:'5',history:[{kind:'status',outcome:'posted',at:Date.now()}]});
  edges.push({src:'1',dst:'6',history:[{kind:'question',outcome:'dropped',at:Date.now()}]});
  for(const n of nodes) {
    n.updated=Date.now();
    for(const t of n.items) t.updated=n.updated;
  }
  edges.forEach((e,i)=>{e.history[0].at||=Date.now();e.history[0].id='demo:'+i;});
  return {demo:true,groups,nodes,edges,timestamp:Date.now(),warnings:[]};
}


function transform() {
  world.style.transform='translate('+x+'px,'+y+'px) scale('+zoom+')';
  $('fit').textContent=Math.round(zoom*100)+'%';
  main.style.setProperty('--cell',16*zoom+'px');
  main.style.backgroundPosition=x+'px '+y+'px';
  if(manualView) save();
}

function fit(full=false) {
  if(!data || !main.clientWidth || !main.clientHeight) return;
  manualView=false;
  if(!width || height<=0) return;
  if(narrow) {
    zoom=Math.min(1.1,(main.clientWidth-10)/width);
    x=(main.clientWidth-width*zoom)/2; y=10;
    transform(); return;
  }
  zoom=Math.max(full ? .1 : .42,Math.min(1.2,(main.clientWidth-26)/width,(main.clientHeight-78)/height));
  if(full && zoom<.42) manualView=true;
  x=Math.max(8,(main.clientWidth-width*zoom)/2);
  y=Math.max(10,(main.clientHeight-55-height*zoom)/2);
  transform();
}
function magnify(factor,cx=main.clientWidth/2,cy=main.clientHeight/2) {
  manualView=true;
  const next=Math.min(2.5,Math.max(.1,zoom*factor));
  x=cx-(cx-x)*next/zoom; y=cy-(cy-y)*next/zoom; zoom=next;
  transform();
}
main.onwheel=e=>{
  e.preventDefault();
  if(narrow&&!e.ctrlKey&&!e.metaKey){
    manualView=true;
    y=Math.min(10,Math.max(main.clientHeight-height*zoom-66,y-e.deltaY));
    transform();return;
  }
  const rect=main.getBoundingClientRect();
  magnify(Math.exp(-e.deltaY*.0014),e.clientX-rect.left,e.clientY-rect.top);
};
main.onpointerdown=e=>{
  if(e.target.closest('button,.edge') || GraphEdit.linking() || ![0,2].includes(e.button)) return;
  e.preventDefault();
  drag=[e.clientX-x,e.clientY-y]; main.setPointerCapture(e.pointerId);
};
main.onpointermove=e=>{if(drag){manualView=true;x=e.clientX-drag[0];y=e.clientY-drag[1];transform();}};
main.onlostpointercapture=()=>drag=null;
main.oncontextmenu=e=>e.preventDefault();
const menu=$('botMenu'), goBot=$('goBot');
let menuOwner, noticeTimeout, opening=false;
function closeMenu(restore=false) {
  menu.hidden=true;
  if(restore) menuOwner?.focus({preventScroll:true});
  menuOwner=null;
}

function notify(text) {
  const box=$('notice');
  box.textContent=text;
  box.hidden=false;
  clearTimeout(noticeTimeout);
  noticeTimeout=setTimeout(()=>box.hidden=true,4500);
}
async function openChat(node,exact=false) {
  if(opening || demo || !node.botId || node.deleted || node.worker) return;
  opening=true;
  try {
    const input={botId:node.botId};
    if(exact) input.sessionId=node.id;
    const result=await window.orca.plugin.request('graph.focusBot',input,{timeoutMs:25000});
    if(result.error) notify(result.error);
  } catch { notify('봇 바로가기 요청을 처리하지 못했습니다.'); }
  finally { opening=false;closeMenu(); }
}
function showMenu(event,btn,node) {
  event.preventDefault();
  menuOwner=btn;
  $('botName').textContent=node.name;
  menu.hidden=false;
  goBot.disabled=demo || !node.botId || node.deleted || node.worker || opening;
  goBot.title=demo?'데모에서는 실제 봇을 열 수 없습니다.':'';
  const rect=btn.getBoundingClientRect();
  const left=event.clientX || rect.left+16, top=event.clientY || rect.top+24;
  menu.style.left=Math.max(4,Math.min(left,innerWidth-menu.offsetWidth-5))+'px';
  menu.style.top=Math.max(4,Math.min(top,innerHeight-menu.offsetHeight-5))+'px';
  goBot.onclick=()=>{closeMenu();openChat(node);};
  GraphEdit.menu(node);
  menu.querySelector('button:enabled:not([hidden])')?.focus({preventScroll:true});
}
document.addEventListener('pointerdown',e=>{if(!menu.contains(e.target)) closeMenu();},true);
window.addEventListener('blur',()=>closeMenu());
window.addEventListener('resize',()=>closeMenu());
main.addEventListener('wheel',()=>closeMenu());
$('fit').onclick=()=>{fit(true);save();};
$('minus').onclick=()=>magnify(.8);
$('plus').onclick=()=>magnify(1.25);
let lastSize;
new ResizeObserver(()=>{
  // A kept sidebar may briefly have zero size while Orca switches tabs.
  if(!main.clientWidth || !main.clientHeight) return;
  const size=main.clientWidth+'x'+main.clientHeight;
  if(lastSize===size) return;
  lastSize=size;
  const layoutChanged=narrow!==(main.clientWidth<620);
  if(layoutChanged) {
    narrow=!narrow;
    if(data) render();
  }
  if(!manualView) fit();
}).observe(main);

function select(key) {
  if(GraphEdit.pick(key)) return;
  selected=key;
  renderer.details(key);
}
function toggle(id) {
  const folded=view.sections.find(g=>g.id===id)?.folded;
  options.scope='all';
  for(const set of [options.collapsed,options.foldedResults]) {
    if(folded) set.delete(id); else set.add(id);
  }
  applyFilters(false);
}
function readControls() {
  $('scope').value=options.scope;
  for(const id of filters) {
    if(id==='attention') $(id).setAttribute('aria-pressed',String(options[id]));
    else if($(id).type==='checkbox') $(id).checked=options[id];
    else $(id).value=options[id];
  }
}
function applyFilters(clearFolds=true) {
  if(clearFolds) options.foldedResults.clear();
  readControls();
  if(data) render(true);
  save();
}
$('scope').onchange=()=>{options.scope=$('scope').value;applyFilters();};
for(const key of filters) {
  const input=$(key);
  if(key==='attention') input.onclick=()=>{options.attention=!options.attention;applyFilters();};
  else input.oninput=()=>{options[key]=input.type==='checkbox'?input.checked:input.value;applyFilters();};
}
$('reset').onclick=()=>{
  const {collapsed,hidden,pins,draft,presets}=options;
  options={...defaults(),collapsed,hidden,pins,draft,presets};
  applyFilters();
};
$('unresolved').onclick=()=>select('unresolved');
for(const key of ['hidden','track','stale','layouts']) $(key).onclick=()=>select(key);
$('close').onclick=()=>select(null);
document.onkeydown=e=>{
  if(!menu.hidden && (e.key==='Escape'||e.key==='Tab')) {closeMenu(true);return;}
  if(document.querySelector('dialog[open]')) return;
  if(e.key==='Escape'&&GraphEdit.stop()) return;
  if(e.key==='Escape'&&data) select(null);
};
world.addEventListener('focusin',event=>{
  if(!event.target.matches(':focus-visible')) return;
  const r=event.target.getBoundingClientRect(),m=main.getBoundingClientRect();
  const dx=r.left<m.left?m.left-r.left+8:r.right>m.right?m.right-r.right-8:0;
  const dy=r.top<m.top?m.top-r.top+8:r.bottom>m.bottom-52?m.bottom-r.bottom-60:0;
  if(dx||dy) { manualView=true;x+=dx;y+=dy;transform(); }
});

const pins=()=>options.pins[narrow?'narrow':'wide'];
let layout;
// Dragging only moves cards, so it can skip projecting the data again.
function arrange() {
  layout=GraphLayout.layout(view.sections,narrow,pins());
  ({width,height}=layout);
  renderer.paint(data,view,layout);
}
function render(reset=false) {
  document.body.classList.toggle('narrow',narrow);
  const now=Date.now();
  view=project(withSteps(data,options.draft),options,now);
  arrange();
  const shown=[...view.visible.values()];
  const active=shown.filter(n=>n.state==='working').length;
  const pending=shown.reduce((s,n)=>s+n.pending,0);
  const old=shown.reduce((s,n)=>s+n.old,0);
  $('empty').hidden=shown.length>0;
  $('empty').textContent='표시할 세션이 없습니다.';
  $('summary').textContent=shown.length+' 세션 · '+active+' 처리 중 · '+view.bundles.size+' 연결 · '+pending+' 응답 대기'+(old?' · 오래된 대기 '+old:'');
  $('unresolved').hidden=!view.unresolved.length;
  $('unresolved').textContent='경로 미확인 '+view.unresolved.length+'건';
  $('hidden').hidden=!view.hidden.length;
  $('hidden').textContent='숨긴 기록 '+view.hidden.length+'건';
  GraphPanes.counts();
  GraphEdit.refresh();
  selected=reset?null:selected;
  renderer.details(selected);
  if(reset || !manualView) fit();
}
function signal() {
  $('signal').textContent=paused?'일시정지':demo?'DEMO':failed?'연결 끊김':'LIVE';
  $('signal').dataset.off=String(paused||demo||failed);
  $('pause').textContent=paused?'▶ 재개':'Ⅱ 일시정지';
  $('mode').textContent=demo?'실시간':'데모';
  document.body.classList.toggle('paused',paused||failed);
}
async function requestSnapshot(force) {
  const request=input=>window.orca.plugin.request('graph.snapshot',input,{timeoutMs:25000});
  const next=await request(revision?{revision,force}:{force});
  if(!next.parts) return next;
  const chunks=[next.chunk];
  for(let part=1;part<next.parts;part++) {
    const reply=await request({revision:next.revision,part});
    if(!reply.chunk) throw Error();
    chunks.push(reply.chunk);
  }
  return {...JSON.parse(chunks.join('')),timestamp:next.timestamp,revision:next.revision};
}
async function update(force=false) {
  if(busy || (!force&&(paused||document.hidden))) return;
  const ticket=generation;
  busy=true; $('refresh').disabled=true;
  try {
    // Retry the surface handshake as well as the initial snapshot.
    if(!initialized) {
      if(!surface && !demo) {
        const reply=await window.orca.plugin.request('graph.surface',{});
        if(ticket!==generation) return;
        if(reply.surface==='editor') await window.orca.document.session();
        if(ticket!==generation) return;
        surface=reply.surface;
      }
      await restore();
      if(ticket!==generation) return;
      initialized=true;
    }
    const next=demo?(data || example()):await requestSnapshot(force && !!data);
    if(ticket!==generation) return;
    if(next.error || next.unchanged && (!data || next.revision!==revision)) throw Error();
    const initial=!data;
    if(!next.unchanged) {
      data=next;
      const groups=groupsFor(data);
      const key=JSON.stringify(groups);
      if(groupsKey!==key) {
        $('scope').replaceChildren(new Option('전체 그룹','all'),...groups.map(g=>new Option(g.name,g.id)));
        groupsKey=key;
      }
      if(!groups.some(g=>g.id===options.scope)) options.scope='all';
      readControls();
    }
    $('warning').textContent=data.warnings.join(' · ');
    $('warning').hidden=!data.warnings.length;
    document.querySelector('time').textContent='갱신 '+new Date(next.timestamp).toLocaleTimeString('ko-KR');
    // The clock can cross midnight or a pending request's 24 h threshold
    // without any database change. Keyed rendering retains focus and motion.
    render(initial);
    if(initial && savedView) {
      ({zoom,x,y}=savedView);manualView=true;savedView=null;transform();
    }
    revision=next.revision;
    failed=false;
    signal();
  } catch(error) {
    if(ticket!==generation) return;
    revision=undefined;
    failed=true;
    $('warning').hidden=false;
    // Only Orca's own error code: a message could quote conversation text.
    const code=/^[a-z_]{1,40}$/.test(error?.code)?' ('+error.code+')':'';
    $('warning').textContent='그래프를 갱신하지 못했습니다. Orca 연결을 확인하세요.'+code+(data?' 마지막 조회 결과를 표시합니다.':'');
    if(!data) $('empty').textContent='새로고침 또는 데모를 선택하세요.';
    signal();
  } finally {
    if(ticket===generation){busy=false;$('refresh').disabled=false;}
  }
}
$('pause').onclick=()=>{
  paused=!paused;
  if(paused){generation++;busy=false;$('refresh').disabled=false;}
  signal(); if(!paused) update();
};
$('refresh').onclick=()=>update(true);
$('mode').onclick=()=>{
  generation++;busy=false;paused=false;demo=!demo;options=defaults();data=view=null;selected=null;
  initialized=manualView=failed=false;revision=groupsKey=savedView=undefined;
  renderer.clear();closeMenu();GraphEdit.reset();GraphPanes.clear();
  for(const key of ['hidden','track','stale']) $(key).hidden=true;
  $('scope').replaceChildren();$('summary').textContent='';$('empty').hidden=false;
  $('unresolved').hidden=$('warning').hidden=true;
  $('empty').textContent='세션을 불러오는 중…';
  document.querySelector('time').textContent='';$('signal').textContent='연결 중';
  update(true);
};
$('mode').disabled=!window.orca?.plugin;
document.onvisibilitychange=()=>{if(!document.hidden)update();};
setInterval(()=>update(),8000);
