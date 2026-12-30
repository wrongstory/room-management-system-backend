import type { Actor } from "../../domain/actor.js";
import { AppError } from "../../lib/app-error.js";
import { requestHash } from "../../lib/command.js";
import type { SupabaseClients } from "../../lib/supabase.js";
import { templateSessionId } from "../cleaning-templates/cleaning-template.service.js";
import {
  type ComplaintAdministrativeCloseReason,
  isComplaintAdministrativeCloseReason,
} from "./complaint-administrative-close.js";
import { complaintSourcePage, type ComplaintSourceQuery } from "./complaint-inspection-sources.js";
import {
  COMPLAINT_PAGE_DEFAULT,
  ComplaintCursorCodec,
  complaintCursorScope,
} from "./complaint-cursor.js";

export const COMPLAINT_CATEGORIES = [
  "cleanliness_general",
  "bathroom_cleanliness",
  "bedding_quality",
  "trash_not_removed",
  "amenity_missing",
  "damage_or_loss",
  "odor_or_smoke",
  "access_or_handover",
] as const;
export const COMPLAINT_FINDINGS = [
  "confirmed",
  "unverifiable",
  "false",
] as const;
export const COMPLAINT_APPEAL_REASONS = [
  "work_completed_as_required",
  "evidence_misinterpreted",
  "not_responsible",
  "timeline_mismatch",
] as const;
export type ComplaintCategory = (typeof COMPLAINT_CATEGORIES)[number];
export type ComplaintFinding = (typeof COMPLAINT_FINDINGS)[number];
export type ComplaintAppealReason = (typeof COMPLAINT_APPEAL_REASONS)[number];
export type ComplaintResponseType = "acknowledged" | "appealed";
export interface ComplaintListInput {
  from: string;
  to: string;
  limit?: number | undefined;
  cursor?: string | undefined;
}
export interface ComplaintHistoryInput {
  complaintId: string;
  limit?: number | undefined;
  cursor?: string | undefined;
}
export interface ComplaintCommand {
  complaintId: string;
  expectedVersion: number;
  idempotencyKey: string;
}
export interface ComplaintDecisionCommand extends ComplaintCommand {
  finding: ComplaintFinding;
  penaltyScore: number;
  reworkRequired: boolean;
}
export interface ComplaintAdministrativeCloseCommand extends ComplaintCommand {
  reasonCode: ComplaintAdministrativeCloseReason;
}
export interface ComplaintReworkCommand extends ComplaintCommand {
  complaintDecisionId: string;
  assigneeMaidProfileId: string;
  compensationAmount: number;
}
type ComplaintCreateInput = ({ originalEarningId: string } | { inspectionDecisionId: string }) & {
  category: ComplaintCategory;
  expectedVersion: number;
  idempotencyKey: string;
};
export interface ManualMaidPenaltyInput {
  maidProfileId: string;
  penaltyScore: number;
  reason: string;
  expectedVersion: 0;
  idempotencyKey: string;
}

export interface ComplaintService {
  createManualPenalty(actor: Actor, input: ManualMaidPenaltyInput): Promise<unknown>;
  sources(actor: Actor, input: ComplaintSourceQuery): Promise<unknown>;
  list(actor: Actor, input: ComplaintListInput): Promise<unknown>;
  detail(actor: Actor, complaintId: string): Promise<unknown>;
  history(actor: Actor, input: ComplaintHistoryInput): Promise<unknown>;
  create(
    actor: Actor,
    input: ComplaintCreateInput,
  ): Promise<unknown>;
  review(actor: Actor, input: ComplaintCommand): Promise<unknown>;
  decide(actor: Actor, input: ComplaintDecisionCommand): Promise<unknown>;
  respond(
    actor: Actor,
    input: ComplaintCommand & {
      responseType: ComplaintResponseType;
      appealReasonCode?: ComplaintAppealReason;
    },
  ): Promise<unknown>;
  correct(actor: Actor, input: ComplaintDecisionCommand): Promise<unknown>;
  close(actor: Actor, input: ComplaintCommand): Promise<unknown>;
  administrativeClose(actor: Actor, input: ComplaintAdministrativeCloseCommand): Promise<unknown>;
  rework(actor: Actor, input: ComplaintReworkCommand): Promise<unknown>;
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const timestampPattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw complaintDatabaseError(null);
  return value as Record<string, unknown>;
}
function text(value: unknown): string {
  if (typeof value !== "string") throw complaintDatabaseError(null);
  return value;
}
function uuid(value: unknown): string {
  const v = text(value);
  if (!uuidPattern.test(v)) throw complaintDatabaseError(null);
  return v.toLowerCase();
}
function nullableUuid(value: unknown): string | null {
  return value === null ? null : uuid(value);
}
function timestamp(value: unknown): string {
  const v = text(value);
  if (!timestampPattern.test(v) || !Number.isFinite(Date.parse(v)))
    throw complaintDatabaseError(null);
  return v;
}
function nullableTimestamp(value: unknown): string | null {
  return value === null ? null : timestamp(value);
}
function integer(value: unknown): number {
  const v =
    typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0)
    throw complaintDatabaseError(null);
  return v;
}
function boolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw complaintDatabaseError(null);
  return value;
}
function nullableText(value: unknown): string | null {
  return value === null ? null : text(value);
}
function decision(value: unknown, role: Actor["role"]): Record<string, unknown> | null {
  if (value === null) return null;
  const r = object(value);
  const finding = text(r.finding);
  if (!COMPLAINT_FINDINGS.includes(finding as ComplaintFinding))
    throw complaintDatabaseError(null);
  return {
    id: uuid(r.id),
    complaintId: uuid(r.complaintId),
    decisionVersion: integer(r.decisionVersion),
    decisionKind: text(r.decisionKind),
    priorDecisionId: nullableUuid(r.priorDecisionId),
    finding,
    ...(role === "admin" ? { penaltyScore: integer(r.penaltyScore) } : {}),
    reworkRequired: boolean(r.reworkRequired),
    decidedAt: timestamp(r.decidedAt),
  };
}
function response(value: unknown): Record<string, unknown> | null {
  if (value === null) return null;
  const r = object(value);
  return {
    id: uuid(r.id),
    complaintId: uuid(r.complaintId),
    decisionId: uuid(r.decisionId),
    maidProfileId: uuid(r.maidProfileId),
    responseType: text(r.responseType),
    appealReasonCode:
      r.appealReasonCode === undefined
        ? null
        : nullableText(r.appealReasonCode),
    respondedAt: timestamp(r.respondedAt),
  };
}
export function complaintReworkDecisionProjection(
  value: unknown,
): Record<string, unknown> | null {
  if (value === null) return null;
  const r = object(value);
  const view = text(r.view);
  if (view === "originalMaid") {
    return {
      view,
      sameMaid: boolean(r.sameMaid),
      sourceDecisionIsCurrent: boolean(r.sourceDecisionIsCurrent),
    };
  }
  if (view === "assigneeMaid") {
    return {
      view,
      id: uuid(r.id),
      reworkCleaningTargetId: uuid(r.reworkCleaningTargetId),
      compensationAmount: integer(r.compensationAmount),
      currency: text(r.currency),
      sourceDecisionIsCurrent: boolean(r.sourceDecisionIsCurrent),
    };
  }
  if (view !== "admin") throw complaintDatabaseError(null);
  return {
    view,
    id: uuid(r.id),
    complaintId: uuid(r.complaintId),
    sourceComplaintDecisionId: uuid(r.sourceComplaintDecisionId),
    currentComplaintDecisionId: uuid(r.currentComplaintDecisionId),
    sourceDecisionIsCurrent: boolean(r.sourceDecisionIsCurrent),
    originalCleaningTargetId: uuid(r.originalCleaningTargetId),
    reworkCleaningTargetId: uuid(r.reworkCleaningTargetId),
    originalMaidProfileId: uuid(r.originalMaidProfileId),
    assigneeMaidProfileId: uuid(r.assigneeMaidProfileId),
    sameMaid: boolean(r.sameMaid),
    originalBaseFeeSnapshot: integer(r.originalBaseFeeSnapshot),
    compensationAmount: integer(r.compensationAmount),
    currency: text(r.currency),
    sourceCaseVersion: integer(r.sourceCaseVersion),
    decisionVersion: integer(r.decisionVersion),
    decidedAt: timestamp(r.decidedAt),
  };
}
function administrativeCloseReason(value: unknown) {
  if (!isComplaintAdministrativeCloseReason(value)) throw complaintDatabaseError(null);
  return value;
}

export function complaintProjection(value: unknown, role: Actor["role"]): Record<string, unknown> {
  const r = object(value);
  const status = text(r.status);
  const category = text(r.category);
  const manual = category === "manual_penalty";
  if (
    ![
      "received",
      "under_review",
      "decided",
      "acknowledged",
      "appealed",
      "closed",
    ].includes(status) ||
    (!manual && !COMPLAINT_CATEGORIES.includes(category as ComplaintCategory))
  )
    throw complaintDatabaseError(null);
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
    category,
    status,
    version: integer(r.version),
    currentDecisionId: nullableUuid(r.currentDecisionId),
    firstDecidedAt: nullableTimestamp(r.firstDecidedAt),
    responseDeadline: nullableTimestamp(r.responseDeadline),
    receivedAt: timestamp(r.receivedAt),
    updatedAt: timestamp(r.updatedAt),
    currentDecision: decision(r.currentDecision, role),
    maidResponse: response(r.maidResponse),
    reworkDecision: complaintReworkDecisionProjection(r.reworkDecision),
    ...(r.administrativeCloseEligibleReasonCode === undefined ? {} : {
      administrativeCloseEligibleReasonCode: administrativeCloseReason(r.administrativeCloseEligibleReasonCode),
    }),
    ...(closure === undefined ? {} : {
      administrativeClosure: {
        reasonCode: administrativeCloseReason(closure.reasonCode),
        occurredAt: timestamp(closure.occurredAt),
        ...(closure.actorProfileId === undefined ? {} : { actorProfileId: uuid(closure.actorProfileId) }),
      },
    }),
  };
}
function historyProjection(value: unknown, role: Actor["role"]): Record<string, unknown> {
  const r = object(value);
  const eventType = text(r.eventType);
  const toStatus = text(r.toStatus);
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
  )
    throw complaintDatabaseError(null);
  const event: Record<string, unknown> = {
    ...(eventType === "received" && typeof r.reason === "string"
      ? { reason: r.reason }
      : {}),
    eventId: integer(r.eventId),
    eventType,
    toStatus,
    caseVersion: integer(r.caseVersion),
    occurredAt: timestamp(r.occurredAt),
  };
  if (r.fromStatus !== undefined) event.fromStatus = text(r.fromStatus);
  if (r.decision !== undefined) event.decision = decision(r.decision, role);
  if (r.maidResponse !== undefined)
    event.maidResponse = response(r.maidResponse);
  if (r.compensationDecisionId !== undefined)
    event.compensationDecisionId = uuid(r.compensationDecisionId);
  if (eventType === "closed" && r.administrativeCloseReasonCode !== undefined) {
    event.administrativeCloseReasonCode = administrativeCloseReason(r.administrativeCloseReasonCode);
    if (r.actorProfileId !== undefined) event.actorProfileId = uuid(r.actorProfileId);
  }
  return event;
}

export function complaintDatabaseError(
  error: { message?: string } | null,
): AppError {
  const message = error?.message ?? "";
  const mappings: Array<[string, number, string]> = [
    ["SESSION_REVOKED", 401, "로그인이 만료되었습니다. 다시 로그인해 주세요."],
    ["PASSWORD_CHANGE_REQUIRED", 403, "비밀번호를 변경한 뒤 다시 시도해 주세요."],
    ["INVALID_COMPLAINT_SOURCE_QUERY", 400, "청소 일자와 조회 조건을 확인해 주세요."],
    ["COMPLAINT_SOURCE_NOT_INSPECTED", 409, "검수가 완료된 청소를 선택해 주세요."],
    ["ADMIN_REQUIRED", 403, "관리자 권한이 필요합니다."],
    ["COMPLAINT_ACCESS_REQUIRED", 403, "컴플레인 조회 권한이 필요합니다."],
    ["MAID_REQUIRED", 403, "메이드만 응답할 수 있습니다."],
    [
      "COMPLAINT_MAID_MISMATCH",
      403,
      "본인 청소의 컴플레인만 조회하거나 응답할 수 있습니다.",
    ],
    ["COMPLAINT_NOT_FOUND", 404, "컴플레인을 찾을 수 없습니다."],
    ["INVALID_COMPLAINT_ADMINISTRATIVE_CLOSE_REASON", 400, "관리자 종결 사유를 확인해 주세요."],
    ["COMPLAINT_ADMINISTRATIVE_CLOSE_NOT_ELIGIBLE", 409, "원 담당 메이드의 현재 계정 상태를 확인해 주세요."],
    ["INVALID_MANUAL_MAID_PENALTY_TARGET", 400, "활성 메이드 계정을 선택해 주세요."],
    ["INVALID_MANUAL_MAID_PENALTY", 400, "근무 피드백 점수와 사유를 확인해 주세요."],
    ["INVALID_COMPLAINT_CATEGORY", 400, "컴플레인 분류가 올바르지 않습니다."],
    ["INVALID_COMPLAINT_FINDING", 400, "컴플레인 판정이 올바르지 않습니다."],
    [
      "INVALID_COMPLAINT_PENALTY",
      400,
      "벌점은 0부터 10까지의 정수여야 합니다.",
    ],
    ["INVALID_REWORK_DECISION", 400, "재작업 판정이 필요합니다."],
    ["INVALID_COMPLAINT_RESPONSE", 400, "메이드 응답이 올바르지 않습니다."],
    [
      "COMPLAINT_APPEAL_REASON_REQUIRED",
      400,
      "이의 사유 코드를 선택해 주세요.",
    ],
    [
      "COMPLAINT_APPEAL_REASON_FORBIDDEN",
      400,
      "확인 응답에는 이의 사유를 넣을 수 없습니다.",
    ],
    ["COMPLAINT_PERIOD_INVALID", 400, "조회 기간은 31일 이내여야 합니다."],
    [
      "COMPLAINT_PAGE_LIMIT_INVALID",
      400,
      "page size가 허용 범위를 벗어났습니다.",
    ],
    ["INVALID_COMPLAINT_CURSOR", 400, "컴플레인 cursor가 올바르지 않습니다."],
    ["INVALID_COMPLAINT_REWORK", 400, "재작업 요청이 올바르지 않습니다."],
    ["COMPLAINT_COMPENSATION_AMOUNT_INVALID", 400, "보상액 범위를 확인해 주세요."],
    [
      "COMPLAINT_SOURCE_NOT_APPROVED",
      409,
      "승인된 원 청소 수익만 컴플레인에 연결할 수 있습니다.",
    ],
    [
      "COMPLAINT_RESPONSE_REQUIRED",
      409,
      "담당 메이드의 확인 또는 이의 응답이 필요합니다.",
    ],
    [
      "COMPLAINT_APPEAL_UNRESOLVED",
      409,
      "이의 제기를 정정 판정으로 처리한 뒤 종결해 주세요.",
    ],
    [
      "COMPLAINT_RESPONSE_ALREADY_RECORDED",
      409,
      "메이드 응답은 한 번만 등록할 수 있습니다.",
    ],
    ["COMPLAINT_DECISION_REQUIRED", 409, "정정할 현재 판정이 없습니다."],
    ["COMPLAINT_REWORK_MAID_UNAVAILABLE", 409, "재작업 메이드를 배정할 수 없습니다."],
    ["COMPLAINT_REWORK_WINDOW_UNAVAILABLE", 409, "안전한 재작업 시간을 확보할 수 없습니다."],
    ["COMPLAINT_REWORK_NOT_CONFIRMED", 409, "확정된 재작업 판정이 아닙니다."],
    ["COMPLAINT_REWORK_ALREADY_MATERIALIZED", 409, "재작업이 이미 확정되었습니다."],
    ["COMPLAINT_REWORK_DECISION_STALE", 409, "재작업 판정이 변경되었습니다."],
    ["COMPLAINT_REWORK_PRESTART_FROZEN", 409, "배정된 재작업 판정은 시작 전에 변경할 수 없습니다."],
    ["RECLEAN_TEMPLATE_NOT_CONFIGURED", 409, "게시된 재청소 템플릿을 확인해 주세요."],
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
  for (const [needle, status, user] of mappings)
    if (message.includes(needle)) return new AppError(status, needle, user);
  return new AppError(
    500,
    "COMPLAINT_COMMAND_FAILED",
    "컴플레인 정보를 처리하지 못했습니다.",
  );
}
function reader(actor: Actor) {
  if (actor.role !== "admin" && actor.role !== "maid")
    throw new AppError(
      403,
      "COMPLAINT_ACCESS_REQUIRED",
      "컴플레인 조회 권한이 필요합니다.",
    );
}
function admin(actor: Actor) {
  if (actor.role !== "admin")
    throw new AppError(403, "ADMIN_REQUIRED", "관리자 권한이 필요합니다.");
}

export class SupabaseComplaintService implements ComplaintService {
  private readonly cursor: ComplaintCursorCodec;
  constructor(
    private readonly clients: SupabaseClients,
    cursorSecret: string,
  ) {
    this.cursor = new ComplaintCursorCodec(cursorSecret);
  }
  private async rpc(name: string, args: Record<string, unknown>) {
    const { data, error } = await this.clients.admin.rpc(name, args);
    if (error || data === null) throw complaintDatabaseError(error);
    return data;
  }
  async sources(actor: Actor, input: ComplaintSourceQuery) {
    admin(actor);
    const rows = await this.rpc("list_complaint_inspection_sources", {
      p_actor_profile_id: actor.profileId,
      p_session_id: templateSessionId(actor.accessToken),
      p_work_date: input.workDate,
      p_room_id: input.roomId,
      p_after_decision_id: input.afterDecisionId,
      p_limit: input.limit,
    });
    const page = complaintSourcePage(rows, input);
    if (!page) throw complaintDatabaseError(null);
    return page;
  }
  async list(actor: Actor, input: ComplaintListInput) {
    reader(actor);
    const scope = complaintCursorScope(actor, {
      kind: "list",
      from: input.from,
      to: input.to,
    });
    const pos = input.cursor ? this.cursor.decode(input.cursor, scope) : null;
    if (pos && "eventId" in pos)
      throw complaintDatabaseError({ message: "INVALID_COMPLAINT_CURSOR" });
    const page = object(
      await this.rpc("list_complaint_cases_page", {
        p_actor_profile_id: actor.profileId,
        p_from: input.from,
        p_to: input.to,
        p_after_received_at: pos?.receivedAt ?? null,
        p_after_id: pos?.complaintId ?? null,
        p_limit: input.limit ?? COMPLAINT_PAGE_DEFAULT,
      }),
    );
    if (!Array.isArray(page.complaints)) throw complaintDatabaseError(null);
    const complaints = page.complaints.map(row => complaintProjection(row, actor.role));
    const more = boolean(page.hasMore);
    const lastAt = nullableTimestamp(page.lastReceivedAt);
    const lastId = nullableUuid(page.lastId);
    if (more && (!lastAt || !lastId)) throw complaintDatabaseError(null);
    return {
      complaints,
      nextCursor: more
        ? this.cursor.encode(scope, {
            receivedAt: lastAt as string,
            complaintId: lastId as string,
          })
        : null,
    };
  }
  async detail(actor: Actor, id: string) {
    reader(actor);
    return complaintProjection(
      await this.rpc("get_complaint_case", {
        p_actor_profile_id: actor.profileId,
        p_complaint_id: id,
      }),
      actor.role,
    );
  }
  async history(actor: Actor, input: ComplaintHistoryInput) {
    reader(actor);
    const scope = complaintCursorScope(actor, {
      kind: "history",
      complaintId: input.complaintId,
    });
    const pos = input.cursor ? this.cursor.decode(input.cursor, scope) : null;
    if (pos && "receivedAt" in pos)
      throw complaintDatabaseError({ message: "INVALID_COMPLAINT_CURSOR" });
    const page = object(
      await this.rpc("list_complaint_history_page", {
        p_actor_profile_id: actor.profileId,
        p_complaint_id: input.complaintId,
        p_after_event_id: pos?.eventId ?? null,
        p_limit: input.limit ?? COMPLAINT_PAGE_DEFAULT,
      }),
    );
    if (!Array.isArray(page.events)) throw complaintDatabaseError(null);
    const more = boolean(page.hasMore);
    const last = page.lastEventId === null ? null : integer(page.lastEventId);
    if (more && !last) throw complaintDatabaseError(null);
    return {
      events: page.events.map(row => historyProjection(row, actor.role)),
      nextCursor: more
        ? this.cursor.encode(scope, { eventId: last as number })
        : null,
    };
  }
  private async command(
    actor: Actor,
    name: string,
    type: string,
    input: Record<string, unknown>,
    sessionId?: string,
  ) {
    const { idempotencyKey, ...payload } = input;
    const fingerprint = {
      command: type,
      actorProfileId: actor.profileId,
      ...payload,
    };
    const commandResult = object(
      await this.rpc(name, {
        p_actor_profile_id: actor.profileId,
        ...(sessionId ? { p_session_id: sessionId } : {}),
        ...Object.fromEntries(
          Object.entries(payload).map(([k, v]) => [
            `p_${k.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}`,
            v,
          ]),
        ),
        p_idempotency_key: idempotencyKey,
        p_request_hash: requestHash(fingerprint),
      }),
    );
    if (type === "complaint.manual_penalty" || type === "complaint.administrative_close")
      return complaintProjection(commandResult, actor.role);
    return complaintProjection(
      await this.rpc("get_complaint_case", {
        p_actor_profile_id: actor.profileId,
        p_complaint_id: uuid(commandResult.id),
      }),
      actor.role,
    );
  }
  async create(
    actor: Actor,
    input: ComplaintCreateInput,
  ) {
    admin(actor);
    if ("inspectionDecisionId" in input) {
      return this.command(
        actor,
        "create_inspected_complaint_case",
        "complaint.create",
        { ...input, inspectionDecisionId: input.inspectionDecisionId.toLowerCase() },
        templateSessionId(actor.accessToken),
      );
    }
    return this.command(
      actor,
      "create_complaint_case",
      "complaint.create",
      input,
    );
  }
  async createManualPenalty(actor: Actor, input: ManualMaidPenaltyInput) {
    admin(actor);
    return this.command(
      actor,
      "create_manual_maid_penalty",
      "complaint.manual_penalty",
      { ...input, maidProfileId: input.maidProfileId.toLowerCase() },
      templateSessionId(actor.accessToken),
    );
  }

  async review(actor: Actor, input: ComplaintCommand) {
    admin(actor);
    return this.command(actor, "start_complaint_review", "complaint.review", {
      ...input,
    });
  }
  async decide(actor: Actor, input: ComplaintDecisionCommand) {
    admin(actor);
    return this.command(actor, "decide_complaint_case", "complaint.decide", {
      ...input,
    });
  }
  async respond(
    actor: Actor,
    input: ComplaintCommand & {
      responseType: ComplaintResponseType;
      appealReasonCode?: ComplaintAppealReason;
    },
  ) {
    if (actor.role !== "maid")
      throw new AppError(403, "MAID_REQUIRED", "메이드만 응답할 수 있습니다.");
    return this.command(actor, "respond_to_complaint", "complaint.respond", {
      ...input,
      appealReasonCode: input.appealReasonCode ?? null,
    });
  }
  async correct(actor: Actor, input: ComplaintDecisionCommand) {
    admin(actor);
    return this.command(
      actor,
      "correct_complaint_decision",
      "complaint.correct",
      { ...input },
    );
  }
  async close(actor: Actor, input: ComplaintCommand) {
    admin(actor);
    return this.command(actor, "close_complaint_case", "complaint.close", {
      ...input,
    });
  }
  async administrativeClose(actor: Actor, input: ComplaintAdministrativeCloseCommand) {
    admin(actor);
    return this.command(
      actor,
      "administratively_close_complaint_case",
      "complaint.administrative_close",
      { ...input, complaintId: input.complaintId.toLowerCase() },
      templateSessionId(actor.accessToken),
    );
  }
  async rework(actor: Actor, input: ComplaintReworkCommand) {
    admin(actor);
    const { idempotencyKey, ...payload } = input;
    const raw = object(
      await this.rpc("materialize_complaint_rework", {
        p_actor_profile_id: actor.profileId,
        ...Object.fromEntries(
          Object.entries(payload).map(([k, v]) => [
            `p_${k.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}`,
            v,
          ]),
        ),
        p_idempotency_key: idempotencyKey,
        p_request_hash: requestHash({
          command: "complaint.materialize_rework",
          actorProfileId: actor.profileId,
          ...payload,
        }),
      }),
    );
    const assignment = object(raw.assignment);
    return {
      complaint: complaintProjection(raw.complaint, actor.role),
      reworkDecision: complaintReworkDecisionProjection({
        ...object(raw.reworkDecision),
        view: "admin",
      }),
      assignment: {
        id: uuid(assignment.id),
        cleaningTargetId: uuid(assignment.cleaningTargetId),
        maidProfileId: uuid(assignment.maidProfileId),
        sequenceNumber: integer(assignment.sequenceNumber),
        revision: integer(assignment.revision),
        serviceDate: text(assignment.serviceDate),
        availableFrom: timestamp(assignment.availableFrom),
        dueAt: nullableTimestamp(assignment.dueAt),
      },
    };
  }
}
