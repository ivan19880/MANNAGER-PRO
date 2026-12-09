import { createClient } from 'npm:@supabase/supabase-js@2.120.0'

const origin = 'https://ivanovich-subscription-manager-iphone.ivanovich-subscriptions-ivn19880.workers.dev'
const headers = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json',
  'Vary': 'Origin',
}
function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers })
}
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (req.method !== 'POST') return json({ error: 'Méthode non autorisée.' }, 405)
  if (req.headers.get('origin') !== origin) return json({ error: 'Origine non autorisée.' }, 403)
  const authorization = req.headers.get('authorization') ?? ''
  if (!authorization.startsWith('Bearer ')) return json({ error: 'Connexion requise.' }, 401)
  const url = Deno.env.get('SUPABASE_URL')
  const anon = Deno.env.get('SUPABASE_ANON_KEY')
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anon || !service) return json({ error: 'Service non configuré.' }, 503)
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
  const caller = createClient(url, anon, { ...options, global: { headers: { Authorization: authorization } } })
  const admin = createClient(url, service, options)
  const { data: identity, error: identityError } = await caller.auth.getUser(authorization.slice(7))
  if (identityError || !identity.user) return json({ error: 'Session invalide.' }, 401)
  const { data: owner, error: ownerError } = await caller.rpc('is_platform_owner')
  if (ownerError || owner !== true) return json({ error: 'Accès réservé au propriétaire.' }, 403)
  let input: { name?: unknown; email?: unknown; phone?: unknown; invitation?: unknown }
  try { input = await req.json() } catch { return json({ error: 'Demande invalide.' }, 400) }
  if (typeof input?.invitation === 'string' && /^[a-f0-9-]{36}$/i.test(input.invitation)) {
    const { data: renewed, error } = await caller.rpc('reopen_admin_invitation', { invitation: input.invitation })
    if (error || !renewed?.account) return json({ error: 'Invitation non renouvelable.' }, 409)
    const type = renewed.confirmed ? 'magiclink' : 'invite'
    const { data, error: linkError } = await admin.auth.admin.generateLink({ type, email: renewed.email })
    if (linkError || data.user?.id !== renewed.account || !data.properties?.hashed_token) return json({ error: 'Lien non généré.' }, 502)
    const link = new URL(origin + '/')
    link.hash = 'invitation=' + encodeURIComponent(data.properties.hashed_token) + '&type=' + type
    return json({ link: link.href })
  }
  if (!input || typeof input.name !== 'string' || typeof input.email !== 'string' ||
      (input.phone != null && typeof input.phone !== 'string') ||
      input.name.length > 150 || input.email.length > 254 || (typeof input.phone === 'string' && input.phone.length > 40)) {
    return json({ error: 'Données invalides.' }, 400)
  }
  const email = input.email.trim().toLowerCase()
  const { data: invitation, error: reservationError } = await caller.rpc('reserve_admin_invitation', {
    name: input.name.trim(), address: email, telephone: input.phone ?? null,
  })
  if (reservationError || !invitation) return json({ error: 'Invitation refusée : adresse déjà utilisée, invalide ou limite atteinte.' }, 409)
  try {
    // No email is sent by generateLink. The owner must transmit the link privately to the intended recipient.
    const { data, error } = await admin.auth.admin.generateLink({ type: 'invite', email })
    if (error || !data.user?.id || !data.properties?.hashed_token) throw new Error('generation')
    const { error: bindError } = await admin.rpc('bind_admin_invitation', { invitation, account: data.user.id })
    if (bindError) throw new Error('binding')
    const link = new URL(origin + '/')
    link.hash = 'invitation=' + encodeURIComponent(data.properties.hashed_token)
    return json({ link: link.href })
  } catch {
    // Never grant membership on failure; an orphaned Auth account has no business access.
    return json({ error: 'Invitation non finalisée. Révoquez-la et contactez le propriétaire technique avant de recommencer.' }, 502)
  }
})
