import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { PayrollService } from './payroll.service.js';
import { readRemittanceBatch } from './payroll-remittance-batch.js';
import { payrollAdjustmentBookQuery } from './payroll-adjustment-book.js';
import { payrollWorkQuery, PayrollWorkDetailsError, payrollWorkErrorStatus } from './payroll-work-details.js';
import { AppError } from '../../lib/app-error.js';
import { remittanceQuery, normalizeRemittanceCommand, PayrollRemittanceError, remittanceErrorStatus,
  type RemittanceInput, type RemittanceHistoryInput, type RemittanceCommand, type RemittanceSetInput } from './payroll-remittance-marker.js';
import {
  assertPayrollResponseSize,
  PAYROLL_CURSOR_MAX_LENGTH,
  PAYROLL_CYCLE_PAGE_MAX,
  PAYROLL_ENTRY_PAGE_MAX
} from './payroll-cursor.js';

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const [yearText, monthText, dayText] = value.split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
}, '유효한 날짜를 입력해야 합니다.');

function pageLimitSchema(maximum: number) {
  return z.union([
    z.number().int().min(1).max(maximum),
    z.string().regex(/^[1-9]\d*$/).transform(Number)
      .refine((value) => Number.isSafeInteger(value) && value <= maximum)
  ]);
}

const listSchema = z.object({
  weekStart: dateSchema,
  maidProfileId: z.uuid().optional(),
  limit: pageLimitSchema(PAYROLL_CYCLE_PAGE_MAX).optional(),
  cursor: z.string().min(1).max(PAYROLL_CURSOR_MAX_LENGTH).optional()
}).strict();

const entriesSchema = z.object({
  weekStart: dateSchema,
  maidProfileId: z.uuid(),
  kind: z.enum(['items', 'lateEarnings', 'adjustments']),
  limit: pageLimitSchema(PAYROLL_ENTRY_PAGE_MAX).optional(),
  cursor: z.string().min(1).max(PAYROLL_CURSOR_MAX_LENGTH).optional()
}).strict();
const cycleParamsSchema = z.object({ cycleId: z.uuid() }).strict();

const startSchema = z.object({
  maidProfileId: z.uuid(),
  weekStart: dateSchema,
  expectedVersion: z.int().min(0)
}).strict();
const sourceFields = {
  sourceEarningId: z.uuid().optional(),
  sourceAdjustmentId: z.uuid().optional(),
  expectedVersion: z.int().min(0)
};
const sourceSchema = z.object(sourceFields).strict().refine((value) => Number(value.sourceEarningId !== undefined) + Number(value.sourceAdjustmentId !== undefined) === 1,
  'sourceEarningId 또는 sourceAdjustmentId 중 하나만 필요합니다.');
const correctionSchema = z.object({ ...sourceFields, amount: z.int().refine((value) => value !== 0) })
  .strict().refine((value) => Number(value.sourceEarningId !== undefined) + Number(value.sourceAdjustmentId !== undefined) === 1,
    'sourceEarningId 또는 sourceAdjustmentId 중 하나만 필요합니다.');
const lateCarryParamsSchema = z.object({ earningId: z.uuid() }).strict();
const lateCarryBodySchema = z.object({ expectedVersion: z.int().min(0) }).strict();
const paymentAttemptParamsSchema = z.object({ attemptId: z.uuid() }).strict();
const paymentCheckSchema = z.object({
  expectedVersion: z.int().min(1), reasonCode: z.literal('TRANSFER_RESULT_UNCERTAIN')
}).strict();
const paymentPaidSchema = z.object({
  expectedVersion: z.int().min(1), paymentMethod: z.literal('bank_transfer'),
  providerReferenceId: z.string().min(8).max(64)
}).strict();
const paymentReopenSchema = z.object({
  expectedVersion: z.int().min(1), reasonCode: z.literal('NO_TRANSFER_CONFIRMED')
}).strict();
const noQuerySchema = z.object({}).strict();

function idempotencyKey(request: FastifyRequest): string {
  return z.string().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/)
    .parse(request.headers['idempotency-key']);
}

function requireExactQuery(request: FastifyRequest, allowed: readonly string[]): void {
  const search = new URL(request.raw.url ?? '/', 'http://backend.internal').searchParams;
  for (const key of search.keys()) {
    if (!allowed.includes(key) || search.getAll(key).length !== 1) {
      throw new z.ZodError([{
        code: 'custom',
        path: [key],
        message: '허용되지 않거나 중복된 query 항목입니다.'
      }]);
    }
  }
}

export function createPayrollRoutes(service: PayrollService): FastifyPluginAsync {
  return async (app) => {
    app.addHook('onRequest', async (_request, reply) => {
      reply.header('Cache-Control', 'no-store');
    });
    const authenticated = [app.authenticate, app.requirePasswordChanged];
    const admin = [...authenticated, app.requireAdmin];

    async function remittanceReply(run: () => Promise<unknown>): Promise<unknown> {
      try { const response = await run(); assertPayrollResponseSize(response); return response; }
      catch (error) {
        if (error instanceof PayrollRemittanceError) throw new AppError(remittanceErrorStatus(error.code), error.code, '송금 표시 요청을 확인해 주세요.');
        throw error;
      }
    }
    app.get('/remittance-markers', { preHandler: authenticated, exposeHeadRoute: false }, async (request) =>
      remittanceReply(() => readRemittanceBatch(request.actor,
        new URL(request.url, 'http://backend.internal').searchParams,
        (input) => service.getRemittanceMarker(request.actor, input))));
    app.get('/remittance-marker', { preHandler: authenticated, exposeHeadRoute: false }, async (request) =>
      remittanceReply(() => service.getRemittanceMarker(request.actor, remittanceQuery(new URL(request.url, 'http://backend.internal').searchParams) as RemittanceInput)));
    app.put('/remittance-marker', { preHandler: admin }, async (request) =>
      remittanceReply(() => {
        requireExactQuery(request, []);
        const input = normalizeRemittanceCommand(request.body, request.headers['idempotency-key'], true) as RemittanceSetInput;
        return service.setRemittanceMarker(request.actor, input);
      }));
    app.post('/remittance-marker/reconfirm', { preHandler: admin }, async (request) =>
      remittanceReply(() => {
        requireExactQuery(request, []);
        const input = normalizeRemittanceCommand(request.body, request.headers['idempotency-key'], false) as RemittanceCommand;
        return service.reconfirmRemittanceMarker(request.actor, input);
      }));
    app.get('/remittance-marker/history', { preHandler: authenticated, exposeHeadRoute: false }, async (request) =>
      remittanceReply(() => service.listRemittanceMarkerHistory(request.actor, remittanceQuery(new URL(request.url, 'http://backend.internal').searchParams, true) as RemittanceHistoryInput)));

    app.get('/work-details', { preHandler: authenticated, exposeHeadRoute: false }, async (request) => {
      try {
        const input = payrollWorkQuery(new URL(request.url, 'http://backend.internal').searchParams);
        const response = await service.listWorkDetails(request.actor, input);
        assertPayrollResponseSize(response);
        return response;
      } catch (error) {
        if (error instanceof PayrollWorkDetailsError) throw new AppError(payrollWorkErrorStatus(error.code), error.code, '주급 조회 값을 확인해 주세요.');
        throw error;
      }
    });

    app.get('/adjustment-book', { preHandler: admin, exposeHeadRoute: false }, async (request) => {
      const query = payrollAdjustmentBookQuery(new URL(request.url, 'http://backend.internal').searchParams);
      const response = { adjustmentBook: await service.getAdjustmentBook(request.actor, query) };
      assertPayrollResponseSize(response);
      return response;
    });

    app.get('/', {
      preHandler: authenticated,
      prefixTrailingSlash: 'no-slash'
    }, async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      requireExactQuery(request, ['weekStart', 'maidProfileId', 'limit', 'cursor']);
      const query = listSchema.parse(request.query);
      const response = await service.list(request.actor, query);
      assertPayrollResponseSize(response);
      return response;
    });

    app.get('/entries', { preHandler: authenticated }, async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      requireExactQuery(request, ['weekStart', 'maidProfileId', 'kind', 'limit', 'cursor']);
      const query = entriesSchema.parse(request.query);
      const response = await service.listEntries(request.actor, query);
      assertPayrollResponseSize(response);
      return response;
    });

    app.get('/:cycleId(^[0-9A-Fa-f-]{36}$)', { preHandler: authenticated }, async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      requireExactQuery(request, []);
      const params = cycleParamsSchema.parse(request.params);
      const response = { payroll: await service.get(request.actor, params.cycleId) };
      assertPayrollResponseSize(response);
      return response;
    });

    app.post('/manual-additions', { preHandler: admin }, async (request, reply) => {
      requireExactQuery(request, []);
      const input = z.object({
        maidProfileId: z.uuid().transform(value => value.toLowerCase()), weekStart: dateSchema,
        amount: z.int().positive().max(2147483647),
        reason: z.string().trim().min(1).max(200).refine(value => !/\p{Cc}/u.test(value))
      }).strict().parse(request.body);
      const addition = await service.createManualAddition(request.actor, input, idempotencyKey(request));
      return reply.code(201).send({ addition });
    });

    app.post('/start', { preHandler: admin }, async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      requireExactQuery(request, []);
      noQuerySchema.parse(request.query);
      const input = startSchema.parse(request.body);
      const response = {
        payroll: await service.start(request.actor, {
          ...input,
          idempotencyKey: idempotencyKey(request)
        })
      };
      assertPayrollResponseSize(response);
      return response;
    });

    app.post('/adjustments/corrections', { preHandler: admin }, async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      reply.code(201);
      requireExactQuery(request, []);
      const input = correctionSchema.parse(request.body);
      const response = { adjustment: await service.correct(request.actor, {
        ...input, idempotencyKey: idempotencyKey(request)
      }) };
      assertPayrollResponseSize(response);
      return response;
    });

    app.post('/adjustments/reversals', { preHandler: admin }, async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      reply.code(201);
      requireExactQuery(request, []);
      const input = sourceSchema.parse(request.body);
      const response = { adjustment: await service.reverse(request.actor, {
        ...input, idempotencyKey: idempotencyKey(request)
      }) };
      assertPayrollResponseSize(response);
      return response;
    });

    app.post('/carry-forward', { preHandler: admin }, async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      requireExactQuery(request, []);
      const input = startSchema.parse(request.body);
      const response = { payroll: await service.carryForward(request.actor, {
        ...input, idempotencyKey: idempotencyKey(request)
      }) };
      assertPayrollResponseSize(response);
      return response;
    });

    app.post('/late-earnings/:earningId/carry', { preHandler: admin }, async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      reply.code(201);
      requireExactQuery(request, []);
      const params = lateCarryParamsSchema.parse(request.params);
      const body = lateCarryBodySchema.parse(request.body);
      const response = { adjustment: await service.carryLateEarning(request.actor, {
        ...params, ...body, idempotencyKey: idempotencyKey(request)
      }) };
      assertPayrollResponseSize(response);
      return response;
    });

    app.post('/payment-attempts/:attemptId/check', { preHandler: admin }, async (request) => {
      requireExactQuery(request, []);
      const params = paymentAttemptParamsSchema.parse(request.params);
      const body = paymentCheckSchema.parse(request.body);
      const response = { paymentResult: await service.recordPaymentCheck(request.actor, {
        paymentAttemptId: params.attemptId, ...body, idempotencyKey: idempotencyKey(request)
      }) };
      assertPayrollResponseSize(response);
      return response;
    });

    app.post('/payment-attempts/:attemptId/paid', { preHandler: admin }, async (request) => {
      requireExactQuery(request, []);
      const params = paymentAttemptParamsSchema.parse(request.params);
      const body = paymentPaidSchema.parse(request.body);
      const response = { paymentResult: await service.recordPaymentPaid(request.actor, {
        paymentAttemptId: params.attemptId, ...body, idempotencyKey: idempotencyKey(request)
      }) };
      assertPayrollResponseSize(response);
      return response;
    });

    app.post('/payment-attempts/:attemptId/reopen', { preHandler: admin }, async (request) => {
      requireExactQuery(request, []);
      const params = paymentAttemptParamsSchema.parse(request.params);
      const body = paymentReopenSchema.parse(request.body);
      const response = { paymentResult: await service.reopenPayment(request.actor, {
        paymentAttemptId: params.attemptId, ...body, idempotencyKey: idempotencyKey(request)
      }) };
      assertPayrollResponseSize(response);
      return response;
    });
  };
}
