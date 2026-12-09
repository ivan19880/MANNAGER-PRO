import { useState } from 'react'
import type { FormEvent } from 'react'
import { doualaDateTime, durationEnd, fromDoualaDateTime } from '../domain/exact-times'
import type { DurationUnit } from '../domain/subscription-dates'
import { money, unitLabels } from './data'
import type { Client, Group, Period, Plan, Promotion, Service, Subscription } from './data'
import { CorrectFinancialDate, PaymentFields, paymentValues } from './Finance'
import { doualaInput, doualaTimestamp, netAmount, useFinancialRequest } from './finance'
import type { FinancialOperation, Payment, Renewal } from './finance'

type RenewalData = {
  subscriptions: Subscription[]; clients: Client[]; periods: Period[]; current: Period[];
  services: Service[]; groups: Group[]; plans: Plan[]; promotions: Promotion[]; payments: Payment[];
  today: string; stamp: string; administrator: boolean; busy: boolean
}

export function Renewals({ renewals, selected, onSelect, write, correction, historyOnly, ...data }: RenewalData & {
  renewals: Renewal[]; selected: string | null; onSelect: (id: string | null) => void; write: FinancialOperation; correction?: FinancialOperation; historyOnly: boolean
}) {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState(false)
  const [correcting, setCorrecting] = useState<string>()
  const selectedSubscription = data.subscriptions.find(item => item.id === selected)
  const previous = data.current.find(item => item.subscription_id === selected)
  const history = renewals.map(item => {
    const subscription = data.subscriptions.find(sub => sub.id === item.subscription_id)
    const current = data.periods.find(period => period.id === item.period_id)
    const prior = data.periods.find(period => period.id === item.previous_period_id)
    const amount = data.payments.filter(payment => payment.period_id === item.period_id).reduce((sum, payment) => sum + netAmount(payment), 0n)
    const client = data.clients.find(customer => customer.id === subscription?.client_id)
    const group = data.groups.find(offer => offer.id === subscription?.group_id)
    return { item, subscription, current, prior, amount, client, group, unpaid: current ? amount < BigInt(current.final_price_xaf) : false }
  }).sort((a, b) => b.item.renewed_at.localeCompare(a.item.renewed_at))

  return <section id="renouvellements" className="panel business-panel">
    <div className="business-heading"><h1>{historyOnly ? 'Historique des renouvellements' : 'Renouvellements'}</h1>
      {!historyOnly && <button className="primary full" type="button" onClick={() => setOpen(true)}>Nouveau renouvellement</button>}</div>
    {!historyOnly && (open || selected) && <div className="business-filters"><label>Abonnement à renouveler
      <select name="renewal_subscription" value={selected ?? ''} onChange={event => onSelect(event.target.value || null)}>
        <option value="">Choisir un abonnement</option>{data.subscriptions.filter(item => item.administrative_status !== 'cancelled' && !item.archived_at)
          .map(item => <option key={item.id} value={item.id}>{item.reference} · {data.clients.find(customer => customer.id === item.client_id)?.full_name}</option>)}
      </select>
    </label></div>}
    {!historyOnly && selectedSubscription && previous && <RenewalForm key={previous.id} {...data} subscription={selectedSubscription} prior={previous}
      write={write} close={() => { setOpen(false); onSelect(null) }} />}
    <label className="business-check"><input type="checkbox" checked={filter} onChange={event => setFilter(event.target.checked)} /> Avec solde en attente ({history.filter(row => row.unpaid).length})</label>
    <div className="business-list">
      {!history.some(row => !filter || row.unpaid) && <p>Aucun renouvellement pour ces critères.</p>}
      {history.filter(row => !filter || row.unpaid).map(({ item, subscription, current, prior, amount, client, group, unpaid }) =>
        <details key={item.id}>
          <summary><strong>{client?.full_name ?? subscription?.reference} · {group?.name}</strong><span>{unpaid ? 'Solde en attente' : 'Soldé'} · {doualaInput(item.renewed_at).replace('T', ' ')}</span></summary>
          <div className="business-detail"><p>{subscription?.reference} · Ancienne expiration {prior && doualaDateTime(prior.expires_at).replace('T', ' ')} · Nouvelle expiration {current && doualaDateTime(current.expires_at).replace('T', ' ')}</p>
            <p>Encaissé : {money(amount)} · Tarif : {current ? money(current.final_price_xaf) : '—'}</p>
            {correction && <div className="business-actions"><button type="button" onClick={() => setCorrecting(item.id)}>Modifier la date</button></div>}
            {correction && correcting === item.id && <CorrectFinancialDate kind="renewal" id={item.id}
              previous={item.renewed_at} busy={data.busy} write={correction} close={() => setCorrecting(undefined)} />}
          </div>
        </details>)}
    </div>
  </section>
}

function RenewalForm({ subscription, prior, clients, groups, services, plans, promotions, today, stamp, administrator, busy, write, close }: RenewalData & {
  subscription: Subscription; prior: Period; write: FinancialOperation; close: () => void
}) {
  const group = groups.find(item => item.id === subscription.group_id)
  const service = services.find(item => item.id === group?.service_id)
  const choices = group?.available && group.distribution_authorized && group.license_type === 'commercial' && service?.available
    ? plans.filter(item => item.group_id === group.id && item.available) : []
  const starting = choices.find(item => item.id === prior.plan_id)
  const [plan, setPlan] = useState(starting?.id ?? '')
  const [quantity, setQuantity] = useState(starting?.duration_quantity ?? prior.duration_quantity)
  const [unit, setUnit] = useState(starting?.duration_unit ?? prior.duration_unit)
  const [reactivation, setReactivation] = useState(doualaInput(stamp) || today + 'T00:00')
  const [paymentStatus, setPaymentStatus] = useState<'none' | 'paid' | 'pending' | 'partially_paid'>('none')
  const selected = choices.find(item => item.id === plan)
  const quote = selected ? Math.min(selected.price_xaf, ...promotions.filter(item => item.plan_id === selected.id && item.enabled
    && Date.parse(item.starts_at) <= Date.parse(stamp) && Date.parse(item.ends_at) > Date.parse(stamp)).map(item => item.price_xaf)) : undefined
  let computed = ''
  if (reactivation && quantity > 0 && quantity <= 36500) {
    try { computed = durationEnd([doualaDateTime(prior.expires_at), reactivation].sort().at(-1)!, quantity, unit) } catch { /* Vérification autoritative côté base. */ }
  }
  const save = useFinancialRequest(write)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const ok = await save({
      subscription_id: subscription.id, previous_period_id: prior.id, previous_updated_at: prior.updated_at,
      plan_id: plan, duration_quantity: quantity, duration_unit: unit, reactivation_date: reactivation.slice(0, 10), reactivation_at: fromDoualaDateTime(reactivation),
      expiration_at: fields.get('custom_expiration') ? fromDoualaDateTime(String(fields.get('custom_expiration'))) : null, renewed_at: doualaTimestamp(String(fields.get('renewed_at'))),
      quoted_price: quote ?? null, cost_xaf: administrator ? Number(fields.get('cost')) : null,
      payment: paymentStatus === 'none' ? null : paymentValues(fields, paymentStatus),
    })
    if (ok) close()
  }

  return <form className="business-form" onSubmit={submit}>
    <p>{subscription.reference} · {clients.find(item => item.id === subscription.client_id)?.full_name} · {service?.name} · {group?.name}</p>
    <p>Ancienne expiration : {doualaDateTime(prior.expires_at).replace('T', ' ')}</p>
    <label>Nouvelle formule<select name="renewal_plan" required value={plan} onChange={event => {
      const option = choices.find(entry => entry.id === event.target.value)
      setPlan(event.target.value)
      if (option) { setQuantity(option.duration_quantity); setUnit(option.duration_unit) }
    }}><option value="">Choisir une formule disponible</option>
      {choices.map(item => <option key={item.id} value={item.id}>{item.name} · {money(item.price_xaf)}</option>)}</select></label>
    <label>Durée<input type="number" required min={1} max={36500} value={quantity} onChange={event => setQuantity(Number(event.target.value))} /></label>
    <label>Unité<select value={unit} onChange={event => setUnit(event.target.value as DurationUnit)}>
      {Object.entries(unitLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
    </select></label>
    <label>Réactivation (date et heure, Douala)<input type="datetime-local" required min="1900-01-01T00:00" max="9999-12-31T23:59" value={reactivation} onChange={event => setReactivation(event.target.value)} /></label>
    <label>Date et heure du renouvellement (Douala)<input name="renewed_at" type="datetime-local" defaultValue={doualaInput(stamp)} required /></label>
    <label>Expiration personnalisée (Douala)<input name="custom_expiration" type="datetime-local" max="9999-12-31T23:59" /></label>
    <p>Expiration calculée : {computed || '—'} · Nouveau tarif : {quote === undefined ? '—' : money(quote)}</p>
    {administrator && <label>Coût de revient (FCFA)<input name="cost" type="number" step={1} min={0} max={999999999999} /></label>}
    <label>Paiement du renouvellement<select name="renewal_payment_status" value={paymentStatus} onChange={event => setPaymentStatus(event.target.value as typeof paymentStatus)}>
      <option value="none">Aucun paiement enregistré</option><option value="paid">Payé</option>
      <option value="partially_paid">Partiellement payé</option><option value="pending">En attente</option>
    </select></label>
    {paymentStatus !== 'none' && <PaymentFields key={`${plan}-${paymentStatus}`} stamp={stamp}
      amount={paymentStatus === 'partially_paid' ? undefined : quote} />}
    <div className="business-actions"><button className="primary" disabled={busy || !plan}>Confirmer le renouvellement</button>
      <button type="button" onClick={close}>Fermer</button></div>
  </form>
}
