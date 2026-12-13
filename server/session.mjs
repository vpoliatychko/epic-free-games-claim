import { createRequire } from 'node:module'

export const { chromium } = createRequire(new URL('../wxt-dev-wxt/package.json', import.meta.url))('playwright')
export const stores = {
  epic: ['store.epicgames.com', 'epicgames.com'],
  steam: ['store.steampowered.com', 'steampowered.com', 'steamcommunity.com'],
  gog: ['www.gog.com', 'gog.com'],
  indieGala: ['freebies.indiegala.com', 'indiegala.com'],
  primeGaming: ['luna.amazon.com', 'amazon.com', 'amazon.de', 'amazon.fr', 'amazon.co.uk',
    'amazon.it', 'amazon.es', 'amazon.ca', 'amazon.nl', 'amazon.com.be', 'amazon.pl', 'amazon.se']
}

export function belongs(store, cookie) {
  const host = cookie.domain.replace(/^\./, '')
  return stores[store].some(domain => host === domain || host.endsWith('.' + domain))
}
