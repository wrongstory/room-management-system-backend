import { notificationDeliveryConfig } from "../notification-delivery/index.ts";
import { idempotencyKey, readJsonBody } from "./account-api.ts";
import {
  assertApprovedRoomPinSheetTarget,
  validateGoogleSheetsServiceAccount,
} from "./google-sheets-pin.ts";
import { openApiDocument } from "./openapi.ts";
import type { EdgeActor, EdgeClients } from "./runtime.ts";
import {
  EdgeError,
  requireDeveloper,
  requirePasswordChanged,
} from "./runtime.ts";
import { validateWebPushProviderConfig } from "./web-push-provider.ts";

export const expectedMigrationName =
  "operator_confirmed_assignment_schedule_evidence";
// Bundled source release identity, independent of OpenAPI and Deno versions.
// This is not evidence that rollout, migrations or user acceptance are complete.
export const backendReleaseVersion = "1.0.21";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const allowedAuditParameters = new Set([
  "actorProfileId",
  "cursor",
  "eventType",
  "from",
  "limit",
  "to",
]);
const allowedActivityParameters = new Set([
  "actorProfileId",
  "category",
  "cursor",
  "eventType",
  "from",
  "limit",
  "outcome",
  "role",
  "to",
]);
const activityRoles = new Set(["developer", "admin", "maid"]);
const activityCategories = new Set([
  "auth",
  "authorization",
  "sensitive_access",
]);
const activityEventTypes = new Set([
  "auth.login_succeeded",
  "auth.login_failed",
  "authorization.denied",
  "sensitive.read",
]);
const activityOutcomes = new Set(["succeeded", "failed", "denied"]);
const secretConfigurationAllowlist = [
  "ACCOUNT_PHONE_PEPPER",
  "RESERVATION_PII_KEY_BASE64",
  "RESERVATION_PII_KEY_VERSION",
  "RESERVATION_PII_KEYRING_JSON",
  "RESERVATION_GUEST_NAME_PEPPER",
  "PAYROLL_CURSOR_HMAC_SECRET",
  "NOTIFICATION_CURSOR_HMAC_SECRET",
  "INSPECTION_CURSOR_HMAC_SECRET",
  "RESERVATION_SCHEDULER_ACTOR_PROFILE_ID",
  "SCHEDULER_INVOKE_SECRET",
  "CORS_ORIGINS",
  "GOOGLE_DRIVE_CLIENT_ID",
  "GOOGLE_DRIVE_CLIENT_SECRET",
  "GOOGLE_DRIVE_REFRESH_TOKEN",
  "GOOGLE_DRIVE_ROOT_FOLDER_ID",
  "PHOTO_PURGE_INVOKE_SECRET",
  "POST_APPROVAL_ROOM_ISSUE_HANDOVER_KEY_BASE64",
  "WEB_PUSH_SUBSCRIPTION_KEY_BASE64",
  "WEB_PUSH_SUBSCRIPTION_KEY_VERSION",
  "WEB_PUSH_SUBSCRIPTION_KEYRING_JSON",
  "WEB_PUSH_BINDING_DIGEST_SECRET",
  "VAPID_SUBJECT",
  "VAPID_CURRENT_KEY_VERSION",
  "VAPID_PUBLIC_KEY",
  "VAPID_PUBLIC_KEYRING_JSON",
  "VAPID_PRIVATE_KEY",
  "VAPID_KEYRING_JSON",
  "NOTIFICATION_DELIVERY_INVOKE_SECRET",
  "ROOM_PIN_KEY_BASE64",
  "ROOM_PIN_KEY_VERSION",
  "ROOM_PIN_KEYRING_JSON",
  "ROOM_PIN_SHEET_SYNC_INVOKE_SECRET",
  "GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL",
  "GOOGLE_SHEETS_SERVICE_ACCOUNT_PRIVATE_KEY",
  "GOOGLE_SHEETS_SPREADSHEET_ID",
  "GOOGLE_SHEETS_ROOM_PIN_TAB",
] as const;
const roomPinSheetSecretNames = [
  "ROOM_PIN_KEY_BASE64",
  "ROOM_PIN_KEY_VERSION",
  "ROOM_PIN_SHEET_SYNC_INVOKE_SECRET",
  "GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL",
  "GOOGLE_SHEETS_SERVICE_ACCOUNT_PRIVATE_KEY",
  "GOOGLE_SHEETS_SPREADSHEET_ID",
  "GOOGLE_SHEETS_ROOM_PIN_TAB",
] as const;
const notificationDeliverySecretNames = [
  "WEB_PUSH_SUBSCRIPTION_KEY_BASE64",
  "WEB_PUSH_SUBSCRIPTION_KEY_VERSION",
  "WEB_PUSH_SUBSCRIPTION_KEYRING_JSON",
  "WEB_PUSH_BINDING_DIGEST_SECRET",
  "VAPID_SUBJECT",
  "VAPID_CURRENT_KEY_VERSION",
  "VAPID_PUBLIC_KEY",
  "VAPID_PUBLIC_KEYRING_JSON",
  "VAPID_PRIVATE_KEY",
  "VAPID_KEYRING_JSON",
  "NOTIFICATION_DELIVERY_INVOKE_SECRET",
] as const;

const catalogReasonPattern = /^[A-Z0-9_]{2,80}$/;
const impactFingerprintPattern = /^[0-9a-f]{64}$/;

function catalogValidation(message: string): never {
  throw new EdgeError(400, "VALIDATION_ERROR", message);
}

function catalogObject(value: unknown): Record<string, unknown> {
  if (!value || Array.isArray(value) || typeof value !== "object") {
    catalogValidation("올바른 JSON 객체가 필요합니다.");
  }
  return value as Record<string, unknown>;
}

function catalogOnlyFields(
  body: Record<string, unknown>,
  allowed: readonly string[],
): void {
  if (Object.keys(body).some((key) => !allowed.includes(key))) {
    catalogValidation("허용되지 않은 요청 필드가 있습니다.");
  }
}

function catalogPositiveInteger(value: unknown, name: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    catalogValidation(`${name}은 1 이상의 정수여야 합니다.`);
  }
  return value as number;
}

function catalogReason(value: unknown, expected: string): string {
  if (
    typeof value !== "string" || !catalogReasonPattern.test(value) ||
    value !== expected
  ) {
    catalogValidation(`reasonCode는 ${expected}여야 합니다.`);
  }
  return value;
}

function catalogFingerprint(value: unknown): string {
  if (typeof value !== "string" || !impactFingerprintPattern.test(value)) {
    catalogValidation("유효한 impactFingerprint가 필요합니다.");
  }
  return value;
}

function canonicalizeCatalog(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeCatalog);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [key, canonicalizeCatalog(nested)]),
    );
  }
  return value;
}

async function catalogRequestHash(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(canonicalizeCatalog(value))),
  );
  return [...new Uint8Array(digest)].map((byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

function catalogDatabaseError(error: { message?: string } | null): never {
  const message = error?.message ?? "";
  const mappings: Array<[string, number, string]> = [
    [
      "ROOM_TYPE_CAPACITY_INVALID",
      400,
      "객실 유형 정원 값이 올바르지 않습니다.",
    ],
    [
      "GUEST_COUNT_EXCEEDS_ROOM_TYPE_CAPACITY",
      400,
      "예약 인원이 객실 유형 최대 인원을 초과합니다.",
    ],
    [
      "ROOM_TYPE_CAPACITY_ACTIVE_RESERVATION_CONFLICT",
      409,
      "새 최대 인원을 초과하는 활성 예약이 있습니다.",
    ],
    [
      "ROOM_TYPE_CAPACITY_PREVIEW_STALE",
      409,
      "정원 변경 미리보기가 만료되었거나 영향 범위가 달라졌습니다.",
    ],
    [
      "ROOM_DEACTIVATION_PREVIEW_STALE",
      409,
      "객실 비활성화 미리보기가 만료되었거나 영향 범위가 달라졌습니다.",
    ],
    [
      "ROOM_DEACTIVATION_BLOCKED",
      409,
      "활성 예약 또는 진행 중인 운영 업무가 있어 객실을 비활성화할 수 없습니다.",
    ],
    [
      "ROOM_TYPE_VERSION_CONFLICT",
      409,
      "다른 객실 유형 변경이 먼저 반영됐습니다.",
    ],
    ["ROOM_VERSION_CONFLICT", 409, "다른 객실 변경이 먼저 반영됐습니다."],
    ["ROOM_NUMBER_ALREADY_EXISTS", 409, "이미 사용 중인 객실 번호입니다."],
    [
      "ROOM_TYPE_INACTIVE",
      409,
      "비활성 객실 유형에는 객실을 추가할 수 없습니다.",
    ],
    ["ROOM_ALREADY_INACTIVE", 409, "이미 비활성화된 객실입니다."],
    ["ROOM_TYPE_NOT_FOUND", 404, "객실 유형을 찾을 수 없습니다."],
    ["ROOM_NOT_FOUND", 404, "객실을 찾을 수 없습니다."],
    [
      "IDEMPOTENCY_KEY_REUSED",
      409,
      "이미 다른 요청에 사용한 Idempotency-Key입니다.",
    ],
    ["DEVELOPER_REQUIRED", 403, "개발자 권한이 필요합니다."],
  ];
  const mapping = mappings.find(([code]) => message.includes(code));
  if (mapping) throw new EdgeError(mapping[1], mapping[0], mapping[2]);
  throw new EdgeError(
    500,
    "DEVELOPER_ROOM_CATALOG_FAILED",
    "객실 카탈로그 요청을 처리하지 못했습니다.",
  );
}

async function catalogRpc(
  clients: EdgeClients,
  name: string,
  parameters: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { data, error } = await clients.admin.rpc(name, parameters);
  if (error || !data || Array.isArray(data) || typeof data !== "object") {
    catalogDatabaseError(error);
  }
  return data as Record<string, unknown>;
}

function requireDeveloperCatalog(actor: EdgeActor): void {
  requirePasswordChanged(actor);
  requireDeveloper(actor);
}

export function developerRoomTypeCapacityPath(
  path: string,
): { roomTypeId: string; preview: boolean } | null {
  const match = path.match(
    /^\/v1\/developer\/room-types\/([^/]+)\/capacity(\/preview)?$/,
  );
  if (!match) return null;
  if (!match[1] || !uuidPattern.test(match[1])) {
    catalogValidation("roomTypeId에 UUID가 필요합니다.");
  }
  return { roomTypeId: match[1], preview: match[2] === "/preview" };
}

export function developerRoomCatalogActionPath(
  path: string,
): { roomId: string; preview: boolean } | null {
  const match = path.match(
    /^\/v1\/developer\/rooms\/([^/]+)\/deactivat(?:ion\/preview|e)$/,
  );
  if (!match) return null;
  if (!match[1] || !uuidPattern.test(match[1])) {
    catalogValidation("roomId에 UUID가 필요합니다.");
  }
  return { roomId: match[1], preview: path.endsWith("/deactivation/preview") };
}

export async function developerRoomCatalog(
  clients: EdgeClients,
  actor: EdgeActor,
): Promise<Record<string, unknown>> {
  requireDeveloperCatalog(actor);
  return await catalogRpc(clients, "get_developer_room_catalog", {
    p_actor_profile_id: actor.profileId,
  });
}

export async function previewDeveloperRoomTypeCapacity(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
  roomTypeId: string,
): Promise<Record<string, unknown>> {
  requireDeveloperCatalog(actor);
  const body = catalogObject(await readJsonBody(request));
  catalogOnlyFields(body, ["baseOccupancy", "maxOccupancy", "expectedVersion"]);
  const baseOccupancy = catalogPositiveInteger(
    body.baseOccupancy,
    "baseOccupancy",
  );
  const maxOccupancy = catalogPositiveInteger(
    body.maxOccupancy,
    "maxOccupancy",
  );
  if (baseOccupancy > maxOccupancy) {
    catalogValidation("baseOccupancy는 maxOccupancy보다 클 수 없습니다.");
  }
  return await catalogRpc(clients, "preview_developer_room_type_capacity", {
    p_actor_profile_id: actor.profileId,
    p_room_type_id: roomTypeId,
    p_base_occupancy: baseOccupancy,
    p_max_occupancy: maxOccupancy,
    p_expected_version: catalogPositiveInteger(
      body.expectedVersion,
      "expectedVersion",
    ),
  });
}

export async function changeDeveloperRoomTypeCapacity(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
  roomTypeId: string,
): Promise<Record<string, unknown>> {
  requireDeveloperCatalog(actor);
  const body = catalogObject(await readJsonBody(request));
  catalogOnlyFields(body, [
    "baseOccupancy",
    "maxOccupancy",
    "expectedVersion",
    "impactFingerprint",
    "reasonCode",
  ]);
  const fingerprint = {
    roomTypeId,
    baseOccupancy: catalogPositiveInteger(body.baseOccupancy, "baseOccupancy"),
    maxOccupancy: catalogPositiveInteger(body.maxOccupancy, "maxOccupancy"),
    expectedVersion: catalogPositiveInteger(
      body.expectedVersion,
      "expectedVersion",
    ),
    impactFingerprint: catalogFingerprint(body.impactFingerprint),
    reasonCode: catalogReason(body.reasonCode, "CAPACITY_POLICY_CHANGE"),
  };
  if (fingerprint.baseOccupancy > fingerprint.maxOccupancy) {
    catalogValidation("baseOccupancy는 maxOccupancy보다 클 수 없습니다.");
  }
  return await catalogRpc(clients, "change_developer_room_type_capacity", {
    p_actor_profile_id: actor.profileId,
    p_room_type_id: roomTypeId,
    p_base_occupancy: fingerprint.baseOccupancy,
    p_max_occupancy: fingerprint.maxOccupancy,
    p_expected_version: fingerprint.expectedVersion,
    p_impact_fingerprint: fingerprint.impactFingerprint,
    p_reason_code: fingerprint.reasonCode,
    p_idempotency_key: idempotencyKey(request),
    p_request_hash: await catalogRequestHash(fingerprint),
  });
}

export async function createDeveloperRoom(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
): Promise<Record<string, unknown>> {
  requireDeveloperCatalog(actor);
  const body = catalogObject(await readJsonBody(request));
  catalogOnlyFields(body, [
    "roomNumber",
    "roomTypeId",
    "expectedRoomTypeVersion",
    "reasonCode",
  ]);
  if (
    typeof body.roomNumber !== "string" ||
    !/^[0-9]{1,4}$/.test(body.roomNumber.trim())
  ) {
    catalogValidation("roomNumber는 1~4자리 숫자여야 합니다.");
  }
  if (
    typeof body.roomTypeId !== "string" || !uuidPattern.test(body.roomTypeId)
  ) catalogValidation("roomTypeId에 UUID가 필요합니다.");
  const fingerprint = {
    roomNumber: body.roomNumber.trim(),
    roomTypeId: body.roomTypeId,
    expectedRoomTypeVersion: catalogPositiveInteger(
      body.expectedRoomTypeVersion,
      "expectedRoomTypeVersion",
    ),
    reasonCode: catalogReason(body.reasonCode, "ROOM_CATALOG_ADD"),
  };
  return await catalogRpc(clients, "create_developer_room", {
    p_actor_profile_id: actor.profileId,
    p_room_id: crypto.randomUUID(),
    p_room_number: fingerprint.roomNumber,
    p_room_type_id: fingerprint.roomTypeId,
    p_expected_room_type_version: fingerprint.expectedRoomTypeVersion,
    p_reason_code: fingerprint.reasonCode,
    p_idempotency_key: idempotencyKey(request),
    p_request_hash: await catalogRequestHash(fingerprint),
  });
}

export async function previewDeveloperRoomDeactivation(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
  roomId: string,
): Promise<Record<string, unknown>> {
  requireDeveloperCatalog(actor);
  const body = catalogObject(await readJsonBody(request));
  catalogOnlyFields(body, ["expectedVersion"]);
  return await catalogRpc(clients, "preview_developer_room_deactivation", {
    p_actor_profile_id: actor.profileId,
    p_room_id: roomId,
    p_expected_version: catalogPositiveInteger(
      body.expectedVersion,
      "expectedVersion",
    ),
  });
}

export async function deactivateDeveloperRoom(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
  roomId: string,
): Promise<Record<string, unknown>> {
  requireDeveloperCatalog(actor);
  const body = catalogObject(await readJsonBody(request));
  catalogOnlyFields(body, [
    "expectedVersion",
    "impactFingerprint",
    "reasonCode",
  ]);
  const fingerprint = {
    roomId,
    expectedVersion: catalogPositiveInteger(
      body.expectedVersion,
      "expectedVersion",
    ),
    impactFingerprint: catalogFingerprint(body.impactFingerprint),
    reasonCode: catalogReason(body.reasonCode, "ROOM_CATALOG_REMOVE"),
  };
  return await catalogRpc(clients, "deactivate_developer_room", {
    p_actor_profile_id: actor.profileId,
    p_room_id: roomId,
    p_expected_version: fingerprint.expectedVersion,
    p_impact_fingerprint: fingerprint.impactFingerprint,
    p_reason_code: fingerprint.reasonCode,
    p_idempotency_key: idempotencyKey(request),
    p_request_hash: await catalogRequestHash(fingerprint),
  });
}

interface AuditRow {
  id: string;
  event_type: string;
  entity_type: string;
  entity_id: string | null;
  actor_profile_id: string | null;
  actor_display_name: string | null;
  effective_at: string;
  recorded_at: string;
  reason_code: string | null;
  summary: Record<string, unknown>;
}

interface AuditCursor {
  recordedAt: string;
  id: string;
}

interface ActivityRow {
  id: string;
  category: string;
  event_type: string;
  outcome: string;
  actor_profile_id: string | null;
  actor_role: string | null;
  source: string;
  resource_type: string | null;
  resource_id: string | null;
  reason_code: string | null;
  request_id: string | null;
  occurred_at: string;
  recorded_at: string;
  summary: Record<string, unknown>;
}

interface DiagnosticLimitRow {
  allowed: boolean;
  retry_after_seconds: number;
  remaining: number;
}

function projectionError(error: { message?: string } | null): never {
  const message = error?.message ?? "";
  if (message.includes("DEVELOPER_REQUIRED")) {
    throw new EdgeError(
      403,
      "DEVELOPER_REQUIRED",
      "최상위 개발자만 접근할 수 있습니다.",
    );
  }
  if (
    message.includes("INVALID_AUDIT_QUERY") ||
    message.includes("INVALID_ACTIVITY_QUERY") ||
    message.includes("INVALID_EXPECTED_MIGRATION") ||
    message.includes("INVALID_DIAGNOSTIC_LIMIT")
  ) {
    throw new EdgeError(
      400,
      "VALIDATION_ERROR",
      "운영 상태 조회 조건이 올바르지 않습니다.",
    );
  }
  throw new EdgeError(
    500,
    "DEVELOPER_PROJECTION_FAILED",
    "운영 상태를 조회하지 못했습니다.",
  );
}

async function rpcJson(
  clients: EdgeClients,
  name: string,
  parameters: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { data, error } = await clients.admin.rpc(name, parameters);
  if (error || !data || Array.isArray(data) || typeof data !== "object") {
    projectionError(error);
  }
  return data as Record<string, unknown>;
}

function schedulerActorId(): string | null {
  const value =
    Deno.env.get("RESERVATION_SCHEDULER_ACTOR_PROFILE_ID")?.trim() ??
      "";
  return uuidPattern.test(value) ? value : null;
}

function projectReference(): string {
  const url = Deno.env.get("SUPABASE_URL")?.trim() ?? "";
  try {
    const hostname = new URL(url).hostname;
    if (hostname === "127.0.0.1" || hostname === "localhost") {
      return "local";
    }
    const match = hostname.match(/^([a-z0-9]+)\.supabase\.co$/i);
    return match?.[1] ?? "unknown";
  } catch {
    return "unknown";
  }
}

export function developerRuntimeStatus(): Record<string, unknown> {
  const configuredEnvironment = Deno.env.get("RUNTIME_ENVIRONMENT")?.trim();
  const environment = configuredEnvironment === "production" ||
      configuredEnvironment === "recovery" || configuredEnvironment === "local"
    ? configuredEnvironment
    : "unknown";

  return {
    adapter: "supabase-edge",
    environment,
    projectRef: projectReference(),
    runtime: {
      name: "deno",
      version: Deno.version.deno,
    },
    source: {
      releaseVersion: backendReleaseVersion,
      apiSchemaVersion: openApiDocument.info.version,
      apiVersion: openApiDocument.info.version,
      expectedMigration: expectedMigrationName,
      fastifyRollbackBaseline: "available",
    },
    configuration: Object.fromEntries(
      secretConfigurationAllowlist.map((name) => [
        name,
        { configured: Boolean(Deno.env.get(name)?.trim()) },
      ]),
    ),
    checkedAt: new Date().toISOString(),
  };
}

export async function developerDatabaseStatus(
  clients: EdgeClients,
  actor: EdgeActor,
): Promise<Record<string, unknown>> {
  requireDeveloper(actor);
  const [
    database,
    photoPurge,
    notificationDelivery,
    roomPinSheetSync,
    providerConfigurationValid,
  ] = await Promise.all([
    rpcJson(clients, "get_developer_database_status", {
      p_actor_profile_id: actor.profileId,
      p_expected_migration_name: expectedMigrationName,
    }),
    rpcJson(clients, "get_developer_photo_purge_status", {
      p_actor_profile_id: actor.profileId,
    }),
    rpcJson(clients, "get_developer_notification_delivery_status", {
      p_actor_profile_id: actor.profileId,
    }),
    rpcJson(clients, "get_developer_room_pin_sheet_sync_status", {
      p_actor_profile_id: actor.profileId,
    }),
    (async () => {
      try {
        const config = notificationDeliveryConfig();
        await validateWebPushProviderConfig(config.vapid);
        return true;
      } catch {
        return false;
      }
    })(),
  ]);
  const runtime = developerRuntimeStatus();
  const configuration = runtime.configuration as Record<
    string,
    { configured?: boolean }
  >;
  const functionSecretsConfigured = notificationDeliverySecretNames.every(
    (name) => configuration[name]?.configured === true,
  );
  const delivery = notificationDelivery as Record<string, unknown>;
  const activation = delivery.activation &&
      typeof delivery.activation === "object" &&
      !Array.isArray(delivery.activation)
    ? delivery.activation as Record<string, unknown>
    : {};
  let targetApproved = false;
  try {
    assertApprovedRoomPinSheetTarget({
      environment: Deno.env.get("RUNTIME_ENVIRONMENT")?.trim() ?? "",
      projectRef: Deno.env.get("SUPABASE_PROJECT_REF")?.trim() ?? "",
      spreadsheetId: Deno.env.get("GOOGLE_SHEETS_SPREADSHEET_ID")?.trim() ?? "",
      tab: Deno.env.get("GOOGLE_SHEETS_ROOM_PIN_TAB")?.trim() ?? "",
    });
    targetApproved = true;
  } catch {
    /* source-controlled hosted target mapping intentionally remains empty */
  }
  const roomPinSecretsPresent = roomPinSheetSecretNames.every(
    (name) => Boolean(Deno.env.get(name)?.trim()),
  );
  let roomPinProviderConfigurationValid = false;
  if (roomPinSecretsPresent) {
    try {
      await validateGoogleSheetsServiceAccount({
        email: Deno.env.get("GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL")?.trim() ??
          "",
        privateKeyPem:
          Deno.env.get("GOOGLE_SHEETS_SERVICE_ACCOUNT_PRIVATE_KEY")?.trim() ??
            "",
      });
      roomPinProviderConfigurationValid = true;
    } catch {
      /* expose only the aggregate configured boolean */
    }
  }
  const roomPinConfigurationReady = roomPinSecretsPresent &&
    roomPinProviderConfigurationValid;
  const sheet = roomPinSheetSync as Record<string, unknown>;
  return {
    ...database,
    photoPurge,
    notificationDelivery: {
      ...delivery,
      status: functionSecretsConfigured && providerConfigurationValid
        ? delivery.status
        : "degraded",
      activation: {
        ...activation,
        functionSecretsConfigured,
        providerConfigurationValid,
      },
    },
    roomPinSheetSync: {
      ...sheet,
      status: roomPinConfigurationReady && targetApproved
        ? sheet.status
        : sheet.status === "operator_blocked"
        ? "operator_blocked"
        : "degraded",
      activation: {
        functionSecretsConfigured: roomPinConfigurationReady,
        targetApproved,
      },
    },
    environment: runtime.environment,
    projectRef: runtime.projectRef,
  };
}

export async function developerSchedulerStatus(
  clients: EdgeClients,
  actor: EdgeActor,
): Promise<Record<string, unknown>> {
  requireDeveloper(actor);
  const database = await rpcJson(clients, "get_developer_scheduler_status", {
    p_actor_profile_id: actor.profileId,
    p_scheduler_actor_profile_id: schedulerActorId(),
  });
  const invokeSecretConfigured = Boolean(
    Deno.env.get("SCHEDULER_INVOKE_SECRET")?.trim(),
  );
  return {
    ...database,
    status: invokeSecretConfigured ? database.status : "not_configured",
    invokeSecretConfigured,
  };
}

export async function developerOverview(
  clients: EdgeClients,
  actor: EdgeActor,
): Promise<Record<string, unknown>> {
  requireDeveloper(actor);
  const [overview, database, scheduler] = await Promise.all([
    rpcJson(clients, "get_developer_overview", {
      p_actor_profile_id: actor.profileId,
    }),
    developerDatabaseStatus(clients, actor),
    developerSchedulerStatus(clients, actor),
  ]);
  return {
    ...overview,
    runtime: developerRuntimeStatus(),
    database,
    scheduler,
  };
}

function decodeCursor(value: string): AuditCursor {
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const padding = "=".repeat((4 - normalized.length % 4) % 4);
    const parsed = JSON.parse(atob(`${normalized}${padding}`)) as {
      recordedAt?: unknown;
      id?: unknown;
    };
    if (
      typeof parsed.recordedAt !== "string" ||
      Number.isNaN(Date.parse(parsed.recordedAt)) ||
      typeof parsed.id !== "string" || !uuidPattern.test(parsed.id)
    ) {
      throw new Error("invalid cursor");
    }
    return { recordedAt: parsed.recordedAt, id: parsed.id };
  } catch {
    throw new EdgeError(
      400,
      "VALIDATION_ERROR",
      "감사 조회 cursor가 올바르지 않습니다.",
    );
  }
}

function encodeCursor(cursor: AuditCursor): string {
  return btoa(JSON.stringify(cursor))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function optionalDate(value: string | null, field: string): string | null {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new EdgeError(
      400,
      "VALIDATION_ERROR",
      `${field} 시각이 올바르지 않습니다.`,
    );
  }
  return date.toISOString();
}

function auditQuery(request: Request): {
  actorProfileId: string | null;
  before: AuditCursor | null;
  eventTypes: string[] | null;
  from: string | null;
  limit: number;
  to: string | null;
} {
  const parameters = new URL(request.url).searchParams;
  for (const name of parameters.keys()) {
    if (!allowedAuditParameters.has(name)) {
      throw new EdgeError(
        400,
        "VALIDATION_ERROR",
        "허용되지 않은 감사 조회 조건입니다.",
      );
    }
  }
  const limitValue = parameters.get("limit") ?? "50";
  if (!/^\d{1,3}$/.test(limitValue)) {
    throw new EdgeError(400, "VALIDATION_ERROR", "limit이 올바르지 않습니다.");
  }
  const limit = Number(limitValue);
  if (limit < 1 || limit > 100) {
    throw new EdgeError(400, "VALIDATION_ERROR", "limit은 1~100입니다.");
  }
  const actorProfileId = parameters.get("actorProfileId");
  if (actorProfileId && !uuidPattern.test(actorProfileId)) {
    throw new EdgeError(
      400,
      "VALIDATION_ERROR",
      "actorProfileId가 올바르지 않습니다.",
    );
  }
  const eventTypes = parameters.getAll("eventType");
  if (eventTypes.length > 75 || eventTypes.some((value) => value.length > 80)) {
    throw new EdgeError(
      400,
      "VALIDATION_ERROR",
      "eventType 조회 조건이 올바르지 않습니다.",
    );
  }
  return {
    actorProfileId,
    before: parameters.get("cursor")
      ? decodeCursor(parameters.get("cursor") as string)
      : null,
    eventTypes: eventTypes.length > 0 ? eventTypes : null,
    from: optionalDate(parameters.get("from"), "from"),
    limit,
    to: optionalDate(parameters.get("to"), "to"),
  };
}

function selectedValues(
  parameters: URLSearchParams,
  name: string,
  allowed: Set<string>,
): string[] | null {
  const values = parameters.getAll(name);
  if (values.length === 0) {
    return null;
  }
  if (
    values.length > allowed.size || values.some((value) => !allowed.has(value))
  ) {
    throw new EdgeError(
      400,
      "VALIDATION_ERROR",
      `${name} 조회 조건이 올바르지 않습니다.`,
    );
  }
  return values;
}

function activityQuery(request: Request): {
  actorProfileId: string | null;
  before: AuditCursor | null;
  categories: string[] | null;
  eventTypes: string[] | null;
  from: string | null;
  limit: number;
  outcomes: string[] | null;
  role: string | null;
  to: string | null;
} {
  const parameters = new URL(request.url).searchParams;
  for (const name of parameters.keys()) {
    if (!allowedActivityParameters.has(name)) {
      throw new EdgeError(
        400,
        "VALIDATION_ERROR",
        "허용되지 않은 활동 로그 조회 조건입니다.",
      );
    }
  }
  const limitValue = parameters.get("limit") ?? "50";
  if (!/^\d{1,3}$/.test(limitValue)) {
    throw new EdgeError(400, "VALIDATION_ERROR", "limit이 올바르지 않습니다.");
  }
  const limit = Number(limitValue);
  if (limit < 1 || limit > 100) {
    throw new EdgeError(400, "VALIDATION_ERROR", "limit은 1~100입니다.");
  }
  const actorProfileId = parameters.get("actorProfileId");
  if (actorProfileId && !uuidPattern.test(actorProfileId)) {
    throw new EdgeError(
      400,
      "VALIDATION_ERROR",
      "actorProfileId가 올바르지 않습니다.",
    );
  }
  const role = parameters.get("role");
  if (role && !activityRoles.has(role)) {
    throw new EdgeError(
      400,
      "VALIDATION_ERROR",
      "role 조회 조건이 올바르지 않습니다.",
    );
  }
  const from = optionalDate(parameters.get("from"), "from");
  const to = optionalDate(parameters.get("to"), "to");
  if (
    from && to && Date.parse(to) - Date.parse(from) > 31 * 24 * 60 * 60 * 1000
  ) {
    throw new EdgeError(
      400,
      "VALIDATION_ERROR",
      "조회 기간은 최대 31일입니다.",
    );
  }
  return {
    actorProfileId,
    before: parameters.get("cursor")
      ? decodeCursor(parameters.get("cursor") as string)
      : null,
    categories: selectedValues(parameters, "category", activityCategories),
    eventTypes: selectedValues(parameters, "eventType", activityEventTypes),
    from,
    limit,
    outcomes: selectedValues(parameters, "outcome", activityOutcomes),
    role,
    to,
  };
}

export function toDeveloperAuditEvent(row: AuditRow): Record<string, unknown> {
  return {
    id: row.id,
    eventType: row.event_type,
    entityType: row.entity_type,
    entityId: row.entity_id,
    actorProfileId: row.actor_profile_id,
    actorDisplayName: row.actor_display_name,
    effectiveAt: row.effective_at,
    recordedAt: row.recorded_at,
    reasonCode: row.reason_code,
    summary: row.summary,
  };
}

export async function developerAuditEvents(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
): Promise<Record<string, unknown>> {
  requireDeveloper(actor);
  const query = auditQuery(request);
  const { data, error } = await clients.admin.rpc(
    "list_developer_audit_events",
    {
      p_actor_profile_id: actor.profileId,
      p_event_types: query.eventTypes,
      p_filter_actor_profile_id: query.actorProfileId,
      p_from: query.from,
      p_to: query.to,
      p_before_recorded_at: query.before?.recordedAt ?? null,
      p_before_id: query.before?.id ?? null,
      p_limit: query.limit,
    },
  );
  if (error || !Array.isArray(data)) {
    projectionError(error);
  }
  const rows = data as AuditRow[];
  const last = rows.at(-1);
  return {
    events: rows.map(toDeveloperAuditEvent),
    nextCursor: rows.length === query.limit && last
      ? encodeCursor({ recordedAt: last.recorded_at, id: last.id })
      : null,
  };
}

export function toDeveloperActivityEvent(
  row: ActivityRow,
): Record<string, unknown> {
  return {
    id: row.id,
    category: row.category,
    eventType: row.event_type,
    outcome: row.outcome,
    actorProfileId: row.actor_profile_id,
    actorRole: row.actor_role,
    source: row.source,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    reasonCode: row.reason_code,
    requestId: row.request_id,
    occurredAt: row.occurred_at,
    recordedAt: row.recorded_at,
    summary: row.summary,
  };
}

export async function developerActivityEvents(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
): Promise<Record<string, unknown>> {
  requireDeveloper(actor);
  const query = activityQuery(request);
  const { data, error } = await clients.admin.rpc(
    "list_developer_activity_events",
    {
      p_actor_profile_id: actor.profileId,
      p_filter_actor_profile_id: query.actorProfileId,
      p_role: query.role,
      p_categories: query.categories,
      p_event_types: query.eventTypes,
      p_outcomes: query.outcomes,
      p_from: query.from,
      p_to: query.to,
      p_before_recorded_at: query.before?.recordedAt ?? null,
      p_before_id: query.before?.id ?? null,
      p_limit: query.limit,
    },
  );
  if (error || !Array.isArray(data)) {
    projectionError(error);
  }
  const rows = data as ActivityRow[];
  const last = rows.at(-1);
  return {
    events: rows.map(toDeveloperActivityEvent),
    nextCursor: rows.length === query.limit && last
      ? encodeCursor({ recordedAt: last.recorded_at, id: last.id })
      : null,
  };
}

function withTimeout<T>(promise: Promise<T>, milliseconds: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error("DIAGNOSTIC_TIMEOUT")),
      milliseconds,
    );
    promise.then(
      (value) => {
        clearTimeout(timeout);
        resolve(value);
      },
      (error) => {
        clearTimeout(timeout);
        reject(error);
      },
    );
  });
}

function diagnosticResult(
  id: string,
  result: PromiseSettledResult<Record<string, unknown>>,
): Record<string, unknown> {
  if (result.status === "fulfilled") {
    return { id, status: "passed", detail: result.value };
  }
  return {
    id,
    status: result.reason instanceof Error &&
        result.reason.message === "DIAGNOSTIC_TIMEOUT"
      ? "timed_out"
      : "failed",
    errorCode: result.reason instanceof EdgeError
      ? result.reason.code
      : "DIAGNOSTIC_FAILED",
  };
}

function invalidDiagnosticBody(): never {
  throw new EdgeError(
    400,
    "VALIDATION_ERROR",
    "진단 API는 요청 본문을 받지 않습니다.",
  );
}

export async function assertEmptyDiagnosticRequestBody(
  request: Request,
): Promise<void> {
  const contentLength = request.headers.get("content-length")?.trim();
  if (
    contentLength !== undefined &&
    (!/^\d+$/.test(contentLength) || Number(contentLength) > 0)
  ) {
    invalidDiagnosticBody();
  }
  if (request.body === null) {
    return;
  }

  const reader = request.body.getReader();
  let hasBodyChunk = false;
  let streamEnded = false;
  try {
    for (let emptyChunks = 0; emptyChunks < 8; emptyChunks += 1) {
      const chunk = await reader.read();
      if (chunk.done) {
        streamEnded = true;
        break;
      }
      if ((chunk.value?.byteLength ?? 0) > 0) {
        hasBodyChunk = true;
        break;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  if (hasBodyChunk || !streamEnded) {
    invalidDiagnosticBody();
  }
}

export async function runDeveloperDiagnostics(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
): Promise<Record<string, unknown>> {
  requireDeveloper(actor);
  await assertEmptyDiagnosticRequestBody(request);

  const { data: limitData, error: limitError } = await clients.admin.rpc(
    "consume_developer_diagnostic_limit",
    { p_actor_profile_id: actor.profileId, p_limit: 10, p_window_seconds: 60 },
  );
  const limit = Array.isArray(limitData)
    ? limitData[0] as DiagnosticLimitRow | undefined
    : undefined;
  if (limitError || !limit) {
    projectionError(limitError);
  }
  if (!limit.allowed) {
    throw new EdgeError(
      429,
      "DIAGNOSTICS_RATE_LIMITED",
      "진단 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.",
      { "retry-after": String(Math.max(1, limit.retry_after_seconds)) },
    );
  }

  const checks = await Promise.allSettled([
    withTimeout(developerDatabaseStatus(clients, actor), 3_000),
    withTimeout(developerSchedulerStatus(clients, actor), 3_000),
  ]);
  return {
    status: checks.every((result) => result.status === "fulfilled")
      ? "passed"
      : "degraded",
    checks: [
      { id: "auth-session", status: "passed" },
      {
        id: "edge-runtime",
        status: "passed",
        detail: developerRuntimeStatus(),
      },
      diagnosticResult("database", checks[0]),
      diagnosticResult("scheduler", checks[1]),
    ],
    checkedAt: new Date().toISOString(),
  };
}
