-- Runs after the office setup of verify-p2-m1.sql (offices A and B, their owners and one assistant), in the same transaction.
select pg_temp.act_as('admin');
select public.admin_issue_office_invite(:'office_a', '소속공인중개사', '합성소속') as tok_agent \gset
select pg_temp.act_as('stranger');
select public.claim_office_invite(:'tok_agent');

select pg_temp.act_as('anon');
select pg_temp.expect_fail(format('select public.member_request_listing(%L)', pg_temp.listing()), '42501');
select pg_temp.expect_fail('select * from public.member_list_listing_requests()', '42501');
select pg_temp.act_as('admin');
select pg_temp.expect_fail('select * from public.member_list_listing_requests()', '42501');
select pg_temp.act_as('owner_a');
select pg_temp.expect_fail(format('select public.member_request_listing(%L)', pg_temp.listing()), '22023');
select pg_temp.expect_fail('select * from public.pf_member_listing_drafts', '42501');
\echo ok - only an assistant sends requests, tables stay closed

select pg_temp.act_as('asst_a');
select pg_temp.expect_fail(format('select public.member_request_listing(%L)', pg_temp.listing() - 'price_basis'), '22023');
select public.member_request_listing(pg_temp.listing()) as r1 \gset
select pg_temp.expect_fail(format('select public.member_decide_listing_request(%L, true)', :'r1'), '42501');
select pg_temp.expect_fail(format('select public.member_post_listing(%L)', pg_temp.listing()), '42501');
select pg_temp.check((select count(*) = 1 and bool_and(mine and status = 'waiting' and requested_name = '합성보조') from public.member_list_listing_requests()), 'assistant sees own');
select pg_temp.act_as('anon');
select pg_temp.check((select count(*) = 0 from public.pf_public_member_listings), 'a request is not public');
select pg_temp.act_as('owner_b');
select pg_temp.check((select count(*) = 0 from public.member_list_listing_requests()), 'other office sees nothing');
select pg_temp.expect_fail(format('select public.member_decide_listing_request(%L, true)', :'r1'), '22023');
\echo ok - nothing is public before approval, other offices see and decide nothing

select pg_temp.act_as('stranger');
select pg_temp.expect_fail(format('select public.member_decide_listing_request(%L, false)', :'r1'), '22023');
select pg_temp.expect_fail(format('select public.member_decide_listing_request(%L, null)', :'r1'), '22023');
select public.member_decide_listing_request(:'r1', true) as l1 \gset
select pg_temp.expect_fail(format('select public.member_decide_listing_request(%L, true)', :'r1'), '22023');
select pg_temp.act_as('postgres');
select pg_temp.check((select posted_by = '00000000-0000-4000-8000-0000000000c1' and status = 'active' from public.pf_member_listings where id = :'l1'), 'published in the name of the approver');
select pg_temp.check((select requested_by = '00000000-0000-4000-8000-0000000000a2' and decided_by = '00000000-0000-4000-8000-0000000000c1' and result_listing_id = :'l1'
  from public.pf_member_listing_drafts where id = :'r1'), 'both people are on record');
\echo ok - approval publishes once and keeps who asked and who approved

-- A price change: a corrected request replaces the first, and a listing edited meanwhile makes it stale.
select pg_temp.act_as('asst_a');
select public.member_request_listing(jsonb_set(pg_temp.listing(), '{legal_display,rent}', '210'), :'l1') as r2 \gset
select public.member_request_listing(jsonb_set(pg_temp.listing(), '{legal_display,rent}', '220'), :'l1') as r3 \gset
select pg_temp.check((select count(*) = 1 from public.member_list_listing_requests() where status = 'waiting'), 'corrected request replaces the first');
select pg_temp.act_as('owner_a');
select pg_temp.check((select current_listing->'legal_display'->>'rent' = '200' and payload->'legal_display'->>'rent' = '220' and not stale
  from public.member_list_listing_requests() where id = :'r3'), 'before and after are both shown');
select public.member_decide_listing_request(:'r3', true);
select pg_temp.act_as('postgres');
select pg_temp.check((select legal_display->>'rent' = '220' from public.pf_member_listings where id = :'l1'), 'approved price applied');
select pg_temp.act_as('asst_a');
select public.member_request_listing(jsonb_set(pg_temp.listing(), '{legal_display,rent}', '230'), :'l1') as r4 \gset
select pg_temp.act_as('postgres');
update public.pf_member_listings set updated_at = updated_at + interval '1 second' where id = :'l1';
select pg_temp.act_as('owner_a');
select pg_temp.check((select stale from public.member_list_listing_requests() where id = :'r4'), 'stale is flagged');
select pg_temp.expect_fail(format('select public.member_decide_listing_request(%L, true)', :'r4'), '55000');
select public.member_decide_listing_request(:'r4', false, '가격을 다시 확인해 주세요');
select pg_temp.act_as('asst_a');
select pg_temp.check((select status = 'declined' and note = '가격을 다시 확인해 주세요' and decided_name = '합성대표' from public.member_list_listing_requests() where id = :'r4'), 'reason comes back');
\echo ok - price change shows before and after, stale requests cannot be approved

select public.member_request_listing(pg_temp.listing()) as r5 \gset
select public.member_withdraw_listing_request(:'r5');
select pg_temp.expect_fail(format('select public.member_withdraw_listing_request(%L)', :'r5'), '22023');
select public.member_close_listing(:'l1', 'completed', 'deal_completed');
select pg_temp.expect_fail(format('select public.member_request_listing(%L, %L)', pg_temp.listing(), :'l1'), '22023');
\echo ok - withdraw own request, close a finished listing

select pg_temp.check((select array_agg(role) = array['대표','소속공인중개사','중개보조원'] and count(*) filter (where me) = 1 from public.member_list_office_people()), 'office people');
select id as asst_member from public.member_list_office_people() where role = '중개보조원' \gset
select pg_temp.expect_fail(format('select public.member_remove_colleague(%L)', :'asst_member'), '42501');
select public.member_request_listing(pg_temp.listing()) as r6 \gset
select pg_temp.act_as('stranger');
select pg_temp.expect_fail(format('select public.member_remove_colleague(%L)', :'asst_member'), '42501');
select pg_temp.act_as('owner_b');
select pg_temp.expect_fail(format('select public.member_remove_colleague(%L)', :'asst_member'), '22023');
select pg_temp.act_as('owner_a');
select id as own_member from public.member_list_office_people() where me \gset
select pg_temp.expect_fail(format('select public.member_remove_colleague(%L)', :'own_member'), '22023');
select public.member_remove_colleague(:'asst_member');
select pg_temp.check((select count(*) = 0 from public.member_list_listing_requests() where status = 'waiting'), 'requests of a leaver are withdrawn');
select pg_temp.act_as('asst_a');
select pg_temp.expect_fail('select * from public.member_list_listing_requests()', '42501');
\echo ok - only the representative removes a colleague, and access ends at once
rollback;
