import {execFileSync} from 'node:child_process'
const project=JSON.parse(execFileSync('node',['server/compose.mjs',process.argv[2]??'2']))
for (const [name,service] of Object.entries(project.services)) {
  service.image='epic-claimer:review'
  delete service.build
  service.restart='no'
  if (name==='claimer') {
    delete service.ports
    delete service.healthcheck
    service.environment={FIXTURE:'yes',SLOTS:service.environment.SLOTS}
    service.network_mode='none'
    service.security_opt=project.services.worker1.security_opt
    service.command=['node','server/check-mini.mjs']

  } else service.command=['node','server/worker.mjs','fixture']
}
console.log(JSON.stringify(project))
