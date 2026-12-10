# 프런트엔드 계약 snapshot

## 2026-12-10 입퇴실 근거·현장 준비·대실 후보

프런트 `makee-ham/room-management-system`의 #446/#447을 확인했으며, 이미 입실한 예약의
예약 가능 조회 수정은 운영 반영된 상태다. 이번 백엔드 source는 OpenAPI **182 paths / 198 operations**다.
신규 readiness-resolution/field confirmation, `day_use` 예약 유형, 실제 입실 출처와 자동 전이
검토 사유, 같은 객실의 순차 퇴실 청소 배정 계약을 추가한다. 전역 프런트 snapshot을 바꾸지 않는다.
운영자 확인에 따른 637·장기 13실 실제 기록과 142 현장 관찰 감사는 정정했지만,
신규 backend SQL/API와 프런트 UI는 아직 운영 배포 단계가 아니다.
전체 DB 검증은 승인 전 NOT RUN이다. [이번 운영 결과와 인계](./OPERATIONS_RECOVERY_20261210.md),
[대실 계약](./DAY_USE_RESERVATIONS_20261210.md), [현장 준비 확인](./ROOM_FIELD_READINESS_20261210.md)을 따른다.

## 2026-10-31 #534 청소 배정 메모 — dev 병합·운영 미배포

프런트 [#270](https://github.com/makee-ham/room-management-system/issues/270) 인계 대상이다.
배정 draft/change 선택 필드 `instructionMemo`와 exact assignment/card/commit-preview/attempt
읽기 DTO의 nullable 필드를 추가한다. 생략=같은 청소의 직전 메모 유지, null/빈 입력=초기화,
원본 입력 최대 500 UTF-16 단위다. 사진·수당 조건을 바꾸는 명령으로 해석하지 않는다.
현재 운영 API에는 없는 v1.0.0 후보이며 적용 전 프런트 기능을 활성화하지 않는다.
PR #539는 dev `46e47ed`에 병합됐고 CI41079932523의 application/migration(source-only)는 PASS다.
실제 전체 DB 검증·운영 적용은 NOT RUN이다. release PR 생성/push/재실행으로 유발하는 전체 DB도
사전 승인받고, 운영 migration은 별도 승인받는다. [상세 계약·릴리스 담당 체크포인트](./ASSIGNMENT_INSTRUCTION_MEMO_534.md).

## 2026-10-30 #532 예약 가능 상태 정정 후보

source OpenAPI는 159 paths / 171 operations다. 관리자 preview/정정 POST 두 경로를 추가했다.
프런트 main `36153cc6742c2559f76cb44a2981fb93228f5bed`와 dev `4c696841bca128356b506455042f30c179154d27`의
객실 카드 상태·예약 저장 흐름만 대조했으며 전역 제품 snapshot은 바꾸지 않는다.
수당 별도 확인·기존 예약/투숙 별도 처리 정책 및 응답 계약은 [#532 인계](./ROOM_READY_CORRECTION_532.md),
프런트 작업은 [#268](https://github.com/makee-ham/room-management-system/issues/268)을 따른다.
운영 미배포·프런트 미연결이며 전체 DB 검증은 승인 전 NOT RUN이다.

## 2026-10-25 #396 초기화 영향 조회 후보

#396 단독 checkpoint의 source OpenAPI는 156 paths / 168 operations다. `GET /v1/developer/reset/preview`만 추가했으며
active developer/session 전후 검증과 후보 그룹별 건수 조회를 제공한다. 실행은 항상 false이고
`diagnosticComplete`는 수집 완전성만 나타낸다. 신규 migration/API는 운영 미적용이며 프런트
코드는 변경하지 않았다. [진단 계약과 미실행 범위](./DEVELOPER_RESET.md)를 따른다.

## 2026-10-25 #411 썸네일 개발 후보

썸네일 단독 checkpoint의 source OpenAPI155 paths/167 operations: `GET /v1/photos/{photoId}/thumbnail` 1개 추가.
원본과 같은 권한·retention/no-store이며 provider 미리보기가 없으면503이다.
운영·프런트는 미반영이다. [계약·미실행 검증](./PHOTO_THUMBNAIL_411.md)을 따른다.
기존154/166 계약과 아래 운영 기록은 해당 checkpoint의 이력이다.

## 2026-10-25 dev 통합 — #485

운영의 마지막 확인 기록은 [v0.9.9 배포](https://github.com/wrongstory/room-management-system-backend/pull/477#issuecomment-6359461664)의 API53 / migration122 / main3e805249다. 아래 과거의 현재·후보·미배포 표현은 각 checkpoint 당시 상태다.
이번 변경은 main의 검증·문서 보완을 dev로 복원하며 API 계약·운영 runtime·migration 파일을 변경하지 않는다. dev의 #479/#480 보안 의존성과 #481 PIN 오류 진단은 보존하며 아직 운영 반영과 구분한다.
Full DB/SQL/upgrade/경합 및 운영 migration은 이번 작업에서 NOT RUN이다. 최종 릴리스의 실제 DB 실행 전에 별도 사용자 승인을 받는다. 프런트 코드 변경이나 새 API 연결은 필요하지 않다.
세부 검증·인계는 [통합 기록](./RELEASE_VALIDATION_BACKPORT_485.md)을 따른다.


> 2026-10-13 최신: 운영 v0.9.4, 미배포 [v0.9.5 후보](./RELEASE_V0.9.5.md).
> 아래 과거 운영/후보 표현은 각 기록 시점 기준이며 전역 제품 정책 snapshot은 바꾸지 않는다.

> 최신 기준(2026-10-10): [v0.9.3 운영 반영 기록](./RELEASE_V0.9.3_DEPLOYED.md)이
> 현재 배포 기준이며 [v0.9.4 후보](./RELEASE_V0.9.4.md)는 운영 미배포다.
> 아래 v0.9.2/API43·v0.9.3 미배포 설명은 과거 준비 checkpoint로 보존한다.
> 실제 사용자 UAT 및 신규 후보의 운영 성능 검증 완료를 의미하지 않는다.

> 2026-10-10: 운영 v0.9.2/API43/history112 재확인. v0.9.3의 source151paths/163operations는
> dev85d8d69 통합 완료/운영 미배포다. 전역 프런트 정책 snapshot과 프런트 소스는 변경하지 않는다.
> [이번 릴리스 범위·gate](./RELEASE_V0.9.3.md), [묶음 조회 계약](./PAYROLL_REMITTANCE_BATCH_414.md)을
> 따르며 아래 과거의 후보/운영 표기는 당시 기록이다. 실제 사용자 UAT 완료를 의미하지 않는다.

> 2026-10-09: 운영 v0.9.0/API41/history111을 확인했다. 아래 10월7일의 미배포 설명은
> 과거 이력이다. #406은 프런트 dev3bb0bb3 DOCS/31의 세 계약(CORS·사진 수량·배포 표기)에
> 한정한 보완이며 전역 제품 snapshot을 바꾸지 않는다. [v0.9.1 준비](./RELEASE_V0.9.1.md)는
> 사용자 승인 후 진행 중이고 패치의 운영 반영 및 실제 업무 UAT 완료와 구분한다.

> 2026-10-07 #336 source 연결: `dev@ac8c775` 기준 별도 미게시 후보는111 migrations·전역 OpenAPI150 paths/162 operations다. 신규11개 API를 기본 Fastify/Edge·source Swagger에 등록했고 `source-registered-not-deployed`로 표시한다. scoped 프런트 dev `09ed28446a4fd43919cddb29ebe442b848548ab8`은 이번 재확인에서도 동일하며 전역 제품 snapshot·프런트 소스·운영/hosted Swagger는 변경하지 않았다. [신규 operation 및 binary client 인계](./FRONTEND_API_INTEGRATION.md#2026-10-07-336-정식-source-apiswagger-연결--운영-미배포), [현재 검증](./POST_APPROVAL_ROOM_ISSUE_REPORT.md)을 우선하고 아래 숫자는 당시 checkpoint로 보존한다.

> 2026-10-06 현재: #318/PR321·#330/PR337 dev 병합 뒤 `109d6b7`에 #332를 통합한110 migrations/OpenAPI140 paths·151 operations 후보다. 아래86/132·142 등 이전 숫자는 과거 checkpoint이며 [현재 검증·남은 gate](./ADMIN_REPORT_READ.md)를 우선한다. 운영·프런트 배포 완료는 아니다.

## 2026-10-01 #332 추가 관찰 및 source 후보

프런트 정본 `makee-ham/room-management-system`의
`dev@09ed28446a4fd43919cddb29ebe442b848548ab8`에 있는
`DOCS/28_FRONTEND_CONNECTION_BACKEND_MEETING.md` B07과 사용자 A안 결정을 대조했다.
이 관찰은 제품 가이드가 고정한 전체 프런트 정책 snapshot을 교체하지 않는다.
제출 전 등록 신고 조회는 백엔드 `GET /v1/rooms/{roomId}/reports` 후보로 보강한다.
OpenAPI 0.6.0 / 132 paths / 142 operations, generated Python business client의 임시 생성·컴파일 검증 대상이다.
관리자 전용 업무 API이므로 developer 운영 콘솔의 filtered client에는 추가하지 않는다.
프런트 코드·배포·운영 OpenAPI·Pages는 변경하지 않았다. [연동 세부 계약](./ADMIN_REPORT_READ.md).

> 2026-10-05 #330 최신 dev 통합 후보: 기존 PR #337/source `95033682`와 `dev@bb4fa40` 기준103 migrations/source OpenAPI 목표138 paths/149 operations다. 아래 원래86/132·142와 원격 프런트 commit은 당시 scoped 확인점으로 보존하며 전역 제품 snapshot을 승격하지 않는다. 촛불 공동 관리와 #336 신고 정책을 분리하고 후속 dev 재통합·전체 DB·독립 QA·새 exact-head CI·운영/UAT는 미완료다.

## #330 사용자 결정에 따른 최초 source 후보 checkpoint

활성 관리자와 모든 활성 메이드의 촛불 추가·감소·초기화 및 최소 조회를 제공한다. 배정/제출/승인/최근 7일 조건은 없다. 기존 관리자 전용 정책보다 이번 사용자 결정을 우선하며 프런트 snapshot 자체를 자동 승격하지 않는다. source OpenAPI 0.6.0은 이 후보에서 **132 paths / 142 operations**, migration은 **86개**다. 운영 반영 수치가 아니다. 프런트 수정은 별도 담당이며 [#330 인계](./ROOM_CANDLES_330.md)를 따른다.

2026-09-30 재확인한 프런트 원격은 `makee-ham/room-management-system` main `d509b44b1371f25d73891e04d355b0cb0e923f5f`, dev `09ed28446a4fd43919cddb29ebe442b848548ab8`이다. `DOCS/30_DEPLOYED_WIREFRAME_API_PARITY.md` B01의 관리자 전용/다른 메이드 거부 문구는 #330 후속 사용자 결정으로 대체한다. 새 특이사항 API 요구는 촛불과 별도 결정 대상으로 유지한다. 원격 프런트 파일은 수정하지 않았다.

> #331 사용자 추가 결정(2026-10-03)은 종료된 KST 주차·양수 신규 on, on 유지 별도 금액 근거 재확인이다. 이번 scoped DOCS/30 B02의 main d509b44/dev09ed284 대조는 전역 snapshot 승격이 아니다. 백엔드 표시 전용 API는 구현 후보(137 paths/148 operations)이며 [계약과 실제 gate](./PAYROLL_REMITTANCE_MARKER.md)를 따른다. 프런트 source·운영은 변경하지 않는다.

> 2026-10-03 최신: #325 PR358(source78582789 → devd65f4f60)는 exact-tree CI37093733970·독립 QA98/100으로 source/dev 완료했다. 현재 #324 scoped 객실별 주급 근거 조회는 98번째 read migration과 134 paths/144 operations의 후보이며 [계약](./PAYROLL_WORK_DETAILS.md)을 따른다. 아래 후보 표현은 당시 checkpoint이며 전역 프런트 제품 snapshot·운영·main·recovery는 변경하지 않는다.

> 2026-10-03 현재: #327은 [PR #357](https://github.com/wrongstory/room-management-system-backend/pull/357)의 source `22cbf0be9ed2c5e228e6c5091059c2052a61adce` → dev squash `b6f799811416fad6f80dba3d721ba279159c0aa8`로 완료했다. source/dev/CI merge tree 동일, required CI `37086130779` application/migration PASS·독립 QA98/100이다. 아래 #327 후보·#328 Draft 문구는 과거 checkpoint다. #325는 이 dev/96 migrations에서 최신 주급 조정 원장 CAS 조회를 추가하는 별도 후보다. [조회 계약과 검증 상태](./PAYROLL_ADJUSTMENT_BOOK.md)를 따르며, 운영·프런트 제공 완료를 뜻하지 않는다.

> 2026-10-03 현재: #328은 [PR #351](https://github.com/wrongstory/room-management-system-backend/pull/351)의 source `76e2780c0304a7336433cdd17e585610360785e3` → dev squash `3968e42967c8ad223661b7a3eb4ce200aabd2499`로 완료했다. 두 tree와 CI merge tree가 같고 required CI `37027527827` application/migration PASS·독립 QA98/100이다. 아래 Draft·후속 gate 표현은 과거 checkpoint다. #327은 이 dev/95 migrations에서 관리자 open 사건 목록을 구현 중인 후보이며 현재 source OpenAPI 목표는 132 paths·142 operations다. 신규 96번째 migration과 검증·운영 제외 범위는 [관리자 미퇴실 목록 계약](./CHECKOUT_INCIDENT_ADMIN_LIST.md)을 따른다. production/main/recovery·프런트 UI/UAT 완료를 뜻하지 않는다.

이 문서는 `wrongstory/room-management-system`의 exact 제품 snapshot을 백엔드 계약에 대조한 재현 가능한 기록이다. 제품 정책의 최종 우선순위는 [AI 백엔드 제품·도메인 가이드](./AI_BACKEND_PRODUCT_GUIDE.md)를 따른다.

## 2026-09-23 확인점

| 구분 | commit | 용도 |
|---|---|---|
| 프런트 제품 snapshot | `165fed2d62a763d64ac62539e1475c1b3e42868f` | 이번 정합화의 exact 기준. 원격 `dev` ref는 삭제됐지만 commit은 재현 가능하다. |
| 프런트 현재 원격 `main` | `afeb0898879bf8d381ee2e218938dc3160fd6ac0` | 관찰 대상. 위 snapshot의 정책을 자동 대체하지 않는다. |
| 백엔드 기능 통합 `dev` | `1a28263567b44661a1d6fdc3e4f99be8f55ff8de` | 79 migrations / OpenAPI 0.5.1 129/139. #256 사진 정규화, #250 진행 중 메이드 후속 계획, #264 수행 불가 취소·재배정까지 통합. production runtime 포함 여부와 구분한다. |
| 백엔드 현재 `main` | `10a1f814649e92260e9e7353ab242400311b429e` | #256 운영 hotfix source 병합 완료. Edge/Pages 배포·실제 휴대폰 UAT는 별도다. |
| 마지막 검증 production/Pages | `api` ACTIVE v24 / `0.5.1` / 128 / 138 | production 78 migrations와 portal/openapi/manifest parity 완료. 현재 main의 #256 schema 내용은 배포 전이므로 포함됐다고 추정하지 않는다. |

프런트 snapshot의 기능을 현재 원격 `main` 배포 상태로 추정하지 않는다. 백엔드 source, production Edge 배포, 운영 secret/provider 활성화도 서로 다른 완료 단계로 기록한다.

### 2026-09-29 객실 현황 targeted overlay

관리자 객실 현황만 `makee-ham/room-management-system`의 `dev@26a334f2c488223f0b120b45fafcfc0f85e35a58`와 다시 대조했다. live 화면은 날짜 이동을 API 미준비로 막고 있었고, 와이어프레임은 `퇴실점검 대상`, `인원 추가`, `공실`, `촛불 있음`, `특이사항 있음`, `얼리 체크인`, `레이트 체크아웃` 상세 필터를 정의한다. Issue #318은 이를 날짜별 서버 projection 코드로 제공하며 프런트 UI 변경과 미확정 수동 퇴실점검 완료 lifecycle은 포함하지 않는다.

### 2026-10-05 #318 연동 문서 재확인

원격 읽기 전용 조회에서 프런트 `dev@09ed28446a4fd43919cddb29ebe442b848548ab8`,
`main@d509b44b1371f25d73891e04d355b0cb0e923f5f`를 확인했다. dev는 위26a 기준보다
1 commit 앞서며, 이 확인은 전역 제품 snapshot 변경이나 실제 운영 브라우저 UAT가 아니다.
[DOCS/30 B05·B06](https://github.com/makee-ham/room-management-system/blob/09ed28446a4fd43919cddb29ebe442b848548ab8/DOCS/30_DEPLOYED_WIREFRAME_API_PARITY.md)은
날짜 UI가 활성화됐지만 날짜별 객실 projection을 기다린다고 기록한다. 따라서 위의 날짜 UI 차단은
26a 당시 이력이며 현재 문서 관찰과 구분한다. 백엔드 #318은 `serviceDate` query와 평가 시각·
상세 조건을 제공하고 프런트 adapter 연결은 담당 저장소의 후속이다. 홈 검수 대기·주급의 과거 재구성,
퇴실점검 수동 완료 mutation까지 제공한다고 확대하지 않는다.

동일 문서 B01의 다른 메이드 촛불 접근 차단 초안은 사용자의 이후 #330 공동 조정 결정과 다르다.
명시적 사용자 결정이 우선하며, 촛불 공동 조정을 이유로 #336 신고나 일반 객실/PIN 권한을 확대하지 않는다.
프런트 소스·배포·운영 데이터는 변경하지 않았다.

프런트 구현의 공통 원칙은 [프런트 API 연동 가이드](./FRONTEND_API_INTEGRATION.md)를 사용한다. [production API v0.4.0 프런트 Codex 인계](./FRONTEND_CODEX_HANDOFF_V0.4.0.md)는 역사 기록이며 endpoint와 schema는 production OpenAPI 0.5.1이 최종 정본이다.

## 프런트 문서 분류

| 문서 | 원문 표기 | 백엔드에서의 해석 | 처리 |
|---|---|---|---|
| `DOCS/17_ROOM_CATALOG_LONG_STAY_DECISIONS.md` | 현재 정본 | 121개 객실과 타입별 22/51/13/35 분포는 확정 객실 카탈로그다. 최초 투숙 11실과 762호 확인 표시는 운영 시작 fixture다. | 고정 마스터와 초기 점유 fixture를 분리하고 복합 화면 상태는 독립 DB 축으로 유지한다. |
| `DOCS/18_TYPE_PHOTO_TEMPLATE_POLICY.md` | 과거 구현 근거 | v8+ Decision A의 타입별 9/10/12/14 slot은 이미 백엔드 `dev`에 반영됐다. | pre-A 10/11/13/15 snapshot은 이력 보존하고 backfill하지 않는다. |
| `DOCS/19_EVENT_NOTIFICATION_POLICY.md` | 원칙/정적 데모 범위 | 알림 분류 정책과 데모 범위가 혼재한다. | 수신자·원장·outbox 정책만 근거로 사용하고 데모 발송은 운영 완료로 보지 않는다. |
| `DOCS/19_ROOM_PIN_SHEET_CLEANING_HISTORY_DECISIONS.md` | 최우선 확정 | 사진 보존 기산점과 PIN entitlement 수명주기는 #193/#194의 63~64번째 migration으로 source/dev 및 production DB/API에 반영됐다. | 계약과 구현 회귀를 유지하되 hosted provider 활성화와 실제 mutation smoke는 별도 gate로 추적한다. |
| `DOCS/19_TEMPLATE_PARITY_AUDIT.md` | 감사 보고서 | 과거 오류를 설명하는 근거 문서다. | 현재 타입/슬롯 정책의 보조 근거로만 사용한다. |
| `DOCS/21_PRODUCTION_API_PWA_INTEGRATION.md` | 운영 연결 기록 | 실제 소비 계약과 당시 운영 snapshot을 기록한다. 시간이 지나면 stale할 수 있다. | 아래 호환표와 exact commit을 함께 갱신한다. |
| `WIREFRAME/*` | 현재 구현·QA | 고충실도 UI와 fixture다. | API·DB 정본이나 production seed로 승격하지 않는다. |

## Stage 0 확정 계약과 source gap

### 사진 보존

- 청소 제출 사진은 최종 검사 결정 전 삭제하지 않고 승인·반려 `decidedAt + 168시간`에 만료한다.
- 이슈·컴플레인 및 중단/동기화 충돌 증빙은 해결·종결 후 180일, 진짜 orphan은 업로드 후 30일이다.
- metadata는 원본 만료 뒤에도 영구 보존하고, 이미 삭제된 사진을 복구됐다고 표시하지 않는다.
- #193의 63번째 `photo_retention_v2`가 위 구분을 production DB/API에 반영해 **해결됨**이다. production worker provider·주기 활성화는 별도다.

### PIN 접근

- assignment 통보/outbox 확정 시 durable entitlement가 시작되고 `availableFrom` 전에도 본인 담당이면 유효하다.
- field complete, upload pending, submitted, review pending 동안 유지하며 최종 결정·취소 승인·재배정·비활성화 정리 때 종료한다.
- 최대 30초 reveal lease는 entitlement와 별도다. PIN 변경은 구 reveal/revision을 즉시 무효화하고 이미 알림된 현재·다음 담당의 entitlement를 새 revision으로 갱신한다.
- #194의 64번째 `assignment_pin_entitlement`가 durable entitlement와 30초 reveal 분리를 source/dev 및 production DB/API에 반영해 **해결됨**이다. hosted provider·Google Sheets/Cron 활성화와 실제 PIN mutation smoke는 별도다.

### 객실 표시·예약 준비 3축

- `intervalBookable`: 요청한 미래 예약 구간의 예약 가능성. Issue #196의 standard preview/range와 Issue #200의 `reservationType=long_stay`·nullable checkout은 production API에 반영됐다. null end는 check-in 이후 객실을 무한 점유하는 것으로 평가한다.
- `readinessStatus`/`checkInReady`: 현재 체크인·배정 준비 상태.
- `pinSyncStatus`: PIN 동기화 상태. 미래 예약 bookability와 합치지 않는다.
- 대표 상태는 `BLOCKED > OCCUPIED > ARRIVAL_PENDING > RESERVATION_PRESENT > CLEANING_REQUIRED > READY`다. 현재 시각의 lifecycle/readiness/PIN 분리 projection은 production API에 구현돼 **해결됨**이나, 이를 미래 `intervalBookable`로 재사용하면 안 된다.

## 구현 계약과 후속 운영 gate

| 범위 | OpenAPI | migration/backfill | 고정할 회귀 이름 |
|---|---|---|---|
| 사진 retention | production 계약 버전 `0.4.0`에 반영 완료; provider/Cron 별도 | 63번째 `photo_retention_v2`. pending review는 유지하고 이미 purged는 `unavailable`, accepted/linked/orphan은 실제 evidence로 분류 | `pending_review_photo_survives_upload_plus_7d`, `decision_photo_expires_at_168h_boundary`, `orphan_expires_after_30d`, `resolved_evidence_expires_after_180d` |
| PIN entitlement | entitlement/reveal ID와 안정 오류를 production `0.4.0`에 반영 완료; hosted PIN mutation 별도 | 64번째 `assignment_pin_entitlement`. durable assignment entitlement 원장과 terminal cleanup을 추가하고 구 attempt lease를 장기 자격으로 backfill하지 않는다. exact notified current assignment/workflow/PIN revision만 grant하며 terminal 상태와 inactive/departed 정리에서 닫는다. PIN rotation은 동일 entitlement identity의 exact revision을 갱신하고 과거 reveal lease를 무효화한다. | `notified_assignment_pin_before_available_from`, `pin_access_survives_field_complete_until_decision`, `pin_revision_rotation_revokes_old_reveal`, `terminal_assignment_revokes_entitlement` |
| 현재 객실 projection | 기존 additive source 계약 유지 | 기존 59~60번째 projection 유지, 중복 migration 없음 | `room_primary_status_priority`, `pin_warning_does_not_change_current_readiness` |
| 미래 interval bookability·범위 조회 | Issue #196 계약이 production API에 반영됨 | 65번째 append-only migration의 app-owned read RPC/route. commit 최종 검증은 그대로 유지 | `pin_warning_does_not_change_interval_bookability`, `preview_does_not_guarantee_commit`, `reservation_range_cursor_has_no_gap_or_duplicate` |
| 장기 투숙·종료 미정 | Issue #200 production source 계약. 기존 예약 API 면에 nullable 계약 추가 | 66번째 append-only migration. open-ended future block, checkout graph 지연 생성, scheduler/manual checkout과 move 제약 | `open_ended_long_stay_blocks_future`, `open_ended_to_fixed_materializes_once`, `open_ended_scheduler_never_checks_out` |

Issue #9 Stage 1을 포함한 nullable retention metadata와 후속 계약은 production OpenAPI `info.version=0.4.0`에 반영됐다. source/API 배포 완료는 provider credential·Cron·실제 외부 호출 활성화를 뜻하지 않는다. 기존 migration과 삭제된 provider 원본을 수정·복원하지 않는다.

## 해결·미해결 inventory

| 영역 | 상태 | 근거/후속 |
|---|---|---|
| 현재 객실 lifecycle/readiness/대표 상태 | 해결됨(production source) | 59~60번째 projection과 API 배포. 최신 역할별 hosted read는 별도 |
| 체크인 전·투숙 중 객실 이동 | 해결됨(production source) | 61~62번째 migration 및 preview/commit 배포. 안전 fixture 기반 mutation smoke는 별도 |
| 사진 retention | 해결됨(production source) | #193, 63번째 migration. hosted purge worker 주기·provider 검증은 별도 |
| assignment PIN entitlement | 해결됨(production source) | #194, 64번째 migration. hosted provider·Sheets/Cron 활성화와 실제 PIN mutation은 별도 |
| payroll adjustment `bookVersion` | 해결됨(production source) | 기존 payroll projection 유지; hosted role smoke 별도 |
| 임의 기간 bookability preview·예약 범위 조회 | 해결됨(production source) | Issue #196의 additive route/RPC/cursor 배포. 최신 hosted read는 별도 |
| `standard | long_stay`와 종료 미정 | 해결됨(production source) | Issue #200의 nullable checkout, obligation exactly-once, move/scheduler 제약 배포. hosted mutation은 별도 |
| 객실 타입 catalog | 해결됨(production source) | app-owned `GET /v1/room-types`; hosted read 별도 |
| 청소 완료·주간 근무 이력 | 해결됨(production source) | bounded role-scoped projection; admin/maid hosted read 별도 |
| operation block·issue 목록과 room event timeline | 해결됨(production source) | app-owned bounded projection; admin hosted read 별도 |
| payroll cycle/deep-link by-ID resolver | 해결됨(production source) | 역할·소유권 기반 resolver; admin/maid hosted read 별도 |

계정 비활성화 제한 capability와 complaint lifecycle 핵심은 source/dev에 이미 있으므로 중복 구현하지 않는다. complaint 자유문 content/notes는 기존 PII·자유문 금지 결정과 충돌하므로 별도 제품 결정 전 추가하지 않는다.

## API 소비·제공 호환표

| 영역 | 프런트 snapshot 실제 소비 | 최신 정본 요구 | 백엔드 `dev` 제공 | 판정 |
|---|---|---|---|---|
| 인증·세션 | login, me, password, Supabase refresh | 동일 | 제공 | 호환 |
| 계정·개발자 상태 | account CRUD 일부, developer 상태/로그 | 동일 | 제공 | 호환. 역할·상태는 매 요청 최신 서버값 사용 |
| 가능일 | 제출·변경 요청·결정·후보 | 동일 | 제공 | 호환. KST·CAS·멱등 키 유지 |
| 예약·객실 | 예약 CRUD/취소/체크아웃, 현재 객실 projection·운영 명령 | 미래 기간 preview/range와 장기 투숙 nullable checkout | #196 preview/range와 #200 long_stay 계약이 production OpenAPI에 포함됨 | 프런트는 `reservationType`/nullable end와 409 재조회 계약을 사용. hosted mutation 검증은 별도 |
| 청소 템플릿·수행·미퇴실 사건 | 운영 API 연결 | 상태 기반 수행과 사건 동결 유지 | production API 제공 | 역할별 hosted mutation과 프런트 E2E 별도 |
| 배정·사진·제출·검수 | 운영 API 연결 | 도메인별 retention과 본인 이력 조회 | lifecycle·retention production source 제공 | provider/worker 활성화와 본인 이력 hosted read 후속 필요 |
| 알림·Web Push | 권한/PWA shell만 사용 | 동일 | source 제공 | hosted provider 활성화와 실제 소비는 별도 |
| 주급·컴플레인 | 데모 화면 | 동일 | 제공 | 연동 대기 |
| PIN·Sheets | 신규 PIN API 연결 | 통보 기반 entitlement와 30초 reveal 분리 | #194 및 #169 production OpenAPI 제공 | hosted provider·Sheets/Cron 활성화와 실제 bootstrap/reveal mutation은 별도 |
| 검수 대기열 pagination | 미소비 | bounded 목록·상세 | production OpenAPI 제공 | generated client를 갱신하고 실제 화면 소비 여부를 프런트 PR에서 기록 |

프런트 snapshot의 `scripts/check-api-integration.mjs`는 운영 OpenAPI 계약면을 검사한다. 이 수치는 실제 UI 호출 수가 아니다. 마지막으로 검증된 production 계약은 OpenAPI 0.5.1 / 128 paths / 138 operations이며 literal request와 generated contract를 후속 PR마다 함께 대조한다. 현재 main의 #256 사진 입력 schema는 운영 Edge/Pages 배포 뒤 다시 생성해야 한다.

## 공통 연동 불변식

| 축 | 프런트 요구사항 |
|---|---|
| 역할 | 응답과 UI 상태가 아니라 access token actor와 서버의 최신 role/status/capability를 정본으로 사용한다. 401/403에서 다른 역할로 자동 재실행하지 않는다. |
| 상태 | 점유·청소 필요·배정·수행·업로드·제출·검수·입실 준비·지급을 단일 status로 합치지 않는다. |
| 오류 | HTTP status와 안정된 `error.code`, `requestId`만 사용자 분기·진단에 사용한다. 서버 message와 request body를 화면/로그 정본으로 사용하지 않는다. |
| 멱등성 | 모든 mutation에 `Idempotency-Key`를 보낸다. timeout/응답 유실 때 같은 actor·path·정규화 body에만 같은 키를 재사용한다. Service Worker가 mutation을 캐시하거나 자동 반복하지 않는다. |
| 버전 | 서버 응답의 `version`, `stateVersion`, assignment revision, execution version, impact fingerprint를 그대로 CAS 입력으로 사용한다. 409는 관련 projection을 다시 읽고 사용자가 재확인한다. |
| 민감정보 | PIN, token, 고객명, 전화번호, Drive/Sheets locator를 URL, 알림, analytics, console, 오류 수집, Service Worker cache, 영구 browser storage에 넣지 않는다. |

## 변경 감시 규칙

1. 연동 작업 시작과 PR 준비 직전에 승인된 exact snapshot SHA와 현재 원격 ref를 각각 기록한다.
2. 원격 ref가 삭제되거나 분기됐으면 exact snapshot을 유지하고 다른 branch를 선형 후속으로 추정하지 않는다.
3. `AGENTS.md`, `DOCS/16~22`, `FINAL_UX_AUDIT.md`, `WIREFRAME/README.md`, API client/check script 변경을 우선 대조한다.
4. 새 프런트 정책이 기존 사용자 확정 계약과 충돌하면 조용히 승격하지 않고 양 저장소 Issue에 충돌과 처리 결정을 기록한다.
5. 백엔드 OpenAPI의 path 수만 비교하지 않고 role, status, error code, idempotency, CAS, nullable 의미를 함께 비교한다.
6. generated client와 breaking diff CI 구현은 #173, 전체 adapter 전환과 browser E2E는 #13에서 진행한다.

## #411 두 사진 예약 후보

metadata-only batch admission 1 path/1 operation을 추가한다. 기존 업로드 경로와 수량 계약은
유지하며 frontend 참조 commit을 갱신하지 않는다. 최신 dev125와 합친 후보 inventory는 157 paths/169 operations다.
실제 실행·연결 상태는 [사진 묶음 계약](./PHOTO_UPLOAD_BATCH_411.md)을 따른다.
