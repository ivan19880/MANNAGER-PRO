import { useEffect, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Catalog } from './Catalog'
import { Clients } from './Clients'
import type { SaveClient } from './Clients'
import { Subscriptions } from './Subscriptions'
import { businessDate, message, rows, saveRow } from './data'
import type { Client, Group, Period, Plan, Promotion, ReferencePrice, Service, Subscription } from './data'

async function load(db: SupabaseClient, org: string) {
  const [clients, services, groups, plans, promotions, prices, subscriptions, periods, settings] = await Promise.all([
    rows<Client>(db, 'clients', org), rows<Service>(db, 'services', org), rows<Group>(db, 'service_groups', org),
    rows<Plan>(db, 'service_plans', org), rows<Promotion>(db, 'promotions', org),
    rows<ReferencePrice>(db, 'service_reference_prices', org, 'service_id'),
    rows<Subscription>(db, 'subscriptions', org), rows<Period>(db, 'current_subscription_periods', org),
    db.from('settings').select('time_zone').eq('organization_id', org).single(),
  ])
  if (settings.error) throw settings.error
  return { clients, services, groups, plans, promotions, prices, subscriptions, periods, timeZone: settings.data.time_zone as string, quotedAt: Date.now() }
}

export function Management({ db, org, administrator, online }: {
  db: SupabaseClient; org: string; administrator: boolean; online: boolean
}) {
  const [data, setData] = useState<Awaited<ReturnType<typeof load>>>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const locked = useRef(false)

  useEffect(() => {
    if (!online) return
    let active = true
    void load(db, org).then(result => {
      if (active) {
        setData(result)
        setError('')
      }
    }).catch(problem => {
      if (active) {
        setData(undefined)
        setError(message(problem))
      }
    })
    return () => { active = false }
  }, [db, org, online, reload])

  async function mutate(work: () => Promise<unknown>) {
    if (locked.current || !navigator.onLine) return false
    locked.current = true
    setBusy(true)
    setNotice('')
    let persisted = false
    try {
      await work()
      persisted = true
      setData(await load(db, org))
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
  const today = businessDate(data.timeZone)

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
    <Subscriptions {...data} today={today} busy={busy} saveClient={saveClient} save={values => mutate(async () => {
      const { error: problem } = await db.rpc('save_subscription', { target_org: org, ...values })
      if (problem) throw problem
    })} />
    <Catalog {...data} administrator={administrator} busy={busy}
      save={(table, values, entry) => mutate(() => saveRow(db, org, table, values, entry))} />
  </div>
}
