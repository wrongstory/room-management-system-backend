const recleanRecoveryActions = [
  "resume_original",
  "replace_unavailable",
] as const;
const recleanUnavailabilityReasons = [
  "MAID_DEPARTED",
  "MAID_INJURED",
  "MAID_UNAVAILABLE",
] as const;

export const recleanRecoveryCommand = "resolve_inspection_reclean_recovery";

type RecoveryAction = typeof recleanRecoveryActions[number];
type UnavailabilityReason = typeof recleanUnavailabilityReasons[number];

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const version = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const id = (value: unknown): value is string =>
  typeof value === "string" && uuid.test(value);
const timestamp = (value: unknown): value is string =>
  typeof value === "string" && Number.isFinite(Date.parse(value));

export function recleanRecoveryArgs(
  body: unknown,
  target: string,
  actor: string,
  session: string,
) {
  if (!body || typeof body !== "object" || Array.isArray(body) || !id(target)) {
    return null;
  }
  const row = body as Record<string, unknown>;
  const action = row.action;
  if (
    (action !== "resume_original" && action !== "replace_unavailable") ||
    !version(row.expectedAssignmentVersion) ||
    Object.keys(row).some((key) =>
      !["action", "expectedAssignmentVersion", "reasonCode"].includes(key)
    ) ||
    (action === "resume_original" && Object.hasOwn(row, "reasonCode")) ||
    (action === "replace_unavailable" &&
      !recleanUnavailabilityReasons.includes(
        row.reasonCode as UnavailabilityReason,
      ))
  ) return null;
  return {
    p_actor_profile_id: actor,
    p_session_id: session,
    p_cleaning_target_id: target.toLowerCase(),
    p_expected_assignment_version: row.expectedAssignmentVersion,
    p_action: action as RecoveryAction,
    p_reason_code: action === "replace_unavailable"
      ? row.reasonCode as UnavailabilityReason
      : null,
  };
}

export function recleanRecoveryHashInput(
  { p_session_id: _session, ...body }: NonNullable<
    ReturnType<typeof recleanRecoveryArgs>
  >,
) {
  return { command: recleanRecoveryCommand, ...body };
}

export function recleanRecoveryProjection(
  data: unknown,
  args: NonNullable<ReturnType<typeof recleanRecoveryArgs>>,
) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const row = data as Record<string, unknown>;
  if (
    row.action !== args.p_action ||
    row.cleaningTargetId !== args.p_cleaning_target_id ||
    !version(row.targetAssignmentVersion) || !timestamp(row.availableFrom) ||
    (row.dueAt !== null &&
      (!timestamp(row.dueAt) ||
        Date.parse(row.dueAt) <= Date.parse(row.availableFrom))) ||
    (args.p_action === "replace_unavailable"
      ? !id(row.replacementTargetId)
      : row.replacementTargetId !== null)
  ) return null;
  return {
    action: row.action,
    cleaningTargetId: row.cleaningTargetId,
    replacementTargetId: row.replacementTargetId,
    targetAssignmentVersion: row.targetAssignmentVersion,
    availableFrom: row.availableFrom,
    dueAt: row.dueAt,
  };
}

export function recleanRecoveryFailure(message = ""): [number, string, string] {
  const failures: [number, string, string][] = [
    [
      400,
      "INSPECTION_RECLEAN_RECOVERY_INPUT_INVALID",
      "재청소 처리 방법과 배정 버전을 확인해 주세요.",
    ],
    [404, "CLEANING_TARGET_NOT_FOUND", "재청소 대상을 찾을 수 없습니다."],
    [
      409,
      "INSPECTION_RECLEAN_RECOVERY_NOT_ALLOWED",
      "현재 복구가 필요한 재청소가 아닙니다.",
    ],
    [
      409,
      "RECLEAN_ORIGINAL_MAID_UNAVAILABLE",
      "원 담당자의 작업 가능 여부를 확인해 주세요.",
    ],
    [
      409,
      "RECLEAN_WINDOW_NOT_AVAILABLE",
      "객실이 비어 있고 다음 입실 준비 마감이 지나지 않았을 때 다시 처리해 주세요.",
    ],
    [
      409,
      "CLEANING_TEMPLATE_NOT_CONFIGURED",
      "이 객실 타입의 청소 기준을 게시해 주세요.",
    ],
    [
      409,
      "ASSIGNMENT_VERSION_CONFLICT",
      "배정이 변경되었습니다. 새로 조회해 주세요.",
    ],
    [409, "IDEMPOTENCY_KEY_REUSED", "변경한 요청에는 새 요청 키가 필요합니다."],
    [403, "ADMIN_REQUIRED", "관리자 권한이 필요합니다."],
    [403, "PASSWORD_CHANGE_REQUIRED", "비밀번호를 먼저 변경해 주세요."],
    [401, "SESSION_REVOKED", "다시 로그인해 주세요."],
    [401, "INVALID_ACCESS_TOKEN", "다시 로그인해 주세요."],
  ];
  return failures.find(([, code]) => message === code) ??
    [
      500,
      "INSPECTION_RECLEAN_RECOVERY_FAILED",
      "재청소 배정 준비를 저장하지 못했습니다.",
    ];
}
