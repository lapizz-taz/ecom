// Fullfilio rider app: keeps the app's own page and code on the phone so it opens without a
// signal. Registered for /rider/ only (src/layouts/rider-layout.tsx); the admin and the stores are
// never controlled by it. Data requests (Supabase, the Worker's API) always go to the network: the
// app keeps what the rider records in its own queue and sends it when the signal is back.
/* eslint-env serviceworker */

const CACHE = 'fullfilio-rider-v1'
const SHELL = '/rider/'

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add(SHELL)).catch(() => undefined).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('fullfilio-rider-') && name !== CACHE) await caches.delete(name)
    await self.clients.claim()
  })())
})

const sameOrigin = (url) => url.origin === self.location.origin
// Built files carry their content's hash in the name, so a stored copy never goes stale.
const isAsset = (url) => sameOrigin(url) && (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/') || url.pathname === '/favicon.svg')

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)

  // Opening the app: the newest page when there is a signal, the stored one when there is none.
  if (request.mode === 'navigate' && sameOrigin(url) && url.pathname.startsWith('/rider/')) {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(request)
        if (fresh.ok) (await caches.open(CACHE)).put(SHELL, fresh.clone()).catch(() => undefined)
        return fresh
      } catch {
        return (await caches.match(SHELL)) || Response.error()
      }
    })())
    return
  }

  if (isAsset(url)) {
    event.respondWith((async () => {
      const cached = await caches.match(request)
      if (cached) return cached
      const fresh = await fetch(request)
      if (fresh.ok) (await caches.open(CACHE)).put(request, fresh.clone()).catch(() => undefined)
      return fresh
    })())
  }
})
