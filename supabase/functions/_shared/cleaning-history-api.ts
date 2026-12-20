import { historyMetadata } from "../../../src/modules/submissions/history-commands.ts";
import {
  type EdgeActor,
  type EdgeClients,
  EdgeError,
  requirePasswordChanged,
  verifiedRequestSessionId,
} from "./runtime.ts";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const timePattern =
  /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)$/;

function invalid(code = "INVALID_CLEANING_HISTORY_QUERY"): never {
  throw new EdgeError(400, code, "청소 이력 조회 조건이 올바르지 않습니다.");
}
function validDate(value: string): boolean {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === value;
}
function validTime(value: unknown): value is string {
  return typeof value === "string" && timePattern.test(value) &&
    validDate(value.slice(0, 10)) && Number.isFinite(Date.parse(value));
}
function historyDates(params: URLSearchParams) {
  const date = params.get("date");
  const fromDate = params.get("fromDate");
  const toDate = params.get("toDate");
  if (date !== null) {
    if (!validDate(date) || fromDate !== null || toDate !== null) invalid();
  } else {
    if (!fromDate || !toDate || !validDate(fromDate) || !validDate(toDate)) {
      invalid();
    }
    const spanDays = (Date.parse(toDate) - Date.parse(fromDate)) / 86_400_000;
    if (spanDays < 0 || spanDays >= 31) invalid();
  }
  return { date, fromDate, toDate };
}
function filterText(value: string | null, maxLength: number): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) invalid();
  return trimmed;
}
function encode(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(
    /=+$/g,
    "",
  );
}
function decode(value: string): Record<string, unknown> {
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(
      normalized + "=".repeat((4 - normalized.length % 4) % 4),
    );
    const parsed = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0))),
    );
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error();
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new EdgeError(
      400,
      "INVALID_CLEANING_HISTORY_CURSOR",
      "청소 이력 cursor가 올바르지 않습니다.",
    );
  }
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw dbError(null);
  }
  return value as Record<string, unknown>;
}
function text(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") throw dbError(null);
  return value;
}
function number(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw dbError(null);
  }
  return value;
}
function item(value: unknown): Record<string, unknown> {
  const row = object(value);
  const attemptId = text(row.attemptId), targetId = text(row.cleaningTargetId);
  const performerId = text(row.performerProfileId),
    completed = text(row.fieldCompletedAt);
  if (
    !attemptId || !uuidPattern.test(attemptId) || !targetId ||
    !uuidPattern.test(targetId) ||
    !performerId || !uuidPattern.test(performerId) || !completed ||
    !validTime(completed)
  ) throw dbError(null);
  return {
    submissionId: text(row.submissionId),
    ...historyMetadata(row, () => dbError(null)),
    ...(row.submissionVersion !== undefined
      ? { submissionVersion: number(row.submissionVersion) }
      : {}),
    ...(row.currentRevision !== undefined
      ? { currentRevision: number(row.currentRevision) }
      : {}),
    attemptId: attemptId.toLowerCase(),
    cleaningTargetId: targetId.toLowerCase(),
    roomId: text(row.roomId),
    roomNumber: text(row.roomNumber),
    roomTypeCode: text(row.roomTypeCode),
    roomTypeName: text(row.roomTypeName),
    performerProfileId: performerId.toLowerCase(),
    performerDisplayName: text(row.performerDisplayName),
    cleaningKind: text(row.cleaningKind),
    originalServiceDate: text(row.originalServiceDate),
    serviceDate: text(row.serviceDate),
    startedAt: text(row.startedAt),
    fieldCompletedAt: completed,
    submittedAt: text(row.submittedAt),
    inspectionStatus: text(row.inspectionStatus),
    decidedAt: text(row.decidedAt),
    photoCount: number(row.photoCount),
    mediaAvailability: text(row.mediaAvailability),
    expiresAt: text(row.expiresAt),
    baseFeeSnapshot: number(row.baseFeeSnapshot),
    earningTotalAmount: number(row.earningTotalAmount),
  };
}
function dbError(error: { message?: string } | null): EdgeError {
  if (error?.message === "CLEANING_HISTORY_MAID_SCOPE_REQUIRED") {
    return new EdgeError(
      403,
      error.message,
      "메이드는 본인 청소 이력만 조회할 수 있습니다.",
    );
  }
  if (
    error?.message === "CLEANING_HISTORY_ACCESS_REQUIRED" ||
    error?.message === "ACTIVE_SESSION_REQUIRED"
  ) {
    return new EdgeError(
      403,
      error.message,
      "청소 이력 조회 권한이 필요합니다.",
    );
  }
  if (error?.message === "INVALID_CLEANING_HISTORY_QUERY") {
    return new EdgeError(
      400,
      error.message,
      "청소 이력 조회 조건이 올바르지 않습니다.",
    );
  }
  return new EdgeError(
    500,
    "CLEANING_HISTORY_QUERY_FAILED",
    "청소 이력을 조회하지 못했습니다.",
  );
}

export async function listCleaningHistory(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
): Promise<Record<string, unknown>> {
  requirePasswordChanged(actor);
  if (actor.role !== "admin" && actor.role !== "maid") {
    throw new EdgeError(
      403,
      "CLEANING_HISTORY_ACCESS_REQUIRED",
      "청소 이력 조회 권한이 필요합니다.",
    );
  }
  const params = new URL(request.url).searchParams;
  const allowed = [
    "date",
    "fromDate",
    "toDate",
    "maidProfileId",
    "query",
    "roomNumber",
    "roomTypeCode",
    "cleaningKind",
    "limit",
    "cursor",
  ];
  for (const key of params.keys()) {
    if (!allowed.includes(key) || params.getAll(key).length !== 1) invalid();
  }
  const { date, fromDate, toDate } = historyDates(params);
  const maid = params.get("maidProfileId")?.toLowerCase() ?? null;
  if (maid !== null && !uuidPattern.test(maid)) invalid();
  const query = filterText(params.get("query"), 80);
  const roomNumber = filterText(params.get("roomNumber"), 40);
  const roomTypeCode = filterText(params.get("roomTypeCode"), 40);
  const cleaningKind = params.get("cleaningKind");
  if (
    cleaningKind !== null &&
    !["checkout", "stayover", "additional", "reclean"].includes(cleaningKind)
  ) invalid();
  const rawLimit = params.get("limit") ?? "50", limit = Number(rawLimit);
  if (
    !/^[1-9]\d*$/.test(rawLimit) || !Number.isSafeInteger(limit) || limit > 100
  ) invalid();
  const search = fromDate !== null || roomNumber !== null ||
    roomTypeCode !== null || cleaningKind !== null;
  const actorId = actor.profileId.toLowerCase();
  const cursorScope = search
    ? "v2:" + JSON.stringify([
      actorId,
      date,
      fromDate,
      toDate,
      maid,
      query,
      roomNumber,
      roomTypeCode,
      cleaningKind,
    ])
    : [actorId, date, maid ?? "", query ?? ""].join("|");
  const rawCursor = params.get("cursor");
  let cursor: Record<string, unknown> | null = null;
  if (rawCursor !== null) {
    if (rawCursor.length < 1 || rawCursor.length > (search ? 4096 : 1024)) {
      invalid("INVALID_CLEANING_HISTORY_CURSOR");
    }
    cursor = decode(rawCursor);
    if (
      cursor.scope !== cursorScope ||
      !validTime(cursor.fieldCompletedAt) ||
      typeof cursor.attemptId !== "string" ||
      !uuidPattern.test(cursor.attemptId)
    ) invalid("INVALID_CLEANING_HISTORY_CURSOR");
  }
  const args = {
    p_actor_profile_id: actor.profileId,
    p_session_id: verifiedRequestSessionId(request),
    p_date: date ?? toDate,
    p_maid_profile_id: maid,
    p_query: query,
    p_limit: limit,
    p_cursor_field_completed_at: cursor?.fieldCompletedAt ?? null,
    p_cursor_attempt_id: typeof cursor?.attemptId === "string"
      ? cursor.attemptId.toLowerCase()
      : null,
  };
  const { data, error } = search
    ? await clients.admin.rpc("search_cleaning_history", {
      ...args,
      p_from_date: fromDate,
      p_room_number: roomNumber,
      p_room_type_code: roomTypeCode,
      p_cleaning_kind: cleaningKind,
    })
    : await clients.admin.rpc("list_cleaning_history", args);
  if (error || !data) throw dbError(error);
  const page = object(data);
  if (!Array.isArray(page.items)) throw dbError(null);
  const next = page.nextCursor === null ? null : object(page.nextCursor);
  if (
    next && (!validTime(next.fieldCompletedAt) ||
      typeof next.attemptId !== "string" || !uuidPattern.test(next.attemptId))
  ) throw dbError(null);
  return {
    date: text(page.date),
    fromDate: text(page.fromDate),
    toDate: text(page.toDate),
    items: page.items.map(item),
    nextCursor: next === null ? null : encode({
      fieldCompletedAt: next.fieldCompletedAt,
      attemptId: next.attemptId,
      scope: cursorScope,
    }),
  };
}

export async function getCleaningHistorySubmission(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
  submissionId: string,
): Promise<Record<string, unknown>> {
  requirePasswordChanged(actor);
  if (actor.role !== "admin" && actor.role !== "maid") {
    throw dbError({ message: "CLEANING_HISTORY_ACCESS_REQUIRED" });
  }
  if (!uuidPattern.test(submissionId) || new URL(request.url).search) invalid();
  const { data, error } = await clients.admin.rpc(
    "get_cleaning_history_submission",
    {
      p_actor_profile_id: actor.profileId,
      p_session_id: verifiedRequestSessionId(request),
      p_submission_id: submissionId.toLowerCase(),
    },
  );
  if (error || !data) throw dbError(error);
  return { submission: object(data) };
}
