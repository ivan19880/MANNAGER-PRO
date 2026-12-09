create table public.message_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  kind text not null check (kind in ('reminder','expired','activation','renewal')),
  body text not null check (length(btrim(body)) between 1 and 3000),
  updated_at timestamptz not null default now(),
  unique (organization_id, kind)
);
create trigger touch_updated_at before update on public.message_templates
for each row execute function private.touch_updated_at();

create table public.contact_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  subscription_id uuid not null,
  kind text not null check (kind in ('reminder','expired','activation','renewal')),
  actor uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  foreign key (organization_id, subscription_id) references public.subscriptions(organization_id, id)
);
create index contact_logs_history on public.contact_logs(organization_id, subscription_id, created_at desc);
alter table public.message_templates enable row level security;
alter table public.contact_logs enable row level security;
revoke all on public.message_templates, public.contact_logs from public, anon, authenticated;
grant select on public.message_templates, public.contact_logs to authenticated;
grant insert (organization_id, subscription_id, kind) on public.contact_logs to authenticated;
grant insert (organization_id,kind,body), update (body) on public.message_templates to authenticated;
create policy member_read on public.message_templates for select to authenticated
  using (private.member_role(organization_id) is not null);
create policy admin_template on public.message_templates for all to authenticated
  using (private.member_role(organization_id) = 'super_admin')
  with check (private.member_role(organization_id) = 'super_admin');
create policy member_read on public.contact_logs for select to authenticated
  using (private.member_role(organization_id) is not null);
create policy member_contact on public.contact_logs for insert to authenticated
  with check (actor = (select auth.uid()) and private.member_role(organization_id) is not null);

insert into public.message_templates (organization_id, kind, body)
select o.id, t.kind, t.body from public.organizations o cross join (values
('reminder', E'🔔 RAPPEL D’ABONNEMENT\n\nBonjour [Nom du client],\n\nVotre abonnement [Service] arrivera à expiration le [Date d’expiration].\n\nPensez à le renouveler pour continuer à profiter de votre service sans interruption.\n\nMerci pour votre confiance !\n\nStreaming by Ivanovich'),
('expired', E'⚠️ ABONNEMENT EXPIRÉ\n\nBonjour [Nom du client],\n\nVotre abonnement [Service] est arrivé à expiration le [Date d’expiration].\n\nContactez-nous pour procéder à son renouvellement.\n\nMerci pour votre fidélité !\n\nStreaming by Ivanovich'),
('activation', E'✅ ABONNEMENT ACTIVÉ\n\nBonjour [Nom du client],\n\nVotre abonnement [Service] a bien été activé.\n\nDurée : [Durée]\nDate d’expiration : [Date d’expiration]\n\nMerci pour votre confiance !\n\nStreaming by Ivanovich'),
('renewal', E'✅ RENOUVELLEMENT CONFIRMÉ\n\nBonjour [Nom du client],\n\nVotre abonnement [Service] a bien été renouvelé.\n\nNouvelle date d’expiration : [Date d’expiration].\n\nMerci pour votre fidélité !\n\nStreaming by Ivanovich')
) t(kind,body);
