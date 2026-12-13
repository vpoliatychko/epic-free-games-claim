import { chromium, stores, belongs } from './session.mjs'
import { resolve } from 'node:path'

export async function launch(profile, folder, enabled, executablePath, remote = false) {
  const extension = resolve(folder)
  const context = await chromium.launchPersistentContext(profile, {
    channel:'chromium', executablePath, headless:!remote, viewport:null, acceptDownloads:false,
    args:['--window-position=0,0','--window-size=900,760','--disable-save-password-bubble','--disable-extensions-except=' + extension, '--load-extension=' + extension]
  })
  try {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    const page = await context.newPage()
    await page.goto(new URL('bridge.html', worker.url()).href)
    const set = values => page.evaluate(v => chrome.storage.local.set(v), values)
    const send = action => page.evaluate(action => chrome.runtime.sendMessage({target:'background',action}), action)
    const toggles = Object.fromEntries(Object.keys(stores).map(s => [s+'Check', enabled.includes(s)]))
    await set(toggles)
    let login
    return {
      async begin(store) {
        const tab = await context.newPage()
        login = {tab,store}
        await tab.bringToFront()
        await tab.goto('https://'+stores[store][0],{waitUntil:'commit',timeout:20000})
      },
      async end(save) {
        if (!login) return
        const {tab,store} = login
        login = undefined
        await tab.close().catch(()=>{})
        if (save) await set({[store+'Check']:true,[store+'LoggedIn']:null})
      },
      close: () => context.close(),
      send,
      async active(value) {
        await set({active:value})
        await send('updateActive')
      },
      status: () => page.evaluate(async keys => {
        const status = await chrome.storage.local.get(keys)
        if (Array.isArray(status.counter)) {
          status.counter = status.counter.reduce((n,v) => typeof v === 'number' ? n+v : n,0)
        }
        return status
      },
        ['counter','active','lastOpened',...Object.keys(stores).map(s => s+'LoggedIn')]),
      async unlink(store) {
        await set({[store+'Check']:false, [store+'LoggedIn']:null})
        for (const c of await context.cookies()) {
          if (belongs(store,c)) await context.clearCookies({domain:c.domain,name:c.name,path:c.path})
        }
      }
    }
  } catch (error) {
    await context.close()
    throw error
  }
}
