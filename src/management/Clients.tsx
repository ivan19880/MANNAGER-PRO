import { useState } from 'react'
import type { FormEvent } from 'react'
import type { Client, Subscription, Period } from './data'
import { doualaDateTime } from '../domain/exact-times'
import { money } from './data'
import { doualaInput, netAmount, paymentStatuses } from './finance'
import type { Payment, Renewal } from './finance'
import { Phone, Plus } from 'lucide-react'

export type ClientValues = { full_name: string; phone: string; whatsapp: string | null; email: string | null; country: string; notes: string | null }
export type SaveClient = (values: ClientValues, existing?: Client) => Promise<boolean>

export function ClientForm({ existing, save, close, busy }: { existing?: Client; save: SaveClient; close: () => void; busy: boolean }) {
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (name: string) => String(form.get(name) ?? '').trim()
    if (await save({
      full_name: text('full_name'), phone: text('phone'), whatsapp: text('whatsapp') || null,
      email: text('email') || null, country: text('country').toUpperCase(), notes: text('notes') || null,
    }, existing)) close()
  }

  return <form className="business-form" onSubmit={submit}>
    <label>Nom et prénom<input name="full_name" defaultValue={existing?.full_name} required maxLength={150} /></label>
    <label>Téléphone<input name="phone" type="tel" defaultValue={existing?.phone} required maxLength={40} /></label>
    <label>WhatsApp<input name="whatsapp" type="tel" defaultValue={existing?.whatsapp ?? ''} maxLength={40} /></label>
    <label>Code pays ISO<input name="country" defaultValue={existing?.country ?? 'CM'} required pattern="[A-Za-z]{2}" maxLength={2} /></label>
    <label>Adresse e-mail<input name="email" type="email" defaultValue={existing?.email ?? ''} maxLength={254} /></label>
    <label>Notes<textarea name="notes" defaultValue={existing?.notes ?? ''} maxLength={4000} /></label>
    <div className="business-actions"><button className="primary" disabled={busy}>Enregistrer le client</button><button type="button" onClick={close}>Fermer</button></div>
  </form>
}

export function Clients({ clients, subscriptions, periods, payments, renewals, save, archive, trash, busy, administrator }: {
  clients: Client[]; subscriptions: Subscription[]; periods: Period[]; payments: Payment[]; renewals: Renewal[]; save: SaveClient
  archive: (client: Client) => Promise<boolean>; trash: (client: Client) => Promise<boolean>; busy: boolean; administrator: boolean
}) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('active')
  const [editing, setEditing] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<{ id: string; action: 'archive' | 'trash' } | null>(null)
  const query = search.trim().toLocaleLowerCase('fr')
  const filtered = clients.filter(c => (filter === 'trash' ? Boolean(c.deleted_at) : !c.deleted_at && (filter === 'all' || Boolean(c.archived_at) === (filter === 'archive')))
    && [c.full_name, c.reference, c.phone_normalized, c.email].some(value => value?.toLocaleLowerCase('fr').includes(query)))

  return <section id="clients" className="panel business-panel">
    <div className="business-heading"><h2>Clients <span>{clients.filter(c => !c.archived_at && !c.deleted_at).length}</span></h2>
      <button className="primary" type="button" onClick={() => setEditing('new')}><Plus size={16} /> Nouveau client</button></div>
    {editing === 'new' && <ClientForm save={save} close={() => setEditing(null)} busy={busy} />}
    <div className="business-filters">
      <label>Rechercher un client<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <label>État<select value={filter} onChange={event => setFilter(event.target.value)}><option value="active">Actifs</option><option value="archive">Archivés</option><option value="all">Tous</option>{administrator && <option value="trash">Corbeille</option>}</select></label>
    </div>
    <div className="business-list">
      {filtered.length === 0 && <p>Aucun client pour ces critères.</p>}
      {filtered.map(customer => {
        const related = subscriptions.filter(subscription => subscription.client_id === customer.id)
        const ids = new Set(related.map(item => item.id))
        const history = payments.filter(item => ids.has(item.subscription_id)).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
        const renewalsNumber = renewals.filter(item => ids.has(item.subscription_id)).length
        const total = history.reduce((sum, item) => sum + netAmount(item), 0n)
        return <details key={customer.id}>
          <summary><strong>{customer.full_name}</strong><span>{customer.reference} · {customer.phone_normalized}</span></summary>
          <div className="business-detail">
            <p>{customer.email ?? 'Adresse e-mail non renseignée'} · {customer.country}</p>
            {customer.notes && <p className="business-notes">{customer.notes}</p>}
            <ul>{related.map(subscription => {
              const period = periods.find(entry => entry.subscription_id === subscription.id)
              return <li key={subscription.id}>{subscription.reference}{period && ` · jusqu’au ${doualaDateTime(period.expires_at).replace('T', ' à ')} · ${money(period.final_price_xaf)}`}</li>
            })}</ul>
            <p>Total encaissé : {money(total)} · {renewalsNumber} renouvellement(s)</p>
            {history.length > 0 && <details><summary>Historique des paiements</summary>
              <ul className="business-detail">{history.map(item => <li key={item.id}>
                {item.reference} · {doualaInput(item.occurred_at).replace('T', ' ')} · {paymentStatuses[item.status]} · {money(item.amount_xaf)}
              </li>)}</ul>
            </details>}
            <div className="business-actions">
              {!customer.deleted_at && <><button type="button" onClick={() => setEditing(customer.id)}>Modifier</button>
              <button type="button" onClick={() => setConfirm({ id: customer.id, action: 'archive' })}>{customer.archived_at ? 'Désarchiver' : 'Archiver'}</button></>}
              {administrator && customer.archived_at && <button type="button" onClick={() => setConfirm({ id: customer.id, action: 'trash' })}>{customer.deleted_at ? 'Sortir de la corbeille' : 'Mettre à la corbeille'}</button>}
              <a href={`https://wa.me/${(customer.whatsapp_normalized ?? customer.phone_normalized).slice(1)}`} target="_blank" rel="noreferrer"><Phone size={15} /> WhatsApp</a>
            </div>
            {confirm?.id === customer.id && <div className="business-actions" role="group" aria-label="Confirmation">
              <span>{confirm.action === 'trash' ? (customer.deleted_at ? 'Restaurer cette fiche dans les archives ?' : 'Mettre cette fiche à la corbeille et conserver son historique ?') : (customer.archived_at ? 'Désarchiver cette fiche ?' : 'Archiver cette fiche et conserver son historique ?')}</span>
              <button type="button" disabled={busy} onClick={async () => { if (await (confirm.action === 'trash' ? trash(customer) : archive(customer))) setConfirm(null) }}>Confirmer</button>
              <button type="button" onClick={() => setConfirm(null)}>Annuler</button>
            </div>}
            {editing === customer.id && <ClientForm existing={customer} save={save} close={() => setEditing(null)} busy={busy} />}
          </div>
        </details>
      })}
    </div>
  </section>
}
