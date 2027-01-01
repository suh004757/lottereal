\set QUIET on
alter table auth.users add column if not exists raw_user_meta_data jsonb;
insert into auth.users(id, raw_app_meta_data) values ('00000000-0000-4000-8000-000000000901','{"role":"admin"}'),('00000000-0000-4000-8000-000000000902','{"role":"user"}');
insert into public.property_listings(id, title) values ('00000000-0000-4000-8000-0000000090a1','예시 매물');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000902',false), set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000902","app_metadata":{"role":"user"}}',false) \gset
set role authenticated;
do $$ begin
  begin perform public.pf_admin_listing_notes(); raise exception 'a member read notes' using errcode='XX000'; exception when insufficient_privilege then null; end;
  begin perform public.pf_admin_listing_note_add('00000000-0000-4000-8000-0000000090a1','x'); raise exception 'a member wrote a note' using errcode='XX000'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000901',false), set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000901","app_metadata":{"role":"admin"}}',false) \gset
set role authenticated;
do $$ declare made uuid; r jsonb; begin
  begin perform public.pf_admin_listing_note_add('00000000-0000-4000-8000-0000000090a1','   '); raise exception 'took an empty note' using errcode='XX000'; exception when check_violation then null; end;
  made := public.pf_admin_listing_note_add('00000000-0000-4000-8000-0000000090a1',E'  열쇠는 사무실에\n');
  r := public.pf_admin_listing_notes();
  assert jsonb_array_length(r) = 1 and r->0->>'body' = '열쇠는 사무실에' and (r->0->>'mine')::boolean;
  assert public.pf_admin_listing_note_hide(made) and not public.pf_admin_listing_note_hide(made);
  assert public.pf_admin_listing_notes() = '[]';
end $$;
reset role;
do $$ begin assert (select count(*) = 1 from public.pf_listing_notes where hidden_by is not null), 'a hidden note keeps its record'; end $$;
-- This throwaway cluster only: empty the table so the rollback can be tried.
delete from public.pf_listing_notes;
\echo ok - admins only, empty notes refused, hiding keeps the record
