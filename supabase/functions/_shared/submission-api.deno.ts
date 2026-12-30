import {
  createSubmission,
  decideBombRoom,
  decideSubmission,
  getSubmission,
  listPendingInspections,
  listSubmissions,
  reportBombRoom,
  submissionDatabaseError,
  submissionPath,
} from "./submission-api.ts";
import { type EdgeActor, type EdgeClients, EdgeError } from "./runtime.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const attemptId = "30000000-0000-4000-8000-000000000001";
const submissionId = "40000000-0000-4000-8000-000000000001";
const photoId = "50000000-0000-4000-8000-000000000001";
const sessionId = "60000000-0000-4000-8000-000000000099";
const accessToken = `header.${
  btoa(JSON.stringify({ session_id: sessionId }))
}.signature`;
const maid: EdgeActor = {
  authUserId: "10000000-0000-4000-8000-000000000001",
  profileId: "20000000-0000-4000-8000-000000000001",
  displayName: "메이드",
  role: "maid",
  mustChangePassword: false,
};
const admin: EdgeActor = {
  ...maid,
  profileId: "20000000-0000-4000-8000-000000000002",
  role: "admin",
};

function request(path: string, body?: unknown, key = "submission-safe-key-01") {
  return new Request(`https://example.invalid${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? { authorization: `Bearer ${accessToken}` } : {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
      "idempotency-key": key,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function clientsFor(data: unknown, errorCode?: string) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const clients = {
    admin: {
      rpc(name: string, args: Record<string, unknown>) {
        calls.push({ name, args });
        return Promise.resolve({
          data,
          error: errorCode ? { message: errorCode } : null,
        });
      },
    },
  } as unknown as EdgeClients;
  return { clients, calls };
}

async function failure(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    if (error instanceof EdgeError) return error;
    throw error;
  }
  throw new Error("Expected EdgeError");
}

Deno.test("rejection text is preserved in authorized detail and scoped attempts and omitted from the pending queue", async () => {
  const row = {
    id: submissionId,
    inspectionReasonText: "세면대 물때를\n다시 닦아 주세요.",
  };
  const detail = await getSubmission(
    request(`/v1/inspections/${submissionId}`),
    clientsFor(row).clients,
    admin,
    submissionId,
  );
  assert(detail.inspectionReasonText === row.inspectionReasonText, "detail");
  const attempts = await listSubmissions(
    request(`/v1/attempts/${attemptId}/submissions`),
    clientsFor([row, { inspectionReasonText: null }]).clients,
    maid,
    attemptId,
  );
  assert(
    attempts[0].inspectionReasonText === row.inspectionReasonText &&
      attempts[1].inspectionReasonText === null,
    "owner sees original text or the stored null",
  );
  const queue = await listPendingInspections(
    request("/v1/inspections"),
    clientsFor({ submissions: [row], hasMore: false }).clients,
    admin,
  );
  assert(!Object.hasOwn(queue.submissions[0], "inspectionReasonText"), "queue");
});

Deno.test("submission exact paths never alias inspection actions", () => {
  assert(
    submissionPath(`/v1/attempts/${attemptId}/submissions`)?.kind ===
        "submit" &&
      submissionPath(`/v1/attempts/${attemptId}/bomb-room-reports`)?.kind ===
        "report" &&
      submissionPath(`/v1/inspections/${submissionId}/approve`)?.kind ===
        "approve",
    "exact routes",
  );
  for (
    const path of [
      `/v1/attempts/${attemptId}/submissions/extra`,
      `/v1/inspections/${submissionId}/approve/extra`,
      `/v1/inspections/not-a-uuid`,
    ]
  ) {
    let rejected = false;
    try {
      rejected = submissionPath(path) === null;
    } catch {
      rejected = true;
    }
    assert(rejected, `reject ${path}`);
  }
});

Deno.test("maid submission commands preserve scoped actor hash and redact raw extras", async () => {
  const projection = {
    id: submissionId,
    attemptId,
    version: 1,
    status: "submitted",
    submittedBy: maid.profileId,
    submittedAt: "2026-09-09T03:00:00Z",
    currentRevision: 1,
    current: true,
    photoCount: 2,
    candleCount: 1,
    completion: {
      revision: 1,
      editableUntil: "2026-09-10T00:00:00+09:00",
      canEdit: true,
      bombReported: false,
    },
    pay: {
      payRevision: 0,
      currentAmount: 16000,
      bonusStatus: "none",
      bonusAmount: null,
    },
    requestHash: "never-return",
    raw_state: { providerLocator: "never-return" },
  };
  const { clients, calls } = clientsFor(projection);
  const oversized = await failure(() =>
    createSubmission(
      request(`/v1/attempts/${attemptId}/submissions`, {
        clientSubmissionId: "60000000-0000-4000-8000-000000000001",
        expectedRevision: 0,
        candleCount: 2147483648,
      }),
      clients,
      maid,
      attemptId,
    )
  );
  assert(oversized.status === 400 && !calls.length, "reject candle overflow");
  const result = await createSubmission(
    request(`/v1/attempts/${attemptId}/submissions`, {
      clientSubmissionId: "60000000-0000-4000-8000-000000000001",
      expectedRevision: 0,
      candleCount: 1,
    }),
    clients,
    maid,
    attemptId,
  );
  assert(
    calls[0].name === "complete_cleaning_submission_with_session",
    "exact RPC",
  );
  assert(calls[0].args.p_session_id === sessionId, "exact verified session");
  assert(
    JSON.stringify(result.completion) ===
        JSON.stringify(projection.completion) &&
      (result.pay as Record<string, unknown>).payRevision === 0,
    "the completion and pay state are returned for new submissions",
  );
  assert(
    calls[0].args.p_actor_profile_id === maid.profileId &&
      /^[a-f0-9]{64}$/.test(String(calls[0].args.p_request_hash)),
    "server actor and canonical hash",
  );
  assert(
    !JSON.stringify(result).includes("never-return") &&
      !JSON.stringify(result).includes("providerLocator"),
    "safe projection",
  );
});

Deno.test("bomb report validates exact selected evidence and keeps memo out of projection extras", async () => {
  const { clients, calls } = clientsFor({
    id: submissionId,
    attemptId,
    evidenceCount: 1,
    reportedAt: "2026-09-09T03:00:00Z",
    providerLocator: "hidden",
  });
  const result = await reportBombRoom(
    request(`/v1/attempts/${attemptId}/bomb-room-reports`, {
      evidencePhotoIds: [photoId],
      memo: "검수용 폭탄방 신고",
    }),
    clients,
    maid,
    attemptId,
  );
  assert(
    calls[0].name === "report_bomb_room" &&
      (calls[0].args.p_evidence_photo_ids as string[])[0] === photoId,
    "selected evidence forwarded",
  );
  assert(
    !JSON.stringify(result).includes("hidden"),
    "unknown raw field removed",
  );

  const duplicate = clientsFor(null);
  const error = await failure(() =>
    reportBombRoom(
      request(`/v1/attempts/${attemptId}/bomb-room-reports`, {
        evidencePhotoIds: [photoId, photoId],
        memo: "중복",
      }),
      duplicate.clients,
      maid,
      attemptId,
    )
  );
  assert(
    error.status === 400 && duplicate.calls.length === 0,
    "reject duplicate",
  );
});

Deno.test("role matrix denies developer/admin maid commands and maid inspection commands before RPC", async () => {
  const developer = { ...maid, role: "developer" as const };
  for (
    const actor of [admin, developer, { ...maid, mustChangePassword: true }]
  ) {
    const context = clientsFor(null);
    const error = await failure(() =>
      createSubmission(
        request(`/v1/attempts/${attemptId}/submissions`, {
          clientSubmissionId: "60000000-0000-4000-8000-000000000001",
          expectedRevision: 0,
          candleCount: 0,
        }),
        context.clients,
        actor,
        attemptId,
      )
    );
    assert(error.status === 403 && context.calls.length === 0, "maid gate");
  }
  for (
    const action of [
      () =>
        getSubmission(
          request(`/v1/inspections/${submissionId}`),
          clientsFor(null).clients,
          maid,
          submissionId,
        ),
      () =>
        decideBombRoom(
          request(`/v1/inspections/${submissionId}/bomb-room-decision`, {
            decision: "approved",
            reasonCode: "VALID",
          }),
          clientsFor(null).clients,
          maid,
          submissionId,
        ),
      () =>
        decideSubmission(
          request(`/v1/inspections/${submissionId}/approve`, {
            reasonCode: "VALID",
          }),
          clientsFor(null).clients,
          maid,
          submissionId,
          "approve",
        ),
    ]
  ) {
    assert((await failure(action)).status === 403, "admin gate");
  }
});

Deno.test("admin detail preserves sealed evidence IDs only and DB failures stay stable", async () => {
  const detail = {
    id: submissionId,
    attemptId,
    version: 1,
    status: "submitted",
    submittedBy: maid.profileId,
    submittedAt: "2026-09-09T03:00:00Z",
    currentRevision: 1,
    current: true,
    photoCount: 2,
    candleCount: 0,
    bombReport: {
      id: "70000000-0000-4000-8000-000000000001",
      attemptId,
      memo: "관리자 검수 메모",
      evidenceCount: 1,
      evidencePhotoIds: [photoId],
      reportedAt: "2026-09-09T02:00:00Z",
      providerLocator: "hidden",
    },
    requestHash: "hidden",
  };
  const result = await getSubmission(
    request(`/v1/inspections/${submissionId}`),
    clientsFor(detail).clients,
    admin,
    submissionId,
  );
  assert(
    JSON.stringify(result).includes(photoId) &&
      !JSON.stringify(result).includes("providerLocator") &&
      !JSON.stringify(result).includes("requestHash"),
    "admin safe evidence detail",
  );
  assert(
    submissionDatabaseError({ message: "STALE_VERSION" }).code ===
        "STALE_VERSION" &&
      submissionDatabaseError({ message: "PHOTO_RETENTION_DELETE_PREPARED" })
          .status === 409 &&
      submissionDatabaseError({ message: "PHOTO_RETENTION_DELETE_PREPARED" })
          .code === "PHOTO_RETENTION_DELETE_PREPARED" &&
      submissionDatabaseError({ message: "raw SQL password token" }).code ===
        "SUBMISSION_COMMAND_FAILED",
    "stable redaction",
  );
  const list = await listSubmissions(
    request(`/v1/attempts/${attemptId}/submissions`),
    clientsFor([detail]).clients,
    maid,
    attemptId,
  );
  assert(
    !JSON.stringify(list).includes("providerLocator") &&
      !JSON.stringify(list).includes("requestHash"),
    "list safe projection",
  );
});

Deno.test("admin inspection queue exposes only immutable safe review context", async () => {
  const queue = clientsFor([{
    id: submissionId,
    attemptId,
    status: "inspection_pending",
    submittedBy: maid.profileId,
    submittedAt: "2026-09-09T03:00:00Z",
    reviewContext: {
      cleaningTargetId: "70000000-0000-4000-8000-000000000001",
      cleaningKind: "stayover",
      roomNumber: "1201",
      serviceDate: "2026-09-09",
      maidProfileId: maid.profileId,
      pin: "never-return",
      providerLocator: "never-return",
    },
    requestHash: "never-return",
  }]);
  const result = await listSubmissions(
    request("/v1/inspections"),
    queue.clients,
    admin,
  );
  const serialized = JSON.stringify(result);
  assert(serialized.includes('"roomNumber":"1201"'), "safe review context");
  assert(
    serialized.includes('"cleaningKind":"stayover"'),
    "safe cleaning kind",
  );
  assert(!serialized.includes("never-return"), "nested raw data redacted");

  const history = clientsFor([{
    id: submissionId,
    attemptId,
    status: "inspection_pending",
    reviewContext: { roomNumber: "1201" },
  }]);
  const maidResult = await listSubmissions(
    request(`/v1/attempts/${attemptId}/submissions`),
    history.clients,
    maid,
    attemptId,
  );
  assert(
    !JSON.stringify(maidResult).includes("roomNumber"),
    "maid history strips context",
  );
});

Deno.test("admin inspection queue emits a signed bounded continuation", async () => {
  const previous = Deno.env.get("INSPECTION_CURSOR_HMAC_SECRET");
  Deno.env.set(
    "INSPECTION_CURSOR_HMAC_SECRET",
    "inspection-edge-cursor-secret-tests-123456",
  );
  try {
    const submittedAt = "2026-09-09T03:00:00Z";
    const firstPage = clientsFor({
      submissions: [{
        id: submissionId,
        attemptId,
        version: 1,
        status: "submitted",
        submittedBy: maid.profileId,
        submittedAt,
        currentRevision: 1,
        current: true,
        photoCount: 1,
        candleCount: 0,
        reviewContext: {
          cleaningTargetId: "70000000-0000-4000-8000-000000000001",
          cleaningKind: "additional",
          roomNumber: "101",
          serviceDate: "2026-09-09",
          maidProfileId: maid.profileId,
        },
      }],
      hasMore: true,
      lastSubmittedAt: submittedAt,
      lastId: submissionId,
    });
    const first = await listPendingInspections(
      request("/v1/inspections?limit=1"),
      firstPage.clients,
      admin,
    );
    assert(first.hasMore === true, "continuation is explicit");
    assert(typeof first.nextCursor === "string", "signed cursor emitted");
    assert(
      firstPage.calls[0]?.args.p_session_id === sessionId,
      "session bound RPC",
    );
    const secondPage = clientsFor({
      submissions: [],
      hasMore: false,
      lastSubmittedAt: null,
      lastId: null,
    });
    const second = await listPendingInspections(
      request(`/v1/inspections?limit=1&cursor=${first.nextCursor}`),
      secondPage.clients,
      admin,
    );
    assert(
      second.hasMore === false && second.nextCursor === null,
      "final page has no continuation",
    );
    assert(
      secondPage.calls[0]?.args.p_after_submitted_at === submittedAt &&
        secondPage.calls[0]?.args.p_after_id === submissionId,
      "keyset position forwarded",
    );
    const altered = `${first.nextCursor.slice(0, -1)}A`;
    const denied = await failure(() =>
      listPendingInspections(
        request(`/v1/inspections?cursor=${altered}`),
        clientsFor(null).clients,
        admin,
      )
    );
    assert(denied.code === "INVALID_INSPECTION_CURSOR", "tamper rejected");
  } finally {
    if (previous === undefined) {
      Deno.env.delete("INSPECTION_CURSOR_HMAC_SECRET");
    } else Deno.env.set("INSPECTION_CURSOR_HMAC_SECRET", previous);
  }
});

Deno.test("inspection cursor rejects secrets reused by Edge keyrings and workers", async () => {
  const names = [
    "INSPECTION_CURSOR_HMAC_SECRET",
    "RESERVATION_PII_KEYRING_JSON",
    "ROOM_PIN_KEYRING_JSON",
    "WEB_PUSH_SUBSCRIPTION_KEYRING_JSON",
    "VAPID_KEYRING_JSON",
    "NOTIFICATION_DELIVERY_INVOKE_SECRET",
    "ROOM_PIN_SHEET_SYNC_INVOKE_SECRET",
    "GOOGLE_SHEETS_SERVICE_ACCOUNT_PRIVATE_KEY",
  ] as const;
  const previous = new Map(names.map((name) => [name, Deno.env.get(name)]));
  const cursorSecret = "inspection-reused-edge-secret-test-123456";
  const cases: Array<[string, string]> = [
    ["RESERVATION_PII_KEYRING_JSON", JSON.stringify({ prior: cursorSecret })],
    ["ROOM_PIN_KEYRING_JSON", JSON.stringify({ prior: cursorSecret })],
    [
      "WEB_PUSH_SUBSCRIPTION_KEYRING_JSON",
      JSON.stringify({ prior: cursorSecret }),
    ],
    [
      "VAPID_KEYRING_JSON",
      JSON.stringify({
        prior: { publicKey: "public", privateKey: cursorSecret },
      }),
    ],
    ["NOTIFICATION_DELIVERY_INVOKE_SECRET", cursorSecret],
    ["ROOM_PIN_SHEET_SYNC_INVOKE_SECRET", cursorSecret],
    ["GOOGLE_SHEETS_SERVICE_ACCOUNT_PRIVATE_KEY", cursorSecret],
  ];
  try {
    Deno.env.set("INSPECTION_CURSOR_HMAC_SECRET", cursorSecret);
    for (const name of names.slice(1)) Deno.env.delete(name);
    for (const [name, reusedValue] of cases) {
      Deno.env.set(name, reusedValue);
      const denied = await failure(() =>
        listPendingInspections(
          request("/v1/inspections?limit=1"),
          clientsFor({
            submissions: [],
            hasMore: true,
            lastSubmittedAt: "2026-09-09T03:00:00Z",
            lastId: submissionId,
          }).clients,
          admin,
        )
      );
      assert(
        denied.code === "INSPECTION_CURSOR_NOT_CONFIGURED",
        `${name} reuse rejected`,
      );
      Deno.env.delete(name);
    }
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});

Deno.test("#660 rejection accepts optional Unicode text and hashes its normalized contents", async () => {
  const text = "창틀의  먼지를\r\n다시 닦아 주세요 🧽";
  const { clients, calls } = clientsFor({ reasonText: text, secret: true });
  const reasonCode = "QUALITY_REWORK";
  const decide = (
    body: Record<string, unknown>,
    decision: "reject" | "approve" = "reject",
    actor = admin,
  ) =>
    decideSubmission(
      request(`/v1/inspections/${submissionId}/${decision}`, body),
      clients,
      actor,
      submissionId,
      decision,
    );
  for (const input of [` \t${text}\n`, text]) {
    const result = await decide({ reasonCode, reasonText: input });
    assert(result.reasonText === text && !("secret" in result), "response");
  }
  assert(
    calls[0].name === "reject_cleaning_submission" &&
      calls[0].args.p_reason_text === text &&
      calls[0].args.p_request_hash === calls[1].args.p_request_hash,
    "same normalized retry",
  );
  await decide({ reasonCode, reasonText: "🧽".repeat(500) });
  assert(
    calls[0].args.p_request_hash !== calls[2].args.p_request_hash,
    "different text binds a different request",
  );
  await decide({ reasonCode });
  assert(!("p_reason_text" in calls[3].args), "legacy RPC signature");
  for (
    const reasonText of [
      null,
      42,
      "  \t\n ",
      "",
      "🧽".repeat(501),
      "a\u0000",
      "\ud800",
    ]
  ) {
    const error = await failure(() => decide({ reasonCode, reasonText }));
    assert(error.status === 400, "invalid reason");
  }
  const approval = await failure(() =>
    decide({ reasonCode: "QUALITY_OK", reasonText: text }, "approve")
  );
  const denied = await failure(() =>
    decide({ reasonCode, reasonText: text }, "reject", maid)
  );
  assert(
    approval.status === 400 && denied.status === 403 && calls.length === 4,
    "unexpected fields and unauthorized writes never reach storage",
  );
});

Deno.test("#633 legacy rejection errors do not require the admin to publish instructions", () => {
  const missing = submissionDatabaseError({
    message: "RECLEAN_TEMPLATE_NOT_CONFIGURED",
  });
  assert(
    missing.status === 409 &&
      missing.message.includes("반려가 저장되지 않았습니다") &&
      !/기준|게시/.test(missing.message),
    "not recorded",
  );
  assert(
    submissionDatabaseError({ message: "STALE_VERSION" }).message !==
      missing.message,
    "different cause",
  );
});
