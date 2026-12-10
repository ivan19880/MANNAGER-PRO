import { sortClients } from './client-order'
import { doualaDateTime } from '../domain/exact-times'
import { useRef, useState } from 'react'
import { Bell, CalendarX, CheckCircle, RefreshCw, MessageCircle, Copy, X } from 'lucide-react'
import { RecordLink, Tile } from '../Interface'
import { ReferenceIcon } from '../ReferenceIcon'
import { businessDate, money } from './data'
import type { Client, Group, Period, Service, Subscription } from './data'
import type { Expense, Payment, Renewal } from './finance'
import { netAmount } from './finance'
import type { Reminder } from './Reminders'
import { addDuration } from '../domain/subscription-dates'
import { calendarFile, downloadText, monthDays, whatsappUrl } from './planning'
import { defaultMessageKind, defaultTemplates, messageKinds, renderMessage, templateValues, unknownVariables, variableNames } from './whatsapp'
import type { MessageKind, WhatsAppScope } from './whatsapp'
import type { CalendarEvent } from './planning'

export type Template = { id: string; kind: MessageKind; body: string; updated_at: string }
export type Contact = { id: string; subscription_id: string; kind: Template['kind']; created_at: string }
const kinds = messageKinds

type Business = {
  clients: Client[]; groups: Group[]; services: Service[]; subscriptions: Subscription[]; periods: Period[];
  allPeriods: Period[]; reminders: Reminder[]; renewals: Renewal[]; timeZone: string; quotedAt: number
}

type MessageData = Business & { company: string; signature: string }
type UpdateTemplate = (kind: MessageKind, body: string, template?: Template) => Promise<boolean>
const icons = { reminder: Bell, expired: CalendarX, activation: CheckCircle, renewal: RefreshCw, custom: MessageCircle }
const colors = { reminder: 'orange', expired: 'red', activation: 'green', renewal: 'blue', custom: '' }

function valuesFor(data: MessageData, customer?: Client, subscription?: Subscription, kind?: MessageKind, signature = data.signature) {
  const group = data.groups.find(item => item.id === subscription?.group_id)
  const latest = data.periods.find(item => item.subscription_id === subscription?.id)
  const active = data.allPeriods.find(item => item.subscription_id === subscription?.id && Date.parse(item.activation_at) <= data.quotedAt && Date.parse(item.expires_at) > data.quotedAt)
  const period = kind === 'renewal' || kind === 'activation' ? latest : active ?? latest
  return templateValues({ customer, subscription, group, period, service: data.services.find(item => item.id === group?.service_id), company: data.company, signature, timeZone: data.timeZone, now: data.quotedAt })
}
function TemplateEditor({ kind, template, data, customer, subscription, signature, busy, update }: {
  kind: MessageKind; template?: Template; data: MessageData; customer?: Client; subscription?: Subscription;
  signature: string; busy: boolean; update: UpdateTemplate
}) {
  const [body, setBody] = useState(template?.body ?? defaultTemplates[kind])
  const [confirm, setConfirm] = useState(false)
  const editor = useRef<HTMLTextAreaElement>(null)
  const preview = renderMessage(body, valuesFor(data, customer, subscription, kind, signature))
  const invalid = unknownVariables(body)
  function insert(variable: string) {
    const field = editor.current
    const start = field?.selectionStart ?? body.length, end = field?.selectionEnd ?? body.length
    const token = '[' + variable + ']'
    if (body.length - (end-start) + token.length > 3000) return
    setBody(body.slice(0,start) + token + body.slice(end))
    requestAnimationFrame(() => { field?.focus(); field?.setSelectionRange(start+token.length,start+token.length) })
  }
  return <form className="business-form whatsapp-editor" onSubmit={event => {
    event.preventDefault(); if (body.trim() && !invalid.length) void update(kind,body.trim(),template)
  }}>
    <h2>{kinds[kind]}</h2>
    <label>Modèle du message<textarea ref={editor} rows={5} maxLength={3000} value={body} onChange={event => setBody(event.target.value)} required /></label>
    <details><summary>Insérer une variable</summary><div className="whatsapp-variables">{variableNames.map(name => <button key={name} type="button" onClick={() => insert(name)}>{name}</button>)}</div></details>
    {invalid.length > 0 && <p className="orange" role="alert">Variables inconnues : {invalid.join(', ')}</p>}
    <details><summary>Prévisualiser le résultat</summary><pre className="business-notes planning-message">{preview.text || 'Choisissez les informations de prévisualisation.'}</pre>
      {preview.missing.length > 0 && <p className="orange">Informations manquantes : {preview.missing.join(', ')}</p>}</details>
    <div className="business-actions"><button className="primary" disabled={busy || !body.trim() || !!invalid.length}>Enregistrer le modèle</button>
      <button type="button" disabled={busy} onClick={() => setConfirm(true)}>Restaurer le modèle par défaut</button></div>
    {confirm && <div className="card stack"><p>Remplacer le modèle enregistré par sa version par défaut ?</p><div className="business-actions">
      <button type="button" disabled={busy} onClick={async () => { if (await update(kind,defaultTemplates[kind],template)) { setBody(defaultTemplates[kind]); setConfirm(false) } }}>Confirmer</button>
      <button type="button" onClick={() => setConfirm(false)}>Annuler</button></div></div>}
  </form>
}
function TemplateSettings({ data, templates, busy, update, saveSignature }: {
  data: MessageData; templates: Template[]; busy: boolean; update: UpdateTemplate; saveSignature: (value: string | null) => Promise<boolean>
}) {
  const [signature, setSignature] = useState(data.signature)
  const [clientId,setClientId] = useState('')
  const [subId,setSubId] = useState('')
  const clients = data.clients.filter(item => !item.deleted_at && !item.erased_at)
  const customer = clients.find(item => item.id === clientId)
  const subscriptions = data.subscriptions.filter(item => item.client_id === customer?.id)
  const subscription = subscriptions.find(item => item.id === subId)
  return <section id="whatsapp" className="panel business-panel"><h1>Modèles de messages WhatsApp</h1>
    <form className="business-form" onSubmit={event => { event.preventDefault(); void saveSignature(signature.trim()) }}>
      <label>Signature de l’entreprise<textarea rows={2} maxLength={300} value={signature} onChange={event => setSignature(event.target.value)} /></label>
      <small>La variable Signature utilise cette valeur dans les modèles.</small>
      <div className="business-actions"><button className="primary" disabled={busy}>Enregistrer la signature</button>
      <button type="button" disabled={busy} onClick={async () => { if (await saveSignature(null)) setSignature(data.company) }}>Signature par défaut</button></div>
    </form>
    <div className="business-form"><h2>Informations de prévisualisation</h2><small>Choisissez un client réel, sans envoyer de message.</small>
      <label>Client<select value={clientId} onChange={event => { setClientId(event.target.value); setSubId('') }}><option value="">Choisir un client</option>{sortClients(clients).map(item => <option key={item.id} value={item.id}>{item.reference} · {item.full_name}</option>)}</select></label>
      <label>Abonnement<select value={subId} disabled={!customer} onChange={event => setSubId(event.target.value)}><option value="">Choisir un abonnement</option>{subscriptions.map(item => <option key={item.id} value={item.id}>{data.groups.find(g => g.id === item.group_id)?.name ?? item.reference} · {item.reference}</option>)}</select></label></div>
    {Object.keys(messageKinds).map(value => { const kind = value as MessageKind, template = templates.find(item => item.kind === kind)
      return <TemplateEditor key={kind + (template?.updated_at ?? '')} {...{kind,template,data,customer,subscription,signature,busy,update}} /> })}
  </section>
}
export function Messages({ data, templates, contacts, administrator, busy, update, contact, templatesOnly, scope, saveSignature }: {
  data: MessageData; templates: Template[]; contacts: Contact[]; administrator: boolean; busy: boolean; templatesOnly: boolean; scope?: WhatsAppScope;
  update: UpdateTemplate; saveSignature: (value: string | null) => Promise<boolean>; contact: (subscription: string, kind: MessageKind) => Promise<boolean>
}) {
  if (templatesOnly) return administrator ? <TemplateSettings {...{data,templates,busy,update,saveSignature}} /> : null
  return <ContactComposer {...{data,templates,contacts,busy,contact,scope}} />
}
function ContactComposer({ data, templates, contacts, busy, contact, scope }: {
  data: MessageData; templates: Template[]; contacts: Contact[]; busy: boolean; scope?: WhatsAppScope;
  contact: (subscription: string, kind: MessageKind) => Promise<boolean>
}) {
  const scopedSub = data.subscriptions.find(item => item.reference === scope?.subscriptionReference)
  const live = data.clients.filter(item => !item.deleted_at && !item.erased_at)
  const scopedClient = live.find(item => scope?.clientReference ? item.reference === scope.clientReference : item.id === scopedSub?.client_id)
  const scopedChoices = data.subscriptions.filter(item => item.client_id === scopedClient?.id)
  const initialSub = scopedSub ?? (scopedChoices.length === 1 ? scopedChoices[0] : undefined)
  const [clientId,setClientId] = useState(scopedClient?.id ?? '')
  const [id,setId] = useState(scopedClient ? initialSub?.id ?? '' : '')
  const [kind,setKind] = useState<MessageKind>(() => scope?.kind ?? defaultMessageKind(data.periods.find(item => item.subscription_id === initialSub?.id)?.expires_at,data.quotedAt))
  const [edited,setEdited] = useState<string | null>(null)
  const [copyFeedback,setCopyFeedback] = useState('')
  const [filter,setFilter] = useState('all')
  const today = businessDate(data.timeZone,data.quotedAt), soon = addDuration(today,7,'day')
  const personal = data.subscriptions.filter(item => !item.archived_at && live.some(c => c.id === item.client_id))
  const latest = new Map<string,Contact>()
  for (const item of [...contacts].sort((a,b) => a.created_at.localeCompare(b.created_at))) latest.set(item.subscription_id,item)
  const toContact = personal.filter(item => {
    const current = data.periods.find(candidate => candidate.subscription_id === item.id)
    return item.administrative_status === 'open' && current && businessDate(data.timeZone,Date.parse(current.expires_at)) <= soon && (!latest.has(item.id) || (latest.get(item.id)?.created_at ?? '') < current.updated_at)
  })
  const choices = scope ? scopedChoices : filter === 'due' ? toContact : filter === 'contacted' ? personal.filter(item => latest.has(item.id)) : personal
  const customerChoices = scope ? (scopedClient ? [scopedClient] : []) : live.filter(item => filter === 'all' || choices.some(sub => sub.client_id === item.id))
  const customer = customerChoices.find(item => item.id === clientId)
  const subscriptions = choices.filter(item => item.client_id === customer?.id)
  const sub = subscriptions.find(item => item.id === id)
  const period = data.periods.find(item => item.subscription_id === sub?.id)
  const ready = Boolean(customer && (kind === 'custom' || (sub && period)))
  const result = renderMessage(templates.find(item => item.kind === kind)?.body ?? defaultTemplates[kind],valuesFor(data,customer,sub,kind))
  const body = ready ? edited ?? result.text : ''
  const unresolved = /\[[^[\]\n]+\]/.test(body)
  const complete = !result.missing.length || (edited !== null && edited.trim() !== result.text)
  const phone = customer?.whatsapp_normalized ?? customer?.phone_normalized
  const url = ready && body.trim() && !unresolved && complete && phone ? whatsappUrl(phone,body) : undefined
  const close = scope?.clientReference ? '#client-'+scope.clientReference : scope?.subscriptionReference ? '#abonnement-'+scope.subscriptionReference : '#compte'
  function resetDraft() { setEdited(null); setCopyFeedback('') }
  function selectSubscription(value: string) { setId(value); resetDraft() }
  return <section id="whatsapp" className="panel business-panel whatsapp-composer">
    <div className="business-heading"><h1>{scope ? 'Contacter le client' : 'Messages WhatsApp'}</h1><a className="icon-button" href={close} aria-label="Fermer"><X size={20} /></a></div>
    {scope && !scopedClient && <p className="card muted" role="alert">Fiche client indisponible.</p>}
    <div className="business-form whatsapp-form">
      {!scope && <><label>Groupe<select value={filter} onChange={event => { setFilter(event.target.value); setClientId(''); selectSubscription('') }}><option value="all">Tous</option><option value="due">À relancer ({toContact.length})</option><option value="contacted">Déjà contactés ({latest.size})</option></select></label>
      <label>Destinataire<select value={customer?.id ?? ''} onChange={event => {
        const next = event.target.value; setClientId(next); const matching = choices.filter(item => item.client_id === next)
        selectSubscription(matching.length === 1 ? matching[0]?.id ?? '' : '')
      }}><option value="">Choisir un client</option>{customerChoices.map(item => <option value={item.id} key={item.id}>{item.full_name} · {item.reference}</option>)}</select></label></>}
      {scope && customer && <p className="muted">Destinataire : {customer.full_name}</p>}
      {customer && <small>WhatsApp : {phone ?? 'Non renseigné'}</small>}
      <label>Abonnement concerné<select value={sub?.id ?? ''} disabled={!customer} onChange={event => selectSubscription(event.target.value)}><option value="">Choisir un abonnement</option>
      {subscriptions.map(item => <option key={item.id} value={item.id}>{data.groups.find(g => g.id === item.group_id)?.name ?? item.reference} · {item.reference}{item.archived_at ? ' · Archivé' : ''}</option>)}</select></label>
      <fieldset className="whatsapp-reasons"><legend>Motif du contact</legend>{Object.entries(messageKinds).map(([key,label]) => {
        const value = key as MessageKind, Icon = icons[value]
        return <label key={key}><input type="radio" name="whatsapp-reason" checked={kind === value} onChange={() => { setKind(value); resetDraft() }} /><Icon className={colors[value]} size={20} aria-hidden="true" /><span>{label}</span></label>
      })}</fieldset>
      {customer && kind !== 'custom' && !ready && <p className="orange" role="status">{!sub ? 'Choisissez l’abonnement concerné.' : 'La période de validité est indisponible.'}</p>}
      {ready && <><label>Aperçu du message<textarea className="whatsapp-preview" rows={6} value={body} onChange={event => { setEdited(event.target.value); setCopyFeedback('') }} /></label>
      {result.missing.length > 0 && <p className="orange" role="alert">Informations manquantes : {result.missing.join(', ')}. Complétez le message ou renseignez la fiche avant l’envoi.</p>}
      {unresolved && <p className="orange" role="alert">Remplacez les variables restantes avant l’envoi.</p>}
      {url ? <a className="whatsapp-send" href={url} target="_blank" rel="noreferrer"><MessageCircle size={21} /> Ouvrir WhatsApp</a> : <button className="whatsapp-send" type="button" disabled><MessageCircle size={21} /> Ouvrir WhatsApp</button>}
      {(!phone || !whatsappUrl(phone,'')) && <p className="orange">Numéro WhatsApp invalide ou manquant.</p>}
      <button className="whatsapp-copy" type="button" disabled={!body.trim() || unresolved || !complete} onClick={() => {
        void (navigator.clipboard?.writeText(body) ?? Promise.reject()).then(() => setCopyFeedback('Message copié.')).catch(() => setCopyFeedback('Copie indisponible. Sélectionnez le texte.'))
      }}><Copy size={18} /> Copier le message</button>
      <div className="business-actions"><button type="button" onClick={resetDraft}>Réinitialiser</button>
      {sub && <button type="button" disabled={busy || !url} onClick={() => void contact(sub.id,kind)}>Marquer comme contacté après envoi</button>}</div>
      {copyFeedback && <p role="status">{copyFeedback}</p>}</>}
    </div>
    {sub && <details><summary>Historique des contacts</summary><ul className="business-detail">{contacts.filter(item => item.subscription_id === sub.id).sort((a,b) => b.created_at.localeCompare(a.created_at)).map(item => <li key={item.id}>{kinds[item.kind]} · {new Date(item.created_at).toLocaleString('fr-CM',{timeZone:data.timeZone})}</li>)}</ul></details>}
  </section>
}

export function Calendar({ data, selected }: { data: Business; selected?: string }) {
  const today = businessDate(data.timeZone, data.quotedAt)
  const initial = selected && Number.isFinite(Date.parse(selected + 'T12:00Z')) ? selected : today
  const [month, setMonth] = useState(initial.slice(0, 7))
  const [day, setDay] = useState(initial)
  const [list, setList] = useState(false)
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
  const visible = entries.filter(item => item.date.startsWith(month + '-')).sort((a,b) =>
    a.date.localeCompare(b.date) || (a.instant ?? '').localeCompare(b.instant ?? ''))
  const monthDates = monthDays(month)
  const dates = [...monthDates, ...Array<null>((7 - monthDates.length % 7) % 7).fill(null)]
  const first = new Date(month + '-01T12:00Z')
  const firstOffset = dates.findIndex(Boolean)
  const lastOffset = dates.findLastIndex(Boolean)
  const format = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const label = format.format(first)
  const shift = (direction: number) => {
    const target = new Date(first)
    target.setUTCMonth(target.getUTCMonth() + direction)
    setMonth(target.toISOString().slice(0, 7))
    setDay(target.toISOString().slice(0, 10))
  }
  const dayEvents = list ? visible : visible.filter(item => item.date === day)
  return <section id="calendrier" className="calendar-page">
    <h1>Calendrier</h1>
    <div className="action-row"><span className="grow muted">Échéances des abonnements</span>
      <div className="view-switch">
        <button type="button" aria-pressed={!list} aria-label="Vue calendrier" onClick={() => setList(false)}><ReferenceIcon name="dashboard" /></button>
        <button type="button" aria-pressed={list} aria-label="Vue liste" onClick={() => setList(true)}><ReferenceIcon name="list" /></button>
      </div>
    </div>
    <div className="action-row menu-group">
      <button className="icon-button" type="button" onClick={() => shift(-1)} aria-label="Mois précédent"><ReferenceIcon name="left" /></button>
      <strong className="month-label grow" aria-live="polite">{label}</strong>
      <button className="icon-button" type="button" onClick={() => shift(1)} aria-label="Mois suivant"><ReferenceIcon name="chevron" /></button>
    </div>
    {!list && <div className="calendar-grid">
      {['Lun','Mar','Mer','Jeu','Ven','Sam','Dim'].map(weekday => <span className="weekday" key={weekday}>{weekday}</span>)}
      {dates.map((date,index) => {
        if (!date) {
          const adjacent = new Date(first)
          adjacent.setUTCDate(index < firstOffset ? index - firstOffset + 1 : Number(dates[lastOffset]!.slice(-2)) + index - lastOffset)
          return <span className="calendar-day outside" aria-hidden="true" key={index}>{adjacent.getUTCDate()}</span>
        }
        const events = visible.filter(item => item.date === date)
        return <button type="button" key={date} className={`calendar-day${date === today ? ' calendar-today' : ''}`}
          aria-pressed={date === day} aria-label={`${date}, ${events.length} événement(s)`} onClick={() => setDay(date)}>
          {Number(date.slice(-2))}
          <span className="markers" aria-hidden="true">{events.slice(0, 3).map(event => <i className={event.type} key={event.id} />)}</span>
        </button>
      })}
    </div>}
    <h2>{list ? 'Échéances du mois' : `${Number(day.slice(-2))} ${label}`}</h2>
    <div className="stack">
      {!dayEvents.length && <p className="card muted">{list ? 'Aucune échéance ce mois-ci.' : 'Aucune échéance pour ce jour.'}</p>}
      {dayEvents.map(item => {
        const sub = data.subscriptions.find(entry => entry.reference === item.reference)
        const client = data.clients.find(entry => entry.id === sub?.client_id)
        const group = data.groups.find(entry => entry.id === sub?.group_id)
        return <RecordLink key={item.id} to={`abonnement-${item.reference}`}
          name={[client?.full_name, group?.name].filter(Boolean).join(' — ') || item.reference}
          subtitle={`${item.label}${item.instant ? ' · ' + doualaDateTime(item.instant).slice(11) : ''}`}
          meta={new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(item.date + 'T12:00Z'))}
          tone={item.type === 'expiration' ? 'orange' : 'blue'} />
      })}
    </div>
    <div className="action-row menu-group">
      <button className="outline grow" type="button" onClick={() => { setMonth(today.slice(0,7)); setDay(today); setList(false) }}>Aujourd’hui</button>
      <button className="outline grow" type="button" disabled={!visible.length} onClick={() => downloadText(`ivanovich-${month}.ics`,
        calendarFile(visible, new Date(data.quotedAt).toISOString()), 'text/calendar;charset=utf-8')}><ReferenceIcon name="download" /> Export ICS</button>
    </div>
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
    <h1>Statistiques</h1>
    <div className="tile-grid">
      <Tile to="paiements" icon="wallet" label="Encaissements" value={money(revenue)} />
      <Tile to="depenses" icon="receipt" label="Dépenses" value={money(charges)} />
      <Tile icon="trend" label="Bénéfices" value={money(revenue - charges)} tone="green" />
      <Tile to="clients" icon="users" label="Clients" value={data.clients.filter(item => !item.deleted_at).length} />
    </div>
    <div className="business-filters"><label>Période<select value={range} onChange={event => setRange(event.target.value)}>
      <option value="day">Aujourd’hui</option><option value="week">Cette semaine</option><option value="month">Ce mois</option>
      <option value="quarter">Ce trimestre</option><option value="year">Cette année</option><option value="custom">Personnalisée</option>
    </select></label>{range === 'custom' && <>
      <label>Du<input type="date" value={from} max={to || undefined} onChange={event => setFrom(event.target.value)} /></label>
      <label>Au<input type="date" value={to} min={from || undefined} onChange={event => setTo(event.target.value)} /></label>
    </>}</div>
    <dl className="dashboard-list">
      <div><dt>Ventes encaissées</dt><dd>{sales}</dd></div><div><dt>Renouvellements</dt><dd>{renewals}</dd></div>
      <div><dt>Paiements en attente</dt><dd>{money(pending)}</dd></div>
    </dl>
    <div className="detail-grid">
      <section><h2>Évolution des encaissements</h2>
        <div className="card">{!months.size ? <p className="muted">Aucun mouvement encaissé.</p> :
          <div className="chart-scroll"><ul className="chart-bars">{[...months].sort().map(([month, amount]) => <li key={month}>
            <meter aria-label={`Encaissements ${month} · ${money(amount)}`} min={0} max={max} value={Math.max(0, Number(amount))} />
            <small title={money(amount)}>{new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' }).format(new Date(month + '-01T12:00Z'))}</small>
          </li>)}</ul></div>}</div>
      </section>
      <section><h3>Revenus par service</h3><ul className="dashboard-list">{groups.map(([name,amount]) => <li key={name}>{name}<strong>{money(amount)}</strong></li>)}</ul></section>
    </div>
    <section><h3>Services les plus souscrits</h3><ul className="dashboard-list">{[...distribution].sort((a,b) => b[1]-a[1]).map(([name,count]) =>
      <li key={name}>{name}<strong>{count} période(s)</strong></li>)}</ul></section>
    <section><h3>Clients les plus réguliers</h3><ul className="dashboard-list">{[...customerTotals].sort((a,b) => b[1].size-a[1].size).slice(0,10).map(([id, distinct]) =>
      <li key={id}>{data.clients.find(item => item.id === id)?.full_name ?? 'Fiche indisponible'}<strong>{distinct.size} période(s) encaissée(s)</strong></li>)}</ul></section>
  </section>
}
