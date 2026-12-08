create schema private;
revoke all on schema private from public;
grant usage on schema private to authenticated;
alter default privileges in schema private revoke execute on functions from public;

create type public.member_role as enum ('super_admin', 'manager');
create type public.duration_unit as enum ('day', 'week', 'month', 'year');

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name text not null check (length(trim(name)) between 1 and 150),
  created_at timestamptz not null default now()
);

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (length(trim(display_name)) between 1 and 150),
  created_at timestamptz not null default now()
);

create table public.memberships (
  organization_id uuid not null references public.organizations(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.member_role not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create index memberships_user_idx on public.memberships (user_id, organization_id) where active;

-- The owner reads Auth factors and memberships; the caller can only resolve their own access.
create function private.member_role(target_organization uuid)
returns public.member_role language sql stable security definer set search_path = ''
as $$
  select m.role from public.memberships m
  where m.organization_id = target_organization and m.user_id = (select auth.uid())
    and m.active and exists (
      select 1 from auth.sessions s where s.id = (select (auth.jwt()->>'session_id')::uuid)
        and s.user_id = m.user_id
    ) and (
      (select auth.jwt()->>'aal') = 'aal2'
      or not exists (
        select 1 from auth.mfa_factors f
        where f.user_id = m.user_id and f.status = 'verified'
      )
    )
$$;
revoke all on function private.member_role(uuid) from public;
grant execute on function private.member_role(uuid) to authenticated;

create table public.settings (
  organization_id uuid primary key references public.organizations(id),
  time_zone text not null default 'Africa/Douala',
  currency char(3) not null default 'XAF' check (currency ~ '^[A-Z]{3}$'),
  language text not null default 'fr',
  updated_at timestamptz not null default now()
);

create function private.validate_time_zone() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.time_zone) then
    raise exception 'Fuseau horaire invalide' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger validate_time_zone before insert or update of time_zone on public.settings
for each row execute function private.validate_time_zone();

create sequence private.client_reference;
create sequence private.subscription_reference;

create function private.format_reference(prefix text, number bigint)
returns text language sql immutable set search_path = '' as $$
  select prefix || '-' || lpad(number::text, greatest(6, length(number::text)), '0')
$$;

create function private.assign_reference() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'clients' then
    new.reference := private.format_reference('IVN', nextval('private.client_reference'));
  else
    new.reference := private.format_reference('SUB', nextval('private.subscription_reference'));
  end if;
  return new;
end
$$;

-- Cameroonian national numbers are accepted; other countries require an international prefix.
create function private.normalize_phone(input text, country text) returns text
language plpgsql immutable strict set search_path = '' as $$
declare
  normalized text := regexp_replace(input, '[[:space:]().-]', '', 'g');
begin
  if normalized like '00%' then
    normalized := '+' || substr(normalized, 3);
  elsif country = 'CM' and normalized ~ '^[26][0-9]{8}$' then
    normalized := '+237' || normalized;
  elsif country = 'CM' and normalized ~ '^237[26][0-9]{8}$' then
    normalized := '+' || normalized;
  end if;
  if normalized !~ '^\+[1-9][0-9]{6,14}$' or
     (normalized like '+237%' and normalized !~ '^\+237[26][0-9]{8}$') then
    raise exception 'Numéro de téléphone invalide' using errcode = '22023';
  end if;
  return normalized;
end
$$;
grant execute on function private.normalize_phone(text, text) to authenticated;

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  reference text not null unique,
  full_name text not null check (length(trim(full_name)) between 1 and 150),
  country char(2) not null default 'CM' check (country ~ '^[A-Z]{2}$'),
  phone text not null check (length(phone) <= 40),
  phone_normalized text generated always as (private.normalize_phone(phone, country::text)) stored,
  whatsapp text check (length(whatsapp) <= 40),
  whatsapp_normalized text generated always as (private.normalize_phone(whatsapp, country::text)) stored,
  email text check (length(email) <= 254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  notes text check (length(notes) <= 4000),
  archived_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, phone_normalized)
);
revoke all on function private.assign_reference() from public, anon, authenticated;

create trigger assign_client_reference before insert on public.clients
for each row execute function private.assign_reference();

create table public.services (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  slug text not null check (slug ~ '^[a-z0-9-]+$'),
  name text not null check (length(trim(name)) between 1 and 150),
  description text,
  category text,
  logo_path text,
  available boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, slug),
  unique (organization_id, id)
);

create table public.service_groups (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  service_id uuid not null,
  slug text not null check (slug ~ '^[a-z0-9-]+$'),
  name text not null check (length(trim(name)) between 1 and 150),
  license_type text not null default 'commercial'
    check (license_type in ('commercial', 'educational', 'other')),
  distribution_authorized boolean not null default false,
  available boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (not available or (license_type = 'commercial' and distribution_authorized)),
  unique (organization_id, service_id, slug),
  unique (organization_id, id),
  foreign key (organization_id, service_id) references public.services(organization_id, id)
);

create table public.service_plans (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  group_id uuid not null,
  name text not null check (length(trim(name)) between 1 and 150),
  duration_quantity integer not null check (duration_quantity between 1 and 36500),
  duration_unit public.duration_unit not null,
  price_xaf bigint not null check (price_xaf between 0 and 999999999999),
  available boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, group_id, id),
  unique (organization_id, group_id, name),
  foreign key (organization_id, group_id) references public.service_groups(organization_id, id)
);

-- Reference prices on the parent service do not publish a sellable plan in a subgroup.
create table public.service_reference_prices (
  organization_id uuid not null,
  service_id uuid not null,
  duration_quantity integer not null check (duration_quantity between 1 and 36500),
  duration_unit public.duration_unit not null,
  price_xaf bigint not null check (price_xaf between 0 and 999999999999),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id, service_id, duration_quantity, duration_unit),
  foreign key (organization_id, service_id) references public.services(organization_id, id)
);

create table public.promotions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  group_id uuid not null,
  plan_id uuid not null,
  price_xaf bigint not null check (price_xaf between 0 and 999999999999),
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (organization_id, group_id, plan_id)
    references public.service_plans(organization_id, group_id, id)
);
create index promotions_plan_idx on public.promotions (organization_id, group_id, plan_id, starts_at);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  reference text not null unique,
  client_id uuid not null,
  group_id uuid not null,
  administrative_status text not null default 'open'
    check (administrative_status in ('open', 'suspended', 'cancelled')),
  notes text check (length(notes) <= 4000),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, group_id, id),
  foreign key (organization_id, client_id) references public.clients(organization_id, id),
  foreign key (organization_id, group_id) references public.service_groups(organization_id, id)
);
create index subscriptions_client_idx on public.subscriptions (organization_id, client_id);
create index subscriptions_group_idx on public.subscriptions (organization_id, group_id);
create trigger assign_subscription_reference before insert on public.subscriptions
for each row execute function private.assign_reference();

create table public.subscription_periods (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  group_id uuid not null,
  subscription_id uuid not null,
  plan_id uuid,
  duration_quantity integer not null check (duration_quantity between 1 and 36500),
  duration_unit public.duration_unit not null,
  activation_date date not null,
  expiration_date date not null check (expiration_date >= activation_date),
  normal_price_xaf bigint not null check (normal_price_xaf between 0 and 999999999999),
  discount_xaf bigint not null default 0 check (discount_xaf between 0 and normal_price_xaf),
  final_price_xaf bigint generated always as (normal_price_xaf - discount_xaf) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, subscription_id, id),
  foreign key (organization_id, group_id, subscription_id)
    references public.subscriptions(organization_id, group_id, id),
  foreign key (organization_id, group_id, plan_id)
    references public.service_plans(organization_id, group_id, id)
);
create index periods_subscription_idx on public.subscription_periods (organization_id, subscription_id, activation_date);
create index periods_expiration_idx on public.subscription_periods (organization_id, expiration_date);

create table public.reminder_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  days_before integer not null check (days_before between 0 and 3660),
  local_time time(0) not null check (local_time < time '24:00'),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, days_before, local_time),
  unique (organization_id, id)
);

create table public.reminders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  subscription_id uuid not null,
  period_id uuid not null,
  rule_id uuid not null,
  expiration_date date not null,
  scheduled_at timestamptz not null,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, period_id, rule_id, expiration_date, scheduled_at),
  foreign key (organization_id, subscription_id, period_id)
    references public.subscription_periods(organization_id, subscription_id, id),
  foreign key (organization_id, rule_id) references public.reminder_rules(organization_id, id)
);
create index reminders_due_idx on public.reminders (scheduled_at) where cancelled_at is null;

-- Push endpoints and delivery state remain outside the Data API.
create table private.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id uuid not null,
  endpoint text not null unique check (endpoint ~ '^https://' and length(endpoint) <= 4096),
  p256dh text not null check (length(p256dh) between 1 and 200),
  auth_key text not null check (length(auth_key) between 1 and 100),
  hide_details boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, user_id) references public.memberships(organization_id, user_id)
    on delete cascade
);

create table private.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  reminder_id uuid not null,
  device_id uuid not null,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'accepted', 'failed', 'cancelled')),
  attempts smallint not null default 0 check (attempts between 0 and 10),
  next_attempt_at timestamptz not null default now(),
  lease_until timestamptz,
  accepted_at timestamptz,
  error_code text check (length(error_code) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, reminder_id, device_id),
  foreign key (organization_id, reminder_id) references public.reminders(organization_id, id),
  foreign key (organization_id, device_id) references private.push_subscriptions(organization_id, id)
    on delete cascade
);
create index notification_deliveries_due_idx on private.notification_deliveries (next_attempt_at)
  where status in ('pending', 'processing');

create function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := statement_timestamp();
  return new;
end;
$$;

do $$
declare table_name text;
begin
  foreach table_name in array array['settings', 'clients', 'services', 'service_groups', 'service_plans',
      'service_reference_prices', 'promotions', 'subscriptions', 'subscription_periods', 'reminder_rules'] loop
    execute format('create trigger touch_updated_at before update on public.%I
      for each row execute function private.touch_updated_at()', table_name);
  end loop;
end;
$$;

-- Explicit grants keep API access independent of Supabase project defaults.
do $$
declare table_name text;
begin
  foreach table_name in array array['organizations', 'profiles', 'memberships', 'settings', 'clients',
    'services', 'service_groups', 'service_plans', 'service_reference_prices', 'promotions', 'subscriptions',
    'subscription_periods', 'reminder_rules', 'reminders'] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on public.%I from public, anon, authenticated', table_name);
    execute format('grant select on public.%I to authenticated', table_name);
  end loop;
  foreach table_name in array array['settings', 'clients', 'services', 'service_groups', 'service_plans', 'service_reference_prices',
    'promotions', 'subscriptions', 'subscription_periods', 'reminder_rules', 'reminders'] loop
    execute format('create policy member_read on public.%I for select to authenticated
      using (private.member_role(organization_id) is not null)', table_name);
  end loop;
  foreach table_name in array array['services', 'service_groups', 'service_plans', 'service_reference_prices', 'promotions', 'reminder_rules'] loop
    execute format('create policy administrator_insert on public.%I for insert to authenticated
      with check (private.member_role(organization_id) = ''super_admin'')', table_name);
    execute format('create policy administrator_update on public.%I for update to authenticated
      using (private.member_role(organization_id) = ''super_admin'')
      with check (private.member_role(organization_id) = ''super_admin'')', table_name);
  end loop;
end;
$$;

create policy organization_member_read on public.organizations for select to authenticated
  using (private.member_role(id) is not null);
create policy own_membership_read on public.memberships for select to authenticated
  using (user_id = (select auth.uid()) and private.member_role(organization_id) is not null);
create policy own_profile_read on public.profiles for select to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.memberships));
create policy administrator_settings_update on public.settings for update to authenticated
  using (private.member_role(organization_id) = 'super_admin')
  with check (private.member_role(organization_id) = 'super_admin');
create policy member_client_insert on public.clients for insert to authenticated
  with check (private.member_role(organization_id) is not null);
create policy member_client_update on public.clients for update to authenticated
  using (private.member_role(organization_id) is not null and deleted_at is null)
  with check (private.member_role(organization_id) is not null and deleted_at is null);

grant update (language, currency, time_zone) on public.settings to authenticated;
grant insert (organization_id, full_name, country, phone, whatsapp, email, notes) on public.clients to authenticated;
grant update (full_name, country, phone, whatsapp, email, notes, archived_at) on public.clients to authenticated;
grant insert (organization_id, slug, name, description, category, logo_path, available) on public.services to authenticated;
grant update (slug, name, description, category, logo_path, available) on public.services to authenticated;
grant insert (organization_id, service_id, slug, name, license_type, distribution_authorized, available) on public.service_groups to authenticated;
grant update (slug, name, license_type, distribution_authorized, available) on public.service_groups to authenticated;
grant insert (organization_id, group_id, name, duration_quantity, duration_unit, price_xaf, available) on public.service_plans to authenticated;
grant update (name, duration_quantity, duration_unit, price_xaf, available) on public.service_plans to authenticated;
grant insert (organization_id, service_id, duration_quantity, duration_unit, price_xaf) on public.service_reference_prices to authenticated;
grant update (price_xaf) on public.service_reference_prices to authenticated;
grant insert (organization_id, group_id, plan_id, price_xaf, starts_at, ends_at, enabled) on public.promotions to authenticated;
grant update (price_xaf, starts_at, ends_at, enabled) on public.promotions to authenticated;
grant insert (organization_id, days_before, local_time, enabled) on public.reminder_rules to authenticated;
grant update (days_before, local_time, enabled) on public.reminder_rules to authenticated;
alter table private.push_subscriptions enable row level security;
alter table private.notification_deliveries enable row level security;

insert into public.organizations (slug, name) values ('streaming-by-ivanovich', 'Streaming by Ivanovich');
insert into public.settings (organization_id) select id from public.organizations;
insert into public.reminder_rules (organization_id, days_before, local_time)
  select id, days, time '09:00' from public.organizations cross join (values (7), (2), (0)) offsets(days);

insert into public.services (organization_id, slug, name, category)
select o.id, catalog.slug, catalog.name, catalog.category
from public.organizations o cross join (values
  ('netflix', 'Netflix Premium', 'Vidéo'),
  ('prime-video', 'Amazon Prime Video', 'Vidéo'),
  ('spotify', 'Spotify Premium', 'Musique'),
  ('apple-music', 'Apple Music', 'Musique'),
  ('crunchyroll', 'Crunchyroll Mega Fan', 'Vidéo'),
  ('canva', 'Canva Pro', 'Création')
) catalog(slug, name, category);

insert into public.service_groups (organization_id, service_id, slug, name)
select organization_id, id, 'standard', name
from public.services where slug <> 'netflix';

insert into public.service_reference_prices (organization_id, service_id, duration_quantity, duration_unit, price_xaf)
select organization_id, id, months, 'month', price
from public.services cross join (values (1, 2000), (3, 5500), (6, 10000), (12, 19500)) rates(months, price)
where slug = 'netflix';
insert into public.service_groups (organization_id, service_id, slug, name)
select organization_id, id, variant.slug, variant.name
from public.services cross join (values ('partage', 'Netflix Partagé'), ('prive', 'Netflix Privé')) variant(slug, name)
where public.services.slug = 'netflix';

insert into public.service_plans (organization_id, group_id, name, duration_quantity, duration_unit, price_xaf)
select g.organization_id, g.id, duration.months || ' mois', duration.months, 'month',
  case s.slug when 'crunchyroll' then duration.crunchyroll when 'canva' then duration.canva else duration.standard end
from public.service_groups g join public.services s on (s.organization_id, s.id) = (g.organization_id, g.service_id)
cross join (values (1, 2000, 2500, 2000), (3, 5500, 6500, 5000),
                   (6, 10000, 13000, 10000), (12, 19500, 20500, 13000)) duration(months, standard, crunchyroll, canva)
where g.slug = 'standard';
