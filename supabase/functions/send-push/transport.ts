import { buildPushPayload } from '@block65/webcrypto-web-push'
import type { VapidKeys } from '@block65/webcrypto-web-push'

export type Delivery = {
  id: string
  claim_token: string
  endpoint: string
  p256dh: string
  auth_key: string
  hide_details: boolean
  reference: string | null
  test_id: string | null
  days_before: number | null
  expiration_date: string | null
  deadline_at?: string | null
  customer_name?: string | null
  service_name?: string | null
  group_name?: string | null
  plan_name?: string | null
  expires_at: string
}

export function allowedEndpoint(input: string) {
  if (!/^https:\/\/(web[.]push[.]apple[.]com|fcm[.]googleapis[.]com|updates[.]push[.]services[.]mozilla[.]com|[a-z0-9-]+[.]notify[.]windows[.]com)\/[^\s#]+$/.test(input)
    || input.length > 4096 || input.includes(String.fromCharCode(92))) return false
  try {
    const url = new URL(input)
    return !url.username && !url.password && !url.port && !url.hash
  } catch {
    return false
  }
}

export function notificationData(item: Delivery, now = Date.now()) {
  const route = item.reference && /^SUB-[0-9]{6,}$/.test(item.reference)
    ? `#abonnement-${item.reference}` : '#notifications'
  if (item.test_id) return {
    title: 'Test Ivanovich', body: 'Les notifications sont actives sur cet appareil.',
    tag: `test-${item.test_id}`, route,
  }
  if (item.hide_details || !item.deadline_at) return {
    title: 'Ivanovich Subscription Manager', body: 'Ouvrez l’application pour consulter le rappel.', tag: item.id, route,
  }
  const deadline = new Date(item.deadline_at)
  // Calendar days in Africa/Douala (UTC+1) keep a morning J-2 reminder at two days even for an evening deadline.
  const doualaDay = (milliseconds: number) => Math.floor((milliseconds + 3_600_000) / 86_400_000)
  const remaining = Math.max(0, doualaDay(deadline.getTime()) - doualaDay(now))
  const expired = deadline.getTime() <= now
  const zone = 'Africa/Douala'
  const date = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: zone }).format(deadline)
  const time = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone })
    .format(deadline).replace(':', 'h')
  const service = (item.group_name || item.service_name)?.slice(0, 50) || 'numérique'
  const plan = item.plan_name ? ` (${item.plan_name.slice(0, 36)})` : ''
  const customer = item.customer_name?.trim().slice(0, 50)
  if (expired) return {
    title: customer ? `L’abonnement de ${customer} a expiré` : 'Abonnement expiré',
    body: `${service}${plan} · A expiré le ${date} à ${time}.`,
    tag: item.id, route,
  }
  return {
    title: remaining <= 2 ? 'Expiration imminente' : 'Rappel de renouvellement',
    body: `L’abonnement ${service}${plan}${customer ? ' de ' + customer : ''} ${remaining === 0 ? 'expire aujourd’hui' : `expire dans ${remaining} jour${remaining === 1 ? '' : 's'}`}, le ${date} à ${time}.`,
    tag: item.id, route,
  }
}

// The existing flat payload is retained for older service workers.
export function pushMessage(item: Delivery, now = Date.now()) {
  const data = notificationData(item, now)
  return {
    ...data,
    web_push: 8030,
    notification: {
      title: data.title,
      body: data.body,
      tag: data.tag,
      lang: 'fr',
      silent: false,
      navigate: new URL('/' + data.route, 'https://ivanovich-subscription-manager-iphone.ivanovich-subscriptions-ivn19880.workers.dev').href,
    },
  }
}

export function retryAfterSeconds(value: string | null, now: number): number | null {
  if (!value) return null
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - now) / 1000)
  return Number.isFinite(seconds) ? Math.max(0, Math.min(seconds, 1800)) : null
}

export async function sendPush(item: Delivery, vapid: VapidKeys, transport: typeof fetch = fetch) {
  if (!allowedEndpoint(item.endpoint)) return { status: 400, retry: null }
  const now = Date.now()
  const ttl = Math.min(3600, Math.floor((Date.parse(item.expires_at) - now) / 1000))
  if (!Number.isFinite(ttl) || ttl < 1) return { status: 408, retry: null }

  let payload: RequestInit
  try {
    payload = await buildPushPayload({
      data: JSON.stringify(pushMessage(item, now)), options: { ttl, topic: item.id.replaceAll('-', '').slice(0, 32) },
    }, {
      endpoint: item.endpoint, expirationTime: null,
      keys: { p256dh: item.p256dh, auth: item.auth_key },
    }, vapid)
  } catch {
    return { status: 422, retry: null }
  }

  try {
    const headers = new Headers(payload.headers)
    headers.set('Urgency', 'high')
    const response = await transport(item.endpoint, {
      ...payload, headers, signal: AbortSignal.timeout(8000), redirect: 'error',
    })
    // The response body is not needed and must not appear in logs.
    if (response.body) await response.body.cancel().catch(() => undefined)
    return { status: response.status, retry: retryAfterSeconds(response.headers.get('Retry-After'), now) }
  } catch {
    return { status: null, retry: null }
  }
}
