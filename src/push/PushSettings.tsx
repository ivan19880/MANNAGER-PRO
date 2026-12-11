import { useCallback, useEffect, useRef, useState } from 'react'
import { usePageRefresh } from '../use-page-refresh'
import type { FormEvent } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { message } from '../management/data'
import { decodeVapidKey, registerWorker, unsubscribeCurrentBrowser, vapidPublicKey } from './pwa'

type Device = {
  id: string; label: string; enabled: boolean; hide_details: boolean; disabled_days: number[];
  other_days: boolean; current: boolean; last_status: string | null; last_error: string | null; updated_at: string
}

const technicalStatus: Record<string, string> = {
  pending: 'En attente', processing: 'En cours', accepted: 'Accepté par le service Push',
  failed: 'Échec technique', cancelled: 'Annulé',
}

function installationRequired() {
  const appleMobile = /iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const standalone = window.matchMedia('(display-mode: standalone)').matches
    || Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
  return appleMobile && !standalone
}

export async function browserSubscription() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null
  try {
    const registration = await navigator.serviceWorker.getRegistration('/')
    return await registration?.pushManager.getSubscription() ?? null
  } catch {
    return null
  }
}

export function PushSettings({ db, org }: { db: SupabaseClient; org: string }) {
  const [devices, setDevices] = useState<Device[]>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [reload, setReload] = useState(0)
  const [confirm, setConfirm] = useState<string>()
  const install = installationRequired()
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext
  const ready = supported && !install && Boolean(vapidPublicKey) && import.meta.env.PROD

  const request = useRef(0)
  const refreshDevices = useCallback(async () => {
    const id = ++request.current
    try {
      const subscription = await browserSubscription()
      const {data,error} = await db.rpc('manage_push_device', { target_org: org, action: 'list', details: { endpoint: subscription?.endpoint } })
      if (error) throw error
      if (id === request.current) setDevices(data as Device[])
    } catch (error) {
      if (id === request.current) setNotice(message(error))
      throw error
    }
  },[db,org])
  useEffect(() => {
    void refreshDevices().catch(() => {})
    return () => { request.current++ }
  }, [refreshDevices,reload])
  usePageRefresh(async () => { if (busy) throw new Error('Opération en cours.'); await refreshDevices() })

  async function run(action: string, details: Record<string, unknown>) {
    const { error } = await db.rpc('manage_push_device', { target_org: org, action, details })
    if (error) throw error
  }

  async function work(task: () => Promise<void>, success: string) {
    if (busy || !navigator.onLine) return
    setBusy(true)
    setNotice('')
    try {
      await task()
      setNotice(success)
      setReload(value => value + 1)
      setConfirm(undefined)
    } catch (error) {
      setNotice(message(error))
    } finally {
      setBusy(false)
    }
  }

  function enable() {
    // iOS requires the permission request to remain in the original click handler.
    if (!ready || busy || !navigator.onLine) return
    const permission = Notification.requestPermission()
    void work(async () => {
      if (await permission !== 'granted') throw new Error('Autorisation refusée. Vérifiez les réglages de notifications de l’appareil.')
      const worker = await registerWorker()
      if (!worker) throw new Error('Le Service Worker n’a pas pu être installé.')
      const active = await Promise.race([navigator.serviceWorker.ready, new Promise<null>(resolve => {
        window.setTimeout(() => resolve(null), 5000)
      })])
      if (!active) throw new Error('L’application est en cours d’installation. Réessayez.')
      const applicationServerKey = decodeVapidKey(vapidPublicKey)
      let existing = await active.pushManager.getSubscription()
      if (existing?.options.applicationServerKey) {
        const currentKey = new Uint8Array(existing.options.applicationServerKey)
        if (currentKey.length !== applicationServerKey.length || !currentKey.every((value, index) => value === applicationServerKey[index])) {
          await run('retire_current', { endpoint: existing.endpoint })
          await existing.unsubscribe()
          existing = null
        }
      }
      const subscription = existing ?? await active.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })
      const keys = subscription.toJSON().keys
      try {
        await run('register', { endpoint: subscription.endpoint, p256dh: keys?.p256dh,
          auth: keys?.auth, label: install ? 'iPhone ou iPad' : 'Cet appareil' })
      } catch (error) {
        if (!existing) await subscription.unsubscribe().catch(() => false)
        throw error
      }
    }, 'Cet appareil est enregistré.')
  }

  function save(event: FormEvent<HTMLFormElement>, device: Device) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    void work(() => run('preferences', {
      id: device.id, label: String(fields.get('label')).trim(), enabled: fields.has('enabled'),
      hide_details: fields.has('private'), other_days: fields.has('other'),
      disabled_days: [7, 2, 0].filter(day => !fields.has('day' + day)),
    }), 'Préférences enregistrées.')
  }

  return <section id="appareils-push" className="panel business-panel">
    <div className="business-heading"><h1>Notifications Push</h1>
      <button className="primary" type="button" disabled={!ready || busy} onClick={enable}>Activer sur cet appareil</button></div>
    {install ? <p>Sur iPhone et iPad, ouvrez cette page dans Safari, utilisez Partager puis Sur l’écran d’accueil. Ouvrez ensuite l’application installée pour activer les notifications.</p>
      : !supported ? <p>Ce navigateur ou cette connexion ne prend pas en charge Web Push.</p>
      : !ready ? <p>Les notifications nécessitent le build HTTPS configuré avec la clé publique VAPID.</p> : null}
    <p role="status">{notice}</p>
    <div className="business-actions"><button type="button" disabled={busy} onClick={() => setReload(value => value + 1)}>Actualiser les appareils</button></div>
    <div className="business-list">
      {!devices ? <p>Chargement des appareils…</p> : !devices.length ? <p>Aucun appareil enregistré.</p> : null}
      {devices?.map(device => <details key={device.id}>
        <summary><strong>{device.label}{device.current && ' · Cet appareil'}</strong><span>{device.enabled ? 'Activé' : 'Désactivé'}</span></summary>
        <div className="business-detail">
          {device.last_status && <p>Dernier envoi : {technicalStatus[device.last_status] ?? device.last_status}
            {device.last_error && ` · ${device.last_error}`}</p>}
          <form className="business-form" key={device.updated_at} onSubmit={event => save(event, device)}>
            <label>Nom de l’appareil<input name="label" defaultValue={device.label} maxLength={60} required /></label>
            <label className="business-check"><input name="enabled" type="checkbox" defaultChecked={device.enabled} /> Appareil activé</label>
            <label className="business-check"><input name="private" type="checkbox" defaultChecked={device.hide_details} /> Masquer les détails sur l’écran verrouillé</label>
            {[7, 2, 0].map(day => <label key={day} className="business-check"><input name={'day' + day} type="checkbox"
              defaultChecked={!device.disabled_days.includes(day)} /> {day === 0 ? 'Le jour de l’échéance' : `J-${day}`}</label>)}
            <label className="business-check"><input name="other" type="checkbox" defaultChecked={device.other_days} /> Autres délais configurés</label>
            <div className="business-actions"><button type="submit" disabled={busy}>Enregistrer les préférences</button></div>
          </form>
          <div className="business-actions">
            <button type="button" disabled={busy || !device.enabled} onClick={() => void work(
              () => run('test', { id: device.id }), 'Test enregistré. Envoi demandé immédiatement ; vérifiez les notifications de votre appareil.',
            )}>Envoyer un test</button>
            <button type="button" disabled={busy} onClick={() => setConfirm(device.id)}>Retirer l’appareil</button>
            {confirm === device.id && <>
              <button type="button" disabled={busy} onClick={() => void work(async () => {
                await run('remove', { id: device.id })
                if (device.current) await unsubscribeCurrentBrowser().catch(() => undefined)
              }, 'Appareil retiré.')}>Confirmer le retrait</button>
              <button type="button" onClick={() => setConfirm(undefined)}>Annuler</button>
            </>}
          </div>
        </div>
      </details>)}
    </div>
  </section>
}
