# 건축물대장 조회 배포 순서

1. 재시도와 부분 성공 수정은 기존 062에서 독립적으로 배포할 수 있다. Edge Function과 기존 매물 편집 화면을 함께 반영한다.
2. `apply-063-building-member-access.sql`은 062 다음에 적용한다. 손님 스위치는 기본 꺼짐이다. `verify-063-building-member-access.sql`은 격리 DB에서 실행한다.
3. 063용 Edge Function을 반영하고 웹 화면을 반영한다. 손님 스위치를 켜기 전에 관리자·사무소 조회, 손님 차단, 비로그인 접수, 모바일 PDF 저장을 확인한다.
4. 개방을 승인한 뒤 `building_register_settings.customer_enabled`를 켠다. 문제가 있으면 스위치부터 끈다. 063 자체를 되돌릴 때는 웹 변경을 되돌리고 062 호환 Edge Function으로 복구한 뒤 `rollback-063-building-member-access.sql`을 적용한다.

서울 날짜 기준으로 조회를 세며, 전체 8,000건은 공공 API에 시도한 페이지와 재시도를 포함한다. 직원은 서비스 내부의 전체 제한에 걸리지 않지만 제공 기관이 별도로 정한 한도는 넘을 수 없다. 표제부만 주소별로 캐시하며 조회한 회원이나 호수는 캐시하지 않는다. 063 이전 캐시에는 구조가 없을 수 있으며 갱신 전까지 ‘대장에 없음’으로 표시된다. 이어 조회는 15분 동안 최대 네 번 가능하다.

검증은 가짜 공공 API 응답으로 진행한다. `node --test tests/test_building_register.mjs`, 브라우저 테스트 `tests.test_building_page_browser`와 `tests.test_building_register_browser`, 정적 검사 `python3 scripts/maintenance_check.py --local-only`를 사용한다. 배포 전에는 격리된 별도 DB 세션에서도 고객 동시 요청을 검증하고, 실제 휴대폰의 PDF 저장 동작과 로그인 복귀를 확인한다.
