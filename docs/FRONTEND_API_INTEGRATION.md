## 2026-12-29 개발 인계 · 운영 활성화 전

[기능별 지원 범위와 요청·응답 예시](OPERATIONS_HANDOFF_20261229.md)를 우선 확인한다. 메이드 화면은 노쇼 직접 취소를 제거하고 담당 취소 요청만 사용한다. 관리자 전용 직접 취소는 운영 명세와 해당 배정 카드의 취소 가능 정보가 모두 확인될 때만 제공한다. 이전 메이드 앱에 버튼이 남더라도 직접 취소 호출은 허용하지 않는다.

## 최종 제출 완료와 관리자 청소비 수정 (#716 개발 후보)

[화면별 전환 조건, 예시 요청, 오류 대응](CLEANING_SUBMISSION_716.md)을 참조한다.
운영 OpenAPI와 응답에서 지원을 확인하기 전에는 기존 화면을 유지한다. 제출 상세에서
`completion`과 `pay`를 새로 읽어 현재 제출본과 금액을 표시한다. 급여 변경은 관리자만 가능하다.

## 예정 체크인 시각이 지난 미입실 예약 취소 (#682 개발 후보)

- 관리자 예약 상세에서 `status === 'active' && actualCheckInAt === null && actualCheckoutAt === null`이면 취소 버튼을 제공한다. 버튼 표시, 확인창 열기, 최종 요청 모두 이 조건을 쓴다. 실제 시각 필드가 누락되면 예약 단건 상세를 다시 조회한다. 실제 입실한 예약은 수동 체크아웃 동작으로 안내한다.
- 실제 입실 전이면 당일 체크인 시각이 지났거나 예약 등록이 늦었어도 같은 취소 API를 쓴다. `POST /v1/reservations/{reservationId}/cancel`에 관리자 인증, 해당 요청의 `Idempotency-Key`, 최신 `expectedVersion`과 `reasonCode`를 보낸다. 응답을 잃어 같은 요청을 재전송할 때는 키와 본문을 그대로 쓴다.
- 서버가 자동 입실이나 청소 진행을 먼저 반영했을 수 있다. 409 응답에서는 예약 상세·목록·객실 상태·달력을 다시 조회하고, `CLEANING_WORKFLOW_CANCEL_CONFLICT`면 연결된 청소 상황도 다시 확인한다. `STALE_VERSION`은 버전 변경, `RESERVATION_CANCELLATION_NOT_ALLOWED`는 현재 예약이 실제 입실 전 활성 상태를 벗어났다는 뜻이다. 실제 운영 API에 이 정책이 배포된 뒤 프런트의 시각 제한을 해제한다.

## 미사용 객실 입실과 관리자 준비 확인 (#678 개발 후보)

- 오늘 객실의 현재 입실 가능 여부는 서버의 `allocationReady`와, 해당 예약에 대해 평가된 경우 `arrival.checkInReady`를 사용한다. 프런트에서 청소·투숙 건수를 빼거나 과거 배정·반려 이력으로 입실 가능 여부를 덮어쓰지 않는다.
- 오늘 객실 목록·상세의 `initialReadinessStatus`가 `FIRST_USE_READY`면 실제 사용 전인 방이다. 관리자 확인 버튼을 표시하지 않는다. `NEEDS_CONFIRMATION`이면 사용 이력이 있고 청소 증거가 없는 공실이므로 권한 있는 관리자에게 ‘현장 확인 후 입실 준비 완료’ 동작을 제공한다. `CONFIRMED`는 확인이 기록된 상태이고 `NOT_APPLICABLE`과 과거·미래 조회의 `null`에는 해당 동작이 없다. 이 필드는 청결 근거의 종류를 나타낸다. 다른 객실 차단 사유는 계속 표시한다.
- 관리자 확인은 `POST /v1/rooms/{roomId}/initial-readiness/confirm`에 최신 `expectedRoomVersion`, `confirmed: true`, `Idempotency-Key`를 보낸다. 응답 후 같은 객실과 당일 예약을 다시 읽는다. 준비 확인 자체는 실제 입실 처리 시각이 아니다. 검수 대기 건 또는 수익 항목도 생성하지 않는다.
- 배포 전에는 새 동작을 활성화하지 않는다. 추적 이슈는 [백엔드 #678](https://github.com/wrongstory/room-management-system-backend/issues/678)과 [프런트 #433](https://github.com/makee-ham/room-management-system/issues/433)이다.
- 객실 이동으로 비운 방의 퇴실 청소가 반려됐다면, 해당 재청소 승인 후 이동 전 객실의 상태를 다시 조회한다. 별도로 처리할 청소가 남아 있으면 서버가 계속 입실을 차단한다.

## 배정 목록·객실 현황 성능 개선 후보 (#675)

관리자 배정 반영 영향, 오늘·내일 배정 목록, 객실 현황의 조회 비용을 줄이는 백엔드 개발 후보입니다. 요청 경로와 본문, 응답 필드, 정렬, 표시 권한이 같아 프런트에서 전환할 기능 플래그는 없습니다.

- 한국시간 오늘의 객실 목록은 날짜 생략과 오늘 날짜 명시가 같은 LIVE 현황을 조회합니다. 운영 표본에서 날짜 지정 요청 13건 중 12건은 같은 세션에서 날짜 생략 요청과 2초 이내에 발생했습니다. 화면에서 두 호출을 함께 만드는지 확인해 주세요. 동일 세션·역할·날짜·필터로 겹치는 읽기만 진행 중인 요청을 공유할 수 있습니다. 저장·배정 변경, 사용자 전환, 한국시간 자정 이후에는 새로 읽어 주세요. 과거·미래 날짜는 독립적으로 조회합니다.
- 배정 목록의 성공 응답에 단계별 `Server-Timing`이 추가됩니다. 오늘·내일은 당일 목록과 이월 목록의 시간이 겹칩니다. 화면의 대기 시간을 비교할 때는 전체 `api_total`과 브라우저 경과시간을 따로 기록해 주세요.

운영 전후 측정 기준과 개발 상태는 [성능 기준선](./DATA_PERFORMANCE_BASELINE_442.md)과 [백엔드 #675](https://github.com/wrongstory/room-management-system-backend/issues/675)에 기록합니다.

## 상시 벌점 등록 후보 (#647)

백엔드 개발 계약입니다. 운영 배포 및 실제 API 확인 뒤 프런트가 `RMS_MANUAL_PENALTIES=true`로 등록을 활성화합니다.

- 관리자 전용 `POST /v1/complaints/manual-penalties`에 `{maidProfileId, penaltyScore, reason, expectedVersion: 0}`와 `Idempotency-Key`를 보냅니다. 활성 메이드를 선택하고 최초 점수는 운영 v1.0.24에서는 정수 1~10, #721 후보에서는 0~10입니다. 운영 명세의 최솟값이 0인 경우에만 벌점 없는 피드백을 새로 보냅니다. 사유는 양끝 공백을 제거한 뒤 유니코드 문자 1~500자입니다. 내부 줄바꿈은 보존합니다.
- 201의 `{complaint}`에 `category: "manual_penalty"`, `reason`, `maidProfileId`, `currentDecision.penaltyScore`가 들어옵니다. 객실·타깃·회차·제출·검수·수익 연결은 모두 null입니다. 동일 키와 정규화 입력의 재시도는 최초 등록 결과를 재사용하고 다른 입력은 409입니다.
- 기존 컴플레인 목록·상세·이력에서 조회합니다. 목록·상세는 최신 정정을 표시합니다. 관리자와 해당 메이드만 열 수 있고, 메이드 본인 확인·이의와 관리자 판정 정정을 지원합니다. 재작업은 선택할 수 없습니다.

## v1.0.17 운영 반영 대기

이 후보는 [검수 반려 사유](https://github.com/wrongstory/room-management-system-backend/pull/661), [청소 이월·담당 변경](https://github.com/wrongstory/room-management-system-backend/pull/662), [추가 급여](https://github.com/wrongstory/room-management-system-backend/pull/663)를 함께 제공한다. 통합 소스 OpenAPI는 176경로·192연산이다. 운영 반영 여부는 배포 후 운영 `/openapi.json`과 API 버전으로 확인한다.

- 반려 사유 입력란은 반려 요청 스키마의 `reasonText.type`이 `string`인지 확인한다. 기존 `reasonCode` 단독 제출도 가능하다.
- 담당 변경은 미리보기 후 같은 건을 확정한다. `PERFORMER_CORRECTION_STALE`이면 새 미리보기를 받는다. 교대 전 미제출 사진은 원 수행에 남고, 후임자는 자신의 증빙을 제출한다.
- 추가 급여는 관리자 등록 요청에 같은 `Idempotency-Key`로 재시도한다. 명세에서 `weekStart`는 대상 주차, `availableWeekStart`는 정산 가능 주차, `paidWeekStart`는 실제 지급 주차다. 청소 0건인 주도 표시하고, 상세 조정 금액은 서버가 계산한 `payableAmount`에 다시 더하지 않는다.

배포 순서와 운영 확인 항목은 [v1.0.17 릴리스 문서](./RELEASE_V1.0.17.md)에 기록한다.

## #654 메이드 업무 상태와 알림 배지 (개발 후보)

운영 API와 DB 166번 반영을 확인한 뒤 활성화한다. 두 조회는 로그인 사용자 전용이며 응답을 공용 캐시에 보관하지 않는다.

- **내 업무.** 기존 배정 목록을 받은 뒤 현재 통보된 배정의 ID로 `POST /v1/attempts/current/batch`를 한 번 호출한다. 본문 예시는 `{"assignmentIds":["2d7dd49a-51c5-41ba-a260-350ff98326c1"]}`다. 대소문자를 구분하지 않고 중복을 제거하며 1~1,000개씩 보낸다. 빈 목록은 호출하지 않는다. 조회 전용이므로 Idempotency-Key는 필요 없다.
- 응답은 `{"items":[{"assignmentId":"2d7dd49a-51c5-41ba-a260-350ff98326c1","assignmentRevision":3,"attempt":null}]}` 형태다. 본인 현재 통보 건 중 아직 수행 회차가 생성되지 않은 경우만 `attempt:null`이다. 회차가 있으면 `attemptId`, `status`, `executionVersion`, `startedAt`, `fieldCompletedAt`을 받는다. 기존 업무 카드의 착수·완료 버튼이 단건 응답 형식을 사용하면 바깥의 assignmentId와 assignmentRevision을 수행 객체에 함께 전달한다. 성공 응답에서 요청한 항목이 빠졌다면 이전 수행·상세·사진 상태를 폐기하고 배정 목록을 다시 확인한다. 회차 미생성이나 일시적인 서버 오류를 배정 회수로 표시하지 않는다.
- 세션·업무일·배정 ID/revision이 같은 응답만 적용하고, 늦게 도착한 요청이나 오래된 실행 버전이 변경 후 카드를 덮지 않게 한다. 상세를 열 때는 필요한 상세 API를 사용한다. 제한 계정은 기존 제한 업무 경로를 유지한다.
- **알림 배지.** `GET /v1/notifications/unread-count`는 쿼리 없이 `{"unreadCount":0}` 형태를 반환한다. 관리자와 메이드 각각 본인의 `readAt`이 없는 알림을 해결·그룹 여부와 관계없이 정확히 센다. 상단 배지의 최초 표시와 재렌더 모두 이 값을 사용한다. 읽음 처리, 알림 변경 신호, 재접속 뒤에는 다시 조회한다. 조회 실패 시 마지막 정상 숫자를 유지하고, 로그아웃·계정 전환 때는 이전 계정 값을 지운다.
- 열린 알림함은 기존 페이지 조회로 갱신한다. 알림음은 기존 알림 ID 중복 방지를 유지한다. 숫자만으로 새 알림을 추정하면 읽음과 도착이 겹칠 때 오동작할 수 있다. 두 API 연결 후 1·10·20개 배정과 100건 초과 알림에서 요청 수와 실제 화면 시간을 비교한다.

## #649 더보기에서 검수를 마친 원청소·재청소의 컴플레인 접수 (개발 후보)

관리자 **더보기 → 컴플레인·벌점 → 기록 보기**에서 실제 청소 완료일을 고른다. 접수 대상을 주급 항목에서 가져오던 조회를 `GET /v1/complaints/sources?workDate=YYYY-MM-DD`로 교체한다. `workDate`는 한국 시간의 현장 완료일이다. 객실을 선택한 경우 `roomId`를 보낸다. 응답의 `nextAfterDecisionId`가 있으면 같은 검색 조건의 다음 요청에 `afterDecisionId`로 보낸다. 날짜·객실을 바꾸면 첫 페이지부터 조회한다.

목록 한 줄은 검수 결정 한 건이다. 각 항목에 호실, 담당자, 원청소·검수 재청소·컴플레인 재청소, 승인·반려를 표시한다. 같은 날 같은 객실에서 같은 사람이 원청소와 재청소를 해도 두 줄로 보여주고 `inspectionDecisionId`로 선택을 유지한다. 후보가 없는 날에는 “해당 날짜에 검수를 마친 청소가 없습니다”로 안내한다.

접수는 기존 `POST /v1/complaints`와 `Idempotency-Key`를 사용한다. 본문 예시는 `{"inspectionDecisionId":"선택한 검수 UUID","category":"bathroom_cleanliness","expectedVersion":0}`이다. 같은 제출 재시도에는 같은 키를 쓴다. 기존 `originalEarningId` 방식도 지원하며 요청에 두 ID를 함께 보내면 400이다. 사건 응답의 `originalEarningId`는 수익 연결이 없으면 `null`이다. 목록·상세·이의 화면에서도 이 사건을 표시한다.

접수한 사건의 벌점은 검토 후 판정한다. 접수 자체로 배정이나 주급이 바뀌지 않는다. 원청소 수익 연결이 없는 사건에는 기존 유상 재작업 배정 버튼을 표시하지 않는다. 반려 때 배정된 재청소는 청소 업무에서 확인한다. 운영 적용 전에는 새 조회·접수 방식을 활성화하지 않는다. [백엔드 #649](https://github.com/wrongstory/room-management-system-backend/issues/649)

## #633 관리자의 검수 반려로 재청소 배정 (후속 DB 변경 배포 전)

- #660 서술형 반려 사유는 운영 `/openapi.json`에서 반려 POST의 JSON 요청 스키마를 한 번 참조 해제한 뒤 `properties.reasonText.type === "string"`일 때 표시한다. 프런트 PR #395의 감지 캐시는 5분이다. 입력하지 않은 경우 필드를 생략하고, 입력한 경우 `reasonCode`와 함께 보낸다. 관리자 제출 상세, 해당 메이드의 회차별 제출과 청소 이력 상세에서는 `inspectionReasonText`를 우선 표시하고 값이 `null`이면 기존 코드 문구를 표시한다.
- 관리자가 검수 대기 제출을 보고 재청소가 필요하면 기존 `POST /v1/inspections/{submissionId}/reject`를 호출한다. 일반 반려는 `{"reasonCode":"QUALITY_REWORK"}`를 사용할 수 있다. 화면에서 기준 조회나 게시를 선행하거나 지시문·소요 시간을 입력받을 필요가 없다.
- 같은 제출의 동일 반려 재시도에는 같은 `Idempotency-Key`를 사용한다. 성공하면 원 담당자에게 재청소 한 건이 배정된다. 메이드의 기존 제출과 사진은 그대로다. `STALE_VERSION`이면 검수 상세를 새로 읽어 다른 관리자의 처리 결과를 확인한다.
- 기존 타입별 지시가 있는 재청소 카드에는 선택 필드 `recleanInstructions`를 표시할 수 있다. 값이 없어도 재청소를 진행할 수 있다.
- 158번만 적용된 환경에서 옛 오류 `RECLEAN_TEMPLATE_NOT_CONFIGURED`가 오면 반려 미처리로 안내한다. 운영자에게 별도 기준 작성을 요구하지 않는다. [검수 절차](SUBMISSION_INSPECTION.md) · [프런트 인계 #363](https://github.com/makee-ham/room-management-system/issues/363)

## #589 런타임 버전 구분 — 개발 후보

개발자 runtime-status와 overview의 source에 `releaseVersion`(백엔드 소스 릴리스)과
`apiSchemaVersion`(OpenAPI info.version)을 추가한다. 기존 `apiVersion`은 명세 버전의
호환 별칭으로 유지한다. 현재 후보는 각각 `1.0.0` / `0.6.0`이며 Deno 엔진 버전과 다르다.
구형 응답의 릴리스는 추측하지 않고 확인 불가로 표시한다. 개발자 전용 권한을 유지하며
아직 운영 재배포·프런트 수정 완료가 아니다. [표시·fallback·검증 계약](RUNTIME_VERSION_589.md)을 따른다.

## #577 관리자 타입별 단가 변경 추가

사용자 선택으로 v1.0.0에 `PUT /v1/room-types/{roomTypeId}/cleaning-fee`를 추가한다. 기존 GET의 가격/version으로 확인하고 `baseCleaningFee`·`expectedVersion`·`confirmFutureTargetsOnly:true`와 Idempotency-Key를 보낸다. 기존 미래청소/진행청소/확정수당은 유지한다. 성공·재전송·409 후 목록을 새로 조회한다. API source는161paths/174operations다. 프런트정본의기준snapshot을 임의변경하지않으며 관리자화면연결/활성화/실사용은미완료다. [전체계약·운영경계](ROOM_TYPE_CLEANING_FEE_577.md)를 따른다.

# 프론트엔드·Codex API 연동 가이드

## 2026-10-31 #534 배정 메모 v1.0.0 인계 — dev 병합·운영 미배포

백엔드 PR #539는 dev `46e47ed`에 병합됐다. draft/change의 선택 `instructionMemo`와
배정/업무 읽기를 추가했으며 생략은 유지, null/빈 입력은 초기화다. 프런트 구현·연결은
[#270](https://github.com/makee-ham/room-management-system/issues/270)에서 진행한다.
CI41079932523의 application/migration(source-only)는 PASS지만 실제 전체 DB 검증과 운영
적용은 NOT RUN이다. DB/API 배포 확인 후 활성화하고 메모로 사진·검수·수당 조건을 바꾸지 않는다.
[전용 계약 및 다른 채팅용 진행 순서](./ASSIGNMENT_INSTRUCTION_MEMO_534.md)에 main hotfix
포함 확인, 격리 CI 사전 승인, release/main 병합·proof 확인, 운영 migration 별도 승인,
DB → API/Swagger → 프런트 연결·실사용 확인을 정리했다. 이 인계 자체는 DB 실행 승인이 아니다.

같은 날 후보 재확인: 로컬 `release/v1.0.0@6d13f13`에는 #534 기능·#540 인계·#544 경합 검사
준비와 main hotfix가 모두 포함됐다. 확인 당시 원격 릴리스 브랜치·PR은 없고 실제 전체 DB·운영
적용도 NOT RUN이다. 후속 변경 대조·최종 입력 동결 → 실행 전 승인 → 전체 DB 검증 → main 병합
및 동일 입력 proof 확인 → 운영 별도 승인 → DB/API/Swagger → 프런트 순서로 이어간다.
직전 후보의 인계 누락·미커밋 작업 설명은 과거 기록이며 상세 문서의 최신 checkpoint를 따른다.

## 2026-10-25 #396 읽기 전용 초기화 영향 조회 — 운영 미배포

`GET /v1/developer/reset/preview`는 조건/body 없이 개발자 access token만 받는다. 기존 인증과
비밀번호 변경 조건을 통과한 뒤 DB가 수집 전후 최신 개발자 role/status/session을 확인한다.
응답 `preview`에는 snapshot 시각/진단 ID와 preserve/mixed/reseed/clear/review 후보 그룹의
관계 수·관찰 행 수·exact 여부, 누락/미분류/미지원/상한 초과 건수, 고정 blocker 코드만 있다.
개별 업무 값·계정 ID·PIN·사진 식별자·테이블명은 반환하지 않는다. 응답은 no-store다.

`diagnosticComplete=true`여도 `executionEnabled=false`다. 후보 그룹의 건수는 확정 삭제
건수가 아니며, `exact=false`의 observedRows는 누락 또는 상한 때문에 전체 합계가 아니다.
snapshotId는 실행 token·CAS·백업/복구 증명이 아니다. 실제 초기화 경로는 없으며 신규 SQL을
실행하거나 프런트 화면을 수정하지 않았다. 개발자 콘솔 UI 연결은 별도 범위다.
source OpenAPI 156 paths / 168 operations. [전체 계약](./DEVELOPER_RESET.md).

후속 행 후보 수집에서는 `rowImpact`를 추가한다. 보존·기준 객실·업무 초기화·템플릿 원본·사진 HOLD·
미분류 행의 합계, Auth ID-only census의 계정 분류, 현재 실제 FK의 충돌/누락/NULL 건수만 제공한다.
`available=false`는 이전 inventory-only collector 또는 미수집 상태이며 통과가 아니다.
`rowImpact.diagnosticComplete`와 `referencesValid`는 건수 기반 현재 FK 진단이다. 동일 건수 내용
교체·삭제 순서·유효 승인·복구 증명을 뜻하지 않으며 실행은 항상 false다. 원본 행/ID/비밀번호/PIN은
응답에 없다. 운영 배포·DB 실행·프런트 변경은 여전히 NOT RUN이다.

## 2026-10-25 #415 합성 기준선 통합

#453/#455 계산 개선은 v0.9.5 이후 운영에 포함됐다. PR456의
[합성 CPU 기준선](./ASSIGNMENT_HYDRATION_COST_BASELINE.md)을 최신 dev와 통합한다.
CPU 비교는 실제 API·DB·네트워크·사용자 대기 시간의 개선율이 아니다.
신규 bounded hydration RPC의 source 후보를 준비했다. 실제 DB 실행·운영 적용·속도 계측은 NOT RUN이며 #415는 OPEN이다.
기존 endpoint/Swagger/프런트 호출을 유지한다. Full DB는 NOT RUN이며
최종 릴리스 1회 실행 전에 별도 승인을 받는다.

## 2026-10-25 #487 보안 패치 후보

Zod·fast-uri 및 Edge 생성물 보안을 보완한다. 정상 API 계약과 프런트 연결은 동일하며 운영 미배포다.
검증·도달 범위·DB 승인 경계는 [보안 기록](./DEPENDENCY_SECURITY_487.md)을 따른다.


## 2026-10-25 dev 통합 — #485

운영의 마지막 확인 기록은 [v0.9.9 배포](https://github.com/wrongstory/room-management-system-backend/pull/477#issuecomment-6359461664)의 API53 / migration122 / main3e805249다. 아래 과거의 현재·후보·미배포 표현은 각 checkpoint 당시 상태다.
이번 변경은 main의 검증·문서 보완을 dev로 복원하며 API 계약·운영 runtime·migration 파일을 변경하지 않는다. dev의 #479/#480 보안 의존성과 #481 PIN 오류 진단은 보존하며 아직 운영 반영과 구분한다.
Full DB/SQL/upgrade/경합 및 운영 migration은 이번 작업에서 NOT RUN이다. 최종 릴리스의 실제 DB 실행 전에 별도 사용자 승인을 받는다. 프런트 코드 변경이나 새 API 연결은 필요하지 않다.
세부 검증·인계는 [통합 기록](./RELEASE_VALIDATION_BACKPORT_485.md)을 따른다.


## #411 사진 최종 등록 왕복 감소 — 2026-10-22 미배포 후보

최종 등록과 권한 있는 사진 목록 조회를 하나의 내부 RPC로 묶는
[후속 계약](./PHOTO_FINALIZE_ROUNDTRIPS_411.md)을 준비했다. 공개 API/JSON 변경은 없고
프런트 DOCS/32의 순차 큐·동일 key/Blob·snapshot/null fallback을 유지한다.
새 `photo_db_finalize_snapshot` timing은 합친 왕복이며, 개별 finalize/snapshot 수치와 혼합하지 않는다.
새 SQL 적용은 실행 전 사용자 승인 대상이고 운영 API51에는 아직 포함되지 않았다.

## #415 후속 상태 — 2026-10-13 운영 미반영

PR453은 최신 CI38361677993 application/manifest PASS와 독립 QA 확인 후
dev153ab78에 병합했다. 대상별 일정 이력 색인은 개발 통합 완료이며 운영 미배포다.
후속 후보는 이월 표시의 filter/sort 임시 배열을 한 번 순회하는 집계로 바꾼다.
API/Swagger/프런트 호출 변경, DB/SQL/migration 변경은 없다.
최근 이월 사유·동일 revision의 입력 순서·횟수 상한·과거 배정 표시는 유지한다.
실제 속도 개선률은 미측정이다. 전체 DB 검증은 최종 릴리스 1회,
마이그레이션/재구축은 실행 전 사전 승인을 받아야 한다.

## 2026-10-13 후속 인계 — 운영 미반영

- #450은 dev `07e582a`에 squash 병합했다. CI38359779767 재실행 PASS,
  통합 Node2996·독립 QA167 PASS. 116은 #416 송금 basis, 117은 #414 주급 wrapper로
  중복을 제거했다. 실제 DB/성능/운영 적용은 NOT RUN이다.
- #415 후속은 배정 카드의 일정 이력을 요청 안에서 대상별로 한 번 묶어
  다른 객실 이력을 반복 탐색하지 않는 후보다. DB 요청 수와 최종 권한 검사 순서는 유지한다.
  API/Swagger/프런트 호출 변경 없음. 체감 개선률은 아직 측정하지 않았다.
- 전체 DB 검증은 최종 릴리스 1회이며 마이그레이션/재구축 실행 전 별도 승인을 받는다.
  프런트 소스 변경 없이 기존 운영 기능과 미배포 후보를 구분한다.

## #416 주급 목록 서명 준비 — 미배포 코드 후보

동일 목록의 페이지 cursor들이 요청 안에서만 서명 키 준비를 공유한다.
API/토큰/금액/권한 계약은 동일하고 프런트 재연결이 필요하지 않다.
DB/migration 변경은 없다. [범위와 검증 상태](./PAYROLL_CURSOR_PERFORMANCE_416.md)를
따르며 전체 화면 속도 개선률이나 운영 적용 완료로 안내하지 않는다.

## #414 주급 집계 재사용 — 2026-10-13 미배포 후보

[SQL 호출 내 집계 재사용](./PAYROLL_PROJECTION_REUSE_414.md)은 기존 API/필드/페이지 계약을
바꾸지 않는다. 기존 batch와 페이지별 최신 summary를 사용하며 프런트 재연결은 필요 없다.
반복 JSON 필드 접근의 내부 계산 재사용 후보이며 실제 속도 개선은 아직 측정하지 않았다.
금액/권한 캐시·summary 생략·실제 지급 원장 변경은 없다. 최종 DB·운영 적용은 승인 대기다.

## #416 주급·송금 표시 반복 집계 — 미배포 후보

2026-10-13 PR #449는 송금 표시용 주급 근거 helper 내부의 반복 평가 가능성을 줄인다.
8개 금액·표시 유지/금액 근거 변경 재확인·권한·CAS 계약은 동일하다. 새 API나 프런트
재연결은 필요하지 않으며, 별도 주급 목록 요청과의 중복 제거/요청 간 캐시는 범위 밖이다.
신규 미적용 migration116은 파일만 준비했고 실제 DB 검증/적용·성능 측정은 NOT RUN이다.
운영 기능이나 측정된 속도 개선으로 안내하지 않는다. [검증 상태와 릴리스 gate](./PAYROLL_BASIS_PERFORMANCE_416.md).

## #446 오늘·내일 배정 — 미배포 후보

자정 후속 후보는 [KST 00:00 이월 계약](./ASSIGNMENT_MIDNIGHT_ROLLOVER_446.md)을 따른다.
전날 내일 계획은 담당을 유지하며 오늘로 표시되고, 전일 미착수는 현재 담당이 종료된다.
선택일 D와 카드 `planningDate`를 사용하고 원 `serviceDate`를 재작성하지 않는다.
신규 HTTP 경로/필드는 없으며 admin/maid 오늘 목록은 미래 계획을 제외한다.
실제 DB/운영 적용은 NOT RUN이다. 프런트 #219 연동은 배포 확인 후 진행한다.

2026-10-13: PR #447은 required application/migration CI38357361243 및 독립 통합 QA 후
dev `8f13d09`에 병합됐다. Node2,987개·독립 통합340개 PASS. 개발 migration 검사는
manifest115 검사만 수행했으며 전체 DB·SQL·운영 적용은 NOT RUN이다. 운영 연결은
릴리스 배포 확인 뒤 진행한다. 최종 전체 DB 검증은 실행 전 사용자 승인 후 1회 수행한다.

[배정 탭 계약과 검수 사례](./ASSIGNMENT_PLANNING_TABS_446.md)를 따른다. 내일은 주 배정,
오늘은 기존 계획 조회·수정이며 양쪽 모두 미완료 과거 업무를 포함한다. 생성일/통보일로
탭을 나누거나 응답의 과거 serviceDate를 삭제하지 않는다. 선택한 계획일을 모든 배정 API에
동일하게 전달하고 그날 근무 희망자를 사용한다. 담당 변경 POST에도 `serviceDate`를 전달한다.
추가 카드 필드 `planningDate`는 통보/변경 이력의 계획일이고 기존 `serviceDate`와 구분한다.
독립 QA의 scheduler/메이드 조회/기존 담당 변경 연결과 업로드·검수 부하 분리를 source로
보완했고 독립 재QA에서 계획일 successor 승계 결함의 소스상 해소도 확인했다.
기존 조회 RPC는 유지하고 새 계획일 조회 RPC로 분리해 구 API와 롤링 호환을 보존한다.
실제 DB 검증·적용·운영 배포 전 후보이므로 운영 연결은 진행하지 않으며
프런트 소스는 변경하지 않았다. 아래 운영 완료 항목과 구분한다.

## #442 공통 인증 성능 개선 — 미배포 후보

[공통 인증 조회 통합 후보](./AUTH_CONTEXT_PERFORMANCE_442.md)는 일반 API 인증 DB 왕복을 2→1로
줄이며 성공 DTO·프런트 호출은 유지한다. 신규 503 `AUTH_CONTEXT_UNAVAILABLE`은 로그인 만료가
아니므로 자동 로그아웃/빈 목록 대체 없이 재시도 안내가 필요하다. 401 처리는 그대로다.
Swagger source에 반영했지만 DB 검증·운영 배포 전이다. 아래 v0.9.4의 운영 완료 항목과 구분한다.

## 2026-10-10 최신 운영 상태 — v0.9.4 / API45

[v0.9.4 배포 및 프런트 인계](./RELEASE_V0.9.4_DEPLOYED.md)가 아래 과거 후보/미배포 기록보다 우선한다.
main `a0cef206c7672541494696bec47ae0ca62723322`, API ACTIVE45, Swagger151 paths/163 operations.
Drive 생성 ACK 재사용(#434/435)과 DB·Drive 세부 계측(#436/437)이 운영에 반영됐다.
신규 SQL0/이번 배포 migration 실행0. 승인된 release 전체 DB 증거는 main에서 재사용했다.

프런트 DOCS/32(dev82bc340) 보고상 snapshot 옵션은 Production/Preview에서 이미 활성화됐다.
프런트 소스/옵션은 이 작업에서 변경하지 않았다. 현재 운영 화면에서 재측정할 수 있지만
v0.9.4 실제 업로드 속도·HEIC/20장·오류 복구 UAT는 아직 NOT RUN이다.
전역 순차 큐·같은 key/Blob 복구·nullable snapshot fallback을 유지하고 숫자 timing은 선택적으로 읽는다.
세부 계약과 재측정 항목은 위 인계 문서 및 [#436](./PHOTO_STAGE_TIMING_436.md)을 따른다.
삭제·썸네일·안전한 병렬화는 이번 배포 완료 범위가 아니다.

## 과거 checkpoint: 2026-10-10 #411 업로드 성능 후속 — 당시 운영 미배포 후보

#435는 dev 병합 완료/운영 미배포다. 후속 [DB·Drive 세부 계측 #436](./PHOTO_STAGE_TIMING_436.md)은
DB RPC별 시간과 Drive token 대기 누적을 추가한다. 합계/하위/병렬 대기의 중복을 주의하며
클라이언트 호출 시간만으로 DB 잠금이나 Google 내부 지연을 확정하지 않는다.

사용자 우선순위는 업로드 개선이며 삭제 기능 개발은 보류한다.
Drive 중복 조회 감소와 추가 Server-Timing은 [#411 후보 인계](./PHOTO_UPLOAD_PERFORMANCE_411.md)를 따른다.
JSON·인증·CAS 계약 변경은 없고 프런트 수정 없이도 배포 뒤 정상 ACK 경로에 적용된다.
142호 5장 실사용에서는 이미 includePhotoSlots=true 및 성공 후 GET 생략이 확인됐다.
아래의 옵션 활성화 미확인 문구는 이전 배포 시점 기록이며 전체 실기기 UAT PASS를 뜻하지 않는다.
같은 collection의 전송 병렬화는 아직 지원하지 않는다. 숫자 timing/브라우저 구간별 실측을 프런트에서 담당한다.

## 과거 checkpoint: 2026-10-10 v0.9.3 / API44

[운영 배포 기록](./RELEASE_V0.9.3_DEPLOYED.md)이 아래 과거 후보/미배포 표기보다 우선한다.
main72771b5, API ACTIVE44, Swagger151 paths/163 operations 게시·동일성 검증 완료.
신규 SQL/운영 migration0이며 전체 DB 검증은 최종 릴리스1회 후 main에서 성공 증거를 재사용했다.

송금 표시 `GET /v1/payroll/remittance-markers`에 `weekStart`와 최대10명의 `maidProfileIds`
CSV 문자열을 전달할 수 있다. 기존 단건 API도 유지한다. 가능일 완전성 검사·배정 조회 병렬화와
성공 업무 응답의 선택 `api_total` 계측이 운영에 반영됐다. 오류를 빈 목록/미송금으로 숨기지 않는다.
[프런트 #207 인계](https://github.com/makee-ham/room-management-system/issues/207#issuecomment-6094034492)에
연결 계약·후속 범위·미검증 항목을 구분했다. 프런트 소스/flag는 변경하지 않았으며 실제 계정
UAT·사진 snapshot 옵션 활성화·p50/p95는 여전히 후속이다. 공개 smoke PASS와 실사용 검증을 구분한다.
## 과거 checkpoint — 2026-10-10 v0.9.3 준비

현재 운영은 v0.9.2/API43/history112이며 아래 과거 준비 기록은 보존한다.
최종 dev85d8d69의 가능일 완전성·공통 timing·송금 묶음 GET·배정 대기 개선은
dev 병합 완료/운영 미배포다. 후보 Swagger는151 paths/163 operations이며
현재 운영150/162와 구분한다. [v0.9.3 gate·복구·미검증](./RELEASE_V0.9.3.md)을 따른다.
운영 배포 확인 전 batch 연결이나 사진 snapshot 옵션 활성화를 요청하는 문서가 아니다.
GET `/v1/payroll/remittance-markers`의 `maidProfileIds`는 UUID 배열이 아닌
쉼표로 합친 문자열(1~10명)이다. 기존 단건은 유지하며 오류를 미송금으로 치환하지 않는다.

## 2026-10-09 운영 기준과 #406 패치 준비

운영은 v0.9.0/main d9e053b, API41, migration111 기준이다. 아래 10월7일
미배포 설명은 당시 source 등록 이력이다. #336의 11개 API는 이미 배포됐으며
실제 업무 UAT 완료를 의미하지 않는다. #406은 PUT CORS·사진 개수20 schema·
배포 표기만 정정한다. 사용자 병합/재배포 승인 후 [v0.9.1](./RELEASE_V0.9.1.md)을
준비 중이고, 이 패치의 운영 반영은 아직 완료하지 않았다.

## 2026-10-07 #336 정식 source API·Swagger 연결 — 운영 미배포

`dev@ac8c775` 기반 `codex/336-latest-dev-integration`의 미게시 후보에 #336을 기본
Fastify/Edge dispatcher와 전역 source Swagger로 연결했다. 현재 source OpenAPI는
**150 paths / 162 operations / 335 unique safe error codes**, migration111개다.
신규11개 operation의 `x-implementation-status`는 `source-registered-not-deployed`다.
운영 API·hosted Swagger·Pages 또는 프런트 화면 제공 완료를 뜻하지 않는다.
최종 검증·QA·CI·dev/릴리스·운영 승격 후 해당 계약으로 client를 재생성한다.

`B = /v1/cleaning-history/submissions/{sourceSubmissionId}/supplemental-room-issues`다.
모든 명령은 Bearer 인증·최신 DB session/role/status 및 실제 업무 접근을 재검증한다.

GET/list의 신고마다 현재 종결 상태를 제공한다. `closureRevision: 0`이면 `closedAt`과
`closedByProfileId`는 null, `closureRevision: 1`이면 종결 시각과 실제 처리 관리자 UUID다.
관리자 공동 화면은 종결 후 GET/list를 다시 조회해 현재 상태를 반영한다. POST finalize의
응답/멱등 재시도는 최초 신고 snapshot이며 이 세 필드를 포함하지 않는다. 이를 현재
종결 상태로 해석하지 않는다. 이 계약은 검증된 source 후보이며 아직 운영 미배포다.

| 경로 | 메서드 / operationId | 소비 기준 |
| --- | --- | --- |
| `B/source` | GET `getPostApprovalRoomIssueSource` | 원 제출과 접근 범위 조회 |
| `B/drafts` | POST `savePostApprovalRoomIssueDraft` | 새 초안/메모 CAS 저장 |
| `B/drafts/{clientReportId}` | GET `getPostApprovalRoomIssueDraft` | 현재 draft/evidence revision과 nullable reportId 복구 |
| `B` | GET `listPostApprovalRoomIssueReports` | 같은 source 최신50개, query/cursor 입력 없음 |
| `B` | POST `finalizePostApprovalRoomIssueReport` | 새 accepted 증빙으로 불변 신고 확정 |
| `B/{reportId}` | GET `getPostApprovalRoomIssueReport` | 확정 신고 상세 조회 |
| `B/{reportId}/close` | POST `closePostApprovalRoomIssueReport` | 관리자 종결 event 추가 |
| `B/drafts/{clientReportId}/evidence/{evidenceId}/upload` | POST `uploadPostApprovalRoomIssueEvidence` | raw JPEG/WebP/HEIC/HEIF 최대5MiB, 3개 CAS header |
| `/v1/post-approval-room-issue-evidence-uploads/{operationId}` | GET `getPostApprovalRoomIssueEvidenceUpload` | 안전한 상태/leaseVersion 조회, 실행 권한 부여 아님 |
| `/v1/post-approval-room-issue-evidence/{evidenceId}/versions/{revision}/content` | GET `getPostApprovalRoomIssueEvidenceContent` | 서버 중계 JPEG/WebP binary, no-store |
| `/v1/post-approval-room-issue-evidence-uploads/{operationId}/handover` | POST `handoverPostApprovalRoomIssueEvidenceUpload` | 관리자만 expectedLeaseVersion으로 인계 |

활성·비밀번호 변경 완료 관리자는 같은 초안/신고/안전한 업로드 상태를 공유한다. 메이드는
원 수행 여부와 무관하게 본인 실제 통보 배정 이력이 있는 source만 접근하며 다른 메이드 초안/업로드 실행 권한은
받지 않는다. 담당 종료·제출/승인·경과 일수만으로 조회를 차단하지 않는다. 원 제출이
반려/대체된 후에도 기존 신고 조회·증빙 열람·관리자 종결은 유지하지만 신규 확정 가능
여부는 별도 서버 상태로 판정한다. 작성자·원 수행자·실제 신고/인계/종결 처리자는 보존한다.

POST는 `Idempotency-Key`를 사용하고 동일 키·동일 payload 재시도만 receipt를 재사용한다.
업로드는 단일 `If-Draft-Revision`/`If-Evidence-Revision`/`If-Item-Revision` decimal header를
보낸다. 409이면 최신 revision/state를 다시 조회하며 client가 actor/session/fence/provider
locator를 지정하지 않는다. 최종 신고의 evidence 배열은 새 증빙의 현재 revision 및
displayOrder를 그대로 보낸다. 기존 원 제출 사진을 새 신고 증빙으로 재사용하지 않는다.

전용 `POST_APPROVAL_ROOM_ISSUE_HANDOVER_KEY_BASE64`가 없으면 조회는 유지하고 인계만
503 `POST_APPROVAL_ROOM_ISSUE_EVIDENCE_RETRY_REQUIRED`로 안전하게 거부한다.
[키 구성과 저장 기준](./ENVIRONMENTS.md)을 따른다. ephemeral Python codegen은 신규
JSON operation9개를 검증했지만 raw binary upload 메서드 및 content binary parser는
자동 생성되지 않으므로 프런트 client에서 각각 별도 binary transport로 연결해야 한다.
현재 실제 Drive/UAT·프런트 소스 변경은 없다. [전체 증거와 후속 gate](./POST_APPROVAL_ROOM_ISSUE_REPORT.md)를 따른다.

### 이하 과거 scoped handoff 이력

> 현재 #330은 dev cf22727(#318 병합 완료) 통합 후보로 migration108/OpenAPI139 paths·150 operations다. 아래 초기 수치는 과거 이력이며 새 후보의 전체 검증·운영 반영은 후속이다. 촛불 최소 조회/공동 조정과 날짜 조회·제한 세션 계약을 함께 보존한다. 프런트 소스는 변경하지 않았다.

> 2026-10-05 #330 최신 dev 통합 후보는 103 migrations/source OpenAPI 목표138 paths/149 operations다. 최소 조회와 기존 촛불 변경만 active/password-complete/live-session admin/maid가 사용하며 일반 객실/PIN 권한은 넓히지 않는다. #336 신고 정책은 제외한다. #383/#382/#329/#318 후속 dev 재통합·전체 DB·독립 QA·새 exact-head CI와 release/운영 승격은 별도 gate다. 프런트 source·운영/UAT는 이번 병합 준비로 완료되지 않는다.

> #330 촛불 공동 관리 source 후보: [전용 연동 문서](./ROOM_CANDLES_330.md). 새 최소 조회와 기존 변경 endpoint의 메이드 권한 확대는 release/운영 배포 후에만 사용한다. 아래 운영 snapshot 기록과 혼동하지 않는다.

### 과거 #330 최초 인계 문구

이 문서는 `wrongstory/room-management-system` 프론트와 해당 저장소에서 작업하는 Codex가 백엔드 동작을 추측하지 않고 연동하도록 만든 handoff 문서다. 제품 정책은 [AI 백엔드 제품 가이드](./AI_BACKEND_PRODUCT_GUIDE.md), HTTP 계약은 **실행 중인 Edge Function의 OpenAPI JSON**이 정본이다. 과거 v0.4.0 인계는 historical workflow 참고용이고, 현재 계약은 production OpenAPI 0.5.1과 이 문서를 우선한다.

### 후속 scoped 인계 이력

## 제한 계정의 앱 재시작 후 제출 (#641, 배포 후보)

1. 기존 세션으로 `GET /v1/limited/attempts`를 조회하고 선택한 항목의 `attemptId`, `assignmentRevision`으로 `GET /v1/limited/attempts/{attemptId}?assignmentRevision=...`를 호출한다.
2. 상세 응답의 `capability.kind`가 `upload_submit`이고 `allowedActions`에 `submit`이 있을 때만 최상위 `submissionRevision`을 읽는다. 0도 유효하다. 제출 요청의 `expectedRevision`에 이 값을 그대로 넣는다. 필드가 누락됐을 때는 제출을 보류한다. `assignmentRevision`과 `executionVersion`은 제출 버전을 대신할 수 없다.
3. `finish_current`와 `evidence_upload` 응답에는 이 필드가 없다. `SUBMISSION_VERSION_CONFLICT`를 받으면 상세를 다시 조회하고 권한이 살아 있는지 확인한다. 성공 응답을 잃은 경우 기존 요청 본문·멱등 키로 재시도한다. 제출 성공 뒤에는 새 제출 권한이 종료된다.

배포 순서는 통합 후보의 격리 DB 검증, 승인받은 운영 migration, API·Swagger 배포, 프런트 연결이다. 제한 계정의 신규 로그인과 사진 원본 조회 정책은 기존 계약을 따른다.

## 2026-10-03 #329 A안 handoff — 백엔드 구현 중

제한 업무는 최초 제한 전환 당시의 유효·미폐기 로그인 세션으로만 재진입한다.
`/v1/auth/me`나 새 로그인을 제한 계정 bootstrap으로 사용하거나 일반 active 계정으로 위장하지 않는다.
기존 token을 정상 복원한 경우에만 전용 제한 업무 discovery를 호출하고 서버가 반환한 exact
attempt/revision/action 범위만 표시한다. 최초 freeze에 포함된 여러 기기는 각각 기존 유효 세션을 사용할 수 있다.
token을 삭제한 cold start·freeze에 없던 새 기기/새 로그인·폐기/만료·정상 refresh 불가이면
관리자 인계·재배정 안내가 필요하다. 앱 재진입은 2h/24h 유예를 연장하지 않는다.
새 목록은 로컬 검증을 마친 진단용 Draft source 계약이며 현재 운영 사용 가능 API로 간주하지 않는다.
프런트 source는 담당자가 별도로 개발하며 백엔드 합성 검증만으로 실제 cold start E2E PASS를 선언하지 않는다.
[제한 세션 재진입 계약](./LIMITED_SESSION_REENTRY.md)에 DTO·오류·검증 상태를 기록한다.
scoped 프런트 기준 main `d509b44`/dev `09ed284`는 유지하며 전역 제품 snapshot을 갱신하지 않는다.

> 2026-10-03 #331 구현 후보 인계: 별도 송금 표시 GET/PUT·reconfirm·history 3 paths/4 operations를 추가한다. 사용자 결정은 종료 주차·양수 신규 on 및 on 유지 별도 재확인이다. cycle.status/PAID로 스위치를 계산하거나 off에 reopen을 사용하지 않는다. [표시 전용 API 계약과 검증 상태](./PAYROLL_REMITTANCE_MARKER.md)를 따른다. 목표 source 명세는 137 paths/148 operations이며 프런트 구현·운영 제공 완료는 아니다.

> 2026-10-03 최신 기준: #325는 [PR #358](https://github.com/wrongstory/room-management-system-backend/pull/358), source `78582789ce66a92d9aae3072b7b8fbc6d5fa9843` → dev squash `d65f4f600f856bd990b52762cf57530830970f12`로 source/dev 완료했다. exact tree CI `37093733970` application/migration PASS·독립 QA98/100이며 초기 CI 실패는 이력으로 보존한다. 아래 #325 후보 표현은 과거 checkpoint다. 현재 #324의 객실별 확정/미확정 주급 근거 조회는 이 dev/97 migrations에서 시작한 후보이며 [조회 계약](./PAYROLL_WORK_DETAILS.md)을 따른다. 운영·프런트·main·recovery는 변경하지 않는다.

> 2026-10-03 현재: #327은 [PR #357](https://github.com/wrongstory/room-management-system-backend/pull/357)의 source `22cbf0be9ed2c5e228e6c5091059c2052a61adce` → dev squash `b6f799811416fad6f80dba3d721ba279159c0aa8`로 완료했다. source/dev/CI merge tree 동일, required CI `37086130779` application/migration PASS·독립 QA98/100이다. 아래 #327 후보·#328 Draft 문구는 과거 checkpoint다. #325는 이 dev/96 migrations에서 최신 주급 조정 원장 CAS 조회를 추가하는 별도 후보다. [조회 계약과 검증 상태](./PAYROLL_ADJUSTMENT_BOOK.md)를 따르며, 운영·프런트 제공 완료를 뜻하지 않는다.

> 2026-10-03 현재: #328은 [PR #351](https://github.com/wrongstory/room-management-system-backend/pull/351)의 source `76e2780c0304a7336433cdd17e585610360785e3` → dev squash `3968e42967c8ad223661b7a3eb4ce200aabd2499`로 완료했다. 두 tree와 CI merge tree가 같고 required CI `37027527827` application/migration PASS·독립 QA98/100이다. 아래 Draft·후속 gate 표현은 과거 checkpoint다. #327은 이 dev/95 migrations에서 관리자 open 사건 목록을 구현 중인 후보이며 현재 source OpenAPI 목표는 132 paths·142 operations다. 신규 96번째 migration과 검증·운영 제외 범위는 [관리자 미퇴실 목록 계약](./CHECKOUT_INCIDENT_ADMIN_LIST.md)을 따른다. production/main/recovery·프런트 UI/UAT 완료를 뜻하지 않는다.

> #328 최신 gate(2026-10-03): 세션 만료·KST fixture 보완 후 local 개별 검증은 PASS다(Node859·Edge323·Python95·같은 migration SHA의21 upgrades·전체SQL4161·KST145·전체동시성·fresh95·advisors0·합성복구). 초기 전체 `db:test` FAIL과 원래 CI `37017832732`의 migration FAIL은 이력으로 보존한다. 최종 독립 QA·새 exact-head CI·dev 통합은 후속 gate이며 [PR #351](https://github.com/wrongstory/room-management-system-backend/pull/351)은 아직 Draft다. [상세 실행 기록](./ASSIGNMENT_SCHEDULE_SNAPSHOT.md#보완-후-local-개별-최종-검증)을 따른다.

이 문서는 정본 `makee-ham/room-management-system` 프론트와 해당 저장소에서 작업하는 Codex가 백엔드 동작을 추측하지 않고 연동하도록 만든 handoff 문서다. 제품 정책은 [AI 백엔드 제품 가이드](./AI_BACKEND_PRODUCT_GUIDE.md), HTTP 계약은 **실행 중인 Edge Function의 OpenAPI JSON**이 정본이다. 아래 날짜별 runtime·v0.4.0 인계는 당시 검증 이력이며 최신 운영 상태를 재선언하지 않는다. source 후보를 production 계약으로 간주하지 않는다.

2026-09-23 운영 Git 정본은 `main@10a1f814649e92260e9e7353ab242400311b429e`, 최신 기능 통합 지점은 `dev@1a28263567b44661a1d6fdc3e4f99be8f55ff8de`다. 개발 정본은 OpenAPI 0.5.1 / 129 / 139이고 마지막으로 검증된 production runtime은 OpenAPI 0.5.1 / 128 / 138의 `api` ACTIVE v24다. #256 사진 정규화와 #250/#264 배정 후속의 Edge/Pages 배포는 아직 별도다. 프런트 제품 snapshot과 실제 소비/제공 차이, 변경 감시 규칙은 [프런트엔드 계약 snapshot](./FRONTEND_CONTRACT_SNAPSHOT.md)을 함께 따르며 Git source 제공과 hosted runtime·실제 업무 mutation 검증을 같은 상태로 표현하지 않는다.

## 2026-10-03 #325 scoped 주급 CAS handoff — PR 생성 전 checkpoint

새 `GET /v1/payroll/adjustment-book?maidProfileId&weekStart`는 관리자에게
`{adjustmentBook:{maidProfileId,weekStart,currentBookVersion}}`을 제공한다.
현재·과거 KST 월요일을 검증하지만 version은 메이드 전체 원장의 CAS다.
기존 조정 row/mutation의 bookVersion을 최신값으로 사용하지 않는다.
정정·반전 직전에 조회해 expectedVersion으로 보내며 기존 stale409이면 재조회한다.
초기0도 서버가 판정한다. 200은 항목 취소 가능이나 이후 명령 성공 보장이 아니다.
필드·권한·safe error·GET-only/no-store와 검증 상태는
[최신 조정 원장 조회](./PAYROLL_ADJUSTMENT_BOOK.md)를 따른다.
프런트 main/dev의 DOCS/28 B02에 한정한 인계이며 프런트 구현·운영 배포는 별도다.

## 2026-10-02 #328 scoped 일정 handoff — 구현 후보

선행 source/dev는 #326 PR #350이 통합된 `f34dca3746a1e553a773470aba13b55fa95bf816`/94 migrations다.
#326 required CI `36987938462` application/migration PASS·독립 QA98/100과 동일 source/dev tree를
확인했다. 아래 #326 구현 후보·PENDING 표현은 병합 전 검증 이력으로 보존한다.

#328은 기존 `GET /v1/assignments` 및 `/{cleaningTargetId}/history`의 AssignmentCard에
nullable `scheduleSnapshot`/`currentDeparture`를 추가하는 95번째 로컬 검증 완료 후보다.
이 문서는 PR 생성 전 검증 시점 기록이며 최종 QA·exact-head CI·dev 통합은 연결 Issue/PR에서
확인하는 후속 gate다. 정확한 필드·capturedAt/최초 통보 actual·KST/legacy null은
[배정 일정 계약](./ASSIGNMENT_SCHEDULE_SNAPSHOT.md)을 따른다. Preview/commit 응답은 확장하지 않는다.

불변 통보 계획과 현재 실제 퇴실을 같은 값으로 덮지 않는다. history/includeHistory에서
`currentDeparture`는 항상 null이며 다른 담당자의 현재 예약으로 과거를 hydrate하지 않는다.
`nextCheckInAt`은 guest의 예정 체크인, `nextRoomArrivalAt`은 canonical segment의 객실 도착이다.
이동을 early guest check-in으로 해석하거나 `dueAt + 30분`·기본 시각을 보충하지 않는다.
이 정보는 표시이며 시작/PIN/취소 권한을 부여하지 않는다.
초기 adapter actor role과 마지막 RPC의 최신 DB role이 달라지면 기존
`ASSIGNMENT_ACCESS_REQUIRED` 403으로 닫는다. `p_expected_actor_role`은 서버 내부 binding이며
클라이언트가 보내는 신규 role 필드가 아니다. 기존 인증/권한 오류 흐름으로 처리한다.

새 JSONB 원문·내부 binding은 Data API로 직접 읽지 않고 기존 배정 HTTP 카드의 공개 DTO로
소비한다. 두 저장 테이블의 authenticated SELECT는 pre95 명시 컬럼에만 유지한다.
기존 명시 컬럼/count/join·RLS는 유지하지만 `SELECT *`/whole-row 및 새 컬럼 직접 SELECT는
의도적으로 `42501`이다. 업무 authority나 기존 HTTP 경로/오류 코드를 확대하지 않는다.
마지막 grant 보완 전 Node 859·Edge 323·Python 95와 fresh 95/94→95 upgrade PASS를 확인했으나
이 보완까지 포함한 최종 local Node 859·Edge 323/bundle 17,240,852 bytes·Python 95·
SQL 4,152·21 upgrade·KST 145·동시성·fresh 95·advisors 0건·합성 백업 복구는 PASS다.
최종 QA·CI/dev 근거는 [Issue #328](https://github.com/wrongstory/room-management-system-backend/issues/328)의
연결 PR에서 확인한다. 22:56 KST 최신 main/dev refs도 동일하며 전체 text tree를 확인한 결과
두 테이블 직접 Data API/whole-row 소비는 없다. 현재 배정/이력은 HTTP API를 사용한다.
이는 정적 호환성 점검이며 신규 필드의 실제 소비·운영 UAT를 PASS로 선언하지 않는다.

scoped ref는 main `d509b44b1371f25d73891e04d355b0cb0e923f5f`, dev
`09ed28446a4fd43919cddb29ebe442b848548ab8`로 유지한다. dev의 admin 예약 cache 기반 badge
`:9359–9366`와 메이드 API 미제공 문구 `:9312`를 서버 snapshot으로 연결하는 일은 프런트 담당
범위다. main에는 해당 live badge helper 및 DOCS/29·30이 없다. 전역 제품 snapshot은 갱신하지 않는다.
검증·승격된 OpenAPI로 generated client를 재생성하고 실제 소비/UAT를 별도로 확인해야 하며
백엔드 후보만으로 현재 운영 화면 지원을 선언하지 않는다. 다음 backend 순서는 #328 → #327이다.

## 과거 2026-10-02 #326 scoped 조회 handoff — PR #350 병합 전 이력

백엔드 선행 dev 기준은 `f72c43d4ac9d8b5abc4e700dd38392cc01ba804a`/93 migrations다.
#348 취소 정책은 source/dev 통합됐지만 운영 승격은 별도이고, #326의 94번째 migration·additive
DTO는 구현 후보다. 기존 131 paths·141 operations를 유지한다. 프런트 scoped 확인 ref는 main
`d509b44b1371f25d73891e04d355b0cb0e923f5f`, dev
`09ed28446a4fd43919cddb29ebe442b848548ab8`이며 전역 프런트 제품 snapshot을 바꾸지 않는다.

- 배정 카드, impact의 draft/blocked/unassigned 행, Preview, 신규 commit 결과는 실제 `sourceKind`,
  canonical `roomTypeSnapshot`, snapshot 요금·원/유효일·근거 있는 이월·취소 advisory를 소비한다.
  저장 원문 객체의 빈/비문자 선택 key는 SQL/카드 모두 unknown null로 정규화하지만 malformed
  신규 metadata pack은 안전한 500으로 실패한다. null을 현재 카탈로그로 채우지 않고 0원을 유지한다.
  Preview의 기존 `unknown` classifier와 canonical snapshot null은 구별한다. 과거 카드의
  날짜·객실·메이드 version도 유지한다.
- 신규 표시 metadata는 fingerprint에 포함하지 않지만 legacy elevator snapshot 누락 시
  현재 객실 A/B fallback 제거는 routing 입력을 `unknown`으로 바꾼다. 모든 기존 Preview
  fingerprint의 byte 동일성을 가정하지 말고 다시 Preview하여 새 제안/fingerprint를 사용한다.
- 기존 target ID와 `targetAssignmentVersion`을 cancel 경로/body의 `{targetId}`/`expectedVersion`으로
  연결한다. Preview의 `expectedAssignmentVersion`도 유지한다. 서버에
  `manualCleaningRequestId`/`targetVersion` 별칭을 추가하도록 요구하지 않는다.
- `canCancel`은 현재 관리자에게만 주는 advisory다. 메이드/이력의 false 표시 코드와 실제 HTTP
  오류를 혼합하지 않는다. PIN·기한·stale draft 조건을 클라이언트의 별도 취소 제한으로 복원하지 않는다.
- dev live 행 병합(`WIREFRAME/index.html:9348–9357`)의 현재 타입/요금 fallback, 취소 버튼
  (`:9379`)의 생성되지 않는 별칭 요구와 등록 근거 미연결이 남아 있다. 성공 후 객실 외에도
  배정/미배정/impact를 재조회해야 한다. 기존 생성·취소 endpoint/body는 재사용한다.
- 검증·승격된 OpenAPI를 받은 뒤 §3의 명령으로 generated client를 재생성하고 consumer를
  연결하는 일은 **프런트 담당자 범위**다. 프런트 코드를 수정하거나 실제 화면 UAT를 수행하지 않았다.

필드별 출처·legacy receipt null/`CAPABILITY_UNAVAILABLE`·DB 읽기 무변경·exact scoped 근거 및
검증 gate는 [배정 대상 조회 계약](./ASSIGNMENT_TARGET_READ_METADATA.md)을 따른다. snapshot 정규화
QA 1차 P2는 core raw normalizer/fresh strict parser 및 SQL Preview classifier 보완으로 정적
resolved이며 최종 upgrade/CI/QA/dev 완료와 구분한다.
표시 metadata에 기존 카드/DB/OpenAPI에 없는 100자 제한을 가정하지 않는다. QA 2차의 임의 상한
제거·1,001자 이름/실제 receipt 보존 회귀는 실제 검증했고 QA 1·2차는 정적 resolved인 구현 후보다.
기존 optimizer routing 문자열 상한/fresh pack reject는 유지한다. source/dev 완료는 문서·승인 source가
dev 정본에 포함되고 연결 GitHub Issue/PR의 exact-head required CI/최종 QA/실제 통합 근거를
확인해야 효력이 발생한다. 현재 이미 병합됐다는 뜻이 아니다. 후보 API를
운영 페이지의 사용 가능 기능으로 표시하지 않는다. 다음 backend 순서는 #326 → #328 → #327이다.

## 1. 계약을 받는 위치

운영 배포 계약:

| 목적 | URL |
|---|---|
| 사람이 확인 | `https://wrongstory.github.io/room-management-system-backend/` |
| Codex·코드 생성 | `https://wrongstory.github.io/room-management-system-backend/openapi.json` |
| snapshot 정보·SHA-256 | `https://wrongstory.github.io/room-management-system-backend/portal-manifest.json` |

GitHub Pages는 실제 production Edge의 `/openapi.json`을 배포 workflow가 검증·복사한 **읽기 전용 snapshot**이다. 공개 포털은 `Try it out`과 Authorization 입력을 비활성화하며 secret, 실제 전화번호, token 입력 용도로 사용하지 않는다. Edge Function을 새로 배포한 뒤 Pages workflow를 수동 실행해 snapshot을 갱신한다. 실행 중인 HTTP 계약의 최종 정본은 production Edge OpenAPI이고 Pages는 프론트 전달·codegen용 검증 snapshot이다.

로컬 API base URL:

```text
http://127.0.0.1:54321/functions/v1/api
```

| 목적 | URL |
|---|---|
| 사람이 확인 | `http://127.0.0.1:54321/functions/v1/api/docs` |
| Codex·코드 생성 | `http://127.0.0.1:54321/functions/v1/api/openapi.json` |
| runtime 확인 | `http://127.0.0.1:54321/functions/v1/api/health` |

Swagger UI 상단의 **OpenAPI JSON 내려받기**로 파일을 받을 수 있다. API base URL은 Pages OpenAPI의 `servers[0].url` 또는 배포 환경변수에서 읽고 Supabase project ref나 운영 URL을 프론트 소스에 하드코딩하지 않는다. OpenAPI에 없는 path는 production endpoint로 가정하지 않는다.

production Edge는 78 migrations, `api` ACTIVE v24, OpenAPI `0.5.1` 128 paths / 138 operations를 사용한다. GitHub Pages도 이 배포본과 artifact parity를 공개 readback으로 확인했다. 기존 관리자 UAT에서 bookability `guestCount` 생략·`null`·양수, 예약 현황 인원과 유형별 최소·최대 인원을 확인했다. 현재 `main`/`dev`의 #256 source는 스마트폰 원본 최대 5MiB·12MP/5000px을 서버에서 300KiB 이하 JPEG/WebP로 정규화하고, `dev`는 추가로 #250/#264 배정 후속을 제공한다. release/운영 Edge/Pages에 배포될 때까지 프런트가 이 계약들을 운영 API에서 가정하면 안 된다. 이 결과를 다른 예약·PIN mutation이나 전체 프런트 E2E PASS로 확대하지 않는다.

Issue #236/#228의 객실 카탈로그·상태 계약은 v0.5.0으로 production에 반영됐고, #245가 preview의 optional/null `guestCount` 계약만 추가해 OpenAPI 0.5.1 / 128 / 138을 유지한다. 실제 예약 create/change의 `guestCount` 필수 계약은 바뀌지 않는다.

### #131/#140/#169 객실 PIN source 계약

production OpenAPI에는 prepare/confirm/rollback/reveal과 admin 자동 생성·현장 확인 operation이 있다. 일반 변경에서 `pinDigits`는 선행 0을 보존한 `^[0-9]{4,8}$` 문자열로만 보내고 room prefix를 넣지 않는다. 미등록 객실의 admin 수정 요청이 `expectedPinVersion=0`, `reasonCode=ADMIN_PHYSICAL_CHANGE`를 보내도 서버가 최초 등록 사유로 정규화하므로 client가 PIN 존재 여부와 버튼 이름을 별도 command로 분기할 필요는 없다. 명시적 `ADMIN_INITIAL_PIN`도 계속 유효하다. maid prepare는 현재 통보 assignment, current attempt, current pinVersion의 `accessLeaseId`를 함께 보내지만 일반 reveal은 현재 통보된 `assignmentId`만 권한 입력으로 사용한다. `attemptId`와 `accessLeaseId`는 reveal 호환 필드일 뿐 권한이 아니다. maid confirm 응답의 새 `accessLeaseId`는 이후 물리 PIN 변경에 사용한다.

Reveal 응답은 `Cache-Control: no-store`이며 `credential`은 화면 메모리에만 일시 표시한다. `clearAfterSeconds`와 `expiresAt` 중 더 빠른 시각, navigation/background/pagehide/device lock/assignment removal/relock 중 하나라도 발생하면 즉시 지운다. clipboard, analytics, console/error log, browser cache, service worker, offline queue, persistent storage에 넣지 않는다. durable assignment entitlement는 통보/outbox 확정부터 최종 검사·취소·재배정·비활성화 정리까지 유지하고, 30초 reveal lease와 구분한다. 초기화는 `POST /v1/rooms/pins/bootstrap`에 `limit`만 보내며 서버가 batch-unique 4자리 값을 생성한다. 응답의 `generatedPins`를 객실별로 표시하고 현장 도어락 적용 후 `POST /v1/rooms/{roomId}/pin/generated/confirm`에 해당 `pinVersion`을 보낸다. 확인 성공 전에는 mismatch 경고와 체크인 차단을 유지하되, 현재 통보된 담당 메이드의 일반 PIN 보기는 막지 않는다. 이때 저장 PIN과 물리 도어락이 다를 수 있음을 화면에 표시한다. 두 path는 production OpenAPI에 반영됐지만 실제 운영 bootstrap·물리 확인 실행은 별도 승인 전까지 시작하지 않는다.

## 2. 로컬 백엔드 준비

### #84 사진 연동 — API source/bundle 배포, 실제 Google provider 활성화 대기

사진 operation과 retention v2 schema/API는 운영 OpenAPI와 production DB/API에 반영됐다. 검수 결정+168시간·해결+180일·orphan+30일 계약이 정본이며, 업로드 후 7일 고정 정책을 사용하지 않는다. 다만 Google Drive 운영 계정·OAuth·대상 폴더·purge Cron과 역할별 hosted smoke가 끝나기 전에는 실제 업로드/삭제 기능을 production-ready로 표시하지 않는다.

1. `GET /v1/attempts/{attemptId}/photo-slots`로 immutable slotId와 currentRevision을 받는다. 슬롯 key만으로 UUID를 추측하지 않는다.
2. 새 source 계약의 `POST /v1/attempts/{attemptId}/photo-slots/{slotId}/upload?assignmentId=...&assignmentRevision=...&expectedPhotoRevision=...`에는 스마트폰 원본 JPEG/WebP/HEIC/HEIF **raw bytes**를 전송한다. `Content-Type`은 실제 파일에 맞는 정확한 image/jpeg, image/webp, image/heic, image/heif 중 하나이고 입력은 최대 5MiB다. multipart/base64는 지원하지 않는다. 브라우저가 부정확한 MIME을 제공하면 확장자만 믿고 유형을 위조하지 않는다. 5MiB 또는 12MP/5000px을 넘는 파일은 클라이언트 축소가 가능할 때 축소 후 전송하고, 불가능하면 사용자가 이해할 수 있는 안내를 표시한다. 운영 API 배포 전에는 기존 300KiB/JPEG/WebP 계약과 혼용하지 않는다.
3. 같은 사용자 동작 재시도는 같은 `Idempotency-Key`와 같은 효과 입력을 보낸다. `PHOTO_VERSION_CONFLICT`는 최신 슬롯 revision을 다시 확인하고 사용자 결정을 받는다. `PHOTO_UPLOAD_IN_FLIGHT`/429에서 key를 무한 교체하지 않는다.
4. `GET /v1/photo-uploads/{operationId}`로 확인하고 accepted만 current 사진 저장 완료로 표시한다. provider_succeeded/reconciliation_pending은 제출 가능한 성공으로 표현하지 않는다.
5. `GET /v1/photos/{photoId}/content`는 인증 proxy다. 공개URL이나 Drive ID를 저장하지 않고 no-store 응답을 영구 브라우저 cache에 넣지 않는다. limited 계정은 photoId=null이며 업로드 권한으로 원본을 읽을 수 없다. #383 신규 사진의 실제 Drive 이름은 서버가 날짜·유형·호실·고유 순번으로 구성한다. 새 client 필드는 필요 없으며 사진 ID/컬렉션 CAS 계약은 유지한다. 권한 검증 후 content 응답의 `Content-Disposition`은 서버 불변 이름을 UTF-8 `filename*`로 제공하고 legacy는 `photo.jpg|webp`를 유지한다. Drive 응답 이름/헤더는 그대로 전달하지 않는다. 개발 후보 계약이며 hosted 배포 여부는 [저장 이름 계약](./PHOTO_STORAGE_NAMES.md)을 확인한다.

서버가 방향·metadata를 정리하고 300KiB 이하 JPEG/WebP output을 재검증하므로 프론트 압축 성공만으로 업로드 성공을 가정하지 않는다.
서버가 사진 본문을 읽기 시작한 뒤 처음 바이트를 받기까지 또는 마지막 바이트 이후 30초간 바이트를 받지 못하면 `408 PHOTO_BODY_TIMEOUT`을 반환한다. 청소 슬롯·컬렉션과 사후 특이사항 증빙 업로드에 적용한다. 413은 원문/출력 크기 또는 decoder 기술상한, 415는 MIME, 409는 CAS/작업·quota·KST clock 경계, 503은 provider/환경 준비 상태를 구분한다. `429 PHOTO_UPLOAD_RATE_LIMITED`의 `Retry-After: 60`은 분 단위 DB 제한의 재시도 대기 상한이다. 업로드 initial/retry 응답의 `quotaWarning:boolean`이 true면 용량 경고를 표시한다. Google raw 사용량은 제공하지 않는다.
사진 accepted가 field_completed/전체 제출/검수/ready로 자동 전이되지 않는다. Python developer 운영 콘솔은 이 business upload/read API를 생성하거나 호출하지 않는다.

### #137 PIN Sheet 운영 source/bundle 배포, hosted Google 활성화 대기

active developer/admin만 `GET /v1/room-pin-sheet-sync/status`를 호출한다. UI는 `pending`, `failed`, `operatorBlocked`, `oldestPendingAt`, `lastSuccessAt`, `lastErrorCode`와 `version`만 표시하고 healthy를 별도로 추측하지 않는다. 전체 복구는 strict `{expectedVersion}` body와 새 `Idempotency-Key`로 `POST /v1/room-pin-sheet-sync/full-resync`를 호출한다. 409 stale/pending/busy이면 status를 다시 읽고 운영자가 판단하며 자동 반복하지 않는다. 응답과 클라이언트 상태에 PIN, spreadsheet/tab identity, credential/provider 원문을 저장하지 않는다. 두 path는 production OpenAPI에 존재하지만 hosted mapping/ACL/secret/Cron/smoke가 끝날 때까지 실제 Google 동기화 기능을 켜지 않는다.

#642 개발 계약에서 접수 응답의 `roomCount`는 요청 시점의 실제 전체 객실 수다. 화면에는 응답값을 표시하고, 요청에 객실 수를 보내거나 121개 일치 여부로 성공을 판정하지 않는다. 빈 객실 목록은 기존 시트 보호를 위해 접수가 거부된다. 운영 반영 여부는 해당 릴리스에서 확인한다.

백엔드 저장소에서:

```bash
npm install
npm run db:start
```

보호 API까지 직접 호출하려면 백엔드의 `supabase/functions/.env.example`을 참고해 Git에서 제외된 `.env.local`을 준비하고 다음 명령으로 Function을 실행한다.

```bash
npm exec -- supabase functions serve api reservation-scheduler --env-file supabase/functions/.env.local
```

문서·health만 확인할 때도 실제 token, 비밀번호, 전체 휴대전화, service-role key를 캡처·Issue·프론트 fixture에 넣지 않는다.

## 3. TypeScript 타입 생성

OpenAPI를 사람이 보고 interface로 다시 작성하지 않는다. 프론트 저장소에서 버전을 고정해 생성한다.

```bash
npx openapi-typescript@7.13.0 http://127.0.0.1:54321/functions/v1/api/openapi.json --output src/api/generated/room-management-api.ts
```

운영 snapshot으로 생성할 때:

```bash
npx openapi-typescript@7.13.0 https://wrongstory.github.io/room-management-system-backend/openapi.json --output src/api/generated/room-management-api.ts
```

권장 규칙:

- `src/api/generated/room-management-api.ts`는 생성 결과이므로 직접 수정하지 않는다.
- endpoint path와 method는 생성된 `paths` 타입에서 가져온다.
- 화면용 view model 변환은 `src/api/mappers/`처럼 생성 코드 밖에 둔다.
- OpenAPI가 바뀌면 타입을 다시 생성하고 프론트 typecheck를 실행한다.
- OpenAPI에 없는 endpoint·field·enum을 와이어프레임 fixture만 보고 추가하지 않는다.

예시:

```ts
import type { paths } from "./generated/room-management-api";

export type LoginBody =
  paths["/v1/auth/login"]["post"]["requestBody"]["content"]["application/json"];

export type AccountListResponse =
  paths["/v1/accounts"]["get"]["responses"][200]["content"]["application/json"];
```

Python 운영도구도 같은 OpenAPI JSON을 저장소에 복사해 수동 모델을 중복 작성하지 않는다. #44에서 선택한 generator 버전을 lockfile에 고정하고 생성 코드는 직접 수정하지 않으며, `httpx` 인증·재시도·redaction adapter는 생성 코드 밖에 둔다. 상태별 UI·운영 대응은 [developer 운영 API 가이드](./DEVELOPER_OPERATIONS_API.md)를 따른다.

## 4. 공통 HTTP 규칙

### 인증

1. `POST /v1/auth/login`으로 `accessToken`, `refreshToken`, `expiresIn`, `user`를 받는다.
2. 보호 API에는 `Authorization: Bearer {accessToken}`을 보낸다.
3. 앱 시작·새로고침·세션 복구 뒤 `GET /v1/auth/me`를 호출해 최신 role/status/session을 다시 확인한다.
4. token 갱신은 Supabase Auth 표준 refresh session 계약을 사용한다. refresh token을 custom API request body에 보내지 않는다.

`user.mustChangePassword=true`이면 비밀번호 변경 화면 외 일반 계정·객실·가능일 화면을 막는다. `POST /v1/auth/password` 성공은 `204 No Content`이므로 JSON 파싱을 시도하지 말고 `/v1/auth/me`를 다시 조회한다.

### 멱등성

모든 변경 API에는 `Idempotency-Key`가 필요하다.

```ts
const idempotencyKey = crypto.randomUUID();
```

- 사용자가 확인 버튼을 한 번 누를 때 새 키를 만든다.
- timeout·연결 끊김으로 **같은 request body**를 재시도할 때만 같은 키를 쓴다.
- request body가 바뀌면 새 키를 만든다.
- 같은 키를 다른 payload에 쓰면 `IDEMPOTENCY_KEY_REUSED`가 반환된다.
- 키를 analytics, 오류 수집 payload, 사용자 화면에 노출하지 않는다.
- `POST /v1/auth/password`의 timeout·응답 유실은 **동일 Idempotency-Key와 원 요청 body**로만 재시도한다. 서버는 비밀번호 파생 fingerprint를 저장하지 않아 `currentPassword` byte equality를 durable receipt로 비교하지 않으며, replay에서는 서버가 Auth 비밀번호 변경에 결합한 private effect version과 재전송한 `newPassword`가 모두 현재 상태와 일치할 때만 같은 의도 효과로 보고 204를 반환한다. 후속 변경·관리자 초기화·별도 Auth password 변경 뒤 과거 key는 현재 비밀번호가 같아도 409다. `PASSWORD_CHANGE_IN_PROGRESS`는 짧게 대기 후 같은 요청을 재시도하고, `PASSWORD_STATE_UPDATE_FAILED`도 같은 key 재시도로 DB 완료를 복구한다. `PASSWORD_VERIFICATION_RATE_LIMITED`는 새 key/session으로 우회하지 말고 `Retry-After` 뒤 재시도한다. `PASSWORD_STATE_INCONSISTENT`는 자동 재시도하지 않고 운영자에게 문의한다.

### 응답과 오류

- 인증·계정·객실·가능일 응답은 `Cache-Control: no-store`다.
- 성공 본문이 없는 `204`를 별도로 처리한다.
- 오류는 `{ error: { code, message }, requestId }` 형식이다.
- 분기는 HTTP status와 `error.code`를 사용한다. 한국어 `message` 문자열 비교는 금지한다.
- 운영 문의에는 token이나 request body 대신 `requestId`를 사용한다.

| 상황 | 대표 code | 프론트 처리 |
|---|---|---|
| 로그인 필요/만료 | `MISSING_ACCESS_TOKEN`, `INVALID_ACCESS_TOKEN`, `SESSION_REVOKED` | 세션 정리 후 로그인 화면 |
| 최초 비밀번호 변경 | `PASSWORD_CHANGE_REQUIRED` | 비밀번호 변경 화면 고정 |
| 권한 부족 | `ACCOUNT_MANAGER_REQUIRED`, `ADMIN_REQUIRED` | 접근 차단·권한 안내 |
| developer 전용 | `DEVELOPER_REQUIRED` | 일반 admin/maid 화면으로 복귀, 권한 우회 재시도 금지 |
| 계정 잠금 | `ACCOUNT_LOCKED` | 잠금 종료 또는 관리자 해제 안내 |
| 로그인 요청 과다 | `LOGIN_RATE_LIMITED` | `Retry-After` 이후 재시도. 로그인 ID를 바꿔 제한을 우회하지 않음 |
| 로그인 client 확인 불가 | `LOGIN_CLIENT_ID_UNAVAILABLE` | 자동 반복하지 않고 네트워크·gateway 상태 확인 |
| 동시 변경/업무 충돌 | `IDEMPOTENCY_KEY_REUSED`, `LAST_ACTIVE_ADMIN_REQUIRED` 등 409 | 최신 목록 재조회 후 사용자 확인 |
| 서버 상태 불일치 | `ACCOUNT_AUTH_STATE_INCONSISTENT`, `PASSWORD_STATE_INCONSISTENT` | 자동 성공 처리 금지, requestId로 운영 확인 |
| 진단 요청 과다 | `DIAGNOSTICS_RATE_LIMITED` | `Retry-After` 뒤 사용자가 다시 실행 |
| 가능일 대상 주차 범위 밖 | `AVAILABILITY_WEEK_OUT_OF_RANGE` | KST 기준 현재 주 또는 다음 주 월요일로 다시 선택 |
| 과거 가능일 소급 변경 | `PAST_AVAILABILITY_DATE_NOT_ALLOWED` | 현재 주의 지난 날짜를 새로 가능으로 바꾸지 말고 최신 version 재조회 |
| 가능일 동시 변경 | `STALE_VERSION` | 현재 가능일·요청 목록을 다시 조회하고 expectedVersion 갱신 |
| 처리 중 변경 요청 존재 | `PENDING_CHANGE_REQUEST_EXISTS` | 기존 pending 요청을 표시하고 중복 요청 금지 |
| 예약·객실 동시 변경 | `STALE_VERSION`, `ROOM_STATE_CHANGED` | 예약·객실을 다시 조회하고 서버 version으로 사용자 재확인 |
| 예약 일정 충돌 | `RESERVATION_OVERLAP` | 겹치는 예약을 표시하고 임의 자동 재시도 금지 |
| 객실 최대 인원 초과 | `GUEST_COUNT_EXCEEDS_ROOM_TYPE_CAPACITY` | 최신 객실 유형 정보를 다시 읽고 인원 또는 객실 유형을 변경 |
| 객실 유형 인원 변경 충돌 | `ROOM_TYPE_VERSION_CONFLICT`, `ROOM_TYPE_CAPACITY_PREVIEW_STALE`, `ROOM_TYPE_CAPACITY_ACTIVE_RESERVATION_CONFLICT` | 새 preview를 받고 영향 대상과 최신 version을 다시 확인; 기존 예약 자동 변경 금지 |
| 객실 비활성화 충돌 | `ROOM_VERSION_CONFLICT`, `ROOM_DEACTIVATION_PREVIEW_STALE`, `ROOM_DEACTIVATION_BLOCKED` | 최신 카탈로그와 preview 재조회; 예약·청소·PIN·운영 업무를 먼저 해소 |
| 퇴실 청소 템플릿 미게시 | `CLEANING_TEMPLATE_NOT_CONFIGURED` | 예상시간 누락으로 해석하지 않고 해당 객실 유형의 게시된 checkout template 설정 안내 |
| 같은 객실의 이전 수행 진행 중 | `PREVIOUS_ROOM_WORKFLOW_ACTIVE` | 기존 수행 상태를 다시 조회하고 종료·중단 처리 전 새 시작 금지 |
| 고객 미퇴실 사건 처리 중 | `CHECKOUT_INCIDENT_OPEN` | 자동 해제하지 않고 사건 상태와 관리자 결정 결과를 다시 조회 |
| 고객명 보호 설정 장애 | `RESERVATION_PII_*` | 평문 fallback 금지, requestId로 운영 확인 |

## 5. 역할별 화면 경계

| 역할 | `/auth/me` | 계정 목록·변경 | developer 운영 상태 | 전체 객실 목록 | 예약 | 가능일 조회 | 가능일 제출·요청 | 가능일 결정·후보 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `developer` | 허용 | 허용 | 허용 | 금지 | 금지 | 금지 | 금지 | 금지 |
| `admin` | 허용 | 허용 | 금지 | 허용 | 허용 | 전체 허용 | 금지 | 허용 |
| `maid` | 허용 | 금지 | 금지 | 금지 | 금지 | 본인만 | 허용 | 금지 |

- `developer`는 최상위 백엔드·계정 운영자이며 business admin이 아니다.
- 계정 생성·역할 변경 입력에는 `admin | maid`만 사용한다.
- developer 계정의 role/status/unlock/password-reset 버튼을 렌더링하지 않는다. 서버도 항상 다시 차단한다.
- 마지막 active business admin 변경은 동시 요청에서도 거부될 수 있으므로 409를 정상 업무 오류로 처리한다.

## 6. 화면별 endpoint

| 화면/동작 | Method/path | 주의점 |
|---|---|---|
| 로그인 | `POST /v1/auth/login` | unknown ID와 wrong password를 구분하지 않음 |
| 앱 세션 복구 | `GET /v1/auth/me` | 최신 role과 mustChangePassword의 정본 |
| 최초/개인 비밀번호 변경 | `POST /v1/auth/password` | 성공 204, Idempotency-Key 필요 |
| 계정 목록 | `GET /v1/accounts` | 전체 휴대전화·내부 Auth 이메일 없음 |
| 계정 생성 | `POST /v1/accounts` | 응답의 temporaryPassword를 로그·영속 저장하지 않음 |
| 역할 변경 | `PATCH /v1/accounts/{profileId}/role` | admin ↔ maid만 가능 |
| 상태 변경 | `PATCH /v1/accounts/{profileId}/status` | 퇴사는 inactive 선행, reasonCode 필요 |
| 잠금 해제 | `POST /v1/accounts/{profileId}/unlock` | developer 대상 금지 |
| 비밀번호 초기화 | `POST /v1/accounts/{profileId}/password-reset` | 휴대전화 마지막 4자리 임시값, developer 대상 금지 |
| 운영 dashboard | `GET /v1/developer/overview` | developer 전용, 계정·runtime·DB·scheduler 통합 projection |
| runtime 상태 | `GET /v1/developer/runtime-status` | secret은 allowlist 이름별 configured boolean만 제공 |
| DB 상태 | `GET /v1/developer/database-status` | migration drift·RLS 누락·핵심 RPC 여부 |
| scheduler 상태 | `GET /v1/developer/scheduler-status` | Cron SQL/Vault/HTTP body 없이 정규화 상태만 제공 |
| 업무 감사 | `GET /v1/developer/audit-events` | 성공한 domain mutation, 최대 31일·100건 cursor pagination, raw state 없음 |
| 활동·보안 로그 | `GET /v1/developer/activity-events` | 로그인·민감접근 및 분 단위 권한거부 집계, 최대 31일·100건 cursor pagination |
| 운영 진단 | `POST /v1/developer/diagnostics` | body 없음, 임의 URL/SQL/RPC 입력 없음, 10회/분 |
| 개발자 객실 카탈로그 | `GET /v1/developer/room-catalog` | developer 전용 safe projection; 예약·고객·PIN·청소 raw 상태 없음 |
| 객실 유형 인원 변경 미리보기 | `POST /v1/developer/room-types/{roomTypeId}/capacity/preview` | `baseOccupancy/maxOccupancy/expectedVersion`; read-only 5분 TTL |
| 객실 유형 인원 변경 확정 | `PATCH /v1/developer/room-types/{roomTypeId}/capacity` | preview fingerprint·CAS·`CAPACITY_POLICY_CHANGE`·Idempotency-Key 필수 |
| 객실 추가 | `POST /v1/developer/rooms` | 숫자 문자열 객실번호, 활성 유형과 최신 유형 version; `verification_required`로 생성 |
| 객실 비활성화 미리보기 | `POST /v1/developer/rooms/{roomId}/deactivation/preview` | 최신 객실 version으로 점유·예약·청소·PIN·운영 영향 확인 |
| 객실 비활성화 확정 | `POST /v1/developer/rooms/{roomId}/deactivate` | hard delete 없음; fingerprint·CAS·`ROOM_CATALOG_REMOVE`·Idempotency-Key 필수 |
| 객실 운영 목록 | `GET /v1/rooms` | active admin만 가능, 동일한 `evaluatedAt`/`serverTime` snapshot의 lifecycle·readiness 독립 축 사용 |
| 객실 운영 상세 | `GET /v1/rooms/{roomId}` | 목록과 동일한 camelCase projection·next reservation 요약, PIN 원문 없음 |
| 객실 기준정보 변경 | `PATCH /v1/rooms/{roomId}/master-data` | room state `expectedVersion` CAS와 Idempotency-Key |
| 객실 운영 차단 조회 | `GET /v1/rooms/{roomId}/operation-blocks?status=actionable&limit=50` | 미해제 scheduled/active/expired 전체를 startsAt/id 역순으로 조회. 기본 50·최대 100, `nextCursor`는 같은 관리자·객실·status에만 재사용. 반환 ID와 roomStateVersion을 해제에 사용 |
| 객실 운영 차단 | `POST /v1/rooms/{roomId}/operation-blocks` | 시작/종료 시각은 RFC 3339 offset, 생성 결과 ID는 서버 결정 |
| 객실 운영 차단 해제 | `POST /v1/rooms/{roomId}/operation-blocks/{blockId}/release` | 삭제가 아닌 release 이력 append |
| 객실 점유 보정 | `POST /v1/rooms/{roomId}/occupancy-corrections` | admin 전용; reservationId·occupied·effectiveAt·expectedRoomVersion·reasonCode와 Idempotency-Key 필수. 복합 표시 status를 덮지 않고 canonical stay segment 이력을 보정 |
| 객실 표시 분류 강제 조정 | `POST /v1/rooms/{roomId}/display-status-overrides` | admin 전용; targetStatus는 6개 표시 enum 또는 null(clear). 표시만 바꾸며 예약·점유·readiness·bookability는 불변. 실제 BLOCKED는 operation-block command 사용 |
| 촛불 수량 기록 | `POST /v1/rooms/{roomId}/candles` | count 0 이상, physicallyVerified 기본 false |
| 객실 이슈 조회 | `GET /v1/rooms/{roomId}/issues?status=open&limit=50` | 미해결 이슈를 reportedAt/id 역순으로 조회. 기본 50·최대 100, `nextCursor`는 같은 관리자·객실·status에만 재사용. 반환 ID와 roomStateVersion을 해결에 사용 |
| 객실 이슈 등록 | `POST /v1/rooms/{roomId}/issues` | description 연락처 입력 금지, raw 문구를 오류 로그에 남기지 않음 |
| 객실 이슈 해결 | `POST /v1/rooms/{roomId}/issues/{issueId}/resolve` | hard delete 없이 해결 이력 기록 |
| PIN 초기화 | `POST /v1/rooms/pins/bootstrap` | active admin, 선택적 limit만 전송; PIN은 서버 secret에서만 읽음 |
| PIN 동기화 상태(legacy) | `POST /v1/rooms/{roomId}/pin-sync-events` | 신규 프런트 사용 금지; 상태 기록만으로 current PIN이 생성되지 않음 |
| 현재 가능일 | `GET /v1/availability?weekStart=...` | maid는 본인만, admin은 maidProfileId 선택 가능 |
| 가능일 제출·직접 변경 | `POST /v1/availability/submissions` | maid만, KST 현재·다음 주, 요일 무관, 과거 날짜 신규 true 금지, CAS·Idempotency-Key |
| 승인형 변경 요청 | `POST /v1/availability/change-requests` | maid만, 대상 주 시작 후 pending 1건·이력 보존 |
| 변경 요청 목록 | `GET /v1/availability/change-requests` | maid 본인만, admin은 status/weekStart/maid 필터 |
| 변경 요청 결정 | `POST /v1/availability/change-requests/{requestId}/decision` | active admin만, 승인 시 새 version 생성 |
| 배정 가능 후보 | `GET /v1/availability/candidates?workDate=...` | active admin만, 현재 가능일의 active maid |
| 예약 목록 | `GET /v1/reservations` | active admin만, 고객명과 암호문은 응답하지 않음. query 없음은 기존 `{reservations}` 호환 응답 |
| 예약 calendar 범위 | `GET /v1/reservations?from=...&to=...&roomId=...&cursor=...` | from/to 필수 쌍, 최대 31일·50건, opaque cursor와 serverTime 사용 |
| 예약 가능 객실 미리보기 | `POST /v1/reservations/bookability/preview` | 필수 `reservationType=standard|long_stay`; `guestCount`는 optional/nullable, standard는 checkout 필수, long_stay는 nullable checkout, optional roomTypeIds/excludeReservationId, 예약 성공 보장 아님 |
| 예약 상세 | `GET /v1/reservations/{reservationId}` | active admin만 고객명 복호화, 실제 민감조회 activity 기록 |
| 예약 생성 | `POST /v1/reservations` | 객실 version CAS, Idempotency-Key, 고객명 서버 암호화 |
| 예약 변경 | `PATCH /v1/reservations/{reservationId}` | 일정·고객정보만 변경. roomId는 현재 값과 같아야 하며 객실 변경 우회 금지 |
| 객실 변경 미리보기 | `POST /v1/reservations/{reservationId}/room-change/preview` | admin, source-controlled reasonCode와 reservation/source/target version 필요; effectiveAt은 생략하거나 checkInAt과 정확히 같게 전송; read-only 5분 TTL |
| 체크인 전 객실 변경 확정 | `POST /v1/reservations/{reservationId}/room-change` | preview payload의 reasonCode와 authoritative effectiveAt, evaluatedAt/expiresAt/fingerprint와 version을 그대로 echo, Idempotency-Key 필수 |
| 예약 취소 | `POST /v1/reservations/{reservationId}/cancel` | reasonCode와 expectedVersion 필요, hard delete 없음 |
| 수동 체크아웃 | `POST /v1/reservations/{reservationId}/manual-checkout` | 실제 입실 중인 예약만, 청소 obligation과 함께 원자 처리 |
| 청소 요청 | `POST /v1/reservations/cleaning-requests` | 연박/추가 요청, 객실 version CAS |
| 청소 요청 취소 | `POST /v1/reservations/cleaning-requests/{targetId}/cancel` | target version CAS soft cancel. #348 source/dev 통합 계약은 배정/통보·PIN 조회와 무관하게 실제 착수 전 수동 추가/연박 요청만 취소; 자동 checkout 제외. 운영 승격은 별도 |
| 예약 전이 수동 실행 | `POST /v1/reservations/transitions/process` | admin 운영 명령. scheduler secret endpoint와 별도 |
| 퇴실 청소 템플릿 조회 | `GET /v1/cleaning-templates?cleaningKind=checkout` | `durationMinutes=null`을 미설정 선택값으로 표시하고 0분·1분으로 변환하지 않음 |
| 퇴실 청소 템플릿 게시 | `POST /v1/cleaning-templates` | 사진 슬롯은 필수, `durationMinutes`는 선택. 모르면 생략하며 임의 기본값을 보내지 않음 |
| 온라인 청소 시작 | `POST /v1/attempts/{attemptId}/start` | 최신 assignment/attempt version을 보내고 같은 객실 수행·미해결 사건 충돌은 서버 409를 최종 판정으로 사용 |
| 고객 미퇴실 신고 | `POST /v1/attempts/{attemptId}/checkout-not-completed` | maid의 current/notified checkout attempt만 가능. 신고 뒤 관리자 확인 대기 상태 표시 |
| 고객 미퇴실 사건 조회 | `GET /v1/checkout-incidents/{incidentId}` | admin 또는 사건에 연결된 maid만 조회. version과 impactFingerprint를 결정 요청에 재사용 |
| 고객 미퇴실 사건 결정 | `POST /v1/checkout-incidents/{incidentId}/decision` | admin만 `EXTEND_CHECKOUT`, `CONFIRM_DEPARTED`, `FALSE_REPORT`; stale version/fingerprint면 재조회 |

객실 응답의 `evaluatedAt`과 `serverTime`은 서버가 projection을 한 번 계산한 정확히 같은 RFC 3339 timestamp다. 기존 `reservationPhase=none|upcoming|current`, `occupied`, `cleaningRequired`, `allocation*`는 호환 유지한다. 새 UI는 `occupancyStatus=VACANT|OCCUPIED`, `reservationLifecycle=NONE|FUTURE|RESERVATION_PRESENT|ARRIVAL_PENDING|OCCUPIED`, `readinessStatus=READY|CLEANING_REQUIRED|CHECKIN_BLOCKED`를 서로 독립적으로 읽는다.

현재 예약 구간은 `checkInAt <= serverTime < checkOutAt`이고 실제 active occupancy도 lifecycle `OCCUPIED`가 우선이다. current가 없으면 가장 이른 미래 active 예약의 KST 체크인 날짜가 오늘이면 `ARRIVAL_PENDING`, 내일이면 `RESERVATION_PRESENT`, 모레 이후이면 `FUTURE`, 없으면 `NONE`이다. `nextReservationId`, `nextCheckInAt`, `nextCheckOutAt`은 current가 아닌 가장 이른 미래 active 예약만 담으며, 현재 투숙 중이어도 뒤 예약이 있으면 값이 존재할 수 있다.

카드·필터·집계의 대표 값은 서버의 `primaryDisplayStatus`를 사용한다. 우선순위는 `BLOCKED → OCCUPIED → ARRIVAL_PENDING → RESERVATION_PRESENT → CLEANING_REQUIRED → READY`다. `canonicalPrimaryDisplayStatus`는 원장에서 계산한 값이고 `displayStatusOverride`는 관리자 강제 분류 또는 null이다. override가 있으면 `primaryDisplayStatus`에만 우선 적용되며 나머지 축은 그대로다. 청소만으로 canonical `BLOCKED`를 만들지 않고 `FUTURE`는 현재 readiness 대표 상태를 유지한다. 상세 설명에는 `blockingReasonCodes`와 `readinessReasonCodes`를 사용하되, 기존 `reasonCodes`도 호환 필드로 보존한다.

이 projection은 저장된 단일 status가 아니다. `occupied`는 서버 평가 시각이 canonical stay segment의 `[startsAt,endsAt)` 안에 있을 때만 true이고, 종료 미정 end=null은 명시 종료 전까지 유지된다. `allocationBlocked`는 운영 차단·배정 차단 이슈·촛불·기준정보 오류 같은 객실 문제만 뜻하므로 점유나 청소만으로 true가 되지 않는다. `allocationReady`는 점유·청소·객실 문제와 current-check-in readiness 경고를 모두 통과할 때만 true다. 미래 예약과 planned checkout만으로 현재 `cleaningRequired`나 `allocationBlocked`를 활성화하지 않는다. `pinSyncStatus=unconfigured|mismatch`는 예약 버튼을 비활성화하거나 예약 요청을 생략하는 조건이 아니며, current check-in 시점에 readiness 경고로 표시한다. 실제 체크인은 `verified` 전까지 차단하지만, PIN 보기 버튼은 현재 통보된 본인 assignment entitlement가 있으면 sync 상태와 무관하게 즉시 호출한다. mismatch에서는 반환값이 현재 저장 PIN이며 물리 도어락 일치 확인을 뜻하지 않는다는 경고를 함께 표시한다.

객실 mutation은 최신 상세/목록의 `stateVersion`을 `expectedVersion` 또는 `expectedRoomVersion`으로 그대로 보낸다. `STALE_VERSION`이면 현재 객실을 다시 읽어 사용자 확인을 받고, 키를 바꿔 자동 덮어쓰지 않는다. 동일 payload의 통신 재시도에만 같은 Idempotency-Key를 사용한다. 수동 `PIN 동기화 상태 기록` 화면은 제거하고 bootstrap·prepare/confirm/rollback/reveal API만 사용한다. PIN 관련 목록은 `pinSyncStatus`와 `pinVersion`만 취급하며 `pin`, `rawPin`, `pinCode`, `doorCode`, `credential`, `providerSecret` 필드를 만들거나 analytics·오류 수집에 보내지 않는다.

운영 차단·이슈 화면은 상세 projection의 reason code만으로 ID를 추측하지 않고 전용 GET 두 개를 사용한다. `actionable`에는 미래 scheduled, 현재 active, 종료 시각이 지난 expired 차단이 모두 포함되며 `expired`도 관리자가 명시적으로 release할 때까지 처리 대상이다. release/resolve 버튼은 목록 item의 `id`와 envelope의 `roomStateVersion`을 함께 보내고, `STALE_VERSION`이면 두 목록을 다시 조회한다. 응답의 `evaluatedAt`은 상태 badge의 서버 평가 시각이며 브라우저 시각으로 상태를 다시 분류하지 않는다.

가능일의 `weekStart`와 날짜는 `YYYY-MM-DD`로 보내며 client timezone으로 날짜를 다시 변환하지 않는다. `version`은 화면 로컬 카운터가 아니라 서버 응답값을 그대로 다음 `expectedVersion`에 사용한다. 일요일은 주 제출 알림의 기준일일 뿐 서버 허용창이 아니며, KST 어느 요일이든 현재 주와 다음 주를 직접 제출·변경할 수 있다. 409를 받은 요청을 다른 Idempotency-Key로 자동 반복하지 않는다.

예약 목록에는 `guestName`이 없으며 UI가 이름을 표시해야 할 때만 단건 상세를 호출한다. 예약 응답의 `version`은 예약 변경 command의 `expectedVersion`으로 사용하고, command 응답에 `roomStateVersion`이 있으면 후속 객실 기준 command의 CAS 입력으로 사용한다. 고객명은 브라우저 저장소·analytics·오류 수집에 보존하지 않고, 상세 화면을 벗어나면 메모리 상태에서도 제거한다. 암호화 설정 장애에서 평문 저장이나 빈 이름으로 성공 처리하지 않는다.

calendar 화면은 `from`과 `to`를 함께 strict RFC 3339 offset으로 보내고 `[from,to)`가 31일을 넘지 않게 자른다. 다음 페이지는 응답의 opaque `nextCursor`를 수정하거나 해석하지 않고 같은 `from`/`to`/`roomId`에만 재사용한다. cursor는 actor와 filter에 묶이므로 날짜·객실을 바꾸면 버리고 첫 페이지부터 요청한다. 정렬은 `(checkInAt,id)`이며 각 page의 `serverTime`은 그 page projection의 DB snapshot이다. `roomId` filter는 이동·취소된 예약의 겹치는 객실 segment history도 포함하므로 프런트가 현재 객실만으로 다시 필터링해 과거 기록을 숨기지 않는다. query 없는 legacy 목록 소비자는 `nextCursor`나 `serverTime`을 기대하지 않는다.

새 예약 또는 체크인 전 일정 변경 화면은 먼저 `POST /v1/reservations/bookability/preview`를 호출할 수 있다. 요청에는 `reservationType: "standard" | "long_stay"`를 보내며 `guestCount`는 생략/null 또는 1 이상의 정수다. 생략/null은 임의 1명으로 바꾸지 않고 capacity filter 없이 기간 bookability만 계산한다. 양의 정수이면 해당 유형의 최신 `maxOccupancy`까지 검사한다. 실제 예약 create/change의 `guestCount`는 계속 필수다. standard는 strict RFC 3339 `checkOutAt` 필수이고, long_stay는 고정 end 또는 명시적 `null`을 보낸다. 종료 미정 long-stay는 check-in 이후 객실을 무기한 점유하는 것으로 평가되므로 이후 예약 후보가 될 수 없다. `roomTypeIds` 생략과 `[]`는 모두 전체 유형이다. candidate의 `intervalBookable`만 요청 구간 예약 가능 축으로 사용하고, guestCount를 보낸 요청에서 `GUEST_COUNT_EXCEEDS_ROOM_TYPE_CAPACITY`가 있으면 해당 유형의 최신 `maxOccupancy`를 초과한 것이다. `checkInReady`는 현재 청소·PIN 준비 상태의 별도 안내로 표시한다. `PIN_UNCONFIGURED`/`PIN_MISMATCH`는 `evaluatedAt`에 실제 current check-in pending일 때만 이 안내에 나타나며 interval bookability를 바꾸지 않는다. `excludeReservationId`는 신규 예약에서 생략 또는 `null`, 편집에서는 exact active·체크인 전 예약 ID만 보낸다. preview와 commit 사이에는 최대 인원이나 다른 예약이 바뀔 수 있으므로 성공 문구는 “현재 조회 기준 가능”으로 제한하고, 실제 create/change의 capacity/overlap 오류를 최종 판정으로 다시 표시한다.

예약 응답의 `reservationType`과 nullable `checkOutAt`은 함께 해석한다. 종료 미정 long-stay에는 checkout obligation/청소 target이 아직 없으므로 클라이언트가 가짜 checkout·청소 계획을 만들지 않는다. type은 생성 후 바꿀 수 없고, 고정 checkout을 다시 null로 되돌릴 수 없다. open-ended 예약에 end를 확정하는 change는 최신 `version`과 같은 Idempotency-Key replay 규칙을 사용한다. 체크인 전 객실 변경은 open-ended 상태를 보존하지만, 투숙 중 객실 변경은 먼저 end를 확정해야 하며 `OPEN_ENDED_STAY_REQUIRES_END`를 다른 key로 자동 우회하지 않는다. scheduler가 open-ended 예약을 자동 checkout한다고 가정하지 말고 실제 종료는 관리자 수동 checkout 결과를 정본으로 사용한다.

예약 전이 수동 실행의 `Idempotency-Key`에는 `reservation-scheduler-` 접두사를 사용하지 않는다. 이 namespace는 scheduler invocation 전용이며 수동 API는 `RESERVED_IDEMPOTENCY_KEY`로 fail-closed한다. 고객명은 원문과 NFKC·trim·공백 축약 결과가 모두 1~80자여야 하므로, 화면에서도 원문 80자 제한을 먼저 적용하되 서버 오류 코드를 최종 판정으로 사용한다.

객실 변경 화면은 source-controlled `reasonCode`와 optional `effectiveAt`을 포함해 먼저 preview를 호출한다. 체크인 전 effectiveAt을 생략하면 서버가 `checkInAt`을 authoritative 값으로 반환하며, 직접 보내면 strict RFC 3339 checkInAt과 정확히 같아야 한다. `mode=DURING_STAY` 또는 `eligible=false`이면 commit 버튼을 비활성화하고, inactive 예약도 오류가 아니라 ineligible preview로 표시한다. 성공 preview의 `effectiveAt`, `reasonCode`, `evaluatedAt`, `expiresAt`, `impactFingerprint`, 세 expected version을 수정·재계산하지 말고 commit에 그대로 보낸다. `ROOM_CHANGE_PREVIEW_STALE`이나 `RESERVATION_VERSION_CONFLICT`/`SOURCE_ROOM_VERSION_CONFLICT`/`TARGET_ROOM_VERSION_CONFLICT`이면 새 preview를 받아 사용자가 다시 확인해야 한다. `TARGET_ROOM_OVERLAP`, `TARGET_ROOM_BLOCKED`, `CLEANING_ASSIGNMENT_LOCKED`, `PIN_LEASE_ACTIVE`를 다른 key로 자동 우회하지 않는다. 다른 key로 이미 같은 객실에 이동했다면 원 preview version이 stale이어도 `MOVE_ALREADY_APPLIED` 409를 표시한다. 동일 commit 응답을 잃은 네트워크 재시도에만 같은 Idempotency-Key와 같은 payload를 사용하며, replay는 expiresAt 이후에도 성공 응답을 돌려줄 수 있다. 같은 key에 다른 payload를 보내면 `IDEMPOTENCY_KEY_REUSED`와 동일한 안전한 `error.conflict` 복구 정보가 오며 새 preview부터 다시 시작한다.

전용 객실 변경 409에서는 `error.conflict.reloadResources`에 포함된 `reservation | sourceRoom | targetRoom | roomMovePreview`만 다시 읽고, `latestVersions`의 세 version을 다음 preview의 기준으로 사용한다. version이 `null`이면 추측하지 말고 해당 리소스를 다시 조회한다. conflict payload에는 UUID나 고객/PIN 정보가 오지 않는다.

퇴실 청소 템플릿의 `durationMinutes`는 실제 청소 완료시간이나 배정 preview 계산값이 아니다. 실제 수행시간은
메이드의 attempt 시작~현장완료 기록에서 계산하고, 배정 preview는 예상시간 정책이나 template 값을 사용하지 않는다.
프런트는 duration 미확정 시 필드를 생략하거나 `null`로 보내며 55/65/70/80 같은 데모값을 자동 주입하지 않는다.

### #165 예상시간 선택화 프론트 적용 체크리스트

아래는 `wrongstory/room-management-system`에서 구현할 source 체크리스트다. 백엔드 배포 gate는 완료됐지만 프런트 연결과 안전한 예약 E2E는 별도다.

#### 객실 타입 카탈로그 (#202 production source)

- [ ] active/password-complete business admin 세션에서 `GET /v1/room-types`를 호출하고 `{ items }`를 사용한다.
- [ ] 각 항목의 `id`, 안정적인 `code`, `displayName`, 원 단위 정수 `baseCleaningFee`, `active`, `version`, `roomCount`를 수기 fixture 대신 표시한다.
- [ ] `active=false`도 기존 객실 참조 현황을 위해 목록에는 표시하되 신규 객실 기준정보 선택지에서는 비활성화한다.
- [ ] 수정 화면의 이후 CAS 연결은 서버가 반환한 실제 `version`을 사용한다. `updatedAt`이나 목록 index에서 임의 버전을 만들지 않는다.
- [ ] 이 endpoint는 production OpenAPI에 포함됐다. 401/403/5xx 또는 계약 불일치는 fixture fallback으로 숨기지 않고 표시한다.

#### 타입·템플릿 관리자 화면

- [ ] 최신 production Edge 또는 Pages `/openapi.json`에서 타입을 다시 생성한다. candidate JSON이나 수기 interface를 운영 정본으로 고정하지 않는다.
- [ ] `PublishCleaningTemplateRequest.durationMinutes`를 `number | null | undefined`, 게시·조회 응답을 `number | null`로 처리한다.
- [ ] 예상시간 필수 표시와 필수 validation을 제거한다. 빈 값은 생략 또는 `null`로 보내며 두 입력은 같은 의미로 취급한다.
- [ ] 양수 입력은 1~10080 범위를 유지하고, `null`을 0분·1분 또는 55/65/70/80분으로 치환하지 않는다.
- [ ] 게시 상태에서 `null`은 `미설정(선택사항)`으로 표시한다. 사진 slot 수·필수 slot·`expectedVersion` CAS·`Idempotency-Key`는 기존 계약을 유지한다.

#### 예약·청소 계획 화면

- [ ] 게시된 checkout template과 유효한 사진 slot이 있으면 duration이 없어도 예약 생성·변경 요청을 보낸다. `CLEANING_TEMPLATE_NOT_CONFIGURED`는 duration 누락이 아니라 template 미게시로 안내한다.
- [ ] 예약의 checkout 시각은 퇴실 청소의 시작 가능 시각이고, 다음 check-in 30분 전 등의 `dueAt`은 별도 업무 마감이다. 둘의 차이를 예상 청소시간으로 표시하지 않는다.
- [ ] `durationMinutes=null`이고 `dueAt=null`인 checkout 계획에 임의 종료시각을 만들지 않는다.
- [ ] 열린 checkout 계획이 있어도 수동 청소 계획 등록 자체를 프론트에서 막지 않는다. 명시된 두 구간의 충돌과 실제 시작 가능 여부는 서버 응답을 정본으로 사용한다.
- [ ] 배정 preview는 duration policy 없이도 실행한다. 응답의 `durationPolicyStatus=retired`, `durationPolicyRequired=false`, `durationMinutes=null`을 정상 상태로 처리한다.

#### 메이드 수행·고객 미퇴실 화면

- [ ] 청소 시작 가능 여부는 `POST /v1/attempts/{attemptId}/start` 결과로 판정한다. 로컬 타이머나 예상시간으로 자동 시작·자동 해제하지 않는다.
- [ ] `PREVIOUS_ROOM_WORKFLOW_ACTIVE`이면 같은 객실의 현재 수행을, `CHECKOUT_INCIDENT_OPEN`이면 미해결 사건을 다시 조회하고 사용자가 임의로 우회하지 못하게 한다.
- [ ] PIN 조회는 청소 시작이 아니다. 실제 수행시간은 `startedAt → fieldCompletedAt`으로 표시하고, 중단된 여러 attempt를 임의로 이어 붙이지 않는다.
- [ ] 완료 탭은 `GET /v1/cleaning-history?date=YYYY-MM-DD`를 사용한다. 서버가 KST D-6..D를 계산하므로 클라이언트가 UTC 구간을 만들지 않는다.
- [ ] admin은 선택적으로 `maidProfileId`, `query`, `limit`, `cursor`를 사용하고 maid는 본인 이력만 조회한다. 다음 페이지는 `nextCursor`를 그대로 전달한다.
- [ ] `roomNumber/roomTypeCode/roomTypeName`은 완료 attempt snapshot이다. `performerDisplayName`은 현재 프로필 표시명이며 과거 이름 snapshot이 아님을 UI 도움말에서 구분한다.
- [ ] `mediaAvailability`가 `purged/unavailable`이어도 완료 이력 metadata는 유지한다. 사진 원본 URL·provider locator·PIN·고객 PII를 이 응답에서 기대하지 않는다.
- [ ] 주간 업무 기록은 `GET /v1/work-history?weekStart=YYYY-MM-DD`를 사용하고 `weekStart`는 KST 월요일을 보낸다.
- [ ] `availableSubmitted`, `assignmentNotified`, `fieldCompleted`를 서로 독립된 flag로 표시한다. 가능일이나 통보만으로 실제 완료·근무로 합치지 않는다.
- [ ] admin은 `maidProfileId/limit/cursor`를 사용할 수 있고 maid는 본인 기록만 조회한다. `summary`는 현재 page가 아니라 전체 필터 범위이므로 다음 page에서도 같은 값으로 취급한다.
- [ ] `maidDisplayNameSource=current_profile`은 현재 표시명이라는 뜻이다. 과거 통보·완료 시점의 이름 snapshot으로 표시하지 않고, 상세 작업은 `/v1/cleaning-history`로 이동한다.
- [ ] 고객이 남아 있으면 `POST /v1/attempts/{attemptId}/checkout-not-completed`에 최신 executionVersion·assignment ID/revision과 `Idempotency-Key`를 보낸다.
- [ ] 신고 뒤 `관리자 확인 대기`를 표시하고 이후 PIN 접근·시작·완료·제출 관련 동작은 최신 서버 상태에 따라 차단한다. 이미 화면에 표시된 PIN을 회수했다고 표현하지 않는다.

#### 관리자 사건 처리·공통 오류

- [ ] 사건 조회 응답의 `version`과 `impactFingerprint`를 그대로 결정 요청에 사용하고, `EXTEND_CHECKOUT`, `CONFIRM_DEPARTED`, `FALSE_REPORT`만 제공한다.
- [ ] version/fingerprint 409에서는 자동 덮어쓰기하지 않고 사건을 다시 조회해 영향 범위를 관리자에게 다시 확인받는다.
- [ ] 예약·배정·attempt·사건 409 후 관련 projection을 재조회한다. notification 문구나 브라우저의 이전 상태를 권한·성공의 근거로 사용하지 않는다.
- [ ] timeout·응답 유실은 같은 body와 같은 `Idempotency-Key`로 결과를 확인한다. body를 바꾸면 새 key를 사용한다.
- [ ] 오류 수집에는 allowlist code와 `requestId`만 남기고 token·PIN·고객명·전화번호·request body를 보내지 않는다.

#### 수동 연박·추가 요청 취소 (#348 source/dev 통합, 운영 미승격)

- PIN 조회 여부/표시 숨김/조회 만료를 이유로 수동 요청 취소 버튼을 차단하지 않는다. 관리자만 실제 착수 전 취소하며 `expectedVersion`은 target `assignment_version`이다.
- target soft cancel과 #27 담당 해제/unassign을 혼합하지 않는다. 자동 퇴실 의무·착수·현장 완료·제출/검수 workflow는 이 endpoint의 일반 취소 대상이 아니다.
- 기존 current notified 담당자에게만 취소 알림이 생긴다. 취소한 배정의 PIN 화면을 지우고 이후 권한은 서버 재검증을 따른다. 이미 본 PIN이 사람의 기억에서도 회수됐다고 표시하지 않는다.
- [취소 정책·검증 경계](./MANUAL_CLEANING_CANCEL.md)를 따른다. #326의 [조회 DTO 구현 후보](./ASSIGNMENT_TARGET_READ_METADATA.md) 및 프런트 구현·운영 UAT는 취소 명령 변경과 별도다.
- 2026-10-02 scoped 비교: 프런트 main `d509b44b1371f25d73891e04d355b0cb0e923f5f`, dev `09ed28446a4fd43919cddb29ebe442b848548ab8`의 live 요청 endpoint/body는 호환된다. dev 배정 행 버튼은 `manualCleaningRequestId`/`targetVersion`을 요구하나 행 projection에서 이를 보장하지 않아 #326 조회 계약 연결이 필요하다. demo/local 수동 취소의 배정·통보 및 `access-review` PIN 차단도 프런트에서 제거해야 한다. 프런트 코드는 이번 PR에서 변경하지 않으며 전역 프런트 기준 commit도 갱신하지 않는다.

#### 담당 메이드 수행 불가 취소·재배정 (#264 source/dev 완료, 운영 미승격)

- [ ] 관리자만 `POST /v1/assignments/{cleaningTargetId}/unavailable-cancel`을 노출한다. 메이드 본인의 일반 취소 요청 API와 혼합하지 않는다.
- [ ] 요청에는 현재 assignment의 `expectedAssignmentId`와 `expectedAssignmentVersion`을 보낸다. 현재 attempt가 있으면 `expectedAttemptId`와 `expectedExecutionVersion`을 둘 다 보내고, 없으면 둘 다 `null`로 보낸다.
- [ ] 사유는 `MAID_DEPARTED`, `MAID_INJURED`, `MAID_UNAVAILABLE`만 제공하며 자유형 퇴사·부상 정보나 개인정보 입력란을 만들지 않는다.
- [ ] 동일 클릭·응답 유실 재전송은 같은 body와 같은 `Idempotency-Key`를 사용한다. `ASSIGNMENT_VERSION_CONFLICT`이면 assignment/attempt/미배정 현황을 다시 조회하고 자동 덮어쓰지 않는다.
- [ ] 일반 작업의 성공 응답은 같은 `cleaningTargetId`가 `unassigned`가 된 것으로 표시한다. `replacementTargetId`가 non-null이면 기존 0원 재청소 책임은 이력으로 끝났고 별도 일반 유상 target이 만들어진 예외이므로, 이후 화면과 배정은 이 ID를 사용한다.
- [ ] 기존 담당·attempt를 완료나 청소 완료로 표시하지 않는다. 수행 중이었다면 중단 이력으로, 시작 전이었다면 취소 이력으로 표시하며 기존 담당자의 earning을 만들지 않는다.
- [ ] 성공 후 미배정 수·Preview·배정 초안·알림함을 다시 조회한다. 후임 메이드는 이 command에서 직접 선택하지 않고 기존 일반 배정 흐름으로 배정한다.
- [ ] 관리자 알림 `assignment_reassignment_required`의 deep link는 대상 청소 target으로 이동한다. notification 문구만으로 최신 assignment/version을 추측하지 않는다.
- [ ] PIN, credential, offline lease, token, raw request body는 성공 응답이나 오류 수집에서 기대하거나 저장하지 않는다.

#### 프론트 회귀와 운영 활성화 gate

- [ ] duration 생략과 명시적 `null` 게시, 조회의 `null` 보존, 양수 기존 입력을 모두 검증한다.
- [ ] duration 없는 게시 template으로 예약 생성이 성공하고 planned checkout target이 생성되는 흐름을 검증한다.
- [ ] 같은 객실 동시 시작은 정확히 한 요청만 성공하고, 미해결 고객 미퇴실 사건 중에는 시작·완료·제출이 성공으로 표시되지 않는지 검증한다.
- [ ] #706 운영 반영 후 A가 청소 중인 상태에서 현재 통보된 본인 배정 B·C의 PIN을 각각 조회하고 청소를 시작한다. 먼저 A를 완료해도 B·C는 진행 중이어야 한다. PIN은 기존 `POST /v1/rooms/{roomId}/pin/reveal`에 해당 `assignmentId`를, 시작은 기존 `POST /v1/attempts/{attemptId}/start-with-lease`에 해당 작업의 배정 ID와 최신 버전을 보낸다. 화면별 검증과 오류 처리도 객실·업무 단위로 적용한다.
- [x] #165 독립 QA P0/P1=0 → `main` 병합 → production 56번째 migration → 승인 `main` exact source의 `api` 배포 → production OpenAPI nullable 의미 확인 → 네 template 게시 완료.
- [x] 당시 v0.3.0 OpenAPI 109 paths / 117 operations에서 요청의 duration 생략·`null` 허용과 게시·조회 응답의 `null` 보존을 실제 운영 HTTP로 확인. 현재 정본은 v0.5.1 128 paths / 138 operations다.
- [ ] 안전한 운영 fixture에서 예약 생성·동일 요청 replay·planned checkout target/snapshot을 확인. 현재는 `SKIPPED_WITH_REASON=NO_SAFE_PRODUCTION_MUTATION_FIXTURE`다.

developer 운영 화면은 `environment`와 `projectRef`를 항상 텍스트로 함께 표시한다. `migrationDrift=behind`, `rlsValid=false`, `scheduler.status=actor_invalid|degraded`는 정상 성공 payload 안의 운영 경고 상태이므로 HTTP 200과 별개로 사용자에게 차단 수준을 표시한다. `not_configured`는 business admin·Cron 활성화 전의 정상 상태이며 자동으로 scheduler 실행을 시도하지 않는다.

## 7. 민감정보 처리

- access/refresh token, 비밀번호, 전체 휴대전화, 임시 비밀번호를 console·analytics·Sentry breadcrumb·Issue에 남기지 않는다.
- `temporaryPassword`는 생성 직후 권한 있는 사용자에게 전달하는 UI에서만 잠시 표시하고 영속 브라우저 저장소에 보관하지 않는다.
- service-role/secret key와 내부 Auth 이메일은 프론트 환경변수에 두지 않는다.
- 브라우저에는 Supabase publishable key만 허용한다.
- API error object 전체를 무조건 외부 오류 수집기로 전송하지 않는다. allowlist field와 `requestId`만 보낸다.

## 8. 프론트 Codex에 전달할 작업 문구

짧은 작업 요청에는 아래 원칙을 붙인다. 과거 [production API v0.4.0 프런트 Codex 인계](./FRONTEND_CODEX_HANDOFF_V0.4.0.md)는 구현 방식 참고용 역사 문서일 뿐 현재 endpoint/count/source 정본이 아니다. 새 작업은 반드시 Pages의 production OpenAPI 0.5.1과 이 문서를 기준으로 타입을 재생성한다.

```text
백엔드 HTTP 계약은 제공된 OpenAPI 3.1 JSON을 정본으로 사용한다.
먼저 openapi-typescript로 타입을 생성하고 생성 파일은 직접 수정하지 않는다.
endpoint, request/response field, enum, 권한을 와이어프레임 fixture로 추측하지 않는다.
보호 API에는 Bearer access token을 사용하고 mustChangePassword=true이면 비밀번호 변경 외 화면을 차단한다.
mutation마다 Idempotency-Key를 만들고 같은 payload 재시도에만 같은 키를 재사용한다.
오류 분기는 한국어 message가 아니라 HTTP status와 error.code를 사용한다.
token, 비밀번호, 전체 휴대전화, temporaryPassword를 로그·fixture·테스트 캡처에 넣지 않는다.
구현 후 생성 타입 기준 typecheck와 역할별 401/403/409/429 UI 처리를 검증한다.
객실 현재 상태는 primaryDisplayStatus를 사용하고 미래 기간 예약 가능 여부는 bookability preview의 intervalBookable을 사용한다.
미래 예약을 현재 cleaningRequired로 바꾸거나 현재 allocationReady를 미래 모든 날짜의 예약 가능 여부로 재사용하지 않는다.
```

## 9. 현재 범위 제한

### generated client·breaking diff 기반 (#173)

프런트 정본 저장소 `makee-ham/room-management-system`의 Issue #142는 이 저장소의 Issue #173과 연결된다. 과거 `dev@c32aa9eec3945334ddda956afc62cc92d801c410` snapshot은 현재 정본이 아니다. 프런트 snapshot과 generated client는 최신 백엔드 OpenAPI source commit으로 다시 생성·검증해야 한다.

프런트 Issue #142의 완료 시 함께 관리할 산출물은 다음과 같다.

- `contracts/backend-openapi.json`: 백엔드 source snapshot
- `contracts/backend-openapi.manifest.json`: 백엔드 저장소·source commit·snapshot/generated SHA-256
- `WIREFRAME/generated/backend-api.d.ts`: `openapi-typescript@7.13.0` 생성 타입
- `.github/workflows/api-contract.yml`: clean checkout 생성 동일성·필수 영역·민감 필드·OpenAPI 3.1 breaking diff 검증

이 저장소의 `npm run openapi:frontend:check`는 source 단계에서 OpenAPI 0.5.1 / 129 paths / 139 operations, 고유 `operationId`, 주요 업무 영역, mutation 멱등성 header, 안정적 오류 envelope와 금지 민감 필드를 검증한다. API를 추가·변경하는 PR은 기대 개수를 근거 없이 완화하지 않고 프런트 snapshot PR과 새 백엔드 commit 신원을 함께 갱신한다. 운영 Edge/Pages의 128/138 snapshot과 `dev` source의 129/139 계약은 release 전까지 구분한다.

프런트 breaking diff는 기존 path/method 제거, `operationId` 변경, request parameter/body 제약 강화, response status/media/property 보장 제거를 차단한다. 새 endpoint 추가 같은 호환 변경은 허용한다. 첫 도입 PR은 base snapshot이 없으므로 baseline으로 통과하고, 이후부터 `dev` snapshot을 기준으로 비교한다.

이 백엔드 검사는 프런트 generated artifact·breaking diff CI가 완료됐다는 뜻이 아니다. Issue #142의 완료와 화면 adapter 전환, 브라우저 E2E는 별도로 확인하며 운영 배포 여부는 이 문서의 release gate를 그대로 따른다.

### 주급 pagination 운영 계약 (#96)

- `GET /v1/payroll`은 `payroll` 최대 10개와 `nextCursor`를 반환한다. `maidProfileId`를 생략한 admin-all에서만 여러 cycle page를 순회하며 정렬은 `maidProfileId ASC`로 고정한다.
- 각 cycle의 `itemCount`, `totalAmount`, `lateEarningCount`, `lateEarningAmount`는 전체 exact 값이다. `items`와 `lateEarnings`는 최대 10개 preview이므로 배열 길이를 total로 해석하지 않는다.
- `itemsNextCursor` 또는 `lateEarningsNextCursor`가 있으면 `GET /v1/payroll/entries`에 같은 `weekStart`, `maidProfileId`, 맞는 `kind`와 함께 보낸다. 상세 page는 기본 25, 최대 50이고 `earnedOn ASC, earningId ASC` 순서다.
- 목록에서 `cycleId`가 non-null이면 `GET /v1/payroll/{cycleId}`로 동일 bounded envelope를 다시 조회할 수 있다. admin은 모든 materialized cycle, maid는 본인 cycle만 허용되며 conceptual OPEN은 stable ID가 없어 이 경로로 조회하지 않는다.
- cursor는 opaque 서명값이다. decode/수정/합성하거나 사용자·role·주차·maid filter·kind 사이에서 재사용하지 않는다. scope 변경 시 첫 page부터 다시 요청한다.
- list/entries/start/replay 응답은 UTF-8 JSON 128 KiB 상한을 갖는다. `PAYROLL_CURSOR_INVALID`, `PAYROLL_CURSOR_NOT_CONFIGURED`, `PAYROLL_RESPONSE_TOO_LARGE`는 message가 아니라 code로 분기한다.
- 이 계약은 production OpenAPI와 `api` bundle에 반영됐다. 실제 역할별 hosted read/mutation smoke가 없는 경로는 배포 여부와 별도로 표시한다.

현재 production Swagger 범위는 인증·계정·developer 운영 projection뿐 아니라 객실·예약·가능일·배정·수행·사진·제출·검수·컴플레인·주급·알림·PIN 관련 계약을 포함한 OpenAPI 0.5.1, 128 paths / 138 operations다. operation이 존재한다는 사실과 hosted provider/positive mutation 검증은 구분하며, 프런트는 역할·CAS·idempotency·redaction 계약을 충족한 경로만 활성화한다. Python 운영도구의 generated client는 계속 운영 관리 surface만 유지하며 전체 업무 API를 자동 포함하지 않는다.

## #411 두 사진 예약 후보

새 metadata-only `POST .../photo-slots/{slotId}/upload-batches`로 정확히 두 item을 예약한 뒤
기존 binary upload 두 요청에 각 원래 key와 collection/item CAS를 그대로 사용한다.
프런트 코드·실제 배포·현장 성능은 아직 변경/검증하지 않았다.
[요청·실패·재시도 계약](./PHOTO_UPLOAD_BATCH_411.md)을 확인한 뒤 별도 프런트 연결이 필요하다.

## 개발자 초기화 미리보기의 템플릿 증거

`GET /v1/developer/reset/preview`의 `templateEvidence`는 모든 draft/published/retired 내용과
slot projection, 명시된 역사 참조의 건수 진단이다. 실제 내용·작성자·ID·내용 digest는 표시하지
않는다. `historicallyUnreadable`과 `registrationShapeInvalid`는 서로 다른 원인이다.
`selectionAlternatives`의 두 후보는 source 수와 제외 상태의 수만 보여주며, 게시나 상태 변환을
선택한 결과가 아니다. `diagnosticComplete=true`도 백업·보호·게시·초기화 승인이나 운영 성공이
아니며 `executionEnabled=false`를 유지한다. 이전 DB가 아직 수집하지 않으면 available=false와
`TEMPLATE_INVENTORY_NOT_COLLECTED`를 반환한다. 프런트 구현은 별도 범위다.

## 최초 비밀번호 변경 장애 후속 (#535, 2026-10-30)

준비 RPC 확인값 누락 수정 후보와 기존 실패 계정 복구는
[상세 인계](PASSWORD_CHANGE_RECOVERY_535.md)를 따른다.
[프런트 #271](https://github.com/makee-ham/room-management-system/issues/271)에
오류 안내·요청 키 수명·복구 후 새 요청 UAT를 인계했다.
공개 API 계약 변경은 없으며 운영 migration/계정 복구는 아직 실행하지 않았다.
일반 응답 유실 재시도는 동일 키를 유지하고, 이번 실패 요청의 종료가 확인된 뒤에만 새 키를 쓴다.
## Google Drive PIN 시트 업데이트 (#683)

- 일반 업데이트 버튼은 기존 `POST /v1/room-pin-sheet-sync/full-resync`에 `{ expectedVersion }`과 `Idempotency-Key`를 보낸다. 202의 `sync.roomCount`는 미반영 객실 수이며 0이면 ‘업데이트할 객실이 없습니다’를 표시한다. 양수면 접수 건수로 표시하고 상태 조회로 처리 결과를 갱신한다.
- 시트 전체 복구 메뉴에서만 `mode: "full"`을 명시한다. 일반 업데이트는 최신 PIN 변경이 대기 중인 객실의 행을 기존 동기화 작업으로 반영한다. 이전 쓰기의 결과가 불확실하면 서버의 409를 표시한다.



### 재청소 최종 승인과 메이드 업무 조회 (#686)

반려된 원청소와 이전 재청소는 `GET /v1/cleaning-history`에서 각 회차의 검수 상태와 사유를 조회한다. `GET /v1/assignments`의 메이드 기본 목록에는 최종 승인 회차가 현장 완료일 또는 검수 승인일에 포함된다. 카드의 `planningDate`와 `serviceDate`는 기존 날짜이므로, 이미 목록에 포함된 승인 회차를 프런트에서 해당 날짜 값으로 다시 제외하지 않는다.

검수 승인 응답의 `earningId`와 청소 내역의 `earningTotalAmount`가 최종 승인으로 확정된 적립을 나타낸다. 재청소 배정 자체의 고정 기본료는 0원이고, 별도 재청소비 청구 없이 원청소 기본료를 한 번 적립한다. 과거 반려의 폭탄방 보너스는 승계하지 않는다. API 형식과 필드 이름은 기존과 같다.

#686 소스의 DB 검증 및 운영 적용은 실행 전 승인이 필요하다. 테스트는 두 번 반려한 동일 객실의 최종 승인, 승인 재시도, 타 메이드 미노출, 현장 완료일 기준 적립 및 이전 반려의 이력 보존을 확인한다. 이미 승인된 운영 건의 적립은 마이그레이션과 별도로 심사한다. 운영 139호는 원청소 20,000원, 최종 승인 이력 및 적립·수동 추가 없음이 확인됐으며, 적용 직전 기존 원장과 주차 상태를 재대조하고 승인된 제출에만 원청소비 복구를 실행한다.
