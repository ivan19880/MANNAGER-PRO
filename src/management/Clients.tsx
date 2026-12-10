import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { Client, Subscription, Period } from './data'
import { doualaDateTime } from '../domain/exact-times'
import { money } from './data'
import { doualaInput, netAmount, paymentStatuses } from './finance'
import type { Payment, Renewal } from './finance'
import { Phone } from 'lucide-react'
import { Filters } from '../Interface'
import { ClientCard } from './ClientCards'
import { ContactPicker } from './ContactPicker'
import { clientSorts, matchesClient, sortClients } from './client-order'
import type { ClientSort } from './client-order'

export type ClientValues = { full_name: string; first_name?: string | null; phone: string; whatsapp: string | null; email: string | null; country: string; notes: string | null }
export type SaveClient = (values: ClientValues, existing?: Client) => Promise<boolean>

export function ClientForm({ existing, save, close, busy }: { existing?: Client; save: SaveClient; close: () => void; busy: boolean }) {
  const formRef = useRef<HTMLFormElement>(null)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (name: string) => String(form.get(name) ?? '').trim()
    if (await save({
      full_name: text('full_name'), first_name: text('first_name') || null, phone: text('whatsapp'), whatsapp: text('whatsapp'),
      email: text('email') || null, country: text('country').toUpperCase(), notes: text('notes') || null,
    }, existing)) close()
  }

  return <form ref={formRef} className="business-form" onSubmit={submit}>
    <label>Nom et prénom<input name="full_name" defaultValue={existing?.full_name} required maxLength={150} /></label>
    <label>Prénom (facultatif, pour les messages)<input name="first_name" defaultValue={existing?.first_name ?? ''} maxLength={150} /></label>
    <label>WhatsApp<input name="whatsapp" type="tel" autoComplete="tel" defaultValue={existing?.whatsapp || existing?.phone || ''} required maxLength={40} /></label>
    <ContactPicker apply={(contact, phone) => {
      const fields = formRef.current?.elements
      const name = fields?.namedItem('full_name')
      const number = fields?.namedItem('whatsapp')
      if (name instanceof HTMLInputElement && !name.value.trim() && contact.name) name.value = contact.name.slice(0,150)
      if (number instanceof HTMLInputElement && phone) number.value = phone.slice(0,40)
    }} />
    <label>Code pays ISO<input name="country" defaultValue={existing?.country ?? 'CM'} required pattern="[A-Za-z]{2}" maxLength={2} /></label>
    <label>Adresse e-mail<input name="email" type="email" defaultValue={existing?.email ?? ''} maxLength={254} /></label>
    <label>Notes<textarea name="notes" defaultValue={existing?.notes ?? ''} maxLength={4000} /></label>
    <div className="business-actions"><button className="primary" disabled={busy}>Enregistrer le client</button><button type="button" onClick={close}>Fermer</button></div>
  </form>
}

export function Clients({ clients, subscriptions, periods, payments, renewals, save, archive, trash, busy, administrator, route, selection }: {
  clients: Client[]; subscriptions: Subscription[]; periods: Period[]; payments: Payment[]; renewals: Renewal[]; save: SaveClient
  archive: (client: Client) => Promise<boolean>; trash: (client: Client) => Promise<boolean>; busy: boolean; administrator: boolean; route: string; selection?: Set<string>
}) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState(route === 'corbeille' ? 'trash' : route === 'clients-archives' ? 'archive' : route === 'tous-clients' ? 'all' : 'active')
  const [sort, setSort] = useState<ClientSort>('reference-asc')
  const [editing, setEditing] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<{ id: string; action: 'archive' | 'trash' } | null>(null)
  const detail = route.startsWith('client-IVN-')
  if (route === 'nouveau-client') return <><h1>Nouveau client</h1><ClientForm save={save} close={() => { location.hash = 'clients' }} busy={busy} /></>
  if (route.startsWith('modifier-client-IVN-')) {
    const customer = clients.find(c => !c.deleted_at && route === `modifier-client-${c.reference}`)
    return <><h1>Modifier le client</h1>{customer ? <ClientForm existing={customer} save={save}
      close={() => { location.hash = `client-${customer.reference}` }} busy={busy} /> : <p className="card muted">Fiche introuvable.</p>}</>
  }
  const visibleClients = clients.filter(c => !c.erased_at && !c.deleted_at)
  const filtered = detail ? visibleClients.filter(c => route === `client-${c.reference}`) : sortClients(visibleClients.filter(c => (!selection || selection.has(c.id)) && (filter === 'all' || Boolean(c.archived_at) === (filter === 'archive'))
    && matchesClient(c, search)), sort)

  return <section id="clients" className="panel business-panel">
    <h1>{detail ? 'Fiche client' : ({
      'nouveaux-clients': 'Nouveaux clients', 'clients-a-relancer': 'Clients à relancer', 'clients-contactes': 'Clients contactés',
      'clients-archives': 'Clients archivés', corbeille: 'Corbeille',
    } as Record<string, string>)[route] ?? 'Tous les clients'}</h1>
    {!detail && <div className="search-row">
      <input type="search" aria-label="Rechercher un client" placeholder="Rechercher un client…" value={search} onChange={event => setSearch(event.target.value)} />
      <Filters>{!selection && <label>État<select value={filter} onChange={event => setFilter(event.target.value)}><option value="active">Actifs</option><option value="archive">Archivés</option><option value="all">Tous</option></select></label>}
        <label>Classer par<select value={sort} onChange={event => setSort(event.target.value as ClientSort)}>{Object.entries(clientSorts).map(([value,label]) => <option value={value} key={value}>{label}</option>)}</select></label>
      </Filters>
    </div>}
    <div className="business-list">
      {filtered.length === 0 && <p>Aucun client pour ces critères.</p>}
      {filtered.map(customer => {
        if (!detail) return <ClientCard key={customer.id} client={customer} archive={archive} trash={trash} administrator={administrator} busy={busy} />
        const related = subscriptions.filter(subscription => subscription.client_id === customer.id)
        const ids = new Set(related.map(item => item.id))
        const history = payments.filter(item => ids.has(item.subscription_id)).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
        const renewalsNumber = renewals.filter(item => ids.has(item.subscription_id)).length
        const total = history.reduce((sum, item) => sum + netAmount(item), 0n)
        const phone = customer.whatsapp_normalized ?? customer.phone_normalized
        return <article key={customer.id} className="card">
          <h2>{customer.full_name}</h2><small>{customer.reference} · {customer.phone_normalized}</small>
          <div className="business-detail">
            <p>{customer.email ?? 'Adresse e-mail non renseignée'} · {customer.country}</p>
            {customer.notes && <p className="business-notes">{customer.notes}</p>}
            <ul>{related.map(subscription => {
              const period = periods.find(entry => entry.subscription_id === subscription.id)
              return <li key={subscription.id}><a href={`#abonnement-${subscription.reference}`}>{subscription.reference}</a>{period && ` · jusqu’au ${doualaDateTime(period.expires_at).replace('T', ' à ')} · ${money(period.final_price_xaf)}`}</li>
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
              {administrator && <button type="button" onClick={() => setConfirm({ id: customer.id, action: 'trash' })}>{customer.deleted_at ? 'Sortir de la corbeille' : 'Mettre à la corbeille'}</button>}
              {phone && <a href={`#whatsapp-client-${customer.reference}`}><Phone size={15} /> Contacter sur WhatsApp</a>}
            </div>
            {confirm?.id === customer.id && <div className="business-actions" role="group" aria-label="Confirmation">
              <span>{confirm.action === 'trash' ? (customer.deleted_at ? 'Restaurer cette fiche ?' : 'Mettre cette fiche à la corbeille ? Les abonnements non expirés seront clôturés et les rappels annulés. Les paiements seront conservés. Restaurer la fiche ne réactivera pas ces abonnements.') : (customer.archived_at ? 'Désarchiver cette fiche ?' : 'Archiver cette fiche et conserver son historique ?')}</span>
              <button type="button" disabled={busy} onClick={async () => { if (await (confirm.action === 'trash' ? trash(customer) : archive(customer))) setConfirm(null) }}>{confirm.action === 'trash' && !customer.deleted_at ? 'Confirmer et déplacer' : 'Confirmer'}</button>
              <button type="button" onClick={() => setConfirm(null)}>Annuler</button>
            </div>}
            {editing === customer.id && <ClientForm existing={customer} save={save} close={() => setEditing(null)} busy={busy} />}
          </div>
        </article>
      })}
    </div>
  </section>
}
