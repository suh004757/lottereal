-- Synthetic disposable-cluster data only. Row IDs end in the fixture index.
insert into public.property_listings(id,address) values ('00000000-0000-4000-8000-000000000750','시험동 99999-750');
insert into public.pf_listing_verifications(listing_id,tier,intake_channel,listing_scope,transaction_type,legal_display,verification_evidence,verified_by)
values ('00000000-0000-4000-8000-000000000750','owner_listed','전화','exclusive','전세',
 '{"location":"시험동 99999-750","deposit":12300}', '{}', '00000000-0000-4000-8000-000000000740');
insert into public.pf_visit_requests(id,listing_id,created_at,changed_at,transaction_type,preferred_days,preferred_times,
  phone,privacy_version,token_hash,status,agreed_day,agreed_time,reason)
select ('00000000-0000-4000-8000-00000000075'||n)::uuid,'00000000-0000-4000-8000-000000000750',
 statement_timestamp()-interval '40 days',statement_timestamp()-make_interval(hours=>age),'전세',array[today+delta],array['morning'],
 '0100000075'||n,'visit-074-v1',sha256(convert_to(repeat(n::text,64),'UTF8')),status,
 case when status='confirmed' then today+delta end,case when status='confirmed' then 'morning' end,
 case when status='declined' then 'owner' end
from (values (1,48,'new',0),(2,48,'confirmed',0),(3,720,'new',-20),(4,48,'new',-1),
 (5,48,'confirmed',-1),(6,48,'cancelled',0),(7,744,'declined',-20),(8,48,'declined',0),(9,48,'confirmed',1)) v(n,age,status,delta)
cross join lateral (select (statement_timestamp() at time zone 'Asia/Seoul')::date as today) d;
create temp table snapshot as select id,to_jsonb(r)-array['phone','token_hash','forgotten_at','revision'] as stats from public.pf_visit_requests r;
\ir ../docs/platform/apply-075-manual-visit-forget.sql
\ir ../docs/platform/verify-075-manual-visit-forget.sql

do $$ begin
  assert not public.pf_visit_enabled();
  assert (select count(*) from public.pf_visit_requests where phone is not null and token_hash is not null)=9;
end $$;
\echo ok - disabled switch and data unchanged on apply; grants verified

set role anon;
do $$ begin
  begin perform public.pf_admin_forget_visit(null,0); raise exception 'anon allowed'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000740',false),set_config('request.jwt.claims','{}',false) \gset
do $$ begin
  begin perform public.pf_admin_forget_visit('00000000-0000-4000-8000-000000000753',0);
    raise exception 'member allowed'; exception when insufficient_privilege then null; end;
end $$;
reset role;
\echo ok - anonymous and ordinary logged-in members denied

-- Exercise public expiration locally while keeping the production default untouched.
update public.pf_visit_config set enabled=true where singleton;
set role authenticated;
select set_config('request.jwt.claims','{"app_metadata":{"role":"admin"}}',false) \gset
do $$
declare row jsonb; n integer; id uuid;
begin
  assert public.pf_admin_visit_today()='[1,1,2]'::jsonb;
  assert jsonb_array_length(public.pf_admin_list_visits())=9;
  row:=public.pf_admin_list_visits()->2;
  assert row->>'phone'='01000000753' and row->>'can_forget'='true' and row->>'forget_review_due'='true';
  assert public.pf_visit_status_read(repeat('3',64)) is null;
  assert public.pf_visit_status_read(repeat('5',64))->>'status'='confirmed';
  foreach n in array array[1,2,9] loop
    id:=('00000000-0000-4000-8000-00000000075'||n)::uuid;
    begin perform public.pf_admin_forget_visit(id,0);
      raise exception 'active request forgotten'; exception when object_not_in_prerequisite_state then null; end;
  end loop;
  begin perform public.pf_admin_forget_visit('00000000-0000-4000-8000-000000000753',1);
    raise exception 'stale revision accepted'; exception when serialization_failure then null; end;
  foreach n in array array[3,4,5,6,7,8] loop
    id:=('00000000-0000-4000-8000-00000000075'||n)::uuid;
    assert public.pf_admin_forget_visit(id,0);
    begin perform public.pf_admin_forget_visit(id,1);
      raise exception 'repeated forget accepted'; exception when serialization_failure then null; end;
  end loop;
  assert public.pf_visit_status_read(repeat('5',64)) is null;
  assert public.pf_admin_visit_today()='[1,1,0]'::jsonb;
  assert jsonb_array_length(public.pf_admin_list_visits())=3;
end $$;
reset role;
\echo ok - Seoul dates, expiration, revisions, visibility and review count

do $$ begin
  assert (select count(*) from snapshot s join public.pf_visit_requests r using(id)
    where s.stats=to_jsonb(r)-array['phone','token_hash','forgotten_at','revision'])=9;
  assert (select count(*) from public.pf_visit_requests where forgotten_at is not null and phone is null and token_hash is null and revision=1)=6;
  assert (select count(*) from public.pf_visit_audit where event='forgotten' and by_staff and details='{}'::jsonb)=6;
end $$;
\echo ok - erased values only; stats and anonymized audit retained

\ir ../docs/platform/rollback-075-manual-visit-forget.sql
set role authenticated;
do $$ begin
  assert public.pf_admin_visit_today()='[1,1]'::jsonb;
  assert not (public.pf_admin_list_visits()->0 ? 'can_forget');
  assert to_regprocedure('public.pf_admin_forget_visit(uuid,integer)') is null;
  assert has_function_privilege('service_role','public.pf_visit_forget(boolean)','EXECUTE');
end $$;
reset role;
\ir ../docs/platform/apply-075-manual-visit-forget.sql
\ir ../docs/platform/verify-075-manual-visit-forget.sql
do $$ begin
  assert public.pf_visit_enabled();
  assert (select count(*) from public.pf_visit_requests where forgotten_at is not null and phone is null and token_hash is null)=6;
  assert (select count(*) from public.pf_visit_audit where event='forgotten')=6;
end $$;
\echo ok - rollback and reapply preserve data and never restore forgotten information
