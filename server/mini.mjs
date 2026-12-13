import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { extname } from 'node:path'
import { WebSocketServer, createWebSocketStream } from 'ws'

const key = () => randomBytes(32).toString('hex')
export function telegramId(raw,token) {
  if (typeof raw !== 'string') return
  const data = new URLSearchParams(raw)
  const signature = data.get('hash')
  if (!/^[a-f0-9]{64}$/.test(signature) || new Set(data.keys()).size !== data.size) return
  data.delete('hash')
  data.sort()
  const check = Array.from(data,([k,v])=>k+'='+v).join('\n')
  const secret = createHmac('sha256','WebAppData').update(token).digest()
  const expected = createHmac('sha256',secret).update(check).digest()
  if (!timingSafeEqual(expected,Buffer.from(signature,'hex'))) return
  const age = Date.now()/1000 - Number(data.get('auth_date'))
  if (!(age >= -30 && age <= 300)) return
  const id = JSON.parse(data.get('user'))?.id
  if (Number.isSafeInteger(id) && id > 0) return String(id)
}

const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css',
  '.svg':'image/svg+xml','.png':'image/png','.woff':'font/woff','.woff2':'font/woff2','.json':'application/json',
  '.oga':'audio/ogg','.ogg':'audio/ogg','.mp3':'audio/mpeg','.ico':'image/x-icon'}
const web = new URL('./web/',import.meta.url)
async function asset(path,res) {
  const local = ['/','/app.js','/style.css'].includes(path)
  if (!local && !/^\/novnc\/(vnc\.html|package\.json|(?:app|core|vendor)\/[\w./-]+)$/.test(path)) throw Error()
  if (path.includes('..')) throw Error()
  const file = path === '/' ? '/index.html' : path
  const type = types[extname(file)]
  if (!type) throw Error()
  const content = await readFile(local ? new URL(file.slice(1),web) : '/usr/share'+file)
  res.setHeader('Content-Type',type)
  res.end(content)
}

export function miniApp({origin,token,allowed,begin,end,healthy=()=>true}) {
  if (new URL(origin).origin !== origin || !origin.startsWith('https://')) throw Error('Set MINI_APP_URL to HTTPS origin without trailing slash')
  const pending = new Map()
  const sessions = new Map()
  const sockets = new Map()
  const wss = new WebSocketServer({noServer:true,maxPayload:1024*1024})
  async function finish(session,save) {
    if (session.closing) return
    session.closing = true
    clearTimeout(session.timer)
    sockets.delete(session.ticket)
    session.ws?.terminate()
    session.vnc?.destroy()
    try {
      await session.ready.catch(()=>{})
      return await end(session.id,session.store,save)
    } finally { sessions.delete(session.id) }
  }
  const abort = session => finish(session,false).catch(()=>console.warn('Desktop cleanup failed'))
  async function open({nonce,initData}) {
    const id = telegramId(initData,token)
    const request = pending.get(id)
    if (!request || !allowed(id) || request.nonce !== nonce || request.expires <= Date.now() || sessions.has(id)) throw Error()
    pending.delete(id)
    const session = {id,store:request.store,ticket:key(),control:key()}
    sessions.set(id,session)
    session.ready = Promise.resolve().then(()=>begin(id,session.store))
    session.deadline = Date.now()+600000
    session.timer = setTimeout(()=>abort(session),600000)
    try {
      session.path = await session.ready
      if (session.closing) throw Error()
      sockets.set(session.ticket,session)
      return {ticket:session.ticket,control:session.control,store:session.store,remaining:session.deadline-Date.now()}
    } catch (e) {
      abort(session)
      throw e
    }
  }

  const server = createServer({requestTimeout:15000},async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' "+origin.replace('https:','wss:')+"; frame-ancestors 'self' https://web.telegram.org https://*.web.telegram.org")
    try {
      if(req.url==='/health') return res.writeHead(healthy()?200:503).end()
      if(req.method === 'GET') return await asset(req.url.split('?')[0],res)
      if(req.method !== 'POST' || req.headers.origin !== origin || req.headers['content-type'] !== 'application/json') throw Error()
      let body = ''
      for await (const part of req) {
        body += part
        if(body.length > 16384) throw Error()
      }
      const data = JSON.parse(body)
      res.setHeader('Content-Type','application/json')
      if(req.url === '/open') return res.end(JSON.stringify(await open(data)))
      if(req.url !== '/finish') throw Error()
      const session = [...sessions.values()].find(s=>s.control === data.control)
      if(!session || session.closing || !allowed(session.id) || (data.save && !session.ws)) throw Error()
      const result=await finish(session,data.save === true)
      res.end(JSON.stringify({result}))
    } catch { res.writeHead(403).end() }
  })
  server.on('upgrade',(req,connection,head)=>{
    const ticket = /^\/desktop\/([a-f0-9]{64})$/.exec(req.url)?.[1]
    const session = sockets.get(ticket)
    if(!session || req.headers.origin !== origin || !allowed(session.id)) return connection.destroy()
    sockets.delete(ticket)
    wss.handleUpgrade(req,connection,head,ws=>{
      session.ws = ws
      const heartbeat = setInterval(()=>{
        if (session.waiting) return abort(session)
        session.waiting = true
        ws.ping()
      },15000)
      ws.on('pong',()=>{ session.waiting = false })
      ws.once('close',()=>clearInterval(heartbeat))
      const vnc = session.vnc = connect(session.path)
      const stream = createWebSocketStream(ws)
      const close = ()=>abort(session)
      ws.on('error',close).on('close',close)
      vnc.on('error',close).on('close',close)
      stream.on('error',close)
      stream.pipe(vnc).pipe(stream)
    })
  })
  return {
    server,
    busy:id=>sessions.has(id),
    invite(id,store) {
      const nonce = key()
      pending.set(id,{nonce,store,expires:Date.now()+600000})
      return origin+'/?link='+nonce
    },
    revoke:id=>pending.delete(id),
    async cancel(id) {
      pending.delete(id)
      if (sessions.has(id)) await finish(sessions.get(id),false)
    }
  }
}
