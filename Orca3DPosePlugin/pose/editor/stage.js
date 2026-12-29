import * as T from '../vendor/three.module.js'
import {GLTFLoader} from '../vendor/GLTFLoader.js'
import {library,instance} from './library.js'
import {rigFor,fullBody} from './rig.js'
import {ui} from './ui.js'

const V=T.Vector3,Q=T.Quaternion,deg=T.MathUtils.radToDeg,rad=T.MathUtils.degToRad
const position=o=>o.getWorldPosition(new V())
const blank=(type,x=0)=>({id:crypto.randomUUID(),type,p:[x,0,0],yaw:0,size:1,q:[],pins:[]})
const options=(el,items)=>el.replaceChildren(...Array.from(items).map(([key,label])=>new Option(label,key)))
const $=id=>document.getElementById(id)

export async function mount(initial,doc,parseScene){
  document.body.innerHTML=ui
  const area=document.querySelector('main'),notice=$('notice')
  const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true})
  const canvas=renderer.domElement,overlay=document.createElement('canvas')
  overlay.id='overlay'
  area.append(canvas,overlay)
  const ctx=overlay.getContext('2d')
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(36,1,.05,100)
  scene.background=new T.Color(0x202b3c)
  scene.add(new T.GridHelper(20,40,0x547081,0x334457),new T.HemisphereLight(0xf4faff,0x8998ad,2))
  const key=new T.DirectionalLight(0xffffff,2.4)
  key.position.set(4,6,3);scene.add(key)
  const loader=new GLTFLoader(),sources=new Map(),names=new Map([['female','여성'],['male','남성']])
  let db
  $('status').textContent='불러오는 중'
  await Promise.all([...names.keys()].map(async id=>{
    sources.set(id,(await loader.loadAsync(new URL('../models/'+id+'.glb',import.meta.url).href)).scene)
  }))
  const label=type=>names.get(type)||'누락 · '+type.slice(4,10)
  try{
    db=await library()
    for(const file of await db.list())names.set(file.id,file.name+' · '+file.id.slice(4,10))
  }catch{notice.textContent='로컬 저장소를 열 수 없습니다.'}
  let state,selected=-1,joint=-1,mode='ik',drag=null,valid=true,busy=false,epoch=0
  const actors=[],roots=[],arms=[],past=[],future=[]
  const current=()=>actors[selected],rig=()=>current()?.rig
  const writable=()=>valid&&!busy&&!doc?.readOnly
  const snapshot=()=>JSON.stringify(state)
  let last=''
  function save(index){
    const a=actors[index]
    if(!a?.rig)return
    const {root,joints,pins}=a.rig
    Object.assign(state.actors[index],{p:root.position.toArray(),size:root.scale.x,yaw:root.rotation.y,
      q:joints.map(o=>o.quaternion.toArray()),pins:[...pins].map(([i,v])=>[i,v.toArray()])})
  }
  function commit(){
    if(!writable())return
    save(selected)
    const now=snapshot()
    if(now===last)return
    past.push(last);if(past.length>40)past.shift()
    future.length=0;last=now;doc?.change(now);buttons()
  }
  function detach(){
    for(const a of actors){
      scene.remove(a.root)
      a.mats.forEach(m=>m.dispose())
      a.root.traverse(o=>{if(o.isSkinnedMesh)o.skeleton.dispose()})
    }
    actors.length=roots.length=arms.length=0
  }
  function populate(index){
    detach()
    state.actors.forEach((data,i)=>{
      const source=sources.get(data.type)
      const a=source?instance(source):{root:new T.Group(),mats:[]}
      const {root}=a
      root.position.fromArray(data.p);root.scale.setScalar(data.size);root.rotation.y=data.yaw
      root.traverse(o=>{if(o.isMesh)o.userData.index=i})
      if(source){
        a.rig=rigFor(root,data.type.startsWith('fbx:'))
        const {joints,pins}=a.rig
        joints.forEach((o,k)=>{if(data.q[k])o.quaternion.fromArray(data.q[k]).normalize()})
        for(const [k,p] of data.pins)if(joints[k])pins.set(k,new V().fromArray(p))
      }
      actors.push(a);roots.push(root)
      arms.push(root.getObjectByName('Shoulder_L'),root.getObjectByName('Shoulder_R'))
      scene.add(root)
    })
    options($('actors'),[[-1,'개체 선택'],...state.actors.map((a,i)=>[i,(i+1)+' · '+label(a.type)])])
    options($('model'),names)
    select(index)
  }
  async function load(data,index=-1){
    const token=++epoch
    drag=null;busy=true
    const types=data.models??['female','male','female']
    data.actors??=types.map((type,i)=>blank(type,(i-(types.length-1)/2)*.92))
    delete data.models
    for(const {type} of data.actors)if(!sources.has(type)&&db&&names.has(type)){
      try{sources.set(type,await db.read(type))}catch{names.delete(type)}
    }
    if(token!==epoch)return
    state=data;last=snapshot();busy=false;valid=true
    if(data.actors.some(a=>!sources.has(a.type)))notice.textContent='누락된 FBX 원본을 다시 등록하세요.'
    populate(Math.min(index,actors.length-1))
  }
  function history(from,to){
    if(!writable()||!from.length)return
    to.push(last)
    const text=from.pop()
    doc?.change(text);load(JSON.parse(text),selected)
  }
  $('undo').onclick=()=>history(past,future)
  $('redo').onclick=()=>history(future,past)
  function select(i,k=0){
    selected=i;const r=rig()
    joint=r?.joints.length?Math.min(k,r.joints.length-1):-1
    $('actors').value=String(i)
    $('model').value=state.actors[i]?.type??''
    options($('joint'),r?.joints.map((o,n)=>[n,(n+1)+' · '+(o.name||'Bone')])??[])
    $('joint').value=String(joint)
    buttons();render()
  }
  function buttons(){
    const r=rig(),lock=!writable(),none=joint<0
    for(const el of document.querySelectorAll('#tools button,#tools input,#tools select'))el.disabled=lock||!r
    $('actors').disabled=busy
    $('focus').disabled=!r||busy
    for(const id of ['remove','model'])$(id).disabled=lock||selected<0
    for(const id of ['joint','ik','fk','pin','neutral','rest','feet','clear'])$(id).disabled=lock||none
    $('undo').disabled=lock||!past.length;$('redo').disabled=lock||!future.length
    $('add').disabled=lock;$('import').disabled=lock||!db
    $('ik').classList.toggle('active',mode==='ik')
    $('fk').classList.toggle('active',mode==='fk')
    $('pin').textContent=r?.pins.has(joint)?'고정 해제':'위치 고정'
    $('angles').hidden=none||mode==='ik'
    $('transform').hidden=!r
    $('hint').textContent=none?(selected<0?'마네킹을 선택하세요.':'본 없는 모델 · 개체 변환만 지원'):mode==='ik'?
      '점을 끌어 포즈를 조정하세요. 주황색은 고정점입니다.':'기본 자세 기준 로컬 회전 · 고정점은 IK에서만 적용'
    if(!r)return
    ;[...r.root.position.toArray(),deg(r.root.rotation.y),r.root.scale.x].forEach((v,i)=>field(i,v))
    if(!none){
      const e=new T.Euler().setFromQuaternion(r.rest[joint].clone().invert().multiply(r.joints[joint].quaternion))
      ;[e.x,e.y,e.z].forEach((v,i)=>field(5+i,deg(v)))
    }
  }
  function field(i,v){
    const input=$('f'+i)
    input.value=String(+v.toFixed(3))
    if(i>=5)input.nextSibling.textContent=Math.round(v)+'°'
  }
  ;['X','Y','Z','방향 °','크기','X','Y','Z'].forEach((name,i)=>{
    const row=document.createElement('label'),input=document.createElement('input')
    input.id='f'+i;input.type=i<5?'number':'range'
    input.step=i<3?'.05':i===4?'.1':'1'
    if(i>=5){input.min=-180;input.max=180}
    row.append(name,input)
    if(i>=5)row.append(document.createElement('output'))
    $(i<5?'transform':'angles').append(row)
    input.oninput=()=>{
      if(!writable()||!rig()||!Number.isFinite(input.valueAsNumber))return
      const r=rig(),v=input.valueAsNumber
      if(i<5){
        const before=r.root.matrixWorld.clone()
        if(i<3)r.root.position.setComponent(i,v)
        if(i===3)r.root.rotation.y=rad(v)
        if(i===4)r.root.scale.setScalar(T.MathUtils.clamp(v,.05,20))
        r.root.updateMatrixWorld(true)
        const delta=r.root.matrixWorld.clone().multiply(before.invert())
        r.pins.forEach(p=>p.applyMatrix4(delta))
        const data=state.actors[selected]
        if(data.anchor)data.anchor=new V().fromArray(data.anchor).applyMatrix4(delta).toArray()
      }else{
        const e=new T.Euler(...[5,6,7].map(k=>rad(+$('f'+k).value)))
        r.set(joint,r.rest[joint].clone().multiply(new Q().setFromEuler(e)))
        input.nextSibling.textContent=v+'°'
      }
      render()
    }
    input.onchange=()=>{commit();buttons()}
  })
  function append(type){
    const data=blank(type)
    const occupied=state.actors.map(a=>a.p[0])
    while(occupied.some(x=>Math.abs(x-data.p[0])<.8))data.p[0]+=.92
    state.actors.push(data);populate(actors.length);focus();commit()
  }
  options($('library'),names)
  $('import').onclick=()=>$('file').click()
  $('file').onchange=async e=>{
    const file=e.target.files[0];e.target.value=''
    if(!file||!writable())return
    const token=epoch
    busy=true;buttons();notice.textContent='FBX 읽는 중…'
    try{
      const {source,info}=await db.register(file)
      if(token!==epoch)return
      sources.set(info.id,source);names.set(info.id,info.name+' · '+info.id.slice(4,10))
      options($('library'),names);$('library').value=info.id
      busy=false
      const missing=state.actors.findIndex(a=>a.type===info.id)
      if(missing>=0)populate(missing)
      else append(info.id)
      notice.textContent=info.name+' · 스킨 '+info.skins+' · 본 '+info.bones
    }catch(err){notice.textContent='FBX 등록 실패 · '+err.message}
    finally{if(epoch===token){busy=false;buttons()}}
  }
  $('add').onclick=async()=>{
    const type=$('library').value,token=epoch
    try{
      if(!sources.has(type))sources.set(type,await db.read(type))
      if(epoch===token&&writable())append(type)
    }catch{notice.textContent='FBX 원본을 다시 등록하세요.'}
  }
  $('actors').onchange=e=>select(+e.target.value)
  $('model').onchange=async e=>{
    const type=e.target.value,i=selected,token=epoch
    try{
      if(!sources.has(type))sources.set(type,await db.read(type))
      if(token!==epoch||i!==selected||!writable())return
      delete state.actors[i].anchor
      Object.assign(state.actors[i],{type,q:[],pins:[]});populate(i);commit()
    }catch{notice.textContent='모델 교체 실패'}
  }
  $('clone').onclick=()=>{
    const a=structuredClone(state.actors[selected]);a.id=crypto.randomUUID();a.p[0]+=.85;a.pins=[]
    if(a.anchor)a.anchor[0]+=.85
    state.actors.push(a);populate(actors.length);focus();commit()
  }
  $('remove').onclick=()=>{state.actors.splice(selected,1);populate(-1);commit()}
  $('joint').onchange=e=>{joint=+e.target.value;buttons();render()}
  for(const id of ['ik','fk'])$(id).onclick=()=>{mode=id;buttons();render()}
  function toggle(k){
    const r=rig()
    if(r.pins.has(k))r.pins.delete(k)
    else r.pins.set(k,position(r.joints[k]))
    buttons();render();commit()
  }
  $('pin').onclick=()=>toggle(joint)
  $('feet').onclick=()=>{
    const r=rig()
    const feet=r.joints.map((o,i)=>/ankle|foot/i.test(o.name)&&!/toe|end|twist|helper/i.test(o.name)?i:-1).filter(i=>i>=0)
    if(feet.length!==2){notice.textContent='발 본을 각각 선택해 고정하세요.';return}
    for(const i of feet)r.pins.set(i,position(r.joints[i]))
    mode='ik';buttons();render();commit()
  }
  $('clear').onclick=()=>{rig().pins.clear();buttons();render();commit()}
  $('neutral').onclick=()=>{rig().set(joint,rig().rest[joint]);buttons();render();commit()}
  $('rest').onclick=()=>{
    const r=rig();r.joints.forEach((o,i)=>o.quaternion.copy(r.rest[i]))
    const data=state.actors[selected]
    if(data.anchor){r.root.position.fromArray(data.anchor);delete data.anchor}
    r.pins.clear();buttons();render();commit()
  }
  const ray=new T.Raycaster()
  function pick(x,y){
    ray.setFromCamera({x,y},camera)
    for(const root of roots)root.traverse(o=>{if(o.isSkinnedMesh)o.boundingSphere=null})
    const hit=ray.intersectObjects(roots,true)[0]
    return hit?hit.object.userData.index:-1
  }
  const project=p=>{
    const v=p.clone().project(camera)
    return [(1+v.x)*canvas.width/2,(1-v.y)*canvas.height/2,v.z]
  }
  let dots=[]
  function render(clean=false){
    const {yaw,pitch,distance}=state,r=distance*Math.cos(pitch)
    const center=state.center??[0,1,0]
    camera.position.set(Math.sin(yaw)*r,distance*Math.sin(pitch),Math.cos(yaw)*r).add(new V(...center))
    camera.lookAt(...center)
    actors.forEach((a,i)=>a.mats.forEach(m=>m.emissive.setHex(i===selected&&!clean?0x073430:0)))
    renderer.render(scene,camera)
    if(clean)return
    ctx.clearRect(0,0,canvas.width,canvas.height)
    const a=rig()
    dots=a?a.joints.map(o=>project(position(o))):[]
    dots.forEach(([x,y,z],i)=>{
      if(Math.abs(z)>1)return
      const p=dots[a.links[i][0]]
      if(!p)return
      ctx.strokeStyle='#84e6de99';ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(...p.slice(0,2));ctx.stroke()
    })
    dots.forEach(([x,y,z],i)=>{
      if(Math.abs(z)>1)return
      ctx.fillStyle=a.pins.has(i)?'#ffac53':i===joint?'#fff':'#6ce6d6'
      ctx.strokeStyle=i===joint?'#09978f':'#15333f'
      ctx.lineWidth=i===joint?3:1.3
      ctx.beginPath();ctx.arc(x,y,i===joint?7:4.5,0,Math.PI*2);ctx.fill();ctx.stroke()
    })
    $('status').textContent=(doc?.readOnly?'읽기 전용 · ':'')+actors.length+'개'+(a?' · 고정 '+a.pins.size:'')
  }
  function resize(){
    const w=area.clientWidth,h=area.clientHeight
    if(!w||!h)return
    renderer.setSize(w,h,false);overlay.width=w;overlay.height=h
    camera.aspect=w/h;camera.zoom=Math.min(1,camera.aspect/1.02)
    camera.updateProjectionMatrix();render()
  }
  function mouse(e){
    const b=canvas.getBoundingClientRect()
    return [e.clientX-b.left,e.clientY-b.top]
  }
  function cast(x,y){
    ray.setFromCamera({x:x/canvas.width*2-1,y:1-y/canvas.height*2},camera)
    return ray.ray
  }
  canvas.oncontextmenu=e=>e.preventDefault()
  canvas.onpointerdown=e=>{
    if(busy||drag)return
    const [x,y]=mouse(e)
    let nearest=-1,best=11
    dots.forEach(([a,b,z],i)=>{
      const d=Math.hypot(x-a,y-b)
      if(Math.abs(z)<1&&d<best){best=d;nearest=i}
    })
    if(e.button===2){if(nearest>=0&&writable())toggle(nearest);return}
    if(e.isTrusted)canvas.setPointerCapture(e.pointerId)
    const direction=camera.getWorldDirection(new V())
    drag={x,y,yaw:state.yaw,pitch:state.pitch,center:state.center??[0,1,0],pan:e.button===1||e.altKey}
    if(nearest>=0&&!drag.pan&&writable()){
      joint=nearest;$('joint').value=String(joint)
      const o=rig().joints[joint],start=position(o)
      const plane=new T.Plane().setFromNormalAndCoplanarPoint(direction,start)
      const offset=start.clone().sub(cast(x,y).intersectPlane(plane,new V()))
      Object.assign(drag,{start,direction,plane,offset,rotation:o.quaternion.clone(),depth:e.shiftKey})
      buttons();render()
    }
  }
  canvas.onpointermove=e=>{
    if(!drag)return
    const [x,y]=mouse(e),dx=x-drag.x,dy=y-drag.y
    if(!drag.moved&&Math.hypot(dx,dy)<3)return
    drag.moved=true
    if(drag.start){
      const r=rig()
      if(mode==='ik'){
        const target=drag.depth?drag.start.clone().addScaledVector(drag.direction,-dy*state.distance/canvas.height):
          cast(x,y).intersectPlane(drag.plane,new V()).add(drag.offset)
        if(r.pins.has(joint))r.pins.set(joint,target)
        state.actors[selected].anchor??=r.root.position.toArray()
        const error=fullBody(r,joint,target)
        notice.textContent=error>.012?'목표 오차 '+(100*error).toFixed(1)+' cm':''
      }else r.set(joint,drag.rotation.clone().multiply(new Q().setFromEuler(new T.Euler(dy*.01,dx*.01,0))))
    }else if(drag.pan){
      const step=state.distance*.65/(canvas.height*camera.zoom)
      state.center=new V(...drag.center).add(new V(-dx*step,dy*step,0).applyQuaternion(camera.quaternion)).toArray()
    }else{
      state.yaw=drag.yaw-dx*.009;state.pitch=T.MathUtils.clamp(drag.pitch+dy*.009,-1.3,1.3)
    }
    render()
  }
  canvas.onpointerup=e=>{
    if(!drag)return
    canvas.onpointermove(e)
    if(!drag.moved&&!drag.start&&!drag.pan){
      const [x,y]=mouse(e)
      select(pick(2*x/canvas.width-1,1-2*y/canvas.height))
    }else if(drag.moved)commit()
    drag=null;buttons();render()
  }
  canvas.onpointercancel=()=>{if(drag?.moved)commit();drag=null;buttons()}
  canvas.onwheel=e=>{
    e.preventDefault()
    if(!drag&&!busy){state.distance=T.MathUtils.clamp(state.distance*Math.exp(e.deltaY*.001),.35,50);render();commit()}
  }
  function focus(){
    const root=rig().root
    const box=new T.Box3().setFromObject(root,true)
    state.center=box.getCenter(new V()).toArray()
    state.distance=T.MathUtils.clamp(box.getSize(new V()).length()*1.85,.35,50)
    render()
  }
  $('focus').onclick=()=>{focus();commit()}
  $('reset').onclick=()=>{Object.assign(state,{yaw:0,pitch:.12,distance:5,center:[0,1,0]});render();commit()}
  document.onkeydown=e=>{
    if(e.target instanceof HTMLInputElement||drag||busy)return
    if((e.ctrlKey||e.metaKey)&&['z','y'].includes(e.key.toLowerCase())){
      e.preventDefault()
      $(e.shiftKey||e.key.toLowerCase()==='y'?'redo':'undo').click()
    }
  }
  $('png').onclick=async()=>{
    try{
      render(true)
      const blob=new Promise(resolve=>canvas.toBlob(resolve))
      render()
      const result=await orca.files.saveAs({suggestedName:'pose.png',mimeType:'image/png',data:await (await blob).arrayBuffer()})
      notice.textContent=result.status==='saved'?'저장 완료':'저장 취소'
    }catch{notice.textContent='PNG 저장 실패'}
  }
  await load(initial)
  doc?.onReplace(value=>{
    past.length=future.length=0
    try{load(parseScene(value)).catch(()=>{valid=false;buttons();notice.textContent='문서 로드 실패'})}
    catch{epoch++;valid=false;drag=null;buttons();notice.textContent='문서 오류 · 저장 중지'}
  })
  resize();new ResizeObserver(resize).observe(area)
  return {renderer,scene,camera,roots,arms,actors,render,pick,selection:()=>selected}
}

