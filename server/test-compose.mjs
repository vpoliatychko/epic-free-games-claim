// Offline integration stack: no host socket, no network, no bot secrets.
// Fake Engine signals test workers via disposable, per-slot volumes.
import {execFileSync} from 'node:child_process'
const project=JSON.parse(execFileSync('node',['server/compose.mjs',process.argv[2]??'2']))
const {claimer,controller}=project.services
delete claimer.ports
delete claimer.healthcheck
claimer.environment={FIXTURE:'yes',SLOTS:claimer.environment.SLOTS}
claimer.network_mode='none'
claimer.security_opt=project.services.worker1.security_opt
claimer.command=['sleep','infinity']
project.volumes.mock={}
controller.volumes=['signals:/wake:ro','mock:/run:ro']
controller.depends_on=['engine']
const engine=project.services.engine={
  image:claimer.image,init:true,pull_policy:'never',network_mode:'none',cap_drop:['ALL'],
  environment:{...controller.environment,FIXTURE:'yes'},
  volumes:['mock:/run'],command:['node','server/mock-engine.mjs']
}
for (const [name,service] of Object.entries(project.services)) {
  service.restart='no'
  if (!name.startsWith('worker')) continue
  const trigger='trigger'+name.slice(6)
  project.volumes[trigger]={}
  engine.volumes.push(trigger+':/'+trigger)
  service.volumes.push(trigger+':/trigger')
  const boot=service.command[2].replace('exec node server/worker.mjs;', 'node server/worker.mjs fixture;')
  // The idle shell simulates a stopped container. Its child is the real RPC
  // server, launched only after the controller successfully calls /start.
  service.command=['sh','-ec',`while :; do
    if [ -f /trigger/start ]; then
      ${boot}
      rm -f /trigger/start
    fi
    sleep 0.2
  done`]
}
// Test stand-ins need writable volume roots. No root process in any browser.
engine.user='0:0'
for(const service of Object.values(project.services)) {
  if (service.volumes.some(v=>typeof v!=='string')) throw Error('Unexpected host binding in test stack')
}
console.log(JSON.stringify(project))
