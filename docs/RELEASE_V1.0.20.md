# v1.0.20 객실 입실 준비 판정

[개발 PR #679](https://github.com/wrongstory/room-management-system-backend/pull/679)를 운영 v1.0.19에 통합하는 후보이다. 실제 사용하지 않은 방의 첫 입실, 청소 기록이 없는 기존 공실의 관리자 현장 확인, 마지막 사용 뒤 승인한 청소를 객실 현황과 체크인에서 함께 판정한다. 실제 투숙·청소·급여 이력을 일괄 변경하지 않는다.

## 배포 범위

- 최초 기능과 보완을 포함한 개발 통합 커밋은 `a5907e2c`, 기존 운영 main은 `13fb74bb`이다. Realtime 설정과 기존 운영 회귀 검사를 보존한다.
- 운영에는 마이그레이션 173번 `20261209082722_room_initial_readiness.sql` 한 건이 남았다. 보완본의 LF SHA-256은 `40ba12cda3174ec82f86957350c9ae51e503e23bd384adfb671b817d0b30b678`이다. 사전 조회에서 운영 이력 이름 172개가 v1.0.19 목록과 일치했다.
- [첫 격리 CI 실행](https://github.com/wrongstory/room-management-system-backend/actions/runs/48272326940)은 애플리케이션과 신규 입실 SQL을 통과했다. 관리자 확인 함수의 권한 목록, 이동 전 객실 복귀, 연속 예약의 퇴실 청소 사례가 실패했다. 격리 DB는 정리됐고 경합 검사와 성공 증거 발행은 건너뛰었다.
- [보완 PR #681](https://github.com/wrongstory/room-management-system-backend/pull/681)은 이동 전 객실의 원청소가 반려된 뒤 재청소 승인이 해당 의무를 완료하도록 한다. 과거에 저장된 승인도 조회와 새 예약 등록 양쪽에서 인정한다. 원청소·검수·지급 이력은 보존한다.
- [두 번째 격리 CI](https://github.com/wrongstory/room-management-system-backend/actions/runs/48290105990)는 연속 예약 사례에서 시작 11:00보다 이른 마감 10:30으로 합성 배정을 생성하다 실패했다. 권한, 객실 이동, 신규 입실과 재청소 검사는 통과했고 격리 환경 정리도 성공했다.
- [테스트 보완 #684](https://github.com/wrongstory/room-management-system-backend/pull/684)는 같은 시각 퇴실·입실 차단을 유지하고 유효한 청소 시간의 검수 승인·입실을 별도 데이터로 검증한다. 새 후보 지문은 `4aca590a38b70f94f453a800e50d48f4729313177bcfe073c14017a4a879c7f7`이며 격리 DB 재실행 승인을 기다린다. 운영 API는 revision 75, 공개 OpenAPI는 177경로·193동작이다. 후보는 관리자 준비 확인 명령을 추가해 178경로·194동작이다.

## 검증과 전환

1. 승인된 최종 릴리스 PR에서 격리 DB를 한 번 검증한다. fresh 설치·업그레이드·실제 SQL·권한·경합 및 정리 결과와 성공 증거를 확인한다. 후보 변경이나 실패·취소 뒤 재실행은 새 승인을 받는다.
2. 운영 173번 적용 전 승인을 받고 동일 지문의 성공 증거와 main 검사를 확인한다. 운영 목록과 기존 함수·권한을 재조회한 뒤 173번 한 건을 적용하고, 실제 DB 이력과 공개 함수 권한을 확인한다. 같은 main 소스로 API를 배포한다.
3. 운영 health·OpenAPI, CORS, 관리자 전용 명령의 인증 경계 및 553호의 최신 준비·예약 상태를 읽기 전용으로 확인한다. 실제 체크인·청소 제출·관리자 현장 확인 명령을 스모크 테스트로 실행하지 않는다. 결과는 [백엔드 #678](https://github.com/wrongstory/room-management-system-backend/issues/678), [프런트 #433](https://github.com/makee-ham/room-management-system/issues/433), 노션 현황에 기록한다.
4. 장애 시 신규 프런트 동작을 중단하고 API v1.0.19와의 호환성을 확인한다. DB까지 복귀해야 하면 172번 기준 함수 정의와 권한을 대조하고 별도 승인된 후속 SQL로 처리한다.
