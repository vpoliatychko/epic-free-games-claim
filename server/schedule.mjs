import { Cron } from 'croner'

export function schedule(expression='0 9,21 * * *',timezone='Europe/Kyiv') {
  return new Cron(expression,{timezone,paused:true})
}

// A missed deadline becomes one catch-up job, never a backlog of runs.
export function due(user,now) {
  return !user.paused && !user.job && user.stores.length>0 && user.nextAt<=now
}

export function enqueue(user,key,manual=false) {
  if (user.job || !user.stores.length || (!manual && user.paused)) return false
  user.job={key,manual,remaining:[...user.stores],failed:[]}
  return true
}
