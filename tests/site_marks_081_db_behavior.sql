set role anon;
set request.headers='{"cf-connecting-ip":"192.0.2.81","user-agent":"Synthetic browser"}';
do $$ begin
  perform public.pf_count_event('visit',null,'google');
  begin perform public.pf_admin_site_marks(true); raise exception 'anon allowed'; exception when insufficient_privilege then null; end;
end $$;
set role authenticated;
set request.jwt.claim.sub='00000000-0000-4000-8000-000000000081';
set request.jwt.claims='{}';
do $$ begin
  begin perform public.pf_admin_site_marks(true); raise exception 'member allowed'; exception when insufficient_privilege then null; end;
end $$;
set request.jwt.claims='{"app_metadata":{"role":"admin"}}';
do $$ begin assert public.pf_admin_site_marks()=0; assert public.pf_admin_site_marks(true)=0; end $$;
reset role;
do $$ begin assert (select count(*) from public.pf_site_seen)=1; assert (select count(*) from public.pf_site_day_secret)=1; end $$;
update public.pf_site_day_secret set day=day-1 where true;
set role authenticated;
do $$ begin assert public.pf_admin_site_marks()=1; assert public.pf_admin_site_marks(null)=1; end $$;
reset role;
do $$ begin assert (select count(*) from public.pf_site_seen)=1; end $$;
set role authenticated;
do $$ begin assert public.pf_admin_site_marks(true)=0; assert public.pf_admin_site_marks()=0; end $$;
reset role;
do $$ begin
  assert not exists (select from public.pf_site_seen); assert not exists (select from public.pf_site_day_secret);
  assert (select sum(hits) from public.pf_site_daily)=1;
end $$;
set request.jwt.claims='{}';
set request.jwt.claim.sub='';
set role anon;
do $$ begin perform public.pf_count_event('visit',null,'google'); end $$;
reset role;
do $$ begin assert (select sum(hits) from public.pf_site_daily)=2; end $$;
\ir ../docs/platform/rollback-081-site-marks.sql
do $$ begin assert to_regprocedure('public.pf_admin_site_marks(boolean)') is null; assert (select sum(hits) from public.pf_site_daily)=2; end $$;
\ir ../docs/platform/apply-081-site-marks.sql
\ir ../docs/platform/verify-081-site-marks.sql
\echo ok - today kept, yesterday cleared only by an administrator, totals unchanged
