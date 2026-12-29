-- Synthetic rows and documentation-only addresses (RFC 5737).
insert into public.property_listings(id,address,closed_at)
select md5('fixture-080-'||i)::uuid,'시험동 '||i,case when i=61 then now() end from generate_series(1,62) i;
insert into public.pf_listing_verifications(listing_id,tier,intake_channel,listing_scope,transaction_type,legal_display,verification_evidence,verified_by)
select md5('fixture-080-'||i)::uuid,'owner_listed','전화','exclusive','전세',
 '{"location":"시험동","deposit":12300}', '{}', '00000000-0000-4000-8000-000000000080'
from generate_series(1,61) i;
set role anon;
set request.headers='{"x-forwarded-for":"192.0.2.1","user-agent":"Synthetic browser"}';
do $$ begin
  perform public.pf_count_event('visit',null,'google');
  begin perform public.pf_admin_site_counts(7); raise exception 'anon admin RPC allowed'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.pf_site_seen; raise exception 'anon private read allowed'; exception when insufficient_privilege then null; end;
end $$;
set request.headers='{"cf-connecting-ip":"192.0.2.1","user-agent":"Googlebot"}';
do $$ begin perform public.pf_count_event('visit',null,'google'); end $$;
reset role;
set role anon;
set request.headers='{"cf-connecting-ip":"192.0.2.7","user-agent":"Mozilla/5.0 HeadlessChrome/143.0"}';
do $$ begin perform public.pf_count_event('visit',null,'google'); end $$;
reset role;
do $$ begin assert not exists (select from public.pf_site_daily); end $$;
\echo ok - missing CF header, robots and anonymous permissions

set role anon;
set request.headers='{"cf-connecting-ip":"192.0.2.1","user-agent":"Synthetic browser"}';
do $$ begin
  perform public.pf_count_event('phone',md5('fixture-080-61')::uuid::text,'naver');
  perform public.pf_count_event('listing',md5('fixture-080-62')::uuid::text,'naver');
  perform public.pf_count_event('visit','invalid','google');
  perform public.pf_count_event('garbage',null,'google');
  perform public.pf_count_event('visit',null,'garbage');
  perform public.pf_count_event('visit',null,'google');
  perform public.pf_count_event('visit',null,'naver');
  for i in 1..60 loop perform public.pf_count_event('listing',md5('fixture-080-'||i)::uuid::text,'google'); end loop;
  perform public.pf_count_event('phone',null,'google');
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.pf_site_seen)=60;
  assert (select sum(hits) from public.pf_site_daily)=60;
  assert (select hits from public.pf_site_daily where event='visit' and source='google')=1;
  assert (select sum(hits) from public.pf_site_daily where event='listing')=59;
  assert not exists (select from public.pf_site_daily where event='phone' or source='naver');
end $$;
\echo ok - dedup across source, missing and closed listings, 60-slot cap

create temp table old_secret as select salt from public.pf_site_day_secret;
update public.pf_site_day_secret set day=day-1;
update public.pf_site_daily set day=day-7;
set role anon;
-- An uncountable first call also rotates the previous day.
set request.headers='{}';
do $$ begin perform public.pf_count_event('visit',null,'google'); end $$;
reset role;
do $$ begin
  assert not exists (select from public.pf_site_seen);
  assert (select day from public.pf_site_day_secret)=(statement_timestamp() at time zone 'Asia/Seoul')::date;
  assert (select salt from public.pf_site_day_secret)<>(select salt from old_secret);
  assert (select sum(hits) from public.pf_site_daily)=60;
end $$;
set role anon;
set request.headers='{"cf-connecting-ip":"192.0.2.1","user-agent":"Synthetic browser"}';
do $$ begin
  perform public.pf_count_event('visit',null,'google');
  for i in 1..12 loop perform public.pf_count_event('listing',md5('fixture-080-'||i)::uuid::text,'google'); end loop;
end $$;
reset role;
insert into public.pf_seek_source_daily values ((now() at time zone 'Asia/Seoul')::date,'villa',2);
insert into public.pf_seek_requests(created_at,transaction_type,places,budget_manwon,rooms,move_in,needs,phone,privacy_consent_version)
values (now(),'전세',array['잠실동'],10000,'1개','빨리','{}','01000000080','seek-2026-12-27'),
       (now()-interval '7 days','전세',array['잠실동'],10000,'1개','빨리','{}','01000000081','seek-2026-12-27');
insert into public.pf_listing_requests(transaction_type,property_type,address_text,district,deposit_manwon,owner_name,owner_phone,owner_role,privacy_consent,brokerage_consent)
values ('전세','아파트','시험 주소 80','시험동',12300,'시험 신청자','01000000080','소유자',true,true);
insert into public.pf_visit_requests(listing_id,transaction_type,preferred_days,preferred_times,phone,privacy_version,token_hash)
values (md5('fixture-080-1')::uuid,'전세',array[current_date+1],array['morning'],'01000000080','visit-074-v1',sha256('synthetic only'::bytea));
set role authenticated;
set request.jwt.claim.sub='00000000-0000-4000-8000-000000000080';
set request.jwt.claims='{}';
do $$ begin
  begin perform public.pf_admin_site_counts(7); raise exception 'member admin RPC allowed'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.pf_site_daily; raise exception 'member table read allowed'; exception when insufficient_privilege then null; end;
end $$;
set request.jwt.claims='{"app_metadata":{"role":"admin"}}';
do $$ declare r jsonb;
begin
  perform public.pf_count_event('phone',null,'google'); -- excluded admin
  r := public.pf_admin_site_counts(7);
  assert r#>'{events,visit}'='{"current":1,"previous":1}'::jsonb;
  assert r#>'{sources,google,listing}'='{"current":12,"previous":59}'::jsonb;
  assert r#>>'{seek_sources,villa,current}'='2';
  assert r->'requests'='{"seek":{"current":1,"previous":1},"owner":{"current":1,"previous":0},"viewing":{"current":1,"previous":0}}'::jsonb;
  assert not r->'events' ? 'phone';
  assert jsonb_array_length(r->'listings')=10;
  assert public.pf_admin_site_counts(28)#>'{events,visit}'='{"current":2,"previous":0}'::jsonb;
  begin perform public.pf_admin_site_counts(14); raise exception 'invalid period allowed'; exception when invalid_parameter_value then null; end;
end $$;
reset role;
\echo ok - day rotation, comparison windows, source, ranking and admin checks
\ir ../docs/platform/rollback-080-site-counts.sql
do $$ begin
  assert to_regclass('public.pf_site_daily') is null and to_regclass('public.pf_site_seen') is null and to_regclass('public.pf_site_day_secret') is null;
  assert to_regprocedure('public.pf_count_event(text,text,text)') is null and to_regprocedure('public.pf_admin_site_counts(integer)') is null;
  assert (select requests from public.pf_seek_source_daily where source='villa')=2;
end $$;
\ir ../docs/platform/apply-080-site-counts.sql
\ir ../docs/platform/verify-080-site-counts.sql
\echo ok - rollback leaves 079 unchanged and 080 reapplies
