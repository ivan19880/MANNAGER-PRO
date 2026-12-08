-- Restrict direct invocation of the platform event trigger on hosted projects.
do $$
begin
  if exists (
    select 1 from pg_proc p join pg_event_trigger e on e.evtfoid = p.oid
    where p.oid = to_regprocedure('public.rls_auto_enable()')
      and p.prorettype = 'event_trigger'::regtype and e.evtname = 'ensure_rls'
  ) then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end
$$;
