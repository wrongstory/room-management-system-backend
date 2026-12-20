## #716 청소 완료와 정정 이력

일반 청소 한 제출에 자동 완료 근거 1건과 폭탄방 추가금 결정 최대 1건을 연결한다.
제출본과 수정 차수로 수정 내용 및 증빙 사진을 추적한다. 급여 정정은 별도 차수로
이전·변경 총액과 관리자, 사유를 남기고 차액이 있으면 주급 조정 원장 한 건에 연결한다.
관리자 검수와 시스템 완료의 구분은 [#716 계약](CLEANING_SUBMISSION_716.md)을 따른다.

## #577 타입별 단가 변경

room_types의 기존 base_cleaning_fee/version과 audit_events/command receipt를 사용한다. 새 관계나 원장 대체는 없다. admin만 catalog를 수정하고 이미 생성된 cleaning_targets.fee_snapshot/earnings/payroll은 보존한다. 실제 DB 검증·운영 적용은 별도 승인 전 미실행이다. [계약](ROOM_TYPE_CLEANING_FEE_577.md).

# Room Management System ERD 초안

## #534 청소 배정 메모 — 미배포 후보

`public.cleaning_assignments.instruction_memo` nullable text를 추가한다. 기존 행은 null이며
메모는 assignment ID/revision과 기존 `changed_by`/`created_at`을 통해 작성 이력을 식별한다.
과거 revision은 불변이다. 동일 target의 후속 revision에서 생략 시 최신 메모를 계승하고,
명시적 null/빈 입력으로 지운 이력도 계승한다. 다른 target으로 복사하지 않는다.
기존 admin/실제 통보받은 maid RLS와 조회 인덱스를 재사용하며 검색 인덱스는 추가하지 않는다.
감사·알림 payload에는 메모 원문을 추가하지 않는다. 적용·전체 DB 검증은 승인 전 NOT RUN이다.
[#534 계약](./ASSIGNMENT_INSTRUCTION_MEMO_534.md).

## #532 예약 가능 상태 정정 — 미배포 후보

새 업무 테이블 없이 기존 target/checkout obligation/assignment의 취소·종료와 immutable
`audit_events`의 `room.ready_corrected` 근거, command receipt를 같은 transaction으로 연결한다.
현장 완료·제출/사진·검수·수익은 보존한다. 미래 계획·기존 예약/투숙을 일괄 종료하지 않는다.
이력 보존된 완료 회차를 후속 활성작업에서 제외하려면 exact 정정 근거가 있어야 한다.
실제 DB 검증·운영 적용은 별도 승인 전 NOT RUN이며 [정정 계약](./ROOM_READY_CORRECTION_532.md)을 따른다.

> 2026-10-07 최신 #336: dev `ac8c775` 기반111 migration/source API150 paths·162 operations
> 후보는 기본 Fastify/Edge 등록과 전체 로컬 SQL·동시성·fresh 검증을 완료했다. 아래 과거
> 후보 수치는 당시 이력이며 [31차 checkpoint](./POST_APPROVAL_ROOM_ISSUE_REPORT.md)를 우선한다.
> 최종 독립 QA PASS이며 PR/CI·dev 병합·운영 migration/API 배포는 별도 미완료다. 이 ERD는 설계 초안이다.

> #336 미게시 후보의 `private.post_approval_issue_upload_handovers`는 operation/lease별
> 불변 인계 원장이다. 이전/새 actor FK와 actor/key UNIQUE를 갖고 최초 admission actor는
> 변경하지 않는다. 현재 실행자는 마지막 인계 row에서 파생되며 같은 transaction에서
> upload state lease/fence를 회전한다. 실제 검증과 공개 연결 여부는 #336 계약 문서를 따른다.

> 2026-10-06 현재: #318/PR321·#330/PR337 dev 병합 뒤 `109d6b7`에 #332를 통합한110 migrations/OpenAPI140 paths·151 operations 후보다. 아래86/132·142 등 이전 숫자는 과거 checkpoint이며 [현재 검증·남은 gate](./ADMIN_REPORT_READ.md)를 우선한다. 운영·프런트 배포 완료는 아니다.

## #332 등록 신고 조회 후보

새 table이나 관계 변경은 없다. `attempt_room_issue_reports.issue_id → room_issues.id`와
`bomb_room_reports.cleaning_attempt_id → cleaning_attempts → cleaning_targets.room_id`를
room 범위로 결합한다. 선택 증빙의 immutable photo version → acceptance → retention을 읽으며
다른 current upload는 열거하지 않는다. 봉인 submission FK·결정·이력은 그대로 보존한다.
86번째 migration은 조회 RPC만 추가한다. [상세 계약](./ADMIN_REPORT_READ.md).

> 2026-10-05 #329 최신 dev 통합 후보: 원래100개 뒤의101번째 append를 수정·재번호화하지 않고 `dev@bb4fa40`의 #373/#384와 정상 병합한 103개 구성을 검증한다. A안·immutable 최초 세션 자격·TTL·권한·기존 원장을 유지하며 새로운 schema 변경은 추가하지 않는다. 아래 기존 strict17/101 검증은 당시 이력이다. 현재 원본 strict FAIL9와 exact9 비교 gate를 구분하고 #383/#382 재통합·fresh/전체 DB·독립 QA·새 exact-head CI·운영/UAT는 별도 미완료다.

## #329 제한 세션 eligibility 보강 — 구현 중

101번째 append 후보는 기존 capability grant/revocation을 보존하고 최초 제한 전환의
private immutable restriction root·domain-separated session digest membership·grant→root binding을 추가한다.
새 원장은 RLS/무권한 raw table·FK/동일 actor identity·UPDATE/DELETE 거부를 요구한다.
Auth session 원문/token을 저장하지 않고 visible live set만 최초 동결하며 늦게 commit된 세션을 포함하지 않는다.
finish 완료 후 upload grant는 최초 root를 이어받고 정상 최초24h 발급과 기존 TTL 연장 금지를 구분한다.
기존 limited grant에는 현재 세션을 추측 backfill하지 않는다. 일반 active handover와 ordinary
비활성화의 Auth ban/revoke는 별개로 유지한다.
로컬 schema·RPC·기능·경합 검증과 독립 소스 QA는 완료했으며 기존 strict17 FAIL이 남은 진단용 후보다.
CI·dev 통합·운영 배포·프런트 UAT 완료 선언이 아니다.
[정본 계약·검증 gate](./LIMITED_SESSION_REENTRY.md)를 따른다.

> #363/#373 A안 후보는 기존 함수7개 body-only 보완과 owner-only snapshot guard 한 개뿐이다.
> 테이블/컬럼/관계/FK/index/RLS/원장·receipt는 그대로다. 정확한 호환 경고9개 기준과
> 원본 strict FAIL 보존은 [DB 정적 검사 계약](./DB_STATIC_WARNING_BASELINE.md)을 따른다.

> #331 신규99 migration 구현 후보는 `private.payroll_remittance_markers` current와
> `private.payroll_remittance_marker_revisions` 불변 이력을 추가한다. maid/week 표시 CAS와
> 실제 cycle/book/payment identity는 독립이며 current→revision의 복합 FK와 commit-time
> lineage, RLS/무권한 raw table을 강제한다. 기존 PAID/수익 원장은 보존한다.
> [확정된 표시 정책·API·검증 상태](./PAYROLL_REMITTANCE_MARKER.md)를 따른다.

> 2026-10-03 최신 기준: #325는 [PR #358](https://github.com/wrongstory/room-management-system-backend/pull/358), source `78582789ce66a92d9aae3072b7b8fbc6d5fa9843` → dev squash `d65f4f600f856bd990b52762cf57530830970f12`로 source/dev 완료했다. exact tree CI `37093733970` application/migration PASS·독립 QA98/100이며 초기 CI 실패는 이력으로 보존한다. 아래 #325 후보 표현은 과거 checkpoint다. 현재 #324의 객실별 확정/미확정 주급 근거 조회는 이 dev/97 migrations에서 시작한 후보이며 [조회 계약](./PAYROLL_WORK_DETAILS.md)을 따른다. 운영·프런트·main·recovery는 변경하지 않는다.

> 2026-10-03 현재: #327은 [PR #357](https://github.com/wrongstory/room-management-system-backend/pull/357)의 source `22cbf0be9ed2c5e228e6c5091059c2052a61adce` → dev squash `b6f799811416fad6f80dba3d721ba279159c0aa8`로 완료했다. source/dev/CI merge tree 동일, required CI `37086130779` application/migration PASS·독립 QA98/100이다. 아래 #327 후보·#328 Draft 문구는 과거 checkpoint다. #325는 이 dev/96 migrations에서 최신 주급 조정 원장 CAS 조회를 추가하는 별도 후보다. [조회 계약과 검증 상태](./PAYROLL_ADJUSTMENT_BOOK.md)를 따르며, 운영·프런트 제공 완료를 뜻하지 않는다.

> 2026-10-03 현재: #328은 [PR #351](https://github.com/wrongstory/room-management-system-backend/pull/351)의 source `76e2780c0304a7336433cdd17e585610360785e3` → dev squash `3968e42967c8ad223661b7a3eb4ce200aabd2499`로 완료했다. 두 tree와 CI merge tree가 같고 required CI `37027527827` application/migration PASS·독립 QA98/100이다. 아래 Draft·후속 gate 표현은 과거 checkpoint다. #327은 이 dev/95 migrations에서 관리자 open 사건 목록을 구현 중인 후보이며 현재 source OpenAPI 목표는 132 paths·142 operations다. 신규 96번째 migration과 검증·운영 제외 범위는 [관리자 미퇴실 목록 계약](./CHECKOUT_INCIDENT_ADMIN_LIST.md)을 따른다. production/main/recovery·프런트 UI/UAT 완료를 뜻하지 않는다.

> #328 최신 gate(2026-10-03): 세션 만료·KST fixture 보완 후 local 개별 검증은 PASS다(Node859·Edge323·Python95·같은 migration SHA의21 upgrades·전체SQL4161·KST145·전체동시성·fresh95·advisors0·합성복구). 초기 전체 `db:test` FAIL과 원래 CI `37017832732`의 migration FAIL은 이력으로 보존한다. 최종 독립 QA·새 exact-head CI·dev 통합은 후속 gate이며 [PR #351](https://github.com/wrongstory/room-management-system-backend/pull/351)은 아직 Draft다. [상세 실행 기록](./ASSIGNMENT_SCHEDULE_SNAPSHOT.md#보완-후-local-개별-최종-검증)을 따른다.

> 상태: **검토용 v4**
> P0 핵심 스키마·계정 수명주기·도메인 무결성 계약은 migration으로 관리하며, 이후 업무 API와 원장은 구현 순서에 따라 확장한다.
> 제품 계약과 미확정 사항은 [백엔드 AI 제품·도메인 가이드](./AI_BACKEND_PRODUCT_GUIDE.md)를 우선한다.

> #305 당시 source/dev 기준: #308 PR #340·#343 PR #346 완료, 92 migrations와 typed catalog 59 family / 42 category. 운영 승격·별도 후속 및 과거 후보 이력은 [종료 감사](./WORK_DEADLINE_CLOSURE.md)로 구분한다. 문서 정합화이며 스키마 변경이 아니다.

## 1. 설계 결론

### #328 일정 snapshot 보강 — 구현 후보

선행 source/dev는 #326 PR #350 완료의 `f34dca37`/94 migrations다. #328은 95번째 append-only
후보로 `cleaning_target_schedule_revisions.reservation_schedule_snapshot`과
`cleaning_assignments.notified_reservation_schedule_snapshot` nullable JSONB를 추가한다.
신규 생성 계획과 최초 통보의 actual을 고정하고 legacy 행을 현재 예약으로 backfill하지 않는다.
stored source reservation/room binding은 내부 검사에만 사용하며 공개 schedule DTO에 넣지 않는다.
조회 RPC의 `p_expected_actor_role`은 최초 adapter role을 최신 DB role에 binding하며 불일치
경합은 기존 403으로 닫는다. 신규 클라이언트 role 입력이나 table 권한 확대가 아니다.
currentDeparture는 현재 목록의 exact current notified source 관찰이고 history/includeHistory는
항상 null이다. 새 table/FK·broad DML·RLS 권한 확대·원장 rewrite는 없다. local 전체 SQL/upgrade·
동시성·fresh 95·advisors 0건·합성 백업 복구는 PASS다. 최종 QA·exact-head CI·dev 통합은
연결 Issue/PR에서 확인하는 후속 gate이며 [상세 계약](./ASSIGNMENT_SCHEDULE_SNAPSHOT.md)을 따른다.
두 테이블의 authenticated table-level SELECT는 pre95 컬럼별 SELECT로 좁힌다. 신규 JSONB·
내부 binding 직접 조회 및 `SELECT *`/whole-row는 `42501`로 거부하고 기존 명시 컬럼/count/join·
RLS·service_role table grant는 유지한다. 업무 권한 불변과 raw-column 권한 축소를 구분한다.

### 기존 설계 결론

- 관리자와 메이드는 인원 수를 코드나 enum에 고정하지 않는다.
- 한 로그인 계정은 `profiles` 한 건을 가지며 현재 제품 역할은 `developer | admin | maid`다. developer는 singleton이고 admin·maid 계정 수에는 제한이 없다.
- 메이드 전용 인사 정보만 `maid_profiles`에 분리한다. 관리자는 별도 관리자 테이블 없이 역할로 판정한다.
- 계정과 역할은 물리 삭제하지 않고 `status`, `revoked_at`으로 종료해 과거 배정·검수·급여 이력을 보존한다.
- 관리자 계정 추가/메이드 계정 추가는 서버의 developer/admin 계정 명령에서 `auth.users → profiles + login_aliases + audit_events`를 보상 트랜잭션으로 처리한다.
- 공개 스키마의 모든 테이블은 RLS를 사용하고, 역할 판정은 사용자 수정이 가능한 JWT `user_metadata`가 아니라 DB `profiles.role`을 조회한다.
- #4 승인 A안: assignment의 본인 실제 통보 revision만 maid에게 공개한다. 종료/superseded 통보 history는 보존하고 미통보 draft·다른 maid·새 target 계획은 숨긴다. `notified_room_id_snapshot`/`notified_room_number_snapshot`은 최초 통보 시점의 불변 객실 정보이며 복원 근거 없는 legacy 행은 null이다. 현재 target으로 대체하지 않는다.

## 2. 전체 도메인 지도

```mermaid
flowchart LR
  AUTH[계정·역할] --> STAFF[주간 근무 가능일]
  AUTH --> ROOM[객실·예약·운영]
  STAFF --> CLEAN[청소 대상·배정·수행]
  ROOM --> CLEAN
  CLEAN --> REVIEW[제출·검수]
  REVIEW --> PAY[수익·주급]
  AUTH --> NOTICE[알림·감사]
  ROOM --> NOTICE
  CLEAN --> NOTICE
  REVIEW --> NOTICE
  PAY --> NOTICE
```

## 3. 계정·역할·근무 가능일

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : "1:1 앱 계정"
  PROFILES ||--o{ LOGIN_ALIASES : "로그인 별칭"
  PROFILES ||--o| MAID_PROFILES : "메이드일 때만"
  PROFILES ||--o{ AVAILABILITY_VERSIONS : "주차별 제출 버전"
  AVAILABILITY_VERSIONS ||--o{ AVAILABILITY_DAYS : "월~일 선택"
  AVAILABILITY_VERSIONS ||--o{ AVAILABILITY_CHANGE_REQUESTS : "승인형 변경 요청"
  PROFILES ||--o{ AVAILABILITY_CHANGE_REQUESTS : "관리자 처리"
  PROFILES ||--o{ PASSWORD_CHANGE_COMMANDS : "응답 유실 복구 receipt"

  AUTH_USERS {
    uuid id PK
  }
  PROFILES {
    uuid id PK
    uuid auth_user_id UK
    text login_id UK
    text login_id_normalized UK
    text display_name
    text display_name_normalized
    int login_sequence
    text role
    text status
  }
  LOGIN_ALIASES {
    uuid id PK
    uuid profile_id FK
    text alias_normalized UK
    timestamptz retired_at
  }
  MAID_PROFILES {
    uuid profile_id PK
    date hired_on
    date departed_on
  }
  AVAILABILITY_VERSIONS {
    uuid id PK
    uuid maid_profile_id FK
    date week_start
    int version
    text status
    boolean is_current
    timestamptz submitted_at
  }
  AVAILABILITY_DAYS {
    bigint id PK
    uuid availability_version_id FK
    date work_date
    boolean available
  }
  AVAILABILITY_CHANGE_REQUESTS {
    uuid id PK
    uuid availability_version_id FK
    uuid maid_profile_id FK
    date week_start
    int source_version
    date[] requested_available_dates
    uuid decided_by FK
    text status
    uuid approved_version_id FK
  }
  PASSWORD_CHANGE_COMMANDS {
    uuid id PK
    uuid actor_profile_id FK
    text command_type
    text idempotency_key
    text request_hash
    text effect_marker
    text session_digest
    text state
    text claim_digest
    timestamptz lease_expires_at
    int attempt_count
    uuid reset_command_execution_id FK
    timestamptz completed_at
  }
  PASSWORD_VERIFICATION_RATE_LIMITS {
    uuid actor_profile_id PK,FK
    text session_digest
    text client_digest
    int attempt_count
    timestamptz expires_at
  }
  PASSWORD_RESET_AUTH_MARKERS {
    uuid command_execution_id PK,FK
    uuid actor_profile_id FK
    uuid target_profile_id FK
    text effect_marker
    text state
  }
```

- `private.password_change_commands`는 `(actor, account.password.change, idempotency key)` 범위의 private receipt다. actor마다 미완료 행 하나만 허용하고 Auth mutation claim을 직렬화한다. 시작한 live session은 domain-separated SHA-256 digest로 결합해 같은 actor의 다른 세션 takeover를 막으며 raw session ID는 저장하지 않는다. 비밀번호 원문·변환값·hash/HMAC/verifier·token은 저장하지 않는다. `private.auth_password_versions`는 `auth.users.encrypted_password`가 실제로 바뀔 때만 최소 trigger가 회전하는 무작위 nonsecret version 원장으로 Auth hash나 파생값을 저장하지 않는다. 응답 유실 복구는 receipt `effect_marker`와 이 private version, 재전송된 새 비밀번호가 모두 일치할 때만 완료한다. `private.password_verification_rate_limits`는 actor당 한 행으로 모든 password probe를 제한하고, `private.password_reset_auth_markers`는 외부 Auth reset 성공과 exact private version 확인 후에만 inconsistent receipt를 supersede하는 command evidence다.

핵심 제약:

- 역할은 singleton `developer`와 복수 `admin | maid`다. developer는 계정 관리만 하고 일반 업무 capability는 active admin이 가진다.
- 최소 한 명의 활성 관리자는 항상 남겨야 한다.
- 활성 메이드만 근무 가능일을 제출할 수 있다.
- `(maid_profile_id, week_start, version)`은 유일하고, 주차별 현재 제출 버전은 한 건이다.
- version은 7개 날짜 row를 명시적으로 가지며, 새 제출·승인 version이 생겨도 이전 version과 날짜는 삭제하지 않는다.
- 일요일은 다음 주 계획의 주 제출일이지만, KST 기준 현재 주 또는 다음 주는 어느 요일이든 `expectedVersion` CAS와 idempotency key로 직접 제출·변경한다.
- 현재 주의 지난 날짜는 기존 current version의 `available=true`만 보존할 수 있고 새로 true로 소급 변경할 수 없다.
- 승인형 변경 요청은 pending 요청과 관리자 승인/반려 이력을 보존하는 별도 호환 흐름이다.
- 메이드 후보 목록은 `활성 계정 + 활성 maid 역할 + 해당 날짜 available`을 모두 만족해야 한다.

## 4. 객실·예약·운영

```mermaid
erDiagram
  ROOM_TYPES ||--o{ ROOMS : "객실 유형"
  ROOMS ||--o{ RESERVATIONS : "예약"
  RESERVATIONS ||--o{ RESERVATION_SCHEDULE_REVISIONS : "일정 이력"
  RESERVATIONS ||--|| PREPARATION_OBLIGATIONS : "입실 준비"
  PREPARATION_OBLIGATIONS ||--o{ PREPARATION_PROOF_USAGES : "승인 증빙 소비 이력"
  RESERVATIONS ||--|| CHECKOUT_CLEANING_OBLIGATIONS : "퇴실 청소 의무"
  RESERVATIONS ||--o{ ROOM_OCCUPANCY_EVENTS : "점유 이력"
  CHECKOUT_CLEANING_OBLIGATIONS o|--o| CLEANING_TARGETS : "필요 시 공개"
  ROOMS ||--o{ ROOM_OPERATION_BLOCKS : "운영 차단"
  ROOMS ||--o{ ROOM_ISSUES : "특이사항"
  ROOMS ||--o{ ROOM_CANDLE_EVENTS : "촛불 증감"
  ROOMS ||--o{ ROOM_PIN_SYNC_EVENTS : "PIN 일치 상태"
  ROOMS ||--o{ ROOM_PIN_ACCESS_LEASES : "제한 접근"
  ROOMS ||--o{ ROOM_PIN_REVISIONS : "암호화 PIN 이력"
  ROOMS ||--o| ROOM_CURRENT_PIN : "현재 PIN 포인터"
  ROOMS ||--o{ ROOM_PIN_CHANGE_LEASES : "물리 변경 조정"
  ROOM_PIN_CHANGE_LEASES }o--|| ROOM_PIN_NONCE_RESERVATIONS : "키·nonce 예약"
  ROOM_PIN_REVISIONS }o--|| ROOM_PIN_NONCE_RESERVATIONS : "동일 논리 암호화"
  ROOM_PIN_REVISIONS ||--o{ ROOM_PIN_REVEAL_LEASES : "30초 이하 복호화 허가"
  ROOMS ||--o{ ROOM_PIN_SHEET_SYNC_OUTBOX : "현재 PIN projection"
  CLEANING_ASSIGNMENTS ||--o{ ROOM_PIN_ACCESS_LEASES : "현재 담당 계약"
  CLEANING_ATTEMPTS ||--o{ ROOM_PIN_ACCESS_LEASES : "현재 수행 계약"
  PROFILES ||--o{ RESERVATIONS : "등록·수정"
  PROFILES ||--o{ ROOM_OCCUPANCY_EVENTS : "수행자"
  PROFILES ||--o{ ROOM_ISSUES : "등록·해결"

  ROOM_TYPES {
    uuid id PK
    text code UK
    int base_cleaning_fee
    int default_guest_count
    int max_guest_count
    boolean active
    bigint version
  }
  ROOMS {
    uuid id PK
    text room_number UK
    uuid room_type_id FK
    text elevator_zone
    bigint state_version
    boolean active
    timestamptz deactivated_at
    uuid deactivated_by FK
    text deactivation_reason_code
  }
  RESERVATIONS {
    uuid id PK
    uuid room_id FK
    timestamptz check_in_at
    timestamptz check_out_at
    timestamptz actual_check_in_at
    timestamptz actual_checkout_at
    uuid preparation_obligation_id FK
    uuid checkout_obligation_id FK
    text status
    bigint version
  }
  RESERVATION_SCHEDULE_REVISIONS {
    uuid id PK
    uuid reservation_id FK
    bigint version
    uuid room_id FK
    timestamptz check_in_at
    timestamptz check_out_at
    int guest_count
    text reason_code
  }
  PREPARATION_OBLIGATIONS {
    uuid id PK
    uuid reservation_id UK
    uuid room_id FK
    text status
    uuid current_attempt_id FK
    uuid approved_submission_id FK
    bigint version
  }
  PREPARATION_PROOF_USAGES {
    uuid id PK
    uuid preparation_obligation_id FK
    uuid reservation_id FK
    uuid room_id FK
    uuid approved_submission_id UK
    uuid cleaning_attempt_id FK
    timestamptz recorded_at
  }
  CHECKOUT_CLEANING_OBLIGATIONS {
    uuid id PK
    uuid reservation_id UK
    uuid room_id FK
    text status
    date effective_service_date
    timestamptz available_from
    timestamptz due_at
    uuid current_cleaning_target_id UK
    bigint version
  }
  ROOM_OCCUPANCY_EVENTS {
    uuid id PK
    uuid room_id FK
    uuid reservation_id FK
    text event_key UK
    text event_type
    jsonb before_state
    jsonb after_state
  }
  ROOM_OPERATION_BLOCKS {
    uuid id PK
    uuid room_id FK
    text reason_code
    timestamptz starts_at
    timestamptz ends_at
    timestamptz released_at
    bigint version
  }
  ROOM_ISSUES {
    uuid id PK
    uuid room_id FK
    text category
    text severity
    text status
  }
  ROOM_CANDLE_EVENTS {
    uuid id PK
    uuid room_id FK
    int count_before
    int count_after
    boolean physically_verified
  }
  ROOM_PIN_SYNC_EVENTS {
    uuid id PK
    uuid room_id FK
    text sync_status
    bigint pin_version
  }
  ROOM_PIN_ACCESS_LEASES {
    uuid id PK
    uuid room_id FK
    uuid reservation_id FK
    uuid cleaning_target_id FK
    uuid assignment_id FK
    uuid attempt_id FK
    bigint pin_version
    uuid issued_to FK
    timestamptz expires_at
    timestamptz revoked_at
  }
  ROOM_PIN_REVISIONS {
    uuid id PK
    uuid room_id FK
    bigint pin_version
    bytea ciphertext
    bytea nonce
    bytea auth_tag
    text key_version
    text aad_environment
    text aad_project_ref
  }
  ROOM_CURRENT_PIN {
    uuid room_id PK
    uuid pin_revision_id FK
    bigint pin_version
  }
  ROOM_PIN_CHANGE_LEASES {
    uuid id PK
    uuid room_id FK
    bigint expected_pin_version
    bigint proposed_pin_version
    uuid authoritative_access_lease_id FK
    text status
    timestamptz expires_at
  }
  ROOM_PIN_NONCE_RESERVATIONS {
    uuid id PK
    text key_version
    bytea nonce
    bytea envelope_fingerprint
    timestamptz reserved_at
  }
  ROOM_PIN_REVEAL_LEASES {
    uuid id PK
    uuid room_id FK
    uuid pin_revision_id FK
    uuid authoritative_access_lease_id FK
    timestamptz expires_at
    timestamptz finalized_at
    uuid request_id
  }
  ROOM_PIN_SHEET_SYNC_OUTBOX {
    uuid id PK
    uuid room_id FK
    bigint pin_version
    text sync_status
    text reason_code
    text status
    uuid claim_id
    bigint lease_fence
    timestamptz provider_write_started_at
    int retry_count
  }
  ROOM_PIN_SHEET_SYNC_WORKER_STATE {
    boolean singleton PK
    text status
    uuid claim_id
    bigint lease_fence
    timestamptz lease_expires_at
    text blocked_reason_code
  }
  ROOM_PIN_SHEET_SYNC_HEARTBEAT {
    boolean singleton PK
    text status
    int claimed
    int projected
    int already_current
    int superseded
    int retrying
    int blocked
    text error_code
    timestamptz recorded_at
  }
```

핵심 제약:

- #236의 `default_guest_count/max_guest_count`는 API에서 `baseOccupancy/maxOccupancy`로 표시하며 1 이상·기본값 이하 최대값 제약을 유지한다. 예약 preview는 `guestCount`가 양의 정수일 때만 최신 최대 인원을 검사하고 생략/null이면 기간 bookability만 계산한다. reservation/segment insert·update는 필수 guest count와 최신 최대 인원을 항상 재검증한다. 현재 저장값은 보존하고 예시 숫자를 backfill하지 않는다.
- 객실 카탈로그 제거는 `rooms.active=false` 전이만 허용하고 hard delete를 차단한다. developer의 5분 preview는 private FORCE RLS 원장에 actor·entity·CAS version·영향·opaque fingerprint를 고정한다. 현재 점유, 활성/미래 예약, 진행 중 청소, PIN 변경, 미해결 운영 업무가 있으면 비활성화할 수 없다.

- #169 generated initial revision은 current pointer를 만들되 latest sync를 `mismatch`로 기록하고 Sheet outbox를 만들지 않는다. admin의 30초 reveal lease가 평문을 저장하지 않고 암호문을 전달하며, 현장 확인 RPC가 current version을 CAS 검증한 뒤에만 `verified` event와 `GENERATED_PIN_PHYSICALLY_CONFIRMED` outbox를 추가한다.

- 활성 예약 구간은 `[check_in_at, check_out_at)` 반개구간이며 GiST exclusion으로 객실별 겹침을 막는다. KST 날짜가 다음 날 이상이고 분 단위인 일정만 허용한다.
- 예약마다 입실 준비 의무와 비공개 퇴실 청소 의무를 정확히 하나씩 만든다. 퇴실 청소 대상은 필요 시 같은 의무에서 한 번만 공개한다.
- 퇴실 의무와 checkout target은 예약·객실·의무 ID 복합키와 deferred constraint trigger로 commit 시점까지 양방향 동일성을 강제한다. `completed`는 동일 target의 승인 근거가, `cancelled`의 historical pointer는 동일 target의 취소 상태가 있어야 한다.
- 입실 준비 `approved`는 같은 current attempt가 승인 상태이고, target 접근 가능 시각 이후 `시작 → 현장 완료 → 종료 → 제출 → 승인` 순서가 직전 점유 종료 이후·해당 체크인 이전에 같은 객실에서 완결됐음을 요구한다. `private.preparation_proof_usages`는 submission 소비를 append-only·전역 unique로 기록해 무효화 뒤에도 다른 예약에서 재사용하지 못하게 한다.
- 예약 일정, 점유, 촛불, PIN 동기화 이력은 append-only다. 예약·객실 current row는 CAS version으로만 갱신한다.
- #330 촛불 조정은 활성 admin/maid의 전용 RPC만 사용한다. 배정·승인·7일 이력 제한과 독립적이며 actor/time/before/after를 추가하고 다른 원장은 보존한다. 86번째 migration의 insert trigger는 room lock 뒤 기록 시각을 단조 증가시킨다. 테이블/컬럼 및 기존 RLS·FK index는 변경하지 않는다. 세부 계약은 `ROOM_CANDLES_330.md`를 따른다.

- #318 최신 통합 후보는 원격 미적용인 원 SQL 본문 SHA를 보존해 #329 strict caller/snapshot 선행 검증 뒤로 재정렬한다. LIVE raw-state는 encrypted-current PIN/version/unresolved lease와 실제 materialized cleaning 의무를 기존 helper로 확인하며, 실제입실/미퇴실 active 최종 객실은 예정 종료 뒤에도 LIVE occupied다. 예정 퇴실 이후 inspection 상세조건은 cleaning materialization과 별개다. 날짜별 과거·미래·원장은 변경하지 않는다. [dev58a 재통합106개 후보와 이전104개 checkpoint](./ROOM_BOARD_DATE_FILTERS.md)를 따르며 DBML 테이블/권한 변경은 없다.
- 예약 취소는 입실 전에만 soft cancel한다. 수동 체크아웃은 예정 일정을 덮어쓰지 않고 실제 시각과 점유 event를 추가한다.
- 연박·추가 청소 요청은 `cleaning_targets`의 안정적인 ID와 `stayover_request`/`manual_room_request` source로 생성한다. 실제 초과 점유와 자정을 넘는 access window까지 interval로 충돌 검사한다. 2026-10-02 #326 B안·#348은 미배정/draft/notified 및 미착수 scheduled 요청을 PIN 공개 이력과 무관하게 CAS soft cancel한다. 취소 직전 잠근 current assignment ID를 감사에 고정해 통보된 당사자만 알리며 과거 담당자로 fallback하지 않는다. 대상·담당·수행·성공한 공개 이력은 삭제하지 않고 배정 종료 trigger로 entitlement와 미완료 reveal을 회수한다. 착수/terminal 및 자동 checkout 취소 경계는 유지한다. [수동 요청 취소 계약](./MANUAL_CLEANING_CANCEL.md) 참조.
- 고객명 암호문은 예약에만 존재하고 목록 projection에서는 제외한다. 관리자 단건 상세에서만 복호화하며 체크아웃/취소 후 180일 보존 만료 시 암호문만 제거한다.
- 고객 예약 배정 readiness는 점유·청소·촛불·운영 차단·입실 차단 이슈·기준정보 확인을 검사하며 PIN `unconfigured`/`mismatch`는 별도 경고로만 반환한다. 실제 체크인 전이와 PIN 접근은 current PIN `verified`를 요구한다. PIN 원문은 이 ERD의 일반 업무 테이블에 저장하지 않는다.
- PIN lease는 target·현재 assignment·현재 attempt·담당 메이드·최신 verified PIN version을 함께 고정하며 다른 객실/예약/과거 담당을 조합할 수 없다. PIN version이 바뀐 뒤 수동 checkout은 stale lease를 revoke-only하고 최신 version으로만 새 lease를 만든다.
- #131 private PIN 원장은 AES-256-GCM ciphertext/12-byte nonce/tag/key version과 bounded nonsecret AAD context만 저장하며 plaintext, key, verifier, raw session ID는 저장하지 않는다. current pointer와 latest verified public sync event의 version이 정확히 같고 unresolved change lease가 없을 때만 PIN readiness가 verified다. legacy verified event만 있는 객실은 unconfigured다.
- 물리 PIN 변경은 prepared mismatch를 먼저 기록하고 confirm 때만 immutable revision/current pointer를 원자 갱신한다. 만료된 mismatch는 actual re-entry revision confirm 또는 기존 current의 confirmed physical rollback으로만 종결하며 room number 변경은 `ROOM_PIN_REISSUE_REQUIRED`다. 별도 생성 envelope의 `(key_version, nonce)`는 unique다.
- #136 Sheet worker는 outbox의 current version만 global singleton lease/fence로 claim한다. private state/heartbeat은 FORCE RLS이고 safe developer projection 외 raw 접근을 막는다. Sheet는 실제 등록 객실의 문자열 호실 번호를 기준으로 하는 단방향 projection이며 equal-version 변조도 DB current로 repair한다. retry 소진·상위 Sheet version·불확실 write는 operator reconciliation 전 global block이다.
- #140 초기화는 별도 PIN 테이블을 추가하지 않는다. secret의 초기 숫자를 런타임에서만 객실번호와 결합·암호화하고, active admin 전용 최대 25건 bootstrap RPC가 기존 immutable revision/current/sync/outbox/receipt 원장에 version 1을 기록한다. 이미 current 또는 unresolved mismatch가 있는 객실은 덮어쓰지 않는다.
- #140 보완의 private nonce reservation은 regular prepare와 bootstrap revision insert 양쪽에서 `(key_version, nonce)`를 전역 선점한다. table은 FORCE RLS/무권한/append-only이고 ciphertext 대신 동일 논리 암호화를 식별하는 private SHA-256 fingerprint만 보존한다. prepare→confirm의 matching envelope는 같은 reservation을 사용하며 52→53 upgrade의 다른 과거 충돌은 원 lease/revision을 수정하지 않고 fail-closed한다.
- #137 `room_pin_sheet_full_resync_runs/items`는 operator/session/CAS/idempotency에 묶인 요청 시점 전체 객실의 immutable snapshot과 실행 상태를 private FORCE RLS로 보존한다. run은 source-controlled exact target digest에 고정되고 incremental outbox와 같은 singleton fence를 쓴다. 일반 run은 자기 자신을 가리키는 immutable `recovery_root_run_id`를 만들며 recovery는 exact-fence blocked predecessor의 기존 root만 상속한다. root는 실행 CAS가 아니고 claim/lease fence 검증은 별도로 유지된다. 성공 시 snapshot room이면서 provider marker 이전 생성된 outbox와, 요청보다 과거인 같은-root blocked run 최대 32건만 supersede한다. 상한 초과/부분 정리는 marker 보존 `DB_SETTLE_UNCERTAIN`으로 닫고 marker 이후 새 PIN 변경과 unrelated/newer lineage는 남긴다. 공개 status와 developer audit에는 bounded count/time/stable code만 있고 PIN/envelope/provider identity는 없다.
- 퇴실점검 lifecycle은 아직 `[미확정]`이므로 `checkout_inspections`를 구현된 목표 테이블처럼 두지 않는다.

## 5. 청소 배정·수행·검수

```mermaid
erDiagram
  ROOM_TYPES ||--o{ CLEANING_TEMPLATE_VERSIONS : "타입별 버전"
  CLEANING_TEMPLATE_VERSIONS ||--o{ PHOTO_TEMPLATE_SLOTS : "private 고정 슬롯"
  ROOMS ||--o{ CLEANING_TARGETS : "청소 원장"
  RESERVATIONS ||--o{ CLEANING_TARGETS : "예약 기반"
  CLEANING_TARGETS ||--o{ CLEANING_ASSIGNMENTS : "revision 이력"
  PROFILES ||--o{ CLEANING_ASSIGNMENTS : "담당 메이드"
  CLEANING_ASSIGNMENTS ||--o| ASSIGNMENT_UNAVAILABILITY_CANCELLATIONS : "수행 불가 종료"
  CLEANING_TARGETS ||--o{ ASSIGNMENT_UNAVAILABILITY_CANCELLATIONS : "원 책임/대체 target"
  CLEANING_TARGETS ||--o{ CLEANING_ATTEMPTS : "수행 회차"
  CLEANING_ASSIGNMENTS ||--o{ CLEANING_ATTEMPTS : "통보 근거"
  CLEANING_ATTEMPTS ||--o{ CLEANING_SUBMISSIONS : "제출 버전"
  CLEANING_SUBMISSIONS ||--o{ SUBMISSION_PHOTOS : "기존 provider 모델, #30 증빙 정본 아님"
  CLEANING_SUBMISSIONS ||--o| BOMB_ROOM_REPORTS : "폭탄방 신고"
  CLEANING_SUBMISSIONS ||--o| INSPECTION_DECISIONS : "승인·반려"
  ROOM_ISSUES ||--o{ CLEANING_SUBMISSIONS : "제출 스냅샷 참조"

  CLEANING_TEMPLATE_VERSIONS {
    uuid id PK
    uuid room_type_id FK
    text cleaning_kind
    int version
    text status
  }
  PHOTO_TEMPLATE_SLOTS {
    uuid id PK
    uuid template_version_id FK
    text slot_key
    int display_order
    boolean required
    jsonb slot_snapshot
  }
  CLEANING_TARGETS {
    uuid id PK
    uuid room_id FK
    uuid reservation_id FK
    date original_service_date
    date effective_service_date
    text status
    int fee_snapshot
    uuid reclean_of_attempt_id FK
    uuid reclean_maid_profile_id FK
  }
  CLEANING_ASSIGNMENTS {
    uuid id PK
    uuid cleaning_target_id FK
    uuid maid_profile_id FK
    date service_date
    int sequence_number
    bigint revision
    boolean is_current
    timestamptz available_from_snapshot
    timestamptz due_at_snapshot
    timestamptz notified_at
    timestamptz ended_at
  }
  ASSIGNMENT_UNAVAILABILITY_CANCELLATIONS {
    uuid id PK
    uuid cleaning_target_id FK
    uuid assignment_id FK
    uuid attempt_id FK
    uuid maid_profile_id FK
    uuid actor_profile_id FK
    text reason_code
    bigint target_assignment_version
    bigint assignment_revision
    bigint attempt_execution_version
    uuid replacement_target_id FK
    timestamptz occurred_at
  }
  CLEANING_ATTEMPTS {
    uuid id PK
    uuid cleaning_target_id FK
    uuid assignment_id FK
    uuid maid_profile_id FK
    text status
    timestamptz field_completed_at
  }
  CLEANING_SUBMISSIONS {
    uuid id PK
    uuid cleaning_attempt_id FK
    uuid client_submission_id UK
    int version
    text status
  }
  SUBMISSION_PHOTOS {
    uuid id PK
    uuid submission_id FK
    text photo_slot_key
    text drive_file_id UK
    text drive_folder_id
    text upload_status
    int size_bytes
    timestamptz purge_after
    timestamptz purged_at
  }
  BOMB_ROOM_REPORTS {
    uuid id PK
    uuid submission_id UK
    text status
    text decision
  }
  INSPECTION_DECISIONS {
    uuid id PK
    uuid submission_id UK
    text decision
    uuid decided_by FK
  }
```

핵심 제약:

- 같은 객실의 서로 다른 미래 예약은 각각 checkout 청소 대상을 가질 수 있다.
- 같은 예약의 예정/수동 checkout은 합쳐서 청소 대상 한 건이며 `source_key` 재시도도 한 건으로 수렴한다.
- 예약 생성 시 obligation의 `planned_cleaning_target_id`가 정확히 하나의 checkout target을 참조한다. private 의무와 배정 계획은 별개 lifecycle 축이며 current pointer는 실제 checkout 전 null이다.
- 예약 객실 변경 command는 reservation·checkout obligation·동일 planned target의 `(reservation_id, room_id)` 복합 FK를 transaction commit에서 함께 검증한다. FK는 `DEFERRABLE INITIALLY DEFERRED`이지만 비활성화되지 않으며 반쪽 update는 `CHECKOUT_PLANNED_CONTRACT_NOT_ATOMIC`으로 실패한다. 미통보 draft는 stale로 남고 과거 notified 객실 snapshot은 변경하지 않는다.
- 오늘/내일 계획 배정·통보는 가능하지만 checkout attempt/PIN은 materialized current target과 실제 checkout/access 시각 검증을 통과해야 한다. #28만 attempt 활성화를 소유한다.
- 실제 checkout은 같은 planned target을 current로 승격한다. 조기 수동 퇴실은 schedule/assignment revision, 미통보 예약 변경은 draft stale로 처리한다. 통보 후 같은 객실의 퇴실 연장은 미착수·PIN/offline lease 미발급일 때만 immutable schedule/assignment replan을 허용하고, 그 외에는 stable conflict로 전체 롤백한다. 취소는 soft cancel/current 종료/회수 알림으로 처리한다.
- #446: 관리자 오늘·내일 계획 모두 과거 미완료를 포함한다. 요청 계획일의 근무 희망을 검사하되 원 target/assignment 날짜를 재작성하지 않는다. DB 적용 전 후보이며 상세는 `ASSIGNMENT_PLANNING_TABS_446.md`를 따른다.
- #446/#657 자정 이월은 미배정·미통보 초안의 일별 계획일을 감사 `rolloverFromDate`/`rolloverToDate`에 기록한다. 통보된 일반 청소·재청소는 같은 현재 배정과 회차를 유지한다. 이월된 대상만 version/carryover_count와 schedule revision이 증가한다. `private.assignment_activation_scan_cursor.last_rollover_target_id`는 회전 조회 위치다. [자정 이월 계약](./ASSIGNMENT_MIDNIGHT_ROLLOVER_446.md)
- 작업마다 현재 배정은 최대 한 건이고, 과거 revision은 삭제하지 않는다.
- 현재 배정의 `(maid, service_date, sequence_number)`는 유일하다. 같은 순서는 메이드나 서비스 날짜가 다를 때만 재사용한다.
- 배정 revision은 생성 시 target의 `effective_service_date`, `available_from`, `due_at`을 snapshot으로 고정하고 target·maid·순서·revision·snapshot·변경자·생성시각을 이후 수정하지 않는다.
- #25 draft 저장은 `unassigned|draft_assigned` target만 row lock 후 `assignment_version` CAS로 갱신하며, 알림·outbox·attempt는 만들지 않는다.
- #26 commit은 KST 오늘/내일의 선택 draft만 최신 일정·active maid·current availability version과 다시 대조한다. 선택 부분집합은 전부 성공하거나 전부 롤백한다.
- #308 4B2의 dev 통합 계약(PR #340)은 요청 계획일이 KST 오늘이면 과거 원 날짜의 unfinished draft도 같은 검사·잠금 집합에 포함한다. 원 assignment/target 날짜·순번·담당은 보존하고 최신 가능일은 요청 계획일에서 읽는다. 내일은 exact-date이며 범위 밖 요청의 기존 차단 사유를 유지한다. impact는 1,000 후보 초과 시 fingerprint/부분 배열을 반환하지 않는다.
- 오늘 통보한 과거 배정의 가능일 보호는 정확한 assignment/revision과 불변 `assignment.notified` 감사의 요청 계획일을 대조한다. 통보 시각만으로 계획일을 추측하거나 과거 날짜를 backfill하지 않으며 기존 원 날짜 보호도 유지한다.
- 알림 확정 성공은 target/assignment, 수신자 notification, private persistent outbox, `assignment.notified` 감사를 같은 transaction에 기록한다. 외부 push와 cleaning attempt는 이 transaction에서 만들지 않는다.
- attempt는 assignment의 target·maid·revision과 모두 일치해야 하며, submission·earning의 maid도 같은 수행자를 가리킨다.
- #305/#308의 dev 통합 scheduler(PR #340)는 오늘 및 과거 날짜의 notified current assignment를 현재 active maid·source·점유 조건으로 재검증한 뒤 `scheduled` attempt를 exactly-once 만든다. invocation당 최대 100건을 private cursor로 회전하며 과거 날짜라는 이유만으로 담당/일정을 바꾸지 않는다. attempt의 target/assignment/maid/revision/template/room snapshot은 생성 뒤 불변이다.
- 미래 planned checkout은 obligation materialization·current pointer·actual checkout 전 attempt 0이다. 같은 객실의 이전 active workflow가 있으면 target/assignment를 유지하고 활성화만 보류한다.
- #305/#308의 dev 통합 계약은 예정 기한이 지나도 unassigned/notified/scheduled 업무의 날짜·담당·version을 자동 변경하지 않으며 `expire_scheduled`도 폐기한다. 지연 알림과 과거 미배정 today-preview/list/commit은 PR #340으로 source/dev 완료했으며 운영 승격은 별도다.
- 과거 private rollover helper의 이월 write 검증은 역사 회귀로 보존하지만 #305/#308의 dev 통합 scheduler와 공개 lifecycle은 이 helper를 호출하지 않는다. 자동 취소·종류 변환도 하지 않는다.
- `private.assignment_activation_scan_cursor`는 singleton/nullable last UUID의 변경 가능한 기술 projection이다. FK를 두지 않아 제거된 후보도 진행을 막지 않으며 FORCE RLS·직접 table 권한 없음으로 service-only scheduler가 reservation advisory lock 아래 100건씩 회전한다.
- 검수 반려 재청소는 생성 뒤에도 원 attempt·원 maid 링크를 변경할 수 없고 같은 0원 target을 다른 메이드에게 배정할 수 없다. #264 수행 불가 확정은 그 target/assignment/attempt를 종료 이력으로 보존한 뒤 원 유상 청소의 fee/template snapshot을 가진 별도 ordinary replacement target을 정확히 한 건 생성하며, replacement만 일반 배정 흐름에 들어간다.
- `assignment_unavailability_cancellations`는 assignment당 최대 한 건이며 target/assignment/maid/revision과 선택적 attempt execution version을 종료된 원장 상태와 대조한다. UPDATE/DELETE와 Data API 접근은 금지하고, replacement target이 있는 경우에도 과거 재청소 target과 earning을 수정하지 않는다.
- #706은 한 메이드의 `in_progress` 수행을 서로 다른 객실에 허용한다. 같은 객실의 기존 진행 작업을 검사하고, 배정·수행 버전과 시작·완료 이력을 해당 회차에 기록한다.
- #7A `cleaning_attempts.execution_version`은 양수 CAS version이다. 시작/물리 완료는 해당 회차와
  본인 current notified assignment identity/revision을 확인하고 한 번 증가하며 receipt replay는
  증가하지 않는다. field_completed는 사진/submission/검수/ready/earning과 별도 축이다.
- #7B 전 일반 role/status 변경으로 in_progress 수행자가 고립되지 않도록 DB guard로 거부한다.
  제한 capability/인계/offline lease는 별도 후속이며 active/session 경계를 완화하지 않는다.
- 제출은 `client_submission_id`로 멱등 처리하며, 수행 회차별 현재 제출은 한 건이다.
- 사진 파일은 비공개 Google Drive 폴더에만 저장하고 DB에는 opaque locator·해시·크기·도메인 retention·삭제 결과만 둔다.
- `attempt_photo_versions.purge_after`와 provider의 legacy clock은 이력 호환용이다. Stage 1 runtime은 `photo_retention_records.expires_at/media_availability`를 authoritative하게 사용하며 Drive 영구삭제 뒤 `purged_at`을 기록한다.
- 템플릿과 슬롯은 **target 생성 시** 고정하고 attempt가 같은 계약을 사용한다. 제출에서는 그 슬롯의 특정 사진 버전 연결만 봉인하여 이후 교체가 과거 검수에 소급되지 않게 한다.

### #326 조회 projection — 94번째 구현 후보, 새 table 없음

`cleaning_targets`의 immutable 종류/source·room-type/fee snapshot·원 날짜와 schedule revision을
기존 배정/impact/Preview/신규 commit DTO에 투영한다. raw 저장 객체의 누락/빈/비문자 선택 key는
SQL/카드 모두 unknown null로 정규화한다. malformed 신규 metadata pack은 strict parser에서
안전한 500으로 실패하며 현재 `rooms`/타입 카탈로그로 보충하지 않는다. 요금 0은 유지한다. 이월 count/reason은 해당
assignment revision(대상 단독 조회는 current target version)까지의 실제 `ROLLED_OVER_*` 행과
target count 상한으로 계산한다. 카드 유효일은 immutable assignment의 `service_date`다.

`sourceKind`, `roomTypeSnapshot`, `canCancel`, `cancelReasonCode`는 조회 필드이며 새 저장 컬럼이
아니다. 관리자 current/target capability는 #348 실제 source/phase/current-assignment-bound
전체 attempt 미착수 조건이고 PIN·기한·stale draft 제한을 추가하지 않는다. 이력/메이드는 false
표시 사유로 구분한다. 기존 target ID/`targetAssignmentVersion`을 재사용하고 과거 receipt나
snapshot을 backfill하지 않는다. private helper의 직접 EXECUTE를 모든 API role에서 회수하며
기존 public RLS/업무 원장은 변경하지 않는다. 표시 metadata는 fingerprint 입력에서 제외하지만
legacy elevator snapshot 누락 시 current-room A/B fallback 제거는 routing classifier를
`unknown`으로 바꾸므로 모든 이전 Preview fingerprint의 동일성을 보장하지 않는다. 재Preview가
필요하다. core raw normalizer/fresh strict parser 및 SQL Preview classifier 보완은 QA 1차 P2의
정적 resolved다. local full 20 upgrades·72 SQL files/4,068 tests는 PASS지만 exact-head 최종
QA/CI/dev 통합 전까지 구현 후보로 표시한다.
기존 `room_types.name TEXT`/카드/OpenAPI에 없는 100자 표시 제한을 새 DTO의 불변식으로
추가하지 않는다. QA 2차의 공통 표시 상한 제거·1,001자 이름/실제 receipt 보존 회귀는 검증됐고
QA 1·2차는 정적 resolved(P0/P1/미해결 코드 P2=0)인 구현 후보다. 기존 optimizer routing
`str(100)` 및 fresh pack reject는 유지한다. source/dev 완료는 문서·승인 source가 dev 정본에 포함되고
연결 Issue/PR의 exact-head CI/최종 QA 승인·실제 통합 근거를 확인한 경우이며 현재 병합 선언이 아니다.
[배정 대상 조회 계약](./ASSIGNMENT_TARGET_READ_METADATA.md) 참조.

### #30 사진 슬롯·제출 버전 모델

```mermaid
erDiagram
  CLEANING_TARGETS ||--|| TARGET_PHOTO_SNAPSHOT_CONTRACTS : "불변 JSON bridge"
  TARGET_PHOTO_SNAPSHOT_CONTRACTS ||--o{ TARGET_PHOTO_SLOT_SNAPSHOTS : "ready일 때 정확한 전체 집합"
  CLEANING_ATTEMPTS ||--o{ ATTEMPT_PHOTO_VERSIONS : "회차별 불변 메타데이터"
  TARGET_PHOTO_SLOT_SNAPSHOTS ||--o{ ATTEMPT_PHOTO_VERSIONS : "attempt와 같은 target 복합 FK"
  ATTEMPT_PHOTO_VERSIONS ||--o| ATTEMPT_PHOTO_PURGE_STATES : "원본 삭제 확인, 시간 재설정 없음"
  CLEANING_ATTEMPTS ||--o{ ATTEMPT_PHOTO_CURRENT : "회차 + 슬롯 CAS"
  ATTEMPT_PHOTO_VERSIONS ||--o{ ATTEMPT_PHOTO_CURRENT : "null은 비움"
  ATTEMPT_PHOTO_VERSIONS ||--o{ ATTEMPT_PHOTO_CHANGES : "교체·비움 이력"
  CLEANING_ATTEMPTS ||--o| ATTEMPT_PHOTO_COLLECTION_STATES : "extra-proof collection CAS"
  ATTEMPT_PHOTO_COLLECTION_STATES ||--o{ ATTEMPT_PHOTO_COLLECTION_ITEMS : "stable item/order"
  ATTEMPT_PHOTO_COLLECTION_ITEMS ||--o{ ATTEMPT_PHOTO_COLLECTION_CHANGES : "append/replace/delete history"
  CLEANING_SUBMISSIONS ||--o{ SUBMISSION_PHOTO_BINDINGS : "특정 photo version 불변 연결"
  ATTEMPT_PHOTO_VERSIONS ||--o{ SUBMISSION_PHOTO_BINDINGS : "파일 복제 없음"
  CLEANING_SUBMISSIONS ||--o| SUBMISSION_PHOTO_BINDING_SETS : "전체 연결 집합 봉인"
  SUBMISSION_PHOTO_BINDING_SETS ||--o| SUBMISSION_CURRENT_POINTERS : "attempt별 CAS 정본"
```

- 새 사진 모델 10개 테이블은 모두 `private` + RLS이며 `PUBLIC/anon/authenticated/service_role`의 읽기·직접 DML 권한이 없다. 모델 helper도 owner-only다. #9/#31의 세션·실제 파일 검증 경로가 생기기 전 사진/제출 HTTP는 추가하지 않는다.
- 기존 `cleaning_template_versions.photo_slots`, `cleaning_targets.template_snapshot`, `cleaning_attempts.template_snapshot`은 제거하지 않는다. 새 슬롯 row는 `slot_snapshot`에 구역·이름·설명·반복 인스턴스를 포함한 정확한 원본 객체를 보존하고, 식별자·필수 여부·표시 순서는 정규화 컬럼으로 검증한다.
- 기존 v1 `[]` 또는 복원 근거가 없는 JSON은 `ready=false`다. 이 때문에 기존 예약/배정/물리적 완료가 막히지는 않지만 사진 완전성·제출 연결은 실패한다. 최신 템플릿으로 보간하거나 사진 0장을 완료로 인정하지 않는다. v6 명시 슬롯에는 v7 `tv-on`이나 개수를 소급하지 않는다.
- `maxPhotos` 없는 pre-A checkout 템플릿은 v7보다 높은 historical version도 타입별 10/11/13/15개 계약을 이력으로 유지한다. 모든 slot에 metadata가 있는 새 v8+ A-contract는 9/10/12/14개, 필수 8/9/11/13개를 검증하고 required `tv-on`·`entry-storage`, 마지막 optional `extra-proof(maxPhotos=10)`, `entry-number` 금지를 강제한다. 연박/추가/재청소 운영 슬롯은 데모에서 seed하지 않는다. 최대 100개 슬롯·80자 key·0–99 표시 순서는 기술적 입력 상한이며 제품별 필수 사진 수를 뜻하지 않는다.
- #180은 v8 checkout `extra-proof`에만 0~10장 collection을 연다. item UUID와 display order는 형제 교체 때 유지되고, collection/item revision을 함께 CAS한다. 삭제된 item은 tombstone으로 남아 재사용하지 않으며, submission은 active item의 exact photo version/revision/order를 봉인한다. 기존 pre-A와 일반 slot은 단일 current pointer를 계속 사용한다.
- 증빙 identity는 `(cleaning_attempt_id, cleaning_target_id, target_photo_slot_id, version)`이다. 구 담당자의 interrupted 사진과 새 담당자의 사진은 같은 target slot을 쓰더라도 서로 다른 current pointer를 가진다. NULL/다른 target/다른 attempt 연결은 복합 FK로 거부한다.
- `attempt_photo_versions`는 불변이다. 청소 제출 evidence는 최종 inspection 결정 전 만료하지 않고 결정 시각+168시간을 사용한다. 교체·재제출·retry는 clock을 연장하지 않으며 provider 삭제 확인은 별도 append-only marker로 관리한다.
- 필수 슬롯이 전부 verified이며 authoritative media availability상 사용 가능해야 한다. 선택 슬롯은 비어 있어도 되지만 선택된 current 사진이 pending/failed/만료/삭제 상태이면 완전하지 않다. legacy `purge_after`만으로 pending inspection을 만료시키지 않는다.
- `cleaning_submissions`가 계속 제출 버전 정본이다. 미소비 제출도 identity/manifest/업무 snapshot/제출자·시각은 수정·삭제할 수 없고 `status/superseded_at`만 기존 lifecycle projection으로 남긴다. `submission_photo_binding_sets`는 정본을 복제하는 제출 테이블이 아니라 연결 봉인 marker다.
- 봉인 시 현재 photo set과 양방향 동일성을 검증하고, 이후 membership INSERT/UPDATE/DELETE를 금지한다. 사진 교체와 연결은 같은 attempt lock에서 직렬화한다. current pointer는 CAS로 바뀌지만 과거 제출의 특정 photo version은 유지된다.
- #30 단계 자체는 모델 연결까지만 소유했으며, #31의 후속 append-only migration이 business 전체제출·검수·수익·재청소 명령을 연결한다. canonical `cleaning_submissions` 및 legacy `submission_photos`에 대한 service-role raw DML 차단은 계속 유지한다. legacy manifest/default `uploaded`만으로 verified 증빙을 만들지 않는다.

### #31 전체 제출·폭탄방·검수·재청소 원장

관리자의 검수 반려로 해당 제출과 재청소 작업을 연결한다. 객실 타입별 지시문이 있으면 배정 당시 버전을 보존하고, 게시본이 없어도 반려 결정에 연결된 사진 슬롯을 고정한다. [검수·재청소 계약](SUBMISSION_INSPECTION.md)

```mermaid
erDiagram
  CLEANING_ATTEMPTS ||--o{ CLEANING_SUBMISSIONS : "immutable versions"
  CLEANING_SUBMISSIONS ||--|| SUBMISSION_PHOTO_BINDING_SETS : "sealed exact set"
  CLEANING_SUBMISSIONS ||--o| SUBMISSION_CURRENT_POINTERS : "attempt CAS current"
  CLEANING_ATTEMPTS ||--o| BOMB_ROOM_REPORTS : "pre-submission immutable report"
  BOMB_ROOM_REPORTS ||--o{ BOMB_ROOM_REPORT_EVIDENCE : "selected photo versions"
  BOMB_ROOM_REPORTS ||--o| BOMB_ROOM_REPORT_SEALS : "locked to one submission"
  BOMB_ROOM_REPORT_SEALS ||--o| BOMB_ROOM_DECISIONS : "one admin predecision"
  CLEANING_SUBMISSIONS ||--o| INSPECTION_DECISIONS : "one final decision"
  INSPECTION_DECISIONS ||--o| CLEANING_TARGETS : "rejected reclean provenance"
  CLEANING_SUBMISSIONS ||--o| EARNINGS : "approved original work only"
```

- `private.bomb_room_reports/evidence/seals/decisions`는 RLS와 direct DML revoke가 적용된 append-only 원장이다. 신고는 정확한 본인 attempt와 selected verified photo version 1~20개를 묶고, 최초 full submission에서 한 번 seal된 memo/evidence를 다른 submission version으로 이동하지 않는다.
- submission current pointer는 attempt별 revision CAS다. field completion만으로 제출/검수/earning은 생기지 않으며, 필수 current photo가 하나라도 누락·pending·failed·expired·purged면 새 제출을 거부한다. 일반 재제출은 과거 version/photo bindings를 immutable history로 남긴다.
- 관리자 검수 queue/detail은 current `inspection_pending`만 사용한다. queue의 roomNumber는 target/live room이 아니라 notified assignment snapshot에서 가져오며, sealed photo ID/slot/version 외 provider locator/hash/file name과 PIN/PII/request hash/raw state는 반환하지 않는다.
- stale current review와 bomb 선판정은 `STALE_VERSION`으로 실패한다. 최종 approve/reject, notification/outbox/audit, earning 또는 reclean 생성은 한 transaction이며 receipt lock과 unique provenance로 동시 재시도를 exactly-once 처리한다.
- 승인 earning은 유상 원청소에만 submission/entitlement identity로 한 건이며 approved bomb bonus는 frozen base와 같다(0원 base도 0원 provenance 허용). 반려는 earning 없이 원 attempt/submission/decision·원 maid에 묶인 0원 `inspection_reclean` target과 notified assignment를 만든다. attempt 생성은 기존 #28 activation만 소유한다. 원 maid 수행 불가 예외에서는 기존 0원 target/assignment를 취소 이력으로 종료하고 원 유상 fee/template snapshot의 별도 ordinary replacement target을 만든다. 새 담당자는 replacement의 일반 완료·검수·earning 규칙을 사용하며 원 담당자의 미완료 earning은 생성하지 않는다.
- checkout completion은 root target status만 신뢰하지 않는다. `completion_submission_id`에서 승인된 terminal descendant를 recursive reclean chain으로 증명하며, 새 completed obligation에 NULL submission proof를 허용하지 않는다.

### #27 시작 전 취소 요청 원장

```mermaid
erDiagram
  CLEANING_TARGETS ||--o{ ASSIGNMENT_CHANGE_REQUESTS : "대상"
  CLEANING_ASSIGNMENTS ||--o{ ASSIGNMENT_CHANGE_REQUESTS : "불변 source revision"
  PROFILES ||--o{ ASSIGNMENT_CHANGE_REQUESTS : "요청 maid / 결정 admin"
  ASSIGNMENT_CHANGE_REQUESTS {
    uuid id PK
    uuid cleaning_target_id FK
    uuid assignment_id FK
    uuid maid_profile_id FK
    text request_type
    text reason_code
    text reason_detail
    text status
    bigint source_assignment_revision
    bigint source_target_assignment_version
    timestamptz requested_at
    uuid decided_by FK
    timestamptz decided_at
    text decision_reason_code
  }
```

- assignment/target/maid/revision 복합 FK, assignment당 pending 최대 1건. source와 terminal decision은 불변이고 DELETE 금지다.
- pending → approved/rejected 또는 source 종료 시 superseded. source stale 요청으로 새 assignment를 해제할 수 없다.
- RLS는 active admin 전체/maid 본인만, developer 0. 직접 INSERT/UPDATE/DELETE와 client RPC 실행은 차단한다.
- pre-start 변경/해제/요청/결정은 non-superseded attempt가 있으면 전부 거부한다. current assignment ID + target version CAS와 공통 잠금으로 activation 경합에서 한쪽만 성공한다.
- schedule 축소는 `manual_room_request + additional` 또는 `stayover_request + stayover`만 허용한다. stayover는 actual check-in된 active reservation과 target의 reservation/room 일치 및 checkout 이전 점유 구간을 재검증한다. 다른 source-kind 조합과 날짜 이동·창 확장은 거부한다.
- notified 변경/해제는 기존 notification을 보존/resolve하고 새 알림/outbox를 추가한다. draft에는 통보가 없다. reason detail은 audit/notification에 포함하지 않는다.
- request 조회는 31일/100건 상한과 requested_at/id cursor, maid/target/assignment/decider FK indexes를 사용한다.

## 6. 수익·주급·알림·감사

알림은 삭제하지 않으며 recipient/category/title/body/room/target/dedupe/group/action/발생·생성 시각을
수정하지 않는다. `read_at`은 본인 markRead command가 DB 시각으로 NULL에서 한 번만 채우고,
`resolved_at`은 기존 도메인 SECURITY DEFINER command가 NULL에서 한 번만 채운다. raw Data API는
SELECT/UPDATE를 제공하지 않으며 RLS도 관리자 포함 exact recipient만 허용한다. 알림함 index와 cursor는
`(recipient_profile_id,occurred_at DESC,id DESC)` 순서를 사용한다.

#109/#128/#264와 #308/#343의 dev 통합 typed 알림은 private event catalog의 59 event family/42 public category를 정본으로
삼는다. `source_entity_*`, actor, recipient capability, room/target, deep-link UUID를 생성 즉시
검증하고 exact terminal evidence만 actionable notice를 resolve한다. recipient별 logical event
dedupe와 그룹은 분리된다. `notification_groups`는 `(recipient,groupFamily,scope)`별 첫
event에 고정된 10분 half-open window와 비민감 UUID `groupId`를 보존한다.
inactive/임시 비밀번호/self-action도 inbox에는 남지만 typed delivery outbox에는 넣지 않는다.
`push_eligible`은 `requires_action`과 독립이며 informational 취소·회수·결정, 현장 완료, exact
예약/객실 card-impact 변경도 active 타 수신자에게 push할 수 있다. 상세 표는 [알림 이벤트 카탈로그](./NOTIFICATION_CATALOG.md)다.

#308 2차의 dev 통합 계약(PR #340)은 `private.cleaning_overdue_events`의 target UNIQUE와 원 업무 snapshot,
`cleaning_overdue_recipients`의 `(event_id,recipient_profile_id)` PK로 최초 지연과 수신자를 분리한다.
두 원장은 INSERT evidence 검증·UPDATE/DELETE 금지·FORCE RLS·raw grant deny이고,
deferred event/enrollment/notice/outbox trigger가 수신자별 정확히 한 inbox와 비자기 push intent를
같은 commit에서 요구한다. 별도 singleton cursor는 mutable 기술 projection이며 100건씩 회전한다.
알림은 informational history이고 업무 완료 뒤에도 원장·알림을 삭제하거나 다시 쌓지 않는다.

#345 source 후보는 신규 수신자의 outbox 시각만 기존 `enrolled_at`에 결합한다.
새 테이블이나 과거 이력 backfill은 없다. [검증·배포 상태](./CLEANING_OVERDUE_DELIVERY_CLOCK_345.md).

#308 3차의 dev 통합 계약(PR #340)은 새 테이블 없이 기존 attempt와 immutable `cleaning.attempt_started` 감사에
정상 청소 시작 알림을 결합한다. 관리자의 informational inbox와 비자기 push intent는
시작 상태/CAS/receipt와 동일 transaction에 추가하고 source-controlled writer의 원자성과
수신자별 logical dedupe를 재사용한다. 기존 알림·감사·배정 이력 backfill은 없다.
중복 start 감사는 새 writer가 거부하고 `audit_cleaning_started_entity_idx`의
attempt-keyed partial index로 조회한다. 기존 원장에 소급 UNIQUE 제약을 걸거나 삭제하지 않는다.

#308 6차의 dev 통합 계약(PR #340)은 기존 불변 폭탄방 신고·특이사항 신고·폭탄방 판정과 정확한 감사 evidence에
3개 counterpart family를 결합한다. 새 business table이나 공개 쓰기 권한은 없다.
기존 typed writer가 신고/판정 transaction 안에서 inbox와 비자기 push intent를 만들며
메모·사진 ID·원문을 알림에 복제하지 않는다. 과거 신고·판정 알림 backfill은 하지 않는다.

#110의 Web Push 구독은 `private.web_push_subscriptions` logical/current projection,
`web_push_subscription_revisions` immutable revision metadata,
`web_push_subscription_secrets` current AES-256-GCM envelope,
`web_push_subscription_events` 최소 lifecycle 및 `web_push_registration_limits`로 분리한다.
Auth session UUID는 metadata column에 평문 저장하지 않고 current encrypted envelope에만 포함해
후속 #111 claim이 send 직전 live session을 재검증할 수 있게 한다.
active endpoint digest는 전역 1개, `(profile,session digest)`는 1개이고 profile당 active 5개를
profile lock으로 직렬화한다. rotation/retire CAS 때 이전 secret은 같은 transaction에서 삭제되며
revision은 90일 metadata retention 대상이다. event에는 subscription UUID/reason/server time만 남는다.
모든 private table은 RLS와 raw grant deny이고 service-only RPC가 live Auth session을 다시 검증한다.

#112의 45번째 append-only migration은 `web_push_subscription_revisions.vapid_key_version`을 추가한다.
새 registration/rotation revision은 서버 current VAPID version을 같은 transaction에서 반드시 기록하고,
immutable guard가 이후 변경을 금지한다. 기존 revision의 NULL은 legacy-unbound provenance로 보존하며 current
version으로 backfill하거나 추측하지 않는다. delivery context는 exact target revision의 binding만 반환하고
NULL이면 `VAPID_KEY_UNBOUND` dead-letter로 push를 종결한다. 공개 config API는 key version, public P-256
point와 10분 actor/session-bound opaque proof만 노출한다. register는 proof가 인증한 key version을 immutable
revision과 request hash에 사용하며 current를 추측하지 않는다. private scalar, endpoint/envelope/session/digest는
계속 private 원장 밖으로 나오지 않는다.

#111은 immutable `notification_delivery_outbox`를 job intent로 보존하고
`notification_delivery_jobs` → exact `notification_delivery_targets` → append-only
`notification_delivery_attempts`/`notification_delivery_attempt_results` 및
`notification_delivery_permits`로 전송 상태와 외부 호출 경계를 분리한다. target은 최초 fanout 때의
subscription ID/version/revision을 바꾸지 않으며 secret envelope를 복제하지 않는다. mutable job/target은
terminal resurrection과 임의 DELETE가 금지되고, append-only attempt/result/event는 terminal 후 90일
bounded purge RPC만 허용한다. heartbeat는 비민감 포화 count와 safe reason만 저장한다.

#636은 메이드의 배정 추가·해제 알림을 발행할 때 검증한 변경 방향과 예정 청소일을 같은 outbox 행에 기록한다. 한 행은 한 수신자의 한 객실을 가리킨다. 재시도는 해당 행의 날짜를 사용한다. 기존 행에는 요약을 소급해 채우지 않는다.

```mermaid
erDiagram
  CLEANING_SUBMISSIONS ||--o| EARNINGS : "승인 후 1회 적립"
  EARNINGS |o--o{ COMPLAINT_CASES : "해당 검수 건의 기존 원청소 수익"
  COMPLAINT_CASES ||--o{ COMPLAINT_DECISIONS : "판정·정정 version"
  COMPLAINT_CASES ||--o| COMPLAINT_MAID_RESPONSES : "최초 판정 1회 응답"
  COMPLAINT_CASES ||--o{ COMPLAINT_CASE_EVENTS : "수명주기 원장"
  COMPLAINT_CASES ||--o| COMPLAINT_COMPENSATION_DECISIONS : "재작업 확정"
  COMPLAINT_COMPENSATION_DECISIONS ||--|| CLEANING_TARGETS : "typed complaint reclean"
  COMPLAINT_COMPENSATION_DECISIONS ||--o| COMPENSATION_ENTITLEMENTS : "타 maid 승인 근거"
  COMPENSATION_ENTITLEMENTS ||--|| EARNINGS : "typed compensation source"
  PROFILES ||--o{ EARNINGS : "메이드 수익"
  PROFILES ||--o{ PAYROLL_CYCLES : "메이드별 주차"
  PAYROLL_CYCLES ||--o{ PAYROLL_ITEMS : "잠금 원장"
  EARNINGS ||--o{ PAYROLL_ITEMS : "지급 포함"
  PAYROLL_CYCLES ||--o{ PAYROLL_EVENTS : "지급 상태 이력"
  PAYROLL_CYCLES ||--o{ PAYROLL_ADJUSTMENTS : "완료 후 정정"
  PROFILES ||--o{ NOTIFICATIONS : "수신자"
  NOTIFICATION_EVENT_CATALOG ||--o{ NOTIFICATIONS : "typed event"
  NOTIFICATION_GROUPS ||--o{ NOTIFICATIONS : "fixed 10m group"
  NOTIFICATIONS ||--o| NOTIFICATION_DELIVERY_OUTBOX : "typed push input"
  NOTIFICATION_DELIVERY_OUTBOX ||--|| NOTIFICATION_DELIVERY_JOBS : "immutable intent companion"
  NOTIFICATION_DELIVERY_JOBS ||--o{ NOTIFICATION_DELIVERY_TARGETS : "first fanout snapshot"
  WEB_PUSH_SUBSCRIPTION_REVISIONS ||--o{ NOTIFICATION_DELIVERY_TARGETS : "exact revision binding"
  NOTIFICATION_DELIVERY_TARGETS ||--o{ NOTIFICATION_DELIVERY_ATTEMPTS : "max 8 fenced attempts"
  NOTIFICATION_DELIVERY_ATTEMPTS ||--o| NOTIFICATION_DELIVERY_PERMITS : "send linearization"
  NOTIFICATION_DELIVERY_ATTEMPTS ||--o| NOTIFICATION_DELIVERY_ATTEMPT_RESULTS : "provider-neutral result"
  PROFILES ||--o{ WEB_PUSH_SUBSCRIPTIONS : "own active max 5"
  WEB_PUSH_SUBSCRIPTIONS ||--o{ WEB_PUSH_SUBSCRIPTION_REVISIONS : "immutable CAS revisions"
  WEB_PUSH_SUBSCRIPTION_REVISIONS ||--o| WEB_PUSH_SUBSCRIPTION_SECRETS : "current encrypted envelope"
  WEB_PUSH_SUBSCRIPTIONS ||--o{ WEB_PUSH_SUBSCRIPTION_EVENTS : "minimal lifecycle"
  PROFILES ||--o{ AUDIT_EVENTS : "행위자"
  PROFILES ||--o{ ACTOR_ACTIVITY_EVENTS : "인증·권한·민감접근 행위자"
  PROFILES ||--o{ ACTOR_AUTHORIZATION_DENIAL_AGGREGATES : "권한 거부 집계 행위자"
  PROFILES ||--o{ SCHEDULER_INVOCATION_HEARTBEATS : "scheduler actor"
  PROFILES ||--o| DEVELOPER_DIAGNOSTIC_RATE_LIMITS : "진단 제한"

  EARNINGS {
    uuid id PK
    uuid earning_entitlement_id FK
    uuid compensation_entitlement_id FK
    uuid submission_id UK
    uuid maid_profile_id FK
    date earned_on
    int base_amount
    int bomb_room_bonus
  }
  COMPLAINT_CASES {
    uuid id PK
    uuid room_id FK
    uuid cleaning_target_id FK
    uuid cleaning_attempt_id FK
    uuid submission_id FK
    uuid inspection_decision_id FK
    uuid original_earning_id FK
    uuid maid_profile_id FK
    text category
    text status
    bigint version
    uuid current_decision_id FK
    uuid current_compensation_decision_id FK
  }
  COMPLAINT_DECISIONS {
    uuid id PK
    uuid complaint_case_id FK
    int decision_version
    uuid prior_decision_id FK
    text finding
    int penalty_score
    boolean rework_required
  }
  COMPLAINT_MAID_RESPONSES {
    uuid id PK
    uuid complaint_case_id FK,UK
    uuid decision_id FK
    text response_type
    text appeal_reason_code
  }
  COMPLAINT_CASE_EVENTS {
    bigint id PK
    uuid complaint_case_id FK
    text event_type
    bigint case_version
    text administrative_close_reason_code
  }
  COMPLAINT_COMPENSATION_DECISIONS {
    uuid id PK
    uuid complaint_case_id FK,UK
    uuid complaint_decision_id FK,UK
    uuid original_cleaning_target_id FK
    uuid rework_cleaning_target_id FK,UK
    uuid original_maid_profile_id FK
    uuid assignee_maid_profile_id FK
    int original_base_fee_snapshot
    int compensation_amount
    text currency
  }
  COMPENSATION_ENTITLEMENTS {
    uuid id PK
    uuid compensation_decision_id FK,UK
    uuid rework_cleaning_target_id FK,UK
    uuid maid_profile_id FK
    uuid cleaning_attempt_id FK,UK
    uuid submission_id FK,UK
    uuid inspection_decision_id FK,UK
    int amount
  }
  PAYROLL_CYCLES {
    uuid id PK
    uuid maid_profile_id FK
    date week_start
    text status
    int locked_amount
    bigint version
  }
  PAYROLL_ITEMS {
    uuid id PK
    uuid payroll_cycle_id FK
    uuid earning_id FK,UK
    uuid maid_profile_id FK
    int locked_amount
  }
  PAYROLL_EVENTS {
    bigint id PK
    uuid payroll_cycle_id FK
    text event_type
    uuid actor_profile_id FK
  }
  PAYROLL_ADJUSTMENTS {
    uuid id PK
    uuid payroll_cycle_id FK
    int amount
    text reason_code
  }
  NOTIFICATIONS {
    uuid id PK
    uuid recipient_profile_id FK
    text category
    text event_family FK
    text source_entity_kind
    text source_entity_id
    text deep_link_kind
    uuid deep_link_entity_id
    uuid notification_group_id FK
    timestamptz read_at
    timestamptz resolved_at
  }
  NOTIFICATION_EVENT_CATALOG {
    text event_family PK
    text category
    text recipient_capability
    text resolver_kind
  }
  NOTIFICATION_GROUPS {
    uuid id PK
    uuid recipient_profile_id FK
    text group_family
    uuid scope_id
    timestamptz started_at
    timestamptz ends_at
  }
  NOTIFICATION_DELIVERY_OUTBOX {
    uuid id PK
    uuid notification_id FK
    text event_family FK
    text delivery_status
  }
  AUDIT_EVENTS {
    uuid id PK
    uuid actor_profile_id FK
    text event_type
    text entity_type
    uuid entity_id
    text idempotency_key UK
  }
  ACTOR_ACTIVITY_EVENTS {
    uuid id PK
    uuid actor_profile_id FK
    text actor_role_snapshot
    text category
    text event_type
    text outcome
    text source
    text reason_code
    text request_id
    timestamptz occurred_at
    timestamptz recorded_at
  }
  ACTOR_ACTIVITY_AGGREGATES {
    uuid id PK
    timestamptz bucket_started_at
    text event_type
    int occurrence_count
    timestamptz last_occurred_at
  }
  ACTOR_AUTHORIZATION_DENIAL_AGGREGATES {
    uuid id PK
    uuid actor_profile_id FK
    text actor_role_snapshot
    text source
    text reason_code
    timestamptz bucket_started_at
    int occurrence_count
    timestamptz first_occurred_at
    timestamptz last_occurred_at
  }
  SCHEDULER_INVOCATION_HEARTBEATS {
    text invocation_key PK
    timestamptz scheduled_at
    uuid actor_profile_id FK
    text status
    int transition_count
    int attempt_count
    timestamptz last_completed_at
  }
  DEVELOPER_DIAGNOSTIC_RATE_LIMITS {
    uuid actor_profile_id PK,FK
    timestamptz window_started_at
    int attempt_count
  }
```

- `payroll_items`는 cycle이 `OPEN`인 잠금 transaction에서만 추가하며 earning의 `earned_on`이 cycle의 월요일 시작 7일 구간에 속해야 한다.
- #96 조회는 `earnings(maid_profile_id, earned_on, id) INCLUDE(total_amount)` index와 source-controlled 오름차순 keyset을 사용한다. cycle page는 최대 10, nested preview는 각 10, 상세 item/lateEarning page는 최대 50이며 DB RPC가 상한을 독립 강제한다. count/amount는 preview가 아니라 전체 집합의 정확한 값이다.
- cycle이 `PAYING`에 진입한 뒤에는 item membership과 잠금 금액·행위자·시각 snapshot을 임의로 바꿀 수 없다. 외부 송금이 없음을 확인한 `PAYING/CHECK → OPEN`은 사유·행위자·시각과 CAS version을 기록하면서 lock metadata만 해제하며 candidate item은 유지한다. `PAID` snapshot은 되돌려 쓰지 않는다.
- scheduler heartbeat, developer 진단 제한, actor activity 원본은 `private` 운영 projection 상태다. Data API table 권한을 주지 않고 service-role도 원본 table을 직접 읽지 않으며, exact developer/admin 검증을 포함한 app-owned RPC로만 기록·조회한다.
- developer 감사 API는 `audit_events`의 raw JSON을 반환하지 않고 account·availability·reservation·cleaning·room domain event allowlist의 필드별 projection만 최대 31일·100건 cursor pagination으로 반환한다.
- 로그인·민감접근은 domain audit과 분리해 `actor_activity_events`에 append하며 저장 request ID는 server-generated UUID v4만 허용한다. unknown login 실패는 로그인 ID·IP·HMAC 없이 `actor_activity_aggregates`의 분 단위 한 row로, 권한거부는 `(actor, source, reason, UTC minute)`별 `actor_authorization_denial_aggregates` 한 row로 유지하고 두 count 모두 600에서 포화한다.

`20260909215829_payroll_bounded_pagination.sql`은 #93까지의 35개 migration을 수정하지 않는 36번째
append-only feature migration이다. 새 table/column은 만들지 않고 earnings 조회 index와 bounded
service-role projection RPC만 추가·교체한다. production/recovery 적용 상태는 이 source 변경과 별개다.

`20260910003054_complaint_lifecycle.sql`은 기존 36개 migration을 수정하지 않는 37번째 append-only feature
migration이다. complaint source identity 7개는 모두 실제 FK이며 임의 polymorphic UUID를 사용하지 않는다.
#649에서 검수 결정 기반 접수를 추가한다. 검수한 원청소·재청소 모두 선택할 수 있고 원청소 수익 참조는 선택적이다. 기존 수익 ID 경로는 승인된 원청소 수익과 제출의 연결을 검증한다. case만 CAS projection으로
갱신하고 decision/maid response/event는 불변이다. 공개 table은 RLS를 켜고 SELECT에도 동일 사용자의 live
`auth.sessions` JWT session을 요구하며 authenticated direct write와 privileged RPC 실행을 막고 app-owned
service-role RPC만 command를 수행한다.

#343의 PR #346으로 dev에 통합된 92번째 append-only migration은 이 원장과 최초 판정 응답 기준을 보존하면서
private `complaint_response_attention_events`·`complaint_response_attention_recipients`를 추가한다.
최초/current decision·case version·room·target의 typed FK를 고정한 사건당 최초 evidence,
evidence/수신자별 immutable enrollment와 typed notification/outbox를 원자 commit한다.
별도 private singleton cursor는 최대 100건 공정 순회용 mutable 기술 projection이다.
미응답 현재 상태만 검사하며 응답/정정/종결 권한이나 과거 원장은 변경하지 않는다.
raw client/table 접근을 금지하고 [검증·배포 경계](./COMPLAINT_RESPONSE_ATTENTION.md)를 따른다.

`20260910035941_complaint_compensation_earning.sql`은 기존 37개 migration을 수정하지 않는 38번째
append-only feature migration이다. `post_approval_complaint_reclean`은 최초 검수 반려의
`inspection_reclean`과 섞이지 않으며 confirmed current complaint decision, 원 target/base fee, active assignee,
published reclean template, target/version/notified assignment revision을 한 admin CAS command로 고정한다.
server가 현재 점유·다음 check-in·기존 active target·maid availability를 이용해 안전한 당일 접근 창을 증명하지
못하면 materialize 전체가 실패하고 client schedule은 받지 않는다. 같은 maid는 amount 0 decision만 남기고
entitlement/earning을 만들지 않는다. 다른 maid는 현장 완료와 current submission 승인 뒤 0원도 포함해 exact
typed `compensation_entitlements`와 `earnings.compensation_entitlement_id`를 각각 한 건 만든다. earnings의
원청소/보상 FK exactly-one CHECK는 기존 원청소 identity를 backfill 없이 보존한다. pre-start semantic correction은
ghost assignment를 남기지 않도록 차단하고 penalty-only correction은 실행 가능하다. 시작 뒤 correction은
operational source decision을 덮어쓰지 않으며 admin projection이 current/source divergence를 표시한다. raw
compensation decision Data API는 live-session business admin만 읽고 maid projection은 서로의 profile ID와
타인의 보상액을 숨긴다. 이 source 후보는 production/main/recovery에 적용되지 않았다.

`20260910071812_payroll_adjustments.sql`은 기존 38개 migration을 수정하지 않는 39번째 append-only feature
migration이다. maid별 `payroll_adjustment_books` CAS가 signed correction/reversal/late carry 순서를 고정하고,
`payroll_adjustments`의 five-way typed source CHECK와 unique reversal/late source가 임의 polymorphic provenance와
중복을 막는다. reversal은 source 전액의 exact inverse이며 root earning 누적액은 0 미만이 될 수 없다.

`payroll_adjustment_items`와 기존 earning item은 OPEN cycle이 claim한 immutable snapshot이다.
`payroll_offset_settlements`는 net 0 이하 candidate를 payment event 없이 경제적으로 동결하고,
`payroll_residual_carries`/`payroll_carry_items`는 음수 크기를 바로 다음 KST 주차로 한 칸씩 exactly-once 전달한다.
net 0에는 carry row가 없다. PAID/offset-settled cycle의 late earning은 unique `late_carried_earning_id`를 가진
positive adjustment로 다음 주차에만 옮기며 원 earning은 보존되고 다시 payroll item으로 claim되지 않는다.
여섯 public table 모두 authenticated SELECT에 live session과 admin/maid-self를 요구하고 direct DML 및
service-role raw table 권한은 없다. production/main/recovery 적용 상태와 무관한 source 후보 schema다.

`20260910114525_payroll_payment_results.sql`은 기존 39개 migration을 수정하지 않는 40번째 append-only
feature migration이다. `payroll_payment_attempts`는 기존 `payment_started` event와 cycle/maid/version/locked
amount/actor/time을 실제 FK와 trigger로 일치시키며, OPEN 복귀 뒤 다음 start는 증가하는 attempt identity를
만든다. 기존 event는 attempt까지만 deterministic backfill하고 증명되지 않은 과거 CHECK/PAID result는 만들지
않는다.

`payroll_payment_results`는 CHECK, PAID, NO_TRANSFER_CONFIRMED reopen을 immutable typed result로 보존한다.
PAID amount는 attempt의 양수 locked snapshot과 정확히 같고 `paid_at`은 server time이며 PAID cycle과 evidence는
수정·삭제·reopen할 수 없다. `bank_transfer` reference는 엄격한 ASCII allowlist를 uppercase canonicalize해
method와 함께 전역 unique로 묶는다. raw table은 live-session business admin만 읽고 maid/developer safe
projection에는 reference와 cross-maid amount를 노출하지 않는다. production/main/recovery 적용 상태와 무관한
source 후보 schema다.

## 7. Supabase Free Plan 전용 운영 기준

### #29/#231 historical duration policy (retired decision input)

`profiles`의 관리자 생성자·확정자는 `assignment_duration_policy_versions`의 FK로 보존한다.
정책은 target/assignment에 새 write pointer를 추가하지 않는다. #231 이후 이 원장은 과거 이력만
보존하며 신규 Preview 응답·fingerprint·배정 판단의 입력이 아니다. 실제 배정 snapshot 저장은 #25/#26 책임이다.

- `id`, 양수 unique `version`, `status = draft | confirmed | retired`
- `standard_minutes`, `premium_minutes`, `ocean_premium_minutes`, `ocean_family_minutes`: 모두 양수
- `created_by/created_at`, `confirmed_by/confirmed_at`; confirmed/retired는 확정자·시각 필수
- confirmed partial unique index로 현재 확정 정책 최대 한 건, FK 자식 index 두 개
- RLS 활성화·직접 SELECT/DML revoke; 관리자용 과거 read RPC만 허용하고 confirm RPC는 retired 오류
- 기존 값 immutable, DELETE 금지; 기존 confirmed의 retired 전환 외 UPDATE 금지
- fresh confirmed 0건 허용, 55/65/70/80 seed 없음, preview DML 0

초기 DDL은 `20260907143843_assignment_preview_duration_policy.sql`, 폐기 전환은 append-only
`20260920094931_retire_assignment_duration_policy.sql`이다. 과거 row·audit·receipt는 수정하지 않는다.

2026-08-25 기준 공식 Free Plan 범위 안에서만 사용한다.

| 항목 | Free 한도 | 이 프로젝트 기준 |
|---|---:|---|
| 활성 프로젝트 | 최대 2개 | 운영 1개 + 최신 논리 백업 복구검증 1개, 유료 DB 브랜치 미사용 |
| Auth | 총 사용자 무제한, 월 활성 사용자 50,000명 | 관리자·메이드 수를 앱에서 고정하지 않음 |
| Database | 프로젝트당 500MB | 400MB 경고, 감사 JSON 크기 제한, 불필요한 중복 스냅샷 금지 |
| Storage | 조직당 1GB | 사진 파일 미사용, DB에는 Google Drive 메타데이터만 저장 |
| Egress | 5GB + cached 5GB | 사진 파일이 Data API·Storage를 통과하지 않으므로 사진 egress 미사용 |
| Realtime | 월 200만 메시지, 동시 200연결 | MVP 핵심 경로에는 미사용, 필요 화면만 제한 구독 |
| Edge Functions | 월 500,000회 | 초기 백엔드는 Fastify 서버 사용, 정리 작업만 필요 시 검토 |

새 source 후보는 스마트폰 원본 JPEG/WebP/HEIC/HEIF(최대 5MiB·12MP/5000px)를 API에 전송하고 서버가 방향 보정·EXIF 제거·축소/재인코딩 후 **최대 300KiB(307,200바이트)** JPEG/WebP만 저장한다. 백엔드는 `room-management-system-photos/YYYY-MM-DD/객실번호` 폴더를 찾아 만들고 비공개 Google Drive에 업로드한다. 날짜는 서비스 표준 시간대인 KST의 업로드 날짜다. #383 사용자 결정에 따라 새 v9 저장 이름은 `YYYY-MM-DD_일반방|폭탄방|특이사항_호실_번호.jpg|webp`이며 private 불변 이름 binding과 서버 고유 순번으로 재시도·중복을 구분한다. 기존/이미 예약된 UUID 이름은 유지하고 수행 회차·슬롯·사진 UUID 관계는 DB에서 계속 검증한다. Drive OAuth 토큰은 브라우저에 주지 않는다.

현재 121개 객실을 모두 하루에 한 번 청소하면 v8 필수 슬롯(8·9·11·13장)은 하루 1,233장이다. 모든 객실의 선택 `extra-proof`를 10장까지 채운 상한은 하루 2,443장, 7일 약 **4.89GiB**다. 모든 객실에 가장 큰 타입의 필수 13장과 선택 10장을 적용한 보수적 상한은 하루 2,783장, 7일 약 **5.57GiB**다. Google 개인 계정 기본 15GB는 Gmail·Drive·Google Photos 공유 용량이므로 전용 운영 계정을 쓰고 10GB에서 경고, 12GB에서 신규 업로드 차단과 관리자 알림을 적용한다.

legacy `purge_after`는 기존 이력으로 남지만 삭제 판단은 도메인별 `expires_at`을 사용한다. 청소 제출은 final decision+168시간, 이슈·컴플레인·중단/충돌 증빙은 해결/종결+180일, true orphan은 uploadedAt+30일이다. worker는 만료 레코드를 잠그고 Drive `files.delete`를 호출하며 성공/404를 `purged`로 멱등 완료한다. 메타데이터·해시·검수 결과는 영구 감사 근거로 유지한다. 상세 규칙은 [사진 저장 운영안](./PHOTO_STORAGE.md)을 따른다.

Free 프로젝트는 낮은 활동이 7일 이어지면 일시 정지될 수 있고 공식 일일 백업 보장·PITR·DB branching·SLA가 없다. 마이그레이션 정본은 Git에 보관하고, 두 번째 Free 프로젝트에는 주기적으로 최신 논리 백업을 복원해 실제 복구 가능성을 검증한다. 구체적인 절차는 [백업·복구 운영안](./BACKUP_AND_RECOVERY.md)을 따른다.

공식 근거:

- [Supabase Pricing](https://supabase.com/pricing)
- [Supabase billing guide](https://supabase.com/docs/guides/platform/billing-on-supabase)
- [Supabase Free project pausing](https://supabase.com/docs/guides/platform/free-project-pausing)
- [Supabase Storage usage](https://supabase.com/docs/guides/platform/manage-your-usage/storage-size)
- [Google 계정 저장용량](https://support.google.com/drive/answer/6374270?hl=ko)
- [Google Drive 폴더 생성과 parents](https://developers.google.com/workspace/drive/api/guides/folder)
- [Google Drive 파일 영구삭제](https://developers.google.com/workspace/drive/api/guides/delete)

## 8. 무료 ERD 사이트에서 확인하기

전체 상세 스키마는 [`room-management-system.dbml`](./room-management-system.dbml)에 있다.

1. [dbdiagram.io](https://dbdiagram.io/)에서 새 다이어그램을 만든다.
2. `room-management-system.dbml` 내용을 붙여 넣는다.
3. 관계선을 이동해 원하는 배치로 정리하고 PNG/PDF로 내보낸다.

위 Mermaid 블록은 [Mermaid Live Editor](https://mermaid.live/edit)에서도 바로 확인할 수 있다.

## 9. 이후 반영 순서

### #85 개발 소스: 168시간 purge·orphan 보상·폴더 retirement

`20260908195510_photo_purge_reconciliation.sql`은 기존 32개 migration 뒤에 추가하는 feature migration이며 production 적용을 뜻하지 않는다.

```mermaid
erDiagram
  photo_provider_objects ||--o| photo_purge_jobs : "accepted retention"
  photo_upload_operations ||--o| photo_orphan_purge_jobs : "never-accepted compensation"
  photo_drive_folder_identities ||--o| photo_folder_purge_jobs : "durable retirement"
  photo_upload_operations ||--o| photo_drive_folder_bindings : "reserve-to-identity barrier"
  photo_purge_jobs ||--o{ photo_cleanup_events : "immutable lifecycle"
```

- #85의 accepted `uploaded_at + 168 hours` clock은 legacy production 기록이다. Stage 1 candidate는 accepted object를 domain retention record로 backfill하고 최종 inspection/사건 종결 anchor를 authoritative하게 사용한다. historical submission은 current pointer와 무관하게 자체 final decision clock을 유지하며, provider DELETE는 exact fence/claim/expiry permit 뒤에만 시작한다. never-accepted provider candidate 보상 ledger는 계속 분리한다.
- 기존 및 신규 upload operation은 exact room-folder binding을 가진다. retirement가 시작되면 reserve/provider-success/finalize가 fail-closed하며, pending upload state 또는 identity가 있으면 folder retirement를 시작할 수 없다.
- Drive 삭제 `204/404`만 terminal success다. raw locator는 terminal settle 때 제거하고 private SHA-256 tombstone과 append-only cleanup event를 남긴다.
- room 폴더를 먼저 확인·삭제하고 모든 child가 terminal일 때 date 폴더를 처리한다. provider list emptiness만을 DB authority로 사용하지 않는다.
- private 원장에는 RLS가 켜져 있고 Data API/direct write grant가 없다. worker RPC는 fixed search path와 service-role-only EXECUTE를 사용한다.

### #84 개발 소스: 디코딩 전 admission·Drive identity·사진 열람

`20260908180643_photo_drive_upload_read.sql`은 기존 31개 migration 뒤에 추가한다.
실제 Google/OAuth 연결이나 production 적용을 의미하지 않는다.

```mermaid
erDiagram
  profiles ||--o{ photo_upload_admissions : "pre-decode ownership and CAS"
  profiles ||--o| photo_upload_admission_limits : "bounded decode admission"
  photo_upload_admissions ||--o| photo_upload_admission_bindings : "immutable quota reservation"
  photo_drive_folder_identities ||--o{ photo_drive_folder_identities : "date parent to room scope"
  photo_upload_operations ||--o| photo_upload_admission_bindings : "one validated operation"
  photo_provider_objects ||--o| photo_drive_identities : "pre-generated ID before create"
```

- 5개 새 private table은 RLS/no direct grants다. 기존 #83 public primitive의 service EXECUTE를 회수하고
  admission-bound wrapper와 service-only private provider/read context만 연다. 내부 locator context를 HTTP DTO로 전달하지 않는다.
- admission은 현재 actor/session/capability·attempt/assignment/slot/photo CAS를 검증한 뒤 본문 decoding 전에
  307,200 bytes를 예약한다. 같은 scoped digest는 같은 reservation이며, 호출마다 actor 30/min 포화 counter를 소비한다.
  미연결 admission 5분·slot 1/actor 8 in-flight는 CPU/용량 기술 상한이고 2h/24h 제품 capability와 별개다.
- singleton quota는 `about.storageQuota.usage` 전체 계정 사용량, refresh 요청 시작 시각과 revision을 보존한다.
  60초 이상 지난/unknown snapshot은 차단한다. 시작 순서가 뒤집힌 응답은 최신 projection을 덮지 못한다.
  전체 사용량 + 미반영 pending bytes가 decimal 10,000,000,000 이상이면 경고, 12,000,000,000 이상이면 신규 업로드 차단이다.
- accepted도 refresh 시작 **이전** Google 생성 시각과 DB의 최초 provider-success 관측 event가 모두 확인되어
  관측 usage에 흡수되기 전에는 예약 용량을 유지한다. 응답 유실 뒤 늦게 기록된 성공은 오래된 quota snapshot에서 차감하지 않는다.
  timeout/unknown/lease 만료로 공간을 반환하지 않는다. 미연결 admission 만료는 외부 호출이 불가능했던 경우만 해제하며,
  verified compensation 완료는 삭제 증거로 해제한다. 따라서 accepted 직후 quota snapshot 갱신 전 undercount가 없다.
- Drive `files.generateIds` 결과와 검증된 부모 folder ID는 object/operation에 불변 연결하고 파일 ID 전역 unique를 강제한다.
  날짜·객실 폴더도 private registry의 `(upload_date, scope_room_number)` unique로 후보 ID를 create 전에 예약한다.
  date scope는 빈 객실 키와 root parent, room scope는 같은 날짜 date winner를 FK·검증으로 연결한다.
  서로 다른 worker/candidate는 동일 winner만 받아 사용하며 losing ID는 Drive create에 사용하지 않는다.
  파일 identity는 해당 날짜·객실 registry winner에만 연결한다. registry UPDATE/DELETE와 Data API 직접 접근은 금지한다.
  ID 예약은 uploaded 상태가 아니다. 실제 provider 최초 `createdTime`을 `uploaded_at`으로 기록하고 409/retry에도 시각을 교체하지 않는다.
  예약한 `upload_date`와 실제 `createdTime`의 KST 날짜가 다르면 finalize를 거부한다. 자정 교차로 생긴 known candidate는
  불변 ID·폴더·시각을 유지한 채 fenced reconciliation/compensation으로만 종료하며 사진 acceptance를 만들지 않는다.
- 사진 read는 app photo ID를 입력해 accepted·verified·미만료·미삭제를 검사한다. exact active business admin 또는
  현재 통보된 assignment/attempt를 소유한 active maid만 허용하며, old revision/interrupted/upload-only read는 차단한다.
  current pointer clear/replace는 미만료 accepted 과거 사진 version 자체를 삭제하지 않는다. auth session도 매 요청 다시 검사한다.

### #83 개발 소스: 사진 업로드 작업·provider identity

`20260908170714_photo_storage_operations.sql`은 기존 30개 migration 뒤의 개발 전용 변경이다.
실제 Drive HTTP/OAuth, 업로드·열람 route, 7일 purge worker와 production 적용을 포함하지 않는다.

```mermaid
erDiagram
  cleaning_attempts ||--o{ photo_upload_operations : "own revision and slot CAS"
  target_photo_slot_snapshots ||--o{ photo_upload_operations : "frozen slot"
  photo_upload_operations ||--|| photo_provider_objects : "one stable candidate"
  photo_upload_operations ||--|| photo_upload_states : "current fenced state"
  photo_upload_operations ||--o{ photo_upload_events : "append-only transitions"
  photo_upload_operations ||--o| photo_upload_acceptances : "ever accepted"
  photo_provider_objects ||--o| photo_upload_acceptances : "never rebound"
  attempt_photo_versions ||--o| photo_upload_acceptances : "verified evidence"
  profiles ||--o| photo_upload_rate_limits : "bounded minute counter"
```

- private/RLS/no direct grants. 좁은 service-only RPC가 actor/session/capability와 버전을 재검증한다.
- operation의 `(actor,photo.upload,key digest)` unique와 별도 canonical request hash는 불변이며 원문 key를 보존하지 않는다.
- provider locator는 private 객체 row에만 존재하고 provider 전체 unique다. operation당 candidate는 하나이며 claim마다 복제하지 않는다.
- 성공 clock/metadata는 write-once다. `purge_after = uploaded_at + 168h`; retry나 재제출이 만료를 연장하지 않는다.
- acceptance는 current pointer와 다른 불변 이력이다. 인계/교체/clear/계정폐기로 accepted를 compensation 대상으로 재분류하지 않는다.
- finalization과 reconciliation은 같은 domain/state/object lock으로 직렬화한다. unknown은 삭제 불가,
  never-accepted known candidate를 terminal compensation fence로 닫은 경우에만 삭제 후보로 반환한다.
- claim digest와 monotonic fence를 함께 확인한다. slot provider-call in-flight 1 / actor 같은 in-flight 8 / 신규 작업 30/min /
  lease 5분·최대8회는 기술 상한이며 2h/24h 사용자 capability와 별개다. raw claim/session은 공개 projection에 없다.
- `photo.upload_accepted` audit는 photo/attempt/target/slot ID와 version/시각만 allowlist projection한다.
  외부 실패나 DB 응답 유실을 audit 성공으로 위장하지 않으며 물리 완료/제출/검수/수익 상태를 변경하지 않는다.

### #7C 개발 소스: Offline v1 lease / quarantine

`20260908144558_attempt_offline_lease_quarantine.sql`은 기존 28개 migration 뒤에
추가하는 개발 schema이며 운영/recovery 적용이나 Cron 활성화를 의미하지 않는다.

```mermaid
erDiagram
  cleaning_attempts ||--o| offline_work_leases : "online start only"
  offline_work_leases ||--o| offline_work_lease_revocations : "revoked"
  offline_work_leases ||--o| offline_completion_events : "one canonical completion"
  offline_completion_events ||--o| offline_event_resolutions : "one final decision"
  offline_event_resolutions ||--|{ audit_events : "logical provenance, no FK"
```

- 네 raw table은 모두 private/RLS/no direct grants다. 고정 search_path의 service-only
  RPC가 최신 Auth session·actor·ownership·CAS를 검사한다. session UUID는 저장하지 않는다.
- work lease는 온라인 `start-with-lease`와 원자 발급한다. 기존 PIN lease/limited capability와
  별개이며 `attempt_id` UNIQUE로 request key를 바꿔도 TTL을 연장하지 않는다.
- 실행 lease는 `[issued_at, issued_at+2h)`이고 모든 metadata/replay 최종선은 서버가 정한
  `issued_at+90d`다. 늦은 접수·다른 UUID·관리자 결정으로 보존 기간을 연장하지 않는다.
- `offline_completion_events`의 `(actor_profile_id,event_id)` UNIQUE와 `lease_id` UNIQUE가
  중복 적용 및 UUID 교체 공격을 막는다. unknown/다른 소유자 lease는 원장 없이 거절한다.
- 정상 completion만 검증된 normalized 시각으로 물리 완료와 audit를 원자 기록한다.
  known expired/revoked 또는 clock/KST 충돌은 quarantine하며 재전송으로 자동 승격하지 않는다.
- 관리자는 `record_only` / `reject_effect` / `correction_link` 중 최종 결정을 한 번 기록한다.
  correction은 현재 동일 담당·current notified assignment·in_progress·CAS·source identity와
  검증 가능한 원 normalized 시각을 다시 확인한다. 자유 `correctedAt`이나 종료/인계 회차 복구는 없다.
  검수/room-ready/submission/earning은 생성하지 않는다.
- 이벤트 원 UUID/client 시각/offset/hash/응답은 영구 command receipt나 audit에 복제하지 않는다.
  별도 audit에는 서버 생성 quarantine ID와 고정 resolution만 남겨 보정 provenance를 유지한다.
  위 audit 연결은 실제 FK가 아닌 논리 provenance다. 모든 resolution은 결정 audit 하나를 만들고,
  correction은 별도의 `cleaning.field_completed` 업무 audit도 같은 transaction에 추가한다.
- bounded purger는 만료 lease 최대 100건의 종속 metadata 묶음만 FK 순서로 정리한다.
  일반 원장/audit에는 DELETE가 없고 unexpired metadata 삭제도 차단한다. purge 뒤 과거 lease는
  unknown reject, 이미 시작된 attempt의 새 lease 발급도 금지라 이벤트를 다시 실행할 수 없다.

### #7B 개발 소스: 중단·인계와 제한 권한

`20260908123214_attempt_handover_limited_capability.sql`은 기존 27개 migration을
수정하지 않는 후속 schema다. 운영/recovery 적용을 의미하지 않는다.

- `profiles.account_lifecycle_version`: 역할/상태 변경 CAS. trigger가 증가시키며 일반 로그인 권한을 확장하지 않는다.
- `private.attempt_capability_grants`: profile/attempt/assignment revision/action/발급·만료 시각을 고정한다.
  `(attempt_id, kind)` UNIQUE로 같은 업무에 다른 명령 키를 써도 2시간/24시간을 연장하지 못한다.
- `private.attempt_capability_revocations`: 완료·인계·계정 변경에 따른 영구 회수 원장. UPDATE/DELETE 금지.
- `private.attempt_handover_events`: 같은 target의 old interrupted → new scheduled 관계를 보존한다.
  이전 담당/시작/증빙 snapshot은 수정하지 않으며, 승인된 인계 이력만 current-work 판단에서 제외한다.
  실제 후속 회차와 원장 없는 interrupted는 계속 차단한다.
- 한 건 마무리는 `deactivation_pending` + `finish_current(2h)`이고, 실제 완료는
  `field_completed` + `upload_only` + `upload_submit(24h)`로 원자 전환한다.
- 일반 인계는 이전 메이드 계정을 active로 유지한다. 명시적인 비활성화 선택 또는 기존 pending일 때만
  upload_only로 전환한다. 이전 interrupted 회차에는 `evidence_upload(24h)`만 있어 전체 제출 권한은 없다.
- 원장은 private/RLS/no direct grants이며 service-owned RPC만 사용한다. Auth session ID는 검증 인자로만
  사용하고 원장·감사·receipt·응답에 저장하지 않는다. 제한 경로도 최신 역할/상태·session·ownership·만료를 재검증한다.
- 만료된 미착수 scheduled는 관리자 명령에서만 superseded 보존 후 다음날 재계획한다.
  source 검증 실패는 전체 rollback이며 reclean 원담당 불변, NULL due 보존, 실제 점유와 다음 입실 경계를 유지한다.
- 사진 실업로드/제출·offline lease/PIN은 여기서 구현하지 않는다. capability 권한 계약과 실제 구현을 구분한다.

### #133 source/dev 완료, release pending: 자동 checkout 후 퇴실 미진행 사건

`20260913141655_checkout_not_completed_incident_workflow.sql`은 기존 53개 migration을 수정하지 않는
54번째 append-only feature migration이다.

```mermaid
erDiagram
  reservations ||--o{ checkout_presence_incidents : "reported after auto checkout"
  checkout_cleaning_obligations ||--o{ checkout_presence_incidents : "frozen materialized target"
  cleaning_targets ||--o{ checkout_presence_incidents : "same checkout identity"
  cleaning_assignments ||--o{ checkout_presence_incidents : "reported notified revision"
  cleaning_attempts ||--|| checkout_presence_incidents : "one incident per attempt"
  checkout_presence_incidents ||--o| checkout_presence_incident_decisions : "current immutable decision"
  profiles ||--o{ checkout_presence_incidents : "reporter"
  profiles ||--o{ checkout_presence_incident_decisions : "business admin"
```

- incident는 reservation/room/obligation/target/assignment/attempt/reporter와 각 version snapshot을 고정하며
  한 attempt에 한 건, 한 target에 open 한 건만 허용한다. resolved projection pointer만 전진할 수 있으며
  decision row와 과거 업무 이력은 UPDATE/DELETE할 수 없다.
- open incident는 실행·PIN·offline·submission·inspection·일반 assignment/reservation 전이를 각 guard에서
  차단한다. raw table은 live-session RLS를 통과한 관련 maid와 business admin만 읽을 수 있고 service-owned
  mutation은 고정 search path의 helper로 raw Data API grant 없이 검사한다.
- 신고는 lease/capability revoke, audit, 모든 active/password-complete admin notification/outbox와 원자적이다.
  결정은 기존 target을 재사용하고 새 current assignment 및 필요 시 새 scheduled attempt를 만들며 과거
  assignment/attempt는 보존한다. 연장은 occupancy resumed 이력을 추가하고 중단 작업의 earning·벌점은 0이다.
- command lock은 global reservation advisory → scoped receipt → domain row 순서이며 report/decision replay와
  상반 결정은 stable domain conflict로 수렴한다. #133 통합 당시 기준은
  `main@e3397e00e5538871d80610c9f0c7ab88535d7be0`과 production 54 migrations였고, 현재 운영 기준은
  `main@6604b2215e06b9e9ebf0b3138e3716a000c57ddb` / 56 migrations다.

### #156 checkout template 운영 게시 — production 반영 완료

`20260914094126_cleaning_template_admin_api.sql`은 기존 54개 migration을 수정하지 않는 55번째 append-only
feature migration이다. `cleaning_template_versions`는 `(room_type_id,cleaning_kind,version)` 이력과 published
partial unique를 유지하며, publish command가 동일 타입/kind advisory lock 안에서 current expected version을
검사하고 이전 row를 retired로 전이한 뒤 v8+ 새 row를 추가한다. 기존 pre-A v7+ row와 frozen snapshot은 그대로 유효하다. `private.photo_template_slots`는 새 JSON의
정규화된 immutable row를 같은 transaction에서 materialize한다. 과거 `cleaning_targets.template_snapshot`은
current pointer를 다시 읽거나 backfill하지 않으므로 이후 게시에도 변하지 않는다. raw template table은 RLS를
활성화한 채 Data API policy/grant가 없고, service-only 조회/게시 RPC가 live session과 active/password-complete
business admin을 매 요청 확인한다. migration 자체에는 production 운영값·seed·notification/outbox가 없으며,
운영 게시 명령으로 네 객실 유형의 checkout template v7이 별도 생성됐다.

### #165 checkout 예상시간 선택화

`20260915000628_cleaning_template_duration_optional.sql`은 이미 적용된 55개 migration을 수정하지 않는
56번째 append-only hotfix다. `cleaning_template_versions.duration_minutes`는 checkout에서만 nullable이고,
stayover/additional/reclean 등 비-checkout row는 constraint로 non-null을 유지한다. 게시 RPC는 null을 허용하되
값이 있으면 기존 1..10,080 범위를 그대로 검증한다. 기존 template·planned target snapshot·audit·receipt는
backfill하거나 다시 쓰지 않는다.

### #170 검수 대기열 bounded pagination

`20260923020000_inspection_queue_pagination.sql`은 기존 79개 migration을 수정하지 않는 80번째 append-only
migration이다. current `submitted` 제출의 `(submitted_at,id)` partial index와 같은 tuple의 oldest-first keyset을
사용한다. page는 기본 50·최대 100건이며 service-role RPC 안에서도 actor profile과 live `auth.sessions`를 함께
검증한다. cursor 서명·actor/role/stream/sort scope와 128 KiB HTTP 상한은 Fastify/Edge adapter가 동일하게
적용하며 기존 immutable submission, decision, earning 원장은 다시 쓰지 않는다.

현재 production은 이 56번째 migration까지 적용됐고, 네 checkout template v7은 `durationMinutes=NULL`과
승인된 사진 슬롯 수(standard 10 / premium 11 / oceanPremium 13 / oceanFamily 15)를 보존한다. 안전한
운영 fixture 부재로 예약 성공 mutation smoke만 `SKIPPED_WITH_REASON=NO_SAFE_PRODUCTION_MUTATION_FIXTURE`다.

실제 청소 수행시간은 `cleaning_attempts.started_at`과 `field_completed_at`의 차이이며, turnaround는 실제
checkout 시각부터 field completion까지다. 배정 preview는 예상시간 정책과 template duration을 모두
사용하지 않는다. 따라서 checkout template의 null duration은 미설정 상태를 정직하게 나타내며 어떤 고정값도
추정하지 않는다.

수동 청소 계획은 기존 target과 새 target에 명시된 종료시각이 모두 있을 때만 일정 구간 충돌을 비교한다.
`durationMinutes=NULL`이고 `dueAt=NULL`인 checkout을 1분짜리로 환산하지 않으며 열린 계획이라는 이유만으로
새 target 생성을 막지도 않는다. 실제 시작 시에는 reservation command 공통 lock 아래 같은 객실의 다른
`in_progress`와 미해결 `checkout_presence_incidents`를 검사한다. 실패는 attempt·audit·receipt를 함께 0건으로
유지하므로 예상시간 원장과 실행 권한 원장이 섞이지 않는다.

### #187 Phase C stay/room segment 후보

62번째 append-only 후보는 `private.reservation_stays` 아래 immutable room segment 이력을 둔다. 기존
`reservations.room_id`는 최초 입실 계약 객실을 보존하고, 현재 객실은 현재 시각을 포함하는 non-retired
segment, 최종 checkout 객실은 가장 마지막 예정 segment로 계산한다. non-retired segment의 `[startsAt,
endsAt)` 범위는 객실별 GiST exclusion으로 겹칠 수 없다. 기존 active reservation은 migration에서 한 stay와
한 segment로 backfill하며 겹침이 발견되면 전체 migration을 fail-closed한다.

투숙 중 이동은 source segment를 `effectiveAt`에서 끝내고 target segment를 같은 시각에 시작한다. 원 객실의
checkout cleaning은 `stay_segment_checkout_obligations`와 별도 target으로 exactly-once 기록되고, 최종
checkout obligation/target은 target room으로 이동한다. 미래 이동은 PIN lease를 즉시 폐기하지 않고
`room_pin_access_scheduled_revocations`에 cutoff를 기록해 effectiveAt 전 접근을 유지하고 이후 reveal/change,
rotation 및 Data API RLS에서 차단한다. 모든 새 private table은 FORCE RLS이며 raw Data API 권한이 없다.

1. 계정 수명주기 마이그레이션과 관리자 API를 적용한다.
2. 근무 가능일 3개 테이블과 current pointer, 원자 command, RLS를 `dev` 통합 범위로 적용한다. (Issue #6)
3. 사진 manifest JSON을 슬롯·사진 테이블로 정규화한다.
4. 지급 명령에서 `payroll_items` 잠금 합계와 cycle 상태를 원자적으로 전이한다.
5. 도메인별 서버 명령과 상태 전이 테스트를 추가한다.

### #228 관리자 점유 보정 원장

`private.room_occupancy_corrections`는 관리자 보정 command마다 room/reservation/stay, 교체된 segment와 successor segment, 목표 occupied, effective timestamp, actor/reason, 적용 뒤 room state version, command key/request hash를 한 번만 기록한다. UPDATE/DELETE는 trigger로 거부하고 raw Data API grant는 없다. 이 원장은 projection을 직접 덮어쓰는 override가 아니라 canonical `stay_room_segments` revision을 설명하는 provenance다. vacant 보정은 기존 segment를 retire하고 필요할 때만 `[oldStart,effectiveAt)` successor를 남기며, 시작 경계 보정은 zero-length successor 없이 전체 retire한다. occupied 복원은 effectiveAt을 포함하는 동일 room의 과거 segment lineage를 요구하고, successor의 끝을 그 source segment의 실제 lineage boundary로 제한하며 `source_reservation_id`와 `move_event_id`를 승계해 #187 room-move 원장 우회를 막는다.

`private.room_display_status_overrides`는 여섯 표시 분류 또는 null(clear), room CAS version, actor/reason, command key/request hash를 append-only로 보존한다. projection은 `canonical_primary_display_status`와 `display_status_override`를 별도로 반환하고 effective `primary_display_status`만 override 우선으로 계산한다. 이 원장은 reservation/stay/occupancy/readiness/bookability를 변경하지 않으며 `BLOCKED` override도 실제 operation block을 만들지 않는다.

## #172 백엔드 콘솔 읽기 전용 진단 경계 (82번째 source migration 후보)

`rms_diagnostic`은 업무 actor/profile이 아니라 PostgreSQL 접속 역할이므로 ERD entity로 모델링하지
않는다. 세 `public.diagnostic_*_summary` view도 새 원장이 아니라 rooms/reservations/cleaning workflow의
식별자 없는 집계 projection이다. 역할은 이 뷰의 SELECT만 받고 원본 public/private/auth 관계에는
권한이 없다. 따라서 기존 FK·RLS·업무 원장 구조는 바뀌지 않으며 hosted credential과 GUI 연결은 별도다.

## #194 Assignment-bound PIN entitlement (64번째 source migration)

`20260918000000_assignment_pin_entitlement.sql`은 기존 63개 migration을 수정하지 않는 append-only
source migration이다. `private.room_pin_assignment_entitlements`는 exact current/notified assignment,
target/room/maid, assignment revision, current PIN revision/version과 grant를 발생시킨 typed notification
delivery outbox를 immutable identity로 보존한다. raw Data API grant는 없고 identity UPDATE/DELETE를 금지하며
open→ended만 허용한다.

최초 grant는 active/password-complete maid와 exact delivery outbox가 같은 transaction에서 확정된 경우만
생긴다. `availableFrom` 또는 attempt/access lease는 entitlement 시작 조건이 아니다. field completion,
upload pending, submission, inspection pending 동안 유지하고 final approve/reject/cancel, current assignment
종료·revision 교체, inactive/departed 최종 정리에서 entitlement와 열린 reveal lease를 함께 종료한다.
`deactivation_pending`/`upload_only`에서는 원장 row를 final cleanup 전까지 보존하지만 기존 active-only session
predicate가 actual reveal을 차단하고 신규/rotation successor grant도 만들지 않는다.

PIN rotation은 assignment→target→profile→entitlement→open reveal 순서로 잠그며 이전 revision authority를
끝낸 뒤 현재 workflow와 객실별 최소 미래 service date의 이미 통보된 assignment에만 successor를 만든다.
더 먼 미래 assignment와 inactive/departed/deactivation 진행 계정은 제외한다. 63→64 backfill도 active,
password-complete, current/notified, nonterminal target, exact typed outbox와 current PIN revision 존재가 모두
일치하는 row만 생성하고 기존 PIN/assignment/notification/audit/receipt/reveal 이력을 수정하지 않는다.
물리 mismatch는 durable backfill을 제거하지 않으며 #275부터 exact entitlement를 가진 담당 메이드의 actual reveal도 차단하지 않는다. 메이드 reveal은 authoritative current stored revision을 반환하고, admin 일반 reveal과 체크인 readiness 및 물리 PIN change/confirm은 verified 복구 전까지 차단한다.

## #196 Reservation bookability read projection (65번째 source migration)

`20260918010000_reservation_bookability.sql`은 기존 64개 migration을 수정하지 않는다. 새 원장이나 상태
컬럼은 만들지 않고 `reservations(check_in_at, id)` calendar index와 service-role read RPC 두 개만 추가한다.
`preview_reservation_bookability`는 `reservationType=standard`만 허용하고 빈/생략 room type filter를 전체로
정규화한 뒤 canonical non-retired scheduled/active `stay_room_segments`의 반개구간
overlap과 기존 room block reason을 재사용한다. PIN/현재 readiness는 `check_in_ready` 축으로만 계산하며
`interval_bookable`을 바꾸지 않는다. 정확히 검증된 active·체크인 전 예약만 exclusion 대상으로 허용한다.

#245의 78번째 append-only hotfix는 같은 RPC의 `p_guest_count`를 optional nullable input으로 확장한다.
null이면 capacity reason을 만들지 않고 interval overlap과 기존 운영 차단만 평가하며, 양의 정수이면 최신
room type 최대 인원을 계속 검사한다. 예약 create/change의 non-null guest count 원장은 바꾸지 않는다.

`list_reservations_page`는 최대 31일·50건의 `[from,to)` overlap을 `(check_in_at,id)` keyset으로 읽고,
한 `server_time` snapshot으로 각 예약의 projected room을 계산한다. optional room filter는 현재 row pointer가
아니라 범위와 겹친 stay segment 이력을 사용하므로 retired/cancelled segment도 calendar history에 남는다.
두 RPC 모두 고객명 암호화 필드와 maid identity를 projection하지 않고 PUBLIC/anon/authenticated execute를
회수한다. HTTP cursor 서명은 DB 원장에 저장하지 않으며 adapter에서 actor와 filter scope를 검증한다.

## #200 Long-stay open-ended reservation contract (66번째 source migration)

`public.reservations.reservation_type`은 `standard|long_stay`이며 기존 행은 `standard`로 보존한다. standard의
`check_out_at`은 필수이고 long-stay만 null을 허용한다. type은 생성 후 불변이고 고정된 checkout을 다시 null로
되돌리지 않는다. `public.reservation_schedule_revisions`, `private.reservation_stays`,
`private.stay_room_segments`도 reservation type과 nullable end를 같은 의미로 보존한다.

종료 미정 long-stay의 current segment는 check-in 이후를 무한 상한처럼 점유하여 새 예약과 precheckin move의
대상 구간을 차단한다. checkout 시각이 없을 때 `checkout_obligation_id`와 checkout cleaning graph는 null이며,
null→고정 일정 변경 또는 수동 checkout transaction에서 정확히 하나 생성한다. deferred checkout graph validator가
commit 시 예약 end, obligation, planned/current target의 일치를 검증한다. 투숙 중 종료 미정 move는
`OPEN_ENDED_STAY_REQUIRES_END`, standard의 null checkout은 `STANDARD_RESERVATION_REQUIRES_END`로 닫는다.
Scheduler는 null checkout 예약을 자동 checkout하지 않는다.

## 2026-12-10 대실 예약 확장 (source 후보, DB 미적용)

`reservation_type`에 `day_use`를 추가한다. 기존 `standard|long_stay` 행은 그대로 보존하고,
같은 KST 날짜의 `check_out_at > check_in_at`만 day-use로 허용한다. 원래의 분 단위 정밀도를
유지하며 고정 이용시간이나 추가 최소 시간을 만들지 않는다. 예약·schedule revision·stay의
유형/일정 제약을 함께 확장하고 예약 타입 불변 및 nullable long-stay의 의미를 유지한다.

enum 추가와 enum 사용은 별도 append-only migration으로 나눈다. create/change/bookability는
동일한 내부 일정 검증을 거치며 stay-segment 반개구간 exclusion, CAS, receipt, audit를 그대로
사용한다. 각 day-use reservation도 기존 계획 checkout target을 하나 소유하며 실제 퇴실·재시도·
scheduler에서 같은 ID를 재사용한다. 객실+날짜로 예약/target을 합치거나 과거 snapshot을
덮어쓰지 않는다. 별도 운영 데이터 backfill은 없다. 상세 계약은
[대실 인계](./DAY_USE_RESERVATIONS_20261210.md)를 따른다.

## #336 제출·승인 후 독립 특이사항 보고 (source candidate, DB 미적용)

2026-10-22 #474 후속 후보는 메모 필수/사진 0~10장으로 확장한다.
report의 evidence_count=0과 evidence_revision=0은 함께 성립하고 seal은 0개다.
기존 draft collection CAS와 권한·불변 이력을 보존하며 신규 테이블은 없다.
이후 migration `20261022135443_post_approval_memo_only.sql`은 미적용이다.

2026-10-06 사용자 결정은 관리자 공동 업무와 메이드 본인 실제 통보 배정 이력 접근이다.
이전 original-performer/creator-only 제한을 최종 정책으로 사용하지 않는다. 후보 SQL은 역사
접근과 신규 신고 상태 검사를 분리한다. 기존 사건의 source/초안 복구/목록/단건/content/
관리자 close는 원 제출의 반려·대체 후에도 허용하지만 보존 만료와 세션·역할 검사는 유지한다.
신규 신고/write 상태 검사는 별도다. 관리자 공동 draft 조회/save/finalize와 본인 실제 통보
배정 이력 접근·명시적 upload 인계는 source 후보이며 최신 dev와의 전체 통합 검증은 후속이다.
draft의 reported_by는 최초 작성자, revision의 actor_profile_id는 실제 수정자,
report의 reported_by는 실제 최종 신고자다. report의 draft_created_by_profile_id는 기존 5컬럼
복합 FK로 최초 작성자를 보존한다. source/client UNIQUE가 관리자별 중복 draft를 막고 기존
creator/client UNIQUE도 유지한다. [실행 결과](./POST_APPROVAL_ROOM_ISSUE_REPORT.md)를 따른다.

`20261005023103_post_approval_room_issue_ledger.sql`은 root가 CLI로 생성한 미게시·미적용 append다.
현재 standalone API/SQL 후보의 관계를 아래에 기록한다. 이 문서는 최신 dev 통합본의 실제
설치·pgTAP·경합·catalogue PASS나 default app/Edge 활성화를 뜻하지 않는다. 적용된 과거
migration과 원 제출 DTO는 변경하지 않는다. 정확한 컬럼·FK/index는 [DBML](./room-management-system.dbml),
정책/검증 경계는 [사후 보고 기록](./POST_APPROVAL_ROOM_ISSUE_REPORT.md)을 함께 참조한다.

```text
기존 submission → attempt → historical assignment revision → original performer / notified room
  └─ 독립 draft ─ append-only memo revisions
       ├─ collection CAS ─ stable evidence item/current acceptance
       ├─ admission ─ operation ─ mutable state/fence + append-only events
       │    ├─ cold-quota permit → refresh receipt → admission consumption
       │    ├─ global quota pending (기존 pending과 공동 합산)
       │    └─ typed provider object ─ shared folder binding + permanent identity tombstone
       │           ├─ immutable actual acceptance → exact report evidence seal
       │           └─ permanent delete barrier → worker purge job/scan
       └─ immutable report → immutable admin closure → 새 증빙만 closure+180일
                └─ safe typed notification source → 기존 inbox / delivery outbox
```

새 private 테이블23개는 FORCE RLS와 runtime raw DML deny를 가진다. source 복합 FK/guard는
submission/attempt/target/assignment revision/원 수행자/객실 snapshot을 함께 검증한다. 신규 신고는
submitted와 approved를 허용하고 current assignment·담당 종료·현재/다음 occupancy를 자동 차단
조건으로 쓰지 않는다. 새 원장에는 실제 통보 배정 이력이 있는 active/password-complete maid
또는 같은 상태의 admin만 접근하며, 관리자는 다른 작성자의 초안 조회·메모 수정·최종 신고가
가능하다. 메이드의 타 작성자 draft는 계속 거부한다. 원 제출을 바꾸지 않는 same-source 최신50개
보고 조회를 별도로 제공한다. 원 사진/seal/검수/수익/payroll/현재 객실·점유 축에는 이 명령으로 쓰지 않는다.

관리자의 operation `get`은 다른 관리자의 안전한 상태·leaseVersion 읽기를 공유하지만 executor/
lease/fence/state를 바꾸지 않는다. 반려·대체 후 역사 상태도 읽을 수 있고 메이드 본인 draft/
executor 제한은 유지한다. 실제 claim/write/accept/보상 delete는 현재 executor·fresh session·
신규 source 상태·fence를 계속 검사하며, 읽기만으로 인계를 받거나 provider I/O를 실행하지 않는다.

admission과 begin은 기존 actor별 두 rate 원장30/min, global reservation-command lock, old/new inflight8,
shared quota snapshot/pending/watermark를 함께 사용한다. legacy single begin의 transition에서는 **정확한
현재 actor/source/key/admission tuple 하나만** 이미 합산된 unbound admission에서 제외한다. 상한을9로
늘리거나 다른 reservation을 빼지 않는다. cold-quota provider read 전에도 old/new pending 및 distinct
unconsumed permit의 알려진 하한을 검사하되 stale snapshot의 usage를 추측하지 않는다.

provider object의 명명은 기존 global sequence와 `issue-proof` formatter, 고정 KST date·historical room을
사용한다. typed binding/acceptance만 만들고 기존 provider-object/storage-name/retention FK를 우회하지
않는다. external write 직전3-CAS/fresh/fence를 확인해 durable I/O intent를 남긴다. I/O 중 business CAS가
바뀌면 새 acceptance는409로 거부하되 exact owned object의 최초 물리 생성 시각을 reconciliation으로
보존한다. session 만료는 새 I/O를 막고 이미 남은 uncertainty를 성공/삭제로 추측하지 않는다.

accepted replacement도 live business binding이며 immutable admin closure 이후180일이 anchor다.
never-accepted 객체는 live draft binding이 없을 때만 최초 provider createdTime+30일 true orphan이고,
정확히 증명한 date-mismatch failed-create compensation만 즉시 삭제할 수 있다. prepared barrier/tombstone은
유실 뒤에도 attach/accept/content/rebind를 막는다. shared folder retirement와 physical locator collision은
old/new 참조를 모두 검사한다. 무인 purge는 service-only typed lease/fence/retention-proof RPC로 수행하며
로그인 admin session을 요구하거나 worker 권한을 human upload/finalization에 재사용하지 않는다.

새 `post_approval_room_issue.reported_admin` source는 immutable report/seal와 safe audit만 연결한다.
기존 current-assignment/pre-submission notification validator는 완화하지 않는다. memo·evidence ID·provider
locator·PIN은 audit/notification payload에서 제외한다. 신규 direct #329 caller는 source snapshot1개와
active-only fresh wrapper1개뿐이며, 선행 실제7/19 chain 뒤 **source 예상8/20**이다. 설치 census는 NOT RUN이다.

## #452 PIN 가져오기

private.room_pin_revisions.source에 sheet_import를 추가한다. 신규 public table 없이 current CAS·기존 nonce/entitlement trigger를 재사용한다. 상세 계약은 [ROOM_PIN_TRANSFER.md](./ROOM_PIN_TRANSFER.md)를 따른다.

## #415 배정 카드 조회 통합 후보

service-only `get_assignment_card_hydration`은100개 assignment의 표시 관계를 묶으며
기존 final actor/session/ownership·schedule RPC는 모든 hydration 이후 유지한다.
public base table/RLS/원장 변경 없이 migration124 함수만 추가한다.
[계약·완전성·DB 미실행 경계](./ASSIGNMENT_HYDRATION_COST_BASELINE.md)를 따른다.

## #411 두 사진 전송 후보

private.photo_upload_batches와 photo_upload_batch_members는 불변 예약 metadata다.
actor/key UNIQUE와 admission FK를 사용하며 사진·보존·제출 원장을 복사하지 않는다.
같은 두 member의 accepted change만 collection CAS 진행의 근거가 된다.
설계·미실행 SQL은 [사진 묶음 계약](./PHOTO_UPLOAD_BATCH_411.md)을 따른다.

## #396 운영 안전 장치 후보

128의 private.developer_operation_control/reauth/admissions/events는 초기화 보존 후보인
운영 상태·재인증·작업 입장·감사 관계다. 계정 cascade FK는 없고 event→reauth만 참조한다.
marker/TTL seed 없이 UNKNOWN으로 시작하며 STARTED 잠금은 일반 전환으로 해제되지 않는다.
실제 DB는 NOT RUN이며 [운영 안전 계약](./DEVELOPER_OPERATION_GATES.md)을 따른다.

130은 admissions에 nullable HTTP route/actor/Auth/session digest/password version 및
command/key digest/hash를 결합한다. 세션/key 원문과 raw 요청은 보관하지 않는다.
131은 새 관계 없이 기존 admission과 감사/알림 읽음을 한 transaction에서 완료한다.
두 방식 모두 HTTP 응답만으로 외부 효과를 완료하지 않으며 계정 cascade FK를 추가하지 않는다.
[HTTP 원장 계약](./OPERATION_HTTP_ADMISSION.md)과 [원자 감사 계약](./OPERATION_ATOMIC_AUDIT.md)을 따른다.

134는 같은 admissions context에 PIN 증분 claim/fence/outbox version과 같은 transaction에서
관측한 결과·마지막 heartbeat를 기록한다. 이전 UNKNOWN은 최신 PIN/후속 성공으로 해제하지
않는다. 새 관계 없이 claim UUID UNIQUE를 추가하며 hosted mapping/전체 재동기화는 HOLD다.
실제 SQL NOT RUN이며 [PIN 증분 계약](./OPERATION_PIN_ADMISSION.md)을 따른다.

132는 같은 admissions 관계에 nullable worker_kind/worker_context를 추가한다. 알림 claim과
동일 transaction에서 실제 attempt/target/leaseVersion/claim digest만 저장하며 민감 payload는
보관하지 않는다. 만료나 나중 시도의 성공은 이전 unknown 효과를 완료하지 않는다.
[Worker 입장 계약](./OPERATION_WORKER_ADMISSION.md)의 실제 DB 미실행·기본 비활성 경계를 따른다.

133은 같은 admissions.worker_kind/context의 예약 scheduler 형식만 추가한다. 새 relation이나 source127 분류는 없다.
context에는 actor/invocation bucket/request ID와 command digest만 저장하며 민감 업무 payload를 저장하지 않는다.
partial unique request ID와 exact immutable command_executions 2개·scheduler heartbeat 연결로 완료를 검증한다.

135는 `private.developer_reset_receipt_heads/events`를 명시 보존 후보로 추가한다.
head는 actor/project/key UNIQUE와 불변 header, CAS version/hash를 가지며 events의 head FK/sequence PK가
전체 이력을 보존한다. Auth/profile cascade FK는 없고 직접 table 권한은 닫혀 있다.
실제 SQL NOT RUN이며 [영속 원장 계약](./RESET_RECEIPT_STORE.md)을 따른다.


## #548 예약 지연 등록·입실 상태 읽기 후보

새 테이블/업무 원장 쓰기 없이 service-role 전용 `get_room_board_arrival_projection` 읽기 RPC를 추가한다. 기존 날짜별 projection을 보존하며 LIVE의 실제 입실 상태·예약 등록 시각·예약별 준비 사유를 추가한다. [계약 및 미실행 DB gate](./LATE_RESERVATION_548.md)를 따른다.


## #551 객실 고정 메모 후보

`private.room_fixed_memo_revisions(room_id,revision)`은 객실별 append-only 안내 원장이다. 관리자 수정, 실제 통보된 현재 담당 메이드 조회, 별도 CAS/멱등성, room/profile RESTRICT FK와 actor index를 사용한다. 배정·일정 자동 생성 없음. API·권한·마이그레이션 미실행 경계와 #396 미분류 차단은 [상세 인계](./ROOM_FIXED_MEMO_551.md)를 따른다.


### 2026-11-02 이번 주 가능일 승인 요청

`availability_change_requests.availability_version_id`는 미제출자의 최초 요청에 한해 nullable이고 `source_version=0`과 묶인 CHECK로 제한한다. 기존 요청의 composite source FK와 메이드·주차 pending unique index는 유지한다. 최초 승인 전에는 availability version/day/candidate를 생성하지 않는다. 승인 시 새 version, 7개 day, 결정·감사·receipt를 한 transaction으로 기록한다. 현재 주 직접 submit은 차단하며 다음 주 submit은 유지한다. 지난 날짜는 양방향 변경 금지, 승인 시 활성 메이드·현재 주·CAS·통보 배정을 재검증한다. 반려는 stale/지난 주 요청도 sourceVersion에 맞게 종결할 수 있다. 이 변경은 개발 migration 후보이며 Full DB NOT RUN이다.

## #632 객실·타입 일괄 등록 후보

새 단건·일괄 등록과 청소 사진·특이사항 증빙은 1~4자리 호실 문자열을 보존한다. 호실 정규화로 기존 객실이나 사진을 재작성하지 않는다. 미리보기는 카탈로그를 읽고 5분 확인값을 발급한다. 서명 키 한 행은 서버 전용 테이블 `private.room_import_signing_key`에 둔다. 확정 성공 시에만 `private.developer_catalog_previews`에 사용한 확인값과 지문을 남긴다. 전용 시트 전체 재동기화의 운영 전제는 [일괄 등록 계약](ROOM_CATALOG_IMPORT_632.md)에 기록한다.
