import { allowedEndpoint, notificationData, retryAfterSeconds, sendPush } from './transport.ts'
import type { Delivery } from './transport.ts'

function expect(value: unknown, expected: unknown) {
  if (!Object.is(value, expected)) throw new Error(`Expected ${String(expected)}, got ${String(value)}`)
}

function b64(bytes: ArrayBuffer | Uint8Array): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

Deno.test('Only known HTTPS Push services and bounded Retry-After are accepted', () => {
  expect(allowedEndpoint('https://web.push.apple.com/QTest'), true)
  for (const value of [
    'http://web.push.apple.com/QTest', 'https://web.push.apple.com.evil.test/QTest',
    'https://web.push.apple.com@evil.test/QTest', 'https://127.0.0.1/hidden',
    'https://web.push.apple.com:444/QTest', 'https://web.push.apple.com/#secret',
  ]) expect(allowedEndpoint(value), false)
  expect(retryAfterSeconds('3600', 0), 1800)
  expect(retryAfterSeconds('Wed, 21 Oct 2015 07:28:00 GMT', Date.parse('2015-10-21T07:27:00Z')), 60)
  expect(retryAfterSeconds('malformed', 0), null)
})

Deno.test('Deno encrypts a private notification and signs VAPID for Apple Push', async () => {
  const server = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const recipient = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const exported = await crypto.subtle.exportKey('jwk', server.privateKey)
  const publicKey = b64(await crypto.subtle.exportKey('raw', server.publicKey))
  const item: Delivery = {
    id: '9a5ee1e0-f41d-4c85-ae35-4d03a4ec5a00', claim_token: 'unused',
    endpoint: 'https://web.push.apple.com/QTest',
    p256dh: b64(await crypto.subtle.exportKey('raw', recipient.publicKey)),
    auth_key: b64(crypto.getRandomValues(new Uint8Array(16))),
    hide_details: true, reference: 'SUB-000021', test_id: null, days_before: 2,
    expiration_date: '2028-12-15', expires_at: new Date(Date.now() + 60_000).toISOString(),
  }
  const vapid = { subject: 'mailto:push@example.test', publicKey, privateKey: exported.d! }
  const transport: typeof fetch = async (url, init) => {
    expect(String(url), item.endpoint)
    expect(init?.redirect, 'error')
    const request = new Request(url, init)
    expect(request.method, 'POST')
    expect(request.headers.get('Content-Encoding'), 'aes128gcm')
    expect(request.headers.get('Topic'), item.id.replaceAll('-', ''))
    const signature = request.headers.get('Authorization') ?? ''
    const match = signature.match(/t=([^, ]+),\s*k=([^, ]+)/)
    if (!match) throw new Error('Missing standard VAPID credentials.')
    expect(match[2], publicKey)
    const parts = match[1].split('.')
    const decode = (part: string) => Uint8Array.from(atob(part.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0))
    const signed = new TextEncoder().encode(parts.slice(0, 2).join('.'))
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, server.publicKey, decode(parts[2]), signed), true)
    expect(JSON.parse(new TextDecoder().decode(decode(parts[1]))).aud, 'https://web.push.apple.com')
    expect((await request.text()).includes('SUB-000021'), false)
    return new Response(null, { status: 201 })
  }
  expect(notificationData(item).route, '#abonnement-SUB-000021')
  expect(notificationData(item).body.includes('2028-12-15'), false)
  expect((await sendPush(item, vapid, transport)).status, 201)
})
