import { type ApiHandlerDependencies, handleApiRequest } from "./index.ts";
import type { EdgeActor, EdgeClients } from "../_shared/runtime.ts";
import { authenticate, EdgeError } from "../_shared/runtime.ts";
import { PhotoError } from "../_shared/photo-binary.ts";
import { PhotoService, type PhotoTiming } from "../_shared/photo-service.ts";

Deno.test("field readiness routes retain independent PIN warnings and bind current session, CAS and idempotency", async () => {
  const room = "10000000-0000-4000-8000-000000000142";
  const readPath = `/v1/rooms/${room}/readiness-resolution`;
  const commandPath = `/v1/rooms/${room}/readiness/confirm`;
  const body = { expectedRoomVersion: 5, confirmed: true };
  const resolution = {
    roomId: room,
    roomStateVersion: 5,
    evaluatedAt: "2026-12-10T03:00:00Z",
    initialReadinessStatus: "NOT_APPLICABLE",
    fieldReadinessStatus: "NEEDS_CONFIRMATION",
    readinessReasonCodes: ["CLEANING_REQUIRED", "PIN_UNCONFIGURED"],
    allowedActions: [
      "RESOLVE_ROOM_BLOCKS",
      "CONFIRM_FIELD_READINESS",
      "CREATE_ADDITIONAL_CLEANING_REQUEST",
    ],
    activeCleaningTargetIds: [],
  };
  const receipt = {
    roomId: room,
    roomStateVersion: 6,
    confirmedAt: "2026-12-10T03:01:00Z",
  };
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const deps: ApiHandlerDependencies = {
    authenticateRequest: () => Promise.resolve(actor),
    createClients: () =>
      ({
        admin: {
          rpc(name: string, args: Record<string, unknown>) {
            calls.push({ name, args });
            return Promise.resolve({
              data: {
                ...(name === "get_room_readiness_resolution"
                  ? resolution
                  : receipt),
                privateAudit: "must-not-leak",
              },
              error: null,
            });
          },
        },
      }) as unknown as EdgeClients,
  };
  const read = await handleApiRequest(request("GET", readPath), deps);
  assert(
    read.status === 200 && read.headers.get("cache-control") === "no-store",
    "private current-state resolution",
  );
  assert(
    JSON.stringify(await read.json()) === JSON.stringify({ resolution }),
    "resolution preserves both readiness axes and no private audit",
  );
  for (let i = 0; i < 2; i++) {
    const confirmation = await handleApiRequest(
      request("POST", commandPath, body),
      deps,
    );
    assert(
      confirmation.status === 200 &&
        confirmation.headers.get("cache-control") === "no-store",
      "private command and retry",
    );
    assert(
      JSON.stringify(await confirmation.json()) ===
        JSON.stringify({ confirmation: receipt }),
      "exact observation receipt on retry",
    );
  }
  assert(
    calls.map((call) => call.name).join() ===
      "get_room_readiness_resolution,confirm_room_field_readiness,confirm_room_field_readiness",
    "new paths dispatch only their exact RPC",
  );
  for (const call of calls) {
    assert(
      call.args.p_actor_profile_id === actor.profileId &&
        call.args.p_session_id === "70000000-0000-4000-8000-000000000001" &&
        call.args.p_room_id === room,
      "verified current session and room bound at RPC boundary",
    );
  }
  assert(
    calls[1].args.p_expected_room_version === 5 &&
      calls[1].args.p_confirmed === true &&
      calls[1].args.p_idempotency_key === "room-route-regression-0001" &&
      /^[0-9a-f]{64}$/.test(String(calls[1].args.p_request_hash)) &&
      calls[1].args.p_request_hash === calls[2].args.p_request_hash,
    "CAS and replay identity reach the command unchanged",
  );
});

Deno.test("field readiness HTTP errors stay private and invalid routes never execute a business command", async () => {
  const room = "10000000-0000-4000-8000-000000000142";
  const readPath = `/v1/rooms/${room}/readiness-resolution`;
  const commandPath = `/v1/rooms/${room}/readiness/confirm`;
  const body = { expectedRoomVersion: 5, confirmed: true };
  const calls: string[] = [];
  let failure: string | null = null;
  const deps: ApiHandlerDependencies = {
    authenticateRequest: () => Promise.resolve(actor),
    createClients: () =>
      ({
        admin: {
          rpc(name: string) {
            calls.push(name);
            return Promise.resolve({
              data: {
                roomId: room,
                roomStateVersion: 6,
                confirmedAt: "2026-12-10T03:01:00Z",
              },
              error: failure ? { message: `${failure} must-not-leak` } : null,
            });
          },
        },
      }) as unknown as EdgeClients,
  };
  for (const [method, path] of [["GET", readPath], ["POST", commandPath]]) {
    for (
      const restricted of [{ ...actor, role: "maid" as const }, {
        ...actor,
        role: "developer" as const,
      }, { ...actor, mustChangePassword: true }]
    ) {
      const denied = await handleApiRequest(
        request(method, path, method === "POST" ? body : undefined),
        {
          ...deps,
          authenticateRequest: () => Promise.resolve(restricted),
        },
      );
      assert(
        denied.status === 403 &&
          denied.headers.get("cache-control") === "no-store",
        "read and command require a business administrator after password change",
      );
    }
    const expired = await handleApiRequest(
      request(method, path, method === "POST" ? body : undefined),
      {
        ...deps,
        authenticateRequest: () =>
          Promise.reject(
            new EdgeError(401, "SESSION_REVOKED", "Session expired"),
          ),
      },
    );
    assert(
      expired.status === 401 &&
        expired.headers.get("cache-control") === "no-store",
      "expired-session errors are not cached",
    );
  }
  for (
    const invalid of [
      request("GET", `${readPath}?at=2020-01-01`),
      request("POST", commandPath, { ...body, confirmed: false }),
      request("POST", commandPath, { ...body, inspected: true }),
      request("POST", `${commandPath}?at=2020-01-01`, body),
    ]
  ) {
    const response = await handleApiRequest(invalid, deps);
    assert(
      response.status === 400 &&
        response.headers.get("cache-control") === "no-store" &&
        await errorCode(response) === "ROOM_FIELD_READINESS_INVALID_INPUT",
      "caller cannot backdate or substitute an inspection approval",
    );
  }
  for (
    const [method, path] of [["POST", readPath], ["GET", commandPath], [
      "POST",
      `${commandPath}/extra`,
    ], ["GET", `${readPath}/extra`]]
  ) {
    const response = await handleApiRequest(
      request(method, path, method === "POST" ? body : undefined),
      deps,
    );
    assert(
      response.status === 404 &&
        await errorCode(response) === "ROUTE_NOT_FOUND",
      "wrong methods and suffix paths have no handler",
    );
  }
  assert(
    calls.every((name) => name === "record_authorization_denial"),
    "rejected admission never runs a readiness command",
  );
  for (
    const code of [
      "STALE_VERSION",
      "ROOM_FIELD_READINESS_BLOCKED",
      "ROOM_FIELD_READINESS_NOT_ELIGIBLE",
    ]
  ) {
    failure = code;
    const response = await handleApiRequest(
      request("POST", commandPath, body),
      deps,
    );
    assert(
      response.status === 409 &&
        response.headers.get("cache-control") === "no-store",
      "fresh provider conflicts require a new read",
    );
    const payload = await response.json();
    assert(
      payload.error.code === code &&
        !JSON.stringify(payload).includes("must-not-leak"),
      "public stable conflict without database context",
    );
  }
});

Deno.test("#678 explicit room readiness uses the administrator route and returns the exact receipt", async () => {
  const roomId = "10000000-0000-4000-8000-000000000678";
  const path = `/v1/rooms/${roomId}/initial-readiness/confirm`;
  const body = { expectedRoomVersion: 3, confirmed: true };
  const receipt = {
    roomId,
    roomStateVersion: 4,
    confirmedAt: "2026-12-09T08:00:00Z",
  };
  const calls: string[] = [];
  const deps: ApiHandlerDependencies = {
    authenticateRequest: () => Promise.resolve(actor),
    createClients: () =>
      ({
        admin: {
          rpc: (name: string) => {
            calls.push(name);
            return Promise.resolve({ data: receipt, error: null });
          },
        },
      }) as unknown as EdgeClients,
  };
  const res = await handleApiRequest(request("POST", path, body), deps);
  assert(
    res.status === 200 && res.headers.get("cache-control") === "no-store",
    "private confirmation",
  );
  assert(
    JSON.stringify((await res.json()).confirmation) === JSON.stringify(receipt),
    "confirmation receipt",
  );
  const invalid = await handleApiRequest(
    request("POST", path, { ...body, confirmed: false }),
    deps,
  );
  assert(invalid.status === 400, "explicit confirmation required");
  const denied = await handleApiRequest(request("POST", path, body), {
    ...deps,
    authenticateRequest: () => Promise.resolve({ ...actor, role: "maid" }),
  });
  assert(
    denied.status === 403 && denied.headers.get("cache-control") === "no-store",
    "administrator required",
  );
  assert(
    calls.filter((name) => name === "confirm_room_initial_readiness").length ===
      1,
    "single successful command",
  );
});
Deno.test("#625 PIN recovery routes enforce admin-only session, project exact metadata and handle same-key confirmation", async () => {
  const room = "10000000-0000-4000-8000-000000000625";
  const state = {
    roomId: room,
    pinVersion: 4,
    pinSyncStatus: "mismatch",
    recoveryState: "sheet_pending",
    allowedActions: ["confirm_sheet"],
  };
  const url = "/v1/rooms/" + room + "/pin-recovery";
  const fakeSecret = "synthetic-only-625-test-data";
  const rpcCalls: string[] = [];
  let failure: string | null = null;
  const deps: ApiHandlerDependencies = {
    authenticateRequest: () => Promise.resolve(actor),
    createClients: () =>
      ({
        admin: {
          rpc: (name: string, args: Record<string, unknown>) => {
            rpcCalls.push(name);
            assert(
              !JSON.stringify(args).includes(fakeSecret),
              "no plaintext RPC argument",
            );
            return Promise.resolve({
              error: failure ? { message: failure } : null,
              data: name === "get_room_pin_recovery_state"
                ? { ...state, privateDetail: fakeSecret }
                : { kind: "verified" },
            });
          },
        },
      }) as unknown as EdgeClients,
  };
  const before = await handleApiRequest(request("GET", url), deps);
  assert(
    before.status === 200 && before.headers.get("cache-control") === "no-store",
    "no-store authorized status",
  );
  assert(
    JSON.stringify((await before.json()).recovery) === JSON.stringify(state),
    "closed state data",
  );
  const denied = await handleApiRequest(request("GET", url), {
    ...deps,
    authenticateRequest: () => Promise.resolve({ ...actor, role: "maid" }),
  });
  assert(
    denied.status === 403 && denied.headers.get("cache-control") === "no-store",
    "only active administrator",
  );
  assert(!((await denied.text()).includes(fakeSecret)), "private error");
  const invalid = await handleApiRequest(
    request("POST", url + "/confirm-sheet", { observedPin: fakeSecret }),
    deps,
  );
  assert(
    invalid.status === 400 && !(await invalid.text()).includes(fakeSecret),
    "strict request",
  );
  assert(
    rpcCalls.filter((name) => name !== "record_authorization_denial").join(
      ",",
    ) ===
      "get_room_pin_recovery_state",
    "denied and invalid requests did not reach PIN commands",
  );
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(2049));
    },
    cancel() {
      cancelled = true;
    },
  });
  const validRequest = request("POST", url + "/confirm-sheet", {});
  const tooLarge = await handleApiRequest(
    new Request(validRequest.url, {
      method: "POST",
      headers: validRequest.headers,
      body: stream,
    }),
    deps,
  );
  assert(tooLarge.status === 413 && cancelled, "bounded streamed PIN body");
  assert(tooLarge.headers.get("cache-control") === "no-store", "private error");
  const syntheticVars: Record<string, string> = {
    ROOM_PIN_KEY_BASE64: btoa("a".repeat(32)),
    ROOM_PIN_KEY_VERSION: "test",
    ROOM_PIN_KEYRING_JSON: "{}",
    RESERVATION_PII_KEY_BASE64: btoa("b".repeat(32)),
    RESERVATION_PII_KEYRING_JSON: "{}",
    WEB_PUSH_SUBSCRIPTION_KEY_BASE64: btoa("c".repeat(32)),
    WEB_PUSH_SUBSCRIPTION_KEYRING_JSON: "{}",
    RUNTIME_ENVIRONMENT: "test",
    SUPABASE_URL: "http://localhost:54321",
    SUPABASE_PROJECT_REF: "test",
    ROOM_PIN_TRANSFER_HMAC_SECRET: "synthetic-room-pin-transfer-secret-625",
  };
  const previous = Object.fromEntries(
    Object.keys(syntheticVars).map((key) => [key, Deno.env.get(key)]),
  );
  try {
    for (const [key, value] of Object.entries(syntheticVars)) {
      Deno.env.set(key, value);
    }
    const body = { expectedPinVersion: 4, observedPin: fakeSecret };
    const done = await handleApiRequest(
      request("POST", url + "/confirm-sheet", body),
      deps,
    );
    assert(
      done.status === 200 && done.headers.get("cache-control") === "no-store",
      "private confirmation",
    );
    const content = await done.json();
    assert(
      content.confirmation?.roomId === room &&
        content.confirmation?.pinSyncStatus === "verified",
      "receipt",
    );
    assert(!JSON.stringify(content).includes(fakeSecret), "private response");
    failure = "SHEET_PIN_CONFIRMATION_RATE_LIMITED";
    const rate = await handleApiRequest(
      request("POST", url + "/confirm-sheet", body),
      deps,
    );
    assert(
      rate.status === 429 && rate.headers.get("Retry-After") === "600",
      "shared rate response",
    );
    assert(await errorCode(rate) === failure, "safe rate code");
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  }
});

Deno.test("room READY correction routes expose private preview/commit and stable conflict envelopes", async () => {
  const room = "10000000-0000-4000-8000-000000000142";
  const proof = {
    impactFingerprint: "a".repeat(64),
    evaluatedAt: "2026-10-30T03:00:00Z",
    expiresAt: "2026-10-30T03:05:00Z",
  };
  const preview = {
    roomId: room,
    targetStatus: "READY",
    roomStateVersion: 3,
    canApply: true,
    blockingReasons: [],
    requiresConfirmation: true,
    requiresEarningAcknowledgement: false,
    effects: {
      cleaningTargets: [],
      operationBlockIds: [],
      roomIssueIds: [],
      candleCount: 0,
      displayStatusOverride: "READY",
    },
    warnings: [],
    ...proof,
  };
  const result = {
    roomId: room,
    targetStatus: "READY",
    roomStateVersion: 4,
    recordedAt: "2026-10-30T03:01:00Z",
    cancelledCleaningTargetIds: [],
    releasedOperationBlockIds: [],
    resolvedRoomIssueIds: [],
    candlesCleared: false,
  };
  const base = {
    targetStatus: "READY",
    reasonCode: "ADMIN_ROOM_READY_CORRECTION",
  };
  const body = {
    ...base,
    expectedRoomVersion: 3,
    ...proof,
    confirmed: true,
    acknowledgeNoNewEarnings: false,
    confirmPhysicalCandleRemoval: false,
  };
  const calls: string[] = [];
  let fail = false;
  const dependencies: ApiHandlerDependencies = {
    authenticateRequest: () => Promise.resolve({ ...actor, role: "admin" }),
    createClients: () =>
      ({
        admin: {
          rpc(name: string) {
            calls.push(name);
            return Promise.resolve({
              data: fail
                ? null
                : name === "preview_room_ready_correction"
                ? preview
                : result,
              error: fail
                ? { message: "ROOM_READY_PREVIEW_STALE: private detail" }
                : null,
            });
          },
        },
      }) as unknown as EdgeClients,
  };
  const path = `/v1/rooms/${room}/ready-correction`;
  for (
    const [suffix, payload, key] of [["/preview", base, "preview"], [
      "",
      body,
      "correction",
    ]] as const
  ) {
    const response = await handleApiRequest(
      request("POST", path + suffix, payload),
      dependencies,
    );
    assert(
      response.status === 200 &&
        response.headers.get("cache-control") === "no-store",
      "private success",
    );
    const data = await response.json();
    assert(data[key]?.roomId === room, "documented envelope");
  }
  assert(
    calls.join(",") ===
      "preview_room_ready_correction,apply_room_ready_correction",
    "exact dispatch",
  );
  fail = true;
  const conflict = await handleApiRequest(
    request("POST", path, body),
    dependencies,
  );
  assert(
    conflict.status === 409 &&
      conflict.headers.get("cache-control") === "no-store",
    "private conflict",
  );
  assert(
    await errorCode(conflict) === "ROOM_READY_PREVIEW_STALE",
    "stable reload guidance",
  );
  fail = false;
  const denied = await handleApiRequest(request("POST", path, body), {
    ...dependencies,
    authenticateRequest: () => Promise.resolve({ ...actor, role: "maid" }),
  });
  assert(denied.status === 403, "business admin only");
  await denied.body?.cancel();
  const before = calls.length;
  for (const wrongPath of [path + "/preview/sibling", path + "/sibling"]) {
    const response = await handleApiRequest(
      request("POST", wrongPath, body),
      dependencies,
    );
    assert(response.status === 404, "siblings do not dispatch");
    await response.body?.cancel();
  }
  assert(calls.length === before, "wrong routes do not call commands");
});

for (const prefix of ["", "/api"]) {
  Deno.test(`photo batch metadata route ${prefix || "root"} uses limited live session and atomic RPC`, async () => {
    const uid = (n: number) =>
      `41100000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    const payload = {
      assignmentId: uid(3),
      assignmentRevision: 2,
      expectedCollectionRevision: 0,
      items: [5, 6].map((n) => ({
        photoItemId: uid(n),
        expectedItemRevision: 0,
        idempotencyKey: `photo-key-${n}`,
      })),
    };
    let called = 0;
    const clients = {
      publicClient: {
        auth: {
          getUser: () =>
            Promise.resolve({
              data: { user: { id: actor.authUserId } },
              error: null,
            }),
        },
      },
      admin: {
        from: () => ({
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: {
                    id: actor.profileId,
                    auth_user_id: actor.authUserId,
                    display_name: "test",
                    role: "maid",
                    status: "upload_only",
                    must_change_password: false,
                  },
                  error: null,
                }),
            }),
          }),
        }),
        rpc: (name: string, args: Record<string, unknown>) => {
          if (name === "is_active_auth_session") {
            return Promise.resolve({ data: true, error: null });
          }
          assert(
            name === "admit_photo_collection_upload_batch",
            "one metadata RPC",
          );
          assert(
            args.p_actor_profile_id === actor.profileId &&
              typeof args.p_session_id === "string",
            "live actor/session bound",
          );
          assert(
            !JSON.stringify(args).includes("photo-key"),
            "raw keys not forwarded",
          );
          called++;
          return Promise.resolve({
            data: {
              batchId: uid(9),
              maximumConcurrentTransfers: 2,
              items: payload.items.map((item) => ({
                photoItemId: item.photoItemId,
                expiresAt: "2026-10-25T05:00:00Z",
                quotaWarning: false,
              })),
            },
            error: null,
          });
        },
      },
    } as unknown as EdgeClients;
    const service = new PhotoService(clients.admin, () => {
      throw new Error("provider forbidden for metadata");
    }, async () => {
      throw new Error("decoder forbidden");
    });
    const req = request(
      "POST",
      `${prefix}/v1/attempts/${uid(7)}/photo-slots/${uid(8)}/upload-batches`,
      payload,
    );
    req.headers.set("idempotency-key", "batch-key-1");
    const response = await handleApiRequest(req, {
      createClients: () => clients,
      photoService: () => service,
      authenticateRequest: () => {
        throw new Error("ordinary discovery must not replace limited auth");
      },
    });
    assert(
      response.status === 200 && called === 1,
      "atomic metadata route succeeded",
    );
    assert(
      response.headers.get("cache-control") === "no-store",
      "private response",
    );
    const body = await response.json();
    assert(
      body.maximumConcurrentTransfers === 2 && body.items.length === 2,
      "bounded pair only",
    );
  });
}

Deno.test("#411 thumbnail takes ordinary auth and preserves private binary headers", async () => {
  let authentications = 0, reads = 0;
  const token = `h.${
    btoa(JSON.stringify({ session_id: "10000000-0000-4000-8000-000000000001" }))
  }.synthetic`;
  const service = {
    withTiming: () => service,
    timingHeader: () => "photo_db;dur=1.0, photo_drive;dur=2.0",
    content: (
      _request: Request,
      identity: { role: string },
      photoId: string,
      representation: string,
    ) => {
      assert(
        identity.role === "admin" &&
          photoId === "10000000-0000-4000-8000-000000000411" &&
          representation === "thumbnail",
        "exact read route and identity",
      );
      reads++;
      return Promise.resolve(
        new Response(new Uint8Array([1, 2]), {
          headers: {
            "content-type": "image/jpeg",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            "content-disposition": 'inline; filename="thumbnail.jpg"',
          },
        }),
      );
    },
  };
  for (const prefix of ["/api", "/functions/v1/api"]) {
    const response = await handleApiRequest(
      new Request(
        `https://api.example${prefix}/v1/photos/10000000-0000-4000-8000-000000000411/thumbnail`,
        {
          headers: { authorization: `Bearer ${token}` },
        },
      ),
      {
        createClients: () => ({}) as EdgeClients,
        authenticateRequest: () => {
          authentications++;
          return Promise.resolve({ ...actor, role: "admin" });
        },
        photoService: () => service as unknown as PhotoService,
      },
    );
    assert(
      response.status === 200 &&
        response.headers.get("cache-control") === "no-store",
      "private success",
    );
    assert(
      response.headers.get("content-type") === "image/jpeg" &&
        !response.headers.has("location"),
      "no provider URL",
    );
    assert(
      response.headers.get("access-control-expose-headers") ===
        "Content-Disposition, Server-Timing",
      "safe exposed headers",
    );
  }
  assert(
    authentications === 2 && reads === 2,
    "full auth every request, no limited identity path",
  );
});

Deno.test("#317 PIN 5xx logs correlate server UUID without secrets across all operations", async () => {
  const paths = [
    "pins/bootstrap",
    "room/pin/reveal",
    "room/pin/generated/confirm",
    "room/pin-changes/prepare",
    "room/pin-changes/lease/confirm",
    "room/pin-changes/lease/rollback",
  ];
  const records: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    records.push(args);
  };
  const supplied = "10000000-0000-4000-8000-000000000001";
  try {
    for (const path of paths) {
      for (
        const failure of [
          new EdgeError(503, "ROOM_PIN_KEY_UNAVAILABLE", "safe"),
          new Error("synthetic-secret-raw"),
          new EdgeError(503, "synthetic-secret-code", "safe"),
        ]
      ) {
        const deps: ApiHandlerDependencies = {
          createClients: () => ({}) as EdgeClients,
          authenticateRequest: () => Promise.reject(failure),
        };
        const before = records.length;
        const response = await handleApiRequest(
          new Request(
            `https://api.example/api/v1/rooms/${path}?pin=synthetic-secret-query`,
            {
              method: "POST",
              headers: {
                "x-request-id": supplied,
                authorization: "Bearer synthetic-secret-token",
                "content-type": "application/json",
              },
              body: "{}",
            },
          ),
          deps,
        );
        const body = await response.json();
        assert(
          response.status === (failure instanceof EdgeError ? 503 : 500),
          "expected failure",
        );
        assert(
          response.headers.get("cache-control") === "no-store",
          "no cache",
        );
        assert(
          body.requestId !== supplied &&
            /^[0-9a-f-]{14}4[0-9a-f-]{21}$/.test(body.requestId),
          "server UUID",
        );
        assert(records.length === before + 1, "exactly one diagnostic");
        const record = JSON.parse(String(records.at(-1)?.[0]));
        assert(
          record.requestId === body.requestId &&
            record.status === response.status,
          "response correlation",
        );
        assert(
          Object.keys(record).sort().join(",") ===
            "code,operation,requestId,status",
          "closed projection",
        );
        assert(
          record.code ===
            (failure instanceof EdgeError &&
                failure.code === "ROOM_PIN_KEY_UNAVAILABLE"
              ? failure.code
              : "INTERNAL_SERVER_ERROR"),
          "allowlist",
        );
      }
    }
    const before = records.length;
    const denied = await handleApiRequest(
      new Request("https://api.example/api/v1/rooms/room/pin/reveal", {
        method: "POST",
      }),
      {
        createClients: () => ({}) as EdgeClients,
        authenticateRequest: () =>
          Promise.reject(new EdgeError(401, "INVALID_ACCESS_TOKEN", "denied")),
      },
    );
    assert(
      denied.status === 401 && records.length === before,
      "4xx not logged",
    );
    await denied.body?.cancel();
    assert(
      !JSON.stringify(records).includes("synthetic-secret"),
      "no secret canaries in logs",
    );
  } finally {
    console.error = original;
  }
});

Deno.test("successful room reads expose only fixed durations and one common total", async () => {
  const deps: ApiHandlerDependencies = {
    createClients: () =>
      ({
        admin: { rpc: () => Promise.resolve({ data: [], error: null }) },
      }) as unknown as EdgeClients,
    authenticateRequest: () =>
      Promise.resolve({
        authUserId: "synthetic",
        profileId: "synthetic",
        displayName: "synthetic",
        role: "admin",
        mustChangePassword: false,
      }),
  };
  const token = `h.${
    btoa(JSON.stringify({ session_id: "10000000-0000-4000-8000-000000000001" }))
  }.synthetic`;
  for (const prefix of ["/api", "/functions/v1/api"]) {
    const response = await handleApiRequest(
      new Request(`https://api.example${prefix}/v1/rooms`, {
        headers: {
          authorization: `Bearer ${token}`,
          "server-timing": "private-secret",
        },
      }),
      deps,
    );
    assert(response.status === 200, "success");
    assert(
      /^rooms_auth;dur=\d+\.\d, rooms_rpc;dur=\d+\.\d, rooms_convert;dur=\d+\.\d, api_total;dur=\d+\.\d$/
        .test(
          response.headers.get("server-timing") ?? "",
        ),
      "numeric only",
    );
    assert(
      response.headers.get("access-control-expose-headers") === "Server-Timing",
      "browser-readable",
    );
    assert(
      JSON.stringify(await response.json()) === JSON.stringify({ rooms: [] }),
      "same payload",
    );
  }
  const denied = await handleApiRequest(
    new Request("https://api.example/api/v1/rooms"),
    {
      ...deps,
      authenticateRequest: () =>
        Promise.reject(new EdgeError(401, "INVALID_ACCESS_TOKEN", "denied")),
    },
  );
  assert(
    denied.status === 401 && !denied.headers.has("server-timing"),
    "no denial timing",
  );
  await denied.body?.cancel();
});

Deno.test("#711 read timing preserves CORS, redacts logs and excludes failed or unrelated requests", async () => {
  const previous = Deno.env.get("CORS_ORIGINS");
  const origin = "https://rooms.example";
  const logs: unknown[][] = [];
  const original = console.info;
  const calls: string[] = [];
  const deps = routeDependencies(calls);
  try {
    Deno.env.set("CORS_ORIGINS", origin);
    console.info = (...args: unknown[]) => logs.push(args);
    for (
      const [path, event, bucket] of [
        ["/v1/rooms?serviceDate=2026-09-04", "rooms_read_timing", "1-50"],
        [
          "/v1/assignments/commit-impact?serviceDate=2026-09-04",
          "assignment_impact_read_timing",
          "0",
        ],
      ]
    ) {
      const req = request("GET", path);
      req.headers.set("origin", origin);
      const response = await handleApiRequest(req, deps);
      assert(
        response.status === 200 &&
          response.headers.get("access-control-allow-origin") === origin &&
          response.headers.get("access-control-expose-headers") ===
            "Server-Timing" &&
          response.headers.get("cache-control") === "no-store" &&
          response.headers.get("vary") === "Origin",
        "readable only under existing origin policy",
      );
      await response.body?.cancel();
      assert(logs.length === 1 && logs[0].length === 1, "one event per read");
      const logged = JSON.parse(String(logs.pop()?.[0]));
      const rooms = event === "rooms_read_timing";
      assert(
        Object.keys(logged).sort().join() ===
            (rooms
              ? "durationsMs,event,firstRequest,mode,rows"
              : "durationsMs,event,rows") &&
          (!rooms ||
            (typeof logged.firstRequest === "boolean" &&
              logged.mode === "UNKNOWN")) &&
          logged.event === event && logged.rows === bucket &&
          Object.keys(logged.durationsMs).sort().join() ===
            (rooms ? "auth,convert,rpc,serialize,total" : "auth,convert,rpc") &&
          Object.values(logged.durationsMs).every((ms) =>
            typeof ms === "number" && Number.isInteger(ms) && ms >= 0 &&
            ms <= 3600000
          ),
        "only fixed fields and bounded numbers, no IDs, dates or body",
      );
    }
    assert(
      calls.join() ===
        "get_room_board_arrival_projection,get_assignment_commit_impact",
      "timing never repeats the RPC",
    );
    for (const path of ["/v1/rooms?extra=1", "/v1/assignments/commit-impact"]) {
      const error = await handleApiRequest(request("GET", path), deps);
      assert(
        error.status === 400 && !error.headers.has("server-timing"),
        "no durations on invalid query",
      );
      await error.body?.cancel();
    }
    const other = await handleApiRequest(
      request("GET", "/v1/room-types"),
      deps,
    );
    assert(
      other.status === 200 &&
        /^api_total;dur=\d+\.\d$/.test(
          other.headers.get("server-timing") ?? "",
        ),
      "unrelated read still has only the common metric",
    );
    await other.body?.cancel();
    assert(logs.length === 0, "no projection event for other routes or errors");
  } finally {
    console.info = original;
    if (previous === undefined) Deno.env.delete("CORS_ORIGINS");
    else Deno.env.set("CORS_ORIGINS", previous);
  }
});

Deno.test("#717 room reads measure verified auth in order and never reuse a revoked session", async () => {
  const calls: string[] = [];
  const logs: string[] = [];
  const original = console.info;
  let revoked = false;
  const deps: ApiHandlerDependencies = {
    authenticateRequest: authenticate,
    createClients: () => ({
      publicClient: {
        auth: {
          getUser() {
            calls.push("getUser");
            return { data: { user: { id: actor.authUserId } }, error: null };
          },
        },
      },
      admin: {
        rpc(name: string) {
          calls.push(name);
          if (name === "get_active_auth_context") {
            return {
              error: null,
              data: revoked ? { code: "SESSION_REVOKED" } : {
                code: "OK",
                profile: {
                  id: actor.profileId,
                  auth_user_id: actor.authUserId,
                  display_name: actor.displayName,
                  role: actor.role,
                  must_change_password: false,
                },
              },
            };
          }
          return {
            error: null,
            data: [{ ...roomRow, projection_mode: "LIVE" }],
          };
        },
      },
    } as unknown as EdgeClients),
  };
  try {
    console.info = (log: string) => logs.push(log);
    for (const dated of [false, true]) {
      const path = dated ? "/v1/rooms?serviceDate=2026-09-04" : "/v1/rooms";
      const response = await handleApiRequest(request("GET", path), deps);
      await response.body?.cancel();
      assert(response.status === 200, "authenticated list");
      const log = JSON.parse(logs.pop() ?? "null");
      assert(
        log.mode === (dated ? "LIVE_TODAY" : "LIVE_DEFAULT") &&
          (!dated || log.firstRequest === false) &&
          Object.keys(log.durationsMs).sort().join() ===
            "auth,authContext,convert,getUser,rpc,serialize,total" &&
          Object.values(log.durationsMs).every((ms) =>
            typeof ms === "number" && Number.isInteger(ms) && ms >= 0 &&
            ms <= log.durationsMs.total
          ),
        "bounded stages, DB mode, second call cannot be first",
      );
      assert(
        calls.splice(0).join() ===
          "getUser,get_active_auth_context,get_room_board_arrival_projection",
        "one ordered auth and board read per request",
      );
    }
    revoked = true;
    const denied = await handleApiRequest(request("GET", "/v1/rooms"), deps);
    await denied.body?.cancel();
    assert(
      denied.status === 401 && !denied.headers.has("server-timing") &&
        logs.length === 0 && calls.join() === "getUser,get_active_auth_context",
      "revocation blocks board and timing",
    );
  } finally {
    console.info = original;
  }
});

Deno.test("#406 PUT preflight preserves exact origins and all CAS headers without auth or DB", async () => {
  const previous = Deno.env.get("CORS_ORIGINS");
  const origins = [
    "https://room-management-system-prod.vercel.app",
    "https://synthetic-preview.example",
  ];
  Deno.env.set("CORS_ORIGINS", origins.join(","));
  let calls = 0;
  const dependencies: ApiHandlerDependencies = {
    createClients: () => {
      calls++;
      throw new Error("preflight must not create clients");
    },
    authenticateRequest: () => {
      calls++;
      throw new Error("preflight must not authenticate");
    },
  };
  const headers =
    "authorization,content-type,idempotency-key,if-draft-revision,if-evidence-revision,if-item-revision";
  try {
    for (
      const origin of [
        ...origins,
        "https://untrusted.example",
        origins[0] + ".evil.example",
      ]
    ) {
      const response = await handleApiRequest(
        new Request("https://api.example/v1/payroll/remittance-marker", {
          method: "OPTIONS",
          headers: {
            origin,
            "access-control-request-method": "PUT",
            "access-control-request-headers": headers,
          },
        }),
        dependencies,
      );
      if (origins.includes(origin)) {
        assert(response.status === 204, "allowed preflight");
        assert(
          response.headers.get("access-control-allow-origin") === origin,
          "exact origin",
        );
        assert(
          response.headers.get("access-control-allow-methods")?.split(",")
            .includes("PUT"),
          "PUT advertised",
        );
        for (const header of headers.split(",")) {
          assert(
            response.headers.get("access-control-allow-headers")?.split(",")
              .includes(header),
            header,
          );
        }
        assert(
          response.headers.get("vary") === "Origin",
          "cache origin separation",
        );
      } else {
        assert(response.status === 403, "unlisted origin rejected");
        assert(
          !response.headers.has("access-control-allow-origin"),
          "no reflected untrusted origin",
        );
      }
      await response.body?.cancel();
    }
    assert(calls === 0, "no auth or DB effects");
  } finally {
    if (previous === undefined) Deno.env.delete("CORS_ORIGINS");
    else Deno.env.set("CORS_ORIGINS", previous);
  }
});

Deno.test("candle HTTP routes allow maid minimal reads and writes without opening general room access", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const clients = {
    admin: {
      rpc(name: string, args: Record<string, unknown>) {
        calls.push({ name, args });
        const data = name === "list_room_candles"
          ? {
            items: [{
              roomId,
              roomNumber: "117",
              count: 0,
              roomStateVersion: 8,
            }],
            nextCursor: null,
          }
          : {
            entity_id: issueId,
            room_id: roomId,
            room_state_version: 8,
            recorded_at: "2026-09-30T00:00:00Z",
          };
        return Promise.resolve({ data, error: null });
      },
    },
  } as unknown as EdgeClients;
  const dependencies: ApiHandlerDependencies = {
    createClients: () => clients,
    authenticateRequest: () => Promise.resolve({ ...actor, role: "maid" }),
  };
  const read = await handleApiRequest(
    request("GET", `/v1/rooms/candles?roomId=${roomId}`),
    dependencies,
  );
  assert(
    read.status === 200 && read.headers.get("cache-control") === "no-store",
    "exact static route and no-store",
  );
  assert((await read.json()).items[0].count === 0, "minimal page envelope");
  const write = await handleApiRequest(
    request("POST", `/v1/rooms/${roomId}/candles`, {
      expectedRoomVersion: 7,
      reasonCode: "CANDLE_ADJUSTED",
      count: 0,
      physicallyVerified: true,
    }),
    dependencies,
  );
  assert(
    write.status === 201 && write.headers.get("cache-control") === "no-store",
    "maid write and no-store",
  );
  assert(
    (await write.json()).operation.roomStateVersion === 8,
    "existing operation envelope",
  );
  assert(
    calls.length === 2 && calls[0].name === "list_room_candles" &&
      calls[1].name === "set_room_candle_count",
    "only narrow RPCs",
  );
  assert(
    calls.every((call) =>
      call.args.p_session_id === "70000000-0000-4000-8000-000000000001"
    ),
    "verified session binding",
  );
  for (const path of [`/v1/rooms/${roomId}`, `/v1/rooms/${roomId}/issues`]) {
    const response = await handleApiRequest(request("GET", path), dependencies);
    assert(response.status === 403, "maid cannot read general room data");
    await response.body?.cancel();
  }
  assert(
    calls.slice().length === 4 &&
      calls.slice(2).every((call) =>
        call.name === "record_authorization_denial"
      ),
    "forbidden requests only record denial, never access room RPC",
  );
});
for (const stream of ["issues", "operation-blocks"] as const) {
  Deno.test(`room pagination entry route: ${stream} validates query and page bounds`, async () => {
    const status = stream === "issues" ? "open" : "actionable";
    const path = `/v1/rooms/${roomId}/${stream}`;
    const calls: Record<string, unknown>[] = [];
    const dependencies: ApiHandlerDependencies = {
      authenticateRequest: () => Promise.resolve(actor),
      createClients: () =>
        ({
          admin: {
            rpc(name: string, args: Record<string, unknown>) {
              if (name === "record_authorization_denial") {
                return Promise.resolve({ error: null, data: null });
              }
              assert(
                name === (stream === "issues"
                  ? "list_room_issues_page"
                  : "list_room_operation_blocks_page"),
                "page RPC only",
              );
              calls.push(args);
              return Promise.resolve({
                error: null,
                data: {
                  roomId,
                  roomStateVersion: 3,
                  evaluatedAt: "2026-09-20T00:00:00Z",
                  items: [],
                  hasMore: false,
                  nextCursor: null,
                },
              });
            },
          },
        }) as unknown as EdgeClients,
    };
    for (
      const [query, limit] of [["", 50], [`status=${status}`, 50], [
        "limit=1",
        1,
      ], [`status=${status}&limit=100`, 100]] as const
    ) {
      const response = await handleApiRequest(
        request("GET", `${path}?${query}`),
        dependencies,
      );
      assert(response.status === 200, `${query} accepted`);
      assert(
        response.headers.get("cache-control") === "no-store",
        "success not cached",
      );
      assert(calls.at(-1)?.p_limit === limit, "bounded limit reaches RPC");
      assert(calls.at(-1)?.p_status === status, "status reaches RPC");
      assert(
        calls.at(-1)?.p_actor_profile_id === actor.profileId,
        "actor preserved",
      );
      assert(
        calls.at(-1)?.p_session_id === "70000000-0000-4000-8000-000000000001",
        "session preserved",
      );
    }
    const count = calls.length;
    for (
      const [query, code] of [
        ["limit=0", "ROOM_OPERATION_PAGE_LIMIT_INVALID"],
        ["limit=101", "ROOM_OPERATION_PAGE_LIMIT_INVALID"],
        ["limit=01", "ROOM_OPERATION_PAGE_LIMIT_INVALID"],
        ["limit=1.5", "ROOM_OPERATION_PAGE_LIMIT_INVALID"],
        ["limit=1e2", "ROOM_OPERATION_PAGE_LIMIT_INVALID"],
        ["limit=", "ROOM_OPERATION_PAGE_LIMIT_INVALID"],
        ["limit=9007199254740993", "ROOM_OPERATION_PAGE_LIMIT_INVALID"],
        ["status=invalid", "INVALID_ROOM_OPERATION_QUERY"],
        ["status=", "INVALID_ROOM_OPERATION_QUERY"],
        [`status=${status}&status=${status}`, "INVALID_ROOM_OPERATION_QUERY"],
        ["limit=1&limit=1", "INVALID_ROOM_OPERATION_QUERY"],
        ["cursor=x&cursor=x", "INVALID_ROOM_OPERATION_QUERY"],
        ["unknown=value", "INVALID_ROOM_OPERATION_QUERY"],
        ["cursor=", "INVALID_ROOM_OPERATION_CURSOR"],
        [`cursor=${"x".repeat(1025)}`, "INVALID_ROOM_OPERATION_CURSOR"],
      ]
    ) {
      const response = await handleApiRequest(
        request("GET", `${path}?${query}`),
        dependencies,
      );
      assert(
        response.status === 400 && await errorCode(response) === code,
        `${query} uses stable error`,
      );
      assert(
        response.headers.get("cache-control") === "no-store",
        "error not cached",
      );
    }
    assert(calls.length === count, "invalid query never reaches DB");
    for (const role of ["maid", "developer"] as const) {
      const response = await handleApiRequest(
        request("GET", `${path}?limit=1`),
        {
          ...dependencies,
          authenticateRequest: () => Promise.resolve({ ...actor, role }),
        },
      );
      assert(response.status === 403, "non-admin denied");
      assert(
        response.headers.get("cache-control") === "no-store",
        "role denial not cached",
      );
    }
    assert(calls.length === count, "non-admin never reaches page RPC");
    const passwordBlocked = await handleApiRequest(
      request("GET", `${path}?limit=1`),
      {
        ...dependencies,
        authenticateRequest: () =>
          Promise.resolve({ ...actor, mustChangePassword: true }),
      },
    );
    assert(
      passwordBlocked.status === 403 &&
        await errorCode(passwordBlocked) === "PASSWORD_CHANGE_REQUIRED",
      "password change requirement preserved",
    );
    assert(
      passwordBlocked.headers.get("cache-control") === "no-store",
      "password denial not cached",
    );
    assert(calls.length === count, "password change never reaches page RPC");
    for (const code of ["ACCOUNT_INACTIVE", "SESSION_REVOKED"]) {
      const response = await handleApiRequest(
        request("GET", `${path}?limit=1`),
        {
          ...dependencies,
          authenticateRequest: () =>
            Promise.reject(new EdgeError(401, code, "denied")),
        },
      );
      assert(
        response.status === 401 && await errorCode(response) === code,
        "authentication denial preserved",
      );
      assert(
        response.headers.get("cache-control") === "no-store",
        "authentication denial not cached",
      );
    }
    assert(calls.length === count, "invalid session never reaches page RPC");
  });

  Deno.test(`room pagination entry route: ${stream} traverses 125 rows with signed scoped continuation`, async () => {
    const oldSecret = Deno.env.get("INSPECTION_CURSOR_HMAC_SECRET");
    Deno.env.set(
      "INSPECTION_CURSOR_HMAC_SECRET",
      "synthetic-room-pagination-route-secret-123456",
    );
    try {
      const ids = Array.from(
        { length: 125 },
        (_, index) =>
          `50000000-0000-4000-8000-${String(125 - index).padStart(12, "0")}`,
      );
      const at = "2026-09-20T00:00:00Z";
      const path = `/v1/rooms/${roomId}/${stream}`;
      let calls = 0;
      const dependencies: ApiHandlerDependencies = {
        authenticateRequest: () => Promise.resolve(actor),
        createClients: () =>
          ({
            admin: {
              rpc(name: string, args: Record<string, unknown>) {
                assert(
                  name === (stream === "issues"
                    ? "list_room_issues_page"
                    : "list_room_operation_blocks_page"),
                  "read page only",
                );
                calls++;
                const cursorId = args.p_cursor_id;
                const start = cursorId === null
                  ? 0
                  : ids.indexOf(String(cursorId)) + 1;
                assert(
                  cursorId === null || (start > 0 && args.p_cursor_at === at),
                  "exact keyset forwarded",
                );
                const pageIds = ids.slice(start, start + Number(args.p_limit));
                const hasMore = start + pageIds.length < ids.length;
                return Promise.resolve({
                  error: null,
                  data: {
                    roomId,
                    roomStateVersion: 3,
                    evaluatedAt: at,
                    items: pageIds.map((id) =>
                      stream === "issues"
                        ? {
                          id,
                          category: "FACILITY",
                          severity: "warning",
                          blocksGuestAssignment: false,
                          description: null,
                          status: "open",
                          reportedAt: at,
                        }
                        : {
                          id,
                          reasonCode: "MAINTENANCE",
                          startsAt: at,
                          endsAt: null,
                          status: "active",
                          createdAt: at,
                        }
                    ),
                    hasMore,
                    nextCursor: hasMore
                      ? { occurredAt: at, id: pageIds.at(-1) }
                      : null,
                  },
                });
              },
            },
          }) as unknown as EdgeClients,
      };
      const seen: string[] = [];
      let cursor: string | null = null;
      let firstCursor = "";
      for (let page = 0; page < 3; page++) {
        const query = cursor === null
          ? ""
          : `?cursor=${encodeURIComponent(cursor)}`;
        const response = await handleApiRequest(
          request("GET", path + query),
          dependencies,
        );
        assert(response.status === 200, "page reachable through entry route");
        assert(
          response.headers.get("cache-control") === "no-store",
          "page not cached",
        );
        const body = await response.json();
        seen.push(...body.items.map((item: { id: string }) => item.id));
        assert(body.items.length === (page < 2 ? 50 : 25), "default page size");
        assert(body.hasMore === (page < 2), "continuation accurate");
        cursor = body.nextCursor;
        if (page === 0) firstCursor = String(cursor);
      }
      assert(
        cursor === null && JSON.stringify(seen) === JSON.stringify(ids),
        "no omissions or duplicates",
      );
      const count = calls;
      const otherStream = stream === "issues" ? "operation-blocks" : "issues";
      const [payload, signature] = firstCursor.split(".");
      assert(payload && signature, "signed continuation has two parts");
      const forgedSignature = (signature[0] === "A" ? "B" : "A") +
        signature.slice(1);
      const forgedCursor = `${payload}.${forgedSignature}`;
      assert(
        forgedCursor.length === firstCursor.length &&
          /^[A-Za-z0-9_-]{43}$/.test(forgedSignature),
        "forgery retains canonical SHA-256 signature shape",
      );
      for (
        const [target, value, profileId] of [
          [path, `${firstCursor}x`, actor.profileId],
          [path, forgedCursor, actor.profileId],
          [`/v1/rooms/${roomTypeId}/${stream}`, firstCursor, actor.profileId],
          [`/v1/rooms/${roomId}/${otherStream}`, firstCursor, actor.profileId],
          [path, firstCursor, "20000000-0000-4000-8000-000000000002"],
        ]
      ) {
        const response = await handleApiRequest(
          request("GET", `${target}?cursor=${encodeURIComponent(value)}`),
          {
            ...dependencies,
            authenticateRequest: () => Promise.resolve({ ...actor, profileId }),
          },
        );
        assert(
          response.status === 400 &&
            await errorCode(response) === "INVALID_ROOM_OPERATION_CURSOR",
          "tampered or cross-scope cursor rejected",
        );
        assert(
          response.headers.get("cache-control") === "no-store",
          "cursor error not cached",
        );
      }
      assert(calls === count, "rejected cursors never reach DB");
    } finally {
      if (oldSecret === undefined) {
        Deno.env.delete("INSPECTION_CURSOR_HMAC_SECRET");
      } else Deno.env.set("INSPECTION_CURSOR_HMAC_SECRET", oldSecret);
    }
  });
}

Deno.test("photo failure logs only bounded status/code/request ID and preserves public error", async () => {
  const requestId = "10000000-0000-4000-8000-000000000001";
  const logs: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    logs.push(args);
  };
  try {
    const req = request(
      "POST",
      "/v1/attempts/10000000-0000-4000-8000-000000000002/photo-slots/10000000-0000-4000-8000-000000000003/upload",
    );
    req.headers.set("x-request-id", requestId);
    const error = new PhotoError(400, "INVALID_PHOTO_BINARY", {
      phase: "INPUT_DECODE",
      kind: "RESOURCE",
    });
    error.message = "synthetic-private-native-message";
    const response = await handleApiRequest(req, {
      createClients: () =>
        ({
          publicClient: {
            auth: {
              getUser: () =>
                Promise.resolve({
                  data: { user: { id: actor.authUserId } },
                  error: null,
                }),
            },
          },
          admin: {
            from: () => ({
              select: () => ({
                eq: () => ({
                  single: () =>
                    Promise.resolve({
                      data: {
                        id: actor.profileId,
                        auth_user_id: actor.authUserId,
                        display_name: "test",
                        role: "maid",
                        status: "active",
                        must_change_password: false,
                      },
                      error: null,
                    }),
                }),
              }),
            }),
            rpc: () => Promise.resolve({ data: true, error: null }),
          },
        }) as unknown as EdgeClients,
      authenticateRequest: () => Promise.resolve(actor),
      photoService: () =>
        ({
          withTiming: (timing: PhotoTiming) => ({
            upload: () => timing.measure("body", () => Promise.reject(error)),
          }),
        }) as unknown as PhotoService,
    });
    const body = await response.json();
    assert(
      response.status === 400 && body.error.code === "INVALID_PHOTO_BINARY",
      "public error unchanged",
    );
    assert(body.requestId === requestId, "support request ID preserved");
    assert(
      /^photo_body;dur=\d+\.\d, photo_total;dur=\d+\.\d$/.test(
        response.headers.get("server-timing") ?? "",
      ) &&
        response.headers.get("access-control-expose-headers") ===
          "Server-Timing" &&
        !response.headers.has("retry-after"),
      "safe body timing on failure",
    );
    assert(
      logs.length === 1 && logs[0].length === 1,
      "single bounded diagnostic",
    );
    assert(
      JSON.stringify(JSON.parse(String(logs[0][0]))) ===
        JSON.stringify({
          status: 400,
          code: "PHOTO_INPUT_DECODE_RESOURCE",
          requestId,
        }),
      "exact allowlist only",
    );
    assert(
      !JSON.stringify(body).includes("RESOURCE") &&
        !JSON.stringify(body).includes("synthetic-private"),
      "no private diagnostics in response",
    );
  } finally {
    console.error = original;
  }
});

Deno.test("preview exact routes: admin success is read-only, other roles denied and inactive/revoked authentication fails", async () => {
  const calls: string[] = [];
  const serviceDate = new Date(Date.now() + 9 * 3600000).toISOString().slice(
    0,
    10,
  );
  const clients = {
    admin: {
      rpc: (name: string) => {
        calls.push(name);
        return Promise.resolve({
          error: null,
          data: name === "get_assignment_preview_snapshot"
            ? {
              serviceDate,
              planningAt: new Date().toISOString(),
              durationPolicy: null,
              durationPolicyStatus: "retired",
              durationPolicyRequired: false,
              maids: [],
              targets: [],
            }
            : null,
        });
      },
    },
  } as unknown as EdgeClients;
  const dependencies: ApiHandlerDependencies = {
    createClients: () => clients,
    authenticateRequest: () => Promise.resolve(actor),
  };
  const path = "/v1/assignments/preview";
  const success = await handleApiRequest(
    request("POST", path, { serviceDate }),
    dependencies,
  );
  const data = await success.json();
  assert(
    success.status === 200 && data.decisionReady === true &&
      data.proposedAssignments.length === 0,
    "admin preview successful",
  );
  assert(/^[a-f0-9-]{36}$/.test(data.previewSeed), "server UUID default seed");
  assert(
    calls.join(",") === "get_assignment_preview_snapshot",
    "successful preview no ledger write RPC",
  );
  const retired = await handleApiRequest(
    request("POST", "/v1/assignment-preview/duration-policy", {}),
    dependencies,
  );
  const retiredBody = await retired.json();
  assert(
    retired.status === 410 &&
      retiredBody.error.code === "ASSIGNMENT_DURATION_POLICY_RETIRED",
    "HTTP duration policy confirmation is retired",
  );
  for (const role of ["maid", "developer"] as const) {
    const res = await handleApiRequest(request("POST", path, { serviceDate }), {
      ...dependencies,
      authenticateRequest: () => Promise.resolve({ ...actor, role }),
    });
    assert(
      res.status === 403 && (await res.json()).error.code === "ADMIN_REQUIRED",
      "business roles enforced",
    );
  }
  assert(
    calls.filter((x) => x === "record_authorization_denial").length === 2,
    "denials preserve bounded security recording",
  );
  for (const code of ["PROFILE_INACTIVE", "SESSION_REVOKED"]) {
    const res = await handleApiRequest(request("POST", path, { serviceDate }), {
      ...dependencies,
      authenticateRequest: () =>
        Promise.reject(new EdgeError(403, code, "접근 불가")),
    });
    assert(res.status === 403, "inactive/revoked rejected before route");
  }
  for (
    const [method, url] of [["GET", path], ["POST", `${path}/extra`], [
      "PUT",
      "/v1/assignment-preview/duration-policy",
    ]]
  ) {
    const res = await handleApiRequest(
      request(method, url, method === "GET" ? undefined : { serviceDate }),
      dependencies,
    );
    assert(res.status === 404, "no method/path alias");
  }
  const config = await handleApiRequest(
    request("GET", "/v1/assignment-preview/duration-policy"),
    dependencies,
  );
  assert(
    config.status === 200 && (await config.json()).durationPolicy === null,
    "unconfirmed config remains null",
  );
});

Deno.test("cleaning template router exposes only exact checkout GET and POST routes", async () => {
  const sessionId = "51000000-0000-4000-8000-000000000001";
  const payload = btoa(JSON.stringify({ session_id: sessionId }))
    .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  const token = `e30.${payload}.signature`;
  const slots = Array.from({ length: 9 }, (_, displayOrder) => ({
    slotKey: displayOrder === 0
      ? "tv-on"
      : displayOrder === 1
      ? "entry-storage"
      : displayOrder === 8
      ? "extra-proof"
      : `slot-${displayOrder}`,
    displayOrder,
    required: displayOrder < 8,
    label: `사진 ${displayOrder + 1}`,
    maxPhotos: displayOrder === 8 ? 10 : 1,
  }));
  const roomTypes = ["standard", "premium", "oceanPremium", "oceanFamily"].map(
    (roomTypeCode) => ({
      roomTypeCode,
      roomTypeName: roomTypeCode,
      cleaningKind: "checkout",
      configured: false,
      expectedVersion: 0,
      currentPublished: null,
    }),
  );
  const published = {
    id: "30000000-0000-4000-8000-000000000001",
    version: 8,
    status: "published",
    durationMinutes: 60,
    slots,
    publishedAt: "2030-01-01T00:00:00Z",
    createdAt: "2030-01-01T00:00:00Z",
  };
  const calls: string[] = [];
  const dependencies: ApiHandlerDependencies = {
    createClients: () => ({
      admin: {
        rpc(name: string) {
          calls.push(name);
          return Promise.resolve({
            data: name === "list_checkout_cleaning_templates"
              ? { cleaningKind: "checkout", roomTypes }
              : published,
            error: null,
          });
        },
      },
    } as unknown as EdgeClients),
    authenticateRequest: () => Promise.resolve(actor),
  };
  const headers = {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
    "idempotency-key": "template-route-0001",
  };
  const listed = await handleApiRequest(
    new Request(
      "http://localhost/functions/v1/api/v1/cleaning-templates?cleaningKind=checkout",
      { headers },
    ),
    dependencies,
  );
  assert(
    listed.status === 200 &&
      (await listed.json()).templates.roomTypes.length === 4,
    "exact checkout catalog GET is reachable",
  );
  const posted = await handleApiRequest(
    new Request(
      "http://localhost/functions/v1/api/v1/cleaning-templates",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          roomTypeCode: "standard",
          cleaningKind: "checkout",
          expectedVersion: 0,
          durationMinutes: 60,
          slots,
        }),
      },
    ),
    dependencies,
  );
  assert(
    posted.status === 201 && (await posted.json()).template.version === 8,
    "exact template publish POST is reachable",
  );
  for (
    const [method, path] of [
      ["PUT", "/v1/cleaning-templates"],
      ["GET", "/v1/cleaning-templates/standard"],
    ]
  ) {
    const response = await handleApiRequest(
      new Request(
        `http://localhost/functions/v1/api${path}`,
        { method, headers },
      ),
      dependencies,
    );
    assert(response.status === 404, "template route aliases remain closed");
  }
  assert(
    calls.join(",") ===
      "list_checkout_cleaning_templates,publish_checkout_cleaning_template",
    "only the two exact template RPCs are dispatched",
  );
});

Deno.test("room PIN Edge route binds verified session, returns no-store safe shape, and maps database denial", async () => {
  const sessionId = "51000000-0000-4000-8000-000000000001";
  const payload = btoa(JSON.stringify({ session_id: sessionId }))
    .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  const token = `e30.${payload}.signature`;
  const pinKey = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
  Deno.env.set("ROOM_PIN_KEY_BASE64", pinKey);
  Deno.env.set("ROOM_PIN_KEY_VERSION", "key-v1");
  Deno.env.set("ROOM_PIN_KEYRING_JSON", "{}");
  Deno.env.set("RUNTIME_ENVIRONMENT", "test");
  Deno.env.set("SUPABASE_PROJECT_REF", "local-ref");
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let denial: string | null = null;
  const clients = {
    admin: {
      rpc(name: string, args: Record<string, unknown>) {
        calls.push({ name, args });
        if (denial) {
          return Promise.resolve({ data: null, error: { message: denial } });
        }
        if (name === "get_room_pin_change_context") {
          return Promise.resolve({
            data: {
              room_number: "0101",
              current_pin_version: 0,
              proposed_pin_version: 1,
            },
            error: null,
          });
        }
        return Promise.resolve({
          data: {
            lease_id: "52000000-0000-4000-8000-000000000001",
            room_id: roomId,
            current_pin_version: 0,
            proposed_pin_version: 1,
            status: "prepared",
            expires_at: new Date(Date.now() + 300_000).toISOString(),
            replay: false,
          },
          error: null,
        });
      },
    },
  } as unknown as EdgeClients;
  const dependencies: ApiHandlerDependencies = {
    createClients: () => clients,
    authenticateRequest: () => Promise.resolve(actor),
  };
  const pinRequest = () =>
    new Request(
      `http://localhost/functions/v1/api/v1/rooms/${roomId}/pin-changes/prepare`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "idempotency-key": "pin-router-0001",
        },
        body: JSON.stringify({
          pinDigits: "0012",
          expectedPinVersion: 0,
          reasonCode: "ADMIN_PHYSICAL_CHANGE",
        }),
      },
    );
  const response = await handleApiRequest(pinRequest(), dependencies);
  const text = await response.text();
  assert(
    response.status === 201 &&
      response.headers.get("cache-control") === "no-store",
    "PIN route no-store",
  );
  assert(
    !text.includes("0012") && !text.includes("ciphertext") &&
      !text.includes("nonce"),
    "PIN route safe response",
  );
  assert(
    calls[0].args.p_session_id === sessionId,
    "verified JWT session bound",
  );
  assert(
    calls[1].args.p_room_number_snapshot === "0101",
    "room snapshot reaches prepare RPC",
  );
  assert(
    calls[1].args.p_reason_code === "ADMIN_INITIAL_PIN",
    "version-zero physical edit reaches the RPC as an initial registration",
  );

  denial = "ROOM_NUMBER_CHANGED: internal ciphertext detail";
  const denied = await handleApiRequest(pinRequest(), dependencies);
  const deniedBody = await denied.json();
  assert(
    denied.status === 409 &&
      denied.headers.get("cache-control") === "no-store" &&
      deniedBody.error.code === "ROOM_NUMBER_CHANGED",
    "stable room snapshot denial",
  );
  assert(
    !JSON.stringify(deniedBody).includes("ciphertext"),
    "raw database denial hidden",
  );
});

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const actor: EdgeActor = {
  authUserId: "10000000-0000-4000-8000-000000000001",
  profileId: "20000000-0000-4000-8000-000000000001",
  displayName: "운영 관리자",
  role: "admin",
  mustChangePassword: false,
};
const roomId = "30000000-0000-4000-8000-000000000001";
const roomTypeId = "40000000-0000-4000-8000-000000000001";
const blockId = "50000000-0000-4000-8000-000000000001";
const issueId = "60000000-0000-4000-8000-000000000001";
const assignmentId = "70000000-0000-4000-8000-000000000001";
const cleaningTargetId = "80000000-0000-4000-8000-000000000001";
const impactFingerprint = "a".repeat(64);

Deno.test("attempt exact HTTP routes preserve maid-only CAS, denial logging and physical completion boundary", async () => {
  const attemptId = "90000000-0000-4000-8000-000000000001";
  const maid: EdgeActor = { ...actor, role: "maid" };
  const body = {
    expectedAssignmentId: assignmentId,
    expectedAssignmentRevision: 2,
    expectedExecutionVersion: 1,
  };
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let dbError: string | null = null;
  const clients = {
    admin: {
      rpc: (name: string, args: Record<string, unknown>) => {
        calls.push({ name, args });
        if (name === "record_authorization_denial") {
          return Promise.resolve({
            data: null,
            error: null,
          });
        }
        if (dbError) {
          return Promise.resolve({
            data: null,
            error: { message: dbError },
          });
        }
        const status = name === "get_current_cleaning_attempt"
          ? "scheduled"
          : name === "start_cleaning_attempt"
          ? "in_progress"
          : "field_completed";
        return Promise.resolve({
          error: null,
          data: {
            attemptId,
            cleaningTargetId,
            assignmentId,
            maidProfileId: maid.profileId,
            assignmentRevision: 2,
            executionVersion: status === "scheduled" ? 1 : 2,
            status,
            startedAt: status === "scheduled" ? null : "2026-09-08T06:00:00Z",
            fieldCompletedAt: status === "field_completed"
              ? "2026-09-09T00:00:00Z"
              : null,
            endedAt: null,
            effectiveAt: "2026-09-09T00:00:00Z",
            recordedAt: "2026-09-09T00:00:00Z",
            rawPhotoSnapshot: { secret: "not-public" },
          },
        });
      },
    },
  } as unknown as EdgeClients;
  const dependencies: ApiHandlerDependencies = {
    createClients: () => clients,
    authenticateRequest: () => Promise.resolve(maid),
  };
  const routes = [
    {
      method: "GET",
      path: `/v1/attempts/current?assignmentId=${assignmentId}`,
      status: "scheduled",
      body: undefined,
    },
    {
      method: "POST",
      path: `/v1/attempts/${attemptId}/start`,
      status: "in_progress",
      body,
    },
    {
      method: "POST",
      path: `/v1/attempts/${attemptId}/complete-field-work`,
      status: "field_completed",
      body,
    },
  ];
  for (const route of routes) {
    const response = await handleApiRequest(
      request(route.method, route.path, route.body),
      dependencies,
    );
    const json = await response.json();
    assert(
      response.status === 200 && json.attempt.status === route.status,
      "exact route dispatch",
    );
    assert(
      !JSON.stringify(json).includes("not-public") &&
        !JSON.stringify(json).includes("roomReady"),
      "no photo/raw state or room-ready projection",
    );
  }
  assert(
    calls.length === 3 &&
      calls.every((call) => call.args.p_actor_profile_id === maid.profileId),
    "only own business RPC, no fake submission/lease",
  );
  for (const role of ["admin", "developer"] as const) {
    for (const route of routes) {
      const before: number = calls.length;
      const response = await handleApiRequest(
        request(route.method, route.path, route.body),
        {
          ...dependencies,
          authenticateRequest: () => Promise.resolve({ ...maid, role }),
        },
      );
      assert(
        response.status === 403 &&
          (await response.json()).error.code === "MAID_REQUIRED",
        "no operator bypass",
      );
      assert(
        calls.length === before + 1 &&
          calls.at(-1)?.name === "record_authorization_denial" &&
          calls.at(-1)?.args.p_source === "edge.authorization.attempts",
        "bounded capability denial source",
      );
    }
  }
  for (const code of ["ACCOUNT_INACTIVE", "SESSION_REVOKED"]) {
    const before: number = calls.length;
    const response = await handleApiRequest(
      request("POST", routes[1].path, body),
      {
        ...dependencies,
        authenticateRequest: () =>
          Promise.reject(new EdgeError(403, code, "차단")),
      },
    );
    assert(
      response.status === 403 && calls.length === before,
      "inactive/limited/revoked auth never enters business RPC",
    );
  }
  dbError = "ATTEMPT_ACCESS_REQUIRED";
  const denied = await handleApiRequest(
    request("POST", routes[1].path, body),
    dependencies,
  );
  assert(
    denied.status === 403 &&
      calls.at(-1)?.args.p_reason_code === "ATTEMPT_ACCESS_REQUIRED",
    "other maid denial recorded without request payload",
  );
  const before = calls.length;
  for (
    const [method, path] of [
      ["GET", routes[1].path],
      ["POST", "/v1/attempts/current"],
      ["PUT", routes[2].path],
      ["POST", `${routes[1].path}/extra`],
      ["GET", "/v1/attempts"],
      ["POST", `/v1/attempts/${attemptId}/claim`],
    ]
  ) {
    const response = await handleApiRequest(
      request(method, path, method === "GET" ? undefined : body),
      dependencies,
    );
    assert(
      response.status === 404 &&
        (await response.json()).error.code === "ROUTE_NOT_FOUND",
      "wrong method/path has no alias",
    );
  }
  assert(calls.length === before, "unknown routes never mutate");
});

Deno.test("assignment GET routes expose only own notified revisions and preserve superseded history", async () => {
  function readRequest(path: string) {
    return request("GET", path);
  }
  const maid = { ...actor, role: "maid" as const };
  const ownPast = "70000000-0000-4000-8000-000000000010";
  const otherId = "20000000-0000-4000-8000-000000000002";
  const base = {
    cleaning_target_id: cleaningTargetId,
    maid_profile_id: maid.profileId,
    service_date: "2026-09-04",
    sequence_number: 1,
    revision: 2,
    is_current: true,
    available_from_snapshot: "2026-09-04T01:00:00Z",
    due_at_snapshot: "2026-09-04T06:00:00Z",
    notified_at: "2026-09-03T12:00:00Z",
    notified_room_id_snapshot: "30000000-0000-4000-8000-000000000009" as
      | string
      | null,
    notified_room_number_snapshot: "109" as string | null,
    ended_at: null,
    created_at: "2026-09-03T10:00:00Z",
  };
  const rows = [
    { ...base, id: ownPast, is_current: false, revision: 1 },
    { ...base, id: assignmentId },
    { ...base, id: "70000000-0000-4000-8000-000000000011", notified_at: null },
    {
      ...base,
      id: "70000000-0000-4000-8000-000000000012",
      maid_profile_id: otherId,
    },
  ];
  const queries: Array<Array<string>> = [];
  const scheduleModes: unknown[] = [];
  const exactReads: Record<string, unknown>[] = [];
  function query(data: Array<Record<string, unknown>>) {
    const conditions: Array<(row: Record<string, unknown>) => boolean> = [];
    const filters: string[] = [];
    queries.push(filters);
    const builder = {
      select: (_columns: string) => builder,
      eq: (key: string, value: unknown) => {
        filters.push(`eq:${key}`);
        conditions.push((row) => row[key] === value);
        return builder;
      },
      not: (key: string, operator: string, value: unknown) => {
        assert(
          operator === "is" && value === null,
          "exact PostgREST non-null filter",
        );
        filters.push(`not:${key}`);
        conditions.push((row) => row[key] !== null);
        return builder;
      },
      in: (_key: string, _values: unknown[]) => builder,
      order: (_key: string) => builder,
      limit: (_maximum: number) => builder,
      // biome-ignore lint/suspicious/noThenProperty: PostgREST의 lazy thenable을 재현하여 await 시점에 누적된 RLS 대체 필터를 검사한다.
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({
          data: data.filter((row) =>
            conditions.every((condition) => condition(row))
          ),
          error: null,
          count: data.filter((row) =>
            conditions.every((condition) =>
              condition(row)
            )
          ).length,
        }).then(resolve),
    };
    return builder;
  }
  const clients = {
    forAccessToken: () => ({ from: () => query(rows) }),
    admin: {
      from: (table: string) =>
        query(
          table === "cleaning_targets"
            ? [{
              id: cleaningTargetId,
              room_id: roomId,
              cleaning_kind: "checkout",
              original_service_date: "2026-09-04",
              effective_service_date: "2026-09-04",
              carryover_count: 0,
              status: "notified",
              assignment_version: 999,
              room_type_snapshot: {
                code: "standard",
                name: "스탠다드 더블 로프트",
                elevatorZone: "A",
              },
              fee_snapshot: 16000,
              template_snapshot: { durationMinutes: null },
              rooms: { room_number: "101" },
            }]
            : table === "cleaning_target_schedule_revisions"
            ? []
            : table === "cleaning_attempts" || table === "cleaning_submissions"
            ? []
            : [{ id: maid.profileId, display_name: "메이드" }],
        ),
      rpc: async (name: string, args: Record<string, unknown>) => {
        if (
          name !== "get_assignment_schedule_read_for_plan" &&
          name !== "get_assignment_card_hydration" &&
          name !== "list_assignment_rows_for_planning_date"
        ) {
          return Promise.resolve({ data: null, error: null });
        }
        assert(
          args.p_actor_profile_id === maid.profileId,
          "same verified profile",
        );
        assert(
          args.p_session_id === "70000000-0000-4000-8000-000000000001",
          "verified live session",
        );
        assert(
          args.p_expected_actor_role === "maid" ||
            args.p_expected_actor_role === "admin",
          "original role bound",
        );
        if (name === "list_assignment_rows_for_planning_date") {
          exactReads.push(args);
          const selected = rows.filter((row) =>
            row.service_date === args.p_date &&
            (args.p_include_history || row.is_current) &&
            (args.p_expected_actor_role === "admin" ||
              (row.maid_profile_id === args.p_actor_profile_id &&
                row.notified_at !== null))
          );
          return { data: selected, error: null };
        }
        const ids = args.p_assignment_ids as string[];
        assert(
          ids.length > 0 && ids.length <= 100 &&
            new Set(ids).size === ids.length,
          "bounded exact IDs",
        );
        assert(
          ids.every((id) => rows.some((row) => row.id === id)),
          "no cross-ID hydration",
        );
        if (name === "get_assignment_card_hydration") {
          const target = await clients.admin.from("cleaning_targets").select(
            "*",
          );
          const selected = rows.filter((row) => ids.includes(row.id));
          const pack = (data: unknown[]) => ({
            rows: data,
            count: data.length,
          });
          return {
            data: {
              assignments: selected.map((
                { id, cleaning_target_id, maid_profile_id },
              ) => ({ id, cleaning_target_id, maid_profile_id })),
              targets: pack(target.data ?? []),
              profiles: pack(
                [...new Set(selected.map((row) => row.maid_profile_id))].map(
                  (id) => ({ id, display_name: "메이드" }),
                ),
              ),
              attempts: pack([]),
              submissions: pack([]),
              schedules: pack([]),
            },
            error: null,
          };
        }
        scheduleModes.push(args.p_include_current);
        return Promise.resolve({
          data: ids.map((assignmentId) => ({
            assignmentId,
            planningDate: "2026-09-04",
            scheduleSnapshot: null,
            currentDeparture: null,
          })),
          error: null,
        });
      },
    },
  } as unknown as EdgeClients;
  const dependencies: ApiHandlerDependencies = {
    createClients: () => clients,
    authenticateRequest: () => Promise.resolve(maid),
  };
  for (
    const [path, count] of [
      ["/v1/assignments?serviceDate=2026-09-04", 1],
      ["/v1/assignments?serviceDate=2026-09-04&includeHistory=true", 2],
      [`/v1/assignments/${cleaningTargetId}/history`, 2],
    ] as const
  ) {
    const offset = queries.length;
    const response = await handleApiRequest(readRequest(path), dependencies);
    const body = await response.json();
    assert(
      response.status === 200 && body.assignments.length === count,
      "HTTP visible row count",
    );
    if (path.endsWith("/history")) {
      assert(
        queries[offset].includes("eq:maid_profile_id") &&
          queries[offset].includes("not:notified_at"),
        "target history enforces self and notified filters",
      );
    } else {
      const durations = response.headers.get("server-timing")?.split(", ") ??
        [];
      assert(
        durations.length === 4 &&
          durations.every((value) =>
            /^(assignment_(planned|cards|schedules)|api_total);dur=\d+\.\d$/
              .test(
                value,
              )
          ),
        "only fixed read phases and total in the business response",
      );
      const read = exactReads.at(-1);
      assert(
        read?.p_actor_profile_id === maid.profileId &&
          read?.p_expected_actor_role === "maid" &&
          read?.p_date === "2026-09-04" &&
          read?.p_include_history === path.includes("includeHistory=true"),
        "date RPC enforces scoped actor and revision mode",
      );
    }
    assert(
      body.assignments.every((row: Record<string, unknown>) =>
        row.notifiedAt !== null && row.maidProfileId === maid.profileId &&
        row.targetAssignmentVersion !== 999 &&
        row.roomId === base.notified_room_id_snapshot &&
        row.roomNumber === "109" &&
        row.scheduleSnapshot === null && row.currentDeparture === null
      ),
      "no unpublished, other owner, or current target version",
    );
    if (count === 2) {
      assert(
        body.assignments[0].assignmentId === ownPast,
        "past notified revision remains readable",
      );
    }
  }
  assert(
    JSON.stringify(scheduleModes) === JSON.stringify([true, false, false]),
    "current facts excluded from history modes",
  );
  rows[0].notified_room_id_snapshot = null;
  rows[0].notified_room_number_snapshot = null;
  const legacy = await handleApiRequest(
    readRequest(`/v1/assignments/${cleaningTargetId}/history`),
    dependencies,
  );
  const legacyBody = await legacy.json();
  assert(
    legacy.status === 200 && legacyBody.assignments[0].roomId === null &&
      legacyBody.assignments[0].roomNumber === null,
    "legacy notified history never falls back to a new unpublished room",
  );
  rows.splice(0, 2);
  const denied = await handleApiRequest(
    readRequest(`/v1/assignments/${cleaningTargetId}/history`),
    dependencies,
  );
  assert(
    denied.status === 403 &&
      (await denied.json()).error.code === "ASSIGNMENT_ACCESS_REQUIRED",
    "never-notified-only history denied",
  );
  const adminResponse = await handleApiRequest(
    readRequest(
      "/v1/assignments?serviceDate=2026-09-04&includeHistory=true",
    ),
    {
      ...dependencies,
      authenticateRequest: () => Promise.resolve(actor),
      createClients: () => ({
        ...clients,
        admin: {
          ...clients.admin,
          from: (table: string) =>
            query(
              table === "cleaning_targets"
                ? [{
                  id: cleaningTargetId,
                  room_id: roomId,
                  cleaning_kind: "checkout",
                  original_service_date: "2026-09-04",
                  effective_service_date: "2026-09-04",
                  carryover_count: 0,
                  status: "notified",
                  assignment_version: 999,
                  room_type_snapshot: {
                    code: "standard",
                    name: "스탠다드 더블 로프트",
                    elevatorZone: "A",
                  },
                  fee_snapshot: 16000,
                  template_snapshot: { durationMinutes: null },
                  rooms: { room_number: "101" },
                }]
                : table === "cleaning_target_schedule_revisions"
                ? []
                : table === "cleaning_attempts" ||
                    table === "cleaning_submissions"
                ? []
                : [{ id: maid.profileId, display_name: "메이드" }, {
                  id: otherId,
                  display_name: "다른 메이드",
                }],
            ),
        },
      } as unknown as EdgeClients),
    },
  );
  assert(
    adminResponse.status === 200 &&
      (await adminResponse.json()).assignments.length === 2,
    "admin draft and other maid visibility preserved",
  );
});

Deno.test("prestart routes dispatch only exact methods and reject developer capability", async () => {
  const paths = [
    `/v1/assignments/${cleaningTargetId}/change`,
    `/v1/assignments/${cleaningTargetId}/unassign`,
    `/v1/assignments/${cleaningTargetId}/unavailable-cancel`,
    `/v1/assignments/${cleaningTargetId}/cancellation-requests`,
    `/v1/assignment-change-requests/${assignmentId}/decision`,
  ];
  const calls: string[] = [];
  const clients = {
    admin: {
      rpc: async (name: string) => {
        calls.push(name);
        if (name === "record_authorization_denial") {
          return { data: null, error: null };
        }
        return { data: null, error: { message: "ASSIGNMENT_ALREADY_STARTED" } };
      },
    },
  } as unknown as EdgeClients;
  for (const path of paths) {
    const role = path.endsWith("/cancellation-requests") ? "maid" : "admin";
    const deps = {
      createClients: () => clients,
      authenticateRequest: () =>
        Promise.resolve({ ...actor, role } as EdgeActor),
    };
    const body = {
      expectedCurrentAssignmentId: assignmentId,
      expectedAssignmentVersion: 2,
      reasonCode: "OPERATIONAL_CHANGE",
      ...(path.endsWith("/change")
        ? { maidProfileId: actor.profileId, sequenceNumber: 1 }
        : {}),
      ...(path.endsWith("/decision") ? { decision: "approved" } : {}),
      ...(path.endsWith("/unavailable-cancel")
        ? {
          expectedAttemptId: null,
          expectedExecutionVersion: null,
          reasonCode: "MAID_UNAVAILABLE",
        }
        : {}),
    };
    const response = await handleApiRequest(request("POST", path, body), deps);
    assert(
      response.status === 409 &&
        (await response.json()).error.code === "ASSIGNMENT_ALREADY_STARTED",
      "exact route calls guarded RPC",
    );
    for (const [method, route] of [["GET", path], ["POST", `${path}/extra`]]) {
      const res = await handleApiRequest(
        request(method, route, method === "POST" ? body : undefined),
        deps,
      );
      assert(res.status === 404, "method/suffix mismatch not an alias");
    }
    const forbidden = await handleApiRequest(request("POST", path, body), {
      ...deps,
      authenticateRequest: () =>
        Promise.resolve({ ...actor, role: "developer" }),
    });
    assert(forbidden.status === 403, "developer forbidden");
  }
  assert(
    calls.filter((name) => name !== "record_authorization_denial").length === 5,
    "only five exact mutations invoked",
  );
});
const roomRow = {
  id: roomId,
  room_number: "101",
  room_type_code: "standard",
  room_type_name: "스탠다드 더블 로프트",
  elevator_zone: "A",
  data_status: "verified",
  state_version: 3,
  occupied: false,
  cleaning_required: false,
  candle_count: 0,
  pin_sync_status: "verified",
  allocation_blocked: false,
  allocation_ready: true,
  reason_codes: [],
};

function routeDependencies(calls: string[]): ApiHandlerDependencies {
  const clients = {
    admin: {
      async rpc(name: string, args: Record<string, unknown>) {
        calls.push(name);
        if (name === "list_room_type_catalog") {
          return {
            data: [{
              id: roomTypeId,
              code: "standard",
              display_name: "스탠다드 더블 로프트",
              base_cleaning_fee: 16000,
              base_occupancy: 2,
              max_occupancy: 2,
              active: true,
              version: 1,
              room_count: 22,
            }],
            error: null,
          };
        }
        if (name === "get_room_board_arrival_projection") {
          return { data: [roomRow], error: null };
        }
        if (name === "list_room_operation_blocks_page") {
          return {
            data: {
              roomId,
              roomStateVersion: 3,
              evaluatedAt: "2026-09-20T00:00:00Z",
              items: [{
                id: blockId,
                reasonCode: "MAINTENANCE",
                startsAt: "2026-09-19T00:00:00Z",
                endsAt: null,
                status: "active",
                createdAt: "2026-09-19T00:00:00Z",
              }],
              hasMore: false,
              nextCursor: null,
            },
            error: null,
          };
        }
        if (name === "list_room_reports_page") {
          return {
            error: null,
            data: {
              roomId,
              roomStateVersion: 3,
              evaluatedAt: "2026-09-20T00:00:00Z",
              items: [],
              hasMore: false,
              nextCursor: null,
            },
          };
        }
        if (name === "list_room_issues_page") {
          return {
            data: {
              roomId,
              roomStateVersion: 3,
              evaluatedAt: "2026-09-20T00:00:00Z",
              items: [{
                id: issueId,
                category: "FACILITY",
                severity: "warning",
                blocksGuestAssignment: true,
                description: null,
                status: "open",
                reportedAt: "2026-09-19T00:00:00Z",
              }],
              hasMore: false,
              nextCursor: null,
            },
            error: null,
          };
        }
        if (name === "list_room_events") {
          return {
            data: {
              roomId,
              roomStateVersion: 3,
              evaluatedAt: "2026-09-20T00:00:00Z",
              items: [{
                id: "87000000-0000-4000-8000-000000000001",
                eventKey: "room_command:87000000-0000-4000-8000-000000000001",
                source: "room_command",
                category: "room_candle",
                eventType: "room.set_candle_count",
                actorProfileId: actor.profileId,
                actorDisplayName: actor.displayName,
                entityId: roomId,
                reasonCode: "PHYSICAL_CHECK",
                effectiveAt: "2026-09-19T00:00:00Z",
                recordedAt: "2026-09-19T00:00:01Z",
                reservationId: null,
                summary: { count: 0 },
              }],
            },
            error: null,
          };
        }
        if (name === "change_room_master_data") {
          return { data: null, error: null };
        }
        if (name === "get_assignment_commit_impact") {
          return {
            data: {
              serviceDate: "2026-09-04",
              impactFingerprint,
              committableDrafts: [],
              blockedDrafts: [],
              remainingUnassignedTargets: [],
            },
            error: null,
          };
        }
        if (name === "commit_and_notify_assignments") {
          return {
            data: {
              serviceDate: "2026-09-04",
              impactFingerprint,
              notifiedAssignments: [],
              remainingDrafts: [],
              blockedDrafts: [],
              unassignedTargets: [],
            },
            error: null,
          };
        }
        const payload = args.p_payload as Record<string, unknown>;
        return {
          data: {
            entity_id: payload.entityId,
            room_id: args.p_room_id,
            room_state_version: Number(args.p_expected_room_version) + 1,
            recorded_at: "2026-09-01T00:00:00Z",
          },
          error: null,
        };
      },
    },
  } as unknown as EdgeClients;
  return {
    createClients: () => clients,
    authenticateRequest: () => Promise.resolve(actor),
  };
}

function request(
  method: string,
  path: string,
  body?: Record<string, unknown>,
): Request {
  const tokenPayload = btoa(JSON.stringify({
    session_id: "70000000-0000-4000-8000-000000000001",
  })).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  return new Request(`http://localhost/functions/v1/api${path}`, {
    method,
    headers: {
      authorization: `Bearer header.${tokenPayload}.signature`,
      ...(body
        ? {
          "content-type": "application/json",
          "idempotency-key": "room-route-regression-0001",
        }
        : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function errorCode(response: Response): Promise<string | undefined> {
  const payload = await response.json() as { error?: { code?: string } };
  return payload.error?.code;
}

Deno.test("reservation bookability static route wins over reservation detail dispatch", async () => {
  const calls: string[] = [];
  const dependencies: ApiHandlerDependencies = {
    authenticateRequest: () => Promise.resolve(actor),
    createClients: () => ({
      admin: {
        rpc(name: string) {
          calls.push(name);
          return Promise.resolve({
            data: {
              evaluated_at: "2026-09-17T00:00:00Z",
              candidates: [],
            },
            error: null,
          });
        },
      },
    } as unknown as EdgeClients),
  };
  const response = await handleApiRequest(
    request("POST", "/v1/reservations/bookability/preview", {
      reservationType: "standard",
      checkInAt: "2026-10-01T16:00:00+09:00",
      checkOutAt: "2026-10-02T11:00:00+09:00",
      guestCount: 2,
      roomTypeIds: [],
      excludeReservationId: null,
    }),
    dependencies,
  );
  const body = await response.json();
  assert(response.status === 200, "static preview route is reachable");
  assert(
    body.preview.candidates.length === 0,
    "empty candidate preview is valid",
  );
  assert(
    calls.join(",") === "preview_reservation_bookability",
    "preview path cannot fall through to reservation detail",
  );
});

Deno.test("only active maids can revise history and only active admins can adjust pay", async () => {
  const submissionId = "93000000-0000-4000-8000-000000000002";
  const base = "/v1/cleaning-history/" + submissionId;
  const revision = {
    expectedRevision: 1,
    changes: {
      photoIds: ["93000000-0000-4000-8000-000000000003"],
      roomIssues: [],
      candleCount: 0,
      bombReport: null,
    },
  };
  const payment = {
    expectedRevision: 2,
    expectedAmount: 16000,
    expectedPayRevision: 0,
    kind: "total",
    amount: 0,
    reason: " 청소비 정정 ",
  };
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let role: EdgeActor["role"] = "maid";
  const deps: ApiHandlerDependencies = {
    authenticateRequest: () => Promise.resolve({ ...actor, role }),
    authenticateLimitedRequest: () => {
      throw new Error("unexpected limited identity");
    },
    createClients: () => ({
      admin: {
        rpc(name: string, args: Record<string, unknown>) {
          if (name === "record_authorization_denial") {
            return Promise.resolve({ data: null, error: null });
          }
          calls.push({ name, args });
          const result = name === "revise_completed_cleaning"
            ? {
              submissionId,
              revision: 2,
              editableUntil: "2026-12-21T00:00:00+09:00",
              canEdit: true,
              bombReported: false,
            }
            : {
              submissionId,
              kind: "total",
              revision: 2,
              payRevision: 1,
              previousAmount: 16000,
              currentAmount: 0,
              delta: -16000,
              bonusStatus: "none",
              bonusAmount: null,
              adjustmentId: null,
              availableWeekStart: null,
            };
          return Promise.resolve({
            data: { ...result, privateField: "filtered" },
            error: null,
          });
        },
      },
    } as unknown as EdgeClients),
  };
  const post = (suffix: string, body: Record<string, unknown>) =>
    handleApiRequest(request("POST", base + suffix, body), deps);
  assert(
    (await post("/pay-adjustments", payment)).status === 403,
    "maid cannot change pay",
  );
  assert(
    (await post("/revisions", { ...revision, expectedRevision: 0 })).status ===
      400,
    "revision is required",
  );
  const revised = await post("/revisions", revision);
  const result = await revised.json();
  assert(
    revised.status === 200 && result.revision === 2 && !result.privateField,
    "revised response",
  );
  assert(
    calls[0].name === "revise_completed_cleaning" &&
      calls[0].args.p_session_id === "70000000-0000-4000-8000-000000000001" &&
      calls[0].args.p_submission_id === submissionId &&
      calls[0].args.p_expected_revision === 1,
    "revision command bound to authenticated session",
  );
  role = "admin";
  assert(
    (await post("/revisions", revision)).status === 403,
    "admin cannot rewrite maid evidence",
  );
  assert(
    (await post("/pay-adjustments", { ...payment, expectedPayRevision: -1 }))
      .status === 400,
    "pay revision is required",
  );
  const adjusted = await post("/pay-adjustments", payment);
  const body = await adjusted.json();
  assert(
    adjusted.status === 200 && body.currentAmount === 0 &&
      body.payRevision === 1 && !body.privateField,
    "adjustment response",
  );
  assert(
    calls.length === 2 && calls[1].name === "adjust_cleaning_submission_pay" &&
      calls[1].args.p_reason === "청소비 정정" &&
      calls[1].args.p_expected_pay_revision === 0 &&
      calls[1].args.p_idempotency_key === "room-route-regression-0001" &&
      /^[a-f0-9]{64}$/.test(String(calls[1].args.p_request_hash)),
    "exact authorized calls only",
  );
});

Deno.test("limited upload_only submission route uses capability auth and preserves stable denial responses", async () => {
  const attemptId = "93000000-0000-4000-8000-000000000001";
  const submissionId = "93000000-0000-4000-8000-000000000002";
  const maid: EdgeActor = { ...actor, role: "maid" };
  const body = {
    clientSubmissionId: submissionId,
    expectedRevision: 0,
    candleCount: 0,
  };
  const route = `/v1/attempts/${attemptId}/submissions`;
  const successCalls: string[] = [];
  const successArgs: Record<string, unknown>[] = [];
  const successClients = {
    admin: {
      rpc(name: string, args: Record<string, unknown>) {
        successCalls.push(name);
        successArgs.push(args);
        return Promise.resolve({
          data: name === "complete_cleaning_submission_with_session"
            ? {
              id: submissionId,
              attemptId,
              version: 1,
              status: "submitted",
              currentRevision: 1,
              current: true,
            }
            : null,
          error: null,
        });
      },
    },
  } as unknown as EdgeClients;
  const success = await handleApiRequest(request("POST", route, body), {
    createClients: () => successClients,
    authenticateRequest: () => {
      throw new Error("active-only authentication must not run for submit");
    },
    authenticateLimitedRequest: () =>
      Promise.resolve({
        actor: maid,
        sessionId: "93000000-0000-4000-8000-000000000003",
        profileStatus: "upload_only",
      }),
  });
  assert(success.status === 201, "live upload_submit route succeeds");
  assert(
    successCalls.join(",") === "complete_cleaning_submission_with_session",
    "limited route delegates exact capability decision to submission RPC",
  );
  assert(
    successArgs[0].p_actor_profile_id === maid.profileId &&
      successArgs[0].p_session_id === "93000000-0000-4000-8000-000000000003" &&
      Object.keys(successArgs[0]).length === 8,
    "dedicated verified identity session is forwarded, never recovered from an unbound fallback",
  );

  for (
    const fixture of [
      "missing",
      "expired",
      "revoked",
      "evidence-only",
      "deactivation-pending",
    ]
  ) {
    const calls: string[] = [];
    const denialCode = fixture === "deactivation-pending"
      ? "SUBMISSION_ACCESS_REQUIRED"
      : "CAPABILITY_ACCESS_REQUIRED";
    const deniedClients = {
      admin: {
        rpc(name: string) {
          calls.push(name);
          return Promise.resolve(
            name === "record_authorization_denial"
              ? { data: null, error: null }
              : {
                data: null,
                error: { message: denialCode },
              },
          );
        },
      },
    } as unknown as EdgeClients;
    const denied = await handleApiRequest(request("POST", route, body), {
      createClients: () => deniedClients,
      authenticateRequest: () => Promise.resolve(actor),
      authenticateLimitedRequest: () =>
        Promise.resolve({
          actor: maid,
          sessionId: "93000000-0000-4000-8000-000000000003",
          profileStatus: fixture === "deactivation-pending"
            ? "deactivation_pending"
            : "upload_only",
        }),
    });
    assert(denied.status === 403, `${fixture} capability returns 403`);
    assert(
      await errorCode(denied) === denialCode,
      `${fixture} capability keeps the stable code`,
    );
    assert(
      calls.join(",") ===
        "complete_cleaning_submission_with_session,record_authorization_denial",
      `${fixture} denial is bounded without replacing the intended response`,
    );
  }
});

Deno.test("payroll exact routes preserve reader/admin roles, IDOR and denial activity", async () => {
  const maidProfileId = "95000000-0000-4000-8000-000000000001";
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const payroll = {
    cycleId: null,
    maidProfileId,
    weekStart: "2026-08-24",
    status: "open",
    version: 0,
    lockedAmount: null,
    paymentStartedAt: null,
    itemCount: 0,
    totalAmount: 0,
    items: [],
    itemsHasMore: false,
    itemsLastEarnedOn: null,
    itemsLastEarningId: null,
    lateEarningCount: 0,
    lateEarningAmount: 0,
    lateEarnings: [],
    lateEarningsHasMore: false,
    lateEarningsLastEarnedOn: null,
    lateEarningsLastEarningId: null,
    offsetSettled: false,
    adjustmentAmount: 0,
    carryInAmount: 0,
    carryOutAmount: 0,
    payableAmount: 30000,
    adjustmentCount: 0,
    paymentAttemptId: null,
    paymentAttemptNumber: null,
    paidAt: null,
    checkReasonCode: null,
    lastReopenReasonCode: null,
  };
  const clients = {
    admin: {
      rpc(name: string, args: Record<string, unknown>) {
        calls.push({ name, args });
        return Promise.resolve({
          data: name === "list_payroll_cycles_page"
            ? {
              payroll: [payroll],
              hasMore: false,
              lastMaidProfileId: maidProfileId,
            }
            : name.startsWith("record_payroll_payment_") ||
                name === "reopen_payroll_payment_attempt"
            ? {
              paymentResultId: "96000000-0000-4000-8000-000000000003",
              paymentAttemptId: "96000000-0000-4000-8000-000000000002",
              payrollCycleId: "96000000-0000-4000-8000-000000000001",
              resultType: "paid",
              beforeStatus: "paying",
              afterStatus: "paid",
              cycleVersion: 2,
              lockedAmount: 30000,
              paymentMethod: "bank_transfer",
              providerReferenceId: "BANK.AB12",
              occurredAt: "2026-09-10T00:00:00Z",
            }
            : {
              ...payroll,
              cycleId: "96000000-0000-4000-8000-000000000001",
              status: "paying",
              version: 1,
              lockedAmount: 30000,
              paymentStartedAt: "2026-09-10T00:00:00Z",
            },
          error: null,
        });
      },
    },
  } as unknown as EdgeClients;
  const dependencies: ApiHandlerDependencies = {
    createClients: () => clients,
    authenticateRequest: () => Promise.resolve(actor),
  };

  const listed = await handleApiRequest(
    request("GET", "/v1/payroll?weekStart=2026-08-24"),
    dependencies,
  );
  assert(
    listed.status === 200 && (await listed.json()).payroll.length === 1,
    "admin list",
  );

  const cycleId = "96000000-0000-4000-8000-000000000001";
  const detail = await handleApiRequest(
    request("GET", `/v1/payroll/${cycleId}`),
    dependencies,
  );
  assert(
    detail.status === 200 &&
      (await detail.json()).payroll.cycleId === cycleId &&
      calls.at(-1)?.name === "get_payroll_cycle",
    "admin detail uses exact resolver",
  );

  const started = await handleApiRequest(
    request("POST", "/v1/payroll/start", {
      maidProfileId,
      weekStart: "2026-08-24",
      expectedVersion: 0,
    }),
    dependencies,
  );
  assert(
    started.status === 200 &&
      (await started.json()).payroll.status === "paying",
    "admin start",
  );
  const paid = await handleApiRequest(
    request(
      "POST",
      "/v1/payroll/payment-attempts/96000000-0000-4000-8000-000000000002/paid",
      {
        expectedVersion: 1,
        paymentMethod: "bank_transfer",
        providerReferenceId: "bank.ab12",
      },
    ),
    dependencies,
  );
  assert(
    paid.status === 200 &&
      (await paid.json()).paymentResult.providerReferenceId === "BANK.AB12" &&
      calls.at(-1)?.args.p_canonical_reference === "BANK.AB12",
    "admin external full payment route canonicalizes before RPC",
  );

  const maidActor: EdgeActor = {
    ...actor,
    profileId: maidProfileId,
    role: "maid",
  };
  const maidList = await handleApiRequest(
    request("GET", "/v1/payroll?weekStart=2026-08-24"),
    { ...dependencies, authenticateRequest: () => Promise.resolve(maidActor) },
  );
  assert(maidList.status === 200, "maid self list");
  const maidDetail = await handleApiRequest(
    request("GET", `/v1/payroll/${cycleId}`),
    { ...dependencies, authenticateRequest: () => Promise.resolve(maidActor) },
  );
  assert(maidDetail.status === 200, "maid self detail");
  const deniedStart = await handleApiRequest(
    request("POST", "/v1/payroll/start", {
      maidProfileId,
      weekStart: "2026-08-24",
      expectedVersion: 0,
    }),
    { ...dependencies, authenticateRequest: () => Promise.resolve(maidActor) },
  );
  assert(
    deniedStart.status === 403 &&
      (await deniedStart.json()).error.code === "ADMIN_REQUIRED",
    "maid start denied",
  );
  assert(
    calls.at(-1)?.name === "record_authorization_denial" &&
      calls.at(-1)?.args.p_source === "edge.authorization.payroll",
    "payroll denial uses bounded source",
  );

  const developerList = await handleApiRequest(
    request("GET", "/v1/payroll?weekStart=2026-08-24"),
    {
      ...dependencies,
      authenticateRequest: () =>
        Promise.resolve({ ...actor, role: "developer" }),
    },
  );
  assert(
    developerList.status === 403 &&
      (await developerList.json()).error.code === "PAYROLL_ACCESS_REQUIRED",
    "developer list denied",
  );

  for (
    const [method, path, body] of [
      ["GET", "/v1/payroll/start", undefined],
      ["POST", "/v1/payroll", {
        maidProfileId,
        weekStart: "2026-08-24",
        expectedVersion: 0,
      }],
      ["GET", "/v1/payroll/extra?weekStart=2026-08-24", undefined],
    ] as const
  ) {
    const response = await handleApiRequest(
      request(method, path, body),
      dependencies,
    );
    assert(response.status === 404, `${method} ${path} no alias`);
  }
});

Deno.test("complaint exact routes preserve admin commands, maid response, and bounded denial activity", async () => {
  const complaintId = "97000000-0000-4000-8000-000000000001";
  const maidProfileId = "97000000-0000-4000-8000-000000000002";
  const baseComplaint = {
    id: complaintId,
    roomId,
    cleaningTargetId,
    cleaningAttemptId: "97000000-0000-4000-8000-000000000003",
    submissionId: "97000000-0000-4000-8000-000000000004",
    inspectionDecisionId: "97000000-0000-4000-8000-000000000005",
    originalEarningId: "97000000-0000-4000-8000-000000000006",
    maidProfileId,
    category: "cleanliness_general",
    status: "received",
    version: 1,
    currentDecisionId: null,
    firstDecidedAt: null,
    responseDeadline: null,
    receivedAt: "2026-09-10T00:00:00Z",
    updatedAt: "2026-09-10T00:00:00Z",
    currentDecision: null,
    maidResponse: null,
    reworkDecision: null,
  };
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let currentComplaint = baseComplaint;
  const clients = {
    admin: {
      rpc(name: string, args: Record<string, unknown>) {
        calls.push({ name, args });
        if (name === "record_authorization_denial") {
          return Promise.resolve({ data: null, error: null });
        }
        if (name === "list_complaint_cases_page") {
          return Promise.resolve({
            data: {
              complaints: [baseComplaint],
              hasMore: false,
              lastReceivedAt: null,
              lastId: null,
            },
            error: null,
          });
        }
        if (name === "materialize_complaint_rework") {
          const decisionId = "97000000-0000-4000-8000-000000000007";
          const targetId = "97000000-0000-4000-8000-000000000008";
          return Promise.resolve({
            data: {
              complaint: { ...currentComplaint, version: 3 },
              reworkDecision: {
                id: decisionId,
                complaintId,
                sourceComplaintDecisionId:
                  "97000000-0000-4000-8000-000000000009",
                currentComplaintDecisionId:
                  "97000000-0000-4000-8000-000000000009",
                sourceDecisionIsCurrent: true,
                originalCleaningTargetId: cleaningTargetId,
                reworkCleaningTargetId: targetId,
                originalMaidProfileId: maidProfileId,
                assigneeMaidProfileId: maidProfileId,
                sameMaid: true,
                originalBaseFeeSnapshot: 15000,
                compensationAmount: 0,
                currency: "KRW",
                sourceCaseVersion: 2,
                decisionVersion: 1,
                decidedAt: "2026-09-10T01:00:00Z",
              },
              assignment: {
                id: "97000000-0000-4000-8000-000000000010",
                cleaningTargetId: targetId,
                maidProfileId,
                sequenceNumber: 1,
                revision: 1,
                serviceDate: "2026-09-10",
                availableFrom: "2026-09-10T01:00:00Z",
                dueAt: "2026-09-10T02:00:00Z",
              },
            },
            error: null,
          });
        }
        if (name === "start_complaint_review") {
          currentComplaint = {
            ...baseComplaint,
            status: "under_review",
            version: 2,
          };
        } else if (name === "respond_to_complaint") {
          currentComplaint = {
            ...baseComplaint,
            status: "acknowledged",
            version: 4,
          };
        }
        return Promise.resolve({ data: currentComplaint, error: null });
      },
    },
  } as unknown as EdgeClients;
  const dependencies: ApiHandlerDependencies = {
    createClients: () => clients,
    authenticateRequest: () => Promise.resolve(actor),
  };

  const listed = await handleApiRequest(
    request(
      "GET",
      "/v1/complaints?from=2026-09-01T00:00:00Z&to=2026-09-11T00:00:00Z",
    ),
    dependencies,
  );
  assert(
    listed.status === 200 && listed.headers.get("cache-control") === "no-store",
    "admin complaint list is non-cacheable",
  );

  for (
    const path of [
      "/v1/complaints?from=2026-09-01T00:00:00Z&to=2026-09-11T00:00:00Z&cursor=",
      `/v1/complaints/${complaintId}/history?cursor=`,
    ]
  ) {
    const emptyCursor = await handleApiRequest(
      request("GET", path),
      dependencies,
    );
    assert(
      emptyCursor.status === 400 &&
        await errorCode(emptyCursor) === "INVALID_COMPLAINT_CURSOR" &&
        emptyCursor.headers.get("cache-control") === "no-store",
      `${path} rejects an empty cursor without caching`,
    );
  }

  const created = await handleApiRequest(
    request("POST", "/v1/complaints", {
      originalEarningId: baseComplaint.originalEarningId,
      category: "cleanliness_general",
      expectedVersion: 0,
    }),
    dependencies,
  );
  assert(created.status === 201, "admin complaint create");

  const zeroVersion = await handleApiRequest(
    request("POST", `/v1/complaints/${complaintId}/review`, {
      expectedVersion: 0,
    }),
    dependencies,
  );
  assert(zeroVersion.status === 400, "existing complaint CAS starts at one");

  const reviewed = await handleApiRequest(
    request("POST", `/v1/complaints/${complaintId}/review`, {
      expectedVersion: 1,
    }),
    dependencies,
  );
  assert(
    reviewed.status === 200 && (await reviewed.json()).complaint.version === 2,
    "admin complaint review CAS",
  );

  const reworked = await handleApiRequest(
    request("POST", `/v1/complaints/${complaintId}/rework`, {
      expectedVersion: 2,
      complaintDecisionId: "97000000-0000-4000-8000-000000000009",
      assigneeMaidProfileId: maidProfileId,
      compensationAmount: 0,
    }),
    dependencies,
  );
  assert(
    reworked.status === 201 &&
      (await reworked.json()).reworkDecision.compensationAmount === 0 &&
      reworked.headers.get("cache-control") === "no-store",
    "admin complaint rework exact zero-amount contract",
  );

  const maidActor: EdgeActor = {
    ...actor,
    profileId: maidProfileId,
    role: "maid",
  };
  const responded = await handleApiRequest(
    request("POST", `/v1/complaints/${complaintId}/response`, {
      expectedVersion: 3,
      responseType: "acknowledged",
    }),
    { ...dependencies, authenticateRequest: () => Promise.resolve(maidActor) },
  );
  assert(responded.status === 200, "maid complaint response");

  const developerList = await handleApiRequest(
    request(
      "GET",
      "/v1/complaints?from=2026-09-01T00:00:00Z&to=2026-09-11T00:00:00Z",
    ),
    {
      ...dependencies,
      authenticateRequest: () =>
        Promise.resolve({ ...actor, role: "developer" }),
    },
  );
  assert(
    developerList.status === 403 &&
      await errorCode(developerList) === "COMPLAINT_ACCESS_REQUIRED",
    "developer complaint list denied",
  );
  assert(
    calls.at(-1)?.name === "record_authorization_denial" &&
      calls.at(-1)?.args.p_source === "edge.authorization.complaints",
    "complaint denial uses bounded source",
  );
  for (
    const [method, path] of [
      ["GET", `/v1/complaints/${complaintId}/review`],
      ["POST", `/v1/complaints/${complaintId}/history`],
      ["POST", `/v1/complaints/${complaintId}/reopen`],
    ]
  ) {
    const response = await handleApiRequest(
      request(method, path),
      dependencies,
    );
    assert(response.status === 404, `${method} ${path} no alias`);
  }
});

Deno.test("Room GET detail route rejects every mutation-shaped alias", async () => {
  const forbiddenGetPaths = [
    `/v1/rooms/${roomId}/master-data`,
    `/v1/rooms/${roomId}/candles`,
    `/v1/rooms/${roomId}/pin-sync-events`,
    `/v1/rooms/${roomId}/operation-blocks/${blockId}/release`,
    `/v1/rooms/${roomId}/issues/${issueId}/resolve`,
  ];

  for (const path of forbiddenGetPaths) {
    const calls: string[] = [];
    const response = await handleApiRequest(
      request("GET", path),
      routeDependencies(calls),
    );
    assert(response.status === 404, `${path} must return 404`);
    assert(
      await errorCode(response) === "ROUTE_NOT_FOUND",
      `${path} must use the unknown route contract`,
    );
    assert(calls.length === 0, `${path} must not call a Room RPC`);
  }
});

Deno.test("Assignment commit preflight and mutation use exact routes", async () => {
  const routes: Array<{
    method: string;
    path: string;
    body?: Record<string, unknown>;
    rpc: string;
  }> = [
    {
      method: "GET",
      path: "/v1/assignments/commit-impact?serviceDate=2026-09-04",
      rpc: "get_assignment_commit_impact",
    },
    {
      method: "POST",
      path: "/v1/assignments/commit",
      body: {
        serviceDate: "2026-09-04",
        expectedImpactFingerprint: impactFingerprint,
        items: [{
          cleaningTargetId,
          expectedAssignmentVersion: 2,
          expectedAvailabilityVersion: 1,
        }],
      },
      rpc: "commit_and_notify_assignments",
    },
  ];
  for (const route of routes) {
    const calls: string[] = [];
    const response = await handleApiRequest(
      request(route.method, route.path, route.body),
      routeDependencies(calls),
    );
    assert(response.status === 200, `${route.method} ${route.path} must work`);
    assert(calls.includes(route.rpc), `${route.rpc} must be called`);
    const pattern = route.method === "GET"
      ? /^assignment_impact_auth;dur=\d+\.\d, assignment_impact_rpc;dur=\d+\.\d, assignment_impact_convert;dur=\d+\.\d, api_total;dur=\d+\.\d$/
      : /^api_total;dur=\d+\.\d$/;
    assert(
      pattern.test(response.headers.get("server-timing") ?? ""),
      "only the read reports commit-impact phases",
    );
  }

  for (
    const path of [
      "/v1/assignments/commit-impact/extra?serviceDate=2026-09-04",
      `/v1/assignments/${assignmentId}/commit`,
    ]
  ) {
    const response = await handleApiRequest(
      request("GET", path),
      routeDependencies([]),
    );
    assert(response.status === 404, `${path} must stay unknown`);
    assert(await errorCode(response) === "ROUTE_NOT_FOUND", "stable 404");
  }
});

Deno.test("Room list, exact detail, and mutation routes remain reachable", async () => {
  const routes: Array<{
    method: string;
    path: string;
    status: number;
    body?: Record<string, unknown>;
  }> = [
    { method: "GET", path: "/v1/room-types", status: 200 },
    { method: "GET", path: "/v1/rooms", status: 200 },
    { method: "GET", path: `/v1/rooms/${roomId}`, status: 200 },
    {
      method: "GET",
      path: `/v1/rooms/${roomId}/reports?limit=1&status=registered`,
      status: 200,
    },
    {
      method: "GET",
      path: `/v1/rooms/${roomId}/operation-blocks?status=actionable`,
      status: 200,
    },
    {
      method: "GET",
      path: `/v1/rooms/${roomId}/issues?status=open`,
      status: 200,
    },
    {
      method: "GET",
      path: `/v1/rooms/${roomId}/events?limit=30`,
      status: 200,
    },
    {
      method: "PATCH",
      path: `/v1/rooms/${roomId}/master-data`,
      status: 200,
      body: {
        roomTypeId,
        elevatorZone: "A",
        dataStatus: "verified",
        dataStatusReason: null,
        expectedVersion: 3,
        reasonCode: "MASTER_DATA_CHANGED",
      },
    },
    {
      method: "POST",
      path: `/v1/rooms/${roomId}/operation-blocks`,
      status: 201,
      body: {
        expectedRoomVersion: 3,
        reasonCode: "MAINTENANCE",
        startsAt: "2026-09-01T00:00:00Z",
        endsAt: null,
      },
    },
    {
      method: "POST",
      path: `/v1/rooms/${roomId}/operation-blocks/${blockId}/release`,
      status: 200,
      body: { expectedRoomVersion: 3, reasonCode: "MAINTENANCE_DONE" },
    },
    {
      method: "POST",
      path: `/v1/rooms/${roomId}/candles`,
      status: 201,
      body: {
        expectedRoomVersion: 3,
        reasonCode: "PHYSICAL_CHECK",
        count: 0,
        physicallyVerified: true,
      },
    },
    {
      method: "POST",
      path: `/v1/rooms/${roomId}/issues`,
      status: 201,
      body: {
        expectedRoomVersion: 3,
        reasonCode: "ISSUE_REPORTED",
        category: "FACILITY",
        severity: "warning",
        blocksGuestAssignment: true,
        description: "시설 확인 필요",
      },
    },
    {
      method: "POST",
      path: `/v1/rooms/${roomId}/issues/${issueId}/resolve`,
      status: 200,
      body: { expectedRoomVersion: 3, reasonCode: "ISSUE_RESOLVED" },
    },
    {
      method: "POST",
      path: `/v1/rooms/${roomId}/pin-sync-events`,
      status: 201,
      body: {
        expectedRoomVersion: 3,
        reasonCode: "SYNC_VERIFIED",
        syncStatus: "verified",
        pinVersion: 2,
      },
    },
  ];

  for (const route of routes) {
    const calls: string[] = [];
    const response = await handleApiRequest(
      request(route.method, route.path, route.body),
      routeDependencies(calls),
    );
    assert(
      response.status === route.status,
      `${route.method} ${route.path} expected ${route.status}, got ${response.status}`,
    );
    assert(
      calls.length > 0,
      `${route.method} ${route.path} must call a Room RPC`,
    );
  }
});

Deno.test("room event route rejects non-canonical, out-of-range, and duplicate limits", async () => {
  for (
    const path of [
      `/v1/rooms/${roomId}/events?limit=51`,
      `/v1/rooms/${roomId}/events?limit=01`,
      `/v1/rooms/${roomId}/events?limit=1.0`,
      `/v1/rooms/${roomId}/events?limit=%2B1`,
      `/v1/rooms/${roomId}/events?limit=10&limit=20`,
    ]
  ) {
    const calls: string[] = [];
    const response = await handleApiRequest(
      request("GET", path),
      routeDependencies(calls),
    );
    assert(response.status === 400, `${path} must fail validation`);
    assert(calls.length === 0, "invalid limit must not call the DB");
  }
});

Deno.test("notification router keeps exact GET/list and POST/read contracts", async () => {
  Deno.env.set(
    "NOTIFICATION_CURSOR_HMAC_SECRET",
    "notification-router-test-secret-distinct-123456",
  );
  Deno.env.set(
    "PAYROLL_CURSOR_HMAC_SECRET",
    "payroll-router-test-secret-distinct-123456789",
  );
  const notificationId = "10800000-0000-4000-8000-000000001001";
  const sessionId = "10800000-0000-4000-8000-000000000901";
  const encode = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_")
      .replace(/=+$/g, "");
  const accessToken = `${encode({ alg: "none" })}.${
    encode({ session_id: sessionId })
  }.x`;
  const notice = {
    id: notificationId,
    category: "assignment_changed",
    title: "배정 변경",
    body: "최신 배정을 확인해 주세요.",
    roomId: null,
    cleaningTargetId: null,
    deepLink: null,
    groupId: null,
    requiresAction: true,
    readAt: null,
    resolvedAt: null,
    occurredAt: "2026-09-11T01:00:00Z",
  };
  const notificationRequest = (
    method: string,
    path: string,
    body?: Record<string, unknown>,
  ) =>
    new Request(`http://localhost/functions/v1/api${path}`, {
      method,
      headers: {
        authorization: `Bearer ${accessToken}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const dependencies = (crossRecipient = false): ApiHandlerDependencies => ({
    authenticateRequest: () => Promise.resolve({ ...actor, role: "maid" }),
    createClients: () => ({
      admin: {
        rpc(name: string) {
          if (crossRecipient && name === "mark_notification_read") {
            return Promise.resolve({
              data: null,
              error: { message: "NOTIFICATION_NOT_FOUND" },
            });
          }
          return Promise.resolve({
            error: null,
            data: name === "list_notifications_page"
              ? {
                notifications: [notice],
                hasMore: false,
                lastOccurredAt: null,
                lastId: null,
              }
              : { ...notice, readAt: "2026-09-11T02:00:00Z" },
          });
        },
      },
    } as unknown as EdgeClients),
  });

  const list = await handleApiRequest(
    notificationRequest("GET", "/v1/notifications?limit=50"),
    dependencies(),
  );
  assert(list.status === 200, "notification list route works");
  assert(list.headers.get("cache-control") === "no-store", "list is no-store");
  const listBody = await list.json();
  assert(
    !JSON.stringify(listBody).includes("dedupeKey") &&
      !JSON.stringify(listBody).includes("groupKey") &&
      !JSON.stringify(listBody).includes("recipientProfileId"),
    "router keeps private notification fields out",
  );

  const read = await handleApiRequest(
    notificationRequest("POST", `/v1/notifications/${notificationId}/read`, {}),
    dependencies(),
  );
  assert(read.status === 200, "notification read route works");
  assert(read.headers.get("cache-control") === "no-store", "read is no-store");

  for (
    const path of [
      `/v1/notifications/${notificationId}/read/extra`,
      `/v1/notification/${notificationId}/read`,
    ]
  ) {
    const response = await handleApiRequest(
      notificationRequest("POST", path, {}),
      dependencies(),
    );
    assert(response.status === 404, "unknown notification alias is rejected");
  }
  for (
    const path of [
      "/v1/notifications?cursor=",
      "/v1/notifications?limit=1&limit=2",
    ]
  ) {
    const response = await handleApiRequest(
      notificationRequest("GET", path),
      dependencies(),
    );
    assert(
      response.status === 400,
      "empty cursor or duplicate query is rejected",
    );
  }
  const cross = await handleApiRequest(
    notificationRequest("POST", `/v1/notifications/${notificationId}/read`, {}),
    dependencies(true),
  );
  assert(cross.status === 404, "cross-recipient read remains stable not-found");
  assert(
    cross.headers.get("cache-control") === "no-store",
    "cross-recipient error remains no-store",
  );
  assert(
    await errorCode(cross) === "NOTIFICATION_NOT_FOUND",
    "stable cross-recipient code",
  );
});

Deno.test("Web Push router keeps exact register/retire, no-store and secret-free responses", async () => {
  const sessionId = "11000000-0000-4000-8000-000000000901",
    subscriptionId = "11000000-0000-4000-8000-000000001001";
  const encode = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(
      /=+$/g,
      "",
    );
  const token = `${encode({ alg: "none" })}.${
    encode({ session_id: sessionId })
  }.x`;
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const point = new Uint8Array(
    await crypto.subtle.exportKey("raw", pair.publicKey),
  );
  const b64u = (bytes: Uint8Array) =>
    btoa(String.fromCharCode(...bytes)).replace(/=/g, "").replace(/\+/g, "-")
      .replace(/\//g, "_");
  const subscription = {
    endpoint: "https://push.example.invalid/send/router-capability",
    expirationTime: null,
    keys: { p256dh: b64u(point), auth: b64u(new Uint8Array(16).fill(7)) },
  };
  const calls: string[] = [];
  const dependencies: ApiHandlerDependencies = {
    authenticateRequest: () => Promise.resolve({ ...actor, role: "maid" }),
    createClients: () => ({
      admin: {
        rpc(name: string) {
          calls.push(name);
          if (name === "request_current_device_test_push") {
            return Promise.resolve({
              error: null,
              data: {
                id: subscriptionId,
                status: "queued",
                requestedAt: "2026-12-04T02:00:00Z",
              },
            });
          }
          return Promise.resolve({
            error: null,
            data: {
              id: subscriptionId,
              version: name === "retire_web_push_subscription" ? 2 : 1,
              status: name === "retire_web_push_subscription"
                ? "retired"
                : "active",
              createdAt: "2026-09-11T05:00:00Z",
              updatedAt: "2026-09-11T05:01:00Z",
              retiredAt: name === "retire_web_push_subscription"
                ? "2026-09-11T05:01:00Z"
                : null,
            },
          });
        },
      },
    } as unknown as EdgeClients),
    webPushCryptoConfig: {
      key: new Uint8Array(32).fill(4),
      version: "v1",
      secret: "web-push-router-binding-secret-123456789",
      vapidKeyVersion: "vapid-v1",
      vapidPublicKey:
        "BGsX0fLhLEJH-Lzm5WOkQPJ3A32BLeszoPShOUXYmMKWT-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU",
      vapidPublicKeyring: {},
    },
  };
  const pushRequest = (path: string, body: unknown, key: string) =>
    new Request(`http://localhost/functions/v1/api${path}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "idempotency-key": key,
      },
      body: JSON.stringify(body),
    });
  const publicConfig = await handleApiRequest(
    new Request(
      "http://localhost/functions/v1/api/v1/push-subscriptions/config",
      { headers: { authorization: `Bearer ${token}` } },
    ),
    dependencies,
  );
  const publicConfigBody = await publicConfig.json();
  assert(
    publicConfig.status === 200 &&
      publicConfig.headers.get("cache-control") === "no-store" &&
      publicConfigBody.keyVersion === "vapid-v1" &&
      publicConfigBody.publicKey ===
        "BGsX0fLhLEJH-Lzm5WOkQPJ3A32BLeszoPShOUXYmMKWT-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU" &&
      typeof publicConfigBody.bindingProof === "string" &&
      typeof publicConfigBody.proofExpiresAt === "string",
    "public config exact/no-store",
  );
  const register = await handleApiRequest(
    pushRequest("/v1/push-subscriptions", {
      bindingProof: publicConfigBody.bindingProof,
      subscription,
    }, "push-router-0001"),
    dependencies,
  );
  assert(
    register.status === 201 &&
      register.headers.get("cache-control") === "no-store",
    "register route exact/no-store",
  );
  const responseText = await register.text();
  assert(
    !responseText.includes(subscription.endpoint) &&
      !responseText.includes(subscription.keys.auth) &&
      !responseText.includes(subscription.keys.p256dh),
    "response excludes raw subscription",
  );
  const probe = await handleApiRequest(
    pushRequest(`/v1/push-subscriptions/${subscriptionId}/test`, {
      expectedVersion: 1,
      subscription,
    }, "push-router-test"),
    dependencies,
  );
  assert(
    probe.status === 202 && probe.headers.get("cache-control") === "no-store" &&
      (await probe.json()).testPush.status === "queued",
    "device-only test request accepted",
  );
  const retire = await handleApiRequest(
    pushRequest(`/v1/push-subscriptions/${subscriptionId}/retire`, {
      expectedVersion: 1,
    }, "push-router-0002"),
    dependencies,
  );
  assert(
    retire.status === 200 && retire.headers.get("cache-control") === "no-store",
    "retire exact/no-store",
  );
  assert(
    calls.join(",") ===
      "register_web_push_subscription,request_current_device_test_push,retire_web_push_subscription",
    "router calls only app-owned RPCs",
  );
  for (
    const path of [
      "/v1/push-subscription",
      `/v1/push-subscriptions/${subscriptionId}/remove`,
      `/v1/push-subscriptions/${subscriptionId}/retire/extra`,
    ]
  ) {
    assert(
      (await handleApiRequest(
        pushRequest(path, { expectedVersion: 1 }, "push-router-alias"),
        dependencies,
      )).status === 404,
      "unknown aliases rejected",
    );
  }
  assert(
    (await handleApiRequest(
      pushRequest(
        "/v1/push-subscriptions?x=1",
        { bindingProof: publicConfigBody.bindingProof, subscription },
        "push-router-query",
      ),
      dependencies,
    )).status === 400,
    "query rejected",
  );
});

Deno.test("admin fixed memo batch binds the verified session and reads one complete private result", async () => {
  const path = "/v1/rooms/fixed-memos/batch";
  const roomIds = Array.from(
    { length: 50 },
    (_, i) => "abcdef12-0000-4000-8000-" + String(i + 1).padStart(12, "0"),
  );
  const rows = roomIds.map((roomId, i) => ({
    roomId,
    version: i,
    updatedAt: i === 0 ? null : "2026-12-12T10:00:00Z",
    memo: i < 2 ? null : "비품 보충",
  }));
  let calls = 0;
  const deps: ApiHandlerDependencies = {
    authenticateRequest: () => Promise.resolve(actor),
    createClients: () =>
      ({
        admin: {
          rpc(name: string, args: Record<string, unknown>) {
            calls++;
            assert(
              name === "get_room_fixed_memos_batch" &&
                args.p_actor_profile_id === actor.profileId &&
                args.p_session_id === "70000000-0000-4000-8000-000000000001" &&
                JSON.stringify(args.p_room_ids) === JSON.stringify(roomIds) &&
                Object.keys(args).length === 3,
              "read-only RPC must bind exactly actor, session and normalized IDs",
            );
            return Promise.resolve({
              data: {
                items: rows.map((r) => ({ ...r, audit: "internal" })).reverse(),
              },
              error: null,
            });
          },
        },
      }) as unknown as EdgeClients,
  };
  const req = request("POST", path, {
    roomIds: roomIds.map((id) => id.toUpperCase()),
  });
  req.headers.delete("idempotency-key");
  const response = await handleApiRequest(req, deps);
  assert(
    calls === 1 && response.status === 200 &&
      response.headers.get("cache-control") === "no-store",
    "one private read without an idempotency key",
  );
  const result = await response.json();
  assert(
    result.items.length === 50 && result.items[0].version === 0 &&
      result.items[1].version === 1 && result.items[1].memo === null &&
      result.items[2].memo === "비품 보충" &&
      result.items.every((r: { roomId: string }, i: number) =>
        r.roomId === roomIds[i]
      ) && !JSON.stringify(result).includes("internal"),
    "ordered, sanitized items distinguish missing from cleared",
  );
});

Deno.test("fixed memo batch fails closed on malformed requests, access changes or partial results", async () => {
  const path = "/v1/rooms/fixed-memos/batch";
  const body = { roomIds: [roomId] };
  let calls = 0;
  let failure = "";
  const deps: ApiHandlerDependencies = {
    authenticateRequest: () => Promise.resolve(actor),
    createClients: () =>
      ({
        admin: {
          rpc(name: string) {
            if (name === "record_authorization_denial") {
              return Promise.resolve({ data: null, error: null });
            }
            calls++;
            return Promise.resolve({
              data: { items: [], audit: "private detail" },
              error: failure ? { message: failure + " private detail" } : null,
            });
          },
        },
      }) as unknown as EdgeClients,
  };
  const json = () => request("POST", path, body);
  const wrongType = json();
  wrongType.headers.set("content-type", "text/plain");
  const invalid: [Request, number][] = [
    [wrongType, 415],
    [request("POST", path, { roomIds: ["x".repeat(16384)] }), 413],
    [request("POST", path + "?extra=true", body), 400],
    [request("POST", path, { roomIds: [] }), 400],
    [request("POST", path, { roomIds: [roomId, roomId] }), 400],
    [request("POST", path, { ...body, actor: "someone" }), 400],
  ];
  for (const [req, status] of invalid) {
    const response = await handleApiRequest(req, deps);
    assert(response.status === status, "invalid fixed memo request");
  }
  for (
    const identity of [
      { ...actor, role: "maid" as const },
      { ...actor, role: "developer" as const },
      { ...actor, mustChangePassword: true },
    ]
  ) {
    const denied = await handleApiRequest(json(), {
      ...deps,
      authenticateRequest: () => Promise.resolve(identity),
    });
    assert(denied.status === 403, "active admin required");
  }
  assert(calls === 0, "no memo RPC for invalid input or role");
  for (
    const [reason, status] of [
      ["ROOM_NOT_FOUND", 404],
      ["ADMIN_REQUIRED", 403],
      ["SESSION_REVOKED", 401],
      ["", 500],
    ] as const
  ) {
    failure = reason;
    const response = await handleApiRequest(json(), deps);
    const text = await response.text();
    assert(
      response.status === status &&
        response.headers.get("cache-control") === "no-store" &&
        !text.includes("private detail") &&
        !text.includes("items"),
      "never return incomplete results or private errors",
    );
  }
});

Deno.test("room fixed memo exact HTTP GET/PUT routes and private errors", async () => {
  const room = "10000000-0000-4000-8000-000000000142",
    path = `/v1/rooms/${room}/fixed-memo`;
  const calls: string[] = [];
  let fail = false;
  const dependencies: ApiHandlerDependencies = {
    authenticateRequest: () => Promise.resolve({ ...actor, role: "admin" }),
    createClients: () =>
      ({
        admin: {
          rpc(name: string) {
            calls.push(name);
            return Promise.resolve({
              data: fail ? null : {
                roomId: room,
                memo: "화요일마다 청소",
                version: 1,
                updatedAt: "2026-11-01T01:00:00Z",
              },
              error: fail ? { message: "STALE_VERSION: private detail" } : null,
            });
          },
        },
      }) as unknown as EdgeClients,
  };
  for (const method of ["GET", "PUT"]) {
    const response = await handleApiRequest(
      request(
        method,
        path,
        method === "PUT"
          ? { memo: "화요일마다 청소", expectedVersion: 0 }
          : undefined,
      ),
      dependencies,
    );
    assert(
      response.status === 200 &&
        response.headers.get("cache-control") === "no-store",
      "private memo HTTP success",
    );
    assert((await response.json()).fixedMemo.roomId === room, "memo envelope");
  }
  assert(
    calls.join(",") === "get_room_fixed_memo,set_room_fixed_memo",
    "exact memo dispatch",
  );
  const denied = await handleApiRequest(
    request("PUT", path, { memo: null, expectedVersion: 1 }),
    {
      ...dependencies,
      authenticateRequest: () => Promise.resolve({ ...actor, role: "maid" }),
    },
  );
  assert(denied.status === 403, "maid cannot write");
  fail = true;
  const stale = await handleApiRequest(
    request("PUT", path, { memo: null, expectedVersion: 0 }),
    dependencies,
  );
  assert(
    stale.status === 409 && await errorCode(stale) === "STALE_VERSION",
    "CAS reload error",
  );
});

Deno.test("admin force recall uses separate GET and POST dispatch and rejects submitted work", async () => {
  const room = "10000000-0000-4000-8000-000000000142",
    path = "/v1/assignments/" + room + "/force-recall";
  const candidate = {
    expectedCurrentAssignmentId: room,
    expectedAssignmentVersion: 4,
    expectedAttemptId: room,
    expectedExecutionVersion: 3,
  };
  const result = {
    cleaningTargetId: room,
    assignmentId: room,
    attemptId: room,
    reassignTargetId: room,
    assignmentVersion: 5,
    status: "unassigned",
  };
  const calls: string[] = [];
  let conflict = false;
  const deps: ApiHandlerDependencies = {
    authenticateRequest: () => Promise.resolve({ ...actor, role: "admin" }),
    createClients: () =>
      ({
        admin: {
          rpc(name: string, args: Record<string, unknown>) {
            if (name === "record_authorization_denial") {
              return Promise.resolve(
                { data: null, error: null },
              );
            }
            calls.push(name);
            assert(
              typeof args.p_session_id === "string",
              "verified session bound",
            );
            return Promise.resolve({
              data: conflict
                ? null
                : name === "get_assignment_force_recall_candidate"
                ? { candidate }
                : result,
              error: conflict
                ? { message: "ASSIGNMENT_FORCE_RECALL_NOT_ALLOWED" }
                : null,
            });
          },
        },
      }) as unknown as EdgeClients,
  };
  const read = await handleApiRequest(request("GET", path), deps);
  assert(
    read.status === 200 &&
      (await read.json()).candidate.expectedExecutionVersion === 3,
    "eligible preview",
  );
  const saved = await handleApiRequest(request("POST", path, candidate), deps);
  assert(
    saved.status === 200 && (await saved.json()).reassignTargetId === room,
    "reassignable target",
  );
  const denied = await handleApiRequest(request("POST", path, candidate), {
    ...deps,
    authenticateRequest: () => Promise.resolve({ ...actor, role: "maid" }),
  });
  assert(
    denied.status === 403 && calls.length === 2,
    "maid blocked before command: " + denied.status + " calls=" +
      calls.join(","),
  );
  conflict = true;
  const stale = await handleApiRequest(request("POST", path, candidate), deps);
  assert(
    stale.status === 409 &&
      await errorCode(stale) === "ASSIGNMENT_FORCE_RECALL_NOT_ALLOWED",
    "no submitted recall",
  );
  assert(
    calls.join(",") ===
      "get_assignment_force_recall_candidate,force_recall_cleaning_assignment,force_recall_cleaning_assignment",
    "no legacy command dispatched",
  );
});
