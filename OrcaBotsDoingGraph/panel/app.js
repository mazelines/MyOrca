"use strict";
const $ = id => document.getElementById(id);
const main = document.querySelector('main'), aside = document.querySelector('aside');
const svg = $('links'), cards = $('cards'), world = $('world');
const colors = {working:'var(--run)',waiting:'var(--wait)',blocked:'var(--error)',done:'var(--done)',stopped:'var(--error)',unknown:'var(--muted)'};
const labels = {working:'처리 중',waiting:'입력 대기',blocked:'차단됨',done:'턴 완료',stopped:'턴 중단',unknown:'상태 미확인',
  pending:'응답 대기',answered:'응답 완료',unanswered:'미응답 종료',question:'질문',handoff:'위임',planned:'예정',canceled:'취소',in_progress:'진행 중'};
const label = key => labels[key] || key;
const date = t => t ? new Date(t).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}) : '시간 미확인';
const el = (parent,tag,text,cls) => {
  const node = document.createElement(tag);
  if (cls) node.className=cls;
  if (text != null) node.textContent=text;
  parent.append(node);
  return node;
};
function shape(parent,tag,attrs) {
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
  parent.append(node);
  return node;
}

function example() {
  const groups=[{id:'studio',name:'스튜디오 · 개발팀'},{id:'release',name:'릴리스 · 검증팀'}];
  const names=['프로젝트 리드','클라이언트','서버','UI 디자인','테크니컬 아트','QA 리드','빌드 검증','플레이 테스트'];
  const states=['working','working','working','waiting','done','working','done','working'];
  const nodes=names.map((name,i)=>({id:String(i),name,state:states[i],group:groups[i<5?0:1].id,
    provider:i%2?'claude':'codex',title:['기능 통합','전투 입력','상태 동기화','HUD 검토','머티리얼','검증 계획','패키징','회귀 테스트'][i],
    items:['사양 확인','구현','검증'].map((title,j)=>({title,number:j+1,status:j<(states[i]==='done'?3:1+i%2)?'done':'planned'}))}));
  const edges=[[0,1],[0,2],[0,3],[4,0],[5,6],[5,7]].map(([a,b],i)=>({
    src:String(a),dst:String(b),pending:+(i!==3&&i!==4),
    history:[{kind:i===2?'question':'handoff',subject:nodes[b].title,at:'',outcome:i===3||i===4?'answered':'pending'}]}));
  return {groups,nodes,edges,timestamp:Date.now(),warnings:[]};
}

let data, index, groups, selected, paused=false, demo=!window.orca?.plugin, busy=false;
let scope='all', collapsed=new Set(['home','other']), previous='', width,height;
let narrow=main.clientWidth<620;
let zoom=1, x=0, y=0, drag;
const groupOf = n=>n.group || (n.home?'home':'other');
const keyOf = e=>e.src+'>'+e.dst;
function mode(e) {
  if(e.pending) return index.get(e.dst).state==='working'?'working':'waiting';
  return ({answered:'done',unanswered:'stopped'})[e.history[0].outcome] || 'unknown';
}
function transform() {
  world.style.transform='translate('+x+'px,'+y+'px) scale('+zoom+')';
  $('fit').textContent=Math.round(zoom*100)+'%';
  main.style.setProperty('--cell',16*zoom+'px');
  main.style.backgroundPosition=x+'px '+y+'px';
}
let manualView=false;
function fit() {
  if(!data || !width || height<=0) return;
  manualView=false;
  if(narrow) {
    zoom=Math.min(1.1,(main.clientWidth-10)/width);
    x=(main.clientWidth-width*zoom)/2; y=10;
    transform(); return;
  }
  zoom=Math.max(.16,Math.min(1.2,(main.clientWidth-26)/width,(main.clientHeight-78)/height));
  x=(main.clientWidth-width*zoom)/2;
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
  if(e.target.closest('button,.edge') || ![0,2].includes(e.button)) return;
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
function showMenu(event,btn,node) {
  event.preventDefault();
  menuOwner=btn;
  $('botName').textContent=node.name;
  menu.hidden=false;
  goBot.disabled=demo || !node.botId || opening;
  goBot.title=demo?'데모에서는 실제 봇을 열 수 없습니다.':'';
  const rect=btn.getBoundingClientRect();
  const left=event.clientX || rect.left+16, top=event.clientY || rect.top+24;
  menu.style.left=Math.max(4,Math.min(left,innerWidth-menu.offsetWidth-5))+'px';
  menu.style.top=Math.max(4,Math.min(top,innerHeight-menu.offsetHeight-5))+'px';
  goBot.onclick=async ()=>{
    closeMenu();
    opening=true;
    const notify=text=>{
      const box=$('notice');
      box.textContent=text;
      box.hidden=false;
      clearTimeout(noticeTimeout);
      noticeTimeout=setTimeout(()=>box.hidden=true,4500);
    };
    try {
      const result=await window.orca.plugin.request('graph.focusBot',{botId:node.botId},{timeoutMs:25000});
      if(result.error) notify(result.error);
    } catch { notify('봇 바로가기 요청을 처리하지 못했습니다.'); }
    finally { opening=false;closeMenu(); }
  };
  if(!goBot.disabled) goBot.focus({preventScroll:true});
}
document.addEventListener('pointerdown',e=>{if(!menu.contains(e.target)) closeMenu();},true);
window.addEventListener('blur',()=>closeMenu());
window.addEventListener('resize',()=>closeMenu());
main.addEventListener('wheel',()=>closeMenu());
$('fit').onclick=fit;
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
  if(layoutChanged || !manualView) fit();
}).observe(main);

const pictures=new Map();
function portrait(parent,n) {
  const initials=n.name.split(/\s+/).slice(-2).map(w=>Array.from(w)[0]).join('');
  const frame=el(parent,'span',initials,'portrait');
  const version=data.avatars?.[n.botId];
  if(!version) return;
  const key=n.botId+'@'+version;
  if(!pictures.has(key)) {
    const result=window.orca.plugin.request('graph.avatar',{botId:n.botId,version})
      .then(({url})=>url).catch(()=>null);
    pictures.set(key,result);
  }
  pictures.get(key).then(url=>{
    if(!url){ pictures.delete(key);return; }
    if(!frame.isConnected) return;
    const img=new Image();
    img.alt=''; img.draggable=false;
    img.onload=()=>frame.replaceChildren(img);
    img.src=url;
  });
}

function card(n,pos,groupIndex) {
  const btn=el(cards,'button',null,'card');
  btn.dataset.key=n.id;
  btn.style.left=pos.x+'px'; btn.style.top=pos.y+'px';
  btn.style.setProperty('--tone',colors[n.state]||colors.unknown);
  btn.title=n.name+' · '+n.title;
  btn.dataset.group=groupIndex;
  btn.dataset.state=n.state;
  const head=el(btn,'span',null,'top');
  portrait(head,n);
  const title=el(head,'span',null,'identity');
  el(title,'span',n.name,'name');
  if(n.group) title.classList.add('grouped');
  else el(title,'small',n.title);
  const state=el(btn,'span','●  '+label(n.state),'status');
  if(n.provider) el(state,'em',n.provider);
  const tasks=n.items.filter(t=>t.status!=='canceled');
  const done=tasks.filter(t=>t.status==='done').length;
  const pending=data.edges.filter(e=>e.dst===n.id).reduce((sum,e)=>sum+e.pending,0);
  const foot=el(btn,'span',tasks.length?'작업 '+done+'/'+tasks.length:'등록 작업 없음','bottom');
  if(tasks.length) Object.assign(el(foot,'progress'),{max:tasks.length,value:done});
  if(pending) el(state,'em','응답 대기 '+pending,'pending');
  btn.onclick=()=>select(n.id);
  btn.setAttribute('aria-haspopup','menu');
  btn.oncontextmenu=e=>showMenu(e,btn,n);
}
function wire(e,a,b,reverse) {
  const right=b.x>a.x, same=b.x===a.x;
  const side=same?(a.x<350?-1:1):(right?1:-1);
  const offset=reverse?(e.src<e.dst?-14:14):0;
  const start=a.x+(side>0?244:0), end=b.x+((same?side>0:side<0)?244:0);
  const ay=a.y+69, by=b.y+69;
  const d=same?Math.min(65,16+Math.abs(by-ay)/14):Math.abs(end-start)*.48;
  const bend=same?d+offset:d;
  const lift=same?0:offset;
  const path='M '+start+' '+ay+' C '+(start+side*bend)+' '+(ay+lift)+' '+(end+(same?side:-side)*bend)+' '+(by+lift)+' '+end+' '+by;
  const status=mode(e), color=colors[status];
  const g=shape(svg,'g',{class:'edge','data-key':keyOf(e),tabindex:0,role:'button'});
  const info=index.get(e.src).name+' → '+index.get(e.dst).name+' · '+e.history.length+'건';
  shape(g,'title',{}).textContent=info;
  g.setAttribute('aria-label',info);
  shape(g,'path',{d:path,fill:'none',stroke:'transparent','stroke-width':16});
  const line=shape(g,'path',{d:path,fill:'none',stroke:color,'stroke-width':status==='working'?4:2.5,
    opacity:status==='done'?.82:1,class:'wire','stroke-dasharray':status==='waiting'?'6 5':'none'});
  const len=line.getTotalLength();
  const arrow=()=>shape(g,'path',{d:'M-7 -6 L1 0 -7 6 6 0Z',fill:color});
  const p=line.getPointAtLength(len*.62),q=line.getPointAtLength(len*.62+1);
  arrow().setAttribute('transform','translate('+p.x+' '+p.y+') rotate('+Math.atan2(q.y-p.y,q.x-p.x)*180/Math.PI+')');
  if(status==='working'&&!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    for(const begin of ['0s','-0.9s']) shape(arrow(),'animateMotion',{path,dur:'1.8s',begin,repeatCount:'indefinite',rotate:'auto'});
  }
  g.onclick=()=>select(keyOf(e));
  g.onkeydown=ev=>{if(ev.key==='Enter')g.onclick();};
}

function render(reset=false) {
  cards.replaceChildren(); svg.replaceChildren();
  const positions=new Map(), counts=new Map();
  const pairs=new Set(data.edges.map(keyOf));
  for(const e of data.edges) for(const id of [e.src,e.dst]) counts.set(id,(counts.get(id)||0)+1);
  width=narrow?350:1040; height=0;
  let total=0,active=0;
  for(const group of groups) {
    if(scope!=='all'&&group.id!==scope) continue;
    const nodes=data.nodes.filter(n=>groupOf(n)===group.id);
    if(!nodes.length) continue;
    const running=nodes.filter(n=>n.state==='working').length;
    total+=nodes.length;active+=running;
    const folded=scope==='all'&&collapsed.has(group.id);
    const rows=narrow?nodes.length:Math.max(1,Math.ceil((nodes.length-1)/2));
    const size=folded?(narrow?68:48):rows*152+53;
    const frame=el(cards,'div',null,'group');
    const groupIndex=groups.indexOf(group)%4;
    frame.dataset.group=groupIndex;
    frame.style.width=width+"px"; frame.style.top=height+'px'; frame.style.height=size+'px';
    const toggle=el(frame,'button',(folded?'▸  ':'▾  ')+group.name);
    const items=nodes.flatMap(n=>n.items).filter(t=>t.status!=='canceled');
    const progress=items.length?'  ·  작업 '+items.filter(t=>t.status==='done').length+'/'+items.length:'';
    el(toggle,'small',nodes.length+' 세션  ·  '+running+' 처리 중'+progress);
    toggle.setAttribute('aria-expanded',String(!folded));
    toggle.onclick=()=>{
      if(scope!=='all'){scope='all';$('scope').value=scope;}
      if(folded) collapsed.delete(group.id); else collapsed.add(group.id);
      render(true);
    };
    if(!folded) {
      nodes.sort((a,b)=>(counts.get(b.id)||0)-(counts.get(a.id)||0)||a.name.localeCompare(b.name));
      nodes.forEach((n,i)=>{
        const pos=narrow?{x:54,y:height+58+i*152}:{x:i===0?398:i%2?54:742,y:height+58+(i===0?(rows-1)/2:Math.floor((i-1)/2))*152};
        positions.set(n.id,pos); card(n,pos,groupIndex);
      });
    }
    height+=size+18;
  }
  height-=18;
  const edges=data.edges.filter(e=>positions.has(e.src)&&positions.has(e.dst));
  edges.sort((a,b)=>a.pending-b.pending);
  for(const e of edges) wire(e,positions.get(e.src),positions.get(e.dst),pairs.has(e.dst+'>'+e.src));
  $('empty').hidden=total>0;
  $('empty').textContent='표시할 봇 세션이 없습니다.';
  $('summary').textContent=total+' 세션  ·  '+active+' 처리 중  ·  '+edges.length+' 연결  ·  '+edges.reduce((n,e)=>n+e.pending,0)+' 응답 대기';
  if(reset) select(null); else select(selected);
  if(reset) fit();
}


function select(key) {
  selected=key;
  for(const node of world.querySelectorAll('[data-key]')) node.classList.toggle('selected',node.dataset.key===key);
  const article=document.querySelector('article');
  article.replaceChildren();
  const node=index.get(key), edge=data.edges.find(e=>keyOf(e)===key);
  aside.hidden=!node&&!edge;
  if(node) {
    portrait(article,node);
    el(article,'h2',node.name);
    el(article,'small',node.title+' · '+label(node.state));
    el(article,'small',node.id);
    if(node.updated) el(article,'small','최근 활동 '+date(node.updated));
    el(article,'h3','작업 '+node.items.length);
    for(const item of node.items) {
      const p=el(article,'p','#'+item.number+' '+item.title);
      el(p,'small',item.status==='done'?'완료':label(item.status));
    }
    el(article,'h3','세션 간 요청');
    for(const e of data.edges.filter(e=>e.src===key||e.dst===key)) {
      const sent=e.src===key;
      const btn=el(article,'button',(sent?'→ ':'← ')+index.get(sent?e.dst:e.src).name);
      el(btn,'small',e.history.length+'건 · 응답 대기 '+e.pending);
      btn.onclick=()=>select(keyOf(e));
    }
  } else if(edge) {
    for(const id of [edge.src,edge.dst]) {
      el(article,'button',(id===edge.src?'보낸 세션 · ':'받은 세션 · ')+index.get(id).name).onclick=()=>select(id);
    }
    el(article,'h3','요청 이력 '+edge.history.length+'건');
    for(const r of edge.history) {
      const p=el(article,'p',r.subject||label(r.kind));
      el(p,'small',label(r.kind)+' · '+label(r.outcome)+(r.at?' · '+date(r.at.replace(' ','T')+'Z'):''));
    }
  }
}
$('close').onclick=()=>select(null);
document.onkeydown=e=>{
  if(!menu.hidden && (e.key==='Escape'||e.key==='Tab')) {
    closeMenu(true);
    return;
  }
  if(e.key==='Escape'&&data)select(null);
};
$('scope').onchange=()=>{if(!data)return;scope=$('scope').value;render(true);};
function signal(failed=false) {
  $('signal').textContent=paused?'일시정지':demo?'DEMO':failed?'연결 끊김':'LIVE';
  $('signal').dataset.off=String(paused||demo||failed);
  $('pause').textContent=paused?'▶ 재개':'Ⅱ 일시정지';
  $('mode').textContent=demo?'실시간':'데모';
  if(paused||failed) svg.pauseAnimations(); else svg.unpauseAnimations();
}
let generation=0;
async function update(force=false) {
  if(busy || (!force&&(paused||document.hidden))) return;
  const ticket=generation;
  busy=true; $('refresh').disabled=true;
  try {
    const next=demo?example():await window.orca.plugin.request('graph.snapshot',{}, {timeoutMs:25000});
    if(ticket!==generation) return;
    if(next.error) throw Error(next.error);
    const signature=JSON.stringify([next.nodes,next.groups,next.edges,next.avatars]);
    $('warning').textContent=next.warnings.join(' · ');
    $('warning').hidden=!next.warnings.length;
    document.querySelector('time').textContent='갱신 '+new Date(next.timestamp).toLocaleTimeString('ko-KR');
    if(previous!==signature) {
      const initial=!previous;
      previous=signature; data=next;
      const current=new Set(Object.entries(data.avatars||{}).map(([id,v])=>id+'@'+v));
      for(const key of pictures.keys()) if(!current.has(key)) pictures.delete(key);
      index=new Map(data.nodes.map(n=>[n.id,n]));
      groups=[...data.groups,{id:'home',name:'홈 채팅'},{id:'other',name:'기타 세션'}]
        .filter(g=>data.nodes.some(n=>groupOf(n)===g.id));
      $('scope').replaceChildren(new Option('전체 그룹', 'all'),...groups.map(g=>new Option(g.name,g.id)));
      if(!groups.some(g=>g.id===scope)) scope='all';
      $('scope').value=scope;
      render(initial);
    }
    signal();
  } catch(err) {
    if(ticket!==generation) return;
    previous='';
    $('warning').hidden=false;
    $('warning').textContent=err.message;
    $('empty').textContent='새로고침 또는 데모를 선택하세요.';
    signal(true);
  } finally {
    if(ticket===generation){busy=false;$('refresh').disabled=false;}
  }
}
$('pause').onclick=()=>{
  paused=!paused;
  if(paused){generation++;busy=false;$('refresh').disabled=false;}
  signal(); if(!paused) update(true);
};
$('refresh').onclick=()=>update(true);
$('mode').onclick=()=>{
  generation++;busy=false;paused=false;demo=!demo;previous='';scope='all';data=null;selected=null;
  cards.replaceChildren();svg.replaceChildren();aside.hidden=true;
  $('scope').replaceChildren();$('summary').textContent='';$('empty').hidden=false;
  $('empty').textContent='세션을 불러오는 중…';
  document.querySelector('time').textContent='';$('signal').textContent='연결 중';
  update(true);
};
$('mode').disabled=!window.orca?.plugin;
async function start() {
  if(window.orca?.plugin) {
    // Both surfaces expose the document API, but only editor tabs receive a file.
    const {surface}=await window.orca.plugin.request('graph.surface',{});
    if(surface==='editor') await window.orca.document.session();
  }
  document.onvisibilitychange=()=>{if(!document.hidden)update();};
  setInterval(()=>{if(!demo)update();},8000);
  await update(true);
}
start().catch(err=>{
  $('warning').hidden=false;
  $('warning').textContent=err.message;
  $('empty').textContent='그래프를 열 수 없습니다.';
  signal(true);
});
