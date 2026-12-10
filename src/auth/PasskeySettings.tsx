import { useCallback, useEffect, useRef, useState } from 'react'
import { usePageRefresh } from '../use-page-refresh'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ScanFace, Trash2 } from 'lucide-react'
import { accessKeys, passkeyErrorMessage } from './passkeys'
import type { AccessKey } from './passkeys'

export function supportsPasskeys(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext && typeof window.PublicKeyCredential === 'function' && Boolean(navigator.credentials)
}

function formattedDate(value?: string) {
  return value && Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(new Date(value)) : undefined
}

export function PasskeySettings({ client, userId }: { client: SupabaseClient; userId: string }) {
  const [open, setOpen] = useState(false)
  const [keys, setKeys] = useState<AccessKey[]>([])
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [confirm, setConfirm] = useState<string | null>(null)
  const [rename, setRename] = useState<string | null>(null)
  const [name, setName] = useState('')
  const lock = useRef(false)

  const request = useRef(0)
  const refreshKeys = useCallback(async () => {
    if (!open) return
    const id = ++request.current
    try {
      const {data,error} = await client.auth.passkey.list()
      if (error) throw error
      if (id === request.current) { setKeys(accessKeys(data)); setLoaded(true) }
    } catch (error) {
      if (id === request.current) { setMessage(passkeyErrorMessage(error)); setLoaded(false) }
      throw error
    }
  }, [open,client])
  useEffect(() => {
    void refreshKeys().catch(() => {})
    return () => { request.current++ }
  }, [refreshKeys,userId])
  usePageRefresh(async () => { if (lock.current) throw new Error('Opération en cours.'); await refreshKeys() })

  async function run(action: () => Promise<void>, success: string) {
    if (lock.current) return
    lock.current = true
    setBusy(true); setMessage('')
    try {
      const { data: identity, error: identityError } = await client.auth.getUser()
      if (identityError || identity.user?.id !== userId) throw identityError ?? new Error('Session invalide')
      const { data: assurance, error: assuranceError } = await client.auth.mfa.getAuthenticatorAssuranceLevel()
      if (assuranceError || !assurance || (assurance.nextLevel === 'aal2' && assurance.currentLevel !== 'aal2')) throw assuranceError ?? new Error('Second facteur requis')
      await action()
      setConfirm(null); setRename(null)
      const {data,error} = await client.auth.passkey.list()
      if (error) { setLoaded(false); setMessage(success + ' Liste indisponible. Rouvrez cette section.'); return }
      setKeys(accessKeys(data)); setLoaded(true); setMessage(success)
    } catch (error) { setMessage(passkeyErrorMessage(error)) }
    finally { lock.current = false; setBusy(false) }
  }

  return <details onToggle={event => { setOpen(event.currentTarget.open); if (!event.currentTarget.open) setLoaded(false) }}>
    <summary><ScanFace size={20} aria-hidden="true" /> Face ID et clés d’accès</summary>
    {open && <div className="passkey-settings">
      <p>Ajoutez une clé d’accès sur un appareil de confiance. Supabase ne reçoit pas votre visage ou vos empreintes. Vous pourrez toujours utiliser votre mot de passe et le second facteur requis.</p>
      {supportsPasskeys() ? <button type="button" className="passkey-button" disabled={busy || !loaded} onClick={() => void run(async () => {
        const {error} = await client.auth.registerPasskey()
        if (error) throw error
      },'Clé d’accès enregistrée.') }><ScanFace size={20} aria-hidden="true" /> Activer Face ID / ajouter une clé</button> : <p>Ce navigateur ne prend pas en charge les clés d’accès.</p>}
      {loaded && keys.length === 0 && <p>Aucune clé d’accès enregistrée.</p>}
      {loaded && keys.map(key => <div className="passkey-entry" key={key.id}>
        <strong>{key.friendly_name || 'Clé d’accès'}</strong>
        {formattedDate(key.created_at) && <small>Créée le {formattedDate(key.created_at)}</small>}
        {formattedDate(key.last_used_at) && <small>Dernière utilisation : {formattedDate(key.last_used_at)}</small>}
        {rename === key.id ? <form className="auth-form" onSubmit={event => {
          event.preventDefault()
          if (!name.trim()) return
          void run(async () => { const {error} = await client.auth.passkey.update({passkeyId:key.id,friendlyName:name.trim()}); if (error) throw error },'Nom modifié.')
        }}>
          <label>Nouveau nom<input value={name} onChange={event => setName(event.target.value)} maxLength={120} required /></label>
          <button disabled={busy}>Enregistrer</button>
          <button type="button" className="text-button" disabled={busy} onClick={() => setRename(null)}>Annuler</button>
        </form> : <button type="button" className="text-button" disabled={busy} onClick={() => { setName(key.friendly_name ?? ''); setRename(key.id); setConfirm(null) }}>Renommer</button>}
        {confirm === key.id ? <div className="stack"><p>Supprimer cette clé d’accès ? Votre mot de passe et vos données sont conservés.</p>
          <button type="button" disabled={busy} onClick={() => void run(async () => {
            const {error} = await client.auth.passkey.delete({passkeyId:key.id})
            if (error) throw error
          },'Clé d’accès supprimée.')}>Confirmer la suppression</button>
          <button type="button" className="text-button" disabled={busy} onClick={() => setConfirm(null)}>Annuler</button>
        </div> : <button type="button" className="text-button red" disabled={busy} onClick={() => { setConfirm(key.id); setRename(null) }}><Trash2 size={16} aria-hidden="true" /> Supprimer</button>}
      </div>)}
      <p role="status">{busy ? 'Vérification en cours…' : message}</p>
    </div>}
  </details>
}
