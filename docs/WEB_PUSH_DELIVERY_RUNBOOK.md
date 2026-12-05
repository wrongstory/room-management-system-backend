# Web Push delivery release runbook

이 문서는 #112 source를 release/main 이후 실제 운영에 활성화할 때의 순서와 복구 경계를 고정한다.
feature PR은 production, Vault, Cron, `pg_net`, Function Secrets를 변경하지 않는다.

## 2026-11-06 v1.0.4 운영 활성화

사용자 승인에 따라 PR #605의 최종 전체 DB 성공과 main 증거 재사용을 확인한 뒤 API/worker, pending migration2개, 푸시 키, Vault, 매분 signed-v1 Cron을 적용했다. 정확한 실행 횟수·검증·실기기 미확인 한계는 [v1.0.4 운영 기록](RELEASE_V1.0.4_DEPLOYED.md)을 따른다. 아래 미활성 문구와 2026-09-23 기기 수신은 과거 시점의 기록이다.

## 2026-10-25 운영 재확인과 v1 준비

읽기 점검에서 notification-delivery13은 배포돼 있지만 heartbeat와 해당 Cron은 확인되지 않았다.
당시 pending10건은 모두24시간 이상이었고 targets는0건이었다. 아래 과거 실제 기기 수신은
현재 정기 실행의 성공 증거가 아니다. 활성화 직전에 대상·대기·만료 상태를 다시 읽고,
실제 수신자에게 영향을 주는 시험은 대상과 실행 범위를 확정한 뒤 진행한다.

PR493은 선택형 signed-v1 호출을 추가했다. [서명 호출 계약](SCHEDULED_INVOCATION_492.md)의
정확한 worker/키/SQL 전환 순서와 기존 job 보존 조건을 적용한다. 기본 legacy 설정을
개발 통합만으로 변경하지 않는다. 호출 키 교체는 DB 비밀번호나 VAPID pair 교체와 별개다.
실제 SQL/키/Cron 변경과 배포는 아직 하지 않았다. 운영 이전 결정과 실행 승인은
현재 진행 채팅의 `USER_DECISIONS.md`에서 다른 v1 결정과 함께 확인한다.

PR504의 [알림 작업 진입 제어](OPERATION_WORKER_ADMISSION.md)는 기본 비활성이다.
활성화된 경우 claim 당시의 정확한 attempt/target/lease에 대한 DB 완료 근거만 인정한다.
네트워크 timeout이나 결과 UNKNOWN은 나중의 다른 성공·lease 만료로 해제하지 않는다.
실제 전환 전 기존 작업의 종료 확인과 대상 재조정이 필요하며, 이 소스의 통합은 현재
운영의 전체 작업 중단 검증이나 오래된 알림의 재발송 허가가 아니다.

> 현재 상태(2026-09-23): 사용자가 실제 기기에서 Web Push 수신을 확인했다. 이는 device-visible UAT 완료 증거이며, secret 값·내부 heartbeat·dead-letter가 정상이라는 추정 근거로 대신 사용하지 않는다. 운영 내부 상태는 developer projection의 안전한 configured/health 값으로 별도 확인한다.

## 키와 secret 계약

- `VAPID_PUBLIC_KEY`는 uncompressed P-256 raw point 65 bytes의 padding 없는 canonical base64url이다.
- `VAPID_PRIVATE_KEY`는 같은 pair의 P-256 private scalar 32 bytes의 padding 없는 canonical base64url이다. PKCS#8 blob은 받지 않는다.
- Function 시작 시 public/private pair를 실제 ES256 sign/verify로 검증한다. shape만 맞거나 pair가 다른 키는 provider 호출 전에 실패한다.
- `VAPID_CURRENT_KEY_VERSION`은 새 registration/rotation revision에 서버가 결합한다. HTTP client는 version을 보내거나 선택하지 않는다.
- `VAPID_KEYRING_JSON`은 prior version별 `{publicKey,privateKey}`만 포함한다. current version을 중복 포함하지 않는다.
- `VAPID_PUBLIC_KEYRING_JSON`은 API가 binding proof를 검증할 prior version→public key map이며 최대 5개다. delivery 시작 시 private pair ring과 version set·public key identity를 exact 대조하고 drift는 provider 호출 0, durable `PROVIDER_CONFIGURATION_ERROR` degraded heartbeat로 끝낸다.
- subscription envelope current/keyring, binding HMAC secret, delivery invoke secret, Supabase service-role key는 VAPID private key와 모두 서로 다른 값이어야 한다.
- private key, envelope key, invoke secret, endpoint, digest, session, provider response body/header/status text는 source, 응답, audit, notification, 로그에 기록하지 않는다.

legacy revision의 `vapid_key_version IS NULL`은 현재 key를 추측해 backfill하지 않는다. 해당 push는
`VAPID_KEY_UNBOUND` dead-letter로 끝나며 inbox는 유지된다. 사용자가 config endpoint의 current public key로
구독을 명시적으로 rotate하면 새 revision부터 복구되고 과거 push는 재생하지 않는다.

## release와 활성화 순서

1. 승인된 release branch를 main에 병합한다. feature branch에서 production을 변경하지 않는다.
2. 최종 main의 실제 migration history와 대조한 **미적용 pending만** 별도 승인 후 적용하고 RLS와 service-only RPC grants를 확인한다. 이미 적용된 45번째 migration을 재실행하지 않는다.
3. API/Edge 배포 전에 모든 Function Secrets를 먼저 주입한다. 특히 public config endpoint도
   `VAPID_CURRENT_KEY_VERSION`, `VAPID_PUBLIC_KEY`, `VAPID_PUBLIC_KEYRING_JSON`이 없거나 malformed curve이면 fail-closed이므로 secrets-before-API 순서를 지킨다.
4. `api`와 `notification-delivery` Edge Function의 동일 승인 bundle을 배포한다.
5. invoke secret 누락/오류, body/query/redirect/disallowed-host negative smoke를 먼저 수행한다.
6. fake 또는 승인된 test subscription으로 config→register→delivery→settle positive smoke를 수행한다.
7. 그 뒤에만 Vault/`pg_cron`/`pg_net`을 구성하고 expected job name `notification-delivery`를 active로 만든다.
8. 5회 연속 successful heartbeat, overdue/dead-letter/operator-blocked 0, heartbeat age 5분 미만을 확인한다.
9. 마지막으로 실제 기기의 hosted Web Push 수락과 표시, stable notification ID dedupe를 확인한다.

provider의 201/202/204는 push service accepted일 뿐 device delivered가 아니다. 실제 device smoke 전에는
운영 완료로 판정하지 않는다.

## rotation과 credential recovery

새 VAPID pair는 새 version으로 current에 넣고 기존 current를 keyring으로 이동한 뒤 배포한다. 기존 revision은
immutable bound version으로 prior key를 사용하고 새 revision만 current를 사용한다. keyring 제거 전에는
해당 version에 묶인 active/current revision이 0인지 확인한다. compromise 시 affected version을 제거하면
전송은 fail-closed/operator-blocked가 되며, 새 pair 배포와 client rotation 뒤 service-only bounded resume을
명시적으로 수행한다. 401/403은 endpoint를 retire하지 않는다.

config 응답의 10분 binding proof는 auth user/profile/live session, key version, public-key identity, 발급·만료를
domain-separated HMAC으로 결합한다. register는 proof의 검증된 version만 immutable revision과 request hash에
사용한다. 회전 overlap 동안 prior public/private ring에 모두 남은 version의 proof는 재시도 가능하지만,
만료·변조·다른 actor/session·unknown/removed version은 거부한다. 응답 유실 재시도는 같은 proof와 같은
idempotency key를 보존해야 동일 logical result로 수렴한다.

## client/service-worker handoff

frontend 정본 `makee-ham/room-management-system`의 후속 변경은 다음을 구현해야 한다.

- provider payload의 `notificationId`를 notification tag로 사용하고 `renotify=false`로 표시한다.
- IndexedDB 한 transaction에서 notification ID를 확인·기록해 동시 event도 한 번만 표시한다.
- dedupe 보존은 24시간, 최대 1000건이며 오래된 항목부터 bounded purge한다.
- deep link는 허용된 typed kind를 앱의 same-origin route로만 매핑하고 외부 URL로 해석하지 않는다.
- 정상 v1 업무 알림에서 서버가 만든 배정 요약을 표시한다. 제목·본문은 [두 가지 표시 형식](./NOTIFICATION_CATALOG.md#청소-배정-잠금화면-요약)으로 제한한다. 추가는 `cleaningTarget`, 실제 해제는 `cleaningTarget` 또는 `assignmentRequest` 경로에서만 표시한다. 기기의 언어 설정이나 수신일로 본문 날짜를 다시 계산하지 않는다. 잘못된 문구·인식하지 못한 조합에는 일반 안내와 기존 알림 ID를 유지한다.
- 롤아웃 시 DB, 푸시 발송 함수(`notification-delivery`), 모바일 서비스 워커 버전을 각각 확인한다. 기존 서버와 새 화면, 새 서버와 기존 화면을 섞어 사용할 때도 알림 탭과 중복 방지가 작동해야 한다. iOS 홈 화면 앱과 Android에서 잠금화면 미리보기 허용·숨김, 추가·해제, 자정을 넘긴 수신을 확인한다. [프런트 #364](https://github.com/makee-ham/room-management-system/issues/364)

## incident와 rollback

heartbeat가 5분 이상 오래됐거나 Cron configured/active가 아니거나 조회 시점의 current VAPID config crypto validation이
실패하거나 overdue/dead-letter/operator-blocked가 하나라도
있으면 health는 degraded다. 먼저 Cron을 중지해 새 invoke를 차단하고, 승인된 이전 Edge bundle로 되돌린다.
원장 row나 migration을 삭제·rollback하지 않는다. credential 문제를 고친 뒤 negative smoke, bounded resume,
5회 연속 success를 다시 확인하고 Cron을 재개한다.

## 현재 기기 테스트 알림 후보

기존 전달 처리기가 API에서 접수한 현재 기기 테스트를 처리한다. 적용 순서와 프런트 검수 기준은 [#622 인계](./CURRENT_DEVICE_TEST_PUSH_622.md)를 따른다. 독립 테스트 발송 실패는 업무 알림의 처리 결과에 영향을 주지 않는다.
