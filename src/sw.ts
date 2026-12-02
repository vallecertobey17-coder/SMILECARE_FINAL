/// <reference lib="webworker" />
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching'
import { registerRoute } from 'workbox-routing'
import { CacheFirst, NetworkFirst, StaleWhileRevalidate } from 'workbox-strategies'
import { ExpirationPlugin } from 'workbox-expiration'

declare let self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>
}

// 1. Precache versioned App Shell (HTML, JS, CSS, bundled assets)
cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)

// 2. Public Schedules, Announcements & Medicine Availability: StaleWhileRevalidate
registerRoute(
  ({ url, request }) =>
    request.method === 'GET' &&
    (url.pathname.startsWith('/api/v1/schedules/public') ||
      url.pathname.startsWith('/api/v1/schedules/weather') ||
      url.pathname.startsWith('/api/v1/announcements') ||
      url.pathname.startsWith('/api/v1/inventory/availability')),
  new StaleWhileRevalidate({
    cacheName: 'smilecare-public-swr-v2',
    plugins: [new ExpirationPlugin({ maxEntries: 60, maxAgeSeconds: 7 * 24 * 3600 })],
  })
)

// 3. Operational API GETs (Inventory, Residents, Queue, Dispensing, Clinical): NetworkFirst (3s timeout)
registerRoute(
  ({ url, request }) =>
    request.method === 'GET' &&
    url.pathname.startsWith('/api/v1/') &&
    !url.pathname.startsWith('/api/v1/auth/') &&
    !url.pathname.startsWith('/api/v1/admin/analytics/traffic') &&
    !url.pathname.startsWith('/api/v1/metrics'),
  new NetworkFirst({
    cacheName: 'smilecare-operational-api-v2',
    networkTimeoutSeconds: 3,
    plugins: [new ExpirationPlugin({ maxEntries: 120, maxAgeSeconds: 24 * 3600 })],
  })
)

// 4. Same-Origin Images, Icons & Google Fonts: CacheFirst (never trap cross-origin map tiles)
registerRoute(
  ({ url, request }) =>
    (url.origin === self.location.origin &&
      (request.destination === 'image' ||
        request.destination === 'font' ||
        url.pathname.startsWith('/images/') ||
        url.pathname.startsWith('/icons/'))) ||
    url.hostname.endsWith('fonts.gstatic.com'),
  new CacheFirst({
    cacheName: 'smilecare-static-media-v3',
    plugins: [new ExpirationPlugin({ maxEntries: 100, maxAgeSeconds: 30 * 24 * 3600 })],
  })
)

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.delete('smilecare-static-media-v2').catch(() => undefined))
})

// 5. Controlled Update Activation (Only skipWaiting when explicitly confirmed by client after outbox is empty)
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting()
  }
  if (event.data && event.data.type === 'CLEAR_SENSITIVE_API_CACHE') {
    caches.delete('smilecare-operational-api-v2').catch(() => undefined)
  }
})

// 6. Real Web Push Notification Handler
self.addEventListener('push', (event) => {
  let payload: {
    title?: string
    body?: string
    url?: string
    icon?: string
    badge?: string
    category?: string
  } = {}

  if (event.data) {
    try {
      payload = event.data.json()
    } catch {
      payload = { title: 'SMILECare Taytay MHO', body: event.data.text() }
    }
  }

  const title = payload.title || 'SMILECare — Taytay Rolling Botika'
  const options: NotificationOptions & { actions?: Array<{ action: string; title: string }> } = {
    body: payload.body || 'You have a new update from the Municipal Health Office.',
    icon: payload.icon || '/icons/pwa-192x192.png',
    badge: payload.badge || '/icons/pwa-192x192.png',
    tag: payload.category || 'smilecare-update',
    data: { url: payload.url || '/' },
    actions: [
      { action: 'open', title: 'View in SMILECare' },
      { action: 'dismiss', title: 'Dismiss' },
    ],
  }

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, options),
      // If SMILECare is open, let it play its own chime (browsers can't set a custom sound on system notifications)
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((windows) => windows.forEach((w) => w.postMessage({ type: 'SMILECARE_NOTIFY_SOUND' }))),
    ])
  )
})

// 7. Deep-Link Focus / Open on Notification Click
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  if (event.action === 'dismiss') return

  const targetUrl = String(event.notification.data?.url || '/')

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.navigate(targetUrl).catch(() => undefined)
          return client.focus()
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl)
      }
      return undefined
    })
  )
})
