# 전체 처리 속도 개선 — #413

2026-10-09 최초 승인 순서: 공통 계측 → 가능일·주급 요청 감소 → 배정 조회 통합 → 느린 SQL 개선 → 사진 썸네일.
현재 이 문서의 공통 계측은 source 후보이며 운영 적용이나 실제 속도 개선 완료를 뜻하지 않는다.

최신 사용자 조정: 가능일 누락 방지 #427을 먼저, 사진 정상 UAT는 별도 트랙으로 진행하고
#417/#418/#419를 최신 dev와 통합·릴리스한다. 드문 null을 운영 장애 유발로 강제 재현하지
않으며 fixture와 실제 미검증을 구분한다. 사진 flag는 임의 활성화하지 않는다. 실제 측정 후
#411을 추진한다. 현재 프런트 e2b95d8의 DOCS/32·33/#206·207에 이 순서를 인계했다.

## #711 객실과 배정 영향 조회의 구간별 시간

Edge의 아래 두 조회에 추가하는 개발 후보이며 운영 배포와 실측은 별도다.
성공한 응답만 기존 `api_total`과 함께 세 구간의 `Server-Timing` 값을 제공한다.

| GET 경로 | 인증 | RPC 왕복 | 응답 자료 변환 |
|---|---|---|---|
| `/v1/rooms` (날짜 생략·지정) | `rooms_auth` | `rooms_rpc` | `rooms_convert` |
| `/v1/assignments/commit-impact` | `assignment_impact_auth` | `assignment_impact_rpc` | `assignment_impact_convert` |

각 필드는 `rooms_rpc;dur=12.3`처럼 밀리초로 표시한다. 인증은 기존 요청 인증 함수의
실행 시간이다. RPC는 DB 호출을 시작한 뒤 결과를 받을 때까지의 시간으로, 통신과
DB API 처리를 포함한다. 변환은 그 결과를 검사하고 업무 응답 객체로 만드는 시간이다.
경로 판정·요청 검증·JSON 직렬화 등도 포함하는 `api_total`과 세 구간의 합은 다를 수 있다.
기존 Fastify와 그 외 경로는 공통 시간 또는 각 경로의 기존 지표를 유지한다.

성공한 요청마다 `rooms_read_timing` 또는 `assignment_impact_read_timing` 이벤트 한 건을
남긴다. `durationsMs`에는 auth·rpc·convert의 정수 밀리초만, `rows`에는 0·1-50·51-100·101+
중 해당 구간만 쓴다. 객실은 응답 객실 수, 배정 영향은 통보 가능한 초안·차단 초안·잔여
미배정 목록 길이의 합이다. 식별자·날짜·요청 주소·본문은 기록하지 않는다.
비교 시 같은 경로와 건수 구간에서 구간별 중앙값과 p95를 집계한다.

## #713 실시간 객실 목록과 상세 조회의 중복 계산 제거

3차 개발 후보인 189번 SQL은 `/v1/rooms`에서 같은 객실과 평가 시각에 이미 읽은 청결
근거를 현장 준비 확인에도 사용한다. 확인 이력이 없는 객실은 상세 근거 조회를 건너뛴다.
이력이 있는 객실은 취소된 작업과 확인 근거의 연결, 이후 실제 입퇴실·청소·제출·검수를
다시 검사한다. 현장 확인만으로 PIN 불일치나 새로운 청소 의무를 해제할 수 없다.
당일 입실 검토 사유도 한 번 계산해 두 응답 필드에 사용한다. 다른 객실이나 요청에는
결과를 넘기지 않는다. 과거·미래 조회, 예약 스케줄러의 판정 기준과 응답 형식은 유지한다.

### 승인 후 검증 계획

1. 격리 DB에서 188번까지의 기준과 189번 적용 후 동일한 합성 자료를 비교한다.
   명시적 날짜와 날짜 생략, 정렬, 빈 결과의 권한, 목록과 단건의 전체 응답을 점검한다.
   실제 퇴실과 기존 청소 연결, 현장 확인 후 PIN 불일치, 입실 근거와 객실 이동·대실,
   승인 근거의 중복 사용 차단도 함께 확인한다. 시간 의존 비교는 같은 평가 시각을 사용한다.
2. 같은 역할·날짜·필터와 121실 합성 자료로 목록과 단건을 각각 예열한 뒤 최소 50회
   측정한다. 목록은 #711의 `rooms_rpc`와 `api_total` 중앙값·p95를 비교하고 `rooms_auth`와
   `rooms_convert` 변동을 분리한다. 상세는 `api_total`과 격리 DB에서 따로 측정한 단건
   RPC 실행 시간을 비교한다. 응답 원문과 식별자는 기록하지 않는다.
3. 개발 단계에는 소스·문법·목록만 검증한다. 실제 실행 시간과 SQL 동작은 승인된
   검증에서 확인한다. 운영 적용은 별도 승인이 필요하다. DB 함수 복구가 필요하면
   기존 파일을 변경하지 않고 직전 정의를 복원하는 후속 SQL을 검토하고 승인받는다.

## 1차 구현: 공통 handler 시간

Fastify와 Edge에서 성공한 업무 API에 `Server-Timing: api_total;dur=<ms>`를 추가한다.
값은 소수점 한 자리의 0..3,600,000 ms 숫자이며 식별자/URL/SQL/오류/토큰/PIN/사진을 포함하지 않는다.
기존 사진 timing, Content-Disposition, Cache-Control, CORS Origin/Vary와 body를 보존한다.
허용 Origin의 브라우저는 `response.headers.get('Server-Timing')`으로 읽을 수 있다.
Timing-Allow-Origin이나 공개/영속 캐시는 추가하지 않는다.

적용 대상은 2xx 성공 응답 중 `/v1/` 아래 다음 경로 계열이다:
rooms, room-types, reservations, assignments, availability, payroll, cleaning-history,
work-history, inspections, attempts, submissions, notifications, complaints,
cleaning-templates, photos, photo-uploads. 정확한 경로 구분자를 검사하며 HEAD/OPTIONS는 제외한다.
계정/인증/복구/개발자 진단/health/docs 및 오류 응답에는 공통 헤더를 추가하지 않는다.
공통 middleware는 인증을 승인하지 않으며 기존 route의 인증/역할/세션/CAS 검증을 그대로 수행한다.

측정 의미:

- Fastify: onRequest부터 응답 직전 onSend까지. Edge: handler 호출부터 Response 생성까지.
- 공통 시간은 인증과 DB 대기를 포함한다. 단계별 지표는 위 두 조회 등 별도 계측 경로에서 확인한다.
- 서버 플랫폼의 handler 이전 대기·콜드 시작 전체, 네트워크 전송 완료, 브라우저 준비/렌더링 시간과 다르다.
- Fastify/Edge는 body 수신·직렬화 경계가 다르므로 동일 환경·동일 입력끼리 비교한다.
- Body를 읽거나 복제하지 않고 스트림을 그대로 전달한다. 사진의 photo_total과 합산하지 않는다.
- 요청별 로컬 시각만 사용하고 global mutable collector/사용자 데이터 로그를 만들지 않는다.

## 이후 순서와 인계

| 순서 | 작업 | 추적 | 상태 |
| --- | --- | --- | --- |
| 1 | 가능일 목록의 조용한 누락 방지 | #427 / PR428 | required CI PASS, dev 2f97cca 병합·운영 미배포 |
| 별도 | 사진 지정 계정 정상 UAT·옵션 활성화 | frontend #206 | 백엔드 v0.9.2 배포, 실제 UAT/프런트 flag 후속 |
| 2 | 공통 handler timing와 회귀 검사 | #413 / PR417 | required CI PASS, dev 03f425a 병합·운영 미배포 |
| 3 | 주급 marker 일괄 반환 | #414 / PR418 | required CI PASS, dev a50355a 병합·운영 미배포, 반복 DB 집계 제거는 후속 |
| 4 | 배정 카드 hydration 대기 감소 | #415 / PR419 | 공통 계측·주급 묶음 조회와 최종 통합 검증 중, DB 왕복 개선은 후속 |
| 반영됨 | 객실 이력 인덱스 2개 | #416 / PR421 | v0.9.2 반영, 운영 개선율 미측정 |
| 5 | private 썸네일·안전한 사진 병렬 계약 | #411 | 측정 후 후속 |

사진 선택 snapshot/단계 계측 #409/PR412는 v0.9.2에 반영됐다. 이 PR의 최신 dev 통합은
그 동작과 nullable/CORS·입력 검증을 보존하며 공통 api_total을 추가한다.
과대 배정 확정의 전체 잠금 전 상한 #342와 중복 구현하지 않는다.

## 과거 프런트 확인 결과와 주의사항

아래는 최초314f0d7 조사다. 최신 e2b95d8/PR210은 관리자 가능일 전체 조회, 주급 첫 페이지
표시·단건 marker 최대3병렬·홈 단계별 표시를 구현/배포했다고 인계했다. 주급 batch는
백엔드 미배포라 사용하지 않으며 사진 UAT와 가능일 완전성은 별도 후속이다.

정본 repo dev `314f0d74288b8017ec3a902cc30cf149e77e550a`의 사진·조회 경로를 읽기 전용 조사했다.
제품 가이드의 전체 정책 snapshot을 이 commit으로 교체하지 않는다.

- `loadLiveAvailability`: 관리자에서 메이드별 GET. 기존 backend는 maidProfileId 생략 시 admin 전체 조회를 지원한다. 메이드 self/RLS와 UI의 departed 제외를 보존하고 전체 응답 완전성/서버 row 상한을 확인한 뒤 사용한다.
- `loadLivePayroll`: 페이지 전체 수집 뒤 marker를 순차 조회한다. 첫 페이지 우선 표시와 marker batch 계약이 후보다. 금액 불일치/세대 검사나 PAID 원장을 없애지 않는다.
- `loadLiveViewData`: 여러 task 뒤 최종 surface 갱신 경로가 있다. 일부 loader는 자체 render도 하므로 실제 화면을 측정하고 필요한 영역만 분리한다.
- 기존 coalescing/freshness/authGeneration/loadRevision이 있으므로 중복 구현하지 않는다. 로그인·권한 변경 시 폐기 규칙을 보존한다.

## 성능 판정 기준

변경 전후 동일한 합성 데이터·동일 역할·동일 클라이언트/네트워크 조건에서 cold/warm을 분리한다.
대상 규모 1/10/20명, 배정 1/100/1000건, 사진 1/5/20장으로 요청 수·첫 의미있는 표시·전체 표시·응답 크기·오류/409 비율 및 p50/p95를 기록한다.
운영 표본과 충분한 반복 측정 없이 개선율을 선언하지 않는다. 이후 DB 구간은 고정 라벨의 숫자 duration/count만 계측한다.
SQL은 로컬 합성 자료의 EXPLAIN(ANALYZE,BUFFERS)로 확인하며 운영 mutation을 EXPLAIN ANALYZE하지 않는다.
이번 단계는 DB/migration 변경 없음. 필요한 SQL 변경은 개발에서 검증하고 승인된 최종 릴리스에서만 운영 반영한다.

스킬 적용: 격리된 기존 worktree를 재사용했고 Supabase 지침에 따라 live 권한/세션/RLS를 성능 개선을 이유로 생략하지 않았다.

## 실제 검증

최초 후보 2026-10-09: `npm run ci:quality` PASS (2689 tests, secrets/OpenAPI/lint/typecheck/build),
`npm run edge:check` PASS (493 tests + candidate runtime 65, bundle 19,199,664 bytes),
독립 QA 96 tests 및 생성 원본 일치/diff 검사 PASS. 기존 clean baseline 2666 tests PASS.
DB 검증/운영 성능 실측/Python 소비자 로컬 검증은 NOT RUN (DB/API 본문 계약 변경 없음).
필수 GitHub CI·보호 규칙 확인과 운영 승격은 별도다.

2026-10-10 최신 dev `5787158` 통합 후보:

- `npm run ci:quality`: PASS, Node 2736건 및 secrets/OpenAPI/lint/typecheck/build.
- `npm run edge:check`: PASS, Edge 493건 + 보고 runtime 65건,
  후보 포함 bundle 19,254,485 bytes (20,000,000 bytes 미만).
- `git diff --check` 및 staged diff 검사 PASS. 사진 snapshot/nullable와
  photo/common timing·Content-Disposition/CORS 회귀를 함께 실행했다.
- DB/reset/운영 계정 UAT·성능 실측은 NOT RUN. 최신 dev의 이미 적용된 migration을
  통합했을 뿐 이 기능의 신규 SQL은 없으며, 운영 DB 재적용은 하지 않았다.
- 독립 QA: Node 98 + Edge 27 = 125건 PASS, 생성 원본 일치 PASS,
  변경 범위의 P0/P1/P2 결함 없음. Edge 두 파일 단독 최초 실행은 합성 환경값 누락으로
  25 PASS/2 FAIL이었고, 다른 전체 테스트 파일에 의존하던 합성 설정을 명시 제공하자
  동일 27건 PASS했다. 실제 키나 소스 수정은 사용하지 않았다.
- 새 commit의 필수 원격 CI를 확인하기 전에는 병합 완료로 표시하지 않는다.

2026-10-10 KST #427 병합 후 dev `2f97cca` 재통합:

- PR428/source `f985350`은 required CI `37948265087`의 application/migration PASS,
  독립 QA·미해결 리뷰0·보호 규칙 확인 후 dev에 squash 병합됐다. 운영 미배포다.
- 이 공통 계측 후보에 dev를 정상 merge했다. 충돌은 제품 가이드 양쪽 문구를 보존해
  해결했고 가능일 완전성 검사와 공통 계측 소스는 각각 그대로 유지했다.
- `npm run ci:quality`: PASS, Node 2760건 및 secrets/OpenAPI/lint/typecheck/build.
- `npm run edge:check`: PASS, Edge 516 + 보고 runtime 65건,
  후보 포함 bundle 19,260,441 bytes. 신규 DB migration은 없다.
- 독립 QA: Node 123 + Edge 56 = 179건 PASS, P0/P1/P2 없음. 가능일 500 오류의
  timing 제외·정상 빈 결과·count/7일 검사를 확인했다. 실제 DB/UAT·성능은 NOT RUN.
- 새 exact head의 필수 CI·dev 병합·릴리스는 후속이며 기존 head의 PASS와 구분한다.

2026-10-10 KST 공통 계측 dev 병합:

- source `a678e3c`의 원격 CI `37952825621` application/migration PASS.
  fresh DB·upgrade/SQL·기존 경고 기준·KST·경합 및 Python 소비자 검사를 포함한다.
- 독립 QA179, 미해결 리뷰0, 최신 base/보호 규칙 확인 후 PR417을 dev `03f425a`로
  squash했다(2026-10-09T16:13:42Z). 운영 미배포이며 v0.9.3/#429에서 추적한다.
- 중간 로컬 DB 전체 재적용이나 운영 migration은 실행하지 않았다.
