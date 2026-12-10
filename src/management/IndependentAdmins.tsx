import { DeleteControl } from './DeleteControl'
import { useCallback, useEffect, useRef, useState } from 'react'
import { usePageRefresh } from '../use-page-refresh'
import type { FormEvent } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { UserPlus, ShieldCheck } from 'lucide-react'
import { message } from './data'

type Administrator = { id: string; reference: string; name: string; email: string; phone: string | null; status: string; created_at: string; expires_at: string; accepted_at: string | null; last_sign_in_at: string | null; can_reissue: boolean }
const statuses: Record<string,string> = { pending: 'Invitation en attente', expired: 'Invitation expirée', active: 'Actif', suspended: 'Suspendu', revoked: 'Invitation révoquée', archived: 'Archivé' }
const date = (value: string | null) => value ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Africa/Douala' }).format(new Date(value)) : '—'

export function IndependentAdmins({ db }: { db: SupabaseClient }) {
  const [items, setItems] = useState<Administrator[]>()
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [open, setOpen] = useState(false)
  const [link, setLink] = useState('')
  const [confirm, setConfirm] = useState<{ id: string; status: string; name: string }>()
  const request = useRef(0)
  const reload = useCallback(async () => {
    const id = ++request.current
    setLoading(true); setListError('')
    try {
      const { data, error } = await db.rpc('platform_admin_list').abortSignal(AbortSignal.timeout(15000))
      if (error) throw error
      if (!Array.isArray(data)) throw new Error('Réponse de liste invalide.')
      if (id === request.current) setItems(data as Administrator[])
      return true
    } catch (error) { if (id === request.current) setListError(message(error)); return false }
    finally { if (id === request.current) setLoading(false) }
  }, [db])
  useEffect(() => { const timer = window.setTimeout(() => void reload(), 0); return () => { window.clearTimeout(timer); request.current++ } }, [reload])
  usePageRefresh(async () => { if (busy || !await reload()) throw new Error('Liste indisponible.') })

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    setBusy(true); setNotice(''); setLink('')
    try {
      const { data, error } = await db.functions.invoke('invite-independent-admin', { body: {
        name: String(fields.get('name')).trim(), email: String(fields.get('email')).trim(), phone: String(fields.get('phone')).trim() || null,
      } })
      if (error) throw error
      if (typeof data?.link !== 'string' || !data.link.startsWith(window.location.origin + '/#invitation=')) throw new Error('Lien non disponible.')
      setLink(data.link); form.reset(); setOpen(false); setNotice('Invitation créée. Transmettez le lien en privé.')
    } catch { setNotice('Invitation non créée ou non finalisée. Vérifiez la liste avant de réessayer.') }
    finally { setBusy(false); await reload() }
  }

  async function reissue(id: string) {
    setBusy(true); setNotice(''); setLink('')
    try {
      const { data, error } = await db.functions.invoke('invite-independent-admin', { body: { invitation: id } })
      if (error) throw error
      if (typeof data?.link !== 'string' || !data.link.startsWith(window.location.origin + '/#invitation=')) throw new Error('Lien non disponible.')
      setLink(data.link); setNotice('Nouveau lien créé. Transmettez-le en privé.')
    } catch { setNotice('Impossible de renouveler cette invitation.') }
    finally { setBusy(false); await reload() }
  }

  async function removeAdmin(id: string, phrase: string, reason: string) {
    setBusy(true); setNotice(''); setLink('')
    try {
      const { error } = await db.rpc('remove_independent_admin', { target: id, phrase, reason })
      if (error) throw error
      setNotice('Administrateur supprimé. Son accès est définitivement révoqué ; ses données commerciales sont conservées.')
      await reload()
      return true
    } catch (e) { setNotice(message(e)); return false }
    finally { setBusy(false) }
  }

  async function change() {
    if (!confirm) return
    setBusy(true); setNotice('')
    try {
      const { error } = await db.rpc('set_independent_admin_status', { invitation: confirm.id, requested: confirm.status })
      if (error) throw error
      setNotice('Statut modifié.'); setConfirm(undefined)
      setLink('')
      await reload()
    } catch (e) { setNotice(message(e)) }
    finally { setBusy(false) }
  }

  return <section className="stack">
    <div className="action-row"><ShieldCheck className="blue" size={24} /><h1>Gestion des administrateurs</h1></div>
    <p className="muted">Espace réservé au propriétaire. Les données commerciales des invités ne sont pas accessibles ici.</p>
    <button type="button" className="primary full" disabled={busy} onClick={() => { setOpen(!open); setLink('') }}><UserPlus size={18} /> Inviter un administrateur</button>
    {open && <form className="card business-form" onSubmit={invite}>
      <label>Nom et prénom<input name="name" required maxLength={150} /></label>
      <label>Adresse e-mail<input name="email" type="email" required maxLength={254} /></label>
      <label>Téléphone (facultatif)<input name="phone" type="tel" maxLength={40} /></label>
      <p className="muted">Un lien à usage unique est créé, valable une heure. Envoyez-le uniquement à la personne invitée.</p>
      <button className="primary" disabled={busy}>Créer le lien</button>
    </form>}
    {link && <div className="card stack"><strong>Lien privé d’invitation</strong><p>Ne partagez jamais ce lien publiquement. Il donne accès à la création du compte invité.</p>
      <input aria-label="Lien privé" readOnly value={link} onFocus={e => e.target.select()} />
      <button type="button" onClick={() => void navigator.clipboard.writeText(link).then(() => setNotice('Lien copié.')).catch(() => setNotice('Sélectionnez et copiez le lien manuellement.'))}>Copier le lien</button>
      <a href={'mailto:?subject='+encodeURIComponent('Invitation Subscription management')+'&body='+encodeURIComponent(link)}>Envoyer par e-mail</a>
      <button type="button" onClick={() => setLink('')}>Masquer le lien</button>
    </div>}
    {notice && <p role="status" className="status-message">{notice}</p>}
    {confirm && <div className="card stack"><strong>Confirmer : {statuses[confirm.status]}</strong><p>{confirm.name} — {confirm.status==='suspended'||confirm.status==='archived'?'L’accès aux données sera bloqué et les appareils Push retirés. Les données seront conservées.': 'Modifier le statut de ce compte ?'}</p>
      <button className="primary" type="button" disabled={busy} onClick={() => void change()}>Confirmer</button><button type="button" disabled={busy} onClick={() => setConfirm(undefined)}>Annuler</button></div>}
    <button type="button" disabled={busy || loading} onClick={() => void reload()}>{loading ? "Chargement…" : "Actualiser la liste"}</button>
    <div className="card"><strong>Administrateurs invités : {items?.length ?? (loading ? 'Chargement…' : 'Indisponible')}</strong></div>
    {listError && <p role="alert">Liste non actualisée : {listError} Réessayez.</p>}
    {items?.length === 0 && <p className="muted">Aucun administrateur invité.</p>}
    {items?.map(a => <article className="card stack" key={a.id}>
      <div className="action-row"><strong className="grow">{a.name}</strong><span className={a.status==='active'?'green':a.status==='suspended'?'red':'orange'}>{a.status === 'pending' && a.last_sign_in_at ? 'Inscription en cours' : statuses[a.status] ?? a.status}</span></div>
      <small>{a.reference} · {a.email}</small>{a.phone && <small>{a.phone}</small>}
      <small>Création : {date(a.created_at)} · Dernière connexion : {date(a.last_sign_in_at)}</small>
      {a.status==='pending' && <small>Expiration : {date(a.expires_at)}</small>}
      <div className="business-actions">
        {a.can_reissue && ['pending','expired','revoked'].includes(a.status) && <button type="button" disabled={busy} onClick={() => void reissue(a.id)}>Nouveau lien</button>}
        {(['pending','expired'].includes(a.status)) && <button type="button" disabled={busy} onClick={() => setConfirm({id:a.id,status:'revoked',name:a.name})}>Révoquer</button>}
        {a.status==='active' && <button type="button" disabled={busy} onClick={() => setConfirm({id:a.id,status:'suspended',name:a.name})}>Suspendre</button>}
        {(['suspended','archived'].includes(a.status)) && <button type="button" disabled={busy} onClick={() => setConfirm({id:a.id,status:'active',name:a.name})}>Réactiver</button>}
        {(['active','suspended'].includes(a.status)) && <button type="button" disabled={busy} onClick={() => setConfirm({id:a.id,status:'archived',name:a.name})}>Archiver</button>}
      </div>
      <DeleteControl title={a.reference + ' · ' + a.name} description="Révocation définitive de l’accès et retrait de la liste. Son espace commercial et son compte Auth technique restent conservés ; la suppression ne peut pas être annulée." busy={busy} remove={(phrase,reason)=>removeAdmin(a.id,phrase,reason)} />
    </article>)}
  </section>
}
