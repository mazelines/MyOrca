import { assert, mockEditorHost, test } from 'orca/testing'
import { start,parseScene } from './sync'
test('camera roundtrip', async ()=>{
 const host=mockEditorHost({text:''})
 const doc=await start()
 try{
   doc.change(JSON.stringify({...parseScene(doc.value),yaw:0.7}))
   await host.flush()
   assert.equal(parseScene(host.text!).yaw,0.7)
 }finally{doc.dispose();host.dispose()}
})
test('do not concatenate competing edits',async ()=>{
 const host=mockEditorHost({text:'{}'})
 const doc=await start()
 try{
   doc.change('mine')
   host.replace('theirs')
   try{await host.flush()}catch{}
   assert.equal(host.text,'theirs')
   assert.equal(doc.value,'theirs')
 }finally{doc.dispose();host.dispose()}
})
test('read only',async ()=>{
 const host=mockEditorHost({text:'{}'},{readOnly:true})
 const doc=await start()
 try{doc.change('changed');await host.flush();assert.equal(host.text,'{}')}
 finally{doc.dispose();host.dispose()}
})

