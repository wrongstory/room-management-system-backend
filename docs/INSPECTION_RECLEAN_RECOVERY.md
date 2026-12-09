# 검수 반려 후 재청소 배정 복구

관리자는 현재 제출을 반려할 수 있다. 원 담당 메이드가 현재 작업할 수 있고 정상 배정 창이 열려 있으면 기존과 같이 0원 재청소를 즉시 통보한다. 준비 마감이 지났거나 원 담당자가 수행할 수 없으면 검수 반려를 확정하고 원 제출·수행·검수 결정에 연결된 0원 재청소를 미배정으로 남긴다. 새 객실 타입의 필수 퇴실 청소 기준이 비어 있어 즉시 배정이 막힌 경우에도 같은 흐름을 사용한다.

관리자에게 배정 확인 알림이 생성되고 원 제출자에게 반려 사실을 알린다. 원 제출의 사진과 반려 결정은 기존 보존 정책을 따른다. 미배정 재청소는 청소 필요 상태에 남으며 검수 반려와 복구 명령은 수익을 만들지 않는다.

## 프런트 계약

`POST /v1/inspections/{submissionId}/reject`는 성공 응답의 `inspection`에 다음 값을 제공한다.

| 필드 | 즉시 통보 | 관리자 확인 대기 |
|---|---|---|
| `recleanTargetId` | 생성된 0원 재청소 | 동일한 provenance를 가진 미배정 0원 재청소 |
| `recleanAssignmentId` | 통보된 배정 ID | `null` |
| `recleanAssignmentBlockReason` | `null` | 아래 사유 코드 중 하나 |

| 사유 코드 | 관리자 조치 |
|---|---|
| `RECLEAN_ORIGINAL_MAID_UNAVAILABLE` | 원 담당자의 상태를 확인한다. 수행 불가를 확정하면 유상 대체를 준비한다. 원 담당자가 다시 작업 가능하면 같은 재청소를 배정할 수 있다. |
| `RECLEAN_WINDOW_NOT_AVAILABLE` | 실제 공실과 다음 입실 준비 마감을 확인하고 유효한 창에서 다시 처리한다. |
| `CLEANING_TEMPLATE_NOT_CONFIGURED` | 해당 객실 타입의 필수 퇴실 청소 기준을 게시한 뒤 처리한다. |

관리자 배정 미리보기의 `blockedTargets`와 통보 영향 조회의 `remainingUnassignedTargets`에서 `recleanAssignmentBlockReason` 및 배정 버전을 다시 확인할 수 있다. 과거 receipt는 당시 결과를 반환한다.

`POST /v1/assignments/{cleaningTargetId}/reclean-recovery`는 활성 관리자 세션과 `Idempotency-Key`가 필요하다.

| `action` | 본문 | 결과 |
|---|---|---|
| `resume_original` | `action`, `expectedAssignmentVersion` | 동일 0원 재청소를 유효한 일정의 미배정 업무로 전환한다. 원 담당자에게만 기존 배정 절차를 적용할 수 있다. |
| `replace_unavailable` | 위 필드와 `reasonCode` | 원 담당의 수행 불가를 이력으로 확정하고 0원 재청소를 취소한다. 원 작업의 금액·사진 기준을 고정한 일반 유상 대체 청소를 미배정으로 만든다. |

수행 불가 사유는 `MAID_DEPARTED`, `MAID_INJURED`, `MAID_UNAVAILABLE`이다. 성공 응답의 `recovery`는 `action`, `cleaningTargetId`, `replacementTargetId`, `targetAssignmentVersion`, `availableFrom`, `dueAt`을 반환한다. `replacementTargetId`가 null이면 `cleaningTargetId`에 후속 배정을 진행한다. 반환 버전은 후속 배정 대상의 버전이다. 관리자 선택, 가능일 확인, 초안 저장 및 통보는 기존 절차를 따른다.

경쟁 변경 시 `409 ASSIGNMENT_VERSION_CONFLICT`로 응답한다. 현재 객실이 사용 중이거나 다음 입실 30분 전을 지났으면 `409 RECLEAN_WINDOW_NOT_AVAILABLE`로 응답한다. 응답이 유실되면 같은 요청 본문과 키로 재시도한다.

반려 전에 현장 완료만 한 작업은 기존 강제 회수 절차를 따른다. 제출한 작업은 실제 검수 결정으로 종료한다. 같은 객실의 물리적 작업 직렬화와 기존 시작 검사는 이후에도 적용된다. 대체 청소가 원 퇴실 의무를 종료하려면 정확한 재청소 계보에서 현장 완료·제출·승인이 확인되어야 한다.

SQL 시험에는 퇴사, 입실 임박, 원 담당 재계획, 유상 대체, 세션, CAS, 재시도, 알림 종료, 최종 적립 사례를 포함했다. 실제 DB 실행은 배포 검증 기록에서 확인한다.
