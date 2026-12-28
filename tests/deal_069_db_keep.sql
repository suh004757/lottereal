-- Leave a judged synthetic row for rollback and reapply checks.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000069',false),
  set_config('request.jwt.claims','{"app_metadata":{"role":"admin"}}',false);
set role authenticated;
select public.pf_admin_import_deal_candidates('[{"source":"직방","source_ref":"keep-fixture","deal_type":"매매","price_text":"시험 1억","dong":"삼전동","lot":"9999-9999","advertised_on":"2020-01-01"}]');
select public.pf_admin_judge_deal((g->>'id')::uuid,'not_ours',null,null,null,array[(g->'candidates'->0->>'id')::uuid])
  from jsonb_array_elements(public.pf_admin_deal_groups()) g where g->'candidates'->0->>'source_ref'='keep-fixture';
reset role;
