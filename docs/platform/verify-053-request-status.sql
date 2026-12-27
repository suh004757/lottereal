-- 053 checks on the actual migration schema. Everything is rolled back.
begin;
set local statement_timeout = '30s';
set local plpgsql.check_asserts = on;
do $$
declare
  admin_id uuid := gen_random_uuid(); s uuid; o uuid; other_s uuid; listing uuid;
  t text; original text; owner_token text; other_token text; payload jsonb;
  scope_start timestamptz := clock_timestamp() - interval '1 second';
begin
  assert not public.pf_request_status_enabled(), 'switch default';
  foreach t in array array['anon','authenticated','service_role'] loop
    assert not has_table_privilege(t,'public.pf_request_status_links','SELECT,INSERT,UPDATE,DELETE');
    assert not has_table_privilege(t,'public.pf_request_status_config','SELECT,UPDATE');
    assert not has_function_privilege(t,'public.pf_request_status_payload(text,uuid)','EXECUTE');
  end loop;
  assert not has_function_privilege('anon','public.pf_admin_request_status_issue(text,uuid)','EXECUTE');
  assert not has_function_privilege('service_role','public.pf_request_status_read(text)','EXECUTE');
  execute 'set local role authenticated';
  begin
    perform public.pf_admin_request_status_issue('seek',gen_random_uuid());
    raise exception 'non-admin issued a link';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'app_metadata',jsonb_build_object('role','admin'))::text,true);
  update public.pf_seek_config set enabled=true;
  execute 'set local role anon';
  payload := public.pf_submit_seek_with_status('매매',array['잠실동'],12345,null,'2개','빨리','{}','01000000853',null,'seek-2026-12-27',null);
  assert payload = '{"token":null}'::jsonb, 'disabled issuance must not break submit';
  execute 'reset role';
  assert exists (select from public.pf_seek_requests where phone='01000000853' and created_at>=scope_start);
  update public.pf_request_status_config set enabled=true;
  execute 'set local role anon';
  t := public.pf_submit_seek_with_status('매매',array['잠실동'],23456,null,'2개','빨리','{}','01000000854','검증용 이름','seek-2026-12-27','seek-public-2026-12-27')->>'token';
  assert t ~ '^[0-9a-f]{64}$', 'submit returns a credential';
  assert public.pf_submit_seek_with_status('매매',array['잠실동'],23456,null,'2개','빨리','{}','01000000854','검증용 이름','seek-2026-12-27','seek-public-2026-12-27') = '{"token":null}'::jsonb, 'duplicate must not rotate or expose credential';
  other_token := public.pf_submit_seek_with_status('전세',array['삼전동'],45678,null,'상관없어요','빨리','{}','01000000855',null,'seek-2026-12-27',null)->>'token';
  owner_token := public.pf_submit_listing_request_with_status('매매','아파트','검증용 비공개 주소','잠실동',34567,null,null,null,null,'검증용 비공개 메모','검증용 이름','01000000856','소유자',true,true)->>'token';
  assert public.pf_request_status_set_ended(owner_token,true) is null, 'owners cannot change state';
  execute 'reset role';
  select id into strict s from public.pf_seek_requests where phone='01000000854' and created_at>=scope_start;
  select id into strict other_s from public.pf_seek_requests where phone='01000000855' and created_at>=scope_start;
  select id into strict o from public.pf_listing_requests where owner_phone='01000000856' and created_at>=scope_start;
  assert exists (select from public.pf_request_status_links where seek_id=s and token_hash=sha256(convert_to(t,'UTF8')));
  payload := public.pf_request_status_read(t);
  assert payload = jsonb_build_object('kind','seek','transaction_type','매매','places',jsonb_build_array('잠실동'),
    'amount',23456,'monthly',null,'status','new','ended_by_self',false,'listings','[]'::jsonb,
    'history',jsonb_build_array(jsonb_build_object('status','new','date',to_char(clock_timestamp() at time zone 'Asia/Seoul','YYYY-MM-DD')))), 'browser response contract';
  assert public.pf_request_status_read(other_token)->>'amount' = '45678', 'other request isolated';
  assert public.pf_request_status_read(owner_token)->>'amount' = '34567';
  assert public.pf_request_status_read('incorrect') is null;
  assert not (public.pf_request_status_read(owner_token)::text like '%검증용%');
  perform public.pf_admin_update_seek(s,'publish');
  -- Within this one DO statement, model the next public read's clock.
  update public.pf_seek_requests set approved_at=statement_timestamp() where id=s;
  assert exists(select from public.pf_public_seeks() v join public.pf_seek_requests r on r.public_id=v.id where r.id=s);
  assert (public.pf_request_watch_batch(scope_start,null,'status_verify')->'counts'->>'seek_request')::int >= 3;
  payload := public.pf_request_status_set_ended(t,true);
  assert payload->>'status'='done' and payload->>'ended_by_self'='true';
  assert not exists(select from public.pf_public_seeks() v join public.pf_seek_requests r on r.public_id=v.id where r.id=s);
  assert not exists(select from public.pf_match_intro_watch_page('seeks',0) v where v->>'id'=s::text);
  assert exists(select from public.pf_request_watch_events where source_id=s and event_kind='seek_request'), 'no event deleted';
  assert (public.pf_request_watch_batch(scope_start,null,'status_verify')->'counts'->>'seek_request')::int = 2,
    'self-ended request is no longer counted in staff notifications';
  assert exists(select from public.pf_admin_list_seeks('done',0,s) where ended_by_self);
  payload := public.pf_request_status_set_ended(t,false);
  assert payload->>'status'='new' and payload->>'ended_by_self'='false';
  assert not exists(select from public.pf_public_seeks() v join public.pf_seek_requests r on r.public_id=v.id where r.id=s);
  assert exists(select from public.pf_seek_requests where id=s and approved_at is null and removed_at is null), 'undo returns to staff approval';
  perform public.pf_admin_update_seek(s,'publish');
  perform public.pf_admin_update_seek(s,'remove');
  perform public.pf_request_status_set_ended(t,true);
  perform public.pf_request_status_set_ended(t,false);
  assert exists(select from public.pf_seek_requests where id=s and removed_at is not null), 'undo keeps a staff removal';
  assert public.pf_request_status_set_ended(other_token,true)->>'ended_by_self'='true', 'works without publication consent';
  perform public.pf_admin_update_seek(s,'searching');
  assert public.pf_request_status_read(t)->>'status'='searching';
  insert into public.property_listings(title,description,property_type,address,city,district,price,currency)
    values ('시험용 매물','시험 자료','매매','시험 주소','서울','잠실동',23456,'KRW') returning id into listing;
  insert into public.pf_match_intro_states(seek_id,source,target_id,price_key,decision,decided_at,decided_by,revision,actor_id,changed_at)
    values (s,'listing',listing,'test','introduce',clock_timestamp(),admin_id,1,admin_id,clock_timestamp()),
      (s,'request',o,'test','introduce',clock_timestamp(),admin_id,1,admin_id,clock_timestamp());
  assert public.pf_request_status_read(t)->'listings'=jsonb_build_array(jsonb_build_object('id',listing,'title','시험용 매물','site','lotte')),
    'only the public listing is linked, never the private owner request';
  insert into public.pf_listing_verifications(listing_id,tier,intake_channel,transaction_type,legal_display,verification_evidence,verified_by)
    values (listing,'owner_listed','전화','매매','{}','{}',admin_id);
  assert public.pf_request_status_read(t)->'listings'=jsonb_build_array(jsonb_build_object('id',listing,'title','시험용 매물','site','jamsilsari'));
  update public.pf_match_intro_states set decision='skip' where seek_id=s and target_id=listing;
  assert public.pf_request_status_read(t)->'listings'='[]'::jsonb, 'undo hides introduction';
  perform public.pf_admin_link_listing_request(o,listing);
  assert public.pf_request_status_read(owner_token)->'listings'->0->>'id'=listing::text;
  insert into public.pf_listing_verifications(listing_id,tier,verified_by) values (listing,'withdrawn',admin_id);
  assert public.pf_request_status_read(owner_token)->'listings'->0->>'site'='lotte', 'withdrawal returns the listing to the other site';
  update public.property_listings set closed_at=clock_timestamp() where id=listing;
  assert public.pf_request_status_read(owner_token)->'listings'='[]'::jsonb, 'closed listing is not linked';
  update public.pf_listing_requests set owner_phone=null,owner_name=null where id=o;
  assert public.pf_request_status_read(owner_token) is null, 'redaction revokes owner access';
  original := t;
  t := public.pf_admin_request_status_issue('seek',s)->>'token';
  assert t<>original and public.pf_request_status_read(original) is null;
  assert public.pf_admin_request_status_cancel('seek',s) and public.pf_request_status_read(other_token) is not null;
  assert public.pf_request_status_read(t) is null;
  update public.pf_seek_requests set created_at=clock_timestamp()-interval '181 days' where id=other_s;
  update public.pf_seek_audit set event_at=clock_timestamp()-interval '181 days' where request_id=other_s;
  assert public.pf_request_status_read(other_token) is null, 'inactivity expiry';
  perform public.pf_admin_update_seek(other_s,'contacted');
  assert public.pf_request_status_read(other_token) is not null, 'recorded status refreshes activity';
  delete from public.pf_seek_requests where id=other_s;
  assert public.pf_request_status_read(other_token) is null, 'deletion revokes';
end $$;
rollback;
