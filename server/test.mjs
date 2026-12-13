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
  const open=async path=>({begin:async()=>{},end:async save=>save?result:'cancelled',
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
