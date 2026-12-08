import { readFileSync } from 'node:fs'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { supabaseOrigin } from './src/auth/config.ts'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const url = env.VITE_SUPABASE_URL?.trim()
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
  if (Boolean(url) !== Boolean(key) || (key && !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))) {
    throw new Error('Renseigner ensemble l’URL Supabase et une clé publiable sb_publishable_.')
  }
  const vapid = env.VITE_VAPID_PUBLIC_KEY?.trim()
  if (vapid && !/^B[A-Za-z0-9_-]{86}$/.test(vapid)) throw new Error('Clé publique VAPID invalide.')
  const headers = readFileSync(new URL('./config/cloudflare-headers', import.meta.url), 'utf8')
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'ivanovich-cloudflare-headers',
        apply: 'build',
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: '_headers',
            source: url ? headers.replace("connect-src 'self'", `connect-src 'self' ${supabaseOrigin(url)}`) : headers,
          })
        },
      },
    ],
  }
})
