-- Disposable fixtures only; leave the preceding rehearsal data intact.
begin;
update public.property_listings set closed_at=null where id='00000000-0000-4000-8000-000000000741';
insert into public.pf_visit_requests(id,listing_id,created_at,changed_at,transaction_type,preferred_days,preferred_times,
  phone,privacy_version,token_hash,status,agreed_day,agreed_time)
select ('00000000-0000-4000-8000-00000000075'||n)::uuid,'00000000-0000-4000-8000-000000000741',
  statement_timestamp()-interval '60 days',statement_timestamp()-make_interval(hours=>age),'전세',array[day],array['morning'],
  '0100000075'||n,'visit-074-v1',sha256(convert_to(repeat(n::text,64),'UTF8')),status,
  case when status='confirmed' then day end,case when status='confirmed' then 'morning' end
from (values (1,696,'confirmed'),(2,720,'confirmed'),(3,744,'new')) v(n,age,status)
cross join lateral (select (statement_timestamp() at time zone 'Asia/Seoul')::date+1 as day) d;
create temp table retention_before as
  select id,to_jsonb(r)-array['phone','token_hash','forgotten_at'] as retained, phone,token_hash
  from public.pf_visit_requests r where phone like '0100000075%';

do $$ begin
  begin update public.pf_visit_requests set phone=null where phone='01000000751';
    raise exception 'active phone became optional'; exception when check_violation then null; end;
  begin update public.pf_visit_requests set token_hash=null where phone='01000000751';
    raise exception 'active token became optional'; exception when check_violation then null; end;
end $$;
set local role anon;
do $$ begin
  begin perform public.pf_visit_forget(); raise exception 'anon forget allowed'; exception when insufficient_privilege then null; end;
  assert public.pf_visit_status_read(repeat('1',64))->>'status'='confirmed';
  assert public.pf_visit_status_read(repeat('2',64)) is null;
  assert public.pf_visit_status_read(repeat('3',64)) is null;
  assert public.pf_visit_status_change(repeat('2',64),0,'cancel',null,null) is null;
end $$;
set local role authenticated;
do $$ begin
  begin perform public.pf_visit_forget(true); raise exception 'admin forget allowed'; exception when insufficient_privilege then null; end;
  assert (select array_agg(row->>'phone' order by row->>'phone') from jsonb_array_elements(public.pf_admin_list_visits()) row)
    = array['01000000741','01000000751'];
  assert public.pf_admin_visit_today()='[0,0]'::jsonb;
  begin perform public.pf_admin_update_visit('00000000-0000-4000-8000-000000000752',0,null,null,'owner');
    raise exception 'expired appointment edited'; exception when serialization_failure then null; end;
end $$;
reset role;
\echo ok - 29-day request visible; 30-day boundary and older hidden before cleanup; access denied

set local role service_role;
do $$ begin
  assert public.pf_visit_forget()=2;
  assert public.pf_visit_forget(null)=2;
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.pf_visit_requests where phone like '0100000075%' and forgotten_at is null)=3;
end $$;
set local role service_role;
do $$ begin
  assert public.pf_visit_forget(true)=2;
  assert public.pf_visit_forget(true)=0;
  assert public.pf_visit_forget()=0;
end $$;
reset role;
do $$ begin
  assert (select count(*) from retention_before b join public.pf_visit_requests r using(id)
    where b.retained=to_jsonb(r)-array['phone','token_hash','forgotten_at'])=3;
  assert (select count(*) from retention_before b join public.pf_visit_requests r using(id)
    where r.phone is null and r.token_hash is null and r.forgotten_at>=r.changed_at+interval '720 hours')=2;
  assert exists(select from retention_before b join public.pf_visit_requests r using(id)
    where r.phone='01000000751' and r.phone=b.phone and r.token_hash=b.token_hash and r.forgotten_at is null);
  begin update public.pf_visit_requests set phone='01000000752' where id='00000000-0000-4000-8000-000000000752';
    raise exception 'forgotten row took a phone'; exception when check_violation then null; end;
end $$;
\echo ok - dry run only counts; cleanup removes contact and token once and preserves statistics

set local role authenticated;
do $$ begin
  assert (select array_agg(row->>'phone' order by row->>'phone') from jsonb_array_elements(public.pf_admin_list_visits()) row)
    = array['01000000741','01000000751'];
end $$;
set local role anon;
do $$
declare item uuid:='00000000-0000-4000-8000-000000000741'; day date:=(clock_timestamp() at time zone 'Asia/Seoul')::date+1;
begin
  assert public.pf_visit_status_read(repeat('2',64)) is null;
  assert public.pf_submit_visit_with_status(item,array[day],array['morning'],'01000000751','visit-074-v1') = '{"token":null}';
  assert public.pf_submit_visit_with_status(item,array[day],array['morning'],'01000000752','visit-074-v1')->>'token' is not null;
end $$;
rollback;
\echo ok - forgotten requests stay out of lists and do not block a new request
