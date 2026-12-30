"use strict";
// Direct manipulation: moving cards, and drawing or withdrawing a delegation.
const GraphEdit=(()=>{
  const {canDelegate,refusal}=GraphModel;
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
      el.classList.toggle('target',!!source && !refusal(source,node(el.dataset.key)));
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
    const why=refusal(from,to);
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

  const fields=['composerKind','composerSubject','composerBody'].map($);
  function problem(text) {
    $('composerError').hidden=!text;
    $('composerError').textContent=text||'';
  }
  function compose(from,to) {
    pair=[from,to];
    operation=crypto.randomUUID();
    $('composerTitle').textContent=from.name+' → '+to.name;
    $('composerNote').textContent=live()?
      from.name+'의 "'+from.title+'" 채팅에 지시를 보냅니다. 이 봇이 '+to.name+'에게 요청을 전달하며 두 봇의 AI 사용량이 발생합니다.':
      '데모에서는 메시지를 보내지 않고 그래프에만 표시합니다.';
    $('composerSubject').value=$('composerBody').value='';
    $('composerKind').value='handoff';
    $('composerSend').disabled=false;
    problem();
    composer.showModal();
    $('composerSubject').focus();
  }
  // Report the outcome the worker knows. Once delivery is uncertain, resending
  // could delegate the same work twice, so the button stays off.
  async function ask(name,input) {
    try { return await window.orca.plugin.request(name,input,{timeoutMs:40000}); }
    catch { return {error:'전송 여부를 확인하지 못했습니다. 다시 보내기 전에 해당 봇의 채팅을 확인하세요.',uncertain:true}; }
  }
  $('composerSend').onclick=async()=>{
    const [kind,subject,body]=fields.map(f=>f.value.trim());
    if(!subject || !body) {problem('제목과 내용을 입력하세요.');return;}
    const [from,to]=pair, current=pair;
    if(demo) {
      const known=data.edges.find(e=>e.src===from.id && e.dst===to.id);
      const event={id:'demo:'+operation,kind,subject,outcome:'pending',at:Date.now()};
      if(known) known.history.unshift(event); else data.edges.push({src:from.id,dst:to.id,history:[event]});
      composer.close();render();
      return;
    }
    if(!live()) return;
    $('composerSend').disabled=true;
    problem();
    const end=n=>({botId:n.botId,sessionId:n.id});
    const result=await ask('graph.delegate',{operation,src:end(from),dst:end(to),kind,subject,body});
    if(result.error) {
      if(pair!==current || !composer.open) {notify(result.error);return;}
      problem(result.error);
      if(!result.uncertain) {operation=crypto.randomUUID();$('composerSend').disabled=false;}
      return;
    }
    if(pair===current) composer.close();
    notify(from.name+'에게 지시를 전달했습니다.');
    update(true);
  };
  $('composerCancel').onclick=()=>composer.close();

  function cancel(request) {
    target={request,operation:crypto.randomUUID()};
    $('confirmText').textContent='"'+(request.subject||'제목 없음')+'" 요청을 받은 봇에게 작업을 중단하고 취소로 회신하라고 지시합니다. '+
      '이미 바꾼 내용은 되돌리지 않으며, 봇이 회신해야 요청이 닫힙니다.';
    $('confirmYes').disabled=false;
    confirmBox.showModal();
  }
  $('confirmNo').onclick=()=>confirmBox.close();
  $('confirmYes').onclick=async()=>{
    const {request,operation}=target;
    $('confirmYes').disabled=true;
    const result=await ask('graph.cancel',{id:request.id,operation});
    if(target.operation===operation) confirmBox.close();
    notify(result.error || '받은 봇에게 취소를 요청했습니다.');
    update(true);
  };
  function reset() {
    stop();gesture=undo=null;
    composer.close();confirmBox.close();
  }
  return {refresh,menu:menuFor,pick,stop,reset,conceal,reveal,cancel,linking:()=>!!link};
})();
update(true);
