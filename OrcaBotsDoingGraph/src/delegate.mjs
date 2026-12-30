import {randomUUID} from 'node:crypto';

const DAY=86400000, SUBJECT=160, BODY=8000;
const clean=(value,limit)=>typeof value==='string' ? value.replace(/\r\n?/g,'\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g,'').trim().slice(0,limit+1) : '';
const oneLine=value=>String(value||'').replace(/[\s"`]+/g,' ').trim().slice(0,120);
const utc=value=>typeof value==='number'?value:Date.parse(String(value).replace(' ','T')+(/Z|[+-]\d\d:\d\d$/.test(value)?'':'Z'));

/** A refusal Orca proves had no effect may be retried. Anything else may have
 * been delivered, so the person must look before sending it again. */
function failure(error) {
  let reply;
  try { reply=JSON.parse(error?.stdout); } catch { /* Timeout or killed CLI. */ }
  if(reply?.ok===false && reply.error?.data?.effectsApplied===false)
    return {error:'Orca가 메시지를 받지 않았습니다. 채팅이 열려 있는지 확인하세요. ('+oneLine(reply.error.code)+')'};
  return {error:'전송 여부를 확인하지 못했습니다. 다시 보내기 전에 해당 봇의 채팅을 확인하세요.',uncertain:true};
}

/**
 * Orca has no command that delegates in another bot's name, or withdraws a
 * request. Ask the bots in their own chats, as the person would, so they send
 * and settle the mail themselves. Never forge a sender or write Orca's data.
 */
export function createDelegator({invoke, send, read, now=Date.now}) {
  const intents=[], canceling=new Map(), operations=new Map();

  function once(operation,run) {
    if(typeof operation!=='string' || !/^[\w-]{8,64}$/.test(operation)) return {error:'잘못된 요청입니다.'};
    if(!operations.has(operation)) {
      operations.set(operation,run().catch(()=>({error:'Orca에 연결할 수 없습니다. 메시지를 보내지 않았습니다.'})));
      if(operations.size>200) operations.delete(operations.keys().next().value);
    }
    return operations.get(operation);
  }
  async function deliver(session,text,steer=false) {
    try { await send('agent','send',session,text,...(steer?['--now']:[])); }
    catch(error) { return failure(error); }
  }
  async function chat(botId,sessionId) {
    const {chats}=await invoke('bot','chats','--bot',botId,'--all');
    return chats.find(c=>c.id===sessionId);
  }
  function groupOf(groups,sessionId) {
    return groups.find(g=>g.members.some(m=>m.sessionId===sessionId))?.id;
  }

  function delegate(input) {
    return once(input?.operation,async()=>{
      const {src,dst,kind}=input;
      const subject=clean(input.subject,SUBJECT).replace(/\s+/g,' ').slice(0,SUBJECT), body=clean(input.body,BODY);
      if(![src?.botId,src?.sessionId,dst?.botId,dst?.sessionId].every(v=>typeof v==='string' && v && !v.startsWith('-')))
        return {error:'봇 세션을 선택하세요.'};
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
      const command='orca orchestration send --to "bot:'+to.id+'" --type '+kind+
        (group || target.home?'':' --chat "'+target.id+'"')+' --subject <제목> --body-file <파일>';
      const verb=kind==='handoff'?'위임':'질문';
      const failed=await deliver(from.id,[
        '[Doing Graph] 사용자가 그래프에서 작업 '+verb+'을 지정했습니다.',
        '아래 내용을 봇 "'+oneLine(to.name)+'"에게 '+verb+'해 주세요. 직접 수행하지 말고 한 번만 보내세요.',
        '명령: '+command,'',
        '제목: '+subject,'내용:',body
      ].join('\n'));
      if(failed && !failed.uncertain) return failed;
      intents.push({id:'intent:'+randomUUID(),src:from.id,dst:target.id,sender:src.botId,recipient:dst.botId,
        kind,subject,outcome:'requested',at:now()});
      return failed || {ok:true};
    });
  }

  function cancel(input) {
    return once(input?.operation,async()=>{
      const request=read().requests.find(r=>r.id===input.id);
      if(!request || request.outcome!=='pending') return {error:'이미 끝났거나 찾을 수 없는 요청입니다.'};
      if(!/^[\w:-]+$/.test(request.id) || !request.dst || !request.recipient)
        return {error:'받은 세션을 확인할 수 없어 취소를 요청할 수 없습니다. 그래프에서 숨길 수는 있습니다.'};
      if(canceling.has(request.id)) return {error:'이미 취소를 요청했습니다.'};
      const target=await chat(request.recipient,request.dst);
      if(!target || target.closed) return {error:'받은 세션이 종료되어 취소를 요청할 수 없습니다. 그래프에서 숨길 수는 있습니다.'};
      const {agents}=await invoke('agent','list');
      const working=agents.some(a=>a.orcaSessionId===target.id && a.state==='working');
      const failed=await deliver(target.id,[
        '[Doing Graph] 사용자가 아래 요청을 취소했습니다.',
        '요청 ID: '+request.id,
        '제목: '+(oneLine(request.subject)||'제목 없음'),'',
        '이 요청에 대한 작업만 중단하세요. 다른 작업은 계속하고, 이미 바꾼 내용은 되돌리지 마세요.',
        '그다음 진행된 내용과 함께 취소되었다고 한 번 회신해 요청을 닫으세요.',
        '명령: orca orchestration reply --id '+request.id+' --body <내용>'
      ].join('\n'),working);
      if(failed && !failed.uncertain) return failed;
      canceling.set(request.id,now());
      return failed || {ok:true};
    });
  }

  /** Overlay instructions Orca has accepted until the bot's own mail appears. */
  function overlay(records) {
    const claimed=new Set();
    for(const r of records.requests) if(r.outcome!=='pending') canceling.delete(r.id);
    // A chat may never answer. Let the person ask again the next day.
    for(const [id,at] of canceling) if(now()-at>DAY) canceling.delete(id);
    for(let i=0;i<intents.length;i++) {
      const intent=intents[i];
      // SQLite records whole seconds. One request settles only one intent.
      const sent=records.requests.filter(r=>!claimed.has(r.id) && r.src===intent.src && r.dst===intent.dst &&
        r.kind===intent.kind && utc(r.at)>=intent.at-1000).sort((a,b)=>utc(a.at)-utc(b.at))[0];
      if(sent) claimed.add(sent.id);
      if(sent || now()-intent.at>DAY) intent.done=true;
    }
    // Keep settled intents for a day: they still own the request they matched.
    for(let i=intents.length-1;i>=0;i--) if(now()-intents[i].at>DAY) intents.splice(i,1);
    return {...records,requests:[
      ...intents.filter(i=>!i.done).map(({done,...intent})=>intent),
      ...records.requests.map(r=>canceling.has(r.id)?{...r,canceling:true}:r)
    ]};
  }
  return {delegate,cancel,overlay};
}
