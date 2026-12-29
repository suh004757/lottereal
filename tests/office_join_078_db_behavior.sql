-- Synthetic data; this script is only run in a disposable cluster.
set role anon;
do $$ begin
  begin perform * from public.pf_office_join_requests; raise exception 'direct read allowed'; exception when insufficient_privilege then null; end;
  begin perform public.pf_admin_list_office_joins(); raise exception 'admin list allowed'; exception when insufficient_privilege then null; end;
  begin perform public.pf_admin_update_office_join(null,1,'checking'); raise exception 'admin update allowed'; exception when insufficient_privilege then null; end;
  begin perform public.pf_admin_forget_office_join(null,1); raise exception 'admin erase allowed'; exception when insufficient_privilege then null; end;
  begin perform public.pf_submit_office_join('합성','wrong','합성','대표','01000000000',null,'office-join-078-v2'); raise exception 'invalid format accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.pf_submit_office_join('합성','00000-2000-00000','합성','대표','01000000000',repeat('가',301),'office-join-078-v2'); raise exception 'long message accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.pf_submit_office_join('합성','00000-2000-00000','합성','대표','01000000000',null,null); raise exception 'missing consent accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.pf_submit_office_join('합성','00000-2000-00000','합성','대표','01000000000',null,'office-join-078-v1'); raise exception 'superseded consent accepted'; exception when invalid_parameter_value then null; end;
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000780',false),set_config('request.jwt.claims','{}',false) \gset
do $$ begin
  begin perform public.pf_admin_list_office_joins(0,true,true); raise exception 'ordinary member read'; exception when insufficient_privilege then null; end;
  begin perform public.pf_admin_update_office_join(null,1,'checking'); raise exception 'ordinary member update'; exception when insufficient_privilege then null; end;
  begin perform public.pf_admin_forget_office_join(null,1); raise exception 'ordinary member erase'; exception when insufficient_privilege then null; end;
end $$;
reset role;
\echo ok - privileges and validation

insert into public.pf_offices(registration_no,office_name,address,representative,registered_phone,
  documents_checked_by,documents_checked_at,representative_checked_by,representative_checked_at,created_by)
select '00000-2000-00000','합성','합성 소재지','합성','02-000-0000', actor,now(),actor,now(),actor
from (values ('00000000-0000-4000-8000-000000000780'::uuid)) f(actor);
set role anon;
do $$ begin
  assert public.pf_submit_office_join('합성 사무소','00000-2000-00000','합성 신청인','대표','(010) 0000-0000','합성 메모','office-join-078-v2');
  assert public.pf_submit_office_join('다른 값','00000-2000-00000','합성','중개보조원','01000000000',null,'office-join-078-v2');
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.pf_office_join_requests)=1;
  assert (select count(*) from public.pf_request_watch_events where event_kind='office_join_request' and source_id is null)=1;
  assert (select office_name='합성 사무소' and role='대표' from public.pf_office_join_requests);
end $$;
\echo ok - identical receipt, no duplicate row or alert, registered office accepted

set role service_role;
do $$ declare batch jsonb; begin
  batch := public.pf_request_watch_batch_078(now()-interval '1 hour',null,'owner');
  assert batch->'counts'->'office_join_request'='1'::jsonb and batch->'details'='[]'::jsonb;
  assert not (public.pf_request_watch_batch(now()-interval '1 hour',null,'owner')->'counts' ? 'office_join_request');
  assert not (public.pf_request_watch_batch_078((batch->>'fence_at')::timestamptz,null,'owner')->'counts' ? 'office_join_request');
end $$;
reset role;
\echo ok - alert counts only, cursor and legacy batch compatible

set role authenticated;
select set_config('request.jwt.claims','{"app_metadata":{"role":"admin"}}',false) \gset
do $$ declare target uuid; begin
  assert public.pf_admin_list_office_joins(0,true)='1'::jsonb;
  assert public.pf_admin_list_office_joins(0,true,true)='0'::jsonb;
  assert public.pf_admin_list_office_joins(p_finished_only=>true)='[]'::jsonb;
  select (public.pf_admin_list_office_joins()->0->>'id')::uuid into target;
  begin perform public.pf_admin_forget_office_join(target,1); raise exception 'active application erased'; exception when object_not_in_prerequisite_state then null; end;
  begin perform public.pf_admin_update_office_join(target,1,'invited'); raise exception 'unchecked invite'; exception when invalid_parameter_value then null; end;
  assert public.pf_admin_update_office_join(target,1,'checking','합성 확인');
  assert public.pf_submit_office_join('합성','00000-2000-00000','합성','대표','01000000000',null,'office-join-078-v2');
  begin perform public.pf_admin_update_office_join(target,1,'declined'); raise exception 'stale update'; exception when serialization_failure then null; end;
  assert public.pf_admin_update_office_join(target,2,'invited');
  assert public.pf_admin_list_office_joins(0,true)='0'::jsonb;
  assert public.pf_admin_list_office_joins(0,true,true)='1'::jsonb;
  assert public.pf_admin_list_office_joins(p_finished_only=>true)->0->>'phone'='01000000000';
  begin perform public.pf_admin_forget_office_join(target,2); raise exception 'stale erase'; exception when serialization_failure then null; end;
  assert public.pf_admin_forget_office_join(target,3);
  begin perform public.pf_admin_forget_office_join(target,4); raise exception 'repeat erase'; exception when serialization_failure then null; end;
  assert public.pf_admin_list_office_joins()='[]'::jsonb;
  assert public.pf_admin_list_office_joins(0,true,true)='0'::jsonb;
end $$;
reset role;
do $$ begin
  assert (select status='invited' and revision=4 and forgotten_at is not null and handled_at is not null and
    handled_by='00000000-0000-4000-8000-000000000780' and phone is null and request.applicant_name is null and request.admin_note is null
    and request.message is null and request.office_name is null and request.registration_no is null and request.role is null from public.pf_office_join_requests request);
end $$;
\echo ok - transitions, revision checks, count and manual redaction

set role anon;
do $$ declare n integer; begin
  for n in 1..3 loop
    assert public.pf_submit_office_join('합성','00000-2000-'||lpad(n::text,5,'0'),'합성','대표','01000000000',null,'office-join-078-v2');
  end loop;
  begin perform public.pf_submit_office_join('합성','00000-2000-00004','합성','대표','01000000000',null,'office-join-078-v2'); raise exception 'phone cap missing'; exception when raise_exception then if sqlerrm<>'office application limit' then raise; end if; end;
  for n in 5..30 loop
    assert public.pf_submit_office_join('합성','00000-2000-'||lpad(n::text,5,'0'),'합성','대표','01000000'||lpad(n::text,3,'0'),null,'office-join-078-v2');
  end loop;
  begin perform public.pf_submit_office_join('합성','00000-2000-00031','합성','대표','01000000031',null,'office-join-078-v2'); raise exception 'global cap missing'; exception when raise_exception then if sqlerrm<>'office application limit' then raise; end if; end;
  assert public.pf_submit_office_join('합성','00000-2000-00005','합성','대표','01000000005',null,'office-join-078-v2');
end $$;
reset role;
\echo ok - daily phone cap, hourly global cap, duplicates at cap

set role authenticated;
do $$ declare target uuid; begin
  select (public.pf_admin_list_office_joins()->0->>'id')::uuid into target;
  assert public.pf_admin_update_office_join(target,1,'declined');
  assert public.pf_admin_list_office_joins(0,true,true)='1'::jsonb;
  assert public.pf_admin_list_office_joins(p_finished_only=>true)->0->>'status'='declined';
  assert public.pf_admin_forget_office_join(target,2);
  assert public.pf_admin_list_office_joins(0,true,true)='0'::jsonb;
  assert public.pf_admin_list_office_joins(p_finished_only=>true)='[]'::jsonb;
end $$;
reset role;
\echo ok - declined requests remain in the cleanup queue until manually erased

create temp table snapshot as select * from public.pf_office_join_requests;
\ir ../docs/platform/rollback-078-office-join.sql
do $$ begin
  assert to_regprocedure('public.pf_admin_list_office_joins(integer,boolean,boolean)') is null;
  assert to_regprocedure('public.pf_submit_office_join(text,text,text,text,text,text,text)') is null;
  assert not exists(select * from snapshot except select * from public.pf_office_join_requests);
  assert not exists(select * from public.pf_office_join_requests except select * from snapshot);
  assert not exists(select from public.pf_request_watch_events where event_kind='office_join_request');
end $$;
\ir ../docs/platform/apply-078-office-join.sql
\ir ../docs/platform/verify-078-office-join.sql
do $$ begin
  assert not exists(select * from snapshot except select * from public.pf_office_join_requests);
  assert not exists(select * from public.pf_office_join_requests except select * from snapshot);
end $$;
\echo ok - rollback and reapply preserve requests
