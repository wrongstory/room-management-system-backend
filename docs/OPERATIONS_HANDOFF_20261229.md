# 객실관리 개편 과제별 백엔드 회신 · 2026-12-29

관리자가 노쇼를 확정하고 메이드는 담당 취소만 요청한다. 기존 [프런트 #459](https://github.com/makee-ham/room-management-system/pull/459)의 메이드 직접 취소 버튼은 운영에 연결하지 않는다. **일반 청소의 즉시 적립과 퇴실 연장 시 미착수 담당 유지도 아직 운영 기능으로 표시하지 않는다.**

## 확인 기준과 사용법

- [운영 반영 기록](https://github.com/wrongstory/room-management-system-backend/pull/715#issuecomment-7883350391) 기준 v1.0.24와 [main 소스](https://github.com/wrongstory/room-management-system-backend/tree/374184ca27a18de17256ad0d13f822afade2f778), [운영 Edge 공개 명세](https://aodikrxcczbogjpsjwjt.supabase.co/functions/v1/api/openapi.json)의 183개 경로·199개 동작을 대조했다. 아래 ‘운영’은 이 버전의 계약을 뜻한다. 별도 표시가 없는 경로의 공통 접두사는 `/v1`이다. 예시는 응답 일부이며 꺾쇠 안의 식별자는 실제 응답값으로 교체한다.
- [#718 제출·정산 후보](https://github.com/wrongstory/room-management-system-backend/blob/4288fc39bdf10fc1174ac66d6e5aa3d8c53843b7/docs/CLEANING_SUBMISSION_716.md)와 [#719 조회 최적화 후보](https://github.com/wrongstory/room-management-system-backend/blob/25f291e47d447c35bd3953fee516744a078bdd0a/docs/ROOM_LIVE_READ_717.md)는 별도 개발분이다. #719는 표시용 필드나 권한을 추가하지 않는다.
- ‘후보’는 개발 중이며 ‘제안’은 미구현이다. 공개 명세의 고정 `info.version` 값만으로 활성화하지 않는다. 경로·입력 스키마와 **해당 건의 서버 응답**을 함께 확인한다. 통합 후보의 실제 DB·권한·경합 검사는 실행 전 승인이 필요하다. 이 회신에서는 운영 업무 호출, DB 실행, 앱·카카오톡 수신, 실물 도어락과 Drive 쓰기를 검증하지 않았다.

## 이번 개발 후보의 검증 범위

- 이 브랜치 단독으로는 기존 189건에 SQL 5건을 추가한다. 순서대로 관리자 노쇼 취소, 진행 중 담당 취소 요청, 급여·평가 접근 제한, 자동 퇴실 뒤 미착수 배정 승계, 0점 피드백이다. [#718](https://github.com/wrongstory/room-management-system-backend/pull/718)·[#719](https://github.com/wrongstory/room-management-system-backend/pull/719)와 합치면 최종 순서와 지문을 다시 산정한다.
- Fastify·Edge의 권한 및 합성 응답, OpenAPI 184경로·200동작, 생성 클라이언트와 Python 콘솔을 검사했다. 독립 검토에서 지적된 대실 다음 회차 보존, 미착수 노쇼 현장 확인, 연장 구간과 별도 청소의 충돌을 보완했다.
- 실제 SQL 적용, 트리거·권한·경합, 외부 알림·파일 처리와 운영 검증은 남아 있다. 검증 승인 전에는 개발 후보로만 사용한다.

## 1. 노쇼와 담당 변경

| 항목 | 운영 지원 여부와 버전 | 사용할 API와 응답 예시 | 변경이 필요한 부분 | 검증 결과와 프런트 연동 시점 |
|---|---|---|---|---|
| 메이드 요청 | 운영은 현재 통보된 본인 배정, 착수 제약과 사유 코드 필수 | `POST /assignments/{cleaningTargetId}/cancellation-requests` → `status=pending`. 목록은 `GET /assignment-change-requests` | [#720](https://github.com/wrongstory/room-management-system-backend/issues/720) 후보는 시작 후에도 요청하고 사유 입력 생략. 승인 전 담당·예약·업무·수당은 그대로 | 운영 명세에는 `reasonCode`가 필수다. 신규 계약 배포 전에는 임의 코드를 만들지 않는다 |
| 관리자 노쇼 취소 | 운영 미지원 | 후보 `GET /assignments?serviceDate=…` → 관리자 카드의 `noShowCancellation`. `POST /assignments/{cleaningTargetId}/cancel-no-show` | 예약을 유지하면서 실제 청소 대상으로 전환된 퇴실 청소 한 건만 종료. 향후 계획 단계의 청소는 제외. 메이드가 직접 호출하면 거부. 진행 중·미착수 외 완료·제출 건, 실제 점유 및 충돌 건은 제외 | 운영 명세에 경로와 카드 필드가 없다. 프런트 권한부터 수정한 뒤, DB·API와 역할별 검증 완료 시 관리자만 활성화 |
| 유지·해제·교체 | 운영 일부 | `POST /assignment-change-requests/{requestId}/decision`으로 요청 반려 시 유지. `POST /assignments/{cleaningTargetId}/unassign`은 미배정 복귀, `/change`는 담당 변경 | 진행 중 교대는 #657 미리보기·확정, 수행 불가는 `/unavailable-cancel` 검토. 사유 없이 모든 진행 중 업무 해제·일반 취소는 별도 개발 | [기존 해제와 수동 취소의 차이](MANUAL_CLEANING_CANCEL.md)를 유지. 요청 승인만으로 노쇼 처리하지 않는다 |
| 수동 청소 취소 | 운영 지원 범위 제한 | `POST /reservations/cleaning-requests/{targetId}/cancel` | 미착수 연박·추가 청소에 한정. 자동 퇴실 청소와 시작 후에는 사용 불가 | 예약 취소·강제 회수·객실 초기화로 대체하지 않는다 |

### #720 연동 예시와 재시도

관리자에게만 취소 버튼을 표시한다. 청소 시작 또는 담당 변경 직후 배정을 다시 읽는다. 카드의 `targetAssignmentVersion`을 사용하며, `noShowCancellation` 자체가 누락되거나 null이면 버튼을 숨긴다. 객체 내부의 두 값이 모두 null인 경우에만 수행 생성 전으로 해석한다. 메이드 화면에는 직접 취소 버튼을 넣지 않는다.

```json
{
  "expectedCurrentAssignmentId": "<assignmentId>",
  "expectedAssignmentVersion": 8,
  "expectedAttemptId": "<noShowCancellation.attemptId>",
  "expectedExecutionVersion": 4,
  "reasonCode": "GUEST_NO_SHOW",
  "confirmed": true
}
```

`GUEST_NO_SHOW`는 고정 업무 분류이므로 사용자에게 사유를 입력받지 않는다. 성공 예시는 다음과 같다.

```json
{"status":"cancelled","cleaningTargetId":"<target>","assignmentId":"<assignment>","attemptId":"<attempt>","reasonCode":"GUEST_NO_SHOW"}
```

응답이 유실되면 동일한 `Idempotency-Key`와 같은 본문으로 재확인한다. 403은 권한 없음, 404는 대상 없음으로 처리한다. 409는 자동 성공 처리하지 않고 최신 배정과 수행을 다시 확인한다. 새 확인으로 내용이 달라질 때만 새 키를 쓴다. 인수 검사에서는 동시 요청, 담당 변경·시작·제출 경합, 기존 메이드의 직접 호출 거부, 동일 객실 두 회차 중 한 건만 종료, 이후 PIN·업로드 권한 종료와 새 수당 0건을 확인한다.

## 2. 투숙 연장과 청소 일정

| 항목 | 운영 지원 여부와 버전 | 사용할 API와 응답 예시 | 변경이 필요한 부분 | 검증 결과와 프런트 연동 시점 |
|---|---|---|---|---|
| 자동 퇴실 뒤 연장 | 운영 일부 | `GET` 및 `PATCH /reservations/{reservationId}`. 기존 객실·유형·입실 시각·인원, 새 퇴실 시각, `expectedVersion`, `reasonCode` 사용. 고객명 유지 시 필드 생략 | 자동 퇴실, 입실 시각 유지, 미래로 연장 등의 조건을 만족하면 복귀. 기존 실제 입실 근거가 있을 때 점유 재개. 예약번호와 기존 이력 유지 | [변경 조건과 복귀 SQL](../supabase/migrations/20260916210000_reservation_during_stay_room_move.sql#L3502-L3638) 확인. 화면은 퇴실 시각만 편집해도 API에는 필수 값 전달 |
| 미착수 담당·메모 유지 | 운영 미충족 | `GET /assignments`의 `scheduleSnapshot`, `currentDeparture`, `instructionMemo` | [기존 경로](../supabase/migrations/20260916210000_reservation_during_stay_room_move.sql#L3666-L3776)는 기존 담당을 회수하고 미배정 전환 가능. 후보는 실제 입실·자동 퇴실 이력이 일치할 때만 새 청소일·가능 시각·다음 입실 마감을 계산한다. 같은 청소 대상의 새 배정에 담당·메모를 승계하고 기존 권한은 종료한다. 통보한 건만 변경 알림 처리 | 당일·다음 날·얼리/레이트와 후속 예약·투숙·청소 충돌, 재시도 시 전부 보존 또는 한 번만 성공하는지 검증 후 연결 |
| 수동 퇴실·미입실·취소 | 운영 제한 | 수동 퇴실 복귀는 DB의 `CHECKED_OUT_RESERVATION_IMMUTABLE`. 실제 근거는 `actualCheckInAt`과 객실의 `arrival.actualCheckInSource` 확인 | 수동 퇴실 오류를 관리자 확인으로 정정하는 기능 필요. 실제 재방문은 별도 예약. 자동 처리 시각을 현장 확인으로 보지 말고 미입실·노쇼·취소 상태를 실제 투숙으로 만들지 않는다 | `status=active`만으로 실제 투숙 표시 금지. 기존 예약 조회에 연장 가능성 미리보기 없음 |
| PIN 조회·착수 이후 | 운영 제한 | 착수 또는 이미 공개됐고 회수되지 않은 해당 접근 권한은 DB의 `RESERVATION_EXTENSION_ACCESS_CONFLICT` 가능 | 현재 PIN 조회용 권한과 [연장 SQL의 접근 기록](../supabase/migrations/20260916210000_reservation_during_stay_room_move.sql#L3520-L3549)은 별개다. 후보는 기존 공개 이력만으로 일괄 차단하지 않는다. 아직 만료·회수되지 않은 공개 권한, 진행 중인 번호 변경 등은 차단한다 | 착수·완료 이후 일반 저장으로 업무·사진·정산을 없애지 않는다. 영향 확인 기능과 오류 매핑 검증 후 연결 |
| 미퇴실 신고 | 운영 세 선택 지원 | `POST /attempts/{attemptId}/checkout-not-completed`, `GET /checkout-incidents/{incidentId}`, `POST /checkout-incidents/{incidentId}/decision` | `EXTEND_CHECKOUT`만 새 퇴실 일시, `CONFIRM_DEPARTED`·`FALSE_REPORT`는 `newCheckoutAt:null`. 버전·영향 지문·사유 코드와 `reassignment` 필요. 오신고는 일정 유지 | [결정 SQL](../supabase/migrations/20260916210000_reservation_during_stay_room_move.sql#L4992-L5140) 확인. 기존 담당을 기본 선택하고 가용성 재검사. 일반 연장의 선행 단계로 강제하지 않는다 |

### 예약 변경 충돌 응답

예약 중복과 오래된 버전은 각각 409 `RESERVATION_OVERLAP`, `RESERVATION_VERSION_CONFLICT`로 재조회한다. [기존 운영 소스](https://github.com/wrongstory/room-management-system-backend/blob/374184ca27a18de17256ad0d13f822afade2f778/supabase/functions/_shared/reservation-api.ts#L1065-L1130)에서는 일부 사유가 `SCHEDULE_LOCKED`, `CONFLICT` 또는 일반 오류로 반환될 수 있다. 문구만으로 특정 사유를 추측하지 않는다.

이번 [개발 후보](../src/modules/reservations/reservation-schedule-conflicts.ts)는 예약 변경 시 아래 여섯 코드를 Fastify와 Edge에서 409로 구분한다. 자동 퇴실 후 연장 시 미착수 담당을 유지할 수 없으면 작업을 중단한다. 신규 API가 배포되면 `error.code`로 안내를 선택한다. 예시는 `{"error":{"code":"OCCUPIED_RESERVATION_SCHEDULE_LOCKED","message":"이미 입실한 예약의 입실 시각은 변경할 수 없습니다. 기존 입실 시각을 유지해 주세요."}}`이다.

| 409 코드 | 사용자에게 안내할 조치 |
|---|---|
| `CHECKED_OUT_RESERVATION_IMMUTABLE` | 자동 퇴실 여부, 기존 입실 시각 유지, 새 퇴실 시각이 현재보다 늦은지 확인 |
| `RESERVATION_EXTENSION_ACCESS_CONFLICT` | 청소 진행과 출입 권한 확인. 취소·권한 해제를 자동 호출하지 않음 |
| `RESERVATION_EXTENSION_REPLAN_REQUIRED` | 같은 객실의 다른 청소 일정과 새 근무일의 담당자 가용 여부·순번·진행 중인 담당 변경 요청 확인 |
| `CHECKOUT_INCIDENT_OPEN` | 해당 객실의 미퇴실 신고를 확인하고 기존 결정 절차를 진행 |
| `OCCUPIED_RESERVATION_SCHEDULE_LOCKED` | 이미 입실한 예약의 기존 입실 시각 유지 |
| `MANUAL_CHECKOUT_REQUIRED` | 미래 퇴실 시각으로 수정하거나 실제로 퇴실한 경우 수동 퇴실 절차 사용 |

**후속 조회 응답 제안**은 `{"extension":{"allowed":false,"confirmationRequired":true,"reasonCodes":["MANUAL_CHECKOUT_REVIEW_REQUIRED"]}}`이다. 이 미리보기와 수동 퇴실 복귀는 이번 후보에 포함되지 않는다.

## 3. 배정과 출입

| 항목 | 운영 지원 여부와 버전 | 사용할 API와 응답 예시 | 변경이 필요한 부분 | 검증 결과와 프런트 연동 시점 |
|---|---|---|---|---|
| 미통보 초안 | 운영 저장·통보 분리 | 관리자 `POST /assignments/drafts`에 대상·담당·순번·`expectedAssignmentVersion`·`instructionMemo`. 관리자 `GET /assignments` 재조회 | 자동 저장 호출은 프런트에서 구현. 메모 생략은 유지, null 또는 공백은 지우기. 저장만으로 메이드 업무·알림·PIN 생성 금지 | [배정 메모 계약](ASSIGNMENT_INSTRUCTION_MEMO_534.md) 확인. 교대 관리자 재조회·동시 변경 시 409 후 재확인 시험 필요 |
| 통보·변경 | 운영 선택 일괄 통보 | `GET /assignments/commit-impact` → `committableDrafts`, `blockedDrafts`, `impactFingerprint`. `POST /assignments/commit`에 선택 항목과 최신 지문 전송 | 한 요청 내 선택 묶음은 한 트랜잭션. 충돌 시 재조회 후 잔여 초안만 재선택. 통보된 메모 수정은 버전 있는 변경 절차 사용 | 앱 알림과 Web Push 계약 있음. 발송 실패를 미통보로 간주해 중복 확정 금지. 카카오톡 통보 계약은 확인되지 않음 |
| 연박·추가 및 여러 회차 | 운영 일부 | `GET /reservations`, `POST /reservations/cleaning-requests`. 투숙 중 `stayover`는 유효한 예약 ID 필수, 공실 `additional`은 별도 | 하나일 때 자동 연결·여러 후보 선택 구현 필요. [대실 회차](DAY_USE_RESERVATIONS_20261210.md)는 같은 날 같은 방에도 여러 건 가능 | 날짜·호실만으로 합치거나 삭제하지 않는다. `cleaningTargetId`별 처리. 하루 한 번 원칙과 대실 예외 확정 필요 |
| 전날 PIN·미퇴실 | 운영 통보 직후 본인 조회 지원 | `POST /rooms/{roomId}/pin/reveal`에 현재 배정 ID 사용. 응답 `clearAfterSeconds`, `expiresAt` 중 이른 시각까지 일시 표시 | 목록 일괄 평문 전송은 없음. 재배정·종료 시 즉시 제거. 신고 뒤 기존 접근 권한 일부는 회수되므로 현재 담당자의 일시 조회와 미해결 중 작업 차단을 함께 검증 | [통보 권한](../supabase/migrations/20260918000000_assignment_pin_entitlement.sql#L125-L139)·[조회](../supabase/migrations/20260923160000_maid_pin_immediate_reveal.sql) 확인. 화면 이탈·백그라운드에서도 숨김 |
| 복수 객실 시작 | 운영 #706 | `POST /attempts/{attemptId}/start`에 배정 ID·수정 차수·수행 버전 전달 | 다른 방 진행 여부와 별개로 [활성화 조건](../supabase/migrations/20261001001449_cleaning_overdue_preserve_work.sql#L45-L99)은 남는다. 퇴실 확정과 접근 시각 제한 등 점검 필요 | [실행 SQL](../supabase/migrations/20261210021445_maid_parallel_room_execution.sql#L44-L70) 우선. 전날 PIN 권한을 시작 허가로 사용하지 않는다 |

## 4. 제출·이력·사진

| 항목 | 운영 지원 여부와 버전 | 사용할 API와 응답 예시 | 변경이 필요한 부분 | 검증 결과와 프런트 연동 시점 |
|---|---|---|---|---|
| 일반 청소 완료 | 운영은 검수 기반. #718 후보만 최종 제출로 기본급 1회 | `POST /attempts/{attemptId}/submissions`. 후보 응답 `status=approved`, `inspectionReasonCode=FINAL_SUBMISSION`, `completion` | 전환 이후 새 일반 청소만 적용. 폭탄방 결정 대기와 기본급 분리. 이미 제출된 검수 대기·재청소는 종전 절차 유지. 재청소 최종 승인 시 해당 원청소비 적립 여부 확인 | [#718 전환 규칙](https://github.com/wrongstory/room-management-system-backend/blob/4288fc39bdf10fc1174ac66d6e5aa3d8c53843b7/docs/CLEANING_SUBMISSION_716.md#L10-L25). 운영 전에는 관리자 승인 생략 금지 |
| 본인 당일 수정 | #718 후보 | `POST /cleaning-history/{submissionId}/revisions`에 `expectedRevision`과 전체 `changes`. 응답의 `completion.canEdit`, `editableUntil` 확인 | 최초 제출 다음 한국 자정까지. 재배정·후속 투숙 등 거부 사유를 조회에 추가하는 작업 필요. 서버의 보존 기한·급여를 수정 때 연장하거나 재생성하지 않는다 | `completion`이 없거나 null이면 버튼 숨김. 409 `CLEANING_REVISION_CLOSED`면 수정 종료. 기한 지난 추가 신고는 새 화면에서 제외. 기존 별도 신고 API의 권한 변경은 별도 검토 |
| 특이사항 4종·공용 메모 | 운영과 #718 모두 변경 필요 | 현재 `candleCount`, `roomIssues`. 신규 제안은 아래 예시 참조 | 최초 제출·본인 수정·관리자 상세 공통 형식 필요. 동일 신고를 여러 번 만들지 않고 처리 상태와 제출 원문을 분리 | 메모만 저장, 복수 선택, 개별 해제, 해결 후 다른 항목 수정, 자정 경합을 검증한 뒤 연결 |
| 장기 검색 | 운영 7일 창, #718 최대 31일 창 | `GET /cleaning-history?date=2026-12-20`은 한국시간 완료일 12/14~20. `GET /cleaning-history/{submissionId}` 상세 | 운영은 7일씩 끝 날짜를 과거로 이동. #718은 `fromDate`~`toDate` 양 끝 포함 31일 단위 및 `roomNumber`, `cleaningKind`, 관리자 `maidProfileId`. 조건마다 커서 초기화 | 방·유형은 당시 스냅숏. 현행 `performerDisplayName`은 현재 표시명. 퇴사자·변경 전 성명과 1년 전 전체 이력 보존은 별도 검증 필요 |
| 사진 만료 | 운영 정책과 시안이 다름 | `photoCount`, `mediaAvailability`, `expiresAt`, `purgedAt`. 인증된 `GET /photos/{photoId}/content`, `/thumbnail` | [보존 정책](PHOTO_STORAGE.md)은 일반 사진 검수 결정 후 168시간, 별도 사건 종결 후 180일, 실제 고아 파일 업로드 후 30일. 최초 제출·선접수 기준과 이전 수정본·파생본 통일 필요 | [삭제 작업자 진입점](../supabase/functions/photo-purge/index.ts)은 소스상 보류. 현장 삭제·복구 가능 여부 미확인. 원문·정산 메타데이터를 삭제하지 않는다 |
| 실패한 사진만 재시도 | 운영 개별 처리 지원 | `GET /photo-uploads/{operationId}` 상태 확인. `/attempts/{attemptId}/photo-slots/{slotId}/photos/{photoItemId}`의 `/upload` 재시도 또는 해당 항목 DELETE | 컬렉션·항목 버전, 현재 담당 재검사. 다른 항목과 봉인한 제출은 유지. 교체된 담당에게 이전 업로드 권한을 넘기지 않는다 | [사진 재시도 계약](PHOTO_UPLOAD_RETRY_464.md) 확인. 응답 유실·확정 전후·담당 교체를 구분해 검증 |

**입력·상세 공통 예시 제안**. 다음 필드는 아직 전송하지 않는다.

```json
{"observations":{"candleOrVentilation":true,"lostProperty":false,"facility":true,"other":false,"memo":"환기 후 창문과 손잡이 확인"}}
```

네 값이 모두 거짓이어도 메모만 남길 수 있게 한다. 이 표식을 기존 촛불 수량 변경이나 시설 차단 명령으로 바꾸지 않는다. 이력에는 최초 제출자와 실제 완료자, 수정 내역을 유지하고 PIN은 복제하지 않는다.

새 만료 정책의 인수 기준은 12월 20일 14시 제출·16시 수정 후 27일 13시 59분까지 조회, 14시부터 사진만 만료다. 미첨부, 기한 경과, 삭제 완료, 다운로드 실패를 구분한다. 운영에서는 `not_submitted`·`available`·`purged`·`unavailable`과 수량·기한을 함께 보고, 실패만으로 삭제를 확정하지 않는다. 다른 사건에 연결된 증빙과 먼저 접수한 사진의 기산점은 실제 삭제 정책을 변경하기 전에 확정한다.

## 5. 주급·피드백

한국 시간 월요일~일요일, 같은 `maidProfileId`·`weekStart`를 사용한다. 원 단위 정수로 표시한다. 확정 전 예상액은 지급액에 합산하지 않는다.

| 항목 | 운영 지원 여부와 버전 | 사용할 API와 응답 예시 | 변경이 필요한 부분 | 검증 결과와 프런트 연동 시점 |
|---|---|---|---|---|
| 합계 및 상세 | 운영 지원 | `GET /payroll`의 `payableAmount`, 잠긴 금액 `lockedAmount`, `status`. `GET /payroll/work-details?kind=earnings&…`의 `earnedOn`, `roomNumber`, `cleaningKind`, `baseAmount`, `bombRoomBonus`, `totalAmount` | 원 적립액과 최신 수령인·정정 후 표시액 분리. 완료 건수와 근무일 수는 동일 귀속자의 완료 식별자와 실제 완료일을 각각 중복 제거해 검증 | [주급 상세](PAYROLL_WORK_DETAILS.md) 확인. `workflow` 예상·대기액이나 조정 원장을 합계에 더하지 않는다 |
| 폭탄방 | 운영 검수 결정, #718은 제출 완료와 분리 | 운영 `POST /inspections/{submissionId}/bomb-room-decision`. 후보 `POST /cleaning-history/{submissionId}/pay-adjustments`와 `pay.bonusStatus` | 후보 `kind=bomb_bonus`는 대기 중 한 번만 가능. 0원은 `declined`, 양수는 `confirmed`. `kind=total`은 총액 정정이므로 이미 확정한 추가금만 바꾸는 별도 계약 필요 | [후보 금액 계약](https://github.com/wrongstory/room-management-system-backend/blob/4288fc39bdf10fc1174ac66d6e5aa3d8c53843b7/docs/CLEANING_SUBMISSION_716.md#L61-L102) 확인. 중복 정정·추가금 확정 뒤 변경은 통합 검증 필요 |
| 추가·차감·사유 | 운영 일부 | `POST /payroll/manual-additions`는 양수. `POST /payroll/adjustments/corrections`는 선행 수익·정정에 대한 부호 있는 금액. `GET /payroll/entries?kind=adjustments&…` | 독립 음수 입력은 미지원. 운영 응답은 추가 사유를 포함한다. #721 후보에서 관리자만 사유를 받고 메이드는 금액과 주를 확인한다. | 합계가 0이어도 항목은 보존한다. 후보 SQL은 직접 조회의 사유 열도 제한한다. 실제 권한 검증 전 내부 메모 입력 금지 |
| 확정 후 반영 | 운영 일부 | `weekStart`는 대상 주, `availableWeekStart`는 정산 가능 주, 수동 추가의 `paidWeekStart`는 지급 주. 늦은 양수 수익은 `POST /payroll/late-earnings/{earningId}/carry` | 지급 완료·상계 완료 주의 늦은 수익은 명시적 이월. 자동 처리 필요. `POST /payroll/carry-forward`는 0원 이하 상계용으로 용도가 다르다 | 원 주의 지급액 보존. `PAYING`·`CHECK` 중이면 먼저 결과 확인. 원 수익과 이월 정정을 중복 합산하지 않는다 |
| 완료자 정정 | 운영 #657 | `POST /cleaning/performer-corrections/preview` → 5분 토큰으로 `POST /cleaning/performer-corrections`, 이력은 같은 경로 GET | 최초 작성자와 사진 유지. 이미 지급한 금액은 양쪽 모두 정산 가능한 주에 차감·가산. 보조 인력 추가 급여와 분리 | [차액 기록](../supabase/migrations/20261206082829_cleaning_performer_corrections.sql#L26-L96) 확인. 응답 유실은 동일 토큰·키로 재확인, `PERFORMER_CORRECTION_STALE`이면 새 미리보기 |
| 송금 표시 | 운영 #331 | `GET`·`PUT /payroll/remittance-marker`, `/history`, `/reconfirm`. `marked`, `lastChangedBy`, `lastChangedAt`, `confirmedBasis`, `needsReconfirmation` | 기초 금액이 변하면 표시를 유지하고 재확인 안내. 실제 지급 상태·송금 실행과 분리 | [표시 이력](PAYROLL_REMITTANCE_MARKER.md) 재사용. 별도 메뉴 불필요 |
| 근무 피드백 | 운영 일부 | `POST /complaints/manual-penalties`는 관리자 1~10점과 사유 필수. `POST /complaints/{complaintId}/corrections`는 기존 결정 정정 | #721 후보에서 메이드에게 점수를 반환하지 않는다. 본인 확인·이의에 필요한 피드백 내용은 유지한다. 최초 0점도 허용하고 알림에는 점수를 싣지 않는다. 기존 정정은 0점으로 바꿀 수 있다. 이력 보존 삭제는 후속이다. | 점수 열 직접 읽기를 제한하고 관리자 API로만 조회한다. DB 권한과 알림은 별도 검증한다. |

### 정산 인수 예시

아래 값은 합성 입력의 산술 기대값이다. [두 역할의 조회와 중복 재전송 검사](../supabase/tests/payroll_adjustments.sql)는 수익에 연결한 차액으로 추가금의 변동을 모사한다. 실제 폭탄방 결정·수정, 이월 지급과 제출 후 수익 생성은 별도 검증이 필요하다. 이 SQL 검사는 아직 실행하지 않았다.

| 순서 | 계산 | 양쪽 지급액 |
|---|---|---:|
| 1 | 기본 3건 70,000원, 폭탄방 결정 대기 | 70,000원 |
| 2 | 추가금 12,000원 확정 | 82,000원 |
| 3 | 추가금 9,000원으로 변경, 차액 −3,000원 한 번만 반영 | 79,000원 |
| 4 | 별도 +700원, −2,000원. 별도 정정 합계 −1,300원 | 77,700원 |
| 5 | 같은 요청 재전송·메모 수정·주차 이동 후 재조회 | 77,700원 |

- 3단계에서 454호는 기본 20,000원과 추가금 9,000원을 합해 29,000원이다. 내부 차액 −3,000원은 정정 목록에서 다시 차감하지 않는다.
- **별도 시나리오**로 2단계의 454호 담당을 변경하면 −32,000원과 +32,000원이 한 쌍만 생겨야 한다. 3단계 이후 교체 시에는 변경 후 귀속액을 확인한다. 확정 뒤 늦은 16,000원은 원 업무일과 확정액을 유지하고 다음 정산 주에 한 번만 표시해야 한다.
- 두 계정으로 같은 주차를 읽어 `payableAmount`와 확정 후 `lockedAmount`를 각각 비교한다. 이월·정정·담당 변경 뒤 목록을 첫 페이지부터 다시 읽는다. UI가 원장 항목을 재합산해 서버 합계를 대체하지 않는다.

## 6. 객실 상태·비밀번호·기타 화면

| 항목 | 운영 지원 여부와 버전 | 사용할 API와 응답 예시 | 변경이 필요한 부분 | 검증 결과와 프런트 연동 시점 |
|---|---|---|---|---|
| 오늘 입실·조치 | 운영 일부 | `GET /rooms` → `arrival.status`, `arrival.checkInReady`, `arrival.reasonCodes`, `allocationReady`, `detailConditionCodes`. `EXTRA_GUESTS`, `EARLY_CHECK_IN`, `LATE_CHECK_OUT`, `ROOM_ISSUE_PRESENT` | `SCHEDULED`·`CHECKIN_PENDING`과 입실일을 함께 확인. 미해결 표시와 실제 차단 `ROOM_ISSUE_BLOCKED` 분리. 실제 촛불 재고는 현재 차단 조건. 새 촛불/환기 표식은 별도 안내용 | [입실 판정](../supabase/migrations/20261220024515_room_board_projection_reuse.sql#L221-L253) 확인. `arrival`은 LIVE 전용. 복수 대실 전체 회차는 예약 목록 병행 |
| 이슈 해소·입실 가능 변경 | 운영 일부 | 관리자 `GET /rooms/{roomId}/issues`, `POST /rooms/{roomId}/issues/{issueId}/resolve`. `POST /rooms/{roomId}/ready-correction/preview` 및 `/ready-correction` | [#532](ROOM_READY_CORRECTION_532.md)는 영향에 따라 촛불·운영 차단·이슈까지 해제할 수 있다. 청소만 정리하는 서버 제한이 필요 | `canApply` 확인만으로 새 정책 충족 불가. 다른 차단·미래 배정에 영향이 있으면 기존 확정 경로를 자동 호출하지 않는다 |
| PIN 입력·복구 | 운영 일부 | 관리자 `POST /rooms/{roomId}/pin-changes/prepare`, 현장 성공 후 `/{leaseId}/confirm`, 기존 실물 번호 복원 확인 후 `/{leaseId}/rollback` | [현재 입력](ROOM_PIN_TRANSFER.md)은 UTF-8 128바이트 이하 문자열. 메이드 조건부 변경 경로도 있다. 관리자 전용과 숫자 4~10자리 검증을 입력·가져오기·DB에 함께 적용하고 기존 자료를 잘라 저장하지 않는다 | 준비 중 기존 저장 버전 유지, 불일치 상태는 별도 확인. 앞자리 0 두 개를 포함한 합성 10자리 왕복과 3·11자리·혼합 문자 거부, 기종별 길이는 미검증 |
| 파일·시트 | 운영 전용 XLSX와 변경분 동기화 계약 | 관리자 `GET /rooms/pins/export`. `GET /room-pin-sheet-sync/status`, `POST /room-pin-sheet-sync/full-resync`는 기본 미반영분, `mode=full`은 명시적 전체 복구 | [서버 저장 형식](../src/modules/rooms/room-pin-crypto.ts#L139-L147)은 호실 접두사와 번호 조합이다. 입력 번호 길이와 전체 자격 문자열 구분. 일반 현황에 PIN 금지. 전용 CSV 경로 없음 | 엑셀 문자열 셀 계약 확인. 실제 Drive 텍스트 왕복·미반영분 외 불변 여부·물리 번호는 별도 검증. PIN을 로그·일반 파일·이력에 남기지 않는다 |
| 가능일·퇴사자 | 운영 일부 | `POST /availability/change-requests`는 `reasonCode` 필수. `GET /availability/candidates`는 활성 메이드만 반환 | 후보에서 메이드가 사유를 생략하면 기존 분류 WORK_SCHEDULE로 접수. 빈 값이나 잘못된 값은 거부하고 관리자 결정 사유는 유지한다. 퇴사자는 신규 배정과 명단에서 제외하고 이력은 보존 | 현재 후보 조회 재사용. 이름 변경·퇴사 후 기록과 정산은 별도 검증 |
| 객실 유형·동선 | 운영 관리자 전용 | `PATCH /rooms/{roomId}/master-data`에 `roomTypeId`, `elevatorZone`, `dataStatus`, `expectedVersion`, `reasonCode` | [요금 정책](ROOM_TYPE_CLEANING_FEE_577.md)에 따라 기존 대상·통보의 `feeSnapshot`을 현재 단가로 다시 계산하지 않는다 | 신규 대상과 이전 예약·이력·정산을 나누어 비교 |
| 알림 | 운영 읽음·처리 분리 | `GET /notifications`의 `readAt`, `requiresAction`, `resolvedAt`, `groupId` 및 `POST /notifications/{notificationId}/read` | 열람만으로 신고·추가금 결정을 완료하지 않는다. 동일 사건을 여러 채널에서 열어도 원 업무 식별자로 재조회 | 앱 알림 계약 재사용. 채널별 실수신과 중복 처리는 별도 검증 |

## 배포 전 확인 순서

1. 프런트는 기존 메이드 직접 취소를 제거하고 미지원 서버에서는 신규 버튼을 숨긴다. 백엔드도 권한을 독립적으로 차단한다.
2. #718·#719·#720의 포함 범위와 SQL 순서를 최종 입력에서 확정한다. 기존 SQL과 테스트를 유지하고 목록·권한·동시 요청 검사를 함께 검토한다.
3. 별도 승인 후 격리 DB에서 권한·정산·회차별 취소·재시도를 확인한다. 운영 DB 적용과 배포는 별도 승인 대상이다. 실제 적용 후 운영 명세와 역할별 업무 확인을 마친 항목만 활성화한다.
