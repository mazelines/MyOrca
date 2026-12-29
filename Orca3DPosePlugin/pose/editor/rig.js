import * as T from '../vendor/three.module.js'
const V=T.Vector3,Q=T.Quaternion
const axes=[new V(1,0,0),new V(0,1,0),new V(0,0,1)]
const pos=o=>o.getWorldPosition(new V())
export function rigFor(root,custom){
  const joints=[]
  root.traverse(o=>{
    if(custom?(o.isBone&&!o.userData.skinAlias):(!o.isMesh&&/^(Pelvis|Spine|HeadPivot|NeckPivot|ChestPivot|(Shoulder|Elbow|Wrist|Hip|Knee|Ankle)_[LR])$/.test(o.name)))joints.push(o)
  })
  if(!custom){
    // The exported pelvis is at the floor. Relocate its pivot without moving the meshes.
    const pelvis=root.getObjectByName('Pelvis')
    const hips=['Hip_L','Hip_R'].map(n=>root.getObjectByName(n).position)
    const offset=hips[0].clone().lerp(hips[1],.5)
    pelvis.position.add(offset.clone().multiply(pelvis.scale).applyQuaternion(pelvis.quaternion))
    pelvis.children.forEach(c=>c.position.sub(offset))
  }
  const bones=new Map(joints.map((o,i)=>[o,i]))
  const links=joints.map(o=>{
    const path=[]
    for(let p=o.parent;p;p=p.parent)if(bones.has(p))path.push(bones.get(p))
    return path
  })
  const rest=joints.map(o=>o.quaternion.clone())
  function set(i,q){
    if(!custom){
      const e=new T.Euler().setFromQuaternion(rest[i].clone().invert().multiply(q))
      const name=joints[i].name
      if(/^Knee|^Elbow/.test(name)){
        const knee=name.startsWith('Knee')
        e.set(T.MathUtils.clamp(e.x,knee?0:-2.65,knee?2.65:0),0,0)
      }else{
        const range=/Spine|Chest|Neck/.test(name) ? .65 : /Head|Ankle|Wrist/.test(name) ? 1.3 : Math.PI
        for(const k of ['x','y','z'])e[k]=T.MathUtils.clamp(e[k],-range,range)
      }
      q=rest[i].clone().multiply(new Q().setFromEuler(e))
    }
    joints[i].quaternion.copy(q).normalize()
  }
  return {root,joints,rest,links,set,custom,pins:new Map()}
}

// Solve (J W J^T + damping I) y = error using conjugate gradients.
// Each row holds one world-space error component. No bone lengths are edited.
function solve(rows,b){
  const n=b.length,m=rows[0].length
  const x=new Float64Array(n),r=Float64Array.from(b),p=r.slice()
  const tmp=new Float64Array(m),ap=new Float64Array(n)
  const dot=(a,b)=>{let s=0;for(let i=0;i<a.length;i++)s+=a[i]*b[i];return s}
  let rr=dot(r,r)
  for(let k=0;k<Math.min(n+2,40)&&rr>1e-12;k++){
    tmp.fill(0)
    for(let i=0;i<n;i++)for(let j=0;j<m;j++)tmp[j]+=rows[i][j]*p[i]
    for(let i=0;i<n;i++)ap[i]=dot(rows[i],tmp)+.00018*p[i]
    const step=rr/dot(p,ap)
    for(let i=0;i<n;i++){x[i]+=step*p[i];r[i]-=step*ap[i]}
    const next=dot(r,r)
    for(let i=0;i<n;i++)p[i]=r[i]+next/rr*p[i]
    rr=next
  }
  tmp.fill(0)
  for(let i=0;i<n;i++)for(let j=0;j<m;j++)tmp[j]+=rows[i][j]*x[i]
  return tmp
}
export function fullBody(rig,index,target,iterations=14){
  const {root,joints,links,pins,custom,set}=rig
  const goals=new Map(pins)
  goals.set(index,target)
  const active=[...new Set([...goals.keys()].flatMap(i=>links[i]))]
  const scale=root.scale.x
  // A straight hinge has zero first-order response to axial compression.
  if(!custom)for(const i of active){
    const j=joints[i]
    if(/^Knee|^Elbow/.test(j.name)&&j.quaternion.angleTo(rig.rest[i])<.001)
      set(i,rig.rest[i].clone().multiply(new Q().setFromAxisAngle(axes[0],j.name.startsWith('Knee') ? .065 : -.065)))
  }
  const stepRoot=.105
  for(let pass=0;pass<iterations;pass++){
    root.updateMatrixWorld(true)
    const cols=active.map(i=>{
      const joint=joints[i]
      const q=joint.getWorldQuaternion(new Q())
      const weight=/spine|pelvis|hips|chest/i.test(joint.name) ? .42 : 1
      return {i,q,weight,origin:pos(joint),hinge:!custom&&/^(Knee|Elbow)/.test(joint.name)}
    })
    const rows=[],errors=[]
    let max=0
    for(const [id,goal] of goals){
      const point=pos(joints[id]),err=goal.clone().sub(point).divideScalar(scale)
      max=Math.max(max,err.length())
      const w=id===index?1:4
      const block=axes.map((_,a)=>{
        const row=new Float64Array(3+cols.length*3)
        row[a]=stepRoot*w
        rows.push(row);errors.push(err.getComponent(a)*w)
        return row
      })
      cols.forEach(({i,q,origin,weight,hinge},j)=>{
        if(!links[id].includes(i))return
        const arm=point.clone().sub(origin)
        axes.forEach((axis,a)=>{
          if(hinge&&a)return
          const d=axis.clone().applyQuaternion(q).cross(arm).multiplyScalar(weight*w/scale)
          for(let k=0;k<3;k++)block[k][3+j*3+a]=d.getComponent(k)
        })
      })
    }
    if(max<.0007)break
    const delta=solve(rows,errors)
    let largest=0
    for(const d of delta)largest=Math.max(largest,Math.abs(d))
    const fraction=Math.min(.86,.23/Math.max(largest,1e-6))
    root.position.addScaledVector(new V().fromArray(delta),stepRoot*fraction*scale)
    cols.forEach(({i,weight},j)=>{
      const v=new V().fromArray(delta,3+j*3).multiplyScalar(weight*fraction)
      const angle=v.length()
      if(angle>1e-8)set(i,joints[i].quaternion.clone().multiply(new Q().setFromAxisAngle(v.normalize(),angle)))
    })
  }
  root.updateMatrixWorld(true)
  return Math.max(...[...goals].map(([i,g])=>pos(joints[i]).distanceTo(g)))
}
