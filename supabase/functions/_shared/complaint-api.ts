import { normalizeReasonText } from "../../../src/lib/normalized-reason.ts";
import { isComplaintAdministrativeCloseReason } from "../../../src/modules/complaints/complaint-administrative-close.ts";
import { idempotencyKey, readJsonBody } from "./account-api.ts";
import {
  complaintSourcePage,
  parseComplaintSourceQuery,
} from "../../../src/modules/complaints/complaint-inspection-sources.ts";
import {
  COMPLAINT_CURSOR_MAX_LENGTH,
  COMPLAINT_PAGE_DEFAULT,
  COMPLAINT_PAGE_MAX,
  complaintCursorScope,
  decodeComplaintCursor,
  encodeComplaintCursor,
} from "./complaint-cursor.ts";
import {
  type EdgeActor,
  type EdgeClients,
  EdgeError,
  requireBusinessAdmin,
  requirePasswordChanged,
  verifiedRequestSessionId,
} from "./runtime.ts";
const uuidRe =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  timestampRe =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const categories = [
  "cleanliness_general",
  "bathroom_cleanliness",
  "bedding_quality",
  "trash_not_removed",
  "amenity_missing",
  "damage_or_loss",
  "odor_or_smoke",
  "access_or_handover",
];
const findings = ["confirmed", "unverifiable", "false"],
  appeals = [
    "work_completed_as_required",
    "evidence_misinterpreted",
    "not_responsible",
    "timeline_mismatch",
  ];
function invalid(message = "컴플레인 요청 값을 확인해 주세요."): never {
  throw new EdgeError(400, "VALIDATION_ERROR", message);
}
function invalidCursor(): never {
  throw new EdgeError(
    400,
    "INVALID_COMPLAINT_CURSOR",
    "컴플레인 cursor가 올바르지 않습니다.",
  );
}
function uuid(v: unknown, name = "complaintId") {
  if (typeof v !== "string" || !uuidRe.test(v)) {
    invalid(`${name}에 UUID가 필요합니다.`);
  }
  return v.toLowerCase();
}
function time(v: unknown) {
  if (
    typeof v !== "string" || !timestampRe.test(v) ||
    !Number.isFinite(Date.parse(v))
  ) invalid("RFC 3339 시각이 필요합니다.");
  return v;
}
function int(v: unknown, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(v) || (v as number) < 0 || (v as number) > max) {
    invalid("정수 범위를 확인해 주세요.");
  }
  return v as number;
}
function version(v: unknown) {
  const value = int(v);
  if (value < 1) invalid("expectedVersion은 1 이상이어야 합니다.");
  return value;
}
function exact(body: Record<string, unknown>, fields: readonly string[]) {
  if (
    Object.keys(body).length !== fields.length ||
    fields.some((k) => !Object.hasOwn(body, k)) ||
    Object.keys(body).some((k) => !fields.includes(k))
  ) invalid();
}
function noQuery(r: Request) {
  if ([...new URL(r.url).searchParams.keys()].length) {
    invalid("query 항목을 사용할 수 없습니다.");
  }
}
function reader(actor: EdgeActor) {
  requirePasswordChanged(actor);
  if (actor.role !== "admin" && actor.role !== "maid") {
    throw new EdgeError(
      403,
      "COMPLAINT_ACCESS_REQUIRED",
      "컴플레인 조회 권한이 필요합니다.",
    );
  }
}
function admin(actor: EdgeActor) {
  requirePasswordChanged(actor);
  requireBusinessAdmin(actor);
}
function object(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw dbError(null);
  return v as Record<string, unknown>;
}
function bool(v: unknown) {
  if (typeof v !== "boolean") throw dbError(null);
  return v;
}
function text(v: unknown) {
  if (typeof v !== "string") throw dbError(null);
  return v;
}
function nullableUuid(v: unknown) {
  return v === null ? null : uuid(v);
}
function nullableTime(v: unknown) {
  return v === null ? null : time(v);
}
function decisionProjection(
  v: unknown,
  role: EdgeActor["role"],
): Record<string, unknown> | null {
  if (v === null) return null;
  const r = object(v), finding = text(r.finding), kind = text(r.decisionKind);
  if (
    !findings.includes(finding) || !["initial", "correction"].includes(kind)
  ) {
    throw dbError(null);
  }
  return {
    id: uuid(r.id),
    complaintId: uuid(r.complaintId),
    decisionVersion: int(r.decisionVersion),
    decisionKind: kind,
    priorDecisionId: nullableUuid(r.priorDecisionId),
    finding,
    ...(role === "admin" ? { penaltyScore: int(r.penaltyScore, 10) } : {}),
    reworkRequired: bool(r.reworkRequired),
    decidedAt: time(r.decidedAt),
  };
}
function responseProjection(v: unknown): Record<string, unknown> | null {
  if (v === null) return null;
  const r = object(v), responseType = text(r.responseType);
  if (!["acknowledged", "appealed"].includes(responseType)) throw dbError(null);
  const appealReasonCode = r.appealReasonCode === null
    ? null
    : text(r.appealReasonCode);
  if (appealReasonCode !== null && !appeals.includes(appealReasonCode)) {
    throw dbError(null);
  }
  return {
    id: uuid(r.id),
    complaintId: uuid(r.complaintId),
    decisionId: uuid(r.decisionId),
    maidProfileId: uuid(r.maidProfileId),
    responseType,
    appealReasonCode,
    respondedAt: time(r.respondedAt),
  };
}
export function complaintReworkDecisionProjection(
  v: unknown,
): Record<string, unknown> | null {
  if (v === null) return null;
  const r = object(v), view = text(r.view);
  if (view === "originalMaid") {
    return {
      view,
      sameMaid: bool(r.sameMaid),
      sourceDecisionIsCurrent: bool(r.sourceDecisionIsCurrent),
    };
  }
  if (view === "assigneeMaid") {
    return {
      view,
      id: uuid(r.id),
      reworkCleaningTargetId: uuid(r.reworkCleaningTargetId),
      compensationAmount: int(r.compensationAmount),
      currency: text(r.currency),
      sourceDecisionIsCurrent: bool(r.sourceDecisionIsCurrent),
    };
  }
  if (view !== "admin") throw dbError(null);
  return {
    view,
    id: uuid(r.id),
    complaintId: uuid(r.complaintId),
    sourceComplaintDecisionId: uuid(r.sourceComplaintDecisionId),
    currentComplaintDecisionId: uuid(r.currentComplaintDecisionId),
    sourceDecisionIsCurrent: bool(r.sourceDecisionIsCurrent),
    originalCleaningTargetId: uuid(r.originalCleaningTargetId),
    reworkCleaningTargetId: uuid(r.reworkCleaningTargetId),
    originalMaidProfileId: uuid(r.originalMaidProfileId),
    assigneeMaidProfileId: uuid(r.assigneeMaidProfileId),
    sameMaid: bool(r.sameMaid),
    originalBaseFeeSnapshot: int(r.originalBaseFeeSnapshot),
    compensationAmount: int(r.compensationAmount),
    currency: text(r.currency),
    sourceCaseVersion: int(r.sourceCaseVersion),
    decisionVersion: int(r.decisionVersion),
    decidedAt: time(r.decidedAt),
  };
}
function administrativeCloseReason(value: unknown) {
  if (!isComplaintAdministrativeCloseReason(value)) throw dbError(null);
  return value;
}

function projection(v: unknown, role: EdgeActor["role"]) {
  const r = object(v);
  const manual = r.category === "manual_penalty";
  if (
    (r.originalEarningId !== null &&
      (typeof r.originalEarningId !== "string" ||
        !uuidRe.test(r.originalEarningId))) ||
    (!manual && !categories.includes(String(r.category))) ||
    ![
      "received",
      "under_review",
      "decided",
      "acknowledged",
      "appealed",
      "closed",
    ].includes(String(r.status))
  ) throw dbError(null);
  const sourceId = manual ? nullableUuid : uuid;
  const closure = r.administrativeClosure === undefined
    ? undefined
    : object(r.administrativeClosure);
  return {
    id: uuid(r.id),
    roomId: sourceId(r.roomId),
    cleaningTargetId: sourceId(r.cleaningTargetId),
    cleaningAttemptId: sourceId(r.cleaningAttemptId),
    submissionId: sourceId(r.submissionId),
    inspectionDecisionId: sourceId(r.inspectionDecisionId),
    ...(manual ? { reason: text(r.reason) } : {}),
    originalEarningId: nullableUuid(r.originalEarningId),
    maidProfileId: uuid(r.maidProfileId),
    category: text(r.category),
    status: text(r.status),
    version: int(r.version),
    currentDecisionId: nullableUuid(r.currentDecisionId),
    firstDecidedAt: nullableTime(r.firstDecidedAt),
    responseDeadline: nullableTime(r.responseDeadline),
    receivedAt: time(r.receivedAt),
    updatedAt: time(r.updatedAt),
    currentDecision: decisionProjection(r.currentDecision, role),
    maidResponse: responseProjection(r.maidResponse),
    reworkDecision: complaintReworkDecisionProjection(r.reworkDecision),
    ...(r.administrativeCloseEligibleReasonCode === undefined ? {} : {
      administrativeCloseEligibleReasonCode: administrativeCloseReason(
        r.administrativeCloseEligibleReasonCode,
      ),
    }),
    ...(closure === undefined ? {} : {
      administrativeClosure: {
        reasonCode: administrativeCloseReason(closure.reasonCode),
        occurredAt: time(closure.occurredAt),
        ...(closure.actorProfileId === undefined ? {} : {
          actorProfileId: uuid(closure.actorProfileId),
        }),
      },
    }),
  };
}
function historyProjection(v: unknown, role: EdgeActor["role"]) {
  const r = object(v),
    eventType = text(r.eventType),
    toStatus = text(r.toStatus);
  if (
    ![
      "received",
      "review_started",
      "decided",
      "acknowledged",
      "appealed",
      "closed",
      "corrected",
      "rework_materialized",
    ].includes(eventType) ||
    ![
      "received",
      "under_review",
      "decided",
      "acknowledged",
      "appealed",
      "closed",
    ].includes(toStatus)
  ) throw dbError(null);
  const event: Record<string, unknown> = {
    ...(eventType === "received" && typeof r.reason === "string"
      ? { reason: r.reason }
      : {}),
    eventId: int(r.eventId),
    eventType,
    toStatus,
    caseVersion: int(r.caseVersion),
    occurredAt: time(r.occurredAt),
  };
  if (r.fromStatus !== undefined) event.fromStatus = text(r.fromStatus);
  if (r.decision !== undefined) {
    event.decision = decisionProjection(r.decision, role);
  }
  if (r.maidResponse !== undefined) {
    event.maidResponse = responseProjection(r.maidResponse);
  }
  if (r.compensationDecisionId !== undefined) {
    event.compensationDecisionId = uuid(r.compensationDecisionId);
  }
  if (eventType === "closed" && r.administrativeCloseReasonCode !== undefined) {
    event.administrativeCloseReasonCode = administrativeCloseReason(
      r.administrativeCloseReasonCode,
    );
    if (r.actorProfileId !== undefined) {
      event.actorProfileId = uuid(r.actorProfileId);
    }
  }
  return event;
}
export function dbError(error: { message?: string } | null) {
  const message = error?.message ?? "";
  const mappings: Array<[string, number, string]> = [
    ["ADMIN_REQUIRED", 403, "관리자 권한이 필요합니다."],
    ["SESSION_REVOKED", 401, "로그인이 만료되었습니다. 다시 로그인해 주세요."],
    [
      "PASSWORD_CHANGE_REQUIRED",
      403,
      "비밀번호를 변경한 뒤 다시 시도해 주세요.",
    ],
    [
      "INVALID_COMPLAINT_SOURCE_QUERY",
      400,
      "청소 일자와 조회 조건을 확인해 주세요.",
    ],
    [
      "COMPLAINT_SOURCE_NOT_INSPECTED",
      409,
      "검수가 완료된 청소를 선택해 주세요.",
    ],
    ["COMPLAINT_ACCESS_REQUIRED", 403, "컴플레인 조회 권한이 필요합니다."],
    ["MAID_REQUIRED", 403, "메이드만 응답할 수 있습니다."],
    [
      "COMPLAINT_MAID_MISMATCH",
      403,
      "본인 청소의 컴플레인만 처리할 수 있습니다.",
    ],
    ["COMPLAINT_NOT_FOUND", 404, "컴플레인을 찾을 수 없습니다."],
    [
      "INVALID_COMPLAINT_ADMINISTRATIVE_CLOSE_REASON",
      400,
      "관리자 종결 사유를 확인해 주세요.",
    ],
    [
      "COMPLAINT_ADMINISTRATIVE_CLOSE_NOT_ELIGIBLE",
      409,
      "원 담당 메이드의 현재 계정 상태를 확인해 주세요.",
    ],
    [
      "INVALID_MANUAL_MAID_PENALTY_TARGET",
      400,
      "활성 메이드 계정을 선택해 주세요.",
    ],
    [
      "INVALID_MANUAL_MAID_PENALTY",
      400,
      "근무 피드백 점수와 사유를 확인해 주세요.",
    ],
    ["INVALID_COMPLAINT_CATEGORY", 400, "컴플레인 분류가 올바르지 않습니다."],
    ["INVALID_COMPLAINT_FINDING", 400, "컴플레인 판정이 올바르지 않습니다."],
    [
      "INVALID_COMPLAINT_PENALTY",
      400,
      "벌점은 0부터 10까지의 정수여야 합니다.",
    ],
    ["COMPLAINT_PERIOD_INVALID", 400, "조회 기간은 31일 이내여야 합니다."],
    ["COMPLAINT_PAGE_LIMIT_INVALID", 400, "page size가 올바르지 않습니다."],
    ["INVALID_COMPLAINT_CURSOR", 400, "컴플레인 cursor가 올바르지 않습니다."],
    ["INVALID_COMPLAINT_REWORK", 400, "재작업 요청이 올바르지 않습니다."],
    [
      "COMPLAINT_COMPENSATION_AMOUNT_INVALID",
      400,
      "보상액 범위를 확인해 주세요.",
    ],
    [
      "COMPLAINT_SOURCE_NOT_APPROVED",
      409,
      "승인된 원 청소 수익만 연결할 수 있습니다.",
    ],
    [
      "COMPLAINT_RESPONSE_REQUIRED",
      409,
      "담당 메이드의 확인 또는 이의 응답이 필요합니다.",
    ],
    [
      "COMPLAINT_APPEAL_UNRESOLVED",
      409,
      "이의 제기를 정정 판정으로 처리해 주세요.",
    ],
    [
      "COMPLAINT_RESPONSE_ALREADY_RECORDED",
      409,
      "메이드 응답은 한 번만 가능합니다.",
    ],
    ["COMPLAINT_DECISION_REQUIRED", 409, "정정할 현재 판정이 없습니다."],
    [
      "COMPLAINT_REWORK_MAID_UNAVAILABLE",
      409,
      "재작업 메이드를 배정할 수 없습니다.",
    ],
    [
      "COMPLAINT_REWORK_WINDOW_UNAVAILABLE",
      409,
      "안전한 재작업 시간을 확보할 수 없습니다.",
    ],
    ["COMPLAINT_REWORK_NOT_CONFIRMED", 409, "확정된 재작업 판정이 아닙니다."],
    [
      "COMPLAINT_REWORK_ALREADY_MATERIALIZED",
      409,
      "재작업이 이미 확정되었습니다.",
    ],
    ["COMPLAINT_REWORK_DECISION_STALE", 409, "재작업 판정이 변경되었습니다."],
    [
      "COMPLAINT_REWORK_PRESTART_FROZEN",
      409,
      "배정된 재작업 판정은 시작 전에 변경할 수 없습니다.",
    ],
    [
      "RECLEAN_TEMPLATE_NOT_CONFIGURED",
      409,
      "게시된 재청소 템플릿을 확인해 주세요.",
    ],
    [
      "COMPLAINT_INVALID_TRANSITION",
      409,
      "현재 상태에서 요청한 전이를 수행할 수 없습니다.",
    ],
    ["STALE_VERSION", 409, "컴플레인 version이 변경되었습니다."],
    [
      "IDEMPOTENCY_KEY_REUSED",
      409,
      "이미 다른 요청에 사용한 Idempotency-Key입니다.",
    ],
  ];
  for (const [code, status, user] of mappings) {
    if (message.includes(code)) return new EdgeError(status, code, user);
  }
  return new EdgeError(
    500,
    "COMPLAINT_COMMAND_FAILED",
    "컴플레인 정보를 처리하지 못했습니다.",
  );
}
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
        a.localeCompare(b)
      ).map(([k, n]) => [k, canonical(n)]),
    );
  }
  return v;
}
async function hash(v: unknown) {
  const d = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(canonical(v))),
  );
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
async function rpc(
  clients: EdgeClients,
  name: string,
  args: Record<string, unknown>,
) {
  const { data, error } = await clients.admin.rpc(name, args);
  if (error || data === null) throw dbError(error);
  return data;
}
function bodyArgs(body: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(body).map(([k, v]) => [
      `p_${k.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}`,
      v,
    ]),
  );
}
async function command(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
  name: string,
  type: string,
  body: Record<string, unknown>,
  sessionId?: string,
) {
  const key = idempotencyKey(request);
  const result = object(
    await rpc(clients, name, {
      p_actor_profile_id: actor.profileId,
      ...(sessionId ? { p_session_id: sessionId } : {}),
      ...bodyArgs(body),
      p_idempotency_key: key,
      p_request_hash: await hash({
        command: type,
        actorProfileId: actor.profileId,
        ...body,
      }),
    }),
  );
  if (
    type === "complaint.manual_penalty" ||
    type === "complaint.administrative_close"
  ) {
    return projection(result, actor.role);
  }
  return projection(
    await rpc(clients, "get_complaint_case", {
      p_actor_profile_id: actor.profileId,
      p_complaint_id: uuid(result.id),
    }),
    actor.role,
  );
}
export function complaintPath(
  path: string,
): {
  complaintId: string;
  kind:
    | "detail"
    | "history"
    | "review"
    | "decision"
    | "response"
    | "close"
    | "administrative-close"
    | "corrections"
    | "rework";
} | null {
  if (path === "/v1/complaints/sources") return null;
  const m = path.match(
    /^\/v1\/complaints\/([^/]+)(?:\/(history|review|decision|response|close|administrative-close|corrections|rework))?$/,
  );
  if (!m) return null;
  return { complaintId: uuid(m[1]), kind: (m[2] ?? "detail") as "detail" };
}
export async function listComplaintInspectionSources(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
) {
  admin(actor);
  const query = parseComplaintSourceQuery(new URL(request.url).searchParams);
  if (!query) invalid("청소 일자와 조회 조건을 확인해 주세요.");
  const rows = await rpc(clients, "list_complaint_inspection_sources", {
    p_actor_profile_id: actor.profileId,
    p_session_id: verifiedRequestSessionId(request),
    p_work_date: query.workDate,
    p_room_id: query.roomId,
    p_after_decision_id: query.afterDecisionId,
    p_limit: query.limit,
  });
  const page = complaintSourcePage(rows, query);
  if (!page) throw dbError(null);
  return page;
}
export async function listComplaints(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
) {
  reader(actor);
  const q = new URL(request.url).searchParams;
  for (const k of q.keys()) {
    if (
      !["from", "to", "limit", "cursor"].includes(k) || q.getAll(k).length !== 1
    ) invalid("허용되지 않거나 중복된 query 항목입니다.");
  }
  const from = time(q.get("from")), to = time(q.get("to"));
  if (
    Date.parse(to) <= Date.parse(from) ||
    Date.parse(to) - Date.parse(from) > 31 * 86400000
  ) invalid("조회 기간은 31일 이내여야 합니다.");
  const raw = q.get("limit"),
    limit = raw === null
      ? COMPLAINT_PAGE_DEFAULT
      : /^[1-9]\d*$/.test(raw)
      ? Number(raw)
      : 0;
  if (limit < 1 || limit > COMPLAINT_PAGE_MAX) {
    invalid("limit을 확인해 주세요.");
  }
  const cursor = q.get("cursor");
  if (
    cursor !== null &&
    (cursor.length === 0 || cursor.length > COMPLAINT_CURSOR_MAX_LENGTH)
  ) {
    invalidCursor();
  }
  const scope = complaintCursorScope(actor, { kind: "list", from, to });
  const pos = cursor ? await decodeComplaintCursor(cursor, scope) : null;
  if (pos && "eventId" in pos) invalid();
  const page = object(
    await rpc(clients, "list_complaint_cases_page", {
      p_actor_profile_id: actor.profileId,
      p_from: from,
      p_to: to,
      p_after_received_at: pos?.receivedAt ?? null,
      p_after_id: pos?.complaintId ?? null,
      p_limit: limit,
    }),
  );
  if (!Array.isArray(page.complaints)) throw dbError(null);
  const more = bool(page.hasMore),
    lastAt = nullableTime(page.lastReceivedAt),
    lastId = nullableUuid(page.lastId);
  return {
    complaints: page.complaints.map((row) => projection(row, actor.role)),
    nextCursor: more
      ? await encodeComplaintCursor(scope, {
        receivedAt: time(lastAt),
        complaintId: uuid(lastId),
      })
      : null,
  };
}
export async function complaintDetail(
  clients: EdgeClients,
  actor: EdgeActor,
  id: string,
) {
  reader(actor);
  return projection(
    await rpc(clients, "get_complaint_case", {
      p_actor_profile_id: actor.profileId,
      p_complaint_id: id,
    }),
    actor.role,
  );
}
export async function complaintHistory(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
  id: string,
) {
  reader(actor);
  const q = new URL(request.url).searchParams;
  for (const k of q.keys()) {
    if (!["limit", "cursor"].includes(k) || q.getAll(k).length !== 1) invalid();
  }
  const raw = q.get("limit"),
    limit = raw === null
      ? COMPLAINT_PAGE_DEFAULT
      : /^[1-9]\d*$/.test(raw)
      ? Number(raw)
      : 0;
  if (limit < 1 || limit > 100) invalid();
  const scope = complaintCursorScope(actor, {
    kind: "history",
    complaintId: id,
  });
  const cursor = q.get("cursor");
  if (
    cursor !== null &&
    (cursor.length === 0 || cursor.length > COMPLAINT_CURSOR_MAX_LENGTH)
  ) {
    invalidCursor();
  }
  const pos = cursor ? await decodeComplaintCursor(cursor, scope) : null;
  if (pos && "receivedAt" in pos) invalid();
  const page = object(
    await rpc(clients, "list_complaint_history_page", {
      p_actor_profile_id: actor.profileId,
      p_complaint_id: id,
      p_after_event_id: pos?.eventId ?? null,
      p_limit: limit,
    }),
  );
  if (!Array.isArray(page.events)) throw dbError(null);
  const more = bool(page.hasMore),
    last = page.lastEventId === null ? null : int(page.lastEventId);
  if (more && last === null) throw dbError(null);
  return {
    events: page.events.map((row) => historyProjection(row, actor.role)),
    nextCursor: more
      ? await encodeComplaintCursor(scope, { eventId: last as number })
      : null,
  };
}
export async function createComplaint(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
) {
  admin(actor);
  noQuery(request);
  const body = await readJsonBody(request);
  const inspected = Object.hasOwn(body, "inspectionDecisionId");
  const source = inspected ? "inspectionDecisionId" : "originalEarningId";
  exact(body, [source, "category", "expectedVersion"]);
  const parsed = {
    [source]: uuid(body[source], source),
    category: body.category,
    expectedVersion: int(body.expectedVersion),
  };
  if (
    typeof parsed.category !== "string" || !categories.includes(parsed.category)
  ) {
    invalid("category를 확인해 주세요.");
  }
  if (parsed.expectedVersion !== 0) {
    invalid("최초 expectedVersion은 0이어야 합니다.");
  }
  return command(
    request,
    clients,
    actor,
    inspected ? "create_inspected_complaint_case" : "create_complaint_case",
    "complaint.create",
    parsed,
    inspected ? verifiedRequestSessionId(request) : undefined,
  );
}
export async function createManualMaidPenalty(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
) {
  admin(actor);
  noQuery(request);
  const body = await readJsonBody(request);
  exact(body, ["maidProfileId", "penaltyScore", "reason", "expectedVersion"]);
  const reason = normalizeReasonText(body.reason);
  const penaltyScore = int(body.penaltyScore, 10);
  if (reason === null || body.expectedVersion !== 0) {
    invalid("근무 피드백 사유와 최초 버전을 확인해 주세요.");
  }
  return command(
    request,
    clients,
    actor,
    "create_manual_maid_penalty",
    "complaint.manual_penalty",
    {
      maidProfileId: uuid(body.maidProfileId, "maidProfileId"),
      penaltyScore,
      reason,
      expectedVersion: 0,
    },
    verifiedRequestSessionId(request),
  );
}

export async function mutateComplaint(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
  id: string,
  kind:
    | "review"
    | "decision"
    | "response"
    | "close"
    | "administrative-close"
    | "corrections"
    | "rework",
) {
  noQuery(request);
  const body = await readJsonBody(request);
  if (kind === "rework") {
    admin(actor);
    exact(body, [
      "expectedVersion",
      "complaintDecisionId",
      "assigneeMaidProfileId",
      "compensationAmount",
    ]);
    const parsed = {
      complaintId: id,
      expectedVersion: version(body.expectedVersion),
      complaintDecisionId: uuid(body.complaintDecisionId),
      assigneeMaidProfileId: uuid(body.assigneeMaidProfileId),
      compensationAmount: int(body.compensationAmount),
    };
    const key = idempotencyKey(request);
    const raw = object(
      await rpc(clients, "materialize_complaint_rework", {
        p_actor_profile_id: actor.profileId,
        ...bodyArgs(parsed),
        p_idempotency_key: key,
        p_request_hash: await hash({
          command: "complaint.materialize_rework",
          actorProfileId: actor.profileId,
          ...parsed,
        }),
      }),
    );
    const assignment = object(raw.assignment);
    return {
      complaint: projection(raw.complaint, actor.role),
      reworkDecision: complaintReworkDecisionProjection({
        ...object(raw.reworkDecision),
        view: "admin",
      }),
      assignment: {
        id: uuid(assignment.id),
        cleaningTargetId: uuid(assignment.cleaningTargetId),
        maidProfileId: uuid(assignment.maidProfileId),
        sequenceNumber: int(assignment.sequenceNumber),
        revision: int(assignment.revision),
        serviceDate: text(assignment.serviceDate),
        availableFrom: time(assignment.availableFrom),
        dueAt: nullableTime(assignment.dueAt),
      },
    };
  }
  if (kind === "response") {
    reader(actor);
    if (actor.role !== "maid") {
      throw new EdgeError(403, "MAID_REQUIRED", "메이드만 응답할 수 있습니다.");
    }
    const type = body.responseType;
    if (type === "acknowledged") {
      exact(body, ["expectedVersion", "responseType"]);
      return command(
        request,
        clients,
        actor,
        "respond_to_complaint",
        "complaint.respond",
        {
          complaintId: id,
          expectedVersion: version(body.expectedVersion),
          responseType: type,
          appealReasonCode: null,
        },
      );
    }
    exact(body, ["appealReasonCode", "expectedVersion", "responseType"]);
    if (
      type !== "appealed" || !appeals.includes(String(body.appealReasonCode))
    ) invalid("response를 확인해 주세요.");
    return command(
      request,
      clients,
      actor,
      "respond_to_complaint",
      "complaint.respond",
      {
        complaintId: id,
        expectedVersion: version(body.expectedVersion),
        responseType: type,
        appealReasonCode: String(body.appealReasonCode),
      },
    );
  }
  admin(actor);
  if (kind === "administrative-close") {
    exact(body, ["expectedVersion", "reasonCode"]);
    if (!isComplaintAdministrativeCloseReason(body.reasonCode)) invalid();
    return command(
      request,
      clients,
      actor,
      "administratively_close_complaint_case",
      "complaint.administrative_close",
      {
        complaintId: id,
        expectedVersion: version(body.expectedVersion),
        reasonCode: body.reasonCode,
      },
      verifiedRequestSessionId(request),
    );
  }
  if (kind === "decision" || kind === "corrections") {
    exact(body, [
      "expectedVersion",
      "finding",
      "penaltyScore",
      "reworkRequired",
    ]);
    if (
      !findings.includes(String(body.finding)) ||
      typeof body.reworkRequired !== "boolean"
    ) invalid();
    const parsed = {
      complaintId: id,
      expectedVersion: version(body.expectedVersion),
      finding: String(body.finding),
      penaltyScore: int(body.penaltyScore, 10),
      reworkRequired: body.reworkRequired,
    };
    return command(
      request,
      clients,
      actor,
      kind === "decision"
        ? "decide_complaint_case"
        : "correct_complaint_decision",
      kind === "decision" ? "complaint.decide" : "complaint.correct",
      parsed,
    );
  }
  exact(body, ["expectedVersion"]);
  return command(
    request,
    clients,
    actor,
    kind === "review" ? "start_complaint_review" : "close_complaint_case",
    kind === "review" ? "complaint.review" : "complaint.close",
    { complaintId: id, expectedVersion: version(body.expectedVersion) },
  );
}
