const tg = window.Telegram?.WebApp
tg?.ready()
tg?.expand()
const el = selector => document.querySelector(selector)
const frame = el('iframe')
let control, timer, closing=false
async function post(path,body) {
  const response = await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  if (!response.ok) throw Error()
  return response.json()
}
function message(text) {
  clearInterval(timer)
  frame.remove()
  el('footer').hidden = true
  el('section').hidden = false
  el('section').textContent = text
}
async function finish(save) {
  if (closing) return
  closing = true
  try {
    const {result}=await post('/finish',{control,save})
    if (save && result!=='connected') return message('Вхід не підтверджено. Запросіть нову кнопку через /link.')
    message(save ? 'Магазин увімкнено. Перевірте стан у боті.' : 'Віддалений доступ закрито.')
    tg.close()
  } catch { message('Сеанс завершено. Перевірте /status у боті.') }
}
el('#start').onclick = async () => {
  el('#start').disabled = true
  el('#start').textContent = 'Запускаємо Chromium…'
  try {
    const nonce = new URLSearchParams(location.search).get('link')
    const session = await post('/open',{nonce,initData:tg.initData})
    control = session.control
    el('strong').textContent = session.store
    el('section').hidden = true
    el('footer').hidden = frame.hidden = false
    frame.addEventListener('load',()=>{
      const root = frame.contentDocument?.documentElement
      if (!root) return
      let connected = false
      function syncConnection() {
        if (root.classList.contains('noVNC_connected')) {
          connected = true
          el('#done').disabled = false
        } else if (connected && !closing) {
          observer.disconnect()
          message('З’єднання завершено. Для нового входу скористайтеся /link.')
        }
      }
      const observer = new MutationObserver(syncConnection)
      observer.observe(root,{attributes:true,attributeFilter:['class']})
      syncConnection()
    })
    frame.src = '/novnc/vnc.html#autoconnect=true&resize=scale&encrypt=true&path=desktop/'+session.ticket
    const until = Date.now()+session.remaining-1500
    timer = setInterval(()=>{
      const n = Math.ceil((until-Date.now())/1000)
      if(n<=0) return finish(false)
      el('#time').textContent = Math.floor(n/60)+':'+String(n%60).padStart(2,'0')
    },1000)
  } catch { message('Доступ недоступний. Запросіть нову кнопку через /link у приватному чаті з ботом.') }
}
el('#done').onclick = ()=>finish(true)
el('#cancel').onclick = ()=>finish(false)
