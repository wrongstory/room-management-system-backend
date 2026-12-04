# 관리자 시트 PIN 현장 확인 · #625

대상은 Drive 가져오기가 새 PIN 버전을 만들었지만 도어락 확인 기록은 아직 없는 객실이다. 이 계약은 개발 소스에 추가한 후보이며, 프런트 #220은 백엔드 운영 반영 근거를 받은 뒤 가져오기를 연결한다.

## 상태 조회

활성 관리자 세션으로 `GET /v1/rooms/{roomId}/pin-recovery`를 호출한다. 성공 응답 `recovery`에는 `roomId`, `pinVersion`, `pinSyncStatus`, `recoveryState`, `allowedActions`가 있다. PIN이나 변경 후보 값은 반환하지 않는다. 클라이언트는 서버가 돌려준 동작만 표시한다.

| recoveryState | 화면 동작 |
| --- | --- |
| unconfigured | 버전 0에서 최초 등록 절차를 연다. |
| generated_pending | 기존 생성 PIN 확인 절차로 이동한다. |
| change_pending | 진행 중인 물리 변경을 안내한다. 허용된 담당자는 기존 절차를 이어간다. |
| change_expired | 기존 만료 변경 복구 절차로 이동한다. |
| sheet_pending | `confirm_sheet`가 반환된 경우에 현장 확인을 연다. |
| verified, unresolved | 현재 상태를 표시하고 서버가 조치를 허용할 때까지 확인 버튼을 숨긴다. |

## 확인 요청과 재시도

`POST /v1/rooms/{roomId}/pin-recovery/confirm-sheet`에 `Idempotency-Key`와 본문 `expectedPinVersion`, `observedPin`을 보낸다. 관리자가 현장에서 확인한 PIN 부분만 문자열로 입력한다. 선행 0과 공백을 포함한 정확한 값을 사용하며 UTF-8 최대 128바이트, 공백만 있는 값과 제어문자는 거부한다. 입력값을 저장하거나 요청·응답 원문을 기록하지 않는다.

일치하면 `200`의 `confirmation`에 해당 객실·버전과 `pinSyncStatus=verified`가 담긴다. 이미 가져온 버전에 물리 확인 이력과 감사를 남긴다. 현재 PIN을 재발급하지 않는다. 연결이 끊겼을 때는 같은 세션·키·입력을 사용한다. 확인 응답은 요청한 버전의 결과다. 화면에 정상 상태를 표시하기 직전에 GET으로 다시 조회한다. 그사이 시트가 다시 적용됐다면 새 버전도 현장에서 확인한다.

- `409 SHEET_PIN_NOT_MATCHED`이면 불일치를 유지하고 현장 값과 원본을 확인한다. 어느 쪽을 정정할지는 운영자가 별도로 결정한다.
- `409 STALE_PIN_VERSION` 또는 `SHEET_PIN_CONFIRMATION_NOT_ALLOWED`이면 상태를 새로 조회한다. 이전 확인 입력을 자동 재사용하지 않는다.
- `409 IDEMPOTENCY_KEY_REUSED`는 다른 입력에 사용했던 키다. `429 SHEET_PIN_CONFIRMATION_RATE_LIMITED`이면 `Retry-After` 이후 다시 확인한다. 객실별로 관리자를 합산해 10분 동안 서로 다른 확인 시도를 5회까지 허용한다.
- 로그인·권한 오류는 현재 역할과 세션을 재확인한다. 화면 이동·로그아웃 시 입력을 폐기하고 오류 화면에는 문의 번호와 안전한 오류 코드만 표시한다.

## 검증과 운영 전환

일반 관리자 PIN 보기, 시트 내보내기, 기존 통보 담당 메이드의 PIN 조회는 각각 기존 권한을 따른다. 현장 시험은 승인된 객실을 지정한 뒤 진행한다. Fastify·Edge·OpenAPI에서 상태별 분기와 응답 유실을 확인하고, 최종 격리 DB에서 시트 재적용·관리자 경합·권한·감사 기록을 검증한다. DB 실행 직전에 승인을 받는다. 승인된 배포 이후 프런트 화면에서 조회 → 대조 → 확인 → 재조회를 검수한다.

[백엔드 #625](https://github.com/wrongstory/room-management-system-backend/issues/625) · [프런트 #220](https://github.com/makee-ham/room-management-system/issues/220)
