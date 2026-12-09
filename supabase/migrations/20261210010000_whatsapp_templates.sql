-- Extend the existing organization-scoped tables without changing RLS.
alter table public.message_templates drop constraint message_templates_kind_check,
  add constraint message_templates_kind_check check (kind in ('reminder','expired','activation','renewal','custom'));
alter table public.contact_logs drop constraint contact_logs_kind_check,
  add constraint contact_logs_kind_check check (kind in ('reminder','expired','activation','renewal','custom'));
alter table public.settings add column whatsapp_signature text
  check (whatsapp_signature is null or length(whatsapp_signature) <= 300);
grant update (whatsapp_signature) on public.settings to authenticated;
alter table public.clients add column first_name text
  check (first_name is null or length(btrim(first_name)) between 1 and 150);
grant insert (first_name), update (first_name) on public.clients to authenticated;
create function private.clear_erased_first_name() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.erased_at is not null then new.first_name := null; end if;
  return new;
end $$;
revoke all on function private.clear_erased_first_name() from public, anon, authenticated;
create trigger clear_erased_first_name before insert or update on public.clients
for each row execute function private.clear_erased_first_name();
alter table public.clients add constraint clients_erased_first_name_check
  check (erased_at is null or first_name is null);

create function private.whatsapp_default_template(motif text) returns text
language sql immutable set search_path = '' as $$
  select case motif
    when 'reminder' then 'Bonjour [Nom du client],

Votre abonnement [Service] expire le [Date d’expiration]. Pensez à le renouveler pour éviter toute interruption.

[Signature]'
    when 'expired' then 'Bonjour [Nom du client],

Votre abonnement [Service] a expiré le [Date d’expiration]. Nous restons disponibles pour son renouvellement.

[Signature]'
    when 'activation' then 'Bonjour [Nom du client],

Votre abonnement [Service] est désormais actif jusqu’au [Date d’expiration].

Merci pour votre confiance.

[Signature]'
    when 'renewal' then 'Bonjour [Nom du client],

Votre abonnement [Service] a bien été renouvelé jusqu’au [Date d’expiration].

Merci pour votre fidélité.

[Signature]'
    when 'custom' then 'Bonjour [Nom du client],

[Signature]'
  end
$$;
revoke all on function private.whatsapp_default_template(text) from public, anon, authenticated;

-- Only byte-identical legacy defaults are replaced.
update public.message_templates t set body=private.whatsapp_default_template(t.kind)
from (values
  ('reminder','🔔 RAPPEL D’ABONNEMENT

Bonjour [Nom du client],

Votre abonnement [Service] arrivera à expiration le [Date d’expiration].

Pensez à le renouveler pour continuer à profiter de votre service sans interruption.

Merci pour votre confiance !

Streaming by Ivanovich'),
  ('expired','⚠️ ABONNEMENT EXPIRÉ

Bonjour [Nom du client],

Votre abonnement [Service] est arrivé à expiration le [Date d’expiration].

Contactez-nous pour procéder à son renouvellement.

Merci pour votre fidélité !

Streaming by Ivanovich'),
  ('activation','✅ ABONNEMENT ACTIVÉ

Bonjour [Nom du client],

Votre abonnement [Service] a bien été activé.

Durée : [Durée]
Date d’expiration : [Date d’expiration]

Merci pour votre confiance !

Streaming by Ivanovich'),
  ('renewal','✅ RENOUVELLEMENT CONFIRMÉ

Bonjour [Nom du client],

Votre abonnement [Service] a bien été renouvelé.

Nouvelle date d’expiration : [Date d’expiration].

Merci pour votre fidélité !

Streaming by Ivanovich'),
  ('reminder','Bonjour [Nom du client], votre abonnement [Service] expire le [Date d’expiration].'),
  ('expired','Bonjour [Nom du client], votre abonnement [Service] a expiré le [Date d’expiration].'),
  ('activation','Bonjour [Nom du client], votre abonnement [Service] est activé jusqu’au [Date d’expiration].'),
  ('renewal','Bonjour [Nom du client], votre abonnement [Service] est renouvelé jusqu’au [Date d’expiration].')
) as legacy(kind,body)
where t.kind=legacy.kind and t.body=legacy.body;
insert into public.message_templates(organization_id,kind,body)
select o.id,'custom',private.whatsapp_default_template('custom') from public.organizations o
on conflict (organization_id,kind) do nothing;

-- Existing invitation provisioning inserts its four models after creating the organization.
create function private.seed_whatsapp_custom() returns trigger
language plpgsql set search_path = '' as $$
begin
  insert into public.message_templates(organization_id,kind,body)
  values(new.id,'custom',private.whatsapp_default_template('custom'))
  on conflict (organization_id,kind) do nothing;
  return new;
end $$;
revoke all on function private.seed_whatsapp_custom() from public, anon, authenticated;
create trigger seed_whatsapp_custom after insert on public.organizations
for each row execute function private.seed_whatsapp_custom();

create function private.normalize_whatsapp_seed() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.kind='reminder' and new.body='Bonjour [Nom du client], votre abonnement [Service] expire le [Date d’expiration].')
     or (new.kind='expired' and new.body='Bonjour [Nom du client], votre abonnement [Service] a expiré le [Date d’expiration].')
     or (new.kind='activation' and new.body='Bonjour [Nom du client], votre abonnement [Service] est activé jusqu’au [Date d’expiration].')
     or (new.kind='renewal' and new.body='Bonjour [Nom du client], votre abonnement [Service] est renouvelé jusqu’au [Date d’expiration].') then
    new.body := case new.kind
      when 'reminder' then 'Bonjour [Nom du client],

Votre abonnement [Service] expire le [Date d’expiration]. Pensez à le renouveler pour éviter toute interruption.

[Signature]'
      when 'expired' then 'Bonjour [Nom du client],

Votre abonnement [Service] a expiré le [Date d’expiration]. Nous restons disponibles pour son renouvellement.

[Signature]'
      when 'activation' then 'Bonjour [Nom du client],

Votre abonnement [Service] est désormais actif jusqu’au [Date d’expiration].

Merci pour votre confiance.

[Signature]'
      when 'renewal' then 'Bonjour [Nom du client],

Votre abonnement [Service] a bien été renouvelé jusqu’au [Date d’expiration].

Merci pour votre fidélité.

[Signature]'
    end;
  end if;
  return new;
end $$;
revoke all on function private.normalize_whatsapp_seed() from public, anon, authenticated;
create trigger normalize_whatsapp_seed before insert on public.message_templates
for each row execute function private.normalize_whatsapp_seed();
