import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../lib/app-error.js';
import { pinRecoveryFailure, type RoomPinRecovery } from './room-pin-recovery.js';
import { roomReadySessionId } from './room.service.js';

export function createRoomPinRecoveryRoutes(service: RoomPinRecovery): FastifyPluginAsync {
  return async (app) => {
    app.addHook('onRequest', async (_request, reply) => {
      reply.header('cache-control', 'no-store');
    });
    const preHandler = [app.authenticate, app.requirePasswordChanged, app.requireAdmin];
    const identity = (request: FastifyRequest) => {
      if (Object.keys(request.query as object).length) {
        throw new AppError(400, 'VALIDATION_ERROR', '조회 조건은 허용되지 않습니다.');
      }
      return { profileId: request.actor.profileId, sessionId: roomReadySessionId(request.actor) };
    };
    const run = async <T>(action: () => Promise<T>) => {
      try {
        return await action();
      } catch (error) {
        const safe = pinRecoveryFailure(error);
        throw new AppError(safe.status, safe.code, safe.message, safe.headers);
      }
    };
    app.get<{ Params: { roomId: string } }>(
      '/:roomId/pin-recovery',
      { preHandler, exposeHeadRoute: false },
      async (request) => {
        const actor = identity(request);
        return { recovery: await run(() => service.state(actor, request.params.roomId)) };
      },
    );
    app.post<{ Params: { roomId: string } }>('/:roomId/pin-recovery/confirm-sheet', {
      preHandler,
      bodyLimit: 2048,
    }, async (request) => {
      const actor = identity(request);
      if (request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
        throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'JSON 요청이 필요합니다.');
      }
      return {
        confirmation: await run(() =>
          service.confirm(actor, request.params.roomId, request.body, request.headers['idempotency-key'])
        ),
      };
    });
  };
}
