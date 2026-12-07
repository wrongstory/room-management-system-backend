import {
  complaintPath,
  complaintReworkDecisionProjection,
  createComplaint,
  createManualMaidPenalty,
  dbError,
  listComplaintInspectionSources,
} from "./complaint-api.ts";
import {
  complaintCursorScope,
  decodeComplaintCursor,
  encodeComplaintCursor,
} from "./complaint-cursor.ts";
import { type EdgeActor, type EdgeClients, EdgeError } from "./runtime.ts";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

Deno.test("complaint path parser accepts only the bounded public contract", () => {
  const id = "10000000-0000-4000-8000-000000000001";
  assert(complaintPath(`/v1/complaints/${id}`)?.kind === "detail", "detail");
  assert(
    complaintPath("/v1/complaints/sources") === null,
    "source chooser is a separate collection route",
  );
  assert(
    complaintPath(`/v1/complaints/${id}/corrections`)?.kind === "corrections",
    "correction",
  );
  assert(
    complaintPath(`/v1/complaints/${id}/rework`)?.kind === "rework",
    "rework",
  );
  assert(
    complaintPath(`/v1/complaints/${id}/reopen`) === null,
    "no reopen route",
  );
});

Deno.test("admin can select a historical inspected reclean without an earning", async () => {
  const id = (n: number) =>
    "10000000-0000-4000-8000-" + String(n).padStart(12, "0");
  const actor: EdgeActor = {
    authUserId: id(9),
    profileId: id(1),
    role: "admin",
    displayName: "관리자",
    mustChangePassword: false,
  };
  const bearer = "Bearer test." + btoa(JSON.stringify({ session_id: id(8) })) +
    ".test";
  const source = {
    inspectionDecisionId: id(3),
    roomId: id(4),
    roomNumber: "142",
    submissionId: id(6),
    maidProfileId: id(2),
    inspectionOutcome: "approved",
    sourceKind: "inspection_reclean",
    workDate: "2024-02-29",
    decidedAt: "2024-03-01T05:00:00Z",
  };
  const complaint = {
    id: id(11),
    roomId: id(4),
    cleaningTargetId: id(5),
    cleaningAttemptId: id(7),
    submissionId: id(6),
    inspectionDecisionId: id(3),
    originalEarningId: null,
    maidProfileId: id(2),
    category: "cleanliness_general",
    status: "received",
    version: 1,
    currentDecisionId: null,
    firstDecidedAt: null,
    responseDeadline: null,
    receivedAt: source.decidedAt,
    updatedAt: source.decidedAt,
    currentDecision: null,
    maidResponse: null,
    reworkDecision: null,
  };
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const clients = {
    admin: {
      rpc: (name: string, args: Record<string, unknown>) => {
        calls.push({ name, args });
        return {
          data: name === "list_complaint_inspection_sources"
            ? [source]
            : complaint,
          error: null,
        };
      },
    },
  } as unknown as EdgeClients;
  const list = new Request(
    `http://local/v1/complaints/sources?workDate=2024-02-29&roomId=${id(4)}`,
    { headers: { Authorization: bearer } },
  );
  const body = {
    inspectionDecisionId: id(3),
    category: "cleanliness_general",
    expectedVersion: 0,
  };
  const post = (payload: unknown) =>
    new Request("http://local/v1/complaints", {
      method: "POST",
      headers: {
        Authorization: bearer,
        "idempotency-key": "complaint-inspected",
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
    });
  const page = await listComplaintInspectionSources(list, clients, actor);
  assert(
    page.items[0]?.sourceKind === "inspection_reclean" &&
      page.nextAfterDecisionId === null,
    "inspected reclean selectable",
  );
  const result = await createComplaint(post(body), clients, actor);
  assert(
    result.originalEarningId === null && result.inspectionDecisionId === id(3),
    "nullable earning, decision retained",
  );
  assert(
    calls.map((c) => c.name).join(",") ===
      "list_complaint_inspection_sources,create_inspected_complaint_case,get_complaint_case",
    "correct RPCs",
  );
  assert(
    calls[0].args.p_session_id === id(8) &&
      calls[1].args.p_session_id === id(8) &&
      calls[1].args.p_inspection_decision_id === id(3),
    "live session-bound",
  );
  for (
    const [action, status] of [
      [() =>
        listComplaintInspectionSources(list, clients, {
          ...actor,
          role: "maid",
        }), 403],
      [() =>
        createComplaint(
          post({ ...body, originalEarningId: id(19) }),
          clients,
          actor,
        ), 400],
    ] as const
  ) {
    let code: number | undefined;
    try {
      await action();
    } catch (err) {
      if (err instanceof EdgeError) code = err.status;
    }
    assert(code === status, "rejected role or ambiguous source");
  }
  assert(calls.length === 3, "rejected inputs do not reach the database");
});

Deno.test("complaint rework projection isolates maid identities and compensation", () => {
  const original = complaintReworkDecisionProjection({
    view: "originalMaid",
    sameMaid: false,
    sourceDecisionIsCurrent: true,
  });
  assert(original !== null, "original maid projection exists");
  assert(
    !("compensationAmount" in original),
    "original maid has no other-maid pay",
  );
  assert(
    !("assigneeMaidProfileId" in original),
    "original maid has no assignee id",
  );
  const assignee = complaintReworkDecisionProjection({
    view: "assigneeMaid",
    id: "10000000-0000-4000-8000-000000000010",
    reworkCleaningTargetId: "10000000-0000-4000-8000-000000000011",
    compensationAmount: 0,
    currency: "KRW",
    sourceDecisionIsCurrent: false,
  });
  assert(assignee !== null, "assignee projection exists");
  assert(
    !("originalMaidProfileId" in assignee),
    "assignee has no original maid id",
  );
});

Deno.test("complaint cursor is signed and bound to actor, range, and stream", async () => {
  Deno.env.set(
    "PAYROLL_CURSOR_HMAC_SECRET",
    "complaint-cursor-test-secret-at-least-32-bytes",
  );
  const actor = {
    profileId: "10000000-0000-4000-8000-000000000001",
    role: "admin",
  } as never;
  const scope = complaintCursorScope(actor, {
    kind: "list",
    from: "2026-09-01T00:00:00Z",
    to: "2026-09-10T00:00:00Z",
  });
  const cursor = await encodeComplaintCursor(scope, {
    receivedAt: "2026-09-09T00:00:00Z",
    complaintId: "10000000-0000-4000-8000-000000000002",
  });
  assert(
    "receivedAt" in await decodeComplaintCursor(cursor, scope),
    "round trip",
  );
  const changed = complaintCursorScope(actor, {
    kind: "list",
    from: "2026-09-02T00:00:00Z",
    to: "2026-09-10T00:00:00Z",
  });
  let denied = false;
  try {
    await decodeComplaintCursor(cursor, changed);
  } catch (error) {
    denied = error instanceof EdgeError &&
      error.code === "INVALID_COMPLAINT_CURSOR";
  }
  assert(denied, "scope tampering denied");
});

Deno.test("complaint database errors expose stable safe codes", () => {
  assert(
    dbError({ message: "STALE_VERSION: private detail" }).code ===
      "STALE_VERSION",
    "stable code",
  );
  assert(
    dbError({ message: "secret internal detail" }).code ===
      "COMPLAINT_COMMAND_FAILED",
    "redacted fallback",
  );
});

Deno.test("direct penalty uses a verified admin session and a trimmed multiline reason", async () => {
  const adminId = "10000000-0000-4000-8000-000000000001";
  const maidId = "10000000-0000-4000-8000-000000000002";
  const sessionId = "10000000-0000-4000-8000-000000000003";
  const actor: EdgeActor = {
    authUserId: adminId,
    profileId: adminId,
    role: "admin",
    displayName: "관리자",
    mustChangePassword: false,
  };
  const reason = "문장을 확인해 주세요.\n두 번째 안내";
  const timestamp = "2026-12-07T03:00:00Z";
  const row = {
    id: "10000000-0000-4000-8000-000000000004",
    maidProfileId: maidId,
    category: "manual_penalty",
    status: "decided",
    version: 2,
    reason,
    receivedAt: timestamp,
    updatedAt: timestamp,
    responseDeadline: timestamp,
    firstDecidedAt: timestamp,
    roomId: null,
    cleaningTargetId: null,
    cleaningAttemptId: null,
    submissionId: null,
    inspectionDecisionId: null,
    originalEarningId: null,
    currentDecisionId: null,
    currentDecision: null,
    maidResponse: null,
    reworkDecision: null,
  };
  const calls: Record<string, unknown>[] = [];
  const clients = {
    admin: {
      rpc: (name: string, args: Record<string, unknown>) => {
        assert(
          name === "create_manual_maid_penalty",
          "direct penalty writer only",
        );
        calls.push(args);
        return { data: row, error: null };
      },
    },
  } as unknown as EdgeClients;
  const request = (fields: Record<string, unknown> = {}) =>
    new Request(
      "http://local/v1/complaints/manual-penalties",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": "direct-penalty-01",
          Authorization: "Bearer test." +
            btoa(JSON.stringify({ session_id: sessionId })) + ".test",
        },
        body: JSON.stringify({
          maidProfileId: maidId,
          penaltyScore: 5,
          reason: " \t" + reason + "\n",
          expectedVersion: 0,
          ...fields,
        }),
      },
    );
  const result = await createManualMaidPenalty(request(), clients, actor);
  await createManualMaidPenalty(request({ reason }), clients, actor);
  assert(
    result.reason === reason && result.roomId === null,
    "reason and roomless receipt",
  );
  assert(
    calls[0]?.p_reason === reason && calls[0]?.p_session_id === sessionId,
    "normalized command and live session",
  );
  assert(
    calls[0]?.p_request_hash === calls[1]?.p_request_hash,
    "normalized request hash",
  );
  for (
    const input of [{ reason: "　 " }, { reason: "가".repeat(501) }, {
      penaltyScore: 0,
    }, { penaltyScore: 11 }]
  ) {
    try {
      await createManualMaidPenalty(request(input), clients, actor);
      throw new Error("invalid request was accepted");
    } catch (error) {
      assert(
        error instanceof EdgeError && error.status === 400,
        "invalid manual penalty is rejected",
      );
    }
  }
  assert(calls.length === 2, "invalid input never reaches the DB");
});
