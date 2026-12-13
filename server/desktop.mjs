import { rmSync,writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { request } from 'node:http'
export function desktop(id,slot) {
  if (!Number.isInteger(slot) || slot<1) throw Error('Invalid slot')
  const dir='/channels/'+slot
  async function call(action,store,key) {
    const deadline=Date.now()+45000
    const ready=dir+'/wake'
    const wake='/wake/'+slot
    let requested=false
    try {
      for (;;) {
        try { return await send(action,store,key) }
        catch(error) {
          // Only retry failures before the request reached the worker.
          if (!['ENOENT','ECONNREFUSED'].includes(error.code)) throw error
          if (action==='sleep' || action==='cancel') return
          if (action==='confirm' || Date.now()>=deadline) throw error
          if (!requested) {
            // Only the bot writes the controller's signal volume. The
            // separate IPC marker lets a worker skip boot on compose up.
            requested=true
            rmSync(ready,{force:true})
            writeFileSync(ready,'',{flag:'wx',mode:0o600})
            writeFileSync(wake,'',{flag:'wx',mode:0o600})
          }
          await delay(200)
        }
      }
    } finally {
      if (requested) {
        rmSync(wake,{force:true})
        rmSync(ready,{force:true})
      }
    }
  }
  function send(action,store,key) {
    return new Promise((resolve,reject)=>{
      const req=request({method:'POST',agent:false,socketPath:dir+'/rpc',signal:AbortSignal.timeout(action==='claim'?32*60000:90000)},res=>{
        let body=''
        res.on('error',reject)
        res.on('data',data=>{body+=data})
        res.on('end',()=>{
          try {
            if (res.statusCode!==200) throw Error('Worker unavailable')
            resolve(JSON.parse(body).value)
          } catch(error) {reject(error)}
        })
      })
      req.on('error',reject)
      req.end(JSON.stringify({id,action,store,key}))
    })
  }
  return {
    socket:dir+'/vnc',
    begin:store=>call('begin',store),end:save=>call(save?'confirm':'cancel'),
    unlink:store=>call('unlink',store),status:()=>call('status'),claim:(store,key)=>call('claim',store,key),
    linked:()=>call('linked'),close:()=>call('sleep')
  }
}
