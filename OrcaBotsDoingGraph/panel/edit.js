"use strict";
// Direct manipulation: moving cards, and drawing or withdrawing a delegation.
const GraphEdit=(()=>{
  const {canDelegate,resolve}=GraphModel;
  const line=document.querySelector('#draft path');
  const composer=$('composer'), confirmBox=$('confirm');
  let gesture, link, undo, pair, operation, target, frame, suppressClick=false;
  const node=id=>view?.index.get(id);
  const cardAt=event=>document.elementFromPoint(event.clientX,event.clientY)?.closest('.card');
  function point(event) {
    const r=main.getBoundingClientRect();
    return [(event.clientX-r.left-x)/zoom,(event.clientY-r.top-y)/zoom];
  }
  const mode=()=>narrow?'narrow':'wide';
  const live=()=>!demo && !!window.orca?.plugin;

  function refresh() {
    const canUndo=undo?.key===mode();
    $('arrange').hidden=!pins().size && !canUndo;
    $('arrange').textContent=canUndo?'배치 되돌리기':'자동 배치';
    $('arrange').title=canUndo?'초기화하기 전 배치로 돌아갑니다.':'직접 옮긴 카드를 모두 자동 위치로 되돌립니다.';
    if(link && !canDelegate(node(link))) stop();
    mark();
  }
  function moved() { arrange();refresh();save(); }
  function pin(id,cardX,cardY) {
    const at=layout.positions.get(id);
    const top=layout.frames.find(f=>f.section.id===at?.section)?.y;
    if(top===undefined) return false;
    undo=null;
    pins().delete(id); // Re-insert, so the newest choices are the ones kept.
    pins().set(id,GraphLayout.clamp(cardX,cardY-top,narrow));
    return true;
  }

  // Highlight cards that can receive, so a refusal is visible before the drop.
  function mark() {
    const source=link && node(link);
    document.body.classList.toggle('linking',!!source);
    for(const el of cards.querySelectorAll('.card')) {
      el.classList.toggle('source',!!source && el.dataset.key===link);
      el.classList.toggle('target',!!source && !!resolve(source,node(el.dataset.key),view.index).to);
    }
  }
  function begin(id) {
    link=id;
    $('linkHint').textContent=node(id).name+' → 맡길 봇을 선택하세요. Esc로 취소합니다.';
    $('linkHint').hidden=false;
    mark();
  }
  function stop() {
    if(!link) return false;
    link=null;
    $('linkHint').hidden=true;
    line.removeAttribute('d');
    mark();
    return true;
  }
  function finish(id) {
    const from=node(link), to=node(id);
    stop();
    if(!from || !to) return;
    const {why}=resolve(from,to,view.index);
    if(why) notify(why); else compose(from,to);
  }
  /** While choosing a receiver, a click or Enter on a card picks it. */
  function pick(key) {
    if(!link || !node(key)) return false;
    finish(key);
    return true;
  }

  cards.addEventListener('pointerdown',event=>{
    const el=event.target.closest('.card');
    suppressClick=false;
    if(!el || event.button!==0 || link || gesture) return;
    const at=layout.positions.get(el.dataset.key), [px,py]=point(event);
    gesture={el,id:el.dataset.key,pointer:event.pointerId,port:!!event.target.closest('.port'),
      start:[event.clientX,event.clientY],grab:[px-at.x,py-at.y],from:[px,py]};
  });
  window.addEventListener('pointermove',event=>{
    const g=gesture;
    if(!g || event.pointerId!==g.pointer) return;
    if(!g.active) {
      // A small movement is still a click.
      if(Math.hypot(event.clientX-g.start[0],event.clientY-g.start[1])<5) return;
      g.active=true;
      g.before=pins().get(g.id);
      g.el.setPointerCapture(g.pointer);
      closeMenu();
      if(g.port) begin(g.id); else {g.el.classList.add('dragging');manualView=true;}
    }
    const [px,py]=point(event);
    if(g.port) {
      line.setAttribute('d','M '+g.from.join(' ')+' L '+px+' '+py);
      return;
    }
    g.at=[px-g.grab[0],py-g.grab[1]];
    frame??=requestAnimationFrame(()=>{
      frame=null;
      if(gesture===g && g.active && pin(g.id,...g.at)) arrange();
    });
  });
  function end(event,cancelled) {
    const g=gesture;
    if(!g || event.pointerId!==g.pointer) return;
    gesture=null;
    if(!g.active) return;
    suppressClick=true;
    g.el.classList.remove('dragging');
    if(g.port) {
      const over=!cancelled && cardAt(event);
      if(over && over!==g.el) finish(over.dataset.key); else stop();
      return;
    }
    if(cancelled) {
      if(g.before) pins().set(g.id,g.before); else pins().delete(g.id);
    } else if(g.at) pin(g.id,...g.at);
    moved();
  }
  window.addEventListener('pointerup',event=>end(event,false));
  window.addEventListener('pointercancel',event=>end(event,true));
  // Polling can remove the card under the pointer.
  cards.addEventListener('lostpointercapture',event=>end(event,true));
  cards.addEventListener('click',event=>{
    // The click that ends a drag must not also open the details. A keyboard
    // click has no pointer sequence and always counts.
    if(suppressClick && event.detail) {event.stopPropagation();event.preventDefault();}
    suppressClick=false;
  },true);
  cards.addEventListener('keydown',event=>{
    const el=event.target.closest('.card');
    const step={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
    if(!el || !step || !event.altKey) return;
    event.preventDefault();
    const at=layout.positions.get(el.dataset.key), size=event.shiftKey?80:16;
    manualView=true;
    if(pin(el.dataset.key,at.x+step[0]*size,at.y+step[1]*size)) moved();
  });

  $('arrange').onclick=()=>{
    const key=mode();
    if(undo?.key===key) {options.pins[key]=undo.pins;undo=null;}
    else {undo={key,pins:options.pins[key]};options.pins[key]=new Map();}
    moved();
  };
  function menuFor(n) {
    $('linkBot').disabled=!canDelegate(n);
    $('linkBot').onclick=()=>{closeMenu(true);begin(n.id);};
    $('adviseBot').disabled=!canDelegate(n);
    $('adviseBot').onclick=()=>{closeMenu(true);compose(node(n.id));};
    $('unpin').hidden=!pins().has(n.id);
    $('unpin').onclick=()=>{closeMenu(true);pins().delete(n.id);moved();};
  }

  function conceal(ids) {
    for(const id of ids) options.hidden.add(id);
    render();save();
    notify('그래프에서 숨겼습니다. 상단의 숨긴 기록에서 되돌릴 수 있습니다.');
  }
  function reveal(ids) {
    for(const id of ids) options.hidden.delete(id);
    render();save();
  }

  const BUILTIN=[
    ['코드 검토','코드 변경을 검토해 주세요.\n\n- 대상: \n- 버그, 회귀 위험, 누락된 테스트를 중심으로 확인하세요.\n- 파일과 줄 번호, 근거를 심각도 순으로 회신하세요. 코드는 수정하지 마세요.'],
    ['QA 확인','기능을 실제로 실행해 확인해 주세요.\n\n- 대상: \n- 정상 동작과 예외 상황을 모두 확인하세요.\n- 재현 순서, 기대 결과, 실제 결과를 회신하세요.'],
    ['빌드 확인','빌드와 테스트를 실행해 주세요.\n\n- 대상: \n- 사용한 명령과 결과를 회신하세요. 실패하면 첫 오류와 원인을 포함하세요.'],
    ['조사','다음 내용을 조사해 주세요.\n\n- 질문: \n- 결론을 먼저 쓰고, 근거와 확인하지 못한 점을 나누어 회신하세요.']
  ].map(([name,body])=>({name,body,kind:'handoff',builtin:true}));
  const TEMPLATES='graph.templates.v1';
  let custom=[], applied='', busy=false;
  const store={
    async get(key) {return window.orca?.storage?window.orca.storage.get(key):JSON.parse(localStorage.getItem(key));},
    async set(key,value) {if(window.orca?.storage) await window.orca.storage.set(key,value); else localStorage.setItem(key,JSON.stringify(value));}
  };
  async function loadTemplates() {
    try {
      const list=await store.get(TEMPLATES);
      custom=(Array.isArray(list)?list:[]).filter(t=>typeof t?.name==='string' && typeof t.body==='string').slice(0,50);
    } catch { custom=[]; }
    listTemplates();
  }
  const templates=()=>[...BUILTIN,...custom];
  function listTemplates(value='') {
    $('template').replaceChildren(new Option('선택 안 함',''),...templates().map((t,i)=>new Option(t.name+(t.builtin?'':' · 내 템플릿'),i)));
    $('template').value=value;
    $('dropTemplate').hidden=!custom[value-BUILTIN.length] || value==='';
  }
  async function keepTemplates(next,message) {
    try { await store.set(TEMPLATES,next);custom=next;listTemplates();problem(message); }
    catch { problem('템플릿을 저장할 수 없습니다.'); }
  }
  $('template').onchange=()=>{
    const value=$('template').value, t=templates()[value];
    listTemplates(value);
    if(!t || value==='') return;
    // Never overwrite what the person typed.
    if($('composerBody').value.trim() && $('composerBody').value!==applied) {
      listTemplates();problem('작성 중인 내용이 있습니다. 내용을 비운 뒤 템플릿을 선택하세요.');return;
    }
    $('composerBody').value=applied=t.body;
    $('composerKind').value=t.kind==='question'?'question':'handoff';
    if(!$('composerSubject').value.trim()) $('composerSubject').value=t.name;
    problem();suggest();
  };
  $('saveTemplate').onclick=()=>{
    const [kind,name,body]=fields.map(f=>f.value.trim());
    if(!name || !body) {problem('제목과 내용을 입력하면 제목을 이름으로 저장합니다.');return;}
    if(custom.length>=50 && !custom.some(t=>t.name===name)) {problem('템플릿은 50개까지 저장할 수 있습니다.');return;}
    keepTemplates([...custom.filter(t=>t.name!==name),{name,body,kind}],'"'+name+'" 템플릿을 저장했습니다.');
  };
  $('dropTemplate').onclick=()=>{
    const t=templates()[$('template').value];
    if(t && !t.builtin) keepTemplates(custom.filter(c=>c!==t),'템플릿을 삭제했습니다.');
  };

  const fields=['composerKind','composerSubject','composerBody'].map($);
  function problem(text) {
    $('composerError').hidden=!text;
    $('composerError').textContent=text||'';
  }
  const route=()=>resolve(node(pair?.[0]),node($('composerTo').value),view.index);
  function describe() {
    const {from,to,rerouted,why}=route();
    $('composerTitle').textContent=from?from.name+' → '+to.name:(node(pair[0])?.name||'')+' → 받는 봇 선택';
    $('composerNote').textContent=why && $('composerTo').value?why:
      !live()?'데모에서는 메시지를 보내지 않고 그래프에만 표시합니다.':!from?'받는 봇을 고르거나 내용을 적어 추천을 받으세요.':
      (rerouted?'그룹 채팅 안팎을 넘을 수 없어 두 봇의 홈 채팅으로 보냅니다. ':'')+
      from.name+'의 "'+from.title+'" 채팅에 지시를 보냅니다. 이 봇이 '+to.name+'에게 요청을 전달하며 두 봇의 AI 사용량이 발생합니다.';
    for(const b of $('advice').querySelectorAll('button')) b.setAttribute('aria-pressed',String(b.dataset.id===$('composerTo').value));
  }
  function suggest() {
    const from=node(pair?.[0]), box=$('advice');
    if(!from) return;
    const text=$('composerSubject').value+' '+$('composerBody').value;
    const list=GraphAdvise.rank(from,text,view,data.roles).filter(c=>c.match>0).slice(0,3);
    box.replaceChildren();
    if(!text.trim() || !list.length) {box.textContent=text.trim()?'역할이 맞는 봇을 찾지 못했습니다.':'';return;}
    const title=document.createElement('small');
    title.textContent='추천 · 역할, 처리한 요청, 대기 건수 기준';
    box.append(title);
    for(const c of list) {
      const b=document.createElement('button');
      b.dataset.id=c.node.id;
      b.textContent=c.node.name+' · 대기 '+c.pending+(c.working?' · 처리 중':'');
      b.title=c.specialty||'역할 설명 없음';
      b.onclick=()=>{$('composerTo').value=c.node.id;describe();};
      box.append(b);
    }
    describe();
  }
  for(const f of fields.slice(1)) f.oninput=suggest;
  $('composerTo').onchange=describe;
  function compose(from,to) {
    pair=[from.id];
    operation=crypto.randomUUID();
    const list=GraphAdvise.receivers(from,view.index).sort((a,b)=>a.name.localeCompare(b.name));
    if(to && !list.includes(to)) list.unshift(to);
    if(!list.length) {notify('위임할 수 있는 봇이 없습니다.');return;}
    $('composerTo').replaceChildren(new Option('선택하세요',''),...list.map(n=>new Option(n.name+(n.home || !n.title?'':' · '+n.title),n.id)));
    $('composerTo').value=to?.id||'';
    $('composerSubject').value=$('composerBody').value=applied='';
    $('composerKind').value='handoff';
    $('composerSend').disabled=$('composerFlow').disabled=false;
    $('advice').replaceChildren();
    listTemplates();loadTemplates();
    problem();describe();
    composer.showModal();
    $('composerSubject').focus();
  }
  /** Report the outcome the worker knows; a lost reply is never a refusal. */
  async function request(name,input) {
    try { return await window.orca.plugin.request(name,JSON.parse(JSON.stringify({...input,operation:input.operation||crypto.randomUUID()})),{timeoutMs:60000}); }
    catch { return {error:'전송 여부를 확인하지 못했습니다. 다시 보내기 전에 해당 봇의 채팅을 확인하세요.',uncertain:true}; }
  }
  function read() {
    const [kind,subject,body]=fields.map(f=>f.value.trim());
    const {from,to,why}=route();
    if(!from) {problem($('composerTo').value?why:'받는 봇을 선택하세요.');return;}
    if(!subject || !body) {problem('제목과 내용을 입력하세요.');return;}
    const end=n=>({botId:n.botId,sessionId:n.id});
    return {from,to,step:{src:end(from),dst:end(to),kind,subject,body}};
  }
  $('composerSend').onclick=async()=>{
    const form=read(), current=pair;
    if(!form) return;
    const {from,to,step}=form;
    if(demo) {
      const known=data.edges.find(e=>e.src===from.id && e.dst===to.id);
      const event={id:'demo:'+operation,kind:step.kind,subject:step.subject,outcome:'pending',at:Date.now()};
      if(known) known.history.unshift(event); else data.edges.push({src:from.id,dst:to.id,history:[event]});
      composer.close();render();
      return;
    }
    if(!live()) return;
    $('composerSend').disabled=$('composerFlow').disabled=true;
    problem();
    const result=await request('graph.delegate',{operation,...step});
    update(true);
    if(result.error) {
      if(pair!==current || !composer.open) {notify(result.error);return;}
      problem(result.error);
      // Once delivery is uncertain, resending could delegate the work twice.
      if(!result.uncertain) {operation=crypto.randomUUID();$('composerSend').disabled=$('composerFlow').disabled=false;}
      return;
    }
    if(pair===current) composer.close();
    notify(from.name+'에게 지시를 전달했습니다.');
  };
  $('composerCancel').onclick=()=>composer.close();

  function setDraft(steps) {options.draft=steps;render();save();}
  // Same rule as the worker: a step waits for every step that ends at its sender.
  function circular(steps) {
    let left=steps;
    for(;;) {
      const next=left.filter(s=>left.some(p=>p!==s && p.dst.sessionId===s.src.sessionId));
      if(next.length===left.length) return left.length>0;
      left=next;
    }
  }
  $('composerFlow').onclick=()=>{
    const form=read();
    if(!form) return;
    if(options.draft.length>=10) {problem('흐름은 10단계까지 만들 수 있습니다.');return;}
    const next=[...options.draft,{...form.step,at:Date.now()}];
    if(circular(next)) {problem('이 단계를 넣으면 서로를 기다리는 순환 연결이 됩니다.');return;}
    composer.close();
    setDraft(next);
    select('track');
    notify('흐름 초안에 추가했습니다. 이어질 봇을 계속 연결하거나 흐름을 실행하세요.');
  };
  function runFlow() {
    const steps=options.draft;
    ask({title:'흐름 '+steps.length+'단계 실행',yes:'실행',
      text:'앞 단계의 회신이 오면 다음 단계를 자동으로 보냅니다. 지시 '+steps.length+'건과 그에 따른 봇들의 AI 사용량이 발생합니다. '+
        '실패하거나 24시간이 지나면 멈추고 알리며, 스스로 다시 시도하지 않습니다.',
      async run() {
        const result=await request('graph.flow',{action:'start',steps});
        if(!result.error) options.draft=[];
        save();
        notify(result.error||'흐름을 시작했습니다.');
        update(true);
      }});
  }
  function flow(action) {
    const run=async()=>{
      const result=await request('graph.flow',{action});
      notify(result.error||{resume:'흐름을 이어서 실행합니다.',skip:'실패한 단계를 건너뛰고 이어갑니다.',stop:'흐름을 중지했습니다.',clear:'목록에서 지웠습니다.'}[action]);
      update(true);
    };
    if(action==='clear') {run();return;}
    ask({title:{resume:'이어서 실행',skip:'실패 단계 건너뛰기',stop:'흐름 중지'}[action],yes:'확인',run,
      text:{resume:'실패한 단계를 다시 보냅니다. 이미 전달된 요청이라면 작업이 중복될 수 있으니 보내는 봇의 채팅을 먼저 확인하세요.',
        skip:'실패한 단계를 완료로 보고 다음 단계를 보냅니다.',
        stop:'다음 단계를 보내지 않습니다. 이미 전달한 요청은 계속되며, 멈추려면 따로 취소를 요청하세요.'}[action]});
  }

  /** Every action that reaches a bot or worker goes through this dialog. */
  function ask(next) {
    if(busy) {notify('앞선 요청을 처리하고 있습니다.');return;}
    target=next;
    $('confirmTitle').textContent=next.title;
    $('confirmText').textContent=next.text;
    $('confirmYes').textContent=next.yes;
    $('confirmYes').disabled=false;
    confirmBox.showModal();
  }
  $('confirmNo').onclick=()=>confirmBox.close();
  $('confirmYes').onclick=async()=>{
    const {run}=target;
    $('confirmYes').disabled=true;
    confirmBox.close();
    busy=true;
    try { await run(); } finally {busy=false;}
  };
  const titled=r=>'"'+(r.subject||'제목 없음')+'"';
  function act(name,id,done) {
    return request(name,{id}).then(result=>{notify(result.error || done);update(true);});
  }
  const cancel=r=>ask({title:'위임 취소 요청',yes:'취소 요청 보내기',run:()=>act('graph.cancel',r.id,'받은 봇에게 취소를 요청했습니다.'),
    text:titled(r)+' 요청을 받은 봇에게 작업을 중단하고 취소로 회신하라고 지시합니다. 이미 바꾼 내용은 되돌리지 않으며, 봇이 회신해야 요청이 닫힙니다.'});
  const nudge=r=>ask({title:'재촉 보내기',yes:'보내기',run:()=>act('graph.nudge',r.id,'받은 봇에게 회신을 요청했습니다.'),
    text:titled(r)+' 요청을 받은 봇에게 회신을 요청합니다. 받은 봇의 AI 사용량이 발생합니다.'});
  const stopWorker=r=>ask({title:'워커 중지',yes:'워커 중지',run:()=>act('graph.stopWorker',r.id,'워커를 중지했습니다.'),
    text:'이 워커와 워커가 시작한 하위 워커를 즉시 종료합니다. 진행 중이던 작업은 끝나지 않은 상태로 남으며, 작업 폴더는 지우지 않습니다.'});

  function retry(intent) {
    const run=()=>act('graph.retry',intent.id,'다시 지시했습니다.');
    if(intent.stage!=='absent') return run();
    // Not finding the marker is a hint, not proof that nothing arrived.
    ask({title:'다시 지시',yes:'다시 보내기',run,text:titled(intent)+' 지시를 보내는 채팅에서 찾지 못했지만 늦게 도착했을 수도 있습니다. '+
      '중복 위임을 피하려면 해당 채팅을 먼저 확인하세요.'});
  }

  const plain=map=>({wide:[...map.wide].slice(-1000),narrow:[...map.narrow].slice(-1000)});
  function savePreset(name) {
    const others=options.presets.filter(p=>p.name!==name);
    if(others.length>=20) {notify('프리셋은 20개까지 저장할 수 있습니다.');return;}
    options.presets=[...others,{name,pins:plain(options.pins),collapsed:[...options.collapsed],scope:options.scope}];
    render();save();
    notify('"'+name+'" 배치를 저장했습니다.');
  }
  function applyPreset(preset) {
    options.pins=readPins(preset.pins);
    options.collapsed=new Set((Array.isArray(preset.collapsed)?preset.collapsed:[]).filter(id=>typeof id==='string'));
    options.scope=groupsFor(data).some(g=>g.id===preset.scope)?preset.scope:'all';
    undo=null;manualView=false;
    readControls();render();save();
  }
  function dropPreset(preset) {
    options.presets=options.presets.filter(p=>p!==preset);
    render();save();
  }
  function reset() {
    stop();gesture=undo=null;
    composer.close();confirmBox.close();
  }
  return {refresh,menu:menuFor,pick,stop,reset,conceal,reveal,cancel,nudge,retry,stopWorker,ask,act,request,
    setDraft,runFlow,flow,savePreset,applyPreset,dropPreset,linking:()=>!!link};
})();
update(true);
