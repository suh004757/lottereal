-- Runs after the office setup of verify-p2-m1.sql (offices A and B, their owners and one assistant), in the same transaction.
select pg_temp.act_as('admin');
select (public.pf_admin_joint_save(null, '{"transaction_type":"monthly","neighborhood":"합성동","name":"합성비밀빌라 101호","deposit":5000,"monthly_rent":80,"source_office":"합성A공인중개사사무소","source_phone":"01000000000","memo":"합성 메모","received_on":"2026-12-01","status":"available","area":29.7}')).id as joint \gset
select pg_temp.check(jsonb_array_length(public.pf_admin_joint_offices()->'offices') = 2 and public.pf_admin_joint_offices()->'shares' = '[]', 'open offices are offered');
select pg_temp.act_as('anon');
select pg_temp.expect_fail('select public.member_list_joint_shares()', '42501');
select pg_temp.act_as('owner_a');
select pg_temp.expect_fail('select public.pf_admin_joint_offices()', '42501');
select pg_temp.expect_fail(format('select public.pf_admin_joint_share(%L,%L,true)', :'joint', :'office_a'), '42501');
select pg_temp.expect_fail('select * from public.pf_joint_shares', '42501');
select pg_temp.check(public.member_list_joint_shares() = '[]', 'nothing is shared by joining alone');
select pg_temp.act_as('admin');
select public.pf_admin_joint_share(:'joint', :'office_a', true);
select public.pf_admin_joint_share(:'joint', :'office_a', true);
select pg_temp.expect_fail(format('select public.pf_admin_joint_share(%L,%L,true)', gen_random_uuid(), :'office_a'), 'P0002');
select pg_temp.expect_fail(format('select public.pf_admin_joint_share(%L,%L,true)', :'joint', gen_random_uuid()), '55000');
\echo ok - only an administrator shares, one listing and one office at a time

select pg_temp.act_as('owner_b');
select pg_temp.check(public.member_list_joint_shares() = '[]', 'another office sees nothing');
select pg_temp.act_as('owner_a');
select public.member_list_joint_shares()->0->>'id' as share \gset
select pg_temp.check((select r->>'answer' is null and not r ? 'status' and not r ? 'area' from (select public.member_list_joint_shares()->0 r) x), 'no detail before the office confirms');
select pg_temp.act_as('owner_b');
select pg_temp.expect_fail(format('select public.member_answer_joint_share(%L,true)', :'share'), 'P0002');
select pg_temp.act_as('asst_a');
select pg_temp.expect_fail(format('select public.member_answer_joint_share(%L,true)', :'share'), '42501');
select pg_temp.act_as('owner_a');
select public.member_answer_joint_share(:'share', true);
select pg_temp.expect_fail(format('select public.member_answer_joint_share(%L,false)', :'share'), 'P0002');
select pg_temp.check((select r->>'status' = 'available' and (r->>'area')::numeric = 29.7 from (select public.member_list_joint_shares()->0 r) x), 'detail after the office confirms');
select pg_temp.check((select t !~ '합성비밀|0100000|메모|consent|phone|memo|name' from (select public.member_list_joint_shares()::text t) x), 'name, phone and notes never leave');
\echo ok - both sides confirm, private fields never leave

select pg_temp.act_as('admin');
select pg_temp.check(public.pf_admin_joint_offices()->'shares'->0->>'last_seen' is not null, 'the day it was seen is on record');
select public.pf_admin_joint_set_hidden(:'joint', true);
select pg_temp.act_as('owner_a');
select pg_temp.check(public.member_list_joint_shares() = '[]', 'hidden listings disappear');
select pg_temp.act_as('admin');
select public.pf_admin_joint_set_hidden(:'joint', false);
select public.admin_set_office_status(:'office_a', 'suspended', '합성 중지');
select pg_temp.act_as('owner_a');
select pg_temp.check(public.member_list_joint_shares() = '[]', 'a stopped office sees nothing');
select pg_temp.act_as('admin');
select public.admin_set_office_status(:'office_a', 'active', '합성 재개');
select public.pf_admin_joint_share(:'joint', :'office_a', false);
select pg_temp.act_as('owner_a');
select pg_temp.check(public.member_list_joint_shares() = '[]', 'stopping works at once');
select pg_temp.act_as('admin');
select public.pf_admin_joint_share(:'joint', :'office_a', true);
select pg_temp.act_as('owner_a');
select pg_temp.check((select r->>'answer' is null from (select public.member_list_joint_shares()->0 r) x), 'sharing again asks again');
select public.member_answer_joint_share((public.member_list_joint_shares()->0->>'id')::uuid, false);
select pg_temp.check(public.member_list_joint_shares() = '[]', 'a wrong listing leaves');
\echo ok - hiding, suspending and stopping take effect at once
rollback;
