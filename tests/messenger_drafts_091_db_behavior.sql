\set QUIET on
alter table auth.users add column if not exists raw_user_meta_data jsonb;
insert into auth.users(id, raw_app_meta_data, raw_user_meta_data) values ('00000000-0000-4000-8000-000000000911','{"role":"admin"}','{"name":"예시 직원"}'),('00000000-0000-4000-8000-000000000912','{"role":"user"}','{}');
insert into public.pf_messenger_links(user_id, channel, chat_id) values ('00000000-0000-4000-8000-000000000911','telegram','77'),('00000000-0000-4000-8000-000000000912','telegram','78');
insert into public.property_listings(id, title) values ('00000000-0000-4000-8000-0000000091a1','예시 매물');
set role service_role;
do $$ declare a jsonb; b jsonb; c jsonb; begin
  assert public.messenger_draft_add('telegram','78','t:78:1','text','예시 글입니다',null,true) is null, 'not an admin';
  assert public.messenger_draft_add('telegram','99','t:99:1','text','예시 글입니다',null,true) is null, 'a stranger';
  assert public.messenger_draft_add('telegram','77','t:77:1','text','안녕',null,false) = '{"none":true}', 'small talk starts nothing';
  a := public.messenger_draft_add('telegram','77','t:77:2','photo',null,'al',true);
  b := public.messenger_draft_add('telegram','77','t:77:3','photo','설명 글','al',true);
  assert (a->>'fresh')::boolean and (a->>'lead')::boolean and not (b->>'fresh')::boolean and not (b->>'lead')::boolean and a->>'draft' = b->>'draft';
  c := public.messenger_draft_add('telegram','77','t:77:2','photo',null,'al',true);
  assert (c->>'again')::boolean and not (c->>'stored')::boolean and c->>'item' = a->>'item', 'a repeated message is not stored twice';
  perform public.messenger_draft_stored((a->>'item')::uuid,'telegram/other/x.jpg');
  assert public.messenger_draft_add('telegram','77','t:77:2','photo',null,'al',true)->>'stored' = 'false', 'only its own path';
  perform public.messenger_draft_stored((a->>'item')::uuid,format('telegram/%s/%s.jpg',a->>'draft',a->>'item'));
  c := public.messenger_draft_finish('telegram','77',null,false);
  assert c->>'photos' = '1' and c->>'missed' = '1' and c->>'texts' = '1', 'says what was really stored';
  b := public.messenger_draft_add('telegram','77','t:77:4','text','다음 집 전세 3억입니다',null,true);
  assert (b->>'fresh')::boolean and b->>'number' <> a->>'number', 'after 접수 끝 a new one starts';
  assert public.messenger_draft_finish('telegram','78',(b->>'number')::int,true) is null;
end $$;
reset role;
update public.pf_messenger_drafts set last_at = now() - interval '31 minutes' where status = 'open';
set role service_role;
do $$ begin
  assert (public.messenger_draft_add('telegram','77','t:77:5','text','또 다른 집 월세입니다',null,true)->>'fresh')::boolean, 'silence starts a new one';
end $$;
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000912',false), set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000912","app_metadata":{"role":"user"}}',false) \gset
set role authenticated;
do $$ begin
  begin perform public.pf_admin_messenger_drafts(); raise exception 'a member read drafts' using errcode='XX000'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000911',false), set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000911","app_metadata":{"role":"admin"}}',false) \gset
set role authenticated;
do $$ declare r jsonb := public.pf_admin_messenger_drafts(); begin
  assert jsonb_array_length(r) = 3 and r->2->'texts_list' = '["설명 글"]' and jsonb_array_length(r->2->'paths') = 1 and r->0->>'by' = '예시 직원';
  assert public.pf_admin_messenger_draft_done((r->2->>'id')::uuid,'00000000-0000-4000-8000-0000000091a1') and not public.pf_admin_messenger_draft_done((r->2->>'id')::uuid,null);
  assert public.pf_admin_messenger_draft_done((r->1->>'id')::uuid,null);
  assert jsonb_array_length(public.pf_admin_messenger_drafts()) = 1;
end $$;
reset role;
-- This throwaway cluster only: empty the tables so the rollback can be tried.
delete from public.pf_messenger_draft_items; delete from public.pf_messenger_drafts;
\echo ok - one open draft each, repeats ignored, real counts, admins only
