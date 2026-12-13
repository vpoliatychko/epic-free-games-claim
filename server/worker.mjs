import { createServer } from 'node:http'
import { once } from 'node:events'
import { existsSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync,spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { accounts } from './accounts.mjs'
import { launch } from './browser.mjs'
import { proxy } from './egress.mjs'
import { queue,log } from './queue.mjs'
import { stores } from './session.mjs'

process.umask(0o077)
const run=queue(1)
const owner='/vault/owner'
const rpc='/ipc/rpc'
const socket='/ipc/vnc'
process.env.DISPLAY=':101'
process.env.XAUTHORITY='/tmp/desktop.auth'
process.env.BROWSER_PROXY='http://127.0.0.1:3128'
proxy('/ipc/https')
let x, expiry, leased
async function display() {
  rmSync(socket,{force:true})
  execFileSync('xauth',['-q'],{input:'add :101 . '+randomBytes(16).toString('hex')+'\n',stdio:['pipe','ignore','ignore']})
  x=spawn('Xtigervnc',[':101','-geometry','900x760','-depth','24','-nolisten','tcp',
    '-auth',process.env.XAUTHORITY,'-rfbport','-1','-rfbunixpath',socket,'-SecurityTypes','None',
    '-localhost','-SendCutText=0','-AcceptCutText=0','-SendPrimary=0','-noreset'],{stdio:'ignore'})
  for(let i=0;i<100 && !existsSync(socket);i++) await delay(50)
  if (!existsSync(socket)) throw Error('Display unavailable')
}
async function stopDisplay() {
  clearTimeout(expiry)
  if (x?.exitCode===null && !x.signalCode) {
    const exited=once(x,'exit')
    x.kill()
    await exited
  }
  x=undefined
  rmSync(socket,{force:true})
}
const manager=await accounts('/vault',async(path,enabled,remote)=>
  launch(path,'/app/extension',enabled,undefined,remote))
async function end(save) {
  try { return await manager.end(save) }
  finally { await stopDisplay() }
}
async function dispatch({id,action,store,key,paused=false}) {
  if (!/^[1-9]\d*$/.test(id) || typeof id!=='string') throw Error()
  if (!existsSync(owner)) writeFileSync(owner,id,{flag:'wx'})
  if (readFileSync(owner,'utf8')!==id) throw Error('Wrong slot')
  if (store && !Object.hasOwn(stores,store)) throw Error()
  switch(action) {
    case 'begin':
      if (x) throw Error('Busy')
      try {
        await display()
        await manager.begin(store)
        expiry=setTimeout(()=>run('worker',()=>end(false)),610000)
      } catch (error) { await stopDisplay(); throw error }
      break
    case 'confirm': return end(true)
    case 'cancel': return end(false)
    case 'unlink': return manager.unlink(store)
    case 'linked': return manager.linked()
    case 'sleep': return manager.sleep(paused)
    case 'status':
    case 'claim':
      clearTimeout(leased)
      leased=setTimeout(()=>run('worker',()=>manager.sleep()),180000)
      return action==='claim'?manager.claim(key,paused):manager.status(paused)
    default: throw Error('Unknown action')
  }
}
rmSync(rpc,{force:true})
const server=createServer(async(req,res)=>{
  try {
    let body=''
    for await(const data of req) {
      body+=data
      if(body.length>2048) throw Error()
    }
    const value=await run('worker',()=>dispatch(JSON.parse(body)))
    res.end(JSON.stringify({value}))
  } catch(error) {
    log('worker_request_failed',undefined,error)
    res.writeHead(500).end()
  }
})
server.listen(rpc)
async function stop() {
  server.close()
  await run('worker',async()=>{await end(false); await manager.sleep()})
  process.exit(0)
}
process.once('SIGTERM',stop)
process.once('SIGINT',stop)
