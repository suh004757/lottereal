\echo ok - default disabled and structural verification
insert into public.property_listings(id,address) values ('00000000-0000-4000-8000-000000000741','시험동 99999-741');
insert into public.pf_listing_verifications(listing_id,tier,intake_channel,listing_scope,transaction_type,legal_display,verification_evidence,verified_by)
values ('00000000-0000-4000-8000-000000000741','owner_listed','전화','exclusive','전세',
 '{"location":"시험동 99999-741","deposit":12300}', '{}', '00000000-0000-4000-8000-000000000742');
update public.pf_visit_config set enabled=true where singleton;
set role anon;
do $$
begin
  begin perform from public.pf_visit_requests; raise exception 'raw select allowed'; exception when insufficient_privilege then null; end;
  begin update public.pf_visit_requests set revision=0 where false; raise exception 'raw update allowed'; exception when insufficient_privilege then null; end;
  begin perform public.pf_admin_list_visits(); raise exception 'admin list allowed'; exception when insufficient_privilege then null; end;
  assert public.pf_visit_status_read('not-a-token') is null;
  assert public.pf_visit_status_read(repeat('1',64)) is null;
end $$;
\echo ok - anonymous denial and unknown token
select (statement_timestamp() at time zone 'Asia/Seoul')::date + 1 as first_day,
       (statement_timestamp() at time zone 'Asia/Seoul')::date + 14 as last_day \gset
select public.pf_submit_visit_with_status('00000000-0000-4000-8000-000000000741',array[:'first_day'::date,:'last_day'::date],
 array['afternoon'],'빨리','01000000741','집보기시험','visit-074-v1')->>'token' as token \gset
select set_config('test.visit_token',:'token',false) as setup \gset
do $$
declare token text:=current_setting('test.visit_token'); state jsonb;
  day date:=(clock_timestamp() at time zone 'Asia/Seoul')::date;
  item uuid:='00000000-0000-4000-8000-000000000741';
begin
  state:=public.pf_visit_status_read(token);
  assert state->>'status'='new' and state->>'dong'='시험동' and not state ?| array['phone','name'] and not state::text like '%99999-741%';
  assert public.pf_submit_visit_with_status(item,array[day+1],array['morning'],'빨리','01000000741',null,'visit-074-v1') = '{"token":null}';
  begin perform public.pf_submit_visit_with_status(item,array[day],array['morning'],'빨리','01000000741',null,'visit-074-v1');
    raise exception 'today accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.pf_submit_visit_with_status(item,array[day+15],array['morning'],'빨리','01000000741',null,'visit-074-v1');
    raise exception 'outside window accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.pf_submit_visit_with_status(item,array[day+1,day+1],array['morning'],'빨리','01000000741',null,'visit-074-v1');
    raise exception 'duplicates accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.pf_submit_visit_with_status(item,array[day+1],array['morning'],'빨리','bad',null,'visit-074-v1');
    raise exception 'bad phone accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.pf_submit_visit_with_status(item,array[day+1],array['morning'],'빨리','01000000741',null,'old');
    raise exception 'old consent accepted'; exception when invalid_parameter_value then null; end;
  state:=public.pf_visit_status_change(token,0,'reschedule',array[day+2],array['evening']);
  assert state->>'revision'='1' and state->'times'='["evening"]'::jsonb;
end $$;
\echo ok - valid submission, duplicate suppression, input validation and date changes
reset role;
-- Use the actual existing phone claim, with a disposable recipient and device.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000742',false),
       set_config('request.jwt.claims','{"app_metadata":{"role":"admin"}}',false) \gset
update public.pf_phone_config set enabled=true;
insert into public.pf_alert_recipients(label,display_name,status) values('visitfixture','Fixture','disconnected');
select public.pf_phone_admin_link('visitfixture')->>'token' as phone_token \gset
select public.pf_phone_register(:'phone_token','https://fcm.googleapis.com/test/visit074','B'||repeat('A',86),repeat('A',22)) as registration \gset
update public.pf_phone_devices set cursor_at=(select event_at-interval '1 microsecond' from public.pf_request_watch_events where event_kind='visit_request');
set role service_role;
do $$ declare claim jsonb; begin
  select counts into strict claim from public.pf_phone_claim();
  assert claim='{"visit_request":1}'::jsonb, format('unexpected claim counts: %s',claim);
  assert (select test_due and counts='{}'::jsonb from public.pf_phone_claim());
  assert not exists(select from public.pf_phone_claim());
end $$;
reset role;
\echo ok - existing phone cursor claims one count only
set role authenticated;
do $$
declare state jsonb; row jsonb; token text:=current_setting('test.visit_token');
begin
  assert public.pf_admin_visit_today()='[1,0]'::jsonb;
  row:=public.pf_admin_list_visits()->0;
  assert row->>'phone'='01000000741' and row->>'name'='집보기시험' and not row ? 'token_hash';
  begin perform public.pf_admin_update_visit((row->>'id')::uuid,0,(row->'preferred_days'->>0)::date,'evening',null);
    raise exception 'stale revision accepted'; exception when serialization_failure then null; end;
  assert public.pf_admin_update_visit((row->>'id')::uuid,1,(row->'preferred_days'->>0)::date,'evening',null);
  state:=public.pf_visit_status_read(token);
  assert state->>'status'='confirmed' and state->>'agreed_time'='evening';
end $$;
reset role;
begin;
update public.pf_visit_requests set agreed_day=(clock_timestamp() at time zone 'Asia/Seoul')::date-1 where status='confirmed';
set local role authenticated;
do $$ begin
  begin perform public.pf_admin_update_visit((public.pf_admin_list_visits()->0->>'id')::uuid,2,null,null,'owner');
    raise exception 'past appointment cancelled'; exception when serialization_failure then null; end;
end $$;
rollback;
set role authenticated;
do $$
declare token text:=current_setting('test.visit_token'); row jsonb:=public.pf_admin_list_visits()->0;
  id uuid:=(row->>'id')::uuid; day date:=(row->>'agreed_day')::date; state jsonb;
begin
  begin perform public.pf_admin_update_visit(id,1,null,null,'owner');
    raise exception 'stale cancellation accepted'; exception when serialization_failure then null; end;
  begin perform public.pf_admin_update_visit(id,2,day,'evening',null);
    raise exception 'direct reconfirmation accepted'; exception when invalid_parameter_value then null; end;
  assert public.pf_admin_update_visit(id,2,null,null,'owner');
  state:=public.pf_visit_status_read(token);
  assert state->>'status'='declined' and state->>'reason'='owner' and state->>'revision'='3'
    and state->>'agreed_day' is null and state->>'agreed_time' is null and not state ? 'name';
  assert public.pf_visit_status_change(token,3,'reschedule',array[day],array['morning'])->>'status'='new';
  assert public.pf_admin_update_visit(id,4,null,null,'traded');
  assert public.pf_visit_status_read(token)->>'reason'='traded';
end $$;
reset role;
do $$ begin
  assert (select array_agg(event order by id) from public.pf_visit_audit)=array['submitted','rescheduled','confirmed','declined','rescheduled','declined'];
  assert (select count(*) from public.pf_visit_audit where actor is not null)=3;
  assert exists(select from public.pf_visit_audit where event='declined' and actor='00000000-0000-4000-8000-000000000742'
    and details->>'reason'='owner' and details->>'previous_time'='evening' and details->>'previous_day' is not null);
  assert not exists(select from public.pf_visit_audit where details ? 'name' or details::text like '%집보기시험%');
  assert (select closed_at is null from public.property_listings where id='00000000-0000-4000-8000-000000000741');
end $$;
\echo ok - broker cancellation, blocked stale and past actions, and history without name
update public.property_listings set closed_at=clock_timestamp() where id='00000000-0000-4000-8000-000000000741';
set role anon;
do $$
declare day date:=(clock_timestamp() at time zone 'Asia/Seoul')::date;
begin
  assert public.pf_visit_status_read(current_setting('test.visit_token'))->>'available'='false';
  begin perform public.pf_submit_visit_with_status('00000000-0000-4000-8000-000000000741',array[day+1],array['morning'],'빨리','01000000742',null,'visit-074-v1');
    raise exception 'closed listing accepted'; exception when object_not_in_prerequisite_state then null; end;
  assert public.pf_visit_status_change(current_setting('test.visit_token'),5,'cancel',null,null)->>'status'='cancelled';
end $$;
reset role;
\echo ok - closed listing suppressed and old request retained
set role authenticated;
do $$ begin
  begin perform public.pf_admin_update_visit((public.pf_admin_list_visits()->0->>'id')::uuid,6,null,null,'owner');
    raise exception 'broker overwrote customer cancellation'; exception when serialization_failure then null; end;
end $$;
reset role;
\echo ok - broker cannot overwrite a customer cancellation even with current revision
