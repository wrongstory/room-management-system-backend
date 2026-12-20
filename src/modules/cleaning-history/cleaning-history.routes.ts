import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';
import { type CleaningHistoryService, usesHistorySearch } from './cleaning-history.service.js';

const date = z.iso.date().refine((value) => !value.startsWith('0000-'));
const roomFilter = z.string().trim().min(1).max(40);
const limit = z.union([
  z.number().int().min(1).max(100),
  z.string().regex(/^[1-9]\d*$/).transform(Number).refine((value) => value <= 100)
]);
const query = z.object({
  date: date.optional(),
  fromDate: date.optional(),
  toDate: date.optional(),
  roomNumber: roomFilter.optional(),
  roomTypeCode: roomFilter.optional(),
  cleaningKind: z.enum(['checkout', 'stayover', 'additional', 'reclean']).optional(),
  maidProfileId: z.uuid().optional(),
  query: z.string().trim().min(1).max(80).optional(),
  limit: limit.optional(),
  cursor: z.string().optional()
}).strict().refine(({ date, fromDate, toDate }) => {
  if (date !== undefined) return fromDate === undefined && toDate === undefined;
  if (!fromDate || !toDate) return false;
  const daysBetween = (Date.parse(toDate) - Date.parse(fromDate)) / 86_400_000;
  return daysBetween >= 0 && daysBetween < 31;
});

function invalidQuery(): never {
  throw new AppError(400, 'INVALID_CLEANING_HISTORY_QUERY', '청소 이력 조회 조건이 올바르지 않습니다.');
}

function parseQuery(request: FastifyRequest) {
  const parameters = new URL(request.raw.url ?? '/', 'http://internal').searchParams;
  for (const key of parameters.keys()) {
    if (!Object.hasOwn(query.shape, key) || parameters.getAll(key).length !== 1) invalidQuery();
  }
  const parsed = query.safeParse(request.query);
  if (!parsed.success) invalidQuery();
  const { cursor } = parsed.data;
  const cursorLimit = usesHistorySearch(parsed.data) ? 4096 : 1024;
  if (cursor !== undefined && (!cursor || cursor.length > cursorLimit)) {
    throw new AppError(400, 'INVALID_CLEANING_HISTORY_CURSOR', '청소 이력 cursor가 올바르지 않습니다.');
  }
  return parsed.data;
}

export function createCleaningHistoryRoutes(service: CleaningHistoryService): FastifyPluginAsync {
  return async (app) => {
    app.get('/:submissionId', { preHandler: [app.authenticate, app.requirePasswordChanged] }, async (request, reply) => {
      z.object({}).strict().parse(request.query);
      const { submissionId } = z.object({ submissionId: z.uuid() }).parse(request.params);
      reply.header('cache-control', 'no-store');
      return service.detail(request.actor, submissionId);
    });
    app.get('/', {
      preHandler: [app.authenticate, app.requirePasswordChanged],
      prefixTrailingSlash: 'no-slash'
    }, async (request, reply) => {
      reply.header('cache-control', 'no-store');
      return service.list(request.actor, parseQuery(request));
    });
  };
}
