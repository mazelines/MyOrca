"use strict";
const GraphRender=(()=>{
  const {label,time,stale,keyOf,canDelegate,isLocal}=GraphModel;
  const colors={working:'var(--run)',pending:'var(--wait)',waiting:'var(--wait)',blocked:'var(--error)',
    done:'var(--done)',stopped:'var(--error)',stale:'var(--old)',requested:'var(--accent)',missed:'var(--error)',unknown:'var(--muted)'};
  const date=t=>Number.isFinite(time(t))?new Date(time(t)).toLocaleString('ko-KR',
    {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'시간 미확인';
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


  function groupColor(el,hue) {
    el.style.setProperty('--group','hsl('+hue+' 55% 35%)');
    el.style.setProperty('--light','hsl('+hue+' 81% 74%)');
  }
  function progress(items) {
    const active=items.filter(t=>t.status!=='canceled');
    return {done:active.filter(t=>t.status==='done').length,total:active.length};
  }
  function taskStatus(t) {
    return {done:'완료',working:'진행 중',waiting:'대기 중'}[t.status]||label(t.status);
  }
  const disposition=n=>n.closed?' · 종료됨':n.deleted?' · 삭제 추정':n.worker?' · '+label(n.dispatch):'';
  const attention=n=>n.needs?'확인 필요 '+n.needs:n.old?'오래된 대기 '+n.old:n.pending?'응답 대기 '+n.pending:'';

  function create({cards,svg,aside,article,select,toggle,menu,open,conceal,reveal,cancel,nudge,stopWorker,pane}) {
    const frames=new Map(),buttons=new Map(),wires=new Map(),pictures=new Map();
    let graph,data,detailKey;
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
    function group({section:g,width,height,y}) {
      const {done,total}=progress(g.nodes.flatMap(n=>n.items));
      const running=g.nodes.filter(n=>n.state==='working').length;
      const pending=g.nodes.reduce((sum,n)=>sum+n.pending,0);
      const summary=g.nodes.length+' 세션 · '+running+' 처리 중'+(total?' · 작업 '+done+'/'+total:'')+(pending?' · 대기 '+pending:'');
      const signature=JSON.stringify([g.name,g.hue,g.folded,summary,width,height,y]);
      let entry=frames.get(g.id);
      if(entry?.signature===signature) return;
      if(!entry) {
        const node=el(cards,'div',null,'group');
        const button=el(node,'button');
        button.onclick=()=>toggle(g.id);
        entry={node,button};
        frames.set(g.id,entry);
      }
      const {node,button}=entry;
      entry.signature=signature;
      groupColor(node,g.hue);
      Object.assign(node.style,{width:width+'px',height:height+'px',top:y+'px'});
      node.classList.toggle('folded',g.folded);
      button.setAttribute('aria-expanded',String(!g.folded));
      button.replaceChildren();
      el(button,'span',(g.folded?'▸  ':'▾  ')+g.name);
      el(button,'small',summary);
      button.title=g.name+' · '+summary;
    }
    function card(n,pos,hue) {
      const {done,total}=progress(n.items);
      const note=attention(n);
      const signature=JSON.stringify([n.name,n.title,n.group,n.provider,n.state,n.botId,data.avatars?.[n.botId],
        disposition(n),done,total,note,n.needs,n.old,canDelegate(n)]);
      let entry=buttons.get(n.id);
      if(!entry) {
        const node=el(cards,'button',null,'card');
        node.dataset.key=n.id;
        node.onclick=()=>select(n.id);
        node.oncontextmenu=e=>menu(e,node,graph.index.get(n.id));
        node.setAttribute('aria-haspopup','menu');
        entry={node}; buttons.set(n.id,entry);
      }
      const btn=entry.node;
      if(entry.hue!==hue) {entry.hue=hue;groupColor(btn,hue);}
      if(entry.x!==pos.x || entry.y!==pos.y) {
        entry.x=pos.x;entry.y=pos.y;
        Object.assign(btn.style,{left:pos.x+'px',top:pos.y+'px'});
      }
      if(entry.signature===signature) return;
      entry.signature=signature;
      btn.style.setProperty('--tone',colors[n.state]||colors.unknown);
      btn.title=n.name+' · '+n.title+disposition(n);
      btn.dataset.state=n.state;
      btn.classList.toggle('attention',!!n.needs || !!n.old || n.state==='blocked');
      btn.replaceChildren();
      const head=el(btn,'span',null,'top');
      portrait(head,n);
      const title=el(head,'span',null,'identity');
      el(title,'span',n.name,'name');
      if(n.group && !disposition(n)) title.classList.add('grouped');
      else el(title,'small',n.worker?'워커'+disposition(n):disposition(n).slice(3)||n.title);
      const state=el(btn,'span',label(n.state),'status');
      if(note) el(state,'em',note,n.old||n.needs?'alert':'pending');
      else if(n.provider) el(state,'em',n.provider);
      const foot=el(btn,'span',total?'작업 '+done+'/'+total:'등록 작업 없음','bottom');
      if(total) Object.assign(el(foot,'progress'),{max:total,value:done});
      if(canDelegate(n)) for(const side of ['left','right'])
        el(btn,'span',null,'port '+side).title='다른 봇으로 끌어 위임하기';
    }
    const name=id=>graph.index.get(id)?.name || graph.sections.find(s=>s.key===id)?.name || '미확인';
    function wire(e,layout) {
      const {positions,width}=layout;
      const reverse=graph.bundles.has(keyOf({src:e.dst,dst:e.src}));
      const path=GraphLayout.route(positions.get(e.src),positions.get(e.dst),width,reverse,e.src<e.dst,e.key);
      const merged=e.members.length>1 || !graph.index.has(e.src) || !graph.index.has(e.dst);
      const info=name(e.src)+' → '+name(e.dst)+' · '+e.history.length+'건 · 응답 대기 '+e.pending+' · 오래된 대기 '+e.old;
      const signature=JSON.stringify([info,path,e.mode,merged]);
      let entry=wires.get(e.key);
      if(entry?.signature===signature) return;
      if(!entry) {
        const node=shape(svg,'g',{class:'edge','data-key':e.key,tabindex:0,role:'button'});
        node.onclick=()=>select(e.key);
        node.onkeydown=ev=>{
          if(['Enter',' ','Spacebar'].includes(ev.key)) {ev.preventDefault();node.onclick();}
        };
        entry={node};wires.set(e.key,entry);
      }
      const g=entry.node, color=colors[e.mode];
      entry.signature=signature;
      g.replaceChildren();
      g.setAttribute('aria-label',info);
      g.dataset.mode=e.mode;
      shape(g,'title',{}).textContent=info;
      shape(g,'path',{d:path,fill:'none',stroke:'transparent','stroke-width':15});
      const line=shape(g,'path',{d:path,fill:'none',stroke:color,'stroke-width':merged?3.5:2.5,
        opacity:e.mode==='done'?.77:1,class:'wire','stroke-linejoin':'round',
        'stroke-dasharray':e.pending?'6 5':['requested','missed'].includes(e.mode)?'2 5':'none'});
      const len=line.getTotalLength();
      const p=line.getPointAtLength(len*.62),q=line.getPointAtLength(len*.62+1);
      shape(g,'path',{d:'M-8 -7 L0 0 -8 7 7 0Z',fill:color,
        transform:'translate('+p.x+' '+p.y+') rotate('+Math.atan2(q.y-p.y,q.x-p.x)*180/Math.PI+')'});
      if(merged) {
        const at=line.getPointAtLength(positions.get(e.src).folded?len-28:28);
        shape(g,'rect',{x:at.x-16,y:at.y-10,width:32,height:20,rx:8,fill:'var(--panel)',stroke:color});
        shape(g,'text',{x:at.x,y:at.y+4,'text-anchor':'middle',fill:'var(--ink)','font-size':12}).textContent=e.history.length;
      }
    }
    function prune(map,keys) {
      for(const [id,entry] of map) if(!keys.has(id)){entry.node.remove();map.delete(id);}
    }
    function paint(next,view,layout) {
      graph=view; data=next;
      const current=new Set(Object.entries(data.avatars||{}).map(([id,v])=>id+'@'+v));
      for(const key of pictures.keys()) if(!current.has(key)) pictures.delete(key);
      prune(frames,new Set(view.sections.map(g=>g.id)));
      prune(buttons,layout.positions);
      prune(wires,view.bundles);
      for(const frame of layout.frames) {
        group(frame);
        const g=frame.section;
        if(!g.folded) for(const n of g.nodes) card(n,layout.positions.get(n.id),g.hue);
      }
      for(const e of view.bundles.values()) wire(e,layout);
    }

    function eventRow(r,unresolved=false,hidden=false) {
      const old=stale(r,graph.now);
      const p=el(article,'p',r.subject || label(r.kind));
      if(unresolved) el(p,'small',(r.sender||name(r.src))+' → '+(r.recipient||name(r.dst)));
      el(p,'small',label(r.kind)+' · '+label(old?'stale':r.outcome)+' · '+date(r.at),old?'alert':'');
      if(r.missingMessage) el(p,'small','원본 메시지 없음');
      if(r.ended) el(p,'small','종료 '+date(r.ended));
      const note={requested:'보내는 봇이 지시를 받았습니다. 실제 위임이 기록되면 바뀝니다.',
        uncertain:'보내는 채팅에 도착했는지 확인하고 있습니다.',absent:'보내는 채팅에서 지시를 찾지 못했습니다. 지시 추적에서 다시 보낼 수 있습니다.',
        missed:'보내는 봇의 턴이 끝났지만 위임 기록이 없습니다. 지시 추적에서 다시 보낼 수 있습니다.'}[r.outcome];
      if(note) el(p,'small',note);
      if(r.nudged) el(p,'small','재촉함');
      if(!r.id || isLocal(r)) return;
      const row=el(p,'span',null,'row');
      if(hidden) {
        el(row,'button','다시 표시').onclick=()=>reveal([r.id]);
        return;
      }
      const off=!window.orca?.plugin || data.demo;
      if(r.kind==='dispatch') {
        if(['pending','dispatched'].includes(r.outcome)) {
          const stop=el(row,'button','워커 중지');
          stop.disabled=off;stop.onclick=()=>stopWorker(r);
        }
      } else if(r.outcome==='pending') {
        if(r.silent) el(p,'small','취소를 요청했지만 아직 회신이 없습니다.','alert');
        const poke=el(row,'button','재촉');
        poke.disabled=off || !!r.canceling || !!r.nudged;poke.onclick=()=>nudge(r);
        const stop=el(row,'button',r.silent?'취소 다시 요청':r.canceling?'취소 요청됨':'위임 취소 요청');
        stop.disabled=off || r.canceling && !r.silent;
        stop.onclick=()=>cancel(r);
      }
      el(row,'button','그래프에서 숨기기').onclick=()=>conceal([r.id]);
    }
    function details(key) {
      for(const map of [buttons,wires]) for(const [id,{node}] of map)
        if(node.classList.contains('selected')!==(id===key)) node.classList.toggle('selected',id===key);
      const list=pane(key);
      if(list) {
        const signature='pane'+key+list.signature;
        if(detailKey===signature) return;
        detailKey=signature;
        article.replaceChildren();
        aside.hidden=false;
        list.draw(article);
        return;
      }
      const node=graph?.index.get(key);
      const edge=graph?.bundles.get(key)||graph?.edges.find(e=>keyOf(e)===key);
      const unresolved=key==='unresolved' && graph?.unresolved.length?graph.unresolved:null;
      const hidden=key==='hidden' && graph?.hidden.length?graph.hidden:null;
      const signature=JSON.stringify([hidden,key,node,data?.avatars?.[node?.botId],edge,unresolved,
        unresolved?.map(r=>stale(r,graph.now)),edge?.members?.map(e=>[name(e.src),name(e.dst)]),
        edge&&[name(edge.src),name(edge.dst)],node?.related.map(e=>[name(e.src),name(e.dst)])]);
      if(detailKey===signature) return;
      detailKey=signature;
      article.replaceChildren();
      aside.hidden=!node&&!edge&&!unresolved&&!hidden;
      if(node) {
        portrait(article,node);
        el(article,'h2',node.name);
        el(article,'small',node.title+' · '+label(node.state)+disposition(node));
        el(article,'small',node.id);
        if(node.updated) el(article,'small','최근 활동 '+date(node.updated));
        const jump=el(article,'button',node.closed?'이 세션 다시 열기 ↗':'이 세션 열기 ↗','jump');
        jump.disabled=!node.botId || node.deleted || node.worker || !window.orca?.plugin || data.demo;
        jump.onclick=()=>open(node,true);
        if(jump.disabled) el(article,'small',node.worker?'워커는 봇 채팅 바로가기를 지원하지 않습니다.':'현재 열 수 없는 세션입니다.');
        el(article,'h3','작업 '+node.items.length);
        for(const item of node.items) {
          const p=el(article,'p','#'+item.number+' '+item.title);
          el(p,'small',taskStatus(item)+(item.reason?' · '+item.reason:''),item.status==='needs_you'?'alert':'');
          for(const link of item.links||[]) el(p,'small',(link.kind==='pr'?'PR · ':'파일 · ')+link.display,'reference');
        }
        el(article,'h3','세션 간 요청과 배정');
        for(const e of node.related) {
          const sent=e.src===key;
          const btn=el(article,'button',(sent?'→ ':'← ')+name(sent?e.dst:e.src));
          el(btn,'small',e.history.length+'건 · 응답 대기 '+e.pending+(e.old?' · 오래된 대기 '+e.old:''),e.old?'alert':'');
          btn.onclick=()=>select(keyOf(e));
        }
      } else if(edge) {
        if(!graph.index.has(edge.src) || !graph.index.has(edge.dst)) {
          el(article,'h2',name(edge.src)+' → '+name(edge.dst));
          el(article,'h3',edge.members.length+' 연결 · '+edge.history.length+'건');
          for(const e of edge.members) {
            const btn=el(article,'button',name(e.src)+' → '+name(e.dst));
            el(btn,'small',e.history.length+'건 · 응답 대기 '+e.pending);
            btn.onclick=()=>select(keyOf(e));
          }
        } else {
          for(const id of [edge.src,edge.dst])
            el(article,'button',(id===edge.src?'보낸 세션 · ':'받은 세션 · ')+name(id)).onclick=()=>select(id);
          el(article,'h3','요청과 배정 이력 '+edge.history.length+'건');
          for(const r of edge.history) eventRow(r);
          const ids=edge.history.filter(r=>r.id && !isLocal(r)).map(r=>r.id);
          if(ids.length>1) el(article,'button','이 연결의 기록 모두 숨기기 '+ids.length+'건','jump').onclick=()=>conceal(ids);
        }
      } else if(unresolved) {
        el(article,'h2','경로 미확인 '+unresolved.length+'건');
        el(article,'small','한쪽 또는 양쪽 세션을 확인할 수 없어 선으로 표시하지 않습니다.');
        for(const r of unresolved) eventRow(r,true);
      } else if(hidden) {
        el(article,'h2','숨긴 기록 '+hidden.length+'건');
        el(article,'small','이 그래프에서만 숨겼습니다. Orca의 요청은 그대로입니다.');
        el(article,'button','모두 다시 표시','jump').onclick=()=>reveal(hidden.map(r=>r.id));
        for(const r of hidden) eventRow(r,true,true);
      }
    }
    function clear() {
      for(const map of [buttons,wires,frames,pictures]) map.clear();
      svg.replaceChildren();cards.replaceChildren();article.replaceChildren();
      aside.hidden=true;
      graph=data=detailKey=null;
    }
    return {paint,details,clear};
  }
  return {create};
})();
