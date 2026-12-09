import { DeleteControl } from './DeleteControl'
import type { DeleteRecord } from './DeleteControl'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { ReferenceIcon } from '../ReferenceIcon'
import { money, unitLabels } from './data'
import type { Group, Plan, Promotion, ReferencePrice, Service } from './data'

type Entry = Service | Group | Plan | Promotion
type Table = 'services' | 'service_groups' | 'service_plans' | 'promotions'
type SaveCatalog = (table: Table, values: Record<string, unknown>, entry?: Entry) => Promise<boolean>
type Editor = { table: Table; parent?: string; entry?: Entry }

export function Catalog({ services, groups, plans, promotions, prices, administrator, busy, save, promotionsOnly, remove }: {
  services: Service[]; groups: Group[]; plans: Plan[]; promotions: Promotion[]; prices: ReferencePrice[]
  administrator: boolean; busy: boolean; promotionsOnly: boolean
  save: SaveCatalog; remove?: DeleteRecord
}) {
  const [editor, setEditor] = useState<Editor>()
  const [filter, setFilter] = useState('')
  const visible = services.filter(service => service.name.toLocaleLowerCase('fr').includes(filter.toLocaleLowerCase('fr').trim()))

  const [promotionPlan, setPromotionPlan] = useState('')
  const editorForm = editor && <CatalogForm key={`${editor.table}-${editor.entry?.id ?? editor.parent ?? 'new'}`} editor={editor} plans={plans} save={save} busy={busy} close={() => setEditor(undefined)} />
  if (promotionsOnly) return <section className="business-panel">
    <h1>Promotions</h1>
    {administrator && <div className="card stack">
      <label>Formule<select value={promotionPlan} onChange={event => setPromotionPlan(event.target.value)}>
        <option value="">Choisir une formule</option>
        {plans.map(plan => <option key={plan.id} value={plan.id}>{groups.find(group => group.id === plan.group_id)?.name} · {plan.name}</option>)}
      </select></label>
      <button className="primary" type="button" disabled={!promotionPlan} onClick={() => setEditor({ table: 'promotions', parent: promotionPlan })}>
        <ReferenceIcon name="plus" /> Nouvelle promotion
      </button>
    </div>}
    {editorForm}
    <h2>Historique des promotions</h2>
    <div className="stack">{!promotions.length && <p className="card muted">Aucune promotion enregistrée.</p>}
      {promotions.map(promotion => <div className="card" key={promotion.id}>
        <strong>{groups.find(group => group.id === promotion.group_id)?.name} · {plans.find(plan => plan.id === promotion.plan_id)?.name}</strong>
        <small>{money(promotion.price_xaf)} · {new Date(promotion.starts_at).toLocaleDateString('fr-FR', { timeZone: 'Africa/Douala' })} → {new Date(promotion.ends_at).toLocaleDateString('fr-FR', { timeZone: 'Africa/Douala' })}{!promotion.enabled && ' · Désactivée'}</small>
        {administrator && <button className="outline" type="button" onClick={() => setEditor({ table: 'promotions', entry: promotion })}>Modifier la promotion</button>}
        {remove && <DeleteControl title="Promotion" description="La promotion sera retirée du catalogue. Les tarifs historiques seront conservés." busy={busy} remove={(phrase,reason)=>remove('promotions',promotion.id,phrase,reason)} />}
      </div>)}
    </div>
  </section>

  return <section id="catalogue" className="panel business-panel">
    <h1>Catalogue</h1><div className="business-heading">
      {administrator && <button className="primary full" type="button" onClick={() => setEditor({ table: 'services' })}><ReferenceIcon name="plus" /> Nouveau service</button>}</div>
    <label className="business-filters">Rechercher un service<input type="search" value={filter} onChange={event => setFilter(event.target.value)} /></label>
    {editorForm}
    <div className="business-list">
      {visible.length === 0 && <p>Aucun service pour ces critères.</p>}
      {visible.map(service => <details key={service.id}>
        <summary className="catalog-summary"><ReferenceIcon name="layers" /><strong className="grow">{service.name}</strong><span>{service.available ? 'Disponible' : 'Indisponible'}{service.category && ` · ${service.category}`}</span></summary>
        <div className="business-detail">
          {service.description && <p>{service.description}</p>}
          {service.logo_path?.startsWith('https://') && <a href={service.logo_path} target="_blank" rel="noreferrer">Voir le logo</a>}
          {prices.some(item => item.service_id === service.id) && <p>Tarifs de référence : {prices.filter(item => item.service_id === service.id).map(item => `${item.duration_quantity} ${unitLabels[item.duration_unit]} · ${money(item.price_xaf)}`).join(' / ')}</p>}
          {administrator && <div className="business-actions">
            <button type="button" onClick={() => setEditor({ table: 'services', entry: service })}>Modifier le service</button>
            <button type="button" onClick={() => setEditor({ table: 'service_groups', parent: service.id })}>Ajouter un sous-groupe</button>
          </div>}
          {remove && <DeleteControl title={service.name} description="Supprime uniquement un service sans dépendances." busy={busy} remove={(phrase,reason)=>remove('services',service.id,phrase,reason)} />}
          {groups.filter(group => group.service_id === service.id).map(group => <details key={group.id}>
            <summary><strong>{group.name}</strong><span>{group.available && service.available ? 'Disponible' : 'Indisponible'}</span></summary>
            <div className="business-detail">
              {administrator && <div className="business-actions">
                <button type="button" onClick={() => setEditor({ table: 'service_groups', entry: group })}>Modifier le sous-groupe</button>
                <button type="button" onClick={() => setEditor({ table: 'service_plans', parent: group.id })}>Ajouter une formule</button>
              </div>}
              {remove && <DeleteControl title={group.name} description="Les sous-groupes utilisés restent protégés." busy={busy} remove={(phrase,reason)=>remove('service_groups',group.id,phrase,reason)} />}
              {!plans.some(plan => plan.group_id === group.id) && <p>Aucune formule configurée.</p>}
              {plans.filter(plan => plan.group_id === group.id).map(plan => <div className="business-detail" key={plan.id}>
                <strong>{plan.name} · {plan.duration_quantity} {unitLabels[plan.duration_unit]} · {money(plan.price_xaf)}</strong>
                {!plan.available && <span>Formule indisponible</span>}
                {administrator && <div className="business-actions">
                  <button type="button" onClick={() => setEditor({ table: 'service_plans', entry: plan })}>Modifier la formule</button>
                  <button type="button" onClick={() => setEditor({ table: 'promotions', parent: plan.id })}>Ajouter une promotion</button>
                </div>}
                {remove && <DeleteControl title={plan.name} description="Une formule liée à un abonnement ou à une promotion ne sera pas supprimée." busy={busy} remove={(phrase,reason)=>remove('service_plans',plan.id,phrase,reason)} />}
                {promotions.filter(item => item.plan_id === plan.id).map(item => <div className="business-actions" key={item.id}>
                  <span>{money(item.price_xaf)} · {new Date(item.starts_at).toLocaleString('fr-CM', { timeZone: 'Africa/Douala' })} → {new Date(item.ends_at).toLocaleString('fr-CM', { timeZone: 'Africa/Douala' })}{!item.enabled && ' · Désactivée'}</span>
                  {administrator && <button type="button" onClick={() => setEditor({ table: 'promotions', entry: item })}>Modifier la promotion</button>}
                  {remove && <DeleteControl title="Promotion" description="Retire cette promotion du catalogue." busy={busy} remove={(phrase,reason)=>remove('promotions',item.id,phrase,reason)} />}
                </div>)}
              </div>)}
            </div>
          </details>)}
        </div>
      </details>)}
    </div>
  </section>

}

function CatalogForm({ editor: item, plans, save: commit, close, busy: saving }: {
  editor: Editor; plans: Plan[]; save: SaveCatalog; close: () => void; busy: boolean
}) {
    const service = item.table === 'services' ? item.entry as Service | undefined : undefined
    const group = item.table === 'service_groups' ? item.entry as Group | undefined : undefined
    const plan = item.table === 'service_plans' ? item.entry as Plan | undefined : undefined
    const promotion = item.table === 'promotions' ? item.entry as Promotion | undefined : undefined
    const planParent = plans.find(option => option.id === item.parent)
    const localInput = (value: string | undefined) => value ? new Date(new Date(value).getTime() + 3600000).toISOString().slice(0, 16) : undefined

    async function submit(event: FormEvent<HTMLFormElement>) {
      event.preventDefault()
      const fields = new FormData(event.currentTarget)
      const field = (name: string) => String(fields.get(name) ?? '').trim()
      const named = { name: field('name'), available: fields.has('available') }
      const slug = field('slug')
      let values: Record<string, unknown>
      switch (item.table) {
        case 'services':
          values = { ...named, slug, description: field('description') || null, category: field('category') || null, logo_path: field('logo') || null }
          break
        case 'service_groups':
          values = { ...named, slug, license_type: field('license'), distribution_authorized: fields.has('authorized') }
          if (!group) values.service_id = item.parent
          break
        case 'service_plans':
          values = { ...named, duration_quantity: Number(field('quantity')), duration_unit: field('unit'), price_xaf: Number(field('price')) }
          if (!plan) values.group_id = item.parent
          break
        case 'promotions':
          values = { price_xaf: Number(field('price')), starts_at: new Date(field('starts') + ':00+01:00').toISOString(),
            ends_at: new Date(field('ends') + ':00+01:00').toISOString(), enabled: fields.has('enabled') }
          if (!promotion) Object.assign(values, { group_id: planParent?.group_id, plan_id: planParent?.id })
          break
      }
      if (await commit(item.table, values, item.entry)) close()
    }

    return <form className="business-form" onSubmit={submit}>
      {item.table !== 'promotions' && <>
        <label>Nom<input name="name" required maxLength={150} defaultValue={service?.name ?? group?.name ?? plan?.name} /></label>
        <label className="business-check"><input name="available" type="checkbox" defaultChecked={service?.available ?? group?.available ?? plan?.available ?? false} /> Disponible</label>
      </>}
      {(item.table === 'services' || item.table === 'service_groups') && <label>Identifiant court<input name="slug" required pattern="(?:[a-z0-9]|-)+" defaultValue={service?.slug ?? group?.slug} /></label>}
      {item.table === 'services' && <>
        <label>Catégorie<input name="category" defaultValue={service?.category ?? ''} /></label>
        <label>URL HTTPS du logo<input name="logo" type="url" pattern="https://.+" defaultValue={service?.logo_path ?? ''} /></label>
        <label>Description<textarea name="description" defaultValue={service?.description ?? ''} /></label>
      </>}
      {item.table === 'service_groups' && <>
        <label>Type de licence<select name="license" defaultValue={group?.license_type ?? 'commercial'}><option value="commercial">Commerciale</option><option value="educational">Éducative</option><option value="other">Autre</option></select></label>
        <label className="business-check"><input name="authorized" type="checkbox" defaultChecked={group?.distribution_authorized ?? false} /> Distribution autorisée</label>
      </>}
      {item.table === 'service_plans' && <>
        <label>Durée<input name="quantity" type="number" min={1} max={36500} required defaultValue={plan?.duration_quantity ?? 1} /></label>
        <label>Unité<select name="unit" defaultValue={plan?.duration_unit ?? 'month'}>{Object.entries(unitLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      </>}
      {(item.table === 'service_plans' || item.table === 'promotions') && <label>Prix FCFA<input name="price" type="number" min={0} max={999999999999} step={1} required defaultValue={plan?.price_xaf ?? promotion?.price_xaf} /></label>}
      {item.table === 'promotions' && <>
        <label>Début (heure de Douala)<input name="starts" type="datetime-local" required defaultValue={localInput(promotion?.starts_at)} /></label>
        <label>Fin (heure de Douala)<input name="ends" type="datetime-local" required defaultValue={localInput(promotion?.ends_at)} /></label>
        <label className="business-check"><input name="enabled" type="checkbox" defaultChecked={promotion?.enabled ?? true} /> Promotion activée</label>
      </>}
      <div className="business-actions"><button className="primary" disabled={saving}>Enregistrer</button><button type="button" onClick={close}>Fermer</button></div>
    </form>
  }
