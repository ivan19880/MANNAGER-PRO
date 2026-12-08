export function supabaseOrigin(value: string): string {
  const url = new URL(value)
  const hosted = url.protocol === 'https:' && /^[a-z0-9-]+\.supabase\.co$/.test(url.hostname)
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)
  if ((!hosted && !local) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('URL Supabase invalide.')
  }
  return url.origin
}
