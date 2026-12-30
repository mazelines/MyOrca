"use strict";
const GraphLayout=(()=>{
  const CARD=244, HEIGHT=118, GAP=80, ROW=164, PAD=56, LIMIT=6000;
  const titleOf=narrow=>narrow?60:46;
  /** Keep a dragged card inside its group's frame, below the title. */
  function clamp(x,y,narrow) {
    return [Math.round(Math.min(narrow?PAD*2-12:LIMIT,Math.max(12,x))),
      Math.round(Math.min(LIMIT,Math.max(titleOf(narrow)+10,y)))];
  }
  // `pins` holds card positions the person chose, relative to the frame, so
  // that a group moving up or down carries its cards along.
  function layout(sections,narrow,pins=new Map()) {
    // A shared grid keeps vertical routing lanes clear across rows and groups.
    const largest=Math.max(1,...sections.filter(s=>!s.folded).map(s=>s.nodes.length));
    const columns=narrow?1:Math.max(2,Math.min(7,Math.ceil(Math.sqrt(largest*1.35))));
    let width=PAD*2+columns*(CARD+GAP)-GAP;
    const positions=new Map(),frames=[];
    let y=0;
    for(const section of sections) {
      const nodes=[...section.nodes].sort((a,b)=>b.degree-a.degree || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
      const title=titleOf(narrow);
      const rows=Math.ceil(nodes.length/columns);
      let height=section.folded?title:title+rows*ROW;
      const frame={section,y,height,width};
      frames.push(frame);
      if(section.folded) positions.set(section.key,{x:PAD,y:y+height/2,w:width-2*PAD,folded:true});
      else {
        // High degree sessions sit near the middle. Fill shorter rows evenly.
        const slots=[];
        for(let row=0;row<rows;row++) {
          const count=Math.min(columns,nodes.length-row*columns);
          for(let col=0;col<count;col++) {
            const c=col+Math.floor((columns-count)/2);
            slots.push({row,c,rank:Math.abs(c-(columns-1)/2)+Math.abs(row-(rows-1)/2)});
          }
        }
        if(!narrow) slots.sort((a,b)=>a.rank-b.rank);
        const place=(n,x,dy)=>{
          positions.set(n.id,{x,y:y+dy,w:CARD,section:section.id});
          width=Math.max(width,x+CARD+PAD);
          height=Math.max(height,dy+HEIGHT+28);
        };
        const taken=[];
        for(const n of nodes) if(pins.has(n.id)) {
          const at=clamp(...pins.get(n.id),narrow);
          taken.push(at);place(n,...at);
        }
        const at=({row,c})=>[PAD+c*(CARD+GAP),title+22+row*ROW];
        const free=slot=>{
          const [x,dy]=at(slot);
          return !taken.some(([a,b])=>Math.abs(a-x)<CARD && Math.abs(b-dy)<HEIGHT);
        };
        // Only a card whose own slot is covered moves; the others stay put.
        const displaced=[], used=new Set();
        nodes.forEach((n,i)=>{
          if(pins.has(n.id)) return;
          if(free(slots[i])) {used.add(i);place(n,...at(slots[i]));}
          else displaced.push(n);
        });
        for(let i=0;displaced.length;i++) {
          const slot=slots[i] || {row:rows+Math.floor((i-slots.length)/columns),c:(i-slots.length)%columns};
          if(!used.has(i) && free(slot)) place(displaced.shift(),...at(slot));
        }
      }
      y+=height+18;
    }
    for(const frame of frames) {
      frame.width=width;
      if(frame.section.folded) positions.get(frame.section.key).w=width-2*PAD;
    }
    return {positions,frames,width,height:Math.max(0,y-18)};
  }

  function route(a,b,width,reverse,order,key='') {
    const ay=a.y+(a.folded?0:69),by=b.y+(b.folded?0:69);
    const lane=reverse?(order?7:-7):0;
    const outer=a.folded || b.folded || a.section!==b.section || Math.abs(by-ay)>ROW*2;
    const side=outer?(by>=ay?1:-1):a.x===b.x?(a.x<width/2?-1:1):Math.sign(b.x-a.x);
    const start=a.x+(side===1?a.w:0);
    if(a===b) return 'M '+start+' '+ay+' c '+side*53+' -55 '+side*53+' 55 0 12';
    if(outer) {
      // Cross-group links use the outer gutters. Run to the gutter along
      // the horizontal space above a card, never through another session.
      const channel=Array.from(key).reduce((n,c)=>(n*31+c.charCodeAt(0))%31,0);
      const gap=7+channel;
      const x=side>0?width-gap:gap;
      const join=(p,cy)=>{
        const end=p.x+(side>0?p.w:0), dx=end+side*(25+lane);
        return p.folded?[[end,cy],[x,cy]]:[[end,cy],[dx,cy],[dx,p.y-11-lane],[x,p.y-11-lane]];
      };
      return 'M '+[...join(a,ay),...join(b,by).reverse()].map(p=>p.join(' ')).join(' L ');
    }
    const same=a.x===b.x;
    const end=b.x+((same?side>0:side<0)?b.w:0);
    if(same || Math.abs(a.x-b.x)<=CARD+GAP) {
      const d=same?side*(39+lane):side*39;
      return 'M '+start+' '+ay+' C '+(start+d)+' '+(ay+lane*2)+' '+(end+(same?d:-d))+' '+(by+lane*2)+' '+end+' '+by;
    }
    return 'M '+start+' '+ay+' h '+side*30+' V '+(a.y-12+lane)+' H '+(end-side*30)+' V '+by+' H '+end;
  }
  return {layout,route,clamp};
})();
