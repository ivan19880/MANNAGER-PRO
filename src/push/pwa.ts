export const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY?.trim() ?? ''

let registration: Promise<ServiceWorkerRegistration | undefined> | undefined

export function registerWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext || !import.meta.env.PROD) return Promise.resolve(undefined)
  registration ??= navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {
    registration = undefined
    return undefined
  })
  return registration
}

export function decodeVapidKey(key: string): Uint8Array<ArrayBuffer> {
  const decoded = atob(key.replaceAll('-', '+').replaceAll('_', '/'))
  const buffer = new Uint8Array(decoded.length)
  for (let index = 0; index < decoded.length; index++) buffer[index] = decoded.charCodeAt(index)
  if (buffer.length !== 65 || buffer[0] !== 4) throw new Error('Clé publique de notifications invalide.')
  return buffer
}

export async function unsubscribeCurrentBrowser() {
  if (!('serviceWorker' in navigator)) return
  const worker = await navigator.serviceWorker.getRegistration('/')
  await (await worker?.pushManager.getSubscription())?.unsubscribe()
}
