-- 056 checks on the actual migration schema. Everything is rolled back.
begin;
set local statement_timeout = '30s';
set local plpgsql.check_asserts = on;
do $$
declare
  a uuid := gen_random_uuid(); office uuid; listing uuid; i int; t text;
begin
  foreach t in array array['anon','authenticated'] loop
    assert not has_table_privilege(t,'public.report_revisions','SELECT,INSERT,UPDATE,DELETE'), 'article versions are closed';
    assert not has_table_privilege(t,'public.external_feeds','INSERT,UPDATE,DELETE,TRUNCATE'), 'feeds are read only';
    assert has_table_privilege(t,'public.external_feeds','SELECT'), 'feeds stay readable';
  end loop;
  select o.id into office from public.pf_offices o limit 1;
  insert into auth.users(id,email) values (a,'verify-056@example.invalid');
  insert into public.pf_members(user_id,consent_version) values (a,'2026-12-25-kakao');
  -- The listing content rules are covered by the member listing checks; only the report paths matter here.
  set local session_replication_role = replica;
  if office is null then office := gen_random_uuid(); end if;
  listing := gen_random_uuid();
  insert into public.pf_member_listings(id,office_id,posted_by,transaction_type,legal_display,title,mandate_basis,price_basis)
    values (listing,office,a,'매매','{}','검증 056','{}','{}');
  set local session_replication_role = origin;

  perform set_config('request.jwt.claims','{"role":"anon"}',true);
  perform set_config('request.jwt.claim.sub','',true);
  perform public.report_member_listing(listing,'허위·과장');
  assert (select status from public.pf_member_listings where id=listing)='active', 'one anonymous report does not take a listing down';
  assert (select count(*) from public.pf_listing_reports where listing_id=listing and status='new' and reporter_id is null)=1, 'but staff see it';

  perform set_config('request.jwt.claim.sub',a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a)::text,true);
  perform public.report_member_listing(listing,'기타');
  perform public.report_member_listing(listing,'허위·과장');
  assert (select count(*) from public.pf_listing_reports where listing_id=listing and reporter_id=a)=1, 'one report a day for the same listing';
  delete from public.pf_listing_reports where reporter_id=a;
  perform public.report_member_listing(listing,'허위·과장');
  assert (select status from public.pf_member_listings where id=listing)='paused', 'a member report pauses at once';
  update public.pf_member_listings set status='active' where id=listing;
  update public.pf_listing_reports set status='kept',resolved_by=a,resolved_at=clock_timestamp(),created_at=clock_timestamp()-interval '2 days' where listing_id=listing;
  perform public.report_member_listing(listing,'허위·과장');
  assert (select status from public.pf_member_listings where id=listing)='active', 'a listing staff just checked stays up';
  update public.pf_listing_reports set created_at=clock_timestamp() where reporter_id=a;
  insert into public.pf_listing_reports(listing_id,kind,reporter_id) values (listing,'기타',a);
  begin
    perform public.report_member_listing(listing,'기타');
    assert false, 'daily limit';
  exception when raise_exception then null;
  end;

  for i in 1..5 loop
    insert into public.inquiries(phone,listing_title,message,metadata,created_at) values ('01000000957','검증 056','일반 문의','{"privacy_consent":true,"source":"public-inquiry-mvp","inquiry_type":"callback","source_channel":"website","callback_time":"anytime"}','2020-01-01');
  end loop;
  begin
    insert into public.inquiries(phone,listing_title,message,metadata,created_at) values ('01000000957','검증 056','일반 문의','{"privacy_consent":true,"source":"public-inquiry-mvp","inquiry_type":"callback","source_channel":"website","callback_time":"anytime"}','2020-01-01');
    assert false, 'sixth inquiry in an hour from one number';
  exception when raise_exception then null;
  end;
  insert into public.inquiries(phone,listing_title,message,metadata) values ('01000000958','검증 056','일반 문의','{"privacy_consent":true,"source":"public-inquiry-mvp","inquiry_type":"callback","source_channel":"website","callback_time":"anytime"}');

  set local session_replication_role = replica;
  insert into public.pf_office_members(user_id,office_id,role,display_name,invite_id) values (a,office,'대표','검증',gen_random_uuid());
  set local session_replication_role = origin;
  assert (public.pf_my_membership(false)).office_id=office, 'member reads own office';
  update public.pf_members set deletion_requested_at=clock_timestamp() where user_id=a;
  begin
    perform public.pf_my_membership(false);
    assert false, 'a person who asked to leave lost office access';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
