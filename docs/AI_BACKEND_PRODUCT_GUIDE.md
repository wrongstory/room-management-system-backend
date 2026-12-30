## [2026-12-29 전달 기준 · #720 / #721 개발 후보]

- #720의 메이드 직접 노쇼 취소 제안은 철회됐다. 관리자만 현재 통보된 실제 퇴실 청소 한 건의 미사용을 확인해 취소한다. 메이드는 본인에게 통보된 업무에 한해 착수 전·진행 중에도 담당 취소를 **요청**할 수 있다. 요청에는 사유 입력이 필요 없다. 현장 완료 이후는 제외한다. 기존 #27의 수행 회차 생성 이후 요청 금지보다 이 결정이 우선한다.
- 요청만으로 담당·업무·예약·출입·수당을 바꾸지 않는다. 담당 유지와 담당 해제·교체, 청소 자체 취소는 서로 다른 명령이다. 노쇼 종료는 예약 취소나 입실 준비 확정이 아니다. 담당·수행 버전, 실제 점유와 별도 차단 조건을 재검증하고 이력과 정산을 보존한다.
- 관리자용 급여 추가 사유와 평가 점수는 메이드에게 내리지 않는다. 최초 피드백도 정수 0~10점을 받는다. 0점은 벌점 없는 피드백이다. 본인 피드백 내용과 이의 절차, 금액·반영 주는 유지한다. 벌점은 급여를 차감하지 않는다.
- 운영과 개발 후보, 후속 정책, 기존 문서와의 차이는 [12월 29일 인계](OPERATIONS_HANDOFF_20261229.md)에서 구분한다. 통보 전 PIN 공개, 예약 연장 시 자동 복원, 사진 보관 변경, 외부 연동을 승인하거나 배포한 기록이 아니다.

## [확정 — 2026-12-20] 새 일반 청소 최종 제출과 관리자 급여 정정 (#716)

새 일반 청소는 메이드가 증빙을 갖추고 처음 최종 제출할 때 완료한다. 실근무 완료일 기준
기본 청소비를 한 번 적립한다. 폭탄방은 추가금만 관리자가 직접 결정하며 0원은 미지급이다.
관리자가 제출본을 확인하고 사유를 기재하면 해당 청소비 총액을 변경할 수 있다.
기존 지급 기록은 보존하고 차액만 주급 정정으로 반영한다.

최초 제출일의 한국 자정 전까지 본인이 제출 내용을 수정할 수 있다. 담당 변경과 후속 투숙은
수정 권한을 종료한다. 수정 이력은 별도로 보존하며 기본급과 이미 확정한 추가금은 유지한다.
이 결정은 아래 7~9절의 일반 검수·자동 추가금 규칙에 우선한다. 기존 제출·검수 대기·재청소는
종전 절차를 유지한다. [적용 범위와 확인 기준](CLEANING_SUBMISSION_716.md)은 개발 후보 기준이다.

## [확정 — 2026-12-10] 실제 투숙 근거·현장 준비 확인·대실

원래 예약 예정 일시와 실제 입퇴실 사실, 명령 처리 시각을 구분한다. 점유 정정은 실제
퇴실 명령이 아니며, 그 이력이나 종료된 체류 구간을 무시하고 자동으로 다시 입실·퇴실하지
않는다. 해당 예약은 검토 사유와 허용 조치를 안내하고 운영자가 확인한 실제 사실을
기준으로 처리한다. 예정 시각을 실제 시각으로 일괄 복사하지 않는다. 원 사건·체류 이력과
정정 근거를 보존하며 자동 처리 시각의 출처를 `arrival`에 구분해 제공한다.

과거 정상화로 취소된 미검수 청소가 있는 공실은 현재 현장 준비 확인을 별도의 감사 가능한
명령으로 기록할 수 있다. 과거 `field_completed`를 검수 승인으로 바꾸지 않는다.
`initialReadinessStatus=NOT_APPLICABLE`과 새 현장 확인 상태는 별개다. 현재 해야 할 청소,
현장 준비 증명, PIN 준비도 구분하며 이후 사용·수행이 생긴 과거 근거는 재사용하지 않는다.
추가 청소가 필요하면 기존 유효한 추가 청소 요청 경로를 안내한다.

`reservationType=day_use`는 같은 한국 날짜 안에서 퇴실이 입실보다 뒤인 시간 구간을
허용한다. 4시간은 예시이며 고정 이용시간·최소 이용시간이 아니다. 기존 시간 정밀도와
실제 시간 겹침 검사, 일반 숙박·장기 투숙의 계약을 유지한다. 각 예약의 계획 퇴실 청소를
재사용하고 재시도에도 중복 생성하지 않는다.

같은 객실의 서로 다른 예약에 대응하는 퇴실 청소 회차는 순서와 청소 가능 창이 증명되면
같은 날 배정할 수 있다. 이는 아래 2026-11-06의 동일 객실 일괄 충돌 정책에 대한 좁은
후속 결정이다. 구간 중첩·같은 예약·불명확한 근거는 계속 차단하고, 실제 업무 시작과
후속 손님의 입실은 앞선 이용의 실제 퇴실·청소·검수·PIN 조건을 다시 확인한다.
각 회차의 배정·통보·수행·검수·수당은 별도 이력으로 보존한다. 대실에 실제 입실 기록이
없으면 예정 종료가 지났어도 자동 실제 퇴실·퇴실 청소 활성화를 보류한다. 운영자는 실제
사용 여부를 검토하거나 기존 미입실 예약 취소 명령을 사용한다. 아래의 기존 숙박·장기
예약 catch-up 종료 정책 전체를 변경하는 결정은 아니다.

운영 정정 완료와 신규 기능 배포 여부는 [운영 확인·정정 기록](OPERATIONS_RECOVERY_20261210.md)을
따른다. [현장 확인 API](ROOM_FIELD_READINESS_20261210.md),
[대실 API·프런트 인계](DAY_USE_RESERVATIONS_20261210.md),
[정정된 일정의 배정 조회](OPERATOR_CONFIRMED_ASSIGNMENT_SCHEDULE_20261210.md)에
요청·응답·오류·검증 경계를 명시한다. 새 기능은 개발 후보이며 실제 DB 검증과 운영 적용은
별도 실행 승인 대상이다.

## [확정 — 2026-12-04 #629] 엘리베이터 동선·요금 균형 추천

관리자가 `balanced_zone_fee`를 선택하면 같은 엘리베이터의 가까운 층과 근무자별
기본요금 합계를 함께 고려한다. 같은 구역에서 금액 차이가 가장 비싼 한 객실 요금을
초과할 때만 A↔B 또는 B↔C의 같은 층·한 층 차이에서 예외를 검토한다.
고정 배정을 포함해 한 사람당 하루 한 번이며, 동등한 추천에서는 최근 복수 구역을
맡았던 날이 적은 사람을 우선한다. **1명 출근 시 다른 구역에 남은 객실은 관리자가
수동 조정한다.** 기존 담당·순서, 객실 중복 차단, 재청소 귀속을 보존한다.
요청에서 방식을 생략하면 기존 근거리를 사용한다. 구체적인 초기 비교값, 인수 사례,
프런트 전환 조건은 [배정 미리보기 계약](ASSIGNMENT_PREVIEW.md#629-동선요금-균형)을 따른다.

## [확정 — #612] 관리자 자동 배정 추천 방식

관리자는 같은 날짜의 청소 배정을 근거리·요금 균등·건수 균등 중 선택해 미리 볼 수 있다.
세 방식 모두 배정 가능한 객실 수 최대화와 한 객실 요금 목표의 초과분 최소화를 우선한다.
그 뒤 근거리 방식은 기존 동선 순서를, 요금 균등은 메이드별 총 요금 격차·편차를,
건수 균등은 고정 배정을 포함한 메이드별 객실 수 격차를 우선한다. 선택을 생략하면 근거리
방식을 사용한다. [요청 계약](ASSIGNMENT_PREVIEW.md)의 기존 권한과 초안 저장·통보 절차를 따른다.

## [확정 — 2026-11-05 #586] 기존 8객체 잔여 service_role 권한 한정 회수

## [확정 — 2026-11-06 #607] 관리자 강제 회수와 재배치

현장 완료 후 제출 전인 현재 배정은 관리자가 **별도의 강제 회수** 명령으로 종료할 수 있다. 기존 수행자·시각·사진·이력은 보존한다. 제출이 먼저 완료되면 회수할 수 없다. 회수 뒤 기존 배정 절차로 새 메이드를 선택하고 통보한다. 재청소의 기존 담당 전용·요금 정책도 지킨다. 일반 시작 전 해제 및 수행 불가 정책과 독립적이다. [개발·프런트 계약](./ASSIGNMENT_FORCE_RECALL_607.md).


## 2026-11-06 후속 사용자 결정 — 객실 중복 금지·근거리와 요금 목표

자동 배정은 최고·최저 총 청소요금 차이를 유효 배정 대상 중 가장 비싼 객실 1건 요금 이내로 줄이는 것을 목표로 한다. 비교 순서는 가능한 대상 수 최대 → 목표 초과분 최소 → 같은 엘리베이터 → 가까운 층 → 가까운 호수 → 요금 격차·편차다. 근무 가능 0건 메이드도 0원으로 계산하며 차단 대상과 고정 오류로 제외된 메이드는 목표 계산에서 제외한다. 목표를 강제하기 위해 객실을 미배정으로 남기지 않는다. 고정 담당과 객실별 제약 때문에 초과할 수 있으며 전역 최적해나 불가능을 증명하지 않는다. 층수 차이의 고정 제한은 없다. 기존 수동·통보 담당과 reclean 귀속은 유지한다. 같은 배정표에서 동일 roomId인 여러 유효 신규 청소 건은 임의로 하나를 선택하거나 과거 의무를 삭제하지 않고 `ASSIGNMENT_ROOM_CONFLICT`로 차단한다. 고정 객실의 신규 중복 제안도 금지한다. 이전 호수 숫자 우선 설명보다 이 결정이 우선한다. 엘리베이터 구역을 거리의 첫 기준으로 삼고 요금 목표 때문에 필요한 구역 혼합만 최소화한다. 350호의 두 과거 미배정 퇴실 의무는 사용자 확인 후 이전 의무를 감사 이력과 함께 soft cancel하고 최신 건을 유지했다. 이는 해당 운영 데이터 정정이며 다른 미처리 의무의 자동 취소 정책이 아니다. 상세 구현·한계는 `docs/ASSIGNMENT_PREVIEW.md`의 같은 날짜 절을 따른다.

사용자는 D04-H1-P1 추천 A로 기존 업무 권한 14개 조합을 보존하고 잔여 33개
직접 권한만 회수하도록 선택했다. 대상은 이력표5·배정 변경 요청표·가능일 조회 view·
민원 이벤트 identity sequence이며 [정확한 권한 표와 검증 경계](FINITE_SERVICE_ROLE_AUTHORITY_586.md)를 따른다.
행·자동 번호·함수·소유자·일반 사용자 권한·RLS·default ACL을 변경하지 않는다.
이는 개발 정책 승인이다. 실제 DB 검증과 운영 적용은 각각 별도 실행 승인 대상이다.

## [확정 — 2026-11-02 #577] 관리자 타입별 기본 청소 단가 변경

사용자는 v1.0.0에 관리자 청소 단가 인상·인하 기능을 추가하고 객실 타입별 기본 단가 변경을 선택했다. active business admin만 현재 catalog version·Idempotency-Key와 기존 청소 비소급 확인으로 변경한다. 기존 타입·인원·템플릿·권한은 바꾸지 않는다. 아래 표의 금액은 초기 기준이며 이후 관리자가 변경할 수 있다. 이 요청만으로 실제 가격을 자동 변경하거나 새 seed를 넣지 않는다.

변경 후 카탈로그 단가를 조회해 생성하는 일반 청소 target이 새 금액을 고정한다. 이미 생성된 미래 퇴실 청소, 배정/진행/검수 중 청소와 확정 earning·payroll은 재계산하지 않는다. 원청소 snapshot을 승계하는 replacement와0원 inspection reclean은 기존 규칙을 유지한다. 과거 지급 원장을 수정하는 기능이 아니다.

원화 정수0원을 포함하며, API는 기존 integer earning의 기본료+동액 폭탄방 bonus가 overflow하지 않는 표현 범위0~1,073,741,823원을 검증한다. 이는 정밀도/저장 형식의 기술 경계이며 실제 운영 가격을 이 값으로 설정한다는 뜻이 아니다. 자세한 계약·미실행·프런트 연결은 [타입별 단가 변경](ROOM_TYPE_CLEANING_FEE_577.md)을 따른다. DB 검증·운영 migration은 실행 전 별도 승인한다.

## #632 운영 인계용 객실 일괄 등록

개발자가 Excel 두 시트의 객실 타입과 호실을 함께 등록한다. 신규 타입에는 전용 청소 기준을 직접 게시한다. [2026-12-05 사용자 확정] 호실은 선행 0을 포함한 숫자 1~4자리의 문자열이며 청소 사진·특이사항 증빙에도 동일한 식별자를 사용한다. 권한, 확정, 오류 처리와 운영 반영 전 검증은 [일괄 등록 계약](ROOM_CATALOG_IMPORT_632.md)을 따른다.

# 백엔드 GPT/Codex 제품·구현 가이드

## [확정 — 2026-11-01 #551] 객실 고정 메모

객실별 고정 메모를 관리자가 수정하고 배정받은 메이드가 읽는다. 자동 배정·정기 청소 생성은 제외한다. 배정별 지시 메모와 분리하며 예약/배정 변경으로 자동 삭제하지 않는다. 개발 후보의 버전·권한·프런트 계약과 미실행 DB 검증은 [고정 메모 인계](./ROOM_FIXED_MEMO_551.md)를 따른다. 운영 반영 완료가 아니다.


## [확정 — 2026-11-01 #548] 입실 시각 이후 예약의 지연 등록

16:00는 기본 입실 시작 시각이며 예약 등록 마감이 아니다. 당일 16시 이후 예약과
담당자가 누락한 전날 입실 예약도 입력·처리할 수 있다. 입력한 입퇴실 일정과 실제
서버 등록 시각·처리자는 구분해 보존한다. 지난 날짜라는 이유만으로 입력을 막지 않는다.
기존 숙박 최소 1박·겹침·권한·CAS·멱등성 검사는 유지한다. 2026-12-10 대실 요청의
`day_use`는 아래 예약 유형 계약에 따라 같은 날짜의 양수 이용 구간을 허용한다. 입력 허용 자체를 청소 승인,
실제 입실 완료 또는 현재 투숙 덮어쓰기로 구현하지 않는다. 현재 숙박 구간과 이미
종료된 과거 예약을 분리한다. 기존 create API는 과거 시작 시각을 허용하며 프런트
달력의 과거 날짜 입력 제한 해제가 필요하다.

#548 후보의 `arrival`은 예약 일정상 점유와 실제 입실 상태를 구분하며, 당일 미입실
예약의 준비 사유를 제공한다. 실제 DB 적용/운영 완료가 아니며 [후보·인계](./LATE_RESERVATION_548.md)를 따른다.

## [확정 — 2026-11-01 #396] v1.0.0 초기화 범위 분리

사용자는 v1.0.0에 초기화의 읽기 전용 진단·안전장치만 포함하고, 실제 초기화 기능의
완성과 실행은 운영사 인계 전 후속 작업으로 미루도록 확정했다. 이미 통합한 SQL·업무
연결부·권한 검사는 유지한다. 전체 초기화 미완성만으로 일반 v1.0.0 배포를 막지 않는다.
공개 실행 비활성, `executionEnabled=false`, 사진 삭제 HOLD는 유지하며 진단 성공을
삭제 가능·백업/복구 완료로 표시하지 않는다. R1 재인증5분·T1 현재 게시본·S1 새 초안 후
검증·게시·A 일회 보호/복구 정책은 바꾸지 않는다. 후속 초기화는 실제 운영 개시 전 상태와
보존/삭제 영향·보호/복구·진행 작업 종료·정확한 실행 승인을 확인한 뒤에만 가능하다.
예약 전용 자동 백업은 계속 유지하며 전체 초기화의 복구 근거로 사용하지 않는다.
이번 결정은 DB 실행 승인이 아니다. 격리 전체 DB 검증과 운영 migration은 각각 실행 전에
승인받는다. [v1 최종 DB 계획](RELEASE_V1.0.0_FINAL_DB_PLAN.md)을 따른다.

## [확정 — 2026-10-30 #534] 청소 배정별 선택 메모

관리자는 객실 청소를 배정할 때 선택적으로 업무 지시 메모를 남길 수 있어야 한다.
예: `쓰레기만 치워주세요`, `수건 5. 물 캡슐 2.`. 메모는 객실 공통 설정이 아니라
해당 청소의 배정 revision에 속한다. 관리자끼리는 공유하며 메이드는 실제 통보받은
본인 배정의 메모만 조회한다. 담당 변경·인계는 같은 청소의 지시를 이어받고 다음 예약의
새 청소에는 복사하지 않는다. 과거 메모를 덮어쓰지 않는다.
메모 내용으로 청소 유형·필수 사진·완료/검수·수당 조건을 자동 변경하지 않는다.
사진 만료와 텍스트 이력은 분리한다. 현재 텍스트 자동 삭제 정책이 없으며 이번에
새로운 보관 기한이나 자동 삭제를 도입하지 않는다.
`instructionMemo` 요청/응답, 길이·초기화·미배포 상태는
[#534 계약 및 v1.0.0 인계](./ASSIGNMENT_INSTRUCTION_MEMO_534.md)를 따른다.

## [확정 — 2026-10-30 #532] 예약 가능 변경의 실제 상태 정정

객실을 예약 가능으로 변경할 때 표시만 강제하지 않고, 서버 영향 미리보기와 관리자 확인 후
현재 청소·해제 대상의 실제 DB 상태를 함께 정합화한다. 미승인 청소는 현장 완료/제출 뒤에도
취소할 수 있으나 사진·작업/배정 이력·기존 확정 수당을 보존하며 새 수당은 발생하지 않는다.
팝업은 수당 미발생을 별도로 확인받고, 지급해야 할 청소라면 먼저 검수·승인하도록 안내한다.
기존 예약·실제 투숙은 일괄 취소/퇴실하지 않고 원인을 안내해 기존 절차로 이동한다.
미래 예정 퇴실 청소·검수/지급 원장은 취소 범위에 넣지 않는다. 시각 만료·동시 변경은 재확인한다.
이는 아래 #228의 표시 전용 READY 변경을 대체하는 새 확인형 명령 정책이며,
기존 display-only API에서 확인 없이 취소하도록 권한을 확대하지 않는다.
소스/운영/프런트 연동 상태는 [#532 계약](./ROOM_READY_CORRECTION_532.md)을 따른다.
전체 DB·운영 migration은 실행 전 별도 승인한다.

## [확정 — 2026-10-30] 근거리 배정에 층수 반영

사용자는 메이드 배정의 근거리 기준에 엘리베이터뿐 아니라 층수를 포함하도록 요청했다.
기존 배정 가능 수·기본 청소요금 균형·고정 업무/재청소 제약을 유지하고, 동선 점수는
엘리베이터 구역 전환 → 연속 객실의 층수 차이 합 → 기존 호수 차이 합 순으로 비교한다.
현재 숫자 호수의 마지막 두 자리 앞을 층으로 계산한다(199=1층, 201=2층, 1001=10층).
100 미만 번호는 층 정보가 없어 기존 호수 비교만 적용한다. 실제 이동시간을 추정하지 않는다.
공유 순수 계산기와 가산 응답 `routeScore.floorDistance`만 변경하며 DB/RLS/통보는 변경하지 않는다.
제품 전체의 프런트 참조 snapshot은 유지한다. source/dev 검증과 운영 배포는 별도이며
[배정 Preview 계약](./ASSIGNMENT_PREVIEW.md)의 실행 기록을 따른다.

## [확정 — 2026-10-25 #396] 운영 인계 정책 R1/T1/S1

사용자는 추천안대로 진행하도록 승인했다. 새 인계 등록 후보는 현재 게시된 템플릿만
선택한다(T1). 기존 초안·퇴역본과 모든 과거 작성·참조 이력은 보호 대상이며 자동 삭제하거나
새 ID로 다시 연결하지 않는다. 선택한 내용·수량·표시 설정을 그대로 새 ID/실제 작성 시각과
개발자 provenance로 초안 등록하고, 현재 형식과 내용 검증 뒤 인계 시 게시한다(S1).
그룹별 전체 version을 고려하여 충돌 없는 다음 version과 기존 게시 형식의 최소 version을
사용한다. 과거 형식을 새 게시에 맞추기 위해 임의 변환하지 않는다.
게시 시 기존 게시본은 기존 게시 계약대로 퇴역 상태로만 전이하며 내용·원작성자·원작성
시각·과거 참조는 그대로다. 검토 계획 시각과 실제 등록 시각을 구분하고, 실제 등록 시 DB가
정한 시각을 새 행과 결과 증거에 결합한다. [S1 효과 준비](RESET_TEMPLATE_HANDOVER_EFFECT.md)의
공개 adapter는 실제 보호·정확한 승인 authority 연결 전 실행이 닫혀 있다.

최근 개발자 비밀번호 재확인의 유효기간은 5분(R1)이다. 이는 현재 비밀번호 확인이며
비밀번호 초기화가 아니다. 정책 결정만으로 대상 DB 설정이 바뀌었다고 간주하지 않고,
실제 control의 TTL·최신 actor/session/password version·명시 기한을 재검증한다.

사용자는 현재 자료가 시험·개발 자료뿐이라고 확인했다(L1). 이는 확인 시점의 현장 사실이며
DB lifecycle seed, 미래 상태의 보장 또는 실제 초기화 승인이 아니다. 실행 직전 실제 대상과
운영 시작 여부를 다시 확인한다. DB 실행 승인은 정확한 대상이 확정된 뒤 별도로 받으며,
실제 전체 보호·복구 증거와 사진 삭제 HOLD를 유지한다.
[소스 연결·검증 경계](RESET_APPROVED_HANDOVER_POLICY.md)를 따른다.

## [확정 — 2026-10-24 #12/#273] 예약 자료 전용 자동 백업

사용자는 필수 자동 백업을 “백엔드에 넘어온 예약 자료”로 한정했다.
예약과 일정 변경·취소·입퇴실·객실 이동·점유 정정 및 필수 호실 매핑을 보존한다.
전체 Auth/객실 PIN/청소·사진/주급 복제와 recovery 전체 교체·15일 Pause는 선행조건이 아니다.
기존 매일 03:00 KST·15일 보관 기준을 유지하며, 고객명은 암호문과 별도 PII 키 정책을 따른다.
현재 소스와 실제 운영 완료·남은 검증은 [예약 백업](RESERVATION_AUTO_BACKUP.md)의 날짜별 근거를 따른다.
정책 선택만으로 실행·복원 완료를 인정하지 않으며 migration 실행은 사전 승인한다.

## [확정 — 2026-10-22 #474] 추가 특이사항 메모 전용 등록

청소 상세의 제출·승인 후 추가 특이사항은 메모만으로 등록할 수 있다.
메모 필수(공백 전용 거부, 1~500 UTF-16 code unit)는 유지하며 사진은 0~10장이다.
일반 청소 제출·폭탄방 증빙과 제출 전 신고 정책은 이번 변경 대상이 아니다.
관리자 공유와 실제 통보 배정 이력에 따른 메이드 권한, 감사·멱등성·CAS는 유지한다.
구현 후보는 [#474 인계](MEMO_ONLY_SUPPLEMENTAL_REPORT.md)를 따르며 아직 운영 반영을 뜻하지 않는다.

## [확정 — 2026-10-14 #452] 지정 PIN 시트 읽기 인증 재사용

사용자 결정에 따라 명시적 PIN 가져오기의 읽기 adapter는 기존 사진 저장의
`GOOGLE_DRIVE_CLIENT_ID/CLIENT_SECRET/REFRESH_TOKEN` OAuth를 재사용한다.
토큰 권한을 확장하거나 원본 시트를 공개하지 않는다. 지정 문서·탭 B/C만 GET으로 읽고,
권한 부족은 실패로 처리한다. 일부 OAuth 설정이 누락되면 다른 계정으로 자동 전환하지 않는다.
OAuth 설정이 전혀 없는 기존 환경의 서비스계정 읽기 호환은 보존한다.
기존 DB→Sheet projection worker의 서비스계정·대상 allowlist와 사진 동작은 변경하지 않는다.
실제 접근 검증·source 병합·운영 API 배포·PIN 적용은 각각 별도 상태로 기록한다.

## [확정 — #657] 자정을 넘긴 일반 청소와 재청소

근무 통보를 받은 메이드는 예정일에 착수하지 않았어도 다음 날이나 다음 주에 같은 배정으로 업무를 시작하고 검수를 요청할 수 있다. 착수한 회차는 현장 완료·업로드·제출로 이어진다. 예정 청소일, 퇴실일, 최초 담당·수행·제출자와 사진은 보존한다.

KST 자정의 일별 재계획은 미배정과 미통보 초안에 적용한다. 통보된 일반 청소·재청소는 현재 담당자의 오늘 목록에 계속 표시한다. 미래 계획일의 착수, 실제 점유·퇴실, 현재 배정과 접근 권한은 시작 시 재검사한다. 이미 종료된 담당 이력은 이월 처리로 되살리지 않는다.

관리자는 담당 변경 미리보기와 확정을 통해 게시된 업무를 다른 메이드에게 넘길 수 있다. 전 담당자의 종료 구간과 새 담당자의 책임 구간을 연결하고 두 사람에게 각각 회수·배정 사실을 알린다. [자정 이월 계약](./ASSIGNMENT_MIDNIGHT_ROLLOVER_446.md)

## [확정 — 2026-10-11 #446] 오늘·내일 배정은 계획일 기준

내일 배정은 오늘까지 미완료 업무와 내일 체크아웃 객실을 내일 근무 희망자에게 배정하는
주 계획 화면이다. 오늘 배정은 어제 계획한 오늘 업무를 중심으로 오늘까지 미완료 및 오늘
체크아웃 객실과 담당자를 조회·수정하며 추가 배정도 가능하다. 두 UI의 기능은 같다.
생성/통보 날짜로 탭을 구분하지 않는다. 과거 업무의 원 날짜·이력을 재작성하지 않고
요청 계획일의 근무 희망을 검사한다. 시작된 업무 고정·권한·CAS는 유지한다.
이 결정은 아래 과거 #308의 '내일은 과거 미완료 제외'보다 우선한다.
[구현 차이와 후보 상태](./ASSIGNMENT_PLANNING_TABS_446.md)를 따른다.

## [확정 — 2026-10-10 최신 결정] migration 실행 전 매번 승인

로컬·CI·운영 migration 적용/DB reset·재구축 전에 반드시 사용자 명시 승인을 받는다.
최종 1회/자동 진행/과거 릴리스 승인은 실행 승인을 대신하지 않는다. 자동 실행을 유발하는
release/hotfix PR 생성·push·재실행도 승인 전 중단한다. DB 미실행 manifest/source 검사는 가능하다.
검증 기준은 유지하며 [실행 승인 조건](./FINAL_DB_VALIDATION.md)을 우선한다.

## [확정 — 2026-10-10 #411] 업로드 성능 우선, 삭제 기능 보류

사용자는 142호 5장 업로드 분석 후 삭제 기능 개발을 보류하고 업로드 최적화를 우선하도록 결정했다.
권한·무결성·품질·보존 계약을 유지하며 DB 변경 없는 중복 Drive 조회 감소와 세부 계측부터 진행한다.
완전한 provider ACK는 동일 검증기로 재사용하되 불확실/부분 응답은 exact identity로 재조회한다.
현재 CAS 구조의 단순 병렬화는 허용하지 않는다. [후보·실측 경계](./PHOTO_UPLOAD_PERFORMANCE_411.md)를 따른다.
이는 삭제 정책 변경·worker 활성화·운영 배포 완료가 아니다.

## [확정 — 2026-10-10 #431] 전체 DB 검증은 최종 릴리스 1회

사용자 결정은 로컬뿐 아니라 CI에도 적용한다. 개발 PR은 application/변경 기능/manifest를
검사하고 전체 DB 검증은 NOT RUN으로 남긴다. 최종 release→main에서 전체 DB 검증을
수행하며 동일 PR·검증 입력의 실제 성공 증거만 재사용한다. main 병합 후에는 해당
증거/입력 일치 확인만 하고 전체 DB를 다시 구축하지 않는다. 불일치/누락은 배포 차단이다.
검사 내용·권한/정합성 기준·독립 QA·보호 규칙은 유지한다. 아래 과거의 매 PR/매 변경
fresh reset 규칙보다 이 결정을 우선하며 [실행 정책](./FINAL_DB_VALIDATION.md)을 따른다.

## 2026-10-09 #415 배정 카드 읽기 대기 최적화 후보

attempt→submission 분기만 target/profile/schedule-history 읽기와 겹친다. 최종 live
actor/session/ownership RPC와 실제 통보 이력·currentDeparture 경계는 그대로다.
DB/정책/API 계약 변경이나 운영 배포는 없으며 요청 수 감소를 주장하지 않는다.
[1차 범위·검증 및 후속 실측](./ASSIGNMENT_READ_PERFORMANCE.md)을 따른다.

## 2026-10-09 #414 송금 표시 묶음 조회 후보

주급 페이지의 단건 HTTP 순차 대기를 줄이는 최대 10명/내부 동시 3건 GET 후보를
[묶음 조회 계약](./PAYROLL_REMITTANCE_BATCH_414.md)에 기록한다. 기존 단건 API·최신
세션/권한·표시 유지 및 금액 재확인·실제 지급 원장 정책은 유지한다. DB 변경은 없고
반복 집계 제거와 실제 운영 성능 계측은 후속이다. Swagger source에 등록하되 운영 기능으로
표시하지 않으며, 전역 프런트 정책 snapshot을 바꾸지 않는다. 최신 dev에는 v0.9.2의
사진 개선이 반영됐으며 묶음 조회의 실제 배포와는 구분한다.

## 2026-10-09 #413 전체 처리 속도 개선

사용자가 공통 계측 → 가능일·주급 요청 감소 → 배정 조회 통합 → SQL 실행계획 개선 →
사진 썸네일 순서를 승인했다. 기존 권한·세션·CAS·금액·보존 정책을 유지하며 DB 변경 없는
개선부터 진행한다. 프런트는 프런트 팀에 인계한다. 현재 구현/미완료·운영 경계는
[성능 기준선](./API_PERFORMANCE_413.md)을 따른다. 운영 배포 승격 완료가 아니다.

후속 사용자 조정은 가능일 누락 방지 #427 우선, 사진 정상 UAT 별도 트랙,
#417/#418/#419 통합·릴리스, 측정 후 #411 순서다. 과거 최초 순서와 구분한다.

## 2026-10-09 #427 가능일 조회 완전성 우선

사용자가 프런트 DOCS/32·33(e2b95d8)의 후속을 조정해 진행하도록 승인했다.
가능일 조회 누락 방지를 먼저, 사진 정상 UAT는 별도 트랙으로 진행하고 #417/#418/#419를
통합·릴리스한다. 기존 전체/본인 조회·7일 immutable version 정책은 유지하며 일부 결과를
전체 성공으로 반환하지 않는다. 전역 프런트 정책 snapshot은 교체하지 않는다.
[후보 계약·실제 확인 범위·남은 작업](./AVAILABILITY_READ_COMPLETENESS_427.md)을 따른다.

## 2026-10-09 #409 사진 성능 개선 후보

사용자가 백엔드 사진 성능 개선과 프런트 이슈 인계를 요청했다. 1차는 선택적
업로드 상태 snapshot과 요청별 숫자 시간 계측이며, 기존 권한·CAS·보존·입력 검증은
유지한다. 프런트 참조 dev@314f0d74288b8017ec3a902cc30cf149e77e550a는 사진 경로만
검토했으며 다른 제품 정책의 정본 snapshot을 갱신하지 않는다. 운영 적용 여부와
연동·후속 범위는 [#409 계약](./PHOTO_PERFORMANCE_409.md)을 따른다.

## 2026-10-08 #406 프런트 인계 계약 정합화

프런트 dev@3bb0bb3930511b9ef0ad105e95f87c8e6e353991의 DOCS/31을 CORS·사진 수량·
Swagger 표기에 한정해 대조한다. PUT 허용과 photoCount 0..20은 기존 송금 표시·
일반 사진20장 계약의 정합화이며 새 권한·DB 정책이 아니다. #336은 v0.9.0 배포
기록을 근거로 명세 상태를 정정하되 업무 UAT 완료와 구분한다. 아래 후보 checkpoint는
과거 이력이다. 10월8일 재배포 보류 이후 10월9일 사용자가 병합·운영 재배포를
승인했다. 실제 결과와 검증 gate는 [#406 기록](./FRONTEND_HANDOFF_406.md)을 따른다.

## [확정 — 2026-10-06 #396] 운영 인계 전 테스트 데이터 초기화

개발자 전용 초기화 기능을 개발한다. 관리자·메이드 계정과 테스트 업무 데이터는
초기화 대상으로 분류하고 개발자·DB 구조·migration history·검토된 기준정보는 유지한다.
객실 PIN은 미설정으로 돌리며 실제 물리 도어락 변경을 뜻하지 않는다.
템플릿 내용·수량·표시 설정은 보존하되 이전 작성 이력은 검증 백업에 보관하고,
개발자의 새 운영 인계 설정으로 새 ID/시각과 함께 재등록한다. 과거 작성자를 바꾸지 않는다.
이는 운영 개시 전 제한된 초기화 기능의 정책이며 일반 업무 원장 삭제 권한을 넓히지 않는다.
실제 초기화 승인은 별도다. 현재 내부 분류 검사와 남은 안전 gate는
[초기화 설계](./DEVELOPER_RESET.md)를 따른다. 공개 API/삭제 기능/운영 배포 완료가 아니다.

## [확정 — 2026-10-06 #336] 관리자 공동 처리와 메이드 배정 이력 접근

- 관리자 업무는 작성자 관리자에게 독점시키지 않고 활성 관리자들이 공유한다.
  최초 작성자·배정자·수행자·각 실제 처리자는 별도 이력으로 보존한다.
- 메이드는 본인의 실제 통보 배정 이력에 연결된 업무에 접근한다. 제출·승인·담당 종료·
  경과 일수만으로 #336 접근을 막지 않는다. 타 메이드 업무·미통보 draft·현재 객실 전체
  접근이나 과거 권한을 통한 현재 PIN/수행/지급 권한 확대를 뜻하지 않는다.
- 원 제출·사진 봉인·검수·수익·지급을 수정하지 않고 별도 사건·새 증빙을 추가한다.
  사진 보존 만료·purge를 되돌리지 않는다. live session/최신 role/status와 CAS/멱등성 유지.
- 기존 사건은 원 제출이 반려·대체돼도 조회·증빙 열람·관리자 종결이 가능해야 한다.
  역사 접근과 신규 신고의 상태 검사를 분리한다.

아래 과거 후보의 원 수행자/초안 작성자 전용 제한은 보완 대상이다. 현재 구현·검증·
미완료 경계는 [#336 기록](./POST_APPROVAL_ROOM_ISSUE_REPORT.md)을 따른다.
이 정책 확정은 구현·운영 배포 완료가 아니다.

> 2026-10-06 현재: #318/PR321과 #330/PR337은 required CI·독립 QA 후 dev에 병합됐다. #332는 `dev@109d6b7` 통합110개/OpenAPI140 paths·151 operations 후보이며 제출 전 실제 등록 신고의 관리자 조회만 추가한다. 아래 이전 수치와 후보 설명은 각 과거 checkpoint다. 현재 검증·남은 gate는 [#332 기록](./ADMIN_REPORT_READ.md)을 따른다. 운영 배포 완료는 아니다.

## [확정 — 사용자 #332 A안] 제출 전 등록 신고의 관리자 열람

전체 제출 전이라도 메이드가 서버에 등록한 객실 특이사항·폭탄방 신고의 메모와 선택 증빙을
관리자가 읽을 수 있다. 미신고 업로드나 클라이언트 초안은 신고 목록으로 노출하지 않는다.
신고 ID와 exact evidence photo version은 그대로 사용하고 제출 후 봉인·판정·보존 정책은 바꾸지 않는다.
제출 전 조회는 읽기 전용이며 폭탄방 최종 판정이나 전체 검수를 조기에 실행하지 않는다.
기존 관리자 accepted-photo content 및 실제 수행 메이드 본인 사진 권한은 유지한다.
다른 메이드·limited capability에는 관리자 신고 목록을 열지 않는다.
source 후보의 API·상태·보존 계약은 [등록 신고 조회](./ADMIN_REPORT_READ.md)를 따른다.
이 결정은 #336 제출·승인 이후 새 신고 정책이나 운영 배포 승인이 아니다.

> 최신 #330 실행: dev cf22727 통합108개 후보의 Node1826·Edge490·Python95/codegen·fresh108·전체27 upgrade/SQL5266·static/KST145·전체10경합/최종cleanup·exact9 baseline PASS. 원본489 hash drift0, raw strict FAIL9 유지. 아래 진행/이전 수치는 과거 checkpoint이며 [실제 증거](./ROOM_CANDLES_330.md)를 따른다. 최종 staged QA·새 CI·dev/운영 승격은 후속이다.

> 현재 #330 통합: #318/PR321은 CI37303164280 두 required PASS와 독립 QA 후 dev cf22727에 병합됐다. 이 dev와 촛불 checkpoint8860189를 합친 새 후보는 migration108/OpenAPI139 paths·150 operations이며 전체 검증은 후속이다. 아래104/106개 기록은 각 과거 checkpoint다. 확정 정책은 양쪽 모두 보존하며 [현재 검증 범위](./ROOM_CANDLES_330.md)를 따른다. 운영 배포 완료가 아니다.

> 2026-10-05 #330 최신 dev 통합 후보: 기존 PR #337/source `95033682`를 `dev@bb4fa40`(#384 포함)와 정상 merge해 검증한다. 아래 촛불 공동 관리 결정과 원본 #330 SQL을 유지하며 신규 사건 신고 #336은 포함하지 않는다. 잠금 대기 중 세션 만료 보완은 후속 append로 추가하며 개발 manifest는 104개(현재 `room_candle_session_hard_expiry`, 직전 `shared_room_candle_adjustment`), source OpenAPI 목표는 138 paths/149 operations다. #391의 새 hosted 미적용 확인 후 원본·후속 SQL을 CLI 생성 시각 `20261005011849`·`20261005011912`로 byte/hash 그대로 이동하여 기존 exact 역사 검증 구간을 보존했다. 상세 매핑은 [촛불 문서](./ROOM_CANDLES_330.md)를 따른다. 과거 86개/132·142 및 기존 CI의 ECR rate-limit 실패는 당시 checkpoint이며 새 통합 PASS가 아니다. #383/#382/#329/#318 dev 재통합·fresh/전체 DB·독립 QA·새 exact-head CI는 후속 gate다. 실제 백업/복원은 모든 개발 후속이지만 운영 배포 전 필수이며 지금 dev·운영·프런트 UAT 완료를 선언하지 않는다.

## #330 사용자 확정: 촛불 수량 공동 관리

- [확정] 비밀번호 변경을 마친 활성 관리자와 모든 활성 메이드는 배정·원 수행자·제출·검수 승인·최근 7일 여부와 무관하게 촛불 수량을 추가·감소·0으로 초기화할 수 있다. 다른 메이드와 관리자도 회수 후 처리할 수 있으며 별도 관리자 승인을 요구하지 않는다.
- [현재 구현] 감소 시 기존 `physicallyVerified=true` 현장 회수 확인은 유지한다. 이는 처리자 자신의 회수 확인이지 관리자 승인이나 도어락 PIN 확인이 아니다.
- [확정] 0으로 변경하면 촛불 차단만 해소한다. 다른 운영 차단·점유·청소 의무·이슈를 지우거나 과거 제출·사진·검수·수익·지급 snapshot을 수정하지 않는다.
- [현재 구현] 최소 조회 `GET /v1/rooms/candles`와 기존 변경 `POST /v1/rooms/{roomId}/candles`를 별도 capability로 제공한다. 메이드의 일반 객실 상세·이슈·PIN 권한은 넓히지 않는다. 최신 DB 역할·상태·세션, room CAS와 actor별 멱등성을 재검증하고 수량 변경·감사 이력을 추가한다.
- [확정] 제출·승인 이후 새 특이사항 신고는 사용자 결정대로 #336에서 추가하며 #330에 포함하지 않는다. 신고 주체와 독립 사건·증빙의 세부 범위는 별도 확인한다.
- source 후보이며 운영 배포 완료를 뜻하지 않는다. [연동·검증·배포 경계](./ROOM_CANDLES_330.md)를 따른다. 프런트 기준 commit은 아래 기존 snapshot을 유지한다.

> 2026-10-05 현재 #318 통합: checkpoint `0781d14` 뒤 #329·#382·사진 저장명·#393의 `dev@58a5821`을 정상 통합한106개 후보는 Node1,794·Edge487·Python95/client순열·fresh106·전체27 upgrade/SQL84파일5,193·static/KST145·전체9경합/cleanup·최종fresh106·exact9 baseline을 실제 통과했다. 독립 소스 QA155/날짜79,992도 PASS이며 원본484 hash drift0·RLS누락0·실제 caller7/18/core2를 확인했다. raw strict FAIL9/exit1은 유지한다. exact-head CI와 PR321 보호 병합·운영은 아직 후속이다. 아래104/이전 수치는 각 과거 checkpoint이며 [최신 범위와 증거](./ROOM_BOARD_DATE_FILTERS.md)를 따른다. v0.8.0·운영·프런트는 변경하지 않는다.

### 과거 #318의 bb4fa40 통합 준비
> 2026-10-05 #318 최신 통합 후보: dev `bb4fa40`의 102개 SQL을 보존하고 원격 미적용인 원 #318 SQL 본문을 변경 없이 뒤로 재정렬했다(#329 strict caller/snapshot 선행 검증 보존). LIVE의 PIN/current-cleaning과 실제active 점유 선택만 기존 helper/계약으로 호환 보완한 총104/head `room_board_live_projection_compatibility` 후보이며, 과거·미래·상세 조건 9종·권한·history는 유지한다. 예정 퇴실 시각 이후 현장 완료 전 inspection 상세조건은 실제 청소 materialization과 다른 축으로 유지한다. [범위·SHA·실제 검증과 남은 gate](./ROOM_BOARD_DATE_FILTERS.md)를 따른다. 기존86/103 검증을 104개 전체 DB PASS로 승격하지 않으며 최신 #383/#382/#329 재통합·fresh DB·exact-head CI·운영 배포는 후속이다.

## 2026-09-29 사용자 확정: 관리자 날짜별 객실 현황과 상세 조건

이 범위의 프런트 targeted 대조 기준은 `makee-ham/room-management-system`의 `dev@26a334f2c488223f0b120b45fafcfc0f85e35a58`이다. 전체 제품 snapshot을 이 commit으로 일괄 교체한 것이 아니라 관리자 객실 현황의 날짜 이동·상태/상세조건 UI만 다시 대조했다.

2026-10-05에는 원격 `dev@09ed28446a4fd43919cddb29ebe442b848548ab8`의 DOCS/30 B05·B06을
추가로 읽기 전용 대조했다. 날짜 UI 활성화와 날짜별 projection 대기는 프런트 문서의 현재 관찰이다.
위26a의 UI 차단 기록은 과거 상태이며 전역 snapshot·아래 확정 정책을 자동 교체하지 않는다.
수동 퇴실점검 완료/홈 과거 주급 재구성은 #318에 포함하지 않는다.
같은 문서 B01의 촛불 타 메이드 차단 초안보다 사용자의 #330 공동 조정 결정이 우선한다.
프런트 소스 수정이나 운영 UAT 완료가 아니며 [범위와 알려진 차이](./FRONTEND_CONTRACT_SNAPSHOT.md#2026-10-05-318-연동-문서-재확인)를 따른다.

- [확정] 관리자 객실 현황은 `serviceDate=YYYY-MM-DD`로 날짜를 이동할 수 있다. 생략 또는 KST 오늘은 요청 시점 LIVE, 과거는 해당 KST 날짜 종료, 미래는 해당 KST 날짜 시작 시점의 projection이다.
- [확정] 상세 조건은 와이어프레임의 `퇴실점검 대상`, `인원 추가`, `공실`, `촛불 있음`, `특이사항 있음`, `얼리 체크인`, `레이트 체크아웃`을 서버 코드로 제공한다. 기준정보 확인 필요와 PIN 동기화 경고도 서로 다른 코드로 유지한다.
- [확정] 응답은 고객명·연락처 없이 카드 표시용 예약 ID, 입퇴실 시각, 인원, 타입 기준 인원만 제공한다. 영구 복합 status 컬럼을 추가하지 않는다.
- [미확정] 퇴실점검의 수동 완료와 청소 완료 대체 lifecycle은 기존 미확정 상태를 유지한다. 이번 확정은 현재 청소 target/attempt 원장에서 `CHECKOUT_INSPECTION_REQUIRED`를 계산하는 읽기 계약만 포함한다.
- [현재 구현 후보] Issue #318의 append-only `room_board_date_filters` migration과 `GET /v1/rooms?serviceDate=...` Fastify/Edge/OpenAPI 계약이다. `dev` 병합, release/main 승격, production migration/API 배포와 프런트 버튼 활성화는 각각 별도 상태다.
## 과거 #329 통합 검증 이력
> 2026-10-05 최신 #329 통합 실행 결과: checkpoint4da53b0 +devfdd8d7d 정상 재통합 후보는 Node1,767/74·Edge486/0·Python95/client6순열과 실제 fresh104→template6순열/receipt/CAS/16malformed→전체9경합→finalfresh104 exit0 PASS다. 원본480/사본480 drift0·SQL200/LF/raw280, 최종 fixture0/RLS누락0/객실121을 확인했다. 아래 이전27 upgrades/SQL82·5,119/static/KST145와 최초 cleanup FAIL/후속3PASS를 구분한다. 새 source의 전체upgrade/SQL은 로컬 재실행 NOT RUN이며 exact-head CI가 실행해야 한다. 최종 독립 문서/staged QA·commit/push·CI·dev 병합은 후속이고 운영·v0.8.0·프런트는 불변이다. [정확한 증거](./LIMITED_SESSION_REENTRY.md#2026-10-05-최신-devfdd-통합전체9-경합-완료-checkpoint)를 따른다.

> 2026-10-05 최신 통합 범위: #382/#323은 PR335/source `c15ebd6`의 독립 QA·exact CI37254484170 두 required checks PASS 후 dev `fdd8d7d2ff9f0fed824865c12c121c0cbfa257f1`에 보호 squash됐다. 아래 순열 정책은 확정이며 source/dev 완료, 운영 반영은 아니다. #329는 정상 checkpoint `4da53b0` 뒤 이 dev를 정상 재통합 중이다. 기존 세션 A안·104 migration·과거 이력은 유지하고 새 통합본의 품질·템플릿·전체 경합·독립 QA·exact-head CI는 다시 검증한다. 기존 v0.8.0은 보존하고 최신 기능의 운영 승격은 #387 v0.9.0이며, 실제 Supabase-only 백업/복원은 모든 개발 이후·운영 배포 전에 수행한다.

> 2026-10-05 #329/#389 로컬 checkpoint: bb4fa40 통합 source에서 Node1,525/70·LF fresh103/SQL81·4,942/100→101 upgrade/제한 세션 경합7/최종103 cleanup PASS, 원본304·사본304 drift0다. 기존 세션 A안·installer·runtime 권한은 불변이고 exact catalog fixture만 보완했다. raw strict FAIL9/exit1을 유지하며 exact9/catalog3 gate만 PASS다. 실제 후속 caller7/18→7/19 및 #383/#388/#382 최신 통합·전체27 upgrades·QA·새 CI·dev/운영 승격은 미완료다. 사용자 결정에 따라 기존 v0.8.0을 보존하고 최신 기능은 #387 v0.9.0으로 준비한다. [실행 범위와 제한](./LIMITED_SESSION_REENTRY.md)을 따른다. 아래 과거 준비 중/strict17/101 문구는 당시 checkpoint다.

> 2026-10-05 #329 최신 dev 통합 후보: 기존 PR #372/source `8941039`를 `dev@bb4fa40`(#384 포함)에 정상 merge해 검증 준비 중이다. 아래 A안과 최초 제한 전환의 기존 세션 자격을 유지한다. 원본 #329 SQL의 LF SHA `dadd5abddedb74e9e66f20f1b970e53d3398ddabf0764b926a713aeee6e8b603`와 기존 migration은 수정·재번호화하지 않는다. #373의 원본 strict FAIL9와 exact9 비교 gate를 구분하고, 아래 strict17/101 및 과거 CI·QA는 당시 checkpoint로 보존한다. #383/#382 최신 dev 재통합·fresh/전체 DB·독립 QA·새 exact-head CI는 후속 gate이며 현재 source/dev·운영·프런트 UAT 완료가 아니다. 실제 백업/복원은 모든 개발 후속이지만 운영 배포 전 필수다.

## [확정] 2026-10-03 #329 기존 로그인 세션의 제한 업무 재진입

사용자는 #329 A안과 v0.8.0 운영 준비 중 별도 백엔드 개발 병행을 승인했다.
유효하고 폐기되지 않은 **최초 제한 전환 당시의 기존 로그인 세션**만 해당 업무에 접근한다.
새 로그인·재로그인·복구 credential·active 위장·앱 재진입에 따른 TTL 연장은 허용하지 않는다.
완료 후 업로드 권한은 최초 세션 자격을 이어받으며 새 세션을 추가하지 않는다.
일반 로그인·`/v1/auth/me`·일반 업무의 active-only guard와 기존 비활성화의 Auth ban/revoke는 유지한다.
제한 목록/단건/완료/사진/제출은 최신 role/status, live session의 hard expiry, 정확한 본인 업무·
assignment revision·action·capability TTL/철회를 다시 검사한다. 제한 상태에는 PIN·예약·주급 등 일반 권한을 추가하지 않는다.
일반 active 인계는 기존 active 권한을 별도로 유지하며 이 제한 목록으로 새 권한을 부여하지 않는다.
폐기/만료/refresh 불가이면 관리자 인계·재배정으로 처리한다.

현재는 `dev@e9fcc564dfb4acd2cc4e175df7d1421dbb6b07e5`에서 분리한 #329 구현 작업이다.
고정한 v0.8.0 후보·main·운영 DB/API·프런트 source는 변경하지 않는다. 검증·독립 QA·CI·dev 통합과
운영 승격·프런트 cold start UAT는 별도 gate다. [제한 세션 재진입 계약](./LIMITED_SESSION_REENTRY.md)을 따른다.
아래 기존 기능의 후보·운영 수치는 해당 시점의 checkpoint이며 위 최신 병행 결정을 대체하지 않는다.
> [확정 — 2026-10-05 #382] v9 템플릿의 배열 원소 위치는 역할이나 게시 자격이 아니다. `cleaning-proof`/`bomb-proof`/`issue-proof`의 canonical 객체 값을 보존한 6개 순열을 모두 허용한다. 역할별 `displayOrder=0/1/2`, stable key, 필수 여부, label, 최대 사진 수와 중복·누락·유효성 검증은 그대로다. 서버는 복사본을 정렬해 기존 canonical request hash·저장·응답을 유지한다. 기존 template/target/attempt/submission snapshot·receipt를 수정하거나 displayOrder 필드를 제거하지 않는다. #323/PR #335에 연결된 source 후보이며 새 exact-head 검증·독립 QA·dev 통합·운영 승격은 별도 gate다. [명세 계약](./ARCHITECTURE.md#323-v9-게시-명세-정합화)을 따른다.

> 2026-10-05 #384 구현 후보: 확정된 일반 사진 최소1/최대20장과 선택 폭탄방·특이사항 각각 최대10장 계약을 유지한다. provider context는 ordinary pointer와 collection/item CAS를 구분해야 하며 첫 사진 이후 정상 collection revision을 단일 pointer와 비교하면 안 된다. 권한·session·assignment·fence·rate/quota·이력을 유지한 append 후보와 실제 검증은 [#384 정합성 기록](./PHOTO_COLLECTION_PROVIDER_CONTEXT.md)을 따른다. #383 저장 이름/PR #385, #382 배열 순서, 운영 상태를 이 후보에 혼합하지 않는다. 실제 백업/복원은 모든 개발 후속이지만 운영 배포 전 필수다.

> [확정] 2026-10-04 #373 A안: #363의 의도적인 호환 인자9개는 그대로 유지하고 다른 경고8개를 별도 append로 보완한다. 원본 strict lint FAIL은 계속 표시하며 정확한 warning/catalog/source 기준의 비교 gate만 별도 판정한다. 조회 snapshot STABLE과 명령 fresh guard VOLATILE을 분리하고 PIN 잠금·FOUND·알림 발송·권한 검사를 보존한다. [계약·실제 검증 checkpoint](./DB_STATIC_WARNING_BASELINE.md)를 따른다. #329·고정 v0.8.0 후보·main/운영 배포를 섞지 않으며 이번 승인은 병합/배포를 포함하지 않는다.

> 2026-10-03 최신 구현 상태: #331은 PR361/source087407b → dev eb1ec3e로 통합됐다(required CI37111364892·독립 QA98). #329의 기존 로그인 계약과 승인된 중간 릴리스에 선행하는 [#352 공용 세션 강제 만료 검사](./AUTH_SESSION_HARD_EXPIRY.md)는 별도 100번째 append 후보다. 유효 session의 정의에 `not_after IS NULL OR not_after > statement_timestamp()`를 반영하며 기존 역할·capability·TTL·서버 전용 ACL을 바꾸지 않는다. Auth 설정·제한 계정 새 로그인·키·실제 PIN/송금은 변경하지 않는다. #329의 최초 제한 전환 세션 자격과 제출 RPC session binding을 구현했다고 표현하지 않는다. [#364 v0.8.0](https://github.com/wrongstory/room-management-system-backend/issues/364)는 별도 release/main 검증·병합 후 운영 승격하며 현재 source 검증을 운영/UAT 완료로 승격하지 않는다.

> 2026-10-03 #331 사용자 최종 확정: 송금 표시는 실제 지급 원장과 분리한다. 새로운 on은 종료된 KST 주차·양수 지급 대상액에서만 허용한다. 표시 후 금액 근거가 바뀌어도 on을 유지하고, 관리자가 별도 재확인 완료를 저장한다. off는 오표시 정정이며 PAID·실제 지급·수익·재지급 가능 상태를 변경하지 않는다. [표시 계약](./PAYROLL_REMITTANCE_MARKER.md)을 따른다. 현재는 dev@8481e21/98 이후의 99번째 migration/API 구현 후보이며 기존 지급 계약·전역 프런트 snapshot·운영 상태는 그대로다.

> 2026-10-03 최신 기준: #325는 [PR #358](https://github.com/wrongstory/room-management-system-backend/pull/358), source `78582789ce66a92d9aae3072b7b8fbc6d5fa9843` → dev squash `d65f4f600f856bd990b52762cf57530830970f12`로 source/dev 완료했다. exact tree CI `37093733970` application/migration PASS·독립 QA98/100이며 초기 CI 실패는 이력으로 보존한다. 아래 #325 후보 표현은 과거 checkpoint다. 현재 #324의 객실별 확정/미확정 주급 근거 조회는 이 dev/97 migrations에서 시작한 후보이며 [조회 계약](./PAYROLL_WORK_DETAILS.md)을 따른다. 운영·프런트·main·recovery는 변경하지 않는다.

> 2026-10-03 현재: #327은 [PR #357](https://github.com/wrongstory/room-management-system-backend/pull/357)의 source `22cbf0be9ed2c5e228e6c5091059c2052a61adce` → dev squash `b6f799811416fad6f80dba3d721ba279159c0aa8`로 완료했다. source/dev/CI merge tree 동일, required CI `37086130779` application/migration PASS·독립 QA98/100이다. 아래 #327 후보·#328 Draft 문구는 과거 checkpoint다. #325는 이 dev/96 migrations에서 최신 주급 조정 원장 CAS 조회를 추가하는 별도 후보다. [조회 계약과 검증 상태](./PAYROLL_ADJUSTMENT_BOOK.md)를 따르며, 운영·프런트 제공 완료를 뜻하지 않는다.

> 2026-10-03 현재: #328은 [PR #351](https://github.com/wrongstory/room-management-system-backend/pull/351)의 source `76e2780c0304a7336433cdd17e585610360785e3` → dev squash `3968e42967c8ad223661b7a3eb4ce200aabd2499`로 완료했다. 두 tree와 CI merge tree가 같고 required CI `37027527827` application/migration PASS·독립 QA98/100이다. 아래 Draft·후속 gate 표현은 과거 checkpoint다. #327은 이 dev/95 migrations에서 관리자 open 사건 목록을 구현 중인 후보이며 현재 source OpenAPI 목표는 132 paths·142 operations다. 신규 96번째 migration과 검증·운영 제외 범위는 [관리자 미퇴실 목록 계약](./CHECKOUT_INCIDENT_ADMIN_LIST.md)을 따른다. production/main/recovery·프런트 UI/UAT 완료를 뜻하지 않는다.

> #328 최신 gate(2026-10-03): 세션 만료·KST fixture 보완 후 local 개별 검증은 PASS다(Node859·Edge323·Python95·같은 migration SHA의21 upgrades·전체SQL4161·KST145·전체동시성·fresh95·advisors0·합성복구). 초기 전체 `db:test` FAIL과 원래 CI `37017832732`의 migration FAIL은 이력으로 보존한다. 최종 독립 QA·새 exact-head CI·dev 통합은 후속 gate이며 [PR #351](https://github.com/wrongstory/room-management-system-backend/pull/351)은 아직 Draft다. [상세 실행 기록](./ASSIGNMENT_SCHEDULE_SNAPSHOT.md#보완-후-local-개별-최종-검증)을 따른다.

## 2026-10-02 #328 일정 구현 후보와 #326 source/dev 완료

현재 선행 정본은 `dev@f34dca3746a1e553a773470aba13b55fa95bf816`/94 migrations다.
#326은 PR #350 source `2eb489c`와 dev squash의 tree 동일성, required CI `36987938462`
application/migration PASS·독립 QA98/100으로 source/dev 완료했다. 아래 #326의 후보·PENDING
표현은 당시 검증 이력으로 보존하며 현재 운영 배포 완료로 해석하지 않는다.

#328의 95번째 일정 snapshot 및 기존 카드 DTO 보강은 로컬 검증 완료 후보다.
Node 859·Edge 323·Python 95·SQL 4,152·21 upgrade·KST 145·전체 동시성·fresh 95·advisors 0건·
합성 백업 복구가 PASS다. 이 문서는 PR 생성 전 검증 시점 기록이며 최종 독립 QA·exact-head CI·
dev 통합 근거는 [Issue #328](https://github.com/wrongstory/room-management-system-backend/issues/328)의
연결 PR에서 확인한다. source/dev 완료와 운영 제공은 구분한다.
생성 계획·최초 통보 actual과 현재 actual 관찰을 분리하고, guest의 예정 체크인과 room-move
segment 도착을 구별한다. history/includeHistory는 통보 snapshot만 반환하며 현재 actual은 null이다.
legacy 누락은 unknown null이고 현재 예약/기본 시각/마감 역산으로 채우지 않는다.
조회 adapter가 처음 검증한 actor role을 RPC의 `p_expected_actor_role`로 묶고 마지막 최신
DB role과 달라지면 기존 403으로 닫는다. 이로써 처음 hydrate한 admin/maid 응답 형태를
다른 역할의 ownership 규칙으로 뒤늦게 허용하지 않는다. 신규 client role 권한 입력은 없다.
업무 authority/RLS·source 명령·수익·PIN·기한 정책은 변경하지 않는다. 다만 저장 두 테이블의
authenticated table-level SELECT를 pre95 명시 컬럼 SELECT로 좁혀 새 JSONB 원문과 내부 binding을
직접 노출하지 않는다. 기존 명시 컬럼/count/join은 유지하고 `SELECT *`/whole-row·새 컬럼 조회는
의도적으로 `42501`로 거부한다. service_role의 기존 table grant는 유지한다. 필드와 검증 gate는
[배정 일정 계약](./ASSIGNMENT_SCHEDULE_SNAPSHOT.md)을 따른다. main/production/recovery 및
전역 프런트 제품 snapshot은 그대로 두며 다음 기능 순서는 #328 → #327이다.

## 과거 2026-10-02 #326 구현 후보와 당시 선행 dev 기준

현재 선행 통합 기준은 `dev@f72c43d4ac9d8b5abc4e700dd38392cc01ba804a`의
93 migrations / OpenAPI 131 paths·141 operations다. #348의 수동 요청 취소 B안·PIN 제한 제거는
source/dev에 통합됐으며 운영 승격과 프런트 UAT는 별도다. #326의 94번째
`assignment_target_read_metadata` 및 기존 조회 DTO 보강은 아직 구현 후보로, 새로운 endpoint·
취소 정책·source write·역사 backfill을 추가하지 않는다. 현재 검증과 완료 gate는
[배정 대상 조회 계약](./ASSIGNMENT_TARGET_READ_METADATA.md)을 따른다.
`main@1780728a02144c0816565ba091e43a8b3e126c4f` 및 production/recovery는 변경하지 않는다.
이번 프런트 main/dev 대조는 #326 live consumer에 한정하며 아래 전역 제품 snapshot을 갱신하지 않는다.

## 2026-10-02 #305 source/dev 종료 감사 당시 기준

#306의 기한 비차단, #308의 지연 업무 보존·상대 역할 알림, #343의 컴플레인 미응답 주의는
각각 PR #307/#310, #340, #346으로 통합됐다. 당시 기능 dev 기준은
`4fe6c981ff8252a55ce707525d2e659ed9f2d0a0`이며 92 migrations / OpenAPI 131 paths·141 operations,
typed catalog 59 event family·42 public category다. #308/#343의 운영 승격은 완료하지 않았다.
정확한 승인 source/tree·CI·QA, 과거 실패와 별도 OPEN 범위는 [#305 종료 감사](./WORK_DEADLINE_CLOSURE.md)를 따른다.
아래 날짜별 후보·운영 snapshot은 해당 시점의 이력이며 현재 운영 재검증 결과가 아니다.
이 정합화는 프런트 제품 기준 commit·미확정 정책·API·migration을 변경하지 않는다.

## [확정] #305/#308 업무 기한은 권한 만료가 아님

예정 서비스일·dueAt 경과만으로 배정·시작·완료·제출을 차단하거나 기존 담당·배정·attempt를
종료하지 않는다. 아래 #28 자동 이월 및 #7B 미착수 만료 해소의 과거 계약보다 이 정책이 우선한다.
보안 session/PIN/lease/capability TTL, 실제 점유·퇴실 materialization, 현재 담당·CAS·terminal
검사는 유지한다. 지연 업무는 관리자 확인 알림 대상으로 관리한다.

#308의 아래 단계별 후보는 구현 이력이다. 최신 source/dev 완료 근거는 PR #340,
`dev@4d85458c5d0a900cf87f7318fcd9b2474c03a889`, required CI `36864792279`
application/migration PASS, 독립 QA98/100 및 승인 source/tree 동일성이다.
운영 반영을 뜻하지 않으며 #305의 컴플레인 미응답 알림도 PR #346으로 source/dev 완료했다.
아래 단계별 후보·당시 후속 설명은 PR #340 병합 전의 구현 이력이다.

- [과거 단계별 구현] #308 1차는 당일 배정의 dueAt 차단, 과거 통보 업무의 시작 차단,
  scheduler 자동 이월 및 `expire_scheduled` 명령을 제거한다. scheduler는 기술적 cursor로
  회전하며 한 번에 최대 100건을 검사한다. 원 업무 날짜·담당·snapshot은 보존한다.
- [과거 단계별 구현] #308 2차는 미완료 현장 청소의 최초 지연을 private typed 원장으로
  보존하고 활성 business admin에게 기존 알림함/typed outbox로 전달한다. target별 최초 1회,
  수신자별 최초 1회이며 10분 그룹 경계나 실행 actor 변경으로 중복되지 않는다.
  dueAt이 없는 업무는 서비스일 다음 날 KST 시작을 지연 표시 기준으로만 사용한다.
  현장 완료·업로드·제출·검수 대기에 새 검수 SLA를 만들지 않는다.
- [과거 단계] 상태 변경별 상호 알림, 과거 업무의 오늘 preview·현재 가능일 연결은
  아래 3차·4A/4B1/4B2 후보로 보완했다. 당시 남았던 전체 coverage·통합 gate는 PR #340으로 완료했다.
- [과거 단계별 구현] #308 4A는 Fastify/Edge 공유 순수 계산기에 한해 오늘 snapshot의 과거
  미배정 후보와 날짜별 고정 부하를 처리한다. 원 serviceDate·담당·sequence·snapshot은 바꾸지 않는다.
  계산용 날짜/sequence 정렬은 실행 우선순위가 아니며 새 단일 1–N로 과거 업무를 재번호화하지 않는다.
  4A 당시 DB snapshot·현재 목록·저장/통보·가능일 변경 보호는 후속 범위였으며, 아래 4B1을 포함해도 종단 기능 완료가 아니다.
- [과거 단계별 구현] #308 4B1은 89번째 append-only migration으로 KST 오늘 DB snapshot에
  원 날짜가 과거인 미완료 업무도 포함한다. 내일 계획에는 과거 attempt-0 후보를 복제하지 않는다.
  실제 수행 중인 교차 날짜 업무·원 snapshot 불일치·source/점유 충돌은 기존 guard를 유지한다.
  private 조회의 `sequenceReservations`는 현재 assignment의 날짜별 최대 점유 순번이며
  approved/cancelled target의 current row도 포함한다. 순수 계산기는 그 번호 뒤에 제안하고
  원 업무/담당/날짜/번호를 변경하지 않는다. 내부 점유 정보는 공개 응답에 넣지 않는다.
  4B1 당시 오늘 목록·저장/통보·오늘 가능일 보호는 후속이었다.
- [과거 단계별 구현] #308 4B2는 오늘 current 목록에 원 날짜가 과거인 미완료 assignment를 포함한다.
  내일·과거 날짜·includeHistory 조회 범위는 기존 exact-date다. 메이드 본인 통보 row를 RLS로 먼저
  제한하며 과거 approved/cancelled는 제외하고 오늘 terminal 카드는 호환 유지한다.
  90번째 append-only migration은 오늘 preflight/확정/잠금에 과거 draft를 포함하고 요청 오늘의
  최신 가능일을 사용한다. 항목별 serviceDate는 원 날짜, 최상위 serviceDate는 요청 계획일이다.
  불변 assignment.notified 감사의 정확한 assignment/revision/계획일을 근거로 오늘 가능일을 보호한다.
  기존 원 날짜 보호·실제 source/점유·CAS·멱등성·선택 부분집합 원자성은 유지하며 이력 backfill은 없다.
  목록/관련 이력은 count와 반환 수를 검사하며 기술 상한 초과·잘림은 일부 응답 대신 안전하게 실패한다.
  당시 후속이던 최신 dev/#320 진단 통합은 PR #340으로 완료했다. #320 실제 사례/UAT와 운영 배포는 별도다.
- 구현 후보는 source/운영 배포 완료 선언이 아니다. [진행 범위](./CLEANING_OVERDUE.md)를 따른다.

- [과거 단계별 구현] #308 6차는 전체 종료 감사에서 발견한 상대 역할 알림 3건을 보완한다.
  성공한 메이드 폭탄방·특이사항 신고는 업무관리자에게, 성공한 관리자 폭탄방 선판정은
  해당 불변 수행 회차의 메이드에게 즉시 informational 알림을 만든다. 단순 사진 업로드나
  조회 알림은 아니며 최종 검수·수익·입실 준비 상태를 변경하지 않는다. 기존 신고/판정과
  typed inbox/outbox는 같은 transaction이며 메모·사진 ID·raw payload는 복제하지 않는다.
  기존 수신자 상태·자기 push 제외·worker TTL을 유지하고 과거 신고/판정을 backfill하지 않는다.
  상세 검증/미완료 gate는 [상대 역할 알림 보완](./CLEANING_REPORT_NOTIFICATIONS.md)을 따른다.
  이 보완 당시 잔여였던 컴플레인 응답 지연 주의 알림은 별도 PR #346으로 source/dev 완료했다.

## #320 Preview 진단 보강 (정책 변경 없음)

2026-10-01 #308 5차는 `744662c`와 #320 후보 `ad91d2e`를 같은 source 브랜치에서
결합했고 당시 `origin/dev@e19f81f`는 변경하지 않았다. 이 진단 계약은 이후 PR #340으로 dev에 통합됐다.
날짜별 원 슬롯·과거 업무 보존 기준의 진단 보강이며 운영 배포·#320 실제 신고 원인 확정은 아니다.

- [현재 구현 — dev 통합 PR #340] source는 기존 미배정 reason을 유지하며 상세 reasonCodes와 동일 snapshot의 후보/고정 업무 진단을 추가한다. 운영 배포 완료가 아니다.
- [현재 구현 — dev 통합 PR #340] 재청소 원담당자·고정 배정·실제 source/점유 검사는 유지한다. 예정 기한 경과는 위 #305/#308 정책에 따라 권한 만료가 아니며 진단만으로 제약을 우회하지 않는다.
- Preview UI만 프런트 dev@09ed28446a4fd43919cddb29ebe442b848548ab8과 대조했다. 제품 전체 기준 갱신이 아니다.
- 실제 신고의 서비스일/당시 응답은 미확인이다. 상세 의미·프런트 한국어 문구 매핑 필요 사항은 [ASSIGNMENT_PREVIEW.md](./ASSIGNMENT_PREVIEW.md)를 따른다.

## 2026-09-28 사용자 확정: 사진·이력·주급 개편

이 절은 아래의 구역별 사진 정책보다 우선한다. 운영 반영 상태는 `docs/RELEASE_V0.7.0.md`에서 별도로 기록한다.

이번 프런트 대조 기준은 `makee-ham/room-management-system`의 `dev@600eb30d7519033ea4da7f3a4833b61941ff68d8`(PR #196)이다. 아래 이전 snapshot은 과거 검토 기록으로 보존한다.

- [확정] 새 청소는 객실 타입/침대/싱크대 구분 없이 일반 사진 1~20장을 필수 제출한다. 폭탄방과 특이사항 증빙은 별도이며 일반 사진을 대신할 수 없다.
- [현재 구현] v9 이상 신규 템플릿은 `cleaning-proof`(필수 20), `bomb-proof`(선택 10), `issue-proof`(선택 10) 컬렉션이다. 기존 시작·업로드·제출 이력은 보존하고, 아직 시작/업로드하지 않은 작업만 migration receipt를 남겨 새 계약으로 전환한다.
- [확정] 관리자와 실제 수행자는 최근 7일 목록에서 제출 내용과 사진을 조회한다. 일반 사진의 검수 결정 후 168시간 보존 및 별도 사건 증빙 보존 계약은 유지한다. 감사·지급 원장을 7일 뒤 삭제하지 않는다.
- [현재 구현] 메이드 특이사항은 메모+별도 증빙을 immutable 신고로 저장하며 관리자 검수/청소 이력에서 조회한다. 객실 배정 차단 여부를 메이드가 임의 지정할 수 없다.
- [현재 구현] 주급 응답에 해당 작업 주의 확정 적립액, 통보 업무 포함 예상액, 검수 대기액/건수를 추가한다. 지급 잠금액·조정·이월·수익 원장은 변경하지 않는다. 미래 예정금액은 확정 지급액이 아니다.
- [확정] 현재 주차의 주급 목록·산출 상세는 조회할 수 있다. 실제 지급 시작·상계 명령에는 기존 종료 주차 제한을 유지한다. 미래 주차·타 메이드 조회는 허용하지 않는다.
- [확정] 이번 요청은 프런트와 백엔드 변경 및 운영 배포를 포함한다. 운영 데이터 확인 결과 기존 승인 제출이 존재하므로 해당 제출과 원본 사진을 보존한다.

이 문서는 프런트엔드 저장소, 과거 대화, 현장 설명을 볼 수 없는 백엔드 담당 AI가 제품 의도를 추측하지 않고 구현하도록 만든 **저장소 내부 제품 계약**이다.

검토 기준:

- Issue #245 v0.5.1 hotfix가 도입한 bookability `guestCount` 생략/`null` 계약과 예약 create/change의 인원 필수 계약은 이후 릴리스에서도 유지한다. 당시 78번째 migration / 128 paths / 138 operations snapshot은 현재 운영 기준이 아니라 과거 통합 이력이다.
- 2026-09-26 KST 배포 전 기준 운영 Git 정본은 `main@65905ff386e642d926a76576884c1f9a4f24f169`이고 최신 기능 통합 지점은 `dev@ab185af2343644a5a2aec85962eb5272243844c4`다. 마지막으로 검증된 production runtime은 83 migrations(head `maid_pin_immediate_reveal`), `api` ACTIVE v34, OpenAPI `0.5.1` 129 paths / 139 operations다. v0.6.5 후보는 기존 83개를 수정하지 않은 84번째 `complaint_deadlines_non_blocking` 한 건만 pending으로 추가한다. release/main 병합과 production 적용 전에는 이 후보를 운영 사용 가능으로 표시하지 않으며, 79~83번을 재적용하거나 migration history를 강제 보정하지 않는다.
- Issue #256 source는 스마트폰 JPEG/WebP/HEIC/HEIF 원본을 최대 5MiB·12MP/5000px 안에서 검증하고 EXIF 방향·메타데이터를 제거해 300KiB 이하 JPEG/WebP 저장본으로 정규화한다. 원본은 저장하지 않는다. `main`/`dev` 통합과 운영 배포 완료를 구분하며 Edge/Pages/프런트 제한 해제·실제 휴대폰 UAT 전에는 운영 사용 완료로 표시하지 않는다.
- Issue #169의 초기 4자리 PIN 자동 생성·관리자 제한 열람·물리 확인 계약은 PR #219로 `dev`에 통합되고 PR #221로 `main`에 승격됐다. production DB/API source에도 포함됐지만 실제 PIN bootstrap·물리 확인 mutation은 별도 운영 승인 전까지 미실행이다.
- Issue #229/#231/#236/#228은 `dev@49214bb67f2cf346178bc12321948a810e050234`에서 v0.5.0 후보를 구성했고 이후 `main`/production에 승격됐다. 이 backport 후보는 해당 dev-only 이력과 v0.5.0 snapshot을 보존하면서 #245 계약만 추가한다.
- 프런트엔드 정본 저장소: `wrongstory/room-management-system`
- 프런트엔드 제품·운영 연결 snapshot: `dev@165fed2d62a763d64ac62539e1475c1b3e42868f` (`기능: 운영 API 연결을 완성하라`).
- 프런트엔드 현재 원격 `main`: `afeb0898879bf8d381ee2e218938dc3160fd6ac0`. 별도 영향 대조 전에는 위 snapshot의 후속 정본으로 자동 승격하지 않는다.
- 기준일: 2026-09-23 KST

프런트엔드는 단일 HTML 중심의 고충실도 업무 시뮬레이터이며 기준 snapshot은 운영 API를 실제 소비한다. 화면 객체, fixture, dead code를 그대로 실제 API나 테이블로 옮기지 않는다.

---

## 1. 읽는 법과 정책 우선순위

요구사항이 충돌할 때 다음 순서로 판단한다.

1. 현재 작업에서 사용자가 명시한 결정
2. 이 문서의 `[확정]` 항목
3. 이 문서가 인용한 최신 프런트엔드 정본 정책
4. `docs/ERD.md`, `docs/room-management-system.dbml`, `docs/ARCHITECTURE.md`의 설계 초안
5. `docs/PROJECT_ANALYSIS.md`의 분석 snapshot
6. 현재 migration과 구현 코드

현재 SQL이나 API가 이 문서와 다르면 **코드가 곧 정책이라는 뜻이 아니다.** 차이를 기술 부채로 기록하고, 기존 운영 데이터에 미칠 영향을 확인한 migration으로 고친다.

이 가이드는 아래 프런트엔드의 고정 정책 snapshot과 최신 상호작용 snapshot을 함께 참조하는 저장소 내부 정본이다. 같은 snapshot의 인용 문서와 `[확정]` 문장이 충돌하면 위 순위를 기계적으로 적용해 가이드 문장을 정당화하지 않는다. 가이드 오류 또는 아직 해소되지 않은 기획 충돌로 기록하고, 되돌리기 어려운 구현은 수정·질문 전까지 멈춘다. ERD/DBML은 `review draft`이므로 이 가이드와 reconciliation되기 전에는 목표 계약이나 완성 체크리스트로 사용하지 않는다.

### 고정한 프런트엔드 근거

| 범위 | 고정 문서 |
|---|---|
| 객실 PIN·사진 이력 | [`DOCS/19`](https://github.com/wrongstory/room-management-system/blob/165fed2d62a763d64ac62539e1475c1b3e42868f/DOCS/19_ROOM_PIN_SHEET_CLEANING_HISTORY_DECISIONS.md) |
| 가능일·배정·이월·폭탄방·주급 | [`DOCS/16`](https://github.com/wrongstory/room-management-system/blob/165fed2d62a763d64ac62539e1475c1b3e42868f/DOCS/16_WEEKLY_AVAILABILITY_ASSIGNMENT_POLICY.md) |
| 객실 마스터·점유·장기 투숙 | [`DOCS/17`](https://github.com/wrongstory/room-management-system/blob/165fed2d62a763d64ac62539e1475c1b3e42868f/DOCS/17_ROOM_CATALOG_LONG_STAY_DECISIONS.md) |
| 전체 도메인 안전 규칙 | [`FINAL_UX_AUDIT`](https://github.com/wrongstory/room-management-system/blob/165fed2d62a763d64ac62539e1475c1b3e42868f/DOCS/FINAL_UX_AUDIT.md) |
| 클릭형 와이어프레임 인계 | [`DOCS/14`](https://github.com/wrongstory/room-management-system/blob/165fed2d62a763d64ac62539e1475c1b3e42868f/DOCS/14_CLICKABLE_WIREFRAME_HANDOFF.md) |
| 예약·객실 이동 | [`DOCS/24`](https://github.com/wrongstory/room-management-system/blob/165fed2d62a763d64ac62539e1475c1b3e42868f/DOCS/24_RESERVATION_ARRIVAL_ROOM_MOVE_BACKEND_HANDOFF.md) |
| 청소 API 연동 | [`DOCS/23`](https://github.com/wrongstory/room-management-system/blob/165fed2d62a763d64ac62539e1475c1b3e42868f/DOCS/23_CLEANING_API_INTEGRATION.md) |
| 운영 API·PWA 연동 | [`DOCS/21`](https://github.com/wrongstory/room-management-system/blob/165fed2d62a763d64ac62539e1475c1b3e42868f/DOCS/21_PRODUCTION_API_PWA_INTEGRATION.md) |
| 상호작용 설명 | [`WIREFRAME/README`](https://github.com/wrongstory/room-management-system/blob/165fed2d62a763d64ac62539e1475c1b3e42868f/WIREFRAME/README.md) |
| 상호작용 QA | [`WIREFRAME/QA`](https://github.com/wrongstory/room-management-system/blob/165fed2d62a763d64ac62539e1475c1b3e42868f/WIREFRAME/QA.md) |
| 상호작용 source | [`WIREFRAME/index.html`](https://github.com/wrongstory/room-management-system/blob/165fed2d62a763d64ac62539e1475c1b3e42868f/WIREFRAME/index.html) |
| 와이어프레임 작업 인계 | [`WIREFRAME_TASK_PROMPT`](https://github.com/wrongstory/room-management-system/blob/165fed2d62a763d64ac62539e1475c1b3e42868f/DOCS/WIREFRAME_TASK_PROMPT.md) |

이 snapshot 안의 충돌 우선순위는 `현재 사용자의 명시적 결정 → DOCS/19 객실 PIN·청소 사진 → DOCS/16 배정 → DOCS/17 객실·점유 → FINAL_UX_AUDIT → DOCS/24 예약·객실 이동 → 나머지 최신 인계 문서 → 과거 백엔드 가정`이다. 따라서 `DOCS/14` 등에 남은 `availableFrom` 이후 PIN 접근 문구는 DOCS/19와 2026-09-17 사용자 결정으로 대체한다.

2026-09-17 재대조 결과, `dev@165fed2`가 이번 백엔드 정합화의 exact 프런트 snapshot이다. 객실 대표 상태와 체크인 전·투숙 중 객실 이동은 백엔드 `dev`에 이미 구현돼 중복 개발하지 않는다. 사진 보존은 Issue #9 Stage 1의 63번째 append-only migration/API 후보에서 아래 확정 계약을 구현하며, source/dev 통합과 production Google/Cron 활성화는 별도 gate다. maid PIN 접근 수명주기는 별도 후속이다. 자세한 해결/미해결 표는 [프런트엔드 계약 snapshot](./FRONTEND_CONTRACT_SNAPSHOT.md)을 따른다.

현재 사용자는 과거의 “모든 사진을 업로드 후 7일에 삭제” 결정을 대체했다. 청소 제출 사진은 최종 검사 결정 전 보존하고 결정 시각부터 정확히 168시간 뒤 삭제한다. 이슈·컴플레인·중단/동기화 충돌 증빙은 해결·종결 후 180일, 진짜 orphan은 업로드 후 30일이다. 이미 삭제된 원본을 복구됐다고 표시하지 않으며 metadata는 영구 보존한다.

프런트엔드 기준 commit을 바꾸면 관련 범위의 가이드, 알려진 충돌, 테스트 계약을 같은 PR에서 다시 대조한다.

표시의 의미:

- `[확정]`: 구현해도 되는 제품 규칙
- `[미확정]`: 사용자의 결정 없이 한쪽으로 고정하면 안 되는 규칙
- `[데모]`: 화면 검증용 값이며 운영 seed나 불변식으로 사용하면 안 됨
- `[운영 입력값]`: 특정 시점의 현장 상태다. 제품 로직에 하드코딩하지 않고 운영자 확인 뒤 데이터로 넣음
- `[구현 원칙]`: 사용자 화면 정책이 아니라 보안·정합성을 위한 서버 설계 기준
- `[현재 채택안]`: 구현 방향은 잡혀 있지만 운영 계정·비용·공급자 같은 배포 전제가 아직 남아 있음
- `[현재 구현]`: 이미 존재한다는 뜻일 뿐, 올바른 최종 설계라는 뜻은 아님

### AI가 추측하면 안 되는 경우

- `[미확정]` 항목을 DB 제약, 영구삭제 정책, 외부 API 계약으로 고정하려는 경우
- 프런트 문서와 이 문서가 충돌하는데 현재 사용자의 새 결정이 없는 경우
- 실제 금액, 계정, PIN, 예약, 점유, 사진, 송금 결과가 필요한 경우
- 외부 OTA/PMS, 도어락, Google Drive, 푸시, 송금이 연결됐다고 가정해야 하는 경우

이때는 구현을 멈출 범위를 최소화하고, 필요한 선택지만 구체적으로 질문한다. 되돌릴 수 없는 삭제나 정산은 추측으로 진행하지 않는다.

---

## 2. 제품 한눈에 보기

CASTLE THE ART 객실관리 시스템은 숙소 내부 직원용 앱이다.

### 사용자 역할

- **개발자**: 단일 bootstrap 계정으로 관리자·메이드 계정을 관리한다. 일반 객실·예약·배정 업무 권한은 갖지 않으며 역할·상태를 변경할 수 없다.
- **관리자**: 객실 기준정보·예약·운영 차단·청소 대상·메이드 가능일·배정/순서·통보·검수·계정·주급·감사 이력을 관리한다.
- **메이드**: 본인에게 통보된 작업, 본인 가능일, 본인 수행 회차·사진·제출·검수 결과·수익/주급만 본다.

현재 제품 역할은 단일 최상위 `developer`, 복수 `admin`, 복수 `maid`다. developer는 로그인 ID `admin`으로 빈 시스템에서 한 번만 bootstrap하며 일반 계정 명령으로 생성·강등·비활성화할 수 없다. admin과 maid의 역할 변경 이력과 마지막 활성 관리자 보호가 필요하다.

### 제품이 해결하는 흐름

1. 예약과 실제 점유를 파악한다.
2. 예약 퇴실, 투숙 중 요청, 관리자 직접 요청으로 청소 의무를 만든다.
3. 메이드가 제출한 주간 가능일을 바탕으로 관리자가 오늘/내일 담당과 1–N 순서를 정해 통보한다.
4. 메이드는 본인 작업을 시작하고 필수 사진과 현장 정보를 제출한다.
5. 관리자는 `검수 대상 목록`에서 제출을 승인 또는 반려한다.
6. 승인 결과로 불변 수익을 만들고 주차별 지급을 처리한다.
7. 모든 중요한 변경은 알림과 삭제 불가 감사 이력으로 남긴다.

### 이 제품이 아닌 것

- 고객용 예약 사이트가 아니다.
- OTA/PMS, 실제 도어락, 은행 송금이 현재 연결된 시스템이 아니다.
- 프런트 fixture의 사람·예약·PIN·사진·급여를 실제 운영 데이터로 보는 시스템이 아니다.
- 객실 상태를 하나의 enum으로 덮어쓰는 단순 칸반 앱이 아니다.

---

## 3. 기준정보와 운영값 경계

### `[확정]` 객실 마스터

- 객실은 총 121실이다.
- 타입별 객실 수는 22 / 51 / 13 / 35실이다.
- 엘리베이터 구역은 A 33실 / B 29실 / C 59실이다.
- 객실 번호는 사람이 보는 안정적인 업무키다. 내부 PK는 별도 불변 UUID를 사용한다.
- 타입이나 엘리베이터가 바뀌어도 과거 작업 snapshot은 바뀌지 않는다.

| code | 표시명 | 객실 수 | 기본 청소요금 | 퇴실 청소 사진 슬롯 |
|---|---|---:|---:|---:|
| `standard` | 스탠다드 더블 로프트 | 22 | 16,000원 | v8+: 9개(필수 8 + 선택 1) |
| `premium` | 프리미어 더블 로프트 | 51 | 20,000원 | v8+: 10개(필수 9 + 선택 1) |
| `oceanPremium` | 파셜 오션뷰 프리미어 더블 로프트 | 13 | 20,000원 | v8+: 12개(필수 11 + 선택 1) |
| `oceanFamily` | 파셜 오션뷰 패밀리 투룸 로프트 | 35 | 30,000원 | v8+: 14개(필수 13 + 선택 1) |

객실별 타입·구역의 전체 매핑은 migration seed가 현재 정본과 일치한다. 사람이 읽는 표시명은 바뀔 수 있으므로 code와 이력을 기준으로 연결한다.
사진 슬롯 표는 2026-09-16 Decision #179의 A안을 반영한다. 기존 publisher가 만든 `maxPhotos` 없는 pre-A template/snapshot은 version이 v7보다 높아도 10/11/13/15개 계약으로 계속 유효하며 backfill하지 않는다.

### `[확정 — 2026-09-21 #236]` 객실 인원 기준과 개발자 카탈로그

- `room_types.default_guest_count`와 `max_guest_count`를 API의 `baseOccupancy`와 `maxOccupancy`로 공개한다. 두 값은 1 이상의 정수이며 `baseOccupancy <= maxOccupancy`다.
- 예약 가능 미리보기의 `guestCount`는 선택값이다. 생략/null이면 임의 인원 기본값을 넣지 않고 기간 bookability만 계산하며, 양의 정수이면 최신 `maxOccupancy`를 함께 검사한다. 예약 생성·일정 변경의 `guestCount`는 계속 필수이고 최신 `maxOccupancy`를 DB에서 다시 확인한다. 초과 요청은 `GUEST_COUNT_EXCEEDS_ROOM_TYPE_CAPACITY`로 거부하고 기존 예약을 자동 변경하지 않는다.
- 현재 DB에 저장된 인원 값은 그대로 보존한다. 화면 예시 숫자를 새 production 기준값이나 backfill 값으로 승격하지 않는다.
- [운영 입력 확인 — 2026-10-25 #14] 사용자가 현행 기본/최대 인원 standard2/2, premium2/3, oceanFamily4/6, oceanPremium2/4가 맞다고 확인했다. 현행 값을 유지하며 새 seed/backfill이나 영구 상수로 고정하지 않는다. 이후 변경은 다음 developer preview/commit 절차를 따른다.
- 객실 유형 인원 변경은 singleton developer만 수행한다. 먼저 5분 유효 impact preview를 받고, 동일 fingerprint와 room-type CAS version, source-controlled reason code, Idempotency-Key로 확정한다. 새 최대 인원을 초과하는 활성 예약이 있으면 확정하지 않는다.
- 객실 추가는 숫자 문자열 room number, 활성 객실 유형, 최신 객실 유형 version을 요구한다. 새 객실은 `verification_required`로 시작한다.
- 객실 제거는 hard delete가 아니라 versioned inactive 전이다. 현재 점유, 활성·미래 예약, 진행 중 청소, PIN 변경, 미해결 운영 업무가 있으면 preview/commit이 막히며 과거 예약·청소·감사 이력은 유지한다.

### `[확정]` 기본 운영 시각

- 기본 체크인: 16:00 KST
- 기본 체크아웃: 11:00 KST
- 얼리 체크인과 레이트 체크아웃은 별도 boolean 상태가 아니라 예약에 저장된 실제 예정 시각과 기본 시각의 차이로 계산한다.
- DB instant는 `timestamptz`로 저장하고 API는 RFC 3339 offset을 사용한다.
- `service_date`, `week_start`처럼 업무상 날짜인 값은 `Asia/Seoul`에서 계산한다. 주차 시작은 월요일이다.

### `[확정]` 객실 차단·촛불 규칙

- 촛불이 1개라도 남아 있으면 고객 배정과 체크인을 막는다.
- 촛불 전량 회수 뒤 활성 관리자 또는 활성 메이드가 0개로 변경하면 촛불 차단이 풀린다. #330 사용자 결정에 따라 다른 메이드도 감소·초기화할 수 있다.
- 청소 검수 승인이 촛불 수량을 자동으로 0으로 만들지 않는다. 수량 조정은 승인 이후에도 독립적인 객실 event로 기록한다.
- 특정 객실의 청소·고객 배정 제외는 `room_number` 조건문이 아니라 유효기간·사유·행위자·해제 이력이 있는 객실 운영 차단 데이터로 표현한다.

### `[운영 입력값]` 608호

과거 운영 설명에는 608호를 청소·고객 배정에서 제외한다는 내용이 있었지만 프런트 최종 감사는 608호 전용 제품 규칙을 제거했다. 따라서 608호를 영구 invariant나 migration seed로 넣지 않는다. 실제 운영 개시 시점에 차단이 여전히 유효한지 관리자가 확인한 뒤 일반 객실 운영 차단 record로만 입력한다.

2026-10-25 사용자는 현재 차단을 유지하고 나중에 직접 해제한다고 확인했다. 자동 해제나 별도 608호 전용 권한을 추가하지 않는다. 같은 시점의 자료는 시험·개발용이며 관리자·메이드 기기는 우선 갤럭시, PIN 시트 동기화는 현재 미사용·운영 시 사용 예정으로 확인됐다. 이는 현재 현장 사실이며 실제 기기 검증·DB lifecycle 전환·시트 쓰기 완료를 뜻하지 않는다.

### `[데모/변동 가능]` 운영 상태

다음 값은 schema 불변식이 아니다.

- 최초 투숙 11실
- 762호 `정보 확인 필요`
- 메이드 9명과 이름
- 샘플 예약, 점유, 청소 단계, PIN, 사진, 폭탄방 판정, 수익, 지급 이력
- 폐기 전 화면에 있던 타입별 예상 청소시간 55 / 65 / 70 / 80분
- 화면 예시의 기본/최대 숙박 인원 2/2, 2/3, 2/4, 4/6

121실 마스터와 확정된 타입·구역·단가는 검증된 초기 기준정보로 반입할 수 있다. 반면 인명·PIN·사진·예약·청소·폭탄방·수익·지급 fixture는 production 반입을 금지한다. 최초 투숙 11실과 762호 상태도 배포 시점의 운영자 확인 없이 production seed로 넣지 않는다. #236 이후 예약은 DB에 이미 저장된 최신 최대 인원을 집행하지만 위 예시 숫자를 새 기준값으로 backfill하지 않는다. 예상시간 정책은 폐기됐으며 확정 전 배정 용량 계산의 입력으로 사용하지 않는다.

---

## 4. 상태 모델: 한 개의 `status`로 합치지 않는다

화면의 주 상태는 여러 원장의 projection이다. 다음 축을 독립적으로 보존한다.

| 축 | 예시 | 정본 원장 |
|---|---|---|
| 예약 일정 | 입실 전, 유효, 취소, 종료 | reservation + schedule revision |
| 점유 | 투숙 중, 공실 | 예약 + 실제 체크아웃/점유 보정 event |
| 청소 의무 | 없음, 퇴실, 연박, 추가, 재청소 | cleaning target/obligation |
| 배정 | 미배정, 저장 전, 통보, 변경 통보, 취소 | assignment revision |
| 수행 | 예정, 진행 중, 현장 완료, 중단, 종결 | attempt |
| 미디어 | 미촬영, 업로드 중, 실패, 완료 | photo slot/upload |
| 제출 | 초안, 검수 요청됨, 대체됨 | immutable submission version + current pointer |
| 검수 | 미결, 승인, 반려 | inspection decision |
| 고객 배정 준비 | 가능, 불가 | 점유·청소·촛불·이슈·운영 차단의 projection |
| 지급 | OPEN, PAYING, CHECK, PAID | payroll cycle + event |

DB에는 카드 색이나 최종 표시 문자열을 원본 상태로 저장하지 않는다. 조회 view 또는 projection service가 축을 조합한다. 정책 우선순위가 바뀌어도 원본 이력은 그대로 남아야 한다.

### `[확정]` 백엔드 projection / `[확정 — 2026-09-16]` 현재 객실 대표 표현

백엔드는 기존 `reservation_phase`, `occupied`, `cleaning_required`, `allocation_blocked`, `allocation_ready`와 사유를 호환 유지하고, #187 Phase A에서 `occupancy_status`, `reservation_lifecycle`, `readiness_status`, `primary_display_status`를 독립 projection 축으로 추가한다. 오늘 LIVE 조회는 서버 시각을 한 번만 캡처하며 `server_time`은 `evaluated_at`과 정확히 같다. #318 날짜 조회에서 `server_time`은 실제 응답 계산 시각, `evaluated_at`은 과거 KST 영업일 종료 또는 미래 영업일 시작 시각이므로 서로 다를 수 있다. 현재 일정은 `[check_in_at, check_out_at)` 반개구간이고 실제 active occupancy도 `OCCUPIED`다. current가 없으면 가장 이른 미래 active 예약의 KST 체크인 날짜가 오늘이면 `ARRIVAL_PENDING`, 내일이면 `RESERVATION_PRESENT`, 모레 이후이면 `FUTURE`, 예약이 없으면 `NONE`이다. 현재가 있어도 별도의 `next_reservation_id`, `next_check_in_at`, `next_check_out_at`에는 가장 이른 미래 active 예약을 반환할 수 있다.

`primary_display_status` 우선순위는 `BLOCKED → OCCUPIED → ARRIVAL_PENDING → RESERVATION_PRESENT → CLEANING_REQUIRED → READY`다. `BLOCKED`는 청소 외 실제 운영·입실·데이터 차단이 있을 때만 사용하고, 청소만으로 만들지 않는다. `FUTURE`는 현재 readiness 대표 상태를 유지한다. `blocking_reason_codes`와 `readiness_reason_codes`는 분리하며, `PIN_MISMATCH`와 `PIN_UNCONFIGURED`는 current check-in의 readiness 사유로만 노출하고 예약 bookability 차단으로 사용하지 않는다. 이 값들은 저장된 단일 상태가 아니라 동일 snapshot에서 계산한 표시 projection이며, 기존 reason/PIN 경고도 보존한다.

객실 예약·준비 판단은 세 축을 합치지 않는다. `intervalBookable`은 요청한 미래 반개구간 또는 종료 미정 시작점 이후의 예약 가능성, `readinessStatus`/`checkInReady`는 현재 체크인·배정 준비, `pinSyncStatus`는 현재 PIN 동기화 상태다. 통합된 `dev`는 #196 일반 예약 bookability preview와 bounded from/to/cursor 범위 조회까지 제공한다. Issue #200 작업 브랜치는 같은 경로에 `long_stay`와 nullable checkout 의미를 더하는 source 후보다. `allocation_ready`를 그 대체값으로 사용하지 않는다. 미래 기간은 예약 가능하면서 현재 체크인 준비는 불가할 수 있으며, preview 결과는 commit 성공 보장이 아니다.

`allocation_ready`는 현재 시각의 전체 배정 준비 여부다. canonical stay segment가 평가 시각을 `[startsAt,endsAt)`로 포함하지 않는 공실이고, 현재 preparation/청소 의무와 PIN/current-check-in readiness 경고가 없으며, 촛불 0·운영 정상·미해결 입실 차단 이슈 없음·기준정보 확인 완료를 모두 만족할 때만 true다. `allocation_blocked`는 이 중 객실 문제 축인 `CANDLE_PRESENT`, `OPERATION_BLOCKED`, `ROOM_ISSUE_BLOCKED`, `DATA_UNCONFIRMED`만 뜻하며 `OCCUPIED`, `RESERVATION_CURRENT`, `CLEANING_REQUIRED`는 단독으로 blocked를 만들지 않는다. 실제 조기 checkout 또는 관리자 보정으로 segment end가 닫히면 그 instant부터 occupied는 false이고, null end 장기투숙은 명시 종료 전까지 true다. `pin_sync_status`는 별도 경고 축이며 `unconfigured` 또는 `mismatch`만으로 예약 생성·변경·배정 또는 현재 담당 메이드의 PIN 조회를 막지 않는다. 실제 체크인 전이와 물리 PIN 변경 완료 판단은 current PIN이 `verified`가 될 때까지 fail-closed한다. 미래 예약의 pending preparation obligation과 private planned checkout target은 현재 `cleaning_required`를 활성화하지 않으며, 실제 checkout으로 current target이 materialize됐거나 현재 실행 가능한 비-checkout 청소가 있을 때만 현재 청소 축에 반영한다.

관리자의 점유 상태 보정은 `primary_display_status`나 복합 status를 직접 저장하지 않는다. `POST /v1/rooms/{roomId}/occupancy-corrections`가 예약 ID, 목표 `occupied`, 과거/현재 `effectiveAt`, room CAS version, source-controlled reason과 Idempotency-Key를 받아 canonical segment를 retire/successor append하고 private correction 원장·safe occupancy event·audit·receipt를 같은 transaction에 남긴다. `occupied=true` 복원은 그 effectiveAt을 포함하는 **동일 객실의 기존 segment lineage**가 있을 때만 허용하며, successor는 source segment의 실제 종료 경계(다음 room-move 시각 포함), source reservation, `move_event_id`를 그대로 보존한다. 그러므로 과거 A 구간 복원은 이후 B의 active segment를 침범하지 않고, lineage 경계 밖이나 다른 객실을 대상으로 한 복원은 `OCCUPANCY_CORRECTION_ROOM_MISMATCH`로 거부한다. A 객실을 vacant로 닫은 뒤 B 객실에서 occupied로 복원하는 요청도 정식 #187 room-move 원장을 우회하므로 같은 오류로 거부한다. segment 시작과 같은 vacant 보정은 zero-length successor 없이 전체 segment를 retire한다. active/password-complete business admin만 허용하고 maid/developer는 거부한다.

관리자가 카드의 `BLOCKED | OCCUPIED | ARRIVAL_PENDING | RESERVATION_PRESENT | CLEANING_REQUIRED | READY` 표시 분류를 객실별로 강제 조정할 때는 `POST /v1/rooms/{roomId}/display-status-overrides`를 사용한다. 이 명령은 source-controlled enum, room CAS, Idempotency-Key, reason, append-only override/audit를 남기며 `null`로 현재 override를 해제한다. 응답 projection은 원장에서 계산한 `canonical_primary_display_status`, 현재 `display_status_override`, 둘을 합친 `primary_display_status`를 함께 제공한다. override는 표시/운영 분류일 뿐 예약·stay·점유·청소·readiness·bookability를 만들거나 지우지 않는다. 특히 `BLOCKED` 표시 override만으로 실제 고객 배정이 차단되지 않으며, 실제 차단은 기존 operation-block/issue/candle/data-status command로 원인을 기록해야 한다.

---

## 5. 예약과 점유

### `[확정]` 예약

- 한 객실은 안정적인 ID를 가진 여러 예약을 가질 수 있다.
- 활성 예약 구간은 `[check_in_at, check_out_at)` 반개구간이며 서로 겹치지 않는다.
- 앞 예약의 체크아웃과 다음 예약의 체크인은 같은 instant여도 겹침이 아니다.
- 예약 생성·변경은 유형별 기간과 기존 분 단위 정밀도를 서버가 검증한다. `standard` 및 종료가 확정된 `long_stay`의 최소 1박 조건은 유지한다. 객실 타입별 인원 제한은 운영값이 확정된 뒤에만 production 거부 조건으로 사용한다.
- **[확정 — 2026-12-10 사용자 요청 / source 후보]** 같은 한국 날짜에서 `checkOutAt > checkInAt`인 대실을 `reservationType=day_use`로 등록·변경한다. 두 시각은 필수이며 4시간 고정·최소 이용시간을 추가하지 않는다. 실제 시간의 반개구간 겹침, 기존 권한·CAS·멱등성·준비 판정은 유지한다. 각 예약의 계획 checkout target을 퇴실 때 재사용하고, 같은 객실·날짜의 다른 예약 및 청소 회차는 독립 ID로 보존한다. 새 유형은 기존 예약을 일괄 재분류하지 않으며 생성 후 유형 변경도 계속 금지한다. 일반 숙박의 얼리/레이트 표시를 대실에 적용하지 않는다. API 및 프런트 인계와 `Full DB NOT RUN` 상태는 [대실 계약](./DAY_USE_RESERVATIONS_20261210.md)을 따른다.
- **[확정 — 2026-12-09, #682]** 관리자는 예정 체크인 시각이 지났어도 실제 입실·퇴실 기록이 없는 활성 예약을 취소할 수 있다. 서버는 취소와 자동 입실을 같은 예약 잠금 아래에서 처리하며, 먼저 처리된 결과를 기준으로 최신 버전·실제 투숙 상태·연결 청소를 확인한다. 예약 취소는 사유를 남기는 soft cancel이다. 실제 입실한 예약은 퇴실 절차를 따르며, 예약·청소·감사 이력은 보존한다.
- 예약 변경은 연결된 청소 일정, 이미 통보한 담당 snapshot, PIN 접근, 진행 중 attempt의 영향을 같은 command에서 재검증한다.
- 각 예약은 해당 체크아웃의 비공개 퇴실 청소 의무를 정확히 하나 가진다. 재시도해도 중복 생성하지 않는다.
- **#1/#4/#26/#28 확정 보강:** 예약 저장 transaction에서 배정용 checkout target도 정확히 하나 생성하고 `planned_cleaning_target_id`로 연결한다. 비공개 의무의 lifecycle과 배정 계획은 별개 축이다. `private` 의무의 `current_cleaning_target_id`는 계속 null이며, 계획 target 때문에 점유·입실 준비·cleaning_required를 활성화하지 않는다.
- 미래 계획은 예약 active·actual checkout 없음·예정 checkout/접근 시각/서비스 날짜/snapshot 일치 조건에서 오늘/내일 draft 저장과 통보가 가능하다. 실제 checkout 전 attempt 생성, PIN 발급·공개, 현장 시작은 금지한다.
- 예정/수동 checkout은 기존 planned identity를 current로 승격하고 의무를 materialized로 만든다. target·최초 서비스 날짜·요금/템플릿/객실 생성 snapshot은 보존한다. 조기 수동 checkout은 schedule 및 현재 담당 revision과 변경 통보를 추가하며 attempt를 미리 만들지 않는다.
- 예약 일정 변경 시 미배정 계획은 schedule CAS/revision으로 갱신한다. 미통보 draft의 기존 snapshot은 보존하여 stale로 만들고 재저장해야 통보할 수 있다. 통보된 계획은 암묵 변경하지 않고 explicit replan을 요구한다. 예약 취소는 target soft cancel, current assignment 종료, 통보 이력이 있으면 회수 알림/outbox를 원자적으로 추가한다.
- **#73 확정 보강:** 예약·비공개 checkout 의무·planned target의 객실 복합 FK는 command transaction 안의 일시적인 update 순서만 허용하도록 `DEFERRABLE INITIALLY DEFERRED`로 맞추고 commit에서 정확히 같은 `(reservation_id, room_id)`를 다시 강제한다. 제약을 끄거나 target을 복제하지 않는다. 미배정 또는 미통보 draft만 같은 planned identity로 객실 이동할 수 있고 draft는 stale이 된다. 현재 notified 계획은 explicit replan 전 변경을 거부하며, 실제 check-in 뒤 객실 변경도 거부한다. 과거 notified assignment의 객실 snapshot은 새 객실로 덮지 않는다.
- **#187 Phase B 확정:** 체크인 전 객실 변경은 `POST /v1/reservations/{reservationId}/room-change/preview`와 `POST /v1/reservations/{reservationId}/room-change`만 사용한다. preview 요청은 source-controlled `reasonCode`를 필수로 받고 `effectiveAt`은 생략하거나 예약 `checkInAt`과 정확히 같은 strict RFC 3339 값만 허용한다. 응답은 authoritative `effectiveAt=checkInAt`, 예약/출발 객실/도착 객실 version, strict RFC 3339 `evaluatedAt`, 정확히 5분 뒤 `expiresAt`, reason/effectiveAt까지 묶은 영향 fingerprint와 안전한 rejection code를 반환하며 inactive·투숙 중 상태도 예외 대신 200 ineligible projection으로 닫는다. commit은 같은 preview payload와 proof를 모두 echo해 CAS/fingerprint/TTL을 재검증하고, UUID 순서로 두 객실을 잠근 뒤 기존 reservation·preparation obligation·private checkout obligation·같은 unpublished planned target만 원자 이동한다. 고객·체크인/체크아웃·인원·planned target identity는 보존한다. 동일 key/payload의 완료 receipt는 TTL 검사보다 먼저 replay하고 다른 hash는 충돌하며, 다른 key로 이미 같은 target에 이동한 상태는 원 preview version이 stale이어도 reservation row lock 뒤 CAS보다 먼저 `MOVE_ALREADY_APPLIED` 409로 반환한다.
- **#187 Phase B 충돌 복구 계약:** 전용 객실 변경의 409(동일 `Idempotency-Key`를 다른 payload에 재사용한 `IDEMPOTENCY_KEY_REUSED` 포함)는 `error.conflict.reloadResources`의 `reservation | sourceRoom | targetRoom | roomMovePreview` 허용 목록과 `latestVersions.{reservationVersion,sourceRoomVersion,targetRoomVersion}`만 반환한다. 잠긴 최신 version을 확정할 수 없으면 해당 값은 `null`이며, UUID·고객정보·PIN·원문 DB 오류·request hash는 conflict metadata에 포함하지 않는다.
- **#187 Phase B 당시 fail-closed:** generic `PATCH /v1/reservations/{reservationId}`와 Data API/direct SQL의 실제 `room_id` 변경은 `RESERVATION_ROOM_CHANGE_DEDICATED_COMMAND_REQUIRED`로 막는다. Phase B에서는 투숙 중 이동을 `DURING_STAY_NOT_SUPPORTED`로 닫았고 stay/segment row를 만들지 않았다. 공개·배정·통보·attempt가 있는 청소 workflow는 `CLEANING_ASSIGNMENT_LOCKED`, active PIN lease는 `PIN_LEASE_ACTIVE`, target block은 `TARGET_ROOM_BLOCKED`, 겹침은 `TARGET_ROOM_OVERLAP`이었다. 체크인 전 성공은 PII/PIN/fingerprint 없는 `reservation.room_moved` 감사만 남기고 승인된 비자기 수신자가 없으므로 notification/outbox를 만들지 않는다. 이 중 DURING_STAY 미지원 문구는 아래 Phase C source 계약으로 대체된다.
- **#187 Phase C 확정 계약 / production source 배포:** PR #190이 `dev@1571565b9e361e890cba6502aa3acbf9a08816c3`에 병합됐고 v0.4.0으로 production DB/API에 반영됐다. `reservations.room_id`는 최초 입실 계약 객실 이력으로 유지하고 private stay와 `[startsAt,endsAt)` room segment가 현재·미래 점유를 권위 있게 표현한다. `DURING_STAY`는 `serverNow <= effectiveAt < checkOutAt`, 실제 current source와 `VACANT + READY` target, segment/객실 version·fingerprint·TTL·idempotency를 모두 재검증한다. source segment 종료와 target segment 시작은 정확히 같은 시각이고 객실별·stay별 exclusion이 겹침을 막는다. 원 객실 checkout cleaning은 별도 obligation/target으로 exactly-once 만들며 마지막 예정 segment 객실이 최종 checkout obligation/target을 소유한다. 미래 이동의 source PIN lease는 즉시 폐기하지 않고 immutable cutoff를 기록해 effectiveAt 전 접근을 유지하고 이후 reveal/change/rotation과 Data API RLS에서 차단한다. safe `reservation.room_moved` audit과 비자기 admin notification/outbox는 같은 transaction이며 고객명·PIN·사진 URL·raw request/private ledger ID를 노출하지 않는다. 미래 이동 직후 `stay.currentRoomId`는 command 시각의 source이고 `sourceOutcome/targetOutcome`은 effectiveAt 결과다. generic room mutation은 계속 차단된다. 안전 fixture 기반 hosted mutation smoke는 아직 별도다.
- **#196 source/dev 통합:** `POST /v1/reservations/bookability/preview`와 bounded `GET /v1/reservations?from&to&roomId&cursor`는 65번째 migration으로 `dev`에 통합됐다. preview는 read-only 힌트이고 최종 create/change transaction의 overlap·CAS 판정을 대체하지 않는다. production 배포 상태는 별도다.
- **#200 확정 계약 / production source 배포:** 예약은 `reservationType=standard|long_stay`를 명시한다. `standard`는 checkout이 필수이고 `long_stay`는 고정 checkout 또는 `null`을 허용한다. 종료 미정 long-stay는 check-in 이후를 무한 상한처럼 점유하여 다른 예약·precheckin move target을 막지만, 종료를 확정하거나 수동 checkout하기 전에는 checkout obligation/cleaning target을 만들지 않는다. 동일 예약의 type은 불변이고, 고정 checkout을 다시 `null`로 되돌리지 않는다. null→고정은 CAS·멱등 command 한 transaction에서 checkout obligation/target을 정확히 하나 만든다. 체크인 전 객실 이동 preview/commit은 종료 미정 점유를 보존하며 대상 객실의 무한 구간 충돌을 재검증한다. 투숙 중 종료 미정 이동은 `OPEN_ENDED_STAY_REQUIRES_END`로 fail-closed한다. 실제 입실한 종료 미정 장기 투숙도 명시적 bounded stayover 창은 생성·배정·시작할 수 있으며, nullable segment end를 임의 시각으로 추정하지 않는다. scheduler는 종료 미정 예약을 자동 checkout하지 않으며 수동 checkout만 actual checkout과 정확히 하나의 checkout graph를 만든다. 66번째 append-only migration과 API는 v0.4.0 production source에 포함됐으며 실제 hosted mutation 검증은 별도다.
- 한 객실의 여러 미래 예약은 각각 자기 퇴실 청소 의무를 가질 수 있다. 따라서 “객실당 모든 비종결 target 1건” 제약을 두면 안 된다.
- 체크인 예정 시각에 입실 준비 조건이 모두 충족되면 예약상 점유 시작 event를 멱등적으로 한 번 만든다. 조건이 남아 있으면 `입실 시각 도달·객실 미준비`로 두고, 유효 예약 중 조건이 모두 해소된 시점에 같은 전이를 원자적으로 한 번 실행한다.
- 실제 checkout event가 없으면 예정 체크아웃 시각에 scheduler가 점유 종료, 퇴실 청소 활성화, 유효 담당의 PIN 조회·시작 가능 시각 개방을 멱등적으로 실행한다. 예정 전 수동 checkout이 이미 있으면 다시 종료하거나 청소를 복제하지 않는다.
- 자동 종료 뒤 예정 체크아웃을 미래로 늦추면 기존 종료 event를 삭제하지 않고 점유 재개 보정 event를 추가한다. PIN을 아무도 조회하지 않았고 청소도 시작 전이면 미시작 작업·PIN 권한·offline lease를 같은 transaction에서 폐기·재잠금한다. PIN 공개 또는 수행 시작 뒤라면 출입 충돌로 격리해 현장 조율·PIN 교체·작업 중단/재계획 command 전에는 정상화하지 않는다.
- **#133 확정:** 자동 checkout 뒤 현재 notified 담당 메이드가 현장 완료 전에 손님 잔류를 확인하면 PIN 조회·청소 시작 여부와 무관하게 `GUEST_STILL_PRESENT` 사건을 한 번 신고할 수 있다. 신고는 예약·객실·checkout obligation·기존 target·현재 assignment·attempt·신고자를 immutable identity로 묶고, 미해결 동안 새 시작·완료·제출·검수·PIN 조회/lease·offline replay·일반 재배정·실제 다음 체크인을 각 실행 경로에서 fail-closed한다. 이미 공개된 PIN을 회수했다고 표현하지 않고 이후 서버 권한만 폐기한다.
- 관리자는 사건마다 `EXTEND_CHECKOUT | CONFIRM_DEPARTED | FALSE_REPORT` 중 하나를 version CAS, 조회 시 서버가 계산한 영향 범위 fingerprint, 멱등 command로 확정한다. fingerprint는 사건·예약·checkout obligation·target·원 assignment/attempt의 현재 version과 실행 상태를 묶으며, 하나라도 바뀌면 결정을 fail-closed한다. 연장은 과거 checkout을 삭제하지 않고 `occupancy_resumed` 보정 이력을 추가하며, 나머지 결정도 현재 예약·접근 조건을 재검증한다. 모든 결정은 기존 checkout target을 재사용하고 이전 assignment/attempt를 보존한 채 새 책임 revision을 만들며, 손님 잔류로 중단된 구간에는 earning·벌점을 만들지 않는다.
- 사건 결정의 새 책임 구간은 기존 공통 일정 계약을 재사용해 `availableFrom`의 KST 날짜와 `serviceDate` 일치, 서비스일 다음 날 00:00 KST 상한, 다음 유효 예약 체크인 30분 전 상한을 잠금·현재 상태 재검증 뒤 강제한다. 모든 incident timestamp API 값은 초와 UTC offset이 있는 strict RFC 3339이며, 실제 달력에 존재하지 않는 날짜를 허용하지 않는다.
- 신고와 동결·감사·전체 active/password-complete business admin 행동 알림/outbox는 한 transaction이다. 결정은 행동 알림을 resolve하고 기존/새 담당에게 필요한 회수·배정 통지만 원자적으로 남긴다. PIN·고객 PII·민감 자유문은 사건 projection, audit, notification, outbox에 저장하지 않는다.
- 청소 가능 여부를 예상시간이나 1분 주기 추측으로 자동 해제하지 않는다. 메이드 신고, 관리자 결정, 배정 변경, 작업 시작·완료처럼 상태가 바뀌는 command에서 최신 사건·점유·담당·실행 상태를 다시 확인한다.
- 예약 추가·수정·취소는 객실 일정 row를 잠그고 앞뒤 예약의 직전 점유와 `preparation_obligation` 연결을 다시 계산한다. 기존 승인·반려 이력은 보존하고, 새 점유·오염으로 기존 청결 근거가 무효가 되면 새 준비 작업 필요 상태를 만든다.

권장 유일키와 실행 잠금:

- 퇴실 청소: `(reservation_id, cleaning_kind)`
- 수동/연박 요청: 안정적인 source request ID
- 실행 중 충돌 방지: 객실 실행 lock/원자 command를 사용한다. 현재 `cleaning_attempts`에 없는 `room_id`를 단순 중복 추가해 부분 index를 만들면 target과 객실이 어긋날 수 있다. denormalize한다면 `(target_id, room_id)` 복합 FK/제약으로 동일성을 강제하고, 아니면 constraint trigger/advisory lock 등 실제 schema에 맞는 수단을 쓴다.
- 예상시간이 없거나 `dueAt`이 열린 checkout target을 1분짜리 구간으로 바꾸지 않는다. 수동 요청은 명시된 두 일정 구간이 있을 때만 계획 충돌을 비교하고, 열린 계획은 생성할 수 있다. 실제 시작은 공통 객실 lock 아래 동일 객실의 현재 `in_progress`와 미해결 #133 사건을 다시 검사해 차단한다. 계획 대기와 실행 충돌은 별개 축이다.

### `[확정]` 예정 전 수동 체크아웃

관리자는 투숙 중 객실을 예정 시각 전에 `지금 체크아웃`할 수 있다. 예약 취소와 다른 command다.

- `scheduled_check_out_at`은 덮지 않고 실제 시각·관리자·기록 시각의 checkout event를 추가한다.
- 점유를 공실로 전환하고 카드 projection은 청소 승인 전까지 배정 가능이 되지 않게 한다.
- 같은 예약의 예정/수동 퇴실은 같은 퇴실 청소 의무를 재사용한다. 수동 command 재시도와 나중의 예정 시각 도달이 중복 target을 만들면 안 된다.
- 이미 통보된 미시작 작업은 target/담당/순서를 유지하고 schedule revision과 변경 통보를 남긴다. 기존 PIN 조회 lease는 폐기하고 실제 퇴실 시각부터 다시 발급한다.
- 이미 진행 중인 수행 또는 PIN 공개와 충돌하면 checkout event와 점유 변경을 쓰기 전에 `CONFLICT`로 거부한다. 별도 관리자 현장 영향 해결 command가 선행된 뒤 최신 version으로 다시 실행한다.
- 공실 또는 점유 확인 보류 객실에는 허용하지 않는다.

### `[확정]` 입실 준비 의무와 수동 청소 요청

- **[확정 — 2026-12-09, #678]** 실제 사용 이력이 없는 방은 청소 이력이 없어도 첫 입실 준비가 된 것으로 본다. 예약 생성·취소·계획된 퇴실 청소는 실제 사용이나 청소 완료로 세지 않는다. 실제 체크인과 투숙 중 객실 이동은 사용 이력에 포함한다.
- 청결은 사용 횟수와 청소 횟수의 누계 차이로 계산하지 않는다. 마지막 사용이 끝난 뒤 유효하게 수행·검수 승인된 청소가 현재 공실에 대한 근거다. 사용 전 여러 번 승인된 청소, 연박 청소, 반려된 작업은 다음 퇴실 뒤 청소 의무를 상쇄하지 않는다.
- 과거 사용 이력은 있지만 청소 이력이 없는 공실은 관리자가 현장을 확인해 입실 준비 완료를 기록할 수 있다. 확인 근거는 다음 실제 사용까지 유효하며 청소 제출·검수·수익을 만들지 않는다. 미처리 퇴실 청소, 현재 투숙, 운영 중지 등 별도 차단 조건도 검사한다. 당일 입실 시각이 지난 뒤 등록한 유효 예약도 같은 기준을 쓴다.
- **[확정 — 2026-12-10, 정상화 이후 현장 확인]** 감사된 `ADMIN_ROOM_READY_CORRECTION`으로 취소된 미검수 청소 이력이 있으면 기존 초기 확인의 `NOT_APPLICABLE`을 유지한다. 정확한 취소 근거와 이후 실제 사용·새 작업이 없는 공실에는 별도 현재 현장 확인 명령을 제공하고, 실제 청소가 필요하면 추가 청소 요청을 사용한다. 새 확인은 과거 `field_completed`의 승인이나 수당을 만들지 않으며 다음 실제 이용 뒤 재사용하지 않는다. 현재 사유와 허용 업무는 `readiness-resolution`에서 제공한다. [현장 준비 확인 및 프런트 인계](./ROOM_FIELD_READINESS_20261210.md)를 따른다.

- 예약마다 직전 점유 뒤 청결을 증명하는 불변 `preparation_obligation_id`를 둔다. 최초 승인 전 원 청소와 모든 반려·재청소 chain을 연결하고 current attempt를 별도 pointer로 가리킨다.
- 투숙 중 객실 이동으로 비운 방도 해당 퇴실 청소에서 이어진 재청소의 검수 승인으로 그 청소 의무를 마칠 수 있다. 원청소의 반려 기록은 남으며, 같은 방의 다른 미완료 청소는 계속 처리해야 한다.
- 투숙 객실의 수동 요청은 연박 청소, 공실 객실의 요청은 추가 청소다.
- 연박 청소는 예약 점유 구간 안에서 `access_start < requested_complete_at <= access_end`를 검증한다.
- 다음 체크인이 있는 퇴실·재청소의 준비 마감은 체크인 30분 전이다.
- 현재 요청의 service date·점유·명시된 접근 구간과 겹치는 활성 수동 요청·자동 퇴실 의무·예정 작업은 새 요청을 만들지 않는다. 다만 종료시각과 예상시간이 모두 없는 열린 checkout 계획을 임의 구간으로 환산해 계획 생성을 막지 않는다. 실제 수행 회차·미승인 제출·미해결 #133 사건은 계획과 분리해 실행 시작 시 최신 상태로 차단한다. 충돌하지 않는 미래 예약의 퇴실 의무와 과거 승인 완료 제출만으로 오늘의 연박/추가 요청을 막지 않는다.
- **[확정 — 2026-10-02 #326 B안·#348]** 관리자는 수동 연박/추가 요청을 미배정·draft·통보 후에도 실제 착수 전이면 CAS soft cancel할 수 있다. PIN을 조회/공개했거나 화면에서 숨김·만료·회수된 사실은 취소 제한이 아니다. 사유·행위자·시각, 원 대상/담당/수행 snapshot과 이미 성공한 PIN 공개 이력은 보존한다. 취소 당시 current notified 담당자에게만 취소 알림/outbox를 기록하고 해당 배정의 이후 PIN 접근·미완료 reveal을 종료한다. 이미 시작·현장 완료·제출·검수 단계인 작업과 자동 퇴실 청소 의무는 이 명령의 취소 대상이 아니다. #27 일반 담당 변경/해제와 #264 수행 불가 예외의 별도 경계는 유지한다. 구현·운영 gate는 [수동 요청 취소 계약](./MANUAL_CLEANING_CANCEL.md)을 따른다.

---

## 6. 주간 가능일과 관리자 배정

### `[확정]` 현재 정책

- 과거의 공개 일감과 메이드 선점/claim 모델은 폐기됐다.
- **[확정 — 2026-11-02 사용자 결정]** 메이드는 다음 주 가능일을 모든 요일·시각에 직접 제출·재제출한다. 이번 주는 변경 요청을 만들고 **관리자 승인 후에만** 반영한다. 현재 주 직접 제출은 `AVAILABILITY_APPROVAL_REQUIRED`(409)다.
- 이번 주는 KST 월요일–일요일이며 오늘·이후만 변경한다. 지난 날짜의 true/false는 모두 보존한다. 요청 시와 승인 시 재검증하며, 주가 지난 요청은 승인하지 못하지만 반려할 수 있다.
- 미제출자의 최초 요청은 `sourceVersion=0`, `availabilityVersionId=null`이고 승인 전 버전·배정 자격을 만들지 않는다. 기존 제출자는 sourceVersion CAS를 유지한다. 메이드·주차별 pending은 하나다.
- 관리자는 현재/요청 가능일을 비교해 승인·반려한다. 승인 때만 새 immutable version을 만들고 통보된 배정 충돌·활성 메이드를 검증한다. 반려는 현재 가능일을 변경하지 않는다. 과거 원장·기존 배정을 자동 취소하지 않는다.
- 구현은 migration `20261101230757_current_week_availability_approval.sql`의 개발 후보다. DB 적용·릴리스는 별도 승인 대상이며 개발 manifest 성공을 운영 적용으로 해석하지 않는다.
- 관리자는 가능 메이드만 후보로 오늘/내일 청소를 배정한다.
- 관리자가 메이드별 작업 순서 1–N을 정하고 저장·통보한다.
- **[확정 — 2026-09-08 #4 A안]** 메이드는 본인에게 실제 통보된 assignment revision만 조회한다. 과거 superseded/종료 revision도 본인에게 실제 통보됐으면 history에 포함한다. 미통보 draft, 다른 maid의 배정, 자신에게 한 번도 통보되지 않은 revision은 금지한다. 과거 조회 권한은 현재 target 일정·새 담당·새 revision 조회나 수행 권한을 뜻하지 않는다.
- 배정 preview는 먼저 명시된 사실상 배정 가능한 객실 수를 최대화하고, 그 후보 중 1객실 요금 목표 초과분을 먼저 줄인다. 기존 배정과 수행 가능한 reclean 원 메이드 제약을 지키고, 목표 안에서는 같은 엘리베이터·가까운 층·가까운 호수·요금 격차와 편차를 차례로 비교하며 마지막은 안정적인 키로 결정한다. 수행 불가로 관리자가 취소한 일반 작업은 같은 target을, 검수 반려 재청소는 새 ordinary replacement target을 미배정 후보로 제안한다.
- 예상시간 정책은 폐기됐다. 타입별 시간, template `durationMinutes`, 객실 타입 기본값, 임의 1분을 신규 preview의 용량·순서·충돌 판단에 사용하지 않는다.
- 랜덤 결과는 저장 전 초안이다. 실행만으로 담당·attempt·알림·감사 이력을 만들거나 기존 통보/관리자 수동 배정을 덮지 않는다.
- 일부 객실만 배정된 상태의 부분 통보를 허용하되 미배정 대상을 숨기지 않는다.
- 통보 뒤라도 **시작 전**에는 관리자가 담당·순서·접근 시각을 바꾸거나 정해진 사유로 soft cancel할 수 있다. 이전 assignment/schedule snapshot과 notification revision을 보존하고 영향받은 당사자에게 변경 통보한다.
- 메이드는 직접 취소·이관하지 못하지만 현장 완료 전 `담당 취소 요청`과 사유를 보낼 수 있다. 관리자 결정 전에는 기존 담당이 유지된다.
- 시작 뒤에는 일반 배정 화면에서 담당·순서를 바꾸거나 취소하지 않는다. 즉시 중단·인계가 필요하면 기존 attempt를 `interrupted`로 종결하고 새 책임 구간을 만드는 별도 관리자 command를 사용한다. 현장 완료·업로드·검수 대기는 배정 취소 대상이 아니다.
- **[확정 — 2026-12-10, #706]** 메이드는 현재 통보된 본인 배정 중 실행 조건이 충족된 서로 다른 객실의 청소를 각각 시작하고 독립적으로 완료할 수 있다. 진행 중인 다른 객실은 본인 배정의 PIN 조회나 청소 시작 조건에 포함하지 않는다. 같은 객실의 기존 작업, 점유·퇴실·미퇴실 신고, 배정·수행 버전과 재시도 규칙은 유지한다. 구현 후보는 #706에서 검증한다.
- 전날 미배정 업무는 같은 target ID와 최초 계획일을 유지해 다음 날 재배정한다. 통보된 미착수 업무는 #657에 따라 같은 담당과 순번을 유지한다.
- 이미 시작한 미완료 업무는 새 attempt나 새 담당을 만들지 않고 같은 attempt·담당·사진 진행을 유지한다. 현장 완료 뒤 업로드/제출 대기와 검수 대기는 배정 이월에서 제외한다.
- 실행 가능한 오늘 작업의 attempt exactly-once 활성화는 #28 소유다. #25/#26 저장·통보 자체는 attempt를 만들지 않는다. 내일 작업이나 아직 실제 checkout 전인 오늘 퇴실 계획은 대기하며, #28이 대상일·실제 checkout·current materialization·접근 가능 시각을 모두 확인한 뒤 같은 target·담당·순서·snapshot으로 활성화한다.
- 같은 객실의 이전 attempt가 진행·업로드·검수 중이면 새 당일 attempt 활성화를 보류하고 `관리자 확인 대기·시작 불가`로 둔다. 이전 workflow가 종결된 뒤 원 통보 revision을 기준으로 한 번만 활성화한다.

배정 가능 여부는 API나 RLS가 최종 저장 시점에 다시 검증한다. 브라우저에서 후보 목록을 봤다는 사실은 권한이나 최신 상태의 증거가 아니다.

### [확정] #29/#231 Preview 경계 — 2026-09-20 예상시간 정책 폐기

- Preview는 active business admin의 오늘/내일 계획 조회·계산이며, 기존 target/assignment/attempt/알림/outbox/audit/command receipt를 쓰지 않는다. 자동 저장·통보·attempt 활성화 API가 아니다. 확인·편집한 제안은 #25 draft 저장 → #26 commit/notify에서 최신 CAS/가능일/source를 다시 검증한다.
- Preview는 confirmed duration policy가 없어도 `decisionReady=true`로 계산한다. 과거 `assignment_duration_policy_versions`와 template duration snapshot은 삭제하지 않지만 신규 판단 입력이나 fingerprint에 포함하지 않는다. 기존 GET은 deprecated read-only 이력 조회로 유지하고 confirmation mutation은 `ASSIGNMENT_DURATION_POLICY_RETIRED`로 거부한다.
- 유효한 미배정 target만 새로 제안한다. 기존 draft/notified 업무는 담당·순서를 변경하지 않고 fee/route의 고정 부하로 반영한다. 실제 `in_progress` attempt가 있는 메이드도 같은 날 후속 순서의 계획 후보로 포함하되 남은 수행시간이나 종료시각을 추측하지 않는다. Preview·draft·통보는 수행 권한을 발급하지 않으며, 실제 시작은 #706의 객실별 실행 조건을 확인한다. 일반 `inspection_reclean`은 원 메이드만 가능하지만 #264 수행 불가 확정으로 원 책임이 종료되면 기존 0원 target을 이관하지 않고 별도의 정상 유상 replacement target을 미배정으로 제안한다. planned checkout은 배정 계획에만 포함하며 materialization/현장 실행 경계는 #28이 계속 소유한다.
- `availableFrom`과 `dueAt`은 원문 그대로 보존한다. 두 시각이 명시된 target만 그 실제 구간을 예약 점유와 비교하며 열린 `dueAt`에 가상 종료시각을 만들지 않는다. 실제 청소 수행시간은 `cleaning_attempts.started_at → field_completed_at`, 객실 turnaround는 실제 checkout 시각 → `field_completed_at`으로 사후 계산한다.
- 비교는 배정 가능한 수 → 기본 청소요금 spread → 전체 편차와 기존/reclean 제약 → 동선 → 안정적인 target/maid 키 순서다. `previewSeed`는 응답 상관관계 호환 필드일 뿐 결정 결과나 fingerprint를 바꾸지 않는다. 제한된 탐색은 전역 최적해 증명이 아닌 휴리스틱이다.
- 임의 근무시간·휴게시간·하루 최대 객실 수를 만들지 않는다. target/maid 자원 상한 초과는 부분 자동결정이 아니라 `ASSIGNMENT_PREVIEW_LIMIT_EXCEEDED`로 거부한다.
- 입력 fingerprint는 후보/고정 부하/가능일/source schedule snapshot을 포함하되 폐기된 정책과 seed는 제외한다. 이는 읽은 상태의 식별자이지 저장 권한이나 예약 lock이 아니다.

### [현재 구현 후보] #326 배정 대상 snapshot·등록 근거·취소 가능 표시

기존 목록/이력·commit-impact·Preview·신규 commit 결과에 target의 실제 `sourceKind`, canonical
`roomTypeSnapshot`, 고정 요금, 원/유효 서비스일, revision까지의 실제 이월 근거와 취소 advisory를
추가한다. 저장 원문 객체의 누락/빈/비문자 선택 key는 raw normalizer로 unknown null에 정규화하고
0원은 유지한다. SQL/카드가 같은 canonical snapshot을 제공하며 malformed 신규 metadata pack은
별도 strict parser에서 안전한 500으로 거부한다. 현재 객실/카탈로그로 과거 snapshot을 채우지 않는다.
기존 Preview routing classifier의 `unknown`은 canonical null과 구별한다. 새 표시 metadata는
fingerprint 입력에서 제외하지만 legacy elevator snapshot 누락 시 현재 객실 A/B fallback 제거는
routing 입력 자체를 바꾸므로 모든 과거 Preview fingerprint의 byte 동일성을 보장하지 않는다.
해당 Preview는 다시 조회·계산해야 한다. core raw normalizer/fresh strict parser 분리와 SQL Preview
classifier 보완은 QA 1차 P2의 정적 resolved이며 최종 QA·upgrade/CI/dev 완료와 구분한다.
표시 이름에는 기존 카드/text·DB/OpenAPI에 없는 100자 상한을 새로 만들지 않는다. QA 2차에서
발견한 공통 metadata의 임의 표시 상한은 제거했고 1,001자 이름/실제 receipt 보존 회귀를 검증했다.
QA 1·2차는 정적 resolved(P0/P1/미해결 코드 P2=0)인 실제 구현 후보이며 최종 exact-head QA·CI·
dev 통합과 구분한다. 기존 optimizer routing `code`/`elevatorZone`의 `str(100)` 및 fresh pack의
타입/nonempty/partial reject는 별개로 유지한다. source/dev 완료 효력은 계약 문서·승인 source의
dev 정본 포함 및 연결 GitHub Issue/PR의 exact-head required CI/최종 QA/실제 통합 근거 확인 조건이다.
지금 이미 dev에 병합됐다는 뜻은 아니다.

관리자 current/target 행의 `canCancel`은 #348의 수동 source·허용 phase·현재 assignment에 연결된
모든 비-superseded attempt의 미착수 조건을 반영한다. PIN·서비스일/dueAt·시간창·stale draft를
별도 취소 제한으로 추가하지 않는다. 관리자 이력은 `false/ASSIGNMENT_NOT_CURRENT`, 메이드는
`false/ADMIN_REQUIRED`이며 이 값은 표시 코드이지 신규 HTTP command 오류 계약이 아니다.
실제 취소는 기존 actor/live session/CAS/transition을 다시 검사한다.

기존 target ID와 `targetAssignmentVersion`을 재사용하며 Preview의 `expectedAssignmentVersion`도
유지한다. 배정 카드의 effective date와 메이드 version은 해당 revision에 고정된다. 이전 완료
receipt를 현재 DB로 hydrate하거나 backfill하지 않으며 신규 정보가 없는 receipt는 unknown null·
`false/CAPABILITY_UNAVAILABLE`로 표시한다. 상세 출처·호환성·검증 gate와 프런트 담당자 인계는
[배정 대상 조회 계약](./ASSIGNMENT_TARGET_READ_METADATA.md)을 따른다. 프런트 구현/운영 UAT
완료나 전역 프런트 기준 commit 갱신을 뜻하지 않는다.

### [확정] #27 시작 전 변경 경계 — 2026-09-05 구현 착수 계약

- 일반 pre-start command는 target에 `status <> superseded` attempt가 하나라도 있으면 `ASSIGNMENT_ALREADY_STARTED`로 거부한다. `started_at` 유무로 우회하지 않는다. 이후 수행·인계는 #28/#7 소유다.
- active business admin만 draft/notified의 담당·순서를 새 assignment revision으로 바꾸거나 현재 담당을 해제할 수 있다. target version과 current assignment ID를 함께 CAS 검증한다. active maid/current availability와 reclean 원 maid 기본 규칙을 재검증하고, 수행 불가 예외는 명시적 취소 reason과 원 assignment 종료가 먼저 확정된 경우에만 일반 재배정을 허용한다.
- unassign은 target을 `unassigned`로 돌리는 명령이지 청소 의무 자체의 취소가 아니다. target 취소는 예약/수동 청소 원 domain이 소유한다.
- 메이드는 본인 notified assignment에만 취소를 요청한다. pending 요청은 assignment당 최대 한 건이며 결정 전 담당은 유지된다. 관리자 승인/반려도 현재 source revision과 attempt 경계를 다시 검사한다. source가 종료되면 pending은 superseded, 결정된 요청은 수정·삭제 금지다.
- draft 변경은 통보하지 않는다. notified 변경은 기존 알림을 보존/resolve하고 이전·새 담당에게 필요한 변경/회수 알림과 outbox를 같은 transaction으로 한 번만 기록한다. 외부 push worker는 #10이다.
- 미래 checkout의 재배정은 기존 planned target ID 안에서만 이루어진다. obligation materialization, 실제 checkout, attempt/PIN 활성화는 하지 않는다.

### [현재 구현] #27 일정 변경의 제한

- 생성 command가 만든 `manual_room_request + additional` 또는 `stayover_request + stayover` 조합만 같은 service date에서 기존 non-null 접근/마감 창을 좁힐 수 있다. 연박은 actual check-in 이후이고 아직 checkout하지 않은 active reservation의 같은 객실·점유 구간도 벗어나지 않아야 한다. source-kind 불일치, 날짜 이동·접근 창 확장·checkout 원장 시간 변경은 #27 API로 허용하지 않는다.
- 요청 사유는 고정 reason code를 사용한다. 선택 detail은 1–200자이며 숫자·주소/URL형 구분자는 차단한다. 이는 모든 민감정보를 판별하는 필터가 아니므로 고객명·전화번호·PIN·token을 입력하지 않는다. detail은 관리자/요청 당사자에게만 보이며 감사 projection·알림에는 복제하지 않는다.
- source 구현/검증과 운영 배포는 별도 gate다. #27의 production API는 아직 사용할 수 없다.

### [현재 구현] #28 수행 회차 활성화·이월 경계

아래 자동 이월·마감 차단 설명은 과거 구현 기록이다. #305/#308의 위 확정 정책으로 대체되며,
PR #340으로 dev 통합된 scheduler는 원 담당/업무를 유지한다.

- 기존 scheduler의 exact active business admin·secret·분 단위 invocation을 재사용하되, 예약 전이와 배정 lifecycle은 서로 다른 command scope/request hash로 멱등 처리한다. public activation API와 메이드 activation API는 만들지 않는다.
- 오늘 KST의 notified current assignment만 active maid, current target/version, schedule snapshot, 접근/마감 창, source별 예약·checkout·reclean 계약을 transaction 안에서 다시 확인한 후 `scheduled` attempt를 exactly-once 생성한다. 내일 작업과 private planned checkout은 attempt 0이다.
- checkout은 planned target이 obligation의 current pointer로 materialize되고 reservation actual checkout이 기록된 뒤에만 같은 target/current assignment revision으로 활성화한다. snapshot은 target의 template/room snapshot을 우선 사용하며 생성 뒤 바꾸지 않는다.
- 같은 객실의 이전 non-terminal attempt가 있으면 `PREVIOUS_ROOM_WORKFLOW_ACTIVE`로 보류하고 target·assignment를 유지한다. blocked event는 scheduler 매 실행마다 쌓지 않는다.
- 실행 창이 끝난 unassigned와 notified attempt-0 target만 같은 identity로 다음 KST 날짜에 이월한다. original date는 불변이고 effective date, carryover count, assignment version, schedule revision만 증가한다. notified assignment는 종료하고 기존 알림을 resolve하며 새 maid를 자동 배정하지 않는다.
- active attempt는 자정을 넘어도 같은 attempt/assignment를 유지한다. 실제 시작·중단·인계는 #7, 자동 배정은 #29다. source 구현은 production/recovery에 아직 배포되지 않았다.
- 이월은 다음 schedule을 먼저 계산하고 source window가 유효할 때만 저장한다. `stayover_request + stayover`는 같은 객실의 active·실제 입실·미퇴실 예약 안에 다음 접근/마감 창이 모두 포함되고 KST 날짜가 일치해야 한다. 실패하면 `STAYOVER_ROLLOVER_NOT_ALLOWED`로 blocked이며 배정 종료·알림 resolve·일정/version/이력 변경은 모두 0이다. 자동 취소나 cleaning kind 변환은 하지 않는다. 추가 청소도 다음 창이 기존 활성화 규칙의 active 예약 점유와 겹치면 `ADDITIONAL_ROLLOVER_NOT_ALLOWED`로 변경 없이 차단한다.

### [확정] #7B 만료 회차 해소·인계 — 2026-09-08 사용자 승인

미착수 만료 해소 부분은 #305/#308에 의해 폐기됐다. `expire_scheduled`를 호출하지 않는다.
실제 수행 불가·명시적 인계와 2h/24h 보안 capability TTL은 계속 유효하다.

이 절은 기존 #27/#28의 구현 제한과 아래 새 회차 생성 제한에 대한 좁은 예외다.

- 통보된 `scheduled` 회차는 #657에 따라 날짜 경과 후에도 같은 담당과 회차로 시작한다. 관리자가 실제로 담당을 변경하면 이전 회차와 통보 이력을 보존하고 새 책임 구간을 만든다.
- 인계 뒤 새 scheduled가 만료된 경우에도 같은 해소 계약을 따른다. 불변 인계 관계로 새 책임 구간이 증명된 과거 interrupted는 live 회차로 오인하지 않되, 대체 증명 없는 interrupted나 현재 미종결 회차는 계속 재배정 차단 근거다. 과거 회차의 status를 변경하거나 전체 interrupted 이력을 무시하지 않는다.
- 관리자 전용 해소 command가 현재 identity/version과 다음 source 일정을 검증한 뒤 기존 담당 종료·통보 회수·회차 supersede·schedule revision을 원자적으로 처리한다. 다음날 담당을 자동 선택하거나 통보 전에 새 회차를 만들지 않는다. 새 통보 후 #28의 실제 실행 가능 조건에서 exactly-once 활성화한다.
- 만료된 `in_progress`의 인계는 관리자가 새 접근/마감 일정을 명시 확정하고, 현재 점유·예약·source·접근 조건을 재검증한 경우에만 새 담당이 시작할 수 있다. 인계 자체가 시간창·실제 checkout·점유 검사를 우회하는 권한이 아니다. 재계획 불가능한 source는 fail-closed로 관리자 확인 대상에 남긴다.
- 이미 시작한 기존 회차는 `interrupted`로 보존하며 새 assignment/attempt가 새 책임 구간을 가진다. 이전 완료/현재 제출/수익 연결을 되살리지 않는다. 일반 재청소는 원 maid 불변이지만, #264의 퇴사·부상·수행 불가 확정은 기존 0원 재청소 target/assignment/attempt를 종료하고 원 유상 청소의 fee/template snapshot을 가진 별도 ordinary replacement target을 정확히 한 건 생성한다. 이는 기존 재청소 이관이나 과거 수익 수정이 아니다.
- 해소/인계와 동시 시작·완료·계정 변경은 CAS·scoped receipt·공통 잠금·원자 audit/outbox로 직렬화한다. TTL을 새 idempotency key나 재시도로 연장하지 않는다.
- 이 승인은 #7B source 개발 범위이며 #7C/offline, 사진/제출 구현 또는 production 승격 승인이 아니다.

---

## 7. 청소 수행, 사진, 제출

### `[확정]` 엔티티 경계

1. **청소 의무/target**: 왜, 어느 객실을, 어느 운영일에 청소해야 하는가
2. **assignment revision**: 누가 몇 번째 순서로 책임지는가
3. **attempt**: 실제 수행 회차. 시작 전 담당 변경·순서 변경은 같은 미시작 업무 연결을 갱신하고, 날짜를 넘긴 업무도 같은 회차를 유지한다. 검수 반려 재청소 또는 명시적 중단·인계가 새 회차를 만든다. #305/#308에 따라 예정 기한만으로 scheduled를 superseded 처리하지 않는다.
4. **submission version**: 메이드가 검수 요청한 불변 제출본
5. **photo slot snapshot**: target 생성 시 고정되어 해당 attempt가 사용하는 템플릿 version의 필수/선택 증빙
6. **inspection decision**: 관리자의 승인/반려

target, assignment, attempt, submission의 `room_id`, `maid_id`, revision이 서로 같은 업무를 가리킨다는 사실을 복합 FK, constraint trigger 또는 원자 command로 강제한다.

### `[확정]` snapshot

**청소 target을 생성할 때** 다음 작업 snapshot을 고정한다. 예약 저장과 함께 만드는 미래 비공개 퇴실 청소도 생성 시점 값을 가진다.

- 객실 번호·타입·엘리베이터
- 기본 청소요금
- 청소 종류와 template ID/version
- 필수/선택 사진 slot
- 예약 ID, 숙박 인원, 체크아웃·다음 체크인·준비 마감
- 생성 시점의 접근 가능 시간과 일정 근거

이후 객실 타입, 요금, 템플릿이 바뀌어도 과거 작업 snapshot은 덮어쓰거나 최신 단가로 재계산하지 않는다. 예약 시각 변경은 별도 schedule revision, PIN lease 재검증, 재통보 필요 여부로 반영한다. 담당·순서·실행일은 assignment revision에서 고정한다.

### `[확정]` 사진과 제출

- 현재 범위의 청소 완료 증빙은 **체크리스트 없이 사진 slot만** 사용한다. 과거 checklist JSON을 필수 계약으로 되살리지 않는다.
- 템플릿 slot은 JSON 문구만 저장하지 말고 stable slot key와 version을 가진 row로 관리한다.
- template evidence 사진은 유효한 slot snapshot을 반드시 참조한다. NULL slot key로 유일 제약을 우회할 수 없어야 한다.
- 일반 slot의 current 사진은 한 장이다. 재촬영은 current pointer를 CAS로 교체하며, 이전 업로드/교체 이력은 보존 정책에 따라 추적한다.
- `maxPhotos` 없는 pre-A 퇴실 청소 snapshot은 v7 및 그보다 높은 historical version도 타입별 10/11/13/15개와 필수 `tv-on`을 유지한다. Decision A snapshot은 v8 이상이면서 모든 slot에 `maxPhotos`가 있고, 9/10/12/14개·필수 8/9/11/13개·required `tv-on`·`entry-storage`를 강제하며 `entry-number`를 제외한다. 마지막 `extra-proof`는 선택 slot, `maxPhotos=10`이다.
- **[현재 source 후보]** v8 `extra-proof`는 안정적인 client item UUID, collection/item CAS revision, 최대 10장, append·동일 item replace·개별 tombstone delete를 제공한다. 제출은 당시 active item을 표시 순서대로 불변 binding하며 이후 교체·삭제가 과거 제출을 바꾸지 않는다. active collection 사진은 폭탄방 신고의 현재 verified 증빙으로 선택할 수 있고, append/replace의 item identity와 삭제 event는 제한된 developer audit projection에 남는다. 최초 append·10장 상한·replace/delete·submit·멱등 key 경쟁은 실제 병렬 DB transaction으로 검증하며 신규 private table/helper의 direct runtime 접근은 금지한다. 기존 pre-A와 일반 slot의 단일 current pointer는 그대로 유지한다. 운영 사용은 #180 독립 QA·CI·사람 리뷰와 release 검증 뒤에만 허용한다.
- **[2026-09-23 사용자 결정]** 스마트폰 촬영 파일을 입력 기준으로 삼는다. 앱의 사전 300KiB 압축은 필수가 아니며, 서버가 허용 원본을 방향 보정·metadata 제거·축소/재인코딩해 사진당 최대 300KiB(307,200 bytes)로 저장한다. 클라이언트 최적화는 가능하지만 서버 결과를 대신하지 않는다.
- 서버는 파일 확장자나 client MIME만 믿지 않고 magic bytes, 허용 MIME, 크기, hash, 현재 담당/attempt/version을 검증한다.
- 현장 완료, 미전송 업로드, 전체 제출, 검수 요청은 별도 상태다.
- **[확정 — 2026-09-08 정책 변경]** `field_completed`는 물리적인 현장 청소 완료 선언이다. 필수 photo slot 충족은 현장 완료의 선행조건이 아니며 #30/#9/#31의 전체 submission gate에서 검증한다. 현장 완료만으로 room ready, cleaning/review approval, earning, payroll entitlement를 생성하지 않는다.
- 메이드 화면 행동명은 `검수 요청`, 제출 상태명은 `검수 요청됨`, 관리자 목록명은 `검수 대상 목록`이다. API enum/code는 안정적인 영문값을 사용하고 표시 문구와 분리한다.
- 재제출은 기존 row를 덮지 않는다. 새 immutable submission version을 만들고 이전 version을 `SUPERSEDED`로 표시하며 current pointer를 CAS로 전환한다.
- 관리자와 메이드는 현재 version을 기준으로 작업하되 과거 version은 감사용으로 조회할 수 있다.

### `[확정]` 오프라인 동기화

- Offline v1은 온라인 `startCleaning` → 서버 attempt/lease 발급 → 오프라인 completion 기록 → 재연결 재검증으로 제한한다. offline 신규 start/claim/assignment 선택·변경은 금지한다.
- work lease TTL은 2시간, clock skew는 ±5분이다. profile, attempt, assignment revision, issued/expires timestamp, allowed actions, lease identity/version에 bind한다.
- lease와 offline queue에 객실 PIN 평문, 고객 개인정보, 다른 메이드 정보는 넣지 않는다.
- 현장 완료 event는 client 시각, 마지막 server 시각 offset, stable event UUID를 함께 보존한다.
- 서버는 event를 순서대로 재생하며 같은 submission/client UUID를 한 번만 반영한다.
- offline 현장 완료만으로 객실 ready·검수·earning을 생성하지 않는다. 서버가 현재 담당/version·lease·권한을 검증해야 현장 완료 효력이 생긴다. 사진 완전성은 이후 submission 단계에서 별도 검증한다.
- 이미 성공한 event UUID는 기존 성공 receipt를 replay한다. 발급 당시 유효했지만 만료 후 도착하거나 revoke/reassign된 lease의 event는 quarantine한다. unknown/위조/발급 사실 없는 lease는 reject하고 domain quarantine을 만들지 않는다. 필요 시 bounded security activity만 기록한다. quarantine 재전송은 자동 승격하지 않는다.
- quarantine에는 event UUID, actor/attempt/assignment revision/lease 식별자, occurred/received timestamps, stable reason, safe canonical hash, resolution state만 저장한다. PIN·guest PII·phone·token·Authorization·photo bytes·raw body·자유형 payload·secret은 금지한다.
- 관리자 resolution은 `record_only`, `reject_effect`, `correction_link`다. correction_link는 새 검증된 correction command에서 원 quarantine ID를 provenance로 연결하며 원 event를 정상 event로 바꾸지 않는다. event metadata는 최대 90일, resolution은 별도 append-only audit에 기록하고 audit retention에 따른다.
- 이 절과 아래 limited capability는 승인된 #7A/B/C 후속 계약이다. #4 조회정책 PR에서 실행·lease·quarantine 기능을 구현한 것으로 표시하지 않는다.

### `[확정 — 2026-09-08 #7C 추가 승인]` 재시도 보존·관리자 정정

- offline event metadata뿐 아니라 성공 응답 replay 보장도 최대 90일로 제한한다. 이후 오래된 이벤트는 재실행 없이 만료 거부한다. 원 event UUID, client 시각/offset, hash, 응답을 영구 command receipt나 audit에 복제하거나 영구 tombstone 예외를 만들어 보존 제한을 우회하지 않는다.
- 구현상 최종 ingest/replay/metadata 보존선은 서버 `lease.issued_at + 90 days`로 고정한다. 늦은 최초 수신·새 UUID·재시도로 연장하지 않으므로 실제 개별 event 보존은 90일보다 짧을 수 있다. 이는 최대 90일 규칙의 구현이며 수신 후 정확히 90일 보장을 추가하지 않는다.
- 관리자 완료 정정은 현재 유효한 원 담당자의 `in_progress` 회차만 대상으로 한다. 현재 actor·owner·assignment/revision·execution version·source를 재검증한 별도 correction command로 물리적 완료 효력과 불변 결정/provenance를 원자적으로 기록한다.
- 인계·종료·superseded·재배정된 과거 회차 복구, 기존 완료 시각 덮어쓰기, ready·검수·수익 생성은 금지한다. 원 quarantine event는 성공 event로 변경하지 않고 `correction_link`로 새 결정과 연결한다.
- 두 정책은 #7C source/dev 개발 승인이다. production/recovery/main/release/배포 승인이 아니다.

### `[확정]` 객실 특이사항

- 메이드는 수행 중 객실 특이사항과 사진을 보고할 수 있다.
- 고객 이름·전화·이메일·얼굴 등 불필요한 개인정보를 메모, 파일명, 알림에 넣지 않는다.
- 입실 차단 여부는 별도 필드/결정으로 관리하고 해결 전 고객 배정을 막는다.
- 이슈 원본을 삭제하지 않고 해결·정정 event를 추가한다.

---

## 8. 검수, 폭탄방, 재청소

### `[확정]` 검수

- 관리자는 current submission version만 승인 또는 반려할 수 있다.
- stale assignment/submission/version의 검수는 `STALE_VERSION`으로 거부한다.
- 같은 제출 version에 최종 inspection decision은 한 건이다.
- 폭탄방 신고가 pending이면 먼저 폭탄방 여부를 판단한 뒤 전체 검수를 완료한다.
- 승인/반려, audit event, notification, earning 또는 reclean 생성은 한 transaction이다.

### `[확정]` 폭탄방

- 본인 담당 attempt의 시작 전부터 사진 업로드 단계까지, current submission 전체 제출 전에만 신고할 수 있다. 이미지 증빙은 최소 1장이고 복수 첨부를 허용한다.
- 신고 증빙과 메모는 해당 immutable submission version snapshot에 잠근다. 사후에 다른 version으로 옮기거나 사진 없는 신고로 판정하지 않는다.
- 폭탄방 bonus는 해당 한 객실의 기본요금 snapshot과 정확히 같은 금액이다.
- 폭탄방 인정 **그리고 current submission 전체 승인**이면 `base + bonus = 정확히 2배`다.
- 폭탄방 미인정이고 전체 청소가 승인되면 `base`만 적립한다.
- 전체 청소가 반려되면 폭탄방 판정과 관계없이 그 제출의 base와 bonus는 모두 0원이다.
- client가 bonus 금액을 정하지 않는다.
- 폭탄방 decision 자체로 earning을 만들지 않는다. 전체 검수 transaction에서 승인된 bomb report와 earning source를 1:1로 연결해 재시도·중복 승인이 추가 수익을 만들지 않게 한다.

### `[확정]` 검수 반려 재청소

- [확정, #660] 관리자는 반려 사유 코드와 함께 선택적으로 1~500자의 문장을 남길 수 있다. 앞뒤 공백을 정리하고 본문 줄바꿈을 보존한다. 해당 제출의 관리자와 원 담당 메이드가 상세에서 읽을 수 있다. 코드 단독 반려도 유효하며, 사진 보관 만료와 관계없이 검수 결정과 함께 보존한다.

- 업무 관리자가 현재 검수 대기 제출을 보고 재청소가 필요하다고 판단하면 반려한다. 객실 타입별 지시문 또는 소요 시간을 미리 작성·게시할 필요가 없다. 이미 접수된 제출에도 같은 정책을 적용한다.
- 최초 수행 메이드에게 자동 귀속한다.
- 기존 0원 재청소 target 자체는 다른 메이드에게 이관하지 않는다.
- [확정 — 2026-12-09 #686] 재청소 추가 작업비는 0원이다. 동일 메이드의 재청소가 최종 승인되면 최초 유상 원청소의 고정 기본료를 한 번 적립한다. 지급 출처는 원 제출이고 승인 근거와 `earned_on`은 최종 재청소의 승인 제출과 현장 완료 KST 날짜다. 반려 회차는 이력에 보존한다.
- 원 attempt/submission/decision을 불변 FK로 연결한다.
- 원 반려 제출의 bomb report/decision은 감사 이력으로만 남기고 재청소 회차에 승계하지 않는다. 재청소에서는 새 bomb report나 bonus를 만들지 않는다.
- **[확정 — 2026-09-23 #264]** 원 메이드의 퇴사·부상·기타 수행 불가를 active admin이 확정하면 기존 0원 재청소 책임은 취소 이력으로 보존하고, 원 유상 청소의 fee/template snapshot을 가진 별도 `manual_room_request + additional` replacement target을 정확히 한 건 만든다. replacement는 미배정으로 노출하고 관리자가 일반 배정 흐름으로 다른 메이드에게 배정한다. 별도 보상 원장이나 소급 earning은 만들지 않으며 replacement가 정상 현장 완료·승인을 통과할 때 기존 earning 규칙을 따른다.

### `[확정 — 2026-09-23 #264]` 담당 메이드 수행 불가 취소·재배정

- active admin만 현재 assignment/target과 선택적 scheduled/in-progress attempt의 exact version을 확인해 `MAID_DEPARTED`, `MAID_INJURED`, `MAID_UNAVAILABLE` 중 하나로 수행 불가를 확정한다.
- 시작 전 assignment는 종료하고 target을 미배정으로 되돌린다. 수행 중 attempt는 `interrupted`, 시작 전 scheduled attempt는 `superseded`로 보존하며 PIN·limited capability·offline lease 접근은 함께 종료한다.
- 기존 assignment/attempt/audit/notification 이력은 삭제하거나 담당자를 바꿔 쓰지 않는다. 기존 메이드 earning은 만들지 않으며 관리자에게 재배정 필요 알림을 남긴다.
- 일반 target은 같은 target identity를 재배정한다. 최초 검수 반려의 0원 `inspection_reclean`만 위 예외 계약에 따라 기존 target을 취소하고 별도 정상 유상 replacement target을 생성한다.
- replacement 담당자 선택, 통보, 수행, 승인, earning은 기존 일반 배정·검수 계약을 그대로 사용한다. 취소 자체에 별도 compensation/reversal 규약을 추가하지 않는다.

검수 반려 재청소와 승인 이후 고객 컴플레인으로 생기는 보상/재작업은 같은 종류가 아니다. 후자는 별도 정책·엔티티로 분리하고 아래 규칙을 적용한다.

### `[확정 — 2026-09-26 #305/#306]` 승인 후 컴플레인과 재작업

- 컴플레인은 `접수 → 확인 중 → 판정 → 메이드 확인/이의 → 종결` 사건으로 관리한다.
- [확정 — #649] 관리자는 검수 결과가 나온 원청소와 재청소를 각각 선택해 언제든 컴플레인을 접수한다. 반려된 원청소와 검수를 마친 재청소는 같은 객실이라도 서로 다른 접수 대상이다. 실제 현장 완료일(한국 시간)과 객실로 조회하며, 각 사건은 선택한 검수 결정·제출·수행·객실·담당자에 연결된다. 수익이 없는 청소도 접수할 수 있다. 기존 원 수익 ID 접수도 지원한다.
- 접수 자체로 추가 재청소·벌점·수익을 생성하지 않는다. 반려 때 이미 생성된 재청소는 기존 검수 결정에 연결된 채로 보존한다. 접수·판정·이의 사유는 정해진 코드로 기록한다. 자유형 고객 정보와 고객·직원 PII를 입력하거나 감사·알림 payload에 복제하지 않는다.
- 관리자는 immutable decision version과 current pointer를 분리하고 `expectedVersion` CAS로 `확인됨 / 확인 불가 / 사실 아님`, 벌점, 재작업 필요를 결정한다. 과거 decision을 수정·삭제하지 않는다.
- [확정, #647] 업무 관리자는 현재 활성 메이드에게 청소 이력 없이 직접 벌점을 등록할 수 있다. 최초 등록은 운영 v1.0.24에서 1~10점, #721 후보에서 0~10점과 앞뒤 공백을 정리한 1~500자의 사유가 필요하다. 기존 컴플레인 목록과 이력에 기록하며, 메이드 본인 확인·이의와 관리자 정정이 가능하다. 객실·청소·주급·재작업 기록은 생성하거나 변경하지 않는다.
- 벌점은 0~10의 정수이고 평가 전용 데이터다. 청소 반려가 자동 벌점이 되지 않으며, 컴플레인·벌점이 음수 adjustment나 주급 차감을 자동 생성해서는 안 된다.
- 메이드는 본인 건의 최초 판정에 정확히 한 번 확인 또는 이의를 제출할 수 있다. 7일 주의 기준이 지나도 응답 권한은 만료되지 않으며 판정·벌점·재작업을 직접 바꾸지 못한다.
- `responseDeadline`은 기존 이력 호환과 관리자 주의 알림을 위한 기준 시각이다. 시간 경과만으로 미응답 사건을 종결하거나 메이드 기능을 막지 않는다.
- #343의 dev 통합 계약(PR #346)은 최초 판정의 기존 `responseDeadline`을 엄격히 지난 미응답 `decided` 사건만 관리자에게 informational 주의 알림으로 관찰한다. 정정은 최초 시각·기준을 초기화하지 않으며 확인/이의·종결 사건과 기준이 없는 과거 사건은 제외한다. 사건별 불변 evidence와 수신자별 enrollment로 반복 실행·grouping 경계를 넘어서도 중복하지 않는다. 응답 권한·벌점·수익·보상은 변경하지 않으며 migration 자체의 과거 알림 backfill은 없다. [검증·배포 경계](./COMPLAINT_RESPONSE_ATTENTION.md)를 따른다.
- 종결 뒤 reopen은 금지한다. 판정 오류는 active business admin이 기존 판정을 보존한 새 correction decision version으로만 바로잡는다.
- 판정·이의 처리·종결·정정 command는 한 명의 active business admin이 처리하며 actor, `expectedVersion`, actor/command 범위 idempotency key와 canonical request hash, audit을 필수로 한다.
- 이미 승인된 원 청소의 earning은 컴플레인 때문에 취소하거나 귀속일을 바꾸지 않는다.
- 같은 메이드가 재작업하면 추가 earning은 0원이다. 다른 메이드가 맡으면 active business admin이 0원 이상, 원 target base fee snapshot 이하의 정수 원화 보상을 immutable compensation decision으로 확정한다.
- 타 메이드 보상 earning은 해당 compensation decision과 타 메이드 재작업의 현장 완료·승인 근거를 실제 FK로 연결한 뒤 정확히 한 번만 생성한다. 최초 검수 반려 재청소나 현장 완료·승인 전에는 만들지 않는다.

---

## 9. 수익과 주급

### `[확정 — 2026-09-10 #94 보강]` 수익

- earning은 승인된 유상 청소 entitlement에서 정확히 한 번 생성되는 불변 원장이다.
- 원청소 entitlement와 타 메이드 재작업 compensation entitlement는 서로 다른 실제 typed table/FK로 표현한다. `earnings`에는 임의 UUID polymorphic source를 두지 않고 source별 nullable FK와 exactly-one CHECK로 출처를 강제한다.
- 이미 구현된 #31 원청소 earning identity와 이력은 미래 append-only migration에서 보존한다. 적용된 migration이나 기존 earning을 고쳐 써서 provenance를 바꾸지 않는다.
- 금액은 작업 당시 base fee snapshot과 승인된 bonus에서 서버/DB가 계산한다.
- `earned_on`은 최종 승인까지 이어진 성공 수행 회차의 **현장 완료 KST 날짜**다. 원 계획일, 이월 대상일, 업로드일, 검수일로 바꾸지 않는다.
- 자정 또는 일요일/월요일 경계에서 offline client 시각과 server 기준이 충돌하면 자동 귀속하지 않고 관리자 확인 상태로 둔다.
- 지급 전후를 막론하고 earning 원본 금액을 덮어쓰지 않는다.
- 정정은 signed append-only adjustment event로 추가한다. 음수 adjustment는 실제 선행 entitlement/adjustment의 오류 정정 또는 reversal에만 허용한다.
- `reversal_of`는 실제 선행 원장을 FK로 참조하고 같은 provenance·maid·통화와 금액 관계를 검증한다. 존재하지 않거나 다른 메이드·통화·출처의 원장을 임의로 상계하지 않는다.
- 컴플레인 벌점은 음수 adjustment를 자동 생성하지 않는다.

### `[확정 — 2026-09-10 #94 보강]` 지급

- 메이드·주차별 payroll cycle은 한 건이다.
- `locked_earning_ids uuid[]` 같은 배열이 아니라 `payroll_items`로 earning을 정규화한다.
- `payroll_items.earning_id`는 전 cycle에 걸쳐 UNIQUE여야 같은 수익을 두 번 지급하지 않는다.
- 지급 snapshot 금액은 포함 item의 DB 합계와 같아야 한다.
- 지난주 cycle이 아직 `OPEN`이면 늦게 승인된 해당 주 earning을 지난주 cycle에 포함한다. 이미 `PAID`라면 원 지급을 바꾸지 않고 다음 주 adjustment로 넘긴다.
- 현재 진행 중인 KST 주차에는 지급 command를 허용하지 않는다.
- earning과 adjustment를 합산한 payable amount가 0 이하이면 `OPEN → PAYING`을 허용하지 않고, 0원 `PAID` event도 만들지 않는다. 남은 음수·0원 residual adjustment는 다음 positive cycle로 이월한다.
- 기본 전이는 `OPEN → PAYING → PAID`다.
- 송금 결과가 불확실하면 `PAYING → CHECK`로 둔다. 외부 송금이 없었음을 재확인한 actor와 시각, `NO_TRANSFER_CONFIRMED` reason을 기록한 경우에만 `PAYING → OPEN` 또는 `CHECK → OPEN`으로 되돌린다.
- OPEN 복귀 뒤 재시도는 기존 지급 event를 재사용하지 않고 새 payment attempt/event로 시작한다. `PAID → OPEN`은 금지한다.
- UI에서 “미지급으로 되돌리기”를 제공하더라도 이미 실제 송금된 기록을 삭제하거나 조용히 OPEN으로 바꾸지 않는다. `PAID` cycle은 불변이며 이후 cycle의 정정/상계 adjustment로만 바로잡는다.
- 외부 송금 연동 전에는 실제 지급이 실행된 것처럼 응답하지 않는다.

현재 제품은 은행/provider에 송금을 요청하지 않는다. active business admin이 외부에서 잠긴 payable 전액을 송금했음을 확인한 결과만 기록하며 일부 지급을 `PAID`로 확정하지 않는다. payment method는 source-controlled code를 사용하고 provider/reference ID는 형식·길이를 제한하며 PII·secret을 금지한다. `paidAt`은 server 시각이고 actor, cycle `expectedVersion`, idempotency key/request hash, audit을 필수로 한다. 영수증 파일·계좌번호·수취인 개인정보는 저장하지 않으며 실제 송금을 확인하기 전 `PAID` 응답을 반환하지 않는다. 향후 실제 provider 연동이 별도로 확정되면 lock/pay command는 대상 earning을 일정한 순서로 잠그고, 외부 호출을 DB transaction 안에서 기다리지 않으며 idempotency key와 provider reference로 결과를 조정한다.

---

## 10. 인증, 계정 수명주기, PIN

### `[확정]` 계정

- 인증의 불변 기준은 Auth user ID와 profile UUID다. 표시 이름이나 로그인 alias가 PK가 아니다.
- 휴대폰 전체 번호를 정규화해 중복을 검사한다. 같은 번호의 활성 계정이 있으면 생성을 막고, 비활성/퇴사 계정이면 새 계정 대신 기존 계정 복구 흐름으로 보낸다.
- 동명이인은 안정적인 suffix를 가진 login ID/alias로 구분하며 한번 부여한 suffix를 비활성·퇴사 후에도 재사용하거나 당겨 붙이지 않는다.
- 내부 Auth 이메일은 서버 전용이며 API에 노출하지 않는다.
- 관리자·메이드 최초 발급과 관리자 초기화 로그인 비밀번호는 등록 휴대폰 번호 뒤 4자리이며, 다음 로그인에서 개인 비밀번호로 바꾸게 한다. 개인 비밀번호는 선행 0을 허용하는 숫자 6~72자리 또는 10~72자의 영문 대·소문자·숫자·특수문자 조합이다. 단일 developer는 bootstrap 시 강한 개인 비밀번호를 대화형 입력으로 직접 설정하며 CLI 인자·출력·Git·로그에 남기지 않는다. 객실 PIN과는 완전히 별개다.
- Supabase Auth에는 4자리 임시값을 서버 내부 namespace로 변환해 전달한다. 사용자가 입력하는 값은 계속 휴대폰 뒤 4자리이며 변환값은 클라이언트·로그·알림에 노출하지 않는다.
- 초기/초기화 비밀번호 상태에서는 `must_change_password`를 강제하고 비밀번호 변경·로그아웃 외 일반 운영 API를 열지 않는다.
- 로그인 5회 실패 시 **5번째 실패 시각부터 고정 15분** 잠근다. 추가 실패가 잠금 종료를 계속 미루지 않게 한다.
- 비밀번호 초기화는 실패 횟수·잠금을 초기화하고 기존 refresh/session을 폐기한다.
- 성공 로그인도 실패 횟수와 이미 만료된 잠금을 초기화한다.
- 역할·상태는 매 요청 최신 DB profile로 확인한다. 사용자 수정 가능한 JWT metadata만 신뢰하지 않는다.
- 마지막 활성 관리자의 비활성화·퇴사·삭제·관리자→메이드 역할 변경은 경쟁 상황에서도 거부한다.
- 새 login ID 최초 성공 로그인, 이전 alias 폐기, 현재 기기를 제외한 기존 세션 폐기를 한 원자 command로 처리한다. alias retirement와 계정 재활성화 이력을 보존한다.

### `[확정]` 비활성화

- 새 업무 배정은 즉시 막는다.
- 정상 현장 완료 후 미제출인 업무에는 capability 발급 시각부터 최대 24시간, 동결된 assignment revision 범위에서 사진 업로드·검증·유효한 전체 제출을 허용할 수 있다.
- 청소 진행 중 비활성화는 관리자가 `현재 한 건 마무리` 또는 `즉시 중단·인계`를 선택한다. 전자는 현재 in_progress 한 건만 허용하며 새 시작·다른 assignment는 금지한다. 실행 중인 객실이 여럿이면 관리자가 다른 건을 일반 인계하거나 메이드가 완료해 한 건만 남은 뒤 이 절차를 사용할 수 있다. execution capability는 발급 후 2시간 hard expiry이고 field_completed 시 즉시 종료한다. 만료 후 수행 권한은 종료하며 관리자 handover가 필요하다.
- 즉시 중단·인계는 기존 attempt를 interrupted로 종결하고 execution capability를 회수하며 새 maid의 새 scheduled attempt를 만든다. 이전 maid의 complete·current attempt 재활성화는 금지한다.
- 즉시 중단·인계된 이전 메이드에게는 증빙 업로드만 허용한다. current submission 생성, 검수, earning 연결은 금지한다.
- 어떤 제한 capability도 일반 maid 권한이나 관리자 권한을 주지 않는다.
- 별도 opaque login secret/bearer capability token/복구 인증키를 만들지 않는다. 기존 Supabase Auth user와 유효·미폐기 session, 허용 limited profile state, 미만료 DB capability, 정확한 attempt/revision, allowed action을 전용 endpoint에서 모두 검증한다. upload/submit capability도 profile/attempt/revision/발급·만료/actions에 bind한다.
- 일반 API의 active-profile guard는 유지한다. session이 revoke됐거나 refresh 불가능하면 우회 credential을 발급하지 않고 관리자 handover/reassignment로 처리한다. 현재 일반 비활성화의 session 폐기/Auth ban 계약 변경은 #7B에서 별도 검증하며 #4에서 변경하지 않는다.
- API와 RLS가 같은 capability matrix를 사용해야 한다.

### `[확정 — 2026-09-04 #69]` 객실 PIN

- 로그인 비밀번호와 별도 암호키/수명주기로 관리한다.
- `[확정 — 2026-10-13 사용자 결정, #452]` 백엔드는 객실/숙박 유형과 무관하게 비밀번호 문자열을 자유롭게 허용한다. 기존 숫자 4~8자리 제한을 폐기한다. 빈 값·공백만 있는 값·제어문자·잘못된 Unicode는 거절하고 저장 보호를 위해 UTF-8 128바이트로 제한한다. 원문과 선행 0을 보존한다. 자동 생성은 계속 정확히 숫자 4자리다. 프런트의 일반 4자리/장기숙박 4·6자리 입력 UX는 별도 계약이다.
- 서버는 요청의 `room_id`로 현재 `rooms.room_number`를 다시 조회하고 저장·표시용 canonical credential을 `<room_number>-<pin_digits>`로 조합한다. 클라이언트가 보낸 객실번호 prefix를 신뢰하거나 다른 객실 credential 생성에 사용하지 않는다.
- DB에는 canonical credential 전체를 AES-256-GCM으로 암호화한 ciphertext, 12-byte random nonce, authentication tag, key version과 bounded nonsecret AAD context(`format/environment/projectRef/roomId/pinVersion`)를 private immutable revision으로 저장하고 current pointer만 CAS 갱신한다. 복구 프로젝트에서는 runtime context가 아니라 revision에 저장된 exact context로 복호화한다. 키는 DB와 분리된 secret manager에 두며 public table, 감사, outbox, 로그에는 평문이나 암호문을 저장하지 않는다.
- PIN 접근 자격(entitlement)과 최대 30초 원문 reveal lease를 분리한다. entitlement는 assignment 저장·알림 outbox가 같은 transaction에서 확정되는 시점부터 정확한 assignment/room/maid/PIN revision에 귀속되며 `availableFrom` 전이라도 이미 알림된 본인 담당이면 유효하다.
- entitlement는 현장 완료, 업로드 대기, 제출 완료, 검수 대기 동안 유지한다. 최종 승인·반려, 취소 승인, 재배정으로 담당 교체, 계정 비활성화 workflow의 권한 정리 중 하나가 확정되면 원자적으로 종료한다. 알림되지 않은 다른 메이드와 과거 담당자는 접근할 수 없다.
- 권한 있는 사용자가 특정 객실에 명시적으로 조회할 때만 서버가 복호화한다. reveal은 매번 live session, 현재 entitlement 소유권, room/assignment/PIN revision과 종료 여부를 재검증한다. `availableFrom`과 attempt `scheduled|in_progress`만으로 장기 자격을 제한하지 않는다.
- 응답은 `Cache-Control: no-store`를 사용하고 클라이언트는 응답의 남은 TTL(최대 30초)과 `expiresAt` 중 더 이른 시점, 화면 이동, background/pagehide, 기기 잠금, 담당 해제, 출입 재잠금 때 평문을 메모리에서 지운다. 만료된 reveal은 평문을 반환하지 않는다. clipboard, service worker cache, offline queue, 영속 브라우저 저장소에 넣지 않는다.
- reveal lease는 entitlement에서 파생되는 최대 30초의 별도 단기 원장이다. PIN 변경은 열려 있는 reveal lease와 과거 revision을 즉시 무효화하고, 현재 담당자 및 이미 알림된 다음 근무일 담당자의 entitlement를 새 revision으로 원자 갱신한다. PIN 조회·변경은 CAS와 감사 event를 남기며 메이드 변경은 기존 정책대로 exact `in_progress`에서만 허용한다.
- `[확정 — 2026-09-23 사용자 결정, #275]` 현재 통보된 본인 assignment entitlement가 있으면 메이드는 `pin_sync_status`와 물리 도어락 확인 여부에 관계없이 PIN 보기를 즉시 사용할 수 있다. reveal은 authoritative current stored revision을 반환할 뿐 물리 도어락과 일치한다고 주장하지 않는다. live session, active/password-complete profile, exact current assignment/room/PIN revision, entitlement 종료 여부, 최대 30초 no-store lease와 `sensitive.read` 감사는 그대로 재검증한다. 다른 메이드, 과거·종료·재배정된 업무, stale revision, 미설정 PIN은 계속 거부한다.
- 관리자 변경은 PIN 변경 lease 선점 → 실제 도어락 변경 → confirm/save 순서로 조정한다. prepare 즉시 mismatch가 되어 실제 체크인 전이와 admin 일반 reveal을 차단하지만 현재 통보된 담당 메이드의 PIN 조회와 예약 생성·변경·배정은 차단하지 않으며, confirm 전에는 current pointer를 바꾸지 않는다. 메이드에게 조회되는 값은 이 current pointer의 저장 PIN이므로 물리 도어락 적용 여부와 다를 수 있다. 만료·불확실 상태는 실제 PIN 재입력 후 새 revision confirm 또는 기존 current의 confirmed physical rollback으로만 종결한다. current가 없는 최초 변경이 만료된 경우에도 실제 PIN 재입력으로 version 1을 수립할 수 있다.
- PIN 평문을 URL, 로그, error, audit payload, notification, analytics, Git, 브라우저 저장소에 넣지 않는다.
- `[확정 — 2026-09-13 #136, 운영 계정 결정 2026-09-23]` Google Sheets는 DB PIN current revision의 단방향 운영 projection이다. `room_number`를 business identity로 bounded board에서 정확히 한 행만 갱신하고, equal-version 변조는 DB 정본으로 복구하며 Sheet-ahead/중복 identity/불확실 write는 operator-blocked한다. 사람 소유자는 `yeosucastletheart@gmail.com`이며 서버 worker는 이 계정의 로그인 자격증명이 아니라 대상 Sheet/Drive 폴더에 최소 권한으로 공유된 별도 service account를 사용한다. service account는 spreadsheets-only scope를 쓰며 source-controlled approved target 검증을 PIN 복호화·OAuth보다 먼저 수행한다. hosted target mapping과 full resync/운영 활성화는 #137/release 승인 전에는 없다.
- `[확정 — 2026-09-16 #169]` 빈 DB의 PIN 미설정 상태는 예약 업무를 중단시키지 않는다. active admin 전용 bounded bootstrap command는 서버 CSPRNG로 batch 안에서 중복되지 않는 정확히 4자리 숫자를 생성하고 선행 0을 보존해 객실번호와 조합·암호화한 version 1 revision/current를 수립한다. 고정 초기 PIN deployment secret은 사용하지 않는다. bootstrap은 current PIN 또는 unresolved mismatch가 있는 객실을 덮어쓰지 않고 건너뛰며 batch 최대 25건과 멱등 receipt를 유지한다.
- `[확정 — 2026-09-16 #169, #275로 조회 정책 변경]` generated PIN은 생성 직후 `mismatch`이며 Sheet outbox를 만들지 않는다. bootstrap 응답의 generated credential은 admin만 30초 reveal lease와 `Cache-Control: no-store` 응답에서 확인하고 평문/envelope는 command receipt·로그·감사·알림에 저장하지 않는다. 별도의 일반 reveal은 #275에 따라 현재 담당 메이드의 exact entitlement가 있으면 물리 확인 전에도 authoritative current stored PIN을 반환한다. 관리자가 실제 도어락 적용을 version CAS와 새 idempotency key로 확인한 뒤에만 `verified` sync event와 Sheet outbox를 원자적으로 기록하며, 그 전에는 실제 체크인이 계속 차단된다.
- `[확정 — 2026-09-13 #140 보강]` 일반 PIN prepare와 bootstrap은 private `(key_version, nonce)` reservation을 공유한다. 같은 실제 PIN 암호키는 keyring 구성에서 여러 version 이름으로 중복 등록할 수 없고, 같은 key version과 12-byte nonce는 객실·AAD가 달라도 서로 다른 암호화에 재사용할 수 없다. prepare가 만든 envelope를 confirm이 그대로 revision으로 승격하는 것은 같은 논리 암호화이므로 reservation을 재사용한다. 52→53 upgrade에서 matching confirmed lease/revision은 한 reservation으로 backfill하며, 서로 다른 과거 암호화의 충돌이 발견되면 원 이력을 삭제·변환하지 않고 migration 전체를 fail-closed한다.
- bootstrap 성공의 `initialized`는 그 batch transaction에서 신규 revision/current/mismatch sync/audit가 확정된 객실이고, `skipped`는 기존 current PIN 또는 미해결 물리 변경을 보존하기 위해 의도적으로 건너뛴 객실이다. 검증 오류를 `skipped`로 숨기지 않으며 DB validation 오류는 batch transaction 전체를 rollback해 업무 원장 변경 0건으로 끝난다. timeout·응답 유실은 rollback 증거가 아니므로 같은 `Idempotency-Key`로 receipt를 재생하고, 아직 현장 확인 전이면 새 30초 admin reveal lease로 같은 암호화 revision을 다시 확인한다.
- `[확정 — #137, #642 객실 수 정책]` developer/admin은 `pending`, `failed`, `operatorBlocked`, `oldestPendingAt`, `lastSuccessAt`, `lastErrorCode`와 CAS version만 조회한다. full resync는 서버가 요청 시점에 등록된 전체 객실과 각 객실의 현재 PIN revision을 고정한다. 총 객실 수에 제품 상한은 없다. 서버는 전용 탭에서 관리하는 A:H 범위를 실제 스냅숏에 맞춰 갱신하고, 빈 카탈로그는 시트 쓰기 전에 거부한다. 요청·claim은 environment/project/spreadsheet/tab 전체의 source-controlled SHA-256 target identity에 묶이며 mapping 변경·stale snapshot·경쟁은 fail-closed한다. 성공 marker 이전에 생성된 snapshot-room incremental/uncertain 작업만 supersede하고 이후 PIN 변경은 보존한다. Sheet→DB 입력, PIN/envelope/credential/token/raw Google response 공개, production mapping·활성화는 금지한다.
- [확정 — #683] 일반 PIN 시트 업데이트는 미반영 최신 PIN 변경이 있는 객실만 기존 증분 작업으로 처리한다. 대상이 없으면 0건을 응답한다. 전체 복구는 호출자가 `mode: "full"`을 지정할 때만 요청한다.
- `[현재 구현 — Issue #194 production source 배포, hosted 활성화 별도]` 64번째 append-only migration은 exact typed delivery outbox를 source evidence로 고정한 private immutable entitlement ledger와 30초 reveal lease를 연결한다. 최초 grant는 active/password-complete actor만 허용하고, PIN rotation successor는 current workflow와 객실별 최소 미래 service date의 이미 통보된 assignment만 허용한다. deactivation 진행 상태에는 신규 successor를 만들지 않고 inactive/departed 최종 정리에서 남은 entitlement/reveal을 닫는다. DB/API 배포 완료는 hosted provider·Google Sheets/Cron 활성화나 실제 PIN mutation smoke 완료를 뜻하지 않는다.

### `[확정 — 2026-10-13 사용자 결정, #452]` 명시적 PIN 가져오기·내보내기

- 위 #69/#137의 역방향 금지는 관리자 명시 실행에 한해 예외로 한다. 지정 Google Drive 문서의 정확한 `시트 1` B/C열(객실 번호/비밀번호)만 직접 읽는다. 요일·특이사항을 읽거나 숙박 유형을 추론하지 않는다. 공용시설은 명시적 이름으로 제외한다.
- 관리자는 원문 없는 미리보기 후 같은 actor/session에 묶인 5분 token으로 원자 적용한다. source/room/PIN 변경·중복·미등록·빈 값·접두부 불일치는 재검증 또는 전체 거절한다. Google 호출은 transaction 밖에서 수행한다.
- 새 암호화 revision의 source는 `sheet_import`이며 상태는 물리 확인 전 `mismatch`다. 기존 실제 PIN 재입력/confirm 절차로 도어락 확인을 완료한다. PIN rotation의 기존 entitlement/reveal 무효화 정책을 재사용한다.
- 관리자 명시 Excel 다운로드는 일반 30초 reveal과 별도의 승인된 파일 반출 경로다. active 객실의 현재 저장값(미확인 포함)을 B/C 문자열로 제공하고 `sensitive.read` 감사, no-store, 최종 권한/version 재검증을 적용한다. 미설정은 빈 셀이며 PIN은 감사·오류·로그·임시파일에 남기지 않는다.
- 원본 읽기 대상과 기존 단방향 쓰기 projection은 서로 다른 spreadsheet로 설정한다. 가져오기는 원본에 쓰거나 Sheet outbox를 발생시키지 않는다. 운영 연결/배포는 별도 승인 범위다. 구현·설정·검증은 [ROOM_PIN_TRANSFER.md](./ROOM_PIN_TRANSFER.md)를 따른다.

### `[확정]` 개인정보 보존

- 고객 이름은 운영 event에 복제하지 않고 암호화된 예약 개인정보 필드에만 두며 관리자 예약 상세에서만 표시한다.
- 고객 이름은 체크아웃 후 180일, 투숙 전 취소는 취소 후 180일에 원문을 삭제한다. 예약·객실·시각·상태 이력은 예약 ID와 `익명 고객` 표시로 유지한다.
- 직원 휴대폰 원문은 운영·감사 event에 넣지 않는다. 퇴사 완료 180일 후 개인정보 저장소·검색 index·cache에서 삭제하고, 중복 가입/재입사 비교용 비가역 server-key hash만 남긴다.
- 자유입력에는 고객 이름·휴대폰·이메일 입력 금지를 안내하고, server에서도 탐지·마스킹하되 원문을 audit에 복제하지 않는다.

---

## 11. 사진 저장과 보존

### `[확정]` 저장 보안·Google Drive / `[운영 활성화 대기]` service account·OAuth

- 확정된 계약은 비공개 저장, 서버 중계, opaque locator다. 브라우저가 storage token/file ID를 받거나 공개 링크를 만들지 않는다.
- 사진 저장 provider는 Google Drive로 확정됐다. API에는 보안과 결합도 완화를 위해 Drive file ID, OAuth token, provider 세부를 노출하지 않는다.
- 사람 소유자는 `yeosucastletheart@gmail.com`으로 확정됐다. 서버 worker는 사람 계정 비밀번호나 개인 OAuth refresh token을 쓰지 않고, 승인된 Drive 폴더에만 공유된 별도 service account와 최소 scope를 사용한다. 아직 남은 항목은 해당 service account 자격증명 주입, hosted provider smoke, 실제 용량 감시와 비용 운영이며 이를 provider 미확정으로 해석하지 않는다.
- DB에는 opaque storage locator, hash, MIME, 크기, 소유 관계, 보존 상태를 둔다.
- 사진 record 작성과 purge는 서버 command/worker만 수행한다.
- 삭제 worker는 DB 상태, 만료 시각, 참조 관계를 다시 확인하고 멱등적으로 원본·파생본·캐시를 정리한다.

### `[확정 — 2026-09-17]` 도메인별 보존 기간

- Google Drive에만 저장한다. Supabase Storage에는 사진 객체를 저장하지 않는다.
- 스마트폰 원본 JPEG/WebP/HEIC/HEIF를 서버에 전송할 수 있다. 서버가 입력 형식·크기·binary를 검사하고 방향 보정·metadata 제거·축소 후 JPEG/WebP 300KiB 이하만 저장한다. 프런트가 유효한 원본을 기존 300KiB 제한만으로 차단하지 않는다.
- 비공개 KST 업로드 일자/객실 폴더에 정리한다.
- 청소 제출 사진은 최종 검사 결정 전 원본·미리보기·캐시를 보존하고 승인 또는 반려의 `decided_at + 168 hours`에 삭제한다. 검수 대기 시간이 길어져도 먼저 삭제하지 않는다.
- 객실 이슈·컴플레인 증빙은 해결 또는 종결 시각부터 180일, 중단 업무·동기화 충돌 증빙은 관리자 해결 시각부터 180일 보존한다.
- 어떤 도메인에도 연결되지 않은 진짜 orphan만 provider 업로드 시각부터 30일 뒤 삭제한다. 늦게 연결되는 업로드와 worker claim의 race를 CAS/fence로 막는다.
- 사진 record는 정책 종류, 기산 사건, `retentionStartsAt`, `expiresAt`, `purgedAt`, `mediaAvailability`를 설명하며 원본 삭제 뒤에도 제출·slot·검사·수행자·시각 metadata를 영구 보존한다.
- 실제 수행 메이드와 권한 있는 admin은 만료 전까지 content를 읽을 수 있다. 다른 maid와 권한 없는 actor는 거부하고 모든 content 응답은 `Cache-Control: no-store`다.
- worker는 Drive `files.delete`로 영구삭제하고 404를 멱등 성공으로 처리한다.

Google Drive 운영 계정과 OAuth 자격증명은 아직 외부 배포 전제다. 자격증명 없이 provider가 연결됐다고 가정하거나 worker를 배포하지 않는다. 용량 보호 기준은 현재 #9의 10GB 경고/12GB 업로드 차단 계약을 따른다.

### `[확정: #84 착수 승인]` 서버 중계·응답 유실 복구 경계

- `[과거 구현 — #84, #383에서 신규 저장 이름 변경]` 기존 사진과 이미 예약된 identity의 파일명은 서버 사전발급 opaque app `object_id`다. 이를 일괄 개명하지 않으며 canonical photo version은 계속 finalize에서 연결한다. Drive ID를 브라우저에 노출하지 않는다.
- `[확정 — 2026-10-05 사용자 결정, #383]` 새 v9 사진은 실제 Drive 저장 이름도 `YYYY-MM-DD_일반방|폭탄방|특이사항_호실_번호.jpg|webp`로 만든다. 날짜는 기존 KST 업로드 폴더 날짜, 유형은 동결된 `cleaning-proof|bomb-proof|issue-proof` 슬롯, 호실은 통보/Drive identity snapshot을 사용한다. 번호는 서버의 중복 없는 양수 순번이며 최소 2자리다(99 다음 100, 번호의 빈틈 허용). 최초 identity 예약과 같은 transaction에서 이름을 동결하고 재시도·응답 유실·reconciliation에서 재사용한다. client filename·고객 이름·직원 정보는 사용하지 않는다. 과거/기존 예약 UUID 이름과 유형이 확정되지 않은 legacy 슬롯은 유지한다. 표시 이름은 내부 ID·slot·room·CAS·소유권·retention 명세를 대체하지 않는다.
- 이 변경의 source 계약에서 raw body는 5MiB까지이며 입력은 JPEG/WebP/HEIC/HEIF다. MIME/magic·전체 decode·방향 보정·metadata 제거·최종 JPEG/WebP 307200 bytes 이하 출력을 서버가 검증한다. 12MP/5000px 및 decoder frame/CPU/memory 상한은 기술상한이며, 이를 넘는 스마트폰 원본에는 앱 축소 또는 명확한 재촬영 안내가 필요하다. 운영 반영 전 기존 배포 API는 여전히 307200 bytes 입력 제한일 수 있다.
- 서버가 preallocated identity/부모/MIME/size/실제SHA를 검증한 Google immutable `createdTime`을 최초 업로드 성공시각으로 사용한다. create에서 시간값을 지정하지 않고 응답 유실/409에서도 같은 clock을 복구한다. 원문 client 촬영시각·retry 수신시각으로 보존기한을 연장하지 않는다.
- 사전예약 KST 폴더 날짜와 실제 provider 생성 날짜가 다르면 acceptance를 거부한다. 이미 생성된 identity는 move/rebind하지 않고 미수락 여부와 fence를 확인한 보상 경로만 사용한다.
- limited upload_evidence는 슬롯/업로드/상태 접근만 허용하며 사진 원본 read 권한이 아니다. 원본은 active admin 또는 본인 현재 회차의 active maid를 응답 직전까지 재검증한다.
- 업로드 accepted는 물리적 완료/전체 제출/검수/ready/수익 상태를 암묵 생성하지 않는다. 63번째 retention v2 candidate는 #31 최종 검사 결정과 사건 종결을 anchor로 사용하지만, Google provider/Cron 운영 활성화는 별도 gate다.

---

## 12. 알림과 감사 이력

### `[확정]` 알림

- 앱 알림함은 영속 데이터다. 푸시는 그중 즉시 행동이 필요한 사건의 전달 수단이다.
- #620 개발 후보는 열린 앱에 배정·알림 변경 신호를 전달해 현재 데이터를 다시 읽도록 한다. 메이드는 본인의 유효한 세션에서만 구독하고 재배정은 이전·새 담당 양쪽 화면에 반영한다. 기기 푸시 권한과 별개로 동작한다. [구독 계약과 검증 기준](./ASSIGNMENT_LIVE_UPDATES.md)
- 관리자와 메이드의 수신 대상을 분리한다.
- 사용자가 자기 행동으로 만든 변화는 자신에게 푸시하지 않는다.
- #308 3차의 dev 통합 계약(PR #340)은 메이드의 정상 청소 시작을 business admin에게 typed `cleaning.started_admin` / `cleaning_started` informational 알림으로 보완한다. 원 attempt·현재 담당·assignment revision·시작 시각과 immutable `cleaning.attempt_started` 감사를 검증하며, 시작 상태/CAS/receipt/inbox/outbox는 같은 transaction이다. 모든 business admin의 inbox는 보존하고 push는 아래 active/password-complete/nonself 조건을 따른다. 새 idempotency key·완료 receipt replay로 과거 시작 알림이나 늦게 등록된 관리자 알림을 재생성하지 않는다. 기존 완료·제출·검수·담당 변경의 family/push 정책은 유지한다. 이 시작 알림은 PR #340에 포함돼 source/dev 완료했으며 운영 반영은 별도다.
- `requiresAction`과 즉시 push 전달 가치는 독립 축이다. `requiresAction=false`인 취소·회수·결정·현장 완료 같은 정보성 알림도 source-controlled catalog의 `push_eligible=true`이면 push할 수 있으며, 이를 위해 inbox의 행동 필요 상태를 거짓으로 올리지 않는다.
- push outbox는 catalog의 `push_eligible`, actor와 recipient가 다름, 수신자의 active·비밀번호 변경 완료 상태를 모두 만족할 때만 만든다. inbox 원장은 계정 상태와 무관하게 domain transaction에서 보존하고, inactive 또는 임시 비밀번호 상태에는 push를 전달하지 않는다.
- 같은 객실·같은 사건 종류의 10분 이내 업데이트는 group key로 묶을 수 있다.
- deep link payload에는 안정적인 entity ID만 넣고 PIN·고객 개인정보·민감 메모를 넣지 않는다.
- #636 메이드의 청소 배정 추가·해제 푸시는 잠금화면에서 변경 종류, 통보된 예정 청소일, 해당 알림의 객실 수를 보여준다. 배정 저장·통보는 객실별이므로 두 객실을 통보하면 각 객실에 대해 한 건씩 전달한다. 날짜를 확정할 수 없는 이력은 일반 안내를 사용한다. [푸시 표시 계약](./NOTIFICATION_CATALOG.md#청소-배정-잠금화면-요약)
- notification의 recipient, title, body, category, deep link는 생성 뒤 수신자가 수정하지 못한다. 수신자는 본인 `read_at`만 좁은 command로 바꿀 수 있고 `resolved_at`은 관련 domain command만 갱신한다. 해결된 알림도 삭제하지 않는다.
- notification 원장과 delivery outbox/device subscription을 분리한다.
- outbox는 재시도, provider response, 최종 실패를 기록한다.
- push 거부·지연·최종 실패는 담당, 수행, 검수 같은 domain 상태를 되돌리거나 바꾸지 않는다.

### `[확정: #110]` Web Push 구독 원장

- 구독은 exact active/password-complete admin·maid 본인과 live Auth session에만 결합한다.
- 원문 endpoint와 `p256dh`/`auth`, exact Auth session binding은 private AES-256-GCM current envelope에만 두고 API·알림·감사·로그에는 노출하지 않는다. session UUID 평문 metadata column은 만들지 않는다.
- session당 active 1, profile당 최대 5이며 자동 LRU나 교차 profile endpoint 이전은 하지 않는다.
- 같은 material replay는 같은 logical result를 반환하고, 변경은 현재 logical ID/version CAS의 새 immutable revision이다.
- retire는 같은 transaction에서 current secret을 crypto-shred하며 retired logical subscription은 재활성화하지 않는다.
- 구독 원장/API는 provider 전송과 분리한다. delivery worker는 #111, VAPID/provider/외부 HTTP/Cron/production secret은 #112만 소유한다.

### `[확정]` 감사 이력

- 예약·점유·운영 차단·PIN·청소·담당·제출·검수·수익·지급·계정의 중요 변경을 기록한다.
- 감사 event, 결정, earning, payroll snapshot 같은 원장은 UPDATE/DELETE하지 않는다. 잘못된 값은 correction/reversal event로 고친다. current pointer, projection, `read_at`, CAS version처럼 명시적으로 mutable한 파생 상태는 과거 이력을 파괴하지 않는 조건에서 갱신할 수 있다.
- 최소 `actor`, `entity`, `action`, `effective_at`, `recorded_at`, reason code, command/idempotency ID를 남긴다.
- 고객명, 전화번호, PIN, 사진 원문은 audit payload에 복제하지 않는다.
- 확인 모달과 undo UX는 서버 정합성의 대체물이 아니다. 서버는 stale version과 중복 command를 독립적으로 막는다.

---

## 13. API와 DB 구현 계약

### 명령 API

중요 mutation은 임의 table DML이 아니라 의도를 드러내는 command로 만든다.

예:

- `createReservation`, `changeReservation`, `cancelReservation`
- `manualCheckout`
- `submitAvailability`, `requestAvailabilityChange`
- `previewAssignments`, `commitAndNotifyAssignments`, `changeAssignment`, `requestAssignmentCancellation`, `interruptAndHandover`
- `startCleaning`, `completeFieldWork`, `createSubmissionVersion`
- `decideBombRoom`, `approveSubmission`, `rejectSubmission`
- `lockPayroll`, `recordPaymentResult`, `reopenUnsentPayroll`

모든 재시도 가능한 mutation은 다음을 갖는다.

- request: `idempotencyKey`, 필요한 `expectedVersion`, 안정적인 entity ID
- success: entity `id`, 새 `version`, `effectiveAt`, `recordedAt`
- error code: `STALE_VERSION`, `CONFLICT`, `FORBIDDEN`, `DUPLICATE`, `OUTSIDE_WINDOW`, `INVALID_TRANSITION`, `NOT_FOUND`

한국어 toast 문구를 API error 계약으로 사용하지 않는다.

취소·담당 변경·검수·지급·계정 비활성처럼 영향이 큰 command는 현재 영향 대상과 version을 먼저 조회하고, 확정 요청에 `expectedVersion`/impact fingerprint와 정해진 reason code를 보낸다. 확인 modal은 오조작 방지 UX일 뿐 권한 증명이 아니며, 일반적인 DELETE/undo endpoint 대신 명시적 cancel, reopen, correction command를 제공한다.

### transaction

- 상태 전이, audit, notification/outbox, earning/reclean side effect를 같은 짧은 transaction으로 commit한다.
- transaction 안에서 Drive, push, 향후 송금 provider 같은 외부 HTTP 호출을 기다리지 않는다.
- 여러 row를 잠글 때 항상 같은 순서로 잠가 deadlock을 줄인다.
- 조회 후 INSERT를 분리하지 말고 UNIQUE + `ON CONFLICT` 또는 조건부 UPDATE를 사용한다.
- idempotency record는 최소 `(actor_id, command_type, idempotency_key)` UNIQUE와 canonical request hash를 가진다. 같은 key와 같은 payload는 기존 결과를 반환하고, 같은 key에 다른 payload가 오면 `CONFLICT`로 거부한다.
- command 성공 결과를 idempotency record에 보존해 응답 유실 뒤 같은 요청에 같은 결과를 반환한다.

### RLS와 권한

- public base table은 모두 RLS를 활성화한다.
- `anon`에는 업무 table 권한을 주지 않는다.
- RLS는 활성 계정 상태와 실제 ownership을 함께 검사한다.
- 관리자라는 이유만으로 업무 원장에 `FOR ALL` + DELETE를 주지 않는다.
- 메이드에게 attempt 전체 컬럼 UPDATE, 임의 상태 submission INSERT, notification 전체 UPDATE를 주지 않는다.
- 조회는 필요한 범위의 SELECT, 쓰기는 좁은 서버 command adapter 또는 고정 `search_path`의 검증된 RPC로 제한한다.
- `SECURITY DEFINER` 함수는 명시적 schema, 최소 EXECUTE 권한, actor 재검증, 안전한 `search_path`를 사용한다.
- view는 `security_invoker = true`를 사용한다.
- service-role/secret은 서버 runtime에만 두고 로그·브라우저에 노출하지 않는다. service role은 RLS를 우회하므로 Fastify 또는 Edge command adapter가 access token의 actor를 식별한 뒤 최신 DB role/status, ownership, capability, expected version, transition을 매번 다시 검증한다.

### 관계·제약·index

- FK가 존재하는 것만으로 업무상 동일성이 보장된다고 가정하지 않는다. 필요하면 복합 UNIQUE/FK 또는 constraint trigger를 사용한다.
- PostgreSQL은 FK index를 자동 생성하지 않으므로 join, RLS, delete/cancel 경로의 자식 FK를 index한다.
- soft-active, current revision, pending queue처럼 항상 같은 predicate로 조회하는 경로에는 실제 query와 맞는 partial index를 고려한다.
- 필수 관계·유일성·상태/시각 일관성을 JSONB application validation에만 맡기지 않는다.
- 돈은 정수 원 단위로 저장하고 float를 사용하지 않는다.

---

## 14. 현재 구현 상태와 알려진 차이

이 절은 “다음 작업이 어디서 시작하는가”를 설명한다.

### `v0.1.0` 기준선 (`main@70e479e`)에 구현됨

- `GET /health`
- `POST /v1/auth/login`
- `GET /v1/auth/me`
- `GET /v1/rooms`
- 계정 생성·alias·강제 비밀번호 변경·잠금·세션 폐기·마지막 활성 관리자 보호
- 121실/4타입 seed
- 활성 예약의 `tstzrange` exclusion
- cleaning/payroll 관계 무결성과 partial unique index
- public table RLS 활성화, active 계정 기반 helper, notification 수신자의 `read_at` 한정 UPDATE
- application/migration GitHub Actions의 fresh DB reset과 SQL test
- 운영·복구검증 Supabase에 같은 기준 스키마가 적용돼 있으나, 초기 수동 적용 과정에서 Git과 서로 다른 migration version으로 기록됨

### `v0.2.0` 이후 source 통합 이력과 2026-09-26 배포 전 `v0.6.5` 후보 상태

아래 개별 Issue의 `production 미승격` 문구는 각 source/dev 병합 시점의 이력이다. 이 절의 83 migrations / `api` ACTIVE v34 / OpenAPI 129·139는 2026-09-26 배포 전 snapshot이다. 이후 v0.6.5 완료는 [릴리즈 기록](./RELEASE_V0.6.5.md), #308/#343 dev 완료는 [#305 종료 감사](./WORK_DEADLINE_CLOSURE.md)를 따른다. Git source, runtime bundle, Pages artifact, hosted provider·Google·Cron 활성화는 각각 별도 상태로 해석한다.

- DBML/ERD도 review draft다. 현재 migration의 table 수와 DBML의 32개 table 수를 완성도 지표로 사용하지 않는다.
- #25~#29 배정 revision/current pointer·순서·commit·pre-start·activation·preview와 #4 notified-only 조회는 source/dev 완료 후 현재 `main`/production source에 반영됐다. 다만 #28 lifecycle effect를 포함한 hosted 역할별 positive smoke는 별도 미완료 gate다.
- #7A 실행 → #7B 인계/limited capability → #7C offline, #30 photo slot → #83/#84 Drive 원장·HTTP → #85 purge worker와 #31 제출·검수까지 source/dev 완료했다. #7C는 PR #79로 `dev@e2648de4e40a84e60d19cbb1e4d01974a2f3d369`에 통합됐고 production purge 주기·hosted/client offline E2E는 별도 운영 gate다.
- #30~#31의 당시 개발 통합 기준은 `dev@f22005d8af6087a3bbab215c76cf7cc7e45b49fb`, 34 migrations / 74 paths / 80 operations이었다. #31의 전체 제출·폭탄방 신고/선판정·검수 승인/반려·원 maid 재청소 source는 현재 `main`/production `api` bundle에 반영됐지만 hosted 역할별 positive smoke는 미확인이고 inspection queue pagination은 비차단 P2 후속이다.
- #93/#95/#96의 원청소 earning 기반 주차 조회·`OPEN → PAYING`·bounded pagination은 `dev@e55f0e9be2f26a1a3700b8d31ba1958dcbe65b3d`, 36 migrations / 77 paths / 83 operations에 source 통합됐다. #94는 typed compensation provenance, complaint/appeal/correction, signed adjustment/carry-forward, 외부 지급 결과·`CHECK/PAID` command 정책을 확정했고, source 구현 상태는 아래 #100과 후속 #101~#103 항목에서 각각 추적한다. main/recovery/production을 변경하거나 향후 병합 SHA를 선기록하지 않는다.
- #100 complaint/appeal/correction source는 PR #104로 통합됐고 현재 `main`/production source에도 반영됐다. 원 승인 수익의 typed FK chain, immutable decision/response/event와 current pointer CAS, live-session RLS 및 `no-store` 계약을 유지한다. 과거의 30일 접수·7일 응답 차단은 #305/#306 결정으로 폐기됐고 후속 append-only migration 후보가 시간 기준을 알림용 metadata로만 유지한다. hosted 역할별 read/positive mutation smoke는 미확인이므로 source 배포만으로 현재 사용 ✅로 판정하지 않는다.
- #101 complaint 재작업/typed compensation earning은 PR #105로 `dev@a5c48673ff339e5a338356c77ce83e8cf40ee21a`에 통합됐으며 38 migrations / 86 paths / 93 operations다. confirmed current decision을 typed `post_approval_complaint_reclean` target과 연결하고 server가 안전한 당일 접근 창을 증명한 경우에만 published template·notified assignment·assignee·amount를 admin CAS로 고정한다. 같은 maid는 amount 0 decision만 보존하고 earning 0건, 다른 maid는 현장 완료와 승인 뒤 amount가 0이어도 typed entitlement/earning 각 1건을 생성한다. 원청소/compensation earning은 nullable typed FK exactly-one CHECK이고 기존 #31 identity를 보존한다. pre-start semantic correction과 generic reassignment는 ghost/assignee drift를 막으며, 시작 뒤 correction은 operational source/current divergence를 노출한다. raw compensation decision은 live-session admin만 읽고 maid projection은 cross-maid UUID/타 보상액을 숨긴다. developer 감사에는 두 #101 event의 safe summary만 노출하고 raw state/request hash/maid cross-sensitive 필드는 제외한다. main/recovery/production은 변경하지 않았고 현재 사용 가능을 뜻하지 않는다.
- #102 signed adjustment/carry-forward는 PR #106으로 `dev@cb26650221b3e47804edafd51cad5bfc8872c349`에 통합됐으며 39 migrations / 90 paths / 97 operations다. correction은 earning 또는 adjustment 한 건의 typed FK와 signed delta를 보존하고, reversal은 source의 미반전 전액을 정확히 반대 부호로 한 번만 기록하며 root cumulative entitlement가 0 아래로 내려가지 않는다. payment-start와 adjustment command는 receipt → global advisory → actor → adjustment book → cycle → sorted source 순으로 잠근다. net이 0 이하면 payment event 없이 immutable offset settlement로 OPEN cycle을 경제적으로 동결하고, 음수 크기만 바로 다음 KST 주차로 한 칸씩 이월한다. PAID/offset-settled cycle의 late earning은 명시적 admin command가 원본을 수정하지 않고 다음 주차의 positive `late_earning_carry` adjustment로 한 번만 옮긴다. 공개 조회는 signed adjustment/carry/payable과 `offsetSettled`를 bounded projection으로 제공하며 live-session RLS, audit/outbox, Fastify/Edge/OpenAPI parity를 유지한다. main/recovery/production에는 승격하지 않았다.
- #103 외부 전액 지급 결과는 PR #107로 `dev@3297679ca2e903e68cfa2dd9e7bc137341c5b27d`에 source/dev 통합됐으며 40 migrations / 93 paths / 100 operations다. 기존 `payment_started` event를 immutable attempt identity로 연결하고, `TRANSFER_RESULT_UNCERTAIN` CHECK, `NO_TRANSFER_CONFIRMED` OPEN 복귀, 양수 locked snapshot 전액 PAID result를 typed append-only evidence로 보존한다. 40번째 migration 이후의 payment projection transition과 event/attempt/result 양쪽은 deferred commit invariant로 서로를 exact하게 요구하며 과거 CHECK/PAID evidence는 추측 backfill하지 않는다. client amount/`paidAt`은 받지 않고 server time과 cycle CAS를 사용하며 OPEN 복귀 뒤 재시작은 새 attempt다. 최초 method는 `bank_transfer`, reference는 8~64 ASCII allowlist·영문/숫자 필수·7자리 연속 숫자/URL-like 거부 뒤 uppercase canonical global unique다. 이 형식은 실제 provider 계약 미확정 동안의 fail-closed source 계약이며 canonical reference는 admin result에만 보이고 maid/developer/audit/notification에는 숨긴다. provider HTTP, 영수증·계좌·수취인 PII·secret/raw payload 저장은 없고 main/recovery/production은 변경하지 않았다.
- #108 알림함, #109 typed catalog/grouping/writer, #110 encrypted Web Push subscription, #111 delivery ledger/worker와 #112 VAPID/provider HTTP source까지 순차적으로 dev에 통합됐다. #112 승인 exact head `eb243c54ebf24cd932d70cb1c6423fa4f319c050`와 PR #119 병합 commit `dfc98b1474f9f890851d49bd904869181d0d7880`의 tree는 동일하고 독립 QA 98/100, P0/P1/P2 0, required `application`/`migration` PASS다. PR #122 문서 동기화와 #124 pgTAP fixture 안정화를 반영한 integration base는 `dev@569bbb62e07a484fe2f6aa67520d6f10797e44f5`이며 기능 snapshot은 45 migrations / 98 paths / 105 operations다.
- #73은 기존 45 migrations를 수정하지 않고 `cleaning_targets_reservation_room_fk`의 검사 시점만 기존 planned graph의 다른 복합 FK처럼 commit으로 맞추는 46번째 append-only migration이다. FK와 `CHECKOUT_PLANNED_CONTRACT_NOT_ATOMIC` commit trigger는 모두 유지된다. unassigned·draft room move, notified/checked-in 거부, command replay/rollback, 과거 notified room snapshot, room-change↔notify/checkout 경합을 source 회귀로 고정하며 public HTTP/OpenAPI 계약은 바꾸지 않는다.
- #46은 기존 46 migrations를 수정하지 않은 47번째 append-only private password-change receipt와 password-specific shadow version으로 source/dev에 통합됐다. `(actor, command, key)`와 시작 session digest, actor 단위 미완료 1건, lease/claim으로 Auth mutation을 직렬화하며 비밀번호 원문·변환값·hash/HMAC/verifier·token·raw session ID는 저장하지 않는다. `auth.users.encrypted_password`가 실제로 바뀔 때만 private trigger가 hash를 복사하지 않고 무작위 nonsecret version을 회전하며, response loss는 receipt version·현재 private version·재전송된 새 비밀번호를 모두 확인한 뒤 profile gate·다른 session revoke·audit exactly-once·receipt 완료를 한 transaction으로 수렴한다. release/main·production 승격은 별도 gate다.
- Issue #220/PR #221 후속 source와 #238 hotfix가 구성했던 과거 v0.4.0 snapshot은 이후 v0.5.0과 v0.5.1로 대체됐다. 안전 fixture 기반 예약·PIN mutation과 Issue #112/#137 hosted provider activation은 source/runtime 배포와 별도다.
- Issue #236의 76번째 `developer_room_catalog_capacity` migration은 developer 전용 안전 카탈로그, 객실 유형 인원 preview/commit, 객실 추가, 객실 비활성화 preview/commit과 예약 인원 상한 재검증을 추가한다. Issue #228의 77번째 `room_status_admin_correction`, #245의 78번째 `reservation_bookability_optional_guest_count`와 함께 OpenAPI `0.5.1` 128 paths / 138 operations를 구성하며 현재 `main`/production에 반영됐다.
- #46, #128, #131, #136, #137, #140, #133의 source는 `dev`와 v0.3.0 production source에 반영됐다. #137의 API와 `room-pin-sheet-sync` bundle도 배포됐지만 hosted target/서비스 계정/ACL/Secrets/Cron/positive smoke는 미완료다. #156/#165 checkout template API와 선택형 duration 계약은 56번째 migration 및 `api` v16으로 production에 반영됐다. `standard`, `premium`, `oceanPremium`, `oceanFamily`의 checkout template은 각각 v7 exactly-one으로 게시됐고 슬롯 수는 10/11/13/15, `durationMinutes`는 모두 `null`이다. 이 게시 완료는 예약 success smoke의 대체가 아니며 안전한 fixture 부재로 해당 mutation은 명시적으로 SKIPPED 상태다.
- wireframe에는 퇴실점검을 관리자가 직접 완료하거나 퇴실 청소 현장 완료로 대체하는 동작이 있지만, 고정한 제품 정책 문서에는 이 lifecycle의 정본이 없다. 이를 현재 구현만 보고 schema/API로 확정하지 않는다.
- Issue #36과 v0.2.0 운영 smoke를 거쳐 Supabase-only production runtime을 채택했다. Fastify는 삭제하지 않고 개발·회귀 검증과 rollback 기준선으로 유지한다. 이후 dev source가 존재한다는 사실만으로 production 배포 또는 hosted 사용 가능을 선언하지 않는다.

원격 운영·복구검증 프로젝트는 Git과 SQL 내용은 대응하지만 migration version은 서로 다르다. `supabase db push`로 자동 추론하지 않고 `docs/RELEASE_V0.2.0.md`의 검증된 mapping과 MCP 순차 적용 절차를 사용한다. 2026-08-29 기준 운영 Security Advisor는 0건이며, 실제 source 병합·원격 적용·tag 상태는 Release Issue #24가 추적한다.

### Issue #1 `v0.2.0` 당시 source release 범위

다음 항목은 release candidate `4da80cb` 당시 계약이다. source가 `main`에 병합됐는지, 운영 migration까지 적용됐는지는 서로 다른 상태이며 Release Issue #24에서 확인한다. 특히 당시의 PIN 배정 차단 문구는 #140 이후 계약으로 대체됐고, 이 문서 갱신만으로 production 동작이 바뀌었다는 뜻은 아니다.

- 객실 목록·상세는 점유, 청소 필요, 배정 차단/가능과 안정적인 reason code를 독립 축으로 반환한다.
- 객실 기준정보, 운영 차단, 이슈, PIN 동기화는 최신 active admin과 객실 `state_version`을 재검증하는 원자 명령이다. #330 촛불 전용 명령만 active admin/maid와 live session을 허용하며 일반 객실 명령 권한은 그대로다.
- 예약 생성·일정 변경·취소·수동 체크아웃·시각 기반 전이는 예약/객실 lock, CAS, actor별 idempotency key와 request hash를 사용한다.
- 예약 일정 revision, 입실 준비 의무, 예약별 비공개 퇴실 청소 의무, 점유 event를 추가하고 원장을 UPDATE/DELETE하지 않는다.
- 고객명은 API 서버가 AES-256-GCM으로 암호화하며 명령 응답·감사 payload에 원문이나 암호문을 포함하지 않는다.
- 고객명 idempotency fingerprint는 암호화 키와 분리된 안정적 server HMAC pepper를 사용해 key rotation 전후 request hash를 보존한다.
- 예약 목록은 고객명을 반환하지 않고 관리자 단건 상세에서만 복호화한다. 체크아웃/취소 후 180일 보존 만료는 예약 전이 worker가 처리하며 멱등성 hash에는 암호화 키와 분리된 HMAC pepper fingerprint만 사용한다.
- 당시에는 PIN 원문을 저장하지 않고 동기화 상태와 version만 기록하며 `verified`가 아닌 객실의 고객 배정을 차단했다. **#140과 #275 이후 source 계약은 이를 대체해** `unconfigured`/`mismatch`를 예약 생성·변경·배정과 현재 담당자의 일반 PIN reveal에 대한 비차단 경고로 유지한다. 실제 체크인과 물리 PIN change/confirm은 `verified` 및 권한·lease 검증까지 fail-closed한다. production 적용은 별도 release/운영 승인 전까지 완료로 간주하지 않는다.
- 객실 전체 운영 projection은 관리자 전용이다. 메이드는 자신의 현재 배정·수행 범위 projection만 후속 업무 API에서 제공받는다.
- 당시 연박/추가 수동 청소 요청은 안정적인 target ID로 생성하고 시작·PIN 공개 전까지만 CAS soft cancel했다. **2026-10-02 #326 B안·#348의 현재 사용자 결정은 PIN 공개 제한을 제거**하고 배정/통보 후 실제 착수 전 취소를 허용한다. 당시 release 이력을 현재 정책으로 재사용하지 않는다.
- 예정 전이 worker는 production에서 활성 관리자 actor를 필수로 하며 시작 시 검증 실패를 숨기지 않는다. catch-up은 퇴실을 입실보다 먼저 처리해 같은 instant의 인접 예약을 한 batch에서 전이하고, 완전히 지난 미입실 예약은 가짜 check-in 없이 종결한다.
- checkout obligation↔target은 deferred commit-time 검증까지 포함해 종료 상태가 반쪽만 저장되지 않게 하고, preparation obligation↔승인 submission/attempt는 직전 점유 종료 이후·해당 체크인 이전 시간창 안에서 target 접근 가능 시각 이후 `attempt 시작 → 현장 완료 → 종료 → 제출 → 승인` 순서를 검증하며 append-only 1회 소비 원장까지 강제한다. PIN lease↔현재 assignment/attempt는 최신 verified PIN version까지 업무 동일성을 복합키와 DB 검증으로 강제한다.
- 다음 예약 변경은 종결된 과거 의무를 덮지 않는다. 미배정 target은 schedule revision으로 마감을 갱신하며 private 미통보 draft는 stale로 처리한다. 통보된 target은 명시적 재계획 전까지 충돌로 거부한다.
- 타입별 인원 상한, 프런트 대표 상태, 퇴실점검 lifecycle은 이번 변경에서 확정하지 않는다.
- Docker Desktop 복구 후 fresh local DB reset, 역할별 SQL 회귀 검사, DB advisor를 실행할 수 있다. 각 변경은 실제 실행 결과를 PR에 기록하며 실행하지 않은 검증은 완료로 표현하지 않는다.

### Issue #6 `v0.2.0` source release 범위

- 당시 가능일 제출은 일요일 12:00–23:59 KST와 다음 월요일 `week_start`만 허용했다. 이 시간창은 Issue #229의 현재·다음 주 상시 직접 제출 계약으로 대체됐다.
- 메이드·주차별 current version은 `expectedVersion` CAS와 advisory lock으로 직렬화하며 과거 version과 7개 날짜 row를 삭제하지 않는다.
- 마감 뒤에는 pending 변경 요청을 만들고 활성 관리자의 승인 시에만 새 current version을 추가한다. 반려도 결정·사유·행위자·시각을 보존한다.
- idempotency receipt는 `(actor_id, command_type, idempotency_key)` 범위다. 같은 범위의 같은 payload는 기존 결과를 반환하고 다른 payload 재사용은 거절하며, 다른 actor 또는 command의 같은 raw key는 독립 요청이다.
- 조회 RLS는 활성 관리자의 전체 범위와 활성 메이드 본인 범위만 허용하며, 직접 DML과 비활성·제한 capability 제출은 차단한다.
- 관리자 후보 projection은 current version에서 해당 날짜가 available인 활성 maid만 반환한다.

---

## 15. 아직 사용자가 결정해야 할 사항

AI는 아래 항목을 암묵적으로 확정하지 않는다.

1. 투숙 중이면서 청소가 필요한 객실의 **프런트 대표 표현**: `DOCS/17` 우선순위와 `DOCS/20`/현재 wireframe의 주 상태+하위 상태 중 어느 쪽인지. 백엔드 독립 축은 이 결정과 무관하게 유지한다.
2. 기본/최대 숙박 인원은 2026-10-25 현행 네 타입 값으로 확인됐다. 이후 변경은 developer 영향 미리보기·확정 절차를 따른다. 타입별 예상시간 정책은 폐기되어 결정 대상이 아니다.
3. current role 단일값과 역할 이력/복수 역할 구조 중 어느 모델을 채택할지. 단, `upload_only`는 별도 역할이 아니라 제한 capability다.
4. 재제출 version을 사용자 화면에서 어떻게 노출하고 비교할지
5. Google Drive의 실제 운영 계정·OAuth 자격증명·용량/비용 감시와 도어락·향후 송금·OTA/PMS·push의 실제 공급자·자격증명/비용. 사진 저장 provider 자체는 Google Drive로 확정이다.
6. 608호는 2026-10-25 사용자 확인에 따라 차단을 유지하며 나중에 사용자가 해제한다. 실행 직전 실제 차단 상태는 다시 관측한다.
7. wireframe의 퇴실점검을 제품 범위로 유지할지와 수동 완료/청소 완료 대체 규칙

미확정 항목도 확장 가능한 schema는 설계할 수 있다. 다만 한쪽 정책을 강제하는 irreversible migration, purge, 지급 로직은 결정 전 배포하지 않는다.

---

## 16. AI 작업 절차

백엔드 작업을 시작할 때 다음 순서를 따른다.

1. `AGENTS.md`와 이 문서를 끝까지 읽는다.
2. 요청이 `[확정]`, `[미확정]`, `[데모]` 중 어디에 속하는지 적는다.
3. 현재 migration/API와 제품 계약의 차이를 먼저 확인한다. ERD/DBML의 table 수나 구조를 목표라고 가정하지 않는다.
4. 한 bounded context만 선택해 schema → constraint/RLS/RPC → service/route → test → docs 순으로 구현한다.
5. 기존 migration이 원격에 적용됐는지 확인한다. 이미 적용된 migration은 수정하지 않고 새 migration을 추가한다. 아직 적용되지 않은 baseline은 확인 결과와 호환성 영향에 따라 amend/squash 또는 append 전략을 명시적으로 선택한다.
6. table write 권한, cross-row 정합성, stale version, retry, concurrent request, audit/notification side effect를 함께 검토한다.
7. 실제로 실행한 검증과 실행하지 못한 검증을 구분해 기록한다.

### 변경 완료 전 최소 검사

```bash
npm run typecheck
npm test
npm run build
npm run db:manifest:verify
```

전체 `db:verify`/SQL/upgrade/경합은 최종 릴리스 검증에서 수행한다. 개발 manifest PASS를
전체 migration 검증 완료로 표시하지 않는다. 필요 시 Docker는 지정 Safe Start 규칙을 따른다.

업무 mutation을 추가했다면 최소 다음 테스트를 포함한다.

- admin / 담당 maid / 다른 maid / 비활성 / upload-only 권한 matrix
- 정상 전이와 `INVALID_TRANSITION`
- stale `expectedVersion`
- 같은 idempotency key + 같은 payload 재시도와 같은 key + 다른 payload 충돌
- 실제 Postgres에서 예약 overlap, 동일 예약 수동/예정 checkout의 청소 중복, 담당 변경 vs 시작, 제출 재시도, 승인 vs 반려, earning entitlement 중복, 동일 earning의 두 payroll cycle 포함, payroll 선점, PIN lease, 마지막 관리자 비활성·퇴사·삭제·role 변경 경쟁 조건
- audit event와 notification/outbox의 원자성
- PII/PIN이 response, log, notification에 나타나지 않음

### PR에 반드시 적을 내용

- 어떤 제품 규칙을 구현했는지
- 변경한 schema/API와 migration 전략
- 새로 강제되는 불변식
- RLS/권한 변화
- 멱등성·동시성 처리
- 실행한 검사와 실행하지 못한 검사
- 남은 `[미확정]` 사항과 이번 변경이 고정하지 않은 범위

---

## 17. 2026-09-26 v0.6.5 배포 전 권장 순서 (과거 기록)

아래 순서는 #309/#310 당시 계획이다. v0.6.5 적용 완료·hosted positive SKIPPED는
[릴리즈 기록](./RELEASE_V0.6.5.md)에 보존한다. 현재 source 작업 순서는 [개발 오케스트레이션](./DEVELOPMENT_ORCHESTRATION.md)을 따른다.

P2 배정부터 #112 Web Push provider, #73/#46/#128/#131/#136/#137/#140/#133/#156/#165/#169, #229/#231/#236/#228/#245와 후속 release source까지 production에 누적 반영됐다. 2026-09-26 KST 배포 전 production은 83 migrations / `api` ACTIVE v34 / OpenAPI 0.5.1 129 paths / 139 operations이며 기존 네 checkout template 데이터도 보존됐다. v0.6.5는 84번째 `complaint_deadlines_non_blocking` 한 건만 추가하는 후보이고, 안전한 fixture가 없어 실행하지 않은 positive mutation은 전체 release PASS로 표현하지 않는다.

1. v0.6.5 release exact head의 required CI와 독립 QA를 완료하고, 검증된 `release/v0.6.5`만 `main`에 병합한다.
2. production을 read-only로 재확인해 83 migrations / head `maid_pin_immediate_reveal`이 아니면 중단한다. 일치할 때만 84번째 `complaint_deadlines_non_blocking` 한 건을 적용하고 exact main의 `api` bundle만 배포한다.
3. 운영 health와 OpenAPI 0.5.1 / 129 / 139를 재확인하고, 안전한 기존 complaint fixture가 있을 때만 기한 경과 접수·응답과 무응답 종결 차단을 hosted smoke한다. fixture가 없으면 SKIPPED 상태를 PASS로 바꾸지 않는다.
4. Issue #137 hosted Google Sheets와 Issue #112 Web Push activation은 실제 대상/자격증명/주기 승인 뒤에만 진행하며 v0.6.5 API 배포와 섞지 않는다.
5. Issue #12 backup/recovery는 매일 03:00 KST, 지정될 운영 PC의 바탕화면 하위 전용 폴더에 최근 15일분을 보관하는 정책으로 유지한다. 운영 PC 설치 전에는 경로와 스케줄을 활성화하지 않는다.

source/dev 완료, release/main 승격, production migration/secret/Edge/Cron 활성화는 서로 다른 gate다. 실제 Postgres RLS·동시성·복구 테스트를 계속 CI 필수 gate로 둔다.

기능 수를 빨리 늘리는 것보다 **삭제 불가 이력, 돈, 권한, 중복 방지**를 먼저 맞추는 것이 우선이다.

### 담당 교대와 주급 정정 (#657, 개발 계약)

- 관리자는 `POST /v1/cleaning/performer-corrections/preview`에 `assignmentId` 또는 `submissionId` 중 하나, 새 `maidProfileId`, `reason`을 전달한다. 원 담당자와 새 담당자, 변경 시점의 단계, 귀속 주차와 정산 주차, 부호가 있는 양쪽 차액을 확인한다.
- `POST /v1/cleaning/performer-corrections`에 5분 미리보기 토큰과 `Idempotency-Key`를 보내 확정한다. 응답 유실 시 같은 토큰과 키를 재전송한다. `PERFORMER_CORRECTION_STALE`이면 최신 상태에서 다시 미리보기한다. 진행 중 교대에도 사용할 수 있다.
- `GET /v1/cleaning/performer-corrections`는 해당 청소 대상의 변경 이력을 최신순으로 제공한다. 메이드는 본인이 이전 또는 새 담당자인 기록을 본다. `previousDelta`와 `newDelta`는 교대 당시의 금액이다. 이후 검수에서 발생한 수익은 `postedPreviousDelta`, `postedNewDelta`, `lastPostedWeekStart`에서 확인한다. 여러 번 교대했으면 실제 차감 대상이 원 수익자일 수 있다.
- 원래 제출자·사진·검수·지급 이력은 보존한다. 미제출 사진은 이전 수행에 남아 관리자가 확인할 수 있다. 새 담당자는 자신의 수행에 증빙을 올린다. 지급한 주차는 원 지급 기록을 유지하고 열린 주차에 이전 메이드 차감과 새 메이드 가산을 남긴다.
- 주급에서 `performerAccrualAmount`와 `performerExpectedAmount`는 업무 귀속 주차의 현재 담당 기준 금액이다. `payableAmount`는 실제 정산 주차 기준 지급 가능액이다. UI는 명세의 개별 차액을 이 합계에 재가산하지 않는다. 두 메이드에게 담당 변경 알림을 기록하며 기기 푸시 수신은 구독과 알림 권한에 따른다.

### 청소와 독립된 추가 급여 (#658, 개발 계약)

관리자는 청소 건수가 0인 메이드에게도 월요일을 시작일로 지정해 양의 원화 금액과 사유를 등록할 수 있다. 관리자와 대상 메이드가 주급 상세에서 같은 추가 급여를 조회한다. 같은 등록을 재전송하면 같은 원장 건을 반환한다. 지급이 잠긴 주차는 지급액과 원본 지급 기록을 유지하고, 추가분을 정산 가능한 주차로 넘긴다.

관리자 등록은 `POST /v1/payroll/manual-additions`, 명세는 `GET /v1/payroll/entries?kind=adjustments`를 사용한다. `weekStart`는 추가 급여의 대상 주차, `availableWeekStart`는 정산 가능한 주차, `paidWeekStart`는 지급이 끝난 주차다. 원장 금액은 `adjustmentAmount`와 `payableAmount`에 반영된다. 화면에서 내역 금액을 합계에 다시 더하면 중복 계산된다.

### 지연 청소의 날짜 기준 (#616, 확정)

퇴실일과 원 업무일은 보존한다. 담당 통보 이력과 완료 전 예상 주급은 해당 배정 버전의 예정 청소일을 따른다. 과거 날짜의 배정 조회에도 같은 기준을 적용한다. 현장 완료 후에는 한국 시간의 실제 완료일을 사용하고, 확정 수익은 원장의 earned_on을 따른다. 기존 오늘·내일 배정 범위를 유지한다.
