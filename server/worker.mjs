import { createServer } from 'node:http'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { rmSync } from 'node:fs'
import { queue,log } from './queue.mjs'

process.umask(0o077)
const run=queue(1)
const rpc='/ipc/rpc'
const entry=new URL(process.argv[2]==='fixture'?'./fixture-worker.mjs':'./job.mjs',import.meta.url)
let child, idle
let requests=0
function armIdle(ms=2500) {
  clearTimeout(idle)
  if (!child && !requests) idle=setTimeout(stop,ms)
}

// Keep the Playwright runtime only while a checkout or login is active.
// The queue serializes requests, so there is at most one outstanding reply.
async function dispatch(request) {
  if (!child && request.action==='sleep') return
  if (!child) {
    const job=fork(entry)
    child=job
    job.once('exit',()=>{ if (child===job) child=undefined; armIdle() })
  }
  const job=child
  const timer=setTimeout(()=>job.kill('SIGTERM'),request.action==='claim'?31*60000:85000)
  try {
    const reply=await new Promise((resolve,reject)=>{
      function exited() { reject(Error('Browser process exited')) }
      job.once('exit',exited)
      job.once('message',message=>{
        job.off('exit',exited)
        resolve(message)
      })
      job.send(request,error=>{if(error) reject(error)})
    })
    if (!reply.keep) {
      const exited=once(job,'exit')
      job.disconnect()
      await exited
    }
    if (reply.failed) throw Error('Browser request failed')
    return reply.value
  } finally { clearTimeout(timer) }
}
rmSync(rpc,{force:true})
const server=createServer(async(req,res)=>{
  clearTimeout(idle)
  requests++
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
  } finally {
    requests--
    armIdle()
  }
})
server.listen(rpc)
armIdle(15000)

function stop() {
  clearTimeout(idle)
  server.close()
  child?.kill('SIGTERM')
}
process.once('SIGTERM',stop)
process.once('SIGINT',stop)
