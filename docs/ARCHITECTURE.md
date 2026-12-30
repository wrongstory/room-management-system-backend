## #716 최종 제출과 급여 정정

인증된 제출 명령에서 세션, 권한, 배정, 사진 검증을 통과한 새 일반 청소만
검수 대기 알림 생성 전에 완료한다. 제출과 기본급, 완료 근거, 영수증을 함께 저장한다.
제출본 수정과 청소비 정정은 각각 별도의 버전과 재시도 키를 사용한다. 관리자의 총액 정정은
주급 차액 기록을 재사용해 담당자 변경과 지급 후 정산 경로를 유지한다.
[전환·인계 기준](CLEANING_SUBMISSION_716.md)을 따른다.

## #577 관리자 타입별 청소 단가

`PUT /v1/room-types/{roomTypeId}/cleaning-fee`는 최신 business admin/session/password, actor-scoped receipt, 공통 reservation-command 잠금과 room-type CAS를 거쳐 catalog 기본료만 변경한다. 감사와 receipt를 원자 commit하며 기존 target/earning/payroll은 쓰지 않는다. 새 일반 target의 생성 시 snapshot만 새 단가를 사용하고 원 snapshot 승계/0원 재청소는 유지한다. 새 table/column은 없다. [계약과 미실행 범위](ROOM_TYPE_CLEANING_FEE_577.md)를 따른다.

# 백엔드 서버 설계

## #534 청소 배정 메모 — 미배포 후보

선택 `instructionMemo`를 기존 배정 draft/change API에 가산한다. 명시 입력만 메모 지원 RPC와
새 요청 hash 항목을 사용하며 생략한 기존 요청은 기존 RPC·hash·receipt 계약을 보존한다.
DB는 같은 청소의 최신 배정 revision에서 생략 메모를 계승한다. 메모 자체는 revision 불변이다.
Edge/Fastify 조회는 exact assignment의 허용된 필드만 반환하며 기존 receipt를 현재 DB로 보강하지 않는다.
감사에 쓰이는 기본 수행 projection은 유지하고 인가된 읽기에만 메모를 추가한다.
전체 DB·운영 적용 승인, v1.0.0 통합 순서와 프런트 계약은
[#534 인계](./ASSIGNMENT_INSTRUCTION_MEMO_534.md)를 따른다.

## #532 예약 가능 상태 정정 — 미배포 후보

`POST /v1/rooms/{roomId}/ready-correction/preview`는 현재 해제 대상·차단 이유·수당 경고와
5분 영향 fingerprint를 계산한다. `POST .../ready-correction`는 live 관리자·room CAS·동일
영향 범위를 다시 검사하고 명시 확인/수당 확인 뒤 target·원천 의무·담당/수행 권한을 원자 정리한다.
진행 중 사진 전송·실제 예약/점유 등 해결하지 못하는 사유는 별도 업무로 안내한다.
사진·제출·완료 시각·기존 확정 수익을 보존하고 `room.ready_corrected` 감사로 취소 효력을 설명한다.
현재와 미래 청소를 구별하며 후속 배정·수행 시작까지 exact 취소 근거를 일관되게 적용한다.
기존 display override는 업무 취소 권한이 아니다. 새 확인 절차로 실제 상태를 변경한 뒤 override를
해제해 카드 값을 다시 계산한다. [확정 정책·프런트 인계·검증 경계](./ROOM_READY_CORRECTION_532.md).

## #411 비공개 사진 미리보기 후보

`GET /v1/photos/{photoId}/thumbnail`은 원본의 DB 읽기 권한과 보존 상태를 전후
재검증한 뒤 같은 Drive 객체의 provider 미리보기를 서버에서 중계한다.
별도 storage object/table/cache·보존 clock·삭제 worker 변경은 없다.
구체 범위와 운영 미검증 사항은 [썸네일 계약](./PHOTO_THUMBNAIL_411.md)을 따른다.

## #414 주급 projection 재사용 후보

117번째 후보는 private before_workflow의 단일행 CTE만 MATERIALIZED로
명시한다. schema/API·권한·시계·금액 계약과 요청/페이지별 재검증은 보존한다.
전역 cache가 아니며 [실행계획·금액 동등성 gate](./PAYROLL_PROJECTION_REUSE_414.md)는
최종 릴리스의 사전 승인 DB 검증에 남는다. 실제 DB·운영 반영은 NOT RUN이다.

## #416 조회 계획·인덱스 근거 수집

최신-event의 effective/recorded/id 순서와 기존 recorded 중심 인덱스를 로컬 임시 합성
테이블에서 비교하는 도구를 추가한다. 앱 SQL·DB·RLS·운영 인덱스는 변경하지 않는다.
주급 coalesce 및 반복 summary, 객실 issue count는 아직 실측할 후속 후보다.
[과거 측정 결과와 최신 기준의 미검증 범위](./QUERY_PLAN_EVIDENCE_416.md).

후속 dev114 소스 후보는 객실별 두 issue count helper 호출을 동일 시간 조건의
단일 lateral aggregate로 대체한다. 빈 객실도 0 집계행을 유지하며 현재 status만으로
과거 특이사항을 누락하지 않는다. 기존 함수 OID/권한/서명/시계/나머지 본문은 보존한다.
[후보·승인 대기 DB 검증](./ROOM_BOARD_ISSUE_COUNTS_416.md). 운영 미적용이며 속도 실측은 없다.

주급·송금 표시 후속 dev116 후보는 basis helper 내부 CTE만 materialize한다.
8개 금액·표시 재확인·권한/명령 잠금은 동일하고 요청 간 캐시를 만들지 않는다.
[후보·미실행 DB/성능 검증](./PAYROLL_BASIS_PERFORMANCE_416.md). 운영 미반영이다.

## #415 배정 카드 조회 의존 분기 최적화 후보

Node/Edge의 bounded 관계 조회에서 attempt→submission만 하나의 병렬 분기로 묶는다.
모든 hydration 후 최종 schedule RPC에서 latest actor/session/ownership을 검증하는
순서는 불변이다. 새 SQL/RPC/schema/DTO·캐시를 추가하지 않는다.
[검증·운영 미반영 경계](./ASSIGNMENT_READ_PERFORMANCE.md).

## #336 역사 접근과 신규 신고의 상태 분리 (source 등록·운영 미배포)

2026-10-22 #474 후보는 사진 없는 새 초안에서 업로드 없이 메모 전용 확정을 허용한다.
evidence=[]/expectedEvidenceRevision=0과 현재 collection을 검증하며 사진이 이미 있는
초안의 증빙 누락은 허용하지 않는다. 메모 필수·접근 권한·멱등 receipt는 유지한다.
DB/API 적용 전 상태와 요청 계약은 [메모 전용 신고](MEMO_ONLY_SUPPLEMENTAL_REPORT.md)를 따른다.

2026-10-07 최신 상태: dev `ac8c775` 기반111 migration 후보에 신규11 operation을 기본
Fastify/Edge 및 source Swagger150 paths/162 operations로 연결했다. 영속 인계 키의
lazy 구성과 로컬 전체 SQL·Edge·동시성 검증 및 최종 독립 QA를 완료했다. PR/CI·dev 병합 및
운영 반영은 아직 미완료다. 아래 원본 후보의 미등록 설명은 과거 검증 이력이며 현재
[31차 checkpoint](./POST_APPROVAL_ROOM_ISSUE_REPORT.md)를 우선한다.

private source authority는 기존 submission/attempt/assignment snapshot provenance를 읽는다.
historical-access 검사는 기존 사건의 source/draft recovery/list/report/content/admin close에
사용하며 반려·대체만으로 차단하지 않는다. 신규 draft/finalize/upload는 별도의 생성 상태
검사를 유지한다. content의 보존 만료·delete barrier와 close의 admin-only CAS/receipt는 유지한다.
메이드 source 접근은 본인의 실제 notified assignment 이력을 DB에서 확인하며 현재 담당·
담당 종료·경과 일수만으로 막지 않는다. 과거 이력은 현재 PIN/수행/지급 권한을 부여하지 않는다.

관리자 공동 draft 조회/save/finalize는 `(source_submission_id, client_report_id)` 유일 identity를
사용한다. draft creator는 불변이며 memo revision은 실제 actor, 최종 report는 draft creator와
실제 reporter를 별도 FK로 보존한다. actor별 receipt·CAS·seal·live session은 유지한다.
관리자는 다른 작성자의 draft에도 본인 admission/permit으로 새 사진을 추가할 수 있다.
업로드 실제 actor와 draft creator는 분리하며, admit/begin은 최초 admission actor를 검사한다.
`get`은 활성 관리자가 다른 관리자의 operation 상태·leaseVersion CAS를 안전하게 읽는 예외다.
조회는 executor·lease·fence·upload state를 변경하지 않고 역사 접근 검사를 사용하므로 원 제출의
반려·대체 후에도 가능하다. 메이드는 본인 draft/current executor 제한을 유지한다.
실제 claim/write/accept 및 compensation/delete는 현재 executor와 draft 접근 권한·신규 source
상태·fresh session·fence를 계속 검사한다. 읽기 공유는 실행 인계나 provider I/O 허가가 아니다.
역할 변경 뒤 permit/receipt 재사용도 재검증한다.
명시적 관리자 인계 DB 후보는 최초 admission actor와 현재 executor를 구별한다.
불변 handover 원장·lease CAS·새 fence는 한 transaction이며 이전 executor의 mutation과
compensation은 차단한다. 원 admission과 현 실행자의 in-flight를 함께 제한하되 storage
reservation을 복제하지 않는다. source에 등록된 인계 service adapter는 인증 actor의 독립 command를
RPC에 연결하고 서버 전용 고정 키 HMAC으로 재시도 fence를 보존한다. 키는 완료 receipt를
포함한 재생 수명 동안 유지해야 한다. 서버 내부 inspect 복구는 기존 provider identity만
확인하며 current executor의 same-fence claim으로 만료 lease를 상한8 안에서 재획득한다.
receipt는 원 인계 기록을 보존하며 같은 fence의 최신 lease projection을 재생할 수 있다.
과거 원본 #336 후보의 report7·증빙/인계4 Edge 동작은 명시 factory와 기존 API 선택 hook으로
조합 검증됐고, 영속32-byte 인계 키를 명시 인자로만 받는다. 원본·생성본 각각59건 및
후보 번들18,147,616 bytes가 PASS다. 검토 manifest/입력 SHA·라이선스를 보존하고
checksum-pinned 사진 자산을 후보 검사 전에 준비한다. default 운영 route는 활성화하지
않았다. 이 결과는 최신 dev 통합본의 PASS가 아니며 정식 runtime 키 구성·API/Swagger 등록·
최신 dev 및 실제 DB 전체 통합은 후속이다. [실제 검증·미완료 범위](./POST_APPROVAL_ROOM_ISSUE_REPORT.md).

> 2026-10-06 현재: #318/PR321과 #330/PR337은 required CI·독립 QA 후 dev에 병합됐다. #332는 `dev@109d6b7` 통합110개/OpenAPI140 paths·151 operations 후보이며 제출 전 실제 등록 신고의 관리자 조회만 추가한다. 아래 이전 수치와 후보 설명은 각 과거 checkpoint다. 현재 검증·남은 gate는 [#332 기록](./ADMIN_REPORT_READ.md)을 따른다. 운영 배포 완료는 아니다.

## #332 등록 신고 조회 후보

86번째 append-only `admin_registered_report_read`는 기존 private 신고 원장을 room 단위로
UNION한 admin-only bounded projection이다. session/active/password/role을 DB에서 먼저 검증하며
service-role EXECUTE 외 direct table 접근 권한을 추가하지 않는다. 5/10건 keyset과 서명 cursor,
128 KiB 응답 상한, nested allowlist, no-store를 Fastify/Edge에 동일하게 적용한다.
현재 사진 collection이 아니라 불변 report evidence만 읽고 provider locator는 읽기 가능 판정에만
사용하며 공개 응답에서 제외한다. 기존 photo content 재검증·retention·검수 명령은 변경하지 않는다.
[API와 rollout 경계](./ADMIN_REPORT_READ.md).

> 2026-10-05 최신 통합 경계: #382/#323은 독립 QA와 exact CI 후 `dev@fdd8d7d`에 보호 통합됐다. 이를 정상 재통합한 #329 후보는 기존 A안·snapshot6/fresh18/core2를 유지하고, 실제 fresh104·template6순열·전체9경합·최종fresh104 및 Node1,767/Edge486/Python95를 PASS했다. 최종 문서 QA·commit/push·새 exact-head CI·dev 병합은 후속이다. SQL/manifest와 원본 installer는 불변이며 운영·프런트·v0.8.0은 변경하지 않았다. 현재 상태와 증거는 [API 상태 정본](./API_STATUS_MATRIX.md) 및 [제한 세션 검증 기록](./LIMITED_SESSION_REENTRY.md)을 따른다.

> 과거 bb4 checkpoint 설명: 아래 이전 #329 후보의 103개/head/previous 및 미완료 표기는 당시 source 준비 설명이며 현재104 검증이나 최신 manifest로 재사용하지 않는다. 기존 A안·21 baseline caller의 strict source 분류와 최종 snapshot6/fresh18/core2 matrix를 그대로 유지했다. `dev@bb4fa40`의 #373/#384를 정상 merge한 source이며 당시 #383/#382 후속 dev 재통합·fresh/전체 DB·독립 QA·새 exact-head CI는 미완료였다. 원본 #329 migration/LF SHA는 불변이다. 이전 설명의 head `photo_collection_provider_context_axis`·previous `db_static_warning_remediation`·103개 준비 문구는 이력으로 보존하며, 과거 strict17/101 checkpoint를 현재 검증으로 재사용하지 않는다. 원본 strict FAIL9·exact9 비교 gate를 분리한다.

## #329 기존 세션 제한 업무 재진입 — 구현 중

후속101번째 append는 최초 active→limited 전환 transaction의 실제 visible live session을
domain-separated digest의 private immutable evidence로 동결한다. grant와 최초 restriction root를
연결하고 finish→upload에서도 root membership을 상속한다. 현재 세션을 이용한 과거 backfill이나
새 로그인/credential/일반 active guard 완화는 없다. 정상 완료의 최초24h upload grant는 유지하며
기존 grant는 재진입·재시도로 갱신하지 않는다.

기존 제한 단건·완료와 사진 actor/accepted 수렴·제출 경로를 같은 eligibility에 맞춘다.
제출은 명시적인 서버 검증 session 인자를 사용하는 별도 core/wrapper로 처리하며 unbound
limited 우회를 닫는다. 기존 receipt/global/profile/session/업무 잠금 순서와 post-lock clock을 검증한다.
외부 Drive 호출은 transaction 밖이고 accepted 이력은 authorization 실패로 삭제하지 않는다.
기존 public STABLE 조회6개의 요청 snapshot·HTTP/RPC 호환성은 유지한다. 동일 권한 규칙의
private STABLE at-clock core와 explicit SELECT VOLATILE fresh wrapper를 분리하고,
기존 VOLATILE caller15개·신규3개의 호출 목록/횟수/속성을 fail-closed 검사한다.
private snapshot/core/fresh helper는 runtime EXECUTE를 허용하지 않는다. 조회 결과는 이후
mutation을 승인하지 않으며 이 보완을 전체 기존 RPC의 post-lock gap 해결로 확대하지 않는다.
최소 discovery의9개 item 필드와 server bound만 반환하며 PIN·객실/고객 PII·raw grant/session/digest는 숨긴다.
로컬 기능·경합 검증과 독립 소스 QA는 완료했고 기존 strict17 FAIL을 명시한 진단용 Draft 공유 후보이다.
CI·dev 통합·운영·프런트 UAT는 미완료다. [계약·검증 gate](./LIMITED_SESSION_REENTRY.md)를 따른다.
v0.8.0 고정 후보·운영/recovery·Auth 설정·프런트는 변경하지 않는다.

## #363/#373 DB warning 보완 후보

기존 함수7개의 body-only append와 private owner-only STABLE developer snapshot guard를 추가한다.
명령용 developer guard는 원문·VOLATILE을 유지하고, history/catalog는 statement 시각을 사용한다.
PIN row lock/FOUND·검수 guard·overdue emitter는 실행을 보존한다. public signature·ACL·API shape와
모든 테이블/원장/RLS를 변경하지 않는다. 원본 strict FAIL과 exact9 비교 PASS를 구분한다.
[사용자 결정·시간/권한·검증 경계](./DB_STATIC_WARNING_BASELINE.md)를 따른다. 운영 변경은 아니다.

## #331 표시 전용 송금·재확인 구현 후보

사용자는 종료된 KST 주차·양수 신규 on과 on 유지 별도 재확인을 확정했다.
99번째 append-only migration은 private 표시 current/불변 revision과 app-owned RPC를 추가한다.
표시 CAS·금액 근거 fingerprint·scoped receipt 및 최신 role/live session을 재검증하며,
공통 global fence 아래 승인/정정/실제 지급과 직렬화한다. cycle/book/earning/payment를
생성하거나 수정하지 않으며 PAID/off와 재지급 가능 상태는 연결하지 않는다.
잠금 metadata를 제외한7개 금액 근거를 비교하고 late/accrual 변화도 탐지한다.
[API·권한·검증 및 운영 제외 경계](./PAYROLL_REMITTANCE_MARKER.md)를 따른다.

> 2026-10-03 최신 기준: #325는 [PR #358](https://github.com/wrongstory/room-management-system-backend/pull/358), source `78582789ce66a92d9aae3072b7b8fbc6d5fa9843` → dev squash `d65f4f600f856bd990b52762cf57530830970f12`로 source/dev 완료했다. exact tree CI `37093733970` application/migration PASS·독립 QA98/100이며 초기 CI 실패는 이력으로 보존한다. 아래 #325 후보 표현은 과거 checkpoint다. 현재 #324의 객실별 확정/미확정 주급 근거 조회는 이 dev/97 migrations에서 시작한 후보이며 [조회 계약](./PAYROLL_WORK_DETAILS.md)을 따른다. 운영·프런트·main·recovery는 변경하지 않는다.

> 2026-10-03 현재: #327은 [PR #357](https://github.com/wrongstory/room-management-system-backend/pull/357)의 source `22cbf0be9ed2c5e228e6c5091059c2052a61adce` → dev squash `b6f799811416fad6f80dba3d721ba279159c0aa8`로 완료했다. source/dev/CI merge tree 동일, required CI `37086130779` application/migration PASS·독립 QA98/100이다. 아래 #327 후보·#328 Draft 문구는 과거 checkpoint다. #325는 이 dev/96 migrations에서 최신 주급 조정 원장 CAS 조회를 추가하는 별도 후보다. [조회 계약과 검증 상태](./PAYROLL_ADJUSTMENT_BOOK.md)를 따르며, 운영·프런트 제공 완료를 뜻하지 않는다.

> 2026-10-03 현재: #328은 [PR #351](https://github.com/wrongstory/room-management-system-backend/pull/351)의 source `76e2780c0304a7336433cdd17e585610360785e3` → dev squash `3968e42967c8ad223661b7a3eb4ce200aabd2499`로 완료했다. 두 tree와 CI merge tree가 같고 required CI `37027527827` application/migration PASS·독립 QA98/100이다. 아래 Draft·후속 gate 표현은 과거 checkpoint다. #327은 이 dev/95 migrations에서 관리자 open 사건 목록을 구현 중인 후보이며 현재 source OpenAPI 목표는 132 paths·142 operations다. 신규 96번째 migration과 검증·운영 제외 범위는 [관리자 미퇴실 목록 계약](./CHECKOUT_INCIDENT_ADMIN_LIST.md)을 따른다. production/main/recovery·프런트 UI/UAT 완료를 뜻하지 않는다.

> #328 최신 gate(2026-10-03): 세션 만료·KST fixture 보완 후 local 개별 검증은 PASS다(Node859·Edge323·Python95·같은 migration SHA의21 upgrades·전체SQL4161·KST145·전체동시성·fresh95·advisors0·합성복구). 초기 전체 `db:test` FAIL과 원래 CI `37017832732`의 migration FAIL은 이력으로 보존한다. 최종 독립 QA·새 exact-head CI·dev 통합은 후속 gate이며 [PR #351](https://github.com/wrongstory/room-management-system-backend/pull/351)은 아직 Draft다. [상세 실행 기록](./ASSIGNMENT_SCHEDULE_SNAPSHOT.md#보완-후-local-개별-최종-검증)을 따른다.

> 문서 지위: 설계 검토 초안이다. 구현 전에 [백엔드 AI 제품·도메인 가이드](./AI_BACKEND_PRODUCT_GUIDE.md)를 먼저 읽는다. 이 문서와 ERD/DBML은 제품 가이드와 reconcile되기 전에는 목표 계약이 아니며, `[미확정]` 정책을 기존 코드나 이 문서만으로 확정하지 않는다.

> #305 source/dev 완료: #308 PR #340·#343 PR #346, 92 migrations / catalog 59 family·42 category. 운영 반영을 뜻하지 않는다. 승인·실패 이력과 별도 후속은 [종료 감사](./WORK_DEADLINE_CLOSURE.md)를 따른다. 아래 날짜별 운영 snapshot은 해당 시점 기록이다.

## 기술 선택

### #328 일정 조회 구현 후보 — 95번째 append-only migration

현재 선행 source/dev는 #326 PR #350이 통합된 `f34dca37`/94 migrations다.
#326 required CI `36987938462`·독립 QA98/100·동일 source/dev tree로 완료했으며 아래 후보
기록은 당시 검증 이력이다. #328의 local 전면 검증은 PASS이며 최종 QA·exact-head CI·dev 통합은
연결 Issue/PR에서 확인하는 후속 gate다. 이 절은 PR 생성 전 검증 시점 기록이다.

기존 cleaning schedule INSERT는 생성 계획을 nullable JSONB에 고정하고 최초 notified
INSERT/UPDATE는 그 계획과 당시 알려진 actual을 별도 불변 pack으로 저장한다. legacy backfill,
기존 migration 수정이나 snapshot 덮어쓰기는 없다. service-only session-bound 조회 RPC가 두
adapter의 동일 카드 계약을 제공하며 내부 source binding은 공개 DTO에서 제거한다.
RPC는 내부 `p_expected_actor_role`을 최신 DB role과 대조하며 role 전이 경합이면 기존
`ASSIGNMENT_ACCESS_REQUIRED` 403으로 fail-closed한다. 초기 role로 hydrate한 응답 형태를
다른 최신 role의 ownership으로 허용하지 않으며 새로운 HTTP role 입력을 만들지 않는다.
현재 actual은 exact current notified 업무의 현재 목록에서만 별도로 관찰한다.
history/includeHistory는 항상 null이며 다른 담당자의 현재 source를 과거에 hydrate하지 않는다.
guest planned check-in/최종 checkout과 canonical room arrival/departure는 구별한다.
RLS·source command·CAS/멱등성·동시 시작·PIN·수익과 OpenAPI path/operation 수는 유지한다.
원문 노출 경계는 별도로 강화한다. 두 저장 테이블의 authenticated table-level SELECT를
pre95 컬럼별 SELECT로 대체해 신규 JSONB/내부 binding 직접 조회를 차단한다. 기존 명시 컬럼·
count·join은 유지하지만 `SELECT *`/whole-row는 `42501`로 거부하며 service_role table grant는
유지한다. 이는 업무 authority/RLS 확대가 아니라 raw-column 권한 축소다. 마지막 grant 보완
이후 최종 fresh 95·SQL 4,152·21 upgrade·역할별 거부·KST 145·동시성·advisors 0건·
합성 백업 복구 및 Node 859·Edge 323·Python 95는 PASS다. QA/CI·dev의 최종 근거는
[Issue #328](https://github.com/wrongstory/room-management-system-backend/issues/328)의 연결 PR을 따른다.
[상세 계약·검증·프런트 인계](./ASSIGNMENT_SCHEDULE_SNAPSHOT.md)를 따른다.

### 기존 기술 기준

- 개발 기준 API: Node.js 22, Fastify 5, TypeScript
- production runtime: Supabase Edge Functions(Deno 2) + Supabase Cron
- 데이터·인증: Supabase Auth, PostgreSQL 17
- 사진 파일: Google Drive API, 전용 비공개 폴더
- 입력 검증: Zod
- API 계약: OpenAPI 3.1 + 로컬 pinned Swagger UI + GitHub Pages 읽기 전용 운영 snapshot + [프론트·Codex 연동 가이드](./FRONTEND_API_INTEGRATION.md)
- 테스트: Vitest, Fastify injection, Deno Edge type check
- 배포 환경: 운영 Supabase의 Edge Functions·Cron + Supabase 복구검증 프로젝트

### GitHub Actions 런타임과 공급망 고정

- `actions/checkout`은 공식 `v6.1.0`, `actions/setup-node`는 공식 `v6.5.0`, `actions/setup-python`은 공식 `v6.3.0`의 전체 40자 commit SHA로 모든 workflow에서 고정한다. 가변 major tag만 사용하지 않는다.
- 세 action의 `runs.using`은 Node.js 24다. 이는 GitHub가 action 구현 자체를 실행하는 내부 런타임이며, 저장소 애플리케이션과 Python 도구 런타임과 별개다.
- 애플리케이션과 DB 검증은 계속 `setup-node`의 `node-version: 22`를 사용한다. `package.json`의 Node.js 22 계약을 action 내부 Node.js 24로 올린 것으로 해석하지 않는다.
- quality workflow의 npm cache는 `cache: npm`과 `cache-dependency-path: package-lock.json`으로 명시하고 설치는 `npm ci`만 사용한다. npm 설치가 없는 Swagger Pages workflow는 action의 자동 package-manager cache를 명시적으로 끈다.
- action revision을 변경할 때는 공식 release와 해당 revision의 `action.yml` 런타임을 확인하고, source-controlled 회귀 테스트와 required CI를 함께 갱신한다.

Supabase-only production runtime은 v0.2.0 운영 smoke를 거쳐 채택됐다. Fastify는 개발·회귀 검증과 Edge 장애 시 rollback 기준선으로 유지한다. 핵심 정합성은 어느 adapter에서도 API 메모리가 아니라 PostgreSQL 제약과 트랜잭션에 둔다.

#245 v0.5.1 hotfix는 bookability preview의 `guestCount` 생략과 `null`을 canonical `null`로 결합하고 capacity 필터 없이 기간 가용성만 판정한다. 양의 정수 입력에는 기존 room type 최대 인원 검증을 유지하며, 예약 create/change는 계속 인원을 필수로 받는다. 공개 계약은 OpenAPI `0.5.1` 128 paths / 138 operations이고 production DB/API와 Pages에 반영됐다. 기존 관리자 UAT에서 세 입력 형태와 예약 현황 인원·객실 유형 최소/최대 인원 적용을 확인했다.

위 #245의 78 migrations / 128 paths / 138 operations는 당시 hotfix 통합 이력이며 현재 운영 snapshot이 아니다.

2026-09-26 KST 배포 전 운영 Git 정본은 `main@65905ff386e642d926a76576884c1f9a4f24f169`이고 최신 기능 통합 지점은 `dev@ab185af2343644a5a2aec85962eb5272243844c4`다. 마지막으로 검증된 production runtime은 83 migrations / head `maid_pin_immediate_reveal`, `api` ACTIVE v34, OpenAPI `0.5.1` 129 paths / 139 operations다. v0.6.5 후보는 기존 83개를 보존한 84번째 `complaint_deadlines_non_blocking` 한 건만 pending으로 추가한다. release/main 병합 및 production 적용 전까지 후보 기능을 운영 사용 가능으로 표시하지 않으며, 아래 개별 절의 상태는 통합 시점의 이력이고 현재 상태는 이 snapshot과 [API 상태 매트릭스](./API_STATUS_MATRIX.md)를 우선한다.

#179의 v8 슬롯 계약, #184 현재 시각 객실 projection, #187 예약 임박 lifecycle projection은 `dev@07a07fcb4e43402971679975c435207bdbbe86a4`까지 통합됐다. #180 source 후보를 합친 migration 순서는 57번째 `photo_slot_contract_v8`, 58번째 `extra_proof_photo_collection`, 59번째 `current_room_status_projection`, 60번째 `reservation_arrival_lifecycle_projection`이며 OpenAPI는 111 paths / 119 operations다. 아직 운영에는 반영하지 않았으며 #180 required CI·사람 리뷰와 release 승인 전 운영 template을 재게시하지 않는다.

## 신뢰 경계

### #202 객실 타입 카탈로그

`GET /v1/room-types`는 비밀번호 변경을 완료한 active business admin의 live session만 허용하는 app-owned projection이다. 안정적인 `code`, 현재 `displayName`, 원 단위 `baseCleaningFee`, 저장된 `baseOccupancy/maxOccupancy`, 관리형 `version`, 현재 참조 `roomCount`를 camelCase로 반환한다. 비활성 타입도 기존 객실 참조를 설명하기 위해 목록에는 남지만 기존 `change_room_master_data` command는 신규 선택을 계속 거부한다. `version`은 표시 시각에서 만든 가짜 값이 아니라 객실 타입 업무 필드가 실제 변경될 때만 DB trigger가 증가시킨다.

### #236 Developer 객실·인원 카탈로그 — production source 반영

76번째 append-only migration은 singleton developer만 사용할 수 있는 `GET /v1/developer/room-catalog`와 객실 유형 인원 변경·객실 추가·객실 비활성화 command를 추가한다. 응답은 객실 UUID/번호/유형/active/version과 유형의 code/displayName/인원/version/roomCount 및 집계만 반환하며 예약·고객·PIN·청소·감사 raw state를 섞지 않는다. 모든 응답은 `no-store`다.

인원 변경과 비활성화는 5분 TTL preview를 private FORCE RLS table에 고정한 뒤 actor, entity, CAS version, 요청 payload, 최신 영향 범위, opaque fingerprint를 commit에서 다시 확인한다. mutation은 Idempotency-Key receipt와 source-controlled reason code를 사용하며 기존 활성 예약이 새 최대 인원을 초과하거나 객실에 점유·예약·청소·PIN·미해결 운영 업무가 있으면 fail-closed한다. 객실 추가는 활성 유형의 최신 version을 요구하고 `verification_required`로 시작한다. 객실 제거는 hard delete 없이 inactive metadata와 audit event를 남긴다.

예약 bookability 요청은 `guestCount`를 생략하거나 null로 보낼 수 있다. 이 경우 임의 기본값 없이 기간 bookability만 계산하며, 양의 정수가 있으면 candidate마다 최신 유형 최대 인원을 검사한다. 예약 create/change의 `guestCount`는 계속 필수다. preview는 안내일 뿐이며 예약·segment DB trigger와 create/change command가 최종 재검증한다. 이 migration은 현재 `default_guest_count/max_guest_count`를 변경하거나 예시 값으로 backfill하지 않는다.

### #204 최근 7일 청소 완료 이력

`GET /v1/cleaning-history`는 `public.list_cleaning_history` app-owned projection을 통해 `field_completed_at`의 KST 기준 D-6..D만 반환한다. 정렬과 pagination은 `(field_completed_at, attempt_id)` 역순 cursor이고, admin은 전체·maid·검색 필터를 사용하며 maid는 본인 실제 수행 attempt만 볼 수 있다. 객실 번호·타입은 attempt의 불변 `room_snapshot`만 사용한다. 수행자 표시명은 과거 snapshot이 없어 현재 profile의 안전한 label로 명시해서 반환하며, 이 값을 과거 시점의 이름으로 해석하지 않는다. 사진은 count·media availability·expiry metadata만 포함하고 PIN·guest PII·provider locator/content는 포함하지 않는다.

### #206 주간 업무 기록

`GET /v1/work-history`는 한 KST 업무 주의 `current availability available=true`, 모든 immutable notified assignment revision의 `service_date`, `cleaning_attempts.field_completed_at` KST 날짜를 별도 CTE에서 집계한다. 세 축은 서로 대체하지 않으며 같은 메이드·날짜의 여러 작업은 각 축에서 하루로 dedupe한다. 재배정·종료된 notified revision도 과거 통보 사실로 남고, `field_completed_at`이 없는 scheduled/in-progress attempt는 실제 완료가 아니다. admin은 전체 또는 maid 필터, maid는 본인만 조회하며, summary는 cursor page가 아니라 전체 필터 범위에 고정된다. 메이드 표시명은 현재 profile label이고 과거 snapshot으로 해석하지 않는다.

### #210 객실 운영 차단·이슈 조회

70번째 append-only `room_operations_read`는 기존 `room_operation_blocks`, `room_issues`, `rooms`만 읽는 service-role app-owned projection RPC 두 개를 추가한다. 두 조회는 active/password-complete business admin의 live session을 DB에서 다시 검증하고, 한 DB 평가 시각의 `roomId`, 현재 `roomStateVersion`, `evaluatedAt`, 안전한 item 목록을 반환한다. raw table, PIN, guest PII, audit before/after state는 반환하지 않는다.

`actionable` 운영 차단은 `released_at is null`인 모든 항목이다. 미래 시작은 `scheduled`, 평가 시각에 유효하면 `active`, 종료 시각이 지났지만 명시적으로 release되지 않았으면 `expired`로 분류한다. 시간이 지났다는 이유로 원장을 숨기거나 자동 해제하지 않는다. 이슈 조회는 `status=open`만 반환한다. 프런트는 조회된 block/issue ID와 같은 envelope의 최신 `roomStateVersion`을 기존 release/resolve mutation의 `expectedRoomVersion`으로 사용하고, version conflict에서는 다시 조회한다.

81번째 append-only `room_operations_pagination`은 기존 무제한 projection을 삭제하지 않고 HTTP adapter용 bounded page RPC를 추가한다. 차단은 `(starts_at,id)`, 이슈는 `(reported_at,id)` 역순 keyset이며 기본 50·최대 100건이다. `nextCursor`는 HMAC 서명된 opaque 값으로 actor profile·객실·stream·status·sort scope에 고정된다. Fastify와 Edge는 동일한 조회 전용 secret과 128 KiB 응답 상한을 사용하고, cursor 조작·다른 객실/조회에서의 재사용을 거부한다.

82번째 append-only `backend_console_readonly_diagnostics`는 #172 로컬 PoC를 위한 passwordless
`rms_diagnostic` 역할과 PII-free aggregate view 3개만 추가한다. 역할에는 원본 table/function 권한이나
SUPERUSER/BYPASSRLS/CREATEDB/CREATEROLE이 없고 READ ONLY·3초 statement·500ms lock timeout이
기본값이다. Python adapter는 AST allowlist, 단일 SELECT, 제한된 EXPLAIN, 200행/256KiB와 cancel을
중복 적용한다. hosted pooler/credential/GUI와 production/recovery 적용은 포함하지 않는다.

### #322 객실 운영 페이지 조회 진입점 정합화

Edge의 두 GET 진입점은 `status`만 허용하던 중복 검사를 제거하고 기존 `roomOperationPageInput`에 query 검증을 위임한다. `status/limit/cursor`만 각각 한 번 허용하며, 기본 50·최대 100, strict 정수와 서명·actor/room/stream scope 검증은 Fastify와 동일하다. 잘못된 status/중복/unknown key는 `INVALID_ROOM_OPERATION_QUERY`, 잘못된 limit은 `ROOM_OPERATION_PAGE_LIMIT_INVALID`, 잘못된 cursor는 `INVALID_ROOM_OPERATION_CURSOR`로 구별한다. 관리자·live session과 성공/오류 `no-store` 경계는 유지한다.

회귀는 helper 직접 호출 외에 실제 `handleApiRequest`를 통해 합성 RPC의 125건을 50/50/25로 조회하고 형식 오류·canonical 길이를 보존한 HMAC 서명 변조·타 관리자·타 객실·타 stream cursor를 거부한다. 메이드/개발자·비밀번호 변경 필요·인증/세션 거부 시 page RPC 미호출과 `no-store`도 검사한다. 실제 DB/운영 다중 페이지 검증과는 구분한다. 기존 cursor에는 시간 만료 필드가 없으므로 새 TTL을 추가하지 않으며, 만료/폐기된 인증 session은 매 요청 기존 인증·DB 검증에서 거부한다. migration·OpenAPI schema·생성 client 변경은 없다. 운영 반영은 별도 release gate다.

### #215 객실 이벤트 타임라인

71번째 append-only `room_event_timeline`은 새 원장이나 backfill 없이 기존 `audit_events`의 승인된 객실 command와 `room_occupancy_events`의 실제 점유 전이만 합치는 service-role app-owned projection을 추가한다. `GET /v1/rooms/{roomId}/events?limit=30`은 active/password-complete business admin의 live session만 허용하고, `limit` 1~50 범위에서 `(effectiveAt, recordedAt, id)` 최신순으로 반환한다.

command replay는 기존 audit idempotency로 한 건만 남고 두 원장의 ID가 서로 다른 source를 가지므로 projection이 중복을 만들지 않는다. 응답은 `roomId`, 현재 `roomStateVersion`, `evaluatedAt`, 안전한 `items`만 포함한다. audit raw before/after state, request hash, PIN, 고객 개인정보는 반환하지 않으며 청소·근무 이력과 cursor·기간 통계는 별도 API 범위다.

### #184 현재 시각 객실 projection

`get_room_operational_projection`은 호출마다 서버 시각을 한 번만 캡처해 모든 행에 `evaluated_at`으로 반환한다. Fastify와 Edge adapter는 이를 RFC 3339 `evaluatedAt`으로 동일하게 공개하며, 예약 일정 축은 `reservationPhase=none|upcoming|current`로 반환한다. `current`는 반개구간 `checkInAt <= evaluatedAt < checkOutAt`이고, 미래 active 예약은 `upcoming`이다.

현재 객실 현황은 이 snapshot 시각에 실제로 활성화된 점유·청소 의무·운영 차단만 계산한다. 미래 예약의 준비 의무는 일정과 작업 계획에는 남지만 현재 `cleaningRequired`나 `allocationBlocked`를 활성화하지 않는다. `reservationPhase`, `occupied`, `cleaningRequired`, `allocationBlocked`, `allocationReady`, `reasonCodes`, `pinSyncStatus`는 계속 독립 축이며 새 영구 `status` 컬럼이나 단일 API status를 만들지 않는다. 프런트의 5단계 대표 문구는 이 축을 읽는 표시 mapper일 뿐 정본 상태가 아니다.

### #318 날짜별 객실 현황과 상세 조건 projection

2026-10-05 최신 통합 후보는 [날짜 projection 계약](./ROOM_BOARD_DATE_FILTERS.md)의 미적용 baseline 전략을 따른다. 원격 미적용인 #318 본문 SHA를 보존해 #329 strict caller/snapshot migration 뒤로 재정렬하고 LIVE의 PIN/current-cleaning helper와 실제active 점유 선택을 후속 append로 호환 유지한다. STABLE 요청 시각은 `statement_timestamp()`다. 과거·미래 날짜 경계·조건 계산식·권한·history는 변경하지 않는다. 예정 퇴실 이후 inspection과 실제 cleaning materialization은 독립 축이다. 현재 dev58a 재통합 총106/head `room_board_live_projection_compatibility`이며 fresh106·전체27 upgrade/SQL·static/KST·전체9경합/최종cleanup은 통과했다. 새 CI·보호 병합·운영은 후속이고 이전104 checkpoint와 구분한다.

`GET /v1/rooms`는 optional `serviceDate=YYYY-MM-DD`를 받는다. 생략 또는 KST 오늘은 요청 시각의 `LIVE`, 과거는 해당 날짜의 `23:59:59.999999 Asia/Seoul`, 미래는 `00:00:00 Asia/Seoul`을 `evaluatedAt`으로 사용한다. `serverTime`은 응답을 계산한 실제 시각이므로 과거·미래 조회에서는 `evaluatedAt`과 다르다. 잘못된 달력 날짜, 중복 query key, 알려지지 않은 query key는 HTTP 400으로 닫는다.

새 `get_room_board_projection`은 active/password-complete business admin과 live session을 DB에서 다시 검증하며 service role만 실행할 수 있다. 기존 원장을 덮거나 새 복합 상태를 저장하지 않고 예약 segment, cleaning target/attempt, 촛불 event, 객실 issue, operation block, PIN sync event와 표시 override의 평가 시점 값을 조합한다. 객실 타입/기준정보는 effective-dated 이력이 아직 없으므로 최신 catalog 값을 사용한다는 제한을 공개한다.

`detailConditionCodes`는 와이어프레임의 `CHECKOUT_INSPECTION_REQUIRED`, `EXTRA_GUESTS`, `VACANT`, `CANDLE_PRESENT`, `ROOM_ISSUE_PRESENT`, `EARLY_CHECK_IN`, `LATE_CHECK_OUT`과 운영 경고 `DATA_VERIFICATION_REQUIRED`, `PIN_SYNC_WARNING`을 반환한다. `CANDLE_PRESENT` 상세 필터는 와이어프레임대로 공실 카드에서만 표시하지만 기존 blocking/readiness 촛불 축은 점유 여부와 무관하게 유지한다. 고객 PII 없이 표시 예약 ID·입퇴실 시각·인원·기준 인원만 추가한다. 퇴실점검 수동 완료/청소 완료 대체 mutation은 제품 미확정이므로 이 projection에 포함하지 않는다.

### #228 점유·객실 문제·배정 준비 분리

77번째 append-only `room_status_admin_correction`은 #236의 76번째 `developer_room_catalog_capacity` 뒤에 적용되며, `occupied`를 canonical non-retired stay segment의 서버 snapshot 반개구간 `[startsAt, endsAt)` 포함 여부로만 계산한다. 시작 직전은 비점유, 시작 시각은 점유, 종료 시각은 비점유이며 null end인 장기투숙 segment는 실제 종료/보정 전까지 계속 점유다. 조기 실제 checkout과 관리자 vacant 보정은 segment를 닫으므로 즉시 projection에서 빠진다.

`allocationBlocked`는 운영 차단·배정 차단 이슈·촛불·기준정보 오류처럼 객실 문제 축만 반영한다. 점유와 청소 의무는 단독으로 blocked를 만들지 않는다. `allocationReady`는 점유가 없고 청소·PIN/current-check-in 경고를 포함한 readiness 사유와 객실 문제 사유가 모두 없을 때만 true다.

`POST /v1/rooms/{roomId}/occupancy-corrections`는 active/password-complete business admin의 live session만 허용한다. 예약 ID, 목표 occupied, 과거/현재 effectiveAt, room CAS version, reasonCode와 Idempotency-Key를 받고 UI 대표 status를 덮어쓰지 않는다. 기존 canonical segment를 retire하고 successor를 append하며 private correction 원장, public safe occupancy event, audit, command receipt를 같은 transaction에 기록한다. segment 시작과 같은 vacant 보정은 zero-length successor를 만들지 않고 전체 segment를 retire한다. occupied 복원은 effectiveAt을 포함하는 동일 room의 기존 segment lineage가 있을 때만 허용하고 successor는 그 source segment의 실제 `endsAt`(다음 이동 시각 또는 lineage boundary), source reservation, `moveEventId`를 승계한다. 따라서 과거 A 구간 복원이 현재 B 구간까지 늘어나지 않으며, lineage 경계 밖이나 A vacant 뒤 B occupied 같은 우회 이동은 `OCCUPANCY_CORRECTION_ROOM_MISMATCH`로 fail-closed한다. 정식 객실 이동은 계속 #187 preview/commit만 사용한다. maid/developer는 DB와 HTTP 양쪽에서 거부한다.

`private.room_display_status_overrides`는 객실별 카드 분류 강제 조정을 immutable event로 보존한다. `POST /v1/rooms/{roomId}/display-status-overrides`는 여섯 source-controlled 표시값 또는 null(clear), room CAS, reason, idempotency를 검증한다. projection은 canonical 계산값과 override를 분리하고 effective `primaryDisplayStatus`만 override 우선으로 합성한다. 점유·예약 lifecycle·readiness·allocation/bookability는 전혀 갱신하지 않는다. 따라서 `BLOCKED` 표시는 운영상 라벨일 뿐 실제 차단 권한이 없고, 실제 배정 차단은 기존 operation-block command가 맡는다. 두 보정의 안전한 감사 유형 `room.occupancy_corrected`, `room.display_status_overridden`과 기존 SQL 승인 이력 `payroll.payment_started`를 developer 감사 OpenAPI allowlist에 정합화해 전체 유형과 filter 상한을 73개로 함께 유지한다.

### #187 예약 임박 lifecycle projection Phase A

기존 GET 경로와 필드는 그대로 두고 `serverTime`, `occupancyStatus`, `reservationLifecycle`, `readinessStatus`, `primaryDisplayStatus`, `nextReservationId/nextCheckInAt/nextCheckOutAt`, `blockingReasonCodes`, `readinessReasonCodes`를 추가한다. 오늘 LIVE 조회에서는 `serverTime`과 `evaluatedAt`이 같은 DB snapshot timestamp다. #318 과거·미래 날짜 조회에서는 평가 경계와 실제 계산 시각을 분리한다. lifecycle은 current 반개구간 또는 실제 active occupancy를 `OCCUPIED`로 우선하고, current가 없을 때 가장 이른 미래 active 예약의 KST 체크인 날짜를 오늘 `ARRIVAL_PENDING`, 내일 `RESERVATION_PRESENT`, 모레 이후 `FUTURE`, 없음 `NONE`으로 분류한다. next 필드는 current가 아닌 가장 이른 미래 active 예약만 가리킨다.

대표 상태는 `BLOCKED → OCCUPIED → ARRIVAL_PENDING → RESERVATION_PRESENT → CLEANING_REQUIRED → READY` 우선순위다. 청소는 readiness 사유지만 `BLOCKED`를 만들지 않고, `FUTURE`는 현재 readiness 대표 상태를 유지한다. PIN mismatch/unconfigured는 current check-in readiness 경고로만 추가하며 예약 bookability와 기존 #140 권한 계약은 바꾸지 않는다. public projection RPC만 service role에 열고 private SECURITY DEFINER helper는 fixed `search_path`와 PUBLIC/anon/authenticated/service_role EXECUTE revoke를 적용한다. Phase A는 route, reservation move preview/commit, stay/segment 저장, Python codegen을 추가하지 않는다.

### #187 체크인 전 객실 변경 Phase B

60번째 append-only `reservation_room_change_before_checkin`은 admin 전용 preview/commit command authority를 추가한다. preview는 source-controlled reasonCode를 필수로 받고 optional effectiveAt을 예약 checkInAt으로 정규화한다. 제공된 effectiveAt은 strict RFC 3339이고 checkInAt과 정확히 같아야 한다. 서버 시각을 한 번 캡처해 5분 TTL, authoritative effectiveAt, reasonCode, reservation/source/target CAS version, 기존 private obligation/planned target과 cleaning assignment·attempt·PIN lease·target block·반개구간 overlap을 묶은 SHA-256 fingerprint를 반환한다. `DURING_STAY`는 안전한 rejection으로만 반환하며 stay/segment 저장은 Phase C까지 없다.

commit은 완료 receipt replay를 시각 검증보다 먼저 수행하고, reservation global command lock 뒤 source/target room을 UUID 순서로 잠근다. 새 첫 시도는 preview의 reasonCode/effectiveAt·TTL·fingerprint·세 CAS version을 다시 검사하며 reservation, preparation obligation, checkout obligation, 기존 planned target만 한 transaction에서 이동한다. 다른 key로 이미 같은 target에 이동한 상태는 reservation row lock 뒤 version CAS보다 먼저 `MOVE_ALREADY_APPLIED`로 닫는다. generic reservation change와 direct update는 transaction-local `before_checkin_v1` 표식이 없는 한 trigger가 fail-closed한다. 성공 감사 `reservation.room_moved`는 source/target room, mode, version, planned target ID만 developer allowlist로 투영하고 고객명·PIN·request body·fingerprint는 노출하지 않는다. private never-assigned 계획에는 승인된 비자기 수신자가 없으므로 notification/outbox는 추가하지 않는다. #180 dev와 Phase B를 합친 candidate OpenAPI는 113 paths / 121 operations이고 production 109/117 snapshot과 구분한다.

62번째 append-only `reservation_during_stay_room_move` 후보는 `reservation.room_id`를 최초 입실 계약 이력으로 유지하면서 실제 점유를 private `reservation_stays`와 반개구간 `stay_room_segments`로 전환한다. `DURING_STAY` commit은 `serverNow <= effectiveAt < checkOutAt`만 허용하고, source segment 종료와 target segment 시작을 같은 시각으로 기록한다. 미래 이동 commit 직후의 `stay.currentRoomId`는 command 시각의 실제 source 객실을 유지하고, `sourceOutcome`/`targetOutcome`은 preview와 동일하게 `effectiveAt` 결과를 뜻한다. 원 객실에는 segment checkout obligation/target을 exactly-once 생성하고, 최종 checkout obligation/target은 마지막 예정 segment 객실을 따른다. 미래 이동의 source PIN lease는 즉시 revoke하지 않고 scheduled cutoff 원장으로 effectiveAt 전 접근을 유지한 뒤 query-time authority와 Data API RLS에서 effectiveAt 이후 차단한다. segment exclusion은 예약·직접 SQL 우회를 함께 막고, 배정 preview/commit과 객실 현재상태 projection도 segment provenance를 사용한다. 이 항목은 Phase C source 후보이며 `main`/production 사용 가능 표시가 아니다.

전용 객실 변경 409의 DB `DETAIL`은 source-controlled JSON만 만들고 런타임이 exact allowlist로 재검증한다. 응답의 `error.conflict`에는 다시 읽을 `reservation/sourceRoom/targetRoom/roomMovePreview`와 최신 세 version(미확정은 `null`)만 포함하며 식별자·PII·PIN·원문 오류·request hash를 전달하지 않는다.

### #196 예약 bookability preview와 bounded calendar read

65번째 append-only `reservation_bookability`는 active/password-complete business admin의 live session 뒤에서만 두 read RPC를 연다. `POST /v1/reservations/bookability/preview`는 필수 `reservationType=standard`와 strict RFC 3339 `[checkInAt, checkOutAt)`을 canonical stay segment와 기존 create/change 차단 사유에 대조한다. `roomTypeIds` 생략과 빈 배열은 모두 전체 유형으로 RPC `null`에 정규화하고, `excludeReservationId` 생략과 명시적 `null`도 같은 무제외 입력이다. `intervalBookable`은 예약 생성 가능 축이고 `checkInReady`는 호출 시점 readiness 축이다. PIN `unconfigured`/`mismatch`는 같은 `evaluatedAt`에 실제 current check-in pending인 객실에서만 후자와 `reasonCodes`에 반영하며, 단지 미래 예약을 조회한다는 이유로 readiness를 낮추거나 interval bookability를 바꾸지 않는다. non-null `excludeReservationId`는 존재하는 active·체크인 전 예약 하나만 exact 제외하며, preview는 lock·receipt를 만들지 않고 이후 commit 성공을 보장하지 않는다. 최종 overlap 권위는 기존 create/change transaction과 DB exclusion이다.

### #200 장기 투숙과 종료 미정 점유

66번째 append-only `long_stay_open_ended_reservations`는 기존 예약 read/write 경로에 `reservationType=standard|long_stay`를 추가한다. `standard`는 checkout 필수이고 `long_stay`는 고정 checkout 또는 null을 허용한다. nullable end는 예약·schedule revision·private stay·현재 room segment에 같은 의미로 보존하며, 종료 미정 segment는 check-in 이후 대상 객실을 무한 구간처럼 막는다. 이때 checkout obligation/target은 만들지 않고, null→고정 또는 수동 checkout transaction에서만 정확히 하나 생성한다. type 변경과 fixed→null은 금지한다. 입실 후 stayover는 별도의 bounded access/due 창을 계속 요구하되 nullable segment end를 유효한 무한 상한으로 취급하므로 생성·배정·attempt 활성화·현장 시작 경로가 임의 종료시각 없이 동작한다.

공개 path/operation 수는 114/122로 유지한다. 기존 bookability/create/change API가 동일 nullable 계약을 사용하고, list/range/detail은 `reservationType`과 nullable `checkOutAt`을 projection한다. 체크인 전 room-move는 종료 미정 schedule을 그대로 옮기되 대상 객실의 무한 충돌을 재검증한다. 투숙 중 종료 미정 move는 `OPEN_ENDED_STAY_REQUIRES_END`로 거부한다. scheduler는 null checkout을 자동 전이하지 않고, 수동 checkout만 actual checkout과 graph materialization을 원자적으로 완료한다. 이 migration은 source 후보이며 `main`/production 적용 전에는 운영 기능으로 표시하지 않는다.

범위가 있는 `GET /v1/reservations?from&to&roomId&cursor`는 최대 31일, 페이지당 최대 50건을 `(checkInAt,id)` 순서로 반환한다. 일정과 요청 범위가 겹치는 모든 예약 상태를 보존하며, `roomId`는 요청 범위와 겹친 stay segment 이력으로 필터하므로 이동으로 retired된 과거 segment와 취소 이력도 calendar history에서 사라지지 않는다. 한 DB `serverTime` snapshot으로 각 행의 projected room을 계산한다. cursor는 기존 `RESERVATION_GUEST_NAME_PEPPER`에서 목적 분리해 파생한 HMAC key로 actor·from·to·roomId·sort·keyset을 묶으므로 별도 필수 secret을 추가하지 않으며 필터 간 재사용·변조를 거부한다. 고객명·암호문·메이드 PII는 반환하지 않는다. query가 없는 기존 `GET /v1/reservations`의 `{ reservations }` 응답은 그대로 유지한다.

### #131 encrypted room PIN Phase A — source/dev 완료

Fastify와 Edge는 같은 Web Crypto AES-256-GCM envelope를 사용한다. `pinDigits`는 선행 0을 보존하는 4~8자리 문자열이고, 서버가 global lifecycle lock과 room lock 아래 다시 읽은 `room_number` snapshot으로만 canonical credential을 만든다. envelope마다 12-byte random nonce를 생성하며 regular prepare와 bootstrap이 공유하는 private `(key_version, nonce)` reservation이 객실/AAD를 가로지른 다른 암호화 재사용을 fail-closed한다. prepare→confirm의 동일 envelope는 한 논리 reservation이다. immutable revision에는 key가 아닌 bounded AAD environment/projectRef를 저장해 recovery restore가 저장 당시 context로 복호화할 수 있다.

물리 변경은 `prepare → physical lock change → confirm`이며 prepare가 즉시 mismatch를 기록하지만 current pointer는 confirm까지 유지한다. expired/uncertain mismatch는 actual PIN re-entry confirm 또는 기존 current의 confirmed physical rollback으로만 해소한다. maid PIN **change**는 기존 public access lease의 exact room/target/current assignment/current attempt/maid/current pin version을 authority로 사용하고 in-progress에서만 허용한다. 반면 #194 이후 maid PIN **reveal** authority는 exact typed delivery outbox에서 시작한 durable assignment entitlement이며, historical access lease와 `revealed_at`은 더 이상 reveal 권한이 아니다. reveal은 매 요청 live session/profile/password/current assignment revision/current PIN revision을 다시 검증해 30초 이하 private window만 만들고, finalize authorization recheck와 `sensitive.read` append가 모두 성공한 뒤 남은 TTL 안에서만 plaintext를 반환한다. PIN rotation은 admin을 포함한 이전 revision의 모든 열린 reveal을 즉시 durable revoke한다.

private revision/current/change/reveal/outbox tables는 FORCE RLS와 explicit revoke로 Data API를 닫는다. Phase-B outbox와 public sync event에는 room/version/status/source-controlled reason만 있고 envelope/PIN/AAD bytes는 없다. 모든 PIN RPC는 `reservation-command` global advisory lock을 가장 먼저 획득해 cancel/handover/complete와 동일한 lock graph를 사용한다. Google provider, worker, full resync, Cron/Vault/production secret 설정은 이 Phase A에 포함하지 않는다.

### #136 Google Sheets PIN projection worker — source/dev 완료

Phase B worker는 outbox의 current room/version만 global singleton lease/fence 아래 claim하고, 그때만 private encrypted revision context를 service-role RPC로 받는다. 런타임은 승인된 environment/projectRef/spreadsheet/tab mapping을 PIN 복호화와 Google OAuth 전에 확인한다. hosted mapping은 의도적으로 비어 있어 release 승인 전에는 fail-closed한다.

Google Sheets에서는 `room_number`를 business identity로 하여 전용 탭의 객실 행을 조회한다. 행 이동은 실제 room-number 행을 갱신하고, 중복 identity·상위 Sheet version·다른 객실이 차지한 deterministic slot은 덮어쓰지 않는다. equal version도 canonical PIN과 safe marker가 다르면 DB 정본으로 repair한다. provider 시작 33초, settle 39초, 전체 45초의 하나의 absolute deadline을 DB/OAuth/Sheets response stream에 전달한다. HTTP 429/5xx는 bounded retry이고 write 시작 후 transport 불확실, retry 소진, schema/ACL/config 오류는 operator reconciliation 전 global block이다.

private worker state/heartbeat은 FORCE RLS이며 service-owned bounded RPC 외 직접 접근을 막는다. developer database projection은 configured/approved boolean, safe counters/timestamp/stable error만 노출한다. full resync와 운영 mapping/ACL/Cron은 #137 범위다.

### #140/#169 초기 PIN bootstrap과 예약 readiness 분리 — 자동 생성 통합 후보

`pin_sync_status`는 예약 가능 여부와 분리된 운영 경고다. 예약 생성·변경과 객실 projection은 `unconfigured`/`mismatch`만으로 실패하지 않지만, 실제 체크인 전이는 preparation reservation context에서 같은 DB reason 함수가 PIN 상태를 다시 검사해 fail-closed한다. #275부터 담당 메이드의 일반 reveal은 물리 sync 상태를 권한 조건으로 사용하지 않고 active session과 exact current/notified assignment entitlement, current stored PIN revision, 30초 lease를 재검증한다. admin 일반 reveal과 물리 PIN change/confirm의 기존 verified/in-progress attempt/access lease/CAS 정책은 유지한다.

초기 데이터가 없는 환경에서는 active admin만 `POST /v1/rooms/pins/bootstrap`을 호출한다. 런타임 CSPRNG는 최대 25개 후보마다 batch-unique 4자리 숫자를 만들고 선행 0을 보존해 현재 객실번호와 canonical credential을 조합·AES-GCM 암호화한 뒤 service-role RPC에 envelope만 전달한다. RPC는 global lifecycle lock, sorted room lock, immutable version 1 revision, current pointer, mismatch sync event, safe audit와 command receipt를 한 transaction에 기록한다. current PIN이나 unresolved mismatch가 있으면 덮어쓰지 않으며 고정 초기 PIN secret은 없다.

bootstrap 응답은 initialized room마다 별도 30초 admin reveal lease로 암호문을 복호화·최종 재검증하고 `sensitive.read`를 남긴 뒤 no-store credential만 일시 반환한다. 응답 유실 재시도는 비밀 없는 receipt로 같은 initialized IDs를 찾고 아직 generated-pending이면 새 reveal lease를 발급한다. generated 전용 reveal은 admin-only이고, 일반 reveal은 #275에 따라 exact current/notified assignment entitlement가 있는 메이드도 mismatch credential을 확인할 수 있다. `POST /v1/rooms/{roomId}/pin/generated/confirm`이 current version과 generated-pending 상태를 CAS 재검증한 뒤에만 verified sync event와 Sheet outbox를 기록하며 그 전에는 체크인이 차단된다.

성공의 initialized는 generated revision/current/mismatch/audit가 commit된 객실, skipped는 기존 current/unresolved 물리 변경을 보존한 객실이다. DB validation 실패는 batch 전체 rollback이며 오류를 skipped로 은폐하지 않는다. timeout/응답 유실은 commit 여부가 불확실하므로 rollback으로 단정하지 않고 같은 key의 receipt replay로 확인한다. 53번째 보완 migration은 기존 lease/revision을 보존해 registry를 backfill하고, matching confirmed lease/revision만 같은 논리 암호화로 인정한다. 다른 과거 key-version/nonce 충돌은 이력을 고치지 않고 upgrade를 fail-closed한다.
### #137 PIN Sheet full resync와 운영 상태 — source/dev 완료

공개 `GET /v1/room-pin-sheet-sync/status`는 변경 완료 비밀번호와 active developer/admin session을 매번 확인하고 `pending/failed/operatorBlocked/oldestPendingAt/lastSuccessAt/lastErrorCode/version`만 반환한다. 현재 local credential 또는 target mapping이 invalid이면 과거 successful heartbeat보다 우선해 false-green을 차단한다. `POST /v1/room-pin-sheet-sync/full-resync`는 strict `{expectedVersion}` body, scoped idempotency key와 status version CAS를 요구한다.

요청은 전체 객실 원장과 현재 PIN revision 참조를 고정한다. 객실이 N개이면 행 2부터 N+1까지가 새 스냅숏이다. canonical environment/project/spreadsheet/tab SHA-256 marker가 request/run/claim 전 구간에서 일치해야 하며 raw spreadsheet/tab과 provider material은 DB/API/audit에 노출하지 않는다. full writer와 incremental writer는 같은 singleton fence를 사용해 provider permit 한 건만 얻는다. full write 성공 시 `provider_write_started_at` 이전에 만들어진 snapshot-room outbox만 version과 무관하게 supersede하고 marker 이후 PIN 변경은 남겨 최종 수렴한다. retryable failed run도 logical active command이므로 다른 key가 중복 full write를 예약할 수 없다. developer audit은 requested/succeeded의 `status/roomCount/reconciliation`만 투영한다.

각 일반 run은 immutable self-FK `recovery_root_run_id`로 자신을 root로 삼고, 명시 recovery는 잠근 exact-fence `operator_blocked` predecessor의 기존 root만 상속한다. root는 cleanup 범위를 식별할 뿐 claim/authorize/settle 권한을 주지 않으며 매 단계의 singleton claim·lease fence CAS는 그대로 필요하다. recovery의 target mismatch, retry 소진, provider/DB 불확실, marker lease expiry와 `SNAPSHOT_STALE`은 같은 root의 새 block으로 남는다. 성공 settle은 요청 시점보다 과거인 같은-root block을 최대 32건만 정리하며, 초과 또는 부분 정리는 성공 audit 없이 현재 provider marker를 보존한 `DB_SETTLE_UNCERTAIN` block으로 닫아 다음 명시 recovery만 허용한다.

### #84/#85 사진 HTTP adapter와 보존 정리 worker — source/dev 완료

`src/modules/photos`의 순수 binary validator/Drive adapter/application service를 Fastify와 generated Deno bridge가 공유한다.
인증→DB durable admission/quota→bounded raw body/실파일 검증→begin/claim→사전 provider identity 저장→외부 HTTP→provider 성공 기록→finalize 순서이며 외부 요청 중 DB transaction을 유지하지 않는다.
#83 legacy primitive service-role grant는 #84 migration에서 회수하고 admitted wrapper만 HTTP 서비스 경계로 사용한다.
slot/status metadata와 original content 권한은 분리한다. limited upload는 일반 active guard를 완화하지 않으며 content는 provider wait 이후에도 최신 권한을 재검증한다.
decoder packaging은 pinned glue+단일 gzip WASM과 양쪽 SHA/license 재생성 검증이며 runtime CDN fallback이 없다. actual local worker(memory256MB/CPU2초) 합성4MP JPEG/WebP gate는 통과했으며 운영 Google/hosted 검증은 release 후 별도다. ignored asset 재생성 때문에 배포 전 `npm ci`와 `npm run edge:check`가 모두 성공해야 한다. 실패/누락 시 deploy 금지다.
스마트폰 원본 수용 변경의 source 후보는 입력 JPEG/WebP/HEIC/HEIF 최대 5MiB·12MP/5000px을 서버에서 정규화해 JPEG/WebP 최대 300KiB만 Drive에 저장한다. 앞 문장의 기존 합성4MP worker 결과는 새 입력 상한과 실제 스마트폰 HEIC의 hosted 성능을 입증하지 않으며 release 전에 별도 검증한다.
상세는 [사진 저장 계약](./PHOTO_STORAGE.md)과 [사진 상태 gate](./API_STATUS_MATRIX.md)를 따른다. #84 업로드·열람, #85 별도 `photo-purge` Function과 #31 제출·검수는 `dev@f22005d8af6087a3bbab215c76cf7cc7e45b49fb`까지 병합됐다. 원격 Google·production 검증은 별도 release gate다.

#85 worker는 accepted 보존 만료, never-accepted orphan 보상, 확인된 빈 room/date 폴더를 서로 다른 durable 원장으로 처리한다. 한 실행의 세 단계 claim 합계는 blocked 전환을 포함해 10 이하이고 DB RPC·OAuth·Drive 호출·settle·heartbeat가 같은 45초 absolute deadline을 공유하며 Edge에서 sleep하지 않는다. provider DELETE는 settle/heartbeat 여유시간이 보장될 때만 시작하고, retry exhaustion으로 blocked가 생기면 heartbeat와 developer status를 degraded로 기록한다. provider `204/404`만 성공이고 retry는 DB `next_attempt_at`이 결정한다. 폴더 retirement는 operation→room-folder binding 및 upload state를 함께 잠가 reserve/provider-success/finalize와 경쟁해도 진행 중 업로드를 삭제하지 않는다. room 폴더를 먼저 정리하고 모든 child가 terminal인 경우에만 date 폴더를 정리한다. raw Drive locator는 terminal settle에서 지우고 private digest tombstone과 immutable cleanup event만 남긴다.

### #31 전체 제출·검수·반려 재청소 — source/dev 완료, 현재 production source 반영

`submission_inspection_reclean` append-only migration이 #30의 slot/current-photo/binding 원장을 실제 업무 command로 연결한다. 메이드 제출은 물리 완료, 본인 current notified attempt, 최신 assignment version, 필수 verified·미만료·미삭제 photo set을 같은 attempt lock에서 다시 확인하고 immutable submission version과 exact photo binding set을 만든다. current pointer는 expected revision CAS이며 일반 재제출은 과거 version을 `superseded`로 보존한다. 폭탄방 신고와 선택 증빙은 제출 전에 attempt에 불변 기록한 뒤 최초 submission에 seal하며 제품 계약상 다른 submission version으로 이동하지 않는다.

관리자 queue/detail은 current `inspection_pending` 제출만 대상으로 하며 live room master 대신 notified assignment의 immutable room snapshot과 sealed photo ID/slot/version을 반환한다. #170 queue는 active password-complete admin의 live session을 DB에서 재검증하고 `(submitted_at ASC,id ASC)` keyset을 page 기본 50·최대 100건으로 조회한다. 전용 HMAC cursor는 actor/role/stream/sort/last key에 묶이며 Fastify와 Edge 모두 no-store와 128 KiB 응답 상한을 적용한다. provider locator/hash/file name, PIN, PII, request hash, raw before/after state는 공개하지 않는다. stale pointer의 폭탄 선판정·승인·반려는 `STALE_VERSION`으로 실패하고 서로 다른 key의 동시 폭탄 판정은 정확히 한 건만 승리한다.

승인은 inspection decision, submission/attempt/target 상태, 비행동 알림/outbox/audit와 원청소 earning을 한 transaction에서 exactly-once 생성한다. 승인된 폭탄방 bonus는 frozen base fee와 같고 0원 snapshot도 0원 provenance로 허용한다. 반려는 earning 없이 원 attempt/submission/decision·원 maid에 고정된 `inspection_reclean` target과 notified assignment, 행동 알림/outbox/audit를 원자 생성한다. 객실 타입에 게시된 작업 지시가 있으면 배정 시점의 버전을 보존한다. 게시본이 없어도 관리자의 반려 결정에 연결된 사진 슬롯으로 재청소를 배정한다. attempt는 반려 transaction에서 만들지 않고 기존 #28 activation만 소유한다. 원 maid가 inactive/departed면 자동 이관하지 않고 fail-closed한다. 이후 관리자가 #264 수행 불가를 명시 확정한 경우에만 기존 0원 재청소 책임을 이력으로 종료하고, 원 유상 청소의 fee/template snapshot을 가진 별도 ordinary replacement target을 미배정으로 정확히 한 건 생성한다. 기존 재청소 row의 담당·금액을 바꾸거나 소급 earning을 만들지 않는다.

### #264 담당 메이드 수행 불가 취소·일반 재배정 — source/dev 완료

79번째 append-only migration은 active admin의 exact target/assignment/attempt CAS와 live session을 확인하는 `POST /v1/assignments/{cleaningTargetId}/unavailable-cancel`을 추가한다. 시작 전 책임은 종료하고 scheduled attempt는 `superseded`, in-progress attempt는 `interrupted`로 보존한다. limited capability와 offline lease는 같은 transaction의 attempt 전이로 revoke되고, assignment 종료 trigger가 PIN entitlement를 닫는다. 일반 target은 `unassigned`로 되돌리고 관리자 재배정 알림을 만든다.

`private.assignment_unavailability_cancellations`는 actor, 기존 담당, target/assignment/attempt version과 선택적 replacement target을 불변 evidence로 남긴다. `inspection_reclean` 예외에서는 기존 0원 target을 soft cancel하고 원 유상 청소 snapshot을 가진 `manual_room_request + additional` replacement를 한 건 생성한다. replacement는 새 담당 없이 시작하고 기존 draft/commit/attempt/inspection/earning 흐름을 재사용한다. 취소 command 자체는 earning, compensation ledger, 외부 호출을 만들지 않는다. PR #265로 source/dev에 통합된 정본은 79 migrations / 129 paths / 139 operations이며 production 78/128/138과 구분한다.

검수 반려가 이어진 뒤 수행 불가가 확정되면 새 교체 업무는 최초 일반 청소의
고정 단가·객실 타입·증빙 계약을 이어받는다. 미배정 재청소의 관리자 복구와
같은 원본 연결을 사용하여, 교체 업무가 최종 승인되면 해당 원 청소의 퇴실 의무를 완료할 수 있다.
이전 진행 회차·검수·증빙·명령 결과와 이미 확정된 정산은 보존한다.

### #93 주급 주차 조회·PAYING 시작 — source/dev 완료, 현재 production source 반영

Fastify와 Edge는 동일한 app-owned `list_payroll_cycles` / `start_payroll_cycle` RPC만 호출한다.
GET은 종료된 KST 주차에서 active admin 전체·선택 조회와 active maid 본인 조회만 허용하며,
cycle이 없으면 쓰기 없이 `cycleId=null`, `version=0` conceptual OPEN을 반환한다. POST는 active
business admin만 실행하고 client amount/earning ID를 받지 않으며 expected version CAS와
`(actor, payroll.start, Idempotency-Key, canonical request hash)` receipt를 사용한다.

OPEN→PAYING은 확정 positive earning item, locked amount, immutable payroll event, domain audit,
maid notification/outbox를 짧은 transaction 하나로 기록한다. 실제 송금 provider는 호출하지 않는다.
PAYING 이후 늦게 확정된 earning은 locked snapshot에 섞지 않고 별도 late projection으로 표시한다.
Edge 권한 거부는 raw route 대신 `edge.authorization.payroll` bounded source로 집계한다. Fastify
rollback adapter는 같은 role/error 계약을 유지하지만 기존 전역 activity persistence 기반이 없으므로
payroll만 별도 영속 로그를 만들지 않는다.

Python developer 운영 콘솔의 auth/accounts/developer 16-operation allowlist는 유지한다. 대신 전체
source OpenAPI를 CI 임시 디렉터리에 Python client로 생성·컴파일해 payroll codegen 호환성을 검사한다.
#93/#95는 35 migrations / 76 paths / 82 operations로 `dev@c3bdece5e5e35fe693212b0c974df19d0e112e42`에
병합됐다. production 19 / 39 / 43과 Pages는 변경하지 않았다.

### #96 주급 keyset pagination·응답 상한 — source/dev 완료, 현재 production source 반영

Fastify와 Edge의 `GET /v1/payroll`은 app-owned `list_payroll_cycles_page` RPC를 호출하며 admin-all을
`maidProfileId ASC`로 keyset 순회한다. 기본/최대 page size는 10이고 DB도 최대값을 독립 강제한다.
각 cycle의 `itemCount/totalAmount/lateEarningCount/lateEarningAmount`는 전체 집합의 정확한 값이지만
`items`와 `lateEarnings` preview는 각각 최대 10개다. 나머지는 `GET /v1/payroll/entries`에서
`earnedOn ASC, earningId ASC` keyset으로 기본 25, 최대 50개를 조회하며 OFFSET은 사용하지 않는다.

continuation은 `base64url(payload).base64url(HMAC-SHA256)` opaque cursor다. 별도
`PAYROLL_CURSOR_HMAC_SECRET`(UTF-8 32 bytes 이상)이 없거나 짧으면 fail-closed하고, version·exact schema·
canonical base64url·길이 1,024·서명을 검증한다. payload scope는 actor profile ID와 정확한 role,
weekStart, maid에게 강제한 self를 포함한 effective maid filter, stream kind와 source-controlled sort를
묶는다. cursor 내부 last key/hasMore는 공개 projection에 노출하지 않는다.

기존 `list_payroll_cycles` RPC는 service-role에서 unbounded aggregate를 만들지 않도록 최대 10개 nested
preview를 반환하는 bounded compatibility projection으로 교체했다. 따라서 `start_payroll_cycle`의 최초
receipt와 동일 command replay도 전체 earning JSON을 먼저 생성하거나 저장하지 않으며, exact totals와
bounded preview만 반환한다. Fastify/Edge는 list/entries/start/replay의 최종 HTTP envelope를 UTF-8 JSON
128 KiB로 측정해 초과 시 `PAYROLL_RESPONSE_TOO_LARGE`로 실패한다. 36 migrations / 77 paths /
83 operations가 `dev@e55f0e9be2f26a1a3700b8d31ba1958dcbe65b3d` 기준 source에 통합됐으며
production/main/recovery/Pages/Cron/Vault는 변경하지 않았다.

### #217 주급 주기 stable-ID resolver — source 후보

`GET /v1/payroll/{cycleId}`는 이미 materialize된 주급 주기를 stable ID로 다시 여는 app-owned read다.
72번째 append-only migration의 `public.get_payroll_cycle`은 기존 `private.assert_payroll_reader`와 종료 주차
검증을 재사용하고, admin 전체·maid self만 `private.project_payroll_cycle_bounded` 결과를 받는다. cycle이 없는
conceptual OPEN은 stable ID가 없으므로 대상이 아니며 unknown ID는 `PAYROLL_CYCLE_NOT_FOUND`다.

Fastify/Edge/OpenAPI는 기존 `PayrollCycleEnvelope`, nested preview continuation, `Cache-Control: no-store`,
UTF-8 JSON 128 KiB 상한을 그대로 사용한다. 조회는 cycle/event/audit/notification/receipt를 쓰지 않고,
지급 mutation·complaint·cursor 계약은 변경하지 않는다. source/dev 통합과 production 배포는 별도 gate다.

### #94 컴플레인·보상·정정·외부 지급 증거 — 정책 확정

Decision Issue #94는 아래 도메인 경계를 확정했다. 이 절은 후속 schema/API/migration의 설계 계약이며,
기존 #31 원청소 earning과 #93/#96의
주차 조회·`OPEN → PAYING`·pagination identity는 future append-only migration에서 보존한다.

- 원청소 entitlement와 타 메이드 compensation entitlement는 각각 실제 typed table/FK다. `earnings`는
  source별 nullable FK와 exactly-one CHECK를 사용하고 임의 polymorphic UUID를 받지 않는다.
- 컴플레인은 원 청소 승인 뒤 경과 시간과 무관하게 source-controlled reason code로 접수한다. 자유형 고객 정보와
  PII를 저장하지 않는다. immutable decision version/current pointer CAS로 `confirmed / unverifiable / false`,
  정수 0~10 평가 벌점, 재작업 결정을 보존한다. 본인 maid response는 최초 decision에 한 번뿐이며,
  7일 기준은 관리자 주의 metadata일 뿐 권한 만료나 자동 종결 조건이 아니다.
  종결 뒤 reopen 없이 active business admin correction version만 추가한다.
- 같은 maid의 승인 후 재작업은 earning 0원이다. 다른 maid의 보상은 0원 이상 원 target base fee snapshot
  이하의 정수 원화 immutable decision이며, 해당 maid의 field completion과 승인 뒤 exactly-once earning을 만든다.
- adjustment는 signed append-only 원장이다. 음수는 실제 prior entitlement/adjustment의 correction/reversal만
  허용하고 `reversal_of`의 provenance·maid·currency·amount를 검증한다. complaint penalty는 자동 음수
  adjustment가 아니다. `PAID` cycle은 바꾸지 않고 이후 cycle에 adjustment를 추가한다.
- adjustment 포함 payable amount가 0 이하이면 `OPEN → PAYING`과 0원 `PAID` event를 금지하고 residual을
  다음 positive cycle로 이월한다.
- 시스템은 송금 provider를 호출하지 않는다. active business admin이 외부 전액 송금을 확인한 결과만
  `OPEN → PAYING → PAID`로 기록하고 불확실한 결과는 `PAYING → CHECK`로 둔다. `NO_TRANSFER_CONFIRMED`와
  확인 actor/time이 있을 때만 `PAYING/CHECK → OPEN`이며 재시도는 새 event다. `PAID → OPEN`은 금지한다.
- payment method는 source-controlled code다. provider/reference ID는 제한된 형식·길이로 PII/secret을
  금지하고 `paidAt`은 server 시각이다. 영수증·계좌·수취인 PII를 저장하지 않는다. 모든 관리자 command는
  actor, `expectedVersion`, scoped idempotency/request hash와 audit을 요구한다.

#100 complaint/appeal/correction과 #101 compensation provenance는 각각 PR #104/#105로 dev에 통합됐다.
#102 adjustment/carry-forward는 PR #106으로 `dev@cb26650221b3e47804edafd51cad5bfc8872c349`에
통합됐다. `CHECK/PAID` command와 지급 evidence도 아래 #103으로 source/dev 완료됐으며
main/recovery/production에는 적용되지 않았다.

### #100 컴플레인·이의·정정 수명주기 — source/dev 완료, 현재 production source 반영

`complaint_cases`는 선택한 검수의 room/target/attempt/submission/inspection/maid를 실제 FK로 묶고, 해당 원청소 수익이 있으면 함께 참조한다. status/version/current decision을 갱신하는 projection이다. `complaint_decisions`,
`complaint_maid_responses`, `complaint_case_events`는 UPDATE/DELETE가 금지된 append-only 원장이다.
#649에서는 검수 결정으로 대상 업무를 식별한다. 검수를 마친 원청소·재청소는 승인·반려와 수익 유무에 관계없이 접수할 수 있다. 기존 수익 ID로 접수하는 경로는 승인된 원청소 수익을 계속 확인한다. 각 사건의 담당자는 선택한 수행 기록에서 결정한다. 원 담당 메이드는 최초 판정에 `acknowledged` 또는 허용된 이의 사유를 정확히 한 번 기록한다.

상태는 `received → under_review → decided → acknowledged|appealed → closed`다. 미응답 사건은 시간 경과만으로
종결하지 않으며, appealed 사건은 appeal event 뒤에 current decision을 prior FK correction으로 교체한 뒤에만
종결한다. closed는 reopen하지 않으며 post-close correction도 status와 최초 응답 주의 시각을 유지한다. correction
알림은 새 응답 권한을 만들지 않는 informational event(`requires_action=false`)다. 벌점 0..10은 평가 전용이고
migration/RPC는 earning/payroll/adjustment를 쓰지 않는다.

Fastify와 Edge는 동일한 service-role-only RPC와 stable error mapping을 사용한다. 모든 mutation은 actor,
expectedVersion, scoped Idempotency-Key, canonical request hash receipt, bounded audit와 필요한 notification/outbox를
한 transaction에 기록한다. 목록은 최대 31일·100건, 이력은 최대 100건이며 HMAC cursor를 actor/range 또는
actor/complaint stream에 고정하고 HTTP JSON은 128 KiB를 넘으면 실패한다. 계약은 37 migrations /
85 paths / 92 operations이며 PR #104가 `dev@88d1865bdaafb6dc2afa556452ae80c91569f393`에 통합됐다.
네 public complaint table의 SELECT RLS는 최신 profile 권한뿐 아니라 JWT `session_id`가 같은 사용자에게
귀속된 현재 `auth.sessions` row와 정확히 일치해야 통과한다. claim 누락·malformed·삭제된 세션·타 사용자
세션은 cast 오류나 정보 노출 없이 0행으로 실패한다. 모든 Fastify/Edge 성공·오류 응답은
`Cache-Control: no-store`이며 빈 cursor도 `INVALID_COMPLAINT_CURSOR` 400으로 동일하게 거부한다.

#343의 dev 통합 계약(PR #346)은 위 수명주기의 최초 판정 응답 주의 기준만 관찰한다.
`decided`·미응답·유한한 기존 기준 시각 경과를 현재 case row lock에서 재검증하고,
private immutable evidence/enrollment와 typed inbox/outbox를 같은 짧은 transaction에 쓴다.
기존 lifecycle RPC의 bounded/fair 100건 cursor를 별도로 추가하며 완료 receipt replay에는
새 side effect를 붙이지 않는다. 공개 endpoint나 응답 권한, earning/payroll 정책은 변경하지 않는다.
[컴플레인 미응답 주의 알림](./COMPLAINT_RESPONSE_ATTENTION.md)은 운영 미반영 source다.

#### 미응답 컴플레인 관리자 종결

`POST /v1/complaints/{complaintId}/administrative-close`는 현재 활성 업무 관리자의 세션과
`Idempotency-Key`, 사건 `expectedVersion`, `reasonCode`를 요구한다. 판정이 있고 실제
응답이 없는 사건에 한해 원 담당자의 현재 계정 상태와 `MAID_INACTIVE` 또는 `MAID_DEPARTED`를
대조한다. 잠금 대기 후 관리자 세션, 사건 버전과 상태, 원 담당 계정 상태를 재검증한다.
`responseDeadline`은 주의 알림의 기준이다.

목록·상세의 `administrativeCloseEligibleReasonCode`는 종결 가능한 사건을 업무 관리자에게
알려 준다. 종결 결과와 상세의 `administrativeClosure`는 처리 사유와 시각을 제공한다.
이력의 `closed` 이벤트는 `fromStatus=decided`와 `administrativeCloseReasonCode`를 기록한다.
업무 관리자는 실제 처리자의 `actorProfileId`도 본다. 같은 키와 요청의 재시도는 최초 결과를 반환한다.

원 담당·증빙·최초 응답 기준·현 판정·수익·보상은 보존하며 `maidResponse`는 비어 있다.
종결과 불변 이벤트·감사·응답 요청 알림 해소·멱등성 결과를 같은 거래에 기록한다.
사진 보존기간은 기록된 실제 종결 시각에서 계산한다. 퇴사 처리와 일반 확인·이의·정정·종결은
각 경로를 사용한다. 개발 소스에서 검증하며 운영 적용은 릴리스 절차를 따른다.

### #101 컴플레인 재작업·typed compensation earning — source/dev 완료, 현재 production source 반영

38번째 append-only migration은 기존 37개와 #31 원청소 earning identity를 수정하지 않는다.
`post_approval_complaint_reclean` target은 confirmed current complaint decision과 immutable typed FK로 연결하며
`inspection_reclean` provenance와 혼용하지 않는다. active password-complete business admin의 명시적 command가
assignee와 amount를 결정하되, server가 current occupancy/next check-in, 다른 active room target, published
reclean template, 당일 maid availability로 안전한 현재 접근 창을 증명한 경우에만 target과 notified assignment를
원자 materialize한다. client가 `availableFrom`, `dueAt`, fee snapshot을 보내는 API는 없다.

같은 원 maid는 compensation decision amount 0 이력만 보존하고 entitlement/earning은 만들지 않는다. 다른
active maid는 정수 KRW `0..originalBaseFeeSnapshot`을 immutable decision으로 보존하며, 실제 current attempt의
field completion과 current submission 승인 뒤 typed `compensation_entitlements`와 earning을 정확히 한 건 만든다.
0원도 provenance/ledger 한 건을 유지하지만 기존 positive payroll candidate 합계를 늘리지 않는다. 폭탄방
report/bonus는 재생성하지 않는다. approval RPC는 original/inspection reclean/complaint reclean을 명시적으로
분기하며 실제 compensation `earningId`를 receipt/audit/HTTP에 돌려준다.
complaint reclean 자체가 inspection에서 다시 반려되면 entitlement/earning 없이 종료하고 nested
`inspection_reclean` target을 자동 생성하지 않는다. #94/#101은 재귀 재작업 정책을 확정하지 않았으므로
후속 Decision 전까지 fail-closed한다.

materialize와 correction/close/start/approval은 동일 domain lock과 case/target CAS로 경합한다. materialize 전
semantic correction은 stale materialize를 막고, materialize 후 start 전 finding/reworkRequired correction은 ghost
assignment 방지를 위해 `COMPLAINT_REWORK_PRESTART_FROZEN`으로 거부한다. penalty-only correction은 current
confirmed+rework 의미가 유지되어 activation/start가 가능하다. 시작 뒤 correction은 과거 work/compensation
provenance를 무효화하지 않고 actor-aware projection의 `sourceDecisionIsCurrent=false`로 차이를 드러낸다.
generic pre-start change/handover는 frozen assignee를 바꿀 수 없다. raw compensation decision RLS는 live-session
business admin만 허용하고 original/assignee maid HTTP projection은 서로의 profile UUID와 타인의 보상액을
노출하지 않는다. developer 감사 목록은 `complaint.rework_materialized`와 `compensation.earned`의 source-controlled
safe summary만 추가하며 raw state/request hash/idempotency key/maid cross-sensitive 식별자는 반환하지 않는다.
Fastify/Edge/OpenAPI 후보는 86 paths / 93 operations이며 production은 변경하지 않았다.

### #102 signed adjustment·순차 carry-forward — source/dev 완료, 현재 production source 반영

39번째 append-only migration은 기존 38개 migration과 earning/compensation provenance를 수정하지 않는다.
`payroll_adjustments`는 correction/reversal/late carry source 중 정확히 하나의 typed FK를 가지며 client reason을
받지 않는다. correction은 signed delta이고 reversal은 source의 미반전 전액을 정확히 반대 부호로 한 번만
기록한다. reversal-of-reversal은 같은 규칙의 append-only inverse chain으로 허용하되 root earning의 누적
entitlement는 0 미만이 될 수 없다. complaint penalty는 이 원장을 자동 생성하지 않는다.

모든 payroll mutation은 scoped receipt, global advisory lock, actor, maid별 adjustment book, cycle, 정렬된 source
순으로 잠근다. `start`는 earning + adjustment - carry의 payable이 0 이하면 쓰기 없이
`PAYROLL_NONPOSITIVE_REQUIRES_CARRY`로 실패한다. 별도 carry-forward command만 OPEN candidate를 claim해
immutable offset settlement를 기록하고 cycle version을 증가시키며 payment event는 만들지 않는다. net 0은
carry row가 없고, net 음수의 절댓값만 바로 다음 KST 월요일 주차에 immutable residual로 생성한다. 그 다음
주차도 non-positive면 같은 command를 다시 실행해야 하며 더 늦은 주차가 residual을 건너뛰어 선점할 수 없다.

offset settlement가 있는 OPEN cycle은 경제적으로 동결되어 이후 PAYING 전환을 거부한다. PAID 또는
offset-settled cycle에 늦게 승인된 earning은 late projection에 남고, active password-complete business admin의
명시적 command가 원 earning을 수정하지 않은 채 바로 다음 주차에 positive `late_earning_carry` adjustment를
exactly once 만든 뒤에만 원 주차 late projection에서 제외된다. PAYING/CHECK는 #103 결과 확정 전 fail-closed다.
여기서 late earning은 source 주차 cycle이 이미 PAYING/CHECK/PAID 또는 offset-settled로 동결된 뒤 확정된
positive earning만 뜻한다. source cycle이 없거나 일반 OPEN이면 그 earning은 원 주차의 정상 candidate이며,
다음 주차가 먼저 동결됐더라도 원 주차를 독립적으로 start/carry할 수 있으므로 prior-late fence 대상이 아니다.

Fastify와 Edge는 동일한 4개 command route와 bounded cycle/entry projection을 사용한다. 응답은
`offsetSettled`, signed `adjustmentAmount/carryInAmount/carryOutAmount/payableAmount`를 포함하고 128 KiB 상한,
signed cursor, `Cache-Control: no-store`를 유지한다. 새 여섯 public ledger table은 live `auth.sessions`와 최신
role/password/maid-self를 함께 확인하는 RLS만 허용한다. 감사 API는 네 source-controlled payroll event의 금액,
maid 식별자, raw state/request hash를 제거한 safe summary만 제공한다. 통합 계약은 39 migrations / 90 paths /
97 operations이며 production/main/recovery는 변경하지 않는다.

### #103 외부 전액 지급 결과·CHECK·PAID — source/dev 완료, 현재 production source 반영

40번째 append-only migration은 기존 39개 migration을 수정하지 않는다. 각 `payment_started` event는
immutable `payroll_payment_attempts` 한 건의 typed source가 되고, `check`/`paid`/`reopened` 결과는 attempt,
cycle, maid, locked amount, actor, server time을 함께 보존한다. 기존 start event는 attempt만 deterministic하게
backfill하며 과거 CHECK/PAID evidence는 추측해 만들지 않는다. OPEN 복귀 뒤 재시작은 같은 cycle의 다음
attempt number와 새 start event를 만든다.
40번째 migration 이후 발생하는 payment status transition은 private append-only marker에만 기록한다. cycle
projection과 start event/attempt/result 양쪽에 걸린 deferred constraint가 commit 시 exact version, locked amount,
actor, server time, before/after status를 검증하므로 privileged direct DML도 evidence 없는 projection 변경이나
transition 없는 evidence 삽입을 남길 수 없다. migration 이전 CHECK/PAID에는 marker나 결과를 추측 backfill하지 않는다.

active password-complete business admin만 `PAYING → CHECK`, `PAYING/CHECK → PAID`,
`PAYING/CHECK → OPEN`을 실행한다. CHECK 사유는 `TRANSFER_RESULT_UNCERTAIN`, reopen 사유는
`NO_TRANSFER_CONFIRMED`로 고정하고 cycle `expectedVersion`과 scoped idempotency를 검증한다. PAID는 client
amount나 `paidAt`을 받지 않고 current attempt의 양수 locked payable 전액과 DB server 시각만 기록하며 이후
cycle/evidence UPDATE·DELETE·OPEN 복귀를 금지한다. 상태·결과·audit·maid notification/outbox는 한 transaction이다.
지급 start/result와 승인에 의한 earning 생성은 모두 scoped receipt → global advisory → actor/domain row 순서로
잠근다. 특히 inspection approval이 actor row를 global fence보다 먼저 잠그지 않아 late earning과 다음 cycle
freeze 경합에서도 deadlock 대신 하나의 정상 결과 또는 stable domain loser만 남긴다.

현재 payment method는 `bank_transfer` 하나다. reference는 8~64 ASCII allowlist, 영문/숫자 포함, 7자리 연속
숫자와 URL-like 구문을 거부한 뒤 uppercase canonical 값으로 `(method, reference)` 전역 중복을 막는다. 이
형식은 실제 은행/provider 계약이 미확정인 동안의 fail-closed source 계약이며 확장은 별도 migration이
필요하다. canonical reference는 admin command/result에만 반환하고 maid 목록, developer audit, 알림에는
노출하지 않는다. 영수증·계좌·수취인 PII·secret·raw body/error를 저장하지 않으며 provider HTTP를 호출하지
않는다. Fastify/Edge/OpenAPI 93 paths / 100 operations source가 PR #107로
`dev@3297679ca2e903e68cfa2dd9e7bc137341c5b27d`에 통합됐고 production은 변경하지 않았다.

```mermaid
flowchart LR
  UI[개발자·관리자·메이드 PWA] -->|Bearer access token| API[Fastify 또는 Edge API adapter]
  DOCS[GitHub Pages 읽기 전용 Swagger] -->|배포 시 검증한 snapshot| OPENAPI[Production OpenAPI JSON]
  OPS[Python API-only 운영 콘솔] -->|developer bearer token| API
  API -->|사용자 JWT| DATA[Supabase Data API · RLS]
  API -->|서버 secret| ADMIN[Auth 관리·원자 명령]
  DATA --> DB[(PostgreSQL)]
  API -->|서버 OAuth · drive.file| DRIVE[Private Google Drive folder]
  DB --> CRON[Supabase Cron · pg_net]
  CRON --> JOBS[Edge scheduler · 예약 전이·보존]
```

- 브라우저에는 publishable key만 허용합니다.
- secret/service-role 키는 서버에서만 사용하고 로그에 남기지 않습니다.
- 조회는 가능한 한 사용자 JWT와 RLS를 통과시킵니다.
- 계정 생성·비밀번호 초기화·여러 원장을 함께 바꾸는 명령만 서버 secret과 DB 함수를 사용합니다.
- Google Drive access/refresh token은 서버 secret으로만 보관하며 브라우저는 Drive에 직접 접근하지 않습니다.
- GitHub Pages에는 production OpenAPI snapshot과 정적 UI만 배포합니다. token 입력과 API 실행을 비활성화하고 service-role key나 repository secret을 artifact에 포함하지 않습니다.

developer 운영 상태는 `private` 원본이나 Supabase 내부 schema를 Edge에서 직접 직렬화하지 않습니다. DB catalog·Cron·감사 원장은 developer role을 다시 검증하는 app-owned `SECURITY DEFINER` projection을 거치고, Edge는 camelCase 응답과 안정적인 error code만 공개합니다. runtime secret은 소스 allowlist의 `configured` boolean만 반환하며 값·길이·해시·부분문자열은 반환하지 않습니다. Python 운영도구 연동은 [developer 운영 API 가이드](./DEVELOPER_OPERATIONS_API.md)를 따른다.

## #383 사진 저장 이름 후보

사진 provider identity는 계속 opaque app object ID와 preallocated Drive file ID로 연결한다.
신규 v9 저장 이름만 `YYYY-MM-DD_일반방|폭탄방|특이사항_호실_번호.jpg|webp`로 구성하며
private `photo_storage_names`에서 upload-date/room/slot/MIME/서버 순번과 함께 불변 보관한다.
명명 예약은 기존 actor/session·admission·lease fence·folder winner를 재검증하는 service-only
wrapper이며 외부 Drive create 전에 같은 transaction에서 확정한다. 기존 예약 RPC와 UUID 이름은
보존하고 historical backfill/rename을 하지 않는다. generated Edge는 Node provider/validator를 공유한다.
상세 배포 순서·이름 인식 rollback 제한 및 검증 상태는 [저장 이름 계약](./PHOTO_STORAGE_NAMES.md)을 따른다.

## 인증

#442 미배포 후보는 일반 인증의 profile/session을 서버 전용 `get_active_auth_context` 1회로
통합한다. 순차 SQL·fresh snapshot·hard expiry·권한은 유지하고 limited/사진 전용 인증은
변경하지 않는다. [설계와 배포 gate](./AUTH_CONTEXT_PERFORMANCE_442.md)를 따른다.

1. 서버가 먼저 불변 profile UUID를 만들고, 관리자가 그 ID로 Supabase Auth 사용자를 생성합니다.
2. 내부 이메일은 `user-{profile_id}@auth.castletheart.invalid` 형식으로 서버만 계산합니다.
3. 사용자가 이름형 `loginId`와 최초 휴대전화 끝 4자리 임시 비밀번호 또는 허용된 개인 비밀번호를 보냅니다. 개인 비밀번호는 숫자 6~72자리 또는 10~72자의 영문 대·소문자·숫자·특수문자 조합이며, 4자리 임시값은 서버 내부에서만 Supabase 최소 길이를 만족하는 namespace 값으로 변환합니다.
4. 서버가 활성 alias와 프로필을 찾고 5회 실패/15분 잠금을 검사합니다.
5. 서버가 Supabase Auth password 로그인을 수행해 access/refresh token을 반환합니다.
6. 이후 API는 `auth.getUser(accessToken)`과 `auth.sessions`의 `session_id`를 검증하고 최신 프로필 역할·상태를 다시 읽습니다.

권한은 사용자 수정 가능한 `user_metadata`에 의존하지 않습니다. 역할 변경과 비활성화가 JWT 갱신 전에도 반영되도록 DB 프로필을 매 요청 확인합니다.

Edge 로그인은 alias 조회 전에 PostgreSQL fixed-window 제한을 **Supabase gateway가 확인한 client HMAC bucket(30회/분) → 정규화 ID별 HMAC bucket(10회/분) → 높은 emergency global bucket(600회/분)** 순서로 원자적으로 소비합니다. 공격 client가 ID를 계속 바꿔도 자기 bucket만 소진하며 다른 정상 client의 로그인을 막지 못합니다. global cap은 여러 client를 동원한 비상 상황의 최종 안전장치입니다. 원문 IP와 로그인 ID는 저장하지 않고, 첫 차단을 기록한 `limit + 1` 이후 같은 window의 추가 거부는 saturated row를 갱신하지 않습니다. 만료 row 정리도 요청당 최대 64개만 수행합니다. Edge instance 메모리는 cold start와 수평 확장 때 공유되지 않으므로 보안 제한 상태를 두지 않습니다. 사용자별 5회 실패/15분 잠금은 이 abuse 제한과 별도로 유지합니다.

성공한 업무 상태 변경은 `public.audit_events`에 immutable domain audit로 남깁니다. 로그인 성공·알려진 계정 로그인 실패·실제 민감정보 조회는 별도의 `private.actor_activity_events`에 개별 기록합니다. 알 수 없는 로그인 ID 실패는 ID/IP/HMAC 없이 분 단위 aggregate로, 인증된 actor의 중요 capability 거부는 `(actor, source, reason, UTC minute)` 단위 aggregate로 집계하며 count는 600에서 포화됩니다. activity 원장에 영구 저장되는 `request_id`는 Edge가 직접 생성한 UUID v4만 허용하고 caller의 `X-Request-ID`는 응답 correlation에만 transient하게 사용합니다. 모든 private 원본은 Data API에 노출하지 않고 fixed `search_path`와 exact server-only grant를 가진 app-owned RPC를 통해서만 append/projection합니다.

## 데이터 모델

```mermaid
erDiagram
  PROFILES ||--o{ LOGIN_ALIASES : authenticates
  ROOM_TYPES ||--o{ ROOMS : classifies
  ROOMS ||--o{ RESERVATIONS : books
  RESERVATIONS ||--o{ RESERVATION_SCHEDULE_REVISIONS : revises
  RESERVATIONS ||--|| PREPARATION_OBLIGATIONS : requires
  RESERVATIONS ||--|| CHECKOUT_CLEANING_OBLIGATIONS : creates
  RESERVATIONS ||--o{ ROOM_OCCUPANCY_EVENTS : changes
  ROOMS ||--o{ CLEANING_TARGETS : requires
  CHECKOUT_CLEANING_OBLIGATIONS o|--o| CLEANING_TARGETS : materializes
  CLEANING_TARGETS ||--o{ CLEANING_ASSIGNMENTS : revises
  CLEANING_ASSIGNMENTS ||--o{ CLEANING_ATTEMPTS : executes
  CLEANING_ATTEMPTS ||--o{ CLEANING_SUBMISSIONS : versions
  CLEANING_SUBMISSIONS ||--o| INSPECTION_DECISIONS : decides
  CLEANING_SUBMISSIONS ||--o| EARNINGS : earns
  PROFILES ||--o{ PAYROLL_CYCLES : paid
  PROFILES ||--o{ NOTIFICATIONS : receives
  PROFILES ||--o{ AUDIT_EVENTS : acts
  PROFILES ||--o{ ACTOR_ACTIVITY_EVENTS : generates
```

색상이나 `투숙 중/청소 필요/배정 가능/배정 불가` 같은 복합 UI 상태는 저장하지 않습니다. 예약·수동 점유 보정·운영 중지·청소 단계·촛불·차단 이슈에서 파생합니다.

## 동시성과 멱등성

### #83 사진 업로드 작업 원장 — source/dev 완료, 현재 production source 반영·Google 활성화 대기

[PR #86](https://github.com/wrongstory/room-management-system-backend/pull/86)은 exact head
`3dfbb70176533a69257c68c2b2af2ee19cc9bd22`의 독립 QA P0/P1/P2=0·required CI·Codex 96/100 승인 후
`dev@cf91753de8b80ce5abef3c8dc0aa8bf5e85b479b`에 병합됐다. 이후 #84/#85도
`dev@f22005d8af6087a3bbab215c76cf7cc7e45b49fb`까지 #31 포함 source/dev 완료했다. 개발 정본은
34 migrations / 74 paths / 80 operations이며 기존 production 19 migrations / 39 paths / 43 operations는
변경하지 않았다. 운영 Drive/HTTP/purge hosted 검증은 별도 release gate다.

`photo_storage_operations`는 #30 뒤의 append-only 개발 migration이다. private operation/object,
mutable lease/state, immutable acceptance/event를 분리한다. scoped key digest + canonical request hash와
실제 binding tuple 비교로 retry를 동일 작업에 수렴시킨다. raw key/session/provider locator는 공개 응답이나
audit에 복제하지 않는다. provider object UUID는 작업당 하나이고 locator는 provider 전체에서 unique다.

외부 업로드 전 작업 identity와 claim/fence를 commit한다. 실제 Drive 호출은 #84가 DB transaction 밖에서
수행한 뒤 최초 성공 시각을 기록한다. finalize는 최신 actor/session/capability와 photo CAS를 재검증하고,
verified photo/current/history/acceptance/`photo.upload_accepted` audit를 한 transaction으로 확정한다.
helper의 metadata 주장은 실제 bytes/provider 검증을 대체하지 않는다.

DB 응답 유실은 실패 확정이 아니다. worker reconciliation은 기존 사용자의 session 폐기와 무관하게
accepted 연결을 조회하며, 과거 current 사진·submission에서도 사용된 파일을 고아로 판정하지 않는다.
unknown provider 결과는 reconciliation_pending으로 보존한다. never-accepted임을 확인하고 비즈니스 finalize를
차단하는 compensation_pending fence를 획득한 candidate만 후속 adapter의 보상 대상이다.
accepted 파일의 7일 삭제 worker/Cron과 HTTP 열람은 #85/#84 후속이며 이번에 구현하지 않는다.

서비스 RPC만 private 원장을 쓴다. global domain lock → profile NO KEY UPDATE → live Auth session SHARE →
attempt → storage state/object 순서와 마지막 clock을 사용한다. actor당 30/min 포화 row, provider 호출 가능한 in-flight 8건,
slot당 1건, lease 5분·최대8회 claim은 구현 자원 상한이고 제품 capability TTL은 그대로다.
lease claim digest와 fence를 모두 검사하며 다른 worker가 유효 claim을 공유하거나 만료 claim으로 확정하지 못한다.
세부 state/권한/후속 범위는 [사진 저장 운영안](./PHOTO_STORAGE.md)을 따른다.

### #30 사진·제출 기반 모델 — source/dev 완료, 현재 production source 반영

[PR #81](https://github.com/wrongstory/room-management-system-backend/pull/81)은 독립 QA P0/P1=0,
required CI와 Codex 위임 평가96/100 승인을 거쳐 `dev@a4f8cb5b3c551b6df641491f5ac02c209d71f26d`에
병합됐다. 당시 개발 통합은 30 migrations / 63 paths / 68 operations였으며, 기존 production
19 migrations / 39 paths / 43 operations는 변경하지 않았다. 최신 통합 상태는 문서 상단의 현재 정본과 API 상태표를 따른다.

사진 객체의 업로드, 제출본 작성, 검수와 물리 현장 완료는 분리한다.
target 생성 당시 고정한 사진 슬롯을 attempt별 사진 version이 참조하고,
현재 사진 pointer와 불변 제출본의 사진 binding은 서로 다른 관계로 관리한다.
인계 전 사진이 새 maid의 attempt로 승계되거나 재촬영으로 과거 제출 증빙이 바뀌면 안 된다.

이번 #30은 모델과 내부 완전성 검증 기반이며 새 HTTP API나 Drive worker를 제공하지 않는다.
서버 내부 metadata 검증은 파일의 magic bytes·EXIF·Drive 업로드 성공 검증을 대체하지 않는다.
빈/불명확한 legacy template은 보존하면서 새 제출은 fail-closed하고, 현재 계약을 과거 작업에
자동 적용하지 않는다. 기존 사진 없는 물리적 현장 완료 계약은 유지한다.
상세 범위와 검증 상태는 [사진·제출 기반 모델](./PHOTO_SUBMISSION_BASE.md)을 따른다.

| 작업 | 서버 보장 |
|---|---|
| 계정 명령 | `(actor_profile_id, command_type, idempotency_key)` receipt + canonical request hash. 같은 scope·같은 payload는 동일 결과를 재생하고, 같은 scope·다른 payload는 거부하며, 서로 다른 actor/command의 동일 raw key는 충돌하지 않음. 동시 계정 생성에서 DB winner 외 Auth 사용자는 보상 삭제 |
| 객실·예약 명령 | actor 최신 상태·admin 역할 + 객실 `state_version`/예약 `version` CAS + actor/명령별 idempotency key + 짧은 전역 advisory lock으로 lock 순서 고정 |
| 예약 저장 | 기존 숙박은 KST 기준 최소 1박, 2026-12-10 대실 후보 `day_use`는 같은 KST 날짜에서 퇴실>입실. 기존 분 단위 정밀도와 `[check_in_at, check_out_at)` `tstzrange` GiST exclusion을 유지하며 고정/최소 이용시간을 추가하지 않음. [대실 계약](./DAY_USE_RESERVATIONS_20261210.md) |
| 입·퇴실 전이 | 고유 event key + 예약 lock으로 예정/수동 전이 중복 차단. 한 batch에서는 퇴실을 먼저 닫아 같은 instant의 다음 입실을 지연시키지 않고, worker 중단 중 완전히 지난 미입실 예약도 가짜 check-in 없이 checkout으로 catch-up |
| 주간 가능일 | 다음 주만 요일 무관 직접 제출. 이번 주 직접 제출은 AVAILABILITY_APPROVAL_REQUIRED(409). 메이드/주차 current version CAS + canonical request hash |
| 승인형 가능일 변경 | KST 이번 주 pending 1건 + 관리자 결정 row lock + 승인 때만 새 immutable version. 최초 sourceVersion=0/null source 허용. 요청·승인 시 지난 날짜 불변, 승인 시 활성 메이드·배정 충돌 재검증. 반려는 현재 값 유지 |
| 청소 요청 | 예약·객실·checkout obligation·target을 양방향 복합키로 고정하고 동일 obligation을 한 번만 materialize. 연박/추가 수동 요청은 점유·명시된 접근 구간을 검증하되 열린 checkout 계획을 임의 1분 구간으로 만들지 않으며, 안정적인 target ID 및 CAS soft cancel을 사용 |
| 입실 준비 증명 | preparation obligation의 current attempt와 approved submission을 같은 수행으로 묶고, target 접근 가능 시각 이후 `attempt 시작 → 현장 완료 → 종료 → 제출 → 승인` 순서가 직전 점유 종료 이후부터 해당 체크인 이전까지 같은 객실에서 완결된 경우만 `approved` 허용. submission 소비 원장은 append-only·전역 unique라 다른 예약에 재사용할 수 없음 |
| PIN lease | 객실·예약·target·현재 assignment·현재 attempt·담당 메이드·최신 verified PIN version을 한 계약으로 묶음. 수동 checkout은 stale lease를 폐기하고 현재 verified version으로 현재 미공개 lease 한 건만 새 revision으로 재발급 |
| 담당 변경 | 대상 `assignment_version` CAS + 현재 담당 partial unique |
| 미통보 draft 배정 | target row lock + immutable assignment revision + 현재 `(maid, service_date, sequence)` partial unique. 저장 시 target 날짜·접근 가능·마감 시각 snapshot 고정 |
| 배정 알림 확정 | 서비스 날짜 global lock + target/assignment row lock + maid/week availability advisory lock + impact fingerprint + assignment/availability version CAS. 선택 부분집합 전체를 한 transaction으로 notification/outbox/audit와 함께 확정 |
| 청소 시작 | 메이드별 `in_progress` partial unique + 공통 객실 lock 아래 동일 객실의 현재 `in_progress`·미해결 #133 사건 재검증. 예상시간은 실행 권한이 아님 |
| 제출 | `client_submission_id` unique + 회차별 현재 제출 unique |
| 검수 | 제출별 decision unique, 현재 `submitted` 버전만 조건부 전이 |
| 수익 | 현재 #31 submission/원청소 entitlement unique. #94 후속은 원청소/타 메이드 compensation typed FK + exactly-one source CHECK를 append-only로 추가 |
| 지급 | 현재 `(maid_profile_id, week_start)` unique + earning의 `earned_on` 주차 일치 + `payroll_items.earning_id` exclusive claim + `OPEN → PAYING` snapshot 불변 + version CAS. #94 후속은 signed adjustment/carry-forward, `CHECK/PAID`, `NO_TRANSFER_CONFIRMED` reopen과 외부 전액 지급 증거를 추가 |
| 알림 | `(recipient,dedupeKey)`는 logical event exactly-once, `groupId`는 `(recipient,groupFamily,scope)`별 첫 event 시각에서 고정된 10분 window로 분리. typed source/recipient/deep-link provenance와 exact terminal resolver를 DB가 검증 |

복수 테이블을 바꾸는 예약 저장·변경·취소·체크아웃, 배정 알림 확정과 #31 검수는 SQL RPC의 짧은 transaction으로 원장, projection, 감사 이벤트를 함께 커밋합니다. 지급 API는 같은 원칙의 후속 구현입니다. 외부 Drive·push 호출은 transaction 밖에서 outbox worker가 처리합니다.

#348의 [수동 요청 취소 계약](./MANUAL_CLEANING_CANCEL.md)은 #326 B안과 PIN 조회 제한 제거 결정을 적용한다. 관리자 `cancel_manual_cleaning_request_with_session`은 최신 actor/live session을 잠가 검사하고 기존 reservation-command lock, target CAS, current assignment lock 아래 미착수 연박/추가 요청을 취소한다. PIN 이력은 판정 입력이 아니며 공개 응답/receipt 형태는 유지한다. 감사 `cancelledAssignmentId`는 취소 직전 current assignment만 고정하고 typed dispatcher는 그 종료 row의 사유·시각·actor·target CAS 증거를 결합해 inbox/outbox를 만든다. top-level XID/xmin 동등 비교나 미배정/draft의 역사 담당 fallback에 의존하지 않는다. 기존 종료 trigger의 entitlement/미완료 reveal 회수와 이미 finalized된 이력 보존을 유지하며 자동 checkout, #27 일반 해제, #264 예외는 변경하지 않는다.

#25의 미통보 draft 배정은 기존 `cleaning_targets`와 `cleaning_assignments`를 재사용합니다. active business admin만 service-role RPC를 호출하며 DB가 actor를 다시 검사합니다. target의 `assignment_version`을 CAS로 잠근 뒤 기존 current draft를 `DRAFT_REVISED`로 닫고 새 immutable revision을 추가합니다. 이 단계는 `draft_assigned`까지만 전이하며 notification, outbox, cleaning attempt는 생성하지 않습니다.

### #4 통보된 배정 조회 경계 — 2026-09-08 승인

메이드 조회는 active profile/self ownership/notified revision을 모두 요구합니다. current 목록과
history 모두 미통보 draft를 제외하며, 본인에게 실제 통보됐던 종료·superseded revision은
history에 남깁니다. 다른 maid와 한 번도 본인에게 통보되지 않은 revision은 숨깁니다.
RLS 외에도 Edge query에서 self/notified를 다시 제한하며 파생 target·schedule·attempt 조회가
새 계획을 노출하는지 함께 검증합니다. 읽기 권한은 activation/start/PIN 권한이 아닙니다.

통보 시점의 객실 ID/번호는 assignment에 immutable snapshot으로 저장합니다. 메이드 history는
현재 target의 이동된 객실이나 최신 assignment version을 service-role hydration으로 읽지 않습니다.
근거 없는 legacy 통보 행의 객실 snapshot은 null이며 현재 객실로 추측해서 채우지 않습니다.
메이드 `targetAssignmentVersion`은 해당 통보 revision의 version이고 관리자는 현재 CAS를 봅니다.
Issue #213부터 Edge와 Fastify의 목록·이력 조회는 같은 카드 projection을 제공합니다. 카드의 청소
유형·객실 유형·엘리베이터 구역·요금·예상시간은 `cleaning_targets`에 저장된 immutable snapshot을
사용합니다. 이월은 target의 `carryover_count`를 상한으로 삼되 해당 assignment revision 이전의
`ROLLED_OVER_*` schedule evidence만 집계하며, 예약 일정 변경이나 근거 없는 날짜 차이는 0/null입니다.
attempt/submission은 그 assignment에 연결된 최신 회차·제출만 표시합니다. 메이드의 과거 카드는
통보 당시 객실 ID/번호를 유지하며 현재 target 상태나 이후 assignment version으로 덮지 않습니다.

### #326 대상 조회 metadata — 94번째 구현 후보

기존 카드/impact/Preview/새 commit 결과에 실제 target source, canonical room-type snapshot,
고정 요금·원/유효일·근거 있는 이월·취소 advisory를 additive하게 제공한다. 저장 snapshot 객체의
누락/빈/비문자 선택 key는 raw normalizer로 unknown null에 정규화하여 SQL/카드가 일치하고,
malformed 새 metadata pack은 별도 strict parser로 안전한 500을 반환한다. 요금 0은 유지하며
현재 객실/카탈로그 fallback을 사용하지 않는다. 기존 Preview의
`unknown` routing classifier는 canonical snapshot null과 별개다. 카드의 유효일과 메이드 CAS는
해당 assignment revision에 고정한다.

current 관리자/target 취소 표시는 #348 source·허용 phase·현재 assignment의 모든 비-superseded
attempt 미착수 predicate를 반영한다. PIN·기한·stale schedule은 별도 제한이 아니다. 관리자 history와
메이드는 false 표시 사유를 받고 실제 command는 actor/session/CAS/transition을 다시 검사한다.
private helper 세 개의 직접 EXECUTE는 public/anon/authenticated/service_role 모두 회수한다.
94번째 migration은 기존 private RPC의 output construction만 확장하고 table/RLS/source 원장·
과거 receipt·fingerprint 산식을 바꾸거나 backfill하지 않는다. 표시 metadata는 fingerprint 입력에서
제외하며 legacy 완료 receipt는 현재 DB 재수화 없이 unknown null·capability unavailable로 인계한다.
다만 legacy elevator snapshot 누락 시 current-room A/B fallback 제거는 기존 routing 입력을
`unknown`으로 바꾸므로 모든 과거 Preview fingerprint가 byte-identical하다고 보장하지 않는다.
그 경우 재Preview해야 한다. core raw normalizer/fresh strict parser 및 SQL Preview classifier
보완으로 QA 1차 P2는 정적 resolved다. local full 20 upgrades·72 SQL files/4,068 tests는 PASS이며
exact-head 최종 QA·CI·dev 통합은 별도 gate다.
표시 metadata는 기존 카드/text·`room_types.name TEXT`·OpenAPI에 없는 임의 100자 상한을
추가하지 않는다. 이 QA 2차 P2는 공통 표시 상한 제거·1,001자 이름/실제 receipt 보존 회귀 뒤
정적 resolved이며 QA 1·2차의 P0/P1/미해결 코드 P2는 0인 실제 구현 후보다. 기존 optimizer
routing 문자열 상한과 fresh pack reject는 유지한다. source/dev 완료는 문서·승인 source의 dev 정본
포함과 연결 Issue/PR의 exact-head CI/최종 QA 승인·실제 통합 근거 확인 조건이며 현재 병합 선언이 아니다.
구현·최종 검증/CI/독립 QA·프런트 소비·운영 승격은 별도 상태이며 상세 계약은
[배정 대상 조회 metadata](./ASSIGNMENT_TARGET_READ_METADATA.md)를 따른다.

PR #74는 기존 25개 migration을 그대로 두고 `20260908101844_maid_assignment_visibility.sql`만
추가해 dev에 병합됐습니다. 그 PR에는 #7A/B/C의 실행/lease/limited session을 포함하지 않았습니다.
field_completed는 물리적 완료 선언, 필수사진은 submission gate라는 최신 제품 가이드를 따릅니다.

#73의 46번째 append-only migration은 `cleaning_targets_reservation_room_fk`를 다른 planned graph
복합 FK와 같은 `DEFERRABLE INITIALLY DEFERRED` 검사 시점으로 맞춥니다. `change_reservation`은
reservation → obligation → 동일 planned target을 기존 reservation-command lock 안에서 갱신하고,
commit 시 FK와 `CHECKOUT_PLANNED_CONTRACT_NOT_ATOMIC` trigger가 최종 graph를 다시 검증합니다.
제약 비활성화나 새 target 생성은 없습니다. unassigned/미통보 draft만 이동 가능하고 draft는 stale,
notified와 checked-in은 stable domain error로 거부됩니다. 과거 notified room snapshot은 불변입니다.

### #7A 온라인 실행 경계

시작/물리 완료와 실행 version은 [Attempt Execution Core](./ATTEMPT_EXECUTION_CORE.md)를 따릅니다.
기존 #28 활성화는 scheduled 회차를 만들고 #7A의 exact own active maid 명령이 실행합니다.
일반 active/session guard를 완화하지 않으며, physical completion과 사진/submission/검수/ready는
별도 축으로 유지합니다. 시간창·source·실제 점유는 시작 시 다시 검증하되 정상 시작 후 자정·마감·
scheduled checkout만으로 물리 완료를 막지 않습니다. #7B 전 일반 계정 변경이 진행 업무를 고립시키지
않도록 DB에서 거부하며 #7A 자체에는 limited capability/Auth 방법을 포함하지 않았습니다.

### #7B 인계·제한 권한 경계 — source/dev 완료

[Attempt Lifecycle](./ATTEMPT_LIFECYCLE.md)은 일반 active-only 인증/RLS와 별도로 기존 Auth
session을 검증하는 limited 경로를 정의합니다. private grant와 revocation 원장은 불변이며
2시간 실행/최대24시간 증빙 권한을 attempt·assignment revision·action에 묶습니다. 별도 로그인
token을 발급하지 않고 만료·완료·인계·회수 뒤 권한을 복원하거나 다른 key로 TTL을 연장하지 않습니다.
admin 전용 명령이 account lifecycle CAS, 실행 전이, 알림/outbox, 감사, receipt를 함께 commit합니다.
일반 인계는 계정 비활성화와 구분하고 명시한 경우에만 이전 담당 계정을 제한 상태로 변경합니다.

미착수 만료 scheduled는 관리자 명령으로 superseded 보존 후 다음날 재배정·재통보할 수 있습니다.
진행 회차의 인계는 새 일정과 실제 source/점유/예약·접근창을 다시 검증합니다. reclean은 다른
maid에게 이관하지 않습니다. #7C offline, 사진/PIN/제출 구현이나 production 활성화는 포함하지 않습니다.

source/dev 승인·서브에이전트 독립 리뷰는 [오케스트레이션 기준](./DEVELOPMENT_ORCHESTRATION.md)을
따릅니다. 점수 90점 이상도 운영 승격 권한을 뜻하지 않습니다.

### #7C 오프라인 완료 경계 — source/dev 완료, 현재 production source 반영

[Offline 계약](./ATTEMPT_OFFLINE.md)에 따라 온라인 시작과 work lease 발급을 원자적으로
처리하고, 오프라인에서는 완료 1종만 기록합니다. 기존 온라인 start DTO를 바꾸지 않는 별도
start-with-lease 경로를 사용합니다. PIN lease나 별도 bearer credential을 재사용하지 않습니다.

서버가 발급한 lease와 본인 Auth/session을 확인한 뒤 현재 유효한 완료는 실행하고, 알려진
만료/회수/재배정 완료는 제한된 metadata로 격리합니다. unknown/다른 사람의 lease는 해당
원장을 만들지 않습니다. lease별 canonical completion 한 건으로 UUID 변경 공격의 row 증가를
제한하고, 모든 잠금 뒤 시각으로 2시간 및 서버발급 후90일 한도를 검사합니다.

90일 metadata/replay 이후에는 재실행하지 않습니다. 영구 command receipt나 audit로 client
UUID/시각/offset/hash/응답을 복제하는 예외는 없습니다. 관리자 correction은 현재 유효한
진행 회차의 물리완료만 별도 불변 결정/provenance로 기록하고 과거 회차를 복구하지 않습니다.
PR #79로 `dev@e2648de4e40a84e60d19cbb1e4d01974a2f3d369`에 통합됐다. 이 source 완료는
production 자동 purge/HTTP 활성화나 hosted/client offline E2E, ready/검수/수익을 만드는 작업이 아닙니다.

#26의 알림 확정은 `GET /v1/assignments/commit-impact`에서 반환한 비민감 fingerprint와 선택 항목의 assignment/availability version을 `POST /v1/assignments/commit`에서 재검증합니다. 서비스 날짜는 KST 오늘/내일로 제한하고 source별 예약·점유·재청소 계약과 active maid/current availability를 다시 검사합니다. 성공한 선택 항목은 한 transaction에서 `notified`로 전이하고 typed `notifications`, private `notification_delivery_outbox`, `assignment.notified` 감사 원장을 함께 추가합니다. 일부 항목 실패 시 선택 부분집합 전체가 롤백되며 cleaning attempt와 외부 네트워크 호출은 생성하지 않습니다.

#446 최신 사용자 정책은 관리자 내일 배정에도 과거 미완료 업무를 포함합니다. 요청 계획일의
근무 희망을 검사하며 원 업무 날짜/이력은 유지합니다. [후보 계약](./ASSIGNMENT_PLANNING_TABS_446.md)은
아래 #308의 내일 exact-date 제한을 대체합니다. 실제 DB 적용 전 후보입니다.

#657은 KST 자정에 미배정과 미통보 초안의 계획일을 하루씩 이월합니다. 통보된 일반 청소와
재청소는 담당·현재 배정·회차를 유지합니다. 원 날짜/접근 창은 유지하고 append-only `assignment.rolled_over`의
`rolloverToDate`와 target version으로 현재 계획일을 읽습니다. 기존 scheduler의 예약 공통
잠금 아래 activation 전에 실행하며, 별도 회전 cursor와 일별 전이 100건 상한으로 catch-up합니다.
실제 시작/완료된 회차와 당일 사전 배정은 보존합니다. [상세 계약·검증 경계](./ASSIGNMENT_MIDNIGHT_ROLLOVER_446.md)를 따릅니다.

#308 4B2의 당시 dev 통합 계약(PR #340)은 오늘 current 목록과 계획일 오늘의 commit 집합에 원 날짜가 과거인
미완료 업무를 포함합니다. 내일·과거/이력 조회는 기존 exact-date 범위이며 원 날짜/담당/순번은
갱신하지 않습니다. Fastify/Edge 목록은 access-token RLS 본인 통보 범위를 먼저 제한하고,
오늘 exact row와 과거 unfinished inner-target row를 합칩니다. 과거 이력에는 현재 target join을
요구하지 않습니다. 목록 총1,000건·관련 ID100건 batch별1,000건의 exact count/반환 수를 대조해
잘린 이력으로 최신 attempt/제출을 추측하지 않습니다. 상한 초과는 기존 안전한500 오류입니다.
DB impact도1,001 sentinel로 전체 후보 상한1,000을 확인한 뒤에만 fingerprint를 만듭니다.
확정 잠금 집합은 preflight와 동일한 원 날짜 포함 함수를 사용하고 선택 항목 최대121은 그대로입니다.
배정 응답/impact 항목 날짜는 원 날짜, 최상위 요청과 불변 통보 감사 날짜는 계획일입니다.
오늘 가능일 보호는 그 감사의 assignment/target/maid/revision/계획일을 정확히 대조하며 기존
원 날짜 보호도 보존합니다. 감사 조회에는 notified assignment entity 전용 partial index를 사용합니다.
기존 source preflight는 원 일정 검증이며 실제 현재 점유·선행 업무의 최종 activation/start guard를
대체하지 않습니다. dev/#320 진단 통합과 exact-head CI는 PR #340으로 완료했습니다. #320 실제 사례/UAT와 운영 승격은 별도 gate입니다.

## 시작 전 배정 변경 — #27

네 개의 service-only RPC(change/unassign/cancellation request/decision)가 같은 private command helper를 사용합니다. Edge는 Auth user → active profile → active session → 비밀번호 변경 완료 → exact admin/maid를 확인하고, DB는 actor·ownership·current assignment·target version·transition을 다시 검증합니다.

잠금 순서는 scoped command receipt → 기존 reservation-command advisory lock → target → current assignment → 요청 row이며, 담당 변경은 그 뒤 maid/week availability lock을 사용합니다. attempt INSERT 경계도 같은 reservation/target/assignment 순서를 사용하고 stale assignment revision을 차단합니다. non-superseded attempt가 하나라도 있으면 네 명령 모두 실패합니다. activation 기능 자체는 추가하지 않습니다.

`assignment_change_requests`는 source identity 불변, assignment별 pending partial unique, terminal 수정/DELETE 금지입니다. authenticated에는 SELECT만 주며 RLS는 active admin 전체/maid 자기 요청만 허용합니다. developer는 business 요청을 읽지 못합니다. source assignment 종료 trigger가 pending을 superseded로 바꾸므로 예약 취소/조기 checkout 같은 기존 command도 ghost pending을 남기지 않습니다.

#584 후속 migration은 provider 기본 권한에서 남을 수 있는 `service_role`의 DELETE/TRUNCATE를 명시 회수합니다. 행 트리거가 차단하지 못하는 TRUNCATE도 권한 단계에서 거부하며 SELECT/INSERT/UPDATE와 기존 요청·결정 RPC는 유지합니다. 실제 역할 거부·이력 보존 회귀 SQL은 최종 승인된 전체 DB 검증에서 실행합니다. 소스 검증만으로 운영 적용 완료를 뜻하지 않습니다.

#586은 사용자 선택에 따라 요청표의 REFERENCES/TRIGGER/MAINTAIN과 기존 이력표5·가능일 view·민원 event sequence의 잔여 권한을 포함해 정확33권한만 추가 회수합니다. 업무권한14·RPC·일반 사용자/RLS·소유자/default ACL은 유지하고 이름/종류/identity와 effective 권한을 적용 거래 안에서 검사합니다. [권한 표·검증 경계](FINITE_SERVICE_ROLE_AUTHORITY_586.md)를 따르며 실제 DB 적용 승인은 별도입니다.

변경은 과거 snapshot을 수정하지 않고 current 종료와 새 revision을 기록합니다. draft에는 알림이 없고 notified에는 기존 actionable notice resolve 및 새 notification/outbox가 receipt/audit와 함께 commit됩니다. 승인 결정은 request를 terminal로 만든 뒤 담당을 해제하며 반려는 담당을 유지합니다. source가 바뀐 요청은 새 assignment를 해제할 수 없습니다.

일정 변경은 생성 command의 정확한 `manual_room_request + additional` 또는 `stayover_request + stayover` 조합에서 같은 날짜의 기존 창 축소만 구현합니다. stayover는 actual check-in 이후 active reservation의 같은 객실·점유 구간을 다시 검증합니다. source-kind 불일치와 checkout 원장 시간 변경은 거부합니다. 미래 planned checkout 재배정도 target identity를 그대로 쓰며 실제 checkout/PIN/attempt를 활성화하지 않습니다.

요청 목록은 최대 31일/100건, `(requested_at,id)` cursor와 maid/page indexes로 제한합니다. reason detail은 길이/형식 제한된 business 데이터이며 관리자/본인에게만 반환하고 감사/알림에서 제외합니다. 4개 audit event는 developer safe projection/OpenAPI/Python 생성 모델에 동기화합니다. 운영/recovery/Pages 및 #7/#69/#10 실행 기능에는 변경이 없습니다.

## 수행 회차 활성화와 이월 — #28

#305/#308의 dev 통합 계약(PR #340)은 이 절의 시간 만료·자동 이월 경로를 폐기한다. 오늘과 과거 날짜의
통보 업무를 현재 안전 조건으로 활성화하되 원 업무/담당/snapshot은 유지한다.
한 invocation의 대상은 최대 100건이며 private 회전 cursor가 장기 blocked 선두에 의한
후속 업무 기아를 막는다. cursor는 변경 가능한 기술 projection이며 업무 원장이 아니다.
아래 이월 설명은 과거 구현 기록이다. [지연 업무 계약](./CLEANING_OVERDUE.md)에 현재 검증/후속 범위를 기록한다.

기존 `reservation-scheduler`는 예약 전이와 같은 실제 실행 시각을 사용해 service-only
`process_due_assignment_lifecycle`을 이어서 호출합니다. command receipt는 예약 전이와 별도
`assignment.process_due_lifecycle` scope를 사용하며, target별 core는 #27과 같은
reservation-command advisory lock → target → current assignment 순서로 재검증합니다. public admin/maid
activation route는 추가하지 않았고 메이드의 실제 `in_progress` 시작은 #7 소유입니다.

오늘 KST의 notified current assignment만 접근 가능 시각과 source별 실행 조건을 통과하면
`scheduled` attempt를 정확히 한 건 만듭니다. attempt는 current assignment/maid/revision과 target의
template/room snapshot을 고정합니다. 미래 날짜와 실제 checkout 전 planned target은 attempt 0이며,
checkout obligation이 materialized/current가 되고 reservation actual checkout까지 확인된 뒤에만 같은
target으로 활성화합니다. 같은 객실의 이전 active workflow가 있으면 assignment를 유지한 채
`PREVIOUS_ROOM_WORKFLOW_ACTIVE`로 보류합니다.

실행 창이 끝난 unassigned 또는 notified attempt-0 target은 ID와 original service date를 유지하고
effective service date를 하루 이동하며 carryover/version/schedule revision을 한 번만 증가시킵니다.
notified assignment는 이력으로 종료하고 actionable 알림을 resolve한 뒤 informational notification과
outbox만 append합니다. active attempt가 있는 업무는 이월하지 않습니다. activation/rollover 감사에는
승인된 ID·revision·날짜·count만 노출하며 request hash와 raw state는 developer projection에서 제외합니다.

이월 write 전 다음 schedule을 계산하고 source-domain을 검증합니다. 연박은 exact
`stayover_request + stayover`이며 같은 객실의 active/actual check-in/미퇴실 예약에
다음 접근·마감 창이 포함되고 접근 KST 날짜가 다음 service date와 같아야 합니다.
추가 청소는 activation과 동일한 active reservation overlap 검사를 다음 창에 적용합니다.
실패하면 stable blocked reason만 반환하고 assignment/notification/outbox/target/version/revision/audit는
변경하지 않습니다. 자동 취소·종류 변환도 없습니다. reservation-command lock 아래 검증하므로 예약 전이와 직렬화됩니다.

## 미래 checkout 계획과 실행 경계 — #1/#4/#26/#28

`checkout_cleaning_obligations.planned_cleaning_target_id`는 예약 생성 시점의 배정 identity이고,
`current_cleaning_target_id`는 실제 checkout 이후 운영 pointer입니다. private 의무도 계획 target으로
오늘/내일 배정·통보할 수 있지만 점유/입실 준비 projection은 바꾸지 않습니다. 예정/수동 checkout은
같은 target을 materialized/current로 승격하고, 수동 조기 퇴실의 일정 변경은 새 schedule/assignment
revision 및 변경 notification/outbox로 보존합니다. #28은 materialization·actual checkout·접근 시각을
다시 확인한 뒤에만 이 current revision을 scheduled attempt로 활성화합니다.

예약 변경·취소와 draft/commit은 동일 reservation-command transaction lock을 먼저 취득합니다.
미통보 draft는 일정 변경 후 stale이며 재저장이 필요합니다. notified checkout의 같은 객실 퇴실 연장은
미착수·PIN 미발급·offline lease 미발급일 때만 기존 assignment를 종료하고 schedule/assignment immutable
revision, 이전 actionable resolve, 새 typed notification/outbox를 한 transaction에서 추가합니다. 그 밖의
started/PIN/offline 경계와 notified 객실 변경은 `CLEANING_WORKFLOW_REPLAN_REQUIRED`로 원자 실패합니다. 취소 시
current assignment 종료와 informational push 회수 통보를 함께 기록합니다. checkout attempt/PIN
테이블의 실행 guard는 실제 checkout/current pointer/access 시각을 재검증합니다.

append-only `20260904144209_planned_checkout_targets.sql`은 기존 target identity를 재사용하며
private 기존 의무만 계획 target으로 backfill합니다. 새 target에는 해당 객실 타입의 published
checkout template이 필수이며 누락 시 migration/예약 저장을 fail-closed합니다. 운영 템플릿을
임의 seed하지 않습니다. 생성 시 fee/template/room snapshot은 이후 예약 일정 수정에도 보존합니다.

## RLS 원칙

### #29 Assignment Preview: snapshot과 순수 계산 분리

`get_assignment_preview_snapshot`은 `STABLE SECURITY DEFINER` 조회 RPC다. exact active business
admin을 DB에서 재검증하고 고정 search_path/EXECUTE 최소 권한 아래 한 statement snapshot의
정책·가능일·target·기존 배정·attempt·원 domain schedule을 반환한다. 이 RPC는 업무 DML,
advisory write lock, audit, command receipt, outbox를 만들지 않는다.

Fastify와 Edge가 공유하는 platform-neutral `assignment-preview-core`는 snapshot만 입력으로 받는 bounded 순수
계산 모듈이다. DB가 source lifecycle 유효성을 판정하고 optimizer가 고정 부하·capacity·fee·route를
계산한다. #231 이후 capacity는 예상시간 구간이 아니라 명시된 target/source 사실만 뜻하며 가상 종료시각을
만들지 않는다. 계획만 반환하며 저장은 기존 #25/#26 CAS 명령으로 분리한다. 두 HTTP adapter는
동일한 세 preview 경로, active admin/session/password gate, camelCase 계약과 error redaction을 유지한다.

`assignment_duration_policy_versions`는 폐기 전 네 타입 minute/version/확정자 이력과 관련 감사·receipt를
그대로 보존한다. 직접 Data API DML과 기존 값 변경·삭제는 계속 금지된다. 과거 GET은 deprecated read-only로
남지만 confirm command는 `ASSIGNMENT_DURATION_POLICY_RETIRED`로 차단한다. Preview는 confirmed 유무와 무관하게
실행하며 정책·template/default/1분 시간을 입력, fingerprint, capacity 또는 예약 충돌 계산에 사용하지 않는다.

상세 입력·출력·계산 한계는 [배정 Preview API 계약](./ASSIGNMENT_PREVIEW.md)을 따른다.

- `public`의 모든 테이블은 RLS를 활성화합니다.
- `anon`에는 테이블 권한을 주지 않습니다.
- 메이드는 본인 담당·수행·제출·수익·지급·알림만 읽습니다.
- developer는 계정 수명주기만 관리하고 업무 권한을 상속하지 않습니다. active admin은 운영 테이블을 관리하지만 객실 PIN 원문은 전용 조회 함수로만 받습니다.
- view는 `security_invoker = true`를 사용합니다.
- 일반 Data API RLS의 profile/role 보조 함수는 `active` 계정만 식별합니다. `deactivation_pending`과 `upload_only`는 일반 역할이 아니라 만료 가능하고 업무 revision에 묶인 서버 전용 제한 capability로만 처리합니다.
- 알림 원본 Data API SELECT/UPDATE는 서비스 역할에도 노출하지 않습니다. 본인 조회와 `read_at` 최초 기록은 live session을 재검증하는 service-role 전용 RPC만 사용하고, `resolved_at`은 관련 SECURITY DEFINER 업무 command만 변경합니다.
- 내부 권한 함수는 `private` 스키마, 고정 `search_path`, 최소 반환값, 명시적 EXECUTE 권한을 사용합니다.
- 사진 파일은 Drive에서 공개 공유하지 않습니다. API가 사용자 역할과 제출 소유권을 검사한 뒤 업로드·열람·삭제를 대행합니다.
- Supabase에는 Drive 파일 ID·해시·크기·삭제예정일만 저장하고, 사진 레코드 쓰기는 서버 역할에만 허용합니다.
- 인증 사용자의 직접 알림 DML은 금지합니다. `read_at`은 좁은 markRead RPC, `resolved_at`과 업무 상태 변경은 검증된 서버 명령/RPC만 사용합니다.
- 상세 역할 매트릭스와 상태 변경 규칙은 [Auth·RLS 계약](./AUTH_RLS_CONTRACT.md)을 따릅니다.

### typed 알림 writer — #109 production source / #308·#343 source/dev 완료

[notification catalog](./NOTIFICATION_CATALOG.md)이 현재 dev 기준 42 category/59 event family의 recipient capability,
source entity, `requiresAction`, push eligibility, resolver, deep-link, group family를 고정합니다.
#109의 원래 writer는 production source에 반영됐지만 #308/#343 추가 family의 운영 승격은 별도입니다.
모든 현행 domain writer는 같은 transaction의 audit event에서 typed notice를 추가하며,
DB helper가 source/actor/recipient/room/target/deep-link 관계를 exact 검증합니다. 초기 검수와
재검수 요청은 active admin 전체의 inbox로 fan-out하고, 수동 checkout은 동일 logical
schedule event를 한 번만 추가합니다.

#128은 `push_eligible`을 `requiresAction`과 분리해 취소·회수·결정 informational event도 전달합니다.
`cleaning.field_completed`는 online/limited/offline correction 모두 active admin에게 typed inbox를 fan-out하고,
actor 자신에게만 push를 생략합니다. 통보 후 예약 인원, 운영 차단, 배정에 영향을 주는 blocking room issue,
PIN sync 상태 변화는 exact current notified assignment에만 audit-event/assignment provenance로 전달합니다.

`dedupeKey`는 recipient별 logical event exactly-once이고 `groupId`는 이와 분리된 비민감
UUID입니다. 그룹은 `(recipient,groupFamily,scopeKind,scopeId)`별 첫 event에서
고정된 `[startedAt,startedAt+10m)`을 쓰며 정확한 경계는 새 그룹입니다. self-action,
inactive, 임시 비밀번호 수신자도 inbox history는 남지만 push enqueue는 fail-closed합니다.
provenance가 없는 `private.notification_outbox`는 legacy history로 격리하고 어떤 worker도
읽지 않습니다. `private.notification_delivery_outbox`만 #111 worker의 유일 입력이며,
#109 자체 범위에서는 pending append와 raw 권한 차단만 정의했습니다.

#308 2차의 dev 통합 계약(PR #340)은 미완료 현장 청소의 최초 지연만 `cleaning.overdue_admin`으로 알립니다.
private immutable target event와 `(event,recipient)` enrollment가 원 일정·담당·회차 snapshot과
원 알림 시각을 보존하고 deferred 제약으로 typed inbox/outbox의 양방향 원자성을 검사합니다.
100건 fair cursor는 global reservation lock 뒤 target/assignment/attempt를 잠그고 admin 상태를
enrollment와 emitter에서 재검증합니다. 수신자 profile에 추가 역순 잠금을 만들지 않으며
동시 상태 변경으로 push intent가 불일치하면 전체 transaction을 fail-closed합니다.
동일 이벤트는 다른 실행 actor·10분 grouping 경계에서도 재생성하지 않습니다. 늦게 활성화된
관리자의 새 inbox는 허용하지만 원 event 시각과 기존 push 24h TTL을 유지합니다.
따라서 24시간 뒤 신규 관리자 push의 즉시 만료 가능성은 별도 #345 OPEN입니다.
#345 source 후보는 신규 outbox에만 수신자 `enrolled_at`을 사용하고 deferred 검사도
같은 시각을 요구합니다. 과거 event/inbox/outbox는 보존하며 적용·SQL 검증은 승인 대기입니다.
[후보 및 검증 상태](./CLEANING_OVERDUE_DELIVERY_CLOCK_345.md)를 확인합니다.
#343 신규 complaint family의 enrollment-clock delivery 보완을 기존 cleaning family 완료로 확대하지 않습니다.
현장 완료·업로드·검수 대기에 새 SLA를 만들지 않으며 original domain row는 변경하지 않습니다.

#308 3차의 dev 통합 계약(PR #340)은 기존 start command의 동일 transaction에 삽입되는
`cleaning.attempt_started` audit에서 관리자 `cleaning.started_admin`을 생성합니다.
원 attempt/담당/assignment revision/시작 시각과 typed 감사 provenance를 검증하고
receipt replay는 새 audit·inbox·outbox를 만들지 않습니다. 완료·제출·검수·배정 변경의
기존 family와 push eligibility는 유지하고, 사진 개별 업로드 등 상태 비전이는 알리지 않습니다.
시작 감사 중복 검사는 attempt-keyed partial audit index를 사용하며 기존 감사 이력을 재작성하지 않습니다.

### #110 encrypted Web Push subscription 계약 — source/dev 완료, 현재 production source 반영·hosted 활성화 대기

Web Push capability URL과 `p256dh`/`auth`, Auth session binding은 API adapter에서 canonical 검증한 뒤 전용
AES-256-GCM key로 암호화하고, endpoint equality와 live session binding은 서로 domain-separated
HMAC digest로 판정합니다. private 저장소는 logical/current pointer, immutable revision,
current secret envelope, append-only lifecycle event, profile minute limiter를 분리합니다.
endpoint는 raw/canonical 양쪽 UTF-8 4096-byte 상한을 확인하고 hostname 소문자화와 기본 `:443`
제거 후 path/query 의미를 유지한 HTTPS canonical form 하나만 envelope·digest·request hash·RPC에 사용합니다.
actor/profile/session/subscription UUID도 parse 후 소문자 canonical form 하나만 AAD·hash·RPC에 사용합니다.
원문 endpoint·host/path·key·cipher/nonce/tag·digest·session은 응답·알림·감사·로그에 넣지 않습니다.
session UUID는 평문 column이나 metadata에 저장하지 않고 current envelope 안에서만 인증 암호화하여,
#111이 exact revision을 claim할 때 실제 `auth.sessions` 생존 여부를 다시 확인할 수 있게 합니다.

active/password-complete admin 또는 maid 본인과 실제 `auth.sessions(id,user_id)`가 일치할 때만
service-role 전용 command RPC가 동작합니다. session당 active 1, profile당 최대 5, endpoint digest
전역 active 1이며 교차 profile endpoint는 소유자 정보 없는 409입니다. 같은 material replay는
동일 logical result, 변경은 기존 ID/version CAS의 immutable revision입니다. retire는 logical 상태와
version을 전이하면서 current secret을 같은 transaction에서 삭제하며 재활성화하지 않습니다.
retired 비민감 metadata는 90일 뒤 최대 100건 bounded purge 대상이지만 #110은 Cron을 활성화하지 않습니다.
#110의 register/rotation/retire membership mutation은 모두 receipt replay 확인 뒤 하나의 transaction-scoped
global advisory lock을 먼저 잡고 subscription row를 잠급니다. 이는 endpoint swap과 rotate/retire 사이의
cross-row lock cycle을 제거하는 대신 구독 membership write를 전역 직렬화하는 의도적 병목입니다.
profile별 10/min 제한과 낮은 빈도의 기기 등록 경로에만 적용하며 inbox 조회와 향후 delivery claim은 이 lock을 사용하지 않습니다.
#111만 exact current revision을 delivery target에 고정할 수 있고 #112만 VAPID/provider HTTP와 outbound
host 정책 및 production secret 주입을 소유합니다.

### #111 notification delivery worker 계약 — source/dev 완료, 현재 production bundle 반영·provider 활성화 대기

typed outbox는 immutable intent로 유지하고 private job/target projection과 append-only
attempt/result/permit/event를 별도로 둡니다. 최초 claim transaction이 active subscription의 exact
logical ID/version/revision을 한 번만 snapshot합니다. active target이 없으면 즉시 terminal이고,
24시간 TTL 이후 또는 이미 resolve된 notification은 inbox를 지우지 않고 push만 suppress합니다.

claim은 `(nextAttemptAt,enqueuedAt,id)` 순서의 `FOR UPDATE SKIP LOCKED`, 최대 10건, 2분 lease,
`leaseVersion + claimDigest + expiry` fence를 사용합니다. 동일 claim replay는 같은 attempt를 반환하고
expired takeover만 새 append-only attempt를 만듭니다. 외부 provider 성공 뒤 settle 전 crash는 재전송될 수
있으므로 exactly-once를 주장하지 않으며 payload의 stable `notificationId`가 client dedupe identity입니다.
claim의 `limit=10`은 반환 target과 target 없이 terminal 처리한 job의 합계 상한입니다. 최초 fanout이 10개를
넘어도 한 run은 target을 최대 10개만 claim하고 나머지는 다음 run에 남깁니다. parent job이
`operator_blocked`이면 lease 만료 여부와 무관하게 모든 non-terminal sibling을 claim에서 제외하며, bounded
service-only resume만 job과 그 sibling target 전체를 함께 다시 엽니다.

worker는 encrypted context를 fenced RPC로 받고 메모리에서만 복호화한 뒤 live Auth session과 exact-current
revision을 permit RPC에서 다시 확인합니다. 이 permit 성공이 send authorization의 선형화점입니다. 직후
동시 retire가 있으면 old endpoint로 최대 한 번 전송될 수 있으나 DB transaction에서 외부 HTTP를 기다리지
않습니다. expired/session-revoked exact current는 same membership-lock protocol로 retire하고 secret만
crypto-shred합니다. envelope는 delivery ledger에 복제하지 않습니다.

retry는 max 8, 30초 지수 backoff(최대 1시간)+deterministic 0~15초 jitter입니다. provider configuration
오류는 endpoint를 retire하지 않고 operator-blocked로 batch를 중단하며 service-only bounded resume만
허용합니다. 45초 core는 provider start 33초, settle 39초, heartbeat 45초 absolute deadline을 지킵니다.
실제 provider adapter/HTTP/VAPID/Cron/invoke secret/production activation은 #112입니다.
developer health는 target dead-letter와 fanout 전 `DELIVERY_CONTRACT_INVALID` job-only dead-letter를 별도로
포화 집계하므로 빈 성공 heartbeat가 unresolved job-only failure를 healthy로 숨길 수 없습니다.

### #112 VAPID Web Push provider source 계약 — source/dev 완료, production 활성화 대기

45번째 append-only migration은 각 immutable subscription revision에 생성 당시 서버의
`vapid_key_version`을 exactly-once로 묶습니다. 과거 unbound revision은 현재 키를 추측하지 않고
`VAPID_KEY_UNBOUND` dead-letter로 push만 종결하며 inbox는 유지합니다. 클라이언트는 key version을 보내거나
선택하지 않고, authenticated active/password-complete admin·maid가
`GET /v1/push-subscriptions/config`의 `{keyVersion,publicKey,bindingProof,proofExpiresAt}`만 no-store로 조회합니다.
10분 proof는 actor/profile/live session과 public-key identity를 HMAC으로 결합하며 registration/rotation adapter는
검증된 proof version만 service-only RPC와 request hash에 전달합니다. current가 바뀌어도 prior public/private
ring에 남은 proof는 동일 재시도에 유효하고, removed/unknown/expired/tampered/cross-session proof와 기존 unbound
overload 권한은 fail-closed입니다.

provider adapter는 RFC 8030/8291/8292의 `aes128gcm`과 ES256 VAPID를 Node/Deno 공용 source에서 구현합니다.
VAPID audience는 endpoint origin, subject는 strict `mailto:` 또는 HTTPS, expiration은 12시간으로 24시간을
넘지 않습니다. outbound는 HTTPS 기본 443의 exact `fcm.googleapis.com`, exact
`updates.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`만 허용하고 credential,
fragment, IP literal, redirect를 전송 전에 거부합니다. provider 응답 body/status text/header는 읽거나
저장하지 않으며, `Retry-After`만 1..3600초로 정규화합니다.

잠금화면 title/body는 항상 `새 업무 알림`/`앱에서 확인해 주세요`이고 provider plaintext에는
`payloadVersion=1`, stable `notificationId`, catalog가 허용한 same-origin typed deep link만 포함합니다.
plaintext 3072 bytes와 encrypted body 4096 bytes 상한을 fail-closed로 적용합니다. provider의
201/202/204는 push service accepted일 뿐 device delivered가 아니며 at-least-once 재전송은 service worker의
stable notification ID dedupe로 수렴합니다.

`notification-delivery` Edge Function은 strict empty POST와 별도 32-byte 이상 invoke secret을 먼저
constant-time 검증한 뒤에만 VAPID/envelope keyring을 읽습니다. 33초 provider-start, 39초 settle, 45초 hard
budget을 기존 worker에 그대로 전달합니다. source migration은 Cron/Vault/`pg_net`을 만들지 않으며 실제
secret 주입·Edge 배포·scheduler 활성화는 release runbook의 production gate입니다.
Public proof ring은 최대 5개이며 delivery의 private pair ring과 exact version set/public identity가 같아야 합니다.
malformed curve·pair mismatch·ring drift는 fetch 0이고 stable degraded heartbeat를 새로 기록합니다. 또한 developer
status는 조회 시점의 같은 current VAPID config parser·crypto validation 결과를 `providerConfigurationValid` boolean으로만
결합하므로, 최근 성공 heartbeat가 있어도 현재 설정이 유효하지 않으면 health는 `degraded`입니다.

### #133 자동 checkout 후 퇴실 미진행 사건 — source/main·production 반영

54번째 append-only migration은 자동 checkout 뒤 손님 잔류를 발견한 현재 notified 메이드의 신고를
`checkout_presence_incidents`에, business admin의 최종 판단을
`checkout_presence_incident_decisions`에 분리해 기록합니다. 사건은 예약·객실·checkout obligation·기존 target·
assignment·attempt snapshot을 고정하고, open 동안 실행·PIN·offline·제출·검수·일반 재배정·실제 다음 체크인을
각 command trigger에서 fail-closed합니다. raw PIN·고객 PII·session/token/request body는 두 원장과 audit/notification에
저장하지 않습니다.

신고 command는 현재 예약·객실·checkout target과 동일한 최신 checkout 종료 원장이 정확히
`scheduled_checkout`인지 확인하므로 수동 checkout이나 다른 예약·과거 주기의 자동 종료 증거로는 열리지 않습니다.
신고와 동결, 기존 capability/lease revoke, immutable audit, 모든 active/password-complete business admin의
행동 알림/outbox는 한 transaction으로 확정합니다. 결정은 `EXTEND_CHECKOUT`, `CONFIRM_DEPARTED`, `FALSE_REPORT`
세 가지뿐이고 기존 checkout target을 재사용하면서 과거 assignment/attempt를 보존한 새 책임 revision을 만듭니다.
연장은 과거 checkout을 지우지 않고 occupancy resumed 이력을 추가합니다. 사건 해결 안내는 정보성이고, 새 책임자는
기존 `assignment.commit_notified` 행동 알림과 assignment terminal resolver를 그대로 사용합니다. 같은 command replay는
두 알림과 outbox를 중복 생성하지 않습니다. global reservation advisory lock → scoped command receipt → domain row lock
순서와 version CAS·서버 계산 impact fingerprint가 replay/상반 결정을 직렬화합니다. 신규 결정의 마감 시각은 모든
domain lock과 상태 재검증 뒤 `clock_timestamp()`로 다시 확인하고, 이미 완료된 receipt replay에는 이 시간 검사를
재적용하지 않습니다. 재배정 구간은 기존 `assert_handover_schedule()`을 재사용해 `availableFrom`의 KST 날짜와
`serviceDate` 일치, 서비스일 다음 날 00:00 KST 상한, 다음 유효 예약 체크인 30분 전 상한을 같은 잠금 안에서
검증합니다. Fastify와 Edge는 incident timestamp 요청·DB projection 모두 초와 UTC offset이 있는 strict RFC 3339로
검증하고 잘못된 달력 날짜나 DB 값을 안전하게 차단합니다. 중단 구간에는 earning·벌점을 생성하지 않습니다.
Fastify/Edge/OpenAPI의 #133 통합 당시 기준은 108 paths / 115 operations였습니다. #156이 여기에
`GET·POST /v1/cleaning-templates` 한 path와 두 operation을 추가했으며, #165의 선택형 duration 계약까지
해당 시점의 정본은 109 paths / 117 operations였고, 현재 전체 production 정본은 OpenAPI 0.5.1 / 129 paths / 139 operations입니다.

### #156 checkout template 운영 게시 경계

#### #323 v9 게시 명세 정합화

2026-10-05 사용자 결정 #382에서 배열 위치 제한을 제거했습니다. v9 요청에는
`cleaning-proof / bomb-proof / issue-proof` 역할이 정확히 한 번씩 존재하며 배열의 6개 순열을 허용합니다.
역할별 `displayOrder=0/1/2`, 필수 여부 `true / false / false`, 최대 사진 수 `20 / 10 / 10`은 유지합니다.
현재 DB는 `청소 사진 / 폭탄방 증빙 / 특이사항 증빙` label을 포함한 정규 객체와 비교하므로,
OpenAPI `CheckoutCleaningTemplateV9Slots`는 canonical 역할 union의 `items`와 역할별 exact-one
`contains`로 표현하며 추가 필드를 금지합니다. 배열 순서 해제는 역할/order 값 자유화가 아닙니다.
`expectedVersion=0`은 최초 게시, 이후에는 current version CAS를 사용합니다.

과거 호환은 별도 schema입니다. v8 A-contract는 현재 RPC에서 새 게시와 완료 receipt 재생이 모두 가능하고,
`maxPhotos` 없는 pre-A 요청은 같은 actor/key/hash의 완료 receipt가 있을 때만 재생됩니다.
fresh pre-A 게시를 허용하거나 기존 v7+ 응답·snapshot을 v9로 재해석하지 않습니다.
legacy 중복 key·필수 슬롯 등 교차 항목 조건과 receipt 존재 여부의 최종 판단은 기존 서버/DB가 유지합니다.
이번 source 후보는 명세·검증과 HTTP 입력 순서만 수정하며 migration·권한·운영 템플릿·프런트 메뉴는 변경하지 않습니다.

3개 슬롯은 일반·폭탄방·특이사항 **사진 모음의 분류**이며 사진을 3장만 올리거나 세 번에 나눠
선택하라는 뜻이 아닙니다. 프런트 `makee-ham/room-management-system`의 scoped `dev@09ed284`는
여러 파일을 한 번에 선택한 뒤 전역 큐에서 사진별 raw body 요청을 순차 전송합니다. 일반 사진은
1~20장이고 폭탄방·특이사항 사진은 별도 선택 증빙입니다. 새 bulk/ZIP endpoint나 업로드 순서 정책을
추가하지 않으며, 이번 대조는 전역 프런트 정책 snapshot 승격이나 운영 UAT 완료가 아닙니다.

과거 #323 checkpoint의 허용 차이(Fastify·명세1개, Edge2개, DB6개)는
[#382](https://github.com/wrongstory/room-management-system-backend/issues/382)의 이력입니다.
새 후보는 Fastify 입력의 복사본을 정렬한 뒤 기존 ordered validator로 검사하고, Edge는 첫 슬롯
조건 대신 v9 3-slot 후보를 정렬 후 역할별로 검사합니다. DB publisher는 이미 같은 정렬을 수행하므로
원본 SQL·manifest를 바꾸지 않습니다. canonical 응답 검사는 그대로여서 비정렬 DB projection은
계속 fail-closed합니다. 기존 frozen snapshot의 exact canonical equality와 저장 이름 자격도 재해석하지 않습니다.
당시 후보에서는 6순열 허용·동일 hash·잘못된 역할/order·누락/중복 회귀를 실제 실행하되, 최종 QA·새 exact-head CI·
최신 dev 재통합·전체 DB gate 완료 전에는 #323/PR #335의 source/dev 완료를 선언하지 않았습니다.
이는 과거 검증 checkpoint이며 현재 완료 상태는 [API 상태 정본](./API_STATUS_MATRIX.md)의 `dev@fdd8d7d` 보호 통합 기록을 따릅니다.

`tests/fixtures/cleaning-template-contract.ts`를 Fastify·Edge·실제 JSON Schema 검사·생성 클라이언트·로컬 DB
검증이 공유합니다. `npm run openapi:template-client:check`는 앱 TypeScript 7을 바꾸지 않고
격리된 `openapi-typescript@7.13.0` / `typescript@5.9.3`로 클라이언트 타입을 생성·검사합니다.
TypeScript의 임시 생성은 `--array-length`로 길이3의 역할 union을 검사합니다. 타입이 표현하지 못하는
중복/누락 역할의 exact-one 조건·숫자 범위·DB 상태는 JSON Schema·DB 검사로 보완합니다.
Python 생성기 호환을 위해 `items`는 named 역할 union schema를 참조하고 길이는 `minItems=maxItems=3`으로
제한합니다. 실제 생성 모델에서 6개 입력 순열의 필드·배열 위치 보존을 검사합니다.
객실 타입별 과거 슬롯 수는 `allOf`의 `if/then` 조건으로 표현하여 기존 이름의 요청 모델을
유지합니다. `tools/backend-console/scripts/check_business_openapi_codegen.py`로 실제 모델 생성을 검사하며,
생성기에서 표현하지 못하는 조건은 위 JSON Schema 검사와 기존 서버 검증을 그대로 적용합니다.
`npm run db:test:template-contract`는 fresh local DB에서 합성 fixture만 사용하고 transaction을 rollback합니다.

2026-10-05 로컬 checkpoint(`dev@bb4fa40` 통합 후보/102 migrations): 원본302개 raw SHA를 보존한
LF 임시 검증본에서 fresh `db:verify`, 실제 6순열 게시·동일/정규 순서 receipt replay·4객실 유형
CAS·16 malformed 거부·v8 호환과 전체 SQL80파일/4,802검사를 PASS했다. exact lint baseline은
호환 경고9개·catalog3개 일치 PASS이며 원본 strict FAIL9/exit1은 유지한다. Node1,477/69,
TypeScript 실제 codegen/Ajv, Python95/Ruff226/mypy25/6순열 codegen/package, Edge477/0도 PASS다.
독립 QA의 이전 operation 설명 P2를 보완하고 Node/Deno 회귀를 추가했다. 새 Deno assertion의
최초 format FAIL1/99는 원 로그에 보존했으며 출력된 줄바꿈만 보완한 1회 재검증은 PASS다.
이번 전체26 upgrade runner도 PASS(exit 0)이며, 원 로그 `qa382-db-full-upgrades.log`의 SHA-256은
`47cb0421a6348e91ccbf86dff82fe2b7edb1d0900633bd6e89e5662877334671`이다. 이는 위 local102 후보의
검증이며 최신 #383(`dev@c2b5618`, 103 migrations) 재통합 결과는 아니다. 최종 staged-tree 독립 QA·
새 exact-head CI·Ready/보호 dev 병합·실제 백업/운영·프런트 UAT는 아직 완료하지 않았다.
local102의 최종 독립 source QA는 신규 P0/P1/P2=0이며 승인 tree `5e0e35235aea7a778a0cc8da0f42365ddd06bb99`를
정상 merge commit `7b0e3fb`로 보존했다. 이후 `dev@c2b5618`의 #383을 정상 merge한103 후보는
Node1,631/70·Edge479/0·Python95·6순열 TS/Ajv 및 Python codegen PASS다. LF 임시 검증본은
원본305 raw SHA/197 SQL·psql LF본/108 원문 대응을 보존하며 migration·manifest는 이 최신 dev와 같다.
이103 후보의 fresh·실제6순열 게시/동일receipt/4타입CAS/16 malformed·원 strict FAIL9와 승인
exact9/catalog3 비교 gate·전체26 upgrades 및SQL81파일/4,979 assertions·fresh cleanup도 실제
exit0 PASS다. full-upgrades 로그 SHA256은 `ec783912a90824904348a3dd0d16fb8beaa5d10e8629fe0c7983a548ace7fce6`,
template 로그는 `70410e6e88729385f1ebb3b2ade83d28763f4a78d590c0eb2dc69c5d9bb0a1cb`,
baseline 로그는 `ca9215c8ae1557a39f59749369f9bd043dc77d5882a896a18e2a1ace173952a8`다.
原305/임시본 drift0은 전체 실행 후에도 재확인했다. 이 checkpoint 뒤 dev에 보호 병합한
#388/PR390/1209756의 정상 재통합·전체경합·최종 staged-tree QA·새 exact-head CI·보호 병합은
별도 후속 gate다. local102/이103 결과를 후속 exact head의 CI나 운영 PASS로 재사용하지 않는다.
후속 2026-10-05 실제 checkpoint: 위 c2b5618 후보를 정상 커밋 `cfc75da`로 보존한 뒤
#388이 보호 병합된 `dev@1209756`를 정상 통합했다. Node1,664/71·Edge479/0·Python95/
Ruff226/mypy25/codegen/package·client6순열, fresh103·template6순열/receipt/CAS/16 malformed·
SQL81파일/4,979·static100→101/103 cleanup·KST145·전체8개 경합/최종 fresh103 cleanup은
실제 PASS/exit0다. 원본305 SHA·LF197/원문108 대응 drift0, strictFAIL9/exit1와 승인
exact9/catalog3 PASS를 재확인했다. 경합 로그 SHA256은
`03da5a83479d39a75e5af960fbbac60c8c440b36b7025a6b3a25d17eb8b07805`,
whole SQL 로그는 `cf06d4e232a2abb17069e179bd1dda8321714136bff011c4cf7379c97d6c347c`다.
이번 후속에서 전체26 upgrade는 로컬 NOT RUN이며 같은 불변 SQL·manifest의 이전 전체26
PASS와 구분한다. 최종 독립 staged-tree QA·새 exact-head CI의 전체upgrade/required 두 항목·
Ready/보호 dev 병합·실제 백업/운영·프런트 UAT는 후속 gate다. 입력 배열6순열을 허용하지만
canonical 역할·수량·중복·객체 order·응답·기존 snapshot·CAS/receipt 및 SQL·manifest는 유지한다.
사람/독립 QA와 운영 배포는 별도 gate입니다.

아래는 #156/#179 당시 경계이며 v9 기본 계약은 위 절을 우선합니다.

예약 command의 `CLEANING_TEMPLATE_NOT_CONFIGURED`는 제거하지 않습니다. active/password-complete business
admin의 live session만 네 room type의 current checkout template을 조회하고, 한 타입씩 expected-version CAS로
새 immutable version을 게시합니다. actor/command/key/request-hash receipt와 room-type advisory lock이 replay와
경쟁을 직렬화하며, 이전 published row는 retired 이력으로 남고 published partial unique가 exactly-one을 보장합니다.
Decision #179 이후 새 version은 기존 max 다음 값과 8 중 큰 값입니다. 기존 publisher가 만든 `maxPhotos` 없는
pre-A v7+의 10/11/13/15개 이력은 계속 검증하고, 모든 slot에 `maxPhotos`가 있는 v8+ A-contract는
9/10/12/14개와 필수 8/9/11/13개, required `tv-on`·`entry-storage`, 마지막 optional
`extra-proof(maxPhotos=10)`, `entry-number` 금지를 우회하지 않습니다. checkout duration은 선택값이며 제공할
때만 1..10,080분으로 제한합니다.
실제 수행시간은 attempt의 `started_at → field_completed_at`, turnaround는 실제 checkout → field completion에서
사후 계산합니다. 배정 preview는 duration-policy 원장과 template duration을 모두 사용하지 않으며 template null을
fallback으로 대체하지 않습니다. stayover/additional 등 기존 비-checkout template duration의 저장 계약은 유지합니다.
raw template table은 Data API role에 열지 않고 service-only RPC가 actor/session/password/role을 다시 검증합니다.
audit에는 slot label/description이나 raw state/hash를 복제하지 않습니다. 설정 게시 자체는 행동 수신자가 없으므로
notification/outbox를 만들지 않으며, production seed와 stayover/additional/reclean 계약은 #156 범위 밖입니다.

`20260916030930_photo_slot_contract_v8.sql`은 이 전환을 append-only로 적용한다. validator가 v7과 v8+를
version과 완전한 `maxPhotos` metadata로 분기하므로 과거 target/attempt/submission/inspection snapshot은 재해석하지 않는다. Fastify·Edge·
OpenAPI도 같은 v8 `maxPhotos` metadata를 검증한다. `20260916090000_extra_proof_photo_collection.sql`은 v8 checkout의
`extra-proof`에만 0~10장 current collection을 열고, client item UUID·collection/item CAS·append/replace/개별 tombstone delete·표시 순서 보존·불변 제출 binding을 적용한다. 일반 slot과 pre-A snapshot은 단일 current pointer를 유지한다. Node/Edge는 collection upload·delete 경로와 slot/submission projection을 같은 계약으로 제공한다. 운영 DB 적용과 template 재게시는 포함하지 않는다.

## API 단계

### 사진 provider context의 revision 축 (#384)

현재 v9 flat evidence는 `cleaning-proof` 최소1/최대20장, 선택 `bomb-proof`/`issue-proof`
각 최대10장이다. 위 v8 extra-proof-only 설명은 과거 계약이며 기존 snapshot은 보존한다.
provider context는 ordinary의 current pointer CAS와 collection의 state/item CAS를 구분한다.
최신 admitted actor/session·assignment·attempt lock·lease fence/status/quota를 유지하고,
worker reconciliation에 business CAS를 새로 추가하지 않는다. 최신 함수의 CAS fragment만
교체하는 append 전략과 후보/실제 검증 구분은 [#384 기록](./PHOTO_COLLECTION_PROVIDER_CONTEXT.md)을 따른다.

현재:

- `GET /health`
- `GET /openapi.json`, `GET /docs` (OpenAPI 3.1·pinned Swagger UI)
- `GET /v1/notifications`는 admin/maid 각자의 inbox를 `(occurredAt DESC,id DESC)`로 최대 100건 조회합니다. 전용 HMAC cursor는 actor·role·stream·sort에 묶이고 128 KiB를 넘는 legacy 응답은 fail-closed합니다. 공개 projection은 비민감 `deepLink`/`groupId`만 더하고 source, event family, recipient, actor, dedupe를 숨깁니다.
- `POST /v1/notifications/{notificationId}/read`는 client timestamp 없이 DB server 시각을 한 번만 기록하며 재시도·동시 요청은 같은 최초 `readAt`을 반환합니다. 타 수신자 ID는 동일한 404입니다.
- `POST /v1/push-subscriptions`는 본인 브라우저 subscription의 최초 등록·exact replay·명시적 CAS rotation만 수행합니다.
- `POST /v1/push-subscriptions/{subscriptionId}/retire`는 본인 current version을 폐기하고 암호문을 즉시 crypto-shred합니다. 두 API 모두 no-store이고 safe logical ID/version/status/server timestamp만 반환합니다.
- `POST /v1/auth/login`
- `GET /v1/auth/me`
- `POST /v1/auth/password`
- `GET·POST /v1/accounts`
- `PATCH /v1/accounts/:profileId/role`
- `PATCH /v1/accounts/:profileId/status`
- `POST /v1/accounts/:profileId/unlock`
- `POST /v1/accounts/:profileId/password-reset`
- `GET /v1/rooms`, `GET /v1/rooms/:roomId` (관리자 전용 운영 projection)
- `GET /v1/developer/overview`, `/runtime-status`, `/database-status`, `/scheduler-status`
- `GET /v1/developer/audit-events`, `GET /v1/developer/activity-events`, `POST /v1/developer/diagnostics` (singleton developer 전용 bounded projection)
- `GET /v1/developer/room-catalog`, 객실 유형 인원 preview/commit, 객실 추가, 객실 비활성화 preview/commit (#236 source candidate)
- `POST /v1/attempts/:attemptId/photo-slots/:slotId/photos/:photoItemId/upload`, `DELETE /v1/attempts/:attemptId/photo-slots/:slotId/photos/:photoItemId` (#180 v8 `extra-proof` source 후보; production 미배포)
- 객실 기준정보 변경, 운영 차단·해제, 촛불 수량 event, 이슈 등록·해결, PIN 동기화 결과 기록
- `GET·POST /v1/reservations`, `GET /v1/reservations/:reservationId`
- `POST /v1/reservations/cleaning-requests`, `POST /v1/reservations/cleaning-requests/:targetId/cancel`
- 예약 일정 변경·취소·수동 체크아웃과 예약 시각 기반 전이 처리
- `GET /v1/availability`, `POST /v1/availability/submissions`
- `GET·POST /v1/availability/change-requests`, 관리자 승인·반려
- `GET /v1/availability/candidates` 활성·가능 메이드 후보 조회

현재 main/production source·bundle 반영:

- #25~#29 배정·통보·activation·preview와 #7A/B/C 수행·offline
- #30/#83~#85/#31 사진·Drive adapter·legacy purge·제출·검수·재청소. Issue #9 Stage 1의 63번째 candidate는 최종 검사/사건 종결 기반 retention v2, historical submission 보존과 provider DELETE permit barrier를 추가하고 OpenAPI source candidate를 `0.4.0`으로 고정하되 운영 Google/Cron 활성화와 분리한다.
- #93/#96/#100~#103 수익·정정·지급 결과
- #108~#112 알림함·typed writer·구독·delivery worker·VAPID/provider HTTP
- #133 자동 checkout 후 퇴실 미진행 신고·조회·관리자 결정
- #156/#165 checkout cleaning template admin 조회·immutable 게시·선택형 duration

현재 source/bundle 배포 뒤 hosted activation pending:

- 예약 success mutation은 안전한 운영 fixture 부재로 SKIPPED이며 planned target/snapshot positive smoke를 아직 완료하지 않았다.
- #112 Web Push와 #137 Google Sheets는 실제 provider target·credential·ACL·Cron/실기기 smoke가 남아 있다.

#112 source는 승인 exact head `eb243c54ebf24cd932d70cb1c6423fa4f319c050`와 같은 tree로 PR #119에 병합됐다. Issue는 Function Secrets → 승인된 `api`/`notification-delivery` Edge bundle → negative/positive hosted smoke → Vault/`pg_cron`/`pg_net` → 5회 연속 heartbeat → 실제 기기 Web Push smoke까지 OPEN이다.

현재 critical path는 안전한 fixture가 승인되면 예약 success·동일 요청 replay·planned target/snapshot smoke를 수행하고, #13 전체 frontend/generated client/browser E2E와 청소관리 API 연결을 진행하는 것이다. #12 backup/recovery, #112 Web Push, #137 Google Sheets의 실제 운영 활성화는 각각 별도 승인 gate다.

Edge `/v1/rooms*`와 `/v1/availability/*`는 DB의 snake_case column을 그대로 노출하지 않고 Fastify와 같은 camelCase projection으로 변환한다. 객실 상세·기준정보·운영 차단·이슈·PIN 동기화 adapter는 `get_room_operational_projection`, `change_room_master_data`, `mutate_room_operation`을 재사용하며 raw table DML을 하지 않는다. 이 명령의 actor는 exact active business admin이고 비밀번호 변경과 active session까지 확인한다. #330 촛불 조회·조정만 `list_room_candles`/`set_room_candle_count`로 분리하여 활성 admin/maid를 허용한다. 생성 entity UUID는 request hash에서 제외해 같은 payload 재시도가 동일 logical event로 수렴하고, PIN 원문·door code·credential·provider secret은 입력 단계에서 거부한다. 가능일 조회는 Bearer token으로 만든 요청별 Supabase client가 기존 RLS를 통과하고, 제출·변경·결정은 service-role RPC가 actor profile의 최신 exact role/status를 다시 검증한다. 프론트는 OpenAPI의 재사용 schema와 안정적인 `operationId`로 타입을 생성하고, error message 문자열 대신 `ErrorCode` union으로 분기한다.

### #330 촛불 전용 capability — source 후보

`list_room_candles`는 최대 50개 UUID keyset page의 `roomId`, `roomNumber`, `count`, `roomStateVersion`만 반환한다. 두 RPC 모두 profile 및 해당 actor의 `auth.sessions` 행을 SHARE lock으로 재검증한다. 변경은 기존 `room.operation.set_candle_count` receipt namespace/hash를 유지하고 receipt → actor/session → room 잠금 순서로 직렬화한다. 감소는 처리자의 `physicallyVerified=true`를 요구하지만 관리자 승인·배정·제출/승인·7일 제한은 없다. room CAS 증가, append-only candle/audit event와 receipt를 한 transaction에 기록한다.

최초 후보의 86번째 migration은 당시 기존 85개와 과거 event를 수정하지 않았다. 현재 dev106 통합에서는 미적용 원본 본문을 보존한 107번째 촛불 migration과 108번째 세션 hard-expiry append를 사용한다. before-insert trigger가 room lock 뒤 `recorded_at`을 기존 최댓값보다 최소 1μs 뒤로 부여하여 기존/신규 writer와 동일 transaction에서도 최신 수량 순서를 보장한다. 기존 room/time 및 actor FK index, RLS, 원장 UPDATE/DELETE 금지는 유지한다. 제출·검수·사진·수익·지급 snapshot과 다른 차단은 변경하지 않는다. 상세 HTTP/rollback 계약은 [#330 연동 문서](./ROOM_CANDLES_330.md)를 따른다.

Edge `/v1/reservations*`도 예약·청소요청 command RPC 9개와 #196 read projection RPC 2개만 재사용하며 raw DML을 허용하지 않는다. actor는 exact active business admin이고 최초 비밀번호 변경과 active session까지 매 요청 확인한다. 목록·mutation projection에는 고객명과 암호문이 없고, 단건 상세에서 고객명을 실제 복호화할 때만 server-generated request ID를 가진 `sensitive.read` activity를 append한다. activity append가 실패하면 상세 응답도 fail-closed한다. Edge Web Crypto AES-256-GCM envelope와 HMAC request fingerprint는 Fastify 계약과 호환하며, scheduler와 관리자 수동 전이의 인증·멱등성 namespace는 분리한다.

비밀번호 변경은 일반 account command와 분리된 private receipt state machine을 사용한다. actor 단위 advisory lock과 미완료 partial unique constraint로 동시에 한 요청만 Auth mutation claim을 얻고, 시작 session의 domain-separated SHA-256 digest로 다른 live session takeover를 차단한다. receipt는 `auth_pending | completed | failed | inconsistent | reset_pending | superseded` 상태, 안전한 command fingerprint, session digest, 무작위 claim digest, 비밀이 아닌 password effect version, bounded lease만 저장하며 비밀번호/파생 verifier/token/raw session ID는 저장하지 않는다. `auth.users.encrypted_password`의 INSERT/실제 변경에만 동작하는 최소 trigger가 hash를 복사하지 않고 `private.auth_password_versions`의 무작위 version을 회전한다. 준비된 self-change 또는 admin-reset이 있으면 그 command의 effect version을 결합하며, 로그인·last-sign-in 같은 비밀번호 외 Auth 갱신은 version을 바꾸지 않는다. Auth 성공 뒤 DB/HTTP 실패 복구는 현재 private version과 caller가 다시 보낸 새 비밀번호를 함께 검증하여 same-effect를 증명하고, DB completion transaction은 profile gate 해제·다른 session 폐기·audit exactly-once·receipt 완료를 함께 처리한다. 후속 변경, 관리자 reset, adapter 밖 GoTrue 비밀번호 변경은 version을 회전시켜 과거 key를 무효화한다. lease 만료 시 version/새 비밀번호가 함께 일치하지 않으면 crash-before-Auth와 payload 변경을 안전하게 구분할 evidence가 없으므로 rollback/실패 추정 대신 inconsistent로 고정한다. 관리자 reset은 global reset lock → target password advisory lock → row lock 순서로 직렬화하고, 외부 Auth 성공 뒤 별도 finalize RPC에서만 inconsistent receipt를 supersede한다. Auth 성공 뒤 HTTP 응답이 유실된 prepared reset은 private version의 일치, 의도한 임시 비밀번호의 Auth 검증, 검증 session 즉시 폐기, version 재확인을 모두 통과할 때만 finalize하며 같은 key 재시도에서 Auth password를 다시 변경하지 않는다. 완료된 reset key replay는 현재 private version이 동일할 때만 no-op이며, version이 바뀐 뒤에는 더 최신 self-change receipt를 건드리지 않고 stale conflict로 끝난다. Auth password 검증은 session/client를 row dimension으로 사용하지 않는 actor당 1행의 durable 10회/분 limiter를 먼저 거치며 포화 뒤 window 만료까지 write를 멈춘다.

developer API의 DB 상태는 적용 시점에 따라 달라지는 원격 migration version이 아니라 안정적인 Git migration name으로 source head를 찾은 뒤 실제 원격 순서를 `ahead | equal | behind | unknown`으로 정규화한다. public base table RLS 누락 수와 allowlist RPC 상태만 제공하며, critical RPC는 exact signature와 `service_role` 전용 EXECUTE 경계를 모두 만족해야 정상이다. scheduler 상태는 Cron SQL·Vault·`pg_net` 응답 본문 대신 정규화된 Cron metadata와 `private.scheduler_invocation_heartbeats` projection을 사용한다. domain 감사와 활동/보안 조회는 각각 최대 31일·100건 cursor pagination이고 raw state·request body·자격증명·PII를 노출하지 않는다. diagnostics는 임의 URL·SQL·RPC 이름을 받지 않으며 durable 10회/분 제한을 적용한다.

## 원격 환경 현황

- Free 조직: `yeosucastletheart@gmail.com's Org`
- 운영: 서울 `room-management-system-prod` (`aodikrxcczbogjpsjwjt`)
- 복구검증: 뭄바이 기존 프로젝트 (`matalcofimnhuzslfhdd`), 사용자 트래픽 금지
- 두 프로젝트 생성 비용은 월 `$0`로 확인

완료된 release/운영 반영과 남은 활성화 작업:

- 완료: production 83 migrations / head `maid_pin_immediate_reveal`, OpenAPI 0.5.1 129/139의 승인 `api` v34, template admin role/CAS/idempotency 및 네 타입 v7 게시
- 대기: 안전한 fixture 기반 reservation/planned-target positive smoke
- Google Cloud Drive API OAuth 앱, 전용 운영 계정, 비공개 루트 폴더와 refresh token
- Web Push VAPID keyring과 실제 기기 subscription/delivery 검증

예약 고객명은 API 서버에서 AES-256-GCM으로 암호화해 `reservations.guest_name_encrypted`에만 저장합니다. 현재 키와 버전은 `RESERVATION_PII_KEY_BASE64`, `RESERVATION_PII_KEY_VERSION`, 이전 복호화 키는 secret인 `RESERVATION_PII_KEYRING_JSON`으로 관리합니다. 목록에는 이름을 포함하지 않고 관리자 단건 상세에서만 복호화하며, 체크아웃 또는 투숙 전 취소 후 180일이 지나면 예약 전이 worker가 암호문을 제거합니다. 멱등성 hash에는 평문 대신 서버 키 HMAC fingerprint만 사용하고 응답·감사 event에는 암호문이나 원문을 복제하지 않습니다. #131 Phase A PIN은 선행 0을 보존한 UTF-8 128바이트 이하 비어 있지 않은 `pinDigits` 문자열을 받고(#452, 숙박 유형/숫자 자릿수 제한 없음) 서버가 current room master snapshot으로 `<room_number>-<pin_digits>` credential을 조합·암호화해 private immutable revision/current pointer에만 저장한다. 평문·암호문은 public table, audit, outbox, error, URL 또는 로그에 넣지 않는다. PIN source/schema와 Edge bundle은 production에 반영됐지만 Google target·ACL·Cron/worker hosted 활성화는 별도 pending이다.

`RESERVATION_SCHEDULER_ACTOR_PROFILE_ID`는 production에서 활성 관리자 profile ID로 설정한다. Fastify 기준선은 시작 시 첫 실행으로 actor를 검증하고, Supabase-only runtime은 Cron이 1분마다 별도 secret으로 scheduler Function을 호출하며 DB command가 actor의 최신 역할·상태를 매 실행 재검증한다. 어느 runtime이든 퇴실을 먼저 처리하므로 반개구간 경계의 다음 입실이 같은 batch에서 진행되고, 중단 기간 전체가 지난 미입실 예약도 가짜 check-in 없이 예정 checkout으로 종결된다. 자세한 운영·rollback 계약은 [Edge runtime PoC](./EDGE_RUNTIME_POC.md)를 따른다.

다음 예약이 바뀌면 앞 예약의 준비 마감은 종결되지 않은 obligation만 다시 계산합니다. 아직 미배정인 materialized target은 CAS version과 schedule revision을 함께 올리고, 이미 배정·통보된 target은 암묵적으로 덮어쓰지 않고 `CLEANING_DUE_REPLAN_REQUIRED`로 거부해 명시적 재계획을 요구합니다.

고객명 암호화 key version과 idempotency HMAC pepper는 분리합니다. 암호화 키를 회전해도 안정적인 `RESERVATION_GUEST_NAME_PEPPER`는 계획된 별도 migration 전까지 유지하므로 기존 idempotency key 재시도가 다른 요청으로 오인되지 않습니다.

2026-09-26 배포 전 readback 기준 production runtime은 83 migrations / head `maid_pin_immediate_reveal`, `api` ACTIVE v34, OpenAPI `0.5.1` 129 paths / 139 operations다. v0.6.5의 84번째 migration과 새 API bundle은 아직 후보이므로 적용 전 운영 상태에 포함하지 않는다. 네 checkout template v7 게시도 완료됐다. 실행하지 않은 positive mutation은 PASS로 표현하지 않고 provider·Google·Cron 활성화와 구분한다. 실제 운영 상태 판정은 release evidence와 hosted readback을 따른다.

## 백업·복구

- 마이그레이션 SQL은 GitHub의 `supabase/migrations/`를 정본으로 사용한다.
- Free Plan의 두 번째 프로젝트는 최신 논리 dump를 실제로 복원하는 warm recovery copy로 사용한다.
- 운영 자동화는 매일 01:00~06:00 KST 사이 roles·schema·data dump를 만들고, 지정될 PC 저장소에 최근 15일분을 보관한다. 정확한 시각과 저장 경로는 운영 활성화 전에 별도로 확정한다.
- source/dev의 로컬 dry-run은 fresh synthetic DB만 허용하고 app-owned `public/private` dump를 일회용 로컬 DB에 복원한다. migration stable name/version, SHA-256, 121실, 전체 app table 행 수, public RLS와 critical RPC grant를 검사한 뒤 성공 pointer를 게시한다.
- 로컬 dry-run과 향후 recovery 복원 모두 `auth`, `storage`, `realtime`, `vault`, `cron`, `net`, `supabase_migrations`를 app-owned reset/restore 대상으로 취급하지 않는다.
- DB dump는 Google Drive 사진 bytes를 포함하지 않는다. metadata·retention ledger는 DB backup 대상이며, provider bytes는 청소 최종 검사+168시간, 사건 해결/종결+180일, true orphan 업로드+30일 정책으로 별도 purge한다.
- 전체 주기와 복원 명령은 [백업·복구 운영안](./BACKUP_AND_RECOVERY.md)에 정의한다.

## Assignment PIN entitlement 경계 (#194 source/dev)

64번째 append-only migration은 장기 업무 권한과 plaintext 복호화 창을 분리한다. typed assignment
notification과 exact delivery outbox가 확정될 때 private immutable entitlement를 생성하고, 각 reveal은 그
entitlement에서 최대 30초 lease를 파생한다. reveal은 매번 live session, active/password-complete profile,
current assignment/room/revision, current PIN revision과 entitlement 종료 여부를 DB에서 다시 확인한다. #275부터 물리 sync 상태는 담당 메이드 reveal 권한이 아니므로 알림 outbox 시점이 mismatch여도 current stored revision을 즉시 확인할 수 있다. admin 일반 reveal, 체크인 readiness와 물리 change/confirm은 계속 별도 fail-closed 축이다.

PIN rotation은 이전 entitlement와 열린 reveal을 먼저 폐기하고 current workflow 및 이미 통보된 다음 근무일
assignment에만 새 PIN revision successor를 발급한다. 물리 PIN 변경의 maid 권한은 기존 exact in-progress
attempt와 authoritative access lease를 그대로 요구한다. entitlement/outbox/audit에는 PIN, envelope, raw session,
token, request body 또는 idempotency payload를 저장하지 않는다. 이 source 계약은 production PIN/Sheets/Cron
활성화를 포함하지 않는다.

## #452 명시적 PIN 파일 전송

관리자 전용 export/preview/apply는 [ROOM_PIN_TRANSFER.md](./ROOM_PIN_TRANSFER.md)를 따른다. 읽기 원본과 쓰기 projection은 분리하며 transaction에는 암호화 envelope만 전달한다. 새 revision source `sheet_import`, current CAS/nonce reservation/entitlement rotation을 재사용한다. 전체 SQL 실행은 최종 릴리스 승인 때 수행한다.

## #415 배정 카드 조회 통합 후보

service-only `get_assignment_card_hydration`은100개 assignment의 표시 관계를 묶으며
기존 final actor/session/ownership·schedule RPC는 모든 hydration 이후 유지한다.
public base table/RLS/원장 변경 없이 migration124 함수만 추가한다.
[계약·완전성·DB 미실행 경계](./ASSIGNMENT_HYDRATION_COST_BASELINE.md)를 따른다.

## #411 두 사진 전송 후보

동일 collection의 두 파일은 private immutable batch/member에 원자 예약한 뒤 기존 binary
경로로 전송한다. 고정된 원래 CAS와 다른 member의 accepted change 증거를 결합하며,
파일별 identity/lease·quota·수량과 제출·삭제 차단을 유지한다. 실제 DB/Drive는 NOT RUN이다.
계약·검증·rollback은 [사진 묶음 계약](./PHOTO_UPLOAD_BATCH_411.md)을 따른다.

## #396 운영 안전 장치 후보

128은 lifecycle/CAS와 password AMR 기반 재인증, 임시 세션 폐기 readback, nonce에 묶인
admission/terminal 처리 primitive를 제공한다. marker 부재와 만료 미완료 effect는 UNKNOWN이다.
130/131과 Node/Edge HTTP 연결은 65개 명령 원장과 고정 감사/읽음 transaction으로
완료를 관측한다. Auth/provider 27개 경로는 시작만 기록하고 별도 완료 증거를 기다린다.
기본 비활성, 실제 Supabase target 결합, 동일 관측 기한과 제한 세션 계약을 유지한다.
worker/기존 요청과 직접 접근의 전체 coverage는 후속 근거이며 signed worker mode나 caller
Boolean으로 drain을 증명하지 않는다. 실제 활성화와 DB 실행은 NOT RUN이다.
[HTTP 연결](./HTTP_OPERATION_ADMISSION_396.md), [원자 감사](./OPERATION_ATOMIC_AUDIT.md),
[운영 안전 경계](./DEVELOPER_OPERATION_GATES.md)를 따른다.

134의 PIN Node/Edge worker opt-in은 증분 claim과 입장을 원자화하고 고정 dispatch가 해당
outbox/fence의 결과와 heartbeat를 같은 transaction에서 admission에 기록한다. mutable
terminal이나 최신 PIN으로 과거 UNKNOWN을 지우지 않는다. hosted mapping·활성화·full-resync와
photo deletion HOLD를 유지한다. [PIN 증분 계약](./OPERATION_PIN_ADMISSION.md), 실제 SQL NOT RUN.

별도 사진 보류 source는 `photo-purge` Edge entry를 `503 PHOTO_PURGE_HELD`로 고정한다.
secret·body·환경 입력과 DB/provider 생성을 거치지 않으며 해제 mode나 성공 heartbeat를
추가하지 않는다. 기존 worker 알고리즘은 합성 회귀로 유지한다. 미배포 source는 기존 hosted
실행 종료를 증명하지 않는다. [사진 HOLD 경계](./PHOTO_PURGE_HOLD_396.md)를 따른다.

132의 알림 Node/Edge worker는 실제 claim과 입장 기록을 원자화하고 해당 immutable attempt
결과를 조회한 뒤에만 완료한다. 결과를 확인하지 못한 시도는 새 claim 성공/만료로 해제되지
않는다. 구성 실패 heartbeat도 같은 transaction으로 보호한다. 별도 opt-in이며 scheduler,
PIN/사진 worker 및 직접 운영 접근의 전체 coverage를 대신하지 않는다.
[Worker 계약과 미실행 SQL](./OPERATION_WORKER_ADMISSION.md)을 따른다.

### Source133 예약 scheduler admission

기본 비활성인 예약 scheduler 연결은 기존 두 업무 transaction과 partial success를 유지한다.
명시된 유한 관측 예산 안에서 acquire→예약 전이→배정 lifecycle→성공 heartbeat→정확한 DB 완료 readback을 수행한다.
두 immutable command receipt와 동일 request의 heartbeat가 모두 있어야 완료하며 만료/다음 실행/현재 상태로 해제하지 않는다.
운영 활성화·실제 DB 검증·전체 coverage는 미완료이고 details는 SCHEDULER_OPERATION_ADMISSION.md를 따른다.

### Source135 초기화 관측의 영속 저장

초기화 순수 receipt는 별도 private head/events와 서버 내부 RPC adapter로 저장한다.
actor/project/key 유일성, 불변 header, append-only event, 최신 version/head CAS 및 정확 readback을 강제한다.
timeout과 잘린 prefix는 UNKNOWN이며 자동 쓰기 재시도가 없다. 두 신규 관계만 보존 후보로 추가하고
127/128 source와 129 combined snapshot 계약은 유지한다. 실행 허가·정책·TTL 선택·공개 HTTP는 추가하지 않는다.
[영속 원장 계약과 실제 SQL 미실행 경계](./RESET_RECEIPT_STORE.md)를 따른다.

## #535 비밀번호 준비 응답 계약 보완 (2026-10-30 후보)

prepare_password_change의 execute/recover 응답 모두 저장된 effectMarker를 반환한다.
기존 권한·claim·lease·response-loss 규칙은 유지한다. 확인값 누락으로 Auth 미호출이
확인된 초기 계정의 만료 요청만 승인된 운영 점검 후 failed로 보존하는 세션 한정
복구 절차를 [별도 문서](PASSWORD_CHANGE_RECOVERY_535.md)에 둔다.
일반 사용자/서비스 RPC 권한이나 자동 Auth 재실행을 추가하지 않는다. 운영 적용은 미실행이다.


## #548 예약 지연 등록·입실 상태 읽기 후보

새 테이블/업무 원장 쓰기 없이 service-role 전용 `get_room_board_arrival_projection` 읽기 RPC를 추가한다. 기존 날짜별 projection을 보존하며 LIVE의 실제 입실 상태·예약 등록 시각·예약별 준비 사유를 추가한다. [계약 및 미실행 DB gate](./LATE_RESERVATION_548.md)를 따른다.


## #551 객실 고정 메모 후보

`private.room_fixed_memo_revisions(room_id,revision)`은 객실별 append-only 안내 원장이다. 관리자 수정, 실제 통보된 현재 담당 메이드 조회, 별도 CAS/멱등성, room/profile RESTRICT FK와 actor index를 사용한다. 배정·일정 자동 생성 없음. API·권한·마이그레이션 미실행 경계와 #396 미분류 차단은 [상세 인계](./ROOM_FIXED_MEMO_551.md)를 따른다.
