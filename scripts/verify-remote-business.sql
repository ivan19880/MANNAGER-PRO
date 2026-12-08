-- Only the dedicated project. Synthetic rows are rolled back.
begin;
do $$
declare
  org uuid := gen_random_uuid();
  admin uuid := gen_random_uuid();
  manager uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  service_id uuid := gen_random_uuid();
  group_id uuid := gen_random_uuid();
  plan_id uuid := gen_random_uuid();
  purchased uuid;
  customer uuid;
  period public.subscription_periods%rowtype;
  request_key uuid := gen_random_uuid();
  payment uuid;
  renewed uuid;
  draft jsonb;
begin
  insert into auth.users(id) values (admin), (manager), (outsider);
  insert into auth.sessions(id,user_id) values (admin,admin), (manager,manager), (outsider,outsider);
  insert into public.organizations (id,slug,name) values (org,'verify-'||org::text,'Contrôle transactionnel');
  insert into public.settings (organization_id) values (org);
  insert into public.memberships (organization_id,user_id,role) values (org,admin,'super_admin'), (org,manager,'manager');
  insert into public.services (id,organization_id,slug,name,available) values (service_id,org,'test','Service de test',true);
  insert into public.service_groups (id,organization_id,service_id,slug,name,distribution_authorized,available)
    values (group_id,org,service_id,'test','Groupe de test',true,true);
  insert into public.service_plans (id,organization_id,group_id,name,duration_quantity,duration_unit,price_xaf)
    values (plan_id,org,group_id,'Mois',1,'month',2000);

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', jsonb_build_object('sub',manager,'session_id',manager,'aal','aal1')::text,true);
  insert into public.clients (organization_id,full_name,phone)
    values (org,'Compte test','699123456') returning id into customer;
  begin
    insert into public.clients (organization_id,full_name,phone) values (org,'Doublon','+237 699 123 456');
    raise exception 'Doublon téléphonique accepté';
  exception when unique_violation then null;
  end;
  select public.save_subscription(org,null,customer,group_id,plan_id,1,'month','2028-01-31',null,0,2000,'open',null,null) into purchased;
  select * into strict period from public.current_subscription_periods where subscription_id=purchased;
  if period.expiration_date <> date '2028-02-29' then raise exception 'Date de fin de mois incorrecte'; end if;
  draft := jsonb_build_object('subscription_id',purchased,'period_id',period.id,'amount_xaf',2000,
    'method','cash','status','paid','occurred_at','2028-02-01T09:00:00+01:00');
  payment := public.record_payment(org,request_key,draft);
  if payment is distinct from public.record_payment(org,request_key,draft)
    or (select count(*) from public.payments where period_id=period.id) <> 1 then
    raise exception 'Paiement dupliqué';
  end if;
  begin
    perform public.record_expense(org,gen_random_uuid(),jsonb_build_object('description','Test','amount_xaf',1,'occurred_at','2028-02-01T08:00:00Z'));
    raise exception 'Dépense accessible au gestionnaire';
  exception when insufficient_privilege then null;
  end;
  renewed := public.renew_subscription(org,gen_random_uuid(),jsonb_build_object(
    'subscription_id',purchased,'previous_period_id',period.id,'previous_updated_at',period.updated_at,
    'plan_id',plan_id,'duration_quantity',1,'duration_unit','month','reactivation_date','2028-02-28',
    'renewed_at','2028-02-28T08:00:00Z','quoted_price',2000,'payment',jsonb_build_object(
      'amount_xaf',2000,'method','cash','status','paid','occurred_at','2028-02-28T08:00:00Z')));
  if not exists (select 1 from public.renewals r join public.subscription_periods p on p.id=r.period_id
    join public.payments pay on pay.period_id=p.id where r.id=renewed and r.previous_period_id=period.id
    and p.activation_date='2028-02-29' and p.expiration_date='2028-03-29' and pay.status='paid') then
    raise exception 'Renouvellement ou paiement manquant';
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub',admin,'session_id',admin,'aal','aal1')::text,true);
  perform public.record_expense(org,gen_random_uuid(),jsonb_build_object(
    'period_id',period.id,'description','Coût de test','amount_xaf',500,'occurred_at','2028-02-01T08:00:00Z'));
  if not exists(select 1 from public.expenses where period_id=period.id) then raise exception 'Dépense non visible'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub',outsider,'session_id',outsider,'aal','aal1')::text,true);
  if exists(select 1 from public.payments where organization_id=org)
    or exists(select 1 from public.current_subscription_periods where organization_id=org)
    or exists(select 1 from public.expenses where organization_id=org) then raise exception 'Fuite inter-organisations'; end if;
  execute 'reset role';
end
$$;
rollback;
select 'ok' as remote_business;
