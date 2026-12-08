import { sendPush } from './transport.ts'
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
  if (!await matchesSecret(request.headers.get('X-Ivanovich-Cron') ?? '', Deno.env.get('PUSH_CRON_SECRET') ?? '')) {
    return reply(401, { error: 'unauthorized' })
  }
  const url = Deno.env.get('SUPABASE_URL')
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const vapid = {
    subject: Deno.env.get('VAPID_SUBJECT') ?? '',
    publicKey: Deno.env.get('VAPID_PUBLIC_KEY') ?? '',
    privateKey: Deno.env.get('VAPID_PRIVATE_KEY') ?? '',
  }
  if (!url || !key || !/^(mailto:|https:\/\/).+/.test(vapid.subject)
    || !/^B[A-Za-z0-9_-]{86}$/.test(vapid.publicKey) || !/^[A-Za-z0-9_-]{43}$/.test(vapid.privateKey)) {
    return reply(503, { error: 'configuration' })
  }

  async function rpc(name: 'claim_push' | 'finish_push', data: Record<string, unknown>) {
    const response = await fetch(new URL('/rest/v1/rpc/' + name, url), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { apikey: key!, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
    if (!response.ok) throw new Error('database')
    return await response.json()
  }

  try {
    const deliveries = await rpc('claim_push', {}) as Delivery[]
    const results = await Promise.allSettled(deliveries.map(async item => {
      const { status, retry } = await sendPush(item, vapid)
      return await rpc('finish_push', {
        delivery: item.id, token: item.claim_token, http_status: status, retry_after: retry,
      })
    }))
    const unconfirmed = results.filter(result => result.status === 'rejected' || result.value !== true).length
    return reply(unconfirmed ? 503 : 200, { claimed: deliveries.length, unconfirmed })
  } catch {
    return reply(503, { error: 'delivery_unavailable' })
  }
})
