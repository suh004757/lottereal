-- Persist one legacy not_ours judgment plus an explicit unhide across rollback/reapply.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000070',false),
  set_config('request.jwt.claims','{"app_metadata":{"role":"admin"}}',false);
set role authenticated;
select public.pf_admin_import_deal_candidates(jsonb_build_array(jsonb_build_object(
  'source','직방','source_ref','070-keep','deal_type','매매','price_text','합성 가격',
  'dong','오륜동','lot','9999-9999','advertised_on',
  date_trunc('month',statement_timestamp() at time zone 'Asia/Seoul')::date)));
do $$
declare item jsonb; gid uuid; cid uuid; version text;
begin
  select r into strict item from jsonb_array_elements(public.pf_admin_deal_groups()) r
    where r->'candidates' @> '[{"source_ref":"070-keep"}]';
  gid:=(item->>'id')::uuid; cid:=(item->'candidates'->0->>'id')::uuid;
  perform public.pf_admin_judge_deal(gid,'not_ours',null,null,null,array[cid],false);
  select r->>'visibility_version' into strict version from jsonb_array_elements(public.pf_admin_past_ads()) r
    where r->>'id'=gid::text;
  perform public.pf_admin_set_past_ad_hidden(gid,false,version);
end $$;
reset role;
