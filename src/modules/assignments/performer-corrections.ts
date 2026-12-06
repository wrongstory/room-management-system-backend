export type PerformerCorrectionAction = "preview" | "confirm" | "history";
export type PerformerCorrectionRpc = (
  name: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
type ErrorFactory = (status: number, code: string, message: string) => Error;
type Fields = Record<string, unknown>;
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const stages = [
  "unstarted",
  "in_progress",
  "field_completed",
  "submitted",
  "rejected",
  "approved",
  "paid",
];
const isRecord = (v: unknown): v is Fields =>
  !!v && typeof v === "object" && !Array.isArray(v);
const isId = (v: unknown): v is string => typeof v === "string" && uuid.test(v);
const isInt = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v);
const isTime = (v: unknown): v is string =>
  typeof v === "string" && Number.isFinite(Date.parse(v));
const isWeek = (v: unknown) =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  new Date(v).getUTCDay() === 1;
const isToken = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= 8192 && !/\s/.test(v);
const validReason = (v: unknown): v is string =>
  typeof v === "string" && !!v.trim() && [...v.trim()].length <= 200 &&
  !/[\p{Cc}\p{Cs}]/u.test(v);
const validationMessage = "대상 업무와 담당 변경 입력을 확인해 주세요.";
const failedMessage = "담당 변경 정보를 확인하지 못했습니다.";

function target(input: Fields, fail: ErrorFactory) {
  if (
    (input.assignmentId === undefined) === (input.submissionId === undefined) ||
    !isId(input.assignmentId ?? input.submissionId)
  ) throw fail(400, "VALIDATION_ERROR", validationMessage);
  return {
    p_assignment_id: typeof input.assignmentId === "string"
      ? input.assignmentId.toLowerCase()
      : null,
    p_submission_id: typeof input.submissionId === "string"
      ? input.submissionId.toLowerCase()
      : null,
  };
}
function pageNumber(value: string | null, max: number, fail: ErrorFactory) {
  if (value === null) return null;
  const n = Number(value);
  if (!/^[1-9]\d*$/.test(value) || !isInt(n) || n > max) {
    throw fail(400, "VALIDATION_ERROR", validationMessage);
  }
  return n;
}

function view(raw: unknown, fail: ErrorFactory) {
  const bad = () => fail(500, "PERFORMER_CORRECTION_FAILED", failedMessage);
  if (
    !isRecord(raw) || !isId(raw.targetId) || !isId(raw.assignmentId) ||
    (raw.submissionId !== null && !isId(raw.submissionId)) ||
    !isId(raw.previousMaidProfileId) ||
    !isId(raw.maidProfileId) || !isInt(raw.previousDelta) ||
    !isInt(raw.newDelta) || raw.previousDelta !== -raw.newDelta ||
    raw.maidProfileId === raw.previousMaidProfileId ||
    !isWeek(raw.sourceWeekStart) || !isWeek(raw.settlementWeekStart) ||
    typeof raw.stage !== "string" || !stages.includes(raw.stage)
  ) throw bad();
  return {
    targetId: raw.targetId,
    assignmentId: raw.assignmentId,
    submissionId: raw.submissionId,
    previousMaidProfileId: raw.previousMaidProfileId,
    maidProfileId: raw.maidProfileId,
    previousDelta: raw.previousDelta,
    newDelta: raw.newDelta,
    sourceWeekStart: raw.sourceWeekStart,
    settlementWeekStart: raw.settlementWeekStart,
    stage: raw.stage,
  };
}

const domainCodes: Record<string, string> = {
  INVALID_PAYROLL_AMOUNT: "PERFORMER_CORRECTION_CONFLICT",
  ASSIGNMENT_VERSION_CONFLICT: "PERFORMER_CORRECTION_STALE",
  INVALID_PERFORMER_SELECTION: "PERFORMER_CORRECTION_INVALID",
  INVALID_PERFORMER_REASON: "PERFORMER_CORRECTION_INVALID",
  INVALID_PERFORMER_PREVIEW: "PERFORMER_CORRECTION_INVALID",
  PERFORMER_MAID_UNAVAILABLE: "PERFORMER_CORRECTION_CONFLICT",
  PERFORMER_UNCHANGED: "PERFORMER_CORRECTION_CONFLICT",
  PERFORMER_PREVIEW_STALE: "PERFORMER_CORRECTION_STALE",
  PERFORMER_WORK_NOT_FOUND: "PERFORMER_CORRECTION_NOT_FOUND",
  PERFORMER_ACCESS_REQUIRED: "FORBIDDEN",
};
const rpcErrors: Record<string, number> = {
  PERFORMER_CORRECTION_STALE: 409,
  PERFORMER_CORRECTION_INVALID: 400,
  PERFORMER_CORRECTION_NOT_FOUND: 404,
  PERFORMER_CORRECTION_CONFLICT: 409,
  ADMIN_REQUIRED: 403,
  FORBIDDEN: 403,
  PASSWORD_CHANGE_REQUIRED: 403,
  IDEMPOTENCY_KEY_REUSED: 409,
  SESSION_REVOKED: 401,
  INVALID_ACCESS_TOKEN: 401,
  ACCOUNT_INACTIVE: 403,
};

export async function runPerformerCorrection(
  rpc: PerformerCorrectionRpc,
  action: PerformerCorrectionAction,
  actor: { profileId: string; role: string },
  sessionId: string,
  query: URLSearchParams,
  body: unknown,
  key: unknown,
  fail: ErrorFactory,
) {
  const invalid = () => fail(400, "VALIDATION_ERROR", validationMessage);
  const bad = () => fail(500, "PERFORMER_CORRECTION_FAILED", failedMessage);
  if (
    actor.role !== "admin" && !(action === "history" && actor.role === "maid")
  ) {
    throw fail(
      403,
      action === "history" ? "FORBIDDEN" : "ADMIN_REQUIRED",
      "담당 변경 권한이 필요합니다.",
    );
  }
  const args: Fields = {
    p_actor_profile_id: actor.profileId,
    p_session_id: sessionId,
  };
  let name: string;
  if (action === "history") {
    query.forEach((_, k) => {
      if (
        !["assignmentId", "submissionId", "beforeRevision", "limit"].includes(
          k,
        ) || query.getAll(k).length !== 1
      ) throw invalid();
    });
    Object.assign(args, target(Object.fromEntries(query.entries()), fail));
    args.p_before_revision = pageNumber(
      query.get("beforeRevision"),
      Number.MAX_SAFE_INTEGER,
      fail,
    );
    args.p_limit = pageNumber(query.get("limit"), 100, fail) ?? 50;
    name = "list_cleaning_performer_corrections";
  } else {
    if (query.toString() || !isRecord(body)) throw invalid();
    if (action === "preview") {
      if (
        Object.keys(body).some((k) =>
          !["assignmentId", "submissionId", "maidProfileId", "reason"].includes(
            k,
          )
        ) ||
        !isId(body.maidProfileId) || !validReason(body.reason)
      ) throw invalid();
      Object.assign(args, target(body, fail), {
        p_maid_profile_id: body.maidProfileId.toLowerCase(),
        p_reason: body.reason.trim(),
      });
      name = "preview_cleaning_performer_correction";
    } else {
      if (Object.keys(body).length !== 1 || !isToken(body.previewToken)) {
        throw invalid();
      }
      if (typeof key !== "string" || !/^[A-Za-z0-9._:-]{8,128}$/.test(key)) {
        throw fail(
          400,
          "VALIDATION_ERROR",
          "유효한 Idempotency-Key가 필요합니다.",
        );
      }
      const input = JSON.stringify({
        actorProfileId: actor.profileId,
        command: "cleaning.performer_correction",
        previewToken: body.previewToken,
      });
      const hash = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(input),
      );
      Object.assign(args, {
        p_preview_token: body.previewToken,
        p_idempotency_key: key,
        p_request_hash: Array.from(
          new Uint8Array(hash),
          (n) => n.toString(16).padStart(2, "0"),
        ).join(""),
      });
      name = "confirm_cleaning_performer_correction";
    }
  }
  const { data, error } = await rpc(name, args);
  if (error) {
    const message = error.message ?? "";
    const code = Object.hasOwn(domainCodes, message)
      ? domainCodes[message]!
      : message;
    if (Object.hasOwn(rpcErrors, code)) {
      throw fail(
        rpcErrors[code]!,
        code,
        "담당 변경 조건을 다시 확인해 주세요.",
      );
    }
    throw bad();
  }
  if (!isRecord(data)) throw bad();
  if (action === "history") {
    if (
      !Array.isArray(data.items) || data.items.length > Number(args.p_limit) ||
      typeof data.hasMore !== "boolean" ||
      (data.hasMore
        ? !isInt(data.nextBeforeRevision) || Number(data.nextBeforeRevision) < 1
        : data.nextBeforeRevision !== null)
    ) throw bad();
    let upperRevision = Number(
      args.p_before_revision ?? Number.POSITIVE_INFINITY,
    );
    let targetId: string | undefined;
    const items = data.items.map((item: unknown) => {
      const common = view(item, fail);
      if (
        !isRecord(item) || !isId(item.correctionId) ||
        !isInt(item.revision) || item.revision < 1 ||
        !validReason(item.reason) || !isTime(item.recordedAt)
      ) throw bad();
      if (
        item.revision >= upperRevision ||
        (targetId !== undefined && targetId !== common.targetId) ||
        (actor.role === "maid" &&
          ![common.previousMaidProfileId, common.maidProfileId].includes(
            actor.profileId,
          ))
      ) throw bad();
      targetId = common.targetId;
      upperRevision = item.revision;
      if (
        !isInt(item.postedPreviousDelta) || !isInt(item.postedNewDelta) ||
        (item.lastPostedWeekStart !== null && !isWeek(item.lastPostedWeekStart))
      ) throw bad();
      return {
        ...common,
        correctionId: item.correctionId,
        revision: item.revision,
        reason: item.reason,
        recordedAt: item.recordedAt,
        postedPreviousDelta: item.postedPreviousDelta,
        postedNewDelta: item.postedNewDelta,
        lastPostedWeekStart: item.lastPostedWeekStart,
      };
    });
    if (
      data.hasMore &&
      (items.length !== args.p_limit ||
        data.nextBeforeRevision !== upperRevision)
    ) throw bad();
    return {
      items,
      hasMore: data.hasMore,
      nextBeforeRevision: data.nextBeforeRevision,
    };
  }
  const common = view(data, fail);
  if (action === "preview") {
    if (
      common.maidProfileId !== args.p_maid_profile_id ||
      (args.p_assignment_id && common.assignmentId !== args.p_assignment_id) ||
      (args.p_submission_id && common.submissionId !== args.p_submission_id)
    ) throw bad();
    if (
      !isToken(data.previewToken) || !isTime(data.expiresAt) ||
      data.canConfirm !== true
    ) throw bad();
    return {
      ...common,
      previewToken: data.previewToken,
      expiresAt: data.expiresAt,
      canConfirm: true,
    };
  }
  if (
    !isId(data.correctionId) ||
    (data.operationalAssignmentId !== null &&
      !isId(data.operationalAssignmentId))
  ) throw bad();
  return {
    ...common,
    correctionId: data.correctionId,
    operationalAssignmentId: data.operationalAssignmentId,
  };
}
