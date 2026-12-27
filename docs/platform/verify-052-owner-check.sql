-- Verify 052 in an isolated database: structure first, rolled-back behavior second.
begin;
set transaction read only;
set local statement_timeout = '30s';
do $$
declare fn regprocedure; public_fns regprocedure[] := array[
  'public.pf_owner_check_enabled()'::regprocedure,
  'public.pf_owner_check_read(text)'::regprocedure,
  'public.pf_owner_check_answer(text,text,integer,integer)'::regprocedure
]; admin_fns regprocedure[] := array[
  'public.pf_admin_owner_check_issue(uuid)'::regprocedure,
  'public.pf_admin_owner_check_cancel(uuid)'::regprocedure,
  'public.pf_admin_owner_check_sent(uuid)'::regprocedure,
  'public.pf_admin_owner_check_list()'::regprocedure,
  'public.pf_admin_owner_check_review(uuid,integer,text)'::regprocedure
];
begin
  assert not public.pf_owner_check_enabled(), '052 default must be off';
  assert (select bool_and(c.relrowsecurity and c.relforcerowsecurity)
    from pg_catalog.pg_class c where c.oid=any(array[
      'public.pf_owner_check_config'::regclass,'public.pf_owner_check_links'::regclass,
      'public.pf_owner_check_responses'::regclass,'public.pf_owner_confirmations'::regclass])),
    '052 private tables must force RLS';
  assert not exists(select from unnest(array['anon','authenticated','service_role']) r
    cross join unnest(array['public.pf_owner_check_config','public.pf_owner_check_links',
      'public.pf_owner_check_responses','public.pf_owner_confirmations']) t
    where has_table_privilege(r,t,'select,insert,update,delete')), '052 private table privilege leaked';
  foreach fn in array public_fns loop
    assert has_function_privilege('anon',fn,'execute') and has_function_privilege('authenticated',fn,'execute')
      and not has_function_privilege('service_role',fn,'execute'), '052 public RPC grant differs';
  end loop;
  foreach fn in array admin_fns loop
    assert not has_function_privilege('anon',fn,'execute') and has_function_privilege('authenticated',fn,'execute')
      and not has_function_privilege('service_role',fn,'execute'), '052 admin RPC grant differs';
  end loop;
  assert (select p.proargnames[1:p.pronargs] from pg_catalog.pg_proc p
    where p.oid='public.pf_owner_check_answer(text,text,integer,integer)'::regprocedure)
      = array['p_token','p_answer','p_amount','p_monthly'], '052 public answer parameter names differ';
  assert (select p.proargnames[1:p.pronargs] from pg_catalog.pg_proc p
    where p.oid='public.pf_admin_owner_check_review(uuid,integer,text)'::regprocedure)
      = array['p_id','p_version','p_action'], '052 admin review parameter names differ';
  assert not exists(select from pg_catalog.pg_attribute where attrelid='public.pf_owner_check_links'::regclass
    and attname ~ 'token' and attname<>'token_hash' and not attisdropped), '052 plaintext token column exists';
end $$;
commit;
select '052 owner check structure verify: ok' as result;

begin;
set local statement_timeout = '30s';
select set_config('verify052.actor','00000000-0000-4000-8000-000000000052',true);
insert into public.property_listings(id,title,price,deposit,monthly_rent,property_type)
values
 ('00000000-0000-4000-8000-000000000152','합성 매매',120000,null,null,'매매'),
 ('00000000-0000-4000-8000-000000000252','합성 구형 월세',50,1000,null,'월세'),
 ('00000000-0000-4000-8000-000000000352','합성 모호 월세',51,1000,50,'월세'),
 ('00000000-0000-4000-8000-000000000452','합성 전세',50000,null,null,'전세');
insert into public.pf_listing_verifications(id,listing_id,tier,transaction_type,legal_display,verified_by,intake_channel,verification_evidence)
values
 ('10000000-0000-4000-8000-000000000152','00000000-0000-4000-8000-000000000152','owner_listed','매매','{"price":120000}',current_setting('verify052.actor')::uuid,'전화','{}'),
 ('10000000-0000-4000-8000-000000000252','00000000-0000-4000-8000-000000000252','owner_listed','월세','{"deposit":1000,"rent":50}',current_setting('verify052.actor')::uuid,'전화','{}'),
 ('10000000-0000-4000-8000-000000000452','00000000-0000-4000-8000-000000000452','owner_listed','전세','{"deposit":50000}',current_setting('verify052.actor')::uuid,'전화','{}');

set local role anon;
do $$ begin
  assert public.pf_owner_check_read(repeat('a',64)) is null;
  begin perform * from public.pf_owner_check_links; raise exception '052 anon private read succeeded';
  exception when insufficient_privilege then null; end;
  begin perform public.pf_admin_owner_check_list(); raise exception '052 anon admin RPC succeeded';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('verify052.actor'),
  'app_metadata',jsonb_build_object('role','member'))::text,true);
set local role authenticated;
do $$ begin
  begin perform public.pf_admin_owner_check_list(); raise exception '052 member admin RPC succeeded';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('verify052.actor'),
  'app_metadata',jsonb_build_object('role','admin'))::text,true);
set local role authenticated;
do $$ begin
  begin perform public.pf_admin_owner_check_issue('00000000-0000-4000-8000-000000000152');
    raise exception '052 issue succeeded while disabled'; exception when sqlstate '55000' then null; end;
end $$;
reset role;
update public.pf_owner_check_config set enabled=true;

set local role authenticated;
do $$ declare issued jsonb;
begin
  begin perform public.pf_admin_owner_check_issue('00000000-0000-4000-8000-000000000352');
    raise exception '052 ambiguous legacy/new rent was issued'; exception when invalid_parameter_value then null; end;
  issued:=public.pf_admin_owner_check_issue('00000000-0000-4000-8000-000000000152');
  assert issued->>'token' ~ '^[0-9a-f]{64}$' and (issued->>'id')::uuid is not null;
  perform set_config('verify052.sale_token',issued->>'token',true);
  perform set_config('verify052.sale_link',issued->>'id',true);
  assert public.pf_admin_owner_check_sent((issued->>'id')::uuid);
end $$;
reset role;

do $$ begin
  assert not exists(select from public.pf_owner_check_links where octet_length(token_hash)<>32);
  assert not exists(select from public.pf_owner_check_links where encode(token_hash,'hex')=current_setting('verify052.sale_token'));
  assert (select sent_at is not null from public.pf_owner_check_links where id=current_setting('verify052.sale_link')::uuid);
  assert (select expires_at-issued_at=interval '14 days' from public.pf_owner_check_links where id=current_setting('verify052.sale_link')::uuid);
end $$;

-- Issuance alone does not start the reminder clock; only recorded sends do.
update public.pf_owner_check_links set sent_at=statement_timestamp()-interval '3 days 1 minute'
 where id=current_setting('verify052.sale_link')::uuid;
do $$ declare task jsonb;
begin
  select x into strict task from jsonb_array_elements(public.pf_admin_owner_check_list()->'tasks') x
    where x->>'id'=current_setting('verify052.sale_link');
  assert task->>'overdue'='true' and task->>'answer' is null and task->>'version'='0';
  assert public.pf_admin_owner_check_review(current_setting('verify052.sale_link')::uuid,0,'ignore');
  assert not exists(select from jsonb_array_elements(public.pf_admin_owner_check_list()->'tasks') x
    where x->>'id'=current_setting('verify052.sale_link'));
end $$;

set local role anon;
do $$ declare j jsonb;
begin
  j:=public.pf_owner_check_read(current_setting('verify052.sale_token'));
  assert (select count(*) from jsonb_object_keys(j))=8;
  assert j=jsonb_build_object('title','합성 매매','transaction_type','매매','amount',120000,'monthly',null,
    'answer',null,'suggested_amount',null,'suggested_monthly',null,'remaining',3);
  begin perform public.pf_owner_check_answer(current_setting('verify052.sale_token'),'price',130000,10);
    raise exception '052 sale monthly suggestion accepted'; exception when invalid_parameter_value then null; end;
  j:=public.pf_owner_check_answer(current_setting('verify052.sale_token'),'available',null,null);
  assert j->>'answer'='available' and j->>'remaining'='2';
end $$;
reset role;
select set_config('verify052.first_confirmed',(select max(confirmed_at)::text from public.pf_owner_confirmations
  where listing_id='00000000-0000-4000-8000-000000000152'),true);

-- Rotation invalidates the old token but does not erase its independent confirmation.
set local role authenticated;
do $$ declare issued jsonb;
begin
  issued:=public.pf_admin_owner_check_issue('00000000-0000-4000-8000-000000000152');
  perform set_config('verify052.sale_token2',issued->>'token',true);
  perform set_config('verify052.sale_link2',issued->>'id',true);
end $$;
reset role;
set local role anon;
do $$ begin
  assert public.pf_owner_check_read(current_setting('verify052.sale_token')) is null;
  perform public.pf_owner_check_answer(current_setting('verify052.sale_token2'),'available',null,null);
end $$;
reset role;
do $$ begin
  assert not exists(select from jsonb_array_elements(public.pf_admin_owner_check_list()->'tasks') x
    where x->>'id'=current_setting('verify052.sale_link2')), '052 available answer became staff work';
end $$;
set local role anon;
do $$ begin
  perform public.pf_owner_check_answer(current_setting('verify052.sale_token2'),'price',130000,null);
end $$;
reset role;
do $$ declare j jsonb; task jsonb;
begin
  j:=public.pf_admin_owner_check_list();
  assert (select count(*) from jsonb_object_keys(j))=2;
  assert (select (x->>'owner_confirmed_at')::timestamptz=current_setting('verify052.first_confirmed')::timestamptz
    from jsonb_array_elements(j->'listings') x where x->>'listing_id'='00000000-0000-4000-8000-000000000152'),
    '052 negative correction did not restore pre-answer freshness';
  select x into strict task from jsonb_array_elements(j->'tasks') x
    where x->>'id'=current_setting('verify052.sale_link2');
  assert (select count(*) from jsonb_object_keys(task))=8;
  assert task->>'answer'='price' and task->>'amount'='130000' and task->>'version'='2';
end $$;

-- Version gate, ignore, then a new accepted response reopens review.
set local role authenticated;
do $$ begin
  assert not public.pf_admin_owner_check_review(current_setting('verify052.sale_link2')::uuid,1,'ignore');
  assert not public.pf_admin_owner_check_review(current_setting('verify052.sale_link2')::uuid,2,'apply_price');
  assert public.pf_admin_owner_check_review(current_setting('verify052.sale_link2')::uuid,2,'ignore');
end $$;
reset role;
set local role anon;
do $$ begin perform public.pf_owner_check_answer(current_setting('verify052.sale_token2'),'closed',null,null); end $$;
reset role;
set local role authenticated;
do $$ begin
  assert public.pf_admin_owner_check_review(current_setting('verify052.sale_link2')::uuid,3,'apply_closed');
end $$;
reset role;
do $$ begin
  assert (select closed_at is not null from public.property_listings where id='00000000-0000-4000-8000-000000000152');
  assert (select cancelled_at is not null from public.pf_owner_check_links where id=current_setting('verify052.sale_link2')::uuid);
  assert public.pf_owner_check_read(current_setting('verify052.sale_token2')) is null;
end $$;

-- Legacy rent payload, attempt cap, cross-listing isolation, explicit expiry/cancel.
set local role authenticated;
do $$ declare issued jsonb;
begin
  issued:=public.pf_admin_owner_check_issue('00000000-0000-4000-8000-000000000252');
  perform set_config('verify052.rent_token',issued->>'token',true);
  perform set_config('verify052.rent_link',issued->>'id',true);
  issued:=public.pf_admin_owner_check_issue('00000000-0000-4000-8000-000000000452');
  perform set_config('verify052.other_token',issued->>'token',true);
  perform set_config('verify052.other_link',issued->>'id',true);
end $$;
reset role;
set local role anon;
do $$ declare j jsonb;
begin
  j:=public.pf_owner_check_read(current_setting('verify052.rent_token'));
  assert j->>'transaction_type'='월세' and j->>'amount'='1000' and j->>'monthly'='50';
  perform public.pf_owner_check_answer(current_setting('verify052.rent_token'),'price',1100,55);
  perform public.pf_owner_check_answer(current_setting('verify052.rent_token'),'available',null,null);
  j:=public.pf_owner_check_answer(current_setting('verify052.rent_token'),'closed',null,null);
  assert j->>'remaining'='0';
  assert public.pf_owner_check_answer(current_setting('verify052.rent_token'),'available',null,null) is null;
  assert (public.pf_owner_check_read(current_setting('verify052.other_token'))->>'title')='합성 전세';
end $$;
reset role;
do $$ begin
  assert (select count(*)=3 from public.pf_owner_check_responses where link_id=current_setting('verify052.rent_link')::uuid);
  assert not exists(select from public.pf_owner_check_responses where link_id=current_setting('verify052.other_link')::uuid);
end $$;
update public.pf_owner_check_links set issued_at=clock_timestamp()-interval '8 days',
  expires_at=clock_timestamp()-interval '1 day'
 where id=current_setting('verify052.other_link')::uuid;
set local role anon;
do $$ begin assert public.pf_owner_check_read(current_setting('verify052.other_token')) is null; end $$;
reset role;
set local role authenticated;
do $$ declare issued jsonb;
begin
  issued:=public.pf_admin_owner_check_issue('00000000-0000-4000-8000-000000000452');
  perform set_config('verify052.cancel_token',issued->>'token',true);
  assert public.pf_admin_owner_check_cancel('00000000-0000-4000-8000-000000000452');
  assert not public.pf_admin_owner_check_cancel('00000000-0000-4000-8000-000000000452');
end $$;
reset role;
set local role anon;
do $$ begin assert public.pf_owner_check_read(current_setting('verify052.cancel_token')) is null; end $$;
reset role;

-- Unpublishing revokes a live link and staff freshness remains untouched.
set local role authenticated;
do $$ declare issued jsonb;
begin
  issued:=public.pf_admin_owner_check_issue('00000000-0000-4000-8000-000000000452');
  perform set_config('verify052.withdraw_token',issued->>'token',true);
end $$;
reset role;
insert into public.pf_listing_verifications(id,listing_id,tier,transaction_type,legal_display,verified_by)
values ('20000000-0000-4000-8000-000000000452','00000000-0000-4000-8000-000000000452','withdrawn',null,null,current_setting('verify052.actor')::uuid);
do $$ begin
  assert public.pf_owner_check_read(current_setting('verify052.withdraw_token')) is null;
  assert (select last_verified_at is null from public.property_listings where id='00000000-0000-4000-8000-000000000452');
end $$;
set local role authenticated;
do $$ begin
  begin perform public.pf_admin_owner_check_issue('00000000-0000-4000-8000-000000000452');
    raise exception '052 withdrawn listing link revived'; exception when invalid_parameter_value then null; end;
end $$;
reset role;

-- Hard deletion cannot leave a reusable link.
insert into public.property_listings(id,title,price,property_type)
values ('00000000-0000-4000-8000-000000000552','합성 삭제',70000,'매매');
set local role authenticated;
do $$ declare issued jsonb; begin
  issued:=public.pf_admin_owner_check_issue('00000000-0000-4000-8000-000000000552');
  perform set_config('verify052.delete_token',issued->>'token',true);
end $$;
reset role;
delete from public.property_listings where id='00000000-0000-4000-8000-000000000552';
set local role anon;
do $$ begin assert public.pf_owner_check_read(current_setting('verify052.delete_token')) is null; end $$;
reset role;

-- Weekly pricing follows the existing price field. The review cannot edit it.
insert into public.property_listings(id,title,price,deposit,property_type)
values ('00000000-0000-4000-8000-000000000652','합성 단기임대',55,100,'단기임대');
set local role authenticated;
do $$ declare issued jsonb; begin
  issued:=public.pf_admin_owner_check_issue('00000000-0000-4000-8000-000000000652');
  perform set_config('verify052.week_token',issued->>'token',true);
  perform set_config('verify052.week_link',issued->>'id',true);
end $$;
reset role;
set local role anon;
do $$ declare j jsonb; begin
  j:=public.pf_owner_check_read(current_setting('verify052.week_token'));
  assert j->>'transaction_type'='단기임대' and j->>'amount'='100' and j->>'monthly'='55';
  j:=public.pf_owner_check_answer(current_setting('verify052.week_token'),'price',110,60);
  assert j->>'suggested_monthly'='60' and j->>'monthly'='55';
end $$;
reset role;
update public.property_listings set price=60,deposit=110 where id='00000000-0000-4000-8000-000000000652';
set local role authenticated;
do $$ begin
  assert public.pf_admin_owner_check_review(current_setting('verify052.week_link')::uuid,1,'apply_price');
end $$;
reset role;
rollback;
select '052 owner check roles/lifecycle/payload verify: ok' as result;
