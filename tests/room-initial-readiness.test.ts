import { describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import type { Actor } from '../src/domain/actor.js';
import type { SupabaseClients } from '../src/lib/supabase.js';
import { requestHash } from '../src/lib/command.js';
import { httpAdmissionRoute } from '../src/modules/developer-reset/http-admission.js';
import { SupabaseRoomService } from '../src/modules/rooms/room.service.js';
import { createRoomRoutes } from '../src/modules/rooms/room.routes.js';
import { parseRoomInitialReadinessStatus } from '../src/modules/rooms/room-initial-readiness-contract.js';
import { openApiDocument } from '../supabase/functions/_shared/openapi.js';

const roomId = '30000000-0000-4000-8000-000000000678';
const actorId = '10000000-0000-4000-8000-000000000678';
const sessionId = '20000000-0000-4000-8000-000000000678';
const accessToken = `e30.${Buffer.from(JSON.stringify({ session_id: sessionId })).toString('base64url')}.sig`;
const actor: Actor = { role: 'admin', profileId: actorId, authUserId: actorId, accessToken, displayName: '관리자', mustChangePassword: false };
const path = `/v1/rooms/${roomId}/initial-readiness/confirm`;
const body = { expectedRoomVersion: 5, confirmed: true };
const key = 'synthetic-initial-readiness';
const receipt = { roomId, roomStateVersion: 6, confirmedAt: '2026-12-09T08:05:00Z' };
const edge = await import(new URL('../supabase/functions/_shared/room-api.ts', import.meta.url).href) as {
  confirmRoomInitialReadiness(request: Request, clients: SupabaseClients, actor: Actor, roomId: string): Promise<unknown>;
};

function fixture(output: unknown = receipt, message?: string) {
  const rpc = vi.fn(async () => ({ data: output, error: message ? { message } : null }));
  const clients = { admin: { rpc } } as unknown as SupabaseClients;
  const server = new SupabaseRoomService(clients);
  return {
    rpc, server,
    node: (payload: unknown, caller = actor) => server.confirmInitialReadiness(caller, { roomId, body: payload, idempotencyKey: key }),
    edge: (payload: unknown, caller = actor) => edge.confirmRoomInitialReadiness(new Request('https://example.invalid' + path, {
      method: 'POST', headers: { authorization: 'Bearer ' + accessToken, 'idempotency-key': key }, body: JSON.stringify(payload)
    }), clients, caller, roomId)
  };
}

describe('first-use and explicit room readiness', () => {
  it('reaches the command from the registered Fastify endpoint', async () => {
    const test = fixture();
    const app = Fastify();
    const noop = async () => {};
    app.decorate('authenticate', noop);
    app.decorate('requirePasswordChanged', noop);
    app.decorate('requireAdmin', noop);
    app.addHook('preHandler', async req => { req.actor = actor; });
    await app.register(createRoomRoutes(test.server), { prefix: '/v1/rooms' });
    try {
      const response = await app.inject({ method: 'POST', url: path, payload: body, headers: { 'idempotency-key': key } });
      expect(response.statusCode).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toEqual({ confirmation: receipt });
      expect(test.rpc).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it('publishes a protected maintenance-tracked command and distinguishes automatic readiness from manual confirmation', () => {
    const operation = openApiDocument.paths['/v1/rooms/{roomId}/initial-readiness/confirm'].post;
    expect(operation).toMatchObject({ operationId: 'confirmRoomInitialReadiness', 'x-required-roles': ['admin'], security: [{ bearerAuth: [] }] });
    expect(httpAdmissionRoute('POST', path)).toMatchObject({ routeId: 'confirmRoomInitialReadiness', rpc: 'confirm_room_initial_readiness', hashMode: 'CALLER' });
    expect(httpAdmissionRoute('POST', path + '/extra')).toBeUndefined();
    for (const state of ['FIRST_USE_READY', 'NEEDS_CONFIRMATION', 'CONFIRMED', 'NOT_APPLICABLE', null]) {
      expect(parseRoomInitialReadinessStatus(state)).toBe(state);
      expect(openApiDocument.components.schemas.RoomProjection.properties.initialReadinessStatus.enum).toContain(state);
    }
    expect(() => parseRoomInitialReadinessStatus('ASSUMED_READY')).toThrow();
  });

  it('sends identical session, explicit consent, CAS, key and hash and only returns the public receipt', async () => {
    const test = fixture({ ...receipt, privateContext: 'never expose' });
    for (const call of [test.node, test.edge]) expect(await call(body)).toEqual(receipt);
    const args = { p_actor_profile_id: actorId, p_session_id: sessionId, p_room_id: roomId,
      p_expected_room_version: 5, p_confirmed: true, p_idempotency_key: key, p_request_hash: requestHash({ roomId, ...body }) };
    expect(test.rpc.mock.calls).toEqual(Array(2).fill(['confirm_room_initial_readiness', args]));
  });

  it('rejects client-provided history, false/missing consent, invalid version and unauthorized sessions before the command', async () => {
    const test = fixture();
    for (const call of [test.node, test.edge]) {
      for (const invalid of [{ ...body, confirmed: false }, { expectedRoomVersion: 5 }, { ...body, hasHistory: false }, { ...body, expectedRoomVersion: 0 }]) {
        await expect(call(invalid)).rejects.toMatchObject({ code: 'ROOM_INITIAL_READINESS_INVALID_INPUT' });
      }
      await expect(call(body, { ...actor, role: 'maid' })).rejects.toThrow();
      await expect(call(body, { ...actor, mustChangePassword: true })).rejects.toMatchObject({ code: 'PASSWORD_CHANGE_REQUIRED' });
    }
    expect(test.rpc).not.toHaveBeenCalled();
  });

  it('rejects a stale/ineligible confirmation or mismatched RPC receipt', async () => {
    for (const code of ['STALE_VERSION', 'ROOM_INITIAL_READINESS_NOT_ELIGIBLE']) {
      const test = fixture(null, code);
      for (const call of [test.node, test.edge]) await expect(call(body)).rejects.toMatchObject({ code });
    }
    const test = fixture({ ...receipt, roomStateVersion: 9 });
    for (const call of [test.node, test.edge]) await expect(call(body)).rejects.toMatchObject({ code: 'ROOM_INITIAL_READINESS_RESPONSE_INVALID' });
  });
});
