# v1.0.12 청소 배정 잠금화면 요약

메이드가 배정을 통보받거나 기존 배정이 해제되면 푸시에서 예정 청소일과 해당 객실 수를 확인할 수 있다. 현재 통보 단위는 객실 한 개다. 담당 교체는 이전 담당자에게 해제, 새 담당자에게 추가로 표시한다. 날짜가 확정되지 않은 이력은 일반 안내로 전달한다. [서버 계약](./NOTIFICATION_CATALOG.md#청소-배정-잠금화면-요약) · [프런트 표시 인계](https://github.com/makee-ham/room-management-system/issues/364)

## 검증과 적용 순서

1. v1.0.11을 기준으로 신규 마이그레이션은 159번 `20261205011104_assignment_push_summary.sql` 한 건이다. 기존 outbox 행의 새 필드는 비어 있고 새 통보의 요약만 기록한다. 최종 릴리스 PR에서 승인된 격리 전체 DB 검증을 한 번 수행한다. 성공한 실행 번호·시도·검증 입력 지문을 PR에 기록한다.
2. 운영 159번 적용은 실행 직전 별도 승인을 받는다. 운영 이력 158건과 기존 이름·순서를 확인한 뒤 해당 한 건만 적용한다. 이전 릴리스의 재청소 API·Swagger 반영 상태는 [#633](https://github.com/wrongstory/room-management-system-backend/issues/633)에서 확인한다.
3. 운영 반영 시 발송 함수와 버전 정보를 제공하는 API의 실제 배포본을 확인한다. 메이드의 잠금화면 표시는 프런트 서비스 워커 반영 후 iOS 홈 화면 앱과 Android에서 확인한다. 추가·해제, 늦게 수신한 통보의 청소일, 미리보기 숨김 및 중복 수신을 확인한다. [배포·복귀 절차](./WEB_PUSH_DELIVERY_RUNBOOK.md)

기존 발송기는 종전 일반 문구를 전송할 수 있다. 복귀 시 DB의 발송 이력과 기기 구독은 보존한다. [백엔드 #636](https://github.com/wrongstory/room-management-system-backend/issues/636)
