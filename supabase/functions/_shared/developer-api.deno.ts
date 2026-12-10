import {
  assertEmptyDiagnosticRequestBody,
  backendReleaseVersion,
  changeDeveloperRoomTypeCapacity,
  createDeveloperRoom,
  developerAuditEvents,
  developerDatabaseStatus,
  developerRoomCatalog,
  developerRoomCatalogActionPath,
  developerRoomTypeCapacityPath,
  developerRuntimeStatus,
  expectedMigrationName,
  previewDeveloperRoomTypeCapacity,
  toDeveloperActivityEvent,
  toDeveloperAuditEvent,
} from "./developer-api.ts";
import { openApiDocument } from "./openapi.ts";
import { type EdgeClients, EdgeError, requireDeveloper } from "./runtime.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

Deno.test("developer runtime reports Google and purge configuration booleans only without environment enumeration", () => {
  const get = Deno.env.get;
  const keys = [
    "GOOGLE_DRIVE_CLIENT_ID",
    "GOOGLE_DRIVE_CLIENT_SECRET",
    "GOOGLE_DRIVE_REFRESH_TOKEN",
    "GOOGLE_DRIVE_ROOT_FOLDER_ID",
    "PHOTO_PURGE_INVOKE_SECRET",
    "POST_APPROVAL_ROOM_ISSUE_HANDOVER_KEY_BASE64",
  ];
  const configured = new Set<string>();
  const allowed: readonly string[] =
    openApiDocument.components.schemas.DeveloperRuntimeStatus.properties
      .configuration.required;
  try {
    Deno.env.get = (key: string) => {
      assert(
        allowed.includes(key) ||
          ["RUNTIME_ENVIRONMENT", "SUPABASE_URL"].includes(key),
        "only fixed environment names are read",
      );
      return configured.has(key) ? "synthetic-private-value" : undefined;
    };
    for (const present of [false, true]) {
      if (present) {
        keys.forEach((key) => {
          configured.add(key);
        });
      }
      const result = developerRuntimeStatus();
      const configuration = result.configuration as Record<
        string,
        { configured: boolean }
      >;
      assert(
        Object.keys(configuration).sort().join() === [...allowed].sort().join(),
        "OpenAPI exact configuration keys",
      );
      for (const key of keys) {
        assert(
          JSON.stringify(configuration[key]) ===
            JSON.stringify({ configured: present }),
          "only configured boolean for Google field",
        );
      }
      assert(
        !JSON.stringify(result).includes("synthetic-private-value"),
        "no raw configured value",
      );
    }
  } finally {
    Deno.env.get = get;
  }
});

Deno.test("developer audit query accepts all 75 approved event types and rejects 76 before RPC", async () => {
  let calls = 0;
  const clients = {
    admin: {
      rpc: (_name: string, args: Record<string, unknown>) => {
        calls += 1;
        assert(
          (args.p_event_types as unknown[]).length === 75,
          "full current inventory passed",
        );
        return Promise.resolve({ data: [], error: null });
      },
    },
  } as unknown as EdgeClients;
  const actor = {
    authUserId: "10000000-0000-4000-8000-000000000001",
    profileId: "20000000-0000-4000-8000-000000000001",
    displayName: "개발자",
    role: "developer" as const,
    mustChangePassword: false,
  };
  const query = new URLSearchParams();
  for (
    const event of openApiDocument.components.schemas.DeveloperAuditEventType
      .enum
  ) query.append("eventType", event);
  assert(query.size === 75, "actual source enum inventory");
  await developerAuditEvents(
    new Request(
      `https://example.invalid/functions/v1/api/v1/developer/audit-events?${query}`,
    ),
    clients,
    actor,
  );
  assert(calls === 1, "all 75 accepted");
  query.append("eventType", "cleaning.offline_event_resolved");
  try {
    await developerAuditEvents(
      new Request(
        `https://example.invalid/functions/v1/api/v1/developer/audit-events?${query}`,
      ),
      clients,
      actor,
    );
    throw new Error("76 must fail");
  } catch (error) {
    assert(
      error instanceof EdgeError && error.status === 400,
      "76 rejected with stable validation",
    );
  }
  assert(calls === 1, "over-limit query never reaches DB");
});

Deno.test("developer audit mapper exposes only the bounded camelCase projection", () => {
  const event = toDeveloperAuditEvent({
    id: "00000000-0000-4000-8000-000000000001",
    event_type: "account.created",
    entity_type: "profile",
    entity_id: "00000000-0000-4000-8000-000000000002",
    actor_profile_id: "00000000-0000-4000-8000-000000000003",
    actor_display_name: "개발자",
    effective_at: "2026-08-30T00:00:00.000Z",
    recorded_at: "2026-08-30T00:00:01.000Z",
    reason_code: null,
    summary: { role: "admin", status: "active" },
  });

  assert(event.eventType === "account.created", "eventType must be mapped");
  assert(event.actorProfileId !== null, "actorProfileId must be mapped");
  assert(!("before_state" in event), "raw before_state must never leak");
  assert(!("after_state" in event), "raw after_state must never leak");
});

Deno.test("developer runtime separates the bundled release from schema and engine versions", () => {
  const get = Deno.env.get;
  try {
    // No arbitrary deployment/version environment value may override the bundle.
    Deno.env.get = () => "synthetic-untrusted-version";
    const result = developerRuntimeStatus();
    const source = result.source as Record<string, unknown>;
    const schema = openApiDocument.components.schemas.DeveloperRuntimeStatus
      .properties.source;
    assert(
      backendReleaseVersion === "1.0.21",
      "current source release identity",
    );
    assert(source.releaseVersion === backendReleaseVersion, "bundled release");
    assert(
      source.apiSchemaVersion === openApiDocument.info.version,
      "schema identity comes from the same bundled OpenAPI",
    );
    assert(
      source.apiVersion === source.apiSchemaVersion,
      "legacy alias preserved",
    );
    assert(
      (result.runtime as Record<string, unknown>).version === Deno.version.deno,
      "engine version remains Deno's actual version",
    );
    assert(
      Object.keys(source).sort().join() ===
        Object.keys(schema.properties).sort().join(),
      "response source keys match the closed OpenAPI schema",
    );
    assert(
      schema.required.every((key) => typeof source[key] === "string"),
      "required source fields are present strings",
    );
    assert(schema.properties.apiVersion.deprecated, "legacy alias documented");
    assert(
      !JSON.stringify(source).includes("synthetic-untrusted-version"),
      "environment contents do not become release metadata",
    );
  } finally {
    Deno.env.get = get;
  }
});

Deno.test("developer source migration head uses a stable migration name", () => {
  assert(
    expectedMigrationName ===
      "operator_confirmed_assignment_schedule_evidence",
    "expected migration must not depend on a remote execution timestamp",
  );
  const get = Deno.env.get;
  try {
    Deno.env.get = (key: string) =>
      key === "RUNTIME_ENVIRONMENT"
        ? "local"
        : key === "SUPABASE_URL"
        ? "http://127.0.0.1:54321"
        : undefined;
    assert(
      (developerRuntimeStatus().source as Record<string, unknown>)
        .apiVersion === openApiDocument.info.version,
      "runtime source version must match the deployed OpenAPI contract",
    );
    assert(
      (developerRuntimeStatus().source as Record<string, unknown>)
        .expectedMigration === expectedMigrationName,
      "runtime source migration must match the database diagnostic expectation",
    );
  } finally {
    Deno.env.get = get;
  }
});

Deno.test("developer database diagnosis binds the actor and source head without rewriting drift", async () => {
  const originalGet = Deno.env.get;
  const actor = {
    authUserId: "10000000-0000-4000-8000-000000000001",
    profileId: "20000000-0000-4000-8000-000000000001",
    displayName: "개발자",
    role: "developer" as const,
    mustChangePassword: false,
  };
  try {
    Deno.env.get = (key: string) =>
      key === "RUNTIME_ENVIRONMENT" ? "local" : undefined;
    for (const drift of ["equal", "ahead", "behind", "unknown"]) {
      const calls: { name: string; args: Record<string, unknown> }[] = [];
      const clients = {
        admin: {
          rpc: (name: string, args: Record<string, unknown>) => {
            calls.push({ name, args });
            return Promise.resolve({
              data: name === "get_developer_database_status"
                ? {
                  expectedMigration: expectedMigrationName,
                  migrationDrift: drift,
                  rlsValid: true,
                  criticalRpcs: { get_developer_database_status: true },
                }
                : {},
              error: null,
            });
          },
        },
      } as unknown as EdgeClients;
      const result = await developerDatabaseStatus(clients, actor);
      assert(
        calls.length === 4,
        "only the existing four projections are called",
      );
      const database = calls.find((call) =>
        call.name === "get_developer_database_status"
      );
      assert(database !== undefined, "database projection is called");
      assert(
        JSON.stringify(database.args) === JSON.stringify({
          p_actor_profile_id: actor.profileId,
          p_expected_migration_name:
            (developerRuntimeStatus().source as Record<string, unknown>)
              .expectedMigration,
        }),
        "RPC receives only the exact actor and runtime source migration name",
      );
      assert(result.migrationDrift === drift, "DB drift is not made healthy");
      assert(result.rlsValid === true, "existing RLS projection is preserved");
      assert(
        (result.criticalRpcs as Record<string, unknown>)
          .get_developer_database_status === true,
        "existing RPC ACL projection is preserved",
      );
      calls.length = 0;
      for (const role of ["admin", "maid"] as const) {
        try {
          await developerDatabaseStatus(clients, { ...actor, role });
          throw new Error("non-developer must fail");
        } catch (error) {
          assert(
            error instanceof EdgeError && error.status === 403 &&
              error.code === "DEVELOPER_REQUIRED",
            "non-developer is refused before projections",
          );
        }
      }
      assert(calls.length === 0, "denied callers never reach RPC");
    }
  } finally {
    Deno.env.get = originalGet;
  }
});

Deno.test("developer database status degrades a fresh healthy heartbeat for a malformed prior envelope key", async () => {
  const names: string[] = [];
  const get = Deno.env.get;
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const publicRaw = new Uint8Array(
    await crypto.subtle.exportKey("raw", pair.publicKey),
  );
  const base64 = (value: Uint8Array) => btoa(String.fromCharCode(...value));
  const base64url = (value: Uint8Array) =>
    base64(value).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  const malformedPriorKey = base64(new Uint8Array(31).fill(9));
  const environment: Record<string, string> = {
    RUNTIME_ENVIRONMENT: "local",
    SUPABASE_URL: "http://127.0.0.1:54321",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-status-test-secret-123456",
    WEB_PUSH_BINDING_DIGEST_SECRET: "binding-status-test-secret-1234567890",
    WEB_PUSH_SUBSCRIPTION_KEY_BASE64: base64(new Uint8Array(32).fill(7)),
    WEB_PUSH_SUBSCRIPTION_KEY_VERSION: "envelope-v2",
    WEB_PUSH_SUBSCRIPTION_KEYRING_JSON: JSON.stringify({
      "envelope-v1": malformedPriorKey,
    }),
    VAPID_SUBJECT: "mailto:push@example.com",
    VAPID_CURRENT_KEY_VERSION: "vapid-v1",
    VAPID_PUBLIC_KEY: base64url(publicRaw),
    VAPID_PUBLIC_KEYRING_JSON: "{}",
    VAPID_PRIVATE_KEY: String(privateJwk.d),
    VAPID_KEYRING_JSON: "{}",
    NOTIFICATION_DELIVERY_INVOKE_SECRET:
      "notification-delivery-status-test-123456",
  };
  const clients = {
    admin: {
      rpc: (name: string) => {
        names.push(name);
        if (name === "get_developer_notification_delivery_status") {
          return Promise.resolve({
            data: {
              status: "healthy",
              lastHeartbeat: "2026-09-11T00:00:30.000Z",
              backlog: {
                due: 1,
                retrying: 0,
                deadLetter: 0,
                jobOnlyDeadLetter: 1,
                blocked: 0,
                expiredLeases: 0,
                oldestDueAt: "2026-09-11T00:00:00.000Z",
              },
              activation: { cronConfigured: true, cronActive: true },
              checkedAt: "2026-09-11T00:01:00.000Z",
            },
            error: null,
          });
        }
        if (name === "get_developer_room_pin_sheet_sync_status") {
          return Promise.resolve({
            data: {
              status: "operator_blocked",
              lastHeartbeat: null,
              backlog: {
                due: 1,
                retrying: 0,
                blocked: 1,
                expiredLeases: 0,
                oldestDueAt: null,
              },
              worker: {
                operatorBlocked: true,
                blockedReasonCode: "WRITE_OUTCOME_UNCERTAIN",
              },
              checkedAt: "2026-09-13T00:00:00.000Z",
            },
            error: null,
          });
        }
        return Promise.resolve({ data: {}, error: null });
      },
    },
  } as unknown as EdgeClients;
  let result: Record<string, unknown>;
  try {
    Deno.env.get = (key: string) => environment[key] ?? "configured";
    result = await developerDatabaseStatus(clients, {
      authUserId: "10000000-0000-4000-8000-000000000001",
      profileId: "20000000-0000-4000-8000-000000000001",
      displayName: "개발자",
      role: "developer",
      mustChangePassword: false,
    });
  } finally {
    Deno.env.get = get;
  }
  assert(
    names.length === 4,
    "database status uses four app-owned projections",
  );
  assert(
    "notificationDelivery" in result,
    "bounded delivery health is present",
  );
  const sheet = result.roomPinSheetSync as Record<string, unknown>;
  assert(
    sheet.status === "operator_blocked",
    "PIN Sheet operator block remains visible",
  );
  assert(
    (sheet.activation as Record<string, unknown>).targetApproved === false,
    "hosted target stays unapproved in Phase B",
  );
  const delivery = result.notificationDelivery as Record<string, unknown>;
  assert(
    delivery.status === "degraded",
    "malformed prior envelope key overrides a fresh healthy heartbeat",
  );
  assert(
    (delivery.activation as Record<string, unknown>)
      .functionSecretsConfigured === true,
    "Function Secrets expose only an aggregate configured boolean",
  );
  assert(
    (delivery.activation as Record<string, unknown>)
      .providerConfigurationValid === false,
    "current config validity exposes only a safe boolean",
  );
  const serialized = JSON.stringify(result).toLowerCase();
  for (
    const forbidden of [
      "endpoint",
      "sessiondigest",
      "claimdigest",
      "ciphertext",
      "providererror",
      malformedPriorKey.toLowerCase(),
    ]
  ) {
    assert(!serialized.includes(forbidden), `${forbidden} must not leak`);
  }
});

Deno.test("developer database status never reports healthy for malformed Sheet service-account configuration", async () => {
  const originalGet = Deno.env.get;
  const actor = {
    authUserId: "10000000-0000-4000-8000-000000000001",
    profileId: "20000000-0000-4000-8000-000000000001",
    displayName: "개발자",
    role: "developer" as const,
    mustChangePassword: false,
  };
  const clients = {
    admin: {
      rpc: (name: string) => {
        if (name === "get_developer_room_pin_sheet_sync_status") {
          return Promise.resolve({
            data: {
              status: "healthy",
              lastHeartbeat: {
                status: "succeeded",
                recordedAt: "2026-09-13T00:00:00.000Z",
              },
              backlog: {
                due: 0,
                retrying: 0,
                blocked: 0,
                expiredLeases: 0,
                oldestDueAt: null,
              },
              worker: { operatorBlocked: false, blockedReasonCode: null },
              checkedAt: "2026-09-13T00:00:10.000Z",
            },
            error: null,
          });
        }
        return Promise.resolve({ data: {}, error: null });
      },
    },
  } as unknown as EdgeClients;
  const baseEnvironment: Record<string, string> = {
    RUNTIME_ENVIRONMENT: "local",
    SUPABASE_PROJECT_REF: "local",
    ROOM_PIN_KEY_BASE64: "configured-room-pin-key",
    ROOM_PIN_KEY_VERSION: "room-pin-v1",
    ROOM_PIN_SHEET_SYNC_INVOKE_SECRET: "configured-sheet-secret",
    GOOGLE_SHEETS_SPREADSHEET_ID: "test-room-pin-sheet-projection-00001",
    GOOGLE_SHEETS_ROOM_PIN_TAB: "객실_PIN_현황",
  };

  try {
    for (
      const malformed of [
        {
          email: "not-a-service-account-email",
          privateKey: [
            "-----BEGIN PRIVATE",
            "KEY-----\ninvalid\n-----END PRIVATE",
            "KEY-----",
          ].join(" "),
        },
        {
          email: "sheet-worker@example.iam.gserviceaccount.com",
          privateKey: "not-a-pkcs8-private-key",
        },
      ]
    ) {
      const environment: Record<string, string> = {
        ...baseEnvironment,
        GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL: malformed.email,
        GOOGLE_SHEETS_SERVICE_ACCOUNT_PRIVATE_KEY: malformed.privateKey,
      };
      Deno.env.get = (key: string) => environment[key];
      const result = await developerDatabaseStatus(clients, actor);
      const sheet = result.roomPinSheetSync as Record<string, unknown>;
      const activation = sheet.activation as Record<string, unknown>;
      assert(
        sheet.status === "degraded",
        "malformed config must override healthy",
      );
      assert(
        activation.functionSecretsConfigured === false,
        "malformed service account must not be configuration-ready",
      );
      assert(
        activation.targetApproved === true,
        "local target must remain approved",
      );
      const serialized = JSON.stringify(result);
      assert(
        !serialized.includes(malformed.email),
        "service-account email must not leak",
      );
      assert(
        !serialized.includes(malformed.privateKey),
        "private key must not leak",
      );
    }
  } finally {
    Deno.env.get = originalGet;
  }
});

Deno.test("developer activity mapper exposes only the safe projection", () => {
  const event = toDeveloperActivityEvent({
    id: "00000000-0000-4000-8000-000000000001",
    category: "auth",
    event_type: "auth.login_failed",
    outcome: "failed",
    actor_profile_id: "00000000-0000-4000-8000-000000000002",
    actor_role: "admin",
    source: "edge.auth.login",
    resource_type: null,
    resource_id: null,
    reason_code: "INVALID_CREDENTIALS",
    request_id: "request-01",
    occurred_at: "2026-08-31T00:00:00.000Z",
    recorded_at: "2026-08-31T00:00:01.000Z",
    summary: {},
  });

  assert(event.eventType === "auth.login_failed", "event type mapped");
  assert(event.actorRole === "admin", "role snapshot mapped");
  const serialized = JSON.stringify(event).toLowerCase();
  assert(!serialized.includes("password"), "password must not leak");
  assert(!serialized.includes("token"), "token must not leak");
  assert(!serialized.includes("clientip"), "raw IP must not leak");
});

Deno.test("developer operations reject business admin and maid roles", () => {
  const actor = {
    authUserId: "00000000-0000-4000-8000-000000000001",
    profileId: "00000000-0000-4000-8000-000000000002",
    displayName: "운영자",
    role: "developer" as const,
    mustChangePassword: false,
  };
  requireDeveloper(actor);

  for (const role of ["admin", "maid"] as const) {
    try {
      requireDeveloper({ ...actor, role });
      throw new Error(`${role} must be rejected`);
    } catch (error) {
      assert(error instanceof EdgeError, `${role} must return an EdgeError`);
      assert(error.code === "DEVELOPER_REQUIRED", `${role} error code`);
    }
  }
});

Deno.test("developer diagnostics accepts hosted-style empty POST bodies", async () => {
  await assertEmptyDiagnosticRequestBody(
    new Request("https://example.test/v1/developer/diagnostics", {
      method: "POST",
    }),
  );
  await assertEmptyDiagnosticRequestBody(
    new Request("https://example.test/v1/developer/diagnostics", {
      method: "POST",
      headers: { "content-length": "0" },
      body: "",
    }),
  );
});

Deno.test("developer diagnostics rejects every non-empty request body", async () => {
  for (const body of ["{}", " ", "null", '{"check":true}']) {
    try {
      await assertEmptyDiagnosticRequestBody(
        new Request("https://example.test/v1/developer/diagnostics", {
          method: "POST",
          body,
        }),
      );
      throw new Error("non-empty diagnostics body must be rejected");
    } catch (error) {
      assert(error instanceof EdgeError, "body rejection must be EdgeError");
      assert(error.code === "VALIDATION_ERROR", "body rejection error code");
    }
  }

  try {
    await assertEmptyDiagnosticRequestBody(
      new Request("https://example.test/v1/developer/diagnostics", {
        method: "POST",
        headers: { "content-length": "0" },
        body: "{}",
      }),
    );
    throw new Error("content-length zero must not hide actual body bytes");
  } catch (error) {
    assert(error instanceof EdgeError, "actual body bytes must be rejected");
    assert(error.code === "VALIDATION_ERROR", "actual body error code");
  }
});

Deno.test("developer diagnostics rejects positive or malformed content lengths", async () => {
  for (const contentLength of ["1", "2", "invalid", "-1"]) {
    try {
      await assertEmptyDiagnosticRequestBody(
        new Request("https://example.test/v1/developer/diagnostics", {
          method: "POST",
          headers: { "content-length": contentLength },
        }),
      );
      throw new Error("invalid diagnostics content length must be rejected");
    } catch (error) {
      assert(
        error instanceof EdgeError,
        "content length rejection must be EdgeError",
      );
      assert(
        error.code === "VALIDATION_ERROR",
        "content length rejection error code",
      );
    }
  }
});

Deno.test("developer room catalog routes are exact and developer-only", async () => {
  const roomTypeId = "10000000-0000-4000-8000-000000000001";
  const roomId = "20000000-0000-4000-8000-000000000001";
  assert(
    developerRoomTypeCapacityPath(
      `/v1/developer/room-types/${roomTypeId}/capacity/preview`,
    )?.preview === true,
    "capacity preview path",
  );
  assert(
    developerRoomTypeCapacityPath(
      `/v1/developer/room-types/${roomTypeId}/capacity`,
    )?.preview === false,
    "capacity commit path",
  );
  assert(
    developerRoomCatalogActionPath(
      `/v1/developer/rooms/${roomId}/deactivation/preview`,
    )?.preview === true,
    "deactivation preview path",
  );
  assert(
    developerRoomCatalogActionPath(`/v1/developer/rooms/${roomId}/deactivate`)
      ?.preview === false,
    "deactivation commit path",
  );
  assert(
    developerRoomTypeCapacityPath(
      `/v1/developer/room-types/${roomTypeId}/capacity/preview/`,
    ) === null,
    "trailing alias rejected",
  );

  const actor = {
    authUserId: roomTypeId,
    profileId: roomId,
    displayName: "개발자",
    role: "developer" as const,
    mustChangePassword: false,
  };
  let calls = 0;
  const clients = {
    admin: {
      rpc: () => {
        calls += 1;
        return Promise.resolve({
          data: {
            generatedAt: "2026-09-21T00:00:00Z",
            summary: {},
            roomTypes: [],
            rooms: [],
          },
          error: null,
        });
      },
    },
  } as unknown as EdgeClients;
  await developerRoomCatalog(clients, actor);
  assert(calls === 1, "developer catalog uses one RPC");
  for (const role of ["admin", "maid"] as const) {
    try {
      await developerRoomCatalog(clients, { ...actor, role });
      throw new Error("business role must be denied");
    } catch (error) {
      assert(
        error instanceof EdgeError && error.code === "DEVELOPER_REQUIRED",
        "stable role denial",
      );
    }
  }
});

Deno.test("developer capacity and room creation preserve CAS and idempotency inputs", async () => {
  const actor = {
    authUserId: "10000000-0000-4000-8000-000000000001",
    profileId: "20000000-0000-4000-8000-000000000001",
    displayName: "개발자",
    role: "developer" as const,
    mustChangePassword: false,
  };
  const calls: Array<{ name: string; parameters: Record<string, unknown> }> =
    [];
  const clients = {
    admin: {
      rpc: (name: string, parameters: Record<string, unknown>) => {
        calls.push({ name, parameters });
        return Promise.resolve({ data: { ok: true }, error: null });
      },
    },
  } as unknown as EdgeClients;
  const roomTypeId = "30000000-0000-4000-8000-000000000001";
  await previewDeveloperRoomTypeCapacity(
    new Request("https://example.test", {
      method: "POST",
      body: JSON.stringify({
        baseOccupancy: 2,
        maxOccupancy: 4,
        expectedVersion: 3,
      }),
    }),
    clients,
    actor,
    roomTypeId,
  );
  await changeDeveloperRoomTypeCapacity(
    new Request("https://example.test", {
      method: "PATCH",
      headers: { "idempotency-key": "capacity-001" },
      body: JSON.stringify({
        baseOccupancy: 2,
        maxOccupancy: 4,
        expectedVersion: 3,
        impactFingerprint: "a".repeat(64),
        reasonCode: "CAPACITY_POLICY_CHANGE",
      }),
    }),
    clients,
    actor,
    roomTypeId,
  );
  await createDeveloperRoom(
    new Request("https://example.test", {
      method: "POST",
      headers: { "idempotency-key": "room-create-001" },
      body: JSON.stringify({
        roomNumber: "0001",
        roomTypeId,
        expectedRoomTypeVersion: 3,
        reasonCode: "ROOM_CATALOG_ADD",
      }),
    }),
    clients,
    actor,
  );
  let invalid: unknown;
  try {
    await createDeveloperRoom(
      new Request("https://example.test", {
        method: "POST",
        headers: { "idempotency-key": "room-create-002" },
        body: JSON.stringify({
          roomNumber: "12345",
          roomTypeId,
          expectedRoomTypeVersion: 3,
          reasonCode: "ROOM_CATALOG_ADD",
        }),
      }),
      clients,
      actor,
    );
  } catch (error) {
    invalid = error;
  }
  assert(
    invalid instanceof EdgeError && invalid.status === 400 &&
      calls.length === 3,
    "five digits rejected before storage",
  );
  assert(calls[0].parameters.p_expected_version === 3, "preview CAS");
  assert(
    calls[1].parameters.p_idempotency_key === "capacity-001",
    "capacity idempotency",
  );
  assert(
    typeof calls[1].parameters.p_request_hash === "string",
    "capacity request hash",
  );
  assert(
    calls[2].parameters.p_room_number === "0001",
    "room number stays a string",
  );
  assert(
    typeof calls[2].parameters.p_room_id === "string",
    "server creates immutable room id",
  );
});
