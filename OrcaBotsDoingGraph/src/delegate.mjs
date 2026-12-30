import {randomUUID} from 'node:crypto';

const MINUTE=60000, HOUR=60*MINUTE, DAY=24*HOUR;
const SUBJECT=160, BODY=8000, STEPS=10, KEY='delegation.v1';
// Time a bot gets after its turn ends for the request to reach the database.
const SETTLE=30000, CHECK=10000, SILENT=15*MINUTE;
const clean=(value,limit)=>typeof value==='string' ? value.replace(/\r\n?/g,'\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g,'').trim().slice(0,limit+1) : '';
const oneLine=value=>String(value||'').replace(/[\s"`]+/g,' ').trim().slice(0,120);
const utc=value=>typeof value==='number'?value:Date.parse(String(value).replace(' ','T')+(/Z|[+-]\d\d:\d\d$/.test(value)?'':'Z'));
const isId=v=>typeof v==='string' && !!v && !v.startsWith('-');
const FINISHED=['answered','posted'], BROKEN=['unanswered','dropped'];

function refusal(error) {
  try {
    const reply=JSON.parse(error?.stdout);
    if(reply?.ok===false) return reply.error;
  } catch { /* Timeout or killed CLI. */ }
}
/** A refusal Orca proves had no effect may be retried. Anything else may have
 * been delivered, so it must be checked before sending it again. */
function failure(error) {
  const known=refusal(error);
  if(known?.data?.effectsApplied===false)
    return {error:'Orca가 메시지를 받지 않았습니다. 채팅이 열려 있는지 확인하세요. ('+oneLine(known.code)+')'};
  return {error:'전송 여부를 확인하지 못했습니다. 다시 보내기 전에 해당 봇의 채팅을 확인하세요.',uncertain:true};
}

/** Indexes of the steps that must finish before each step, or a problem. */
export function planFlow(steps) {
  const needs=steps.map(s=>steps.flatMap((p,i)=>p!==s && p.dst.sessionId===s.src.sessionId?[i]:[]));
  const done=new Set();
  for(let moved=true;moved;) {
    moved=false;
    needs.forEach((list,i)=>{
      if(!done.has(i) && list.every(n=>done.has(n))) {done.add(i);moved=true;}
    });
  }
  return done.size===steps.length?{needs}:{error:'서로를 기다리는 순환 연결이 있습니다.'};
}

/**
 * Orca has no command that delegates in another bot's name, or withdraws a
 * request. Ask the bots in their own chats, as the person would, so they send
 * and settle the mail themselves. Never forge a sender or write Orca's data.
 */
export function createDelegator({invoke, send, read, now=Date.now, store, notify=(title,body)=>{}, status=summary=>{}}) {
  const operations=new Map();
  let intents=[], canceling=new Map(), nudged=new Map(), flow=null;
  let loading, saved, ticking;

  function load() {
    return loading??=(async()=>{
      try {
        const state=await store?.get(KEY);
        if(!state) return;
        intents=Array.isArray(state.intents)?state.intents:[];
        canceling=new Map(state.canceling);nudged=new Map(state.nudged);
        flow=state.flow || null;
        // A restart must not resume spending by itself. A step caught while
        // sending may have been delivered.
        if(flow?.status==='running') {
          flow.status='paused';flow.note='Orca 또는 플러그인이 다시 시작되어 멈췄습니다.';
          for(const s of flow.steps) if(s.state==='sending') {s.state='failed';s.note='전송 여부 미확인';}
        }
      } catch { /* Unreadable state: start empty rather than block the graph. */ }
    })();
  }
  async function save() {
    if(!store) return;
    const state={intents,canceling:[...canceling],nudged:[...nudged],flow}, text=JSON.stringify(state);
    if(text===saved) return;
    saved=text;
    try { await store.set(KEY,JSON.parse(text)); } catch { saved=undefined; }
  }

  function once(operation,run) {
    if(typeof operation!=='string' || !/^[\w-]{8,64}$/.test(operation)) return {error:'잘못된 요청입니다.'};
    if(!operations.has(operation)) {
      operations.set(operation,load().then(run)
        .catch(()=>({error:'Orca에 연결할 수 없습니다. 메시지를 보내지 않았습니다.'}))
        .then(async result=>{await save();return result;}));
      if(operations.size>200) operations.delete(operations.keys().next().value);
    }
    return operations.get(operation);
  }
  async function deliver(session,text,steer=false) {
    try {
      const result=await send('agent','send',session,text,...(steer?['--now']:[]));
      const id=result?.requestId ?? result?.request?.id;
      return {requestId:isId(id)?id:undefined};
    } catch(error) { return failure(error); }
  }
  async function chat(botId,sessionId) {
    const {chats}=await invoke('bot','chats','--bot',botId,'--all');
    return chats.find(c=>c.id===sessionId);
  }
  const groupOf=(groups,sessionId)=>groups.find(g=>g.members.some(m=>m.sessionId===sessionId))?.id;

  /** Validate a request against Orca's current state without sending it. */
  async function prepare(input) {
    const {src,dst,kind}=input || {};
    const subject=clean(input?.subject,SUBJECT).replace(/\s+/g,' ').slice(0,SUBJECT), body=clean(input?.body,BODY);
    if(![src?.botId,src?.sessionId,dst?.botId,dst?.sessionId].every(isId)) return {error:'봇 세션을 선택하세요.'};
    if(!['handoff','question'].includes(kind)) return {error:'요청 종류를 선택하세요.'};
    if(!subject || !body) return {error:'제목과 내용을 입력하세요.'};
    if(body.length>BODY) return {error:'내용은 '+BODY+'자까지 보낼 수 있습니다.'};
    if(src.sessionId===dst.sessionId) return {error:'같은 세션에는 위임할 수 없습니다.'};
    const {bots}=await invoke('bot','list');
    const to=bots.find(b=>b.id===dst.botId);
    if(!to || !bots.some(b=>b.id===src.botId)) return {error:'현재 Bots 목록에 없는 봇입니다.'};
    const [from,target]=await Promise.all([chat(src.botId,src.sessionId),chat(dst.botId,dst.sessionId)]);
    if(!from || from.closed || !target || target.closed) return {error:'종료되었거나 찾을 수 없는 세션입니다.'};
    const {groups,warnings}=read();
    if(warnings.some(w=>/그룹|orchestration/.test(w))) return {error:'그룹 정보를 읽지 못해 위임을 보내지 않았습니다.'};
    const group=groupOf(groups,src.sessionId);
    if(group!==groupOf(groups,dst.sessionId))
      return {error:'Orca에서는 그룹 채팅 안팎을 넘는 위임을 보낼 수 없습니다. 같은 그룹의 세션이나 홈 채팅끼리 연결하세요.'};
    return {src:{botId:src.botId,sessionId:from.id},dst:{botId:to.id,sessionId:target.id},kind,subject,body,
      name:oneLine(to.name),chat:group || target.home?null:target.id};
  }
  /** Send a prepared request. Returns the tracked intent unless Orca refused. */
  async function issue(plan,step) {
    const marker=randomUUID().slice(0,8), at=now();
    const command='orca orchestration send --to "bot:'+plan.dst.botId+'" --type '+plan.kind+
      (plan.chat?' --chat "'+plan.chat+'"':'')+' --subject <제목> --body-file <파일>';
    const verb=plan.kind==='handoff'?'위임':'질문';
    const lines=['[Doing Graph #'+marker+'] 사용자가 그래프에서 작업 '+verb+'을 지정했습니다.',
      '아래 내용을 봇 "'+plan.name+'"에게 '+verb+'해 주세요. 직접 수행하지 말고 한 번만 보내세요.'];
    if(step) {
      lines.push('이 요청은 여러 단계 작업 흐름의 일부입니다. 회신이 오면 다음 단계가 시작됩니다.',
        '받는 봇에게 "수락 회신은 하지 말고, 모두 끝난 뒤 결과와 함께 한 번만 회신하세요"라고 함께 전달하세요.');
      if(step.after) lines.push('바로 앞 단계에서 당신이 끝낸 작업의 결과도 요청 내용에 요약해 포함하세요.');
    }
    lines.push('명령: '+command,'','제목: '+plan.subject,'내용:',plan.body);
    const result=await deliver(plan.src.sessionId,lines.join('\n'));
    if(result.error && !result.uncertain) return result;
    if(result.uncertain) result.error='전송 여부를 확인하지 못했습니다. 다시 보내지 마세요. 지시 추적에서 도착 여부를 자동으로 확인합니다.';
    const intent={id:'intent:'+randomUUID(),marker,requestId:result.requestId,at,stage:result.uncertain?'uncertain':'requested',
      src:plan.src.sessionId,dst:plan.dst.sessionId,sender:plan.src.botId,recipient:plan.dst.botId,
      kind:plan.kind,subject:plan.subject,body:plan.body,flow:!!step};
    intents.push(intent);
    return {...result,intent};
  }
  const outcome=({error,uncertain})=>error?{error,uncertain}:{ok:true};

  const delegate=input=>once(input?.operation,async()=>{
    const plan=await prepare(input);
    return plan.error?plan:outcome(await issue(plan));
  });
  /** Repeat an instruction that is known not to have produced a request. */
  const retry=input=>once(input?.operation,async()=>{
    settle(read());
    const old=intents.find(i=>i.id===input.id);
    if(!old || old.flow || old.matched || !['missed','absent'].includes(old.stage))
      return {error:'다시 지시할 수 없는 항목입니다. 새로고침 후 확인하세요.'};
    const plan=await prepare({...old,src:{botId:old.sender,sessionId:old.src},dst:{botId:old.recipient,sessionId:old.dst}});
    if(plan.error) return plan;
    const result=await issue(plan);
    if(result.intent) intents=intents.filter(i=>i!==old);
    return outcome(result);
  });
  const dismiss=input=>once(input?.operation,async()=>{
    // A matched intent still owns its request, so only unmatched ones go.
    intents=intents.filter(i=>i.id!==input.id || i.matched || i.flow && flow?.status==='running');
    return {ok:true};
  });

  async function receiver(id) {
    const request=read().requests.find(r=>r.id===id);
    if(!request || request.outcome!=='pending') return {error:'이미 끝났거나 찾을 수 없는 요청입니다.'};
    if(!/^[\w:-]+$/.test(request.id) || !request.dst || !request.recipient)
      return {error:'받은 세션을 확인할 수 없습니다. 그래프에서 숨길 수는 있습니다.'};
    const target=await chat(request.recipient,request.dst);
    if(!target || target.closed) return {error:'받은 세션이 종료되었습니다. 그래프에서 숨길 수는 있습니다.'};
    return {request,target};
  }
  const cancel=input=>once(input?.operation,async()=>{
    if(now()-canceling.get(input.id)<SILENT) return {error:'이미 취소를 요청했습니다. 15분 동안 회신이 없으면 다시 요청할 수 있습니다.'};
    const {error,request,target}=await receiver(input.id);
    if(error) return {error};
    const {agents}=await invoke('agent','list');
    const working=agents.some(a=>a.orcaSessionId===target.id && a.state==='working');
    const result=await deliver(target.id,[
      '[Doing Graph] 사용자가 아래 요청을 취소했습니다.'+(canceling.has(request.id)?' (다시 알림)':''),
      '요청 ID: '+request.id,
      '제목: '+(oneLine(request.subject)||'제목 없음'),'',
      '이 요청에 대한 작업만 중단하세요. 다른 작업은 계속하고, 이미 바꾼 내용은 되돌리지 마세요.',
      '그다음 진행된 내용과 함께 취소되었다고 한 번 회신해 요청을 닫으세요.',
      '명령: orca orchestration reply --id '+request.id+' --body <내용>'
    ].join('\n'),working);
    if(!result.error || result.uncertain) canceling.set(request.id,now());
    return outcome(result);
  });
  const nudge=input=>once(input?.operation,async()=>{
    if(now()-nudged.get(input.id)<HOUR) return {error:'최근 1시간 안에 이미 재촉했습니다.'};
    if(canceling.has(input.id)) return {error:'취소를 요청한 항목입니다.'};
    const {error,request,target}=await receiver(input.id);
    if(error) return {error};
    const result=await deliver(target.id,[
      '[Doing Graph] 아래 요청이 아직 회신되지 않았습니다. 사용자가 확인을 요청했습니다.',
      '요청 ID: '+request.id,
      '제목: '+(oneLine(request.subject)||'제목 없음'),'',
      '이미 끝났거나 더 진행할 수 없다면 결과나 이유를 한 번 회신해 닫으세요. 아직 남은 작업이 있으면 마친 뒤 회신하세요.',
      '명령: orca orchestration reply --id '+request.id+' --body <내용>'
    ].join('\n'));
    if(!result.error || result.uncertain) nudged.set(request.id,now());
    return outcome(result);
  });

  const stopWorker=input=>once(input?.operation,async()=>{
    const worker=read().workers.find(w=>w.id===input.id);
    if(!isId(worker?.id) || !['pending','dispatched'].includes(worker.status))
      return {error:'이미 끝났거나 찾을 수 없는 워커입니다.'};
    try { await send('orchestration','worker-stop','--dispatch',worker.id); }
    catch(error) {
      const known=refusal(error);
      return {error:known?'워커를 중지하지 못했습니다. ('+oneLine(known.code)+')':
        '워커 중지 여부를 확인하지 못했습니다. Orca에서 워커 상태를 확인하세요.'};
    }
    return {ok:true};
  });

  /** Tie each accepted instruction to the one real request it produced. */
  function settle(records) {
    const claimed=new Set(intents.map(i=>i.matched).filter(Boolean));
    for(const intent of intents) {
      if(intent.matched) continue;
      // SQLite records whole seconds. One request settles only one intent.
      const sent=records.requests.filter(r=>!claimed.has(r.id) && r.src===intent.src && r.dst===intent.dst &&
        r.kind===intent.kind && utc(r.at)>=intent.at-1000).sort((a,b)=>utc(a.at)-utc(b.at))[0];
      if(!sent) continue;
      claimed.add(sent.id);
      intent.matched=sent.id;
      delete intent.body;
    }
    // Matched intents stay for a day: they still own their request.
    intents=intents.filter(i=>now()-i.at<=DAY);
    for(const r of records.requests) if(r.outcome!=='pending') {canceling.delete(r.id);nudged.delete(r.id);}
    for(const map of [canceling,nudged]) for(const [id,at] of map) if(now()-at>7*DAY) map.delete(id);
  }

  /** Did the source chat get the instruction, and did its turn end? */
  async function inspect(intent) {
    let ended=false;
    if(intent.requestId) {
      const result=await invoke('agent','wait',intent.requestId,'--timeout','1');
      if(['refused','fenced'].includes(result?.status)) intent.stage='missed';
      if(result?.status==='done') ended=true;
    }
    if(!ended && intent.stage!=='missed') {
      const at=await chat(intent.sender,intent.src);
      const idle=at?.lastTurn?.state==='settled';
      if(at?.lastAsked?.includes('#'+intent.marker)) {
        if(['uncertain','absent'].includes(intent.stage)) intent.stage='requested';
        ended=idle;
      } else if(intent.stage==='uncertain' && idle && now()-intent.at>2*MINUTE) intent.stage='absent';
      else if(!at || at.closed) intent.stage='missed';
    }
    intent.ended=ended?intent.ended || now():undefined;
    if(ended && now()-intent.ended>=SETTLE) intent.stage='missed';
  }

  function pause(step,note) {
    if(step) {step.state='failed';step.note=note;}
    flow.status='paused';flow.note=note;
    notify('작업 흐름이 멈췄습니다',(step?.subject?step.subject+' · ':'')+note);
  }
  async function advance(records) {
    if(flow?.status!=='running') return;
    const active=flow;
    if(now()-flow.resumed>DAY) {pause(null,'24시간이 지나 멈췄습니다.');return;}
    for(const step of flow.steps) {
      if(step.state!=='sent') continue;
      const intent=intents.find(i=>i.id===step.intent);
      step.request??=intent?.matched;
      const result=records.requests.find(r=>r.id===step.request)?.outcome;
      if(FINISHED.includes(result)) step.state='answered';
      else if(BROKEN.includes(result)) {pause(step,'받은 봇이 회신하지 않고 끝냈습니다.');return;}
      else if(!step.request && (!intent || ['missed','absent'].includes(intent.stage))) {
        pause(step,'보내는 봇이 요청을 전달하지 않았습니다.');return;
      }
    }
    if(flow.steps.every(s=>s.state==='answered')) {
      flow.status='done';flow.note=undefined;
      notify('작업 흐름을 마쳤습니다',flow.steps.length+'단계 완료');
      return;
    }
    const {needs}=planFlow(flow.steps);
    for(const [i,step] of flow.steps.entries()) {
      if(step.state!=='waiting' || !needs[i].every(n=>flow.steps[n].state==='answered')) continue;
      // Record the attempt first: a crash must never send the step twice.
      step.state='sending';
      await save();
      const plan=await prepare(step).catch(()=>({error:'Orca에 연결할 수 없습니다.'}));
      if(flow!==active || flow.status!=='running') {step.state='waiting';return;}
      const result=plan.error?plan:await issue(plan,{after:needs[i].length>0});
      if(!result.intent) {pause(step,result.error);return;}
      step.state='sent';step.intent=result.intent.id;
      if(flow!==active || flow.status!=='running') return;
    }
  }

  const running=()=>flow?.status==='running' || intents.some(i=>!i.matched && ['requested','uncertain'].includes(i.stage));
  /** Follow up on open instructions and move the flow on. Safe to call often. */
  function tick() {
    return ticking??=(async()=>{
      await load();
      if(running()) {
        const records=read();
        // Without requests, a missing one proves nothing.
        if(!records.warnings.some(w=>/요청|orchestration/.test(w))) {
          settle(records);
          for(const intent of intents) {
            if(intent.matched || !['requested','uncertain'].includes(intent.stage) || now()-(intent.checked||0)<CHECK) continue;
            intent.checked=now();
            try { await inspect(intent); } catch { continue; }
            if(intent.stage==='missed' && !intent.flow) notify('위임이 전달되지 않았습니다',intent.subject);
          }
          await advance(records);
        }
      }
      status(summary());
      await save();
    })().catch(()=>{}).finally(()=>{ticking=null;});
  }
  function summary() {
    const open=intents.filter(i=>!i.matched);
    return {active:open.filter(i=>i.stage==='requested').length,
      attention:open.filter(i=>i.stage!=='requested' && !i.flow).length+(flow?.status==='paused'?1:0),
      flow:flow?.status==='running'?[flow.steps.filter(s=>s.state==='answered').length,flow.steps.length]:null};
  }

  const control=input=>once(input?.operation,async()=>{
    const {action}=input;
    if(action==='start') {
      if(flow && ['running','paused'].includes(flow.status)) return {error:'진행 중인 흐름을 먼저 마치거나 중지하세요.'};
      if(!Array.isArray(input.steps) || !input.steps.length || input.steps.length>STEPS)
        return {error:'흐름은 1~'+STEPS+'단계로 만들 수 있습니다.'};
      const steps=[];
      for(const [i,raw] of input.steps.entries()) {
        const plan=await prepare(raw);
        if(plan.error) return {error:(i+1)+'단계: '+plan.error};
        const {src,dst,kind,subject,body}=plan;
        steps.push({src,dst,kind,subject,body,state:'waiting'});
      }
      const order=planFlow(steps);
      if(order.error) return order;
      flow={id:randomUUID(),status:'running',at:now(),resumed:now(),steps};
    } else if(!flow) return {error:'실행 중인 흐름이 없습니다.'};
    else if(action==='stop') {
      if(['running','paused'].includes(flow.status)) {flow.status='stopped';flow.note=undefined;}
    } else if(action==='clear') {
      if(flow.status==='running') return {error:'먼저 흐름을 중지하세요.'};
      flow=null;
    } else if(['resume','skip'].includes(action) && flow.status==='paused') {
      for(const s of flow.steps) if(s.state==='failed') {
        if(action==='skip') s.state='answered';
        else Object.assign(s,{state:'waiting',intent:undefined,request:undefined});
        s.note=undefined;
      }
      flow.status='running';flow.note=undefined;flow.resumed=now();
    } else return {error:'지금은 할 수 없는 작업입니다.'};
    void tick();
    return {ok:true};
  });

  /** Overlay instructions Orca has accepted until the bot's own mail appears. */
  function overlay(records) {
    settle(records);
    return {...records,requests:[
      ...intents.filter(i=>!i.matched).map(({id,src,dst,sender,recipient,kind,subject,stage,at})=>
        ({id,src,dst,sender,recipient,kind,subject,outcome:stage,at})),
      ...records.requests.map(r=>{
        const at=canceling.get(r.id);
        if(at===undefined && !nudged.has(r.id)) return r;
        return {...r,canceling:at!==undefined || undefined,silent:now()-at>=SILENT || undefined,nudged:nudged.has(r.id) || undefined};
      })
    ]};
  }
  /** What the panel lists. Instruction bodies stay in the worker. */
  function tracking() {
    return {
      intents:intents.filter(i=>!i.matched).map(({id,src,dst,kind,subject,stage,at,flow})=>({id,src,dst,kind,subject,stage,at,flow})),
      flow:flow && {id:flow.id,status:flow.status,note:flow.note,at:flow.at,steps:flow.steps.map(s=>
        ({src:s.src.sessionId,dst:s.dst.sessionId,kind:s.kind,subject:s.subject,state:s.state,note:s.note}))}
    };
  }
  return {delegate,retry,dismiss,cancel,nudge,stopWorker,control,overlay,tracking,tick,load};
}
