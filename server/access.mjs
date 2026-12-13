export function whitelist(raw = '') {
  const entries = raw.toLowerCase().split(',').map(s => s.trim().replace(/^@/,''))
  if (entries.some(e => !/^(?:[1-9]\d*|[a-z][\w]{3,31})$/.test(e))) throw Error('Invalid TELEGRAM_ALLOWLIST')
  return new Set(entries)
}

export function allowed(id, list, pins) {
  return list.has(id) || Object.entries(pins).some(([name,owner]) => list.has(name) && owner === id)
}

export function authorize(message, list, pins) {
  const from = message?.from
  if (!from || from.is_bot || message.chat?.type !== 'private' || message.chat.id !== from.id ||
      !Number.isSafeInteger(from.id) || from.id <= 0) return
  const id = String(from.id)
  const name = from.username?.toLowerCase()
  if (name && list.has(name) && !Object.hasOwn(pins,name)) pins[name] = id
  if (allowed(id,list,pins)) return id
}
