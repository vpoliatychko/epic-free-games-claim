import test from 'node:test'
import assert from 'node:assert/strict'
import { telegramId } from './mini.mjs'
import { createHmac } from 'node:crypto'
import { authorize, whitelist, allowed } from './access.mjs'

test('only private messages, pin usernames, revoke after config change', () => {
  const pins = {}
  const list = whitelist('123, @Player')
  const msg = (id,username,type='private') => ({from:{id,username},chat:{id,type}})
  assert.throws(() => whitelist(''))
  assert.equal(authorize(msg(123,'a','group'),list,pins),undefined)
  assert.equal(authorize(msg(123),list,pins),'123')
  assert.equal(authorize(msg(42,'PLAYER'),list,pins),'42')
  assert.equal(authorize(msg(43,'player'),list,pins),undefined)
  assert.equal(authorize(msg(42,'renamed'),list,pins),'42')
  assert.equal(allowed('42',whitelist('123'),pins),false)
})

test('Telegram signature, expiry and ambiguous fields',()=>{
  function signed(date) {
    const user = '{"id":42,"first_name":"Ім’я"}'
    const secret = createHmac('sha256','WebAppData').update('test').digest()
    const hash = createHmac('sha256',secret).update('auth_date='+date+'\nuser='+user).digest('hex')
    return new URLSearchParams({user,auth_date:date,hash}).toString()
  }
  const valid = signed(Math.floor(Date.now()/1000))
  assert.equal(telegramId(valid,'test'),'42')
  assert.equal(telegramId(valid,'wrong'),undefined)
  assert.equal(telegramId(valid+'&user=x','test'),undefined)
  assert.equal(telegramId(signed(100),'test'),undefined)
})

import { queue,receive } from './queue.mjs'
test('slow users do not block other IDs, failures release slots and FIFO survives',async()=>{
  const run = queue(2)
  const events=[]
  const gate=Promise.withResolvers()
  const first=run('a',async()=>{await gate.promise; events.push(1); throw Error()})
  const next=run('a',()=>events.push(2))
  await run('b',()=>events.push(0))
  assert.deepEqual(events,[0])
  gate.resolve()
  await assert.rejects(first)
  await next
  assert.deepEqual(events,[0,1,2])
})
test('poll offset and commands survive restart together, deduplicate and rollback failed writes',()=>{
  const state={inbox:[]}
  const updates=[{update_id:5,message:{text:'/pause'}},{update_id:6,message:{text:'private'}}]
  assert.throws(()=>receive(state,updates,()=>42,()=>{throw Error()}))
  assert.equal(state.offset,undefined)
  let disk
  receive(state,updates,()=>42,()=>{disk=structuredClone(state)})
  receive(disk,updates,()=>42,()=>{})
  assert.deepEqual(disk.inbox.map(m=>m.text),['/pause','/start'])
  assert.equal(disk.offset,7)
})

import { accounts } from './accounts.mjs'
import { mkdtemp,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
test('cancel, failed verification and interrupted relink preserve history, switching accounts resets it',async t=>{
  const root=await mkdtemp(tmpdir()+'/profiles-')
  t.after(()=>rm(root,{recursive:true,force:true}))
  let result='connected'
  let persisted='connected'
  const open=async path=>({verify:async()=>persisted,begin:async()=>{},end:async save=>save?result:'cancelled',
    status:async()=>({path}),close:async()=>{}})
  let a=await accounts(root,open)
  const link=async save=>{ await a.begin('steam'); return a.end(save) }
  await link(true)
  const old=await a.status()
  await link(false)
  result='signed_out'
  assert.equal(await link(true),'signed_out')
  await a.begin('steam')
  a=await accounts(root,open)
  assert.deepEqual(await a.status(),old)
  result='connected'
  persisted='unknown'
  assert.equal(await link(true),'unknown')
  assert.deepEqual(await a.status(),old)
  persisted='connected'
  await link(true)
  assert.notDeepEqual(await a.status(),old)
  await a.unlink('steam')
  assert.deepEqual((await accounts(root,open)).linked(),[])
})

import { publicIP } from './egress.mjs'
test('egress only accepts public IPv4',()=>{
  for (const ip of ['127.0.0.1','::1','192.168.1.2','172.17.0.1','10.0.0.1','169.254.169.254','100.100.100.200','168.63.129.16','::ffff:10.0.0.1']) assert.equal(publicIP(ip),false)
  assert.equal(publicIP('1.1.1.1'),true)
})

import { notifications } from './notifications.mjs'
test('only changed library entries are shown without private URL parameters',()=>{
  const old={steam:{count:1,owned:['https://store.steampowered.com/app/10'],loggedIn:true}}
  const game={title:'Example',claimed:true,link:'https://store.steampowered.com/app/20?code=private'}
  const data={steam:{counter:2,steamLoggedIn:true,steamGames:[game,{...game,link:'https://bad.example/'}]}}
  const {last,changes}=notifications(old,data)
  assert.deepEqual(changes,['steam — отримано ігор: 1','У бібліотеці — Example https://store.steampowered.com/app/20'])
  assert.deepEqual(notifications(last,data).changes,[])
  data.steam.steamLoggedIn=false
  assert.deepEqual(notifications(last,data).changes,['Потрібен вхід — /link steam'])
})

test('success and failure always release the browser',async t=>{
  const root=await mkdtemp(tmpdir()+'/restart-')
  t.after(()=>rm(root,{recursive:true,force:true}))
  let broken=false,live=0
  const manager=await accounts(root,async()=>{
    live++
    return {
      begin:async()=>{},end:async()=> 'connected',verify:async()=> 'connected',
      status:async()=>{ if(broken) throw Error('closed'); return {active:true} },
      close:async()=>{live--}
    }
  })
  await manager.begin('epic')
  await manager.end(true)
  await manager.status()
  broken=true
  await assert.rejects(manager.status())
  assert.equal(live,0)
  broken=false
  await manager.status()
  assert.equal(live,0)
  await manager.sleep()
  assert.equal(live,0)
})

import { execFileSync } from 'node:child_process'
test('generated workers have no network, bot credentials or shared profile volumes',()=>{
  const project=JSON.parse(execFileSync('node',[new URL('./compose.mjs',import.meta.url).pathname,'5']))
  const seen=new Set()
  for (let i=1;i<=5;i++) {
    const worker=project.services['worker'+i]
    assert.equal(worker.profiles,undefined)
    assert.equal(worker.labels['org.freegameclaimer.worker'],'true')
    assert.match(worker.command[2],/if \[ -f \/ipc\/wake \]/)
    assert.equal(worker.restart,'no')
    assert.equal(worker.image,project.services.claimer.image)
    assert.equal(project.services.claimer.depends_on.controller.condition,'service_healthy')
    assert.equal(worker.network_mode,'none')
    assert.equal(worker.environment.CHROMIUM_SANDBOX,'true')
    assert.equal(worker.environment.TELEGRAM_BOT_TOKEN,undefined)
    assert.deepEqual(worker.cap_drop,['ALL'])
    for (const volume of worker.volumes) {
      assert.ok(!seen.has(volume))
      seen.add(volume)
    }
  }
})

import { schedule, due, enqueue } from './schedule.mjs'
test('Kyiv cron respects DST, coalesces missed runs and allows manual checks during pause',()=>{
  const cron=schedule()
  assert.equal(cron.nextRun(new Date('2026-07-01T00:00Z')).toISOString(),'2026-07-01T06:00:00.000Z')
  assert.equal(cron.nextRun(new Date('2026-12-01T00:00Z')).toISOString(),'2026-12-01T07:00:00.000Z')
  const user={stores:['steam','gog'],nextAt:100}
  assert.equal(due(user,99),false)
  assert.equal(due(user,20000),true)
  assert.equal(enqueue(user,'scheduled'),true)
  assert.equal(enqueue(user,'duplicate',true),false)
  assert.equal(due(user,30000),false)
  delete user.job
  user.paused=true
  assert.equal(due(user,30000),false)
  assert.equal(enqueue(user,'manual',true),true)
  assert.deepEqual(user.job.remaining,['steam','gog'])
})

test('only the networkless controller has an Engine socket and the offline stack has no host bindings',()=>{
  const generate=file=>JSON.parse(execFileSync('node',[new URL(file,import.meta.url).pathname]))
  const {services}=generate('./compose.mjs')
  const {controller,claimer}=services
  assert.equal(controller.network_mode,'none')
  assert.equal(controller.read_only,true)
  assert.deepEqual(controller.cap_drop,['ALL'])
  assert.deepEqual(Object.keys(controller.environment).sort(),['PROJECT','SLOTS'])
  assert.deepEqual(controller.volumes.filter(v=>typeof v==='string'),['signals:/wake:ro'])
  assert.ok(claimer.volumes.includes('signals:/wake'))
  for(const [name,service] of Object.entries(services)) {
    const bindings=service.volumes.filter(v=>v.type==='bind')
    assert.equal(bindings.length,name==='controller'?1:0)
    if (name==='controller') {
      assert.equal(bindings[0].target,'/run/docker.sock')
      assert.equal(bindings[0].bind.create_host_path,false)
    } else assert.doesNotMatch(JSON.stringify(service),/docker\.sock/)
  }
  const fixture=generate('./test-compose.mjs')
  for(const service of Object.values(fixture.services)) {
    assert.equal(service.network_mode,'none')
    assert.ok(service.volumes.every(v=>typeof v==='string' && Object.hasOwn(fixture.volumes,v.split(':')[0])))
  }
})
