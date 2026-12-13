import { stores } from './session.mjs'
import { chromium } from './playwright.mjs'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export async function launch(profile, folder, enabled, executablePath, remote = false, configure) {
  const extension = resolve(folder)
  const context = await chromium.launchPersistentContext(profile, {
    channel:'chromium', executablePath, headless:!remote, viewport:null, acceptDownloads:false,
    proxy: process.env.BROWSER_PROXY ? {server:process.env.BROWSER_PROXY} : undefined,
    chromiumSandbox:process.env.CHROMIUM_SANDBOX === 'true',
    args:['--window-position=0,0','--window-size=900,760','--disable-save-password-bubble',
      '--disable-extensions-except='+extension, '--load-extension='+extension]
  })
  try {
    await configure?.(context)
    const worker = context.serviceWorkers().find(w=>w.url().startsWith('chrome-extension:')) ??
      await context.waitForEvent('serviceworker',w=>w.url().startsWith('chrome-extension:'))
    const url = new URL('bridge.html',worker.url()).href
    let page
    async function evaluate(fn,args) {
      if (!page || page.isClosed() || page.url() !== url) {
        page = await context.newPage()
        await page.goto(url)
      }
      return page.evaluate(fn,args)
    }
    const set = values => evaluate(v=>chrome.storage.local.set(v),values)
    const send = action => evaluate(action=>chrome.runtime.sendMessage({target:'background',action}),action)
    const toggles = Object.fromEntries(Object.keys(stores).map(s=>[s+'Check',enabled.includes(s)]))
    await set({...toggles,active:false})
    const status = () => evaluate(async names=>{
      const keys = names.flatMap(s=>[s+'LoggedIn',s+'Games'])
      const data = await chrome.storage.local.get(['counter','active','lastOpened',...keys])
      if (Array.isArray(data.counter)) data.counter = data.counter.reduce((n,v)=>typeof v==='number'?n+v:n,0)
      return data
    },Object.keys(stores))
    async function active(value) {
      await set({active:value})
      await send('updateActive')
    }
    let login
    return {
      status,active,send,close:()=>context.close(),
      async claim(key) {
        const previous = await evaluate(()=>chrome.storage.local.get('serverClaimUpdate'))
        if (previous.serverClaimUpdate===key) return
        // runtime.sendMessage acknowledges immediately. The background
        // writes its run summary only after completing the claim loop.
        const lastRun=()=>evaluate(async()=>{
          const {activityLog=[],isClaiming}=await chrome.storage.local.get(['activityLog','isClaiming'])
          return !isClaiming && activityLog.findLast(row=>row.text.startsWith('run (Claim now'))?.at
        })
        const previousRun=await lastRun()
        await send('claim')
        const deadline=Date.now()+30*60000
        for (;;) {
          await delay(1000)
          const at=await lastRun()
          if (at && at!==previousRun) break
          if (Date.now()>=deadline) throw Error('Claim timeout')
        }
        await set({serverClaimUpdate:key})
      },
      async begin(store) {
        await active(false)
        const tab = await context.newPage()
        login = {tab,store}
        await tab.bringToFront()
        await tab.goto('https://'+stores[store][0],{waitUntil:'commit',timeout:20000})
      },
      async end(save) {
        if (!login || !save) return 'cancelled'
        return this.verify(login.store)
      },
      async verify(store) {
        // Discard any old signal from an earlier page and ask the upstream
        // content script to inspect a fresh load of the store.
        for (const tab of context.pages()) if (tab!==page) await tab.close().catch(()=>{})
        const key = store+'LoggedIn'
        await set({[key]:null,[store+'Check']:true,loginRecheckAt:null})
        const probe = await context.newPage()
        try {
          await probe.goto('https://'+stores[store][0],{waitUntil:'domcontentloaded',timeout:20000})
          if (store==='primeGaming') await send('recheckLogins')
          for(let i=0;i<32;i++) {
            const value = (await status())[key]
            if (value===true) return 'connected'
            if (value===false) return 'signed_out'
            await delay(250)
          }
        } catch { return 'unknown' }
        finally { await probe.close().catch(()=>{}) }
        return 'unknown'
      }
    }
  } catch (error) {
    await context.close()
    throw error
  }
}
