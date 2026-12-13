import { request } from 'node:http'
export function desktop(id,slot) {
  if (!Number.isInteger(slot) || slot<1) throw Error('Invalid slot')
  const dir='/channels/'+slot
  function call(action,store,key,paused) {
    return new Promise((resolve,reject)=>{
      const req=request({method:'POST',socketPath:dir+'/rpc',signal:AbortSignal.timeout(90000)},res=>{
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
      req.end(JSON.stringify({id,action,store,key,paused}))
    })
  }
  return {
    socket:dir+'/vnc',
    begin:store=>call('begin',store),end:save=>call(save?'confirm':'cancel'),
    unlink:store=>call('unlink',store),status:paused=>call('status',undefined,undefined,paused),claim:(key,paused)=>call('claim',undefined,key,paused),
    linked:()=>call('linked'),close:paused=>call('sleep',undefined,undefined,paused)
  }
}
