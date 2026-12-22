-- 잠실살이 Phase 2 M1 되돌리기 (apply-p2-m1.sql 전용)
-- apply-p2-m1.sql은 새 pf_ 객체만 만든다(기존 테이블·정책·함수 변경 없음, or replace 없음).
-- 안전장치: P2 테이블에 한 줄이라도 있으면 아무것도 지우지 않고 멈춘다(데이터 삭제 금지 하드 레일).
-- CASCADE를 쓰지 않는다. 예상 밖 의존이 있으면 실패하고 트랜잭션 전체가 롤백된다.
begin;
set local lock_timeout = '2s';

do $$
declare
  t text;
  n bigint;
begin
  foreach t in array array['pf_offices','pf_office_events','pf_office_invites','pf_office_members',
    'pf_member_listings','pf_member_listing_events','pf_listing_reports'] loop
    execute format('select count(*) from public.%I', t) into n;
    if n > 0 then
      raise exception 'rollback-p2-m1 중단: public.% 에 % 행이 있음. 데이터가 생긴 뒤에는 이 스크립트를 쓰지 않는다.', t, n;
    end if;
  end loop;
end $$;

drop view public.pf_public_member_listings;

drop function public.pf_registry_targets();
drop function public.pf_expire_member_listings();
drop function public.admin_list_member_listing_events(uuid);
drop function public.admin_member_listing_queue();
drop function public.admin_record_operator_visit(uuid,jsonb);
drop function public.admin_close_member_listing(uuid,text,text,text);
drop function public.admin_resume_member_listing(uuid,text);
drop function public.admin_pause_member_listing(uuid,text,text,timestamptz);
drop function public.report_member_listing(uuid,text,text);
drop function public.member_my_office_context();
drop function public.member_list_my_listings();
drop function public.member_record_visit(uuid,jsonb);
drop function public.member_close_listing(uuid,text,text,text);
drop function public.member_confirm_listing(uuid);
drop function public.member_update_listing(uuid,jsonb);
drop function public.pf_lock_own_listing(uuid, public.pf_office_members);
drop function public.member_post_listing(jsonb);
drop function public.pf_check_listing_payload(jsonb,uuid);
drop function public.pf_member_display_valid(jsonb,text);
drop function public.claim_office_invite(text);
drop function public.admin_list_offices();
drop function public.admin_remove_office_member(uuid,text);
drop function public.admin_issue_office_invite(uuid,text,text);
drop function public.admin_set_office_status(uuid,text,text);
drop function public.admin_review_office_sanction(uuid,text);
drop function public.admin_record_office_registry(uuid,text,text,text,date,date,text);
drop function public.admin_create_office(jsonb);
drop function public.pf_require_posting_office(uuid);
drop function public.pf_my_membership(boolean);
drop function public.pf_valid_visit(jsonb);
drop function public.pf_valid_price_basis(jsonb);
drop function public.pf_valid_mandate(jsonb);
drop function public.pf_valid_text(jsonb,int);
drop function public.pf_valid_past_date(jsonb);
drop function public.pf_log_listing(uuid,uuid,text,text,text);
drop function public.pf_member_listing_snapshot(uuid);

drop trigger pf_member_listing_events_append_only on public.pf_member_listing_events;
drop trigger pf_office_events_append_only on public.pf_office_events;
drop function public.pf_events_append_only();

drop table public.pf_listing_reports;
drop table public.pf_member_listing_events;
drop table public.pf_member_listings;
drop table public.pf_office_members;
drop table public.pf_office_invites;
drop function public.pf_office_open(public.pf_offices);
drop table public.pf_office_events;
drop table public.pf_offices;
drop function public.pf_require_admin_or_service();
drop function public.pf_seoul_today();

commit;
