import assert from 'node:assert/strict'
import { launch } from './browser.mjs'
const browser = await launch('', process.argv[2], [], process.argv[3])
try {
  await browser.active(false)
  assert.equal((await browser.status()).active,false)
  await browser.unlink('steam')
  await browser.send('claim')
} finally {
  await browser.close()
}
