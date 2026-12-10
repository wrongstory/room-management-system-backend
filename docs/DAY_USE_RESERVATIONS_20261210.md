# 2026-12-10 대실 예약 API·프런트 인계

상태: 개발 source 후보. 운영 DB 적용·운영 데이터 정정·운영 예약 생성은 수행하지 않았다.
**Full DB NOT RUN.** 마이그레이션과 pgTAP는 승인된 최종 통합 DB에서 검증해야 한다.
청소 회차 배정과 점유 정정 방지 보강은 같은 변경 묶음의 별도 계약을 함께 적용한다.

## 예약 유형과 기간

| `reservationType` | 요청 `checkOutAt` | 예정 기간 규칙 |
|---|---|---|
| `standard` | 필수 timestamp | 기존 KST 기준 최소 1박 |
| `long_stay` | timestamp 또는 명시적 `null` | 확정 종료는 기존 최소 1박, `null`은 종료 미정 |
| `day_use` | 필수 timestamp | 같은 KST 날짜이며 `checkOutAt > checkInAt` |

4시간은 사용 예시다. 1시간, 37분 등 임의의 양수 이용 구간을 허용하며 기존의 분 단위
시각 정밀도만 유지한다. 새 최소 이용시간이나 고정 상품 시간을 만들지 않는다. RFC 3339
offset을 해석한 실제 instant로 비교하고 날짜 일치만 `Asia/Seoul`에서 판단한다.

유형은 생성 이후 변경할 수 없다. 기존 예약의 유형·원래 예정 시각은 이 migration으로
바꾸지 않는다. 종료 미정 장기 예약의 checkout 의무·target은 종료 확정 또는 수동 퇴실
전까지 생성하지 않는 기존 동작을 유지한다.

## 요청·응답

새 endpoint를 만들지 않고 기존 세 요청의 discriminated union에 `day_use`를 추가한다.

| API | 대실 관련 필드 | 기존 command 조건 |
|---|---|---|
| `POST /v1/reservations/bookability/preview` | `reservationType`, `checkInAt`, `checkOutAt`; 선택 `guestCount`, `roomTypeIds`, `excludeReservationId` | admin read-only; 실제 입실 전인 활성 예약만 preview 제외 가능 |
| `POST /v1/reservations` | 위 필수 세 값 + `roomId`, `guestCount`, `expectedRoomVersion`; 선택 `guestName` | admin, 최신 room CAS, `Idempotency-Key` |
| `PATCH /v1/reservations/{reservationId}` | 위 필수 세 값 + `roomId`, `guestCount`, `expectedVersion`, `reasonCode`; 선택 `guestName` | admin, 최신 reservation CAS, `Idempotency-Key`, 기존 청소 영향 재검증 |

생성 예시의 UUID와 version은 프런트가 현재 조회 결과에서 넣는다.

```json
{
  "roomId": "11111111-1111-4111-8111-111111111111",
  "reservationType": "day_use",
  "checkInAt": "2026-12-11T12:00:00+09:00",
  "checkOutAt": "2026-12-11T16:00:00+09:00",
  "guestCount": 2,
  "expectedRoomVersion": 7
}
```

응답의 `reservationType`, `checkInAt`, `checkOutAt`에 그대로 명시한다. 기간을 1박으로
올리거나 입실/퇴실 기본시각으로 교체하지 않는다. 명령과 조회 응답의 `id`,
`preparationObligationId`, `checkoutObligationId`가 각 예약을 식별한다.
`actualCheckInAt`, `actualCheckoutAt`은 기존 실제 전이 필드이며 예정 시간을 복사하지 않는다.

예약 목록·범위 페이지·상세·객실 이동 응답의 엄격한 parser와 암호화 예약 백업도
`day_use`를 지원한다. OpenAPI `ReservationType` 및 생성·변경·bookability 요청의
`oneOf`/discriminator에 타입을 추가했다. 기존 필드 이름과 endpoint는 유지한다.

### 오류

| HTTP / code | 의미와 화면 처리 |
|---|---|
| 400 `VALIDATION_ERROR` | HTTP 요청에서 대실 `checkOutAt`이 누락/null이거나 timestamp 형식이 틀림 |
| 400 `DAY_USE_RESERVATION_REQUIRES_END` | typed DB command가 대실 종료 누락을 거부함; 종료 시각 입력 필요 |
| 400 `DAY_USE_DATE_MISMATCH` | KST 입실일과 퇴실일이 다름 |
| 400 `INVALID_RESERVATION_SCHEDULE` | 퇴실≤입실, 유효하지 않은 시각, 기존 정밀도 위반 또는 숙박의 최소 1박 위반 |
| 409 `RESERVATION_OVERLAP` | 같은 객실의 유효 이용 구간과 실제 시간이 겹침 |
| 409 `RESERVATION_TYPE_IMMUTABLE` | 변경 요청의 유형이 기존 예약과 다름 |
| 409 `STALE_VERSION` | 최신 예약/객실을 다시 읽고 변경 내용을 검토해야 함 |
| 409 `CLEANING_DUE_REPLAN_REQUIRED` | 기존 통보·수행 등 때문에 앞 청소 일정을 자동 변경할 수 없음; 정상 재계획 필요 |

다른 기존 권한·준비·청소·PIN 충돌 오류도 유지한다. `day_use`는 그 우회 권한이 아니다.

## 겹침, 실제 입실, 청소

실제 timestamp의 `[checkInAt,checkOutAt)` 구간을 검사한다. 앞 예약이 16:00에 끝나고
뒤 예약이 16:00에 시작하면 예약 시간은 겹치지 않는다. 이 사실이 입실 준비 완료를
뜻하지는 않는다. 앞선 이용 퇴실, 청소, 유효 준비 증명, PIN 및 운영 차단을 실제 입실
전이에 다시 확인한다. `intervalBookable`과 `checkInReady`를 별개 축으로 표시한다.

대실도 예약 생성 때 퇴실 청소 obligation과 planned target을 하나 만든다. 실제 퇴실은
같은 target을 활성화한다. 수동 퇴실 재시도, 이후 예정 퇴실 도래, scheduler 재실행으로
target을 새로 만들지 않는다. 예약 변경은 미시작 계획의 동일 identity를 유지하면서
일정 revision을 추가하고, 기존 배정·통보·수행·제출·승인·정산 이력을 보존한다.

동일 객실의 `숙박 → 청소 → 대실 → 청소 → 다음 숙박`은 예약별·target별 회차다.
복수 청소 배정 예외는 서로 다른 예약의 순차 checkout 계획임을 서버가 확인한 경우에만
적용한다. 현재 수행 중인 업무나 활성 점유를 무시하고 병렬 실행시키지 않는다. 기존
다음 입실 30분 전 청소 마감은 별도 준비 정책으로 유지하며 대실 이용시간 제한으로
사용하지 않는다. 현재 계획이 시간 안에 수행 가능한지는 배정 추천/저장에서 재검증한다.

## 프런트 반영 항목

1. 입력 유형에 `day_use`를 추가하고 동일 KST 날짜의 퇴실을 허용한다. 날짜를 비교하는
   숙박 전용 최소 1박 validator는 `standard`/확정 `long_stay`에만 적용한다.
2. 간편예약 표는 `start < dayEnd && end > dayStart`의 구간 교집합으로 포함 여부를
   판단한다. 입실일과 퇴실일의 날짜 차이가 0이라는 이유로 대실을 제외하지 않는다.
3. 대실은 `대실 · 12:00–16:00 · 4시간`처럼 실제 예정 구간으로 표시한다. 분이 있으면
   보존한다. `Math.max(1, nights)`로 숙박수를 만들지 않는다.
4. 같은 객실·날짜의 여러 예약을 시작 시각 순으로 보여 주고 각각의 `reservationId`로
   상세 조회·변경 대상을 선택한다. 청소도 `cleaningTargetId`/배정 ID를 기준으로 관리한다.
   객실번호+날짜를 유일키로 삼으면 뒤 회차가 앞 회차를 덮어쓰므로 사용하지 않는다.
5. `day_use`에 숙박 기본 입퇴실 시각의 얼리/레이트 문구를 적용하지 않는다. 백엔드
   room-board `EARLY_CHECK_IN`/`LATE_CHECK_OUT` 조건에서도 day-use를 제외한다.
   새 청소 일정 snapshot은 **다음 예약**이 대실이면 `isEarlyCheckIn=false`,
   **퇴실 원인 예약**이 대실이면 `isLateCheckout=false`를 저장한다. 앞 청소가 숙박
   퇴실 청소여도 다음 입실이 대실이면 얼리 입실로 표시하지 않는다. 최초 통보와
   현재 계획/이력 조회는 저장된 값을 그대로 사용하며 기존 불변 snapshot은 수정하지
   않는다. 프런트는 12:00/16:00 같은 시각만으로 이 boolean을 다시 계산하지 않는다.
6. room-board의 대표 예약 한 건은 모든 당일 예약 목록이 아니다. 여러 회차 표시는
   bounded reservation range API의 페이지를 끝까지 읽어 구성한다.
7. 입실한 예약의 상세/변경에 미입실 전용 `excludeReservationId` bookability를 호출하지
   않는 프런트 PR #446/#447 수정은 유지한다. 대실에도 같은 제한이 적용된다.

## DB 변경과 검증 범위

- `20261210001358_day_use_reservation_type.sql`: enum value만 추가한다.
- `20261210001407_day_use_reservation_contract.sql`: 예약·revision·stay 제약과 공통 검증,
  create/change/preview의 검증 분기, room-board 시간 예외, 신규 청소 일정 snapshot의
  대실 얼리/레이트 제외를 확장한다.
- enum 등록과 새 값 사용을 분리해 각 migration의 commit 경계를 지킨다. 기존 함수의
  validation 조각만 1회 일치 anchor로 바꾸며 누락/중복이면 migration을 중단한다.
- 기존 실제 투숙 기록, 원래 예약 시간, 청소·통보·검수·급여 row에 대한 backfill은 없다.
- Node HTTP/service 테스트는 4시간 생성·조회·37분 변경, 종료 누락 차단, 안정 오류를
  확인한다. Edge 동등 계약 및 예약 백업 round-trip 테스트를 함께 추가한다.
- `supabase/tests/reservation_day_use.sql`은 실제 public command로 같은 날 생성·변경,
  겹침 거부/인접 구간 허용, 동일일 여러 예약 조회, 개별 planned target, 정상 준비 gate,
  수동 퇴실 replay 및 scheduler 중복 방지, 기존 숙박/종료 미정 장기 계약을 검증한다.
  SQL은 작성된 상태이며 DB 실행 성공 증거가 아니다.
- `supabase/tests/assignment_checkout_rounds.sql`은 정상 예약·배정·통보 흐름에서
  12:00 대실 입실과 16:00 대실 퇴실의 얼리/레이트 값이 false로 캡처되는지, 최초
  통보와 현재 계획/이력 조회에도 그대로 전달되는지, 앞선 immutable snapshot과
  통보 기록이 바뀌지 않는지를 확인한다. 일반 숙박의 경계와 `room_move`/근거 없음의
  null은 기존 `assignment_reservation_schedule_snapshot.sql` 회귀로 유지한다.
- 실제 배정·통보·수행·사진 제출·검수·정산 전체와 동시 명령 경합, 기존 migration에서의
  upgrade/fresh DB 검증은 최종 승인된 DB gate에 포함한다. 이 인계서만으로 운영 대실을
  활성화하거나 637/장기 투숙의 실기록을 정정하지 않는다.
