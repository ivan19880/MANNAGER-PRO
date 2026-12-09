import { useState } from 'react'
import type { FormEvent } from 'react'
import { fillTemplate, whatsappUrl } from './planning'
import type { Template } from './Planning'
import { businessDate, unitLabels } from './data'
import type { Client, Group, Period, Subscription } from './data'
import { doualaInput, doualaTimestamp } from './finance'

export type Rule = { id: string; days_before: number; local_time: string; enabled: boolean; updated_at: string }
export type Reminder = { id: string; subscription_id: string; period_id: string; rule_id: string; expiration_date: string;
  scheduled_at: string; published_at: string | null; cancelled_at: string | null }
export type Notice = { id: string; subscription_id: string; expiration_date: string; deadline_at: string | null; scheduled_at: string | null; created_at: string; days_before: number | null; kind: 'reminder' | 'payment' | 'refund' | 'renewal' }
export type Receipt = { notification_id: string; read_at: string | null; archived_at: string | null }
export type ReminderOverride = { subscription_id: string; period_id: string; rule_id: string; scheduled_at: string }
type RuleValues = Pick<Rule, 'days_before' | 'local_time' | 'enabled'>

function localInstant(value: string, timeZone: string) {
  return new Intl.DateTimeFormat('fr-CM', { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(value))
}

function messageUrl(client: Client | undefined, service: string, expiry: string, expired: boolean, templates: Template[], period?: Period) {
  if (!client || client.deleted_at) return
  const template = templates.find(item => item.kind === (expired ? 'expired' : 'reminder'))
  if (!template) return
  const phone = client.whatsapp_normalized ?? client.phone_normalized
  if (!phone) return
  return whatsappUrl(phone, fillTemplate(template.body, {
    customer: client.full_name, service, expiration: expiry,
    duration: period ? `${period.duration_quantity} ${unitLabels[period.duration_unit]}` : '',
  }))
}

export function Reminders({ notices, receipts, reminders, subscriptions, clients, groups, rules, templates, periods, timeZone, now, busy, mark }: {
  notices: Notice[]; receipts: Receipt[]; reminders: Reminder[]; subscriptions: Subscription[]; clients: Client[];
  groups: Group[]; rules: Rule[]; templates: Template[]; periods: Period[]; timeZone: string; now: number; busy: boolean;
  mark: (id: string | null, archive: boolean) => Promise<boolean>
}) {
  const [view, setView] = useState('all')
  const receiptById = new Map(receipts.map(receipt => [receipt.notification_id, receipt]))
  const subById = new Map(subscriptions.map(subscription => [subscription.id, subscription]))
  const clientById = new Map(clients.map(client => [client.id, client]))
  const groupById = new Map(groups.map(group => [group.id, group.name]))
  const ruleById = new Map(rules.map(rule => [rule.id, rule.days_before]))
  const today = businessDate(timeZone, now)
  const expired = (notice: Notice) => notice.deadline_at ? Date.parse(notice.deadline_at) <= now : notice.expiration_date < today
  const visible = notices.filter(notice => {
    const receipt = receiptById.get(notice.id)
    if (view === 'archive') return !!receipt?.archived_at
    if (receipt?.archived_at) return false
    if (view === 'expired') return notice.kind === 'reminder' && expired(notice)
    if (view === 'payments') return notice.kind === 'payment' || notice.kind === 'refund'
    if (view === 'renewals') return notice.kind === 'renewal'
    return view === 'all' || (view === 'read' ? !!receipt?.read_at : !receipt?.read_at)
  }).sort((a, b) => b.created_at.localeCompare(a.created_at))
  const unread = notices.filter(notice => {
    const receipt = receiptById.get(notice.id)
    return !receipt?.read_at && !receipt?.archived_at
  }).length
  const activeReminders = reminders.filter(item => !item.published_at && !item.cancelled_at)
  const scheduled = activeReminders.sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at)).slice(0, 10)

  return <section id="notifications" className="panel business-panel">
    <div className="business-heading"><h1>Notifications</h1>
      <button type="button" disabled={busy || !unread} onClick={() => void mark(null, false)}>Tout marquer comme lu</button></div>
    <div className="business-filters"><label>Filtrer les notifications<select value={view} onChange={event => setView(event.target.value)}>
      <option value="all">Toutes</option><option value="unread">Non lues</option><option value="read">Lues</option><option value="archive">Archivées</option><option value="expired">Abonnements expirés</option><option value="payments">Paiements</option><option value="renewals">Renouvellements</option>
    </select></label></div>
    <div className="business-list">
      {visible.length === 0 && <p>Aucune notification pour ce filtre.</p>}
      {visible.map(notice => {
        const subscription = subById.get(notice.subscription_id)
        const client = clientById.get(subscription?.client_id ?? '')
        const group = groupById.get(subscription?.group_id ?? '') ?? 'Abonnement'
        const receipt = receiptById.get(notice.id)
        const expiry = notice.deadline_at ? localInstant(notice.deadline_at, 'Africa/Douala') : notice.expiration_date
        const whatsApp = notice.kind === 'reminder' ? messageUrl(client, group, expiry, expired(notice), templates, periods.find(item => item.subscription_id === notice.subscription_id)) : undefined
        const title = notice.kind === 'reminder' ? (notice.days_before === 0 ? 'À expiration' : `Échéance dans ${notice.days_before} jour${notice.days_before === 1 ? '' : 's'}`)
          : { payment: 'Nouveau paiement', refund: 'Remboursement', renewal: 'Renouvellement' }[notice.kind]
        return <details key={notice.id}>
          <summary className="notice-summary">
            <span className="grow"><strong>{title}</strong><small>{client?.full_name} — {group}</small>
              <small>{notice.kind === 'reminder' ? expiry : localInstant(notice.created_at, timeZone)}</small></span>
            <span className="entry-end">
              {notice.kind === 'reminder' && <strong className={notice.days_before === 7 ? 'blue' : 'orange'}>J-{notice.days_before}</strong>}
              <small>{receipt?.read_at ? 'Lue' : 'Non lue'}</small>
            </span>
          </summary>
          <div className="business-detail">
            <p>{client?.full_name ?? subscription?.reference} · Expiration le {expiry}</p>
            {notice.scheduled_at && <p>Prévue le {localInstant(notice.scheduled_at, timeZone)}</p>}
            <div className="business-actions">
              {subscription && <a href={`#abonnement-${subscription.reference}`}>Ouvrir l’abonnement</a>}
              {whatsApp && <a href={whatsApp} target="_blank" rel="noreferrer">Préparer WhatsApp</a>}
              {!receipt?.read_at && <button type="button" disabled={busy} onClick={() => void mark(notice.id, false)}>Marquer comme lue</button>}
              {!receipt?.archived_at && <button type="button" disabled={busy} onClick={() => void mark(notice.id, true)}>Archiver</button>}
            </div>
          </div>
        </details>
      })}
    </div>
    <details className="business-list">
      <summary>Prochains rappels enregistrés ({activeReminders.length})</summary>
      {scheduled.length ? <ul className="business-detail">{scheduled.map(reminder => {
        const sub = subById.get(reminder.subscription_id)
        return <li key={reminder.id}>{sub?.reference} · J-{ruleById.get(reminder.rule_id) ?? '—'} · {localInstant(reminder.scheduled_at, timeZone)}</li>
      })}</ul> : <p>Aucun rappel programmé dans la file.</p>}
    </details>
  </section>
}

export function ReminderSettings({ rules, overrides, periods, subscriptions, timeZone, busy, saveRule, saveOverride, removeOverride, saveTimeZone }: {
  rules: Rule[]; overrides: ReminderOverride[]; periods: Period[]; subscriptions: Subscription[]; timeZone: string; busy: boolean;
  saveRule: (values: RuleValues, existing?: Rule) => Promise<boolean>;
  saveOverride: (values: ReminderOverride, existing: boolean) => Promise<boolean>;
  removeOverride: (values: ReminderOverride) => Promise<boolean>;
  saveTimeZone: (timeZone: string) => Promise<boolean>
}) {
  const [editing, setEditing] = useState<string | null>(null)
  const [periodId, setPeriodId] = useState('')
  const [ruleId, setRuleId] = useState('')
  const editable = rules.find(rule => rule.id === editing)
  const period = periods.find(item => item.id === periodId)
  const exception = overrides.find(item => item.period_id === periodId && item.rule_id === ruleId)

  async function ruleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    if (await saveRule({
      days_before: Number(fields.get('days')), local_time: String(fields.get('time')), enabled: fields.has('enabled'),
    }, editable)) setEditing(null)
  }

  async function exceptionSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!period || !ruleId) return
    const value = new FormData(event.currentTarget).get('schedule')
    if (await saveOverride({ subscription_id: period.subscription_id, period_id: period.id, rule_id: ruleId,
      scheduled_at: doualaTimestamp(String(value)) }, Boolean(exception))) {
      setPeriodId('')
      setRuleId('')
    }
  }

  return <section id="regles-rappels" className="panel business-panel">
    <div className="business-heading"><h1>Rappels automatiques</h1>
      <button type="button" className="primary" onClick={() => setEditing('new')}>Ajouter une règle</button></div>
    <form className="business-form" onSubmit={event => {
      event.preventDefault()
      void saveTimeZone(String(new FormData(event.currentTarget).get('timezone')).trim())
    }}>
      <label>Fuseau des règles automatiques<input name="timezone" required defaultValue={timeZone} placeholder="Africa/Douala" /></label>
      <div className="business-actions"><button disabled={busy}>Enregistrer le fuseau</button></div>
    </form>
    <ul className="business-list">{[...rules].sort((a, b) => b.days_before - a.days_before).map(rule => <li className="business-actions" key={rule.id}>
      <span>J-{rule.days_before} à {rule.local_time.slice(0, 5)} · {rule.enabled ? 'Activée' : 'Désactivée'}</span>
      <button type="button" onClick={() => setEditing(rule.id)}>Modifier</button>
    </li>)}</ul>
    {editing && <form key={editing} className="business-form" onSubmit={ruleSubmit}>
      <p>J-0 suit l’heure d’expiration. Une exception par abonnement peut la remplacer.</p>
      <label>Jours avant expiration<input name="days" type="number" min={0} max={3660} required defaultValue={editable?.days_before ?? 0} /></label>
      <label>Heure locale<input name="time" type="time" required defaultValue={editable?.local_time.slice(0, 5) ?? '09:00'} /></label>
      <label className="business-check"><input name="enabled" type="checkbox" defaultChecked={editable?.enabled ?? true} /> Règle activée</label>
      <div className="business-actions"><button disabled={busy}>Enregistrer la règle</button><button type="button" onClick={() => setEditing(null)}>Fermer</button></div>
    </form>}
    <details><summary>Personnaliser un rappel pour une période</summary>
      <form className="business-form" onSubmit={exceptionSubmit}>
        <label>Abonnement et expiration<select required value={periodId} onChange={event => setPeriodId(event.target.value)}>
          <option value="">Choisir une période</option>
          {periods.map(item => <option key={item.id} value={item.id}>{subscriptions.find(sub => sub.id === item.subscription_id)?.reference} · {item.expiration_date}</option>)}
        </select></label>
        <label>Règle concernée<select required value={ruleId} onChange={event => setRuleId(event.target.value)}>
          <option value="">Choisir une règle</option>
          {rules.map(rule => <option key={rule.id} value={rule.id}>J-{rule.days_before} à {rule.local_time.slice(0, 5)}</option>)}
        </select></label>
        <label>Date et heure de remplacement (Douala)<input key={`${periodId}-${ruleId}`} name="schedule" type="datetime-local" required
          defaultValue={exception ? doualaInput(exception.scheduled_at) : undefined} /></label>
        <div className="business-actions"><button disabled={busy}>Enregistrer l’exception</button>
          {exception && <button type="button" disabled={busy} onClick={() => { void removeOverride(exception).then(done => {
            if (done) { setPeriodId(''); setRuleId('') }
          }) }}>Rétablir la règle automatique</button>}</div>
      </form>
    </details>
  </section>
}
