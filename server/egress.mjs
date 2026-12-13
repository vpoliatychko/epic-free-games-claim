import { BlockList, connect, createServer, isIPv4 } from 'node:net'
import { createServer as http } from 'node:http'
import { lookup } from 'node:dns/promises'
import { rmSync } from 'node:fs'

const blocked = new BlockList()
for (const entry of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16',
  '172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16',
  '198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','224.0.0.0/3','168.63.129.16/32']) {
  const [address,bits]=entry.split('/')
  blocked.addSubnet(address,Number(bits))
}
export const publicIP = ip => isIPv4(ip) && !blocked.check(ip)

// Workers have no network interface except loopback. The gateway resolves
// once and connects to the vetted numeric address without terminating TLS.
export function gateway(path) {
  rmSync(path,{force:true})
  const server=http((_,res)=>res.writeHead(403).end())
  server.on('connect',async(req,client,head)=>{
    const match=/^([a-z0-9.-]{1,253}):443$/i.exec(req.url)
    if (!match) return client.destroy()
    client.on('error',()=>client.destroy())
    try {
      const {address}=await lookup(match[1],{family:4})
      if (!publicIP(address) || client.destroyed) return client.destroy()
      const remote=connect(443,address)
      client.on('close',()=>remote.destroy())
      remote.on('error',()=>client.destroy()).on('close',()=>client.destroy())
      remote.setTimeout(120000,()=>remote.destroy())
      remote.once('connect',()=>{
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        remote.write(head)
        client.pipe(remote).pipe(client)
      })
    } catch { client.destroy() }
  })
  return server.listen(path)
}

export function proxy(path) {
  return createServer(client=>{
    const tunnel=connect(path)
    client.on('error',()=>tunnel.destroy()).on('close',()=>tunnel.destroy())
    tunnel.on('error',()=>client.destroy()).on('close',()=>client.destroy())
    client.pipe(tunnel).pipe(client)
  }).listen(3128,'127.0.0.1')
}
