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

export function notificationData(item: Delivery) {
  const route = item.reference && /^SUB-[0-9]{6,}$/.test(item.reference)
    ? `#abonnement-${item.reference}` : '#notifications'
  if (item.test_id) return {
    title: 'Test Ivanovich', body: 'Les notifications sont actives sur cet appareil.',
    tag: `test-${item.test_id}`, route,
  }
  return {
    title: item.hide_details ? 'Ivanovich Subscription Manager' : item.days_before === 0 ? 'Échéance d’abonnement' : 'Abonnement bientôt expiré',
    body: item.hide_details ? 'Ouvrez l’application pour consulter le rappel.'
      : `Rappel J-${item.days_before} · Échéance le ${item.expiration_date}.`,
    tag: item.id, route,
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
      data: JSON.stringify(notificationData(item)), options: { ttl, topic: item.id.replaceAll('-', '').slice(0, 32) },
    }, {
      endpoint: item.endpoint, expirationTime: null,
      keys: { p256dh: item.p256dh, auth: item.auth_key },
    }, vapid)
  } catch {
    return { status: 422, retry: null }
  }

  try {
    const response = await transport(item.endpoint, {
      ...payload, signal: AbortSignal.timeout(8000), redirect: 'error',
    })
    // The response body is not needed and must not appear in logs.
    if (response.body) await response.body.cancel().catch(() => undefined)
    return { status: response.status, retry: retryAfterSeconds(response.headers.get('Retry-After'), now) }
  } catch {
    return { status: null, retry: null }
  }
}
