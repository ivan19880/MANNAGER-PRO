import { contactManager } from './ContactPicker'
import { matchesClient, sortClients } from './client-order'
import type { DeleteRecord } from './DeleteControl'
import { useCallback, useEffect, useRef, useState } from 'react'
import { usePageRefresh } from '../use-page-refresh'
import { CheckCircle2, AlertCircle, X } from 'lucide-react'
import { noticeDuration } from './operation-notice'
import type { OperationNotice } from './operation-notice'
import type { SupabaseClient } from '@supabase/supabase-js'
import { MenuRow } from '../Interface'
import { ReferenceIcon } from '../ReferenceIcon'
import { addDuration } from '../domain/subscription-dates'
import { netAmount } from './finance'
import { doualaDateTime } from '../domain/exact-times'
import { Administration } from './Administration'
import { IndependentAdmins } from './IndependentAdmins'
import { Catalog } from './Catalog'
import { Clients } from './Clients'
import { ClientCard, ClientTrash } from './ClientCards'
import type { ClientAction } from './ClientCards'
import type { SaveClient } from './Clients'
import { Subscriptions } from './Subscriptions'
import { Expenses, Finance } from './Finance'
import { Renewals } from './Renewals'
import { Calendar, Messages, Statistics } from './Planning'
import type { Contact, Template } from './Planning'
import { whatsappScope } from './whatsapp'
import { PushSettings } from '../push/PushSettings'
import { Reminders, ReminderSettings } from './Reminders'
import type { Notice, Receipt, Reminder, ReminderOverride, Rule } from './Reminders'
import { overview } from './overview'
import type { Overview } from './overview'
import type { Expense, FinancialOperation, Payment, Renewal } from './finance'
import { message, rows, saveRow } from './data'
import type { Client, Group, Period, Plan, Promotion, ReferencePrice, Service, Subscription } from './data'

async function load(db: SupabaseClient, org: string, administrator: boolean) {
  const [clients, services, groups, plans, promotions, prices, subscriptions, periods, allPeriods, payments, renewals, expenses, notices, receipts, reminders, rules, overrides, templates, contacts, settings, organization] = await Promise.all([
    rows<Client>(db, 'clients', org, 'reference'), rows<Service>(db, 'services', org), rows<Group>(db, 'service_groups', org),
    rows<Plan>(db, 'service_plans', org), rows<Promotion>(db, 'promotions', org),
    rows<ReferencePrice>(db, 'service_reference_prices', org, 'service_id'),
    rows<Subscription>(db, 'subscriptions', org), rows<Period>(db, 'current_subscription_periods', org),
    rows<Period>(db, 'subscription_periods', org), rows<Payment>(db, 'payments', org),
    rows<Renewal>(db, 'renewals', org), administrator ? rows<Expense>(db, 'expenses', org) : Promise.resolve([]),
    rows<Notice>(db, 'notifications', org), rows<Receipt>(db, 'notification_receipts', org, 'notification_id'),
    rows<Reminder>(db, 'reminders', org), rows<Rule>(db, 'reminder_rules', org),
    administrator ? rows<ReminderOverride>(db, 'reminder_overrides', org, 'period_id') : Promise.resolve([]),
    rows<Template>(db, 'message_templates', org), rows<Contact>(db, 'contact_logs', org),
    db.from('settings').select('time_zone,whatsapp_signature').eq('organization_id', org).single(),
    db.from('organizations').select('name').eq('id', org).single(),
  ])
  if (settings.error) throw settings.error
  if (organization.error) throw organization.error
  return { clients, services, groups, plans, promotions, prices, subscriptions, periods, allPeriods, payments, renewals, expenses, notices, receipts, reminders, rules, overrides, templates, contacts, timeZone: settings.data.time_zone as string, company: organization.data.name as string, signature: (settings.data.whatsapp_signature ?? organization.data.name) as string, quotedAt: Date.now() }
}

export function Management({ db, org, administrator, platformOwner = false, online, report, route }: {
  db: SupabaseClient; org: string; administrator: boolean; platformOwner?: boolean; online: boolean; route: string; report: (value: Overview | undefined) => void
}) {
  const [data, setData] = useState<Awaited<ReturnType<typeof load>>>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<OperationNotice | null>(null)
  useEffect(() => {
    if (!notice) return
    const duration = noticeDuration(notice.tone)
    if (duration === null) return
    const timer = window.setTimeout(() => setNotice(current => current === notice ? null : current), duration)
    return () => window.clearTimeout(timer)
  }, [notice])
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

  const request = useRef(0)
  const refreshData = useCallback(async () => {
    const id = ++request.current
    try {
      const result = await load(db, org, administrator)
      if (id !== request.current) return
      setData(result)
      report(overview(result, administrator))
      setError('')
    } catch (problem) {
      if (id === request.current) {
        setData(undefined)
        report(undefined)
        setError(message(problem))
      }
      throw problem
    }
  }, [db, org, administrator, report])
  useEffect(() => {
    if (!online) return
    void refreshData().catch(() => {})
    return () => { request.current++ }
  }, [online, reload, refreshData])
  usePageRefresh(async () => {
    if (locked.current) throw new Error('Une opération est en cours.')
    await refreshData()
  })

  async function mutate(work: () => Promise<unknown>, feedback = () => 'Modification enregistrée.') {
    if (locked.current || !navigator.onLine) { setNotice({ text: 'Une opération est en cours ou la connexion est indisponible.', tone: 'warning' }); return false }
    locked.current = true
    setBusy(true)
    setNotice(null)
    let persisted = false
    try {
      await work()
      persisted = true
      setReload(value => value + 1)
      const text = feedback()
      setNotice(text ? { text, tone: 'success' } : null)
      return true
    } catch (problem) {
      setNotice({ text: persisted ? 'Modification enregistrée. Actualisez les listes pour les remettre à jour.' : message(problem), tone: persisted ? 'warning' : 'error' })
      if (persisted) setReload(value => value + 1)
      return persisted
    } finally {
      setBusy(false)
      locked.current = false
    }
  }

  const toast = notice && <aside className="operation-toast" data-tone={notice.tone} aria-label="Retour de l’opération">
    {notice.tone === 'success' ? <CheckCircle2 size={20} aria-hidden="true" /> : <AlertCircle size={20} aria-hidden="true" />}
    <p role={notice.tone === 'error' ? 'alert' : 'status'}>{notice.text}</p>
    <button type="button" aria-label="Fermer la notification" onClick={() => setNotice(null)}><X size={18} aria-hidden="true" /></button>
  </aside>
  if (route === 'compte') return <><AccountMenu administrator={administrator} platformOwner={platformOwner} />{toast}</>
  if (route === 'administrateurs') return platformOwner && online ? <IndependentAdmins db={db} /> : <p className="card muted">Accès réservé au propriétaire connecté.</p>
  if (!administrator && ['corbeille', 'depenses', 'nouvelle-depense', 'statistiques', 'journal', 'sauvegardes', 'regles-rappels', 'modeles-whatsapp'].includes(route)) {
    return <p className="card muted">Cette page est réservée au super administrateur.</p>
  }
  if ((!online || !data) && route === 'configuration') return null
  if (!online || !data) return <section className="panel business-panel" id="clients">
    <h2>Données métier</h2>
    <p role="status">{!online ? 'Données métier indisponibles hors ligne.' : error || 'Chargement des données métier…'}</p>
    {online && error && <button type="button" onClick={() => setReload(value => value + 1)}>Réessayer</button>}
  </section>

  const saveClient: SaveClient = (values, existing) => mutate(() => saveRow(db, org, 'clients', values, existing))
  const archive: ClientAction = customer => mutate(() =>
    saveRow(db, org, 'clients', { archived_at: customer.archived_at ? null : new Date().toISOString() }, customer))
  const trash: ClientAction = customer => mutate(async () => {
    const { error: problem } = customer.deleted_at
      ? await db.rpc('set_client_trash', { target_org: org, customer: customer.id, move_to_trash: false, expected_updated_at: customer.updated_at })
      : await db.rpc('trash_client_with_closure', { target_org: org, customer: customer.id, expected_updated_at: customer.updated_at, confirmed: true })
    if (problem) throw problem
  }, () => customer.deleted_at ? 'Client restauré. Les abonnements clôturés restent clôturés.' : 'Client déplacé vers la corbeille.')
  const purge = (ids: string[]) => {
    let feedback = ''
    return mutate(async () => {
      const { data: result, error: problem } = await db.rpc('erase_trashed_clients', { target_org: org, targets: ids, confirmed: true })
      if (problem) throw problem
      feedback = result.skipped ? 'Certaines fiches protégées ou déjà traitées ont été ignorées.' : ''
    }, () => feedback)
  }
  const remove: DeleteRecord | undefined = administrator ? (entity,target,phrase,reason)=>mutate(async()=>{ const {error:problem}=await db.rpc('delete_business_record',{org,entity,target,phrase,reason}); if(problem)throw problem },()=> 'Suppression confirmée.') : undefined
  const financialWrite = (operation: string, request_id: string, details: Record<string, unknown>) => mutate(async () => {
    const { error: problem } = await db.rpc(operation, { target_org: org, request_id, details })
    if (problem) throw problem
  })
  const correction: FinancialOperation | undefined = administrator
    ? (request, details) => financialWrite('correct_financial_date', request, details)
    : undefined
  const now = Math.max(clock, data.quotedAt)
  const today = doualaDateTime(now).slice(0, 10)
  const stamp = new Date(data.quotedAt).toISOString()

  const liveClients = data.clients.filter(client => !client.deleted_at && !client.archived_at)
  const clientById = new Map(liveClients.map(client => [client.id, client]))
  const contacts = new Set(data.contacts.map(contact => contact.subscription_id))
  const contacted = new Set(data.subscriptions.filter(sub => contacts.has(sub.id)).map(sub => sub.client_id))
  const month = today.slice(0, 7)
  const newClients = new Set(liveClients.filter(client => doualaDateTime(client.created_at).startsWith(month)).map(client => client.id))
  const dueLimit = addDuration(today, 7, 'day')
  const bySubscription = new Map(data.subscriptions.map(item => [item.id, item]))
  const openPeriods = data.periods.filter(period => {
    const sub = bySubscription.get(period.subscription_id)
    return sub && !sub.archived_at && sub.administrative_status === 'open'
  })
  const openIds = new Set(openPeriods.map(period => period.subscription_id))
  const active = new Set(data.allPeriods.filter(period => openIds.has(period.subscription_id) &&
    Date.parse(period.activation_at) <= now && Date.parse(period.expires_at) > now).map(period => period.subscription_id))
  const due = new Set(openPeriods.filter(period => Date.parse(period.expires_at) > now &&
    doualaDateTime(period.expires_at).slice(0,10) <= dueLimit).map(period => period.subscription_id))
  const expired = new Set(openPeriods.filter(period => Date.parse(period.expires_at) <= now).map(period => period.subscription_id))
  const toContact = new Set(data.subscriptions.filter(sub => (due.has(sub.id) || expired.has(sub.id)) && !contacts.has(sub.id)).map(sub => sub.client_id))
  const archiveIds = new Set(data.subscriptions.filter(sub => sub.archived_at).map(sub => sub.id))
  const renewalBalances = new Map<string, bigint>()
  for (const payment of data.payments) renewalBalances.set(payment.period_id, (renewalBalances.get(payment.period_id) ?? 0n) + netAmount(payment))
  const periodById = new Map(data.allPeriods.map(period => [period.id, period]))
  const pendingRenewals = data.renewals.filter(renewal => {
    const period = periodById.get(renewal.period_id)
    return period && (renewalBalances.get(period.id) ?? 0n) < BigInt(period.final_price_xaf)
  }).length
  const clientSelection = ({ 'nouveaux-clients': newClients, 'clients-a-relancer': toContact, 'clients-contactes': contacted } as Record<string, Set<string>>)[route]
  const subscriptionSelection = ({
    'abonnements-actifs': active, 'echeances-proches': due, 'abonnements-expires': expired, 'abonnements-archives': archiveIds,
  } as Record<string, Set<string>>)[route]
  const [clientRoute, subscriptionRoute, paymentRoute] = [
    route === 'tous-clients' || route === 'nouveau-client' || route.startsWith('modifier-client-IVN-') || route.startsWith('client-IVN-') || route.startsWith('clients-') || route === 'nouveaux-clients',
    route === 'tous-abonnements' || route.startsWith('nouvel-abonnement') || route === 'echeances-proches' || route.startsWith('abonnements-') || route.startsWith('abonnement-SUB-'),
    route === 'paiements' || route === 'nouveau-paiement' || route.startsWith('paiement-PAY-'),
  ]
  let screen
  if (route === 'clients') screen = <ClientMenu clients={data.clients} archive={archive} trash={trash} busy={busy} count={liveClients.length} newCount={newClients.size}
    contactCount={liveClients.filter(item => contacted.has(item.id)).length}
    followupCount={[...toContact].filter(id => clientById.has(id)).length} administrator={administrator} />
  else if (route === 'abonnements') screen = <><h1>Abonnements</h1>
    <a className="primary full" href="#nouvel-abonnement"><ReferenceIcon name="plus" /> Nouvel abonnement</a>
    <div className="stack">
      <MenuRow to="tous-abonnements" icon="card" count={data.subscriptions.length}>Tous les abonnements</MenuRow>
      <MenuRow to="abonnements-actifs" icon="card" count={active.size} tone="green">Abonnements actifs</MenuRow>
      <MenuRow to="echeances-proches" icon="clock" count={due.size} tone="orange">Échéances proches</MenuRow>
      <MenuRow to="abonnements-expires" icon="alert" count={expired.size} tone="red">Abonnements expirés</MenuRow>
      <MenuRow to="renouvellements" icon="history" count={pendingRenewals}>Renouvellements</MenuRow>
      <MenuRow to="historique-renouvellements" icon="history">Historique des renouvellements</MenuRow>
      <MenuRow to="abonnements-archives" icon="history">Archives</MenuRow>
    </div></>
  else if (route === 'reglages') screen = <><h1>Réglages</h1><div className="stack">
    {administrator && <MenuRow to="regles-rappels" icon="clock">Rappels automatiques</MenuRow>}
    <MenuRow to="autorisations" icon="shield">Autorisations</MenuRow>
    <MenuRow to="appareils-push" icon="bell">Notifications Push</MenuRow>
    {administrator && <MenuRow to="modeles-whatsapp" icon="settings">Modèles WhatsApp</MenuRow>}
    <div className="card muted">Fuseau horaire · {data.timeZone}</div>
    <button className="outline" type="button" onClick={() => setReload(value => value + 1)}>Actualiser les données</button>
  </div></>
  return <>
    {toast}
    {screen}
    {route === 'corbeille' && administrator && <ClientTrash clients={data.clients} busy={busy} restore={trash} purge={purge} />}
    {clientRoute && <Clients key={route} route={route} selection={clientSelection} {...data} administrator={administrator}
      busy={busy} save={saveClient} archive={archive} trash={trash} />}
    {subscriptionRoute && <Subscriptions key={route} route={route} selection={subscriptionSelection} {...data} now={now} onRenew={setRenewing} today={today} busy={busy} saveClient={saveClient} remove={remove} save={values => mutate(async () => {
      const { error: problem } = await db.rpc('save_subscription_at', { target_org: org, ...values })
      if (problem) throw problem
    })} />}
    {paymentRoute && <Finance key={route} route={route} data={{ ...data, periods: data.allPeriods }} payments={data.payments} stamp={stamp} busy={busy} write={(request, details) => financialWrite('record_payment', request, details)} correction={correction} remove={remove} />}
    {(route === 'renouvellements' || route === 'historique-renouvellements') && <Renewals key={route} historyOnly={route === 'historique-renouvellements'} {...data} administrator={administrator} current={data.periods} periods={data.allPeriods}
      selected={renewing} onSelect={setRenewing} today={today} stamp={stamp} busy={busy} write={(request, details) => financialWrite('renew_subscription', request, details)} correction={correction} />}
    {(route === 'depenses' || route === 'nouvelle-depense') && administrator && <Expenses key={route} creating={route === 'nouvelle-depense'} {...data} periods={data.allPeriods} stamp={stamp} busy={busy} write={(request, details) => financialWrite('record_expense', request, details)} remove={remove} />}
    {route === 'autorisations' && <><h1>Autorisations</h1><article className="card stack"><h2>Contacts</h2><p>{typeof contactManager()?.select === 'function' ? 'Compatible · accès sur sélection uniquement' : 'Indisponible dans ce navigateur'}</p><small>Seuls les contacts sélectionnés sont partagés. Aucun accès permanent au répertoire.</small><a href="#nouveau-client">Sélectionner un contact</a></article><article className="card stack"><h2>Notifications</h2><p>{typeof Notification === 'undefined' ? 'Indisponible' : ({granted:'Autorisé',denied:'Refusé',default:'Non demandé'})[Notification.permission]}</p><a href="#appareils-push">Gérer les notifications</a></article></>}
    {route === 'appareils-push' && <PushSettings db={db} org={org} />}
    {route === 'notifications' && <Reminders {...data} now={data.quotedAt} busy={busy} mark={(id, archive) => mutate(async () => {
      const { error: problem } = await db.rpc('update_notification_receipts', { target_org: org, target_notification: id, archive })
      if (problem) throw problem
    })} />}
    {route === 'regles-rappels' && administrator && <ReminderSettings {...data} busy={busy}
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
    {(route === 'whatsapp' || whatsappScope(route) || (route === 'modeles-whatsapp' && administrator)) && <Messages key={route} scope={whatsappScope(route)} templatesOnly={route === 'modeles-whatsapp'} data={{ ...data, quotedAt: now }} templates={data.templates} contacts={data.contacts} administrator={administrator} busy={busy}
      update={(kind, body, template) => mutate(() => saveRow(db, org, 'message_templates', template ? { body } : { kind, body }, template))}
      saveSignature={signature => mutate(async () => {
        const { data: saved, error: problem } = await db.from('settings').update({ whatsapp_signature: signature }).eq('organization_id', org).select('organization_id').maybeSingle()
        if (problem) throw problem
        if (!saved) throw new Error('Modification de la signature non autorisée.')
      })}
      contact={(subscription, kind) => mutate(() => saveRow(db, org, 'contact_logs', { subscription_id: subscription, kind }))} />}
    {(route === 'calendrier' || route.startsWith('cal-')) && <Calendar key={route} data={data} selected={route.startsWith('cal-') ? route.slice(4) : undefined} />}
    {route === 'statistiques' && administrator && <Statistics data={data} payments={data.payments} expenses={data.expenses} />}
    {(route === 'journal' || route === 'sauvegardes') && administrator && <Administration key={route} view={route} db={db} org={org} {...data} refreshed={() => setReload(value => value + 1)} />}
    {(route === 'catalogue' || route === 'promotions') && <Catalog key={route} promotionsOnly={route === 'promotions'} {...data} administrator={administrator} busy={busy} remove={remove}
      save={(table, values, entry) => mutate(() => saveRow(db, org, table, values, entry))} />}
  </>
}

function ClientMenu({ clients, count, newCount, followupCount, contactCount, administrator, archive, trash, busy }: {
  clients: Client[]; count: number; newCount: number; followupCount: number; contactCount: number; administrator: boolean; archive: ClientAction; trash: ClientAction; busy: boolean
}) {
  const [search, setSearch] = useState('')
  const query = search.trim().toLocaleLowerCase('fr')
  const results = sortClients(clients.filter(client => !client.deleted_at && !client.erased_at && matchesClient(client, query)))
  return <><h1>Clients</h1>
    <a className="primary full" href="#nouveau-client"><ReferenceIcon name="users" /> Nouveau client</a>
    <input className="full-search" type="search" aria-label="Rechercher un client" placeholder="Rechercher un client…" value={search} onChange={event => setSearch(event.target.value)} />
    {query ? <div className="stack menu-group">{results.length ? results.map(client => <ClientCard key={client.id} client={client} archive={archive} trash={trash} administrator={administrator} busy={busy} />)
      : <p className="card muted">Aucun client pour ces critères.</p>}</div>
      : <div className="stack menu-group">
        <MenuRow to="tous-clients" icon="users" count={count}>Tous les clients</MenuRow>
        <MenuRow to="nouveaux-clients" icon="plus" count={newCount}>Nouveaux clients</MenuRow>
        <MenuRow to="clients-a-relancer" icon="clock" count={followupCount}>Clients à relancer</MenuRow>
        <MenuRow to="clients-contactes" icon="users" count={contactCount}>Clients contactés</MenuRow>
        <MenuRow to="clients-archives" icon="history" count={clients.filter(item => item.archived_at && !item.deleted_at).length}>Clients archivés</MenuRow>
        {administrator && <MenuRow to="corbeille" icon="history" count={clients.filter(item => item.deleted_at && !item.erased_at).length}>Corbeille</MenuRow>}
      </div>}
  </>
}

function AccountMenu({ administrator, platformOwner }: { administrator: boolean; platformOwner: boolean }) {
  return <>
    <p className="eyebrow">Gestion commerciale</p>
    <div className="stack">
      <MenuRow to="catalogue" icon="layers">Catalogue</MenuRow>
      <MenuRow to="promotions" icon="tag">Promotions</MenuRow>
      {administrator && <MenuRow to="depenses" icon="receipt">Dépenses</MenuRow>}
      <MenuRow to="calendrier" icon="calendar">Calendrier</MenuRow>
      {administrator && <MenuRow to="statistiques" icon="chart">Statistiques</MenuRow>}
      <MenuRow to="whatsapp" icon="users">Messages WhatsApp</MenuRow>
    </div>
    <p className="eyebrow menu-group">Administration</p>
    <div className="stack">
      {administrator && <><MenuRow to="journal" icon="history">Journal d’activité</MenuRow>
        <MenuRow to="sauvegardes" icon="database">Sauvegardes</MenuRow></>}
      <MenuRow to="reglages" icon="settings">Réglages</MenuRow>
      {platformOwner && <MenuRow to="administrateurs" icon="shield">Gestion des administrateurs</MenuRow>}
      <MenuRow to="configuration" icon="shield">Sécurité du compte</MenuRow>
    </div>
  </>
}
