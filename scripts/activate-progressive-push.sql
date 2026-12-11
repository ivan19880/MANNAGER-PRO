-- Narrow patches to the two existing functions. Preserve authorization, ACLs,
-- leases, row locks, rate-limit lock, ownership and existing data.
do $migration$
declare source text; updated text;
begin
  select pg_get_functiondef('private.manage_push_device(uuid,text,jsonb)'::regprocedure) into source;
  if position('Attendez une minute entre deux tests Push' in source)=0
    or position('created_at >= now() - interval ''1 minute''' in source)=0 then
    raise exception 'Unexpected test limit source';
  end if;
  updated := replace(replace(source,
    'created_at >= now() - interval ''1 minute''',
    'created_at >= now() - interval ''3 seconds'''),
    'Attendez une minute entre deux tests Push',
    'Attendez trois secondes entre deux tests Push');
  execute updated;
  select pg_get_functiondef('private.claim_push()'::regprocedure) into source;
  if position('order by p.next_attempt_at, p.id limit 8 for update of p skip locked' in source)=0 then
    raise exception 'Unexpected claim limit source';
  end if;
  execute replace(source,
    'order by p.next_attempt_at, p.id limit 8 for update of p skip locked',
    'order by p.next_attempt_at, p.id limit 15 for update of p skip locked');
  select pg_get_functiondef('private.request_push_dispatch()'::regprocedure) into source;
  if position('timeout_milliseconds := 20000' in source)=0 then
    raise exception 'Unexpected HTTP timeout source';
  end if;
  execute replace(source,'timeout_milliseconds := 20000','timeout_milliseconds := 50000');
end
$migration$;
