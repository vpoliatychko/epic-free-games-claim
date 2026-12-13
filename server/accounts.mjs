import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile, readdir } from 'node:fs/promises'
import { stores } from './session.mjs'

// Only committed generation names survive restart. A failed verification or
// interrupted login can never replace a working store profile.
export async function accounts(root,open) {
  await mkdir(root,{recursive:true})
  const index = root+'/accounts.json'
  const current = await readFile(index,'utf8').then(JSON.parse,e=>{
    if (e.code==='ENOENT') return {}
    throw e
  })
  const running = new Map()
  let pending
  async function discard(name) {
    if (name && /^account-[a-f0-9-]{36}$/.test(name)) await rm(root+'/'+name,{recursive:true,force:true})
  }
  for (const name of await readdir(root)) if (!Object.values(current).includes(name)) await discard(name)
  async function commit(store,name) {
    const previous=current[store]
    const next={...current,[store]:name}
    await writeFile(index+'.tmp',JSON.stringify(next),{flush:true})
    await rename(index+'.tmp',index)
    current[store]=name
    await discard(previous)
  }
  async function sleep(pause=false) {
    await Promise.allSettled([...running.values()].map(async b=>{
      try { if(pause) await b.active(false) }
      finally { await b.close() }
    }))
    running.clear()
  }
  async function get(store,paused=false) {
    if (!current[store] || pending) throw Error('Store unavailable')
    if (!running.has(store)) {
      const browser = await open(root+'/'+current[store],[store],false)
      running.set(store,browser)
    }
    const browser=running.get(store)
    try {
      const {active}=await browser.status()
      if ((active!==false)===paused) await browser.active(!paused)
      return browser
    } catch(error) { await sleep(); throw error }
  }
  const linked=()=>Object.keys(stores).filter(s=>current[s])
  async function end(save) {
    if (!pending) return 'cancelled'
    const {browser,name,store}=pending
    try {
      const result=await browser.end(save)
      await browser.close()
      if (result==='connected') {
        // A session cookie can disappear across a Chromium restart. Check
        // the persisted profile before retiring the previous generation.
        const reopened=await open(root+'/'+name,[store],false)
        try {
          const persisted=await reopened.verify(store)
          if(persisted!=='connected') return persisted
        } finally { await reopened.close() }
        await commit(store,name)
      }
      return result
    } finally {
      pending=undefined
      if (current[store]!==name) {
        await browser.close().catch(()=>{})
        await discard(name)
      }
    }
  }
  return {
    linked,sleep,end,
    async begin(store) {
      if (pending || !Object.hasOwn(stores,store)) throw Error('Invalid login')
      await sleep()
      const name='account-'+randomUUID()
      const browser=await open(root+'/'+name,[],true)
      pending={browser,store,name}
      try { await browser.begin(store) }
      catch (error) { await end(false); throw error }
    },
    async unlink(store) {
      await sleep()
      if (current[store]) await commit(store,undefined)
    },
    async status(paused=false) {
      const results={}
      for (const store of linked()) {
        const browser=await get(store,paused)
        try { results[store]=await browser.status() }
        catch (error) { await sleep(); throw error }
      }
      return results
    },
    async claim(key,paused=false) {
      for (const store of linked()) await (await get(store,paused)).claim(key)
    }
  }
}
