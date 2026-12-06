import type { FastifyPluginAsync } from 'fastify';
import { AppError } from '../../lib/app-error.js';
import { roomReadySessionId } from '../rooms/room.service.js';
import { runPerformerCorrection, type PerformerCorrectionAction, type PerformerCorrectionRpc } from './performer-corrections.js';

export function createPerformerCorrectionRoutes(rpc: PerformerCorrectionRpc): FastifyPluginAsync {
  return async app => {
    app.addHook('onRequest', async (_request, reply) => { reply.header('cache-control', 'no-store'); });
    app.setErrorHandler(error => {
      const code = error instanceof Error && 'code' in error ? error.code : '';
      if (code === 'FST_ERR_CTP_BODY_TOO_LARGE') throw new AppError(413, 'REQUEST_TOO_LARGE', '요청 본문이 너무 큽니다.');
      if (code === 'FST_ERR_CTP_INVALID_JSON_BODY' || code === 'FST_ERR_CTP_EMPTY_JSON_BODY') throw new AppError(400,'VALIDATION_ERROR','JSON 본문을 확인해 주세요.');
      throw error;
    });
    app.addHook('onRequest', app.authenticate);
    app.addHook('onRequest', app.requirePasswordChanged);
    const path = '/v1/cleaning/performer-corrections';
    for (const action of ['preview', 'confirm', 'history'] as const satisfies readonly PerformerCorrectionAction[]) {
      app.route({ method: action === 'history' ? 'GET' : 'POST', exposeHeadRoute: false,
        url: action === 'preview' ? path + '/preview' : path, bodyLimit: 32768,
        onRequest: async request => {
          if (action !== 'history' && request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
            throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'JSON 요청이 필요합니다.');
          }
        },
        handler: async (request, reply) => {
          const query = new URL(request.raw.url ?? '/', 'http://backend.internal').searchParams;
          const result = await runPerformerCorrection(rpc, action, request.actor, roomReadySessionId(request.actor),
            query, request.body, request.headers['idempotency-key'], (status, code, message) => new AppError(status, code, message));
          return reply.code(action === 'confirm' ? 201 : 200).send(result);
        },
      });
    }
  };
}
