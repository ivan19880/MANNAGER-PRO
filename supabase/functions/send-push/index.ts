import { sendPush } from './transport.ts'
import { dispatchInWaves } from './waves.ts'
import type { Delivery } from './transport.ts'

function reply(status: number, data: Record<string, unknown>) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })
}

async function matchesSecret(input: string, expected: string) {
  if (expected.length < 32 || !input || input.length > 512) return false
  const text = new TextEncoder()
  const [left, right] = await Promise.all([input, expected].map(async value =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(value))),
  ))
  let difference = 0
  for (let index = 0; index < left.length; index++) difference |= left[index] ^ right[index]
  return difference === 0
}

Deno.serve(async request => {
  if (request.method !== 'POST') return reply(405, { error: 'method' })
  const url = Deno.env.get('SUPABASE_URL')
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) return reply(503, { error: 'configuration' })
  const candidate = request.headers.get('X-Ivanovich-Cron') ?? ''
  if (candidate.length < 32 || candidate.length > 512) return reply(401, { error: 'unauthorized' })

  async function rpc(name: 'claim_push' | 'finish_push' | 'push_runtime_config' | 'initialize_push_vapid', data: Record<string, unknown>) {
    const response = await fetch(new URL('/rest/v1/rpc/' + name, url), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { apikey: key!, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
    if (!response.ok) throw new Error('database')
    return await response.json()
  }

  try {
    const config = await rpc('push_runtime_config', {})
    if (!await matchesSecret(candidate, config.ivanovich_push_cron_secret ?? '')) return reply(401, { error: 'unauthorized' })
    const initialize = request.headers.get('X-Ivanovich-Initialize') === '1'
    if (initialize) {
      if (config.ivanovich_push_vapid) return reply(200, { initialized: true })
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
      const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey)
      const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
      const publicKey = btoa(String.fromCharCode(...raw)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
      await rpc('initialize_push_vapid', { keys: { publicKey, privateKey: jwk.d } })
      return reply(200, { initialized: true })
    }
    if (!config.ivanovich_push_vapid) return reply(503, { error: 'configuration' })
    const vapid = { ...JSON.parse(config.ivanovich_push_vapid), subject: 'https://cqwlrlzhcphtygoctvvx.supabase.co' }
    const deliveries = await rpc('claim_push', {}) as Delivery[]
    const results = await dispatchInWaves(deliveries, async item => {
      const { status, retry } = await sendPush(item, vapid)
      return await rpc('finish_push', {
        delivery: item.id, token: item.claim_token, http_status: status, retry_after: retry,
      })
    })
    const unconfirmed = results.filter(result => result.status === 'rejected' || result.value !== true).length
    return reply(unconfirmed ? 503 : 200, { claimed: deliveries.length, unconfirmed })
  } catch {
    return reply(503, { error: 'delivery_unavailable' })
  }
})
