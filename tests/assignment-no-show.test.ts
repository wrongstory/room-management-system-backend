import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../src/domain/actor.js';
import { AppError } from '../src/lib/app-error.js';
import { createAssignmentRoutes } from '../src/modules/assignments/assignment.routes.js';
import { SupabaseAssignmentService } from '../src/modules/assignments/assignment.service.js';
import { noShowArgs, noShowFailure, noShowHashInput, noShowReceipt } from '../src/modules/assignments/no-show-cancellation.js';
import { openApiDocument } from '../supabase/functions/_shared/openapi.js';

const target = '20000000-0000-4000-8000-000000000001';
const assignmentId = '30000000-0000-4000-8000-000000000001';
const attemptId = '40000000-0000-4000-8000-000000000001';
const sessionId = '50000000-0000-4000-8000-000000000001';
const admin: Actor = {
  profileId: '60000000-0000-4000-8000-000000000001',
  authUserId: '70000000-0000-4000-8000-000000000001',
  displayName: '관리자', role: 'admin', mustChangePassword: false,
  accessToken: `unit.${Buffer.from(JSON.stringify({ session_id: sessionId })).toString('base64url')}.unit`,
};
const payload = {
  expectedCurrentAssignmentId: assignmentId, expectedAssignmentVersion: 8,
  expectedAttemptId: attemptId, expectedExecutionVersion: 4, reasonCode: 'GUEST_NO_SHOW', confirmed: true,
};
const receipt = { status: 'cancelled', cleaningTargetId: target, assignmentId, attemptId, reasonCode: 'GUEST_NO_SHOW' };
const headers = { 'idempotency-key': 'no-show-test-001' };
const url = `/v1/assignments/${target}/cancel-no-show`;

describe('#720 administrator checkout cleaning cancellation', () => {
  it('requires a single confirmed action and matching nullable attempt pair', () => {
    const args = noShowArgs(payload, target, admin.profileId, sessionId);
    if (!args) throw new Error('Missing execution bound command');
    expect(noShowHashInput(args)).not.toHaveProperty('p_session_id');
    expect(noShowReceipt({ ...receipt, private: 'hidden' }, args)).toEqual(receipt);
    for (const change of [{ status: 'approved' }, { reasonCode: 'OTHER' }, { attemptId: target },
      { assignmentId: attemptId }, { cleaningTargetId: assignmentId }, { attemptId: null }]) {
      expect(noShowReceipt({ ...receipt, ...change }, args)).toBeNull();
    }
    const before = noShowArgs({ ...payload, expectedAttemptId: null, expectedExecutionVersion: null }, target, admin.profileId, sessionId);
    if (!before) throw new Error('Missing prestart command');
    expect(noShowReceipt({ ...receipt, attemptId: null }, before)).toEqual({ ...receipt, attemptId: null });
  });

  it.each([{ confirmed: false }, { confirmed: 'true' }, { reasonCode: 'OTHER' }, { reasonDetail: 'irrelevant' },
    { expectedCurrentAssignmentId: 'bad' }, { expectedAssignmentVersion: 0 }, { expectedAssignmentVersion: 1.1 },
    { expectedAttemptId: null }, { expectedAttemptId: 'bad' }, { expectedExecutionVersion: null },
    { expectedExecutionVersion: 0 }, { expectedExecutionVersion: Number.MAX_SAFE_INTEGER + 1 }])(
    'rejects invalid fields before RPC', change => {
      expect(noShowArgs({ ...payload, ...change }, target, admin.profileId, sessionId)).toBeNull();
    });

  it('binds an authorized session to the current assignment and rejects old maid clients', async () => {
    const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => ({
      data: { ...receipt, private: 'hidden' }, error: null,
    }));
    const service = new SupabaseAssignmentService({ admin: { rpc } } as never);
    const app = Fastify();
    let actor = admin;
    app.decorateRequest('actor');
    app.decorate('authenticate', async request => { request.actor = actor; });
    app.decorate('requirePasswordChanged', async () => {});
    app.decorate('requireAdmin', async request => {
      if (request.actor.role !== 'admin') throw new AppError(403, 'ADMIN_REQUIRED', '관리자만 허용됩니다.');
    });
    app.setErrorHandler((error, _request, reply) => reply.code(error instanceof AppError ? error.statusCode : 400).send({}));
    await app.register(createAssignmentRoutes(service), { prefix: '/v1/assignments' });
    try {
      for (const role of ['maid', 'developer'] as const) {
        actor = { ...admin, role };
        expect((await app.inject({ method: 'POST', url, headers, payload })).statusCode).toBe(403);
        await expect(service.cancelNoShow(actor, target, payload, 'no-show-test-001')).rejects.toMatchObject({ statusCode: 403 });
      }
      actor = admin;
      expect((await app.inject({ method: 'POST', url, payload })).statusCode).toBe(400);
      expect((await app.inject({ method: 'POST', url: `${url}?force=true`, headers, payload })).statusCode).toBe(400);
      expect(rpc).not.toHaveBeenCalled();
      for (let index = 0; index < 2; index++) {
        const response = await app.inject({ method: 'POST', url, headers, payload });
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(receipt);
        expect(response.headers['cache-control']).toBe('no-store');
      }
      expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
      expect(rpc.mock.calls[0]).toEqual(['cancel_no_show_cleaning_assignment', {
        p_actor_profile_id: admin.profileId, p_session_id: sessionId, p_cleaning_target_id: target,
        p_expected_assignment_id: assignmentId, p_expected_assignment_version: 8,
        p_expected_attempt_id: attemptId, p_expected_execution_version: 4,
        p_idempotency_key: 'no-show-test-001', p_request_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
      }]);
    } finally { await app.close(); }
  });

  it('advertises admin only and maps known conflicts without exposing database internals', () => {
    const operation = openApiDocument.paths['/v1/assignments/{cleaningTargetId}/cancel-no-show'].post;
    expect(operation['x-required-roles']).toEqual(['admin']);
    const schemas = openApiDocument.components.schemas;
    expect(schemas.AssignmentCard.required).not.toContain('noShowCancellation');
    expect(schemas.AssignmentCard.properties.noShowCancellation.anyOf).toHaveLength(3);
    expect(schemas.AssignmentNoShowRequest.required).toEqual(Object.keys(payload));
    expect(schemas.AssignmentNoShowReceipt.required).toEqual(Object.keys(receipt));
    for (const code of ['ASSIGNMENT_VERSION_CONFLICT', 'ASSIGNMENT_NO_SHOW_CONFLICT', 'IDEMPOTENCY_KEY_REUSED']) {
      expect(noShowFailure(code).slice(0, 2)).toEqual([409, code]);
    }
    expect(noShowFailure('private details').slice(0, 2)).toEqual([500, 'ASSIGNMENT_NO_SHOW_FAILED']);
  });
});
