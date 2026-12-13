import assert from 'node:assert/strict'
import { launch } from './browser.mjs'
export async function fixture(context,loggedIn=true) {
  await context.route('**/*',route=>route.fulfill({contentType:'text/html',
    body:'<div id="global_actions">'+(loggedIn?'<span id="account_pulldown"></span>':'')+'</div>'}))
}
if (process.argv[1]===import.meta.filename) {
  for (const signedIn of [true,false]) {
    let context
    const browser = await launch('',process.argv[2],[],process.argv[3],false,async c=>{
      context=c
      await fixture(c,signedIn)
    })
    try {
      await browser.begin('steam')
      await context.pages().find(p=>p.url().endsWith('/bridge.html')).close()
      assert.equal((await browser.status()).active,false)
      assert.equal(await browser.end(true),signedIn?'connected':'signed_out')
      await browser.send('recheckLogins')
    } finally { await browser.close() }
  }
  console.log('Upstream login signals and bridge recovery OK')
}
