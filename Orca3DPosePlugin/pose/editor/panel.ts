import { parseScene } from './sync'
import { mount } from './stage.js'
try{
 await mount(parseScene(''),null,parseScene)
}catch(error){
 document.body.textContent=String(error)
 console.error(String(error))
}
