import { createServer } from 'node:http'
import { chmodSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
assert.equal(process.env.FIXTURE,'yes')
const workers=Array.from({length:Number(process.env.SLOTS)},(_,i)=>{
  const dir='/trigger'+(i+1)
  chmodSync(dir,0o777)
  return {dir,Id:String(i+1).padStart(64,'0'),HostConfig:{NetworkMode:'none'},Labels:{
    'com.docker.compose.project':process.env.PROJECT,
    'com.docker.compose.service':'worker'+(i+1),
    'com.docker.compose.oneoff':'False',
    'org.freegameclaimer.worker':'true'
  }}
})
const socket='/run/docker.sock'
rmSync(socket,{force:true})
createServer((req,res)=>{
  const path=req.url.split('?')[0]
  if(req.method==='GET' && path==='/v1.47/containers/json') {
    return res.end(JSON.stringify(workers.map(({dir,...worker})=>({
      ...worker,State:existsSync(dir+'/start')?'running':'exited'
    }))))
  }
  const worker=workers.find(w=>path==='/v1.47/containers/'+w.Id+'/start')
  if(req.method!=='POST' || !worker) return res.writeHead(403).end()
  writeFileSync(worker.dir+'/start','')
  console.log('start',worker.Labels['com.docker.compose.service'])
  res.writeHead(204).end()
}).listen(socket)
