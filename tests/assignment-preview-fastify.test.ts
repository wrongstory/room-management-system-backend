import Fastify from 'fastify';
import { ZodError } from 'zod';
import { describe, expect, it, vi } from 'vitest';
import { mixedDatePreviewSnapshot, zeroPreviewSnapshot } from './fixtures/assignment-preview.js';
import { historyTestClient, historyTestPage, zoneHistoryRow } from './fixtures/assignment-zone-history.js';
import { optimizeAssignmentPreview } from '../src/modules/assignments/assignment-preview-core.js';
import type { Actor } from '../src/domain/actor.js';
import { AppError } from '../src/lib/app-error.js';
import {
  createAssignmentDurationPolicyRoutes,
  createAssignmentPreviewRoutes
} from '../src/modules/assignments/assignment-preview.routes.js';
import {
  type AssignmentPreviewService,
  SupabaseAssignmentPreviewService
} from '../src/modules/assignments/assignment-preview.service.js';

const admin: Actor = {
  authUserId: '10000000-0000-4000-8000-000000000001',
  profileId: '20000000-0000-4000-8000-000000000001',
  displayName: '관리자',
  role: 'admin',
  mustChangePassword: false,
  accessToken: 'active-session-token'
};

function today(): string {
  return new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
}

async function appWith(service: AssignmentPreviewService, actor: Actor = admin) {
  const app = Fastify({ logger: false });
  app.decorateRequest('actor');
  app.decorate('authenticate', async (request) => {
    request.actor = actor;
  });
  app.decorate('requirePasswordChanged', async (request) => {
    if (request.actor.mustChangePassword) {
      throw new AppError(403, 'PASSWORD_CHANGE_REQUIRED', '비밀번호 변경이 필요합니다.');
    }
  });
  app.decorate('requireAdmin', async (request) => {
    if (request.actor.role !== 'admin') {
      throw new AppError(403, 'ADMIN_REQUIRED', '관리자만 접근할 수 있습니다.');
    }
  });
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({ error: { code: 'VALIDATION_ERROR' }, requestId: request.id });
    }
    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message },
        requestId: request.id
      });
    }
    return reply.code(500).send({
      error: { code: 'INTERNAL_SERVER_ERROR', message: '서버 오류가 발생했습니다.' },
      requestId: request.id
    });
  });
  await app.register(createAssignmentPreviewRoutes(service), { prefix: '/v1/assignments' });
  await app.register(createAssignmentDurationPolicyRoutes(service), {
    prefix: '/v1/assignment-preview'
  });
  return app;
}

function clientsWithRpc(rpc: (name: string, args: unknown) => Promise<unknown>,
  forAccessToken: (token: string) => unknown = () => ({})) {
  return {
    admin: { rpc },
    publicClient: {},
    forAccessToken
  } as never;
}

describe('assignment preview Fastify parity', () => {
  it('preserves date-qualified fixed slots and terminal reservations with same-snapshot diagnostics', async () => {
    const serviceDate = today();
    const data = mixedDatePreviewSnapshot(serviceDate);
    const before = JSON.stringify(data);
    const rpc = vi.fn(async () => ({ data, error: null }));
    const app = await appWith(new SupabaseAssignmentPreviewService(clientsWithRpc(rpc)));
    try {
      const response = await app.inject({ method: 'POST', url: '/v1/assignments/preview',
        payload: { serviceDate, previewSeed: 'mixed-date-parity' } });
      const body = response.json();
      expect(response.statusCode).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(body).toEqual(await optimizeAssignmentPreview(data, 'mixed-date-parity'));
      expect(body.fixedAssignments).toHaveLength(2);
      expect(body.fixedAssignments.map((row: { proposedSequenceNumber: number }) => row.proposedSequenceNumber))
        .toEqual([1, 1]);
      expect(body.proposedAssignments).toHaveLength(10);
      expect(body.proposedAssignments.filter((row: { serviceDate: string }) => row.serviceDate !== serviceDate))
        .toMatchObject([{ proposedSequenceNumber: 11 }]);
      expect(body.proposedAssignments.filter((row: { serviceDate: string }) => row.serviceDate === serviceDate)
        .map((row: { proposedSequenceNumber: number }) => row.proposedSequenceNumber).sort((a: number, b: number) => a - b))
        .toEqual([21, 22, 23, 24, 25, 26, 27, 28, 29]);
      expect(body.diagnostics).toMatchObject({
        evaluatedAt: data.planningAt, fixedExcludedMaidCount: 0, eligibleMaidCount: 1, fixedExclusions: []
      });
      expect(body.remainingUnassignedTargets).toEqual([]);
      expect(body.blockedTargets).toEqual([]);
      expect(body).not.toHaveProperty('sequenceReservations');
      expect(response.body).not.toContain('private-source-not-for-response');
      expect(JSON.stringify(data)).toBe(before);
      expect(rpc).toHaveBeenCalledTimes(1);
    } finally { await app.close(); }
  });
  it('proposes an overdue target without changing its original window', async () => {
    const serviceDate = today();
    const availableFrom = `${serviceDate}T10:00:00+09:00`;
    const dueAt = `${serviceDate}T11:00:00+09:00`;
    const rpc = vi.fn(async () => ({
      data: {
        serviceDate, planningAt: `${serviceDate}T12:00:00+09:00`,
        maids: [{ maidProfileId: 'maid-one', maidDisplayName: '메이드', role: 'maid',
          status: 'active', availabilityVersion: 1, available: true }],
        targets: [{
          cleaningTargetId: 'overdue', roomId: 'room-one', roomNumber: '101',
          roomTypeCode: 'standard', elevatorZone: 'A', feeSnapshot: 16000,
          availableFrom, dueAt, serviceDate, status: 'unassigned', assignmentVersion: 1,
          source: 'manual_room_request', cleaningKind: 'additional',
          domainIdentity: { sourceId: 'overdue', roomReservations: [] },
          blockedReason: null, recleanMaidProfileId: null, currentAssignment: null, activeAttempt: null
        }]
      }, error: null
    }));
    const app = await appWith(new SupabaseAssignmentPreviewService(clientsWithRpc(rpc)));
    try {
      const response = await app.inject({ method: 'POST', url: '/v1/assignments/preview',
        payload: { serviceDate, previewSeed: 'overdue' } });
      expect(response.statusCode).toBe(200);
      expect(response.json().proposedAssignments).toMatchObject([{
        cleaningTargetId: 'overdue', availableFrom, dueAt, serviceDate
      }]);
      expect(response.json().blockedTargets).toEqual([]);
    } finally { await app.close(); }
  });
  it('returns same-snapshot diagnostics for 12 remaining targets with one readonly RPC', async () => {
    const serviceDate = today();
    const data = zeroPreviewSnapshot(serviceDate);
    const rpc = vi.fn(async () => ({ data, error: null }));
    const app = await appWith(new SupabaseAssignmentPreviewService(clientsWithRpc(rpc)));
    const response = await app.inject({
      method: 'POST', url: '/v1/assignments/preview',
      payload: { serviceDate, previewSeed: 'diagnostic-parity' }
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual(await optimizeAssignmentPreview(data, 'diagnostic-parity'));
    expect(response.json().diagnostics).toMatchObject({
      activeMaidCount: 1, submittedAvailabilityMaidCount: 0, eligibleMaidCount: 0
    });
    expect(response.json().remainingUnassignedTargets).toHaveLength(12);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('get_assignment_preview_snapshot', {
      p_actor_profile_id: admin.profileId, p_service_date: serviceDate
    });
    await app.close();
  });

  it('uses the shared retired-policy optimizer and camel-to-snake RPC arguments', async () => {
    const serviceDate = today();
    const rpc = vi.fn(async (name: string) => {
      expect(name).toBe('get_assignment_preview_snapshot');
      return {
        data: {
          serviceDate,
          planningAt: new Date().toISOString(),
          durationPolicy: null,
          durationPolicyStatus: 'retired',
          durationPolicyRequired: false,
          maids: [],
          targets: []
        },
        error: null
      };
    });
    const app = await appWith(new SupabaseAssignmentPreviewService(clientsWithRpc(rpc)));
    const response = await app.inject({
      method: 'POST',
      url: '/v1/assignments/preview',
      payload: { serviceDate, previewSeed: 'fastify-seed' }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      serviceDate,
      previewSeed: 'fastify-seed',
      decisionReady: true,
      durationPolicy: null,
      durationPolicyStatus: 'retired',
      durationPolicyRequired: false
    });
    expect(rpc).toHaveBeenCalledWith('get_assignment_preview_snapshot', {
      p_actor_profile_id: admin.profileId,
      p_service_date: serviceDate
    });
    await app.close();
  });

  it('offers a later sequence when the sole available maid is already cleaning', async () => {
    const serviceDate = today();
    const availableFrom = `${serviceDate}T11:00:00+09:00`;
    const rpc = vi.fn(async () => ({
      data: {
        serviceDate,
        planningAt: `${serviceDate}T09:00:00+09:00`,
        maids: [{
          maidProfileId: 'maid-one',
          maidDisplayName: '메이드',
          role: 'maid',
          status: 'active',
          availabilityVersion: 1,
          available: true
        }],
        targets: [
          {
            cleaningTargetId: 'running', roomId: 'room-one', roomNumber: '101',
            roomTypeCode: 'standard', elevatorZone: 'A', feeSnapshot: 16000,
            availableFrom, dueAt: null, serviceDate, status: 'in_progress',
            assignmentVersion: 1, source: 'manual_room_request', cleaningKind: 'additional',
            domainIdentity: { sourceId: 'running', roomReservations: [] },
            blockedReason: null, recleanMaidProfileId: null,
            currentAssignment: {
              assignmentId: 'assignment-one', maidProfileId: 'maid-one',
              sequenceNumber: 2, revision: 1, serviceDate, availableFrom,
              dueAt: null, targetAssignmentVersion: 1
            },
            activeAttempt: {
              attemptId: 'attempt-one', maidProfileId: 'maid-one',
              status: 'in_progress', startedAt: availableFrom, endedAt: null
            }
          },
          {
            cleaningTargetId: 'later', roomId: 'room-two', roomNumber: '102',
            roomTypeCode: 'standard', elevatorZone: 'A', feeSnapshot: 16000,
            availableFrom, dueAt: null, serviceDate, status: 'unassigned',
            assignmentVersion: 1, source: 'manual_room_request', cleaningKind: 'additional',
            domainIdentity: { sourceId: 'later', roomReservations: [] },
            blockedReason: null, recleanMaidProfileId: null,
            currentAssignment: null, activeAttempt: null
          }
        ]
      },
      error: null
    }));
    const app = await appWith(new SupabaseAssignmentPreviewService(clientsWithRpc(rpc)));
    const response = await app.inject({
      method: 'POST', url: '/v1/assignments/preview', payload: { serviceDate }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().fixedAssignments).toMatchObject([{
      cleaningTargetId: 'running', proposedSequenceNumber: 2
    }]);
    expect(response.json().proposedAssignments).toMatchObject([{
      cleaningTargetId: 'later', maidProfileId: 'maid-one', proposedSequenceNumber: 3
    }]);
    await app.close();
  });

  it('keeps the historical GET envelope and blocks the retired POST with stable 410', async () => {
    const historical = {
      id: '30000000-0000-4000-8000-000000000001',
      version: 2,
      status: 'confirmed',
      standardMinutes: 55,
      premiumMinutes: 65,
      oceanPremiumMinutes: 70,
      oceanFamilyMinutes: 80,
      createdAt: '2026-09-01T00:00:00Z',
      confirmedAt: '2026-09-01T00:00:01Z'
    };
    const rpc = vi.fn(async () => ({ data: historical, error: null }));
    const app = await appWith(new SupabaseAssignmentPreviewService(clientsWithRpc(rpc)));

    const read = await app.inject({
      method: 'GET',
      url: '/v1/assignment-preview/duration-policy'
    });
    const retired = await app.inject({
      method: 'POST',
      url: '/v1/assignment-preview/duration-policy',
      payload: { expectedVersion: 2, standardMinutes: 1 }
    });

    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual({ durationPolicy: historical });
    expect(rpc).toHaveBeenCalledWith('get_assignment_duration_policy', {
      p_actor_profile_id: admin.profileId
    });
    expect(retired.statusCode).toBe(410);
    expect(retired.json().error.code).toBe('ASSIGNMENT_DURATION_POLICY_RETIRED');
    expect(rpc).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('preserves auth, password and exact-admin gates before all three operations', async () => {
    const service: AssignmentPreviewService = {
      preview: vi.fn(),
      durationPolicy: vi.fn()
    };
    const changing = await appWith(service, { ...admin, mustChangePassword: true });
    const passwordBlocked = await changing.inject({
      method: 'POST',
      url: '/v1/assignments/preview',
      payload: { serviceDate: today() }
    });
    expect(passwordBlocked.statusCode).toBe(403);
    expect(passwordBlocked.headers['cache-control']).toBe('no-store');
    expect(passwordBlocked.json().error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    await changing.close();

    const maid = await appWith(service, { ...admin, role: 'maid' });
    for (const request of [
      { method: 'POST' as const, url: '/v1/assignments/preview', payload: { serviceDate: today() } },
      { method: 'GET' as const, url: '/v1/assignment-preview/duration-policy' },
      { method: 'POST' as const, url: '/v1/assignment-preview/duration-policy', payload: {} }
    ]) {
      const response = await maid.inject(request);
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('ADMIN_REQUIRED');
    }
    expect(service.preview).not.toHaveBeenCalled();
    expect(service.durationPolicy).not.toHaveBeenCalled();
    await maid.close();
  });

  it('rejects alias/extra input and redacts unknown database errors', async () => {
    const serviceDate = today();
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'postgres secret detail' } }));
    const app = await appWith(new SupabaseAssignmentPreviewService(clientsWithRpc(rpc)));

    const alias = await app.inject({
      method: 'POST',
      url: '/v1/assignments/preview',
      payload: { service_date: serviceDate }
    });
    const extra = await app.inject({
      method: 'POST',
      url: '/v1/assignments/preview',
      payload: { serviceDate, durationMinutes: 55 }
    });
    const leaked = await app.inject({
      method: 'POST',
      url: '/v1/assignments/preview',
      payload: { serviceDate }
    });
    const query = await app.inject({
      method: 'GET',
      url: '/v1/assignment-preview/duration-policy?raw=true'
    });

    expect(alias.statusCode).toBe(400);
    expect(extra.statusCode).toBe(400);
    expect(leaked.statusCode).toBe(500);
    expect(leaked.json().error).toEqual({
      code: 'ASSIGNMENT_PREVIEW_FAILED',
      message: '배정 미리보기를 처리하지 못했습니다.'
    });
    expect(JSON.stringify(leaked.json())).not.toContain('postgres secret detail');
    expect(query.statusCode).toBe(400);
    await app.close();
  });
});

it('prioritizes route, fee or room count on the same six-room preview', async () => {
  const serviceDate = today();
  const base = zeroPreviewSnapshot(serviceDate);
  const maids = ['a', 'b'].map(maidProfileId => ({
    ...base.maids[0], maidProfileId, available: true, availabilityVersion: 1
  }));
  const targets = [1000, 5000, 1000, 3000, 4000, 4000].map((feeSnapshot, i) => ({
    ...base.targets[i], feeSnapshot, elevatorZone: i < 2 ? 'A' : 'B'
  }));
  const rpc = vi.fn(async () => ({ data: { ...base, maids, targets }, error: null }));
  const app = await appWith(new SupabaseAssignmentPreviewService(clientsWithRpc(rpc)));
  const preview = (strategy?: string) => app.inject({ method: 'POST', url: '/v1/assignments/preview',
    payload: { serviceDate, previewSeed: 'strategy', strategy } });
  try {
    const legacy = (await preview()).json();
    expect((await preview('proximity')).json()).toEqual(legacy);
    const fee = (await preview('fee_balance')).json();
    const count = (await preview('room_count_balance')).json();
    const summary = (result: typeof legacy) => result.maidSummaries.map(
      (maid: { proposedCount: number; totalFee: number }) => [maid.proposedCount, maid.totalFee]);
    expect(summary(legacy)).toEqual([[4, 10000], [2, 8000]]);
    expect(summary(fee)).toEqual([[4, 9000], [2, 9000]]);
    expect(summary(count)).toEqual([[3, 7000], [3, 11000]]);
    expect(new Set([legacy.inputFingerprint, fee.inputFingerprint, count.inputFingerprint]).size).toBe(3);
    expect((await preview('unknown')).statusCode).toBe(400);
    expect(rpc).toHaveBeenCalledTimes(4);
  } finally { await app.close(); }
});

it('uses the authorized snapshot and token-scoped history for the balanced preview only', async () => {
  const serviceDate = today();
  const data = mixedDatePreviewSnapshot(serviceDate);
  const [maid] = data.maids;
  if (!maid) throw new Error('Missing synthetic candidate');
  const first = maid.maidProfileId;
  const second = '20000000-0000-4000-8000-000000000003';
  data.maids.push({ ...maid, maidProfileId: second });
  const at = new Date(Date.parse(`${serviceDate}T00:00:00+09:00`) - 1000).toISOString();
  const rows = [zoneHistoryRow('1', first, at, 'A'), zoneHistoryRow('2', first, at, 'C')];
  const read = vi.fn(() => historyTestPage(rows, 2));
  const scoped = vi.fn(() => historyTestClient(read));
  const rpc = vi.fn(async () => ({ data, error: null as null | { message: string } }));
  const app = await appWith(new SupabaseAssignmentPreviewService(clientsWithRpc(rpc, scoped)));
  const preview = (strategy: string) => app.inject({ method: 'POST', url: '/v1/assignments/preview',
    payload: { serviceDate, previewSeed: 'zone-contract', strategy } });
  try {
    const response = await preview('balanced_zone_fee');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(await optimizeAssignmentPreview(data, 'zone-contract', 'balanced_zone_fee',
      new Map([[first, 1], [second, 0]])));
    expect(scoped).toHaveBeenCalledWith(admin.accessToken);
    await preview('proximity');
    expect(scoped).toHaveBeenCalledTimes(1);
    rpc.mockResolvedValueOnce({ data, error: { message: 'ADMIN_REQUIRED' } });
    expect((await preview('balanced_zone_fee')).statusCode).toBe(403);
    expect(scoped).toHaveBeenCalledTimes(1);
    read.mockImplementationOnce(() => Response.json({ message: 'private history reason' }, { status: 403 }));
    const unavailable = await preview('balanced_zone_fee');
    expect(unavailable.statusCode).toBe(500);
    expect(unavailable.json().error.code).toBe('ASSIGNMENT_PREVIEW_FAILED');
    expect(unavailable.body).not.toContain('private history reason');
  } finally { await app.close(); }
});
