# 운영자 확인 실제 시각의 청소 배정 조회 근거

상태: 2026-12-10 개발 후보. 이 append migration은 원장 데이터를 변경하지 않는다. 실제 시각 정정은 별도로 승인된 운영 처리이며, 이 기능은 그 정정 근거를 배정 일정 조회에 연결한다.

## 필요한 이유

예약의 실제 입퇴실과 기존 퇴실 청소 대상의 `available_from`을 감사 가능한 정정으로 맞춰도 이전 `room_occupancy_events`와 `cleaning_target_schedule_revisions`를 보존하면 현재 읽기에 빈칸이 생길 수 있다.

- 기존 `assignment_departure_fact_at`은 현재 실제 퇴실과 시각이 같은 `manual_checkout`/`scheduled_checkout` 사건을 요구한다.
- 신규 배정·첫 통보는 서비스 날짜·접근 시작·마감이 현재 target과 정확히 일치하는 청소 일정 revision에서 예약 snapshot을 가져온다.
- 기술 지원 실행자를 사람의 `changed_by`로 기록할 수는 없다. 과거 사건의 시각을 덮거나 기존 revision을 고치는 방법도 사용하지 않는다.

새 helper는 정정으로 생긴 감사 사건 두 개를 정확하게 대조해 현재 퇴실 사실과 누락된 신규 일정 snapshot의 별도 근거로 사용한다.

## 인정되는 감사 사건

`reservation.actual_times_corrected`와 `cleaning_target.actual_checkout_corrected`가 모두 있어야 한다. 두 사건의 `reason_code`는 `OPERATOR_CONFIRMED_ACTUAL_TIMES`이며, target 사건의 `after_state.confirmationAuditKey`는 예약 사건의 `idempotency_key`와 같아야 한다. target 사건의 key는 예약 key에 `:cleaning`을 붙인 값이다.

검증하는 연결:

- 두 사건의 행위자와 실제 퇴실 기준 시각이 같다.
- target 사건의 `target`/`obligation` before/after는 예약 사건의 `cleaningTarget`/`checkoutObligation` before/after와 정확히 같다.
- 대상은 원래 예약의 동일 계획 퇴실 청소 ID다. 원 객실, 예약, obligation, `source`, `source_key`, 객실/단가/템플릿 snapshot이 일치한다.
- 정정 당시 대상은 미배정이고 obligation은 materialized이며 각각 버전이 하나 증가했다.
- 원 예정 입퇴실은 보존되고 현재 예약·stay·살아 있는 객실 체류 구간의 실제 입퇴실이 정정과 일치한다.
- 다른 객실, 다른 청소 회차, 취소 target, 가짜·짝이 없는 최신 감사 사건, 이후 변경된 실제 시각으로는 근거를 재사용할 수 없다.

이후 정상적인 배정 변경으로 target/assignment version이 증가할 수 있다. 따라서 현재 버전이 정정 직후 버전보다 크다는 이유만으로 근거를 버리지 않는다. 일정 snapshot fallback에는 서비스 날짜·접근 시작·마감까지 동일해야 하며, 더 최신의 정상 schedule revision이 있으면 이전 감사 snapshot으로 이를 대체하지 않는다.

## `reservationScheduleSnapshot` 계약

target 감사 사건의 `after_state.reservationScheduleSnapshot`에는 기존 배정 snapshot의 14개 공개 필드와 2개 내부 연결 필드를 저장한다.

| 필드 | 값 |
| --- | --- |
| `capturedAt` | 정정을 기록한 시각 |
| `scheduleRevision` | 정정 직후 target.assignment_version |
| `scheduleReasonCode` | `OPERATOR_CONFIRMED_ACTUAL_TIMES` |
| `sourceReservationVersion` | 정정 직후 예약 version |
| `plannedCheckoutAt` | 원 예정 퇴실 시각 |
| `actualCheckoutAt` | 운영자가 확인한 실제 퇴실 시각 |
| `plannedRoomDepartureAt`, `actualRoomDepartureAt` | 최종 퇴실 정정에서는 `null` |
| `nextCheckInAt`, `nextRoomArrivalAt`, `nextArrivalKind` | 기록 당시 조회한 다음 예약/객실 이동 정보. 없으면 `null` |
| `isEarlyCheckIn` | 다음 숙박의 얼리 여부. 다음 이용이 없으면 `null`; 대실을 얼리로 분류하지 않음 |
| `isLateCheckout` | 원 예정 퇴실 기준 일반 숙박 레이트 여부. 대실은 `false` |
| `isScheduleUpdated` | `true` |
| `sourceReservationId`, `sourceRoomId` | 내부 근거용 예약/객실 ID. 공개 응답에서 제거 |

미래 실제 퇴실·capture 시각, 잘못된 자료형, 추가 필드 또는 연결이 불명확한 snapshot은 채택하지 않는다. 개인정보·PIN·원 감사 snapshot 전체는 배정 응답에 포함하지 않는다.

## 읽기와 통보의 동작

기존 정상 schedule row와 occupancy event가 우선이다. 유효한 audit pair는 다음 경로에만 보완 근거로 사용된다.

1. `private.assignment_departure_fact_at`: 기존 canonical 예약/stay/room 조건 아래 현재 퇴실 시각의 근거로 인정한다.
2. `private.capture_assignment_reservation_schedule`: 새 INSERT 통보 또는 미통보 draft의 첫 통보에서 기존 일정 snapshot을 찾지 못했을 때만 채운다.
3. `public.get_assignment_schedule_read`, `public.get_assignment_schedule_read_for_plan`: 관리자의 미통보 draft 조회에서 같은 누락을 보완한다.

이미 통보된 배정의 snapshot은 값이 있든 `null`이든 바꾸지 않는다. 과거 담당자의 카드, 통보, 사진, 검수, 지급 이력도 바꾸지 않는다. 현재 퇴실 metadata는 기존 권한·현재 배정·버전·창 일치 조건에서만 제공한다. 공개 요청·응답의 필드와 권한은 기존 계약을 유지한다.

## 검증

PG15/17 statement parser, 정확한 source anchor, 내부 helper의 권한, 다른 target/room으로 재사용 금지, 정상 배정 버전 증가 허용, operational row 쓰기 부재를 source 테스트로 검사한다.

`supabase/tests/operator_confirmed_assignment_schedule_evidence.sql`은 합성 예약을 정상 수동 퇴실한 뒤 독립 감사 정정을 재현한다. 감사 이전 actual metadata 누락, exact pair 이후 복구, draft와 계획 조회의 일치, 첫 통보 snapshot, 담당자 currentDeparture, 과거 schedule/event 보존, 이후 담당 변경, 잘못된 최신 감사의 거절을 검증하도록 준비했다. 이 작업에서 DB fixture는 실행하지 않았다.
