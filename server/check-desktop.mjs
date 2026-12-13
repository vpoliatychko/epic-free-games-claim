import { desktop } from './desktop.mjs'
import assert from 'node:assert/strict'
const count=Number(process.env.SLOTS)
for (let i=1;i<=count;i++) {
  const owner=String(41+i)
  const worker=desktop(owner,i)
  if (!(await worker.linked()).length) {
    await worker.begin('steam')
    assert.equal(await worker.end(true),'connected')
  }
  await assert.rejects(desktop('5000',i).linked())
  assert.equal((await worker.status()).steam.steamLoggedIn,true)
}
console.log('Isolated browser slots verified:',count)
