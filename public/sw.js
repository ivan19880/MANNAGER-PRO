/* global self, clients, URL, fetch, Response */
const genericTitle = 'Ivanovich Subscription Manager'
const genericBody = 'Ouvrez l’application pour consulter vos notifications.'
const subscriptionRoute = /^#abonnement-SUB-[0-9]{6,}$/

function destination(value) {
  return subscriptionRoute.test(value ?? '') ? new URL('/' + value, self.location.origin).href
    : new URL('/#notifications', self.location.origin).href
}

self.addEventListener('activate', event => {
  event.waitUntil(clients.claim())
})

self.addEventListener('message', event => {
  if (event.data === 'ACTIVER_MISE_A_JOUR' && event.source?.url && new URL(event.source.url).origin === self.location.origin) {
    event.waitUntil(self.skipWaiting())
  }
})

self.addEventListener('fetch', event => {
  if (event.request.mode !== 'navigate' || new URL(event.request.url).origin !== self.location.origin) return
  event.respondWith(fetch(event.request, { cache: 'no-cache' }).catch(() => new Response(
    '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ivanovich hors ligne</title><h1>Vous êtes hors ligne</h1><p>Reconnectez-vous à Internet puis actualisez cette page.</p></html>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
  )))
})

self.addEventListener('push', event => {
  let payload = {}
  try { payload = event.data?.json() ?? {} } catch { /* A generic notification is always visible. */ }
  const title = typeof payload.title === 'string' ? payload.title.slice(0, 120) : genericTitle
  const body = typeof payload.body === 'string' ? payload.body.slice(0, 250) : genericBody
  const tag = typeof payload.tag === 'string' && /^[a-z0-9-]{1,80}$/.test(payload.tag) ? payload.tag : undefined
  event.waitUntil(self.registration.showNotification(title, {
    body, tag, icon: '/icons/ivanovich-192.png', data: { route: payload.route },
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const url = destination(event.notification.data?.route)
  event.waitUntil((async () => {
    const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true })
    const windowClient = windows.find(client => client.url === url) ??
      windows.find(client => new URL(client.url).origin === self.location.origin)
    if (windowClient) {
      try {
        const match = windowClient.url === url ? windowClient : await windowClient.navigate(url)
        if (match) return match.focus()
      } catch { /* Fall back to opening the local route. */ }
    }
    return clients.openWindow(url)
  })())
})
