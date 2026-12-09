import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { message } from './data'
import { csvCell } from './finance'
import { downloadText } from './planning'
import type { Client, Subscription, Period } from './data'

type Audit = { id: string; entity: string; reference: string; actor: string | null; action: string; created_at: string }
type ImportResult = { added: number; duplicates: number }
type ImportClient = { full_name: string; phone: string; country?: string; email?: string; whatsapp?: string; notes?: string }

export function Administration({ db, org, clients, subscriptions, periods, timeZone, refreshed }: {
  db: SupabaseClient; org: string; clients: Client[]; subscriptions: Subscription[]; periods: Period[];
  timeZone: string; refreshed: () => void
}) {
  const [audit, setAudit] = useState<Audit[]>([])
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [draft, setDraft] = useState<{ rows: ImportClient[]; preview: ImportResult }>()
  useEffect(() => {
    let active = true
    void db.from('audit_logs').select('id,entity,reference,actor,action,created_at').eq('organization_id',org)
      .order('created_at',{ascending:false}).limit(100).then(({data,error}) => {
        if (!active) return
        if (error) setStatus(message(error))
        else setAudit(data as Audit[])
      })
    return () => { active = false }
  },[db,org,revision])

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
    if (file.size > 5_000_000) throw new Error('Le fichier dépasse 5 Mo.')
    const original = JSON.parse(await file.text())
    const source = original?.version === 2 ? original?.data?.clients : original?.version === 1 ? original?.clients : undefined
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

  return <section id="administration" className="panel business-panel">
    <h2>Administration</h2><p role="status">{status}</p>
    <details><summary>Journal d’activité</summary>
      <button type="button" onClick={() => setRevision(value => value + 1)}>Actualiser le journal</button>
      <ul className="business-list">{audit.map(item => <li key={item.id}>{new Date(item.created_at).toLocaleString('fr-CM',{timeZone})}
        {' · '}{item.entity} · {item.reference} · {item.action} · {item.actor ?? 'Système'}</li>)}</ul>
    </details>
    <details><summary>Sauvegardes et import</summary>
      <div className="business-actions">
        <button type="button" disabled={busy} onClick={() => void perform(async () => {
          const { data, error } = await db.rpc('export_business_backup',{org})
          if (error) throw error
          downloadText('ivanovich-sauvegarde.json',JSON.stringify(data,null,2),'application/json')
          setStatus('Sauvegarde téléchargée. Conservez-la dans un espace chiffré.')
        })}>Sauvegarde JSON</button>
        <button type="button" onClick={() => csv('ivanovich-clients.csv', [['Référence','Nom','Téléphone','E-mail'],
          ...clients.map(item => [item.reference,item.full_name,item.phone_normalized,item.email])])}>Clients CSV</button>
        <button type="button" onClick={() => csv('ivanovich-abonnements.csv', [['Référence','Client','Expiration'],
          ...subscriptions.map(item => [item.reference,clients.find(customer => customer.id === item.client_id)?.full_name ?? null,
            periods.find(period => period.subscription_id === item.id)?.expiration_date ?? null])])}>Abonnements CSV</button>
      </div>
      <label>Importer les clients d’une sauvegarde JSON<input type="file" accept=".json,application/json" disabled={busy}
        onChange={event => { const file = event.target.files?.[0]; event.target.value=''; if (file) void readBackup(file) }} /></label>
      {draft && <div className="business-actions"><span>{draft.preview.added} création(s), {draft.preview.duplicates} doublon(s) ignoré(s)</span>
        <button disabled={busy || !draft.preview.added} type="button" onClick={() => void perform(async () => {
          const {data,error}=await db.rpc('import_client_backup',{org,clients:draft.rows,preview:false})
          if (error) throw error
          setStatus(`${(data as ImportResult).added} client(s) importé(s).`)
          setDraft(undefined)
          refreshed()
        })}>Confirmer l’import</button><button type="button" disabled={busy} onClick={() => setDraft(undefined)}>Annuler</button></div>}
    </details>
  </section>
}
