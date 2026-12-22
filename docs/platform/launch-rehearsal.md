# G 합성 전체 흐름 리허설 기록

기준: G 문서 커밋 `4b7bde3e9eb5ca21ecb19a5f955a5e243d854492`. 운영 DB·Auth·Storage·스위치·Pages는 바꾸지 않았다. 승인된 합성 환경에서만 화면 스위치를 켰고, 기존 합성 행은 수정하거나 삭제하지 않았다. 새 자체·회원 매물은 내리고, 새 계약은 종료하고, 새 사무소는 비활성화했다. 비밀값과 초대값은 출력·캡처하지 않았다.

## 이번 실행에서 관찰한 것

`platform_lifecycle_rehearsal.py`와 `platform_remaining_rehearsal.py`를 실제 합성 Auth/REST/PostgreSQL과 Chromium에 연결했다. 테스트가 가로챈 로컬 페이지에서만 로그인·계약·회원 공개·문의 배정 스위치를 켰고, 외부로 요청이나 연락처를 보내지 않았다.

| 흐름 | 390px | 1280px | 백엔드 경계 | 결과 |
|---|---:|---:|---|---|
| 관리자 사무소 등록·영업 대조·활동 전환·초대 | 통과 | 통과 | 실제 합성 Auth/REST | 넘침 0, 콘솔 오류 0 |
| 초대 수락·주소 조각 제거 | 통과 | 통과 | 실제 합성 Auth/REST | 통과 |
| 회원 글 붙여넣기·빈칸 채우기·게시 | 통과 | 통과 | 실제 합성 Auth/REST | `0` 보증금·월세 값 보존, 통과 |
| 손님 상세·문의 역할 표시 | 통과 | 통과 | 실제 공개 뷰 | 통과 |
| 익명 신고 → 즉시 중단 | 통과 | 통과 | 실제 합성 REST | 재조회에서 `paused/report` 확인 |
| 관리자 중단 대기 → 재개 | 통과 | 통과 | 실제 합성 REST | 공개 상세 복귀 확인 |
| 31일 공개 제외 → 재확인 복귀 | 통과 | 통과 | 실제 PostgreSQL + REST | 통과 |
| 45일 자동 내림 대상 | 화면 전환 확인 | 화면 전환 확인 | 단일 롤백 트랜잭션 | 이번 합성 매물 한 건만 대상, 반환 1, 상태 재조회 후 롤백 |
| 폐업 기록 → 공개 제외 → 회원 내림 | 통과 | 통과 | 실제 합성 REST | 통과 |
| 공동중개 회원 매물 문의 역할 | 통과 | 통과 | 실제 합성 공개 뷰 | 롯데부동산 전화 링크, 손님 연락처 저장·전달 요청 0 |
| 관리자 자체 매물 붙여넣기 → 게시 기록 → 손님 상세 → 내림 | 통과 | 통과 | 실제 합성 Auth/REST | 공개 재조회와 종료 내림 통과 |
| 새 Auth 계정 → 회원 정보 입력 → 기기 찜 동기화 | 통과 | 통과 | 실제 합성 Auth/REST | `pf_members` 가입과 정확한 `pf_favorites` 행 재조회 통과 |
| 계약 생성 → 임대인 초대 수락 → 종료 후 화면 | 통과 | 통과 | 실제 합성 Auth/REST | 종료 상태와 `매물 재등록 요청` 화면 통과 |
| 집 내놓기 등록 요청 | 통과 | 통과 | **브라우저 모의 경계** | 폼·동의·단일 payload·완료 화면만 확인, DB 행 없음 |

재실행:

```sh
PYTHONPATH=/opt/data/cache/scratch/h1-fields-runtime/site python3 -m scripts.platform_lifecycle_rehearsal \
  --env-file /opt/data/jamsilsari-local/supabase-local.env \
  --host host.docker.internal \
  --fixture-admin-field JSL_SERVICE_ROLE_KEY \
  --chromium /opt/data/cache/ms-playwright/chromium-1248/chrome-linux64/chrome \
  --out <저장소 밖 증거 폴더>

python3 -m scripts.platform_remaining_rehearsal \
  --env-file /opt/data/jamsilsari-local/supabase-local.env \
  --host host.docker.internal \
  --fixture-admin-field JSL_SERVICE_ROLE_KEY \
  --chromium /opt/data/cache/ms-playwright/chromium-1248/chrome-linux64/chrome \
  --out <저장소 밖 증거 폴더>
```

인수에는 환경변수 **이름**만 쓰며 값을 명령줄이나 로그에 넣지 않는다.

## 실제 합성과 모의 경계

아래처럼 성공 화면과 실제 서버 권한을 구분한다. 운영 게이트가 닫힌 기능을 우회해 실제 기능으로 기록하지 않는다.

| 흐름 | 실제 합성 증거 | 모의·남은 경계 |
|---|---|---|
| 자체 매물 게시·공개·내림 | 실제 Auth/REST와 공개 뷰 | 합성 DB에는 선택 H1 확장이 없어 기존 표시 항목 양식으로 실행 |
| 가입·찜 | 실제 Auth, 회원 INSERT, 찜 INSERT·재조회 | 실제 이메일 발송·Google OAuth 없음; 관리자 API로 만든 합성 Auth 계정 사용 |
| 등록 요청 | 실제 폼·검증·payload와 완료 화면 | M1이 anon·service 요청 INSERT를 의도적으로 revoke하므로 브라우저 응답만 모의. DB 접수·관리자 검토·게시는 **미실행** |
| 계약 후 화면 | 실제 계약·초대 claim·참여자 조회·종료 | 재등록 요청은 화면 노출까지만, 전송하지 않음 |
| 회원 문의 | 실제 공동중개 분기와 `tel:` 링크 | 연락처 입력·저장·사무소 전달 기능은 없고 전화 발신도 하지 않음 |
| 회원 사진 | 없음 | 다른 D 작업 범위. 여기서는 증명하지 않음 |

## 증거 파일

`h6-packet/01-admin-office-invite-{390,1280}.png`부터 `10-member-inquiry-routed-{390,1280}.png`, 그리고 `11-admin-own-paste-posted-{390,1280}.png`부터 `15-contract-ended-dashboard-{390,1280}.png`까지가 실제 실행에서 만든 비식별 화면이다. 단, 파일명에 `registration-request-browser-mock`가 있는 14번은 위 표의 브라우저 모의 경계다. H6의 기존 한 자리 번호 화면은 문구 검토용 합성 캡처이며 실제 Auth/REST 실행 증거와 구분한다.
