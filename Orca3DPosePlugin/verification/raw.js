// Replay the identical static indexed geometry with a flat WebGL2 shader.
// Three supplies the fixture matrices, so this measures draw cost only.
export function rawReplay(view){
 const canvas=document.createElement('canvas')
 canvas.width=view.renderer.domElement.width
 canvas.height=view.renderer.domElement.height
 const gl=canvas.getContext('webgl2',{antialias:true,preserveDrawingBuffer:true})
 const program=gl.createProgram()
 for(const [type,code] of [
  [gl.VERTEX_SHADER,'layout(location=0) in vec3 p;uniform mat4 pv,m;void main(){gl_Position=pv*m*vec4(p,1.);}'],
  [gl.FRAGMENT_SHADER,'precision highp float;out vec4 color;void main(){color=vec4(.5,.8,.8,1.);}']
 ]){
   const sh=gl.createShader(type)
   gl.shaderSource(sh,'#version 300 es\n'+code);gl.compileShader(sh);gl.attachShader(program,sh)
 }
 gl.linkProgram(program)
 if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
 gl.useProgram(program);gl.enable(gl.DEPTH_TEST)
 const pv=gl.getUniformLocation(program,'pv'), m=gl.getUniformLocation(program,'m')
 const draws=[]
 view.scene.traverse(obj=>{
   if(!obj.geometry)return
   const vao=gl.createVertexArray()
   gl.bindVertexArray(vao)
   const {attributes,index}=obj.geometry
   gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer())
   gl.bufferData(gl.ARRAY_BUFFER,attributes.position.array,gl.STATIC_DRAW)
   gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0)
   if(index){
     gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer())
     gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,index.array,gl.STATIC_DRAW)
   }
   draws.push(()=>{
     gl.bindVertexArray(vao);gl.uniformMatrix4fv(m,false,obj.matrixWorld.elements)
     if(index)gl.drawElements(gl.TRIANGLES,index.count,index.array instanceof Uint32Array?gl.UNSIGNED_INT:gl.UNSIGNED_SHORT,0)
     else gl.drawArrays(gl.LINES,0,attributes.position.count)
   })
 })
 const mat=view.camera.projectionMatrix.clone()
 return {gl,render(){
   gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
   gl.uniformMatrix4fv(pv,false,mat.multiplyMatrices(view.camera.projectionMatrix,view.camera.matrixWorldInverse).elements)
   for(const draw of draws)draw()
 }}
}
