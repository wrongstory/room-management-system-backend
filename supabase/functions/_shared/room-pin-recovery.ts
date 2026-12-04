// Generated from src/modules/rooms/room-pin-recovery.ts. DO NOT EDIT.
import {
  decryptRoomPin,
  isValidRoomPin,
  type RoomPinCryptoConfig,
  RoomPinCryptoError,
  type RoomPinEnvelope,
  validateRoomPinCryptoConfig,
} from "./room-pin-crypto.ts";

const failures = {
  VALIDATION_ERROR: [400, "객실과 현장 확인 입력을 확인해 주세요."],
  SESSION_REVOKED: [401, "다시 로그인해 주세요."],
  ADMIN_REQUIRED: [403, "관리자 권한이 필요합니다."],
  PIN_ACCESS_REQUIRED: [403, "객실 PIN 확인 권한이 필요합니다."],
  PASSWORD_CHANGE_REQUIRED: [403, "비밀번호를 먼저 변경해 주세요."],
  ROOM_NOT_FOUND: [404, "객실을 찾을 수 없습니다."],
  STALE_PIN_VERSION: [409, "객실 상태를 다시 조회하고 현장에서 확인해 주세요."],
  SHEET_PIN_CONFIRMATION_NOT_ALLOWED: [
    409,
    "현재 객실 상태에서 시트 PIN을 확인할 수 없습니다.",
  ],
  SHEET_PIN_NOT_MATCHED: [
    409,
    "현장 값이 일치하지 않아 확인을 완료하지 않았습니다.",
  ],
  IDEMPOTENCY_KEY_REUSED: [409, "다른 요청에 사용한 요청 키입니다."],
  SHEET_PIN_CONFIRMATION_RATE_LIMITED: [429, "잠시 뒤 다시 확인해 주세요."],
  ROOM_PIN_RECOVERY_NOT_CONFIGURED: [
    503,
    "객실 PIN 확인 설정을 점검해 주세요.",
  ],
  ROOM_PIN_RECOVERY_FAILED: [500, "객실 PIN 확인 요청을 처리하지 못했습니다."],
} as const;

export class PinRecoveryError extends Error {
  constructor(readonly code: keyof typeof failures) {
    super(failures[code][1]);
  }

  get status() {
    return failures[this.code][0];
  }

  get headers(): Record<string, string> {
    return this.status === 429 ? { "Retry-After": "600" } : {};
  }
}

function invalidInput(): never {
  throw new PinRecoveryError("VALIDATION_ERROR");
}

function invalidResponse(): never {
  throw new PinRecoveryError("ROOM_PIN_RECOVERY_FAILED");
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function recoveryRoomId(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value)) invalidInput();
  return value.toLowerCase();
}

const permittedActions = {
  unconfigured: "initial_register",
  generated_pending: "confirm_generated",
  change_pending: "resume_change",
  change_expired: "resolve_expired",
  sheet_pending: "confirm_sheet",
  verified: null,
  unresolved: null,
} as const;

export type PinRecoveryRpc = (
  name: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
interface Identity {
  profileId: string;
  sessionId: string;
}

const utf8 = (text: string) => new TextEncoder().encode(text);
const hex = (value: ArrayBuffer) =>
  Array.from(new Uint8Array(value), (b) => b.toString(16).padStart(2, "0"))
    .join("");

export class RoomPinRecovery {
  constructor(
    private readonly rpc: PinRecoveryRpc,
    private readonly cryptoConfig: () => RoomPinCryptoConfig,
    private readonly hmacSecret: () => string | undefined,
  ) {}

  private async call(name: string, args: Record<string, unknown>) {
    const { data, error } = await this.rpc(name, args);
    if (error) {
      if (Object.hasOwn(failures, error.message)) {
        throw new PinRecoveryError(error.message as keyof typeof failures);
      }
      invalidResponse();
    }
    if (!isRecord(data)) invalidResponse();
    return data;
  }

  async state(actor: Identity, rawRoomId: string) {
    const roomId = recoveryRoomId(rawRoomId);
    const row = await this.call("get_room_pin_recovery_state", {
      p_actor_profile_id: actor.profileId,
      p_session_id: actor.sessionId,
      p_room_id: roomId,
    });
    if (
      row.roomId !== roomId || typeof row.pinVersion !== "number" ||
      !Number.isSafeInteger(row.pinVersion) || row.pinVersion < 0 ||
      (row.pinSyncStatus !== "verified" && row.pinSyncStatus !== "mismatch" &&
        row.pinSyncStatus !== "unconfigured") ||
      typeof row.recoveryState !== "string" ||
      !Object.hasOwn(permittedActions, row.recoveryState)
    ) invalidResponse();
    const recoveryState = row.recoveryState as keyof typeof permittedActions;
    const action = permittedActions[recoveryState];
    if (
      !Array.isArray(row.allowedActions) ||
      row.allowedActions.length > 1 ||
      (row.allowedActions.length === 1 &&
        (action === null || row.allowedActions[0] !== action))
    ) invalidResponse();
    return {
      roomId,
      pinVersion: row.pinVersion,
      pinSyncStatus: row.pinSyncStatus,
      recoveryState,
      allowedActions: row.allowedActions.length === 1 && action !== null
        ? [action]
        : [],
    };
  }

  async confirm(
    actor: Identity,
    rawRoomId: string,
    input: unknown,
    requestKey: unknown,
  ) {
    const roomId = recoveryRoomId(rawRoomId);
    if (
      !isRecord(input) || Object.keys(input).length !== 2 ||
      !Object.hasOwn(input, "expectedPinVersion") ||
      !Object.hasOwn(input, "observedPin") ||
      typeof input.expectedPinVersion !== "number" ||
      !Number.isSafeInteger(input.expectedPinVersion) ||
      input.expectedPinVersion < 1 || !isValidRoomPin(input.observedPin) ||
      typeof requestKey !== "string" ||
      !/^[A-Za-z0-9._:-]{8,128}$/.test(requestKey)
    ) invalidInput();
    const version = input.expectedPinVersion;
    let config: RoomPinCryptoConfig;
    let secret: string | undefined;
    try {
      config = this.cryptoConfig();
      validateRoomPinCryptoConfig(config);
      secret = this.hmacSecret();
    } catch {
      throw new PinRecoveryError("ROOM_PIN_RECOVERY_NOT_CONFIGURED");
    }
    if (
      !secret || utf8(secret).length < 32 || utf8(secret).length > 1024 ||
      [config.key, ...Object.values(config.keyring)].includes(secret)
    ) {
      throw new PinRecoveryError("ROOM_PIN_RECOVERY_NOT_CONFIGURED");
    }
    // A keyed, per-request fingerprint binds retries without putting a low-entropy
    // PIN (or its unkeyed hash) into the database or the idempotency receipt.
    const key = await crypto.subtle.importKey(
      "raw",
      utf8(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"],
    );
    const payload = (suffix: string) =>
      utf8(JSON.stringify([
        "room-pin:confirm-sheet:v1",
        actor.profileId,
        actor.sessionId,
        roomId,
        version,
        requestKey,
        suffix,
      ]));
    const signature = await crypto.subtle.sign(
      "HMAC",
      key,
      payload(input.observedPin),
    );
    const args = {
      p_actor_profile_id: actor.profileId,
      p_session_id: actor.sessionId,
      p_room_id: roomId,
      p_expected_pin_version: version,
      p_idempotency_key: requestKey,
      p_request_hash: hex(signature),
    };
    let row = await this.call("begin_room_pin_sheet_confirmation", args);
    if (row.kind === "compare") {
      if (
        !isRecord(row.envelope) || typeof row.roomNumber !== "string" ||
        !/^[A-Za-z0-9]{1,32}$/.test(row.roomNumber)
      ) invalidResponse();
      const stored = await decryptRoomPin(
        row.envelope as unknown as RoomPinEnvelope,
        roomId,
        row.roomNumber,
        version,
        config,
      );
      // decryptRoomPin validates the exact room prefix before we compare the suffix.
      const matched = await crypto.subtle.verify(
        "HMAC",
        key,
        signature,
        payload(stored.slice(row.roomNumber.length + 1)),
      );
      row = await this.call("finish_room_pin_sheet_confirmation", {
        ...args,
        p_matched: matched,
      });
    }
    if (row.kind === "not_matched") {
      throw new PinRecoveryError("SHEET_PIN_NOT_MATCHED");
    }
    if (row.kind !== "verified") invalidResponse();
    return { roomId, pinVersion: version, pinSyncStatus: "verified" as const };
  }
}

export function pinRecoveryFailure(error: unknown): PinRecoveryError {
  if (
    error instanceof RoomPinCryptoError &&
    error.code === "ROOM_PIN_KEY_UNAVAILABLE"
  ) {
    return new PinRecoveryError("ROOM_PIN_RECOVERY_NOT_CONFIGURED");
  }
  return error instanceof PinRecoveryError
    ? error
    : new PinRecoveryError("ROOM_PIN_RECOVERY_FAILED");
}
