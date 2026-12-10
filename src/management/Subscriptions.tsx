import { matchesClient, sortClients } from './client-order'
import { Search } from 'lucide-react'
import { useState } from 'react'
import type { FormEvent } from 'react'
import type { Client, Group, Period, Plan, Promotion, Service, Subscription } from './data'
import { money, unitLabels } from './data'
import { doualaDateTime, durationEnd, fromDoualaDateTime, statusAt } from '../domain/exact-times'
import type { DurationUnit, SubscriptionStatus } from '../domain/subscription-dates'
import { Filters, RecordLink } from '../Interface'
import { ClientForm } from './Clients'
import type { SaveClient } from './Clients'
import { DeleteControl } from './DeleteControl'
import type { DeleteRecord } from './DeleteControl'

const statuses: Record<SubscriptionStatus, string> = {
  scheduled: 'Planifié', active: 'Actif', 'expiring-soon': 'Bientôt expiré', urgent: 'Urgent', 'due-today': 'Expire aujourd’hui',
  expired: 'Expiré', suspended: 'Suspendu', cancelled: 'Annulé',
}
type Data = { clients: Client[]; groups: Group[]; services: Service[]; plans: Plan[]; promotions: Promotion[]; today: string; now: number; allPeriods: Period[]; quotedAt: number; busy: boolean }
type SaveSubscription = (values: Record<string, unknown>) => Promise<boolean>

export function Subscriptions({ subscriptions, periods, save, saveClient, onRenew, route, selection, remove, ...data }: Data & {
  subscriptions: Subscription[]; periods: Period[]; save: SaveSubscription; saveClient: SaveClient; onRenew: (id: string) => void; route: string; selection?: Set<string>; remove?: DeleteRecord
}) {
  const detail = route.startsWith('abonnement-SUB-')
  const creating = route.startsWith('nouvel-abonnement')
  const chosenClient = data.clients.find(client => !client.archived_at && !client.deleted_at && route === `nouvel-abonnement-${client.reference}`)
  const [editing, setEditing] = useState<string | null>(creating ? 'new' : null)
  const [newClient, setNewClient] = useState(false)
  const [search, setSearch] = useState('')
  const [service, setService] = useState('')
  const [groupFilter, setGroupFilter] = useState('')
  const [status, setStatus] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const entry = subscriptions.find(subscription => subscription.id === editing)
  const period = periods.find(item => item.subscription_id === editing)
  const filtered = subscriptions.flatMap(subscription => {
    const current = periods.find(item => item.subscription_id === subscription.id)
    if (!current || (detail ? route !== `abonnement-${subscription.reference}` : selection && !selection.has(subscription.id))) return []
    const client = data.clients.find(item => item.id === subscription.client_id)
    const group = data.groups.find(item => item.id === subscription.group_id)
    const activePeriod = data.allPeriods.find(item => item.subscription_id === subscription.id &&
      Date.parse(item.activation_at) <= data.now && Date.parse(item.expires_at) > data.now)
    const effective = activePeriod && Date.parse(current.activation_at) > data.now ? activePeriod : current
    const computedStatus = statusAt(effective.activation_at, effective.expires_at, data.now,
      subscription.administrative_status === 'open' ? undefined : subscription.administrative_status)
    const exactDay = doualaDateTime(current.expires_at).slice(0, 10)
    if (!detail && ((service && service !== group?.service_id) || (groupFilter && groupFilter !== group?.id)
      || (status && status !== computedStatus) || (start && exactDay < start)
      || (end && exactDay > end))) return []
    const text = [client?.full_name, client?.phone_normalized, subscription.reference, group?.name].join(' ').toLocaleLowerCase('fr')
    return text.includes(search.trim().toLocaleLowerCase('fr')) ? [{ subscription, current, client, group, computedStatus }] : []
  }).sort((a, b) => Date.parse(a.current.expires_at) - Date.parse(b.current.expires_at))

  return <section id="abonnements" className="panel business-panel">
    <h1>{creating ? 'Nouvel abonnement' : detail ? 'Fiche abonnement' : ({
      'nouvel-abonnement': 'Nouvel abonnement', 'abonnements-actifs': 'Abonnements actifs', 'abonnements-expires': 'Abonnements expirés',
      'echeances-proches': 'Échéances proches', 'abonnements-archives': 'Archives',
    } as Record<string, string>)[route] ?? 'Tous les abonnements'}</h1>
    {editing === 'new' && <>
      <button type="button" onClick={() => setNewClient(!newClient)}>{newClient ? 'Fermer la création client' : 'Créer un client'}</button>
      {newClient && <ClientForm save={saveClient} close={() => setNewClient(false)} busy={data.busy} />}
    </>}
    {editing && <SubscriptionForm key={editing} {...data} chosenClient={chosenClient?.id} existing={entry} period={period} save={save} close={() => { if (creating) location.hash = 'abonnements'; else setEditing(null); setNewClient(false) }} />}
    {!detail && !creating && <div className="search-row">
      <input aria-label="Client ou référence" placeholder="Client ou référence" type="search" value={search} onChange={event => setSearch(event.target.value)} />
      <Filters>
      <label>Service<select value={service} onChange={event => { setService(event.target.value); setGroupFilter('') }}><option value="">Tous</option>{data.services.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>Sous-groupe<select value={groupFilter} onChange={event => setGroupFilter(event.target.value)}><option value="">Tous</option>{data.groups.filter(item => !service || item.service_id === service).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>Statut<select value={status} onChange={event => setStatus(event.target.value)}><option value="">Tous</option>{Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label>Expiration à partir du<input type="date" value={start} onChange={event => setStart(event.target.value)} /></label>
      <label>Expiration jusqu’au<input type="date" value={end} onChange={event => setEnd(event.target.value)} /></label>
      </Filters>
    </div>}
    {!creating && <div className="business-list">
      {filtered.length === 0 && <p>Aucun abonnement pour ces critères.</p>}
      {filtered.map(({ subscription, current, client, group, computedStatus }) => !detail ? <RecordLink key={subscription.id} to={`abonnement-${subscription.reference}`} name={`${client?.full_name ?? subscription.reference} — ${group?.name ?? ''}`}
        subtitle={`${data.plans.find(plan => plan.id === current.plan_id)?.name ?? ''} · ${current.duration_quantity} ${unitLabels[current.duration_unit]}`}
        meta={doualaDateTime(current.expires_at).replace('T', ' · ')} value={statuses[computedStatus]}
        tone={['expired','cancelled','suspended'].includes(computedStatus) ? 'red' : ['urgent','expiring-soon','due-today'].includes(computedStatus) ? 'orange' : 'green'} />
        : <article key={subscription.id} className="card">
        <h2>{client?.full_name ?? subscription.reference} · {group?.name}</h2><small>{statuses[computedStatus]}</small>
        <div className="business-detail">
          <p>{subscription.reference} · Du {doualaDateTime(current.activation_at).replace('T', ' ')} au {doualaDateTime(current.expires_at).replace('T', ' ')} · {money(current.final_price_xaf)}</p>
          {subscription.notes && <p className="business-notes">{subscription.notes}</p>}
          <div className="business-actions">{!client?.deleted_at && <button type="button" onClick={() => setEditing(subscription.id)}>Modifier</button>}
            {subscription.administrative_status !== 'cancelled' && !subscription.archived_at && !client?.deleted_at && <a href="#renouvellements" onClick={() => onRenew(subscription.id)}>Renouveler</a>}
            {client && !client.deleted_at && (client.whatsapp_normalized || client.phone_normalized) && <a href={`#whatsapp-abonnement-${subscription.reference}`}>Contacter sur WhatsApp</a>}
          </div>
          {remove && <DeleteControl title={subscription.reference} description="Les périodes, rappels et contacts liés seront supprimés. Les paiements et dépenses associés doivent être traités séparément." busy={data.busy} remove={async (phrase,reason)=>{const ok=await remove('subscriptions',subscription.id,phrase,reason);if(ok)location.hash='tous-abonnements';return ok}} />}
        </div>
      </article>)}
    </div>}
  </section>
}

function SubscriptionForm({ clients, groups, services, plans, promotions, today, quotedAt, busy, existing, period, save, close, chosenClient }: Data & {
  existing?: Subscription; period?: Period; chosenClient?: string; save: SaveSubscription; close: () => void
}) {
  const [clientSearch, setClientSearch] = useState('')
  const [customer, setCustomer] = useState(chosenClient ?? '')
  const eligibleClients = sortClients(clients.filter(item => !item.archived_at && !item.deleted_at && !item.erased_at))
  const matchingClients = eligibleClients.filter(item => matchesClient(item, clientSearch))
  const customerOptions = eligibleClients.filter(item => item.id === customer || matchesClient(item, clientSearch))
  const selectedCustomer = eligibleClients.some(item => item.id === customer) ? customer : ''
  const [group, setGroup] = useState(existing?.group_id ?? '')
  const [plan, setPlan] = useState(period?.plan_id ?? '')
  const [quantity, setQuantity] = useState(period?.duration_quantity ?? 1)
  const [unit, setUnit] = useState<DurationUnit>(period?.duration_unit ?? 'month')
  const [activation, setActivation] = useState(period ? doualaDateTime(period.activation_at) : today + 'T00:00')
  const [customExpiry, setCustomExpiry] = useState(period ? doualaDateTime(period.expires_at) : '')
  const [discount, setDiscount] = useState(period?.discount_xaf ?? 0)
  const availableGroups = groups.filter(item => item.available && item.distribution_authorized
    && item.license_type === 'commercial' && services.some(service => service.id === item.service_id && service.available))
  const availablePlans = plans.filter(item => item.group_id === group && item.available)
  const selectedPlan = plans.find(item => item.id === plan)
  const activePromotions = promotions.filter(item => item.plan_id === plan && item.enabled && Date.parse(item.starts_at) <= quotedAt && Date.parse(item.ends_at) > quotedAt)
  const price = period?.normal_price_xaf ?? (selectedPlan ? Math.min(selectedPlan.price_xaf, ...activePromotions.map(item => item.price_xaf)) : undefined)
  let automaticExpiry = ''
  if (activation && Number.isSafeInteger(quantity) && quantity > 0 && quantity <= 36500) {
    try { automaticExpiry = durationEnd(activation, quantity, unit) } catch { /* L’API applique les mêmes bornes. */ }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const ok = await save({
      subscription: existing?.id ?? null, customer: existing?.client_id ?? fields.get('customer'),
      service_group: group, plan: plan || null, quantity, unit, activation_instant: fromDoualaDateTime(activation),
      expiration_instant: customExpiry ? fromDoualaDateTime(customExpiry) : null, discount, quoted_price: price ?? null, manual_status: fields.get('status'),
      remarks: String(fields.get('notes') ?? '').trim() || null, expected_updated_at: existing?.updated_at ?? null,
    })
    if (ok) close()
  }

  return <form className="business-form" onSubmit={submit}>
    {!existing ? <>
      <div className="client-selection">
        <label>Rechercher un client
          <span className="client-search-field"><Search size={18} aria-hidden="true" /><input type="search" value={clientSearch} onChange={event => setClientSearch(event.target.value)} placeholder="Nom ou numéro IVN…" autoComplete="off" /></span>
        </label>
        <label>Client<select name="customer" required value={selectedCustomer} onChange={event => setCustomer(event.target.value)}><option value="" disabled>Choisir un client</option>{customerOptions.map(item => <option value={item.id} key={item.id}>{item.reference} · {item.full_name}</option>)}</select></label>
        {clientSearch.trim() && <small>{matchingClients.length ? `${matchingClients.length} client(s) trouvé(s)` : 'Aucun client trouvé.'}</small>}
      </div>
      <label>Service et sous-groupe<select name="service_group" required value={group} onChange={event => { setGroup(event.target.value); setPlan('') }}>
        <option value="">Choisir une offre disponible</option>
        {services.map(service => <optgroup label={service.name} key={service.id}>{availableGroups.filter(item => item.service_id === service.id).map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</optgroup>)}
      </select></label>
      <label>Formule<select name="plan" required value={plan} onChange={event => {
        const next = availablePlans.find(item => item.id === event.target.value)
        setPlan(event.target.value)
        if (next) { setQuantity(next.duration_quantity); setUnit(next.duration_unit); setDiscount(0) }
      }}><option value="">Choisir une formule</option>{availablePlans.map(item => <option value={item.id} key={item.id}>{item.name} · {money(item.price_xaf)}</option>)}</select></label>
    </> : <p>{existing.reference} · {clients.find(item => item.id === existing.client_id)?.full_name} · {groups.find(item => item.id === group)?.name}</p>}
    <label>Durée<input type="number" required min={1} max={36500} value={quantity} onChange={event => setQuantity(Number(event.target.value))} /></label>
    <label>Unité<select value={unit} onChange={event => setUnit(event.target.value as DurationUnit)}>{Object.entries(unitLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    <label>Activation (date et heure, Douala)<input type="datetime-local" required min="1900-01-01T00:00" max="9999-12-31T23:59" value={activation} onChange={event => setActivation(event.target.value)} /></label>
    <label>Expiration personnalisée (date et heure, Douala)<input type="datetime-local" min={activation} max="9999-12-31T23:59" value={customExpiry} onChange={event => setCustomExpiry(event.target.value)} /></label>
    <p>Expiration calculée : {automaticExpiry || '—'}</p>
    <label>Remise FCFA<input type="number" min={0} max={price ?? 0} step={1} readOnly={Boolean(existing)} value={discount} onChange={event => setDiscount(Number(event.target.value))} /></label>
    <p>Prix applicable : {price === undefined ? '—' : money(price)} · Total : {price === undefined ? '—' : money(price - discount)}</p>
    <label>État administratif<select name="status" defaultValue={existing?.administrative_status ?? 'open'}><option value="open">Ouvert</option><option value="suspended">Suspendu</option><option value="cancelled">Annulé</option></select></label>
    <label>Notes<textarea name="notes" maxLength={4000} defaultValue={existing?.notes ?? ''} /></label>
    <div className="business-actions"><button className="primary" disabled={busy || (!existing && (!plan || !selectedCustomer))}>Enregistrer l’abonnement</button><button type="button" onClick={close}>Fermer</button></div>
  </form>
}
