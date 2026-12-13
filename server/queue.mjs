// At most one task per Telegram ID. Waiting for a predecessor consumes no slot.
export function queue(limit = 4) {
  const tails = new Map()
  const waiting = []
  let running = 0
  return function run(id, task) {
    const previous = tails.get(id) ?? Promise.resolve()
    const next = previous.catch(()=>{}).then(async()=>{
      if (running >= limit) await new Promise(resolve=>waiting.push(resolve))
      else running++
      try { return await task() }
      finally {
        if (waiting.length) waiting.shift()()
        else running--
        if (tails.get(id) === next) tails.delete(id)
      }
    })
    tails.set(id,next)
    return next
  }
}

// Acknowledge only after the minimal command is part of the same disk snapshot.
// Never store arbitrary Telegram messages or attachments.
export function receive(state,updates,authorize,save) {
  const before = {inbox:[...state.inbox],pins:{...state.pins},offset:state.offset}
  try {
    for (const update of updates) {
      if (update.update_id < (state.offset ?? 0)) continue
      const id = authorize(update.message)
      if (id) {
        const text = update.message.text?.trim() ?? ''
        const command = /^\/(?:claim|pause|resume|cancel|status|start|(?:un)?link(?:\s+(?:epic|steam|gog|indiegala|primegaming))?)$/i
        state.inbox.push({id,key:update.update_id,text:command.test(text)?text:'/start'})
      }
      state.offset = update.update_id+1
    }
    if (updates.length) save()
  } catch (error) {
    Object.assign(state,before)
    state.offset = before.offset
    throw error
  }
}

export function log(event,id,error) {
  console.warn(JSON.stringify({time:new Date().toISOString(),event,id,
    reason:error?.name,code:typeof error?.code === 'string' ? error.code : undefined}))
}
