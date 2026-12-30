import {
  AssignmentListTiming,
  type ProjectionReadTiming,
} from "./api-timing.ts";
import { assignmentRecleanInstructions } from "../../../src/modules/cleaning-templates/reclean-templates.ts";
import {
  assignmentCheckoutInstructions,
  type CheckoutInstruction,
} from "../../../src/modules/assignments/checkout-instructions.ts";
import {
  noShowArgs,
  noShowCapability,
  noShowCommand,
  noShowFailure,
  noShowHashInput,
  noShowReceipt,
} from "../../../src/modules/assignments/no-show-cancellation.ts";
import {
  forceRecallArgs,
  recallFailure,
  recallProjection,
} from "../../../src/modules/assignments/force-recall.ts";
import {
  recleanRecoveryArgs,
  recleanRecoveryCommand,
  recleanRecoveryFailure,
  recleanRecoveryHashInput,
  recleanRecoveryProjection,
} from "../../../src/modules/assignments/reclean-recovery.ts";
import {
  AssignmentHydrationError,
  loadAssignmentHydration,
} from "./assignment-hydration.ts";
import { idempotencyKey, readJsonBody } from "./account-api.ts";
import {
  normalizeInstructionMemo,
  parseInstructionMemoRead,
} from "./assignment-instruction-memo.ts";
import type { EdgeActor, EdgeClients } from "./runtime.ts";
import {
  type AssignmentScheduleRead,
  indexAssignmentSchedules,
  parseAssignmentScheduleReads,
  summarizeAssignmentRollover,
} from "./assignment-schedule-core.ts";
import {
  assignmentCancellationCapability,
  type AssignmentReadMetadata,
  parseAssignmentReadMetadata,
  parseRoomTypeSnapshot,
} from "./assignment-preview-core.ts";
import {
  bearerToken,
  EdgeError,
  requireBusinessAdmin,
  requirePasswordChanged,
  verifiedRequestSessionId,
} from "./runtime.ts";

interface AssignmentRow {
  id: string;
  cleaning_target_id: string;
  maid_profile_id: string;
  service_date: string;
  sequence_number: number;
  revision: number;
  is_current: boolean;
  available_from_snapshot: string | null;
  due_at_snapshot: string | null;
  notified_at: string | null;
  notified_room_id_snapshot: string | null;
  notified_room_number_snapshot: string | null;
  ended_at: string | null;
  created_at: string;
  instruction_memo?: string | null;
}

interface TargetRow {
  noShowCancellation?: unknown;
  id: string;
  room_id: string;
  cleaning_kind: string;
  source?: string;
  original_service_date: string;
  effective_service_date: string;
  carryover_count: number;
  status: string;
  assignment_version: number;
  room_type_snapshot: unknown;
  fee_snapshot: number;
  template_snapshot: unknown;
  rooms?: { room_number: string } | Array<{ room_number: string }> | null;
}

interface TargetScheduleRow {
  cleaning_target_id: string;
  revision: number;
  effective_service_date: string;
  reason_code: string;
}

interface AttemptRow {
  id: string;
  assignment_id: string;
  attempt_number: number;
  status: string;
  started_at?: string | null;
}

interface SubmissionRow {
  cleaning_attempt_id: string;
  version: number;
  status: string;
}

interface MaidRow {
  id: string;
  display_name: string;
}

export interface AssignmentProjection {
  instructionMemo: string | null;
  assignmentId: string;
  cleaningTargetId: string;
  roomId: string | null;
  roomNumber: string | null;
  maidProfileId: string;
  maidDisplayName: string;
  serviceDate: string;
  sequenceNumber: number;
  revision: number;
  isCurrent: boolean;
  targetAssignmentVersion: number;
  availableFrom: string | null;
  dueAt: string | null;
  notifiedAt: string | null;
  endedAt: string | null;
  createdAt: string;
}

export interface AssignmentCardProjection extends AssignmentProjection {
  planningDate?: string;
  scheduleSnapshot: AssignmentScheduleRead["scheduleSnapshot"];
  currentDeparture: AssignmentScheduleRead["currentDeparture"];
  cleaningKind: string;
  roomTypeCode: string | null;
  roomTypeName: string | null;
  sourceKind: string | null;
  roomTypeSnapshot: AssignmentReadMetadata["roomTypeSnapshot"];
  elevatorZone: string | null;
  feeSnapshot: number;
  durationMinutes: number | null;
  recleanInstructions?: string;
  checkoutInstructions?: CheckoutInstruction[];
  originalServiceDate: string;
  effectiveServiceDate: string;
  rolloverCount: number;
  rolloverReason: string | null;
  targetStatus: string | null;
  attemptStatus: string | null;
  submissionStatus: string | null;
  noShowCancellation?: {
    attemptId: string | null;
    executionVersion: number | null;
  };
  canCancel: boolean;
  cancelReasonCode: AssignmentReadMetadata["cancelReasonCode"];
}

// 사용자가 입력한 상세 사유는 감사·알림으로 복제하지 않는다.
export const prestartReasonCodes = [
  "MAID_UNAVAILABLE",
  "SCHEDULE_CHANGED",
  "SEQUENCE_CHANGED",
  "OPERATIONAL_CHANGE",
] as const;
export const cancellationReasonCodes = [
  "PERSONAL_REASON",
  "HEALTH_REASON",
  "MAID_UNAVAILABLE",
  "OPERATIONAL_CHANGE",
] as const;
export const decisionReasonCodes = [
  "APPROVED",
  "REJECTED",
  "OPERATIONAL_CHANGE",
  "MAID_UNAVAILABLE",
] as const;
export const unavailabilityReasonCodes = [
  "MAID_DEPARTED",
  "MAID_INJURED",
  "MAID_UNAVAILABLE",
] as const;
export type PrestartAction =
  | "change"
  | "unassign"
  | "force-recall"
  | "cancel-no-show"
  | "reclean-recovery"
  | "unavailable-cancel"
  | "cancellation-requests"
  | "decision";

export function prestartPath(
  path: string,
): { id: string; action: PrestartAction } | null {
  const match =
    /^\/v1\/assignments\/([^/]+)\/(change|unassign|force-recall|cancel-no-show|reclean-recovery|unavailable-cancel|cancellation-requests)$/
      .exec(path);
  if (match) {
    return {
      id: uuidValue(match[1], "cleaningTargetId"),
      action: match[2] as PrestartAction,
    };
  }
  const decision = /^\/v1\/assignment-change-requests\/([^/]+)\/decision$/.exec(
    path,
  );
  return decision
    ? { id: uuidValue(decision[1], "requestId"), action: "decision" }
    : null;
}

function timestampValue(value: unknown, name: string): string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(
      value,
    ) || !Number.isFinite(Date.parse(value))
  ) {
    validationError(`${name}에 offset이 있는 날짜와 시간이 필요합니다.`);
  }
  return new Date(value).toISOString();
}

function requestProjection(value: unknown) {
  const row = objectValue(value);
  return {
    requestId: uuidValue(row.requestId, "requestId"),
    cleaningTargetId: uuidValue(row.cleaningTargetId, "cleaningTargetId"),
    assignmentId: uuidValue(row.assignmentId, "assignmentId"),
    maidProfileId: uuidValue(row.maidProfileId, "maidProfileId"),
    requestType: row.requestType,
    reasonCode: row.reasonCode,
    reasonDetail: row.reasonDetail ?? null,
    status: row.status,
    sourceAssignmentRevision: row.sourceAssignmentRevision,
    sourceTargetAssignmentVersion: row.sourceTargetAssignmentVersion,
    requestedAt: row.requestedAt,
    decision: row.decision ?? null,
    decisionReasonCode: row.decisionReasonCode ?? null,
    decidedAt: row.decidedAt ?? null,
  };
}

export async function prestartCommand(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
  id: string,
  action: PrestartAction,
  sessionId?: string,
) {
  requirePasswordChanged(actor);
  if (action === "cancellation-requests") {
    if (actor.role !== "maid") {
      throw new EdgeError(
        403,
        "MAID_REQUIRED",
        "메이드만 본인 담당 취소를 요청할 수 있습니다.",
      );
    }
  } else requireBusinessAdmin(actor);
  if (action === "force-recall" && request.method === "GET") {
    if (!sessionId) {
      throw new EdgeError(401, "INVALID_ACCESS_TOKEN", "다시 로그인해 주세요.");
    }
    if (new URL(request.url).search) {
      validationError("조회 조건을 확인해 주세요.");
    }
    const { data, error } = await clients.admin.rpc(
      "get_assignment_force_recall_candidate",
      {
        p_actor_profile_id: actor.profileId,
        p_session_id: sessionId,
        p_cleaning_target_id: id,
      },
    );
    if (error || !data) throw new EdgeError(...recallFailure(error?.message));
    return data;
  }
  const body = await readJsonBody(request);
  if (action === "cancel-no-show") {
    if (!sessionId) {
      throw new EdgeError(...noShowFailure("INVALID_ACCESS_TOKEN"));
    }
    const args = noShowArgs(body, id, actor.profileId, sessionId);
    if (!args || new URL(request.url).search) {
      throw new EdgeError(...noShowFailure("ASSIGNMENT_NO_SHOW_INVALID"));
    }
    const { data, error } = await clients.admin.rpc(noShowCommand, {
      ...args,
      p_idempotency_key: idempotencyKey(request),
      p_request_hash: await requestHash(noShowHashInput(args)),
    });
    if (error) throw new EdgeError(...noShowFailure(error.message));
    const receipt = noShowReceipt(data, args);
    if (!receipt) throw new EdgeError(...noShowFailure());
    return receipt;
  }
  if (action === "reclean-recovery") {
    if (!sessionId) {
      throw new EdgeError(401, "INVALID_ACCESS_TOKEN", "다시 로그인해 주세요.");
    }
    const args = recleanRecoveryArgs(body, id, actor.profileId, sessionId);
    if (!args || new URL(request.url).search) {
      validationError("재청소 처리 방법과 배정 버전을 확인해 주세요.");
    }
    const { data, error } = await clients.admin.rpc(recleanRecoveryCommand, {
      ...args,
      p_idempotency_key: idempotencyKey(request),
      p_request_hash: await requestHash(recleanRecoveryHashInput(args)),
    });
    if (error) throw new EdgeError(...recleanRecoveryFailure(error.message));
    const recovery = recleanRecoveryProjection(data, args);
    if (!recovery) throw new EdgeError(...recleanRecoveryFailure());
    return { recovery };
  }
  if (action === "force-recall") {
    if (!sessionId) {
      throw new EdgeError(401, "INVALID_ACCESS_TOKEN", "다시 로그인해 주세요.");
    }
    const args = forceRecallArgs(body, id, actor.profileId, sessionId);
    if (!args || new URL(request.url).search) {
      validationError("회수 대상과 버전을 확인해 주세요.");
    }
    const command = "force_recall_cleaning_assignment";
    const { data, error } = await clients.admin.rpc(command, {
      ...args,
      p_idempotency_key: idempotencyKey(request),
      p_request_hash: await requestHash({ command, ...args }),
    });
    if (error) throw new EdgeError(...recallFailure(error.message));
    const result = recallProjection(data, args);
    if (!result) throw new EdgeError(...recallFailure());
    return result;
  }
  // A request and a manager's decision need no free-form justification.
  // Normalize before hashing to preserve retries from older clients.
  if (
    body.reasonCode === undefined &&
    (action === "cancellation-requests" || action === "decision" ||
      action === "unassign" || action === "change")
  ) {
    body.reasonCode = action === "decision"
      ? (body.decision === "approved" ? "APPROVED" : "REJECTED")
      : "OPERATIONAL_CHANGE";
  }
  const required = [
    "expectedCurrentAssignmentId",
    "expectedAssignmentVersion",
    "reasonCode",
    ...(action === "change" ? ["maidProfileId", "sequenceNumber"] : []),
    ...(action === "decision" ? ["decision"] : []),
    ...(action === "unavailable-cancel"
      ? ["expectedAttemptId", "expectedExecutionVersion"]
      : []),
  ];
  const optional = action === "change"
    ? ["availableFrom", "dueAt", "serviceDate", "instructionMemo"]
    : action === "cancellation-requests"
    ? ["reasonDetail"]
    : [];
  if (
    Object.keys(body).some((k) =>
      !required.includes(k) && !optional.includes(k)
    ) || required.some((k) => !Object.hasOwn(body, k))
  ) validationError("필수 필드 또는 허용 필드를 확인해 주세요.");
  const reasons: readonly string[] = action === "cancellation-requests"
    ? cancellationReasonCodes
    : action === "decision"
    ? decisionReasonCodes
    : action === "unavailable-cancel"
    ? unavailabilityReasonCodes
    : prestartReasonCodes;
  if (
    typeof body.reasonCode !== "string" || !reasons.includes(body.reasonCode)
  ) validationError("유효한 reasonCode가 필요합니다.");
  const payload: Record<string, unknown> = {
    p_actor_profile_id: actor.profileId,
    p_expected_current_assignment_id: uuidValue(
      body.expectedCurrentAssignmentId,
      "expectedCurrentAssignmentId",
    ),
    p_expected_assignment_version: integerValue(
      body.expectedAssignmentVersion,
      "expectedAssignmentVersion",
      1,
    ),
    p_reason_code: body.reasonCode,
  };
  if (action === "unavailable-cancel") {
    if (!sessionId) validationError("검증된 sessionId가 필요합니다.");
    const attemptId = body.expectedAttemptId === null
      ? null
      : uuidValue(body.expectedAttemptId, "expectedAttemptId");
    const executionVersion = body.expectedExecutionVersion === null
      ? null
      : integerValue(
        body.expectedExecutionVersion,
        "expectedExecutionVersion",
        1,
      );
    if ((attemptId === null) !== (executionVersion === null)) {
      validationError("attempt ID와 execution version은 함께 지정해야 합니다.");
    }
    payload.p_session_id = sessionId;
    payload.p_expected_assignment_id = payload.p_expected_current_assignment_id;
    delete payload.p_expected_current_assignment_id;
    payload.p_expected_attempt_id = attemptId;
    payload.p_expected_execution_version = executionVersion;
  }
  if (action === "decision") {
    if (body.decision !== "approved" && body.decision !== "rejected") {
      validationError("decision은 approved 또는 rejected여야 합니다.");
    }
    payload.p_request_id = uuidValue(id, "requestId");
    payload.p_decision = body.decision;
  } else payload.p_cleaning_target_id = uuidValue(id, "cleaningTargetId");
  if (action === "change") {
    if (body.serviceDate !== undefined) {
      payload.p_service_date = dateValue(body.serviceDate, "serviceDate");
    }
    payload.p_maid_profile_id = uuidValue(body.maidProfileId, "maidProfileId");
    payload.p_sequence_number = integerValue(
      body.sequenceNumber,
      "sequenceNumber",
      1,
    );
    payload.p_available_from = body.availableFrom === undefined
      ? null
      : timestampValue(body.availableFrom, "availableFrom");
    payload.p_due_at = body.dueAt === undefined
      ? null
      : timestampValue(body.dueAt, "dueAt");
    if (Object.hasOwn(body, "instructionMemo")) {
      payload.p_instruction_memo = instructionMemoInput(body.instructionMemo);
    }
  }
  if (action === "cancellation-requests") {
    if (
      body.reasonDetail !== undefined &&
      (typeof body.reasonDetail !== "string" ||
        body.reasonDetail.trim().length < 1 || body.reasonDetail.length > 200 ||
        /[0-9@:/]/.test(body.reasonDetail))
    ) {
      validationError(
        "상세 사유는 200자 이하이며 숫자·연락처·PIN·URL·인증정보를 포함할 수 없습니다.",
      );
    }
    payload.p_reason_detail = body.reasonDetail ?? null;
  }
  const baseRpc = {
    change: body.serviceDate === undefined
      ? "change_cleaning_assignment_prestart"
      : "change_cleaning_assignment_for_plan",
    unassign: "unassign_cleaning_assignment_prestart",
    "unavailable-cancel": "cancel_unavailable_cleaning_assignment",
    "cancellation-requests": "request_assignment_cancellation",
    decision: "decide_assignment_cancellation_request",
  }[action];
  const rpc = action === "change" && Object.hasOwn(body, "instructionMemo")
    ? `${baseRpc}_with_instruction`
    : baseRpc;
  const hash = await requestHash({ command: rpc, ...payload });
  const { data, error } = await clients.admin.rpc(rpc, {
    ...payload,
    p_idempotency_key: idempotencyKey(request),
    p_request_hash: hash,
  });
  if (error || !data) throw prestartDatabaseError(error);
  if (action === "unavailable-cancel") {
    const row = objectValue(data);
    return {
      cancellationId: uuidValue(row.cancellationId, "cancellationId"),
      cleaningTargetId: uuidValue(row.cleaningTargetId, "cleaningTargetId"),
      assignmentId: uuidValue(row.assignmentId, "assignmentId"),
      attemptId: row.attemptId === null
        ? null
        : uuidValue(row.attemptId, "attemptId"),
      maidProfileId: uuidValue(row.maidProfileId, "maidProfileId"),
      reasonCode: row.reasonCode,
      replacementTargetId: row.replacementTargetId === null
        ? null
        : uuidValue(row.replacementTargetId, "replacementTargetId"),
      status: row.status,
      targetAssignmentVersion: integerValue(
        row.targetAssignmentVersion,
        "targetAssignmentVersion",
        1,
      ),
      effectiveAt: row.effectiveAt,
      recordedAt: row.recordedAt,
    };
  }
  return action === "change" || action === "unassign"
    ? toAssignmentProjection(data)
    : requestProjection(data);
}

export function prestartDatabaseError(error: { message?: string } | null) {
  const code = error?.message;
  const allowed = [
    "ASSIGNMENT_NOT_FOUND",
    "ASSIGNMENT_VERSION_CONFLICT",
    "ASSIGNMENT_PRESTART_REQUIRED",
    "ASSIGNMENT_ALREADY_STARTED",
    "ASSIGNMENT_MAID_UNAVAILABLE",
    "ASSIGNMENT_SEQUENCE_CONFLICT",
    "RECLEAN_MAID_IMMUTABLE",
    "ASSIGNMENT_CHANGE_REQUEST_EXISTS",
    "ASSIGNMENT_CHANGE_REQUEST_NOT_FOUND",
    "ASSIGNMENT_CHANGE_REQUEST_STALE",
    "ASSIGNMENT_CHANGE_REQUEST_ALREADY_DECIDED",
    "ASSIGNMENT_CHANGE_REQUEST_ACCESS_REQUIRED",
    "ASSIGNMENT_ACCESS_REQUIRED",
    "ASSIGNMENT_UNAVAILABILITY_INPUT_INVALID",
    "ASSIGNMENT_UNAVAILABILITY_INVALID_TRANSITION",
    "IDEMPOTENCY_KEY_REUSED",
    "ASSIGNMENT_SCHEDULE_INVALID",
    "INSPECTION_RECLEAN_RECOVERY_REQUIRED",
    "ASSIGNMENT_QUERY_INVALID",
    "ASSIGNMENT_INPUT_INVALID",
    "ASSIGNMENT_INSTRUCTION_INVALID",
    "ASSIGNMENT_REASON_INVALID",
    "CHECKOUT_INCIDENT_OPEN",
    "ADMIN_REQUIRED",
    "MAID_REQUIRED",
  ];
  if (code && allowed.includes(code)) {
    return new EdgeError(
      code === "ADMIN_REQUIRED" || code === "MAID_REQUIRED" ||
        code.endsWith("ACCESS_REQUIRED")
        ? 403
        : code.endsWith("NOT_FOUND")
        ? 404
        : code.endsWith("INVALID")
        ? 400
        : 409,
      code,
      "청소 배정의 권한·현재 상태·입력값을 다시 확인해 주세요.",
    );
  }
  return new EdgeError(
    500,
    "ASSIGNMENT_COMMAND_FAILED",
    "청소 배정 요청을 처리하지 못했습니다.",
  );
}

export async function listAssignmentChangeRequests(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
) {
  requireAssignmentReader(actor);
  const search = queryValues(request, [
    "maidProfileId",
    "status",
    "from",
    "to",
    "cursor",
    "limit",
  ]);
  const maidId = search.has("maidProfileId")
    ? uuidValue(search.get("maidProfileId"), "maidProfileId")
    : null;
  if (actor.role === "maid" && maidId && maidId !== actor.profileId) {
    throw new EdgeError(
      403,
      "ASSIGNMENT_CHANGE_REQUEST_ACCESS_REQUIRED",
      "본인 요청만 조회할 수 있습니다.",
    );
  }
  const status = search.get("status");
  if (
    status &&
    !["pending", "approved", "rejected", "superseded"].includes(status)
  ) validationError("유효하지 않은 요청 상태입니다.");
  const limit = search.has("limit")
    ? integerValue(Number(search.get("limit")), "limit", 1)
    : 50;
  if (limit > 100) validationError("한 번에 100건까지만 조회할 수 있습니다.");
  const to = search.has("to")
    ? timestampValue(search.get("to"), "to")
    : new Date().toISOString();
  const from = search.has("from")
    ? timestampValue(search.get("from"), "from")
    : new Date(Date.parse(to) - 7 * 86400000).toISOString();
  if (
    Date.parse(to) < Date.parse(from) ||
    Date.parse(to) - Date.parse(from) > 31 * 86400000
  ) validationError("조회 기간은 최대 31일입니다.");
  let beforeAt: string | null = null;
  let beforeId: string | null = null;
  if (search.has("cursor")) {
    try {
      const raw = search.get("cursor") ?? "";
      if (raw.length > 256) throw new Error();
      const value = JSON.parse(atob(raw));
      timestampValue(value.at, "cursor");
      // PostgreSQL의 microsecond 정밀도를 보존한다. Date 변환은 같은 millisecond의 행을 건너뛸 수 있다.
      beforeAt = value.at;
      beforeId = uuidValue(value.id, "cursor");
    } catch {
      validationError("유효하지 않은 cursor입니다.");
    }
  }
  const { data, error } = await clients.admin.rpc(
    "list_assignment_change_requests",
    {
      p_actor_profile_id: actor.profileId,
      p_maid_profile_id: actor.role === "maid" ? actor.profileId : maidId,
      p_status: status,
      p_from: from,
      p_to: to,
      p_before_at: beforeAt,
      p_before_id: beforeId,
      p_limit: limit,
    },
  );
  if (error || !Array.isArray(data)) throw prestartDatabaseError(error);
  const requests = data.map(requestProjection);
  const last = requests.at(-1);
  return {
    requests,
    nextCursor: requests.length === limit && last
      ? btoa(JSON.stringify({ at: last.requestedAt, id: last.requestId }))
      : null,
  };
}

export interface AssignmentCommitCandidate extends AssignmentReadMetadata {
  instructionMemo: string | null;
  assignmentId: string;
  cleaningTargetId: string;
  roomId: string;
  roomNumber: string;
  maidProfileId: string;
  maidDisplayName: string;
  serviceDate: string;
  sequenceNumber: number;
  revision: number;
  targetAssignmentVersion: number;
  expectedAvailabilityVersion: number;
  availableFrom: string | null;
  dueAt: string | null;
}

export interface AssignmentCommitBlockedCandidate
  extends AssignmentReadMetadata {
  instructionMemo: string | null;
  assignmentId: string;
  cleaningTargetId: string;
  roomId: string;
  roomNumber: string;
  maidProfileId: string;
  maidDisplayName: string;
  serviceDate: string;
  sequenceNumber: number;
  revision: number;
  targetAssignmentVersion: number;
  currentAvailabilityVersion: number | null;
  reasonCodes: string[];
  availableFrom: string | null;
  dueAt: string | null;
}

export interface AssignmentCommitUnassignedTarget
  extends AssignmentReadMetadata {
  cleaningTargetId: string;
  roomId: string;
  roomNumber: string;
  serviceDate: string;
  status: "unassigned";
  targetAssignmentVersion: number;
  availableFrom: string | null;
  dueAt: string | null;
}

export interface AssignmentCommitImpact {
  serviceDate: string;
  impactFingerprint: string;
  committableDrafts: AssignmentCommitCandidate[];
  blockedDrafts: AssignmentCommitBlockedCandidate[];
  remainingUnassignedTargets: AssignmentCommitUnassignedTarget[];
}

export interface AssignmentCommitResult {
  serviceDate: string;
  impactFingerprint: string;
  notifiedAssignments: Array<
    AssignmentCommitCandidate & {
      notifiedAt: string;
    }
  >;
  remainingDrafts: AssignmentCommitCandidate[];
  blockedDrafts: AssignmentCommitBlockedCandidate[];
  unassignedTargets: AssignmentCommitUnassignedTarget[];
}

const assignmentColumns = [
  "id",
  "cleaning_target_id",
  "maid_profile_id",
  "service_date",
  "sequence_number",
  "revision",
  "is_current",
  "available_from_snapshot",
  "due_at_snapshot",
  "notified_at",
  "notified_room_id_snapshot",
  "notified_room_number_snapshot",
  "ended_at",
  "created_at",
  "instruction_memo",
].join(",");

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const sha256Pattern = /^[0-9a-f]{64}$/;

function validationError(message: string): never {
  throw new EdgeError(400, "VALIDATION_ERROR", message);
}

function instructionMemoInput(value: unknown): string | null {
  try {
    return normalizeInstructionMemo(value);
  } catch {
    validationError(
      "작업 요청사항은 500자 이하이며 연락처·URL·출입 비밀번호를 포함할 수 없습니다.",
    );
  }
}

function instructionMemoRead(value: unknown): string | null {
  try {
    return parseInstructionMemoRead(value);
  } catch {
    throw assignmentDatabaseError(null);
  }
}

function uuidValue(value: unknown, name: string): string {
  if (typeof value !== "string" || !uuidPattern.test(value)) {
    validationError(`${name}에 UUID가 필요합니다.`);
  }
  return value;
}

function dateValue(value: unknown, name: string): string {
  if (typeof value !== "string" || !datePattern.test(value)) {
    validationError(`${name}은 YYYY-MM-DD 형식이어야 합니다.`);
  }
  const [yearText, monthText, dayText] = value.split("-");
  const parsed = new Date(
    Date.UTC(Number(yearText), Number(monthText) - 1, Number(dayText)),
  );
  if (
    parsed.getUTCFullYear() !== Number(yearText) ||
    parsed.getUTCMonth() !== Number(monthText) - 1 ||
    parsed.getUTCDate() !== Number(dayText)
  ) {
    validationError(`${name}에 유효한 날짜가 필요합니다.`);
  }
  return value;
}

function integerValue(value: unknown, name: string, minimum: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < minimum) {
    validationError(`${name}은 ${minimum} 이상의 정수여야 합니다.`);
  }
  return value as number;
}

function booleanValue(value: string | null, name: string): boolean {
  if (value === null || value === "false") return false;
  if (value === "true") return true;
  validationError(`${name}은 true 또는 false여야 합니다.`);
}

function assertOnlyFields(
  body: Record<string, unknown>,
  allowed: readonly string[],
  optional: readonly string[] = [],
): void {
  const unexpected = Object.keys(body).find((key) =>
    !allowed.includes(key) && !optional.includes(key)
  );
  if (unexpected) {
    validationError(`허용되지 않은 요청 필드입니다: ${unexpected}`);
  }
  const missing = allowed.find((key) => !Object.hasOwn(body, key));
  if (missing) {
    validationError(`필수 요청 필드가 없습니다: ${missing}`);
  }
}

function queryValues(request: Request, allowed: readonly string[]) {
  const search = new URL(request.url).searchParams;
  for (const key of search.keys()) {
    if (!allowed.includes(key)) {
      validationError(`허용되지 않은 query 항목입니다: ${key}`);
    }
    if (search.getAll(key).length > 1) {
      validationError(`query 항목은 한 번만 전달해야 합니다: ${key}`);
    }
  }
  return search;
}

function requireAssignmentReader(actor: EdgeActor): void {
  requirePasswordChanged(actor);
  if (actor.role !== "admin" && actor.role !== "maid") {
    throw new EdgeError(
      403,
      "ASSIGNMENT_ACCESS_REQUIRED",
      "관리자 또는 배정된 메이드만 청소 배정을 조회할 수 있습니다.",
    );
  }
}

function requireAssignmentAdmin(actor: EdgeActor): void {
  requirePasswordChanged(actor);
  requireBusinessAdmin(actor);
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [key, canonicalize(nested)]),
    );
  }
  return value;
}

async function requestHash(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(canonicalize(value)));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function assignmentTargetIdFromPath(path: string): string | null {
  const match = path.match(/^\/v1\/assignments\/([^/]+)\/history$/);
  if (!match?.[1]) return null;
  return uuidValue(match[1], "cleaningTargetId");
}

export function assignmentDatabaseError(
  error: { message?: string } | null,
): EdgeError {
  const message = error?.message ?? "";
  const mappings: Array<[string, number, string, string]> = [
    [
      "INSPECTION_RECLEAN_RECOVERY_REQUIRED",
      409,
      "INSPECTION_RECLEAN_RECOVERY_REQUIRED",
      "배정하기 전에 미배정 재청소의 처리 방법을 확인해 주세요.",
    ],
    [
      "CLEANING_TEMPLATE_NOT_CONFIGURED",
      409,
      "CLEANING_TEMPLATE_NOT_CONFIGURED",
      "객실 유형의 청소 기준을 먼저 게시해 주세요.",
    ],
    [
      "ASSIGNMENT_INSTRUCTION_INVALID",
      400,
      "ASSIGNMENT_INSTRUCTION_INVALID",
      "작업 요청사항은 500자 이하이며 연락처·URL·출입 비밀번호를 포함할 수 없습니다.",
    ],
    [
      "CHECKOUT_INCIDENT_OPEN",
      409,
      "CHECKOUT_INCIDENT_OPEN",
      "퇴실 미진행 사건을 관리자가 처리한 뒤 배정을 변경해 주세요.",
    ],
    [
      "ADMIN_REQUIRED",
      403,
      "ADMIN_REQUIRED",
      "관리자만 배정을 저장할 수 있습니다.",
    ],
    [
      "CLEANING_TARGET_NOT_FOUND",
      404,
      "CLEANING_TARGET_NOT_FOUND",
      "청소 대상을 찾을 수 없습니다.",
    ],
    [
      "ASSIGNMENT_VERSION_CONFLICT",
      409,
      "ASSIGNMENT_VERSION_CONFLICT",
      "배정 version이 변경되었습니다. 최신 상태를 다시 확인해 주세요.",
    ],
    [
      "ASSIGNMENT_IMPACT_CHANGED",
      409,
      "ASSIGNMENT_IMPACT_CHANGED",
      "배정 영향도가 변경되었습니다. preflight를 다시 실행해 주세요.",
    ],
    [
      "ASSIGNMENT_DRAFT_STALE_SCHEDULE",
      409,
      "ASSIGNMENT_DRAFT_STALE_SCHEDULE",
      "배정 이후 청소 일정이 변경되었습니다. draft를 다시 저장해 주세요.",
    ],
    [
      "ASSIGNMENT_AVAILABILITY_REQUIRED",
      409,
      "ASSIGNMENT_AVAILABILITY_REQUIRED",
      "메이드가 해당 주의 가능일을 아직 제출하지 않았습니다.",
    ],
    [
      "ASSIGNMENT_AVAILABILITY_STALE",
      409,
      "ASSIGNMENT_AVAILABILITY_STALE",
      "메이드 가능일이 변경되었습니다. preflight를 다시 실행해 주세요.",
    ],
    [
      "ASSIGNMENT_MAID_UNAVAILABLE",
      409,
      "ASSIGNMENT_MAID_UNAVAILABLE",
      "현재 활성 상태이며 가능한 메이드에게만 알릴 수 있습니다.",
    ],
    [
      "ASSIGNMENT_WINDOW_EXPIRED",
      409,
      "ASSIGNMENT_WINDOW_EXPIRED",
      "청소 완료 기한이 지나 알림을 확정할 수 없습니다.",
    ],
    [
      "ASSIGNMENT_COMMIT_NOT_ALLOWED",
      409,
      "ASSIGNMENT_COMMIT_NOT_ALLOWED",
      "현재 배정 상태 또는 날짜에는 알림을 확정할 수 없습니다.",
    ],
    [
      "ASSIGNMENT_TARGET_STATE_INVALID",
      409,
      "ASSIGNMENT_TARGET_STATE_INVALID",
      "현재 청소 대상 상태에서는 draft 배정을 저장할 수 없습니다.",
    ],
    [
      "ACTIVE_MAID_REQUIRED",
      409,
      "ACTIVE_MAID_REQUIRED",
      "활성 메이드 계정이 필요합니다.",
    ],
    [
      "cleaning_assignments_current_maid_date_sequence",
      409,
      "ASSIGNMENT_SEQUENCE_CONFLICT",
      "해당 메이드의 같은 날짜 순서가 이미 사용 중입니다.",
    ],
    [
      "IDEMPOTENCY_KEY_REUSED",
      409,
      "IDEMPOTENCY_KEY_REUSED",
      "이미 다른 요청에 사용한 Idempotency-Key입니다.",
    ],
  ];
  for (const [needle, status, code, userMessage] of mappings) {
    if (message.includes(needle)) {
      return new EdgeError(status, code, userMessage);
    }
  }
  return new EdgeError(
    500,
    "ASSIGNMENT_COMMAND_FAILED",
    "청소 배정 정보를 처리하지 못했습니다.",
  );
}

function objectValue(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw assignmentDatabaseError(null);
  }
  return value as Record<string, unknown>;
}

function nullablePositiveInteger(value: unknown, name: string): number | null {
  return value === null ? null : integerValue(value, name, 1);
}

function stringArray(value: unknown): string[] {
  if (
    !Array.isArray(value) || value.length === 0 ||
    value.some((item) => typeof item !== "string")
  ) {
    throw assignmentDatabaseError(null);
  }
  return value as string[];
}

function commitReadMetadata(
  row: Record<string, unknown>,
): AssignmentReadMetadata {
  try {
    return parseAssignmentReadMetadata(row);
  } catch {
    throw assignmentDatabaseError(null);
  }
}

function toCommitCandidate(value: unknown): AssignmentCommitCandidate {
  const row = objectValue(value);
  return {
    ...commitReadMetadata(row),
    instructionMemo: instructionMemoRead(row.instructionMemo),
    assignmentId: uuidValue(row.assignmentId, "assignmentId"),
    cleaningTargetId: uuidValue(row.cleaningTargetId, "cleaningTargetId"),
    roomId: uuidValue(row.roomId, "roomId"),
    roomNumber: String(row.roomNumber),
    maidProfileId: uuidValue(row.maidProfileId, "maidProfileId"),
    maidDisplayName: String(row.maidDisplayName),
    serviceDate: dateValue(row.serviceDate, "serviceDate"),
    sequenceNumber: integerValue(row.sequenceNumber, "sequenceNumber", 1),
    revision: integerValue(row.revision, "revision", 1),
    targetAssignmentVersion: integerValue(
      row.targetAssignmentVersion,
      "targetAssignmentVersion",
      1,
    ),
    expectedAvailabilityVersion: integerValue(
      row.expectedAvailabilityVersion,
      "expectedAvailabilityVersion",
      1,
    ),
    availableFrom: typeof row.availableFrom === "string"
      ? row.availableFrom
      : null,
    dueAt: typeof row.dueAt === "string" ? row.dueAt : null,
  };
}

function toBlockedCandidate(
  value: unknown,
): AssignmentCommitBlockedCandidate {
  const row = objectValue(value);
  return {
    ...commitReadMetadata(row),
    instructionMemo: instructionMemoRead(row.instructionMemo),
    assignmentId: uuidValue(row.assignmentId, "assignmentId"),
    cleaningTargetId: uuidValue(row.cleaningTargetId, "cleaningTargetId"),
    roomId: uuidValue(row.roomId, "roomId"),
    roomNumber: String(row.roomNumber),
    maidProfileId: uuidValue(row.maidProfileId, "maidProfileId"),
    maidDisplayName: String(row.maidDisplayName),
    serviceDate: dateValue(row.serviceDate, "serviceDate"),
    sequenceNumber: integerValue(row.sequenceNumber, "sequenceNumber", 1),
    revision: integerValue(row.revision, "revision", 1),
    targetAssignmentVersion: integerValue(
      row.targetAssignmentVersion,
      "targetAssignmentVersion",
      1,
    ),
    currentAvailabilityVersion: nullablePositiveInteger(
      row.currentAvailabilityVersion,
      "currentAvailabilityVersion",
    ),
    reasonCodes: stringArray(row.reasonCodes),
    availableFrom: typeof row.availableFrom === "string"
      ? row.availableFrom
      : null,
    dueAt: typeof row.dueAt === "string" ? row.dueAt : null,
  };
}

function toUnassignedTarget(
  value: unknown,
): AssignmentCommitUnassignedTarget {
  const row = objectValue(value);
  if (row.status !== "unassigned") throw assignmentDatabaseError(null);
  return {
    ...commitReadMetadata(row),
    cleaningTargetId: uuidValue(row.cleaningTargetId, "cleaningTargetId"),
    roomId: uuidValue(row.roomId, "roomId"),
    roomNumber: String(row.roomNumber),
    serviceDate: dateValue(row.serviceDate, "serviceDate"),
    status: "unassigned",
    targetAssignmentVersion: integerValue(
      row.targetAssignmentVersion,
      "targetAssignmentVersion",
      1,
    ),
    availableFrom: typeof row.availableFrom === "string"
      ? row.availableFrom
      : null,
    dueAt: typeof row.dueAt === "string" ? row.dueAt : null,
  };
}

function arrayValue(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw assignmentDatabaseError(null);
  return value;
}

function impactFingerprint(value: unknown): string {
  if (typeof value !== "string" || !sha256Pattern.test(value)) {
    throw assignmentDatabaseError(null);
  }
  return value;
}

function toAssignmentCommitImpact(value: unknown): AssignmentCommitImpact {
  const row = objectValue(value);
  return {
    serviceDate: dateValue(row.serviceDate, "serviceDate"),
    impactFingerprint: impactFingerprint(row.impactFingerprint),
    committableDrafts: arrayValue(row.committableDrafts).map(
      toCommitCandidate,
    ),
    blockedDrafts: arrayValue(row.blockedDrafts).map(toBlockedCandidate),
    remainingUnassignedTargets: arrayValue(row.remainingUnassignedTargets).map(
      toUnassignedTarget,
    ),
  };
}

function toAssignmentCommitResult(value: unknown): AssignmentCommitResult {
  const row = objectValue(value);
  const notifiedAssignments = arrayValue(row.notifiedAssignments).map(
    (value) => {
      const assignment = objectValue(value);
      const projected = toCommitCandidate(assignment);
      if (typeof assignment.notifiedAt !== "string") {
        throw assignmentDatabaseError(null);
      }
      return { ...projected, notifiedAt: assignment.notifiedAt };
    },
  );
  return {
    serviceDate: dateValue(row.serviceDate, "serviceDate"),
    impactFingerprint: impactFingerprint(row.impactFingerprint),
    notifiedAssignments,
    remainingDrafts: arrayValue(row.remainingDrafts).map(toCommitCandidate),
    blockedDrafts: arrayValue(row.blockedDrafts).map(toBlockedCandidate),
    unassignedTargets: arrayValue(row.unassignedTargets).map(
      toUnassignedTarget,
    ),
  };
}

function accessTokenClient(request: Request, clients: EdgeClients) {
  return clients.forAccessToken(bearerToken(request));
}

function roomNumber(target: TargetRow): string {
  const rooms = target.rooms;
  const room = Array.isArray(rooms) ? rooms[0] : rooms;
  if (!room?.room_number) {
    throw new EdgeError(
      500,
      "ASSIGNMENT_COMMAND_FAILED",
      "청소 배정 정보를 처리하지 못했습니다.",
    );
  }
  return room.room_number;
}

function snapshotObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw assignmentDatabaseError(null);
  }
  return value as Record<string, unknown>;
}

function assignmentCardSnapshot(target: TargetRow) {
  let roomType: ReturnType<typeof parseRoomTypeSnapshot>;
  try {
    roomType = parseRoomTypeSnapshot(snapshotObject(target.room_type_snapshot));
  } catch {
    throw assignmentDatabaseError(null);
  }
  const template = snapshotObject(target.template_snapshot);
  const duration = template.durationMinutes;
  let instructions:
    & ReturnType<typeof assignmentCheckoutInstructions>
    & ReturnType<typeof assignmentRecleanInstructions>;
  try {
    instructions = {
      ...assignmentCheckoutInstructions(target.cleaning_kind, template),
      ...assignmentRecleanInstructions(target.cleaning_kind, template),
    };
  } catch {
    throw assignmentDatabaseError(null);
  }
  if (
    !Number.isSafeInteger(target.fee_snapshot) || target.fee_snapshot < 0 ||
    (duration !== null && duration !== undefined &&
      (!Number.isSafeInteger(duration) || (duration as number) <= 0))
  ) {
    throw assignmentDatabaseError(null);
  }
  return {
    ...instructions,
    cleaningKind: target.cleaning_kind,
    sourceKind: target.source ?? null,
    roomTypeCode: roomType?.code ?? null,
    roomTypeName: roomType?.name ?? null,
    elevatorZone: roomType?.elevatorZone ?? null,
    roomTypeSnapshot: roomType,
    feeSnapshot: target.fee_snapshot,
    durationMinutes: duration === null || duration === undefined
      ? null
      : duration as number,
    originalServiceDate: dateValue(
      target.original_service_date,
      "originalServiceDate",
    ),
  };
}

const assignmentReadLimit = 1000;
const assignmentHydrationBatchSize = 100;

function completeAssignmentRows(result: {
  data: unknown;
  error: { message?: string } | null;
  count: number | null;
}): unknown[] {
  if (result.error) throw assignmentDatabaseError(result.error);
  if (
    !Array.isArray(result.data) || !Number.isSafeInteger(result.count) ||
    result.count === null || result.count < 0 ||
    result.count > assignmentReadLimit ||
    result.data.length !== result.count
  ) {
    throw assignmentDatabaseError(null);
  }
  return result.data;
}

function assignmentRolloverSnapshot(
  target: TargetRow,
  row: AssignmentRow,
  schedules: TargetScheduleRow[],
) {
  if (
    !Number.isSafeInteger(target.carryover_count) ||
    target.carryover_count < 0
  ) {
    throw assignmentDatabaseError(null);
  }
  return summarizeAssignmentRollover(
    schedules,
    row.cleaning_target_id,
    row.revision,
    target.carryover_count,
  );
}

async function hydrateAssignments(
  clients: EdgeClients,
  rows: AssignmentRow[],
  actor: EdgeActor,
  request: Request,
  includeCurrent: boolean,
  timing?: AssignmentListTiming,
): Promise<AssignmentCardProjection[]> {
  if (rows.length === 0) return [];
  const sessionId = verifiedRequestSessionId(request);
  let data: Awaited<ReturnType<typeof loadAssignmentHydration>>;
  try {
    data = await loadAssignmentHydration(rows, async (ids) => {
      const query = clients.admin.rpc(
        "get_assignment_card_hydration",
        {
          p_actor_profile_id: actor.profileId,
          p_session_id: sessionId,
          p_assignment_ids: ids,
          p_expected_actor_role: actor.role,
        },
      );
      const response = await (timing?.read("cards", query) ?? query);
      if (response.error) {
        const code = response.error.message;
        if (code === "ASSIGNMENT_ACCESS_REQUIRED") {
          throw new EdgeError(403, code, "청소 배정 조회 권한이 필요합니다.");
        }
        if (code === "SESSION_REVOKED") {
          throw new EdgeError(401, code, "다시 로그인해 주세요.");
        }
        if (code === "PASSWORD_CHANGE_REQUIRED") {
          throw new EdgeError(403, code, "비밀번호 변경이 필요합니다.");
        }
        throw assignmentDatabaseError(null);
      }
      return response.data;
    });
  } catch (error) {
    if (error instanceof AssignmentHydrationError) {
      throw assignmentDatabaseError(null);
    }
    throw error;
  }
  const targets = new Map(
    (data.targets as unknown as TargetRow[]).map((row) => [row.id, row]),
  );
  const maids = new Map(
    (data.profiles as unknown as MaidRow[]).map((row) => [row.id, row]),
  );
  const attempts = new Map<string, AttemptRow>();
  const capabilityAttempts = new Map<string, AttemptRow[]>();
  for (const attempt of data.attempts as unknown as AttemptRow[]) {
    if (!attempts.has(attempt.assignment_id)) {
      attempts.set(attempt.assignment_id, attempt);
    }
    const all = capabilityAttempts.get(attempt.assignment_id) ?? [];
    all.push(attempt);
    capabilityAttempts.set(attempt.assignment_id, all);
  }
  const submissionRows = data.submissions;
  const scheduleRows = data.schedules;
  const submissions = new Map<string, SubmissionRow>();
  for (const submission of submissionRows as unknown as SubmissionRow[]) {
    if (!submissions.has(submission.cleaning_attempt_id)) {
      submissions.set(submission.cleaning_attempt_id, submission);
    }
  }
  const schedules = indexAssignmentSchedules(
    scheduleRows as unknown as TargetScheduleRow[],
  );
  // Revalidate actor/session/exact assignment ownership after bounded
  // hydration. Historical cards never request live reservation facts.
  const scheduleReads = new Map<string, AssignmentScheduleRead>();
  for (
    let offset = 0;
    offset < rows.length;
    offset += assignmentHydrationBatchSize
  ) {
    const ids = rows.slice(offset, offset + assignmentHydrationBatchSize).map((
      row,
    ) => row.id);
    const query = clients.admin.rpc(
      "get_assignment_schedule_read_for_plan",
      {
        p_actor_profile_id: actor.profileId,
        p_session_id: sessionId,
        p_assignment_ids: ids,
        p_include_current: includeCurrent,
        p_expected_actor_role: actor.role,
      },
    );
    const response = await (timing?.read("schedules", query) ?? query);
    if (response.error) {
      const code = response.error.message;
      if (code === "ASSIGNMENT_ACCESS_REQUIRED") {
        throw new EdgeError(403, code, "청소 배정 조회 권한이 필요합니다.");
      }
      if (code === "SESSION_REVOKED") {
        throw new EdgeError(401, code, "다시 로그인해 주세요.");
      }
      if (code === "PASSWORD_CHANGE_REQUIRED") {
        throw new EdgeError(403, code, "비밀번호 변경이 필요합니다.");
      }
      throw assignmentDatabaseError(null);
    }
    try {
      for (
        const [id, read] of parseAssignmentScheduleReads(
          response.data,
          ids,
          includeCurrent,
        )
      ) scheduleReads.set(id, read);
    } catch {
      throw assignmentDatabaseError(null);
    }
  }

  return rows.map((row) => {
    const target = targets.get(row.cleaning_target_id);
    const maid = maids.get(row.maid_profile_id);
    if (!target || !maid) {
      throw new EdgeError(
        500,
        "ASSIGNMENT_COMMAND_FAILED",
        "청소 배정 정보를 처리하지 못했습니다.",
      );
    }
    const attempt = attempts.get(row.id);
    const submission = attempt ? submissions.get(attempt.id) : undefined;
    const card = assignmentCardSnapshot(target);
    const rollover = assignmentRolloverSnapshot(
      target,
      row,
      schedules.get(row.cleaning_target_id) ?? [],
    );
    const targetMatchesRevision = row.is_current &&
      target.assignment_version === row.revision &&
      target.effective_service_date === row.service_date;
    const scheduleRead = scheduleReads.get(row.id);
    if (!scheduleRead) throw assignmentDatabaseError(null);
    return {
      instructionMemo: instructionMemoRead(row.instruction_memo),
      assignmentId: row.id,
      cleaningTargetId: row.cleaning_target_id,
      roomId: actor.role === "maid"
        ? row.notified_room_id_snapshot ?? null
        : target.room_id,
      roomNumber: actor.role === "maid"
        ? row.notified_room_number_snapshot ?? null
        : roomNumber(target),
      maidProfileId: row.maid_profile_id,
      maidDisplayName: actor.role === "maid"
        ? actor.displayName
        : maid.display_name,
      serviceDate: row.service_date,
      sequenceNumber: row.sequence_number,
      revision: row.revision,
      isCurrent: row.is_current,
      targetAssignmentVersion: actor.role === "maid"
        ? row.revision
        : target.assignment_version,
      ...card,
      effectiveServiceDate: row.service_date,
      ...rollover,
      ...noShowCapability(
        actor.role,
        includeCurrent && !submission,
        row,
        target,
        attempt,
      ),
      ...assignmentCancellationCapability(
        actor.role,
        row.is_current,
        target.source,
        target.status,
        capabilityAttempts.get(row.id) ?? [],
      ),
      targetStatus: actor.role === "admin" || targetMatchesRevision
        ? target.status
        : null,
      attemptStatus: attempt?.status ?? null,
      submissionStatus: submission?.status ?? null,
      availableFrom: row.available_from_snapshot,
      dueAt: row.due_at_snapshot,
      ...scheduleRead,
      notifiedAt: row.notified_at,
      endedAt: row.ended_at,
      createdAt: row.created_at,
    };
  });
}

export async function listAssignments(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
  clock: () => Date = () => new Date(),
  timing = new AssignmentListTiming(),
) {
  requireAssignmentReader(actor);
  const search = queryValues(request, [
    "serviceDate",
    "maidProfileId",
    "includeHistory",
  ]);
  const serviceDate = dateValue(search.get("serviceDate"), "serviceDate");
  const maidProfileId = search.get("maidProfileId") === null
    ? undefined
    : uuidValue(search.get("maidProfileId"), "maidProfileId");
  const includeHistory = booleanValue(
    search.get("includeHistory"),
    "includeHistory",
  );
  if (
    actor.role === "maid" && maidProfileId && maidProfileId !== actor.profileId
  ) {
    throw new EdgeError(
      403,
      "ASSIGNMENT_ACCESS_REQUIRED",
      "다른 메이드의 청소 배정은 조회할 수 없습니다.",
    );
  }

  const today = new Date(clock().getTime() + 9 * 60 * 60 * 1000).toISOString()
    .slice(0, 10);
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86400000)
    .toISOString().slice(0, 10);
  const tomorrowPlanning = actor.role === "admin" && serviceDate === tomorrow;
  const includeOverdue = !includeHistory &&
    (serviceDate === today || serviceDate === tomorrow);
  timing.mode = includeHistory
    ? "history"
    : serviceDate === today
    ? "today"
    : serviceDate === tomorrow
    ? "tomorrow"
    : "exact";
  if (!includeOverdue || actor.role === "maid") {
    const { data, error } = await timing.read(
      "planned",
      clients.admin.rpc(
        "list_assignment_rows_for_planning_date",
        {
          p_actor_profile_id: actor.profileId,
          p_session_id: verifiedRequestSessionId(request),
          p_expected_actor_role: actor.role,
          p_date: serviceDate,
          p_maid_profile_id: maidProfileId ?? null,
          p_include_history: includeHistory,
        },
      ),
    );
    const rows = visibleAssignmentRows(
      completeAssignmentRows({
        data,
        error,
        count: Array.isArray(data) ? data.length : null,
      }),
      actor,
    );
    timing.candidates = rows.length;
    const cards = await hydrateAssignments(
      clients,
      rows,
      actor,
      request,
      !includeHistory,
      timing,
    );
    if (actor.role === "maid" && !includeHistory) return cards;
    return cards.filter((row) => {
      const card = snapshotObject(row);
      return (card.planningDate ?? card.serviceDate) === serviceDate;
    });
  }
  const reader = accessTokenClient(request, clients);
  let query = reader.from("cleaning_assignments")
    .select(assignmentColumns, { count: "exact" })
    .eq("service_date", serviceDate).eq("is_current", true)
    .order("sequence_number")
    .order("revision");
  if (maidProfileId) {
    query = query.eq("maid_profile_id", maidProfileId);
  }
  let overdue = reader.from(
    "cleaning_assignments",
  )
    .select(`${assignmentColumns},cleaning_targets!inner(status)`, {
      count: "exact",
    })
    .lt("service_date", serviceDate).eq("is_current", true)
    .not(
      "cleaning_targets.status",
      "in",
      tomorrowPlanning
        ? "(approved,cancelled,inspection_pending,upload_pending,rejected)"
        : "(approved,cancelled)",
    )
    .order("service_date").order("sequence_number").order("revision").order(
      "id",
    );
  if (maidProfileId) {
    overdue = overdue.eq("maid_profile_id", maidProfileId);
  }
  const dayRead = timing.read("day", query.limit(assignmentReadLimit));
  // Observe backlog errors immediately. A failed or incomplete day can return
  // before a slow backlog, with the same error precedence as sequential reads.
  const backlogRead = timing.read("backlog", overdue.limit(assignmentReadLimit))
    .then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
  const rows = visibleAssignmentRows(
    completeAssignmentRows(await dayRead),
    actor,
  );
  const backlogResult = await backlogRead;
  if ("error" in backlogResult) throw backlogResult.error;
  rows.push(
    ...visibleAssignmentRows(
      completeAssignmentRows(backlogResult.value),
      actor,
    ),
  );
  if (rows.length > assignmentReadLimit) throw assignmentDatabaseError(null);
  rows.sort((left, right) =>
    left.service_date.localeCompare(right.service_date) ||
    left.sequence_number - right.sequence_number ||
    left.revision - right.revision || left.id.localeCompare(right.id)
  );
  timing.candidates = rows.length;
  const hydrated = await hydrateAssignments(
    clients,
    rows,
    actor,
    request,
    true,
    timing,
  );
  return hydrated.filter((row) => {
    const card = snapshotObject(row);
    const planningDate = card.planningDate ?? card.serviceDate;
    if (typeof planningDate !== "string") throw assignmentDatabaseError(null);
    return planningDate <= serviceDate;
  });
}

export async function assignmentHistory(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
  cleaningTargetId: string,
) {
  requireAssignmentReader(actor);
  let query = accessTokenClient(request, clients)
    .from("cleaning_assignments")
    .select(assignmentColumns, { count: "exact" })
    .eq("cleaning_target_id", uuidValue(cleaningTargetId, "cleaningTargetId"))
    .order("revision");
  if (actor.role === "maid") {
    query = query.eq("maid_profile_id", actor.profileId).not(
      "notified_at",
      "is",
      null,
    );
  }
  const rows = visibleAssignmentRows(
    completeAssignmentRows(await query.limit(assignmentReadLimit)),
    actor,
  );
  if (rows.length === 0) {
    throw actor.role === "maid"
      ? new EdgeError(
        403,
        "ASSIGNMENT_ACCESS_REQUIRED",
        "이 청소 대상의 배정 이력을 조회할 수 없습니다.",
      )
      : new EdgeError(
        404,
        "ASSIGNMENT_NOT_FOUND",
        "청소 배정 이력을 찾을 수 없습니다.",
      );
  }
  return hydrateAssignments(clients, rows, actor, request, false);
}

function visibleAssignmentRows(
  data: unknown,
  actor: EdgeActor,
): AssignmentRow[] {
  const rows = (data ?? []) as AssignmentRow[];
  // RLS/쿼리 조건과 별개로 service-role hydration 이전에도 공개 경계를 확인한다.
  // target에 통보 이력이 있다는 이유로 미통보/다른 담당 revision을 공개하지 않는다.
  return actor.role === "maid"
    ? rows.filter((row) =>
      row.maid_profile_id === actor.profileId &&
      typeof row.notified_at === "string"
    )
    : rows;
}

function toAssignmentProjection(value: unknown): AssignmentProjection {
  if (!value || typeof value !== "object") {
    throw assignmentDatabaseError(null);
  }
  const row = value as Record<string, unknown>;
  return {
    instructionMemo: instructionMemoRead(row.instructionMemo),
    assignmentId: uuidValue(row.assignmentId, "assignmentId"),
    cleaningTargetId: uuidValue(row.cleaningTargetId, "cleaningTargetId"),
    roomId: uuidValue(row.roomId, "roomId"),
    roomNumber: String(row.roomNumber),
    maidProfileId: uuidValue(row.maidProfileId, "maidProfileId"),
    maidDisplayName: String(row.maidDisplayName),
    serviceDate: dateValue(row.serviceDate, "serviceDate"),
    sequenceNumber: integerValue(row.sequenceNumber, "sequenceNumber", 1),
    revision: integerValue(row.revision, "revision", 1),
    isCurrent: row.isCurrent === true,
    targetAssignmentVersion: integerValue(
      row.targetAssignmentVersion,
      "targetAssignmentVersion",
      1,
    ),
    availableFrom: typeof row.availableFrom === "string"
      ? row.availableFrom
      : null,
    dueAt: typeof row.dueAt === "string" ? row.dueAt : null,
    notifiedAt: typeof row.notifiedAt === "string" ? row.notifiedAt : null,
    endedAt: typeof row.endedAt === "string" ? row.endedAt : null,
    createdAt: String(row.createdAt),
  };
}

export async function saveAssignmentDraft(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
) {
  requireAssignmentAdmin(actor);
  const body = await readJsonBody(request);
  assertOnlyFields(body, [
    "cleaningTargetId",
    "maidProfileId",
    "sequenceNumber",
    "expectedAssignmentVersion",
  ], ["instructionMemo"]);
  const command = {
    ...(Object.hasOwn(body, "instructionMemo")
      ? { instructionMemo: instructionMemoInput(body.instructionMemo) }
      : {}),
    cleaningTargetId: uuidValue(body.cleaningTargetId, "cleaningTargetId"),
    maidProfileId: uuidValue(body.maidProfileId, "maidProfileId"),
    sequenceNumber: integerValue(body.sequenceNumber, "sequenceNumber", 1),
    expectedAssignmentVersion: integerValue(
      body.expectedAssignmentVersion,
      "expectedAssignmentVersion",
      1,
    ),
  };
  const commandKey = idempotencyKey(request);
  const commandRequestHash = await requestHash({
    command: "assignment.save_draft",
    actorProfileId: actor.profileId,
    ...command,
  });
  const { data, error } = await clients.admin.rpc(
    Object.hasOwn(body, "instructionMemo")
      ? "save_cleaning_assignment_draft_with_instruction"
      : "save_cleaning_assignment_draft",
    {
      p_actor_profile_id: actor.profileId,
      p_cleaning_target_id: command.cleaningTargetId,
      p_maid_profile_id: command.maidProfileId,
      p_sequence_number: command.sequenceNumber,
      p_expected_assignment_version: command.expectedAssignmentVersion,
      ...(Object.hasOwn(body, "instructionMemo")
        ? { p_instruction_memo: command.instructionMemo }
        : {}),
      p_idempotency_key: commandKey,
      p_request_hash: commandRequestHash,
    },
  );
  if (error || !data) throw assignmentDatabaseError(error);
  return toAssignmentProjection(data);
}

export async function assignmentCommitImpact(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
  timing?: ProjectionReadTiming,
): Promise<AssignmentCommitImpact> {
  requireAssignmentAdmin(actor);
  const search = queryValues(request, ["serviceDate"]);
  const serviceDate = dateValue(search.get("serviceDate"), "serviceDate");
  const rpcStart = performance.now();
  const { data, error } = await clients.admin.rpc(
    "get_assignment_commit_impact",
    {
      p_actor_profile_id: actor.profileId,
      p_service_date: serviceDate,
    },
  );
  const received = performance.now();
  if (error || !data) throw assignmentDatabaseError(error);
  const impact = toAssignmentCommitImpact(data);
  timing?.record(rpcStart, received, performance.now());
  return impact;
}

export async function commitAssignments(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
): Promise<AssignmentCommitResult> {
  requireAssignmentAdmin(actor);
  const body = await readJsonBody(request);
  assertOnlyFields(body, ["serviceDate", "expectedImpactFingerprint", "items"]);
  const serviceDate = dateValue(body.serviceDate, "serviceDate");
  if (
    typeof body.expectedImpactFingerprint !== "string" ||
    !sha256Pattern.test(body.expectedImpactFingerprint)
  ) {
    validationError(
      "expectedImpactFingerprint는 소문자 SHA-256 값이어야 합니다.",
    );
  }
  if (
    !Array.isArray(body.items) || body.items.length < 1 ||
    body.items.length > 121
  ) {
    validationError("items는 1~121개의 항목이어야 합니다.");
  }
  const items = body.items.map((value, index) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      validationError(`items[${index}]는 객체여야 합니다.`);
    }
    const item = value as Record<string, unknown>;
    assertOnlyFields(item, [
      "cleaningTargetId",
      "expectedAssignmentVersion",
      "expectedAvailabilityVersion",
    ]);
    return {
      cleaningTargetId: uuidValue(
        item.cleaningTargetId,
        `items[${index}].cleaningTargetId`,
      ),
      expectedAssignmentVersion: integerValue(
        item.expectedAssignmentVersion,
        `items[${index}].expectedAssignmentVersion`,
        1,
      ),
      expectedAvailabilityVersion: integerValue(
        item.expectedAvailabilityVersion,
        `items[${index}].expectedAvailabilityVersion`,
        1,
      ),
    };
  });
  if (
    new Set(items.map((item) => item.cleaningTargetId)).size !== items.length
  ) {
    validationError("items의 cleaningTargetId는 중복될 수 없습니다.");
  }
  const commandKey = idempotencyKey(request);
  const commandRequestHash = await requestHash({
    command: "assignment.commit_notify",
    actorProfileId: actor.profileId,
    serviceDate,
    expectedImpactFingerprint: body.expectedImpactFingerprint,
    items,
  });
  const { data, error } = await clients.admin.rpc(
    "commit_and_notify_assignments",
    {
      p_actor_profile_id: actor.profileId,
      p_service_date: serviceDate,
      p_expected_impact_fingerprint: body.expectedImpactFingerprint,
      p_items: items,
      p_idempotency_key: commandKey,
      p_request_hash: commandRequestHash,
    },
  );
  if (error || !data) throw assignmentDatabaseError(error);
  return toAssignmentCommitResult(data);
}
