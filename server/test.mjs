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
