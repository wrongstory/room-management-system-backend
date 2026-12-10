# v1.0.22 예약·청소 회차 릴리스 후보

## 변경 범위

- 실제 입실 근거와 스케줄러 기록 시각을 구분한다. 관리자 예약 상세에서 실제 입퇴실 검토 사유를 확인할 수 있다.
- 142호 유형의 현장 준비 확인과 637호 유형의 운영자가 확인한 실제 퇴실을 각각 다음 입실 준비 판정과 현재 배정 조회에 연결한다.
- 대실은 같은 한국 날짜 안의 예약 유형이다. 예약별 계획 청소와 같은 객실의 순차 청소 회차를 지원한다.
- 대실이 포함된 정기 예약 백업 소스는 [캐슬디아트 백업 PR #13](https://github.com/yeosucastletheart-cyber/reservation-backup/pull/13)으로 백업 저장소 main에 반영했다.

## 적용 대상

운영 예비 조회 기준은 180개이며 head는 `inspection_reclean_assigned_replacement`다. 적용 전에 실제 전체 이력의 버전·이름·내용을 정확히 다시 대조한다.

| 순서 | 소스 migration | 역할 |
| --- | --- | --- |
| 181 | `20261210001358_day_use_reservation_type.sql` | 대실 예약 유형 추가 |
| 182 | `20261210001407_day_use_reservation_contract.sql` | 대실 기간과 예약·청소 계약 적용 |
| 183 | `20261210001521_room_field_readiness_confirmation.sql` | 현장 준비 확인 근거 조회·기록 |
| 184 | `20261210001536_assignment_checkout_rounds.sql` | 같은 객실의 순차 퇴실 청소 회차 |
| 185 | `20261210002147_reservation_arrival_evidence_guard.sql` | 실제 입퇴실 근거·보류 처리와 관리자 조회 |
| 186 | `20261210003100_operator_confirmed_assignment_schedule_evidence.sql` | 확인된 실제 퇴실의 배정 기록 연결 |

이전에 실행한 운영 사실 정정은 [정정 기록](OPERATIONS_RECOVERY_20261210.md)을 따른다. `scripts/operations/20261210_*.sql`은 근거 기록이며 이번 적용에 포함하지 않는다.

## 승인 및 검증

1. 개발 PR #702를 검증하고 `dev`에 통합한다.
2. 최종 Git 입력을 고정한다. `AGENTS.md`에 따라 **별도 명시 승인 후** `release/v1.0.22 → main` PR에서 격리 DB의 186개 적용과 SQL·권한·업그레이드·경합을 한 번 검증한다. 142호 유형의 현장 증거, 자동 입퇴실 보류와 관리자 조회, 대실 시작·검수·수당 회차, 실제 퇴실 정정에 연결된 동일 청소 ID를 포함한다.
3. 검증에 통과한 입력을 main에 병합한 뒤 동일 DB 검증 증거의 재사용을 확인한다. 운영에는 실제 pending 여섯 건을 확인한 뒤 **운영 적용을 별도로 승인받아** 순서대로 적용한다.
4. 검증된 같은 main 커밋에서 `api`, `room-pin-sheet-sync`, `reservation-scheduler`를 배포한다. 세 배포와 공개 health·OpenAPI 전문 일치가 통과하면 workflow가 같은 커밋에 태그를 기록한다. 작업자 함수 버전과 실제 정기 스케줄러 heartbeat는 배포 후 별도로 확인한다. heartbeat에는 전이 합계만 있으므로 퇴실 보류 건수는 기존 정기 서명 호출 응답의 `transitions.blocked_checkout_count`만 읽어 확인한다. PIN 시트를 새로 활성화하거나 작업자를 시험 호출하지 않는다.
5. 프런트 연결 뒤 이미 확인된 142호 증거, 637호의 원본 청소 대상, 장기 13실, 새 대실 표시를 읽기 위주로 검증한다. 실제 운영 예약 생성·변경은 승인된 검증 자료에 한한다. #703은 완료 근거가 모일 때까지 열린 상태로 유지한다.

Swagger Pages는 운영 API의 `/openapi.json`이 릴리스와 일치한 뒤 수동 갱신한다. OpenAPI 문서 버전은 0.6.0, 경로 182개와 작업 198개를 사용한다.

현재 **Full DB NOT RUN**이다. 개발 manifest와 합성 검사 성공은 actual migration·권한·경합이나 운영 API 배포 성공을 뜻하지 않는다.
