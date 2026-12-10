import { createClient } from '@supabase/supabase-js'
import { supabaseOrigin } from './config'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()

const transport = {

      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const controller = new AbortController()
        const upstream = init?.signal ?? (input instanceof Request ? input.signal : undefined)
        const abort = () => controller.abort(upstream?.reason)
        if (upstream?.aborted) abort()
        else upstream?.addEventListener('abort', abort, { once: true })
        const timer = setTimeout(() => controller.abort(), 15000)
        try { return await fetch(input, { ...init, signal: controller.signal }) }
        finally { clearTimeout(timer); upstream?.removeEventListener('abort', abort) }
      },
}

export const supabase = url && key
  ? createClient(supabaseOrigin(url), key, {
    global: transport,
    auth: {
      experimental: { passkey: true },
      flowType: 'pkce',
      detectSessionInUrl: false,
      storageKey: 'ivanovich-supabase-auth',
    },
  })
  : null

// This second client has its own in-memory session. A successful passkey
// check never replaces the application session or its MFA assurance level.
let verificationClient: ReturnType<typeof createClient> | undefined
export function appLockVerificationClient() {
  if (!url || !key) throw new Error('Service indisponible.')
  return verificationClient ??= createClient(supabaseOrigin(url), key, {
    global: transport,
    auth: {
      experimental: { passkey: true },
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: 'ivanovich-app-lock-verification',
      flowType: 'pkce',
    },
  })
}
