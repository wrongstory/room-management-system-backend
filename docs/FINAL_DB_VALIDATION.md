# #431 최종 1회 DB 검증 정책

## #558 최종 lint와 역사적 호환 검사 구분

최종 입력의 lint는 기존 #373 호환9건과 승인된 collector clock10건을 정확한 본문/catalog/진단으로
검사한다. 원시 strict FAIL은 그대로 기록한다. 새 경고를 묵인하거나 과거9건으로 자동 후퇴하지
않는다. 역사적100→101 upgrade만 고정 compatibility entry로 기존9건을 검사한다.
예상19건은 실제 수정 후 DB 결과가 아니며, 정책 승인만으로 DB 검증을 실행하지 않는다.


## 2026-11-01 #396 범위 분리와 검증 유지

v1.0.0에는 #396 진단·안전장치만 포함하고 실제 초기화 완성/실행은 운영사 인계 전 후속이다.
이는 기존 통합 SQL·RLS·업무/권한·경합·rollback 검사를 제거하거나 통과 기준을 낮추는 결정이 아니다.
전체 초기화용 실데이터 보호·복구와 전체 작업 종료 증명을 일반 배포의 새 선행조건으로 두지 않는다.
읽기 미리보기·공개 실행 비활성·사진 삭제 HOLD 및 기존 업무 호환은 이번 최종 검사에 남는다.
구체 입력과 승인 경계는 [v1.0.0 최종 DB 계획](RELEASE_V1.0.0_FINAL_DB_PLAN.md)을 따른다.
이 범위 확정 자체는 격리/운영 DB 실행 승인이 아니며 아래 실행별 승인 원칙은 그대로다.

## 2026-10-22 #469 UI-only 한정 재사용 승인

사용자는 UI만 바뀌고 DB/API 검증 입력이 같으면 기존 증거를 재사용하도록 승인했다.
이번 구현은 [#469 한정 bridge](./QT_UI_PROOF_REUSE_469.md)에 고정된 원본 성공과
허용 파일만 대조하며 불일치 시 전체 DB 실행 없이 차단한다. 일반 release의 기존
정책을 완화하거나 UI 디렉터리 전체를 검증 입력에서 제외하지 않는다.

## 최신 실행 승인 조건 — 2026-10-10 사용자 결정

로컬·CI·운영의 migration 적용, DB reset/재구축은 **실행 전에 매번 사용자 명시 승인**을 받는다.
대상 환경·버전/범위·이유를 먼저 알리며 이전 자동 진행/배포 승인을 포괄 승인으로 사용하지 않는다.
아래 최종 1회 규칙은 횟수 정책일 뿐 실행 허가가 아니다. release/hotfix PR 생성·push·재실행은
현 workflow에서 전체 DB 실행을 유발할 수 있으므로 먼저 승인을 받는다. 승인 전에는 중단하며
CI를 우회하거나 검사 기준을 낮추지 않는다. 일반 dev PR의 manifest/source 검사는 DB 실행이 아니다.

2026-10-10 사용자가 승인한 검증 실행 시점 변경이다. 전체 검사 내용/통과 기준은 유지한다.
운영 migration 적용과 CI의 격리 DB 재구축은 다른 작업이다. 신규 SQL이 없으면 운영 적용0회다.

## 실행 위치

| 이벤트 | application | required migration |
|---|---|---|
| 일반 작업 → dev | 기존 전체 application | manifest + 실행 정책, 전체 DB NOT RUN |
| release/vX.Y.Z → main | 기존 전체 application | 최종 DB 전체 검사 또는 같은 PR/입력의 성공 증거 재사용 |
| 승인 hotfix → main | 기존 전체 application | 동일 최종 검증 규칙 |
| main push | 기존 전체 application | 해당 merged PR의 동일 입력 성공 증거 확인만; 누락/불일치 FAIL |

required check 이름은 유지하므로 원격 브랜치 보호를 끄거나 required 항목을 제거하지 않는다.
Draft release는 최종 검증 대상이다. 최종 기능을 모은 뒤 릴리스 PR을 만들며, 이후 검증
입력이 바뀌면 새 최종본의 검사가 필요하다. CI 실패 해결을 위한 재시도는 가능하지만
실패/취소를 성공으로 재사용하지 않는다. 일반 PR의 빠른 migration PASS는 전체 DB PASS가 아니다.

최종 quality 검사에서 db:test는 역사적 시작 버전을 독립적으로 초기화하는
연속 업그레이드 사이의 정리용 reset 21회를 생략한다. 현재 DB의 정확한 이력이나
깨끗한 상태를 검증하는 정리 단계와 마지막 pgTAP 준비는 수행한다. 정리를 넘긴
단계에서 실패하면 상위 실행기가 현재 소스로 로컬 DB 복구를 시도하고 원래 실패와
복구 실패를 모두 기록한다. 단독 실행의 정리 절차는 기존대로 수행한다.
객실 캔들 경합 검사는 전체 경합 모음에서 한 번 실행하며 단독 실행 명령도 제공한다.

## 검증 입력과 성공 증거

`scripts/db-validation-gate.mjs`는 PR의 실제 테스트 merge commit(GITHUB_SHA) Git tree에서
mode/blob/path를 SHA256으로 묶는다. checkout CRLF와 squash commit ID 차이는 무관하다.
runtime/전체 SQL/config/seed/DB 및 application 테스트/scripts/lockfile/CI/비문서 파일을
모두 포함한다. 제외는 docs/*.md, 루트 README.md와 AGENTS.md의 서술 문서뿐이다.
docs의 JSON manifest/DBML 등 비Markdown은 포함한다. 앞으로 Markdown을 실행 입력으로
사용한다면 제외 정책과 지문 버전을 함께 변경해야 한다. 환경변수나 저장 DB 캐시는 재사용하지 않는다.

전체 DB 단계와 cleanup까지 성공한 migration job만 `Full DB proof <fingerprint>` 성공
step을 남긴다. 재사용은 동일 저장소·quality workflow·동일 release PR·성공한 run과
최신 run attempt의 migration 성공/해당 proof 성공을 API로 대조한다.
병합 뒤 GitHub run의 PR 배열이 비면 exact head commit의 연결 PR API로 동일 PR·저장소·
브랜치 관계를 복원하며 브랜치 이름만 같다고 재사용하지 않는다. 원 run의 workflow와
gate script blob도 현재와 같아야 하며 이름만 같은 다른 job/실패/skip은 증거가 아니다.
재사용 실행은 새 full proof를 만들지 않아 원래 실제 실행까지 직접 추적한다.
같은 브랜치의 최근 최대300 runs를 확인한다. 과거 증거가 없으면 release에서는 전체 실행,
main에서는 FAIL이다. API 조회 오류는 cache miss나 성공으로 숨기지 않고 FAIL이다.

main 검사는 exact main SHA를 merge_commit_sha로 가진 단 하나의 merged release/hotfix PR을
확인한 뒤 그 PR의 동일 지문 증거만 사용한다. 다른 PR의 우연히 같은 입력을 사용하지 않는다.
이 확인이 끝나기 전 배포하지 않는다. 수동으로 성공 status를 게시하거나 관리자 우회하지 않는다.

## 기존 전체 검사 유지

fresh source122 reset → hash-only checkpoint → exact pending 전체 tip 적용 →
전체 catalog의 #551 미분류 차단 확인·별도로 바인딩한 기존 분류 범위의 read-plan/합성 사진 HOLD 부모 보호 검사 →
template contract → exact lint baseline → 합성 backup dry-run →
전체 db:test/upgrade → static warning upgrade → KST clock → concurrency → cleanup.
최종 전체 DB migration job은 유한한 60분 상한을 사용한다. 그 밖의 명령과 개별 timeout·검사 기준은 유지하며 테스트 삭제/skip/continue-on-error를 추가하지 않는다. 이 job 상한은 별도 cleanup 시간 예약이나 성공 보장이 아니다.
운영 백업/복원은 사용자 결정대로 후속이며 CI 합성 검사를 실제 운영 복원으로 표현하지 않는다.

[catalog 연결 검사](RESET_FINAL_CATALOG_VALIDATION.md)는 같은 실행의 hash-only checkpoint와
입력 지문이 일치할 때 고정된 catalog 조회만 수행한다. 업무 행 조회·생성한 read-plan SQL 실행·
보호 데이터 복사/복구·실제 초기화는 수행하지 않으며 전체 reset 실행 권한을 부여하지 않는다.
새 메모 원장의 삭제·보존 정책은 정하지 않는다. 전체 read-plan/보호 계획은 계속 거부되어야 하며,
전체와 파생 검사 범위의 지문·관계 수를 구분한다. 예상 밖 미분류 관계·누락·분리 경계를 넘는 FK는
실패한다. 이는 #14의 #396 진단 범위 결정에 따른 검사 정합성 보완이고 전체 초기화 검증 성공이 아니다.

H1의 [checkpoint 경로](MIGRATION_BASELINE_METADATA.md)는 최초 `db:verify`의 fresh 전체
적용을 prefix122와 나머지 exact source tip으로 분할한다. 기존110→111 실험/전체 검증은
유지하고 최초 reset 횟수를 추가하지 않는다.135 같은 특정 숫자를 최종 상한으로 고정하지 않는다.
정확 실행 승인은 CLI의 로컬 container/volume 재생성, 나머지 적용, 기존 upgrade/fixture와
오류 시 cleanup을 포함해야 한다. source 구현은 실행 허가가 아니며 일반 dev PR은 DB 실행0이다.
전체 검사와 cleanup 뒤 hash-only oracle 업로드까지 성공해야 proof를 만든다. artifact 자체의
fullDbProofVerified/baselineAccepted는 false이며 원 run의 성공 근거를 별도로 대조한다.

## 전환과 현재 제한

#431 이전 workflow에는 입력 지문 proof가 없다. 기존 성공 이력을 새 증거로 조작하지 않는다.
정책 변경을 dev에 보호 병합 후 release에 통합하고, 새 검증 입력으로 최종1회를 수행한다.
이후 동일 릴리스의 문서-only 갱신/main squash 때문에 DB 전체를 반복하지 않는다.
실제 hosted release/main 재사용 경로 확인 전 로컬 합성 테스트만으로 원격 동작 PASS를 주장하지 않는다.

참고: [GitHub PR merge SHA](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request),
[workflow jobs와 steps](https://docs.github.com/en/rest/actions/workflow-jobs).
