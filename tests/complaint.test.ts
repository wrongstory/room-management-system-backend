import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import type { Actor } from "../src/domain/actor.js";
import { AppError } from "../src/lib/app-error.js";
import { requestHash } from "../src/lib/command.js";
import { openApiDocument } from "../supabase/functions/_shared/openapi.js";
import { COMPLAINT_ADMINISTRATIVE_CLOSE_REASONS } from "../src/modules/complaints/complaint-administrative-close.js";
import { complaintSourcePage, parseComplaintSourceQuery } from "../src/modules/complaints/complaint-inspection-sources.js";
import {
  ComplaintCursorCodec,
  complaintCursorScope,
} from "../src/modules/complaints/complaint-cursor.js";
import { createComplaintRoutes } from "../src/modules/complaints/complaint.routes.js";
import {
  SupabaseComplaintService,
  type ComplaintService,
  complaintDatabaseError,
  complaintReworkDecisionProjection,
} from "../src/modules/complaints/complaint.service.js";

const id = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const secret = "complaint-cursor-test-secret-at-least-32-bytes";
const admin: Actor = {
  authUserId: id(101),
  profileId: id(1),
  displayName: "admin",
  role: "admin",
  mustChangePassword: false,
  accessToken: "token",
};
const maid: Actor = { ...admin, profileId: id(2), role: "maid" };
const session = id(100);
const sessionAdmin = {
  ...admin,
  accessToken: `test.${
    Buffer.from(JSON.stringify({ session_id: session })).toString("base64url")
  }.test`,
};
const workDate = "2024-02-29";
function source(n: number, sourceKind: string, inspectionOutcome: string) {
  return {
    inspectionDecisionId: id(n),
    submissionId: id(50 + n),
    roomId: id(11),
    roomNumber: "142",
    maidProfileId: id(2),
    workDate,
    sourceKind,
    inspectionOutcome,
    decidedAt: "2024-03-04T04:00:00+00:00",
  };
}
const projection = {
  id: id(10),
  roomId: id(11),
  cleaningTargetId: id(12),
  cleaningAttemptId: id(13),
  submissionId: id(14),
  inspectionDecisionId: id(15),
  originalEarningId: id(16),
  maidProfileId: id(2),
  category: "cleanliness_general",
  status: "received",
  version: 1,
  currentDecisionId: null,
  firstDecidedAt: null,
  responseDeadline: null,
  receivedAt: "2026-09-01T00:00:00Z",
  updatedAt: "2026-09-01T00:00:00Z",
  currentDecision: null,
  maidResponse: null,
  reworkDecision: null,
};

describe("complaint service and cursor", () => {
  it("binds an administrative close to the live session, exact CAS, reason and receipt", async () => {
    const administrativeClosure = {
      reasonCode: "MAID_DEPARTED",
      occurredAt: projection.updatedAt,
      actorProfileId: admin.profileId,
    };
    const closed = { ...projection, status: "closed", version: 4, administrativeClosure };
    const rpc = vi.fn().mockResolvedValue({
      data: { ...closed, administrativeClosure: { ...administrativeClosure, privateNote: "excluded" } },
      error: null,
    });
    const service = new SupabaseComplaintService({ admin: { rpc } } as never, secret);
    const input = {
      complaintId: projection.id,
      expectedVersion: 3,
      reasonCode: "MAID_DEPARTED" as const,
      idempotencyKey: "administrative-close-01",
    };
    await expect(service.administrativeClose(sessionAdmin, input)).resolves.toEqual(closed);
    await expect(service.administrativeClose(maid, input)).rejects.toMatchObject({ statusCode: 403 });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("administratively_close_complaint_case", {
      p_actor_profile_id: admin.profileId,
      p_session_id: session,
      p_complaint_id: input.complaintId,
      p_expected_version: input.expectedVersion,
      p_reason_code: input.reasonCode,
      p_idempotency_key: input.idempotencyKey,
      p_request_hash: requestHash({
        command: "complaint.administrative_close",
        actorProfileId: admin.profileId,
        complaintId: input.complaintId,
        expectedVersion: input.expectedVersion,
        reasonCode: input.reasonCode,
      }),
    });
    rpc.mockResolvedValueOnce({ data: null, error: { message: "COMPLAINT_ADMINISTRATIVE_CLOSE_NOT_ELIGIBLE" } });
    await expect(service.administrativeClose(sessionAdmin, input)).rejects.toMatchObject({
      statusCode: 409,
      code: "COMPLAINT_ADMINISTRATIVE_CLOSE_NOT_ELIGIBLE",
    });
  });

  it("allows a frontend to discover administrative closure through the documented detail and history", () => {
    const operation = openApiDocument.paths["/v1/complaints/{complaintId}/administrative-close"].post;
    const schemas = openApiDocument.components.schemas;
    expect(operation["x-required-roles"]).toEqual(["admin"]);
    expect(operation.parameters).toEqual(expect.arrayContaining([expect.objectContaining({
      in: "header", name: "Idempotency-Key", required: true,
    })]));
    expect(schemas.ComplaintAdministrativeCloseRequest.required).toEqual(["expectedVersion", "reasonCode"]);
    expect(schemas.ComplaintAdministrativeCloseReason.enum).toEqual(COMPLAINT_ADMINISTRATIVE_CLOSE_REASONS);
    expect(schemas.Complaint.properties).toHaveProperty("administrativeCloseEligibleReasonCode");
    expect(schemas.Complaint.properties).toHaveProperty("administrativeClosure");
    expect(schemas.ComplaintHistoryEvent.properties).toHaveProperty("administrativeCloseReasonCode");
    expect(schemas.ComplaintHistoryEvent.properties).toHaveProperty("actorProfileId");
  });

  it("creates a roomless manual penalty through the verified session and keeps the reason scoped", async () => {
    const row = {
      ...projection,
      category: "manual_penalty",
      reason: "첫 줄\n둘째 줄",
      roomId: null,
      cleaningTargetId: null,
      cleaningAttemptId: null,
      submissionId: null,
      inspectionDecisionId: null,
      originalEarningId: null,
    };
    const rpc = vi.fn().mockResolvedValue({ data: row, error: null });
    const service = new SupabaseComplaintService({ admin: { rpc } } as never, secret);
    const input = {
      maidProfileId: maid.profileId,
      penaltyScore: 3,
      reason: row.reason,
      expectedVersion: 0 as const,
      idempotencyKey: "manual-penalty-123",
    };
    await expect(service.createManualPenalty(sessionAdmin, input)).resolves.toEqual(row);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("create_manual_maid_penalty", {
      p_actor_profile_id: admin.profileId, p_session_id: session,
      p_maid_profile_id: maid.profileId, p_penalty_score: 3, p_reason: row.reason,
      p_expected_version: 0, p_idempotency_key: input.idempotencyKey,
      p_request_hash: requestHash({
        command: "complaint.manual_penalty", actorProfileId: admin.profileId,
        maidProfileId: maid.profileId, penaltyScore: 3, reason: row.reason, expectedVersion: 0,
      }),
    });
    await expect(service.createManualPenalty(maid, input)).rejects.toMatchObject({ statusCode: 403 });

    rpc.mockResolvedValueOnce({ data: { id: row.id, category: "manual_penalty" }, error: null });
    await expect(service.correct(sessionAdmin, {
      complaintId: row.id,
      expectedVersion: 2,
      finding: "unverifiable",
      penaltyScore: 0,
      reworkRequired: false,
      idempotencyKey: "manual-penalty-correct",
    })).resolves.toEqual(row);
    expect(rpc).toHaveBeenLastCalledWith("get_complaint_case", {
      p_actor_profile_id: admin.profileId,
      p_complaint_id: row.id,
    });
  });

  it("binds list cursors to actor and exact range", () => {
    const codec = new ComplaintCursorCodec(secret);
    const scope = complaintCursorScope(admin, {
      kind: "list",
      from: "2026-09-01T00:00:00Z",
      to: "2026-09-10T00:00:00Z",
    });
    const cursor = codec.encode(scope, {
      receivedAt: "2026-09-09T00:00:00Z",
      complaintId: id(10),
    });
    expect(codec.decode(cursor, scope)).toEqual({
      receivedAt: "2026-09-09T00:00:00Z",
      complaintId: id(10),
    });
    expect(() => codec.decode(`${cursor.slice(0, -1)}a`, scope)).toThrowError(
      expect.objectContaining({ code: "INVALID_COMPLAINT_CURSOR" }),
    );
    expect(() =>
      codec.decode(
        cursor,
        complaintCursorScope(maid, {
          kind: "list",
          from: "2026-09-01T00:00:00Z",
          to: "2026-09-10T00:00:00Z",
        }),
      ),
    ).toThrowError(
      expect.objectContaining({ code: "INVALID_COMPLAINT_CURSOR" }),
    );
  });
  it("uses actor-bound CAS, idempotency and canonical request hash", async () => {
    const rpc = vi.fn(async () => ({ data: projection, error: null }));
    const service = new SupabaseComplaintService(
      { admin: { rpc } } as never,
      secret,
    );
    await service.create(admin, {
      originalEarningId: id(16),
      category: "cleanliness_general",
      expectedVersion: 0,
      idempotencyKey: "complaint-create-1",
    });
    expect(rpc).toHaveBeenCalledWith(
      "create_complaint_case",
      expect.objectContaining({
        p_actor_profile_id: id(1),
        p_original_earning_id: id(16),
        p_expected_version: 0,
        p_idempotency_key: "complaint-create-1",
        p_request_hash: requestHash({
          command: "complaint.create",
          actorProfileId: admin.profileId,
          originalEarningId: id(16),
          category: "cleanliness_general",
          expectedVersion: 0,
        }),
      }),
    );
  });
  it("creates against the selected inspection with no earning, while leaving the legacy hash distinct", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { ...projection, originalEarningId: null },
      error: null,
    });
    const service = new SupabaseComplaintService(
      { admin: { rpc } } as never,
      secret,
    );
    const payload = {
      inspectionDecisionId: id(15),
      category: "cleanliness_general",
      expectedVersion: 0,
    } as const;
    await expect(
      service.create(sessionAdmin, {
        ...payload,
        idempotencyKey: "inspected-source",
      }),
    ).resolves.toMatchObject({
      inspectionDecisionId: id(15),
      originalEarningId: null,
    });
    expect(rpc).toHaveBeenNthCalledWith(1, "create_inspected_complaint_case", {
      p_actor_profile_id: admin.profileId,
      p_session_id: session,
      p_inspection_decision_id: id(15),
      p_category: payload.category,
      p_expected_version: 0,
      p_idempotency_key: "inspected-source",
      p_request_hash: requestHash({
        command: "complaint.create",
        actorProfileId: admin.profileId,
        ...payload,
      }),
    });
    rpc.mockResolvedValue({
      data: { ...projection, originalEarningId: undefined },
      error: null,
    });
    await expect(service.detail(admin, projection.id)).rejects.toMatchObject({
      code: "COMPLAINT_COMMAND_FAILED",
    });
  });
  it("pages completed inspections independently for original and reclean work in the same room", async () => {
    const original = source(1, "original", "rejected"),
      reclean = source(2, "inspection_reclean", "approved");
    const rpc = vi.fn().mockResolvedValueOnce({
      data: [original, reclean],
      error: null,
    }).mockResolvedValueOnce({ data: [reclean], error: null });
    const service = new SupabaseComplaintService(
      { admin: { rpc } } as never,
      secret,
    );
    const query = {
      workDate,
      roomId: original.roomId,
      afterDecisionId: null,
      limit: 1,
    };
    await expect(service.sources(sessionAdmin, query)).resolves.toEqual({
      items: [original],
      nextAfterDecisionId: original.inspectionDecisionId,
    });
    await expect(
      service.sources(sessionAdmin, {
        ...query,
        afterDecisionId: original.inspectionDecisionId,
      }),
    ).resolves.toEqual({ items: [reclean], nextAfterDecisionId: null });
    expect(rpc).toHaveBeenLastCalledWith("list_complaint_inspection_sources", {
      p_work_date: workDate,
      p_room_id: original.roomId,
      p_limit: 1,
      p_after_decision_id: original.inspectionDecisionId,
      p_actor_profile_id: admin.profileId,
      p_session_id: session,
    });
    expect(complaintSourcePage([reclean, original], query)).toBeNull();
    expect(complaintSourcePage([{ ...reclean, workDate: "2024-03-04" }], query))
      .toBeNull();
    expect(complaintSourcePage([{ ...reclean, roomId: id(70) }], query))
      .toBeNull();
    const compensation = source(3, "complaint_reclean", "rejected");
    expect(
      complaintSourcePage([{ ...compensation, ignored: "not returned" }], query),
    ).toEqual({ items: [compensation], nextAfterDecisionId: null });
    expect(parseComplaintSourceQuery(new URLSearchParams({ workDate }))).toEqual({
      ...query,
      roomId: null,
      limit: 40,
    });
  });
  it("maps stable errors and redacts unknown database detail", () => {
    expect(
      complaintDatabaseError({ message: "STALE_VERSION: internal" }).code,
    ).toBe("STALE_VERSION");
    expect(complaintDatabaseError({ message: "secret raw SQL" })).toMatchObject(
      {
        code: "COMPLAINT_COMMAND_FAILED",
        message: "컴플레인 정보를 처리하지 못했습니다.",
      },
    );
  });
  it("keeps maid compensation projections mutually private", () => {
    expect(
      complaintReworkDecisionProjection({
        view: "originalMaid",
        sameMaid: false,
        sourceDecisionIsCurrent: true,
      }),
    ).toEqual({
      view: "originalMaid",
      sameMaid: false,
      sourceDecisionIsCurrent: true,
    });
    expect(
      complaintReworkDecisionProjection({
        view: "assigneeMaid",
        id: id(21),
        reworkCleaningTargetId: id(22),
        compensationAmount: 0,
        currency: "KRW",
        sourceDecisionIsCurrent: false,
      }),
    ).not.toHaveProperty("originalMaidProfileId");
  });
});

async function appFor(role: Actor["role"] = "admin") {
  const calls: string[] = [];
  const service: ComplaintService = {
    async createManualPenalty(_actor, input) {
      calls.push("manual-penalty");
      return { category: "manual_penalty", ...input };
    },
    async sources() {
      calls.push("sources");
      return { items: [], nextAfterDecisionId: null };
    },
    async list() {
      calls.push("list");
      return { complaints: [], nextCursor: null };
    },
    async detail() {
      calls.push("detail");
      return projection;
    },
    async history() {
      calls.push("history");
      return { events: [], nextCursor: null };
    },
    async create() {
      calls.push("create");
      return projection;
    },
    async review() {
      calls.push("review");
      return projection;
    },
    async decide() {
      calls.push("decide");
      return projection;
    },
    async respond() {
      calls.push("respond");
      return projection;
    },
    async correct() {
      calls.push("correct");
      return projection;
    },
    async close() {
      calls.push("close");
      return projection;
    },
    async administrativeClose(_actor, input) {
      calls.push("administrative-close");
      return {
        ...projection, status: "closed", version: input.expectedVersion + 1,
        administrativeClosure: { reasonCode: input.reasonCode, occurredAt: projection.updatedAt },
      };
    },
    async rework() {
      calls.push("rework");
      return {
        complaint: projection,
        reworkDecision: {
          view: "admin",
          id: id(21),
        },
        assignment: { id: id(22) },
      };
    },
  };
  const app = Fastify();
  app.decorateRequest("actor");
  app.decorate("authenticate", async (req) => {
    req.actor = { ...admin, role };
  });
  app.decorate("requirePasswordChanged", async () => {});
  app.decorate("requireAdmin", async (req) => {
    if (req.actor.role !== "admin")
      throw new AppError(403, "ADMIN_REQUIRED", "admin");
  });
  app.setErrorHandler((error, _req, reply) =>
    reply
      .code(error instanceof AppError ? error.statusCode : 400)
      .send({
        error: {
          code: error instanceof AppError ? error.code : "VALIDATION_ERROR",
        },
      }),
  );
  await app.register(createComplaintRoutes(service), { prefix: "/v1/complaints" });
  return { app, calls };
}

describe("complaint Fastify contract", () => {
  it("requires an explicit 0–10 feedback score, reason, admin and initial version", async () => {
    const { app, calls } = await appFor();
    const other = await appFor("maid");
    const body = { maidProfileId: maid.profileId, reason: "  정리 순서 안내  ", expectedVersion: 0 };
    const post = (payload: Record<string, unknown>, server = app) => server.inject({
      method: "POST",
      url: "/v1/complaints/manual-penalties",
      headers: { "idempotency-key": `manual-feedback-${String(payload.penaltyScore)}` },
      payload,
    });
    try {
      for (const penaltyScore of [0, 1, 10]) {
        const response = await post({ ...body, penaltyScore });
        expect(response.statusCode).toBe(201);
        expect(response.json().complaint).toMatchObject({ penaltyScore, reason: "정리 순서 안내" });
      }
      for (const penaltyScore of [undefined, null, -1, 11, 1.5, "0", false]) {
        expect((await post({ ...body, penaltyScore })).statusCode).toBe(400);
      }
      expect((await post({ ...body, penaltyScore: 0, reason: "  " })).statusCode).toBe(400);
      expect((await post({ ...body, penaltyScore: 0, expectedVersion: 1 })).statusCode).toBe(400);
      expect((await post({ ...body, penaltyScore: 0 }, other.app)).statusCode).toBe(403);
      expect(calls).toEqual(Array(3).fill("manual-penalty"));
      expect(other.calls).toEqual([]);
      const schema = openApiDocument.components.schemas.ManualMaidPenaltyRequest;
      expect(schema.required).toContain("penaltyScore");
      expect(schema.properties.penaltyScore).toEqual({ type: "integer", minimum: 0, maximum: 10 });
    } finally {
      await app.close();
      await other.app.close();
    }
  });

  it("requires an admin and exact body for the dedicated administrative close route", async () => {
    const { app, calls } = await appFor();
    const maidApp = await appFor("maid");
    const url = `/v1/complaints/${id(10)}/administrative-close`;
    const input = {
      method: "POST" as const, url, headers: { "idempotency-key": "close-inactive-01" },
      payload: { expectedVersion: 3, reasonCode: "MAID_INACTIVE" },
    };
    try {
      const closed = await app.inject(input);
      expect(closed.statusCode).toBe(200);
      expect(closed.headers["cache-control"]).toBe("no-store");
      expect(closed.json()).toMatchObject({ complaint: {
        status: "closed", version: 4, maidResponse: null,
        administrativeClosure: { reasonCode: "MAID_INACTIVE" },
      } });
      for (const payload of [
        { expectedVersion: 3 },
        { ...input.payload, reasonCode: "ACTIVE_MAID" },
        { ...input.payload, expectedVersion: 0 },
        { ...input.payload, maidResponse: "acknowledged" },
      ]) {
        expect((await app.inject({ ...input, payload })).statusCode).toBe(400);
      }
      expect((await app.inject({ ...input, headers: {} })).statusCode).toBe(400);
      expect((await maidApp.app.inject(input)).statusCode).toBe(403);
      expect(calls).toEqual(["administrative-close"]);
      expect(maidApp.calls).toEqual([]);
    } finally {
      await app.close();
      await maidApp.app.close();
    }
  });

  it("offers source selection to the admin without a time cutoff and requires exactly one source on create", async () => {
    const { app, calls } = await appFor();
    const path = "/v1/complaints/sources";
    const listed = await app.inject({
      method: "GET",
      url: `${path}?workDate=${workDate}&roomId=${id(11)}&limit=100`,
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.headers["cache-control"]).toBe("no-store");
    for (
      const query of [
        "workDate=2023-02-29",
        "workDate=0000-01-01",
        `workDate=${workDate}&roomId=`,
        `workDate=${workDate}&limit=101`,
        `workDate=${workDate}&limit=5&limit=5`,
        `workDate=${workDate}&date=${workDate}`,
      ]
    ) {
      expect(
        (await app.inject({ method: "GET", url: `${path}?${query}` })).statusCode,
      ).toBe(400);
    }
    const post = (fields: Record<string, unknown>) =>
      app.inject({
        method: "POST",
        url: "/v1/complaints",
        headers: { "idempotency-key": "inspected-create" },
        payload: {
          expectedVersion: 0,
          category: "cleanliness_general",
          ...fields,
        },
      });
    expect((await post({ inspectionDecisionId: id(1) })).statusCode).toBe(201);
    expect(
      (await post({ inspectionDecisionId: id(1), originalEarningId: id(2) }))
        .statusCode,
    ).toBe(400);
    expect((await post({})).statusCode).toBe(400);
    expect(calls).toEqual(["sources", "create"]);
    await app.close();
    const other = await appFor("maid");
    expect(
      (await other.app.inject({
        method: "GET",
        url: `${path}?workDate=${workDate}`,
      })).statusCode,
    ).toBe(403);
    expect(other.calls).toEqual([]);
    await other.app.close();
  });
  it("exposes exact bounded list and all lifecycle routes", async () => {
    const { app, calls } = await appFor();
    const getResponses = [
      await app.inject({
        method: "GET",
        url: "/v1/complaints?from=2026-09-01T00%3A00%3A00Z&to=2026-09-10T00%3A00%3A00Z&limit=100",
      }),
      await app.inject({ method: "GET", url: `/v1/complaints/${id(10)}` }),
      await app.inject({
        method: "GET",
        url: `/v1/complaints/${id(10)}/history?limit=50`,
      }),
    ];
    const createResponse = await app.inject({
      method: "POST",
      url: "/v1/complaints",
      headers: { "idempotency-key": "complaint-create" },
      payload: {
        originalEarningId: id(16),
        category: "cleanliness_general",
        expectedVersion: 0,
      },
    });
    const commandResponses = [];
    for (const [path, payload] of [
      ["review", { expectedVersion: 1 }],
      [
        "decision",
        {
          expectedVersion: 2,
          finding: "confirmed",
          penaltyScore: 0,
          reworkRequired: true,
        },
      ],
      [
        "corrections",
        {
          expectedVersion: 3,
          finding: "false",
          penaltyScore: 10,
          reworkRequired: false,
        },
      ],
      ["close", { expectedVersion: 4 }],
    ] as const)
      commandResponses.push(
        await app.inject({
          method: "POST",
          url: `/v1/complaints/${id(10)}/${path}`,
          headers: { "idempotency-key": `complaint-${path}` },
          payload,
        }),
      );
    commandResponses.push(
      await app.inject({
        method: "POST",
        url: `/v1/complaints/${id(10)}/response`,
        headers: { "idempotency-key": "complaint-response" },
        payload: { expectedVersion: 3, responseType: "acknowledged" },
      }),
    );
    commandResponses.push(
      await app.inject({
        method: "POST",
        url: `/v1/complaints/${id(10)}/rework`,
        headers: { "idempotency-key": "complaint-rework" },
        payload: {
          expectedVersion: 3,
          complaintDecisionId: id(20),
          assigneeMaidProfileId: id(2),
          compensationAmount: 0,
        },
      }),
    );
    expect(createResponse.statusCode).toBe(201);
    for (const response of [...getResponses, ...commandResponses.slice(0, -1)]) {
      expect(response.statusCode).toBe(200);
    }
    expect(commandResponses.at(-1)?.statusCode).toBe(201);
    for (const response of [...getResponses, createResponse, ...commandResponses]) {
      expect(response.headers["cache-control"]).toBe("no-store");
    }
    expect(calls).toEqual([
      "list",
      "detail",
      "history",
      "create",
      "review",
      "decide",
      "correct",
      "close",
      "respond",
      "rework",
    ]);
    await app.close();
  });
  it("rejects query aliases, free text, penalty overflow, and reopen", async () => {
    const { app, calls } = await appFor();
    for (const url of [
      "/v1/complaints?from=2026-09-01T00%3A00%3A00Z&to=2026-09-10T00%3A00%3A00Z&cursor=",
      `/v1/complaints/${id(10)}/history?cursor=`,
    ]) {
      const response = await app.inject({ method: "GET", url });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe("INVALID_COMPLAINT_CURSOR");
      expect(response.headers["cache-control"]).toBe("no-store");
    }
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/v1/complaints?from=2026-09-01T00%3A00%3A00Z&to=2026-09-10T00%3A00%3A00Z&limit=50&limit=49",
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/v1/complaints/${id(10)}/review`,
          headers: { "idempotency-key": "complaint-zero-version" },
          payload: { expectedVersion: 0 },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/v1/complaints",
          headers: { "idempotency-key": "complaint-invalid" },
          payload: {
            originalEarningId: id(16),
            category: "customer said room dirty",
            expectedVersion: 0,
          },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/v1/complaints/${id(10)}/decision`,
          headers: { "idempotency-key": "complaint-penalty" },
          payload: {
            expectedVersion: 2,
            finding: "confirmed",
            penaltyScore: 11,
            reworkRequired: true,
          },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/v1/complaints/${id(10)}/reopen`,
          headers: { "idempotency-key": "complaint-reopen" },
          payload: { expectedVersion: 5 },
        })
      ).statusCode,
    ).toBe(404);
    expect(calls).toEqual([]);
    await app.close();
  });
  it("keeps admin commands unavailable to maid and supports exact self response shape", async () => {
    const { app, calls } = await appFor("maid");
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/v1/complaints/${id(10)}/review`,
          headers: { "idempotency-key": "complaint-review" },
          payload: { expectedVersion: 1 },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/v1/complaints/${id(10)}/response`,
          headers: { "idempotency-key": "complaint-appeal" },
          payload: {
            expectedVersion: 3,
            responseType: "appealed",
            appealReasonCode: "timeline_mismatch",
          },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/v1/complaints/${id(10)}/response`,
          headers: { "idempotency-key": "complaint-free" },
          payload: {
            expectedVersion: 3,
            responseType: "appealed",
            appealReasonCode: "free text",
          },
        })
      ).statusCode,
    ).toBe(400);
    expect(calls).toEqual(["respond"]);
    await app.close();
  });
});

it('omits scores on maid list, detail, response and decision history while preserving feedback and admin scores', async () => {
  const decision = {
    id: id(17), complaintId: projection.id, decisionVersion: 1, decisionKind: "initial",
    priorDecisionId: null, finding: "confirmed", penaltyScore: 3, reworkRequired: false,
    decidedAt: projection.receivedAt, totalPenaltyScore: 12, privateNote: "hidden",
  };
  const row = { ...projection, status: "decided", category: "manual_penalty", reason: "근무 안내",
    currentDecisionId: decision.id, currentDecision: decision, penaltyScore: 3, totalPenaltyScore: 12 };
  const event = { eventId: 1, eventType: "decided", toStatus: "decided", caseVersion: 2,
    occurredAt: decision.decidedAt, decision, penaltyScore: 3 };
  const rpc = vi.fn(async (name: string) => ({
    data: name === "list_complaint_history_page" ? { events: [event], hasMore: false, lastEventId: null }
      : name === "list_complaint_cases_page" ? { complaints: [row], hasMore: false, lastReceivedAt: null, lastId: null }
      : row, error: null,
  }));
  const backend = new SupabaseComplaintService({ admin: { rpc } } as never, secret);
  const period = { from: projection.receivedAt, to: "2026-09-02T00:00:00Z" };
  const input = { complaintId: row.id };
  const detail = await backend.detail(maid, row.id);
  expect(detail).toMatchObject({ reason: row.reason, currentDecision: { finding: "confirmed" } });
  const safe = [detail, await backend.list(maid, period), await backend.history(maid, input),
    await backend.respond(maid, { ...input, expectedVersion: 2, idempotencyKey: "feedback-ack-001", responseType: "acknowledged" })];
  expect(JSON.stringify(safe)).not.toMatch(/penaltyScore|privateNote/i);
  expect((await backend.detail(admin, row.id)).currentDecision).toMatchObject({ penaltyScore: 3 });
  expect((await backend.list(admin, period)).complaints).toMatchObject([{ currentDecision: { penaltyScore: 3 } }]);
  expect((await backend.history(admin, input)).events).toMatchObject([{ decision: { penaltyScore: 3 } }]);
  expect(openApiDocument.components.schemas.ComplaintDecision.required).not.toContain("penaltyScore");
});
