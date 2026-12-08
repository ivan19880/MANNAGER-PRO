import { createClient } from '@supabase/supabase-js'
import { supabaseOrigin } from './config'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()

export const supabase = url && key
  ? createClient(supabaseOrigin(url), key, {
    auth: {
      flowType: 'pkce',
      detectSessionInUrl: false,
      storageKey: 'ivanovich-supabase-auth',
    },
  })
  : null
