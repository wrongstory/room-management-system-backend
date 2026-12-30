# #716 청소 제출·청소비 정정 인계

**개발 후보, 운영 미적용.** 운영 버전은 배포 뒤 확정한다. 변경 전 운영 계약은 검수 승인으로
기본급을 적립한다. 배포 전까지 프런트의 현재 검수 화면을 유지한다. 개발 OpenAPI의
`reviseCompletedCleaning`, `adjustCleaningSubmissionPay`와 운영 OpenAPI의 두 경로를
대조한 뒤 아래 필드로 **건별** 동작을 선택한다. OpenAPI 문서의 고정 버전 값만으로 전환하지 않는다.

## 어느 화면에서 처리하는가

| 대상 | 메이드 | 관리자 | 금액 처리 |
|---|---|---|---|
| 전환 후 새 일반 청소 | 기존 사진 업로드 후 최종 제출, 완료 표시 | 청소 이력에서 확인 | 실제 현장 완료일 기준 기본급 1회 |
| 새 일반 청소의 폭탄방 | 기본 청소 완료와 추가금 대기를 구분 | 이력에서 원 단위 추가금 또는 미지급 결정 | 기본급은 유지하고 확정한 추가금만 더한다 |
| 기존 제출·검수 대기·재청소 | 기존 제출 절차 | 기존 승인·반려 절차 | 기존 보상·무급 규칙 유지 |
| 급여가 생긴 일반 청소 | 본인 급여 확인 | 상세에서 변경 후 총액과 사유 입력 | 금액 차이만 정정 원장에 기록 |

- `POST /v1/attempts/{attemptId}/submissions` 본문은 유지한다. 새 완료는
  `status=approved`, `inspectionReasonCode=FINAL_SUBMISSION` 및 `completion` 객체로 구분한다.
  화면 문구는 ‘제출 완료’로 표시한다. 관리자 승인을 대신 호출하지 않는다.
  `completion`이 없거나 null이면 당일 수정 버튼을 표시하지 않는다.
- 새 일반 청소는 관리자의 검수 대기와 요청 알림을 만들지 않는다. 별도 입실 제한, 수리,
  미퇴실이나 후속 사용 등의 조건은 계속 검사한다. 누락된 제출을 과거 날짜로 소급 승인하지 않는다.
- 2026-12-20 17시 15~17분(KST) 읽기 전용 집계에서 기존 검수 대기는 전체 0건,
  폭탄방 0건, 재청소 0건이었다. 전환 직전 다시 확인하며 그 사이 발생한 기존 건은 종전 절차로 마친다.

## 청소 이력과 당일 수정

`GET /v1/cleaning-history?fromDate=2026-12-01&toDate=2026-12-20&roomNumber=142&cleaningKind=additional`

- 실제 현장 완료일의 한국 날짜로 양 끝 포함 31일까지 조회한다. 기존 `date` 단독은 해당일로
  끝나는 7일이다. `roomTypeCode`, `maidProfileId`, `query`도 함께 쓸 수 있다.
  조회 조건을 바꾸면 커서를 버린다. 메이드는 본인 수행 이력만 조회한다.
- 사진 보관 기록이 있는 경우 목록의 `mediaAvailability`는 저장 상태다.
  삭제 처리 전에는 `available`이어도 `expiresAt`이 지났을 수 있다. 이 값만으로
  열람을 허용하지 않는다. 상세에서는 만료 시각부터 `expired`로 표시하며 원본·미리보기
  조회 시 서버가 권한과 만료를 다시 확인한다. 만료 시각이 `null`이면 임의로 기한을 계산하지 않는다.
- `GET /v1/cleaning-history/{submissionId}`의 `submission`이 최신 수정본이다.
  기존 수행·검수 API는 원 제출 증빙을 유지한다. 수정 후에는 청소 이력 상세와 목록을 새로 읽는다.
  `version`과 `currentRevision`은 원 제출 흐름에 사용하며 당일 수정 차수는 `completion.revision`이다.
- 메이드는 본인이 제출하고 `completion.canEdit=true`인 건만 수정한다. 최초 제출일 다음
  한국 자정(`editableUntil`)에 종료한다. 재저장으로 연장되지 않는다. 담당 변경, 후속 투숙,
  비활성·제한 계정, 타인 수정은 허용하지 않는다.
- 기존 사진 업로드 경로를 사용한 뒤 저장할 **전체** 내용을 보낸다. 일반 청소 사진 1~20장,
  특이사항 사진 합계 0~10장, 폭탄방 신고 시 증빙 1~10장이다. 사진은 중복 사용할 수 없다.
  구형 양식의 필수 사진 수와 증빙 칸도 충족해야 한다. 제출본의 촛불 수량·특이사항 수정은
  실물 재고 변경이나 이미 접수된 사고 해제와 별개다. 원본 사진 보존 기한과 PIN 권한은 연장하지 않는다.

`POST /v1/cleaning-history/{submissionId}/revisions`

```json
{
  "expectedRevision": 1,
  "changes": {
    "photoIds": ["10000000-0000-4000-8000-000000000001"],
    "candleCount": 0,
    "roomIssues": [{"memo": "손잡이 확인 필요", "evidencePhotoIds": []}],
    "bombReport": null
  }
}
```

폭탄방 증빙을 추가할 때 `bombReport`에 `memo`와 `evidencePhotoIds`를 넣는다.
이미 결정한 추가금은 신고 내용이 바뀌어도 유지한다.

## 관리자 청소비 수정

상세 응답 예시(일부)

```json
{
  "submission": {
    "status": "approved",
    "completion": {"revision": 2, "canEdit": false, "editableUntil": "2026-12-21T00:00:00+09:00", "bombReported": false},
    "pay": {"currentAmount": 12000, "payRevision": 0, "bonusStatus": "none", "bonusAmount": null},
    "payHistory": []
  }
}
```

관리자는 상세의 `pay.currentAmount`가 금액일 때만 정정할 수 있다. `earningTotalAmount`는
원 적립액이다. 현재 금액에 변경 후 총액과 차액을 나란히 보여 주고 사유를 입력받는다.
`expectedRevision`은 `completion.revision`, 기존 승인 건은 `currentRevision`을 사용한다.

`POST /v1/cleaning-history/{submissionId}/pay-adjustments`

```json
{
  "expectedRevision": 2,
  "expectedPayRevision": 0,
  "expectedAmount": 12000,
  "kind": "total",
  "amount": 15000,
  "reason": "제출 사진 확인 후 추가 작업 반영"
}
```

- 위 요청은 3,000원만 추가한다. 10,000원으로 변경하면 기존 12,000원에서 2,000원을 뺀다.
  이미 지급한 금액과 원본 단가는 보존한다. 담당 정정이 있으면 최신 수령인에게 차액을 반영한다.
- `kind=bomb_bonus`는 `pay.bonusStatus=pending`일 때 한 번 결정한다. 이때만
  `amount`는 **추가액**이다. 0은 미지급(`declined`), 양수는 지급 결정(`confirmed`)이다.
  총액 수정은 대기 중인 폭탄방 결정을 끝내지 않는다. 금액은 0~2,147,483,647원 정수이고 사유는 1~200자다.
- 성공 시 `previousAmount`, `currentAmount`, `delta`, `payRevision`, `availableWeekStart`를 확인하고
  명세를 새로 읽는다. 미지급 결정처럼 금액 이동이 없으면 정정 ID와 주차가 null이다.
  관리자만 변경 사유·처리자·처리 시각이 포함된 최근 50건의 `payHistory`를 본다.
  담당 정정 뒤 원 수행자의 기록에는 다른 사람의 정정 급여를 표시하지 않는다.

## 재시도·검증·전환

두 POST 모두 로그인 세션과 `Idempotency-Key`가 필요하다. 응답 유실 시 같은 키와 본문을
그대로 재전송한다. 저장 후 내용을 바꾸거나 충돌을 재확인하면 새 키를 쓴다.

| 응답 | 조치 |
|---|---|
| 400 잘못된 입력 | 사진 중복·수량, 사유, 정수 금액과 필수 필드를 확인한다 |
| 403 권한 없음 | 본인 수행 여부와 계정 상태를 확인한다 |
| 404 `CLEANING_PAY_SOURCE_NOT_FOUND` | 적립된 원청소인지 확인한다 |
| 409 `CLEANING_REVISION_CLOSED` | 수정창을 닫고 최신 상세를 표시한다 |
| 409 `SUBMISSION_VERSION_CONFLICT`, `CLEANING_PAY_STALE` | 변경된 제출본과 금액을 다시 확인받는다 |
| 409 `CLEANING_BONUS_UNAVAILABLE`, `CLEANING_PAY_UNCHANGED` | 이미 처리한 상태 또는 동일 금액을 확인한다 |
| 409 `PAYROLL_SOURCE_PAYMENT_UNCERTAIN` | 진행 중인 지급 결과 확인 후 다시 시도한다 |

190번 후보 SQL은 기존 자료를 일괄 변경하지 않는다. 실제 DB 검증 전에는 금액·권한·경합 동작은
미확정이다. 승인된 최종 격리 검증에서 신규/구버전, 자정, 이중 제출·정정, 지급 후 담당 변경,
기존 입실 제한, 알림 및 사진 접근을 확인한다. 운영 전환도 별도 승인 후 DB, API 순으로 진행한다.
문제가 생기면 신규 쓰기를 중단하고 이전 API로 되돌린다. 이미 적립된 원장과 수정 이력은
삭제하지 않고, 제출·원장·지급 차이를 대조한 뒤 필요한 후속 정정만 진행한다.
