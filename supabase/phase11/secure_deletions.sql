-- Explicit, organization-scoped deletions; never cascade financial entries.
create function private.delete_business_record(org uuid, entity text, target uuid, phrase text, reason text)
returns void language plpgsql security definer set search_path='' as $$
declare found_id uuid; ref text;
begin
  if private.member_role(org) is distinct from 'super_admin'::public.member_role then
    raise exception 'Suppression réservée au super administrateur' using errcode='42501';
  end if;
  if phrase is distinct from 'SUPPRIMER' or reason is null or length(trim(reason)) not between 5 and 240 then
    raise exception 'Saisissez SUPPRIMER et un motif de 5 à 240 caractères' using errcode='22023';
  end if;
  if entity is null or entity not in ('subscriptions','payments','expenses','services','service_groups','service_plans','promotions') then
    raise exception 'Type de fiche non autorisé' using errcode='22023';
  end if;
  execute format('select id,coalesce(to_jsonb(t)->>''reference'',id::text) from public.%I t where organization_id=$1 and id=$2 for update',entity)
    into found_id,ref using org,target;
  if found_id is null then raise exception 'Fiche introuvable dans cet espace' using errcode='42501'; end if;
  if entity='subscriptions' then
    if exists(select 1 from public.payments where organization_id=org and subscription_id=target)
      or exists(select 1 from public.expenses e join public.subscription_periods p on (p.organization_id,p.id)=(e.organization_id,e.period_id) where p.organization_id=org and p.subscription_id=target) then
      raise exception 'Abonnement lié à des écritures financières. Traitez-les séparément ou conservez cet abonnement annulé.' using errcode='22023';
    end if;
    delete from public.notification_receipts r using public.notifications n where r.organization_id=org and (r.organization_id,r.notification_id)=(n.organization_id,n.id) and n.subscription_id=target;
    delete from public.notifications where organization_id=org and subscription_id=target;
    delete from private.notification_deliveries d using public.reminders r where d.organization_id=org and (d.organization_id,d.reminder_id)=(r.organization_id,r.id) and r.subscription_id=target;
    delete from public.reminders where organization_id=org and subscription_id=target;
    delete from public.reminder_overrides where organization_id=org and subscription_id=target;
    delete from public.renewals where organization_id=org and subscription_id=target;
    delete from public.contact_logs where organization_id=org and subscription_id=target;
    delete from private.reminder_sync_queue where organization_id=org and subscription_id=target;
    delete from public.subscription_periods where organization_id=org and subscription_id=target;
  elsif entity='payments' then
    if exists(select 1 from public.payments where organization_id=org and refunded_payment_id=target) then
      raise exception 'Un remboursement dépend de ce paiement. Traitez les écritures liées séparément.' using errcode='22023';
    end if;
    delete from public.notification_receipts r using public.notifications n where r.organization_id=org and (r.organization_id,r.notification_id)=(n.organization_id,n.id) and n.payment_id=target;
    delete from public.notifications where organization_id=org and payment_id=target;
  end if;
  begin
    execute format('delete from public.%I where organization_id=$1 and id=$2',entity) using org,target;
  exception when foreign_key_violation then
    raise exception 'Cette fiche est encore utilisée par d’autres données. Supprimez uniquement les dépendances voulues ou désactivez la fiche.' using errcode='22023';
  end;
  insert into public.audit_logs(organization_id,actor,entity,reference,action,changed_fields)
    values(org,auth.uid(),entity,ref,'suppression_confirmee',array['motif: '||trim(reason)]);
end $$;
create function public.delete_business_record(org uuid,entity text,target uuid,phrase text,reason text)
returns void language sql security invoker set search_path='' as $$ select private.delete_business_record(org,entity,target,phrase,reason) $$;
revoke all on function private.delete_business_record(uuid,text,uuid,text,text), public.delete_business_record(uuid,text,uuid,text,text) from public,anon;
grant execute on function private.delete_business_record(uuid,text,uuid,text,text), public.delete_business_record(uuid,text,uuid,text,text) to authenticated;

-- Remove an administrator's access permanently without destroying their independent business data.
alter table private.independent_admins add column removed_at timestamptz;
alter table private.platform_admin_events add column removal_reason text;
create function private.guard_removed_admin() returns trigger language plpgsql set search_path='' as $$
begin
  if old.removed_at is not null then raise exception 'Administrateur supprimé : réactivation interdite' using errcode='22023'; end if;
  return new;
end $$;
create trigger guard_removed_admin before update on private.independent_admins for each row execute function private.guard_removed_admin();
revoke all on function private.guard_removed_admin() from public,anon,authenticated;
create function private.remove_independent_admin(target uuid,phrase text,reason text)
returns void language plpgsql security definer set search_path='' as $$
declare a private.independent_admins%rowtype;
begin
  if not private.is_platform_owner() then raise exception 'Accès réservé au propriétaire' using errcode='42501'; end if;
  if phrase is distinct from 'SUPPRIMER' or reason is null or length(trim(reason)) not between 5 and 240 then
    raise exception 'Confirmation et motif requis' using errcode='22023';
  end if;
  select * into a from private.independent_admins where id=target for update;
  if not found or a.removed_at is not null then raise exception 'Administrateur introuvable' using errcode='22023'; end if;
  if a.status in ('active','suspended') then perform private.set_independent_admin_status(target,'archived');
  elsif a.status='pending' then perform private.set_independent_admin_status(target,'revoked'); end if;
  update private.independent_admins set removed_at=clock_timestamp(),updated_at=now(),session_not_before=clock_timestamp() where id=target;
  insert into private.platform_admin_events(invitation_id,actor,action,removal_reason) values(target,auth.uid(),'removed',trim(reason));
end $$;
create function public.remove_independent_admin(target uuid,phrase text,reason text)
returns void language sql security invoker set search_path='' as $$ select private.remove_independent_admin(target,phrase,reason) $$;
revoke all on function private.remove_independent_admin(uuid,text,text),public.remove_independent_admin(uuid,text,text) from public,anon;
grant execute on function private.remove_independent_admin(uuid,text,text),public.remove_independent_admin(uuid,text,text) to authenticated;
create or replace function private.platform_admin_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.is_platform_owner() then raise exception 'Accès réservé au propriétaire' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'reference',private.format_reference('ADM',a.serial+1),
    'name',a.display_name,'email',a.email,'phone',a.phone,'status',
      case when a.status='pending' and a.expires_at<=now() then 'expired' else a.status end,
    'created_at',a.created_at,'expires_at',a.expires_at,'accepted_at',a.accepted_at,'last_sign_in_at',u.last_sign_in_at,'can_reissue',a.auth_user_id is not null and a.organization_id is null)
    order by a.serial desc) from private.independent_admins a left join auth.users u on u.id=a.auth_user_id where a.removed_at is null),'[]'::jsonb);
end $$;
