"use strict";
// Suggest who could take a task, from what Orca already shows: each bot's
// stated role, the requests it has answered, and how much is waiting on it.
const GraphAdvise=(()=>{
  const {resolve}=GraphModel;
  // Two-letter pieces match Korean words whatever particle follows them.
  function pieces(text) {
    const out=new Set();
    for(const word of String(text||'').toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu)||[])
      for(let i=0;i<Math.max(1,word.length-1);i++) out.add(word.slice(i,i+2));
    return out;
  }
  /** One receiver per bot: the seat in the same group, else its home chat. */
  function receivers(from,index) {
    const best=new Map();
    for(const n of index.values()) {
      if(n.botId===from.botId || !resolve(from,n,index).to) continue;
      const rank=n.group && n.group===from.group?0:n.home?1:2;
      if(!best.has(n.botId) || rank<best.get(n.botId).rank) best.set(n.botId,{n,rank});
    }
    return [...best.values()].map(b=>b.n);
  }
  function rank(from,text,view,roles=[]) {
    const role=new Map(roles.map(r=>[r.id,r.specialty])), load=new Map(), past=new Map();
    for(const n of view.index.values()) {
      const l=load.get(n.botId)||{pending:0,working:false};
      l.pending+=n.pending;l.working||=n.state==='working';
      load.set(n.botId,l);
    }
    for(const e of view.edges) for(const r of e.history) if(r.outcome==='answered' && r.subject) {
      const bot=view.index.get(e.dst)?.botId;
      if(bot) past.set(bot,(past.get(bot)||'')+' '+r.subject);
    }
    const list=receivers(from,view.index).map(node=>({node,specialty:role.get(node.botId)||'',...load.get(node.botId),
      own:pieces(node.name+' '+(role.get(node.botId)||'')),done:pieces(past.get(node.botId))}));
    // A piece most bots share, such as "작업", says little about any of them.
    const words=[...pieces(text)].map(w=>{
      const found=list.filter(c=>c.own.has(w) || c.done.has(w)).length;
      return [w,found?Math.log(1+list.length/found):0];
    });
    const total=words.reduce((s,[,v])=>s+v,0) || 1;
    for(const c of list) {
      c.match=words.reduce((s,[w,v])=>s+(c.own.has(w)?v:c.done.has(w)?v*.6:0),0)/total;
      c.score=c.match-Math.min(.25,c.pending*.05)-(c.working?.05:0);
    }
    return list.sort((a,b)=>b.score-a.score || a.pending-b.pending || a.node.name.localeCompare(b.node.name));
  }
  return {rank,receivers};
})();
