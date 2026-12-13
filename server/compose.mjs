// Generate a fixed number of independent volumes. No Docker daemon access at runtime.
const count=Number(process.argv[2]??2)
if (!Number.isInteger(count)||count<1||count>100) throw Error('Expected 1..100 slots')
const base={image:'${COMPOSE_PROJECT_NAME}-claimer:local',init:true,restart:'unless-stopped',user:'1000:1000',cap_drop:['ALL'],
  security_opt:['no-new-privileges:true'],stop_grace_period:'45s'}
const claimer={...base,build:'.',environment:{SLOTS:String(count),CLAIM_CRON:'${CLAIM_CRON:-0 9,21 * * *}',CLAIM_TZ:'${CLAIM_TZ:-Europe/Kyiv}',TELEGRAM_BOT_TOKEN:'${TELEGRAM_BOT_TOKEN:-}',TELEGRAM_ALLOWLIST:'${TELEGRAM_ALLOWLIST:-}',MINI_APP_URL:'${MINI_APP_URL:-}'},
  ports:['127.0.0.1:8080:8080'],volumes:['profiles:/data'],
  healthcheck:{test:['CMD','node','-e',"fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1))"],
    interval:'30s',timeout:'5s',retries:3}}
const services={claimer}
const volumes={profiles:{}}
for(let i=1;i<=count;i++) {
  volumes['ipc'+i]={}
  volumes['vault'+i]={}
  claimer.volumes.push('ipc'+i+':/channels/'+i)
  services['worker'+i]={...base,profiles:['workers'],restart:'no',pull_policy:'never',hostname:'browser'+i,network_mode:'none',shm_size:'1gb',
    security_opt:[...base.security_opt,'seccomp=./server/seccomp.json'],
    environment:{CHROMIUM_SANDBOX:'true'},command:['node','server/worker.mjs'],
    volumes:['ipc'+i+':/ipc','vault'+i+':/vault']}
}
console.log(JSON.stringify({services,volumes},null,2))
