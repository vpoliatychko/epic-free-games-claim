import { fork, spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, chownSync, statSync, unlinkSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { launch } from './browser.mjs'

// One unprivileged Linux user per persistent browser. Only the supervisor
// owns the parent directory. Do not inherit Telegram credentials.
export function desktop(id, slot, stores) {
  if (!/^[1-9]\d*$/.test(id) || !Number.isInteger(slot) || slot < 1 || slot > 4000) throw Error('Bad profile')
  const uid = 20000 + slot
  const home = '/data/home-'+id
  const profile = '/data/profile-'+id
  for (const path of [home,profile]) {
    if (!existsSync(path)) {
      mkdirSync(path,{mode:0o700})
      chownSync(path,uid,uid)
    } else if (statSync(path).uid === 1000) {
      // Upgrade profiles created by the original single-UID image.
      execFileSync('chown',['-Rh',uid+':'+uid,path])
    } else if (statSync(path).uid !== uid) throw Error('Wrong profile owner')
  }
  const child = fork(import.meta.filename,[profile,JSON.stringify(stores)],{
    uid,gid:uid,detached:true,cwd:home,
    env:{HOME:home,PATH:process.env.PATH,PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH,
      DISPLAY:':'+(100+slot),XAUTHORITY:home+'/.Xauthority',LANG:'C.UTF-8'}
  })
  const calls = new Map()
  let seq = 0
  function kill() {
    if (child.pid) try { process.kill(-child.pid,'SIGKILL') } catch {}
  }
  child.once('exit',()=>{
    kill()
    for (const {reject} of calls.values()) reject(Error('Browser exited'))
    calls.clear()
  })
  child.on('error',kill)
  child.on('message',({key,value,failed})=>{
    const call = calls.get(key)
    if (!call) return
    calls.delete(key)
    if (failed) call.reject(Error('Browser command failed'))
    else call.resolve(value)
  })
  function call(action,...args) {
    if (!child.connected) return Promise.reject(Error('Browser offline'))
    const key = ++seq
    const timer = setTimeout(kill,60000)
    return new Promise((resolve,reject)=>{
      calls.set(key,{resolve,reject})
      child.send({key,action,args})
    }).finally(()=>clearTimeout(timer))
  }
  return {
    socket:home+'/desktop.sock',
    status:()=>call('status'), active:v=>call('active',v), send:v=>call('send',v),
    begin:s=>call('begin',s), end:save=>call('end',save), unlink:s=>call('unlink',s),
    close:async()=>{ try { await call('close') } finally { kill() } }
  }
}

async function worker() {
  const {DISPLAY,HOME} = process.env
  const socket = HOME+'/desktop.sock'
  if (existsSync(socket)) unlinkSync(socket)
  execFileSync('xauth',['-q'],{input:'add '+DISPLAY+' . '+randomBytes(16).toString('hex')+'\n',stdio:['pipe','ignore','ignore']})
  const x = spawn('Xtigervnc',[DISPLAY,'-geometry','900x760','-depth','24','-nolisten','tcp',
    '-auth',process.env.XAUTHORITY,'-rfbport','-1','-rfbunixpath',socket,'-SecurityTypes','None',
    '-localhost','-SendCutText=0','-AcceptCutText=0','-SendPrimary=0','-noreset'],{stdio:'ignore'})
  x.once('exit',()=>process.exit(1))
  const ready = (async()=>{
    for(let i=0; i<100 && !existsSync(socket); i++) await delay(50)
    if (!existsSync(socket)) throw Error('Display unavailable')
    return launch(process.argv[2],'/app/extension',JSON.parse(process.argv[3]),undefined,true)
  })()
  ready.catch(()=>process.exit(1))
  let queue = Promise.resolve()
  process.on('message',({key,action,args})=>{
    queue = queue.then(async()=>{
      try {
        const browser = await ready
        const value = await browser[action](...args)
        process.send({key,value})
      } catch { process.send({key,failed:true}) }
    })
  })
  await once(process,'disconnect')
  x.kill()
}
if (process.send && process.argv[1] === import.meta.filename) await worker()
