-- One retained published row for rollback/reapply preservation checks.
\set actor '00000000-0000-4000-8000-000000000171'
insert into auth.users(id) values(:'actor');
insert into public.pf_imported_listings(id,source_ref,facts,updated_at)
values('30000000-0000-4000-8000-000000000071','719999','{}','2026-12-29 04:00+00');
select set_config('request.jwt.claim.sub',:'actor',false);
select set_config('request.jwt.claims','{"app_metadata":{"role":"admin"}}',false);
set role authenticated;
select public.pf_admin_publish_imported_ad('30000000-0000-4000-8000-000000000071',
'{"transaction_type":"전세","location":"서울 송파구 잠실동 9998-1","use":"빌라","area":40,"floor":2,"total_floors":5,"move_in":"즉시","rooms":2,"baths":1,"approved_on":"2010-01-01","parking":1,"parking_basis":"세대당","fee":0,"fee_basis":"관리비 없음","direction":"동향","direction_basis":"거실 기준","deposit":50000}',
'2026-12-29 04:00+00');
reset role;
