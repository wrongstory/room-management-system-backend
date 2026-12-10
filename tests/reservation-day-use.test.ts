import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import type { Actor } from '../src/domain/actor.js';
import { AppError } from '../src/lib/app-error.js';
import type { SupabaseClients } from '../src/lib/supabase.js';
import { createReservationRoutes } from '../src/modules/reservations/reservation.routes.js';
import { SupabaseReservationService } from '../src/modules/reservations/reservation.service.js';

const actor: Actor = {
  authUserId: 'a1210000-0000-4000-8000-000000000001',
  profileId: 'a1210000-0000-4000-8000-000000000002',
  displayName: '합성 관리자',
  role: 'admin',
  mustChangePassword: false,
  accessToken: 'synthetic-token'
};
const roomId = 'a1210000-0000-4000-8000-000000000003';
const reservationId = 'a1210000-0000-4000-8000-000000000004';
const startsAt = '2026-12-11T12:00:00+09:00';
const endsAt = '2026-12-11T16:00:00+09:00';
const row = {
  id: reservationId, room_id: roomId, reservation_type: 'day_use',
  check_in_at: startsAt, check_out_at: endsAt, guest_count: 2, status: 'active',
  preparation_obligation_id: 'a1210000-0000-4000-8000-000000000005',
  checkout_obligation_id: 'a1210000-0000-4000-8000-000000000006',
  version: 1, room_state_version: 2,
  actual_check_in_at: null, actual_checkout_at: null, cancelled_at: null,
  created_at: '2026-12-10T00:00:00Z', updated_at: '2026-12-10T00:00:00Z'
};
const body = {
  roomId, reservationType: 'day_use', checkInAt: startsAt, checkOutAt: endsAt,
  guestCount: 2, expectedRoomVersion: 1
};
const headers = { 'idempotency-key': 'day-use-http-synthetic-1' };

function harness(rpc: ReturnType<typeof vi.fn>) {
  const service = new SupabaseReservationService(
    { admin: { rpc } } as unknown as SupabaseClients,
    Buffer.alloc(32, 7).toString('base64'), 'test-v1', 'day-use-test-pepper-at-least-thirty-two-bytes'
  );
  const app = Fastify();
  app.decorateRequest('actor');
  app.decorate('authenticate', async request => { request.actor = actor; });
  app.decorate('requirePasswordChanged', async () => {});
  app.decorate('requireAdmin', async () => {});
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ZodError) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR' } });
    if (error instanceof AppError) return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message } });
    return reply.code(500).send({ error: { code: 'INTERNAL_ERROR' } });
  });
  app.register(createReservationRoutes(service), { prefix: '/v1/reservations' });
  return app;
}

describe('explicit same-day reservation HTTP contract', () => {
  it('preserves a four-hour interval through create, preview and a 37-minute change', async () => {
    const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => ({
      data: name === 'preview_reservation_bookability'
        ? { evaluated_at: '2026-12-10T00:00:00Z', candidates: [] }
        : { ...row, check_in_at: args.p_check_in_at, check_out_at: args.p_check_out_at },
      error: null
    }));
    const app = harness(rpc);
    try {
      const created = await app.inject({ method: 'POST', url: '/v1/reservations', headers, payload: body });
      expect(created.statusCode).toBe(201);
      expect(created.json().reservation).toMatchObject({
        reservationType: 'day_use', checkInAt: startsAt, checkOutAt: endsAt,
        checkoutObligationId: row.checkout_obligation_id,
        actualCheckInAt: null, actualCheckoutAt: null
      });
      const preview = await app.inject({ method: 'POST', url: '/v1/reservations/bookability/preview', payload: {
        reservationType: 'day_use', checkInAt: startsAt, checkOutAt: endsAt
      } });
      expect(preview.statusCode).toBe(200);
      expect(preview.json().preview).toMatchObject({
        reservationType: 'day_use', checkInAt: startsAt, checkOutAt: endsAt, guestCount: null
      });
      const changedEnd = '2026-12-11T12:37:00+09:00';
      const changed = await app.inject({ method: 'PATCH', url: `/v1/reservations/${reservationId}`, headers, payload: {
        roomId, reservationType: 'day_use', checkInAt: startsAt, checkOutAt: changedEnd,
        guestCount: 2, expectedVersion: 1, reasonCode: 'GUEST_REQUEST'
      } });
      expect(changed.statusCode).toBe(200);
      expect(changed.json().reservation).toMatchObject({ reservationType: 'day_use', checkOutAt: changedEnd });
      expect(rpc.mock.calls.map(([name]) => name)).toEqual([
        'create_reservation_v2', 'preview_reservation_bookability', 'change_reservation_v2'
      ]);
      for (const [, args] of rpc.mock.calls) {
        expect(args).toMatchObject({ p_reservation_type: 'day_use', p_check_in_at: startsAt });
      }
      expect(rpc.mock.calls[2]?.[1]).toMatchObject({ p_check_out_at: changedEnd, p_expected_version: 1 });
    } finally { await app.close(); }
  });

  it.each([null, undefined])('rejects a day-use checkout of %s before any RPC', async checkout => {
    const rpc = vi.fn();
    const app = harness(rpc);
    const payload = { ...body, checkOutAt: checkout, expectedVersion: 1, reasonCode: 'GUEST_REQUEST' };
    try {
      for (const [method, url] of [
        ['POST', '/v1/reservations'],
        ['PATCH', `/v1/reservations/${reservationId}`],
        ['POST', '/v1/reservations/bookability/preview']
      ] as const) {
        const response = await app.inject({ method, url, headers, payload });
        expect(response.statusCode).toBe(400);
        expect(response.json().error.code).toBe('VALIDATION_ERROR');
      }
      expect(rpc).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });

  it.each([
    ['DAY_USE_RESERVATION_REQUIRES_END', 400],
    ['DAY_USE_DATE_MISMATCH', 400],
    ['INVALID_RESERVATION_SCHEDULE', 400],
    ['RESERVATION_OVERLAP', 409],
    ['RESERVATION_TYPE_IMMUTABLE', 409]
  ] as const)('publishes the database %s failure without private details', async (code, status) => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: `${code}: synthetic-private-detail` } });
    const app = harness(rpc);
    try {
      const response = await app.inject({ method: 'POST', url: '/v1/reservations', headers, payload: body });
      expect(response.statusCode).toBe(status);
      expect(response.json().error.code).toBe(code);
      expect(response.body).not.toContain('synthetic-private-detail');
    } finally { await app.close(); }
  });
});
