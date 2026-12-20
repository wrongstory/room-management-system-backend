export type HistoryAction = "revisions" | "pay-adjustments";
type Fields = Record<string, unknown>;
type Fail = (status: number, code: string, message: string) => Error;

export const historyCommandErrors = {
  ACTIVE_SESSION_REQUIRED: 403,
  CLEANING_REVISION_ACCESS_REQUIRED: 403,
  CLEANING_REVISION_CLOSED: 409,
  INVALID_CLEANING_REVISION: 400,
  INVALID_CLEANING_PAY_QUERY: 400,
  CLEANING_PAY_SOURCE_NOT_FOUND: 404,
  CLEANING_PAY_STALE: 409,
  CLEANING_PAY_UNCHANGED: 409,
  CLEANING_BONUS_UNAVAILABLE: 409,
  PAYROLL_SOURCE_PAYMENT_UNCERTAIN: 409,
  PAYROLL_PRIOR_LATE_EARNING_PENDING: 409,
  PHOTO_MEDIA_UNAVAILABLE: 409,
  PAYROLL_AMOUNT_LIMIT_EXCEEDED: 409,
};

function record(value: unknown): value is Fields {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function exact(value: unknown, keys: string[]): value is Fields {
  return record(value) && Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key));
}
function whole(value: unknown): value is number {
  return nonNegative(value) && value <= 2_147_483_647;
}
function nonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function revision(value: unknown): value is number {
  return nonNegative(value) && value >= 1;
}
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function revisionArgs(body: unknown, fail: Fail) {
  const invalid = () =>
    fail(
      400,
      "INVALID_CLEANING_REVISION",
      "수정할 청소 기록과 증빙을 확인해 주세요.",
    );
  if (
    !exact(body, ["expectedRevision", "changes"]) ||
    !revision(body.expectedRevision)
  ) throw invalid();
  const changes = body.changes;
  if (
    !exact(changes, ["photoIds", "candleCount", "roomIssues", "bombReport"]) ||
    !whole(changes.candleCount) || !Array.isArray(changes.roomIssues) ||
    changes.roomIssues.length > 10
  ) throw invalid();
  const seen = new Set<string>();
  function photos(value: unknown, min: number, max: number) {
    if (!Array.isArray(value) || value.length < min || value.length > max) {
      throw invalid();
    }
    return value.map((id: unknown) => {
      if (typeof id !== "string" || !uuid.test(id)) throw invalid();
      const normalized = id.toLowerCase();
      if (seen.has(normalized)) throw invalid();
      seen.add(normalized);
      return normalized;
    });
  }
  function report(value: unknown, minPhotos: number) {
    if (
      !exact(value, ["memo", "evidencePhotoIds"]) ||
      typeof value.memo !== "string"
    ) throw invalid();
    const memo = value.memo.trim();
    if (
      !memo || [...memo].length > 500 ||
      /[\p{Cc}\p{Cs}]/u.test(value.memo.replace(/[\t\r\n]/g, ""))
    ) throw invalid();
    return {
      memo,
      evidencePhotoIds: photos(value.evidencePhotoIds, minPhotos, 10),
    };
  }
  const roomIssues = changes.roomIssues.map((item: unknown) => report(item, 0));
  if (seen.size > 10) throw invalid();
  return {
    p_expected_revision: body.expectedRevision,
    p_changes: {
      photoIds: photos(changes.photoIds, 1, 20),
      candleCount: changes.candleCount,
      roomIssues,
      bombReport: changes.bombReport === null
        ? null
        : report(changes.bombReport, 1),
    },
  };
}

function payArgs(body: unknown, fail: Fail) {
  if (
    !exact(body, [
      "expectedRevision",
      "expectedAmount",
      "expectedPayRevision",
      "kind",
      "amount",
      "reason",
    ]) ||
    !nonNegative(body.expectedPayRevision) ||
    !revision(body.expectedRevision) || !whole(body.expectedAmount) ||
    !whole(body.amount) ||
    (body.kind !== "total" && body.kind !== "bomb_bonus") ||
    typeof body.reason !== "string" || /[\p{Cc}\p{Cs}]/u.test(body.reason) ||
    !body.reason.trim() || [...body.reason.trim()].length > 200
  ) {
    throw fail(
      400,
      "INVALID_CLEANING_PAY_QUERY",
      "금액과 조정 사유를 확인해 주세요.",
    );
  }
  return {
    p_expected_revision: body.expectedRevision,
    p_expected_amount: body.expectedAmount,
    p_expected_pay_revision: body.expectedPayRevision,
    p_kind: body.kind,
    p_amount: body.amount,
    p_reason: body.reason.trim(),
  };
}

export function historyCommand(
  action: HistoryAction,
  body: unknown,
  fail: Fail,
) {
  return action === "revisions"
    ? { rpc: "revise_completed_cleaning", args: revisionArgs(body, fail) }
    : { rpc: "adjust_cleaning_submission_pay", args: payArgs(body, fail) };
}

const bonusStates = ["none", "pending", "confirmed", "declined"];
function completionFields(completion: unknown, failed: () => Error) {
  if (
    !record(completion) || !revision(completion.revision) ||
    typeof completion.editableUntil !== "string" ||
    !Number.isFinite(Date.parse(completion.editableUntil)) ||
    typeof completion.canEdit !== "boolean" ||
    typeof completion.bombReported !== "boolean"
  ) throw failed();
  return {
    revision: completion.revision,
    editableUntil: completion.editableUntil,
    canEdit: completion.canEdit,
    bombReported: completion.bombReported,
  };
}
function payFields(pay: unknown, failed: () => Error) {
  if (
    !record(pay) || !nonNegative(pay.payRevision) ||
    (pay.currentAmount !== null && !whole(pay.currentAmount)) ||
    typeof pay.bonusStatus !== "string" ||
    !bonusStates.includes(pay.bonusStatus) ||
    (pay.bonusAmount !== null && !whole(pay.bonusAmount))
  ) throw failed();
  return {
    currentAmount: pay.currentAmount,
    bonusStatus: pay.bonusStatus,
    bonusAmount: pay.bonusAmount,
    payRevision: pay.payRevision,
  };
}
export function historyMetadata(row: Fields, failed: () => Error) {
  const metadata: Fields = {};
  if (row.completion !== undefined) {
    metadata.completion = row.completion === null
      ? null
      : completionFields(row.completion, failed);
  }
  if (row.pay !== undefined) {
    metadata.pay = row.pay === null ? null : payFields(row.pay, failed);
  }
  return metadata;
}

export function historyResult(
  action: HistoryAction,
  submissionId: string,
  row: unknown,
  failed: () => Error,
) {
  if (
    !record(row) || row.submissionId !== submissionId || !revision(row.revision)
  ) throw failed();
  if (action === "revisions") {
    return { submissionId, ...completionFields(row, failed) };
  }
  if (
    (row.kind !== "total" && row.kind !== "bomb_bonus") ||
    !whole(row.previousAmount) || !whole(row.currentAmount) ||
    row.delta !== row.currentAmount - row.previousAmount ||
    (row.adjustmentId !== null &&
      (typeof row.adjustmentId !== "string" || !uuid.test(row.adjustmentId))) ||
    (row.availableWeekStart !== null &&
      (typeof row.availableWeekStart !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(row.availableWeekStart)))
  ) throw failed();
  return {
    submissionId,
    ...payFields(row, failed),
    kind: row.kind,
    revision: row.revision,
    previousAmount: row.previousAmount,
    delta: row.delta,
    adjustmentId: row.adjustmentId,
    availableWeekStart: row.availableWeekStart,
  };
}
