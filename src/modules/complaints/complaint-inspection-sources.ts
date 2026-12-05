const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const timestampPattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export interface ComplaintSourceQuery {
  workDate: string;
  roomId: string | null;
  afterDecisionId: string | null;
  limit: number;
}

export function parseComplaintSourceQuery(
  params: URLSearchParams,
): ComplaintSourceQuery | null {
  for (const name of params.keys()) {
    if (
      !["workDate", "roomId", "afterDecisionId", "limit"].includes(name) ||
      params.getAll(name).length !== 1
    ) return null;
  }
  const workDate = params.get("workDate");
  if (
    !workDate || !/^\d{4}-\d{2}-\d{2}$/.test(workDate) ||
    workDate.startsWith("0000")
  ) return null;
  const date = new Date(workDate + "T00:00:00Z");
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== workDate
  ) return null;
  const roomId = params.get("roomId"),
    afterDecisionId = params.get("afterDecisionId");
  if (
    (roomId !== null && !uuidPattern.test(roomId)) ||
    (afterDecisionId !== null && !uuidPattern.test(afterDecisionId))
  ) return null;
  const rawLimit = params.get("limit") ?? "40";
  if (!/^[1-9]\d{0,2}$/.test(rawLimit) || Number(rawLimit) > 100) return null;
  return {
    workDate,
    roomId: roomId?.toLowerCase() ?? null,
    afterDecisionId: afterDecisionId?.toLowerCase() ?? null,
    limit: Number(rawLimit),
  };
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

export function complaintSourcePage(
  rows: unknown,
  query: ComplaintSourceQuery,
) {
  if (!Array.isArray(rows) || rows.length > query.limit + 1) return null;
  const items = [];
  let previousId = query.afterDecisionId;
  for (const raw of rows) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const row = raw as Record<string, unknown>;
    if (
      !isUuid(row.inspectionDecisionId) || !isUuid(row.submissionId) ||
      !isUuid(row.roomId) || !isUuid(row.maidProfileId) ||
      typeof row.roomNumber !== "string" || !row.roomNumber.length ||
      row.workDate !== query.workDate ||
      (row.inspectionOutcome !== "approved" &&
        row.inspectionOutcome !== "rejected") ||
      (row.sourceKind !== "original" &&
        row.sourceKind !== "inspection_reclean" &&
        row.sourceKind !== "complaint_reclean") ||
      typeof row.decidedAt !== "string" ||
      !timestampPattern.test(row.decidedAt) ||
      !Number.isFinite(Date.parse(row.decidedAt))
    ) return null;
    const inspectionDecisionId = row.inspectionDecisionId.toLowerCase();
    const roomId = row.roomId.toLowerCase();
    if (
      (query.roomId && roomId !== query.roomId) ||
      (previousId && inspectionDecisionId <= previousId)
    ) return null;
    previousId = inspectionDecisionId;
    items.push({
      inspectionDecisionId,
      submissionId: row.submissionId.toLowerCase(),
      roomId,
      roomNumber: row.roomNumber,
      maidProfileId: row.maidProfileId.toLowerCase(),
      workDate: query.workDate,
      inspectionOutcome: row.inspectionOutcome,
      sourceKind: row.sourceKind,
      decidedAt: row.decidedAt,
    });
  }
  const hasMore = items.length > query.limit;
  if (hasMore) items.pop();
  return {
    items,
    nextAfterDecisionId: hasMore ? items.at(-1)!.inspectionDecisionId : null,
  };
}
