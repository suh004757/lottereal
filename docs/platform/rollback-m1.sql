-- 잠실살이 M1 되돌리기 (apply-m1.sql 전용)
-- apply-m1.sql은 새 pf_ 객체만 만든다(기존 테이블·정책·함수 변경 없음, or replace 없음).
-- 그래서 되돌리기는 그 객체를 지우는 것으로 끝난다.
-- 안전장치: M1 테이블에 한 줄이라도 있으면 아무것도 지우지 않고 멈춘다(데이터 삭제 금지 하드 레일).
-- CASCADE를 쓰지 않는다. 예상 밖 의존이 있으면 실패하고 트랜잭션 전체가 롤백된다.
begin;

do $$
declare
  t text;
  n bigint;
begin
  foreach t in array array[
    'pf_listing_requests','pf_listing_verifications','pf_request_audit',
    'pf_members','pf_favorites','pf_tenancies','pf_invites',
    'pf_repair_requests','pf_repair_events','pf_channel_monthly','pf_intake_items'
  ] loop
    execute format('select count(*) from public.%I', t) into n;
    if n > 0 then
      raise exception 'rollback-m1 중단: public.% 에 % 행이 있음. 데이터가 생긴 뒤에는 이 스크립트를 쓰지 않는다.', t, n;
    end if;
  end loop;
end $$;

-- 정책은 M1 함수·공개 뷰를 참조하고, 일부 함수는 M1 테이블 타입을 반환한다.
-- 그래서 정책과 트리거 → 뷰 → 함수 → 테이블 순서로 지운다.
do $$
declare r record;
begin
  for r in select policyname, tablename from pg_policies
           where schemaname = 'public' and tablename in (
             'pf_listing_requests','pf_listing_verifications','pf_request_audit',
             'pf_members','pf_favorites','pf_tenancies','pf_invites',
             'pf_repair_requests','pf_repair_events','pf_channel_monthly','pf_intake_items')
  loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;
drop trigger pf_listing_requests_bound_insert on public.pf_listing_requests;
drop view public.pf_public_listing_verifications_h1;

drop function
  public.admin_count_new_intake_items,
  public.admin_create_tenancy,
  public.admin_end_tenancy,
  public.admin_list_intake_items,
  public.admin_list_listing_requests,
  public.admin_list_listing_verifications,
  public.admin_publish_listing_request,
  public.admin_record_listing_verification,
  public.admin_reissue_invite,
  public.admin_set_channel_monthly,
  public.admin_set_intake_status,
  public.admin_set_listing_request_status,
  public.admin_unlist_from_platform,
  public.claim_invite,
  public.pf_admin_m1_ready,
  public.pf_append_listing_verification,
  public.pf_bound_request_insert,
  public.pf_h1_display_valid,
  public.pf_issue_invite,
  public.pf_process_member_deletion,
  public.pf_redact_expired_intake_items,
  public.pf_require_admin,
  public.pf_verification_is_visible,
  public.request_account_deletion,
  public.request_relist,
  public.set_repair_status;

drop table
  public.pf_listing_requests,
  public.pf_listing_verifications,
  public.pf_request_audit,
  public.pf_members,
  public.pf_favorites,
  public.pf_tenancies,
  public.pf_invites,
  public.pf_repair_requests,
  public.pf_repair_events,
  public.pf_channel_monthly,
  public.pf_intake_items;

commit;
