import { createClient } from '@supabase/supabase-js'
import { supabaseOrigin } from './config'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()

export const supabase = url && key
  ? createClient(supabaseOrigin(url), key, {
    global: {
      fetch: async (input, init) => {
        const controller = new AbortController()
        const upstream = init?.signal ?? (input instanceof Request ? input.signal : undefined)
        const abort = () => controller.abort(upstream?.reason)
        if (upstream?.aborted) abort()
        else upstream?.addEventListener('abort', abort, { once: true })
        const timer = setTimeout(() => controller.abort(), 15000)
        try { return await fetch(input, { ...init, signal: controller.signal }) }
        finally { clearTimeout(timer); upstream?.removeEventListener('abort', abort) }
      },
    },
    auth: {
      experimental: { passkey: true },
      flowType: 'pkce',
      detectSessionInUrl: false,
      storageKey: 'ivanovich-supabase-auth',
    },
  })
  : null
