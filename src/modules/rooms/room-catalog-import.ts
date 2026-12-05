/** Input and result boundaries shared by both HTTP runtimes. Cell errors belong to the preview. */
export const importPreviewBytes = 256 * 1024;
export const importApplyBytes = importPreviewBytes + 128;
export const workbookMediaType =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const workbookDisposition =
  'attachment; filename="room-catalog-template.xlsx"';

const sheets = ["roomTypes", "rooms"] as const;
type Sheet = typeof sheets[number];
type Row = Record<string, unknown> & { rowNumber: number };
type Workbook = Record<Sheet, Row[]>;
const columns: Record<Sheet, ReadonlySet<string>> = {
  roomTypes: new Set([
    "rowNumber",
    "code",
    "name",
    "baseOccupancy",
    "maxOccupancy",
    "defaultDurationMinutes",
    "baseCleaningFee",
  ]),
  rooms: new Set(["rowNumber", "roomNumber", "roomTypeCode"]),
};
const rowErrors = new Set([
  "INVALID_ROW",
  "DUPLICATE_ROW",
  "DUPLICATE_TYPE_CODE",
  "DUPLICATE_ROOM_NUMBER",
  "TYPE_INACTIVE",
  "TYPE_MISMATCH",
  "TYPE_NOT_FOUND",
  "TYPE_INVALID",
  "ROOM_INACTIVE",
  "ROOM_TYPE_MISMATCH",
]);
const fingerprint = /^[a-f0-9]{64}$/;
const keyPattern = /^[A-Za-z0-9._:-]{8,128}$/;

type Rpc = (
  name: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
type HttpError = (status: number, code: string, message: string) => Error;

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function hasFields(value: Record<string, unknown>, names: readonly string[]) {
  return Object.keys(value).length === names.length &&
    names.every((name) => Object.hasOwn(value, name));
}
function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min &&
    value <= max;
}
function validCell(value: unknown) {
  if (typeof value === "string") {
    return !value.includes("\0") && !/[\uD800-\uDFFF]/u.test(value);
  }
  return value === null || typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value));
}
function workbook(value: unknown): value is Workbook {
  if (!object(value) || !hasFields(value, sheets)) return false;
  return sheets.every((sheet) => {
    const rows = value[sheet];
    return Array.isArray(rows) && rows.length <= 500 &&
      rows.every((row: unknown) =>
        object(row) && integer(row.rowNumber, 2, 1_000_000) &&
        Object.entries(row).every(([key, cell]) =>
          columns[sheet].has(key) && validCell(cell)
        )
      );
  }) && ((value.roomTypes as Row[]).length + (value.rooms as Row[]).length > 0);
}

function previewMatches(data: unknown, input: Workbook) {
  if (
    !object(data) ||
    !hasFields(data, [
      "impactFingerprint",
      "expiresAt",
      "canApply",
      "rows",
      "counts",
    ]) ||
    !object(data.counts) || !Array.isArray(data.rows)
  ) return false;
  const expected = new Map<string, number>();
  for (const sheet of sheets) {
    for (const row of input[sheet]) {
      const key = sheet + "/" + row.rowNumber;
      expected.set(key, (expected.get(key) ?? 0) + 1);
    }
  }
  const counts = { newTypes: 0, newRooms: 0, unchanged: 0, errors: 0 };
  for (const row of data.rows as unknown[]) {
    if (
      !object(row) ||
      !hasFields(row, ["sheet", "rowNumber", "status", "reasonCode"]) ||
      (row.sheet !== "roomTypes" && row.sheet !== "rooms") ||
      !integer(row.rowNumber, 2, 1_000_000)
    ) return false;
    const key = row.sheet + "/" + row.rowNumber;
    const left = expected.get(key);
    if (!left) return false;
    if (left === 1) expected.delete(key);
    else expected.set(key, left - 1);
    if (row.status === "error") {
      if (
        typeof row.reasonCode !== "string" || !rowErrors.has(row.reasonCode)
      ) return false;
      counts.errors++;
    } else {
      if (row.reasonCode !== null) return false;
      if (row.status === "new") {
        counts[row.sheet === "rooms" ? "newRooms" : "newTypes"]++;
      } else if (row.status === "unchanged") counts.unchanged++;
      else return false;
    }
  }
  const summary = data.counts;
  if (
    expected.size || !hasFields(summary, Object.keys(counts)) ||
    Object.entries(counts).some(([key, count]) => summary[key] !== count) ||
    data.canApply !== (counts.errors === 0)
  ) return false;
  if (!data.canApply) {
    return data.impactFingerprint === null && data.expiresAt === null;
  }
  return typeof data.impactFingerprint === "string" &&
    fingerprint.test(data.impactFingerprint) &&
    typeof data.expiresAt === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
      data.expiresAt,
    ) &&
    Number.isFinite(Date.parse(data.expiresAt));
}

export function importDatabaseError(error: HttpError, code?: string) {
  switch (code) {
    case "INVALID_ROOM_IMPORT":
      return error(
        400,
        code,
        "객실 일괄 등록 데이터와 행 번호를 확인해 주세요.",
      );
    case "SESSION_REVOKED":
      return error(401, code, "세션이 만료되었습니다. 다시 로그인해 주세요.");
    case "PASSWORD_CHANGE_REQUIRED":
    case "ACTIVE_ACCOUNT_REQUIRED":
    case "DEVELOPER_REQUIRED":
      return error(403, code, "개발자 권한과 계정 상태를 확인해 주세요.");
    case "STALE_VERSION":
      return error(
        409,
        code,
        "객실 자료가 변경되었거나 미리보기가 만료되었습니다. 다시 미리보기해 주세요.",
      );
    case "IDEMPOTENCY_KEY_CONFLICT":
    case "IDEMPOTENCY_KEY_REUSED":
      return error(409, code, "이미 다른 요청에 사용한 Idempotency-Key입니다.");
    default:
      return error(
        500,
        "DEVELOPER_ROOM_CATALOG_FAILED",
        "객실 일괄 등록 결과를 확인하지 못했습니다.",
      );
  }
}

export class RoomCatalogImportService {
  constructor(
    private readonly rpc: Rpc,
    private readonly hash: (value: unknown) => string | Promise<string>,
    private readonly error: HttpError,
  ) {}

  async preview(profileId: string, sessionId: string, body: unknown) {
    if (!workbook(body)) {
      throw importDatabaseError(this.error, "INVALID_ROOM_IMPORT");
    }
    const { data, error } = await this.rpc(
      "preview_developer_room_catalog_import",
      {
        p_actor_profile_id: profileId,
        p_session_id: sessionId,
        p_workbook: body,
      },
    );
    if (error) throw importDatabaseError(this.error, error.message);
    if (!previewMatches(data, body)) throw importDatabaseError(this.error);
    return { preview: data };
  }

  async apply(
    profileId: string,
    sessionId: string,
    body: unknown,
    key: unknown,
  ) {
    if (!object(body)) {
      throw importDatabaseError(this.error, "INVALID_ROOM_IMPORT");
    }
    const { impactFingerprint, ...input } = body;
    if (
      typeof impactFingerprint !== "string" ||
      !fingerprint.test(impactFingerprint) || !workbook(input)
    ) {
      throw importDatabaseError(this.error, "INVALID_ROOM_IMPORT");
    }
    if (typeof key !== "string" || !keyPattern.test(key)) {
      throw this.error(
        400,
        "VALIDATION_ERROR",
        "유효한 Idempotency-Key 헤더가 필요합니다.",
      );
    }
    const { data, error } = await this.rpc(
      "apply_developer_room_catalog_import",
      {
        p_actor_profile_id: profileId,
        p_session_id: sessionId,
        p_impact_fingerprint: impactFingerprint,
        p_workbook: input,
        p_idempotency_key: key,
        p_request_hash: await this.hash({
          command: "developer.room_catalog.import",
          impactFingerprint,
          workbook: input,
        }),
      },
    );
    if (error) throw importDatabaseError(this.error, error.message);
    if (
      !object(data) ||
      !hasFields(data, ["createdTypes", "createdRooms", "skippedRows"]) ||
      !integer(data.createdTypes, 0, input.roomTypes.length) ||
      !integer(data.createdRooms, 0, input.rooms.length) ||
      !integer(data.skippedRows, 0, 1000) ||
      data.createdTypes + data.createdRooms + data.skippedRows !==
        input.roomTypes.length + input.rooms.length
    ) throw importDatabaseError(this.error);
    return { result: data };
  }
}
