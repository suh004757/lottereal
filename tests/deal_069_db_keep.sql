-- Leave a judged synthetic row for rollback and reapply checks.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000069',false),
  set_config('request.jwt.claims','{"app_metadata":{"role":"admin"}}',false);
set role authenticated;
select public.pf_admin_import_deal_candidates('[{"source":"직방","source_ref":"keep-fixture","deal_type":"매매","price_text":"시험 1억","dong":"삼전동","lot":"9999-9999","advertised_on":"2020-01-01"}]');
select public.pf_admin_judge_deal((g->>'id')::uuid,'not_ours',null,null,null,array[(g->'candidates'->0->>'id')::uuid],false)
  from jsonb_array_elements(public.pf_admin_deal_groups()) g where g->'candidates'->0->>'source_ref'='keep-fixture';
select public.pf_admin_import_deal_candidates('[
  {"source":"직방","source_ref":"keep-link-a","deal_type":"전세","price_text":"시험 2억","dong":"삼전동","lot":"9998-9998","advertised_on":"2020-01-01"},
  {"source":"직방","source_ref":"keep-link-b","deal_type":"전세","price_text":"시험 2억","dong":"삼전동","lot":"9998-9998","advertised_on":"2020-01-02"}
]');
do $$
declare listed jsonb; source_group uuid; target_group uuid; source_candidate uuid; target_candidate uuid;
  target_reviewed_at timestamptz;
begin
  listed:=public.pf_admin_deal_groups();
  select (g->>'id')::uuid,
         (select (c->>'id')::uuid from jsonb_array_elements(g->'candidates') c where c->>'source_ref'='keep-link-a'),
         (select (c->>'id')::uuid from jsonb_array_elements(g->'candidates') c where c->>'source_ref'='keep-link-b')
    into strict source_group,source_candidate,target_candidate
    from jsonb_array_elements(listed) g where g->'candidates' @> '[{"source_ref":"keep-link-a"},{"source_ref":"keep-link-b"}]';
  target_group:=public.pf_admin_split_deal(source_group,target_candidate);
  perform public.pf_admin_judge_deal(target_group,'ours',
    date_trunc('month',statement_timestamp() at time zone 'Asia/Seoul')::date,'빌라',null,array[target_candidate],false);
  listed:=public.pf_admin_deal_groups();
  select (g->>'reviewed_at')::timestamptz into strict target_reviewed_at
    from jsonb_array_elements(listed) g where g->>'id'=target_group::text;
  perform public.pf_admin_link_deal(source_group,target_group,array[source_candidate],target_reviewed_at);
end $$;
reset role;
