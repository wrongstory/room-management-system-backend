# 배정 Preview API — #29/#231/#320 계약

## 같은 객실의 여러 퇴실 청소 회차 — 2026-12-10 개발 후보

같은 날 `숙박 퇴실 → 청소 → 대실 → 청소 → 다음 숙박`을 계획할 수 있도록 사용자가 복수 회차를 요청했다. 같은 `roomId`라는 이유만으로 모든 신규 대상을 `ASSIGNMENT_ROOM_CONFLICT`로 막던 계산 규칙을 다음의 제한된 순차 판정으로 바꾼다. 이 절은 복수 회차에 대한 최신 요청이며 과거의 객실 단위 일괄 충돌 규칙보다 우선한다.

- 두 대상은 같은 객실·유효 서비스일의 `checkout`이며 각각 서로 다른 `reservationId`와 `checkoutObligationId`를 가져야 한다. 소스는 `scheduled_checkout` 또는 `manual_checkout`이다.
- 각 예약의 계획 대상 포인터, 현재 대상 포인터와 obligation 상태가 유효해야 한다. 활성 예약의 계획 청소는 예정 퇴실과 `availableFrom`이 같아야 하며, 실제 퇴실된 예약은 `checked_out`·실제 퇴실 시각·`materialized`·현재 대상 연결이 일치해야 한다.
- 선행 회차의 청소 창은 명시된 유효한 `availableFrom < dueAt`이어야 하고, 그 `dueAt`과 예약 퇴실 시각 모두 후속 예약의 입실 시각 이하여야 한다. 선행 회차의 `dueAt=null`, 날짜만 다른 밀린 업무, 출처 불명 대상은 순차 증명이 되지 않는다. 마지막 회차는 `dueAt=null`을 유지할 수 있다.
- 같은 예약/의무의 중복 대상, 추가·재실·재청소와 섞인 불명확한 회차, 겹치는 창은 계속 `ASSIGNMENT_ROOM_CONFLICT`다. 재청소의 원담당자 제한과 기존 source 차단 사유도 보존한다.
- 같은 메이드에게 여러 회차를 제안하면 시간순을 지키며 기존 고정 배정 뒤에 번호를 붙인다. 먼저 통보된 후속 회차보다 앞선 회차를 그 메이드의 뒤에 강제로 삽입하거나 기존 번호·담당자를 바꾸지 않는다. 다른 유효 메이드가 없으면 기존 미배정 진단으로 남긴다.

`POST /v1/assignments/preview` 요청·응답의 공개 필드는 추가하지 않는다. 프런트의 표시·선택·배정 저장 키는 `cleaningTargetId`다. 같은 `roomId`의 여러 행을 합치거나 덮어쓰지 않고 `sourceKind`, `availableFrom`, `dueAt`, `serviceDate`, `proposedSequenceNumber`로 각 회차를 표시한다. 같은 방의 청소 요금도 각각의 보존된 `feeSnapshot`으로 집계한다. 내부 예약·의무 식별자는 기존 fingerprint에만 쓰고 새 응답 필드로 노출하지 않는다.

미리보기에서는 순차가 증명된 선행 회차의 활성 workflow가 후속 **계획**을 막지 않는다. 실제 활성화·현장 시작·PIN 접근은 계속 해당 예약의 실제 퇴실 및 materialization, 접근 가능 시각, 현재 점유 해소, 선행 청소 workflow와 검수 등 기존 조건을 충족해야 한다. 후속 예약의 입실 준비 검증도 별도로 유지된다. `dueAt`은 완료 사실이나 예상 소요시간이 아니므로 이를 지났다고 승인·완료로 간주하지 않는다.

이 변경은 read-only preview 판정만 수정한다. 기존 청소 대상, 배정 revision, 통보, 수행, 제출, 검수, 급여 이력을 취소·합산·이관하지 않는다. DB의 CAS·고유 제약·멱등 명령은 기존 경로를 사용한다. 관련 migration은 `20261210001536_assignment_checkout_rounds.sql`이며 합성 optimizer 회귀와 SQL 회귀 소스를 추가했다. DB migration/SQL 실행에는 별도 승인이 필요하며 현재 검증 상태는 **Full DB NOT RUN**이다.

## 새 객실 유형의 퇴실 청소 배정 (#632 개발 후보)

업무 관리자는 `GET /v1/cleaning-templates?cleaningKind=checkout`에서 엑셀로 등록한 활성 유형도 확인할 수 있다. 첫 게시 전에는 `configured=false`, `expectedVersion=0`이다. `POST /v1/cleaning-templates`에서 그 유형의 퇴실 청소 지침을 일반 청소 사진 모음(`cleaning-proof`)의 `description`에 1~200자로 작성한다. 폭탄방·특이사항 모음의 설명은 선택이다. 기존 네 유형의 게시 방식과 과거 작업의 사진 기준은 유지된다.

신규 유형은 게시 전 수동 배정 시 HTTP 409 `CLEANING_TEMPLATE_NOT_CONFIGURED`를 반환한다. 자동 배정 미리보기에도 같은 차단 사유가 표시된다. 게시 후 새 퇴실 청소는 해당 버전을 고정해 수동·자동 배정에 사용할 수 있다. 재실 청소와 추가 청소를 새로 만드는 데에는 각각 해당 종류의 기준이 별도로 필요하다. 관리자의 검수 반려는 재청소 지침 게시 여부와 관계없이 가능하다. 선택 재청소 지침의 조회·게시 API는 기존 네 유형을 지원한다.

메이드 업무 목록은 `GET /v1/assignments?serviceDate=YYYY-MM-DD`, 배정 상세는 `GET /v1/assignments/{cleaningTargetId}/history`에서 본인에게 통보된 배정의 `checkoutInstructions`를 읽는다. 배열에는 작성된 사진 역할의 `slotKey`와 `description`만 정규 순서로 들어간다. 배정의 지침은 객실 유형 기준을 다시 게시해도 당시 문구를 유지한다. 지침이 없는 과거 배정에서는 이 필드를 생략한다. 객실별 배정 메모는 기존 `instructionMemo`, 재청소 지시는 `recleanInstructions`를 사용한다.

## 현재 source/dev 계약 — 2026-10-02

#308의 업무 보존 계산기와 #320 진단 source 결합은 [PR #340](https://github.com/wrongstory/room-management-system-backend/pull/340)으로
dev에 통합했다. 승인 source `bdf3cda`와 dev `4d85458`의 동일 tree `6013c056`,
[CI36864792279](https://github.com/wrongstory/room-management-system-backend/actions/runs/36864792279) application/migration PASS와 독립 QA98/100이 근거다.
현재 source/dev 기준은 #343을 포함한 `4fe6c981`이며 92 migrations다.
#320 실제 신고 사례의 원인 대조·프런트 한국어 사유 매핑/UAT 완료 근거는 아니다.
#305 종료는 문서 정합화 PR의 exact-head CI·독립 QA·dev 통합 확인 뒤에만 수행하며
최종 근거는 [Issue #305](https://github.com/wrongstory/room-management-system-backend/issues/305)에서 추적한다. 운영 승격은 별도다.
전체 승인·실패 이력과 후속은 [#305 종료 감사](./WORK_DEADLINE_CLOSURE.md)를 따른다.

## 과거 #308/#320 후보 결합 — 2026-10-01

당시 #308 기준 `744662c`와 #320 진단 후보 `ad91d2e`를 결합했다. 당시 dev는 `e19f81f`였으며
아래 snapshot의 승인·검증을 새 후보의 승인으로 사용하지 않았다.
두 기능은 같은 배정 계산기의 직접 의존 관계이며 #320 실제 신고 확인은 현재도 OPEN이다.

- 고정 업무의 충돌 slot은 `(원 serviceDate, sequence)`다. 과거 날짜라는 이유만으로
  FIXED_SERVICE_DATE_MISMATCH를 만들지 않는다. 실제 target/assignment 원 날짜 불일치,
  미래 고정 업무, 같은 원 날짜 중복·stale revision·source·owner 검사는 유지한다.
- 오늘 과거 신규 후보와 기한 경과 비차단, terminal current 슬롯 예약·정수 상한,
  내일 신규 후보의 exact-date·미래 scheduled 제외, 원 snapshot/CAS는 그대로다.
- `diagnostics`와 상세 `reasonCodes`만 가산하며 허용 목록 밖 raw state/private metadata는
  반환하지 않는다. Fastify/Edge 같은 snapshot·단일 read-only RPC·no-store를 검증한다.
- 같은 입력의 기존 결과·점수·fingerprint는 744662c와 합성 100개 직접 비교하여 동일했다.
  #320의 e19f81f 역사 golden은 빈 sequenceReservations를 정규화하기 전 hash다.
  현재 기준 hash는 git-show744 실행으로 독립 확보했으며 hash를 바꿔 옛 golden에 맞추지 않았다.
- 이 결합 단계에는 새 migration/endpoint가 없었고 90개 migration을 유지했다.
  당시 dev 병합은 미완료였으나 이후 PR #340으로 완료했다. 실제 사용자 사례/프런트 한국어
  매핑·UAT·운영 적용은 이 검증 범위 밖이다. [지연 업무 기록](./CLEANING_OVERDUE.md)을 따른다.

## #320 진단 계약 — source/dev 통합, 실제 사례 확인은 별도

2026-10-01 단독 후보의 기준 backend는 `dev@e19f81fabe1ff202b5a42ba37b9d5dccbf8215c2`였다. Preview 연동만
프런트 `dev@09ed28446a4fd43919cddb29ebe442b848548ab8`의 `WIREFRAME/index.html`
9322/9335/9346/9452행과 대조했다. 제품 전체의 프런트 기준 snapshot을 승격한 것은 아니다.
프런트는 이미 `reasonCodes` 우선, 없으면 기존 `reason`을 표시하지만 한국어 조치 문구는
매핑하지 않는다. 프런트 수정은 프런트 담당 작업으로 남긴다.

기존 `reason`과 proposed/remaining/blocked 분류, 점수, fingerprint는 유지한다.
`remainingUnassignedTargets[].reasonCodes`는 아래 우선순위에 따라 정확히 한 코드를 추가한다.

| 순서 | 코드 | 의미와 관리자 확인 사항 |
|---|---|---|
| 1 | RECLEAN_MAID_UNAVAILABLE | 재청소 원담당자가 활성·제출·당일 가능 후보가 아님. 해당 담당자 가능일 확인 |
| 2 | RECLEAN_MAID_FIXED_ASSIGNMENT_CONFLICT | 원담당자의 기존 업무 정합성 확인. 타 메이드로 자동 우회하지 않음 |
| 3 | NO_ACTIVE_MAID | 활성 메이드 0명. 계정 상태 확인 |
| 4 | AVAILABILITY_NOT_SUBMITTED | 활성 메이드의 현재 유효 제출 version이 모두 없음. 해당 주 가능일 제출 확인 |
| 5 | NO_AVAILABLE_MAID | 유효 제출은 있으나 당일 가능 후보 0명. 가능일 확인(일부 미제출이 섞일 수 있음) |
| 6 | FIXED_ASSIGNMENT_CONFLICT | 가능일 후보 모두 기존 업무 정합성 검증에서 제외. fixedExclusions 확인 |
| 7 | NO_FEASIBLE_ASSIGNMENT | 위 사유로 설명되지 않는 미배정. 재조회 후 계속되면 지원 문의; 정책 원인 단정 금지 |

`diagnostics`는 동일 read-only RPC snapshot에서 파생하며 추가 DB 조회를 하지 않는다.

- `evaluatedAt`: snapshot의 planningAt. 별도 availability/commit-impact 호출과 같은 시점 보장은 없음.
- `activeMaidCount`: role=maid, status=active 인원.
- `submittedAvailabilityMaidCount`: 그중 현재 유효 가능일 제출 version이 있는 인원.
- `availableMaidCount`: 그중 대상일 available=true인 인원.
- `fixedExcludedMaidCount`: 가능일 후보 중 기존 고정 업무 때문에 제외된 **고유 메이드 수**.
- `eligibleMaidCount = availableMaidCount - fixedExcludedMaidCount`: 재청소 소유권 적용 전 후보 수.
  특정 재청소의 후보 수나 실시간 확정 인원 수가 아니다.
- `fixedExclusions`: 최대 242개 고정 target 진단(maidProfileId, cleaningTargetId, reasonCodes).
  미래 scheduled를 당일 고정 업무에서 생략하는 기존 규칙은 이 목록과 별개다.
  한 메이드의 여러 target·한 target의 여러 사유가 있을 수 있어 배열 길이·사유 합계를 인원으로 더하지 않는다.

고정 업무 사유는 중복 없는 복수 코드이며 순서는
`FIXED_SEQUENCE_CONFLICT` → `FIXED_SERVICE_DATE_MISMATCH` →
`FIXED_ASSIGNMENT_VERSION_MISMATCH` → `FIXED_SCHEDULE_MISMATCH` →
`FIXED_SOURCE_BLOCKED` → `FIXED_ATTEMPT_OWNER_MISMATCH` →
`FIXED_ATTEMPT_WORKFLOW_UNRESOLVED`다.
SQL의 고정 업무 blockedReason은 FIXED_SOURCE_BLOCKED로만 집계하고 raw payload를 새 진단에
복사하지 않는다. 진행 중 업무의 단순 `ASSIGNMENT_WINDOW_EXPIRED` 예외는 legacy snapshot의
호환 처리로 유지한다. 현재 source가 dueAt 경과 차단을 생성·허용한다는 뜻이 아니다.
고정 업무를 삭제하거나 무시해 제안을 만드는 복구 명령이 아니다.

예: active=2, submitted=2, available=2, fixedExcluded=2, eligible=0이면 신규 제안 0 /
미배정 12 / target 차단 0이 가능하다. 각 미배정에는 기존 NO_ELIGIBLE_MAID와 새
FIXED_ASSIGNMENT_CONFLICT가 함께 온다. **합성 재현이며 사용자 신고 건의 실제 원인이 아니다.**

권한·CAS·멱등성·RPC·migration은 변경하지 않는다. 기한 경과 비차단은 #305/#308 확정에
따르며 진단을 이유로 되돌리지 않는다. Fastify/Edge 응답은 no-store다.
실제 신고 건은 서비스일/당시 응답 및 배포 commit이 없어 아직 미확인이다. 같은 날짜의
preview, availability candidates, commit-impact를 민감정보 없이 대조하기 전 #320을 종료하지 않는다.
한국어 조치 문구 매핑, 기능 배포 후 UAT는 별도 프런트/운영 gate다.

기존 #28 integration `dev@a98e2ccc0bf86d760b144691aacb0807215ca09e`는 과거 기준이다.
위 계약은 현재 source/dev에 통합됐으며 production/recovery 적용이나 Edge/Pages/Cron 배포를
새로 확인했다는 의미가 아니다.
HTTP 기계 판독 정본은 source OpenAPI, 운영 상태 정본은 [API 상태표](./API_STATUS_MATRIX.md)다.

## 권한과 경로

| 경로 | 의미 | 업무 write |
|---|---|---|
| `POST /v1/assignments/preview` | 오늘/내일 배정 초안 계산 | 없음 |
| `GET /v1/assignment-preview/duration-policy` | 폐기 전 confirmed 정책 또는 null (deprecated) | 없음 |
| `POST /v1/assignment-preview/duration-policy` | 폐기된 호환 경로, 항상 410 | 없음 |

세 operation 모두 최신 active business admin, 비밀번호 변경 완료, 유효 Auth/session을 요구한다.
developer/maid는 업무 권한을 상속하지 않는다. DB에서도 exact admin을 다시 검증한다. Edge와
Fastify rollback adapter는 같은 세 경로, RPC, 순수 optimizer, camelCase 응답과 오류 code를 사용한다.
Python 관리자 업무 UI는 이번 범위 밖이다.

Preview body는 `serviceDate`(KST 오늘/내일)와 선택 `previewSeed`만 허용한다. Seed는
1~128자의 영문·숫자·`_`·`-`이며 생략하면 HTTP adapter가 UUID를 생성해 반환한다. Preview에 멱등성
receipt를 만들지 않으며 저장을 자동 수행하지 않는다.

## 예상시간 정책 폐기

예상시간 정책은 폐기됐다. Fresh DB에 confirmed 정책이 없어도 preview는 `decisionReady=true`이며
`durationPolicy=null`, `durationPolicyStatus=retired`, `durationPolicyRequired=false`를 반환한다.
과거 `assignment_duration_policy_versions`, template `durationMinutes`, target/attempt snapshot,
`assignment.duration_policy_confirmed` 감사 및 receipt는 삭제·재해석하지 않는다. 과거 GET은
read-only로 남지만 그 결과는 신규 preview 입력이 아니다. POST는 active business admin 확인 뒤
`ASSIGNMENT_DURATION_POLICY_RETIRED(410)`를 반환하며 새 원장·감사·receipt를 만들지 않는다.

## Snapshot과 고정 부하

DB의 STABLE RPC 한 번으로 active/current availability, target/schedule/source identity,
기존 assignment/attempt를 읽는다. SQL이 planned/materialized checkout, stayover 점유 구간,
additional 예약 overlap, reclean 원 maid/source를 검증한다. Pure TypeScript optimizer는 I/O를
하지 않고 이 snapshot만 계산한다.

- DB가 제공한 유효한 대상일 미배정 target이 신규 proposal 후보다. #308 4A 계산기는
  KST 오늘의 snapshot에 포함된 과거 target도 원 serviceDate/접근/마감 그대로 제안할 수 있다.
  내일 화면에는 과거 신규 후보를 가져오지 않는다. #308 4B1의 89번째 migration은 오늘 DB
  대상집합에 과거 미완료 업무를 포함한다. 원 target/assignment 날짜·담당·snapshot은 불변이다.
- draft/notified는 기존 담당·sequence를 유지하는 고정 fee/route 부하다.
- 실제 진행 중인 attempt는 현재 담당·sequence를 고정한 채 유지한다. 그 메이드는 당일 후속
  sequence의 계획 후보가 될 수 있지만, 남은 시간이나 종료시각을 추정하지 않는다. Preview·draft·notify는
  다른 작업의 동시 현장 시작 허가가 아니며 시작 명령의 in_progress 제한은 그대로 적용한다.
  진행 중인 기존 작업의 dueAt이 지났다는 이유만으로 그 메이드의 후속 계획을 제외하지 않는다.
  미래 날짜의 scheduled 업무를 오늘 업무로 당겨 넣지 않는다.
- 일반 reclean은 원 maid만 후보이며 그 maid가 inactive/미제출/불가능이면 미배정으로 남긴다.
  관리자가 #264 수행 불가를 확정하면 기존 0원 target은 종료하고, 원 유상 청소의 fee/template snapshot을
  가진 별도 ordinary replacement target만 일반 미배정 후보로 다른 active maid에게 제안한다.
- planned checkout은 계획만 가능하다. Attempt/PIN/현장 실행 활성화는 하지 않는다.

`planningAt`, `availableFrom`, `dueAt`은 명시된 시각 사실로 보존한다. #305/#308에 따라
당일 신규 후보의 `dueAt` 경과만으로 거부하지 않는다. `availableFrom >= dueAt`인 잘못된
일정과 실제 source/점유 충돌은 계속 거부한다. 예상 분수를 더한 종료시각이나 순차 cursor를 만들지 않는다.
과거 미배정 업무의 DB snapshot 포함은 #308 4B1로 연결했다. 4B2는 오늘 current 목록과
오늘 계획일 기반 preflight/확정/잠금·가능일 보호까지 연결한다. 최상위 serviceDate는 요청 계획일이고
각 항목 serviceDate는 원 업무 날짜다. Preview는 저장 권한이 아니며 원 CAS/UNIQUE 검사는 그대로다.
dev/#320 source 통합·#308 종료 검토는 PR #340으로 완료했다. 단계별 검증은
[지연 업무 기록](./CLEANING_OVERDUE.md)을 따르며 실제 #320 사례 원인·운영 완료가 아니다.
고정 부하의 slot은 `(원 serviceDate, sequence)`로 구분한다. 날짜가 다르면 같은 번호도
기존 이력 그대로 유지하고, 같은 날짜의 중복이나 assignment/target 날짜 불일치는 여전히 거부한다.
동선 점수 계산에서만 날짜→기존 sequence→안정적인 target ID로 정렬하며 이는 실행 순서 지정이나
밀린 업무 우선 수행 명령이 아니다. 신규 제안 번호는 고정 부하의 최대 sequence 뒤에 붙인다.
4B1 snapshot의 내부 `sequenceReservations`는 관련 원 날짜와 메이드의 모든 current assignment
최대 번호를 제공한다. approved/cancelled terminal target도 UNIQUE 번호를 점유하고, noncurrent row와
snapshot 대상 날짜 밖 이력은 제외한다. 이 점유는 fee/route 부하가 아니며 공개 응답에 노출하지 않는다.
신규 제안은 기존 고정 부하 최대 번호와 해당 날짜 점유 최대 번호 중 큰 값 다음에 날짜별로 붙인다.
PostgreSQL integer 최댓값까지 점유된 메이드/날짜에는 새 제안을 만들지 않는다. 다른 후보는 계속 계산한다.
최종 저장의 UNIQUE/CAS·동시성 검사는 별도 DB 명령의 책임이며 계산 결과가 저장 권한은 아니다.
수동 additional은 두 끝점이 모두 명시된 `[availableFrom,dueAt)`만 실제 예약 점유 구간과 비교한다.
`dueAt=null`은 열린 상태로 유지하고 임의 마감·1분·09~18시 shift·휴게시간·객실 수 상한을 만들지 않는다.

## 비교와 재현성

2026-11-06 사용자 결정에 따른 비교 순서는 배정 가능한 신규 target 수 최대 → 1객실 요금 목표 초과분 최소 → 전체 숫자 호수 차이 합 최소 → 엘리베이터 구역 전환 최소 → 층수 차이 합 최소 → 고정+신규 기본요금 spread 최소 → 전체 금액 편차 최소 → 안정적인 ID 최종 동률 선택이다. 기존/reclean 제약은 선행 불변식이며 층수 차이의 고정 제한은 없다.
편차는 `Σ(n × maidTotalFee − totalFee)^2` 정수로 계산하고 JSON에는 정수 문자열로 반환한다.

Bounded multi-start greedy와 제한된 move/swap/reorder 개선을 사용한다. 전역 최적해 증명이나
전수조합 탐색은 아니다. Seed는 과거 client와 응답 상관관계를 위한 호환 필드일 뿐 탐색·점수·동률
선택에 쓰지 않는다. 같은 snapshot은 seed와 무관하게 같은 결과다.

최대 신규 후보 121/계산 대상 maid 20은 자원 보호 상한이지 숙소 인원 정책이 아니다. 고정 업무까지
포함한 snapshot target은 최대 242, 비활성·미제출 이력을 포함한 maid snapshot은 최대 1,000으로
별도 제한한다. 탐색은 4개 greedy 시작 순서와 1개 연속 호수 묶음 시작안, 최대 3회 개선 pass, 최대 100,000번 score 평가다. 상한이나 계산
budget을 초과하면 `ASSIGNMENT_PREVIEW_LIMIT_EXCEEDED`로 전체 요청을 fail-closed하며 부분 결과를
`decisionReady=true`로 반환하지 않는다. 실제 탐색 상한은 core의 `PREVIEW_LIMITS`가 정본이다.
Target별 active 예약 schedule도 최대 122건이며 DB는 123번째 sentinel이 있으면 제한 오류로
거부한다. 예약 이력을 잘라서 안전하다고 오판하지 않는다.
내부 날짜별 sequence 점유 group은 최대 1,000개이며 DB는 1,001번째 sentinel에서 전체 요청을
거부한다. 계산기는 malformed/중복/알 수 없는 maid·대상 날짜 group도 fail-closed한다.

Fingerprint는 정렬된 snapshot의 SHA-256이다. planningAt, target assignment
version, source schedule identity, fixed assignment/attempt, 날짜별 실제 sequence 점유, 후보 status/current availability를
포함하고 폐기된 정책 및 seed는 제외한다. 별도 HTTP 호출은 DB snapshot 시각·상태가 달라 fingerprint가 달라질 수
있다. Fingerprint는 DB lock이나 저장 허가가 아니다.

## 프론트 연결과 보안

`fixedAssignments`, `proposedAssignments`, `remainingUnassignedTargets`, `blockedTargets`,
`maidSummaries`, `objectiveScore`를 구분해서 표시한다. Proposal의 expected assignment/availability
version과 sequence를 보존하되, 사용자가 확인·편집한 뒤 기존 #25 draft command와 #26 commit을
별도로 호출한다. 저장 시 conflict면 snapshot을 다시 읽고 사용자에게 변경을 보여 준다.

응답에는 room/maid/fee/schedule/CAS 등 승인 필드만 포함하고 raw domain snapshot, requestHash,
PIN, guest name, token, ciphertext를 제공하지 않는다. 알 수 없는 DB 오류는
`ASSIGNMENT_PREVIEW_FAILED`로 redaction한다. 성공 preview는 audit/receipt/outbox를 쓰지 않는다.
권한거부는 기존 bounded security activity 계약을 유지한다.

`additional`의 마감 없는 작업에는 종료시각을 추측하지 않는다. 명시된 dueAt이 있을 때만 그 실제
구간을 active 예약 점유와 비교한다. 예약 schedule identity는 안전한 fingerprint에 포함하되 고객명은
포함하지 않는다.

## 검증 경계

SQL 회귀는 preview 전후 target/assignment/attempt/change request/availability/notification/outbox/
audit/command receipt/reservation/obligation/schedule revision과 과거 정책 원장을 비교한다. Optimizer
테스트는 동일 입력 비변경, 정책 유무·값 무영향, 목적함수 반례, 고정 부하, reclean, 결정적 tie-break,
fingerprint 및 자원 상한을 검사한다.

## 2026-10-30 층수 동선 비교

- 사용자 요청: 근거리 배정에 엘리베이터 구역과 층수를 함께 반영한다. `floorDistance`는 기존 고정 순서와 이어지는 신규 순서의 각 구간에서 층수 차이를 합산한다. 같은 층은 0으로 우선한다.
- 층은 숫자 호수의 마지막 두 자리 앞부분이다(199→1, 201→2, 1001→10). 100 미만 번호는 층 비교에서 제외하고 기존 호수 거리로 비교한다. `roomDistance`의 기존 전체 호수 차이 의미는 보존한다. 실제 시간·경로 길이는 아니다.
- 2026-11-06 후속 결정부터 요금 목표 초과분을 먼저 비교한다. 그 뒤 호수 차이와 엘리베이터 전환 수가 같은 경우 층 점수를 비교하고, 목표 이내의 추가 요금 균형은 위치 비교 뒤에 둔다. 기존 배정/순서·재청소 귀속·가능일·source 검사·탐색 상한·안정적 ID 최종 동률 선택은 유지한다.
- Fastify와 Edge가 같은 순수 core를 사용한다. 응답에 `objectiveScore.routeScore.floorDistance`를 가산하며 OpenAPI에서는 구버전 응답 호환을 위해 선택 속성으로 정의한다. snapshot fingerprint와 기존 두 route 점수 필드는 유지한다.
- DB schema/RPC/migration/RLS/저장·통보/CAS 변경 없음. Preview는 계속 읽기 계산이며 이 변경으로 기존 담당이 자동 재배정되지 않는다. 운영 반영은 최종 릴리스 검증/승격 뒤 별도 확인한다.

검증(2026-10-30, 개발 후보): Node 22.23.4 전체 200파일/5,391테스트, 배정 계산기 72테스트, Deno 2.1.4 공유 core 7테스트 통과. typecheck/build/개발 migration manifest/OpenAPI 검사 통과. 로컬 기본 Node 24.4.1에서는 기존 photo-gzip의 고정 압축 크기 검사가 실패했으며 CI와 같은 Node 22에서 전체 통과했다. lint는 오류 없이 기존 경고를 보고한다. Docker가 실행되지 않아 전체 Edge bundle 검증은 로컬 미실행이며 required CI에서 확인한다. Full DB NOT RUN: 최종 릴리스의 별도 실행 승인 필요. 운영 배포·실제 업무 mutation은 미실행이다.

## 2026-11-06 객실 중복과 근거리 우선 수정

같은 배정 snapshot에서 서로 다른 유효 신규 target이 동일 roomId를 공유하면 모두 `blockedTargets`의 `ASSIGNMENT_ROOM_CONFLICT`로 반환한다. 기존 고정 배정의 객실도 신규 제안에서 제외하며 고정 담당이 근무 불가여도 객실 예약은 유지한다. source가 이미 차단된 target은 별도 기존 사유를 보존한다. 과거 의무를 임의 선택·취소·병합하지 않는다.

네 bounded greedy 시작 중 하나는 호수 간 최소 거리가 큰 객실을 차례로 고르는 시작을 사용한다. 가까운 첫 객실들로 모든 빈 메이드를 채워 먼 구역을 분리하지 못하는 지역해를 줄인다. 후속 요금 목표 정책은 아래 절을 따른다. 실제 도보 시간이나 전역 최적성 보증은 없다.

이 변경은 읽기 전용 Preview의 순수 계산 변경이다. DB migration·이력 수정은 없으며 저장 명령의 기존 CAS/멱등성/DB 경합 계약을 확장했다고 주장하지 않는다. 기존 fixed 중복은 임의 해제하지 않는다. UI는 중복 Preview를 거부하고 같은 배정표의 중복 수동 선택·저장도 검사한다.

## 2026-11-06 후속 결정 — 1객실 요금 이내 균형 목표

사용자가 최고·최저 총요금 차이를 배정 대상 중 가장 비싼 객실 1건 요금 이내로 목표 설정했다. `feeGapLimit`은 차단되지 않은 신규 후보와 고정 오류로 제외되지 않은 근무 가능 메이드의 고정 업무 `feeSnapshot` 최댓값이다. 기본 요금만 사용하고 폭탄방 추가요금/검수 확정액/주급은 포함하지 않는다. 차단·중복 신규 객실과 fixed-excluded 메이드의 고가 업무로 목표를 부풀리지 않는다.

`spread`는 근무 가능 활성·가능일 버전이 유효하고 fixed-excluded가 아닌 메이드의 고정+신규 총요금 최대·최소 차이다. 배정 0건인 후보도 0원으로 포함한다. `balanceExcess = max(0, spread - feeGapLimit)`를 신규 배정 수 다음, 위치 점수 앞에 비교한다. 목표 안에서는 거리·엘리베이터·층을 우선하므로 불필요한 정확한 균등 분배를 강제하지 않는다. 전부 0원인 경우 목표와 격차도 0이다.

숫자 호수 순서의 연속 묶음을 평균 총요금에 가깝게 나누는 시작안을 추가한다. 고정 담당·reclean 귀속을 먼저 보존하고 기존 move/swap/reorder 개선으로 묶음 경계와 금액 초과분을 조정한다. 최대 배정 수 우선과 모든 기존 유효성 검사는 유지한다. 제한된 휴리스틱이므로 목표 달성/전역 최적해를 보장하지 않으며 목표 초과를 수학적 불가능으로 표현하지 않는다. UI는 실제 격차와 목표·충족 여부를 보이고 담당을 직접 조정하면 다시 계산한다.

응답 schema·snapshot fingerprint·DB/RPC/저장/CAS/멱등성 계약은 변경하지 않는다. 기존 `objectiveScore.feeSpread`는 위 비교 대상의 실제 격차다. API와 데모 모두 기존 담당은 자동 재배정하지 않는다. 새 migration 및 운영 업무 쓰기 없음.

## 2026-11-06 추가 정정 — 엘리베이터 기준 거리

사용자 선택: 1객실 청소요금 차이 목표를 유지하면서 구역 혼합을 최소화한다. 현재 비교는 배정 수 → 요금 목표 초과분 → 엘리베이터 전환 → 층수 차이 → 호수 차이 → 요금 격차·편차다. 이 순서가 앞선 숫자 호수 우선 설명을 대체한다. ABC 미기재는 같은 구역이라는 근거로 사용하지 않는다. 층수 고정 상한과 실제 이동시간 추정은 없다.

초기 후보도 엘리베이터/층 순으로 구성한다. 고정 업무·재청소가 없는 가능 메이드에 대해 A/B/C 구역별 인원 배분 후보(20명에서 최대 171개)를 비교하여 전역 평균 경계가 다른 엘리베이터를 가로지르는 문제를 줄인다. 고정 업무·귀속·중복 차단·탐색 한도는 유지하고 전역 최적성은 보장하지 않는다.

26개 객실·8명 합성 회귀(공개 객실/요금만 사용)는 구역 전환 0, 층 이동 합 8 이하, 최고·최저 요금 차이 30,000원 이내를 검증한다. 556/639=C와 623=A가 분리된다. 5개 A/1개 C 사례는 요금 목표를 맞추는 데 필요한 전환 1회를 허용한다.

350호 운영 정정: 두 건은 같은 예약의 복제 행이 아니라 9월18일/22일 각각의 미처리 퇴실 청소였다. 사용자 승인에 따라 배정/수행/PIN 이력 0건과 고정 버전을 잠금 안에서 확인하고 이전 target 및 checkout obligation을 함께 soft cancel했다. 최신 건의 전체 행은 불변 검증했으며 감사 event 1건을 추가했다. 예약 삭제·청소 승인·수당 생성·스키마 변경은 없다. 자동 재생성 방지를 위해 원본 의무도 종료하며, 일반적인 중복 의무는 계속 차단한다.

개발 검증: core 84개, 전체 품질 검사 및 Edge 검증 결과는 PR에 기록한다. Full DB NOT RUN — 이번 변경의 최종 격리 DB 실행은 새 사용자 승인 전에는 하지 않는다.

## #612 운영자 선택 자동 배정

`POST /v1/assignments/preview` 요청의 선택 필드 `strategy`는 `proximity`(기본),
`fee_balance`(요금 균등), `room_count_balance`(건수 균등)를 받는다. 세 방식 모두
배정 가능한 대상 수를 먼저 최대화하고 기존 요금 목표 초과분을 최소화한다. 이후 기본은
엘리베이터·층·호수 순으로 동선을 비교한다. 요금 균등은 총액 격차·편차를 동선보다 먼저,
건수 균등은 가능한 메이드별 고정+신규 객실 수의 최대·최소 차이를 동선보다 먼저 비교한다.
고정 담당·재청소 귀속·객실 중복 차단은 공통이다.

프런트는 날짜와 선택 방식을 함께 요청하고 응답을 해당 선택에 연결한다. 선택을 바꾼 뒤
도착한 이전 요청의 응답은 버린다. 기본 방식의 응답과 지문은 기존과 같고 추가 방식은
입력 지문에 선택값을 포함한다. 추천표를 확인한 뒤 기존 초안 저장·통보 절차로 진행한다.

## #629 동선·요금 균형

관리자가 오늘·내일의 `POST /v1/assignments/preview`에 `strategy: "balanced_zone_fee"`를
명시하면 서버가 같은 구역 내 추천을 먼저 계산한다. 고정 업무의 담당·순서, 가능일,
재청소 귀속, 중복 객실의 `ASSIGNMENT_ROOM_CONFLICT` 차단과 날짜별 순번 점유를 적용한다.
같은 구역 안에서는 여러 층을 담당할 수 있다.

| 비교 항목 | 기준 |
| --- | --- |
| 기본요금 격차 G | 유효한 메이드별 고정+신규 업무의 `feeSnapshot` 합계 중 최고−최저. 근무 가능하지만 0건인 사람도 0원으로 포함 |
| 기준액 H | 유효한 신규 후보와 고정 오류로 제외되지 않은 가능 메이드의 고정 업무 중 가장 비싼 기본요금. 폭탄방 가산·검수·주급은 비교에서 제외 |
| 구역 유지안 | 배정 수 최대 → `max(0, G−H)` 최소 → `8×G + H×전체 이동 층수` 최소 |
| 예외안 채택 | 유지안의 G가 H를 초과하고, 배정 수를 줄이지 않으면서 G를 `max(1, ceil(H/4))`원 이상 줄일 때만 검토 |
| 허용 동선 | A↔B 또는 B↔C 경계에서 같은 층이나 1층 차이. 고정 경로 포함 개인당 하루 한 번. A↔C, 왕복, 연속 횡단, 층·구역 미상 경유 횡단 금지 |
| 예외안 동점 | 배정 수가 같으면 새 횡단을 맡는 인원이 적은 안을 우선한다. 요금과 층 점수까지 동등하면 최근 복수 구역 근무일이 적은 담당자를 우선한다. |

최근 이동 부담은 계획일 직전 7일(KST 자정부터 계획일 자정 미만)에 실제 현장 완료된
업무의 당시 객실 구역을 사용한다. 메이드별 하루에 확인된 서로 다른 구역 두 곳 이상을
1일로 센다. 초안·통보만 된 업무는 포함하지 않는다. 서버가 확인한 후보의 이력만
관리자 본인의 세션으로 배치 조회한다. 스냅샷 시각 이후의 기록은 제외한다. 200행 단위로
조회하고 전체 건수 변화·누락·중복 또는 주간 이력 10,000행 초과 시 미리보기를 중단한다.
조회 실패를 0일로 간주하지 않는다. 새 전략의 지문에는 집계와 전략을
포함한다. 기존 세 전략은 이력을 읽지 않고 기존 지문을 사용한다.

**프런트 인수 사례**

- A 6층 5실과 B 7층 1실, 각 2만 원·2명이면 구역 유지안의 10만/2만 원에서
  한 사람만 한 번 건너는 6만/6만 원 안을 제안한다.
- 6층 A 601호와 B 611호 각 2만 원, 1명 출근·고정 업무 없음이면 601호를 추천하고
  611호를 `remainingUnassignedTargets`에 남긴다. 관리자가 직접 추가해 초안 저장과
  통보를 진행한다. 미리보기에는 배정·수당·알림 쓰기가 없다.
- 기존 응답의 고정/제안/미배정/차단 구분과 저장 시 CAS를 사용한다. 운영 API가
  새 전략을 수락하는 것을 확인한 뒤 프런트가 오늘·내일 요청의 기본 선택을 바꾼다.
  날짜나 전략 변경 전의 늦은 응답은 버린다. 서버의 생략 기본값은 `proximity`다.

[백엔드 이슈 #629](https://github.com/wrongstory/room-management-system-backend/issues/629) · [프런트 연동 #359](https://github.com/makee-ham/room-management-system/issues/359)
