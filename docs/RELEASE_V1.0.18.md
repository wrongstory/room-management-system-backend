# v1.0.18 청소 이력 없는 상시 벌점 등록

현재 운영 기준은 v1.0.17의 main `96af5705`, Edge API v73, DB 170번 `cleaning_performer_corrections`다. 이번 후보는 [상시 벌점 #647](https://github.com/wrongstory/room-management-system-backend/issues/647)과 [개발 PR #672](https://github.com/wrongstory/room-management-system-backend/pull/672)를 반영한다. [직전 배포 기록](https://github.com/wrongstory/room-management-system-backend/pull/664#issuecomment-7459443525)

## 배포 입력

- 기존 170개 마이그레이션을 보존하고 `20261207003649_manual_maid_penalties.sql` 한 건을 추가한다. 파일의 LF 기준 SHA-256은 `5ee92bbf2845fa4dfe111a694a5dfbb5224a8ddb2bd9656174cd2c9928c50f9c`이다.
- 운영 API 번들의 릴리스 표기는 `1.0.18`이다. OpenAPI 문서 버전 `0.6.0`에 177개 경로·193개 연산을 제공한다.
- 신규 관리자 API는 `POST /v1/complaints/manual-penalties`다. 청소·객실·수익 연결 없이 사유와 최초 판정, 대상자 알림을 저장한다. 기존 컴플레인 조회·이의·정정 API를 보존한다.

## 격리 검증과 운영 확인

1. 최종 릴리스 입력에 대해 승인된 격리 CI를 1회 실행한다. 빈 DB 171건 설치, 단계별 업그레이드, SQL 및 경합 검증을 확인한다. 무배정 메이드 벌점 등록과 멱등성, 다른 메이드·다른 세션 차단, 이의·정정 이후 청소나 주급 부작용이 없는지 합성 테스트로 검증한다.
2. 필수 검증·독립 검토 후에만 main에 반영한다. main은 성공한 전체 DB 검증과 같은 지문을 재사용한다.
3. 운영 DB의 현재 170건 이력을 대조하고 별도 승인 뒤 신규 171번을 적용한다. 일치하지 않으면 적용을 중단한다.
4. API 반영 뒤 실제 운영 OpenAPI에서 신규 경로와 필수 필드, readiness와 health, 미인증 401, 운영 프런트 CORS를 확인한다. 운영 데이터로 등록·이의·정정을 시험하지 않는다.
5. 프런트가 계약을 확인하면 `RMS_MANUAL_PENALTIES=true`로 ‘벌점 추가’를 활성화한다. 운영 반영 후 이슈 #647에 버전과 검증 근거를 남긴다.

백엔드 복귀가 필요하면 프런트의 직접 등록을 끈다. 상시 벌점 행이 0건인 경우에만 직전 API v73으로 복귀할 수 있다. 이미 기록이 있으면 171번의 조회 계약을 지원하는 번들로 보완한다. v73은 새 유형을 처리하지 못하므로 상시 벌점 행이 있으면 기존 컴플레인 조회가 실패할 수 있다. 기록된 사건과 판정은 원장에 보존한다.
