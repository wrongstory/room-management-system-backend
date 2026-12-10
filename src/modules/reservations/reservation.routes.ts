import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';
import { normalizeGuestName } from './guest-name-crypto.js';
import { RESERVATION_CURSOR_MAX_LENGTH, RESERVATION_RANGE_MAX_DAYS } from './reservation-cursor.js';
import type { ReservationService } from './reservation.service.js';

const reservationIdSchema = z.object({ reservationId: z.uuid() });
const targetIdSchema = z.object({ targetId: z.uuid() });
const timestampSchema = z.string().datetime({ offset: true });
const listQuerySchema = z.object({
  from: timestampSchema.optional(),
  to: timestampSchema.optional(),
  roomId: z.uuid().optional(),
  cursor: z.string().min(1).max(RESERVATION_CURSOR_MAX_LENGTH).optional()
}).strict();
const reasonCodeSchema = z.string().trim().min(2).max(80).regex(/^[A-Z0-9_]+$/);
const roomMoveReasonCodeSchema = z.enum([
  'GUEST_REQUEST',
  'ROOM_UNAVAILABLE',
  'OPERATIONAL_ADJUSTMENT'
]);

const reservationScheduleSchema = z.discriminatedUnion('reservationType', [
  z.object({ reservationType: z.literal('standard'), checkOutAt: timestampSchema }),
  z.object({ reservationType: z.literal('day_use'), checkOutAt: timestampSchema }),
  z.object({ reservationType: z.literal('long_stay'), checkOutAt: timestampSchema.nullable() })
]);

const createSchema = z.intersection(z.object({
  roomId: z.uuid(),
  checkInAt: timestampSchema,
  guestCount: z.number().int().positive(),
  guestName: z.string().nullable().optional(),
  expectedRoomVersion: z.number().int().positive()
}), reservationScheduleSchema);

const changeSchema = z.intersection(z.object({
  roomId: z.uuid(),
  checkInAt: timestampSchema,
  guestCount: z.number().int().positive(),
  guestName: z.string().nullable().optional(),
  expectedVersion: z.number().int().positive(),
  reasonCode: reasonCodeSchema
}), reservationScheduleSchema);

const mutationSchema = z.object({
  expectedVersion: z.number().int().positive(),
  reasonCode: reasonCodeSchema
});

const manualCleaningRequestSchema = z.object({
  roomId: z.uuid(),
  reservationId: z.uuid().nullable().optional(),
  cleaningKind: z.enum(['stayover', 'additional']),
  serviceDate: z.iso.date(),
  availableFrom: timestampSchema,
  dueAt: timestampSchema.nullable().optional(),
  expectedRoomVersion: z.number().int().positive(),
  reasonCode: reasonCodeSchema
}).superRefine((input, context) => {
  if (input.cleaningKind === 'stayover' && !input.reservationId) {
    context.addIssue({
      code: 'custom',
      path: ['reservationId'],
      message: '연박 청소 요청에는 예약 ID가 필요합니다.'
    });
  }
});

const cancelCleaningRequestSchema = z.object({
  expectedVersion: z.number().int().positive(),
  reasonCode: reasonCodeSchema
});

const roomMovePreviewSchema = z.object({
  targetRoomId: z.uuid(),
  effectiveAt: timestampSchema.optional(),
  reasonCode: roomMoveReasonCodeSchema,
  expectedReservationVersion: z.number().int().positive(),
  expectedSourceRoomVersion: z.number().int().positive(),
  expectedTargetRoomVersion: z.number().int().positive()
}).strict();

const roomMoveCommitSchema = roomMovePreviewSchema.extend({
  effectiveAt: timestampSchema,
  evaluatedAt: timestampSchema,
  expiresAt: timestampSchema,
  impactFingerprint: z.string().regex(/^[0-9a-f]{64}$/)
}).strict();

const bookabilityPreviewSchema = z.intersection(z.object({
  checkInAt: timestampSchema,
  guestCount: z.number().int().positive().nullable().optional(),
  excludeReservationId: z.uuid().nullable().optional(),
  roomTypeIds: z.array(z.uuid()).max(20).refine(
    (ids) => new Set(ids).size === ids.length,
    'roomTypeIds에는 중복 UUID를 사용할 수 없습니다.'
  ).optional()
}), reservationScheduleSchema);

function idempotencyKey(request: FastifyRequest): string {
  return z.string()
    .min(8)
    .max(128)
    .regex(/^[A-Za-z0-9._:-]+$/)
    .parse(request.headers['idempotency-key']);
}

function manualTransitionIdempotencyKey(request: FastifyRequest): string {
  const key = idempotencyKey(request);
  if (key.startsWith('reservation-scheduler-')) {
    throw new AppError(
      400,
      'RESERVED_IDEMPOTENCY_KEY',
      'reservation-scheduler- 접두사는 예약 scheduler 전용입니다.'
    );
  }
  return key;
}

export function createReservationRoutes(service: ReservationService): FastifyPluginAsync {
  return async (app) => {
    const adminPreHandler = [app.authenticate, app.requirePasswordChanged, app.requireAdmin];

    app.get('/', { preHandler: adminPreHandler }, async (request) => {
      const { from, to, roomId, cursor } = listQuerySchema.parse(request.query);
      const rangeRequested = from !== undefined || to !== undefined || cursor !== undefined;
      if (!rangeRequested) {
        return { reservations: await service.list(request.actor, roomId) };
      }
      if (!from || !to) {
        throw new AppError(400, 'INVALID_RESERVATION_RANGE', 'from과 to를 함께 전달해야 합니다.');
      }
      const fromTime = Date.parse(from);
      const toTime = Date.parse(to);
      if (
        !Number.isFinite(fromTime) || !Number.isFinite(toTime) || toTime <= fromTime
        || toTime - fromTime > RESERVATION_RANGE_MAX_DAYS * 24 * 60 * 60 * 1000
      ) {
        throw new AppError(
          400,
          toTime - fromTime > RESERVATION_RANGE_MAX_DAYS * 24 * 60 * 60 * 1000
            ? 'RESERVATION_RANGE_TOO_LARGE'
            : 'INVALID_RESERVATION_RANGE',
          `예약 조회 범위는 0일 초과 ${RESERVATION_RANGE_MAX_DAYS}일 이하여야 합니다.`
        );
      }
      return service.listPage(request.actor, {
        from,
        to,
        ...(roomId ? { roomId } : {}),
        ...(cursor ? { cursor } : {})
      });
    });

    app.post('/bookability/preview', { preHandler: adminPreHandler }, async (request) => {
      const input = bookabilityPreviewSchema.parse(request.body);
      return {
        preview: await service.previewBookability(request.actor, {
          reservationType: input.reservationType,
          checkInAt: input.checkInAt,
          checkOutAt: input.checkOutAt,
          guestCount: input.guestCount ?? null,
          excludeReservationId: input.excludeReservationId ?? null,
          ...(input.roomTypeIds ? { roomTypeIds: input.roomTypeIds } : {})
        })
      };
    });

    app.post('/cleaning-requests', { preHandler: adminPreHandler }, async (request, reply) => {
      const input = manualCleaningRequestSchema.parse(request.body);
      const cleaningRequest = await service.createManualCleaningRequest(request.actor, {
        roomId: input.roomId,
        cleaningKind: input.cleaningKind,
        serviceDate: input.serviceDate,
        availableFrom: input.availableFrom,
        expectedRoomVersion: input.expectedRoomVersion,
        reasonCode: input.reasonCode,
        ...(input.reservationId !== undefined ? { reservationId: input.reservationId } : {}),
        ...(input.dueAt !== undefined ? { dueAt: input.dueAt } : {}),
        idempotencyKey: idempotencyKey(request)
      });
      return reply.code(201).send({ cleaningRequest });
    });

    app.post(
      '/cleaning-requests/:targetId/cancel',
      { preHandler: adminPreHandler },
      async (request) => {
        const { targetId } = targetIdSchema.parse(request.params);
        const input = cancelCleaningRequestSchema.parse(request.body);
        return {
          cleaningRequest: await service.cancelManualCleaningRequest(request.actor, {
            targetId,
            ...input,
            idempotencyKey: idempotencyKey(request)
          })
        };
      }
    );

    app.get('/:reservationId', { preHandler: adminPreHandler }, async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const { reservationId } = reservationIdSchema.parse(request.params);
      return { reservation: await service.get(request.actor, reservationId) };
    });

    app.post('/', { preHandler: adminPreHandler }, async (request, reply) => {
      const input = createSchema.parse(request.body);
      const guestName = typeof input.guestName === 'string'
        ? normalizeGuestName(input.guestName)
        : input.guestName;
      const reservation = await service.create(request.actor, {
        roomId: input.roomId,
        reservationType: input.reservationType,
        checkInAt: input.checkInAt,
        checkOutAt: input.checkOutAt,
        guestCount: input.guestCount,
        expectedRoomVersion: input.expectedRoomVersion,
        ...(guestName !== undefined ? { guestName } : {}),
        idempotencyKey: idempotencyKey(request)
      });
      return reply.code(201).send({ reservation });
    });

    app.post('/transitions/process', { preHandler: adminPreHandler }, async (request) => {
      return {
        transitions: await service.processDue(request.actor, manualTransitionIdempotencyKey(request))
      };
    });

    app.post(
      '/:reservationId/room-change/preview',
      { preHandler: adminPreHandler },
      async (request) => {
        const { reservationId } = reservationIdSchema.parse(request.params);
        const input = roomMovePreviewSchema.parse(request.body);
        return {
          preview: await service.previewRoomMove(request.actor, {
            reservationId,
            ...input
          })
        };
      }
    );

    app.post(
      '/:reservationId/room-change',
      { preHandler: adminPreHandler },
      async (request) => {
        const { reservationId } = reservationIdSchema.parse(request.params);
        const input = roomMoveCommitSchema.parse(request.body);
        return {
          result: await service.commitRoomMove(request.actor, {
            reservationId,
            ...input,
            idempotencyKey: idempotencyKey(request)
          })
        };
      }
    );

    app.patch('/:reservationId', { preHandler: adminPreHandler }, async (request) => {
      const { reservationId } = reservationIdSchema.parse(request.params);
      const input = changeSchema.parse(request.body);
      const guestName = typeof input.guestName === 'string'
        ? normalizeGuestName(input.guestName)
        : input.guestName;
      return {
        reservation: await service.change(request.actor, {
          reservationId,
          roomId: input.roomId,
          reservationType: input.reservationType,
          checkInAt: input.checkInAt,
          checkOutAt: input.checkOutAt,
          guestCount: input.guestCount,
          expectedVersion: input.expectedVersion,
          reasonCode: input.reasonCode,
          ...(guestName !== undefined ? { guestName } : {}),
          idempotencyKey: idempotencyKey(request)
        })
      };
    });

    app.post('/:reservationId/cancel', { preHandler: adminPreHandler }, async (request) => {
      const { reservationId } = reservationIdSchema.parse(request.params);
      const input = mutationSchema.parse(request.body);
      return {
        reservation: await service.cancel(request.actor, {
          reservationId,
          ...input,
          idempotencyKey: idempotencyKey(request)
        })
      };
    });

    app.post('/:reservationId/manual-checkout', { preHandler: adminPreHandler }, async (request) => {
      const { reservationId } = reservationIdSchema.parse(request.params);
      const input = mutationSchema.parse(request.body);
      return {
        reservation: await service.manualCheckout(request.actor, {
          reservationId,
          ...input,
          idempotencyKey: idempotencyKey(request)
        })
      };
    });
  };
}
