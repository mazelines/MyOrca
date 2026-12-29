import * as T from '../vendor/three.module.js'
import {FBXLoader,cloneRig} from '../vendor/FBXLoader.js'

// FBX data never leaves this origin. Only geometry, bind pose and skin weights are used.
export function readFBX(bytes){
  const manager=new T.LoadingManager()
  manager.setURLModifier(url=>{
    if(url.startsWith('blob:'))URL.revokeObjectURL(url)
    return 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='
  })
  const asset=new FBXLoader(manager).parse(bytes,'')
  let meshes=0,skins=0,bones=0
  const omit=[]
  asset.traverse(o=>{
    if(o.isLight||o.isCamera||o.isLine||o.isPoints)omit.push(o)
    // FBXLoader nests identity bones with the same FBX ID for shared skins.
    // Keep these in the skin but expose only the outer transform to the solver.
    if(o.isBone){
      if(o.ID!=null&&o.parent?.isBone&&o.parent.ID===o.ID)o.userData.skinAlias=true
      else bones++
    }
    if(!o.isMesh)return
    meshes++
    if(o.isSkinnedMesh){
      if(!o.skeleton?.bones.length||!o.geometry.attributes.skinWeight||!o.geometry.attributes.skinIndex)
        throw Error('FBX 스킨 정보 누락')
      skins++
      o.normalizeSkinWeights()
      o.frustumCulled=false
    }
    o.material=new T.MeshStandardMaterial({color:0xbccedf,roughness:.59,side:T.DoubleSide})
  })
  omit.forEach(o=>o.removeFromParent())
  asset.updateMatrixWorld(true)
  const box=new T.Box3().setFromObject(asset,true),height=box.max.y-box.min.y
  if(!meshes||!Number.isFinite(height)||height<1e-6)throw Error('FBX 메시 크기 오류')
  const normalized=new T.Group()
  normalized.add(asset)
  const factor=1.78/height
  normalized.scale.setScalar(factor)
  const center=box.getCenter(new T.Vector3())
  normalized.position.set(-center.x,-box.min.y,-center.z).multiplyScalar(factor)
  normalized.userData.stats={meshes,skins,bones}
  return normalized
}

export function instance(source){
  const root=new T.Group()
  const copy=cloneRig(source)
  root.add(copy)
  const mats=new Map()
  copy.traverse(o=>{
    if(!o.isMesh)return
    if(!mats.has(o.material))mats.set(o.material,o.material.clone())
    o.material=mats.get(o.material)
  })
  root.updateMatrixWorld(true)
  return {root,mats:[...mats.values()]}
}

export async function library(){
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open('pose-fbx',1)
    req.onupgradeneeded=()=>{
      req.result.createObjectStore('names')
      req.result.createObjectStore('files')
    }
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
  function transaction(write,work){
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['names','files'],write?'readwrite':'readonly')
      tx.onabort=()=>reject(tx.error)
      const req=work(tx.objectStore('names'),tx.objectStore('files'))
      tx.oncomplete=()=>resolve(req?.result)
    })
  }
  return {
    list:()=>transaction(false,n=>n.getAll()),
    read:async id=>readFBX(await transaction(false,(_,f)=>f.get(id))),
    async register(file){
      if(!/\.fbx$/i.test(file.name))throw Error('FBX 파일을 선택하세요')
      const bytes=await file.arrayBuffer()
      const source=readFBX(bytes)
      const hash=await crypto.subtle.digest('SHA-256',bytes)
      const id='fbx:'+Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
      const info={name:file.name,id,...source.userData.stats}
      await transaction(true,(n,f)=>{n.put(info,id);f.put(bytes,id)})
      return {source,info}
    }
  }
}
