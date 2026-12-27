-- Verify 050 in two phases: read-only contract checks, then rolled-back behavior checks.
begin;
set transaction read only;
set local statement_timeout = '30s';
do $$
declare
  admin_fns regprocedure[] := array[
    'public.admin_list_portal_postings(uuid)'::regprocedure,
    'public.admin_save_portal_posting(uuid,text,text,text,text,boolean)'::regprocedure
  ];
  internal_fns regprocedure[] := array[
    'public.pf_portal_url_valid(text,text)'::regprocedure,
    'public.pf_portal_listing_fingerprint(numeric,numeric,numeric,text,text)'::regprocedure
  ];
  fn regprocedure;
begin
  if not public.pf_portal_url_valid('zigbang', 'https://ceo.zigbang.com/intro')
     or not public.pf_portal_url_valid('dabang', 'https://pro.dabangapp.com/')
     or not public.pf_portal_url_valid('naver', 'https://landad.naver.com/?menu=listing')
     or public.pf_portal_url_valid('zigbang', 'https://ceo.zigbang.com.evil.test/')
     or public.pf_portal_url_valid('dabang', 'https://user@pro.dabangapp.com/')
     or public.pf_portal_url_valid('naver', 'https://landad.naver.com:443/') then
    raise exception '050 exact company HTTPS URL validation differs';
  end if;
  if not exists (select from pg_catalog.pg_class c
                  where c.oid = 'public.pf_portal_posting_history'::regclass
                    and c.relrowsecurity and c.relforcerowsecurity) then
    raise exception '050 history RLS is not enabled and forced';
  end if;
  if exists (
    select from unnest(array['anon','authenticated','service_role']) role_name
     where has_table_privilege(role_name, 'public.pf_portal_posting_history', 'select,insert,update,delete')
  ) then raise exception '050 history privilege leaked'; end if;
  if pg_catalog.pg_get_function_result('public.admin_list_portal_postings(uuid)'::regprocedure)
     is distinct from 'TABLE(listing_id uuid, portal text, state text, posted_at timestamp with time zone, listing_number text, listing_url text, listing_title text)' then
    raise exception '050 list result contract differs: %', pg_catalog.pg_get_function_result('public.admin_list_portal_postings(uuid)'::regprocedure);
  end if;
  if (select p.proargnames[1:p.pronargs]::text[] from pg_catalog.pg_proc p where p.oid = 'public.admin_list_portal_postings(uuid)'::regprocedure)
       is distinct from array['p_listing_id']
     or (select p.proargnames[1:p.pronargs]::text[] from pg_catalog.pg_proc p where p.oid = 'public.admin_save_portal_posting(uuid,text,text,text,text,boolean)'::regprocedure)
       is distinct from array['p_listing_id','p_portal','p_action','p_listing_number','p_listing_url','p_joint_confirmed'] then
    raise exception '050 RPC parameter names differ';
  end if;
  foreach fn in array admin_fns loop
    if has_function_privilege('anon', fn, 'execute')
       or has_function_privilege('service_role', fn, 'execute')
       or not has_function_privilege('authenticated', fn, 'execute') then
      raise exception '050 admin RPC grants differ: %', fn;
    end if;
  end loop;
  foreach fn in array internal_fns loop
    if has_function_privilege('anon', fn, 'execute')
       or has_function_privilege('authenticated', fn, 'execute')
       or has_function_privilege('service_role', fn, 'execute') then
      raise exception '050 internal function leaked: %', fn;
    end if;
  end loop;
  if exists (select from pg_catalog.pg_proc p where p.oid = any(admin_fns)
             and (not p.prosecdef or not ('search_path=pg_catalog, public, auth' = any(p.proconfig)))) then
    raise exception '050 admin RPC security-definer/search-path differs';
  end if;
end $$;
commit;
select '050 portal posting structure verify: ok' as result;

begin;
set local statement_timeout = '30s';
select set_config('verify050.actor', '00000000-0000-4000-8000-000000000050', true);

set local role anon;
do $$ begin
  begin perform * from public.pf_portal_posting_history; raise exception 'anon history read unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
  begin perform * from public.admin_list_portal_postings(null); raise exception 'anon RPC unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select set_config('request.jwt.claims', jsonb_build_object(
  'sub', current_setting('verify050.actor'), 'app_metadata', jsonb_build_object('role','member')
)::text, true);
set local role authenticated;
do $$ begin
  begin perform * from public.admin_list_portal_postings(null); raise exception 'member RPC unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

insert into public.property_listings(id,title,description,price,deposit,monthly_rent,property_type)
values ('00000000-0000-4000-8000-000000000150','Synthetic PII-free title','before',100,10,5,'monthly');
select set_config('request.jwt.claims', jsonb_build_object(
  'sub', current_setting('verify050.actor'), 'app_metadata', jsonb_build_object('role','admin')
)::text, true);
set local role authenticated;
do $$
declare row_value record;
begin
  begin
    perform public.admin_save_portal_posting('00000000-0000-4000-8000-000000000150','zigbang','posted',null,null,false);
    raise exception '050 posting without joint confirmation succeeded';
  exception when check_violation then null; end;
  begin
    perform public.admin_save_portal_posting('00000000-0000-4000-8000-000000000150','zigbang','posted',null,null,null);
    raise exception '050 null joint confirmation succeeded';
  exception when check_violation then null; end;
  begin
    perform public.admin_save_portal_posting('00000000-0000-4000-8000-000000000150','zigbang','posted',null,'https://ceo.zigbang.com.evil.test/x',true);
    raise exception '050 lookalike company host succeeded';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.admin_save_portal_posting('00000000-0000-4000-8000-000000000150','dabang','posted',null,'http://pro.dabangapp.com/x',true);
    raise exception '050 non-HTTPS URL succeeded';
  exception when invalid_parameter_value then null; end;

  perform public.admin_save_portal_posting(
    '00000000-0000-4000-8000-000000000150','zigbang','posted','Z-150',
    'https://ceo.zigbang.com/intro?listing=150',true
  );
  select * into row_value from public.admin_list_portal_postings('00000000-0000-4000-8000-000000000150');
  if row_value.state <> 'posted' or row_value.listing_title <> '매물'
     or row_value.listing_url <> 'https://ceo.zigbang.com/intro?listing=150' then
    raise exception '050 posted projection differs';
  end if;
  if exists (select from public.admin_list_portal_postings(null)) then
    raise exception '050 completed posting appeared in outstanding reminders';
  end if;
end $$;
reset role;

update public.property_listings set price = 101, description = 'after'
 where id = '00000000-0000-4000-8000-000000000150';
set local role authenticated;
do $$ begin
  if not exists (select from public.admin_list_portal_postings(null)
                 where listing_id = '00000000-0000-4000-8000-000000000150'
                   and portal = 'zigbang' and state = 'update') then
    raise exception '050 price/description change did not create on-read update reminder';
  end if;
  perform public.admin_save_portal_posting(
    '00000000-0000-4000-8000-000000000150','zigbang','updated',null,null,true
  );
  if exists (select from public.admin_list_portal_postings(null)) then
    raise exception '050 completed update remained outstanding';
  end if;
end $$;
reset role;

update public.property_listings set closed_at = now()
 where id = '00000000-0000-4000-8000-000000000150';
set local role authenticated;
do $$ begin
  if not exists (select from public.admin_list_portal_postings(null) where state = 'remove') then
    raise exception '050 closed listing did not create remove reminder';
  end if;
end $$;
reset role;
delete from public.property_listings where id = '00000000-0000-4000-8000-000000000150';
set local role authenticated;
do $$ begin
  if not exists (select from public.admin_list_portal_postings(null)
                 where listing_id = '00000000-0000-4000-8000-000000000150' and state = 'remove') then
    raise exception '050 hard-deleted listing history/reminder was lost';
  end if;
  perform public.admin_save_portal_posting(
    '00000000-0000-4000-8000-000000000150','zigbang','removed',null,null,false
  );
  if exists (select from public.admin_list_portal_postings(null)) then
    raise exception '050 completed removal remained outstanding';
  end if;
  if not exists (select from public.admin_list_portal_postings('00000000-0000-4000-8000-000000000150')
                 where state = 'removed' and listing_number = 'Z-150') then
    raise exception '050 removed history/reference was not retained';
  end if;
end $$;
reset role;

set constraints all immediate;
do $$
begin
  if not exists (
    select from public.pf_portal_posting_history h
     where h.listing_id = '00000000-0000-4000-8000-000000000150'
       and h.action = 'posted' and h.actor_id::text = current_setting('verify050.actor')
       and h.joint_confirmed_by = h.actor_id and h.joint_confirmed_on = (now() at time zone 'Asia/Seoul')::date
       and h.acted_on = (now() at time zone 'Asia/Seoul')::date
  ) then raise exception '050 server actor/date confirmation was not recorded'; end if;
  if (select count(*) from public.pf_portal_posting_history
       where listing_id = '00000000-0000-4000-8000-000000000150') <> 3 then
    raise exception '050 append-only action history differs';
  end if;
end $$;
rollback;
select '050 portal posting role/lifecycle verify: ok' as result;
