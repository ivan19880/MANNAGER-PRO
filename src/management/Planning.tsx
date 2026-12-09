import { doualaDateTime } from '../domain/exact-times'
import { useState } from 'react'
import { businessDate, money, unitLabels } from './data'
import type { Client, Group, Period, Service, Subscription } from './data'
import type { Expense, Payment, Renewal } from './finance'
import { netAmount } from './finance'
import type { Reminder } from './Reminders'
import { addDuration } from '../domain/subscription-dates'
import { calendarFile, downloadText, fillTemplate, monthDays, whatsappUrl } from './planning'
import type { CalendarEvent } from './planning'

export type Template = { id: string; kind: 'reminder' | 'expired' | 'activation' | 'renewal'; body: string; updated_at: string }
export type Contact = { id: string; subscription_id: string; kind: Template['kind']; created_at: string }
const kinds = { reminder: 'Rappel', expired: 'Expiré', activation: 'Activation', renewal: 'Renouvellement' }

type Business = {
  clients: Client[]; groups: Group[]; services: Service[]; subscriptions: Subscription[]; periods: Period[];
  allPeriods: Period[]; reminders: Reminder[]; renewals: Renewal[]; timeZone: string; quotedAt: number
}

export function Messages({ data, templates, contacts, administrator, busy, update, contact }: {
  data: Business; templates: Template[]; contacts: Contact[]; administrator: boolean; busy: boolean;
  update: (template: Template, body: string) => Promise<boolean>;
  contact: (subscription: string, kind: Template['kind']) => Promise<boolean>
}) {
  const [id, setId] = useState('')
  const [kind, setKind] = useState<Template['kind']>('reminder')
  const [copyFeedback, setCopyFeedback] = useState('')
  const [filter, setFilter] = useState('all')
  const sub = data.subscriptions.find(item => item.id === id)
  const period = data.periods.find(item => item.subscription_id === id)
  const customer = data.clients.find(item => item.id === sub?.client_id && !item.deleted_at)
  const service = data.groups.find(item => item.id === sub?.group_id)?.name ?? ''
  const template = templates.find(item => item.kind === kind)
  const body = template && customer && period ? fillTemplate(template.body, {
    customer: customer.full_name, service, expiration: doualaDateTime(period.expires_at).slice(0, 10),
    duration: `${period.duration_quantity} ${unitLabels[period.duration_unit]}`,
  }) : ''
  const url = body && customer ? whatsappUrl(customer.whatsapp_normalized ?? customer.phone_normalized, body) : undefined
  const today = businessDate(data.timeZone, data.quotedAt)
  const soon = addDuration(today, 7, 'day')
  const personal = data.subscriptions.filter(item => !item.archived_at && data.clients.some(c => c.id === item.client_id && !c.deleted_at))
  const latest = new Map<string, Contact>()
  for (const item of [...contacts].sort((a,b) => a.created_at.localeCompare(b.created_at))) latest.set(item.subscription_id, item)
  const toContact = personal.filter(item => {
    const current = data.periods.find(candidate => candidate.subscription_id === item.id)
    return item.administrative_status === 'open' && current && doualaDateTime(current.expires_at).slice(0,10) <= soon
      && (!latest.has(item.id) || (latest.get(item.id)?.created_at ?? '') < current.updated_at)
  })
  const choices = filter === 'due' ? toContact : filter === 'contacted' ? personal.filter(item => latest.has(item.id)) : personal

  return <section id="whatsapp" className="panel business-panel">
    <div className="business-heading"><h2>Messages WhatsApp</h2></div>
    <div className="business-filters">
      <label>Groupe<select value={filter} onChange={event => { setFilter(event.target.value); setId('') }}>
        <option value="all">Tous</option><option value="due">À relancer ({toContact.length})</option><option value="contacted">Déjà contactés ({latest.size})</option>
      </select></label>
      <label>Client et abonnement<select value={id} onChange={event => { setId(event.target.value); setCopyFeedback('') }}>
        <option value="">Choisir une fiche</option>{choices.map(item => <option value={item.id} key={item.id}>{data.clients.find(c => c.id === item.client_id)?.full_name} · {item.reference}</option>)}
      </select></label>
      <label>Modèle<select value={kind} onChange={event => { setKind(event.target.value as Template['kind']); setCopyFeedback('') }}>
        {Object.entries(kinds).map(([value,label]) => <option value={value} key={value}>{label}</option>)}
      </select></label>
    </div>
    {body && <><pre className="business-notes planning-message">{body}</pre><div className="business-actions">
      {url && <a href={url} target="_blank" rel="noreferrer">Ouvrir le brouillon WhatsApp</a>}
      <button type="button" onClick={() => { void (navigator.clipboard?.writeText(body) ?? Promise.reject()).then(() => setCopyFeedback('Message copié.')).catch(() => setCopyFeedback('Copie indisponible. Sélectionnez le texte.')) }}>Copier</button>
      <button type="button" disabled={busy} onClick={() => void contact(id, kind)}>Marquer comme contacté</button>
    </div><p role="status">{copyFeedback}</p></>}
    {sub && <details><summary>Historique des contacts</summary><ul className="business-detail">
      {contacts.filter(item => item.subscription_id === id).sort((a,b) => b.created_at.localeCompare(a.created_at)).map(item =>
        <li key={item.id}>{kinds[item.kind]} · {new Date(item.created_at).toLocaleString('fr-CM', { timeZone: data.timeZone })}</li>)}
    </ul></details>}
    {administrator && <details><summary>Modifier les modèles</summary><div className="business-list">
      {templates.map(item => <form key={item.id + item.updated_at} className="business-form" onSubmit={event => {
        event.preventDefault()
        void update(item, String(new FormData(event.currentTarget).get('body')).trim())
      }}>
        <label>{kinds[item.kind]}<textarea name="body" rows={4} maxLength={3000} defaultValue={item.body} required /></label>
        <div className="business-actions"><button disabled={busy}>Enregistrer le modèle</button></div>
      </form>)}
    </div></details>}
  </section>
}

export function Calendar({ data }: { data: Business }) {
  const today = businessDate(data.timeZone, data.quotedAt)
  const [month, setMonth] = useState(today.slice(0, 7))
  const refs = new Map(data.subscriptions.map(item => [item.id, item.reference]))
  const entries: CalendarEvent[] = []
  const add = (id: string, sub: string, date: string, label: string, type: string, instant?: string) => {
    const reference = refs.get(sub)
    if (reference) entries.push({ id, reference, date, label, type, instant })
  }
  for (const period of data.allPeriods) {
    add(period.id + '-start', period.subscription_id, doualaDateTime(period.activation_at).slice(0,10), 'Activation', 'activation', period.activation_at)
  }
  for (const period of data.periods) add(period.id + '-end', period.subscription_id, doualaDateTime(period.expires_at).slice(0,10), 'Expiration', 'expiration', period.expires_at)
  for (const event of data.reminders) if (!event.cancelled_at) add(event.id, event.subscription_id,
    businessDate(data.timeZone, Date.parse(event.scheduled_at)), 'Rappel', 'reminder', event.scheduled_at)
  for (const event of data.renewals) add(event.id, event.subscription_id, businessDate(data.timeZone, Date.parse(event.renewed_at)),
    'Renouvellement', 'renewal', event.renewed_at)
  const visible = entries.filter(item => item.date.startsWith(month + '-')).sort((a,b) => a.date.localeCompare(b.date))
  const recent = monthDays(month)
  const shift = (direction: number) => {
    const date = new Date(month + '-01T00:00:00Z')
    date.setUTCMonth(date.getUTCMonth() + direction)
    setMonth(date.toISOString().slice(0, 7))
  }
  return <section id="calendrier" className="panel business-panel">
    <div className="business-heading"><h2>Calendrier</h2><div className="business-actions">
      <button type="button" onClick={() => shift(-1)} aria-label="Mois précédent">‹</button>
      <strong>{new Intl.DateTimeFormat('fr-CM', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(month + '-01T12:00Z'))}</strong>
      <button type="button" onClick={() => shift(1)} aria-label="Mois suivant">›</button>
      <button type="button" disabled={!visible.length} onClick={() => downloadText(`ivanovich-${month}.ics`,
        calendarFile(visible, new Date(data.quotedAt).toISOString()), 'text/calendar;charset=utf-8')}>Exporter ICS</button>
    </div></div>
    <div className="calendar-grid">
      {['Lun','Mar','Mer','Jeu','Ven','Sam','Dim'].map(day => <strong key={day}>{day}</strong>)}
      {recent.map((day,index) => {
        const events = visible.filter(item => item.date === day)
        return <div key={day ?? index} className={day === today ? 'calendar-today' : ''}>
          {day && (events.length ? <a href={`#cal-${day}`} aria-label={`${day}, ${events.length} évènement(s)`}>{Number(day.slice(-2))}<small>{events.length}</small></a> : Number(day.slice(-2)))}
        </div>
      })}
    </div>
    <ul className="business-list">
      {!visible.length && <li>Aucune échéance ce mois-ci.</li>}
      {visible.map((item,index) => <li id={index === 0 || visible[index - 1]?.date !== item.date ? `cal-${item.date}` : undefined} key={item.id} className={`calendar-event ${item.type}`}>
        <a href={`#abonnement-${item.reference}`}>{item.date} · {item.label} · {item.reference}</a>
      </li>)}
    </ul>
  </section>
}

export function Statistics({ data, payments, expenses }: { data: Business; payments: Payment[]; expenses: Expense[] }) {
  const [range, setRange] = useState('month')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const today = businessDate(data.timeZone, data.quotedAt)
  const quarter = String(Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, '0')
  const monday = new Date(today + 'T00:00:00Z')
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7))
  const starts: Record<string, string> = { day: today, week: monday.toISOString().slice(0, 10), month: today.slice(0, 7) + '-01', quarter: today.slice(0, 4) + '-' + quarter + '-01', year: today.slice(0, 4) + '-01-01' }
  const start = range === 'custom' ? from : starts[range]
  const end = range === 'custom' ? to : today
  const contains = (date: string) => (!start || date >= start) && (!end || date <= end)
  const local = (value: string) => businessDate(data.timeZone, Date.parse(value))
  const selected = payments.filter(item => Date.parse(item.occurred_at) <= data.quotedAt && contains(local(item.occurred_at)))
  const revenue = selected.reduce((sum,item) => sum + netAmount(item), 0n)
  const charges = expenses.filter(item => Date.parse(item.occurred_at) <= data.quotedAt && contains(local(item.occurred_at))).reduce((sum,item) => sum + BigInt(item.amount_xaf),0n)
  const pending = selected.filter(item => item.status === 'pending').reduce((sum,item) => sum + BigInt(item.amount_xaf), 0n)
  const paidPeriods = new Set(selected.filter(item => netAmount(item) > 0n).map(item => item.period_id))
  const sales = [...paidPeriods].filter(id => !data.renewals.some(item => item.period_id === id)).length
  const renewals = data.renewals.filter(item => Date.parse(item.renewed_at) <= data.quotedAt && contains(local(item.renewed_at))).length
  const serviceTotals = new Map<string,bigint>(), distribution = new Map<string,number>(), months = new Map<string,bigint>(), customerTotals = new Map<string,Set<string>>()
  for (const item of selected) {
    const sub = data.subscriptions.find(entry => entry.id === item.subscription_id)
    const group = data.groups.find(entry => entry.id === sub?.group_id)
    const month = local(item.occurred_at).slice(0, 7)
    const amount = netAmount(item)
    const service = data.services.find(entry => entry.id === group?.service_id)
    if (service && amount) serviceTotals.set(service.name, (serviceTotals.get(service.name) ?? 0n) + amount)
    if (amount) months.set(month, (months.get(month) ?? 0n) + amount)
    if (sub && amount > 0n) {
      const distinct = customerTotals.get(sub.client_id) ?? new Set<string>()
      distinct.add(item.period_id)
      customerTotals.set(sub.client_id, distinct)
    }
  }
  for (const period of data.allPeriods.filter(item => contains(doualaDateTime(item.activation_at).slice(0,10)))) {
    const sub = data.subscriptions.find(item => item.id === period.subscription_id)
    const group = data.groups.find(item => item.id === sub?.group_id)
    const service = data.services.find(item => item.id === group?.service_id)
    if (service) distribution.set(service.name, (distribution.get(service.name) ?? 0) + 1)
  }
  const groups = [...serviceTotals].sort((a,b) => a[1] === b[1] ? 0 : a[1] > b[1] ? -1 : 1)
  const max = Math.max(1, ...[...months.values()].map(value => Number(value)))
  return <section id="statistiques" className="panel business-panel">
    <div className="business-heading"><h2>Statistiques financières</h2></div>
    <div className="business-filters"><label>Période<select value={range} onChange={event => setRange(event.target.value)}>
      <option value="day">Aujourd’hui</option><option value="week">Cette semaine</option><option value="month">Ce mois</option>
      <option value="quarter">Ce trimestre</option><option value="year">Cette année</option><option value="custom">Personnalisée</option>
    </select></label>{range === 'custom' && <>
      <label>Du<input type="date" value={from} max={to || undefined} onChange={event => setFrom(event.target.value)} /></label>
      <label>Au<input type="date" value={to} min={from || undefined} onChange={event => setTo(event.target.value)} /></label>
    </>}</div>
    <dl className="dashboard-list">
      <div><dt>Chiffre d’affaires encaissé</dt><dd>{money(revenue)}</dd></div>
      <div><dt>Dépenses</dt><dd>{money(charges)}</dd></div><div><dt>Bénéfice</dt><dd>{money(revenue - charges)}</dd></div>
      <div><dt>Ventes encaissées</dt><dd>{sales}</dd></div><div><dt>Renouvellements</dt><dd>{renewals}</dd></div>
      <div><dt>Paiements en attente</dt><dd>{money(pending)}</dd></div>
    </dl>
    <div className="detail-grid">
      <section><h3>Évolution mensuelle</h3><ul className="dashboard-list">{[...months].sort().map(([month,amount]) => <li key={month}>
        <span>{month}</span><progress aria-label={`Encaissements ${month}`} value={Math.max(0, Number(amount))} max={max} /><strong>{money(amount)}</strong>
      </li>)}</ul>{!months.size && <p>Aucun mouvement encaissé.</p>}</section>
      <section><h3>Revenus par service</h3><ul className="dashboard-list">{groups.map(([name,amount]) => <li key={name}>{name}<strong>{money(amount)}</strong></li>)}</ul></section>
    </div>
    <section><h3>Services les plus souscrits</h3><ul className="dashboard-list">{[...distribution].sort((a,b) => b[1]-a[1]).map(([name,count]) =>
      <li key={name}>{name}<strong>{count} période(s)</strong></li>)}</ul></section>
    <section><h3>Clients les plus réguliers</h3><ul className="dashboard-list">{[...customerTotals].sort((a,b) => b[1].size-a[1].size).slice(0,10).map(([id, distinct]) =>
      <li key={id}>{data.clients.find(item => item.id === id)?.full_name ?? 'Fiche indisponible'}<strong>{distinct.size} période(s) encaissée(s)</strong></li>)}</ul></section>
  </section>
}
