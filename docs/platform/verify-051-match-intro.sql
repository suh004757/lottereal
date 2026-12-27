-- Verify 051 contract and behavior on an isolated database. Fixtures roll back.
begin;
set transaction read only;
set local statement_timeout = '30s';
do $$
declare
  admin_fns regprocedure[] := array[
    'public.pf_admin_match_intro_page(text,integer)'::regprocedure,
    'public.pf_admin_match_intro_action(uuid,text,uuid,text,integer,text,text)'::regprocedure
  ];
  fn regprocedure;
begin
  if pg_catalog.pg_get_function_result('public.pf_admin_match_intro_page(text,integer)'::regprocedure) <> 'SETOF jsonb'
     or pg_catalog.pg_get_function_result('public.pf_match_intro_watch_page(text,integer)'::regprocedure) <> 'SETOF jsonb'
     or pg_catalog.pg_get_function_result('public.pf_admin_match_intro_action(uuid,text,uuid,text,integer,text,text)'::regprocedure) <> 'jsonb' then
    raise exception '051 RPC result contract differs';
  end if;
  if (select p.proargnames[1:p.pronargs]::text[] from pg_catalog.pg_proc p
       where p.oid='public.pf_admin_match_intro_page(text,integer)'::regprocedure)
       is distinct from array['p_kind','p_offset']
     or (select p.proargnames[1:p.pronargs]::text[] from pg_catalog.pg_proc p
       where p.oid='public.pf_admin_match_intro_action(uuid,text,uuid,text,integer,text,text)'::regprocedure)
       is distinct from array['p_seek_id','p_source','p_target_id','p_price_key','p_revision','p_action','p_reason']
     or (select p.proargnames[1:p.pronargs]::text[] from pg_catalog.pg_proc p
       where p.oid='public.pf_match_intro_watch_page(text,integer)'::regprocedure)
       is distinct from array['p_kind','p_offset'] then
    raise exception '051 RPC parameter names differ';
  end if;
  if not exists (select from pg_catalog.pg_class where oid='public.pf_match_intro_states'::regclass
                 and relrowsecurity and relforcerowsecurity) then
    raise exception '051 state RLS differs';
  end if;
  if exists (select from unnest(array['anon','authenticated','service_role']) r
             where has_table_privilege(r,'public.pf_match_intro_states','select,insert,update,delete')) then
    raise exception '051 state table privilege leaked';
  end if;
  foreach fn in array admin_fns loop
    if has_function_privilege('anon',fn,'execute')
       or has_function_privilege('service_role',fn,'execute')
       or not has_function_privilege('authenticated',fn,'execute') then
      raise exception '051 admin RPC grants differ: %',fn;
    end if;
  end loop;
  if has_function_privilege('anon','public.pf_match_intro_watch_page(text,integer)','execute')
     or has_function_privilege('authenticated','public.pf_match_intro_watch_page(text,integer)','execute')
     or not has_function_privilege('service_role','public.pf_match_intro_watch_page(text,integer)','execute') then
    raise exception '051 watcher RPC grants differ';
  end if;
  if exists (select from pg_catalog.pg_proc p where p.oid=any(admin_fns)
             and (not p.prosecdef or not ('search_path=pg_catalog, public, auth'=any(p.proconfig))))
     or exists (select from pg_catalog.pg_proc p
                where p.oid='public.pf_match_intro_watch_page(text,integer)'::regprocedure
                  and (not p.prosecdef or not ('search_path=pg_catalog, public'=any(p.proconfig)))) then
    raise exception '051 RPC security-definer/search-path differs';
  end if;
end $$;
commit;
select '051 match-intro structure verify: ok' as result;

begin;
set local statement_timeout = '30s';
select set_config('verify051.actor','00000000-0000-4000-8000-000000000051',true);

insert into public.pf_seek_requests(
  id,transaction_type,places,budget_manwon,monthly_rent_manwon,rooms,move_in,needs,
  phone,name,privacy_consent_version,status
) values
 ('00000000-0000-4000-8000-000000000511','전세',array['잠실동'],15000,null,'2개','3개월 안','{}','01000000511','합성', 'seek-2026-12-27','new'),
 ('00000000-0000-4000-8000-000000000512','월세',array['잠실동'],5000,150,'1개','빨리','{}','01000000512','합성', 'seek-2026-12-27','new');
insert into public.pf_listing_requests(
  id,transaction_type,property_type,address_text,district,deposit_manwon,owner_name,owner_phone,
  owner_role,privacy_consent,brokerage_consent,status
) values
 ('00000000-0000-4000-8000-000000000521','전세','아파트','합성시 잠실동 1','잠실동',14000,'합성','01000000521','소유자',true,true,'new'),
 ('00000000-0000-4000-8000-000000000522','전세','아파트','합성시 잠실동 2','잠실동',14500,'합성','01000000522','소유자',true,true,'reviewing');
insert into public.property_listings(id,title,description,price,deposit,monthly_rent,property_type,address,district)
values
 ('00000000-0000-4000-8000-000000000531','Synthetic listing','월세 100만 원',100,1000,100,'monthly','합성시 잠실동 3','잠실동'),
 ('00000000-0000-4000-8000-000000000532','Synthetic cascade','synthetic',14000,null,null,'jeonse','합성시 잠실동 4','잠실동');

set local role anon;
do $$ begin
  begin perform * from public.pf_admin_match_intro_page('requests',0); raise exception 'anon admin page succeeded';
  exception when insufficient_privilege then null; end;
  begin perform * from public.pf_match_intro_watch_page('seeks',0); raise exception 'anon watcher page succeeded';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select set_config('request.jwt.claims',jsonb_build_object(
  'sub',current_setting('verify051.actor'),'app_metadata',jsonb_build_object('role','member'))::text,true);
set local role authenticated;
do $$ begin
  begin perform * from public.pf_admin_match_intro_page('requests',0); raise exception 'member admin page succeeded';
  exception when insufficient_privilege then null; end;
  begin perform * from public.pf_match_intro_watch_page('states',0); raise exception 'authenticated watcher page succeeded';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

set local role service_role;
do $$
declare item jsonb;
begin
  select p into strict item from public.pf_match_intro_watch_page('seeks',0) p
   where p->>'id'='00000000-0000-4000-8000-000000000511';
  if (select count(*) from jsonb_object_keys(item)) <> 6
     or item ?| array['phone','name','needs','rooms','move_in'] then
    raise exception '051 watcher seek projection leaked or differs: %',item;
  end if;
  select p into strict item from public.pf_match_intro_watch_page('listings',0) p
   where p->>'id'='00000000-0000-4000-8000-000000000531';
  if item->>'visibility' <> '롯데부동산' or item->>'is_public' <> 'true'
     or item ?| array['contact_name','contact_phone','contact_email','user_id','images','currency','latitude','longitude','created_at','last_verified_at']
     or coalesce(item->'metadata','{}'::jsonb) - array['deposit','monthly_rent','monthlyRent'] <> '{}'::jsonb
     or coalesce(item->'location','{}'::jsonb) - array['address','district'] <> '{}'::jsonb then
    raise exception '051 watcher listing projection leaked or differs: %',item;
  end if;
end $$;
reset role;

select set_config('request.jwt.claims',jsonb_build_object(
  'sub',current_setting('verify051.actor'),'app_metadata',jsonb_build_object('role','admin'))::text,true);
set local role authenticated;
do $$
declare j jsonb;
begin
  select p into strict j from public.pf_admin_match_intro_page('requests',0) p
   where p->>'id'='00000000-0000-4000-8000-000000000521';
  if j ?| array['owner_name','owner_phone','description','created_at','updated_at'] then
    raise exception '051 request projection leaked: %',j;
  end if;

  j := public.pf_admin_match_intro_action(
    '00000000-0000-4000-8000-000000000511','request','00000000-0000-4000-8000-000000000521',
    'deposit:14000',0,'introduce',null);
  if j->>'revision'<>'1' or j->>'decision'<>'introduce' or j->>'outcome' is not null
     or j ?| array['actor_id','changed_at'] then raise exception '051 initial introduce differs: %',j; end if;
  begin perform public.pf_admin_match_intro_action(
    '00000000-0000-4000-8000-000000000511','request','00000000-0000-4000-8000-000000000521',
    'deposit:14000',1,'skip',null); raise exception 'decided pair accepted a new decision';
  exception when check_violation then null; end;

  begin perform public.pf_admin_match_intro_action(
    '00000000-0000-4000-8000-000000000511','request','00000000-0000-4000-8000-000000000521',
    'deposit:14000',0,'confirm_owner',null); raise exception 'stale revision accepted';
  exception when serialization_failure then null; end;

  begin perform public.pf_admin_match_intro_action(
    '00000000-0000-4000-8000-000000000511','request','00000000-0000-4000-8000-000000000521',
    'deposit:14000',1,'introduced',null); raise exception 'contact recorded before owner confirmation';
  exception when check_violation then null; end;

  j := public.pf_admin_match_intro_action(
    '00000000-0000-4000-8000-000000000511','request','00000000-0000-4000-8000-000000000521',
    'deposit:14000',1,'confirm_owner',null);
  if j->>'revision'<>'2' or j->>'owner_confirmed_at' is null then raise exception '051 owner confirm differs: %',j; end if;
  j := public.pf_admin_match_intro_action(
    '00000000-0000-4000-8000-000000000511','request','00000000-0000-4000-8000-000000000521',
    'deposit:14000',2,'introduced',null);
  if j->>'outcome' is distinct from 'introduced' then raise exception '051 introduction not recorded'; end if;
  j := public.pf_admin_match_intro_action(
    '00000000-0000-4000-8000-000000000511','request','00000000-0000-4000-8000-000000000521',
    'deposit:14000',3,'viewed',null);
  j := public.pf_admin_match_intro_action(
    '00000000-0000-4000-8000-000000000511','request','00000000-0000-4000-8000-000000000521',
    'deposit:14000',4,'contract',null);
  if j->>'revision'<>'5' or j->>'outcome'<>'contract' then raise exception '051 outcome differs: %',j; end if;
  if not exists (select from public.pf_admin_match_intro_page('states',0) s where s = j) then
    raise exception '051 action and page response shapes differ';
  end if;

  j := public.pf_admin_match_intro_action(
    '00000000-0000-4000-8000-000000000512','listing','00000000-0000-4000-8000-000000000531',
    'rent:1000/100',0,'skip',null);
  begin perform public.pf_admin_match_intro_action(
    '00000000-0000-4000-8000-000000000512','listing','00000000-0000-4000-8000-000000000531',
    'rent:1000/100',1,'introduce',null); raise exception 'same-price skip suppression failed';
  exception when check_violation then null; end;
  j := public.pf_admin_match_intro_action(
    '00000000-0000-4000-8000-000000000512','listing','00000000-0000-4000-8000-000000000531',
    'rent:900/90',1,'introduce',null);
  if j->>'revision'<>'2' or j->>'reason' is not null then raise exception '051 repricing differs: %',j; end if;

  j := public.pf_admin_match_intro_action(
    '00000000-0000-4000-8000-000000000512','request','00000000-0000-4000-8000-000000000522',
    'deposit:14500',0,'later',null);
end $$;
reset role;

update public.pf_match_intro_states set decided_at=clock_timestamp()-interval '8 days'
 where seek_id='00000000-0000-4000-8000-000000000512' and source='request'
   and target_id='00000000-0000-4000-8000-000000000522';
set local role authenticated;
do $$
declare j jsonb;
begin
  j := public.pf_admin_match_intro_action(
    '00000000-0000-4000-8000-000000000512','request','00000000-0000-4000-8000-000000000522',
    'deposit:14500',1,'introduce',null);
  if j->>'revision'<>'2' then raise exception '051 expired-later decision differs: %',j; end if;
end $$;
reset role;

-- Both polymorphic target deletion triggers and the seek FK must cascade state.
delete from public.pf_listing_requests where id='00000000-0000-4000-8000-000000000522';
update public.property_listings set admin_deleted_at=clock_timestamp() where id='00000000-0000-4000-8000-000000000531';
delete from public.pf_seek_requests where id='00000000-0000-4000-8000-000000000511';
do $$ begin
  if exists (select from public.pf_match_intro_states) then
    raise exception '051 delete cascade left decision rows';
  end if;
end $$;
rollback;
select '051 match-intro role/lifecycle/cascade verify: ok' as result;
