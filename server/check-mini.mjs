import { createHmac } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:https'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chromium } from './playwright.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import { desktop } from './desktop.mjs'

process.umask(0o077)

const origin = 'https://127.0.0.1:8443'
const browser = desktop('42',1)
const client = await chromium.launch({channel:'chromium',chromiumSandbox:true})
assert.equal(process.env.FIXTURE,'yes')
Object.assign(process.env,{TELEGRAM_BOT_TOKEN:'test',TELEGRAM_ALLOWLIST:'42,43',MINI_APP_URL:origin})
const input=[], output=[]
let sequence=0
globalThis.fetch=async(url,options)=>{
  assert.ok(url.startsWith('https://api.telegram.org/bottest/'))
  const body=JSON.parse(options.body)
  if(url.endsWith('/getUpdates')) {
    await delay(25)
    return Response.json({ok:true,result:input.splice(0)})
  }
  assert.equal(body.chat_id,'42')
  output.push(body)
  return Response.json({ok:true,result:true})
}
async function reply(pattern) {
  for(let i=0;i<600;i++) {
    const found=output.findIndex(m=>pattern.test(m.text))
    if(found>=0) return output.splice(found,1)[0]
    await delay(50)
  }
  throw Error('Missing Telegram response '+pattern)
}
function command(text,pattern) {
  input.push({update_id:++sequence,message:{text,from:{id:42},chat:{id:42,type:'private'}}})
  return reply(pattern)
}
async function invite(store) {
  const response=await command('/link '+store,/Кнопка одноразова/)
  return response.reply_markup.inline_keyboard[0][0].web_app.url
}
const {mini:app}=await import('./bot.mjs')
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
  page.setDefaultTimeout(15000)
  page.on('pageerror',e=>console.error(e.message))
  page.on('console',m=>{if(m.type()==='error') console.error(m.text().slice(0,150))})
  page.on('response',r=>{if(r.status()>=400) console.log(r.status(),r.url().split('?')[0])})
  await page.route('https://telegram.org/**',route=>route.fulfill({contentType:'text/javascript',
    body:'window.Telegram={WebApp:{ready(){},expand(){},close(){},initData:'+JSON.stringify(signed(42))+'}}'}))
  const url = await invite('steam')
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
  await reply(/Вхід підтверджено/)
  assert.equal(app.busy('42'),false)
  await page.goto(await invite('gog'))
  await page.click('#start')
  await panel.locator('html.noVNC_connected').waitFor({state:'attached',timeout:15000})
  await command('/cancel',/закрито/)
  await page.locator('iframe').waitFor({state:'detached',timeout:5000})
  assert.deepEqual(await browser.linked(),['steam'])
  await assert.rejects(desktop('43',1).linked())
  await command('/status',/Розклад увімкнено/)
  await command('/claim',/Запит передано/)
  await reply(/Перевірку завершено/)
  await command('/pause',/Розклад на паузі/)
  await command('/claim',/Запит передано/)
  await reply(/Перевірку завершено/)
  await command('/resume',/Розклад увімкнено/)
  await command('/unlink steam',/Профіль магазину видалено/)
  assert.deepEqual(await browser.linked(),[])
  assert.equal((await page.request.get(origin+'/health')).status(),200)
  console.log('Telegram fixture → HTTPS → noVNC → Chromium OK')
} finally {
  await app.cancel('42')
  await browser.close().catch(()=>{})
  await client.close()
  tls.close()
  app.server.close()
}
process.exit(0)
