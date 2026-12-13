import { readFileSync, writeFileSync } from 'node:fs'
const folder = process.argv[2]
const file = folder + '/manifest.json'
const manifest = JSON.parse(readFileSync(file))
manifest.host_permissions.push(...manifest.optional_host_permissions)
delete manifest.optional_host_permissions
writeFileSync(file, JSON.stringify(manifest))
writeFileSync(folder + '/bridge.html', '<!doctype html><title>Telegram</title>')
