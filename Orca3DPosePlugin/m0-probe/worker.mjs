import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {join} from 'node:path'
export default function activate(orca){
  orca.panels.handle('probe', async ()=>{
    const exe=join(process.env.LOCALAPPDATA,'Programs','orca','resources','bin','orca.exe')
    try{
      const {stdout}=await promisify(execFile)(exe,['agent','list','--json'],{windowsHide:true,timeout:12000,maxBuffer:16777216})
      const r=JSON.parse(stdout)
      return {ok:r.ok && Array.isArray(r.result.agents), chat:r.result.agents.some(a=>a.kind==='chat' && a.orcaSessionId),envHint:!!process.env.ORCA_AGENT_SESSION_ID}
    }catch(e){return {ok:false,code:String(e.code),killed:!!e.killed}}
  })
}
