import { DeleteControl } from './DeleteControl'
import type { DeleteRecord } from './DeleteControl'
import { useState } from 'react'
import type { FormEvent } from 'react'
import type { Client, Period, Service, Group, Subscription } from './data'
import { Filters, RecordLink, Tile } from '../Interface'
import { ReferenceIcon } from '../ReferenceIcon'
import { money } from './data'
import {
  doualaInput, doualaTimestamp, exportPayments, isReceipt, netAmount, paymentMethods, paymentStatuses, useFinancialRequest,
} from './finance'
import type { Expense, FinancialOperation, Payment, PaymentMethod, PaymentStatus } from './finance'

type FinanceData = { clients: Client[]; periods: Period[]; subscriptions: Subscription[]; services: Service[]; groups: Group[] }
type Editing = { payment?: Payment; refund?: boolean }

function paymentContext(payment: Payment, data: FinanceData) {
  const subscription = data.subscriptions.find(item => item.id === payment.subscription_id)
  const client = data.clients.find(item => item.id === subscription?.client_id)
  const group = data.groups.find(item => item.id === subscription?.group_id)
  return { subscription, client, group, service: data.services.find(item => item.id === group?.service_id) }
}

export function PaymentFields({ stamp, amount, method, reference, notes, fixedMethod = false }: {
  stamp: string; amount?: number; method?: PaymentMethod; reference?: string | null; notes?: string | null; fixedMethod?: boolean
}) {
  return <>
    <label>Montant FCFA<input name="amount" type="number" required min={1} max={999999999999} step={1} defaultValue={amount} /></label>
    <label>Mode de paiement<select name="method" disabled={fixedMethod} defaultValue={method ?? 'orange_money'}>
      {Object.entries(paymentMethods).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
    </select></label>
    <label>Date et heure du paiement (Douala)<input name="paid_at" type="datetime-local" required defaultValue={doualaInput(stamp)} /></label>
    <label>Référence de transaction<input name="transaction_reference" maxLength={120} defaultValue={reference ?? ''} /></label>
    <label>Note du paiement<textarea name="payment_notes" maxLength={4000} defaultValue={notes ?? ''} /></label>
  </>
}

export function paymentValues(fields: FormData, status: PaymentStatus) {
  return {
    status, amount_xaf: Number(fields.get('amount')), method: fields.get('method'),
    occurred_at: doualaTimestamp(String(fields.get('paid_at'))),
    transaction_reference: String(fields.get('transaction_reference') ?? '').trim() || null,
    notes: String(fields.get('payment_notes') ?? '').trim() || null,
  }
}

function PaymentForm({ editing, data, payments, stamp, busy, write, close }: {
  editing: Editing; data: FinanceData; payments: Payment[]; stamp: string; busy: boolean; write: FinancialOperation; close: () => void
}) {
  const [status, setStatus] = useState<PaymentStatus>(editing.refund ? 'refunded' : editing.payment ? 'paid' : 'pending')
  const [subscription, setSubscription] = useState(editing.payment?.subscription_id ?? '')
  const [period, setPeriod] = useState(editing.payment?.period_id ?? '')
  const save = useFinancialRequest(write)
  const selected = data.periods.find(item => item.id === period)
  const received = payments.filter(item => item.period_id === period).reduce((sum, item) => sum + netAmount(item), 0n)
  const refundable = editing.refund && editing.payment
    ? editing.payment.amount_xaf - payments.filter(item => item.refunded_payment_id === editing.payment?.id).reduce((sum, item) => sum + item.amount_xaf, 0)
    : undefined

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const result = await save({
      ...paymentValues(new FormData(event.currentTarget), status), subscription_id: subscription,
      period_id: period, payment_id: editing.payment?.id ?? null,
      ...(editing.refund && editing.payment ? { method: editing.payment.method } : {}),
    })
    if (result) close()
  }

  return <form className="business-form" onSubmit={submit}>
    {!editing.payment && <>
      <label>Abonnement<select name="payment_subscription" required value={subscription} onChange={event => { setSubscription(event.target.value); setPeriod('') }}>
        <option value="">Choisir un abonnement</option>
        {data.subscriptions.map(item => <option key={item.id} value={item.id}>{item.reference} · {data.clients.find(client => client.id === item.client_id)?.full_name}</option>)}
      </select></label>
      <label>Période<select name="payment_period" required value={period} onChange={event => setPeriod(event.target.value)}>
        <option value="">Choisir une période</option>
        {data.periods.filter(item => item.subscription_id === subscription).map(item => <option key={item.id} value={item.id}>{item.activation_date} → {item.expiration_date} · {money(item.final_price_xaf)}</option>)}
      </select></label>
    </>}
    {editing.payment && <p>{editing.refund ? 'Remboursement de' : 'Traitement du paiement'} {editing.payment.reference}</p>}
    {selected && <p>{editing.refund ? `Solde remboursable : ${money(refundable ?? 0)}` : `Solde dû : ${money(BigInt(selected.final_price_xaf) - received)}`}</p>}
    {!editing.refund && <label>Statut<select name="payment_status" value={status} onChange={event => setStatus(event.target.value as PaymentStatus)}>
      {Object.entries(paymentStatuses).filter(([key]) => key !== 'refunded' && (!editing.payment || key !== 'pending'))
        .map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>}
    <PaymentFields stamp={editing.payment && !editing.refund ? editing.payment.occurred_at : stamp}
      amount={refundable ?? editing.payment?.amount_xaf} method={editing.payment?.method} fixedMethod={editing.refund}
      reference={editing.refund ? null : editing.payment?.transaction_reference} notes={editing.refund ? null : editing.payment?.notes} />
    <div className="business-actions"><button type="submit" className="primary" disabled={busy || refundable === 0}>Enregistrer</button>
      <button type="button" onClick={close}>Fermer</button></div>
  </form>
}

export function Finance({ data, payments, stamp, busy, write, correction, route, remove }: {
  data: FinanceData; payments: Payment[]; stamp: string; busy: boolean; write: FinancialOperation; correction?: FinancialOperation; route: string; remove?: DeleteRecord
}) {
  const detail = route.startsWith('paiement-PAY-')
  const creating = route === 'nouveau-paiement'
  const [editing, setEditing] = useState<Editing | undefined>(creating ? {} : undefined)
  const [correcting, setCorrecting] = useState<string>()
  const [filter, setFilter] = useState({ search: '', service: '', method: '', status: '', start: '', end: '' })
  const change = (key: keyof typeof filter, value: string) => setFilter(current => ({ ...current, [key]: value }))
  const items = payments.map(payment => ({ payment, ...paymentContext(payment, data) })).filter(({ payment, client, service, subscription }) => {
    const date = doualaInput(payment.occurred_at).slice(0, 10)
    if (detail) return route === `paiement-${payment.reference}`
    return (!filter.service || service?.id === filter.service) && (!filter.method || payment.method === filter.method)
      && (!filter.status || payment.status === filter.status) && (!filter.start || date >= filter.start) && (!filter.end || date <= filter.end)
      && [client?.full_name, subscription?.reference, payment.reference, payment.transaction_reference].join(' ')
        .toLocaleLowerCase('fr').includes(filter.search.toLocaleLowerCase('fr').trim())
  }).sort((a, b) => b.payment.occurred_at.localeCompare(a.payment.occurred_at))

  return <section id="paiements" className="panel business-panel">
    <h1>{detail ? 'Détail du paiement' : creating ? 'Nouveau paiement' : 'Paiements'}</h1>
    {!detail && !creating && <>
      <div className="tile-grid">
        <Tile icon="wallet" label="Encaissements" value={money(payments.reduce((total, payment) => Date.parse(payment.occurred_at) <= Date.parse(stamp) ? total + netAmount(payment) : total, 0n))} tone="green" />
        <Tile icon="receipt" label="Transactions" value={payments.length} />
      </div>
      <div className="action-row"><a className="primary grow" href="#nouveau-paiement"><ReferenceIcon name="plus" /> Nouveau paiement</a>
        <button className="icon-button" type="button" aria-label="Exporter CSV" disabled={!items.length} onClick={() => exportPayments(
          ['Référence', 'Client', 'Abonnement', 'Service', 'Date (Douala)', 'Montant FCFA', 'Impact reçu FCFA', 'Mode', 'Statut', 'Transaction', 'Gestionnaire', 'Notes'],
          items.map(({ payment, client, subscription, service }) => [payment.reference, client?.full_name ?? null,
            subscription?.reference ?? null, service?.name ?? null, doualaInput(payment.occurred_at).replace('T', ' '),
            payment.amount_xaf, netAmount(payment), paymentMethods[payment.method], paymentStatuses[payment.status],
            payment.transaction_reference, payment.actor_label, payment.notes]),
        )}><ReferenceIcon name="download" /></button></div>
    </>}
    {editing && <PaymentForm key={`${editing.payment?.id ?? 'new'}-${editing.refund ?? false}`} editing={editing}
      data={data} payments={payments} stamp={stamp} busy={busy} write={write} close={() => { if (creating) location.hash = 'paiements'; else setEditing(undefined) }} />}
    {!detail && !creating && <><div className="search-row">
      <input aria-label="Client ou référence" placeholder="Client ou référence" type="search" value={filter.search} onChange={event => change('search', event.target.value)} />
      <Filters>
      <label>Service<select value={filter.service} onChange={event => change('service', event.target.value)}><option value="">Tous</option>
        {data.services.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
      <label>Mode<select value={filter.method} onChange={event => change('method', event.target.value)}><option value="">Tous</option>
        {Object.entries(paymentMethods).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label>
      <label>Statut<select value={filter.status} onChange={event => change('status', event.target.value)}><option value="">Tous</option>
        {Object.entries(paymentStatuses).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label>
      <label>Du<input type="date" value={filter.start} onChange={event => change('start', event.target.value)} /></label>
      <label>Au<input type="date" value={filter.end} onChange={event => change('end', event.target.value)} /></label>
      </Filters>
    </div><h2>Historique des paiements</h2></>}
    {!creating && <div className="business-list">
      {!items.length && <p>Aucun paiement pour ces critères.</p>}
      {items.map(({ payment, client, group, subscription }) => !detail ? <RecordLink key={payment.id} to={`paiement-${payment.reference}`}
        name={client?.full_name ?? payment.reference} subtitle={`${group?.name ?? ''} · ${paymentMethods[payment.method]}`}
        meta={doualaInput(payment.occurred_at).replace('T', ' · ')} value={money(payment.amount_xaf)} status={paymentStatuses[payment.status]}
        tone={payment.status === 'pending' ? 'orange' : payment.status === 'refunded' ? 'red' : 'green'} />
        : <article className="card" key={payment.id}><h2>{client?.full_name ?? payment.reference}</h2><small>{payment.reference} · {paymentStatuses[payment.status]}</small><p className="green">{money(payment.amount_xaf)}</p>
        <div className="business-detail">
          <p>{subscription?.reference} · {group?.name} · {paymentMethods[payment.method]} · {doualaInput(payment.occurred_at).replace('T', ' ')}</p>
          <p>Gestionnaire : {payment.actor_label}{payment.transaction_reference && ` · Transaction : ${payment.transaction_reference}`}</p>
          {payment.notes && <p className="business-notes">{payment.notes}</p>}
          {payment.status === 'pending' && <div className="business-actions"><button type="button" onClick={() => setEditing({ payment })}>Traiter le paiement</button></div>}
          {isReceipt(payment) && <div className="business-actions"><button type="button" onClick={() => setEditing({ payment, refund: true })}>Rembourser</button></div>}
          {correction && <div className="business-actions"><button type="button" onClick={() => setCorrecting(payment.id)}>Modifier la date</button></div>}
          {remove && <DeleteControl title={payment.reference} description="Cette écriture disparaîtra des encaissements et des statistiques. Cela ne rembourse aucun argent. Ne supprimez que les saisies erronées ou dont vous pouvez légalement retirer la trace comptable." busy={busy} remove={async (phrase,reason)=>{const ok=await remove('payments',payment.id,phrase,reason);if(ok)location.hash='paiements';return ok}} />}
          {correction && correcting === payment.id && <CorrectFinancialDate kind="payment" id={payment.id}
            previous={payment.occurred_at} busy={busy} write={correction} close={() => setCorrecting(undefined)} />}
        </div>
      </article>)}
    </div>}
  </section>
}

export function Expenses({ expenses, periods, subscriptions, stamp, busy, write, creating, remove }: {
  expenses: Expense[]; periods: Period[]; subscriptions: Subscription[]; stamp: string; busy: boolean; write: FinancialOperation; creating: boolean; remove?: DeleteRecord
}) {
  const save = useFinancialRequest(write)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    if (await save({ description: String(fields.get('description')).trim(), amount_xaf: Number(fields.get('amount')),
      occurred_at: doualaTimestamp(String(fields.get('occurred_at'))), period_id: fields.get('period') || null,
    })) { form.reset(); location.hash = 'depenses' }
  }

  return <section id="depenses" className="panel business-panel">
    <h1>{creating ? 'Nouvelle dépense' : 'Dépenses'}</h1>
    {creating ? <form className="business-form" onSubmit={submit}>
      <label>Libellé<input name="description" maxLength={240} required /></label>
      <label>Montant FCFA<input name="amount" type="number" min={1} max={999999999999} step={1} required /></label>
      <label>Date et heure (Douala)<input name="occurred_at" type="datetime-local" defaultValue={doualaInput(stamp)} required /></label>
      <label>Période liée (coût de revient)<select name="period" defaultValue=""><option value="">Dépense générale</option>
        {periods.filter(period => !expenses.some(item => item.period_id === period.id)).map(period => <option key={period.id} value={period.id}>
          {subscriptions.find(item => item.id === period.subscription_id)?.reference} · {period.activation_date}
        </option>)}
      </select></label>
      <div className="business-actions"><button className="primary" disabled={busy}>Enregistrer la dépense</button></div>
    </form> : <>
    <a className="primary full" href="#nouvelle-depense"><ReferenceIcon name="plus" /> Nouvelle dépense</a>
    <h2>Historique des dépenses</h2>
    <div className="business-list">
      {!expenses.length && <p>Aucune dépense enregistrée.</p>}
      {[...expenses].sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)).map(item => <details key={item.id}>
        <summary><strong>{item.description} · {money(item.amount_xaf)}</strong><span>{doualaInput(item.occurred_at).replace('T', ' ')}</span></summary>
        <div className="business-detail"><p>{item.reference} · {item.period_id ? 'Coût de revient associé à la période' : 'Dépense générale'}</p>{remove && <DeleteControl title={item.reference} description="Cette dépense sera retirée des statistiques et du bilan. Conservez les justificatifs requis." busy={busy} remove={(phrase,reason)=>remove('expenses',item.id,phrase,reason)} />}</div>
      </details>)}
    </div></>}
  </section>
}

export function CorrectFinancialDate({ kind, id, previous, busy, write, close }: {
  kind: 'payment' | 'renewal'; id: string; previous: string; busy: boolean;
  write: FinancialOperation; close: () => void
}) {
  const save = useFinancialRequest(write)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    if (await save({ kind, id, previous_at: previous, occurred_at: doualaTimestamp(String(fields.get('date'))) })) close()
  }
  return <form className="business-form" onSubmit={submit}>
    <label>Nouvelle date et heure (Douala)<input type="datetime-local" required name="date" defaultValue={doualaInput(previous)} /></label>
    <div className="business-actions"><button className="primary" disabled={busy}>Corriger la date</button><button type="button" onClick={close}>Annuler</button></div>
  </form>
}
