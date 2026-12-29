import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,renameSync,readFileSync,unlinkSync,rmdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
test('move, conflict and broken reference',()=>{
 const dir=mkdtempSync(join(tmpdir(),'pose-m0-'))
 const a=join(dir,'a.json'), b=join(dir,'b.json')
 try{
 const original=JSON.stringify({v:1,rev:2,refs:['r1','r2']})
 writeFileSync(a,original,{flag:'wx'});renameSync(a,b)
 const load=()=>JSON.parse(readFileSync(b,'utf8'))
 assert.deepEqual(load().refs.filter((id:string)=>!new Set(['r1']).has(id)),['r2'])
 const save=(base:number,data:string)=>{
   if(load().rev!==base)throw Error('conflict')
   JSON.parse(data)
   writeFileSync(b,data)
 }
 assert.throws(()=>save(1,'{}'),/conflict/)
 assert.throws(()=>save(2,'{'),SyntaxError)
 assert.equal(readFileSync(b,'utf8'),original)
 }finally{for(const f of [a,b])try{unlinkSync(f)}catch{};rmdirSync(dir)}
})
test('out of order, clear, host mismatch and duplicate',()=>{
 const jobs=JSON.parse(JSON.stringify({one:{host:'local',session:'A',epoch:1},two:{host:'local',session:'B',epoch:1}}))
 const seen=new Set()
 function match(id:string,host:string,session:string,epoch:number){
   const j=jobs[id]
   if(!j||seen.has(id)||host!==j.host||session!==j.session||epoch!==j.epoch)return false
   seen.add(id);return true
 }
 assert.equal(match('two','local','B',1),true)
 assert.equal(match('one','local','B',1),false)
 assert.equal(match('one','local','A',2),false)
 assert.equal(match('one','remote','A',1),false)
 assert.equal(match('two','local','B',1),false)
 assert.equal(match('one','local','A',1),true)
})
