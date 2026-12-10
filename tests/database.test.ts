import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const admin = '00000000-0000-4000-8000-000000000001'
const manager = '00000000-0000-4000-8000-000000000002'
const outsider = '00000000-0000-4000-8000-000000000003'
const otherAdmin = '00000000-0000-4000-8000-000000000004'
const otherOrg = '00000000-1000-4000-8000-000000000001'
let organization: string
let client: string

before(async () => {
  // PostgreSQL executes the real migration and policies. Only the Supabase Auth schema is stubbed.
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    grant usage on schema auth to anon, authenticated;
    create table auth.users (id uuid primary key);
    create table auth.mfa_factors (user_id uuid references auth.users, status text);
    create table auth.sessions (id uuid primary key, user_id uuid references auth.users);
    create function auth.jwt() returns jsonb language sql stable as
      $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as
      $$ select (auth.jwt()->>'sub')::uuid $$;
  `)
  const migration = new URL('../supabase/migrations/20261208213109_foundation.sql', import.meta.url)
  await db.exec(await readFile(migration, 'utf8'))
  for (const file of ['20261208213951_restrict_rls_event_trigger_execution.sql', '20261208224543_subscription_management.sql']) {
    await db.exec(await readFile(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8'))
  }
  const { rows } = await db.query<{ id: string }>("select id from public.organizations where slug = 'streaming-by-ivanovich'")
  organization = rows[0]!.id
  for (const user of [admin, manager, outsider, otherAdmin]) {
    await db.query('insert into auth.users values ($1)', [user])
    await db.query('insert into auth.sessions values ($1, $1)', [user])
  }
  await db.query("insert into public.organizations (id, slug, name) values ($1, 'test-other', 'Autre espace')", [otherOrg])
  await db.query(`insert into public.memberships (organization_id, user_id, role)
    values ($1, $2, 'super_admin'), ($1, $3, 'manager'), ($4, $5, 'super_admin')`,
  [organization, admin, manager, otherOrg, otherAdmin])
  const created = await db.query<{ id: string }>(
    "insert into public.clients (organization_id, full_name, phone) values ($1, 'Client test', '699 00 00 01') returning id", [organization],
  )
  client = created.rows[0]!.id
})

after(async () => db.close())

async function asUser<T>(user: string | null, run: () => Promise<T>, aal = 'aal1'): Promise<T> {
  await db.exec(`set role ${user ? 'authenticated' : 'anon'}`)
  try {
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify(user ? { sub: user, session_id: user, aal } : {}),
    ])
    return await run()
  } finally {
    await db.exec('reset role')
  }
}

test('le catalogue et les rappels initiaux sont atomiques et configurables', async () => {
  const services = await db.query('select name from public.services')
  assert.equal(services.rows.length, 6)
  const groups = await db.query(`
    select g.name, g.available, count(p.id)::int as plans from public.service_groups g
    left join public.service_plans p on p.group_id = g.id
    where g.slug in ('partage', 'prive') group by g.id order by g.name`)
  assert.deepEqual(groups.rows, [
    { name: 'Netflix Partagé', available: false, plans: 0 },
    { name: 'Netflix Privé', available: false, plans: 0 },
  ])
  const { rows } = await db.query<{ days_before: number }>('select days_before from public.reminder_rules order by days_before')
  assert.deepEqual(rows.map(row => row.days_before), [0, 2, 7])
  assert.equal((await db.query('select price_xaf from public.service_plans')).rows.length, 20)
  assert.equal((await db.query('select price_xaf from public.service_reference_prices')).rows.length, 4)
})

test('anonyme et compte sans autorisation ne voient aucune donnée', async () => {
  await asUser(null, () => assert.rejects(db.query('select * from public.clients'), { code: '42501' }))
  await asUser(outsider, async () => {
    assert.equal((await db.query('select * from public.clients')).rows.length, 0)
    assert.equal((await db.query('select * from public.memberships')).rows.length, 0)
    await assert.rejects(db.query("insert into public.clients (organization_id, full_name, phone) values ($1,'Intrus','699000002')", [organization]), { code: '42501' })
  })
})

test('un gestionnaire peut créer et modifier un client, sans doublon ni accès catalogue en écriture', async () => {
  await asUser(manager, async () => {
    const customer = await db.query<{ reference: string; phone_normalized: string }>(
      "insert into public.clients (organization_id, full_name, phone) values ($1,'Deuxième client','699000002') returning reference, phone_normalized",
      [organization],
    )
    assert.match(String(customer.rows[0]?.reference), /^IVN-\d{6,}$/)
    assert.equal(customer.rows[0]?.phone_normalized, '+237699000002')
    await assert.rejects(db.query(
      "insert into public.clients (organization_id, full_name, phone) values ($1,'Doublon','00237 699 000 002')", [organization],
    ), { code: '23505' })
    assert.equal((await db.query("update public.clients set notes = 'note test' where id = $1 returning id", [client])).rows.length, 1)
    assert.equal((await db.query("update public.services set name = 'interdit' returning id")).rows.length, 0)
    await assert.rejects(db.query("update public.memberships set role = 'super_admin'"), { code: '42501' })
    await assert.rejects(db.query('select * from private.push_subscriptions'), { code: '42501' })
  })
})

test('un super administrateur agit sur son propre catalogue et les groupes non commerciaux restent indisponibles', async () => {
  await asUser(admin, async () => {
    assert.equal((await db.query('update public.services set available = true returning id')).rows.length, 6)
    await assert.rejects(db.query("update public.service_groups set license_type = 'educational', distribution_authorized = true, available = true"), { code: '23514' })
    await assert.rejects(db.query("insert into public.services (organization_id, slug, name) values ($1,'other','Interdit')", [otherOrg]), { code: '42501' })
    await assert.rejects(db.query("update public.settings set time_zone = 'Invalid/Zone'"), { code: '22023' })
  })
  await asUser(otherAdmin, async () => {
    assert.equal((await db.query('select * from public.clients')).rows.length, 0)
    assert.equal((await db.query('select * from public.services')).rows.length, 0)
  })
})

test('un client peut avoir plusieurs abonnements et les périodes sont indépendantes des tarifs courants', async () => {
  const group = await db.query<{ id: string }>("select id from public.service_groups where slug = 'partage'")
  const groupId = group.rows[0]!.id
  const subscriptions = await db.query<{ id: string; reference: string }>(`
    insert into public.subscriptions (organization_id, client_id, group_id)
    values ($1, $2, $3), ($1, $2, $3) returning id, reference`, [organization, client, groupId])
  assert.notEqual(subscriptions.rows[0]?.reference, subscriptions.rows[1]?.reference)
  const sub = subscriptions.rows[0]!.id
  await assert.rejects(db.query(
    'insert into public.subscriptions (organization_id, client_id, group_id) values ($1,$2,$3)',
    [otherOrg, client, groupId],
  ), { code: '23503' })
  const period = await db.query<{ final_price_xaf: string; id: string }>(`
    insert into public.subscription_periods
      (organization_id, group_id, subscription_id, activation_date, expiration_date, duration_quantity, duration_unit, normal_price_xaf, discount_xaf)
    values ($1,$2,$3,'2026-12-08','2027-01-12',5,'week',2500,500)
    returning final_price_xaf, id`, [organization, groupId, sub])
  assert.equal(Number(period.rows[0]?.final_price_xaf), 2000)
  const rule = await db.query<{ id: string }>('select id from public.reminder_rules where days_before=2')
  const event = `insert into public.reminders (organization_id, subscription_id, period_id, rule_id, expiration_date, scheduled_at)
    values ($1,$2,$3,$4,'2027-01-12','2027-01-10T08:00:00Z')`
  const args = [organization, sub, period.rows[0]?.id, rule.rows[0]?.id]
  await db.query(event, args)
  await assert.rejects(db.query(event, args), { code: '23505' })
  await asUser(manager, () => assert.rejects(
    db.query("update public.subscription_periods set expiration_date = '2027-01-20'"), { code: '42501' },
  ))
})

test('un facteur vérifié impose AAL2 et une session révoquée perd ses accès', async () => {
  await db.query("insert into auth.mfa_factors values ($1, 'verified')", [admin])
  await asUser(admin, async () => assert.equal((await db.query('select * from public.clients')).rows.length, 0))
  await asUser(admin, async () => assert.equal((await db.query('select * from public.clients')).rows.length, 2), 'aal2')
  await db.query('delete from auth.sessions where user_id = $1', [admin])
  await asUser(admin, async () => assert.equal((await db.query('select * from public.clients')).rows.length, 0), 'aal2')
})

test('la vente vérifie les autorisations, l’offre et le prix avant de créer une période', async () => {
  const offer = (await db.query<{ id: string; group_id: string; price_xaf: number }>(
    "select id, group_id, price_xaf from public.service_plans where duration_quantity = 1 and price_xaf = 2000 limit 1",
  )).rows[0]!
  const save = 'select public.save_subscription($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) as id'
  const args = [organization, null, client, offer.group_id, offer.id, 1, 'month',
    '2028-01-31', null, 100, offer.price_xaf, 'open', null, null]
  await asUser(outsider, () => assert.rejects(db.query(save, args), { code: '42501' }))
  await asUser(manager, () => assert.rejects(db.query(save, args), { code: '22023' }))
  await db.query('update public.service_groups set available = true, distribution_authorized = true where id = $1', [offer.group_id])
  await db.query(`insert into public.promotions (organization_id,group_id,plan_id,price_xaf,starts_at,ends_at)
    values ($1,$2,$3,1500,now()-interval '1 hour',now()+interval '1 hour')`,
  [organization, offer.group_id, offer.id])
  await asUser(manager, () => assert.rejects(db.query(save, args), { code: '40001' }))
  args[10] = 1500

  const saved = await asUser(manager, async () => {
    const { rows: results } = await db.query<{ id: string }>(save, args)
    const id = results[0]!.id
    const { rows: periods } = await db.query<{ expiration_date: string; final_price_xaf: number }>(
      'select expiration_date::text, final_price_xaf from public.current_subscription_periods where subscription_id=$1', [id],
    )
    assert.equal(periods[0]?.expiration_date, '2028-02-29')
    assert.equal(Number(periods[0]?.final_price_xaf), 1400)
    return id
  })

  await db.query('update public.service_plans set price_xaf=3200 where id=$1', [offer.id])
  const period = (await db.query<{ id: string }>('select id from public.current_subscription_periods where subscription_id=$1', [saved])).rows[0]!
  const reminder = (await db.query<{ id: string }>(`
    insert into public.reminders (organization_id,subscription_id,period_id,rule_id,expiration_date,scheduled_at)
    select $1,$2,$3,id,'2028-02-29','2028-02-27T08:00:00Z'
    from public.reminder_rules where organization_id=$1 and days_before=2 returning id`,
  [organization, saved, period.id])).rows[0]!
  const timestamp = (await db.query<{ updated_at: string }>('select updated_at::text from public.subscriptions where id=$1', [saved])).rows[0]!.updated_at
  const edited = [...args]
  edited[1] = saved
  edited[8] = '2028-03-07'
  edited[13] = timestamp
  await asUser(manager, async () => {
    await db.query(save, edited)
    await assert.rejects(db.query(save, edited), { code: '40001' })
    const { rows: periods } = await db.query<{ expiration_date: string; final_price_xaf: number }>(
      'select expiration_date::text, final_price_xaf from public.current_subscription_periods where subscription_id=$1', [saved],
    )
    assert.equal(periods[0]?.expiration_date, '2028-03-07')
    assert.equal(Number(periods[0]?.final_price_xaf), 1400)
    assert.equal((await db.query<{ cancelled: boolean }>('select cancelled_at is not null as cancelled from public.reminders where id=$1', [reminder.id])).rows[0]?.cancelled, true)
  })
  await asUser(otherAdmin, async () => {
    assert.equal((await db.query('select * from public.current_subscription_periods where subscription_id=$1', [saved])).rows.length, 0)
  })
})

test('la corbeille exige un super administrateur et conserve la fiche', async () => {
  const { rows: customers } = await db.query<{ id: string; updated_at: string }>(
    "insert into public.clients (organization_id,full_name,phone,archived_at) values ($1,'Fiche archivée','699000005',now()) returning id,updated_at::text",
    [organization],
  )
  const { id, updated_at: timestamp } = customers[0]!
  const call = 'select public.set_client_trash($1,$2,$3,$4)'
  await asUser(manager, () => assert.rejects(db.query(call, [organization, id, true, timestamp]), { code: '42501' }))
  await db.query('insert into auth.sessions values ($1,$1)', [admin])
  await asUser(admin, () => db.query(call, [organization, id, true, timestamp]), 'aal2')
  await asUser(manager, async () => assert.equal((await db.query('select * from public.clients where id=$1', [id])).rows.length, 0))
  const restored = (await db.query<{ updated_at: string }>('select updated_at::text from public.clients where id=$1 and deleted_at is not null', [id])).rows[0]!
  await asUser(admin, () => db.query(call, [organization, id, false, restored.updated_at]), 'aal2')
  assert.equal((await db.query('select id from public.clients where id=$1 and deleted_at is null and archived_at is not null', [id])).rows.length, 1)
})
