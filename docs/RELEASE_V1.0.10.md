# v1.0.10 릴리스 후보

[#629](https://github.com/wrongstory/room-management-system-backend/issues/629)는 관리자 청소 배정 미리보기에 동선과 청소 요금을 함께 고려하는 `balanced_zone_fee`를 추가한다. 관리자는 오늘 또는 내일의 추천을 확인한 뒤 기존 절차로 배정을 조정하고 통보할 수 있다. 기존 세 전략과 요청 기본값은 그대로 사용할 수 있다.

## 배포 전 확인

운영 v1.0.9와 비교해 추가 마이그레이션은 0건이다. 기존 157건의 이력과 파일이 일치하는지 확인한다. 운영 Realtime 설정과 알림 전달 처리기는 이번 배포 범위 밖이다. 격리 CI 전체 DB 검증은 사용자 승인 후 최종 후보에서 한 번 실행한다. 성공한 실행 번호와 검증 지문은 릴리스 PR에 기록한다.

## 배포 후 관리자 미리보기

1. 운영 API 배포 버전과 실행 중인 소스를 확인하고 Swagger의 배정 미리보기에서 네 전략을 확인한다.
2. 관리자 세션으로 한국 시간 기준 오늘 또는 내일 중 근무 가능한 메이드가 2명 이상인 날짜를 선택한다. `POST /v1/assignments/preview`에 `strategy: "balanced_zone_fee"`를 지정한다. 응답의 `diagnostics.eligibleMaidCount`가 2 이상인지 확인한다.
3. 추천된 객실의 중복 여부와 미배정 사유를 확인한다. 추천일, 대상 인원·객실 수와 확인 결과를 기록한다. 두 날짜 모두 인원이 부족하면 실데이터 확인은 대기로 표시한다. 검수는 미리보기 응답에서 마친다.
4. 노션 프로젝트 현황과 [프런트 #359](https://github.com/makee-ham/room-management-system/issues/359)에 운영 버전, 전략 값, 실제 검수 결과를 인계한다.

이상 시 이전 v1.0.9 API 번들로 복귀한다. [미리보기 API 계약과 예시](./ASSIGNMENT_PREVIEW.md)
