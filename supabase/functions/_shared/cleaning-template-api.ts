import { idempotencyKey, readJsonBody } from "./account-api.ts";
import {
  type EdgeActor,
  type EdgeClients,
  EdgeError,
  requireBusinessAdmin,
  requirePasswordChanged,
  verifiedRequestSessionId,
} from "./runtime.ts";

const roomTypeCodes = [
  "standard",
  "premium",
  "oceanPremium",
  "oceanFamily",
] as const;
type RoomTypeCode = string;
const catalogCode = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const currentSlotCounts: Record<RoomTypeCode, number> = {
  standard: 9,
  premium: 10,
  oceanPremium: 12,
  oceanFamily: 14,
};
const legacyV7SlotCounts: Record<RoomTypeCode, number> = {
  standard: 10,
  premium: 11,
  oceanPremium: 13,
  oceanFamily: 15,
};
const slotKeys = [
  "slotKey",
  "displayOrder",
  "required",
  "label",
  "maxPhotos",
  "description",
  "section",
  "instanceKey",
];
const publishedKeys = [
  "id",
  "version",
  "status",
  "durationMinutes",
  "slots",
  "publishedAt",
  "createdAt",
];
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const timestampPattern =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|([+-])(\d{2}):(\d{2}))$/;

function isStrictRfc3339(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = timestampPattern.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [
    31,
    leapYear ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  const offsetHour = match[10] === undefined ? 0 : Number(match[10]);
  const offsetMinute = match[11] === undefined ? 0 : Number(match[11]);
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 &&
    day <= (daysInMonth[month - 1] ?? 0) && hour <= 23 && minute <= 59 &&
    second <= 59 && offsetHour <= 23 && offsetMinute <= 59 &&
    Number.isFinite(Date.parse(value));
}

function invalid(code = "INVALID_CLEANING_TEMPLATE"): never {
  throw new EdgeError(
    400,
    code,
    "청소 템플릿 입력값과 사진 슬롯을 확인해 주세요.",
  );
}

function adminOnly(actor: EdgeActor): void {
  requirePasswordChanged(actor);
  requireBusinessAdmin(actor);
}

function boundedText(value: unknown, maximum: number): string {
  if (typeof value !== "string") invalid("INVALID_CLEANING_TEMPLATE_SLOTS");
  const normalized = value.trim();
  if (normalized.length < 1 || normalized.length > maximum) {
    invalid("INVALID_CLEANING_TEMPLATE_SLOTS");
  }
  return normalized;
}

function hasExactKeys(
  row: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  return Object.keys(row).length === expected.length &&
    expected.every((key) => Object.hasOwn(row, key));
}

function normalizeSlots(
  value: unknown,
  roomTypeCode: RoomTypeCode,
  version = 9,
) {
  if (!Array.isArray(value)) {
    invalid("INVALID_CLEANING_TEMPLATE_SLOTS");
  }
  const metadataCount =
    value.filter((raw) =>
      raw !== null && typeof raw === "object" && !Array.isArray(raw) &&
      Object.hasOwn(raw, "maxPhotos")
    ).length;
  if (metadataCount !== 0 && metadataCount !== value.length) {
    invalid("INVALID_CLEANING_TEMPLATE_SLOTS");
  }
  const usesAContract = version >= 8 && metadataCount === value.length;
  // #382: validate the roles after sorting; no role must appear first on the wire.
  const usesFlatContract = version >= 9 && value.length === 3;
  if (
    (version < 8 && metadataCount > 0) ||
    (!usesFlatContract && value.length !== (
          usesAContract
            ? currentSlotCounts[roomTypeCode]
            : legacyV7SlotCounts[roomTypeCode]
        ))
  ) invalid("INVALID_CLEANING_TEMPLATE_SLOTS");
  const keys = new Set<string>();
  const orders = new Set<number>();
  const slots = value.map((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      invalid("INVALID_CLEANING_TEMPLATE_SLOTS");
    }
    const row = raw as Record<string, unknown>;
    if (
      Object.keys(row).some((key) => !slotKeys.includes(key)) ||
      ![
        "slotKey",
        "displayOrder",
        "required",
        "label",
        ...(usesAContract ? ["maxPhotos"] : []),
      ].every((key) => Object.hasOwn(row, key)) ||
      typeof row.slotKey !== "string" ||
      !/^[a-z][a-z0-9-]{0,79}$/.test(row.slotKey) ||
      !Number.isSafeInteger(row.displayOrder) ||
      (row.displayOrder as number) < 0 ||
      (row.displayOrder as number) > 99 || typeof row.required !== "boolean" ||
      (row.maxPhotos !== undefined && (
        !Number.isSafeInteger(row.maxPhotos) ||
        (row.maxPhotos as number) < 1 || (row.maxPhotos as number) > 20
      )) ||
      (row.instanceKey !== undefined && (
        typeof row.instanceKey !== "string" ||
        !/^[a-z][a-z0-9-]{0,79}$/.test(row.instanceKey)
      ))
    ) invalid("INVALID_CLEANING_TEMPLATE_SLOTS");
    if (keys.has(row.slotKey) || orders.has(row.displayOrder as number)) {
      invalid("INVALID_CLEANING_TEMPLATE_SLOTS");
    }
    keys.add(row.slotKey);
    orders.add(row.displayOrder as number);
    return {
      slotKey: row.slotKey,
      displayOrder: row.displayOrder as number,
      required: row.required,
      label: boundedText(row.label, 80),
      ...(row.maxPhotos !== undefined
        ? { maxPhotos: row.maxPhotos as number }
        : {}),
      ...(row.description !== undefined
        ? { description: boundedText(row.description, 200) }
        : {}),
      ...(row.section !== undefined
        ? { section: boundedText(row.section, 80) }
        : {}),
      ...(row.instanceKey !== undefined
        ? { instanceKey: row.instanceKey }
        : {}),
    };
  }).sort((left, right) =>
    left.displayOrder - right.displayOrder ||
    left.slotKey.localeCompare(right.slotKey)
  );
  if (slots.some((slot, index) => slot.displayOrder !== index)) {
    invalid("INVALID_CLEANING_TEMPLATE_SLOTS");
  }
  if (usesFlatContract) {
    if (
      !Object.hasOwn(currentSlotCounts, roomTypeCode) &&
      (!slots[0]?.description ||
        slots.some((slot, index) =>
          slot.label !== ["청소 사진", "폭탄방 증빙", "특이사항 증빙"][index] ||
          slot.section !== undefined || slot.instanceKey !== undefined
        ))
    ) {
      invalid("INVALID_CLEANING_TEMPLATE_SLOTS");
    }
    if (
      !["cleaning-proof", "bomb-proof", "issue-proof"].every((key, index) =>
        slots[index]?.slotKey === key &&
        slots[index]?.required === (index === 0) &&
        slots[index]?.maxPhotos === (index === 0 ? 20 : 10)
      )
    ) invalid("INVALID_CLEANING_TEMPLATE_SLOTS");
    return slots;
  }
  if (
    slots.filter((slot) => slot.required).length !== slots.length - 1 ||
    slots.filter((slot) => slot.slotKey === "tv-on" && slot.required).length !==
      1
  ) {
    invalid("INVALID_CLEANING_TEMPLATE_SLOTS");
  }
  if (
    usesAContract && (
      slots.some((slot) => slot.slotKey === "entry-number") ||
      slots.filter((slot) => slot.slotKey === "entry-storage" && slot.required)
          .length !== 1 ||
      slots.filter((slot) =>
          slot.slotKey === "extra-proof" && !slot.required &&
          slot.displayOrder === slots.length - 1 && slot.maxPhotos === 10
        ).length !== 1 ||
      slots.some((slot) =>
        slot.slotKey !== "extra-proof" && slot.maxPhotos !== 1
      )
    )
  ) invalid("INVALID_CLEANING_TEMPLATE_SLOTS");
  return slots;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [key, canonicalize(nested)]),
    );
  }
  return value;
}

async function requestHash(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(canonicalize(value))),
  );
  return [...new Uint8Array(digest)].map((byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

function publishedProjection(value: unknown, roomTypeCode: RoomTypeCode) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw templateDatabaseError(null);
  }
  const row = value as Record<string, unknown>;
  if (
    !hasExactKeys(row, publishedKeys) || typeof row.id !== "string" ||
    !uuidPattern.test(row.id) ||
    !Number.isSafeInteger(row.version) || (row.version as number) < 7 ||
    (row.version as number) > 2_147_483_647 ||
    row.status !== "published" ||
    (row.durationMinutes !== null && (
      !Number.isSafeInteger(row.durationMinutes) ||
      (row.durationMinutes as number) < 1 ||
      (row.durationMinutes as number) > 10_080
    )) ||
    !isStrictRfc3339(row.publishedAt) ||
    !isStrictRfc3339(row.createdAt)
  ) {
    throw templateDatabaseError(null);
  }
  let slots: ReturnType<typeof normalizeSlots>;
  try {
    slots = normalizeSlots(row.slots, roomTypeCode, row.version as number);
  } catch {
    throw templateDatabaseError(null);
  }
  const rawSlots = row.slots as Array<Record<string, unknown>>;
  if (
    rawSlots.some((slot, index) =>
      slot.displayOrder !== index ||
      ["label", "description", "section"].some((key) =>
        slot[key] !== undefined && (slot[key] as string).trim() !== slot[key]
      )
    )
  ) {
    throw templateDatabaseError(null);
  }
  return {
    id: row.id,
    version: row.version,
    status: row.status,
    durationMinutes: row.durationMinutes,
    slots,
    publishedAt: row.publishedAt,
    createdAt: row.createdAt,
  };
}

function catalogProjection(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw templateDatabaseError(null);
  }
  const row = value as Record<string, unknown>;
  if (
    !hasExactKeys(row, ["cleaningKind", "roomTypes"]) ||
    row.cleaningKind !== "checkout" ||
    !Array.isArray(row.roomTypes) || row.roomTypes.length < 4
  ) {
    throw templateDatabaseError(null);
  }
  const seen = new Set<string>();
  return {
    cleaningKind: row.cleaningKind,
    roomTypes: row.roomTypes.map((item, index) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw templateDatabaseError(null);
      }
      const room = item as Record<string, unknown>;
      const roomTypeCode = room.roomTypeCode;
      if (
        typeof roomTypeCode !== "string" || !catalogCode.test(roomTypeCode) ||
        seen.has(roomTypeCode) ||
        (index < roomTypeCodes.length &&
          roomTypeCodes[index] !== roomTypeCode) ||
        !hasExactKeys(room, [
          "roomTypeCode",
          "roomTypeName",
          "cleaningKind",
          "configured",
          "expectedVersion",
          "currentPublished",
        ]) ||
        typeof room.roomTypeName !== "string" ||
        room.roomTypeName.length < 1 || room.cleaningKind !== "checkout" ||
        typeof room.configured !== "boolean" ||
        !Number.isSafeInteger(room.expectedVersion) ||
        (room.expectedVersion as number) < 0 ||
        (room.expectedVersion as number) > 2_147_483_647
      ) throw templateDatabaseError(null);
      seen.add(roomTypeCode);
      const currentPublished = room.currentPublished === null
        ? null
        : publishedProjection(room.currentPublished, roomTypeCode);
      if (
        room.configured !== (currentPublished !== null) ||
        room.expectedVersion !== (currentPublished?.version ?? 0)
      ) throw templateDatabaseError(null);
      return {
        roomTypeCode,
        roomTypeName: room.roomTypeName,
        cleaningKind: room.cleaningKind,
        configured: room.configured,
        expectedVersion: room.expectedVersion,
        currentPublished,
      };
    }),
  };
}

export async function cleaningTemplates(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
) {
  adminOnly(actor);
  const url = new URL(request.url);
  if (request.method === "GET") {
    const entries = [...url.searchParams.entries()];
    if (
      entries.length !== 1 || entries[0]?.[0] !== "cleaningKind" ||
      entries[0]?.[1] !== "checkout"
    ) {
      invalid();
    }
    const { data, error } = await clients.admin.rpc(
      "list_checkout_cleaning_templates",
      {
        p_actor_profile_id: actor.profileId,
        p_session_id: verifiedRequestSessionId(request),
      },
    );
    if (error || !data) throw templateDatabaseError(error);
    return catalogProjection(data);
  }
  if (url.search) invalid();
  const body = await readJsonBody(request);
  const allowedKeys = [
    "roomTypeCode",
    "cleaningKind",
    "expectedVersion",
    "durationMinutes",
    "slots",
  ];
  if (
    Object.keys(body).some((key) => !allowedKeys.includes(key)) ||
    ["roomTypeCode", "cleaningKind", "expectedVersion", "slots"].some((key) =>
      !Object.hasOwn(body, key)
    ) ||
    typeof body.roomTypeCode !== "string" ||
    !catalogCode.test(body.roomTypeCode) ||
    body.cleaningKind !== "checkout" ||
    !Number.isSafeInteger(body.expectedVersion) ||
    (body.expectedVersion as number) < 0 ||
    (body.expectedVersion as number) > 2_147_483_647 ||
    (body.durationMinutes !== undefined && body.durationMinutes !== null && (
      !Number.isSafeInteger(body.durationMinutes) ||
      (body.durationMinutes as number) < 1 ||
      (body.durationMinutes as number) > 10_080
    ))
  ) {
    invalid();
  }
  const roomTypeCode = body.roomTypeCode as RoomTypeCode;
  const legacyReplayCandidate = Array.isArray(body.slots) &&
    body.slots.length === legacyV7SlotCounts[roomTypeCode] &&
    body.slots.every((slot) =>
      typeof slot === "object" && slot !== null && !Array.isArray(slot) &&
      !Object.hasOwn(slot, "maxPhotos")
    );
  // Fresh v7-shaped commands are rejected by the v8-only database publisher.
  // Passing the exact historical shape through keeps completed v7 receipts replayable.
  const slots = normalizeSlots(
    body.slots,
    roomTypeCode,
    legacyReplayCandidate ? 7 : 9,
  );
  const durationMinutes = body.durationMinutes ?? null;
  const fingerprint = {
    command: "cleaning_template.publish_checkout",
    roomTypeCode,
    cleaningKind: "checkout",
    expectedVersion: body.expectedVersion,
    durationMinutes,
    slots,
  };
  const { data, error } = await clients.admin.rpc(
    "publish_checkout_cleaning_template",
    {
      p_actor_profile_id: actor.profileId,
      p_session_id: verifiedRequestSessionId(request),
      p_room_type_code: roomTypeCode,
      p_expected_version: body.expectedVersion,
      p_duration_minutes: durationMinutes,
      p_slots: slots,
      p_idempotency_key: idempotencyKey(request),
      p_request_hash: await requestHash(fingerprint),
    },
  );
  if (error || !data) throw templateDatabaseError(error);
  return publishedProjection(data, roomTypeCode);
}

export function templateDatabaseError(
  error: { message?: string } | null,
): EdgeError {
  const code = error?.message;
  const statuses: Record<string, number> = {
    SESSION_REVOKED: 401,
    ADMIN_REQUIRED: 403,
    ROOM_TYPE_NOT_FOUND: 404,
    ACTIVE_ACCOUNT_REQUIRED: 403,
    PASSWORD_CHANGE_REQUIRED: 403,
    INVALID_CLEANING_TEMPLATE: 400,
    INVALID_CLEANING_TEMPLATE_SLOTS: 400,
    CLEANING_TEMPLATE_VERSION_CONFLICT: 409,
    IDEMPOTENCY_KEY_REUSED: 409,
    IDEMPOTENCY_KEY_CONFLICT: 409,
    IDEMPOTENCY_CONFLICT: 409,
  };
  return code && Object.hasOwn(statuses, code)
    ? new EdgeError(statuses[code], code, "청소 템플릿 설정을 확인해 주세요.")
    : new EdgeError(
      500,
      "CLEANING_TEMPLATE_COMMAND_FAILED",
      "청소 템플릿 요청을 완료하지 못했습니다.",
    );
}
