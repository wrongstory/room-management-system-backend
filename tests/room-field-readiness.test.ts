import { describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import type { Actor } from '../src/domain/actor.js';
import type { SupabaseClients } from '../src/lib/supabase.js';
import { requestHash } from '../src/lib/command.js';
import { httpAdmissionRoute } from '../src/modules/developer-reset/http-admission.js';
import { SupabaseRoomService } from '../src/modules/rooms/room.service.js';
import { createRoomRoutes } from '../src/modules/rooms/room.routes.js';
import { parseRoomFieldReadinessEventSummary, parseRoomReadinessResolution, roomReadinessActions, roomFieldReadinessErrors } from '../src/modules/rooms/room-field-readiness-contract.js';
import { openApiDocument } from '../supabase/functions/_shared/openapi.js';

const roomId = '30000000-0000-4000-8000-000000000814';
const actorId = '10000000-0000-4000-8000-000000000814';
const sessionId = '20000000-0000-4000-8000-000000000814';
const targetId = '40000000-0000-4000-8000-000000000814';
const accessToken = `e30.${Buffer.from(JSON.stringify({ session_id: sessionId })).toString('base64url')}.sig`;
const actor: Actor = { role: 'admin', profileId: actorId, authUserId: actorId, accessToken, displayName: '합성 관리자', mustChangePassword: false };
const path = `/v1/rooms/${roomId}/readiness/confirm`;
const resolutionPath = `/v1/rooms/${roomId}/readiness-resolution`;
const body = { expectedRoomVersion: 9, confirmed: true };
const key = 'synthetic-field-readiness';
const receipt = { roomId, roomStateVersion: 10, confirmedAt: '2026-12-10T03:00:00Z' };
const resolution = {
  roomId, roomStateVersion: 9, evaluatedAt: '2026-12-10T02:59:00Z',
  initialReadinessStatus: 'NOT_APPLICABLE', fieldReadinessStatus: 'NEEDS_CONFIRMATION',
  readinessReasonCodes: ['CLEANING_REQUIRED'],
  allowedActions: ['CONFIRM_FIELD_READINESS', 'CREATE_ADDITIONAL_CLEANING_REQUEST'],
  activeCleaningTargetIds: []
};
const edge = await import(new URL('../supabase/functions/_shared/room-api.ts', import.meta.url).href) as {
  confirmRoomFieldReadiness(request: Request, clients: SupabaseClients, actor: Actor, roomId: string): Promise<unknown>;
  getRoomReadinessResolution(request: Request, clients: SupabaseClients, actor: Actor, roomId: string): Promise<unknown>;
};

function fixture(output: unknown = receipt, message?: string) {
  const rpc = vi.fn(async (_name: string, _args: unknown) => ({ data: output, error: message ? { message } : null }));
  const clients = { admin: { rpc } } as unknown as SupabaseClients;
  const server = new SupabaseRoomService(clients);
  return {
    rpc, server,
    node: (payload: unknown, caller = actor) => server.confirmFieldReadiness(caller, { roomId, body: payload, idempotencyKey: key }),
    edge: (payload: unknown, caller = actor) => edge.confirmRoomFieldReadiness(new Request('https://example.invalid' + path, {
      method: 'POST', headers: { authorization: 'Bearer ' + accessToken, 'idempotency-key': key }, body: JSON.stringify(payload)
    }), clients, caller, roomId),
    nodeRead: (caller = actor) => server.getReadinessResolution(caller, roomId),
    edgeRead: (caller = actor, query = '') => edge.getRoomReadinessResolution(new Request('https://example.invalid' + resolutionPath + query, {
      headers: { authorization: 'Bearer ' + accessToken }
    }), clients, caller, roomId)
  };
}

describe('audited current physical-readiness recovery', () => {
  it('publishes separate admin read/confirmation contracts and receipt admission', () => {
    expect(openApiDocument.paths['/v1/rooms/{roomId}/readiness-resolution'].get).toMatchObject({
      operationId: 'getRoomReadinessResolution', 'x-required-roles': ['admin'], security: [{ bearerAuth: [] }]
    });
    expect(openApiDocument.paths['/v1/rooms/{roomId}/readiness/confirm'].post).toMatchObject({
      operationId: 'confirmRoomFieldReadiness', 'x-required-roles': ['admin'], security: [{ bearerAuth: [] }]
    });
    expect(openApiDocument.components.schemas.RoomReadinessResolution.properties.allowedActions.items.enum).toEqual([...roomReadinessActions]);
    expect(roomFieldReadinessErrors).toHaveLength(4);
    for (const [code] of roomFieldReadinessErrors) {
      expect(openApiDocument.components.schemas.ErrorCode.enum).toContain(code);
    }
    expect(httpAdmissionRoute('POST', path)).toMatchObject({ routeId: 'confirmRoomFieldReadiness', rpc: 'confirm_room_field_readiness', commandName: 'room.field_readiness.confirm', hashMode: 'CALLER' });
    expect(httpAdmissionRoute('GET', resolutionPath)).toBeUndefined();
    expect(httpAdmissionRoute('POST', path + '/extra')).toBeUndefined();
  });

  it('keeps NOT_APPLICABLE and distinguishes a new field observation from the additional cleaning workflow', async () => {
    const test = fixture({ ...resolution, privateCorrectionSnapshot: { worker: 'private' } });
    expect(await test.nodeRead()).toEqual(resolution);
    expect(await test.edgeRead()).toEqual(resolution);
    expect(test.rpc.mock.calls).toEqual(Array(2).fill(['get_room_readiness_resolution', {
      p_actor_profile_id: actorId, p_session_id: sessionId, p_room_id: roomId
    }]));
    const active = { ...resolution, fieldReadinessStatus: 'NOT_APPLICABLE', allowedActions: ['PROCESS_ACTIVE_CLEANING'], activeCleaningTargetIds: [targetId] };
    expect(parseRoomReadinessResolution(active, roomId)).toEqual(active);
    const pinUnconfigured = { ...resolution, readinessReasonCodes: ['CLEANING_REQUIRED', 'PIN_UNCONFIGURED'],
      allowedActions: ['RESOLVE_ROOM_BLOCKS', 'CONFIRM_FIELD_READINESS', 'CREATE_ADDITIONAL_CLEANING_REQUEST'] };
    expect(parseRoomReadinessResolution(pinUnconfigured, roomId)).toEqual(pinUnconfigured);
  });

  it('requires matching room, valid state, unique bounded actions and a valid reason to expose confirmation', () => {
    for (const invalid of [
      { ...resolution, roomId: actorId }, { ...resolution, evaluatedAt: 'yesterday' },
      { ...resolution, fieldReadinessStatus: 'APPROVED' }, { ...resolution, initialReadinessStatus: 'FIRST_USE_READY' },
      { ...resolution, activeCleaningTargetIds: [targetId] },
      { ...resolution, readinessReasonCodes: ['OCCUPIED'] },
      { ...resolution, allowedActions: ['MAKE_INSPECTION_APPROVED'] },
      { ...resolution, allowedActions: ['CONFIRM_FIELD_READINESS', 'CONFIRM_FIELD_READINESS'] },
      { ...resolution, allowedActions: ['PROCESS_ACTIVE_CLEANING'] },
    ]) expect(() => parseRoomReadinessResolution(invalid, roomId)).toThrow('ROOM_FIELD_READINESS_RESPONSE_INVALID');
    expect(parseRoomFieldReadinessEventSummary({ ...receipt, basisAuditEventId: targetId, workerName: 'private' })).toEqual({
      roomStateVersion: receipt.roomStateVersion, confirmedAt: receipt.confirmedAt
    });
  });

  it('registers no-store Fastify read and write routes including invalid query responses', async () => {
    const test = fixture();
    test.rpc.mockImplementation(async name => ({ data: name === 'get_room_readiness_resolution' ? resolution : receipt, error: null }));
    const app = Fastify();
    const noop = async () => {};
    app.decorate('authenticate', noop); app.decorate('requirePasswordChanged', noop); app.decorate('requireAdmin', noop);
    app.addHook('preHandler', async req => { req.actor = actor; });
    await app.register(createRoomRoutes(test.server), { prefix: '/v1/rooms' });
    try {
      const read = await app.inject({ method: 'GET', url: resolutionPath });
      expect(read.statusCode).toBe(200);
      expect(read.headers['cache-control']).toBe('no-store');
      expect(read.json()).toEqual({ resolution });
      const confirm = await app.inject({ method: 'POST', url: path, payload: body, headers: { 'idempotency-key': key } });
      expect(confirm.statusCode).toBe(200);
      expect(confirm.headers['cache-control']).toBe('no-store');
      expect(confirm.json()).toEqual({ confirmation: receipt });
      const calls = test.rpc.mock.calls.length;
      const invalid = await app.inject({ method: 'GET', url: resolutionPath + '?at=2020-01-01' });
      expect(invalid.statusCode).toBeGreaterThanOrEqual(400);
      expect(invalid.headers['cache-control']).toBe('no-store');
      expect(test.rpc).toHaveBeenCalledTimes(calls);
    } finally { await app.close(); }
  });

  it('sends identical current session, CAS, explicit confirmation and idempotency hash in both runtimes', async () => {
    const test = fixture({ ...receipt, basisAuditEventId: targetId });
    for (const call of [test.node, test.edge]) expect(await call(body)).toEqual(receipt);
    expect(test.rpc.mock.calls).toEqual(Array(2).fill(['confirm_room_field_readiness', {
      p_actor_profile_id: actorId, p_session_id: sessionId, p_room_id: roomId,
      p_expected_room_version: 9, p_confirmed: true, p_idempotency_key: key, p_request_hash: requestHash({ roomId, ...body })
    }]));
  });

  it('rejects invented historical approval, non-admin/password-gated callers and stale UI before/at the command', async () => {
    const test = fixture();
    for (const call of [test.node, test.edge]) {
      for (const invalid of [{ ...body, confirmed: false }, { ...body, expectedRoomVersion: 0 }, { ...body, confirmedAt: receipt.confirmedAt }, { ...body, inspected: true }, { ...body, expectedRoomVersion: Number.MAX_SAFE_INTEGER }]) {
        await expect(call(invalid)).rejects.toMatchObject({ code: 'ROOM_FIELD_READINESS_INVALID_INPUT' });
      }
      await expect(call(body, { ...actor, role: 'maid' })).rejects.toThrow();
      await expect(call(body, { ...actor, mustChangePassword: true })).rejects.toMatchObject({ code: 'PASSWORD_CHANGE_REQUIRED' });
    }
    for (const read of [test.nodeRead, test.edgeRead]) {
      await expect(read({ ...actor, role: 'maid' })).rejects.toThrow();
      await expect(read({ ...actor, mustChangePassword: true })).rejects.toMatchObject({ code: 'PASSWORD_CHANGE_REQUIRED' });
    }
    await expect(test.edgeRead(actor, '?at=2020-01-01')).rejects.toMatchObject({ code: 'ROOM_FIELD_READINESS_INVALID_INPUT' });
    expect(test.rpc).not.toHaveBeenCalled();
    for (const code of ['STALE_VERSION', 'ROOM_FIELD_READINESS_NOT_ELIGIBLE', 'ROOM_FIELD_READINESS_BLOCKED']) {
      const blocked = fixture(null, code);
      for (const call of [blocked.node, blocked.edge]) await expect(call(body)).rejects.toMatchObject({ code });
    }
    const mismatched = fixture({ ...receipt, roomStateVersion: 11 });
    for (const call of [mismatched.node, mismatched.edge]) await expect(call(body)).rejects.toMatchObject({ code: 'ROOM_FIELD_READINESS_RESPONSE_INVALID' });
  });
});
