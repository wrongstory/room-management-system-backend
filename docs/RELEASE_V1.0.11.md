# v1.0.11 재청소 기준 게시와 검수 반려

업무 관리자는 현재 지원하는 객실 타입 네 종류의 재청소 지시문과 소요 시간을 조회·게시할 수 있다. 게시 전에 접수된 건도 검수 대기 중이면 원래 제출을 다시 열어 반려할 수 있다. 게시만으로 검수 결과가 바뀌지는 않는다. 반려 시 원 담당자에게 재청소 한 건을 배정하며 그때의 기준을 보존한다. [검수 계약](SUBMISSION_INSPECTION.md) · [프런트 인계](FRONTEND_API_INTEGRATION.md)

## 배포 순서

1. 릴리스 PR에서 필수 애플리케이션 검사와 최종 격리 DB 검증을 확인한다. 전체 이력은 158건이다. 병합 뒤에는 동일한 검증 입력의 성공 증거를 확인한다.
2. 운영 적용 직전 기존 157건의 이력과 마지막 항목 `current_device_test_push`를 대조한다. 이력이 일치하고 운영 승인을 받으면 `20261204132909_admin_reclean_cleaning_template_publication` 한 건을 적용한다. 기존 제출이나 운영 기준을 일괄 변경하는 SQL은 없다.
3. 승인된 배포에서 API와 Swagger를 반영한다. 관리자 세션으로 `GET /v1/admin/reclean-templates`가 타입별 상태를 반환하고 런타임이 `1.0.11`과 새 마이그레이션을 표시하는지 확인한다. 실제 기준 게시 및 반려는 업무 관리자가 진행한다. [프런트 이슈 #363](https://github.com/makee-ham/room-management-system/issues/363)

API에 문제가 발생하면 이전 v1.0.10 번들로 복귀할 수 있다. 추가된 DB 구조와 게시·배정 이력은 보존한다. 운영 적용과 실제 반려 확인 결과는 [백엔드 이슈 #633](https://github.com/wrongstory/room-management-system-backend/issues/633)에서 추적한다.
