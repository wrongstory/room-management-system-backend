import type { FastifyPluginAsync } from 'fastify';
import { AppError } from '../../lib/app-error.js';
import { roomReadySessionId } from '../rooms/room.service.js';
import { currentAttemptBatchBodyLimit, readCurrentAttemptSummaries, type CurrentAttemptBatchRpc } from './current-attempt-batch.js';

export function createCurrentAttemptBatchRoutes(rpc: CurrentAttemptBatchRpc): FastifyPluginAsync {
  return async (app) => {
    app.setErrorHandler((error) => {
      const code = error instanceof Error && 'code' in error ? error.code : null;
      if (code === 'FST_ERR_CTP_INVALID_JSON_BODY' || code === 'FST_ERR_CTP_EMPTY_JSON_BODY' ||
        code === 'FST_ERR_CTP_INVALID_CONTENT_LENGTH') throw new AppError(400, 'VALIDATION_ERROR', '올바른 JSON 요청이 필요합니다.');
      if (code === 'FST_ERR_CTP_BODY_TOO_LARGE') throw new AppError(413, 'REQUEST_TOO_LARGE', '요청 본문이 너무 큽니다.');
      throw error;
    });
    app.post('/v1/attempts/current/batch', {
      bodyLimit: currentAttemptBatchBodyLimit,
      onRequest: [
        async (_request, reply) => { reply.header('cache-control', 'no-store'); },
        app.authenticate, app.requirePasswordChanged,
        async (request) => {
          if (request.actor.role !== 'maid') {
            throw new AppError(403, 'MAID_REQUIRED', '활성 메이드만 수행 상태를 조회할 수 있습니다.');
          }
          if (new URL(request.raw.url ?? '/', 'http://backend.internal').search) {
            throw new AppError(400, 'VALIDATION_ERROR', '조회 조건은 본문으로 전달해 주세요.');
          }
          if (request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
            throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'JSON 요청이 필요합니다.');
          }
        },
      ],
    }, (request) => readCurrentAttemptSummaries(rpc, request.actor.profileId, roomReadySessionId(request.actor),
      request.body, (status, code, message) => new AppError(status, code, message)));
  };
}
