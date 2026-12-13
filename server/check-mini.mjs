import { createHmac } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync,chmodSync } from 'node:fs'
import { createServer } from 'node:https'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chromium } from './session.mjs'
import { miniApp } from './mini.mjs'
import { desktop } from './desktop.mjs'

process.umask(0o077)
chmodSync('/data',0o711)
const origin = 'https://127.0.0.1:8443'
const browser = desktop('99',3,[])
const client = await chromium.launch({channel:'chromium'})
let result
const app = miniApp({token:'test',origin,allowed:()=>true,
  async begin() {
    await browser.active(false)
    return browser.socket
  },
  async end(id,store,save) { result = {id,store,save} }
})
execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout','/tmp/dev.key',
  '-out','/tmp/dev.pem','-subj','/CN=localhost'],{stdio:'ignore'})
const tls = createServer({key:readFileSync('/tmp/dev.key'),cert:readFileSync('/tmp/dev.pem')},
  (req,res)=>app.server.emit('request',req,res))
tls.on('upgrade',(...args)=>app.server.emit('upgrade',...args))
tls.listen(8443,'127.0.0.1')
await once(tls,'listening')
function signed(id) {
  const user = JSON.stringify({id})
  const auth_date = Math.floor(Date.now()/1000)
  const secret = createHmac('sha256','WebAppData').update('test').digest()
  const hash = createHmac('sha256',secret).update('auth_date='+auth_date+'\nuser='+user).digest('hex')
  return new URLSearchParams({user,auth_date,hash}).toString()
}
try {
  const page = await client.newPage({ignoreHTTPSErrors:true})
  page.on('pageerror',e=>console.error(e.message))
  page.on('console',m=>{if(m.type()==='error') console.error(m.text().slice(0,150))})
  page.on('response',r=>{if(r.status()>=400) console.log(r.status(),r.url().split('?')[0])})
  await page.route('https://telegram.org/**',route=>route.fulfill({contentType:'text/javascript',
    body:'window.Telegram={WebApp:{ready(){},expand(){},close(){},initData:'+JSON.stringify(signed(42))+'}}'}))
  const url = app.invite('42','steam')
  const nonce = new URL(url).searchParams.get('link')
  const open = id=>page.request.post(origin+'/open',{headers:{origin},data:{nonce,initData:signed(id)}})
  assert.equal((await open(43)).status(),403)
  await page.goto(url)
  await page.click('#start')
  const panel = page.frameLocator('iframe')
  await panel.locator('html.noVNC_connected').waitFor({state:'attached',timeout:15000})
  assert.equal((await open(42)).status(),403)
  await page.click('#done')
  await page.locator('iframe').waitFor({state:'detached'})
  assert.deepEqual(result,{id:'42',store:'steam',save:true})
  assert.equal(app.busy('42'),false)
  result = undefined
  await page.goto(app.invite('42','gog'))
  await page.click('#start')
  await panel.locator('html.noVNC_connected').waitFor({state:'attached',timeout:15000})
  await app.cancel('42')
  assert.deepEqual(result,{id:'42',store:'gog',save:false})
  await page.locator('iframe').waitFor({state:'detached',timeout:5000})
  console.log('Telegram fixture → HTTPS → noVNC → Chromium OK')
} finally {
  await app.cancel('42')
  await browser.close().catch(()=>{})
  await client.close()
  tls.close()
}
