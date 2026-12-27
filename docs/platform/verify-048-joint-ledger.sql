-- Verify 048 in two phases: structure-only first, then rolled-back role/lifecycle tests.
-- Requires one synthetic UUID that does not identify a real user.

-- Phase 1: read-only object, contract, RLS, and ACL verification.
begin;
set transaction read only;
set local statement_timeout = '30s';
do $$
declare
  admin_fns regprocedure[] := array[
    'public.pf_admin_joint_list()'::regprocedure,
    'public.pf_admin_joint_save(uuid,jsonb)'::regprocedure,
    'public.pf_admin_joint_set_hidden(uuid,boolean)'::regprocedure,
    'public.pf_admin_joint_create_listing(uuid,jsonb)'::regprocedure
  ];
  internal_fns regprocedure[] := array[
    'public.pf_joint_listing_publishable(public.pf_joint_ledger,text[])'::regprocedure,
    'public.pf_joint_guard_listing_publication()'::regprocedure,
    'public.pf_joint_guard_platform_publication()'::regprocedure,
    'public.pf_joint_queue_publication_review()'::regprocedure
  ];
  fn regprocedure;
  expected_columns text[] := array[
    'id','transaction_type','neighborhood','name','sale_price','deposit','monthly_rent',
    'source_office','received_on','status','area','floor','move_in','source_phone','memo',
    'consent','consent_on','consent_method','photo_allowed','hidden_at','listing_id','needs_review'
  ];
begin
  if (select array_agg(a.attname::text order by a.attnum)
        from pg_catalog.pg_attribute a
       where a.attrelid = 'public.pf_joint_ledger'::regclass
         and a.attnum > 0 and not a.attisdropped
         and a.attname = any(expected_columns))
     is distinct from expected_columns[1:21] then
    raise exception '048 ledger contract columns differ';
  end if;
  if not exists (select from pg_catalog.pg_class c where c.oid = 'public.pf_joint_ledger'::regclass and c.relrowsecurity and c.relforcerowsecurity)
     or not exists (select from pg_catalog.pg_class c where c.oid = 'public.pf_joint_listing_tasks'::regclass and c.relrowsecurity and c.relforcerowsecurity) then
    raise exception '048 private table RLS is not enabled and forced';
  end if;
  if exists (
    select from unnest(array['anon','authenticated','service_role']) role_name,
         unnest(array['public.pf_joint_ledger','public.pf_joint_listing_tasks']) relation_name
     where has_table_privilege(role_name, relation_name, 'select,insert,update,delete')
  ) then
    raise exception '048 private table privilege leaked';
  end if;
  if not exists (select from pg_catalog.pg_trigger where tgrelid = 'public.property_listings'::regclass
                  and tgname = 'property_listings_joint_publication_guard' and tgenabled = 'O' and not tgisinternal)
     or not exists (select from pg_catalog.pg_trigger where tgrelid = 'public.pf_listing_verifications'::regclass
                  and tgname = 'pf_verifications_joint_publication_guard' and tgenabled = 'O' and not tgisinternal)
     or not exists (select from pg_catalog.pg_trigger where tgrelid = 'public.pf_joint_ledger'::regclass
                  and tgname = 'pf_joint_ledger_publication_review' and tgenabled = 'O' and not tgisinternal) then
    raise exception '048 publication gate or review trigger missing';
  end if;
  if pg_catalog.pg_get_function_result('public.pf_admin_joint_list()'::regprocedure)
     is distinct from 'TABLE(id uuid, transaction_type text, neighborhood text, name text, sale_price numeric, deposit numeric, monthly_rent numeric, source_office text, received_on date, status text, area numeric, floor text, move_in text, source_phone text, memo text, consent text, consent_on date, consent_method text, photo_allowed boolean, hidden_at timestamp with time zone, listing_id uuid, needs_review boolean)' then
    raise exception '048 list result contract differs: %', pg_catalog.pg_get_function_result('public.pf_admin_joint_list()'::regprocedure);
  end if;
  if (select p.proargnames::text[] from pg_catalog.pg_proc p where p.oid = 'public.pf_admin_joint_save(uuid,jsonb)'::regprocedure)
       is distinct from array['p_id','p_values']
     or (select p.proargnames::text[] from pg_catalog.pg_proc p where p.oid = 'public.pf_admin_joint_set_hidden(uuid,boolean)'::regprocedure)
       is distinct from array['p_id','p_hidden']
     or (select p.proargnames::text[] from pg_catalog.pg_proc p where p.oid = 'public.pf_admin_joint_create_listing(uuid,jsonb)'::regprocedure)
       is distinct from array['p_id','p_listing'] then
    raise exception '048 RPC parameter names differ';
  end if;

  foreach fn in array admin_fns loop
    if has_function_privilege('anon', fn, 'execute')
       or has_function_privilege('service_role', fn, 'execute')
       or not has_function_privilege('authenticated', fn, 'execute') then
      raise exception '048 admin RPC grants differ: %', fn;
    end if;
  end loop;
  foreach fn in array internal_fns loop
    if has_function_privilege('anon', fn, 'execute')
       or has_function_privilege('authenticated', fn, 'execute')
       or has_function_privilege('service_role', fn, 'execute') then
      raise exception '048 internal function leaked: %', fn;
    end if;
  end loop;
  if exists (
    select from pg_catalog.pg_proc p
     where p.oid = any(admin_fns)
       and (not p.prosecdef or not ('search_path=pg_catalog, public, auth' = any(p.proconfig)))
  ) then
    raise exception '048 admin RPC security-definer/search-path differs';
  end if;
  if exists (
    select from pg_catalog.pg_attribute a
     where a.attrelid = 'public.property_listings'::regclass
       and a.attname in ('joint_id','joint_ledger_id') and not a.attisdropped
  ) then
    raise exception '048 private ledger link leaked into public listing projection';
  end if;
end $$;
commit;
select '048 joint ledger structure verify: ok' as result;

-- Phase 2: synthetic role and lifecycle checks. Every write is rolled back.
begin;
set local statement_timeout = '30s';
select set_config('verify048.actor', '00000000-0000-4000-8000-000000000048', true);

set local role anon;
do $$ begin
  begin perform * from public.pf_joint_ledger; raise exception 'anon table read unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
  begin perform * from public.pf_admin_joint_list(); raise exception 'anon RPC unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select set_config('request.jwt.claims', jsonb_build_object(
  'sub', current_setting('verify048.actor'), 'app_metadata', jsonb_build_object('role','member')
)::text, true);
set local role authenticated;
do $$ begin
  begin perform * from public.pf_admin_joint_list(); raise exception 'ordinary authenticated RPC unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select set_config('request.jwt.claims', jsonb_build_object(
  'sub', current_setting('verify048.actor'), 'app_metadata', jsonb_build_object('role','admin')
)::text, true);
set local role authenticated;
do $$
declare
  joint_row public.pf_joint_ledger;
  linked_id uuid;
  listed record;
begin
  joint_row := public.pf_admin_joint_save(null, '{
    "transaction_type":"monthly","neighborhood":"Synthetic","name":"Synthetic joint row",
    "deposit":1000,"monthly_rent":50,"source_office":"Synthetic office","received_on":"2026-12-27",
    "status":"available","consent":"allowed","consent_on":"2026-12-27",
    "consent_method":"written","photo_allowed":true
  }'::jsonb);
  if joint_row.created_by::text <> current_setting('verify048.actor')
     or joint_row.updated_by <> joint_row.created_by
     or joint_row.consent_recorded_by is distinct from joint_row.created_by then
    raise exception '048 server actor was not recorded';
  end if;
  perform set_config('verify048.joint_id', joint_row.id::text, true);
  perform public.pf_admin_joint_save(joint_row.id, '{"consent":"unchecked","consent_on":null,"consent_method":null}');
  begin
    perform public.pf_admin_joint_create_listing(joint_row.id, '{"title":"Synthetic unchecked row"}');
    raise exception '048 unchecked ledger record unexpectedly published';
  exception when check_violation then null; end;
  perform public.pf_admin_joint_save(joint_row.id, '{"consent":"allowed","consent_on":"2026-12-27","consent_method":"written"}');
  perform public.pf_admin_joint_set_hidden(joint_row.id, true);
  begin
    perform public.pf_admin_joint_create_listing(joint_row.id, '{"title":"Synthetic hidden row"}');
    raise exception '048 hidden ledger record unexpectedly published';
  exception when check_violation then null; end;
  perform public.pf_admin_joint_set_hidden(joint_row.id, false);

  linked_id := public.pf_admin_joint_create_listing(joint_row.id, jsonb_build_object(
    'id','00000000-0000-4000-8000-000000000149','title','Synthetic joint listing',
    'description','synthetic','price',50,'deposit',1000,'monthly_rent',50,
    'currency','KRW','property_type','월세','address','Synthetic address',
    'city','Seoul','district','Songpa','images',jsonb_build_array('synthetic.jpg')
  ));
  if linked_id::text <> '00000000-0000-4000-8000-000000000149' then
    raise exception '048 atomic listing id differs';
  end if;
  select * into listed from public.pf_admin_joint_list() where id = joint_row.id;
  if listed.listing_id <> linked_id or listed.needs_review then
    raise exception '048 linked list row differs';
  end if;

  perform public.pf_admin_joint_set_hidden(joint_row.id, true);
  if not exists (select from public.pf_admin_joint_list() where id = joint_row.id and hidden_at is not null) then
    raise exception '048 reversible hide did not hide';
  end if;
  perform public.pf_admin_joint_set_hidden(joint_row.id, false);
  if not exists (select from public.pf_admin_joint_list() where id = joint_row.id and hidden_at is null) then
    raise exception '048 reversible hide did not restore';
  end if;

  joint_row := public.pf_admin_joint_save(joint_row.id, '{"consent":"denied","consent_on":null,"consent_method":null,"photo_allowed":false}'::jsonb);
  if not exists (select from public.pf_admin_joint_list() where id = joint_row.id and needs_review) then
    raise exception '048 revocation did not mark review work';
  end if;
  if not exists (select from public.property_listings p where p.id = linked_id) then
    raise exception '048 revocation automatically removed the public listing';
  end if;
end $$;
reset role;
do $$
declare linked_id uuid;
begin
  select j.listing_id into linked_id from public.pf_joint_ledger j
   where j.id = current_setting('verify048.joint_id')::uuid;
  begin
    insert into public.pf_listing_verifications(listing_id, tier, intake_channel, legal_display, verification_evidence, verified_by)
      values (linked_id, 'owner_listed', '전화', '{}', '{}', current_setting('verify048.actor')::uuid);
    raise exception '048 alternate channel unexpectedly accepted a linked listing';
  exception when check_violation then null; end;
  if not exists (
    select from public.pf_joint_listing_tasks t
     where t.joint_id = current_setting('verify048.joint_id')::uuid
       and t.status = 'open' and t.reason = 'consent_revoked'
  ) then
    raise exception '048 revocation did not create private review task';
  end if;
  begin
    update public.property_listings set images = array['replacement.jpg'] where id = linked_id;
    raise exception '048 linked publication update unexpectedly succeeded';
  exception when check_violation then null; end;
  update public.property_listings set closed_at = now() where id = linked_id;
  begin
    update public.property_listings set closed_at = null where id = linked_id;
    raise exception '048 linked reopening unexpectedly succeeded';
  exception when check_violation then null; end;
end $$;
rollback;
select '048 joint ledger role/lifecycle verify: ok' as result;