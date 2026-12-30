import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../src/domain/actor.js';
import { AppError } from '../src/lib/app-error.js';
import { createCleaningHistoryRoutes } from '../src/modules/cleaning-history/cleaning-history.routes.js';
import { SupabaseCleaningHistoryService } from '../src/modules/cleaning-history/cleaning-history.service.js';

const sessionId = '20400000-0000-4000-8000-000000000001';
const token = `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({ session_id: sessionId })).toString('base64url')}.x`;
const maid: Actor = {
  authUserId: '20400000-0000-4000-8000-000000000002',
  profileId: '20400000-0000-4000-8000-000000000003',
  displayName: '이력 메이드', role: 'maid', mustChangePassword: false, accessToken: token
};
const next = {
  fieldCompletedAt: '2026-09-18T23:59:59Z',
  attemptId: '20400000-0000-4000-8000-000000000004'
};
const admin: Actor = { ...maid, role: 'admin', profileId: '20400000-0000-4000-8000-00000000000A' };

describe('cleaning history service', () => {
  it('reads a single submission using the authenticated session and rejects other roles', async () => {
    const data = { id: next.attemptId, inspectionReasonText: '탁자 먼지\n다시 확인해 주세요.', photos: [], roomIssues: [] };
    const rpc = vi.fn(async () => ({ data, error: null }));
    const service = new SupabaseCleaningHistoryService({ admin: { rpc } } as never);
    expect(await service.detail(maid, next.attemptId)).toEqual({ submission: data });
    expect(rpc).toHaveBeenCalledWith('get_cleaning_history_submission', {
      p_actor_profile_id: maid.profileId, p_session_id: sessionId, p_submission_id: next.attemptId
    });
    await expect(service.detail({ ...maid, role: 'developer' }, next.attemptId))
      .rejects.toMatchObject({ code: 'CLEANING_HISTORY_ACCESS_REQUIRED' });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it('binds the live session and creates a scope-bound cursor', async () => {
    const rpc = vi.fn(async () => ({ data: {
      date: '2026-09-19', fromDate: '2026-09-13', toDate: '2026-09-19', items: [], nextCursor: next
    }, error: null }));
    const service = new SupabaseCleaningHistoryService({ admin: { rpc } } as never);
    const first = await service.list(maid, { date: '2026-09-19', limit: 1 }) as { nextCursor: string };
    expect(JSON.parse(Buffer.from(first.nextCursor, 'base64url').toString()).scope).toBe(`${maid.profileId}|2026-09-19||`);
    expect(rpc).toHaveBeenCalledWith('list_cleaning_history', expect.objectContaining({
      p_actor_profile_id: maid.profileId, p_session_id: sessionId, p_date: '2026-09-19', p_limit: 1
    }));
    await service.list(maid, { date: '2026-09-19', limit: 1, cursor: first.nextCursor });
    expect(rpc).toHaveBeenLastCalledWith('list_cleaning_history', expect.objectContaining({
      p_cursor_field_completed_at: next.fieldCompletedAt,
      p_cursor_attempt_id: next.attemptId
    }));
    await expect(service.list(maid, { date: '2026-09-18', cursor: first.nextCursor })).rejects.toMatchObject({
      code: 'INVALID_CLEANING_HISTORY_CURSOR'
    });
  });

  it('binds the exact search filters to the cursor and preserves the microsecond tie-breaker', async () => {
    const position = { ...next, fieldCompletedAt: '2028-02-29T23:59:59.123456+09:00' };
    const rpc = vi.fn(async () => ({ data: { items: [], nextCursor: position }, error: null }));
    const service = new SupabaseCleaningHistoryService({ admin: { rpc } } as never);
    const input = {
      fromDate: '2028-02-01', toDate: '2028-02-29', maidProfileId: maid.profileId, query: '한|글',
      roomNumber: '401', roomTypeCode: 'A', cleaningKind: 'reclean' as const
    };
    const { nextCursor } = await service.list(admin, input) as { nextCursor: string };
    const expectedScope = `v2:${JSON.stringify([
      admin.profileId.toLowerCase(), null, '2028-02-01', '2028-02-29', maid.profileId, '한|글', '401', 'A', 'reclean'
    ])}`;
    expect(JSON.parse(Buffer.from(nextCursor, 'base64url').toString()).scope).toBe(expectedScope);
    await service.list(admin, { ...input, cursor: nextCursor });
    expect(rpc).toHaveBeenLastCalledWith('search_cleaning_history', {
      p_actor_profile_id: admin.profileId, p_session_id: sessionId, p_date: '2028-02-29',
      p_from_date: '2028-02-01', p_maid_profile_id: maid.profileId, p_query: '한|글',
      p_room_number: '401', p_room_type_code: 'A', p_cleaning_kind: 'reclean', p_limit: 50,
      p_cursor_field_completed_at: position.fieldCompletedAt, p_cursor_attempt_id: position.attemptId
    });
    for (const changed of [
      { fromDate: '2028-02-02' }, { toDate: '2028-02-28' }, { maidProfileId: admin.profileId },
      { query: '한' }, { roomNumber: '402' }, { roomTypeCode: 'B' }, { cleaningKind: 'checkout' as const }
    ]) {
      await expect(service.list(admin, { ...input, ...changed, cursor: nextCursor }))
        .rejects.toMatchObject({ code: 'INVALID_CLEANING_HISTORY_CURSOR' });
    }
    await expect(service.list(maid, { ...input, cursor: nextCursor }))
      .rejects.toMatchObject({ code: 'INVALID_CLEANING_HISTORY_CURSOR' });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('rejects impossible cursor days, times, and offsets before reading a page', async () => {
    const rpc = vi.fn();
    const service = new SupabaseCleaningHistoryService({ admin: { rpc } } as never);
    for (const fieldCompletedAt of [
      '0000-01-01T00:00:00Z', '2026-02-29T00:00:00Z', '2026-02-28T24:00:00Z',
      '2026-02-28T23:60:00Z', '2026-02-28T23:59:60Z', '2026-02-28T23:59:59+16:00',
      '2026-02-28T23:59:59-01:60'
    ]) {
      const cursor = Buffer.from(JSON.stringify({
        ...next, fieldCompletedAt, scope: `${maid.profileId}|2026-02-28||`
      })).toString('base64url');
      await expect(service.list(maid, { date: '2026-02-28', cursor }))
        .rejects.toMatchObject({ code: 'INVALID_CLEANING_HISTORY_CURSOR' });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it('keeps other-maid scope denial stable and rejects developer access before RPC', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'CLEANING_HISTORY_MAID_SCOPE_REQUIRED' } }));
    const service = new SupabaseCleaningHistoryService({ admin: { rpc } } as never);
    await expect(service.list(maid, { date: '2026-09-19', maidProfileId: '20400000-0000-4000-8000-000000000099' }))
      .rejects.toMatchObject({ code: 'CLEANING_HISTORY_MAID_SCOPE_REQUIRED' });
    await expect(service.list(maid, { fromDate: '2026-09-19', toDate: '2026-09-19', maidProfileId: admin.profileId }))
      .rejects.toMatchObject({ code: 'CLEANING_HISTORY_MAID_SCOPE_REQUIRED' });
    await expect(service.list({ ...maid, role: 'developer' }, { date: '2026-09-19' }))
      .rejects.toMatchObject({ code: 'CLEANING_HISTORY_ACCESS_REQUIRED' });
  });
});

describe('cleaning history Fastify query', () => {
  async function historyApp() {
    const rpc = vi.fn(async () => ({ data: { items: [], nextCursor: next }, error: null }));
    const app = Fastify({ logger: false });
    app.decorateRequest('actor');
    app.decorate('authenticate', async (request: { actor: Actor }) => { request.actor = admin; });
    app.decorate('requirePasswordChanged', async () => undefined);
    app.setErrorHandler((error, _request, reply) => {
      if (error instanceof AppError) return reply.status(error.statusCode).send({ code: error.code });
      return reply.status(500).send();
    });
    const service = new SupabaseCleaningHistoryService({ admin: { rpc } } as never);
    await app.register(createCleaningHistoryRoutes(service), { prefix: '/v1/cleaning-history' });
    return { app, rpc };
  }

  it('accepts inclusive one-day and 31-day windows or legacy date with trimmed room filters', async () => {
    const { app, rpc } = await historyApp();
    try {
      for (const fromDate of ['2026-12-31', '2026-12-01']) {
        const response = await app.inject(`/v1/cleaning-history?fromDate=${fromDate}&toDate=2026-12-31`);
        expect(response.statusCode).toBe(200);
        expect(response.headers['cache-control']).toBe('no-store');
        expect(rpc).toHaveBeenLastCalledWith('search_cleaning_history', expect.objectContaining({
          p_date: '2026-12-31', p_from_date: fromDate, p_room_number: null, p_room_type_code: null, p_cleaning_kind: null
        }));
      }
      await app.inject('/v1/cleaning-history?date=2026-12-31&roomNumber=+401+&roomTypeCode=+ABC+&cleaningKind=stayover');
      expect(rpc).toHaveBeenLastCalledWith('search_cleaning_history', expect.objectContaining({
        p_date: '2026-12-31', p_from_date: null, p_room_number: '401', p_room_type_code: 'ABC', p_cleaning_kind: 'stayover'
      }));
    } finally {
      await app.close();
    }
  });

  it('accepts long search cursors on multilingual filters and refuses ambiguous or malformed input', async () => {
    const { app, rpc } = await historyApp();
    try {
      const endpoint = '/v1/cleaning-history?';
      const filters = new URLSearchParams({
        fromDate: '2028-02-29', toDate: '2028-03-01', roomNumber: '가'.repeat(40),
        roomTypeCode: '나'.repeat(40), query: '다"'.repeat(40), maidProfileId: maid.profileId, cleaningKind: 'additional'
      });
      const first = await app.inject(endpoint + filters);
      const cursor = first.json().nextCursor;
      expect(cursor.length).toBeGreaterThan(1024);
      filters.set('cursor', cursor);
      expect((await app.inject(endpoint + filters)).statusCode).toBe(200);
      for (const invalid of [
        '', 'date=0000-01-01', 'date=2026-02-29', 'fromDate=2026-12-01', 'toDate=2026-12-31',
        'date=2026-12-31&fromDate=2026-12-01&toDate=2026-12-31', 'fromDate=2026-12-31&toDate=2026-12-01',
        'fromDate=2026-12-01&toDate=2027-01-01', 'date=2026-12-01&cleaningKind=other',
        'date=2026-12-01&roomNumber=+', 'date=2026-12-01&roomNumber=101&roomNumber=201',
        `date=2026-12-01&roomTypeCode=${'a'.repeat(41)}`, 'date=2026-12-01&unknown=1'
      ]) {
        const response = await app.inject(endpoint + invalid);
        expect(response.statusCode).toBe(400);
        expect(response.json().code).toBe('INVALID_CLEANING_HISTORY_QUERY');
      }
      for (const invalid of [
        `date=2026-12-01&cursor=${'a'.repeat(1025)}`, `date=2026-12-01&roomNumber=101&cursor=${'a'.repeat(4097)}`
      ]) {
        const response = await app.inject(endpoint + invalid);
        expect(response.json().code).toBe('INVALID_CLEANING_HISTORY_CURSOR');
      }
      expect(rpc).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });
});
