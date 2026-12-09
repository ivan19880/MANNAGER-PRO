create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  actor uuid,
  entity text not null,
  reference text not null,
  action text not null,
  changed_fields text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_logs_history on public.audit_logs(organization_id,created_at desc);
alter table public.audit_logs enable row level security;
revoke all on public.audit_logs from public, anon, authenticated;
grant select on public.audit_logs to authenticated;
create policy administrator_audit on public.audit_logs for select to authenticated
  using (private.member_role(organization_id) = 'super_admin');

create function private.audit_business_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  record_data jsonb;
  event_action text := lower(tg_op);
  changed text[];
begin
  record_data := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  if tg_op = 'UPDATE' and tg_table_name = 'subscriptions' then
    if new.archived_at is distinct from old.archived_at then
      event_action := case when new.archived_at is null then 'unarchived' else 'archived' end;
    elsif new.administrative_status is distinct from old.administrative_status then
      event_action := new.administrative_status::text;
    end if;
  end if;
  if tg_op = 'UPDATE' and tg_table_name = 'clients' then
    if new.deleted_at is distinct from old.deleted_at then
      event_action := case when new.deleted_at is null then 'restored' else 'trashed' end;
    elsif new.archived_at is distinct from old.archived_at then
      event_action := case when new.archived_at is null then 'unarchived' else 'archived' end;
    end if;
  end if;
  if tg_op = 'UPDATE' then
    select array_agg(key order by key) into changed from jsonb_each(record_data)
    where key not in ('created_at','updated_at') and value is distinct from (to_jsonb(old)->key);
    if changed is null then return null; end if;
  end if;
  insert into public.audit_logs(organization_id,actor,entity,reference,action,changed_fields)
  values((record_data->>'organization_id')::uuid, auth.uid(),tg_table_name,
    coalesce(record_data->>'reference',record_data->>'id',record_data->>'user_id',record_data->>'organization_id'),event_action,coalesce(changed,'{}'));
  return null;
end
$$;
revoke all on function private.audit_business_event() from public, anon, authenticated;

do $$
declare entity text;
begin
  foreach entity in array array['clients','subscriptions','subscription_periods','payments','renewals','expenses',
    'services','service_groups','service_plans','service_reference_prices','promotions','settings','memberships',
    'message_templates','contact_logs','reminder_rules','reminder_overrides']
  loop
    execute format('create trigger audit_business after insert or update or delete on public.%I
      for each row execute function private.audit_business_event()',entity);
  end loop;
end
$$;

create function public.export_business_backup(org uuid) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  entity text;
  rows jsonb;
  result jsonb := jsonb_build_object('version',2,'created_at',statement_timestamp(),'data','{}'::jsonb);
begin
  if private.member_role(org) is distinct from 'super_admin'::public.member_role then
    raise exception 'Export réservé au super administrateur' using errcode='42501';
  end if;
  foreach entity in array array['clients','services','service_groups','service_plans','service_reference_prices',
    'promotions','subscriptions','subscription_periods','payments','expenses','renewals','settings','message_templates',
    'contact_logs','reminder_rules','reminder_overrides','reminders','notifications','audit_logs']
  loop
    execute format('select coalesce(jsonb_agg(to_jsonb(t)),''[]''::jsonb) from public.%I t where organization_id=$1',entity)
      into rows using org;
    result := jsonb_set(result,array['data',entity],rows);
  end loop;
  return result;
end
$$;
revoke all on function public.export_business_backup(uuid) from public, anon;
grant execute on function public.export_business_backup(uuid) to authenticated;

create function public.import_client_backup(org uuid, clients jsonb, preview boolean)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  item jsonb;
  phone text;
  country text;
  seen text[] := '{}';
  added integer := 0;
  duplicates integer := 0;
  changed integer;
begin
  if private.member_role(org) is distinct from 'super_admin'::public.member_role then
    raise exception 'Import réservé au super administrateur' using errcode='42501';
  end if;
  if jsonb_typeof(clients) is distinct from 'array' or jsonb_array_length(clients) not between 1 and 500
    or octet_length(clients::text)>1000000 or preview is null then
    raise exception 'Le fichier doit contenir entre 1 et 500 clients par import' using errcode='22023';
  end if;
  for item in select value from jsonb_array_elements(clients) loop
    country := coalesce(item->>'country','CM');
    if coalesce(length(btrim(item->>'full_name')),0) not between 1 and 150 or country !~ '^[A-Z]{2}$'
      or coalesce(length(btrim(item->>'phone')),0) not between 1 and 40
      or length(item->>'notes')>4000 or length(item->>'whatsapp')>40
      or (nullif(item->>'email','') is not null and (length(item->>'email')>254 or item->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')) then
      raise exception 'Données client invalides dans le fichier' using errcode='22023';
    end if;
    phone := private.normalize_phone(item->>'phone', country);
    perform private.normalize_phone(nullif(item->>'whatsapp',''), country);
    if phone = any(seen) or exists(select 1 from public.clients c where c.organization_id=org and c.phone_normalized=phone) then
      duplicates := duplicates + 1;
      continue;
    end if;
    seen := array_append(seen,phone);
    if not preview then
      insert into public.clients(organization_id,full_name,country,phone,whatsapp,email,notes)
      values(org,btrim(item->>'full_name'),country,item->>'phone',nullif(item->>'whatsapp',''),nullif(item->>'email',''),item->>'notes')
      on conflict (organization_id,phone_normalized) do nothing;
      get diagnostics changed = row_count;
      if changed = 0 then duplicates := duplicates + 1; continue; end if;
    end if;
    added := added + 1;
  end loop;
  return jsonb_build_object('added',added,'duplicates',duplicates);
end
$$;
revoke all on function public.import_client_backup(uuid,jsonb,boolean) from public, anon;
grant execute on function public.import_client_backup(uuid,jsonb,boolean) to authenticated;

create function public.search_audit_log(org uuid, entity_filter text, term text, row_offset integer)
returns setof public.audit_logs language sql stable security invoker set search_path = '' as $$
  select a.* from public.audit_logs a where a.organization_id = org
    and (coalesce(entity_filter,'') = '' or a.entity = entity_filter)
    and strpos(lower(concat_ws(' ',a.entity,a.action,a.reference,a.actor,a.created_at,array_to_string(a.changed_fields,' '))),lower(left(coalesce(term,''),200))) > 0
  order by a.created_at desc, a.id desc limit 51 offset greatest(row_offset,0)
$$;
revoke all on function public.search_audit_log(uuid,text,text,integer) from public,anon;
grant execute on function public.search_audit_log(uuid,text,text,integer) to authenticated;
