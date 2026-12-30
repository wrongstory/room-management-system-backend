// Shared by Fastify and Edge. This capability never reuses manual-request canCancel.
export const noShowCommand = "cancel_no_show_cleaning_assignment";
const reason = "GUEST_NO_SHOW";
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const id = (value: unknown): value is string =>
  typeof value === "string" && uuid.test(value);
const version = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

function execution(attemptId: unknown, executionVersion: unknown) {
  if (attemptId === null && executionVersion === null) {
    return { attemptId: null, executionVersion: null };
  }
  if (!id(attemptId) || !version(executionVersion)) return null;
  return { attemptId: attemptId.toLowerCase(), executionVersion };
}

export function noShowCapability(
  role: string,
  includeCurrent: boolean,
  assignment: {
    id: string;
    is_current: boolean;
    revision: number;
    notified_at: string | null;
    ended_at: string | null;
  },
  target: {
    cleaning_kind: string;
    status: string;
    assignment_version: number;
    noShowCancellation?: unknown;
  },
  attempt: { id: string; status: string } | undefined,
) {
  const candidate = target.noShowCancellation;
  if (
    role !== "admin" || !includeCurrent || !assignment.is_current ||
    assignment.ended_at !== null || target.cleaning_kind !== "checkout" ||
    !assignment.notified_at ||
    assignment.revision !== target.assignment_version ||
    !version(target.assignment_version) || !record(candidate) ||
    !id(candidate.assignmentId) || candidate.assignmentId !== assignment.id
  ) return {};
  const pair = execution(candidate.attemptId, candidate.executionVersion);
  // Never turn inconsistent or absent evidence into a null/null capability.
  if (
    !pair || (attempt?.id ?? null) !== pair.attemptId ||
    !(target.status === "notified" &&
        (!attempt || attempt.status === "scheduled") ||
      target.status === "in_progress" && attempt?.status === "in_progress")
  ) return {};
  return { noShowCancellation: pair };
}

const fields = [
  "expectedCurrentAssignmentId",
  "expectedAssignmentVersion",
  "expectedAttemptId",
  "expectedExecutionVersion",
  "reasonCode",
  "confirmed",
];

export function noShowArgs(
  body: unknown,
  target: string,
  actor: string,
  session: string,
) {
  if (
    !record(body) || Object.keys(body).length !== fields.length ||
    !fields.every((key) => Object.hasOwn(body, key)) ||
    !id(target) || !id(body.expectedCurrentAssignmentId) ||
    !version(body.expectedAssignmentVersion) ||
    body.reasonCode !== reason || body.confirmed !== true
  ) return null;
  const pair = execution(body.expectedAttemptId, body.expectedExecutionVersion);
  if (!pair) return null;
  return {
    p_actor_profile_id: actor,
    p_session_id: session,
    p_cleaning_target_id: target.toLowerCase(),
    p_expected_assignment_id: body.expectedCurrentAssignmentId.toLowerCase(),
    p_expected_assignment_version: body.expectedAssignmentVersion,
    p_expected_attempt_id: pair.attemptId,
    p_expected_execution_version: pair.executionVersion,
  };
}

type NoShowArgs = NonNullable<ReturnType<typeof noShowArgs>>;
export function noShowHashInput(
  { p_session_id: _session, ...args }: NoShowArgs,
) {
  return { command: noShowCommand, ...args };
}

export function noShowReceipt(data: unknown, args: NoShowArgs) {
  if (
    !record(data) || data.status !== "cancelled" ||
    data.cleaningTargetId !== args.p_cleaning_target_id ||
    data.assignmentId !== args.p_expected_assignment_id ||
    data.attemptId !== args.p_expected_attempt_id || data.reasonCode !== reason
  ) return null;
  return {
    status: data.status,
    cleaningTargetId: data.cleaningTargetId,
    assignmentId: data.assignmentId,
    attemptId: data.attemptId,
    reasonCode: data.reasonCode,
  };
}

export function noShowFailure(message = ""): [number, string, string] {
  switch (message) {
    case "ASSIGNMENT_NO_SHOW_INVALID":
      return [400, message, "취소할 퇴실 청소와 확인 여부를 확인해 주세요."];
    case "INVALID_ACCESS_TOKEN":
    case "SESSION_REVOKED":
      return [401, message, "다시 로그인해 주세요."];
    case "ADMIN_REQUIRED":
    case "ASSIGNMENT_ACCESS_REQUIRED":
      return [403, message, "관리자만 노쇼 청소를 취소할 수 있습니다."];
    case "PASSWORD_CHANGE_REQUIRED":
      return [403, message, "비밀번호를 먼저 변경해 주세요."];
    case "CLEANING_TARGET_NOT_FOUND":
      return [404, message, "청소 대상을 찾을 수 없습니다."];
    case "ASSIGNMENT_NO_SHOW_CONFLICT":
    case "ASSIGNMENT_VERSION_CONFLICT":
      return [
        409,
        message,
        "취소할 수 없는 상태입니다. 배정을 새로 조회해 주세요.",
      ];
    case "IDEMPOTENCY_KEY_REUSED":
      return [409, message, "변경한 요청에는 새 요청 키가 필요합니다."];
    default:
      return [
        500,
        "ASSIGNMENT_NO_SHOW_FAILED",
        "노쇼 청소를 취소하지 못했습니다.",
      ];
  }
}
