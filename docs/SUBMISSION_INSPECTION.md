# 전체 제출·검수·재청소 계약 — Issue #31 / #170

## 상태와 범위

- 개발 기준: `dev` 79 migrations / OpenAPI 0.5.1 129 paths / 139 operations 위에 #170의 80번째 append-only migration을 추가한다.
- source: `20260909120308_submission_inspection_reclean.sql`과
  `20260923020000_inspection_queue_pagination.sql`, Fastify/Edge/OpenAPI parity.
- 상태: #31 source는 production에 포함됐다. #170은 검수 대기열의 bounded keyset pagination, signed cursor,
  응답 상한을 source 계약에 추가하며 production 승격과 hosted smoke는 별도 release gate다.
- 승인 후 고객 컴플레인/보상 재작업은 별도 도메인이다. 원 maid 퇴사·부상 등 수행 불가 예외는
  2026-09-23 결정과 #264 계약에 따라 일반 취소·재배정을 사용한다.

## 상태 전이

```text
field_completed
  → immutable submission vN + sealed current photo versions
  → inspection_pending
      ├─ approved → earning exactly once + informational notification
      └─ rejected → original-maid notified zero-fee reclean + actionable notification
```

`field_completed`만으로 submission, ready, earning은 생기지 않는다. 제출 시점에 current notified
assignment/attempt/version과 필수 verified·accepted·미만료·미삭제 photo slot 전체를 DB에서 다시
검증한다. 일반 재제출은 새 immutable version을 만들고 과거 version을 `superseded`로 보존한다.
current pointer는 expected revision CAS다.

폭탄방 신고는 원 maid의 attempt에 제출 전에 기록하며 선택한 current photo version 1~20장과
memo를 불변 보관한다. 최초 submission에 seal된 신고·증빙은 다른 version으로 이동하지 않으므로
폭탄 신고가 있는 version의 재제출은 `BOMB_REPORT_SEALED`로 차단한다. 폭탄 선판정만으로 earning은
생기지 않는다.

## 검수와 재청소

관리자는 반려 요청의 `reasonCode`와 함께 선택 필드 `reasonText`를 보낼 수 있다. 양끝 공백을 제거한 뒤 유니코드 문자 1~500자를 허용한다. 문장 안의 공백과 줄바꿈은 그대로 보존한다. 반려·사유 저장·재청소 생성은 한 트랜잭션이며 동일 키와 같은 정규화 본문은 기존 결정을 반환한다. 동일 키로 사유를 바꾸거나 이미 결정된 제출에 새 명령을 보내면 409다.

반려 응답은 `inspection.reasonText`, 관리자 원 제출 상세·담당자의 회차별 제출·청소 이력 상세는 `inspectionReasonText`를 제공한다. 코드만 기록된 반려의 값은 `null`이다. 다른 메이드가 해당 제출을 조회할 수 없으며 알림·감사 기록에는 사유 원문을 싣지 않는다.

active password-complete business admin의 live session만 pending queue/detail/decision을 사용한다. stale current submission은
`STALE_VERSION`으로 거부하며, 같은 command scope의 retry는 canonical request hash receipt로
재생하고 다른 payload는 충돌 처리한다. queue는 `(submittedAt ASC, id ASC)` keyset으로 oldest-first
조회하며 page 기본 50건·최대 100건이다. `nextCursor`는 actor profile/role/stream/fixed sort와 마지막
key를 HMAC-SHA256으로 묶은 opaque 값이고, 응답은 `hasMore`와 `nextCursor`를 함께 반환한다. cursor는
다른 사용자·목록·정렬에서 재사용할 수 없다. Fastify와
Edge는 동일 계약으로 `Cache-Control: no-store`를 설정하고 직렬화된 응답이 128 KiB를 넘으면
`INSPECTION_RESPONSE_TOO_LARGE`로 fail-closed한다.

승인은 inspection decision, submission/attempt/target 상태, notification/outbox/audit와 원청소
earning을 하나의 transaction에서 확정한다. 승인된 폭탄방 bonus는 frozen base fee와 같고,
base가 0이면 bonus도 0이다. 반려는 earning을 만들지 않고 원 attempt/submission/decision/maid에
고정된 0원 `inspection_reclean` target과 notified assignment를 같은 transaction에서 만든다.
반려 알림만 `requires_action=true`다. 재청소 attempt는 즉시 생성하지 않고 #28 activation만 만든다.

### 관리자의 재청소 판단 (#633)

즉시 통보할 수 없는 제출도 먼저 반려한다. 원 담당 재계획과 수행 불가 대체 배정은 [재청소 배정 복구](./INSPECTION_RECLEAN_RECOVERY.md)를 따른다.

업무 관리자가 현재 제출을 보고 반려하면 원 담당자에게 재청소를 배정한다. 객실 타입별 지시문·소요 시간 사전 등록이나 메이드의 재제출은 필요하지 않다. 기준 없이 접수된 기존 검수 대기 제출도 같은 요청으로 처리한다. 이미 처리되거나 새 제출로 교체된 경우에는 최신 상태를 확인한다.

해당 타입에 게시된 작업 지시가 있으면 배정 시점의 지시를 보존한다. 게시본이 없으면 반려 결정에 연결된 해당 작업의 사진 슬롯을 고정한다. 메이드는 배정된 재청소에서 새 증빙을 올리고 제출할 수 있다. 이전 제출의 사진과 검수 이력은 보존된다.

원 maid가 퇴사·부상 등으로 재청소를 수행할 수 없으면 관리자가 현재 배정을 취소한다. 기존 0원 `inspection_reclean` target은 완료로 위장하거나 다른 maid에게 이관하지 않고 취소 이력으로 보존한다. 대신 원 유상 청소의 fee/template snapshot을 가진 별도 ordinary replacement target을 미배정으로 만들고 관리자에게 재배정 필요 알림을 보낸다. 새 담당자는 일반 완료·검수·earning·payroll 규칙을 따르며 별도 compensation 원장이나 원 담당자의 미완료 earning은 만들지 않는다.

checkout obligation 완료는 root target status만 신뢰하지 않는다. `completion_submission_id`가
승인된 terminal descendant인지 recursive reclean chain으로 증명하며 새 completed row의 NULL proof는
거부한다.

## 공개 정보 경계

관리자 queue/detail의 review context는 notified assignment의 immutable room snapshot을 사용한다.
detail의 일반 증빙은 `photoId`, target slot ID/key/label/order/required, photo version만 반환하며,
폭탄 증빙도 sealed opaque photo ID만 반환한다. 실제 이미지는 기존 관리자 photo content API로
조회한다.

다음 값은 submission/inspection API와 developer audit projection에 노출하지 않는다.

- Drive locator, provider object ID, file name, hash, 바이너리
- PIN, 고객 PII, token/session/secret
- request hash와 raw before/after state
- 폭탄 memo/evidence ID(일반 developer audit와 maid history)

`upload_only` 메이드는 정확한 live `upload_submit` capability가 있을 때만 본인 attempt의
submission POST를 사용할 수 있다. `deactivation_pending`의 `finish_current` capability는 제출
권한으로 확대하지 않는다. evidence-only, expired/revoked capability, inactive 계정은 차단한다.
폭탄 신고와 관리자 검수는 이 제한 인증 경계를 공유하지 않는다.
