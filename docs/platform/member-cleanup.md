# 회원 정리 (사람이 확인하고 실행)

- 탈퇴 요청: `select user_id, deletion_requested_at from pf_members where deletion_requested_at is not null` 로 확인하고, 한 명씩 `select pf_process_member_deletion('<user_id>')` 를 실행한 뒤 Supabase 인증 화면에서 그 계정을 지웁니다. 찜은 함께 지워집니다.
- 가입을 마치지 않은 계정(24시간 지남): 인증 화면에서 지울 후보만 아래로 찾습니다. 관리자, 가족, 회원 사무소 계정은 빠집니다.

```sql
select u.id, u.created_at from auth.users u
where u.created_at between '2026-12-25' and now() - interval '24 hours'
  and coalesce(u.raw_app_meta_data->>'role','') = ''
  and not exists (select from pf_members m where m.user_id = u.id)
  and not exists (select from family_listing_members f where f.user_id = u.id);
```

- 집 내놓기: `scripts/purge_platform_requests.py --apply --service <이름>`이 닫힌 지 5일이 지났거나 접수한 지 30일이 지난 요청의 이름·전화번호·주소·내용을 지웁니다. 30일이 지나도록 처리하지 않은 요청은 닫힘으로 바뀝니다. **예약은 아직 없습니다.** 첫 접수 뒤 30일 안에 매일 실행하도록 오너 승인을 받아 예약해야 합니다.

처리한 날짜와 건수만 기록하고 이름, 이메일, 전화번호는 남기지 않습니다.
