import type { FastifyPluginAsync } from 'fastify';
import { AppError } from '../../lib/app-error.js';
import { templateSessionId } from '../cleaning-templates/cleaning-template.service.js';
import { importApplyBytes, importPreviewBytes, workbookDisposition, workbookMediaType, type RoomCatalogImportService } from './room-catalog-import.js';
import { buildRoomCatalogImportTemplate } from './room-import-template.js';

export function createRoomCatalogImportRoutes(service: RoomCatalogImportService): FastifyPluginAsync {
  return async app => {
    app.addHook('onSend', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); });
    app.setErrorHandler(error => {
      const code = error instanceof Error && 'code' in error ? error.code : null;
      if (code === 'FST_ERR_CTP_INVALID_JSON_BODY' || code === 'FST_ERR_CTP_EMPTY_JSON_BODY') {
        throw new AppError(400, 'VALIDATION_ERROR', '올바른 JSON 요청이 필요합니다.');
      }
      if (code === 'FST_ERR_CTP_BODY_TOO_LARGE') throw new AppError(413, 'REQUEST_TOO_LARGE', '요청 본문이 너무 큽니다.');
      if (code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'JSON 요청이 필요합니다.');
      throw error;
    });
    const exactInput: typeof app.authenticate = async request => {
      if (Object.keys(request.query as object).length) throw new AppError(400, 'INVALID_ROOM_IMPORT', '조회 조건은 허용되지 않습니다.');
      if (request.method === 'POST' && request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
        throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'JSON 요청이 필요합니다.');
      }
    };
    const onRequest = [app.authenticate, app.requirePasswordChanged, app.requireDeveloper, exactInput];
    app.get('/template', { onRequest, exposeHeadRoute: false }, (_request, reply) =>
      reply.type(workbookMediaType).header('Content-Disposition', workbookDisposition)
        .header('Access-Control-Expose-Headers', 'Content-Disposition, Server-Timing')
        .send(Buffer.from(buildRoomCatalogImportTemplate())));
    app.post('/preview', { onRequest, bodyLimit: importPreviewBytes }, request =>
      service.preview(request.actor.profileId, templateSessionId(request.actor.accessToken), request.body));
    app.post('/apply', { onRequest, bodyLimit: importApplyBytes }, request =>
      service.apply(request.actor.profileId, templateSessionId(request.actor.accessToken), request.body, request.headers['idempotency-key']));
  };
}
