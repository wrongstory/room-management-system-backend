import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../src/domain/actor.js';
import { AppError } from '../src/lib/app-error.js';
import {
  assertNotificationResponseSize,
  NotificationCursorCodec,
  notificationCursorScope
} from '../src/modules/notifications/notification-cursor.js';
import { createNotificationRoutes } from '../src/modules/notifications/notification.routes.js';
import {
  notificationProjection,
  type NotificationService,
  SupabaseNotificationService
} from '../src/modules/notifications/notification.service.js';

const sessionId = '10800000-0000-4000-8000-000000000901';
function token(session = sessionId): string {
  return `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({ session_id: session })).toString('base64url')}.x`;
}
const actor: Actor = {
  authUserId: '10800000-0000-4000-8000-000000000101',
  profileId: '10800000-0000-4000-8000-000000000001',
  displayName: '알림 메이드',
  role: 'maid',
  mustChangePassword: false,
  accessToken: token()
};
const notice = {
  id: '10800000-0000-4000-8000-000000001001',
  category: 'assignment_changed',
  title: '배정이 변경되었습니다',
  body: '업무 앱에서 최신 배정을 확인해 주세요.',
  roomId: null,
  cleaningTargetId: null,
  deepLink: null,
  groupId: null,
  requiresAction: true,
  readAt: null,
  resolvedAt: null,
  occurredAt: '2026-09-11T01:00:00Z'
};
const secret = 'notification-cursor-test-secret-123456789';

describe('notification cursor and service', () => {
  it('projects availability request links but rejects invented kinds and unsafe extra fields', () => {
    const deepLink = { kind: 'availabilityRequest', entityId: notice.id };
    expect(notificationProjection({ ...notice, deepLink })).toEqual({ ...notice, deepLink });
    for (const invalid of [{ ...deepLink, kind: 'availabilityAdmin' }, { ...deepLink, reason: 'private' }, { ...deepLink, entityId: '../admin' }]) {
      expect(() => notificationProjection({ ...notice, deepLink: invalid })).toThrow();
    }
  });

  it('binds the signed cursor to actor, role, stream, and sort', () => {
    const codec = new NotificationCursorCodec(secret);
    const scope = notificationCursorScope(actor);
    const cursor = codec.encode(scope, { occurredAt: notice.occurredAt, id: notice.id });
    expect(codec.decode(cursor, scope)).toEqual({ occurredAt: notice.occurredAt, id: notice.id });
    expect(() => codec.decode(`${cursor.slice(0, -1)}A`, scope)).toThrowError(
      expect.objectContaining({ code: 'INVALID_NOTIFICATION_CURSOR' })
    );
    expect(() => codec.decode(cursor, notificationCursorScope({ ...actor, profileId: '10800000-0000-4000-8000-000000000002' })))
      .toThrowError(expect.objectContaining({ code: 'INVALID_NOTIFICATION_CURSOR' }));
    expect(() => codec.decode(cursor, notificationCursorScope({ ...actor, role: 'admin' })))
      .toThrowError(expect.objectContaining({ code: 'INVALID_NOTIFICATION_CURSOR' }));
    expect(() => new NotificationCursorCodec('short')).toThrowError(
      expect.objectContaining({ code: 'NOTIFICATION_CURSOR_NOT_CONFIGURED' })
    );
  });

  it('passes the exact session to bounded RPCs and projects no internal fields', async () => {
    const rpc = vi.fn(async (name: string) => ({
      data: name === 'list_notifications_page'
        ? { notifications: [notice], hasMore: false, lastOccurredAt: null, lastId: null }
        : { ...notice, readAt: '2026-09-11T02:00:00Z' },
      error: null
    }));
    const service = new SupabaseNotificationService({ admin: { rpc } } as never, secret);
    const listed = await service.list(actor, {});
    expect(listed).toEqual({ notifications: [notice], nextCursor: null });
    expect(rpc).toHaveBeenCalledWith('list_notifications_page', expect.objectContaining({
      p_actor_profile_id: actor.profileId,
      p_session_id: sessionId,
      p_limit: 50
    }));
    expect(JSON.stringify(listed)).not.toMatch(/dedupeKey|groupKey|recipientProfileId|sessionId|eventFamily|sourceEntity/);
    await expect(service.markRead({ ...actor, role: 'developer' }, notice.id)).rejects.toMatchObject({
      code: 'NOTIFICATION_ACCESS_REQUIRED'
    });
    await expect(service.list({ ...actor, accessToken: token('not-a-uuid') }, {})).rejects.toMatchObject({
      code: 'INVALID_ACCESS_TOKEN'
    });
  });

  it('reads one exact badge scalar for the authenticated recipient and session', async () => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: 0, error: null }).mockResolvedValueOnce({ data: 104, error: null });
    const service = new SupabaseNotificationService({ admin: { rpc } } as never, secret);
    await expect(service.unreadCount(actor)).resolves.toEqual({ unreadCount: 0 });
    await expect(service.unreadCount({ ...actor, role: 'admin' })).resolves.toEqual({ unreadCount: 104 });
    expect(rpc.mock.calls).toEqual(Array(2).fill([
      'get_notification_unread_count', { p_actor_profile_id: actor.profileId, p_session_id: sessionId }
    ]));
    await expect(service.unreadCount({ ...actor, role: 'developer' })).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.unreadCount({ ...actor, accessToken: token('invalid') })).rejects.toMatchObject({ statusCode: 401 });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('preserves badge access errors and never substitutes zero for an invalid count', async () => {
    const rpc = vi.fn();
    const service = new SupabaseNotificationService({ admin: { rpc } } as never, secret);
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'NOTIFICATION_ACCESS_REQUIRED' } });
    await expect(service.unreadCount(actor)).rejects.toMatchObject({ code: 'NOTIFICATION_ACCESS_REQUIRED' });
    for (const data of [null, -1, 1.5, '2', { unreadCount: 1 }, Number.MAX_SAFE_INTEGER + 1]) {
      rpc.mockResolvedValueOnce({ data, error: null });
      await expect(service.unreadCount(actor)).rejects.toMatchObject({ code: 'NOTIFICATION_QUERY_FAILED' });
    }
  });

  it('maps cross-recipient absence to the stable 404 and enforces 128 KiB', async () => {
    const service = new SupabaseNotificationService({
      admin: { rpc: vi.fn(async () => ({ data: null, error: { message: 'NOTIFICATION_NOT_FOUND' } })) }
    } as never, secret);
    await expect(service.markRead(actor, notice.id)).rejects.toMatchObject({
      statusCode: 404,
      code: 'NOTIFICATION_NOT_FOUND'
    });
    expect(() => assertNotificationResponseSize({
      notifications: [{ ...notice, body: '가'.repeat(50_000) }],
      nextCursor: null
    })).toThrowError(expect.objectContaining({ code: 'NOTIFICATION_RESPONSE_TOO_LARGE' }));
  });

  it.each([
    ['cleaning_overdue', 'cleaning.overdue_admin', 'admin', 'cleaningTarget'],
    ['cleaning_started', 'cleaning.started_admin', 'admin', 'cleaningTarget'],
    ['bomb_room_reported', 'bomb.reported_admin', 'admin', 'cleaningTarget'],
    ['room_issue_reported', 'room_issue.reported_admin', 'admin', 'cleaningTarget'],
    ['bomb_room_decided', 'bomb.decided_maid', 'maid', 'submission'],
    ['complaint_response_attention', 'complaint.response_attention_admin', 'admin', 'complaintCase']
  ] as const)('projects %s counterpart history without exposing its private provenance', async (category, eventFamily, role, kind) => {
    const target = '10800000-0000-4000-8000-000000003008';
    const overdue = {
      ...notice,
      category,
      title: '청소 업무 변경 안내',
      body: '업무 앱에서 변경된 내용을 확인해 주세요.',
      cleaningTargetId: target,
      deepLink: { kind, entityId: target },
      requiresAction: false,
      eventFamily,
      sourceEntityId: 'private-enrollment',
      actorProfileId: actor.profileId,
      recipientProfileId: actor.profileId,
      dedupeKey: 'private-dedupe'
    };
    const rpc = vi.fn(async () => ({
      data: { notifications: [overdue], hasMore: false, lastOccurredAt: null, lastId: null },
      error: null
    }));
    const service = new SupabaseNotificationService({ admin: { rpc } } as never, secret);
    const result = await service.list({ ...actor, role }, {});
    expect(result).toEqual({ notifications: [{
      ...notice,
      category: overdue.category,
      title: overdue.title,
      body: overdue.body,
      cleaningTargetId: target,
      deepLink: overdue.deepLink,
      requiresAction: false
    }], nextCursor: null });
    expect(JSON.stringify(result)).not.toMatch(/private-|sourceEntity|eventFamily|actorProfileId|recipientProfileId|dedupeKey/);
  });
});

describe('notification Fastify routes', () => {
  async function app(service: NotificationService) {
    const instance = Fastify({ logger: false });
    instance.decorateRequest('actor');
    instance.decorate('authenticate', async (request) => { request.actor = actor; });
    instance.decorate('requirePasswordChanged', async () => undefined);
    instance.setErrorHandler((error, request, reply) => {
      if (error instanceof AppError) {
        return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message }, requestId: request.id });
      }
      return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: '요청 값이 올바르지 않습니다.' } });
    });
    await instance.register(createNotificationRoutes(service), { prefix: '/v1/notifications' });
    return instance;
  }

  it('uses the exact list/read routes, no-store, and accepts no client timestamp', async () => {
    const service: NotificationService = {
      list: vi.fn(async () => ({ notifications: [notice], nextCursor: null })),
      unreadCount: vi.fn(async () => ({ unreadCount: 104 })),
      markRead: vi.fn(async () => ({ ...notice, readAt: '2026-09-11T02:00:00Z' }))
    };
    const instance = await app(service);
    const listed = await instance.inject({ method: 'GET', url: '/v1/notifications?limit=50' });
    expect(listed.statusCode).toBe(200);
    expect(listed.headers['cache-control']).toBe('no-store');
    const badge = await instance.inject({ method: 'GET', url: '/v1/notifications/unread-count' });
    expect(badge.statusCode).toBe(200);
    expect(badge.json()).toEqual({ unreadCount: 104 });
    expect(badge.headers['cache-control']).toBe('no-store');
    expect((await instance.inject({ method: 'GET', url: '/v1/notifications/unread-count?recipientProfileId=other' })).statusCode).toBe(400);
    expect(service.unreadCount).toHaveBeenCalledTimes(1);
    expect(service.list).toHaveBeenCalledTimes(1);
    const marked = await instance.inject({ method: 'POST', url: `/v1/notifications/${notice.id}/read`, payload: {} });
    expect(marked.statusCode).toBe(200);
    expect(marked.headers['cache-control']).toBe('no-store');
    for (const payload of [
      { readAt: '2099-01-01T00:00:00Z' },
      { resolvedAt: null },
      { title: '변조' }
    ]) {
      const response = await instance.inject({ method: 'POST', url: `/v1/notifications/${notice.id}/read`, payload });
      expect(response.statusCode).toBe(400);
      expect(service.markRead).toHaveBeenCalledTimes(1);
    }
    expect((await instance.inject({ method: 'POST', url: `/v1/notifications/${notice.id}/read/extra`, payload: {} })).statusCode).toBe(404);
    expect((await instance.inject({ method: 'GET', url: '/v1/notifications?limit=101' })).statusCode).toBe(400);
    expect((await instance.inject({ method: 'GET', url: '/v1/notifications?cursor=' })).statusCode).toBe(400);
    expect((await instance.inject({ method: 'GET', url: '/v1/notifications?limit=1&limit=2' })).statusCode).toBe(400);
    await instance.close();

    const crossRecipient = await app({
      list: vi.fn(async () => ({ notifications: [], nextCursor: null })),
      unreadCount: vi.fn(async () => ({ unreadCount: 0 })),
      markRead: vi.fn(async () => {
        throw new AppError(404, 'NOTIFICATION_NOT_FOUND', '알림을 찾을 수 없습니다.');
      })
    });
    const hidden = await crossRecipient.inject({
      method: 'POST',
      url: `/v1/notifications/${notice.id}/read`,
      payload: {}
    });
    expect(hidden.statusCode).toBe(404);
    expect(hidden.json().error.code).toBe('NOTIFICATION_NOT_FOUND');
    expect(hidden.headers['cache-control']).toBe('no-store');
    await crossRecipient.close();
  });
});
