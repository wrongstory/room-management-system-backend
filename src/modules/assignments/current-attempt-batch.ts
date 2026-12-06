const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statuses = [
  "scheduled",
  "in_progress",
  "field_completed",
  "upload_pending",
  "submitted",
  "approved",
  "rejected",
  "interrupted",
] as const;
type Status = typeof statuses[number];
type ErrorFactory = (status: number, code: string, message: string) => Error;
export const currentAttemptBatchBodyLimit = 65_536;
export type CurrentAttemptBatchRpc = (
  name: string,
  args: {
    p_actor_profile_id: string;
    p_session_id: string;
    p_assignment_ids: string[];
  },
) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
function time(value: unknown): value is string | null {
  return value === null ||
    (typeof value === "string" && Number.isFinite(Date.parse(value)));
}
function status(value: unknown): value is Status {
  return statuses.some((allowed) => allowed === value);
}

export async function readCurrentAttemptSummaries(
  rpc: CurrentAttemptBatchRpc,
  actor: string,
  session: string,
  body: unknown,
  fail: ErrorFactory,
) {
  const invalid = () =>
    fail(
      400,
      "VALIDATION_ERROR",
      "서로 다른 배정 ID를 1~1000개 전달해 주세요.",
    );
  const failed = () =>
    fail(
      500,
      "ATTEMPT_SUMMARY_QUERY_FAILED",
      "수행 상태를 조회하지 못했습니다.",
    );
  if (
    !record(body) || Object.keys(body).length !== 1 ||
    !Object.hasOwn(body, "assignmentIds") ||
    !Array.isArray(body.assignmentIds) || body.assignmentIds.length < 1 ||
    body.assignmentIds.length > 1000
  ) {
    throw invalid();
  }
  const ids = body.assignmentIds.map((id: unknown) => {
    if (typeof id !== "string" || !uuid.test(id)) throw invalid();
    return id.toLowerCase();
  });
  const positions = new Map(ids.map((id, index) => [id, index]));
  if (positions.size !== ids.length) throw invalid();

  const { data, error } = await rpc("list_current_cleaning_attempt_summaries", {
    p_actor_profile_id: actor,
    p_session_id: session,
    p_assignment_ids: ids,
  });
  if (error) {
    switch (error.message) {
      case "INVALID_ASSIGNMENT_IDS":
        throw invalid();
      case "MAID_REQUIRED":
        throw fail(
          403,
          error.message,
          "활성 메이드만 수행 상태를 조회할 수 있습니다.",
        );
      case "PASSWORD_CHANGE_REQUIRED":
        throw fail(403, error.message, "먼저 비밀번호를 변경해 주세요.");
      case "SESSION_REVOKED":
        throw fail(401, error.message, "다시 로그인해 주세요.");
      default:
        throw failed();
    }
  }
  if (!Array.isArray(data) || data.length > ids.length) throw failed();
  let lastPosition = -1;
  const items = data.map((row: unknown) => {
    if (
      !record(row) || typeof row.assignmentId !== "string" ||
      row.maidProfileId !== actor ||
      !positive(row.assignmentRevision)
    ) throw failed();
    const position = positions.get(row.assignmentId);
    if (position === undefined || position <= lastPosition) throw failed();
    lastPosition = position;
    const assignment = {
      assignmentId: row.assignmentId,
      assignmentRevision: row.assignmentRevision,
    };
    const attempt = row.attempt;
    if (attempt === null) return { ...assignment, attempt: null };
    if (
      !record(attempt) || typeof attempt.attemptId !== "string" ||
      !uuid.test(attempt.attemptId) ||
      !positive(attempt.executionVersion) || !status(attempt.status) ||
      !time(attempt.startedAt) || !time(attempt.fieldCompletedAt)
    ) throw failed();
    return {
      ...assignment,
      attempt: {
        attemptId: attempt.attemptId,
        executionVersion: attempt.executionVersion,
        status: attempt.status,
        startedAt: attempt.startedAt,
        fieldCompletedAt: attempt.fieldCompletedAt,
      },
    };
  });
  return { items };
}
