export function start(){
  if (!orca.document) throw Error('editor required')
  return orca.document.session<string>()
}

export function parseScene(value:string){
  const data = value.trim() ? JSON.parse(value) : {version:1,yaw:0,pitch:0.12,distance:5}
  if(data?.models!==undefined && (!Array.isArray(data.models)||!data.models.length||
    data.models.some((m:unknown)=>m!=='male'&&m!=='female'))) throw Error('Invalid model list')
  if (data?.version!==1 || ![data.yaw,data.pitch,data.distance].every(Number.isFinite)
      || Math.abs(data.pitch)>1.3 || data.distance<.35 || data.distance>50) throw Error('Invalid pose document')
  const vec=(v:unknown,n=3)=>Array.isArray(v)&&v.length===n&&v.every(Number.isFinite)
  if(data.center!==undefined&&!vec(data.center))throw Error('Invalid view')
  if(data.actors!==undefined){
    if(!Array.isArray(data.actors))throw Error('Invalid actors')
    const ids=new Set()
    for(const a of data.actors){
      if(!a||typeof a.id!=='string'||ids.has(a.id)||typeof a.type!=='string'||
         !/^(male|female|fbx:[a-f0-9]{64})$/.test(a.type)||!vec(a.p)||
         (a.anchor!==undefined&&!vec(a.anchor))||
         !Number.isFinite(a.size)||a.size<.05||a.size>20||!Number.isFinite(a.yaw)||
         !Array.isArray(a.q)||!a.q.every((q:unknown)=>vec(q,4))||
         !Array.isArray(a.pins)||!a.pins.every((p:unknown)=>Array.isArray(p)&&
           Number.isInteger(p[0])&&p[0]>=0&&p[0]<a.q.length&&vec(p[1]))) throw Error('Invalid actor')
      ids.add(a.id)
    }
  }
  return data
}
