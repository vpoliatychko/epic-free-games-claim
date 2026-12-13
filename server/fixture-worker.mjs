// Test containers only. Serve the upstream content scripts a deterministic
// storefront without any Internet access, passwords or real accounts.
import { chromium } from './session.mjs'
import { fixture } from './smoke.mjs'
const launch=chromium.launchPersistentContext.bind(chromium)
chromium.launchPersistentContext=async(...args)=>{
  const context=await launch(...args)
  await fixture(context)
  return context
}
await import('./worker.mjs')
