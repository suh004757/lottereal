# 접수 알림·매물 연결 — 검수 후 적용

1. `apply-043-request-watch.sql` → `verify-043-request-watch.sql`, 이어서 `apply-044-link-request.sql` → `verify-044-link-request.sql`. SQL Editor에서 한 번씩 실행한다. 검증 후 관리자 화면을 배포한다. 043은 두 접수 테이블의 쓰기를 막는 `SHARE ROW EXCLUSIVE` 잠금을 잡고 기존 미처리 건수를 기록한다. 잠금 대기 2초, 개별 문장 30초 제한이며 실패 시 전체 트랜잭션이 취소된다. 044는 호출 시 접수 → 매물 순서로 행 잠금을 잡고 커밋 시 해제한다.
2. 운영 체크아웃 `/opt/data/projects/lottereal`에서 ` /usr/bin/python3 scripts/platform_request_watch.py`로 보낼 문구만 확인한다. `/opt/data/.env`(또는 `LOTTEREAL_ENV`)의 기존 Supabase 서비스·오너 카카오 설정을 사용한다. 연습 모드는 카카오에 접근하거나 로컬 커서를 소비하지 않는다.
3. 승인 후 한 호스트에서만 5분마다 등록한다. 같은 상태 경로를 사용한다.

```cron
*/5 * * * * cd /opt/data/projects/lottereal && umask 077 && /usr/bin/python3 scripts/platform_request_watch.py --send
```

상태 기본 경로는 `/opt/data/state/lottereal/platform-request-watch.json`(권한 0600)이다. 손상 시 이전 정상 커서를 복원한다. 상태가 없다면 043 백필과 그 이후 이벤트 전체를 첫 발송 대상으로 본다. 보낸 사실을 로컬에 기록하기 전 강제 종료되거나 카카오가 수락한 뒤 응답이 끊기면 재시도에서 중복될 수 있다. 카카오 API에 이 발송의 멱등 키가 없어 이 구간의 정확히 한 번 전달은 보장할 수 없다.

되돌릴 때는 예약을 먼저 중단하고 관리자 화면을 이전 버전으로 돌린 뒤 044, 043 순으로 rollback SQL을 실행한다. 044 롤백은 이미 생긴 연결·감사 기록을 되돌리지 않는다. 043 롤백은 건수용 이벤트 기록을 삭제하므로 재적용 시 기존 커서를 그대로 재사용하지 않는다. 이 경우 다시 백필되는 미처리 건이 재알림될 수 있다.
