"use strict";
// Lists shown beside the graph: instructions and flows, old requests, layouts.
const GraphPanes=(()=>{
  const {label,time}=GraphModel;
  const chosen=new Set();
  let busy=false;
  const el=(parent,tag,text,cls)=>{
    const node=document.createElement(tag);
    if(cls) node.className=cls;
    if(text!=null) node.textContent=text;
    parent.append(node);
    return node;
  };
  const button=(parent,text,run,off)=>{
    const node=el(parent,'button',text);
    node.disabled=!!off;node.onclick=run;
    return node;
  };
  const name=id=>view?.index.get(id)?.name || '미확인 세션';
  const live=()=>!demo && !!window.orca?.plugin;
  const flowNames={running:'진행 중',paused:'멈춤',done:'완료',stopped:'중지됨'};
  const stepNames={waiting:'앞 단계 대기',sending:'보내는 중',sent:'회신 대기',answered:'완료',failed:'실패',draft:'초안'};

  function stepRow(parent,s,i,state) {
    const p=el(parent,'p',(i+1)+'. '+name(s.src)+' → '+name(s.dst));
    el(p,'small',label(s.kind)+' · '+s.subject);
    el(p,'small',stepNames[state]+(s.note?' · '+s.note:''),state==='failed'?'alert':'');
    return p;
  }
  function track(article) {
    const {intents=[],flow}=data.tracking||{}, draft=options.draft;
    el(article,'h2','지시 추적');
    if(draft.length) {
      el(article,'h3','흐름 초안 '+draft.length+'단계');
      draft.forEach((s,i)=>{
        const p=stepRow(article,{...s,src:s.src.sessionId,dst:s.dst.sessionId},i,'draft');
        button(el(p,'span',null,'row'),'단계 삭제',()=>GraphEdit.setDraft(draft.filter(x=>x!==s)));
      });
      const row=el(article,'span',null,'row');
      button(row,'초안 비우기',()=>GraphEdit.setDraft([]));
      button(row,'흐름 실행',()=>GraphEdit.runFlow(),!live() || ['running','paused'].includes(flow?.status));
      if(!live()) el(article,'small','데모에서는 흐름을 실행하지 않습니다.');
    } else el(article,'small','위임 창의 "흐름에 추가"로 여러 단계를 이어 만들 수 있습니다.');
    if(flow) {
      const done=flow.steps.filter(s=>s.state==='answered').length;
      el(article,'h3','흐름 '+flowNames[flow.status]+' · '+done+'/'+flow.steps.length);
      if(flow.note) el(article,'small',flow.note,'alert');
      flow.steps.forEach((s,i)=>stepRow(article,s,i,s.state));
      const row=el(article,'span',null,'row');
      if(flow.status==='paused') {
        button(row,'이어서 실행',()=>GraphEdit.flow('resume'),!live());
        if(flow.steps.some(s=>s.state==='failed')) button(row,'실패 단계 건너뛰기',()=>GraphEdit.flow('skip'),!live());
      }
      if(['running','paused'].includes(flow.status)) button(row,'흐름 중지',()=>GraphEdit.flow('stop'),!live());
      else button(row,'목록에서 지우기',()=>GraphEdit.flow('clear'),!live());
    }
    el(article,'h3','전달을 기다리는 지시 '+intents.length);
    for(const i of intents) {
      const p=el(article,'p',i.subject);
      el(p,'small',name(i.src)+' → '+name(i.dst)+' · '+new Date(i.at).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'}));
      el(p,'small',label(i.stage),i.stage==='requested'?'':'alert');
      const row=el(p,'span',null,'row'), source=view.index.get(i.src);
      if(['missed','absent'].includes(i.stage) && !i.flow) button(row,'다시 지시',()=>GraphEdit.retry(i),!live());
      button(row,'보내는 채팅 열기',()=>openChat(source,true),!live() || !source);
      if(!i.flow || flow?.status!=='running') button(row,'표시 지우기',()=>GraphEdit.act('graph.dismiss',i.id,'표시를 지웠습니다.'),!live());
    }
  }

  // One confirmation covers the whole selection, so say how many bots it wakes.
  function bulk(kind) {
    const picked=view.stale.filter(r=>chosen.has(r.id));
    if(!picked.length || busy) return;
    if(kind==='hide') {chosen.clear();GraphEdit.conceal(picked.map(r=>r.id));return;}
    const verb=kind==='cancel'?'취소 요청':'재촉';
    GraphEdit.ask({title:'요청 '+picked.length+'건 '+verb,yes:verb+' 보내기',
      text:'받은 봇 '+new Set(picked.map(r=>r.dst)).size+'개 채팅에 메시지 '+picked.length+'건을 보냅니다. 각 봇의 AI 사용량이 발생합니다. '+
        (kind==='cancel'?'봇이 작업을 중단하고 회신해야 요청이 닫힙니다.':'이미 끝났으면 회신해 닫고, 남았으면 마저 하라고 알립니다.'),
      async run() {
        busy=true;
        let sent=0;
        const failures=new Map();
        try {
          for(const r of picked) {
            const result=await GraphEdit.request('graph.'+kind,{id:r.id});
            if(result.error) failures.set(result.error,(failures.get(result.error)||0)+1);
            else {sent++;chosen.delete(r.id);}
          }
        } finally {busy=false;}
        notify(verb+' '+sent+'건 전송'+[...failures].map(([why,n])=>' · '+n+'건 실패: '+why).join(''));
        update(true);
      }});
  }
  function stale(article) {
    const list=view.stale;
    for(const id of chosen) if(!list.some(r=>r.id===id)) chosen.delete(id);
    el(article,'h2','오래된 대기 '+list.length+'건');
    el(article,'small','24시간 이상 회신이 없는 요청입니다. 선택해 한 번에 정리합니다.');
    const row=el(article,'span',null,'row');
    const actions=[button(row,'재촉',()=>bulk('nudge')),button(row,'취소 요청',()=>bulk('cancel')),button(row,'숨기기',()=>bulk('hide'))];
    const boxes=[];
    const sync=()=>{
      actions.forEach((b,i)=>b.disabled=!chosen.size || i<2 && !live());
      all.checked=!!list.length && chosen.size===list.length;
    };
    const pick=(parent,text,change)=>{
      const wrap=el(parent,'label',null,'pick'), box=el(wrap,'input');
      box.type='checkbox';el(wrap,'span',text);box.onchange=()=>{change(box.checked);sync();};
      return box;
    };
    const all=pick(article,'모두 선택',on=>{
      for(const r of list) if(on) chosen.add(r.id); else chosen.delete(r.id);
      for(const b of boxes) b.checked=on;
    });
    for(const r of list) {
      const p=el(article,'p');
      const box=pick(p,r.subject||label(r.kind),on=>{if(on) chosen.add(r.id); else chosen.delete(r.id);});
      box.checked=chosen.has(r.id);boxes.push(box);
      el(p,'small',(r.src?name(r.src):r.sender||'미확인')+' → '+(r.dst?name(r.dst):r.recipient||'미확인'));
      el(p,'small',Math.floor((Date.now()-time(r.at))/86400000)+'일 지남'+(r.silent?' · 취소 무응답':r.canceling?' · 취소 요청됨':r.nudged?' · 재촉함':''));
    }
    sync();
  }

  function layouts(article) {
    el(article,'h2','배치 프리셋');
    el(article,'small','카드 위치, 접힌 그룹, 선택한 그룹 범위를 이름으로 저장합니다.');
    const input=el(article,'input');
    input.maxLength=40;input.placeholder='프리셋 이름';input.setAttribute('aria-label','프리셋 이름');
    const add=()=>{
      const title=input.value.trim();
      if(!title) {input.focus();return;}
      GraphEdit.savePreset(title);
    };
    input.onkeydown=e=>{if(e.key==='Enter') add();};
    button(el(article,'span',null,'row'),'현재 배치 저장',add);
    for(const preset of options.presets) {
      const p=el(article,'p',preset.name), row=el(p,'span',null,'row');
      button(row,'적용',()=>GraphEdit.applyPreset(preset));
      button(row,'삭제',()=>GraphEdit.dropPreset(preset));
    }
  }

  const panes={
    track:[()=>[data.tracking,options.draft,demo],track],
    stale:[()=>view.stale,stale],
    layouts:[()=>options.presets.map(p=>p.name),layouts]
  };
  function counts() {
    const {intents=[],flow}=data.tracking||{};
    const failed=intents.filter(i=>i.stage!=='requested' && !i.flow).length+(flow?.status==='paused'?1:0);
    const total=intents.length+(flow?1:0)+(options.draft.length?1:0);
    $('track').hidden=!total;
    $('track').textContent='지시 추적 '+total+(failed?' · 확인 '+failed:'');
    $('track').classList.toggle('alert',failed>0);
    $('stale').hidden=!view.stale.length;
    $('stale').textContent='오래된 대기 정리 '+view.stale.length;
  }
  /** Null when `key` names a card or wire rather than a list. */
  function pane(key) {
    if(!data || !view || !Object.hasOwn(panes,key||'')) return null;
    const [signature,draw]=panes[key];
    return {signature:JSON.stringify([signature(),[...view.index.values()].map(n=>n.name).join()]),draw};
  }
  return {pane,counts,clear:()=>chosen.clear()};
})();
