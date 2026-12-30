"use strict";
const GraphModel=(()=>{
  const HOUR=3600000;
  const labels={
    working:'처리 중',waiting:'입력 대기',blocked:'차단됨',done:'턴 완료',stopped:'턴 중단',unknown:'상태 미확인',
    requested:'위임 지시됨',uncertain:'전송 미확인',absent:'도착 흔적 없음',missed:'위임되지 않음',draft:'흐름 초안',queued:'흐름 대기',pending:'응답 대기',stale:'오래된 응답 대기',answered:'응답 완료',unanswered:'미응답 종료',
    posted:'게시 완료',dropped:'전달 중단',status:'상태 보고',question:'질문',handoff:'위임',
    planned:'예정',needs_you:'확인 필요',canceled:'취소',in_progress:'진행 중',
    dispatch:'워커 배정',dispatched:'배정됨',completed:'배정 완료',failed:'배정 실패',abandoned:'배정 중단'
  };
  const label=key=>Object.hasOwn(labels,key)?labels[key]:'미확인';
  const groupOf=n=>n.group || (n.worker?'workers':n.home?'home':'other');
  const keyOf=e=>JSON.stringify([e.src,e.dst]);
  function time(value) {
    if(typeof value==='number') return value;
    if(!value) return NaN;
    // SQLite CURRENT_TIMESTAMP uses UTC without an offset.
    const s=String(value);
    return Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d+)?$/.test(s)?s.replace(' ','T')+'Z':s);
  }
  function boundary(range,now) {
    if(range==='hour') return now-HOUR;
    if(range==='today') return new Date(now).setHours(0,0,0,0);
    return -Infinity;
  }
  const stale=(r,now)=>r.outcome==='pending' && time(r.at)<=now-24*HOUR;
  function summarize(edge,now) {
    const pending=edge.history.filter(r=>r.outcome==='pending').length;
    const old=edge.history.filter(r=>stale(r,now)).length;
    const latest=edge.history[0]?.outcome;
    const mode=old?'stale':pending?'pending':
      ['requested','draft','queued'].includes(latest)?'requested':
      ['uncertain','absent','missed'].includes(latest)?'missed':
      ['answered','posted','completed'].includes(latest)?'done':
      ['unanswered','dropped','failed','abandoned','canceled'].includes(latest)?'stopped':'unknown';
    return {...edge,pending,old,mode};
  }
  function groupsFor(data) {
    const used=new Set(data.nodes.map(groupOf));
    return [...data.groups,{id:'home',name:'홈 채팅'},{id:'other',name:'기타 세션'},{id:'workers',name:'오케스트레이션 워커'}]
      .filter(g=>used.has(g.id)).map((g,i)=>({...g,hue:(207+i*137.51)%360}));
  }

  // Preserve original endpoints for details, even when only one matches the
  // search or the other group is folded.
  function project(data,options,now) {
    const {scope,range,state,attention,hideClosed,hideDeleted,search,collapsed}=options;
    const staleList=[], hidden=[], concealed=options.hidden;
    const start=boundary(range,now);
    const inRange=value=>range==='all' || (time(value)>=start && time(value)<=now);
    const groups=groupsFor(data);
    const byGroup=new Map(groups.map(g=>[g.id,g]));
    const index=new Map();
    const edges=[], unresolved=[];
    const query=search.trim().toLocaleLowerCase();
    for(const n of data.nodes) {
      if(hideClosed&&n.closed || hideDeleted&&n.deleted) continue;
      const items=n.items.filter(i=>inRange(i.updated));
      index.set(n.id,{...n,items,related:[],pending:0,old:0,degree:0,
        needs:items.filter(i=>i.status==='needs_you').length});
    }
    for(const e of data.edges) {
      const a=index.get(e.src),b=index.get(e.dst);
      if(!a||!b) continue;
      const history=e.history.filter(r=>{
        if(!inRange(r.at) && !(r.ended && inRange(r.ended))) return false;
        if(!r.id || !concealed?.has(r.id)) return true;
        hidden.push({...r,src:e.src,dst:e.dst});
        return false;
      });
      if(!history.length) continue;
      for(const r of history) if(r.id && stale(r,now)) staleList.push({...r,src:e.src,dst:e.dst});
      const edge=summarize({...e,history},now);
      edges.push(edge);
      a.related.push(edge);
      if(a!==b) b.related.push(edge);
      b.pending+=edge.pending;
      b.old+=edge.old;
      a.degree++; b.degree++;
    }
    for(const r of data.unresolved||[]) {
      if(!inRange(r.at) || (r.src&&!index.has(r.src)) || (r.dst&&!index.has(r.dst))) continue;
      if(r.id && concealed?.has(r.id)) {hidden.push(r);continue;}
      const receiver=index.get(r.dst);
      if(receiver && r.outcome==='pending') {
        receiver.pending++;
        if(stale(r,now)) receiver.old++;
      }
      if(r.id && stale(r,now)) staleList.push(r);
      if(attention&&!stale(r,now)) continue;
      if(state!=='all' && ![r.src,r.dst].some(id=>index.get(id)?.state===state)) continue;
      if(scope!=='all' && ![r.src,r.dst].some(id=>index.has(id)&&groupOf(index.get(id))===scope)) continue;
      if(query && ![r.subject,r.sender,r.recipient].some(v=>v?.toLocaleLowerCase().includes(query))) continue;
      unresolved.push(r);
    }
    const visible=new Map(), sections=[], endpoints=new Map();
    for(const g of groups) {
      if(scope!=='all' && scope!==g.id) continue;
      const nodes=[];
      for(const n of index.values()) {
        if(groupOf(n)!==g.id || (state!=='all' && state!==n.state)) continue;
        if(attention && !n.needs && !n.old && n.state!=='blocked') continue;
        if(!inRange(n.updated) && !n.items.length && !n.related.length && !n.pending) continue;
        if(query && ![n.name,n.title,n.id,n.provider,byGroup.get(groupOf(n))?.name,
          ...n.items.map(i=>i.title),...n.related.flatMap(e=>e.history.map(r=>r.subject))]
          .some(v=>v?.toLocaleLowerCase().includes(query))) continue;
        visible.set(n.id,n);
        nodes.push(n);
      }
      if(!nodes.length) continue;
      const folds=attention || query || state!=='all' ? options.foldedResults : collapsed;
      const folded=scope==='all' && !!folds?.has(g.id);
      const section={...g,nodes,folded,key:'group:'+g.id};
      sections.push(section);
      for(const n of nodes) endpoints.set(n.id,folded?section.key:n.id);
    }
    const bundles=new Map();
    for(const edge of edges) {
      const src=endpoints.get(edge.src),dst=endpoints.get(edge.dst);
      if(!src || !dst || src===dst && src!==edge.src) continue;
      const key=keyOf({src,dst});
      if(!bundles.has(key)) bundles.set(key,{src,dst,key,members:[],history:[]});
      const bundle=bundles.get(key);
      bundle.members.push(edge);
      bundle.history.push(...edge.history);
    }
    for(const [key,e] of bundles) {
      e.history.sort((a,b)=>time(b.at)-time(a.at));
      bundles.set(key,summarize(e,now));
    }
    staleList.sort((a,b)=>time(a.at)-time(b.at));
    return {stale:staleList,now,index,visible,sections,bundles,edges,unresolved,hidden};
  }
  const canDelegate=n=>!!n && !!n.botId && !n.deleted && !n.closed && !n.worker;
  /** Why Orca would refuse this pair, or '' when it can be delegated. */
  function refusal(a,b) {
    if(!canDelegate(a) || !canDelegate(b)) return '종료된 세션, 삭제된 봇, 워커에는 위임할 수 없습니다.';
    if(a.id===b.id) return '같은 세션에는 위임할 수 없습니다.';
    if(a.group!==b.group) return '그룹 채팅 안팎을 넘어 위임할 수 없습니다. 같은 그룹이나 홈 채팅끼리 연결하세요.';
    return '';
  }
  /** Where a link between two cards can really go. Orca keeps group chats
   * apart, so a link across that border falls back to the bots' home chats. */
  function resolve(a,b,index) {
    const why=refusal(a,b);
    if(!why) return {from:a,to:b};
    if(!canDelegate(a) || !canDelegate(b) || a.botId===b.botId || a.group===b.group) return {why};
    const home=n=>n.group?[...index.values()].find(h=>h.botId===n.botId && h.home && !h.group && canDelegate(h)):n;
    const from=home(a), to=home(b);
    return from && to && !refusal(from,to)?{from,to,rerouted:true}:{why};
  }
  /** Records this plugin made up; Orca has no request behind them. */
  const isLocal=r=>['requested','uncertain','absent','missed','draft','queued'].includes(r.outcome);
  /** Show planned flow steps as wires without touching the fetched data. */
  function withSteps(data,draft) {
    const flow=data.tracking?.flow;
    const extra=draft.map((s,i)=>({src:s.src.sessionId,dst:s.dst.sessionId,id:'draft:'+i,kind:s.kind,subject:s.subject,at:s.at,outcome:'draft'}));
    if(['running','paused'].includes(flow?.status)) flow.steps.forEach((s,i)=>{
      if(['waiting','sending'].includes(s.state)) extra.push({...s,id:'queued:'+i,at:flow.at,outcome:'queued'});
    });
    if(!extra.length) return data;
    const edges=new Map(data.edges.map(e=>[keyOf(e),e]));
    for(const {src,dst,id,kind,subject,at,outcome} of extra) {
      const key=keyOf({src,dst}), old=edges.get(key);
      edges.set(key,{src,dst,history:[{id,kind,subject,at,outcome},...old?.history||[]]});
    }
    return {...data,edges:[...edges.values()]};
  }
  return {resolve,isLocal,withSteps,canDelegate,refusal,time,stale,boundary,summarize,label,groupOf,keyOf,groupsFor,project};
})();
