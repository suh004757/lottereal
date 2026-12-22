# 매일 글 오프라인 시험

운영 CMS와 실제 `main`에는 쓰지 않았다. 세 초안은 공개 출처만 사용했고, 격리된 `legalbot` 프로필을 `/opt/hermes/.venv/bin/hermes -p legalbot` 경로로 실행해 실제 JSON 응답을 받았다. 결과는 모두 `EDIT`였고, 원문 일치 교체와 최종 SHA-256 검사를 거쳐 고정 검사에 통과했다.

| 시험 글 | Legal Bot | 최종 SHA-256 |
|---|---|---|
| 공동명의 주택 임대차 서명 확인 | EDIT | `421a8d957cc3dfd8dd8d3fbe226286dac3b064f5c5012a215f9eaedac7d9874b` |
| 집·상가 광고 전 원자료 준비 | EDIT | `e1c12c46a86268f29184442a06138162f7e4c494853d72fc0568e0a4c7016b23` |
| 상가 시설 인수와 원상복구 기록 | EDIT | `9976e64bdf2e870303260c5ba0d1cbc382d40a6593cdb0e5fdfedb36dcc600c4` |

각 문서에는 검수 전 글, Legal Bot 원 응답, EDIT 적용 후 글을 순서대로 남겼다.

- [공동명의 주택 임대차](shared-owner.md)
- [광고 전 원자료 준비](listing-ad.md)
- [상가 원상복구 기록](store-restoration.md)
- [글 작성 프롬프트 초안](article-author-prompt-draft.md)

## 안전한 실행 경계

현재 CLI는 아래 준비·검수만 제공한다. 운영 발행 명령은 없다.

```bash
python3 scripts/daily_article_job.py prepare-only ARTICLE.json /outside-repo/queue/article.json
python3 scripts/daily_article_job.py legal-review /outside-repo/queue/article.json
python3 scripts/daily_article_job.py validate /outside-repo/queue/article.json
```

`prepare-only`는 저장소 밖 파일만 허용한다. `legal-review`는 별도 프로필 응답의 스키마와 검수 대상 해시를 확인한다. `validate`는 EDIT 원문을 정확히 한 번만 바꾸고 최종 해시, 필수 섹션, 고지, 근거, 실제 URL, 중복, 개인정보·비밀값과 HTML 허용 목록을 다시 검사한다.

발행 트랜잭션은 가짜 CMS와 임시 Git 원격에서만 리허설했다. 시험 영수증의 해시는 본문 일치만 증명하며, 글 작성자가 수정 가능한 파일의 문자열만으로 검수자 신원을 증명하지 않는다. 운영 전에는 발행 실행 주체가 그 실행 안에서 Legal Bot에 직접 요청하고 응답을 받아야 하며, 글 작성자가 쓸 수 없는 검수 기록과 별도 승인된 배포 권한이 필요하다. 이 조건을 갖추기 전에는 cron에 연결하면 안 된다.
