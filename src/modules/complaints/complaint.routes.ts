import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { z } from "zod";
import { AppError } from "../../lib/app-error.js";
import { normalizeReasonText } from "../../lib/normalized-reason.js";
import { COMPLAINT_ADMINISTRATIVE_CLOSE_REASONS } from "./complaint-administrative-close.js";
import { parseComplaintSourceQuery } from "./complaint-inspection-sources.js";
import {
  assertComplaintResponseSize,
  COMPLAINT_CURSOR_MAX_LENGTH,
  COMPLAINT_PAGE_MAX,
} from "./complaint-cursor.js";
import {
  COMPLAINT_APPEAL_REASONS,
  COMPLAINT_CATEGORIES,
  COMPLAINT_FINDINGS,
  type ComplaintService,
} from "./complaint.service.js";

const uuid = z.uuid();
const expected = z.int().min(1);
const params = z.object({ complaintId: uuid }).strict();
const timestamp = z.iso.datetime({ offset: true });
const limit = z.union([
  z.number().int().min(1).max(COMPLAINT_PAGE_MAX),
  z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .refine((v) => v <= COMPLAINT_PAGE_MAX),
]);
const list = z
  .object({
    from: timestamp,
    to: timestamp,
    limit: limit.optional(),
    cursor: z.string().min(1).max(COMPLAINT_CURSOR_MAX_LENGTH).optional(),
  })
  .strict()
  .refine(
    (v) =>
      Date.parse(v.to) > Date.parse(v.from) &&
      Date.parse(v.to) - Date.parse(v.from) <= 31 * 86400000,
    { message: "조회 기간은 31일 이내여야 합니다." },
  );
const history = z
  .object({
    limit: limit.optional(),
    cursor: z.string().min(1).max(COMPLAINT_CURSOR_MAX_LENGTH).optional(),
  })
  .strict();
const createFields = { category: z.enum(COMPLAINT_CATEGORIES), expectedVersion: z.literal(0) };
const create = z.union([
  z.strictObject({ ...createFields, originalEarningId: uuid }),
  z.strictObject({ ...createFields, inspectionDecisionId: uuid }),
]);
const manualPenalty = z.strictObject({
  maidProfileId: uuid,
  penaltyScore: z.int().min(1).max(10),
  reason: z.preprocess(normalizeReasonText, z.string()),
  expectedVersion: z.literal(0),
});
const command = z.object({ expectedVersion: expected }).strict();
const administrativeClose = z.strictObject({
  expectedVersion: expected,
  reasonCode: z.enum(COMPLAINT_ADMINISTRATIVE_CLOSE_REASONS),
});
const decision = z
  .object({
    expectedVersion: expected,
    finding: z.enum(COMPLAINT_FINDINGS),
    penaltyScore: z.int().min(0).max(10),
    reworkRequired: z.boolean(),
  })
  .strict();
const response = z.discriminatedUnion("responseType", [
  z
    .object({
      expectedVersion: expected,
      responseType: z.literal("acknowledged"),
    })
    .strict(),
  z
    .object({
      expectedVersion: expected,
      responseType: z.literal("appealed"),
      appealReasonCode: z.enum(COMPLAINT_APPEAL_REASONS),
    })
    .strict(),
]);
const rework = z
  .object({
    expectedVersion: expected,
    complaintDecisionId: uuid,
    assigneeMaidProfileId: uuid,
    compensationAmount: z.int().min(0),
  })
  .strict();
function key(request: FastifyRequest) {
  return z
    .string()
    .min(8)
    .max(128)
    .regex(/^[A-Za-z0-9._:-]+$/)
    .parse(request.headers["idempotency-key"]);
}
function exactQuery(request: FastifyRequest, allowed: readonly string[]) {
  const q = new URL(request.raw.url ?? "/", "http://internal").searchParams;
  for (const k of q.keys()) {
    if (!allowed.includes(k) || q.getAll(k).length !== 1)
      throw new z.ZodError([
        {
          code: "custom",
          path: [k],
          message: "허용되지 않거나 중복된 query 항목입니다.",
        },
      ]);
    if (k === "cursor" && q.get(k) === "")
      throw new AppError(
        400,
        "INVALID_COMPLAINT_CURSOR",
        "컴플레인 cursor가 올바르지 않습니다.",
      );
  }
}
function send(body: unknown) {
  assertComplaintResponseSize(body);
  return body;
}
export function createComplaintRoutes(
  service: ComplaintService,
): FastifyPluginAsync {
  return async (app) => {
    app.addHook("onRequest", async (_request, reply) => {
      reply.header("cache-control", "no-store");
    });
    const auth = [app.authenticate, app.requirePasswordChanged];
    const admin = [...auth, app.requireAdmin];
    app.get("/sources", { preHandler: admin }, async (req) => {
      const query = parseComplaintSourceQuery(new URL(req.raw.url ?? "/", "http://internal").searchParams);
      if (!query) throw new AppError(400, "VALIDATION_ERROR", "청소 일자와 조회 조건을 확인해 주세요.");
      return send(await service.sources(req.actor, query));
    });
    app.get(
      "/",
      { preHandler: auth, prefixTrailingSlash: "no-slash" },
      async (req) => {
        exactQuery(req, ["from", "to", "limit", "cursor"]);
        return send(await service.list(req.actor, list.parse(req.query)));
      },
    );
    app.post("/", { preHandler: admin }, async (req, reply) => {
      exactQuery(req, []);
      const body = create.parse(req.body);
      return reply
        .code(201)
        .send(
          send({
            complaint: await service.create(req.actor, {
              ...body,
              idempotencyKey: key(req),
            }),
          }),
        );
    });
    app.post("/manual-penalties", { preHandler: admin }, async (req, reply) => {
      exactQuery(req, []);
      const body = manualPenalty.parse(req.body);
      const complaint = await service.createManualPenalty(req.actor, {
        ...body,
        idempotencyKey: key(req),
      });
      return reply.code(201).send(send({ complaint }));
    });
    app.get(
      "/:complaintId",
      { preHandler: auth },
      async (req) => {
        exactQuery(req, []);
        const { complaintId } = params.parse(req.params);
        return send({
          complaint: await service.detail(req.actor, complaintId),
        });
      },
    );
    app.get(
      "/:complaintId/history",
      { preHandler: auth },
      async (req) => {
        exactQuery(req, ["limit", "cursor"]);
        const { complaintId } = params.parse(req.params);
        return send(
          await service.history(req.actor, {
            complaintId,
            ...history.parse(req.query),
          }),
        );
      },
    );
    const adminCommand = (
      path: string,
      method: "review" | "close",
      status = 200,
    ) =>
      app.post(path, { preHandler: admin }, async (req, reply) => {
        exactQuery(req, []);
        const { complaintId } = params.parse(req.params);
        const body = command.parse(req.body);
        return reply
          .code(status)
          .send(
            send({
              complaint: await service[method](req.actor, {
                complaintId,
                ...body,
                idempotencyKey: key(req),
              }),
            }),
          );
      });
    adminCommand("/:complaintId/review", "review");
    adminCommand("/:complaintId/close", "close");
    app.post("/:complaintId/administrative-close", { preHandler: admin }, async (req) => {
      exactQuery(req, []);
      const { complaintId } = params.parse(req.params);
      return send({
        complaint: await service.administrativeClose(req.actor, {
          complaintId,
          ...administrativeClose.parse(req.body),
          idempotencyKey: key(req),
        }),
      });
    });
    app.post(
      "/:complaintId/rework",
      { preHandler: admin },
      async (req, reply) => {
        exactQuery(req, []);
        const { complaintId } = params.parse(req.params);
        return reply.code(201).send(
          send(
            await service.rework(req.actor, {
              complaintId,
              ...rework.parse(req.body),
              idempotencyKey: key(req),
            }),
          ),
        );
      },
    );
    app.post(
      "/:complaintId/decision",
      { preHandler: admin },
      async (req) => {
        exactQuery(req, []);
        const { complaintId } = params.parse(req.params);
        return send({
          complaint: await service.decide(req.actor, {
            complaintId,
            ...decision.parse(req.body),
            idempotencyKey: key(req),
          }),
        });
      },
    );
    app.post(
      "/:complaintId/response",
      { preHandler: auth },
      async (req) => {
        exactQuery(req, []);
        const { complaintId } = params.parse(req.params);
        return send({
          complaint: await service.respond(req.actor, {
            complaintId,
            ...response.parse(req.body),
            idempotencyKey: key(req),
          }),
        });
      },
    );
    app.post(
      "/:complaintId/corrections",
      { preHandler: admin },
      async (req) => {
        exactQuery(req, []);
        const { complaintId } = params.parse(req.params);
        return send({
          complaint: await service.correct(req.actor, {
            complaintId,
            ...decision.parse(req.body),
            idempotencyKey: key(req),
          }),
        });
      },
    );
  };
}
