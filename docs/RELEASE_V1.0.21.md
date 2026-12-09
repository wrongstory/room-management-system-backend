# v1.0.21 통합 운영 후보

## 범위

2026-12-09 사용자가 요청한 미개발 기능 완성과 대기 API의 통합 운영 적용을 준비한다.
사진 업로드, 검수 반려·재청소 복구·원청소비 정산, 제한 세션의 제출,
관리자 민원 종결과 기존 미배포 객실 준비·예약 취소·PIN 시트 갱신을 한 릴리스로 묶는다.

| 순서 | Migration | 사용자에게 달라지는 동작 |
| --- | --- | --- |
| 173 | room_initial_readiness | 관리자가 최초 객실 준비 확인을 기록한다. |
| 174 | cancel_unentered_reservation_after_schedule | 실제 입실·퇴실이 없는 예약은 예정 시각이 지나도 취소할 수 있다. |
| 175 | request_room_pin_sheet_changes | 일반 PIN 시트 갱신은 미반영 객실만 처리한다. |
| 176 | inspection_reclean_original_fee_and_current_work | 최종 재청소 승인에서 원청소비를 한 번 적립하고 현재 업무에 최종 회차를 표시한다. |
| 177 | inspection_reclean_recovery | 자동 재청소 배정이 막혀도 반려를 저장하고 관리자가 미배정 재청소를 복구한다. |
| 178 | complaint_administrative_close | 퇴사·비활성 원 담당자의 미응답 민원을 관리자가 사유를 남겨 종결한다. |
| 179 | limited_submission_revision | 허용된 제한 세션의 상세에 실제 제출 버전을 제공한다. |
| 180 | inspection_reclean_assigned_replacement | 다회 재청소 담당자의 수행 불가 교체도 최초 단가·증빙 기준·퇴실 의무를 유지한다. |

사진 전송은 이미지 요청의 첫 바이트와 마지막 유효 바이트부터 30초간 수신이 없을 때
중단한다. 다운로드·일반 응답 읽기의 기존 제한은 유지한다. 과거 정산의 일괄 보정은 없다.
기존 1–172번 운영 migration은 변경하지 않는다. #643의 미적용 구버전 파일은 현재
이력 뒤의 새 CLI 생성 파일로 통합했으며, 중복 담당 변경 후보 #659는 현재 수행자 정정
경로가 해당 업무를 처리하므로 추가 적용하지 않는다.

## 검증 근거

- 소스 후보: `f8110a47c388daa88875e80fe29c2849195ed67a`, tree `ef770de1ba4d77483d71e0d83027e4bd1d28d6ce`.
- Node: 249개 파일의 6,642개 검사 통과. Python: 147개 검사, ruff, mypy와 생성 클라이언트 검증 통과.
- 타입·빌드·린트·비밀값 검사, 다섯 migration manifest, API 계약과 생성 코드 검증 통과.
- 네이티브 Deno 2.1.4: 로컬 의존성과 합성 용도별 키를 사용한 9개 묶음의 172개 실행 검사 통과.
- OpenAPI: 180개 경로, 196개 작업, 395개 고유 오류 코드. 명령 영수증 대상 78개.
- 최종 Docker Edge 전체 검사, 잠금 파일 기반 Deno 의미 검사와 실제 전체 DB 검증은 CI 결과로 확인한다.
  로컬 실행 환경에는 Docker가 없으며 이 제한을 전체 Edge 검증 통과로 표시하지 않는다.

## 적용 순서와 현재 상태

개발 PR 검사와 통합을 마친 후 최신 dev에서 main 대상 릴리스 PR을 만든다.
최종 입력의 전체 DB 검증 증거를 확인하고 main 병합 뒤 동일 증거 재사용 검사까지 확인한다.
운영의 실제 migration 이름·해시·함수 상태를 대조한 후 173–180을 순서대로 적용하고,
동일 릴리스 소스로 `api`와 변경된 `room-pin-sheet-sync`를 배포한다.
API 계약이 준비된 후 프런트 통합본을 반영하고 공개 health·OpenAPI·빌드 식별자를 검증한다.

이 문서를 작성한 시점의 확인된 운영 기준은 API v75 / DB 172개이며, 후보 DB 적용과
운영 함수 배포는 아직 실행하지 않았다. 실행하지 않은 검증을 통과 또는 배포 완료로 기록하지 않는다.
사진 batch·thumbnail과 PIN import의 기존 기능 플래그는 실제 기기·외부 서비스 검증 범위를
별도로 확인한다. 이번 기능 개발을 근거로 플래그를 자동 활성화하지 않는다.

## 운영 Edge 배포 실행

1. `main`의 최종 커밋에서 `quality`의 `application`과 `migration`이 통과했는지 확인한다.
   별도의 승인된 DB 절차로 운영 migration을 적용하고 읽기 조회로 180번째 소스 migration인
   `inspection_reclean_assigned_replacement`까지 반영됐는지 확인한다.
2. 운영 프로젝트 Edge Functions 배포 권한이 있는 Supabase 액세스 토큰을
   GitHub `Settings → Secrets and variables → Actions`에 `SUPABASE_ACCESS_TOKEN` 저장소 시크릿으로 등록한다.
3. GitHub `Actions → Deploy production Edge → Run workflow`에서 `main`을 선택한다.
   `main_sha`에는 검증된 현재 `main`의 40자 커밋 SHA를, `applied_migration_head`에는
   DB 읽기 조회로 확인한 `inspection_reclean_assigned_replacement`를 입력한다.

워크플로는 동일 커밋에서 Docker로 정적 파일을 포함한 `api`와 `room-pin-sheet-sync`를
순서대로 배포한다. 정적 파일을 포함하려면 Docker가 정상 동작해야 하므로 각 배포 명령 직전에
Docker 상태를 확인한다. 배포 후 공개 health 및 OpenAPI 전체 계약을 읽기로 확인한다.
`1.0.21`은 백엔드 릴리스 버전이며 OpenAPI 문서 버전은 `0.6.0`이다. 두 배포 명령과 읽기 검증이
모두 통과한 실행을 Edge 배포 결과로 기록한다. PIN 동기화 워커는 이 검증에서 호출하지 않는다.
배포와 조회가 성공하면 워크플로는 검증한 `main` 커밋에 `v1.0.21` 태그를 기록한다.
