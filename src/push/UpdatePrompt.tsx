import { useEffect, useState } from 'react'
import { registerWorker } from './pwa'

export function UpdatePrompt() {
  const [waiting, setWaiting] = useState<ServiceWorker>()
  useEffect(() => {
    let active = true
    let cleanup: (() => void) | undefined
    void registerWorker().then(worker => {
      if (!active || !worker) return
      let installing: ServiceWorker | null = null
      const observe = () => {
        if (navigator.serviceWorker.controller && worker.waiting) setWaiting(worker.waiting)
      }
      const updateFound = () => {
        installing?.removeEventListener('statechange', observe)
        installing = worker.installing
        installing?.addEventListener('statechange', observe)
        observe()
      }
      worker.addEventListener('updatefound', updateFound)
      updateFound()
      cleanup = () => {
        worker.removeEventListener('updatefound', updateFound)
        installing?.removeEventListener('statechange', observe)
      }
    })
    return () => { active = false; cleanup?.() }
  }, [])

  if (!waiting) return null
  return <div className="pwa-update" role="status">
    Une mise à jour est disponible.
    <button type="button" onClick={() => {
      navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true })
      waiting.postMessage('ACTIVER_MISE_A_JOUR')
    }}>Actualiser l’application</button>
  </div>
}
