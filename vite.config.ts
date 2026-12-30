import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// Emits sw.js: a service worker that stores every built file on first visit
// so the app opens with no network afterwards. The cache name changes with
// the file list, so a new build replaces the old copy.
function offline(): Plugin {
  return {
    name: 'offline',
    apply: 'build',
    generateBundle(_, bundle) {
      const assets = readdirSync('public')
      const files = ['./', ...Object.keys(bundle), ...assets].filter((f) => f !== 'sw.js' && f !== 'index.html')
      const hash = createHash('sha1').update(files.join('|'))
      for (const name of assets) hash.update(readFileSync('public/' + name))
      const version = hash.digest('hex').slice(0, 10)
      const source = `const CACHE = 'junqi-${version}'
const FILES = ${JSON.stringify(files)}
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('junqi-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return
  // Module requests can send Origin even when the same-origin precache did not.
  e.respondWith(caches.match(e.request, { cacheName: CACHE, ignoreSearch: true, ignoreVary: true }).then((hit) => hit || fetch(e.request)))
})
`
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [react(), offline()],
  worker: { format: 'es' },
})
