begin;
do $$ declare n bigint; begin
  assert has_function_privilege('anon','public.pf_count_seek_source(text,text)','execute');
  assert not has_table_privilege('anon','public.pf_seek_source_daily','select,insert,update,delete');
  assert not has_table_privilege('authenticated','public.pf_seek_source_daily','select,insert,update,delete');
  assert (select relrowsecurity and relforcerowsecurity from pg_class where oid='public.pf_seek_source_daily'::regclass);
  select coalesce(sum(requests),0) into n from public.pf_seek_source_daily;
  perform public.pf_count_seek_source(repeat('0',64),'zigbang');
  perform public.pf_count_seek_source('x','zigbang');
  assert (select coalesce(sum(requests),0) from public.pf_seek_source_daily)=n, 'unknown link counted';
end $$;
rollback;
