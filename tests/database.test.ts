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
    create role service_role;
    create schema auth;
    grant usage on schema auth to anon, authenticated;
    create table auth.users (id uuid primary key, email_confirmed_at timestamptz default now(), is_anonymous boolean not null default false, email text, encrypted_password text, last_sign_in_at timestamptz);
    create table auth.mfa_factors (user_id uuid references auth.users, status text);
    create table auth.sessions (id uuid primary key, user_id uuid references auth.users, created_at timestamptz default clock_timestamp());
    create function auth.jwt() returns jsonb language sql stable as
      $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as
      $$ select (auth.jwt()->>'sub')::uuid $$;
  `)
  const migration = new URL('../supabase/migrations/20261208213109_foundation.sql', import.meta.url)
  await db.exec(await readFile(migration, 'utf8'))
  for (const file of ['20261208213951_restrict_rls_event_trigger_execution.sql', '20261208224543_subscription_management.sql', '20261208224610_payments_and_renewals.sql', '20261209043248_automated_reminders.sql', '20261209043255_web_push.sql', '20261209055132_contact_history.sql', '20261209055137_administration_and_backups.sql', '20261209055143_exact_subscription_times.sql', '20261209110349_client_erasure.sql', '20261209114318_confirmed_client_trash_closure.sql', '20261210010000_whatsapp_templates.sql']) {
    await db.exec(await readFile(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8'))
  }
  await db.exec(await readFile(new URL('../supabase/migrations/20261210100000_client_numbering_per_organization.sql', import.meta.url), 'utf8'))
  const { rows } = await db.query<{ id: string }>("select id from public.organizations where slug = 'streaming-by-ivanovich'")
  organization = rows[0]!.id
  for (const user of [admin, manager, outsider, otherAdmin]) {
    await db.query('insert into auth.users(id) values ($1)', [user])
    await db.query('insert into auth.sessions(id,user_id) values ($1, $1)', [user])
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
  await db.query('insert into auth.sessions(id,user_id) values ($1,$1)', [admin])
  await asUser(admin, () => db.query(call, [organization, id, true, timestamp]), 'aal2')
  await asUser(manager, async () => assert.equal((await db.query('select * from public.clients where id=$1', [id])).rows.length, 0))
  const restored = (await db.query<{ updated_at: string }>('select updated_at::text from public.clients where id=$1 and deleted_at is not null', [id])).rows[0]!
  await asUser(admin, () => db.query(call, [organization, id, false, restored.updated_at]), 'aal2')
  assert.equal((await db.query('select id from public.clients where id=$1 and deleted_at is null and archived_at is not null', [id])).rows.length, 1)
})

test('paiements, remboursements et dépenses préservent les montants et les permissions', async () => {
  const { rows } = await db.query<{ id: string; subscription_id: string }>(
    'select id, subscription_id from public.subscription_periods where final_price_xaf=1400 limit 1',
  )
  const period = rows[0]!
  const call = 'select public.record_payment($1,$2,$3) as id'
  const pending = {
    subscription_id: period.subscription_id, period_id: period.id, status: 'pending',
    method: 'orange_money', amount_xaf: 400, occurred_at: '2028-01-31T09:20:00+01:00',
  }
  const request = crypto.randomUUID()
  await asUser(outsider, () => assert.rejects(db.query(call, [organization, request, pending]), { code: '42501' }))
  await asUser(manager, async () => {
    const recorded = (await db.query<{ id: string }>(call, [organization, request, pending])).rows[0]!.id
    assert.equal((await db.query<{ id: string }>(call, [organization, request, pending])).rows[0]!.id, recorded)
    await assert.rejects(db.query(call, [organization, request, { ...pending, amount_xaf: 401 }]), { code: '23505' })
    const collected = { ...pending, status: 'partially_paid', payment_id: recorded, transaction_reference: 'MoMo-501' }
    assert.equal((await db.query<{ id: string }>(call, [organization, crypto.randomUUID(), collected])).rows[0]!.id, recorded)
    await assert.rejects(db.query(call, [organization, crypto.randomUUID(), { ...collected, payment_id: null, transaction_reference: 'momo-501' }]), { code: '23505' })
    await assert.rejects(db.query(call, [organization, crypto.randomUUID(), { ...pending, status: 'paid', amount_xaf: 999 }]), { code: '22023' })
    await db.query(call, [organization, crypto.randomUUID(), { ...pending, status: 'paid', amount_xaf: 1000 }])
    await db.query(call, [organization, crypto.randomUUID(), { ...pending, status: 'refunded', amount_xaf: 100, payment_id: recorded }])
    await assert.rejects(db.query(call, [organization, crypto.randomUUID(), { ...pending, status: 'refunded', amount_xaf: 301, payment_id: recorded }]), { code: '22023' })
    const { rows } = await db.query<{ amount: number }>(`select sum(case when status='refunded' then -amount_xaf else amount_xaf end)::integer as amount
      from public.payments where period_id=$1 and status in ('paid','partially_paid','refunded')`, [period.id])
    assert.equal(rows[0]?.amount, 1300)
    await assert.rejects(db.query("update public.payments set amount_xaf=1"), { code: '42501' })
  })
  const expense = { period_id: period.id, description: 'Coût fournisseur', amount_xaf: 250, occurred_at: '2028-01-31T08:31:00Z' }
  const expenseCall = 'select public.record_expense($1,$2,$3) as id'
  await asUser(manager, () => assert.rejects(db.query(expenseCall, [organization, crypto.randomUUID(), expense]), { code: '42501' }))
  await asUser(admin, async () => {
    await db.query(expenseCall, [organization, crypto.randomUUID(), expense])
    await assert.rejects(db.query(expenseCall, [organization, crypto.randomUUID(), expense]), { code: '23505' })
    assert.equal((await db.query('select * from public.expenses')).rows.length, 1)
  }, 'aal2')
  await asUser(manager, async () => assert.equal((await db.query('select * from public.expenses')).rows.length, 0))
  await asUser(otherAdmin, async () => assert.equal((await db.query('select * from public.payments')).rows.length, 0))
})

test('renouvellement transactionnel avant et après expiration et rejet d’un doublon concurrent', async () => {
  const current = (await db.query<{ id: string; subscription_id: string; plan_id: string; change: string }>(
    "select id,subscription_id,plan_id,updated_at::text as change from public.current_subscription_periods where expiration_date='2028-03-07'",
  )).rows[0]!
  const call = 'select public.renew_subscription($1,$2,$3) as id'
  const request = crypto.randomUUID()
  const renewal = {
    subscription_id: current.subscription_id, previous_period_id: current.id, previous_updated_at: current.change,
    plan_id: current.plan_id, duration_quantity: 1, duration_unit: 'month', reactivation_date: '2028-03-01',
    renewed_at: '2028-03-01T10:00:00+01:00', quoted_price: 1500,
    payment: { status: 'paid', method: 'cash', amount_xaf: 1500, occurred_at: '2028-03-01T10:01:00+01:00' },
  }

  await asUser(manager, async () => {
    const failed = { ...renewal, payment: { ...renewal.payment, amount_xaf: 1499 } }
    await assert.rejects(db.query(call, [organization, crypto.randomUUID(), failed]), { code: '22023' })
    await assert.rejects(db.query(call, [organization, crypto.randomUUID(), { ...renewal, cost_xaf: 100 }]), { code: '42501' })
    assert.equal((await db.query('select id from public.renewals')).rows.length, 0)
    assert.equal((await db.query('select id from public.subscription_periods where subscription_id=$1', [current.subscription_id])).rows.length, 1)

    const first = (await db.query<{ id: string }>(call, [organization, request, renewal])).rows[0]!.id
    assert.equal((await db.query<{ id: string }>(call, [organization, request, renewal])).rows[0]!.id, first)
    await assert.rejects(db.query(call, [organization, crypto.randomUUID(), renewal]), { code: '40001' })
    const { rows } = await db.query<{ id: string; activation: string; expiry: string; change: string }>(
      'select id, activation_date::text as activation, expiration_date::text as expiry, updated_at::text as change from public.current_subscription_periods where subscription_id=$1',
      [current.subscription_id],
    )
    assert.equal(rows[0]?.activation, '2028-03-07')
    assert.equal(rows[0]?.expiry, '2028-04-07')
    assert.equal((await db.query('select * from public.payments where period_id=$1', [rows[0]?.id])).rows.length, 1)
    assert.equal((await db.query('select * from public.subscription_periods where id=$1 and expiration_date=$2', [current.id, '2028-03-07'])).rows.length, 1)

    const after = { ...renewal, previous_period_id: rows[0]?.id, previous_updated_at: rows[0]?.change,
      reactivation_date: '2028-05-31', renewed_at: '2028-05-31T09:00:00+01:00', payment: null }
    await db.query(call, [organization, crypto.randomUUID(), after])
    const latest = (await db.query<{ activation: string; expiry: string }>(
      'select activation_date::text as activation, expiration_date::text as expiry from public.current_subscription_periods where subscription_id=$1',
      [current.subscription_id],
    )).rows[0]!
    assert.deepEqual(latest, { activation: '2028-05-31', expiry: '2028-06-30' })
  })
})

test('les corrections de dates sont réservées au super administrateur et tracées', async () => {
  const { rows } = await db.query<{ id: string; occurred_at: string }>(
    "select id, occurred_at::text from public.payments where transaction_reference='MoMo-501'",
  )
  const payment = rows[0]!
  const edit = { kind: 'payment', id: payment.id, previous_at: payment.occurred_at, occurred_at: '2028-01-31T09:10:00+01:00' }
  const call = 'select public.correct_financial_date($1,$2,$3)'
  await asUser(manager, () => assert.rejects(db.query(call, [organization, crypto.randomUUID(), edit]), { code: '42501' }))
  await asUser(admin, async () => {
    await assert.rejects(db.query(call, [organization, crypto.randomUUID(), { ...edit, occurred_at: '2028-01-31T10:00:00+01:00' }]), { code: '22023' })
    await db.query(call, [organization, crypto.randomUUID(), edit])
    await assert.rejects(db.query(call, [organization, crypto.randomUUID(), edit]), { code: '40001' })
  }, 'aal2')
  const changes = await db.query('select * from private.financial_date_changes where event_id=$1', [payment.id])
  assert.equal(changes.rows.length, 1)
})

test('Cron programme J-7, J-2 et J-0 à Douala puis publie une seule fois', async () => {
  const { rows } = await db.query<{ id: string }>("select id from public.subscription_periods where expiration_date='2028-06-30'")
  const period = rows[0]!.id
  async function run(tick: string) {
    const result = await db.query<{ id: string }>('select private.run_reminder_job_at($1) as id', [tick])
    const job = await db.query<{ status: string; error_code: string | null }>('select status, error_code from public.job_runs where id=$1', [result.rows[0]?.id])
    assert.deepEqual(job.rows[0], { status: 'succeeded', error_code: null })
  }
  await run('2028-06-21T08:00:00Z')
  const reminders = await db.query<{ time: string }>(
    "select to_char(scheduled_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') as time from public.reminders where period_id=$1 and cancelled_at is null order by scheduled_at", [period],
  )
  assert.deepEqual(reminders.rows.map(row => row.time), ['2028-06-23 08:00', '2028-06-28 08:00', '2028-06-30 23:00'])
  await run('2028-06-23T07:59:59Z')
  await run('2028-06-23T08:00:00Z')
  await run('2028-06-23T08:01:00Z')
  const notification = await db.query<{ id: string; days_before: number }>(
    'select n.id, n.days_before from public.notifications n join public.reminders r on r.id=n.reminder_id where r.period_id=$1', [period],
  )
  assert.equal(notification.rows.length, 1)
  assert.equal(notification.rows[0]?.days_before, 7)
  const id = notification.rows[0]!.id
  await asUser(manager, async () => {
    await db.query('select public.update_notification_receipts($1,$2,false)', [organization, id])
    await db.query('select public.update_notification_receipts($1,$2,true)', [organization, id])
    assert.equal((await db.query('select * from public.notification_receipts where notification_id=$1 and archived_at is not null', [id])).rows.length, 1)
  })
  await asUser(admin, async () => assert.equal((await db.query('select * from public.notification_receipts where notification_id=$1', [id])).rows.length, 0), 'aal2')
  await asUser(otherAdmin, async () => assert.equal((await db.query('select * from public.notifications where id=$1', [id])).rows.length, 0))
  await asUser(manager, () => assert.rejects(db.query('select private.run_reminder_job()'), { code: '42501' }))

  await run('2028-06-30T23:01:00Z')
  const after = await db.query<{ days_before: number }>(
    'select n.days_before from public.notifications n join public.reminders r on r.id=n.reminder_id where r.period_id=$1 order by n.created_at', [period],
  )
  assert.deepEqual(after.rows.map(row => row.days_before), [7, 0])
  assert.equal((await db.query('select * from public.reminders where period_id=$1 and skip_reason=\'missed\'', [period])).rows.length, 1)
  await db.query(`update public.reminders r set scheduled_at='2028-06-30T08:00:00Z'
    from public.reminder_rules rule where rule.id=r.rule_id and r.period_id=$1 and rule.days_before=0`, [period])
  await db.query(`select private.reconcile_reminders(p.organization_id,p.subscription_id,'2028-06-30T12:00:00Z')
    from public.subscription_periods p where p.id=$1`, [period])
  assert.equal((await db.query(`select r.id from public.reminders r join public.reminder_rules rule on rule.id=r.rule_id
    where r.period_id=$1 and rule.days_before=0`, [period])).rows.length,1)

})

test('Une modification de l’horaire, une exception et une suspension replanifient les échéances', async () => {
  const current = (await db.query<{ id: string; subscription_id: string }>(
    "select id, subscription_id from public.current_subscription_periods where expiration_date='2028-06-30'",
  )).rows[0]!
  await db.query("update public.settings set time_zone='Africa/Abidjan' where organization_id=$1", [organization])
  await db.query("update public.reminder_rules set local_time='10:30' where organization_id=$1 and days_before=2", [organization])
  let result = await db.query<{ id: string }>("select private.run_reminder_job_at('2028-06-23T08:00:00Z') as id")
  assert.equal((await db.query<{ status: string }>('select status from public.job_runs where id=$1', [result.rows[0]?.id])).rows[0]?.status, 'succeeded')
  const updated = await db.query('select id from public.reminders where period_id=$1 and scheduled_at=$2 and cancelled_at is null', [current.id, '2028-06-28T09:30:00Z'])
  assert.equal(updated.rows.length, 1)
  await db.query(`insert into public.reminder_overrides (organization_id,subscription_id,period_id,rule_id,scheduled_at)
    select $1,$2,$3,id,'2028-06-29T13:40:00Z' from public.reminder_rules where organization_id=$1 and days_before=2`,
  [organization, current.subscription_id, current.id])
  await db.query("select private.run_reminder_job_at('2028-06-25T08:00:00Z')")
  assert.equal((await db.query('select id from public.reminders where period_id=$1 and scheduled_at=$2 and cancelled_at is null', [current.id, '2028-06-29T13:40:00Z'])).rows.length, 1)
  await db.query("update public.subscriptions set administrative_status='suspended' where id=$1", [current.subscription_id])
  result = await db.query<{ id: string }>("select private.run_reminder_job_at('2028-06-29T14:00:00Z') as id")
  assert.equal((await db.query<{ status: string }>('select status from public.job_runs where id=$1', [result.rows[0]?.id])).rows[0]?.status, 'succeeded')
  assert.equal((await db.query('select id from public.reminders where period_id=$1 and cancelled_at is null and published_at is null', [current.id])).rows.length, 0)
})

test('Le centre interne reçoit une fois les encaissements, remboursements et renouvellements', async () => {
  const events = await db.query<{ kind: string; total: number }>(
    "select kind, count(*)::int as total from public.notifications where kind <> 'reminder' group by kind order by kind",
  )
  assert.deepEqual(events.rows, [
    { kind: 'payment', total: 3 },
    { kind: 'refund', total: 1 },
    { kind: 'renewal', total: 2 },
  ])
})

test('Web Push : appareils privés, test limité, bail, reprise et retrait après 410', async () => {
  const call = 'select public.manage_push_device($1,$2,$3) as value'
  const endpoint = 'https://web.push.apple.com/fixture-endpoint'
  const keys = { endpoint, p256dh: 'A'.repeat(87), auth: 'B'.repeat(22), label: 'iPhone de test' }
  const device = await asUser(manager, async () => {
    await assert.rejects(db.query(call, [organization, 'register', { ...keys, endpoint: 'https://web.push.apple.com.evil.test/path' }]), { code: '22023' })
    const { rows } = await db.query<{ value: { id: string } }>(call, [organization, 'register', keys])
    const id = rows[0]!.value.id
    await db.query(call, [organization, 'test', { id }])
    await assert.rejects(db.query(call, [organization, 'test', { id }]), { code: '22023' })
    await assert.rejects(db.query('select public.claim_push()'), { code: '42501' })
    return id
  })
  await asUser(admin, () => assert.rejects(db.query(call, [organization, 'remove', { id: device }]), { code: '42501' }), 'aal2')

  async function asDelivery<T>(operation: () => Promise<T>) {
    await db.exec('set role service_role')
    try { return await operation() } finally { await db.exec('reset role') }
  }
  async function claim() {
    const { rows } = await db.query<{ data: { id: string; claim_token: string; endpoint: string }[] }>('select public.claim_push() as data')
    return rows[0]!.data
  }
  const first = await asDelivery(claim)
  assert.equal(first.length, 1)
  assert.equal(first[0]?.endpoint, endpoint)
  assert.deepEqual(await asDelivery(claim), [])
  const finish = 'select public.finish_push($1,$2,$3,$4) as ok'
  const job = first[0]!
  await asDelivery(async () => {
    assert.equal((await db.query<{ ok: boolean }>(finish, [job.id, crypto.randomUUID(), 410, null])).rows[0]?.ok, false)
    assert.equal((await db.query<{ ok: boolean }>(finish, [job.id, job.claim_token, 429, 180])).rows[0]?.ok, true)
  })
  assert.deepEqual(await asDelivery(claim), [])
  await db.query('update private.notification_deliveries set next_attempt_at=now() where id=$1', [job.id])
  const again = (await asDelivery(claim))[0]!
  assert.notEqual(again.claim_token, job.claim_token)
  await asDelivery(() => db.query(finish, [again.id, again.claim_token, 410, null]))
  const retired = await db.query<{ retired: boolean; endpoint: string | null; p256dh: string | null; auth_key: string | null }>(
    'select retired_at is not null as retired, endpoint, p256dh, auth_key from private.push_subscriptions where id=$1', [device],
  )
  assert.deepEqual(retired.rows[0], { retired: true, endpoint: null, p256dh: null, auth_key: null })
  const result = await db.query('select status, attempts, error_code from private.notification_deliveries where id=$1', [job.id])
  assert.deepEqual(result.rows[0], { status: 'failed', attempts: 2, error_code: '410' })
  await asUser(manager, async () => {
    const { rows } = await db.query<{ value: unknown[] }>(call, [organization, 'list', {}])
    assert.deepEqual(rows[0]?.value, [])
  })
})

test('Un rappel serveur crée une livraison unique par appareil autorisé', async () => {
  const { rows } = await db.query<{ group_id: string; id: string }>(
    "select p.group_id,p.id from public.service_plans p join public.service_groups g using (organization_id) where p.group_id=g.id and g.available and p.available limit 1",
  )
  const offer = rows[0]!
  const quote = (await db.query<{ price: number }>(`select least(p.price_xaf, coalesce((select min(price_xaf) from public.promotions
    where plan_id=p.id and enabled and now() between starts_at and ends_at),p.price_xaf)) as price from public.service_plans p where id=$1`,
  [offer.id])).rows[0]!.price
  const saved = (await asUser(manager, () => db.query<{ id: string }>(`select public.save_subscription($1,null,$2,$3,$4,1,'month',current_date-1,
    current_date,0,$5,'open',null,null) as id`, [organization, client, offer.group_id, offer.id, quote]))).rows[0]!.id
  const call = 'select public.manage_push_device($1,$2,$3) as value'
  await asUser(manager, async () => {
    for (const name of ['allowed','muted']) {
      const { rows } = await db.query<{ value: { id: string } }>(call, [organization, 'register', {
        endpoint: 'https://web.push.apple.com/' + name, p256dh: 'G'.repeat(87), auth: 'H'.repeat(22), label: name,
      }])
      if (name === 'muted') await db.query(call, [organization, 'preferences', {
        id: rows[0]!.value.id, label: name, enabled: true, disabled_days: [0], hide_details: true,
      }])
    }
  })
  await db.query(`insert into public.reminder_overrides (organization_id,subscription_id,period_id,rule_id,scheduled_at)
    select $1,$2,p.id,r.id,now()-interval '1 minute' from public.current_subscription_periods p
    join public.reminder_rules r on r.organization_id=p.organization_id and r.days_before=0
    where p.subscription_id=$2`, [organization, saved])
  await db.query('select private.run_reminder_job()')
  await db.query('select private.run_reminder_job()')
  const { rows: deliveries } = await db.query(`select d.label,p.status from private.notification_deliveries p
    join public.reminders r on r.id=p.reminder_id join private.push_subscriptions d on d.id=p.device_id
    where r.subscription_id=$1`, [saved])
  assert.deepEqual(deliveries, [{ label: 'allowed', status: 'pending' }])
  await db.query('update public.reminder_rules set enabled=false where organization_id=$1 and days_before=0', [organization])
  const claim = await db.query<{ data: unknown[] }>('select public.claim_push() as data')
  assert.deepEqual(claim.rows[0]?.data, [])
  const obsolete = await db.query(`select p.status from private.notification_deliveries p
    join public.reminders r on r.id=p.reminder_id where r.subscription_id=$1`, [saved])
  assert.deepEqual(obsolete.rows, [{ status: 'cancelled' }])
})

test('WhatsApp : modèle réservé au super administrateur et contact visible dans son organisation', async () => {
  const subscription = (await db.query<{ id: string }>('select id from public.subscriptions where organization_id=$1 limit 1', [organization])).rows[0]!.id
  await asUser(manager, async () => {
    assert.equal((await db.query('select id from public.message_templates where organization_id=$1',[organization])).rows.length, 5)
    assert.equal((await db.query("update public.message_templates set body='Test' returning id")).rows.length, 0)
    await db.query("insert into public.contact_logs(organization_id,subscription_id,kind) values ($1,$2,'reminder')",[organization,subscription])
    await assert.rejects(db.query("insert into public.contact_logs(organization_id,subscription_id,kind,actor) values ($1,$2,'reminder',$3)",[organization,subscription,admin]), {code:'42501'})
  })
  await asUser(otherAdmin, async () => {
    assert.equal((await db.query('select id from public.contact_logs')).rows.length, 0)
    assert.equal((await db.query("update public.message_templates set body='Interdit' where organization_id=$1 returning id",[organization])).rows.length,0)
    assert.equal((await db.query("update public.settings set whatsapp_signature='Interdit' where organization_id=$1 returning organization_id",[organization])).rows.length,0)
  })
  await asUser(admin, async () => {
    assert.equal((await db.query("update public.message_templates set body='Bonjour [Nom du client]' where kind='custom' returning id")).rows.length,1)
    assert.equal((await db.query("update public.settings set whatsapp_signature='Signature test' returning organization_id")).rows.length,1)
  },'aal2')
})

test('Échéance exacte, planification J-0 et conservation des heures lors du renouvellement', async () => {
  const offer = (await db.query<{ group_id: string; id: string; price: number }>(`select p.group_id,p.id,least(p.price_xaf,
    coalesce((select min(price_xaf) from public.promotions where plan_id=p.id and enabled and now() between starts_at and ends_at),p.price_xaf)) as price
    from public.service_plans p join public.service_groups g on g.id=p.group_id where g.available and p.available limit 1`)).rows[0]!
  const subscription = (await asUser(manager, () => db.query<{ id: string }>(`select public.save_subscription_at($1,null,$2,$3,$4,1,'month',
    '2028-01-31T09:15:00+01:00','2028-02-29T18:42:00+01:00',0,$5,'open',null,null) as id`,
  [organization,client,offer.group_id,offer.id,offer.price]))).rows[0]!.id
  const { rows: [period] } = await db.query<{ id: string; updated_at: string; exact: string }>(
    "select id,updated_at::text,expires_at::text as exact from public.current_subscription_periods where subscription_id=$1", [subscription])
  assert.match(period!.exact,/2028-02-29 17:42:00/)
  await db.query("update public.reminder_rules set enabled=true where days_before=0")
  await db.query("select private.run_reminder_job_at('2028-02-20T09:00:00Z')")
  assert.equal((await db.query(`select r.id from public.reminders r join public.reminder_rules rule on rule.id=r.rule_id
    where r.period_id=$1 and rule.days_before=0 and r.scheduled_at='2028-02-29 17:42:00+00'`, [period!.id])).rows.length,1)
  const details = { subscription_id:subscription, previous_period_id:period!.id, previous_updated_at:period!.updated_at,
    plan_id:offer.id, duration_quantity:1,duration_unit:'month',reactivation_date:'2028-02-27',
    reactivation_at:'2028-02-27T09:00:00+01:00',renewed_at:'2028-02-27T09:00:00+01:00',quoted_price:offer.price,payment:null }
  await asUser(manager, () => db.query('select public.renew_subscription($1,$2,$3)',[organization,crypto.randomUUID(),details]))
  const { rows: [latest] } = await db.query<{ opening: string; deadline: string }>(
    "select activation_at::text as opening,expires_at::text as deadline from public.current_subscription_periods where subscription_id=$1",[subscription])
  assert.match(latest!.opening,/2028-02-29 17:42:00/)
  assert.match(latest!.deadline,/2028-03-29 17:42:00/)
})

test('Administration : journal privé, restauration additive et prévisualisation sans écriture', async () => {
  type Snapshot = { version: number; data: Record<string,unknown[]> }
  const backup = 'select public.export_business_backup($1) as value'
  await asUser(manager, () => assert.rejects(db.query(backup,[organization]),{code:'42501'}))
  const snapshot = (await asUser(admin, () => db.query<{ value: Snapshot }>(backup,[organization]),'aal2')).rows[0]!.value
  assert.equal(snapshot.data.push_subscriptions,undefined)
  assert.equal(snapshot.data.notification_deliveries,undefined)
  const newId=crypto.randomUUID()
  const clientRow=(await db.query<{ row: Record<string,unknown> }>('select to_jsonb(c) as row from public.clients c where id=$1',[client])).rows[0]!.row
  snapshot.data.clients!.push({...clientRow,id:newId,full_name:'Restauration test',phone:'699991112'})
  const restore='select public.restore_business_backup($1,$2,$3) as value'
  const search="select id from public.search_audit_log($1,'backup','restore_additive',0)"
  const foreign = structuredClone(snapshot)
  const foreignClient = foreign.data.clients!.at(-1) as { organization_id: string }
  foreignClient.organization_id = crypto.randomUUID()
  await asUser(manager,() => assert.rejects(db.query(restore,[organization,snapshot,true]),{code:'42501'}))
  await asUser(admin,() => assert.rejects(db.query(restore,[organization,foreign,true]),{code:'42501'}),'aal2')
  await asUser(admin,async()=>{
    const preview=await db.query<{ value: Record<string,number> }>(restore,[organization,snapshot,true])
    assert.equal(preview.rows[0]?.value.clients,1)
    assert.equal((await db.query('select id from public.clients where id=$1',[newId])).rows.length,0)
    const write=await db.query<{ value: Record<string,number> }>(restore,[organization,snapshot,false])
    assert.equal(write.rows[0]?.value.clients,1)
    const repeat=await db.query<{ value: Record<string,number> }>(restore,[organization,snapshot,false])
    assert.equal(repeat.rows[0]?.value.clients,0)
    assert.equal((await db.query("select id from public.audit_logs where entity='backup'")).rows.length,2)
    assert.equal((await db.query(search,[organization])).rows.length,2)
  },'aal2')
  await asUser(manager,async()=>{
    assert.equal((await db.query('select id from public.audit_logs')).rows.length,0)
    assert.equal((await db.query(search,[organization])).rows.length,0)
    await assert.rejects(db.query("insert into public.audit_logs(organization_id,entity,reference,action) values($1,'a','b','c')",[organization]),{code:'42501'})
  })
})

test('suppression définitive confirmée, isolée et compatible avec l’historique', async () => {
  const { rows: customers } = await db.query<{ id: string; reference: string; full_name: string; updated_at: string }>(
    `insert into public.clients (organization_id,full_name,phone,whatsapp,email,notes,created_at)
    values ($1,'Sans historique','699000071',null,null,null,'2021-01-01'),
      ($1,'Avec historique','699000072','699000075','fixture@example.test','Donnée personnelle fictive','2021-01-01'),
      ($1,'Actif protégé','699000073',null,null,null,'2021-01-01'),
      ($2,'Organisation tierce','699000074',null,null,null,'2021-01-01')
    returning id,reference,full_name,updated_at::text`, [organization, otherOrg])
  const bare = customers.find(item => item.full_name === 'Sans historique')!
  const historical = customers.find(item => item.full_name === 'Avec historique')!
  const protectedClient = customers.find(item => item.full_name === 'Actif protégé')!
  const other = customers.find(item => item.full_name === 'Organisation tierce')!
  const group = (await db.query<{ id: string }>('select id from public.service_groups where organization_id=$1 limit 1',[organization])).rows[0]!.id
  const makePeriod = async (customer: string, start: string, end: string) => (await db.query<{ id: string; subscription_id: string }>(`
    with sub as (insert into public.subscriptions(organization_id,client_id,group_id,notes)
      values($1,$2,$3,'Note client fictive') returning id)
    insert into public.subscription_periods(organization_id,group_id,subscription_id,duration_quantity,duration_unit,activation_date,expiration_date,normal_price_xaf)
      select $1,$3,id,1,'month',$4,$5,2000 from sub returning id,subscription_id`, [organization,customer,group,start,end])).rows[0]!
  const past = await makePeriod(historical.id,'2020-01-01','2020-02-01')
  await makePeriod(protectedClient.id,'2020-01-01','2090-02-01')
  await db.query(`insert into public.payments(organization_id,subscription_id,period_id,status,amount_xaf,method,occurred_at,recorded_by,updated_by,actor_label,notes,transaction_reference)
    values($1,$2,$3,'paid',2000,'cash','2020-01-01',$4,$4,'Admin fictif','Contact privé','Référence fictive')`, [organization,past.subscription_id,past.id,admin])
  await db.query(`insert into public.expenses(organization_id,period_id,description,amount_xaf,occurred_at,recorded_by)
    values($1,$2,'Coût pour nom fictif',500,'2020-01-01',$3)`, [organization,past.id,admin])
  const reminder = (await db.query<{ id: string }>(`insert into public.reminders(organization_id,subscription_id,period_id,rule_id,expiration_date,scheduled_at)
    select $1,$2,$3,id,'2020-02-01',now()+interval '1 day' from public.reminder_rules where organization_id=$1 limit 1 returning id`,
    [organization,past.subscription_id,past.id])).rows[0]!
  await db.query(`insert into private.notification_deliveries(organization_id,reminder_id,device_id)
    select $1,$2,id from private.push_subscriptions where organization_id=$1 limit 1`,[organization,reminder.id])
  await db.query("update public.clients set deleted_at=now() where id=any($1)",[[protectedClient.id,other.id]])
  const signup = 'select * from public.client_signup_months($1) order by month'
  const before = await asUser(admin, () => db.query(signup,[organization]),'aal2')
  for (const row of [bare,historical]) await asUser(admin, () => db.query('select public.set_client_trash($1,$2,true,$3)',[organization,row.id,row.updated_at]),'aal2')
  const erase = 'select public.erase_trashed_clients($1,$2,$3) as result'
  const candidates = [bare.id,historical.id,protectedClient.id,other.id]
  await asUser(null, () => assert.rejects(db.query(erase,[organization,candidates,true]),{code:'42501'}))
  await asUser(manager, () => assert.rejects(db.query(erase,[organization,candidates,true]),{code:'42501'}))
  await asUser(admin, () => assert.rejects(db.query(erase,[organization,candidates,false]),{code:'22023'}),'aal2')
  const single = await asUser(admin, () => db.query(erase,[organization,[bare.id],true]),'aal2')
  assert.deepEqual(single.rows,[{ result: { removed:1, anonymized:0, skipped:0 } }])
  const bulk = await asUser(admin, () => db.query(erase,[organization,candidates,true]),'aal2')
  assert.deepEqual(bulk.rows,[{ result: { removed:0, anonymized:1, skipped:3 } }])
  assert.equal((await db.query('select id from public.clients where id=$1',[bare.id])).rows.length,0)
  assert.equal((await db.query('select id from public.clients where id=any($1) and erased_at is null',[[protectedClient.id,other.id]])).rows.length,2)
  assert.deepEqual((await db.query('select full_name,phone,whatsapp,email,notes from public.clients where id=$1',[historical.id])).rows,
    [{ full_name:'Client anonymisé', phone:null, whatsapp:null, email:null, notes:null }])
  assert.deepEqual((await db.query('select amount_xaf,notes,transaction_reference from public.payments where period_id=$1',[past.id])).rows,
    [{ amount_xaf:2000, notes:null, transaction_reference:null }])
  assert.equal((await db.query('select amount_xaf from public.expenses where period_id=$1',[past.id])).rows.length,1)
  assert.equal((await db.query('select id from public.reminders where id=$1 and cancelled_at is not null',[reminder.id])).rows.length,1)
  assert.equal((await db.query("select id from private.notification_deliveries where reminder_id=$1 and status<>'cancelled'",[reminder.id])).rows.length,0)
  assert.deepEqual((await asUser(admin, () => db.query(signup,[organization]),'aal2')).rows,before.rows)
  await assert.rejects(db.query("insert into public.clients(id,organization_id,full_name,phone) values($1,$2,'Réimport fictif','699000071')",[bare.id,organization]),{code:'22023'})
  assert.equal((await db.query("select id from public.audit_logs where action in ('permanently_deleted','anonymized') and reference=any($1)",[[bare.reference,historical.reference]])).rows.length,2)
})

test('clôture confirmée avant corbeille : autorisations, paiements et restauration', async () => {
  const customer = (await db.query<{ id: string; updated_at: string }>(
    "insert into public.clients(organization_id,full_name,phone) values($1,'Clôture fictive','699000079') returning id,updated_at::text",
    [organization])).rows[0]!
  const group = (await db.query<{ id: string }>('select id from public.service_groups where organization_id=$1 limit 1',[organization])).rows[0]!
  const period = (await db.query<{ id: string; subscription_id: string }>(`
    with sub as (insert into public.subscriptions(organization_id,client_id,group_id)
      values($1,$2,$3) returning id)
    insert into public.subscription_periods(organization_id,group_id,subscription_id,duration_quantity,duration_unit,activation_date,expiration_date,normal_price_xaf)
      select $1,$3,id,1,'month','2020-01-01','2090-02-01',2000 from sub returning id,subscription_id`,
    [organization,customer.id,group.id])).rows[0]!
  await db.query(`insert into public.payments(organization_id,subscription_id,period_id,status,amount_xaf,method,occurred_at,recorded_by,updated_by,actor_label)
    values($1,$2,$3,'paid',2000,'cash','2020-01-01',$4,$4,'Admin fictif')`, [organization,period.subscription_id,period.id,admin])
  const reminder = (await db.query<{ id: string }>(`insert into public.reminders(organization_id,subscription_id,period_id,rule_id,expiration_date,scheduled_at)
    select $1,$2,$3,id,'2090-02-01',now()+interval '1 day' from public.reminder_rules where organization_id=$1 limit 1 returning id`,
    [organization,period.subscription_id,period.id])).rows[0]!
  const call = 'select public.trash_client_with_closure($1,$2,$3,$4)'
  const args = [organization,customer.id,customer.updated_at,true]
  await asUser(null, () => assert.rejects(db.query(call,args),{code:'42501'}))
  await asUser(manager, () => assert.rejects(db.query(call,args),{code:'42501'}))
  await asUser(otherAdmin, () => assert.rejects(db.query(call,args),{code:'42501'}))
  await asUser(admin, () => assert.rejects(db.query(call,[organization,customer.id,customer.updated_at,false]),{code:'22023'}),'aal2')
  await asUser(admin, () => assert.rejects(db.query(call,[organization,customer.id,'2000-01-01',true]),{code:'40001'}),'aal2')
  await asUser(admin, () => assert.rejects(db.query('select public.set_client_trash($1,$2,true,$3)',args.slice(0,3)),{code:'22023'}),'aal2')
  await asUser(admin, () => db.query(call,args),'aal2')
  const moved = (await db.query<{ updated_at: string }>('select updated_at::text from public.clients where id=$1 and deleted_at is not null',[customer.id])).rows[0]!
  assert.ok(moved)
  assert.deepEqual((await db.query('select administrative_status from public.subscriptions where id=$1',[period.subscription_id])).rows,[{administrative_status:'cancelled'}])
  assert.deepEqual((await db.query('select amount_xaf from public.payments where period_id=$1',[period.id])).rows,[{amount_xaf:2000}])
  assert.equal((await db.query('select id from public.reminders where id=$1 and cancelled_at is not null',[reminder.id])).rows.length,1)
  await asUser(admin, () => db.query('select public.set_client_trash($1,$2,false,$3)',[organization,customer.id,moved.updated_at]),'aal2')
  assert.equal((await db.query('select id from public.clients where id=$1 and deleted_at is null',[customer.id])).rows.length,1)
  assert.deepEqual((await db.query('select administrative_status from public.subscriptions where id=$1',[period.subscription_id])).rows,[{administrative_status:'cancelled'}])
})

test('phase 11 : invitations, MFA, séparation des espaces, sauvegardes et suspension', async () => {
  await db.exec(await readFile(new URL('../supabase/phase11/independent_admins.sql', import.meta.url), 'utf8'))
  const invited = '00000000-0000-4000-8000-000000000099'
  const create = "select public.reserve_admin_invitation('Invité fictif','phase11@example.invalid',null) as id"
  await asUser(null, () => assert.rejects(db.query(create), {code:'42501'}))
  await asUser(manager, () => assert.rejects(db.query(create), {code:'42501'}))
  await asUser(otherAdmin, () => assert.rejects(db.query(create), {code:'42501'}))
  const invitation = (await asUser(admin, () => db.query<{id:string}>(create), 'aal2')).rows[0]!.id
  await db.query("insert into auth.users(id,email,encrypted_password) values($1,'phase11@example.invalid','synthetic-password-hash')",[invited])
  await db.query('insert into auth.sessions(id,user_id) values($1,$1)',[invited])
  await asUser(admin, () => assert.rejects(db.query('select public.bind_admin_invitation($1,$2)',[invitation,invited]),{code:'42501'}),'aal2')
  await db.query('select private.bind_admin_invitation($1,$2)',[invitation,invited])
  await asUser(invited, () => assert.rejects(db.query('select public.accept_admin_invitation()'),{code:'42501'}))
  await db.query("insert into auth.mfa_factors values($1,'verified')",[invited])
  const org=(await asUser(invited,()=>db.query<{id:string}>('select public.accept_admin_invitation() as id'),'aal2')).rows[0]!.id
  assert.notEqual(org,organization)
  await asUser(invited,async()=>{
    assert.equal((await db.query('select * from public.clients')).rows.length,0)
    assert.equal((await db.query('select * from public.services')).rows.length,6)
    assert.equal((await db.query('select * from public.reminder_rules')).rows.length,3)
    assert.equal((await db.query('select * from public.message_templates')).rows.length,5)
    await assert.rejects(db.query(create),{code:'42501'})
    await assert.rejects(db.query('select public.platform_admin_list()'),{code:'42501'})
    await assert.rejects(db.query('select public.export_business_backup($1)',[organization]),{code:'42501'})
    await assert.rejects(db.query("select public.manage_push_device($1,'list','{}')",[organization]),{code:'42501'})
    await assert.rejects(db.query("insert into public.clients(organization_id,full_name,phone) values($1,'Interdit','699000099')",[organization]),{code:'42501'})
    await db.query("insert into public.clients(organization_id,full_name,phone) values($1,'Client indépendant','699000099')",[org])
    await assert.rejects(db.query('select public.accept_admin_invitation()'),{code:'42501'})
  },'aal2')
  await asUser(admin,async()=>{
    assert.equal((await db.query('select * from public.clients where organization_id=$1',[org])).rows.length,0)
    await db.query("select public.set_independent_admin_status($1,'suspended')",[invitation])
  },'aal2')
  await asUser(invited,async()=>assert.equal((await db.query('select * from public.clients')).rows.length,0),'aal2')
  await asUser(admin,()=>db.query("select public.set_independent_admin_status($1,'active')",[invitation]),'aal2')
  await asUser(invited,async()=>assert.equal((await db.query('select * from public.clients')).rows.length,0),'aal2')
  await db.query('update auth.sessions set created_at=clock_timestamp() where user_id=$1',[invited])
  await asUser(invited,async()=>assert.equal((await db.query('select * from public.clients')).rows.length,1),'aal2')
  await asUser(invited,async()=>assert.equal((await db.query('select * from public.clients')).rows.length,0),'aal1')
})

test('suppression confirmée : permissions, isolation, dépendances et révocation définitive', async () => {
  await db.exec(await readFile(new URL('../supabase/phase11/secure_deletions.sql', import.meta.url), 'utf8'))
  const call='select public.delete_business_record($1,$2,$3,$4,$5)'
  const service=(await db.query<{id:string}>("insert into public.services(organization_id,slug,name) values($1,'suppression-test','Service fictif') returning id",[organization])).rows[0]!.id
  const args=[organization,'services',service,'SUPPRIMER','Saisie de test']
  await asUser(null,()=>assert.rejects(db.query(call,args),{code:'42501'}))
  await asUser(manager,()=>assert.rejects(db.query(call,args),{code:'42501'}))
  await asUser(otherAdmin,()=>assert.rejects(db.query(call,args),{code:'42501'}))
  await asUser(admin,()=>assert.rejects(db.query(call,[organization,'services',service,'OUI','Saisie de test']),{code:'22023'}),'aal2')
  await asUser(admin,()=>assert.rejects(db.query(call,[organization,'audit_logs',service,'SUPPRIMER','Saisie de test']),{code:'22023'}),'aal2')
  const payment=(await db.query<{id:string;subscription_id:string}>("select id,subscription_id from public.payments where organization_id=$1 and refunded_payment_id is null and not exists(select 1 from public.payments r where r.refunded_payment_id=payments.id) limit 1",[organization])).rows[0]!
  await asUser(admin,()=>assert.rejects(db.query(call,[organization,'subscriptions',payment.subscription_id,'SUPPRIMER','Saisie de test']),{code:'22023'}),'aal2')
  await asUser(admin,()=>db.query(call,[organization,'payments',payment.id,'SUPPRIMER','Saisie de test']),'aal2')
  assert.equal((await db.query('select id from public.payments where id=$1',[payment.id])).rows.length,0)
  await asUser(admin,()=>db.query(call,args),'aal2')
  assert.equal((await db.query('select id from public.services where id=$1',[service])).rows.length,0)
  const group=(await db.query<{id:string}>('select id from public.service_groups where organization_id=$1 limit 1',[organization])).rows[0]!.id
  const customer=(await db.query<{id:string}>("insert into public.clients(organization_id,full_name,phone) values($1,'Abonnement fictif','699000098') returning id",[organization])).rows[0]!.id
  const sub=(await db.query<{id:string}>("insert into public.subscriptions(organization_id,client_id,group_id) values($1,$2,$3) returning id",[organization,customer,group])).rows[0]!.id
  await db.query("insert into public.subscription_periods(organization_id,group_id,subscription_id,duration_quantity,duration_unit,activation_date,expiration_date,normal_price_xaf) values($1,$2,$3,1,'month','2020-01-01','2020-02-01',2000)",[organization,group,sub])
  await asUser(admin,()=>db.query(call,[organization,'subscriptions',sub,'SUPPRIMER','Saisie de test']),'aal2')
  assert.equal((await db.query('select id from public.subscriptions where id=$1',[sub])).rows.length,0)
  assert.equal((await db.query('select id from public.subscription_periods where subscription_id=$1',[sub])).rows.length,0)
  const invited=(await db.query<{id:string;organization_id:string;auth_user_id:string}>("select id,organization_id,auth_user_id from private.independent_admins where status='active' limit 1")).rows[0]!
  const remove='select public.remove_independent_admin($1,$2,$3)'
  await asUser(invited.auth_user_id,()=>assert.rejects(db.query(remove,[invited.id,'SUPPRIMER','Compte fictif']),{code:'42501'}),'aal2')
  await asUser(admin,()=>db.query(remove,[invited.id,'SUPPRIMER','Compte fictif']),'aal2')
  await asUser(admin,()=>assert.rejects(db.query("select public.set_independent_admin_status($1,'active')",[invited.id]),{code:'22023'}),'aal2')
  assert.equal((await db.query('select id from public.clients where organization_id=$1',[invited.organization_id])).rows.length,1)
  await asUser(invited.auth_user_id,async()=>assert.equal((await db.query('select * from public.clients')).rows.length,0),'aal2')
})

test('chaque espace démarre à IVN-000001 sans partager le compteur', async () => {
  const first = await db.query<{reference:string}>('select reference from public.clients where id=$1',[client])
  assert.equal(first.rows[0]?.reference,'IVN-000001')
  const freshOrg = '00000000-1000-4000-8000-000000000099'
  await db.query("insert into public.organizations(id,slug,name) values ($1,'test-numbering','Numérotation fictive')",[freshOrg])
  await db.query("insert into public.memberships(organization_id,user_id,role) values ($1,$2,'super_admin')",[freshOrg,otherAdmin])
  await asUser(otherAdmin, async () => {
    const firstOther = await db.query<{reference:string}>(`insert into public.clients(organization_id,full_name,phone) values ($1,'Autre client test','699000001') returning reference`,[freshOrg])
    assert.equal(firstOther.rows[0]?.reference,'IVN-000001')
    const secondOther = await db.query<{reference:string}>(`insert into public.clients(organization_id,full_name,phone) values ($1,'Autre client test 2','699000099') returning reference`,[freshOrg])
    assert.equal(secondOther.rows[0]?.reference,'IVN-000002')
    await assert.rejects(db.query('select * from private.client_reference_counters'),{code:'42501'})
    assert.equal((await db.query('select * from public.clients where organization_id=$1',[organization])).rows.length,0)
  })
})
