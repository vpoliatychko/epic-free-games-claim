import { rmSync, existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { allowed, authorize, whitelist } from './access.mjs'
import { desktop } from './desktop.mjs'
import { miniApp } from './mini.mjs'
import { notifications } from './notifications.mjs'
import { gateway } from './egress.mjs'
import { stores } from './session.mjs'

import { schedule, due, enqueue } from './schedule.mjs'
import { queue, receive, log } from './queue.mjs'

process.umask(0o077)
const token = process.env.TELEGRAM_BOT_TOKEN
if (!token) throw Error('Missing TELEGRAM_BOT_TOKEN')
delete process.env.TELEGRAM_BOT_TOKEN
const list = whitelist(process.env.TELEGRAM_ALLOWLIST)
const slots=Number(process.env.SLOTS)
if (!Number.isInteger(slots) || slots<1) throw Error('Missing worker slots')
for(let i=1;i<=slots;i++) {
  // Requests from a previous process are no longer waiting for RPC.
  rmSync('/wake/'+i,{force:true})
  rmSync('/channels/'+i+'/wake',{force:true})
  gateway('/channels/'+i+'/https')
}
let lastPoll=0
const file = '/data/state.json'
const state = existsSync(file) ? JSON.parse(readFileSync(file)) : {users:{},pins:{}}
if (Object.values(state.users).some(u=>u.slot>slots)) throw Error('Increase worker slots to match state.json')
state.inbox ??= []
const run = queue()
const calendar=schedule(process.env.CLAIM_CRON,process.env.CLAIM_TZ)
const nextTime=()=>calendar.nextRun().getTime()
const localTime=ms=>new Date(ms).toLocaleString('uk-UA',{timeZone:process.env.CLAIM_TZ??'Europe/Kyiv'})
const scheduleId=JSON.stringify([process.env.CLAIM_CRON,process.env.CLAIM_TZ])
for (const user of Object.values(state.users)) {
  if (state.scheduleId!==scheduleId || !user.nextAt) user.nextAt=nextTime()
}
state.scheduleId=scheduleId
save()
function save() {
  writeFileSync(file+'.tmp', JSON.stringify(state),{flush:true})
  renameSync(file+'.tmp',file)
}
const browsers = new Map()
function browserFor(id) {
  const user = state.users[id]
  if (!user.slot) {
    const next = 1 + Math.max(0,...Object.values(state.users).map(u=>u.slot ?? 0))
    if (next>slots) throw Error('Not enough worker slots')
    user.slot = next
    save()
  }
  if (!browsers.has(id)) browsers.set(id,desktop(id,user.slot))
  return browsers.get(id)
}

export const mini = miniApp({
  origin:process.env.MINI_APP_URL,token,
  allowed:id=>allowed(id,list,state.pins),
  healthy:()=>Date.now()-lastPoll<75000,
  begin:(id,store)=>run(id,async()=>{
    state.users[id] ??= {stores:[],signedOut:[]}
    if (state.users[id].job) throw Error('Checking stores')
    const browser=browserFor(id)
    await browser.begin(store)
    return browser.socket
  }),
  end:(id,store,confirmed)=>run(id,async()=>{
    const user=state.users[id]
    const browser=browsers.get(id)
    if (!browser) return 'cancelled'
    const result=await browser.end(confirmed)
    if (result==='connected') {
      user.stores=await browser.linked()
      user.nextAt ??= nextTime()
      user.last ??= {}
      user.last[store]={loggedIn:true,count:0,owned:[]}
      save()
    }
    if (confirmed) {
      const message={connected:'Вхід підтверджено',signed_out:'Вхід не виконано',unknown:'Не вдалося підтвердити вхід'}
      tell(id,store+' — '+(message[result]??'Сеанс завершено')).catch(()=>{})
    }
    return result
  })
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
/unlink магазин — видалити профіль магазину та його історію
/status — стан і кількість ігор
/claim — перевірити зараз
/pause — призупинити розклад
/resume — відновити розклад
Магазини — ${Object.keys(stores).join(', ')}
Не надсилайте паролі або відкриті cookies.`

function report(user) {
  return [user.paused?'Розклад на паузі':'Розклад увімкнено',
    ...(user.job?['Перевірка у черзі або виконується']:[]),
    ...(!user.paused?['Наступна перевірка — '+localTime(user.nextAt)]:[]),
    ...(user.checkedAt?['Остання спроба — '+localTime(user.checkedAt)]:[]),
    ...user.stores.map(s=>{
      const data=user.last?.[s]
      return s+' — '+({true:'вхід підтверджено',false:'потрібен вхід'}[data?.loggedIn]??'стан невідомий')+
        ' · отримано '+(data?.count??0)
    })].join('\n')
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
  if (user?.job && ['/link','/unlink'].includes(command)) return tell(id,'Дочекайтеся завершення перевірки.')
  if (command === '/link' && store) {
    if (!user?.slot && Math.max(0,...Object.values(state.users).map(u=>u.slot??0))>=slots)
      return tell(id,'Немає вільних профілів. Адміністратор має додати контейнер.')
    const url = mini.invite(id,store)
    return api('sendMessage',{chat_id:id,
      text:'Вхід у '+store+' на сервері бота. Кнопка одноразова, діє 10 хвилин. Не передавайте її іншим. /cancel скасує вхід.',
      reply_markup:{inline_keyboard:[[{text:'Відкрити '+store,web_app:{url}}]]}})
  }
  if (command === '/unlink' && store) {
    mini.revoke(id)
    if (!user?.stores.includes(store)) return tell(id,'Магазин не підключено.')
    await browserFor(id).unlink(store)
    if (user.last) delete user.last[store]
    user.stores = user.stores.filter(s => s !== store)
    save()
    if (!user.stores.length) {
      await browsers.get(id).close()
      browsers.delete(id)
    }
    return tell(id,'Профіль магазину видалено. Для відкликання сесії скористайтеся налаштуваннями магазину.')
  }
  if (!user?.stores.length || !['/claim','/pause','/resume','/status'].includes(command)) {
    const buttons = Object.keys(stores).map(s=>({text:'/link '+s}))
    return api('sendMessage',{chat_id:id,text:help,reply_markup:{
      keyboard:[buttons.slice(0,3),buttons.slice(3),[{text:'/status'},{text:'/claim'}]],resize_keyboard:true
    }})
  }
  if (command === '/claim') {
    if (!message.dispatched) {
      enqueue(user,'manual-'+message.key,true)
      message.dispatched = true
      save()
    }
    return tell(id,'Запит передано. Якщо перевірка вже триває, другу не буде запущено.')
  }
  if (command !== '/status') {
    user.paused=command==='/pause'
    if (!user.paused) user.nextAt=nextTime()
    save()
  }
  return tell(id,report(user))
}

async function check(id,user) {
  const job=user.job
  const store=job.remaining[0]
  try {
    const status=await browserFor(id).claim(store,job.key)
    const {last,changes}=notifications(user.last,{[store]:status})
    user.last={...user.last,...last}
    if(changes.length) (user.alerts??=[]).push(...changes)
  } catch(error) {
    log('check_failed',id,error)
    job.failed.push(store)
  }
  job.remaining.shift()
  if (!job.remaining.length || (user.paused && !job.manual)) {
    user.checkedAt=Date.now()
    if (job.failed.length) (user.alerts??=[]).push('Не вдалося перевірити — '+job.failed.join(', '))
    else if (job.manual) (user.alerts??=[]).push('Перевірку завершено.')
    delete user.job
  }
  save()
}

async function stop() {
  await Promise.allSettled([...browsers.values()].map(b => b.close()))
  process.exit(0)
}
process.on('SIGTERM',stop)
process.on('SIGINT',stop)
const scheduled = new Set()
const cancelQueue=queue()
function dispatch() {
  for (const item of state.inbox) {
    const {id} = item
    if (scheduled.has(id)) continue
    scheduled.add(id)
    const execute=item.text==='/cancel'?cancelQueue:run
    execute(id,async()=>{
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
// Keep command handling responsive while a checkout is in progress.
// A single drain loop bounds automated and manual checks to one Chromium.
async function monitor() {
  for (;;) {
    let worked=false
    for (const [id,user] of Object.entries(state.users)) {
      if (!allowed(id,list,state.pins) || !user.slot || mini.busy(id)) continue
      if (due(user,Date.now())) {
        enqueue(user,'scheduled-'+user.nextAt)
        user.nextAt=nextTime()
        save()
      }
      if (user.job && !user.job.manual && user.paused) {
        delete user.job
        save()
      }
      if (user.job) {
        worked=true
        await check(id,user)
      }
      if (user.alerts?.length) {
        try {
          await tell(id,user.alerts.join('\n').slice(0,4000))
          delete user.alerts
          save()
        } catch(error) { log('notification_failed',id,error) }
      }
    }
    if (!worked) await delay(2000)
  }
}
dispatch()
void monitor()
async function poll() {
  for (;;) {
    try {
      const updates = await api('getUpdates',{offset:state.offset,timeout:20,allowed_updates:['message']})
      lastPoll=Date.now()
      receive(state,updates,message=>authorize(message,list,state.pins),save)
      dispatch()
    } catch (error) {
      log('poll_failed',undefined,error)
      await delay(5000)
    }
  }
}
void poll()
