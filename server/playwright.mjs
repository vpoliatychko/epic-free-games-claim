import { createRequire } from 'node:module'

export const { chromium } = createRequire(new URL('../wxt-dev-wxt/package.json', import.meta.url))('playwright')
