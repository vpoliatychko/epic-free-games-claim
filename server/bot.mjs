import { chmodSync, chownSync, existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { allowed, authorize, whitelist } from './access.mjs'
import { desktop } from './desktop.mjs'
import { miniApp } from './mini.mjs'
import { stores } from './session.mjs'

import { queue, receive, log } from './queue.mjs'

process.umask(0o077)
const token = process.env.TELEGRAM_BOT_TOKEN
if (!token) throw Error('Missing TELEGRAM_BOT_TOKEN')
delete process.env.TELEGRAM_BOT_TOKEN
const list = whitelist(process.env.TELEGRAM_ALLOWLIST)
chownSync('/data',0,0)
chmodSync('/data',0o711)
const file = '/data/state.json'
const state = existsSync(file) ? JSON.parse(readFileSync(file)) : {users:{},pins:{}}
state.inbox ??= []
const run = queue()
function save() {
  writeFileSync(file+'.tmp', JSON.stringify(state),{flush:true})
  renameSync(file+'.tmp',file)
}
const browsers = new Map()
function browserFor(id) {
  const user = state.users[id]
  if (!user.slot) {
    user.slot = 1 + Math.max(0,...Object.values(state.users).map(u=>u.slot ?? 0))
    save()
  }
  if (!browsers.has(id)) browsers.set(id,desktop(id,user.slot,user.stores))
  return browsers.get(id)
}

const mini = miniApp({
  origin:process.env.MINI_APP_URL,token,
  allowed:id=>allowed(id,list,state.pins),
  async begin(id,store) {
    state.users[id] ??= {stores:[],count:0,signedOut:[]}
    const browser = browserFor(id)
    await browser.begin(store)
    return browser.socket
  },
  async end(id,store,confirmed) {
    const user = state.users[id]
    const browser = browsers.get(id)
    try {
      await browser.end(confirmed)
      if (confirmed) {
        if (!user.stores.includes(store)) user.stores.push(store)
        user.signedOut = user.signedOut.filter(s=>s!==store)
        save()
        tell(id,'Магазин '+store+' увімкнено. Перевірте вхід через /claim і /status.').catch(()=>{})
      } else if (!user.stores.includes(store)) {
        await browser.unlink(store)
      }
    } finally {
      if (!user.stores.length) {
        await browser?.close().catch(()=>{})
        browsers.delete(id)
      }
    }
  }
})
mini.server.listen(8080,'0.0.0.0')

async function api(method, body) {
  const response = await fetch('https://api.telegram.org/bot'+token+'/'+method, {
    method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body),
    signal:AbortSignal.timeout(35000)
  })
  const json = await response.json()
  if (!json.ok) throw Error(method)
  return json.result
}
const tell = (id,text) => api('sendMessage',{chat_id:id,text})
const help = `/link магазин — прив’язати або оновити сесію
/cancel — закрити віддалений доступ
/unlink магазин — видалити cookies і вимкнути магазин
/status — стан і кількість ігор
/claim — перевірити зараз
/pause — призупинити розклад
/resume — відновити розклад
Магазини — ${Object.keys(stores).join(', ')}
Не надсилайте паролі або відкриті cookies.`

function report(user, status) {
  return [status.active === false ? 'Розклад на паузі' : 'Розклад увімкнено',
    'Підтверджено ігор — '+(status.counter ?? 0),
    ...user.stores.map(s => s+' — '+({true:'вхід підтверджено', false:'потрібен вхід'}[status[s+'LoggedIn']] ?? 'вхід не перевірено'))
  ].join('\n')
}

async function handle(id, message) {
  const [command, name] = (message.text ?? '').trim().split(/\s+/)
  const store = Object.keys(stores).find(s => s.toLowerCase() === name?.toLowerCase())
  const user = state.users[id]
  if (command === '/cancel') {
    await mini.cancel(id)
    return tell(id,'Доступ до віддаленого браузера закрито.')
  }
  if (mini.busy(id)) return tell(id,'Відкрито браузер. Завершіть вхід або надішліть /cancel.')
  if (command === '/link' && store) {
    const url = mini.invite(id,store)
    return api('sendMessage',{chat_id:id,
      text:'Вхід у '+store+' на сервері бота. Кнопка одноразова, діє 10 хвилин. Не передавайте її іншим. /cancel скасує вхід.',
      reply_markup:{inline_keyboard:[[{text:'Відкрити '+store,web_app:{url}}]]}})
  }
  if (command === '/unlink' && store) {
    await mini.cancel(id)
    if (!user?.stores.includes(store)) return tell(id,'Магазин не підключено.')
    await browserFor(id).unlink(store)
    user.stores = user.stores.filter(s => s !== store)
    save()
    if (!user.stores.length) {
      await browsers.get(id).close()
      browsers.delete(id)
    }
    return tell(id,'Cookies видалено. Для відкликання сесії скористайтеся налаштуваннями магазину.')
  }
  if (!user?.stores.length || !['/claim','/pause','/resume','/status'].includes(command)) {
    const buttons = Object.keys(stores).map(s=>({text:'/link '+s}))
    return api('sendMessage',{chat_id:id,text:help,reply_markup:{
      keyboard:[buttons.slice(0,3),buttons.slice(3),[{text:'/status'},{text:'/claim'}]],resize_keyboard:true
    }})
  }
  const browser = browserFor(id)
  if (command === '/claim') {
    if (!message.dispatched) {
      await browser.send('claim')
      message.dispatched = true
      save()
    }
    return tell(id,'Запит передано. Якщо перевірка вже триває, другу не буде запущено.')
  }
  if (command !== '/status') await browser.active(command === '/resume')
  return tell(id,report(user,await browser.status()))
}

async function notify(id,user) {
  const status = await browserFor(id).status()
  const count = status.counter ?? 0
  const signedOut = user.stores.filter(s => status[s+'LoggedIn'] === false)
  const changes = signedOut.filter(s => !user.signedOut.includes(s)).map(s => 'Потрібен вхід — /link '+s)
  if (count > user.count) changes.unshift('Отримано нових ігор — '+(count-user.count))
  if (changes.length) {
    try { await tell(id,changes.join('\n')) }
    catch {
      log('notification_failed',id)
      return
    }
  }
  if (count !== user.count || signedOut.join() !== user.signedOut.join()) {
    Object.assign(user,{count,signedOut})
    save()
  }
}

async function stop() {
  await Promise.allSettled([...browsers.values()].map(b => b.close()))
  process.exit(0)
}
process.on('SIGTERM',stop)
process.on('SIGINT',stop)
const scheduled = new Set()
function dispatch() {
  for (const item of state.inbox) {
    const {id} = item
    if (scheduled.has(id)) continue
    scheduled.add(id)
    run(id,async()=>{
      if (allowed(id,list,state.pins)) {
        for (let attempt=0; attempt<3; attempt++) {
          try { await handle(id,item); break }
          catch (error) {
            log('command_failed',id,error)
            if (attempt < 2) await delay(1000 * (attempt+1))
            else await tell(id,'Команда не завершена. Перевірте /status.').catch(()=>{})
          }
        }
      }
      state.inbox = state.inbox.filter(i=>i.key !== item.key)
      save()
    }).finally(()=>{scheduled.delete(id); dispatch()})
  }
}
async function monitor() {
  for (;;) {
    await Promise.all(Object.entries(state.users).map(([id,user])=>run(id,async()=>{
      if (mini.busy(id) || !allowed(id,list,state.pins) || !user.stores.length) return
      try { await notify(id,user) }
      catch (error) {
        log('profile_unavailable',id,error)
        await browsers.get(id)?.close().catch(()=>{})
        browsers.delete(id)
      }
    })))
    await delay(20000)
  }
}
dispatch()
void monitor()
for (;;) {
  try {
    const updates = await api('getUpdates',{offset:state.offset,timeout:20,allowed_updates:['message']})
    receive(state,updates,message=>authorize(message,list,state.pins),save)
    dispatch()
  } catch (error) {
    log('poll_failed',undefined,error)
    await delay(5000)
  }
}
