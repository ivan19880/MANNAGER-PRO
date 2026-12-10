import { useCallback, useEffect, useRef, useState } from 'react'
import { usePageRefresh } from '../use-page-refresh'
import type { SupabaseClient } from '@supabase/supabase-js'
import { encryptBackup, openBackup } from '../domain/backup-crypto'
import { doualaDateTime } from '../domain/exact-times'
import { message } from './data'
import { csvCell } from './finance'
import { downloadText } from './planning'
import type { Client, Subscription, Period } from './data'

type Audit = { id: string; entity: string; reference: string; actor: string | null; action: string; created_at: string; changed_fields: string[] }
const auditEntities = ['backup', 'clients', 'contact_logs', 'expenses', 'memberships', 'message_templates',
  'payments', 'promotions', 'reminder_overrides', 'reminder_rules', 'renewals', 'service_groups', 'service_plans',
  'service_reference_prices', 'services', 'settings', 'subscription_periods', 'subscriptions']
const auditPageSize = 50

type ImportResult = { added: number; duplicates: number }
type ImportClient = { full_name: string; phone: string; country?: string; email?: string; whatsapp?: string; notes?: string }

export function Administration({ db, org, clients, subscriptions, periods, timeZone, refreshed, view }: {
  db: SupabaseClient; org: string; clients: Client[]; subscriptions: Subscription[]; periods: Period[];
  view: 'journal' | 'sauvegardes'; timeZone: string; refreshed: () => void
}) {
  const [audit, setAudit] = useState<Audit[]>([])
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [phrase, setPhrase] = useState('')
  const [search, setSearch] = useState('')
  const [entity, setEntity] = useState('')
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(0)
  const [restore, setRestore] = useState<{ snapshot: unknown; counts: Record<string, number> }>()
  const [confirmation, setConfirmation] = useState('')
  const [draft, setDraft] = useState<{ rows: ImportClient[]; preview: ImportResult }>()
  const request = useRef(0)
  const refreshAudit = useCallback(async () => {
    if (view !== 'journal') return
    const id = ++request.current
    try {
      const {data,error} = await db.rpc('search_audit_log', { org, entity_filter: entity, term: filter, row_offset: page * auditPageSize })
      if (error) throw error
      if (id === request.current) setAudit(data as Audit[])
    } catch (error) {
      if (id === request.current) setStatus(message(error))
      throw error
    }
  },[db,org,entity,filter,page,view])
  useEffect(() => {
    void refreshAudit().catch(() => {})
    return () => { request.current++ }
  },[refreshAudit,revision])
  usePageRefresh(async () => { if (busy) throw new Error('Opération en cours.'); await refreshAudit() })

  async function perform(work: () => Promise<void>) {
    if (busy || !navigator.onLine) return
    setBusy(true)
    setStatus('')
    try { await work() }
    catch (error) { setStatus(message(error)) }
    finally { setBusy(false) }
  }

  const readBackup = (file: File) => perform(async () => {
    setDraft(undefined)
    setRestore(undefined)
    setConfirmation('')
    if (file.size > 11_100_000) throw new Error('Le fichier dépasse la taille autorisée.')
    const original = await openBackup(await file.text(), phrase) as { version?: number; data?: { clients?: unknown }; clients?: unknown }
    setPhrase('')
    if (original?.version === 2) {
      const {data,error}=await db.rpc('restore_business_backup',{org,snapshot:original,preview:true})
      if (error) throw error
      setRestore({snapshot:original,counts:data as Record<string,number>})
      return
    }
    const source = original?.version === 1 ? original.clients : undefined
    if (!Array.isArray(source) || !source.length || source.length > 500) throw new Error('Sauvegarde V1 ou V2 attendue, avec 1 à 500 lignes.')
    const rows = source.map(item => {
      if (!item || typeof (item.full_name ?? item.name) !== 'string' || typeof item.phone !== 'string') throw new Error('Ligne client invalide.')
      return { full_name: item.full_name ?? item.name, phone: item.phone, country: item.country,
        whatsapp: item.whatsapp, email: item.email, notes: item.notes }
    })
    const { data, error } = await db.rpc('import_client_backup',{org,clients:rows,preview:true})
    if (error) throw error
    setDraft({rows,preview:data as ImportResult})
  })

  function csv(name: string, rows: (string | number | null)[][]) {
    downloadText(name, '\uFEFF' + rows.map(row => row.map(csvCell).join(';')).join('\r\n'), 'text/csv;charset=utf-8')
  }

  const visible = audit.slice(0, auditPageSize)
  return <section id="administration" className="panel business-panel">
    <h1>{view === 'journal' ? 'Journal d’activité' : 'Sauvegardes'}</h1>{status && <p role="status">{status}</p>}
    {view === 'journal' && <>
      <form className="business-filters" onSubmit={event=>{event.preventDefault(); setPage(0); setFilter(search.trim())}}>
        <label>Recherche dans le journal<input type="search" maxLength={200} value={search} onChange={event=>setSearch(event.target.value)} /></label>
        <label>Type de fiche<select value={entity} onChange={event=>{setPage(0); setEntity(event.target.value)}}>
          <option value="">Tous</option>{auditEntities.map(item=><option key={item}>{item}</option>)}
        </select></label>
        <button type="submit">Rechercher</button>
      </form>
      <div className="business-actions">
        <button type="button" onClick={() => setRevision(value => value + 1)}>Actualiser le journal</button>
        <button type="button" disabled={!visible.length} onClick={()=>csv('ivanovich-journal.csv',[
          ['Date','Fiche','Référence','Action','Auteur','Champs'],
          ...visible.map(item=>[item.created_at,item.entity,item.reference,item.action,item.actor,item.changed_fields.join(', ')])
        ])}>Exporter le journal</button>
      </div>
      {!visible.length && <p>Aucune activité pour ces critères.</p>}
      <ul className="business-list">{visible.map(item => <li key={item.id}>{new Date(item.created_at).toLocaleString('fr-CM',{timeZone})}
        {' · '}{item.entity} · {item.reference} · {item.action} · {item.actor ?? 'Système'}{item.changed_fields.length > 0 && <small> · Champs modifiés : {item.changed_fields.join(', ')}</small>}</li>)}</ul>
      <div className="business-actions">
        <button type="button" disabled={page === 0} onClick={()=>setPage(page - 1)}>Page précédente</button>
        <span>Page {page + 1}</span>
        <button type="button" disabled={audit.length <= auditPageSize} onClick={()=>setPage(page + 1)}>Page suivante</button>
      </div>
    </>}
    {view === 'sauvegardes' && <div className="card stack">
      <label>Phrase secrète de sauvegarde<input type="password" minLength={14} maxLength={200} value={phrase}
        onChange={event=>setPhrase(event.target.value)} autoComplete="off" /></label>
      <p>Utilisez au moins 14 caractères. Conservez la phrase séparément du fichier.</p>
      <div className="business-actions">
        <button type="button" disabled={busy || phrase.length<14} onClick={() => void perform(async () => {
          const { data, error } = await db.rpc('export_business_backup',{org})
          if (error) throw error
          const encrypted = await encryptBackup(data,phrase)
          downloadText('ivanovich-sauvegarde-chiffree.json',encrypted,'application/json')
          setPhrase('')
          setStatus('Sauvegarde chiffrée téléchargée.')
        })}>Sauvegarde JSON chiffrée</button>
        <button type="button" onClick={() => csv('ivanovich-clients.csv', [['Référence','Nom','Téléphone','E-mail'],
          ...clients.map(item => [item.reference,item.full_name,item.phone_normalized,item.email])])}>Clients CSV</button>
        <button type="button" onClick={() => csv('ivanovich-abonnements.csv', [['Référence','Client','Expiration (Douala)'],
          ...subscriptions.map(item => {
            const expiry = periods.find(period => period.subscription_id === item.id)?.expires_at
            return [item.reference,clients.find(customer => customer.id === item.client_id)?.full_name ?? null,
              expiry ? doualaDateTime(expiry).replace('T',' ') : null]
            })])}>Abonnements CSV</button>
      </div>
      <label>Ouvrir une sauvegarde JSON<input type="file" accept=".json,application/json" disabled={busy}
        onChange={event => { const file = event.target.files?.[0]; event.target.value=''; if (file) void readBackup(file) }} /></label>
      {restore && <div className="business-form">
        <div><strong>Aperçu de la restauration</strong>
          {Object.entries(restore.counts).filter(([,count])=>count>0).map(([name,count])=><p key={name}>{name} · {count} ajout(s)</p>)}
          <p>Les fiches déjà présentes sont conservées. Un conflit d’intégrité annule toute l’opération.</p>
        </div>
        <label>Confirmez en saisissant RESTAURER<input value={confirmation} onChange={event=>setConfirmation(event.target.value)} /></label>
        <div className="business-actions">
          <button type="button" disabled={busy || confirmation !== 'RESTAURER' || !Object.values(restore.counts).some(count=>count>0)}
            onClick={()=>void perform(async()=>{
              const {error}=await db.rpc('restore_business_backup',{org,snapshot:restore.snapshot,preview:false})
              if (error) throw error
              setRestore(undefined)
              setConfirmation('')
              setStatus('Restauration validée.')
              setRevision(value=>value+1)
              refreshed()
            })}>Restaurer les fiches manquantes</button>
          <button type="button" onClick={()=>{setRestore(undefined);setConfirmation('')}}>Annuler</button>
        </div>
      </div>}
      {draft && <div className="business-actions"><span>{draft.preview.added} création(s), {draft.preview.duplicates} doublon(s) ignoré(s)</span>
        <button disabled={busy || !draft.preview.added} type="button" onClick={() => void perform(async () => {
          const {data,error}=await db.rpc('import_client_backup',{org,clients:draft.rows,preview:false})
          if (error) throw error
          setStatus(`${(data as ImportResult).added} client(s) importé(s).`)
          setDraft(undefined)
          refreshed()
        })}>Confirmer l’import</button><button type="button" disabled={busy} onClick={() => setDraft(undefined)}>Annuler</button></div>}
    </div>}
  </section>
}
