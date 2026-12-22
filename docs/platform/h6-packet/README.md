# P2-H6 재검토 묶음

- 기준 코드: `origin/main` `ad5116e3b31a77ef8bfea3aa442c95c7dacaa373`와 이 묶음을 갱신한 `bot/platform-launch-rehearsal` 변경분.
- 약관 초안: [member-terms-draft.md](../member-terms-draft.md)
- 개인정보 초안: [privacy-consent-p2-draft.md](../privacy-consent-p2-draft.md)
- 기존 문구 화면의 글자 기록: [transcript.md](transcript.md)
- G 실행 경계와 재실행 항목: [launch-rehearsal.md](../launch-rehearsal.md)
- 상태: 운영 사이트의 회원 매물·로그인·등록 요청·계약·문의 배정·사진 스위치는 모두 꺼져 있고, 운영 DB·Auth·Storage에는 적용하지 않았다. H6 승인으로 적지 않는다.

## 문구 검토용 화면 01~11

| 파일 | 내용 | 질문 |
|---|---|---|
| `01-list.png` | 목록. 확인 시각순, 광고주와 롯데부동산 방문 표시 | Q11, Q13 |
| `02-detail-cobroker.png`, `03-detail-cobroker-pc.png` | 공동중개 가능 매물 상세 | Q11, Q12, Q13 |
| `04-detail-direct.png` | 공동중개 불가 매물 상세. 롯데 방문 `기록 없음` | Q12, Q13 |
| `05-office-post.png` | 회원 사무소가 근거를 적고 게시를 확인한 뒤 | Q10, Q11 |
| `06-reported.png`, `07-list-paused.png` | 익명 신고, 목록에서 내려감 | Q10 |
| `08-admin-queue.png` | 관리자 중단 대기. 계약 체결 통보 건과 신고 건 구분 | Q10 |
| `09-admin-resumed.png`, `10-list-resumed.png` | 근거를 적고 다시 게시, 목록 복귀 | Q10 |
| `11-admin-registry.png` | 사무소 등록 대조 `사람 확인`, 처분 기간 | Q11 |

이 화면들은 기존 합성 문구 검토용이다. 화면 코드는 실제 파일이지만 서버 응답은 합성 값이며 캡처용 복사본에서만 스위치를 켰다.

## G 실제 합성 Auth/REST 화면

`01-admin-office-invite-{390,1280}.png`부터 `09-admin-office-closed-{390,1280}.png`까지는 G 리허설에서 새로 만든 비식별 자료다.

| 번호 | 관찰 상태 |
|---|---|
| 01 | 관리자 사무소 등록·영업 대조·활동 전환·초대 발급 뒤. 초대값은 캡처 전에 제거 |
| 02 | 초대 수락 뒤. 주소 조각 제거 확인 |
| 03 | 회원 글 붙여넣기·빈칸 채우기·게시 뒤 |
| 04 | 비회원 공개 상세와 문의 역할 표시 |
| 05 | 익명 거래완료 신고 접수 뒤 |
| 06 | 관리자 중단 대기에서 신고 매물 확인 |
| 07 | 관리자 재개 처리 뒤 |
| 08 | 비회원 공개 상세 복귀 |
| 09 | 사무소 폐업 기록 뒤 공개 제외 |

각 상태를 390px와 1280px에서 확인했고 가로 넘침 0, 콘솔 오류 0이었다. 실제 합성 Auth/REST를 사용했으며 45일 자동 내림만 정확한 대상 한 건을 잠근 롤백 트랜잭션으로 확인했다. 이번 실행이 만든 사무소와 매물만 비활성화·내림 처리했고 기존 합성 행은 수정하거나 삭제하지 않았다.

## 이 묶음이 증명하지 않는 것

- 운영 적용, 운영 권한, Pages 배포, H6 승인
- 일반 가입·찜 동기화, 등록 요청, 계약 후 화면의 실제 합성 브라우저 종단
- 손님 연락처 저장·회원 사무소 전달 기능
- 회원 사진의 공개 전달 경로
- 관청의 일반 자료 요청을 기록하는 별도 관리자 화면

위 미실행 항목과 최종 H 재실행 조건은 [launch-rehearsal.md](../launch-rehearsal.md)에 구분했다.
