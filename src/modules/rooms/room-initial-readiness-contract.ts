/** One explicit administrator observation, independent of cleaning submissions. */
export type RoomInitialReadinessStatus =
  | "FIRST_USE_READY"
  | "NEEDS_CONFIRMATION"
  | "CONFIRMED"
  | "NOT_APPLICABLE";

export interface RoomInitialReadinessReceipt {
  roomId: string;
  roomStateVersion: number;
  confirmedAt: string;
}

export function parseRoomInitialReadinessStatus(
  value: unknown,
): RoomInitialReadinessStatus | null {
  if (value == null) return null;
  if (
    value === "FIRST_USE_READY" || value === "NEEDS_CONFIRMATION" ||
    value === "CONFIRMED" || value === "NOT_APPLICABLE"
  ) return value;
  throw new Error("ROOM_INITIAL_READINESS_RESPONSE_INVALID");
}

export function parseRoomInitialReadinessInput(value: unknown) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const row = value as Record<string, unknown>;
    if (
      Object.keys(row).length === 2 && row.confirmed === true &&
      typeof row.expectedRoomVersion === "number" &&
      Number.isSafeInteger(row.expectedRoomVersion) &&
      row.expectedRoomVersion > 0 &&
      row.expectedRoomVersion < Number.MAX_SAFE_INTEGER
    ) {
      return {
        expectedRoomVersion: row.expectedRoomVersion,
        confirmed: true as const,
      };
    }
  }
  throw new Error("ROOM_INITIAL_READINESS_INVALID_INPUT");
}

export function parseRoomInitialReadinessReceipt(
  value: unknown,
  roomId: string,
  expectedVersion: number,
): RoomInitialReadinessReceipt {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const row = value as Record<string, unknown>;
    if (
      row.roomId === roomId && row.roomStateVersion === expectedVersion + 1 &&
      typeof row.confirmedAt === "string" &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/
        .test(row.confirmedAt) &&
      Number.isFinite(Date.parse(row.confirmedAt))
    ) {
      return {
        roomId,
        roomStateVersion: row.roomStateVersion,
        confirmedAt: row.confirmedAt,
      };
    }
  }
  throw new Error("ROOM_INITIAL_READINESS_RESPONSE_INVALID");
}

export const roomInitialReadinessErrors: ReadonlyArray<
  readonly [string, number, string]
> = [
  [
    "ROOM_INITIAL_READINESS_INVALID_INPUT",
    400,
    "현재 객실 버전과 현장 확인이 필요합니다.",
  ],
  [
    "ROOM_INITIAL_READINESS_NOT_ELIGIBLE",
    409,
    "현재 객실에는 관리자 입실 준비 확인을 적용할 수 없습니다.",
  ],
  [
    "ROOM_INITIAL_READINESS_RESPONSE_INVALID",
    500,
    "객실 준비 확인 결과를 읽지 못했습니다.",
  ],
];
