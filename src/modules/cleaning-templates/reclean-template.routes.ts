import type { FastifyPluginAsync } from 'fastify';
import { AppError } from '../../lib/app-error.js';
import { templateSessionId } from './cleaning-template.service.js';
import { recleanTemplateError, type RecleanTemplates } from './reclean-templates.js';

export function createRecleanTemplateRoutes(service: RecleanTemplates): FastifyPluginAsync {
  return async (app) => {
    app.addHook('onSend', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); });
    app.setErrorHandler((error) => {
      const code = error instanceof Error && 'code' in error ? error.code : null;
      if (code === 'FST_ERR_CTP_INVALID_JSON_BODY' || code === 'FST_ERR_CTP_EMPTY_JSON_BODY') {
        throw new AppError(400, 'VALIDATION_ERROR', '올바른 JSON 요청이 필요합니다.');
      }
      if (code === 'FST_ERR_CTP_BODY_TOO_LARGE') throw new AppError(413, 'REQUEST_TOO_LARGE', '요청 본문이 너무 큽니다.');
      if (code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'JSON 요청이 필요합니다.');
      throw error;
    });
    const exactQuery: typeof app.authenticate = async (request) => {
      if (Object.keys(request.query as object).length) {
        throw recleanTemplateError((status, code, message) => new AppError(status, code, message), 'INVALID_CLEANING_TEMPLATE');
      }
    };
    const preHandler = [app.authenticate, app.requirePasswordChanged, app.requireAdmin, exactQuery];
    app.get('/', { preHandler }, (request) =>
      service.list(request.actor.profileId, templateSessionId(request.actor.accessToken)));
    app.post('/', { preHandler, bodyLimit: 16_384 }, async (request, reply) => {
      if (request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
        throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'JSON 요청이 필요합니다.');
      }
      const result = await service.publish(request.actor.profileId, templateSessionId(request.actor.accessToken),
        request.body, request.headers['idempotency-key']);
      return reply.code(201).send(result);
    });
  };
}
