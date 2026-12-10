# 2026-12-10 입퇴실·준비 확인·대실 보완

## 범위와 반영 단계

프런트 [수정 PR #446](https://github.com/makee-ham/room-management-system/pull/446),
[운영 출시 PR #447](https://github.com/makee-ham/room-management-system/pull/447)의 후속 요청이다.
프런트의 이미 입실한 예약 조회·변경 수정은 배포돼 있으며, 아래 작업은 백엔드 계약과 운영 기록 정정이다.
프런트 UI는 이번 PR에서 수정하지 않았다.

운영 확인 시각은 모두 Asia/Seoul이다. 12월 10일 오전 원격 정본을 다시 읽었으며,
초기 전달 내용에 없던 637호 09:11 수동 퇴실까지 확인했다. 운영자가 이 대화에서
확인한 실제 시각·현장 사실만 정정 근거로 사용했다.

- **운영 데이터 정정 완료:** 장기 13실의 실제 입실, 637호의 실제 입퇴실·체류 구간·동일 청소 대상의 시작 가능 시각, 142호의 새 현장 준비 관찰 감사.
- **백엔드 기능 변경:** 별도 feature → dev PR의 소스 후보. 아래 신규 SQL/API는 운영 미배포다.
- **DB 검증:** manifest·문법·합성 application 검증과 실제 DB 검증을 구분한다. migration 적용·전체 DB/SQL/upgrade/경합은 사용자 승인 전 **Full DB NOT RUN**이다.
- feature PR CI는 application/manifest만 실행한다. 승인 전 release/hotfix PR을 만들거나 전체 DB 실행을 유발하지 않는다.

## 1. 637호 정정 결과

예약 `15ea6de6-cddb-47cf-a1c8-5f7996efa5e9`.

| 항목 | 정정 전 확인 | 정정 후 |
|---|---|---|
| 예정 입실 | 12/9 16:00 | 동일 |
| 예정 퇴실 | 12/10 11:00 | 동일 |
| 실제 입실 | 12/10 07:42:00.894 자동 처리 | **12/9 19:00** — 운영자 확인 |
| 실제 퇴실 | 12/10 09:11:12.823 수동 명령 기록 | **12/10 09:30** — 운영자 확인 |
| 예약 상태 | checked_out | checked_out |
| 현재 체류 구간 | 자동 처리 시각 ~ 수동 명령 시각 | 확인된 실제 입퇴실 구간 |
| 계획/현재 퇴실 청소 대상 | `be943f50-c520-45b2-89fe-4b48df465c55` | 동일 ID |
| 청소 시작 가능 시각 | 09:11:12.823 | 09:30 |

09:30이 지나기 전에는 실제 퇴실을 미래 사실로 쓰지 않았다. 정정 직전 CAS와 청소
담당·수행 이력을 다시 확인했고, 미배정·미착수 0건 상태에서 처리했다. 새 담당 배정이나
수행이 생겼다면 스크립트가 전체를 중단하도록 했다. 다른 대상의 청소가 보정할 투숙 구간과
충돌하는 경우도 중단한다.

기존 07:01 점유 정정, 07:42 자동 입실, 09:11 수동 퇴실 event는 모두 보존했다.
기존 segment는 `ACTUAL_CHECK_IN_CORRECTED`로 종료 이력에 남고, 확인된 실제 구간을
새 segment로 연결한다. 일정 revision, 예약 예정 시각, 청소 대상·obligation ID,
서비스일, 요금·사진 템플릿 snapshot은 보존했다.

기술 실행자가 임의의 관리자 profile을 사칭하지 않도록 정정 감사의 actor는 null이며,
`confirmationSource=operator_statement_in_support_task`,
`executor=authorized_operational_repair`와 전체 before/after를 기록했다.
감사 키는 `ops-20261210-room637-actual-times-confirmation`이다.

청소 schedule revision의 필수 `changed_by`에 사람을 임의 지정하지 않았다.
별도 `cleaning_target.actual_checkout_corrected` 감사가 원 일정·확인된 실제 퇴실·
대상 identity·snapshot을 담는다. 새 migration은 이 **정확한 두 감사 사건의 연결**을
현재/새 배정 조회의 근거로 인정한다. 이미 통보된 과거 snapshot은 덮지 않는다.
이 조회 보완은 운영 배포 전까지 아직 적용되지 않는다.

재실행 가능한 보수적 정정 소스: `scripts/operations/20261210_confirmed_room637_stay.sql`.
이 파일은 migration/CI에서 자동 실행되지 않는다.

## 2. 장기 투숙 13실

운영자는 전 객실 실제 투숙 중이며 실제 입실은 **12/9 17:00**이라고 확인했다.
원격 기록도 전 객실에서 **12/10 07:42:00.894**에 같은 스케줄러 처리로 입실한 사실을
확인했다. 원 예정 입실 **12/9 16:00**을 실제 시각으로 복사하지 않았다.

| 객실 | 예정 종료 | 실제 입실 정정 | 퇴실 청소 graph |
|---|---|---|---|
| 117, 359, 449, 461, 510, 553, 558, 559, 762 | 미정 | 12/9 17:00 | obligation/checkout target 모두 0건 유지 |
| 332 | 2027-01-09 11:00 | 12/9 17:00 | 기존 obligation/target 각 1건 유지 |
| 454, 455, 459 | 2027-02-28 11:00 | 12/9 17:00 | 기존 obligation/target 각 1건 유지 |

13건 모두 active/actual checkout null을 유지한다. 이전 자동 입실 event와 segment는
삭제하지 않았고 예약·stay·신규 current segment의 실제 입실을 함께 맞췄다.
예정 시각과 청소 graph의 전후 JSON 일치 검사, 방이동/점유 정정 이력 부재,
예약/객실 CAS, 미퇴실 사건 부재를 한 트랜잭션에서 확인했다.

감사 키: `ops-20261210-long-stay-confirmation:<reservation UUID>`.
소스: `scripts/operations/20261210_confirmed_long_stay_arrivals.sql`.

### 영향 범위 확인

조회 시 전체에서 예정 입실 후 등록된 예약은 **22건**, 예정 시각보다 늦은 자동 입실
event는 **14건**이었다. 해당 14건은 이번 13실과 637호다.
나머지 8건은 아래 종료된 과거 예약이며, 실제 입실 null·예정 시각 자동 퇴실 event만 있다.
확인되지 않은 실제 입실을 새로 채우지 않았다.

| 객실 | 예정 기간 | 상태 |
|---|---|---|
| 240 | 12/4 ~ 12/5 | checked_out / 실제 입실 미확인 |
| 542 | 12/1 ~ 12/4 | 동일 |
| 637, 654 | 11/25 ~ 11/26 | 동일, 이번 637 예약과 별개 |
| 649 | 10/31 ~ 11/1 | 동일, 퇴실 예정 이후 등록 |
| 461 | 10/10 ~ 10/12 | 동일 |
| 117 | 9/19 ~ 9/20 | 동일 |
| 352 | 9/16 ~ 9/18 | 동일 |

## 3. 자동 전이와 수동 명령의 의미

| 상황/명령 | 의미와 처리 |
|---|---|
| 점유 정정 `occupied=false` | 객실 사용 구간의 정정이다. 예약 퇴실 상태·실제 퇴실을 자동 생성하지 않는다. |
| 실제 퇴실 | 기존 manual-checkout 명령으로 상태 전이와 기존 계획 청소 활성화를 처리한다. |
| 잘못 기록된 실제 시각 | 운영자가 확인한 사실을 근거로 CAS·감사·이력 보존 정정을 한다. 예정 시각 복사는 금지한다. |
| 점유 정정 후 아직 실제 입실 기록이 없는 예약 | 자동 입실을 보류한다. `OCCUPANCY_CORRECTION_REQUIRES_REVIEW`를 제공한다. |
| 유효한 current segment가 없는 미입실 예약 | 자동 입실을 보류한다. `STAY_SEGMENT_REQUIRES_REVIEW`를 제공한다. |
| 점유 정정/종료 구간이 있는 예정 퇴실 | 별도 checkout guard로 보류하며 `blockedCheckoutCount`로 집계한다. 다른 객실의 스케줄러 처리는 계속한다. |
| 실제 입실 기록 없이 예정 종료가 지난 대실 | 실제 퇴실 기록·청소 활성화를 보류한다. 실제 사용 사실을 검토하거나 기존 미입실 예약 취소 명령을 사용한다. 기존 숙박·장기 catch-up 종료 정책은 유지한다. |

현재 객실을 찾는 helper는 과거/예약 객실로 fallback할 수 있으므로 그 반환값을 실제
점유 증거로 쓰지 않는다. 퇴실 guard는 실제 입실 값의 유무와 무관하게 canonical segment와
점유 정정 이력을 확인한다. 운영자는 검토 후 실제 사실에 맞는 명령을 선택한다.

LIVE 객실 `arrival`에 선택 필드 `actualCheckInSource`, `actualCheckInRecordedAt`를 추가한다.
출처는 `OPERATOR_CONFIRMED`, `SCHEDULER_PROCESSING_TIME`, `LEGACY_UNVERIFIED`다.
기존 `recordedAt`는 예약 등록 시각으로 유지한다. 새 필드를 자동 처리 시각이 물리적 도착
확인인 것처럼 표시하지 않도록 프런트에 인계한다.

점유 정정으로 객실 현황에서 현재 예약이 빠져도 관리자는 기존
`GET /v1/reservations/{reservationId}`의 선택 항목 `transitionReview`로 해당 예약의
입실 보류 사유 배열과 현재 자동 퇴실 보류 사유를 조회할 수 있다. 이 조회는 최신 관리자
세션을 검사하며 자동 전이·점유·청소를 변경하지 않는다. 이미 취소되거나 종료된 예약은
보류 사유가 없다. 미사용 대실은 기존 취소 조건을 따르고, 실제 퇴실 확인에 한해 기존
수동 체크아웃을 사용한다. 조회 자체로 실제 입실을 확정할 수 없다.

## 4. 142호 현장 준비 관찰

운영자는 현재 현장에서 준비 완료를 확인했다. 12/10 **09:38:28 KST**에 별도
`room.field_readiness_confirmed` 관찰 감사를 추가하고 room version 5→6으로 갱신했다.
기준 감사는 `76a5a178-ebe5-40d8-aa3a-6c646146e7ea`(12/4 정상화)다.
과거 취소 대상·field_completed, 제출·검수·수당 이력은 변경하지 않았다.
`initialReadinessStatus=NOT_APPLICABLE`도 그대로 둔다.

현재 **PIN은 unconfigured**다. 청결 준비를 확인했다고 출입 PIN 설정/물리 동기 확인까지
완료한 것으로 간주하지 않는다. 신규 resolution은 `fieldReadinessStatus=CONFIRMED`와
PIN 해결 조치를 별도로 표시한다. 전체 실제 입실의 PIN·점유·청소·운영 차단은 유지된다.

새 backend helper/API 배포 전에는 이전 화면의 CLEANING_REQUIRED가 남을 수 있다.
현장 관찰 감사가 기록됐다는 사실과 새 판정 코드가 운영에 적용됐다는 사실을 구분한다.

API/오류/추가 청소 대체 경로는 [ROOM_FIELD_READINESS_20261210.md](./ROOM_FIELD_READINESS_20261210.md).
보수적 감사 소스는 `scripts/operations/20261210_confirmed_room142_readiness.sql`이다.

## 5. 대실과 같은 객실의 여러 회차

[DAY_USE_RESERVATIONS_20261210.md](./DAY_USE_RESERVATIONS_20261210.md)에 상세 계약을 인계한다.
`reservationType=day_use`, 같은 KST 날짜, `checkOutAt>checkInAt`, 기존 분 단위 정밀도다.
4시간 고정이나 새 최소 시간은 없다. 시간 구간 겹침 검사·기존 숙박/장기 계약은 유지한다.

각 예약은 별도 obligation/target을 가지며, 실제 퇴실 시 자신의 계획 대상을 재사용한다.
같은 객실의 복수 신규 배정은 서로 다른 예약·의무, 정상 graph, 선행 청소의 유한한 창,
선행 dueAt≤후속 예약 입실이 증명될 때 허용한다. 업무 활성화/시작은 실제 퇴실·점유·
선행 청소/검수 조건을 재검증한다. 계획 허용은 현장 착수 허용이 아니다.

프런트는 같은 날 대실의 표 누락, 1박 고정 표시, 여러 시간 구간 선택,
대실의 얼리/레이트 표시를 함께 보완해야 한다. UI 수정/배포 완료로 보고하지 않는다.

09:46:54 KST 운영 재조회에서 637호는 동일 청소 대상 1건·미배정·미착수 상태였고,
장기 13실은 모두 active·현재 체류 구간 1건이었다. 142호의 현장 확인 감사 1건과
PIN 미등록, 과거 취소 대상/field_completed 이력이 유지된 것도 확인했다.

## 6. 검증과 운영 적용

신규 SQL 회귀에는 유기한/무기한 공실 정정 후 scheduler 반복, 이미 자동 입실된 예약의
정정 후 퇴실 보류, 정상 예약 처리 유지, 4시간/임의 시간 대실 생성·변경·퇴실,
겹침 거절, 계획 청소 재사용, 같은 객실 여러 회차, 다음 입실 readiness 차단을 포함한다.
별도 두 회차 수행·제출·검수·수당 통합 시나리오도 합성 DB용으로 준비한다.

문법 parser PASS는 SQL 함수 타입·제약·경합 실행 PASS가 아니다.
최종 실제 DB 검증과 운영 migration/API 적용은 승인 후 릴리스 단계에서 수행한다.
이번 원격 DML은 확인된 운영 사실의 정정이며, 스키마 migration/DB reset을 실행한 것이 아니다.

### 개발 입력 검증 결과

| 검사 | 확인 결과 |
|---|---|
| 전체 Node 애플리케이션 테스트 | 257파일 / **6,753개 PASS** |
| TypeScript / build | PASS |
| Biome lint / 비밀정보 검사 / diff 공백 검사 | PASS; lint의 기존 비차단 경고는 유지 |
| 관련 Edge 런타임 회귀 | 9파일 / **208개 PASS**, 합성 환경 및 호스트 진단용 `--no-check` 사용 |
| Edge 타입·형식 | 독립 계약 3파일 타입 PASS, 변경 관련 14파일 형식 PASS. 전체 import graph 타입은 호스트 npm 타입 해석 문제로 정본 Docker CI에서 확인 |
| OpenAPI / 프런트 계약 / 템플릿 client 생성 | **182 paths / 198 operations / 401 ErrorCode**, 계약·생성 회귀 PASS |
| migration 목록·원본 해시 | 총 186개, 기존 180개 보존, 새 6개 및 독립 검토 해시 검증 PASS |
| SQL source grammar | PG15/17 parser PASS; PL/pgSQL 컴파일·실행을 의미하지 않음 |
| 실제 DB 적용 / pgTAP / 업그레이드 / 경합 | **Full DB NOT RUN** |

새 SQL fixture 6개는 기존 `supabase test db supabase/tests --local` 정식 suite에 자동으로
포함되며, fixture 추가·수정은 이전 최종 DB 성공 증거를 무효화한다. 신규 migration을
수정하고 manifest 해시만 다시 계산해 검증을 우회하는 경우도 source 회귀에서 거부한다.
최종 GitHub의 application·migration 결과는 이 변경 PR의 checks를 따른다. feature PR의
migration PASS는 manifest 검사 결과이며 전체 DB 실행 증거가 아니다.

릴리스 준비 시 운영 배포 workflow의 release version·manifest count·head 고정값도
이번 확정 출시 입력에 맞춰 갱신한다. 현재 `deploy-production-edge.yml`은 기존 v1.0.21의
검증된 운영 입력에 고정되어 있으며 feature PR에서 실제 배포를 실행하지 않는다.
이번 변경은 API 외에 `reservation-scheduler`의 보류 건수 heartbeat 집계도 포함하므로,
릴리스 배포 대상에 해당 worker를 포함하고 기존 PIN 동기화 배포 대상도 유지한다.
