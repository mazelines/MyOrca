const report=(key,result)=>{
 const line=key+' '+JSON.stringify(result)
 document.querySelector('#out').textContent+=line+'\n'
 console.warn('M0 '+line)
}
async function run(){
 report('host',{save:orca.host.has('files.saveAs'),db:!!window.indexedDB})
 const scene={v:1,camera:0,objects:[1,2,3].map(id=>({id,name:'same',ref:'r'+id,angle:0,x:(id-2)*.6}))}
 const before=JSON.stringify(scene)
 try{
   const key='m0-test-'+crypto.randomUUID()
   localStorage.setItem(key,before)
   const s=JSON.parse(localStorage.getItem(key))
   localStorage.removeItem(key)
   const restored=before===JSON.stringify(s)
   s.objects.reverse().splice(1,1)
   report('scene',{mapped:s.objects.map(o=>o.id+o.ref).join()==='3r3,1r1',restored})
 }catch(e){report('storage',String(e))}
 try{
   const c=document.createElement('canvas');c.width=300;c.height=150
   const g=c.getContext('webgl2',{preserveDrawingBuffer:true,antialias:false})
   if(!g)throw Error('no WebGL2')
   const p=g.createProgram()
   function shader(type,src){
     const sh=g.createShader(type);g.shaderSource(sh,'#version 300 es\n'+src);g.compileShader(sh)
     if(!g.getShaderParameter(sh,g.COMPILE_STATUS))throw Error(g.getShaderInfoLog(sh))
     g.attachShader(p,sh)
   }
   shader(g.VERTEX_SHADER,'layout(location=0) in vec2 pos;void main(){gl_Position=vec4(pos,0,1);gl_PointSize=7.;}')
   shader(g.FRAGMENT_SHADER,'precision highp float;uniform float id;out vec4 color;void main(){color=vec4(id,0,0,1);}')
   g.linkProgram(p);if(!g.getProgramParameter(p,g.LINK_STATUS))throw Error('link')
   g.useProgram(p);g.bindBuffer(g.ARRAY_BUFFER,g.createBuffer());g.enableVertexAttribArray(0);g.vertexAttribPointer(0,2,g.FLOAT,false,0,0)
   function draw(){
     g.clear(g.COLOR_BUFFER_BIT)
     for(const {id,x,angle} of scene.objects){
       let v=[0,.55,0,0,-.12,-.5,0,0,.12,-.5,0,0,0,.3,-.18,.2,0,.3,.18*Math.cos(angle),.3+.36*Math.sin(angle)]
       for(let i=0;i<v.length;i+=2)v[i]=(x+v[i])*Math.cos(scene.camera)
       g.bufferData(g.ARRAY_BUFFER,new Float32Array(v),g.DYNAMIC_DRAW)
       g.uniform1f(g.getUniformLocation(p,'id'),id/4)
       g.drawArrays(g.LINE_STRIP,0,v.length/2);g.drawArrays(g.POINTS,0,v.length/2)
     }
   }
   function pick(x,y){const b=new Uint8Array(4);g.readPixels(x,y,1,1,g.RGBA,g.UNSIGNED_BYTE,b);return Math.round(b[0]/64)}
   draw();const ids=[60,150,240].map(x=>pick(x,75))
   const old=pick(177,97);scene.objects[1].angle=Math.PI/2;draw()
   const joint=old===2&&pick(177,97)===0&&pick(150,124)===2
   scene.camera=Math.PI/3;draw()
   const png=await new Promise(resolve=>c.toBlob(resolve,'image/png'))
   const bitmap=await createImageBitmap(png)
   report('gl',{ids,joint,camera:pick(195,75)===3,png:[bitmap.width,bitmap.height],error:g.getError()})
   bitmap.close()
 }catch(e){report('glError',String(e))}
 try{report('cli',await orca.plugin.request('probe',{}, {timeoutMs:16000}))}catch(e){report('cliError',String(e))}
}
run().catch(e=>report('error',String(e)))

async function persistence(){
 const name='pose-m0-only-v1'
 const db=await new Promise((ok,no)=>{
   const open=indexedDB.open(name,1)
   open.onupgradeneeded=()=>open.result.createObjectStore('refs')
   open.onsuccess=()=>ok(open.result)
   open.onerror=()=>no(open.error)
 })
 const tx=db.transaction('refs','readwrite'),store=tx.objectStore('refs')
 const read=store.get('m0')
 read.onsuccess=()=>{
   if(!read.result){
     store.put({id:'a',ref:new Blob(['dummy-reference'])},'m0')
     report('db','seed')
   }else{
     const {id,ref}=read.result
     store.delete('m0')
     ref.text().then(t=>report('dbRestore',id==='a'&&t==='dummy-reference'))
   }
 }
 tx.oncomplete=()=>db.close()
 tx.onabort=()=>report('abort',String(tx.error))
}
persistence().catch(e=>report('dbError',String(e)))
