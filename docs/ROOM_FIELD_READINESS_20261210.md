# 과거 정상화 이후 현재 현장 입실 준비 확인

상태: 2026-12-10 개발 후보. 이 문서와 migration 파일 추가는 운영 객실을 변경하지 않는다. DB 적용 및 격리 DB 회귀 검증은 별도 실행 단계다.

## 142호 유형의 판정

`cleaningRequired=false`는 현재 진행할 유효 청소 대상이 없다는 뜻이다. `CLEANING_REQUIRED`는 다음 손님을 받을 청결 근거가 부족하다는 뜻이므로 두 값은 함께 나올 수 있다.

과거 청소가 `ADMIN_ROOM_READY_CORRECTION`으로 취소되면 작업의 활성 의무는 종료되지만 그 작업의 `field_completed`가 검수 승인이 되지는 않는다. 청소 수행 이력 자체는 남으므로 청소 이력이 없는 공실 전용 `initial-readiness/confirm`은 `initialReadinessStatus=NOT_APPLICABLE`인 이 유형에 적용할 수 없다.

새 기능은 취소된 과거 작업을 승인하지 않는다. 관리자가 **현재 현장 준비를 확인한 사실**을 새 감사 사건으로 기록하거나, 실제 추가 청소를 새 대상으로 요청하는 두 업무 경로를 제공한다. 과거 정상화 기록만으로 자동 준비 완료 처리하지 않는다.

## 현재 상태 조회

`GET /v1/rooms/{roomId}/readiness-resolution`

비밀번호 변경을 마친 active admin 전용이며 응답은 `Cache-Control: no-store`다. query 파라미터로 과거 시각이나 판정 결과를 지정할 수 없다.

```json
{
  "resolution": {
    "roomId": "30000000-0000-4000-8000-000000000814",
    "roomStateVersion": 9,
    "evaluatedAt": "2026-12-10T12:00:00+09:00",
    "initialReadinessStatus": "NOT_APPLICABLE",
    "fieldReadinessStatus": "NEEDS_CONFIRMATION",
    "readinessReasonCodes": ["CLEANING_REQUIRED"],
    "allowedActions": [
      "CONFIRM_FIELD_READINESS",
      "CREATE_ADDITIONAL_CLEANING_REQUEST"
    ],
    "activeCleaningTargetIds": []
  }
}
```

UUID와 버전은 합성 예시다. 운영 화면은 현재 API 응답값을 사용한다.

| 허용 업무 | 프런트 안내 및 처리 |
| --- | --- |
| `CONFIRM_FIELD_READINESS` | “현재 현장을 확인했고 입실 준비가 완료되었습니다” 확인 후 새 현장 확인 명령 호출 |
| `CREATE_ADDITIONAL_CLEANING_REQUEST` | 실제 청소가 필요하면 기존 청소 요청 API에 `cleaningKind=additional`로 생성. 청소 일시와 현재 객실 버전을 입력 |
| `PROCESS_ACTIVE_CLEANING` | `activeCleaningTargetIds`의 유효 대상을 배정·통보·수행·제출·검수 흐름으로 처리 |
| `CONFIRM_INITIAL_READINESS` | 청소 이력이 없는 별도 유형의 `initial-readiness/confirm` 사용 |
| `RESOLVE_ROOM_BLOCKS` | `readinessReasonCodes`에 따라 점유·퇴실 사건·운영 중지·객실 이슈·캔들·PIN·기준정보 등을 먼저 해결 |
| `REVIEW_CLEANING_HISTORY` | 현장 확인을 적용할 정확한 정상화 근거가 없거나 이후 사용/작업이 있어 정상 청소와 이력 검토 필요 |

`allowedActions`는 조회 시점의 업무 안내다. 명령은 실행 시점 상태를 다시 검사한다. 게시된 추가 청소 템플릿이 없으면 추가 요청 action은 반환하지 않으며 템플릿을 준비한 뒤 재조회한다. 추가 청소의 정확한 접근 가능 시간과 예약 겹침 여부는 기존 생성 명령이 선택한 시각으로 검증한다.

## 경로 A: 현재 현장 확인

`POST /v1/rooms/{roomId}/readiness/confirm`

`Authorization: Bearer ...`와 `Idempotency-Key`가 필요하다.

```json
{
  "expectedRoomVersion": 9,
  "confirmed": true
}
```

```json
{
  "confirmation": {
    "roomId": "30000000-0000-4000-8000-000000000814",
    "roomStateVersion": 10,
    "confirmedAt": "2026-12-10T12:01:00+09:00"
  }
}
```

실제 확인을 하지 않고 버튼을 자동 실행하지 않는다. 과거 확인 시각·검수 승인 ID·수행자 등은 요청 필드가 아니다. 확인 시각은 서버가 기록하며 `confirmed=true`와 현재 객실 버전만 받는다.

서버가 확인하는 조건:

- 과거 `room.ready_corrected` 사건과 `ADMIN_ROOM_READY_CORRECTION` 취소, 대상/배정/수행 버전과 before/after snapshot이 기존 #532 검증기로 정확히 연결된다.
- 현재 실제 점유, 진행할 청소, 미완료 퇴실 청소 의무나 현장 차단이 없다. PIN 미등록·불일치는 별도 입실 조건이므로 현장 청결 확인은 기록할 수 있지만 PIN 사유와 입실 차단은 그대로 유지한다.
- 정상화 이후 실제 입퇴실·이동·점유 정정이나 새 청소 수행·제출·검수가 없다. 미래 예약과 미래 계획 청소만으로 이 조건을 무효화하지 않는다.
- 과거 미검수 작업에 정확한 취소 근거가 없거나 실제 수행 시각이 불명확하면 확인을 허용하지 않는다.
- active admin/session을 잠금 전후에 검증하며 객실 `state_version` CAS와 멱등 영수증을 사용한다.

성공하면 `room.field_readiness_confirmed / ADMIN_FIELD_READINESS_CONFIRMED` 감사 사건과 현재 객실 버전만 바뀐다. 내부 감사 근거에는 원 정상화 사건 ID와 당시 객실 버전을 남긴다. 객실 이벤트 API에는 확인 시각·객실 버전만 노출한다.

이후 `fieldReadinessStatus=CONFIRMED`, `initialReadinessStatus=NOT_APPLICABLE`이 함께 반환될 수 있다. 새 현장 확인은 독립적인 청결 근거이며 `inspection_ready`, 승인 제출, 과거 수행·배정·통보·급여 행을 변경하지 않는다. 다음 실제 사용이나 새 실제 청소 작업이 생기면 이전 확인 근거는 더 이상 사용할 수 없다. 새 청소가 활성화된 동안에도 확인으로 작업을 건너뛸 수 없다.

## 경로 B: 실제 추가 청소

`POST /v1/reservations/cleaning-requests`에 아래 기존 계약을 사용한다.

```json
{
  "roomId": "30000000-0000-4000-8000-000000000814",
  "cleaningKind": "additional",
  "serviceDate": "2026-12-10",
  "availableFrom": "2026-12-10T12:00:00+09:00",
  "dueAt": "2026-12-10T12:30:00+09:00",
  "expectedRoomVersion": 9,
  "reasonCode": "ROOM_READINESS_CLEANING_REQUIRED"
}
```

30분은 입력 예시다. 실제 작업의 접근 가능 시간과 준비 마감을 사용한다. 과거 취소 target ID를 재활성화하거나 기존 field-completed attempt를 승인하지 않는다. 새 target을 생성해 담당 배정·통보·현장 수행·사진 제출·검수와 정산을 각각 보존한다. 청소 생성 후 `readiness-resolution`을 다시 조회하면 유효 target ID와 `PROCESS_ACTIVE_CLEANING`을 받는다.

## 오류와 화면 갱신

| 오류 코드 | 의미 및 후속 처리 |
| --- | --- |
| `ROOM_FIELD_READINESS_INVALID_INPUT` / HTTP 400 | 정확한 현재 버전과 `confirmed=true` 필요. 불필요한 요청 필드와 query 제거 |
| `ROOM_FIELD_READINESS_NOT_ELIGIBLE` / HTTP 409 | 정상화 근거 없음, 이미 확인됨, 새 사용/작업 또는 현재 청소 등으로 적용 대상이 아님. 해결 경로 재조회 |
| `ROOM_FIELD_READINESS_BLOCKED` / HTTP 409 | 적용 이력은 있지만 현재 점유·운영 등 현장 차단이 있음. 사유별 업무 처리 후 재조회 |
| `STALE_VERSION` / HTTP 409 | 다른 업무로 객실 버전 변경. 객실과 해결 경로를 새로 읽은 뒤 현장을 다시 판단 |
| `IDEMPOTENCY_KEY_REUSED` / HTTP 409 | 다른 내용에 같은 key 재사용. 전송 재시도는 동일 본문/key, 새 확인은 새 key 사용 |
| `PASSWORD_CHANGE_REQUIRED`, `ADMIN_REQUIRED`, `SESSION_REVOKED` | 기존 권한/로그인 흐름으로 처리 |
| `OPERATION_MAINTENANCE_REQUESTED` 등 admission 오류 | 기존 점검 중 쓰기 차단 안내 사용 |

성공/경합 후 객실 상세, 현재 예약, readiness-resolution을 새로 읽는다. 프런트가 `cleaningRequired` 또는 `initialReadinessStatus` 하나만으로 확인 버튼을 추론하지 않는다.

## 검증 범위

Node 및 Edge 공통 계약, 비관리자·비밀번호 변경 필요 차단, strict 입력, 예상 버전·명령 key·hash 일치, 응답 필드 제한, no-store, action/현재 상태 모순 차단을 합성 테스트로 검증한다. SQL source 테스트는 PG15/17 parser와 쓰기 대상, 정확한 이력 근거, 신규 사용 무효화, 동적 패치 anchor를 검사한다.

`supabase/tests/room_field_readiness.sql`에는 합성 현장 완료→정상화 취소→별도 현장 확인, 과거 원장 보존, 일반 초기 확인 거절, stale/CAS·재시도, 현장 차단 재검사, 추가 청소 노출, 다음 실제 사용 시 근거 무효화와 ACL 회귀를 준비했다. 이 파일은 현재 작업에서 실행하지 않았다.
