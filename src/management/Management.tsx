import { useEffect, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { doualaDateTime } from '../domain/exact-times'
import { Administration } from './Administration'
import { Catalog } from './Catalog'
import { Clients } from './Clients'
import type { SaveClient } from './Clients'
import { Subscriptions } from './Subscriptions'
import { Expenses, Finance } from './Finance'
import { Renewals } from './Renewals'
import { Calendar, Messages, Statistics } from './Planning'
import type { Contact, Template } from './Planning'
import { PushSettings } from '../push/PushSettings'
import { Reminders, ReminderSettings } from './Reminders'
import type { Notice, Receipt, Reminder, ReminderOverride, Rule } from './Reminders'
import { overview } from './overview'
import type { Overview } from './overview'
import type { Expense, FinancialOperation, Payment, Renewal } from './finance'
import { message, rows, saveRow } from './data'
import type { Client, Group, Period, Plan, Promotion, ReferencePrice, Service, Subscription } from './data'

async function load(db: SupabaseClient, org: string, administrator: boolean) {
  const [clients, services, groups, plans, promotions, prices, subscriptions, periods, allPeriods, payments, renewals, expenses, notices, receipts, reminders, rules, overrides, templates, contacts, settings] = await Promise.all([
    rows<Client>(db, 'clients', org), rows<Service>(db, 'services', org), rows<Group>(db, 'service_groups', org),
    rows<Plan>(db, 'service_plans', org), rows<Promotion>(db, 'promotions', org),
    rows<ReferencePrice>(db, 'service_reference_prices', org, 'service_id'),
    rows<Subscription>(db, 'subscriptions', org), rows<Period>(db, 'current_subscription_periods', org),
    rows<Period>(db, 'subscription_periods', org), rows<Payment>(db, 'payments', org),
    rows<Renewal>(db, 'renewals', org), administrator ? rows<Expense>(db, 'expenses', org) : Promise.resolve([]),
    rows<Notice>(db, 'notifications', org), rows<Receipt>(db, 'notification_receipts', org, 'notification_id'),
    rows<Reminder>(db, 'reminders', org), rows<Rule>(db, 'reminder_rules', org),
    administrator ? rows<ReminderOverride>(db, 'reminder_overrides', org, 'period_id') : Promise.resolve([]),
    rows<Template>(db, 'message_templates', org), rows<Contact>(db, 'contact_logs', org),
    db.from('settings').select('time_zone').eq('organization_id', org).single(),
  ])
  if (settings.error) throw settings.error
  return { clients, services, groups, plans, promotions, prices, subscriptions, periods, allPeriods, payments, renewals, expenses, notices, receipts, reminders, rules, overrides, templates, contacts, timeZone: settings.data.time_zone as string, quotedAt: Date.now() }
}

export function Management({ db, org, administrator, online, report }: {
  db: SupabaseClient; org: string; administrator: boolean; online: boolean; report: (value: Overview | undefined) => void
}) {
  const [data, setData] = useState<Awaited<ReturnType<typeof load>>>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const [renewing, setRenewing] = useState<string | null>(null)
  const [clock, setClock] = useState(() => Date.now())
  useEffect(() => {
    const tick = () => setClock(Date.now())
    const id = window.setInterval(tick, 30_000)
    window.addEventListener('focus', tick)
    return () => { window.clearInterval(id); window.removeEventListener('focus', tick) }
  }, [])
  useEffect(() => {
    if (data && online && clock > data.quotedAt) report(overview({ ...data, quotedAt: clock }, administrator))
  }, [data, online, clock, report, administrator])
  const locked = useRef(false)
  const openedHash = useRef('')

  useEffect(() => {
    if (!online) return
    let active = true
    void load(db, org, administrator).then(result => {
      if (active) {
        setData(result)
        report(overview(result, administrator))
        setError('')
      }
    }).catch(problem => {
      if (active) {
        setData(undefined)
        report(undefined)
        setError(message(problem))
      }
    })
    return () => { active = false }
  }, [db, org, online, reload, administrator, report])

  useEffect(() => {
    if (!data || !online) return
    const openSubscription = () => {
      const hash = window.location.hash
      if (!/^#abonnement-SUB-[0-9]{6,}$/.test(hash)) {
        openedHash.current = ''
        return
      }
      if (openedHash.current === hash) return
      const detail = document.getElementById(hash.slice(1))
      if (detail instanceof HTMLDetailsElement) {
        detail.open = true
        detail.scrollIntoView({ block: 'start', inline: 'nearest' })
        openedHash.current = hash
      }
    }
    openSubscription()
    window.addEventListener('hashchange', openSubscription)
    return () => window.removeEventListener('hashchange', openSubscription)
  }, [data, online])

  async function mutate(work: () => Promise<unknown>) {
    if (locked.current || !navigator.onLine) return false
    locked.current = true
    setBusy(true)
    setNotice('')
    let persisted = false
    try {
      await work()
      persisted = true
      const refreshed = await load(db, org, administrator)
      setData(refreshed)
      report(overview(refreshed, administrator))
      setNotice('Modification enregistrée.')
      return true
    } catch (problem) {
      setNotice(persisted ? 'Modification enregistrée. Actualisez les listes pour les remettre à jour.' : message(problem))
      if (persisted) setReload(value => value + 1)
      return persisted
    } finally {
      setBusy(false)
      locked.current = false
    }
  }

  if (!online || !data) return <section className="panel business-panel" id="clients">
    <h2>Données métier</h2>
    <p role="status">{!online ? 'Données métier indisponibles hors ligne.' : error || 'Chargement des données métier…'}</p>
    {online && error && <button type="button" onClick={() => setReload(value => value + 1)}>Réessayer</button>}
  </section>

  const saveClient: SaveClient = (values, existing) => mutate(() => saveRow(db, org, 'clients', values, existing))
  const financialWrite = (operation: string, request_id: string, details: Record<string, unknown>) => mutate(async () => {
    const { error: problem } = await db.rpc(operation, { target_org: org, request_id, details })
    if (problem) throw problem
  })
  const correction: FinancialOperation | undefined = administrator
    ? (request, details) => financialWrite('correct_financial_date', request, details)
    : undefined
  const today = doualaDateTime(Math.max(clock, data.quotedAt)).slice(0, 10)
  const stamp = new Date(data.quotedAt).toISOString()

  return <div className="business-area" id="donnees-metier">
    <div className="business-toolbar">
      <p role="status">{notice}</p>
      <button type="button" disabled={busy} onClick={() => { setNotice('Actualisation demandée.'); setReload(value => value + 1) }}>Actualiser</button>
    </div>
    <Clients {...data} administrator={administrator} busy={busy} save={saveClient} trash={customer => mutate(async () => {
      const { error: problem } = await db.rpc('set_client_trash', {
        target_org: org, customer: customer.id, move_to_trash: !customer.deleted_at, expected_updated_at: customer.updated_at,
      })
      if (problem) throw problem
    })} archive={customer => mutate(() =>
      saveRow(db, org, 'clients', { archived_at: customer.archived_at ? null : new Date().toISOString() }, customer))} />
    <Subscriptions {...data} now={Math.max(clock, data.quotedAt)} onRenew={setRenewing} today={today} busy={busy} saveClient={saveClient} save={values => mutate(async () => {
      const { error: problem } = await db.rpc('save_subscription_at', { target_org: org, ...values })
      if (problem) throw problem
    })} />
    <div className="business-actions"><a href="#paiements">Paiements</a><a href="#renouvellements">Renouvellements</a>
      {administrator && <a href="#depenses">Dépenses</a>}</div>
    <Finance data={{ ...data, periods: data.allPeriods }} payments={data.payments} stamp={stamp} busy={busy} write={(request, details) => financialWrite('record_payment', request, details)} correction={correction} />
    <Renewals {...data} administrator={administrator} current={data.periods} periods={data.allPeriods}
      selected={renewing} onSelect={setRenewing} today={today} stamp={stamp} busy={busy} write={(request, details) => financialWrite('renew_subscription', request, details)} correction={correction} />
    {administrator && <Expenses {...data} periods={data.allPeriods} stamp={stamp} busy={busy} write={(request, details) => financialWrite('record_expense', request, details)} />}
    <PushSettings db={db} org={org} />
    <Reminders {...data} now={data.quotedAt} busy={busy} mark={(id, archive) => mutate(async () => {
      const { error: problem } = await db.rpc('update_notification_receipts', { target_org: org, target_notification: id, archive })
      if (problem) throw problem
    })} />
    {administrator && <ReminderSettings {...data} busy={busy}
      saveRule={(values, existing) => mutate(() => saveRow(db, org, 'reminder_rules', values, existing))}
      saveOverride={(values, existing) => mutate(async () => {
        const result = existing
          ? await db.from('reminder_overrides').update({ scheduled_at: values.scheduled_at }).eq('organization_id', org)
              .eq('period_id', values.period_id).eq('rule_id', values.rule_id)
          : await db.from('reminder_overrides').insert({ ...values, organization_id: org })
        if (result.error) throw result.error
      })}
      removeOverride={values => mutate(async () => {
        const { error: problem } = await db.from('reminder_overrides').delete().eq('organization_id', org)
          .eq('period_id', values.period_id).eq('rule_id', values.rule_id)
        if (problem) throw problem
      })}
      saveTimeZone={timeZone => mutate(async () => {
        const { error: problem } = await db.from('settings').update({ time_zone: timeZone }).eq('organization_id', org)
        if (problem) throw problem
      })} />}
    <div className="business-actions"><a href="#whatsapp">WhatsApp</a><a href="#calendrier">Calendrier</a>
      {administrator && <a href="#statistiques">Statistiques</a>}</div>
    <Messages data={data} templates={data.templates} contacts={data.contacts} administrator={administrator} busy={busy}
      update={(template, body) => mutate(() => saveRow(db, org, 'message_templates', { body }, template))}
      contact={(subscription, kind) => mutate(() => saveRow(db, org, 'contact_logs', { subscription_id: subscription, kind }))} />
    <Calendar data={data} />
    {administrator && <Statistics data={data} payments={data.payments} expenses={data.expenses} />}
    {administrator && <Administration db={db} org={org} {...data} refreshed={() => setReload(value => value + 1)} />}
    <Catalog {...data} administrator={administrator} busy={busy}
      save={(table, values, entry) => mutate(() => saveRow(db, org, table, values, entry))} />
  </div>
}
