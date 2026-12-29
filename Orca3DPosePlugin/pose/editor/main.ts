import { start,parseScene } from './sync'
import { mount } from './stage.js'
try{
 const doc=orca.document ? await start() : null
 const initial=parseScene(doc?.value??'')
 await mount(initial,doc,parseScene)
}catch(error){
 document.body.textContent=String(error)
 console.error(String(error))
}
