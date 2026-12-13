// All workers are created by Compose. Only the isolated controller may
// contact Docker, and it starts existing, labelled containers by ID.
const count=Number(process.argv[2]??2)
if (!Number.isInteger(count)||count<1||count>100) throw Error('Expected 1..100 slots')
const restricted={cap_drop:['ALL'],security_opt:['no-new-privileges:true']}
const base={...restricted,image:'${COMPOSE_PROJECT_NAME}-claimer:local',init:true,user:'1000:1000',stop_grace_period:'45s'}
const controller={
  ...restricted,build:'./server/controller',pull_policy:'build',restart:'unless-stopped',init:true,
  network_mode:'none',read_only:true,
  environment:{PROJECT:'${COMPOSE_PROJECT_NAME}',SLOTS:String(count)},
  volumes:[
    'signals:/wake:ro',
    {type:'bind',source:'${DOCKER_SOCKET:-/var/run/docker.sock}',target:'/run/docker.sock',read_only:true,bind:{create_host_path:false}}
  ],
  healthcheck:{test:['CMD','/controller','check'],interval:'60s',timeout:'12s',start_period:'15s',start_interval:'1s',retries:3}
}
const claimer={
  ...base,build:'.',pull_policy:'build',restart:'unless-stopped',
  depends_on:{controller:{condition:'service_healthy'}},
  environment:{
    SLOTS:String(count),CLAIM_CRON:'${CLAIM_CRON:-0 9,21 * * *}',CLAIM_TZ:'${CLAIM_TZ:-Europe/Kyiv}',
    TELEGRAM_BOT_TOKEN:'${TELEGRAM_BOT_TOKEN:-}',TELEGRAM_ALLOWLIST:'${TELEGRAM_ALLOWLIST:-}',MINI_APP_URL:'${MINI_APP_URL:-}'
  },
  ports:['127.0.0.1:8080:8080'],volumes:['profiles:/data','signals:/wake'],
  healthcheck:{test:['CMD','node','-e',"fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1))"],
    interval:'30s',timeout:'5s',retries:3}
}
const services={controller,claimer}
const volumes={profiles:{},signals:{}}
for(let i=1;i<=count;i++) {
  volumes['ipc'+i]={}
  volumes['vault'+i]={}
  claimer.volumes.push('ipc'+i+':/channels/'+i)
  services['worker'+i]={
    ...base,restart:'no',pull_policy:'never',hostname:'browser'+i,network_mode:'none',shm_size:'1gb',
    labels:{'org.freegameclaimer.worker':'true'},
    security_opt:[...restricted.security_opt,'seccomp=./server/seccomp.json'],
    environment:{CHROMIUM_SANDBOX:'true'},
    // On initial compose up the shell exits without loading Node or Chromium.
    command:['sh','-ec','if [ -f /ipc/wake ]; then exec node server/worker.mjs; fi'],
    volumes:['ipc'+i+':/ipc','vault'+i+':/vault']
  }
}
console.log(JSON.stringify({services,volumes},null,2))
