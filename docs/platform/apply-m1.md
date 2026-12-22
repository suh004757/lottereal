# 잠실살이 M1 수동 적용 (오너 SQL Editor)

**운영 미적용.** `apply-m1.sql`은 033 → H1이 포함된 034 → 035 → 036 → 038과 준비 상태/회원 삭제 함수를 단일 트랜잭션으로 적용한다. 자동 마이그레이션·cron에 두지 않는다. 037·039, Auth·Storage 설정, 공유 신규 게시는 제외. 공개 첫 화면 및 가입·등록·계약 스위치는 OFF, 기존 사이트 유지. 사전 확인과 SQL은 오너가 실행한다. 실행 전 오너가 적용 대상 프로젝트와 승인된 브랜치 파일을 대조한다.

## 사전 확인 (읽기 전용)

```sql
select to_regclass('public.property_listings') as legacy_listings,
       to_regclass('auth.users') as auth_users,
       exists(select from pg_extension where extname='pgcrypto') as has_pgcrypto;
select relname from pg_class where relnamespace='public'::regnamespace and left(relname,3)='pf_';
```

기존 M1 객체가 있으면 중단하고 차이를 대조한다. 현재 릴리스와 DB와 백업 시점을 기록한다. 한 SQL Editor 실행으로 전체 파일을 실행한다. 일부만 붙여넣거나 `COMMIT`을 먼저 실행하지 않는다. 2초 잠금 대기 및 쿼리 시간 상한을 둔다. FK 대상 매물/인증 테이블 잠금이 발생할 수 있으므로 설정·대기 시간을 오너가 점검한다.

## 사후 확인 (읽기 전용)

```sql
select to_regclass('public.pf_public_listing_verifications_h1') is not null as h1_view,
       to_regprocedure('public.pf_admin_m1_ready()') is not null as readiness_rpc,
       has_any_column_privilege('anon','public.pf_listing_requests','INSERT') as anon_submit,
       has_function_privilege('authenticated','public.pf_process_member_deletion(uuid)','EXECUTE') as browser_delete;
begin;
set local role anon;
select count(*) as ready_rows from public.pf_public_listing_verifications_h1;
rollback;
```

둘째 확인은 공개 사용자(`anon`) 권한으로 본다. Management API의 읽기 전용 쿼리(`supabase_read_only_user`)로 뷰를 세면 `pf_verification_is_visible` 실행 권한이 없어 `permission denied for function`(HTTP 400)이 난다. 이것은 설계대로이며 M1 결함이 아니다(2026-12-02 로컬 재현). 둘째 확인은 일반 쿼리 경로에서 위처럼 `anon`으로 실행하거나, 공개 REST `GET /rest/v1/pf_public_listing_verifications_h1?select=listing_id&limit=1`이 anon 키로 200인지로 대신한다.

예상: 앞의 두 값 true, 뒤의 두 값 false, 신규 설치 공용 뷰 0건. 별도 세션에서 확인한다. 브라우저 상에서 기존 관리자 기능과 플랫폼 탭을 각각 확인한다. 대리 접수는 별도 승인까지 인입 권한이 없는 상태이며 실제 개인정보를 받지 않는다. DB/API 권한 오류를 준비 대기와 혼동하지 않는다.

## 회원 탈퇴 수동 처리 — Q9 오너 대기

탈퇴 요청된 지정 회원만, 실제 이용자인지·다른 업무/권한·보존 의무가 없는지 확인 후 오너가 `pf_process_member_deletion(uuid)`를 한 건씩 호출한다. 일반 로그인·브라우저 실행 권한 없음. 진행 중인 계약 또는 별도 관리 역할은 거부한다. 플랫폼 회원·찜만 삭제하고 종료 계약·이력은 보존하며 연결만 해제한다. 사용했던 초대는 다시 수락할 수 없게 만료 처리한다. 공유 Auth 계정 삭제·접근 회수 및 기기 내 찜 정리는 별도 확인 사항이며 자동화하지 않는다. 실 처리/cron 없음.

## 복구

적용 오류는 전체 트랜잭션 롤백; SQL Editor가 트랜잭션을 유지하는 경우 `ROLLBACK` 후 사전 확인을 다시 실행한다. 적용 후 문제라면 먼저 프런트 이용 경로를 막고 이전 정적 릴리스로 돌린다. 오너가 플랫폼 앱 전용 RPC/권한 회수를 준비하고 데이터와 이력을 보존한다. 기존 사이트 Auth·매물·사진 권한은 건드리지 않는다. 데이터가 들어간 이후 객체 삭제를 자동으로 하지 않는다. 이전 초안 033–039 다운 SQL은 H1 시그니처 및 038 범위가 달라 여기에는 적용하지 않는다. 영구 복구는 스키마와 의존성 확인 뒤 오너가 승인된 백업 또는 전진 수정으로 처리한다.

적용 직후 사후 확인이 실패했고 M1 테이블이 모두 비어 있으면 `rollback-m1.sql`로 M1 객체만 지워 적용 전 상태로 되돌린다. 이 파일은 테이블에 행이 하나라도 있으면 아무것도 지우지 않고 멈추며, CASCADE를 쓰지 않는다. 로컬 합성 DB 복제본에서 되돌리기 → 적용 → 되돌리기 후 `public` 스키마 덤프가 같음을 확인했다(2026-11-30).

긴급 차단은 다음처럼 새 객체의 권한만 회수한다(영구 적용 이후, 오너만). 기존 계정·매물·사진 권한 및 데이터는 그대로 남는다. 이 절차는 게시면만 차단하며 이미 배포된 회원/계약 기능까지 열었다면 해당 진입점과 허용된 RPC도 별도 목록으로 회수한다.

```sql
begin;
set local lock_timeout = '2s';
revoke execute on function public.pf_admin_m1_ready() from authenticated;
revoke execute on function public.admin_record_listing_verification(uuid,text,text,text,text,text,jsonb,jsonb,text) from authenticated;
revoke select on public.pf_public_listing_verifications_h1 from anon, authenticated;
revoke select (listing_id,tier,listing_scope,verified_at) on public.pf_listing_verifications from anon, authenticated;
commit;
```
