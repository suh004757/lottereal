# 073 외부 광고 맞추기

관리자·공개 화면이나 예약 작업 없이 서버 CLI에서만 실행합니다. 071과 072 이후 `apply-073-ad-sync.sql`, `verify-073-ad-sync.sql` 순서입니다. `rollback-073-ad-sync.sql`은 073 RPC를 중단하며 이미 반영된 값, 비공개 초안, 감사 기록과 옛 번호를 보존합니다. 이미 한 건을 되돌려야 할 때는 기록의 전후 값을 대조해 직원이 수정합니다. 자동 역적용은 하지 않습니다.

```sh
python3 scripts/ad_sync.py plan --input ads.json --out plan.json
python3 scripts/ad_sync.py apply --plan plan.json --only same,changed,renewed,new --input ads.json
python3 scripts/ad_sync.py apply --plan plan.json --only same,changed,renewed,new --input ads.json --commit
```

- `--input`은 선택한 항목에 `new`나 `learn`이 있을 때 필수입니다. 원래 파일의 바이트 단위 SHA-256을 대조합니다. `learn`은 현재 광고 번호와 지번이 일치할 때 확인된 호수·건물 동의 빈칸만 채웁니다. 계획과 결과에는 학습 항목 이름만 남기고 계획의 값은 `***`로 가립니다. 입력 원문과 계획은 둘 다 내부 자료로만 보관하세요. 자유 입력인 광고 제목·연락처·이름·메모는 가져오지 않습니다.
- `plan`은 읽기 전용입니다. `apply`도 `--commit` 없이는 미리보기만 돌려줍니다. `--only`는 항목 종류를 선택합니다. `renewed`와 `changed`가 같이 표시된 항목은 둘 중 하나를 골라도 통째로 반영합니다. `missing`/`conflict`는 선택해도 `review`일 뿐이며 종료나 숨김 처리는 하지 않습니다. 종료 코드 1은 건별 실패가 있어 결과를 확인해야 한다는 뜻이고, 2는 입력·권한·오래된 계획·연결 등으로 호출이 완료되지 않은 경우입니다.
- 첫 커밋은 그 계획 ID를 소비합니다. 같은 ID를 다시 호출하면 첫 기록 그대로 반환합니다. 다른 필터 또는 실패 건 재시도가 필요하면 새 계획을 만드세요. 전체 관측 시각과 재고 스냅샷을 검증한 뒤 건별로 처리합니다. 적용 또는 미리보기 중 다른 쓰기와 잠금이 경합하면 대기하지 않고 전체를 거절합니다. 다시 계획을 생성하고 검토하세요.
- 가격은 만원, 입력과 초안의 `fee`는 원, 공개 관리비는 만원입니다. 공개 설명은 071의 정형 문구만 수정합니다(가격은 071 설명에 없고 별도 열에 저장). 관리비가 없던 광고에 새 양수 금액만 들어오면 부과 기준을 추측하지 않고 실패로 남깁니다. 공개 중인 미확인 광고 외의 검증 단계, 사진, 대장 값, 자체 번호 장부를 변경하지 않습니다.
- 입주일은 뜻으로 비교합니다. 실제 변경의 `before`는 저장 원문이고 `after`는 표준 표기입니다. `즉시입주`는 071과 편집기 호환을 위해 저장할 때 `즉시`로 씁니다. 기존 073 DB에서도 이 SQL을 다시 적용하고 검증한 뒤 새 계획(버전 2)을 만드세요.
- 커밋 중 관련 재고 표에 쓰기 잠금(SHARE ROW EXCLUSIVE)을 잡아 새 후보가 끼어드는 것을 막습니다. 일반 조회는 가능하지만 다른 매물 쓰기는 짧게 기다릴 수 있습니다. 운영 데이터 규모에서 실행 시간과 쓰기 경합은 별도로 확인해야 합니다.

검증: `python3 -m unittest discover -s tests -p test_ad_sync.py`, `node scripts/run_ad_sync_073_db.mjs`(072와 동일한 `PG_TEST_BIN` 및 `PG_TEST_NODE_PG` 설정). 합성 자료의 계획 부분을 보려면 DB 시험에 `PG_TEST_PRINT_PLAN=1`을 추가합니다.
