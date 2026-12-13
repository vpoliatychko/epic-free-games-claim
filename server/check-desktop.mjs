import { desktop } from './desktop.mjs'
import { connect } from 'node:net'
import { once } from 'node:events'
import { chmodSync } from 'node:fs'
import assert from 'node:assert/strict'
process.umask(0o077)
chmodSync('/data',0o711)
const a = desktop('41',1,[])
const b = desktop('42',2,[])
try {
  await a.active(false)
  assert.equal((await a.status()).active,false)
  assert.notEqual((await b.status()).active,false)
  for (const [browser,port] of [[a,6001],[b,6002]]) {
    const socket = connect(browser.socket)
    assert.match(String((await once(socket,'data'))[0]),/^RFB /)
    socket.destroy()
    await assert.rejects(once(connect(port,'127.0.0.1'),'connect'))
  }
} finally { await Promise.allSettled([a.close(),b.close()]) }
const reopened = desktop('41',1,[])
try {
  assert.equal((await reopened.status()).active,false)
  console.log('Two isolated desktops and profile restart OK')
} finally { await reopened.close().catch(()=>{}) }
