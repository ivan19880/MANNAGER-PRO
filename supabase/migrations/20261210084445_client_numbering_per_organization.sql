-- Client numbering is scoped to each organization. The UUID and all foreign keys
-- remain unchanged. A retained, permanently anonymized record is not a live client.
lock table public.clients in access exclusive mode;

create table private.client_reference_counters (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  last_number bigint not null check (last_number >= 0)
);
alter table private.client_reference_counters enable row level security;
revoke all on private.client_reference_counters from public, anon, authenticated;

create temporary table client_renumbering on commit drop as
select id, organization_id, reference as previous_reference,
  case when erased_at is not null then 'ANON-' || id::text
    else private.format_reference('IVN', row_number() over (
      partition by organization_id, (erased_at is not null)
      order by (deleted_at is not null), created_at, id
    )) end as new_reference
from public.clients;

alter table public.clients drop constraint clients_reference_key;
update public.clients c set reference = r.new_reference
from client_renumbering r where c.id = r.id and c.organization_id = r.organization_id
  and c.reference is distinct from r.new_reference;
alter table public.clients add constraint clients_organization_reference_key unique (organization_id, reference);

-- Keep the old audit events intact and explicitly record old-to-new mapping.
insert into public.audit_logs(organization_id, actor, entity, reference, action, changed_fields)
select organization_id, auth.uid(), 'clients', new_reference,
  'renumbered_from_' || previous_reference, array['reference']
from client_renumbering where new_reference is distinct from previous_reference;

insert into private.client_reference_counters(organization_id, last_number)
select organization_id, count(*) filter (where erased_at is null)
from public.clients group by organization_id;

create or replace function private.assign_reference() returns trigger
language plpgsql security definer set search_path = '' as $function$
declare number bigint;
begin
  if tg_table_name = 'clients' then
    if new.erased_at is not null then
      new.reference := 'ANON-' || new.id::text;
    else
      insert into private.client_reference_counters(organization_id,last_number)
        values (new.organization_id,1)
        on conflict (organization_id) do update set last_number = private.client_reference_counters.last_number + 1
        returning last_number into number;
      new.reference := private.format_reference('IVN', number);
    end if;
  else
    new.reference := private.format_reference('SUB', nextval('private.subscription_reference'));
  end if;
  return new;
end
$function$;
revoke all on function private.assign_reference() from public, anon, authenticated;

-- The old global sequence is deliberately retained for backwards migration history.
