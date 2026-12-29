-- Verify the migration owner and grants, without writing any data.
begin;
set local statement_timeout = '30s';
do $$
declare
  api regprocedure[] := array['public.pf_ad_sync_snapshot(text,jsonb)','public.pf_ad_sync_apply(jsonb,text[],boolean)']::regprocedure[];
  helpers regprocedure[] := array['public.pf_ad_sync_version()','public.pf_ad_sync_ref_valid(text)','public.pf_ad_sync_h1_move_in(text)',
    'public.pf_ad_sync_071_description(jsonb)','public.pf_ad_sync_one(text,jsonb,text,timestamp with time zone,boolean)']::regprocedure[];
  tables regclass[] := array['public.pf_ad_sync_runs','public.pf_ad_sync_drafts','public.pf_ad_sync_old_refs']::regclass[];
  f regprocedure; t regclass; r text;
begin
  foreach f in array api || helpers loop
    if not exists(select from pg_proc where oid=f and proconfig @> array['search_path=pg_catalog']
         and prosecdef=(f=any(api))) then raise exception '073 unsafe function config: %',f; end if;
    if exists(select from pg_proc p,aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        where p.oid=f and a.grantee=0 and a.privilege_type='EXECUTE') then raise exception '073 public execute: %',f; end if;
    foreach r in array array['anon','authenticated','service_role'] loop
      if has_function_privilege(r,f,'execute')<>(r='service_role' and f=any(api)) then
        raise exception '073 unexpected function privilege: % %',r,f;
      end if;
    end loop;
  end loop;
  foreach t in array tables || 'public.pf_ad_sync_refs'::regclass loop
    if t=any(tables) and not exists(select from pg_class where oid=t and relrowsecurity and relforcerowsecurity) then
      raise exception '073 missing forced RLS: %',t;
    end if;
    if exists(select from pg_class c,aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
        where c.oid=t and a.grantee=0) then raise exception '073 public relation grant: %',t; end if;
    foreach r in array array['anon','authenticated','service_role'] loop
      if has_table_privilege(r,t,'select,insert,update,delete,truncate,references,trigger') then
        raise exception '073 unexpected relation privilege: % %',r,t;
      end if;
    end loop;
  end loop;
end $$;
rollback;
