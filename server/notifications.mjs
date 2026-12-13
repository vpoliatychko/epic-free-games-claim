import { stores } from './session.mjs'

export function notifications(previous={},status) {
  const last={},changes=[]
  for(const [store,data] of Object.entries(status)) {
    const before=previous[store]
    const loggedIn=data[store+'LoggedIn']??null
    const count=data.counter??0
    const games=new Map()
    for(const game of data[store+'Games']??[]) {
      if (!game.claimed || !game.title) continue
      try {
        const link=new URL(game.link)
        if(link.protocol!=='https:' || !stores[store].some(host=>link.hostname===host || link.hostname.endsWith('.'+host))) continue
        games.set(link.origin+link.pathname,String(game.title).replace(/[\r\n]/g,' ').slice(0,100))
      } catch {}
    }
    last[store]={loggedIn,count,owned:[...games.keys()]}
    if(loggedIn===false && before?.loggedIn!==false) changes.push('Потрібен вхід — /link '+store)
    const delta=count-(before?.count??0)
    if(delta>0) {
      changes.push(store+' — отримано ігор: '+delta)
      // Library entries also include games owned before linking. Report only
      // changed entries, separately from the confirmed counter.
      if(before) for(const [url,title] of games) {
        if(!before.owned.includes(url)) changes.push('У бібліотеці — '+title+' '+url)
      }
    }
  }
  return {last,changes}
}
