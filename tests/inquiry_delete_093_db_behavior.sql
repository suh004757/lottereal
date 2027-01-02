\set QUIET on
insert into auth.users(id, raw_app_meta_data) values ('00000000-0000-4000-8000-000000000901','{"role":"admin"}'),('00000000-0000-4000-8000-000000000902','{"role":"user"}');
create table public.test_093_child(inquiry_id uuid references public.inquiries(id) on delete cascade);
insert into public.inquiries(id, name, phone, message, status, created_at) values
  ('00000000-0000-4000-8000-0000000093a1','예시','01000000000','예시 문의','read','2027-01-01T00:00Z'),
  ('00000000-0000-4000-8000-0000000093a2','예시 둘','01000000001','남을 문의','unread','2027-01-01T00:00Z');
insert into public.test_093_child values ('00000000-0000-4000-8000-0000000093a1'),('00000000-0000-4000-8000-0000000093a2');
set role anon;
do $$ begin
  begin perform public.pf_admin_inquiry_delete('00000000-0000-4000-8000-0000000093a1'); raise exception 'a visitor erased' using errcode='XX000'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000902',false), set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000902","app_metadata":{"role":"user"}}',false) \gset
set role authenticated;
do $$ begin
  begin perform public.pf_admin_inquiry_delete('00000000-0000-4000-8000-0000000093a1'); raise exception 'a member erased' using errcode='XX000'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin assert (select count(*) = 2 from public.inquiries), 'nothing erased yet'; end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000901',false), set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000901","app_metadata":{"role":"admin"}}',false) \gset
set role authenticated;
do $$ begin
  assert public.pf_admin_inquiry_delete('00000000-0000-4000-8000-0000000093a1');
  assert not public.pf_admin_inquiry_delete('00000000-0000-4000-8000-0000000093a1'), 'second press';
  assert not public.pf_admin_inquiry_delete(null);
end $$;
reset role;
do $$ begin
  assert (select array_agg(id::text) = array['00000000-0000-4000-8000-0000000093a2'] from public.inquiries), 'only the chosen one goes';
  assert (select count(*) = 1 from public.test_093_child);
  assert (select count(*) = 1 from public.pf_inquiry_deletions where deleted_by = '00000000-0000-4000-8000-000000000901' and received_at = '2027-01-01T00:00Z');
end $$;
-- This throwaway cluster only: empty the record so the rollback can be tried.
delete from public.pf_inquiry_deletions;
drop table public.test_093_child;
\echo ok - admins only, one inquiry with its records, who and when kept
