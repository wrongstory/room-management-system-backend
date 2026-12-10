/** A new physical observation after an audited cancellation; never a work approval. */
export const roomReadinessActions = [
  "CONFIRM_INITIAL_READINESS",
  "CONFIRM_FIELD_READINESS",
  "CREATE_ADDITIONAL_CLEANING_REQUEST",
  "PROCESS_ACTIVE_CLEANING",
  "RESOLVE_ROOM_BLOCKS",
  "REVIEW_CLEANING_HISTORY",
] as const;

export interface RoomFieldReadinessReceipt {
  roomId: string;
  roomStateVersion: number;
  confirmedAt: string;
}

export interface RoomReadinessResolution {
  roomId: string;
  roomStateVersion: number;
  evaluatedAt: string;
  initialReadinessStatus:
    | "FIRST_USE_READY"
    | "NEEDS_CONFIRMATION"
    | "CONFIRMED"
    | "NOT_APPLICABLE";
  fieldReadinessStatus: "NOT_APPLICABLE" | "NEEDS_CONFIRMATION" | "CONFIRMED";
  readinessReasonCodes: string[];
  allowedActions: Array<typeof roomReadinessActions[number]>;
  activeCleaningTargetIds: string[];
}

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const timestamp = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/
    .test(value) &&
  Number.isFinite(Date.parse(value));
const version = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isSafeInteger(value) && value > 0 && value < Number.MAX_SAFE_INTEGER;
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const stringArray = (
  value: unknown,
  validate: (item: string) => boolean,
): value is string[] =>
  Array.isArray(value) && value.length <= 100 &&
  new Set(value).size === value.length &&
  value.every((item) => typeof item === "string" && validate(item));

export function parseRoomFieldReadinessInput(value: unknown) {
  if (
    object(value) && Object.keys(value).length === 2 &&
    value.confirmed === true && version(value.expectedRoomVersion)
  ) {
    return {
      expectedRoomVersion: value.expectedRoomVersion,
      confirmed: true as const,
    };
  }
  throw new Error("ROOM_FIELD_READINESS_INVALID_INPUT");
}

export function parseRoomFieldReadinessReceipt(
  value: unknown,
  roomId: string,
  expectedVersion: number,
): RoomFieldReadinessReceipt {
  if (
    object(value) && value.roomId === roomId &&
    value.roomStateVersion === expectedVersion + 1 &&
    timestamp(value.confirmedAt)
  ) {
    return {
      roomId,
      roomStateVersion: value.roomStateVersion,
      confirmedAt: value.confirmedAt,
    };
  }
  throw new Error("ROOM_FIELD_READINESS_RESPONSE_INVALID");
}

export function parseRoomReadinessResolution(
  value: unknown,
  roomId: string,
): RoomReadinessResolution {
  if (
    !object(value) || value.roomId !== roomId ||
    !version(value.roomStateVersion) || !timestamp(value.evaluatedAt) ||
    !["FIRST_USE_READY", "NEEDS_CONFIRMATION", "CONFIRMED", "NOT_APPLICABLE"]
      .includes(value.initialReadinessStatus as string) ||
    !["NOT_APPLICABLE", "NEEDS_CONFIRMATION", "CONFIRMED"].includes(
      value.fieldReadinessStatus as string,
    ) ||
    !stringArray(
      value.readinessReasonCodes,
      (item) => /^[A-Z][A-Z0-9_]{1,79}$/.test(item),
    ) ||
    !stringArray(
      value.allowedActions,
      (item) => (roomReadinessActions as readonly string[]).includes(item),
    ) ||
    !stringArray(value.activeCleaningTargetIds, (item) => uuid.test(item))
  ) {
    throw new Error("ROOM_FIELD_READINESS_RESPONSE_INVALID");
  }
  if (
    (value.allowedActions.includes("CONFIRM_FIELD_READINESS") &&
      (value.fieldReadinessStatus !== "NEEDS_CONFIRMATION" ||
        value.initialReadinessStatus !== "NOT_APPLICABLE" ||
        value.activeCleaningTargetIds.length > 0 ||
        value.readinessReasonCodes.some((code) =>
          !["CLEANING_REQUIRED", "PIN_MISMATCH", "PIN_UNCONFIGURED"].includes(
            code,
          )
        ))) ||
    (value.allowedActions.includes("CONFIRM_INITIAL_READINESS") &&
      value.initialReadinessStatus !== "NEEDS_CONFIRMATION") ||
    (value.allowedActions.includes("PROCESS_ACTIVE_CLEANING") !==
      (value.activeCleaningTargetIds.length > 0))
  ) {
    throw new Error("ROOM_FIELD_READINESS_RESPONSE_INVALID");
  }
  return {
    roomId,
    roomStateVersion: value.roomStateVersion,
    evaluatedAt: value.evaluatedAt,
    initialReadinessStatus: value
      .initialReadinessStatus as RoomReadinessResolution[
        "initialReadinessStatus"
      ],
    fieldReadinessStatus: value
      .fieldReadinessStatus as RoomReadinessResolution["fieldReadinessStatus"],
    readinessReasonCodes: [...value.readinessReasonCodes],
    allowedActions: [
      ...value.allowedActions,
    ] as RoomReadinessResolution["allowedActions"],
    activeCleaningTargetIds: [...value.activeCleaningTargetIds],
  };
}

export function parseRoomFieldReadinessEventSummary(
  value: unknown,
): Record<string, unknown> {
  if (
    !object(value) || !version(value.roomStateVersion) ||
    !timestamp(value.confirmedAt)
  ) {
    throw new Error("ROOM_FIELD_READINESS_RESPONSE_INVALID");
  }
  return {
    roomStateVersion: value.roomStateVersion,
    confirmedAt: value.confirmedAt,
  };
}

export const roomFieldReadinessErrors: ReadonlyArray<
  readonly [string, number, string]
> = [
  [
    "ROOM_FIELD_READINESS_INVALID_INPUT",
    400,
    "현재 객실 버전과 현장 준비 확인이 필요합니다.",
  ],
  [
    "ROOM_FIELD_READINESS_NOT_ELIGIBLE",
    409,
    "현재 객실에는 현장 준비 확인을 적용할 수 없습니다. 준비 해결 경로를 다시 조회해 주세요.",
  ],
  [
    "ROOM_FIELD_READINESS_BLOCKED",
    409,
    "점유·청소·운영 차단이 변경되었습니다. 객실 상태를 다시 확인해 주세요.",
  ],
  [
    "ROOM_FIELD_READINESS_RESPONSE_INVALID",
    500,
    "객실 준비 해결 경로를 읽지 못했습니다.",
  ],
];
