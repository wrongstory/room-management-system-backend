import Fastify from 'fastify';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Actor } from '../src/domain/actor.js';
import { AppError } from '../src/lib/app-error.js';
import { createSubmissionRoutes, type AuthenticateLimitedSubmission } from '../src/modules/submissions/submission.routes.js';
import { submissionDatabaseError, SupabaseSubmissionService, type SubmissionActor, type SubmissionService } from '../src/modules/submissions/submission.service.js';
import type { SupabaseClients } from '../src/lib/supabase.js';

const id = (n: number) => `92000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const actor = (role: Actor['role']): Actor => ({ authUserId: id(90), profileId: id(91), displayName: role, role, mustChangePassword: false, accessToken: 'transient-test-token' });

describe('session-bound submission service', () => {
  function setup(code?: string) {
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const clients = { admin: { rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return { data: { id: id(3), attemptId: id(2), version: 1, sessionId: 'private', pin: 'private' }, error: code ? { message: code } : null };
    } } } as unknown as SupabaseClients;
    return { calls, service: new SupabaseSubmissionService(clients, 'inspection-cursor-secret-tests-1234567') };
  }
  it('uses only the session-bound wrapper for both active bearer and dedicated limited identity with exact args', async () => {
    const { calls, service } = setup();
    const sessionId = id(92);
    const accessToken = `header.${Buffer.from(JSON.stringify({ session_id: sessionId })).toString('base64url')}.signature`;
    for (const identity of [{ ...actor('maid'), accessToken }, { profileId: id(91), role: 'maid' as const, mustChangePassword: false, sessionId }]) {
      expect(await service.create(identity, id(2), id(3), 0, 4, 'submit-session-01')).toEqual({ id: id(3), attemptId: id(2), version: 1 });
    }
    const p_request_hash = createHash('sha256').update(JSON.stringify({ actorProfileId: id(91), attemptId: id(2), candleCount: 4, clientSubmissionId: id(3), expectedRevision: 0 })).digest('hex');
    expect(calls).toEqual(Array.from({ length: 2 }, () => ({ name: 'complete_cleaning_submission_with_session', args: {
      p_actor_profile_id: id(91), p_session_id: sessionId, p_attempt_id: id(2), p_client_submission_id: id(3), p_expected_revision: 0,
      p_candle_count: 4, p_idempotency_key: 'submit-session-01', p_request_hash,
    } })));
  });
  it('missing or malformed session never invokes an unbound compatibility RPC', async () => {
    for (const identity of [{ ...actor('maid') }, { ...actor('maid'), sessionId: 'invalid' }, { profileId: id(91), role: 'maid' as const, mustChangePassword: false }]) {
      const { calls, service } = setup();
      await expect(service.create(identity, id(2), id(3), 0, 0, 'submit-session-01')).rejects.toMatchObject({ statusCode: 401, code: 'INVALID_ACCESS_TOKEN' });
      expect(calls).toEqual([]);
    }
  });
  it.each([['SESSION_REVOKED', 401], ['PASSWORD_CHANGE_REQUIRED', 403], ['CAPABILITY_ACCESS_REQUIRED', 403]] as const)('preserves transaction revalidation %s', async (code, statusCode) => {
    const { service, calls } = setup(code);
    await expect(service.create({ ...actor('maid'), sessionId: id(92) }, id(2), id(3), 0, 0, 'submit-session-01')).rejects.toMatchObject({ code, statusCode });
    expect(calls).toHaveLength(1); expect(calls[0]?.name).toBe('complete_cleaning_submission_with_session');
  });
});

function service(calls: string[]): SubmissionService {
  return {
    async historyCommand(_actor, action) { calls.push(action); return { submissionId: id(3) }; },
    async reportIssue() { calls.push('issue'); return { id: id(1), attemptId: id(2), evidenceCount: 1 }; },
    async reportBomb() { calls.push('report'); return { id: id(1), attemptId: id(2), evidenceCount: 1 }; },
    async create() { calls.push('submit'); return { id: id(3), attemptId: id(2), version: 1 }; },
    async list(_actor, attemptId) { calls.push(attemptId ? 'history' : 'queue'); return []; },
    async listPending() { calls.push('queue'); return { submissions: [], hasMore: false, nextCursor: null }; },
    async detail() { calls.push('detail'); return { id: id(3) }; },
    async decideBomb() { calls.push('bomb-decision'); return { id: id(4) }; },
    async decide(_actor, _submissionId, decision) { calls.push(decision); return { decision }; }
  };
}

async function appFor(
  initial: Actor,
  calls: string[],
  limited?: AuthenticateLimitedSubmission,
  submissionService: SubmissionService = service(calls)
) {
  let current = initial;
  const app = Fastify({ logger: false });
  app.decorateRequest('actor');
  app.decorate('authenticate', async (request) => { request.actor = current; });
  app.decorate('requirePasswordChanged', async (request) => {
    if (request.actor.mustChangePassword) throw new AppError(403, 'PASSWORD_CHANGE_REQUIRED', '비밀번호 변경 필요');
  });
  app.decorate('requireAdmin', async (request) => {
    if (request.actor.role !== 'admin') throw new AppError(403, 'ADMIN_REQUIRED', '관리자 필요');
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof AppError) return reply.code(error.statusCode).send({ error: { code: error.code } });
    if (error && typeof error === 'object' && 'issues' in error) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR' } });
    return reply.code(500).send({ error: { code: 'INTERNAL_SERVER_ERROR' } });
  });
  await app.register(createSubmissionRoutes(submissionService, limited));
  return { app, setActor: (value: Actor) => { current = value; } };
}

describe('Fastify submission/review parity', () => {
  it.each([
    ['CLEANING_REVISION_ACCESS_REQUIRED', 403], ['CLEANING_REVISION_CLOSED', 409],
    ['SUBMISSION_VERSION_CONFLICT', 409], ['INVALID_CLEANING_REVISION', 400],
    ['PHOTO_EVIDENCE_INCOMPLETE', 409], ['CLEANING_PAY_STALE', 409],
    ['CLEANING_BONUS_UNAVAILABLE', 409], ['PAYROLL_SOURCE_PAYMENT_UNCERTAIN', 409],
    ['IDEMPOTENCY_KEY_REUSED', 409]
  ] as const)('keeps the history command failure %s actionable', (code, statusCode) => {
    expect(submissionDatabaseError({ message: code })).toMatchObject({ code, statusCode });
  });
  it('binds whole revisions and pay adjustments to active sessions, revisions and stable receipt hashes', async () => {
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const completion = { revision: 2, editableUntil: '2026-12-21T00:00:00+09:00', canEdit: true, bombReported: true };
    const pay = { currentAmount: 18000, bonusAmount: 2000, bonusStatus: 'confirmed', payRevision: 1 };
    const adjustment = { submissionId: id(3), kind: 'bomb_bonus', revision: 2, previousAmount: 16000,
      delta: 2000, adjustmentId: id(10), availableWeekStart: '2026-12-14', ...pay };
    const rpc = async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      const record = name === 'revise_completed_cleaning' ? { submissionId: id(3), ...completion }
        : name === 'adjust_cleaning_submission_pay' ? adjustment : { id: id(3), completion, pay };
      return { data: { ...record, privateField: 'filtered' }, error: null };
    };
    const backend = new SupabaseSubmissionService({ admin: { rpc } } as unknown as SupabaseClients, 'inspection-cursor-secret-tests-1234567');
    const accessToken = `header.${Buffer.from(JSON.stringify({ session_id: id(92) })).toString('base64url')}.signature`;
    const maid = { ...actor('maid'), accessToken };
    const { app, setActor } = await appFor(maid, [], async () => { throw new Error('limited session used'); }, backend);
    const command = (path: string, payload: Record<string, unknown>, key = 'cleaning-history-01') => app.inject({
      method: 'POST', url: `/v1/cleaning-history/${id(3)}/${path}`, headers: { 'idempotency-key': key }, payload
    });
    const changes = {
      photoIds: [id(7)], candleCount: 0, roomIssues: [{ memo: '메모', evidencePhotoIds: [] }],
      bombReport: { memo: '청소 필요', evidencePhotoIds: [id(8)] }
    };
    const revision = { expectedRevision: 1, changes };
    const payment = { expectedRevision: 2, expectedPayRevision: 0, expectedAmount: 16000, kind: 'bomb_bonus', amount: 2000, reason: ' 추가 청소 ' };
    try {
      expect((await command('pay-adjustments', payment)).statusCode).toBe(403);
      expect((await command('revisions', revision, '')).statusCode).toBe(400);
      expect((await command('revisions?other=1', revision)).statusCode).toBe(400);
      for (const next of [
        { photoIds: [] }, { photoIds: [id(8)] }, { candleCount: -1 }, { extra: 'other' },
        { roomIssues: [{ memo: '  ', evidencePhotoIds: [] }] },
        { roomIssues: [{ memo: '1', evidencePhotoIds: Array.from({ length: 10 }, (_, i) => id(i + 40)) },
          { memo: '2', evidencePhotoIds: [id(55)] }] },
        { bombReport: { memo: 'no proof', evidencePhotoIds: [] } }
      ]) {
        const response = await command('revisions', { ...revision, changes: { ...changes, ...next } });
        expect(response.statusCode).toBe(400);
        expect(response.json().error.code).toBe('INVALID_CLEANING_REVISION');
      }
      expect(calls).toHaveLength(0);
      for (const payload of [revision, { changes, expectedRevision: 1 }]) {
        expect((await command('revisions', payload)).json()).toEqual({ submissionId: id(3), ...completion });
      }
      expect(calls[0]).toEqual(calls[1]);
      expect(calls[0]).toMatchObject({ name: 'revise_completed_cleaning', args: {
        p_actor_profile_id: maid.profileId, p_session_id: id(92), p_submission_id: id(3), p_expected_revision: 1,
        p_idempotency_key: 'cleaning-history-01', p_changes: changes, p_request_hash: expect.stringMatching(/^[a-f0-9]{64}$/)
      } });
      setActor({ ...actor('admin'), accessToken });
      expect((await command('revisions', revision)).statusCode).toBe(403);
      for (const next of [
        { expectedPayRevision: undefined }, { expectedPayRevision: -1 }, { amount: 1.2 }, { expectedAmount: 2147483648 },
        { kind: 'unknown' }, { reason: '   ' }, { reason: '사유\n기록' }, { reason: 'x'.repeat(201) }, { actorProfileId: id(7) }
      ]) {
        expect((await command('pay-adjustments', { ...payment, ...next })).statusCode).toBe(400);
      }
      expect(calls).toHaveLength(2);
      expect((await command('pay-adjustments', payment)).json()).toEqual(adjustment);
      expect(calls[2]).toMatchObject({ name: 'adjust_cleaning_submission_pay', args: {
        p_session_id: id(92), p_submission_id: id(3), p_expected_revision: 2, p_expected_pay_revision: 0,
        p_expected_amount: 16000, p_amount: 2000, p_kind: 'bomb_bonus', p_reason: '추가 청소'
      } });
      await command('pay-adjustments', { ...payment, expectedPayRevision: 1 });
      expect(calls[3]?.args.p_request_hash).not.toEqual(calls[2]?.args.p_request_hash);
      expect(await backend.create(maid, id(2), id(3), 0, 0, 'submit-history-01')).toEqual({ id: id(3), completion, pay });
    } finally { await app.close(); }
  });
  it('binds the normalized rejection text to the same command and preserves code-only retry hashes', async () => {
    const calls: Record<string, unknown>[] = [];
    const rpc = async (name: string, args: Record<string, unknown>) => {
      expect(name).toBe('reject_cleaning_submission');
      calls.push(args);
      return { data: { reasonText: args.p_reason_text ?? null, recleanTargetId: id(9), recleanAssignmentId: null,
        recleanAssignmentBlockReason: 'RECLEAN_ORIGINAL_MAID_UNAVAILABLE', hidden: 'private' }, error: null };
    };
    const backend = new SupabaseSubmissionService({ admin: { rpc } } as unknown as SupabaseClients, 'inspection-cursor-secret-tests-1234567');
    const { app, setActor } = await appFor(actor('admin'), [], undefined, backend);
    const reject = (body: Record<string, unknown>, decision = 'reject') => app.inject({
      method: 'POST', url: `/v1/inspections/${id(3)}/${decision}`, headers: { 'idempotency-key': 'review-retry-01' }, payload: body
    });
    const reasonCode = 'QUALITY_REWORK';
    const text = '창틀의  먼지를\r\n다시 닦아 주세요 🧽';
    try {
      for (const input of [` \t${text}\n`, text]) {
        const result = await reject({ reasonCode, reasonText: input });
        expect(result.statusCode).toBe(200);
        expect(result.json()).toEqual({ inspection: { reasonText: text, recleanTargetId: id(9),
          recleanAssignmentId: null, recleanAssignmentBlockReason: 'RECLEAN_ORIGINAL_MAID_UNAVAILABLE' } });
      }
      expect(calls[0]).toEqual(calls[1]);
      expect(calls[0]?.p_reason_text).toBe(text);
      expect((await reject({ reasonCode, reasonText: '🧽'.repeat(500) })).statusCode).toBe(200);
      expect(calls[2]?.p_request_hash).not.toBe(calls[0]?.p_request_hash);
      expect((await reject({ reasonCode })).json().inspection.reasonText).toBeNull();
      expect(calls[3]).not.toHaveProperty('p_reason_text');
      const legacyHash = createHash('sha256').update(JSON.stringify({
        actorProfileId: id(91), decision: 'reject', reasonCode, submissionId: id(3)
      })).digest('hex');
      expect(calls[3]?.p_request_hash).toBe(legacyHash);
      for (const reasonText of [null, 42, '  \t\n ', '', '🧽'.repeat(501), 'a\u0000', '\ud800']) {
        expect((await reject({ reasonCode, reasonText })).statusCode).toBe(400);
      }
      expect((await reject({ reasonCode: 'QUALITY_OK', reasonText: text }, 'approve')).statusCode).toBe(400);
      setActor(actor('maid'));
      expect((await reject({ reasonCode, reasonText: text })).statusCode).toBe(403);
      expect(calls).toHaveLength(4);
    } finally { await app.close(); }
  });
  it('keeps room issue reports separate, maid-only and bounded to ten images', async () => {
    const calls: string[] = [];
    const { app, setActor } = await appFor(actor('maid'), calls);
    const url = `/v1/attempts/${id(2)}/room-issues`;
    const payload = { memo: 'QA issue', evidencePhotoIds: [id(8)] };
    const headers = { 'idempotency-key': 'issue-qa-key' };
    expect((await app.inject({ method: 'POST', url, headers, payload })).statusCode).toBe(201);
    expect(calls).toEqual(['issue']);
    expect((await app.inject({ method: 'POST', url, headers, payload: { ...payload, evidencePhotoIds: Array.from({length: 11}, (_, n) => id(n + 10)) } })).statusCode).toBe(400);
    setActor(actor('admin'));
    expect((await app.inject({ method: 'POST', url, headers, payload })).statusCode).toBe(403);
    await app.close();
  });
  it('maps a prepared purge barrier to the stable conflict contract', () => {
    expect(submissionDatabaseError({ message: 'PHOTO_RETENTION_DELETE_PREPARED' }))
      .toMatchObject({ statusCode: 409, code: 'PHOTO_RETENTION_DELETE_PREPARED' });
  });
  it('keeps the original rejection text in detail and scoped attempts, and out of the inspection queue', async () => {
    const row = { id: id(3), inspectionReasonText: '세면대 물때를\n다시 닦아 주세요.' };
    const legacy = { id: id(4), inspectionReasonText: null };
    const clients = { admin: { rpc: async (name: string) => {
      if (name === 'get_cleaning_submission') return { data: row };
      if (name === 'list_cleaning_submissions') return { data: [row, legacy] };
      if (name === 'list_cleaning_inspections_page') return { data: { submissions: [row], hasMore: false } };
      throw new Error('Unexpected RPC');
    } } } as unknown as SupabaseClients;
    const service = new SupabaseSubmissionService(clients, 'inspection-cursor-secret-tests-1234567');
    const accessToken = `header.${Buffer.from(JSON.stringify({ session_id: id(92) })).toString('base64url')}.signature`;
    const administrator = { ...actor('admin'), accessToken };

    expect(await service.detail(administrator, row.id)).toEqual(row);
    expect(await service.list(actor('maid'), id(2))).toEqual([row, legacy]);
    expect((await service.listPending(administrator, {})).submissions).toEqual([{ id: row.id }]);
  });
  it('allowlists nested bomb detail fields instead of exposing raw RPC state', async () => {
    const clients = {
      admin: {
        rpc: async () => ({
          error: null,
          data: {
            id: id(3),
            attemptId: id(2),
            status: 'submitted',
            requestHash: 'must-not-leak',
            bombReport: {
              id: id(4),
              attemptId: id(2),
              memo: '검수용 메모',
              evidenceCount: 1,
              evidencePhotoIds: [id(8)],
              reportedAt: '2026-09-09T00:00:00Z',
              providerLocator: 'must-not-leak',
              sha256: 'must-not-leak',
              before_state: { secret: true }
            },
            photos: [{
              photoId: id(8),
              targetPhotoSlotId: id(9),
              slotKey: 'proof',
              label: '완료 증빙',
              displayOrder: 0,
              required: true,
              photoVersion: 1,
              providerLocator: 'must-not-leak',
              sha256: 'must-not-leak',
              requestHash: 'must-not-leak'
            }],
            reviewContext: {
              cleaningTargetId: id(5),
              cleaningKind: 'additional',
              roomNumber: '101',
              serviceDate: '2026-09-09',
              maidProfileId: id(6),
              pin: 'must-not-leak',
              guestName: 'must-not-leak'
            }
          }
        })
      }
    } as unknown as SupabaseClients;
    const result = await new SupabaseSubmissionService(
      clients,
      'inspection-cursor-secret-tests-1234567'
    ).detail(actor('admin'), id(3));
    expect(result).toEqual({
      id: id(3),
      attemptId: id(2),
      status: 'submitted',
      bombReport: {
        id: id(4),
        attemptId: id(2),
        memo: '검수용 메모',
        evidenceCount: 1,
        evidencePhotoIds: [id(8)],
        reportedAt: '2026-09-09T00:00:00Z'
      },
      photos: [{
        photoId: id(8),
        targetPhotoSlotId: id(9),
        slotKey: 'proof',
        label: '완료 증빙',
        displayOrder: 0,
        required: true,
        photoVersion: 1
      }],
      reviewContext: {
        cleaningTargetId: id(5),
        cleaningKind: 'additional',
        roomNumber: '101',
        serviceDate: '2026-09-09',
        maidProfileId: id(6)
      }
    });
    expect(JSON.stringify(result)).not.toMatch(/requestHash|providerLocator|sha256|before_state|secret|pin|guestName/);
  });

  it('separates exact maid and business-admin route capabilities', async () => {
    const calls: string[] = [];
    const { app, setActor } = await appFor(actor('maid'), calls);
    try {
      const report = await app.inject({ method: 'POST', url: `/v1/attempts/${id(2)}/bomb-room-reports`, headers: { 'idempotency-key': 'bomb-key-01' }, payload: { evidencePhotoIds: [id(8)], memo: '합성 신고' } });
      expect(report.statusCode).toBe(201);
      const queue = await app.inject({ method: 'GET', url: '/v1/inspections' });
      expect(queue.statusCode).toBe(403);
      setActor(actor('admin'));
      const adminReport = await app.inject({ method: 'POST', url: `/v1/attempts/${id(2)}/bomb-room-reports`, headers: { 'idempotency-key': 'bomb-key-02' }, payload: { evidencePhotoIds: [id(8)], memo: '합성 신고' } });
      expect(adminReport.statusCode).toBe(403);
      const adminQueue = await app.inject({ method: 'GET', url: '/v1/inspections' });
      expect(adminQueue.statusCode).toBe(200);
      setActor(actor('developer'));
      expect((await app.inject({ method: 'GET', url: '/v1/inspections' })).statusCode).toBe(403);
      expect(calls).toEqual(['report', 'queue']);
    } finally { await app.close(); }
  });

  it('enforces source-controlled decision/reason pairs and exact paths', async () => {
    const calls: string[] = [];
    const { app } = await appFor(actor('admin'), calls);
    try {
      const arbitrary = await app.inject({ method: 'POST', url: `/v1/inspections/${id(3)}/approve`, headers: { 'idempotency-key': 'review-key-01' }, payload: { reasonCode: 'ARBITRARY_VALID_CODE' } });
      expect(arbitrary.statusCode).toBe(400);
      const wrongPair = await app.inject({ method: 'POST', url: `/v1/inspections/${id(3)}/bomb-room-decision`, headers: { 'idempotency-key': 'review-key-02' }, payload: { decision: 'approved', reasonCode: 'BOMB_NOT_CONFIRMED' } });
      expect(wrongPair.statusCode).toBe(400);
      const approved = await app.inject({ method: 'POST', url: `/v1/inspections/${id(3)}/approve`, headers: { 'idempotency-key': 'review-key-03' }, payload: { reasonCode: 'QUALITY_OK' } });
      expect(approved.statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: `/v1/inspections/${id(3)}/approve` })).statusCode).toBe(404);
      expect(calls).toEqual(['approve']);
    } finally { await app.close(); }
  });

  it('accepts only bounded inspection pagination queries and applies no-store', async () => {
    const calls: string[] = [];
    const inputs: unknown[] = [];
    const paginationService = service(calls);
    paginationService.listPending = async (_actor, input) => {
      calls.push('queue');
      inputs.push(input);
      return { submissions: [], hasMore: false, nextCursor: null };
    };
    const { app } = await appFor(actor('admin'), calls, undefined, paginationService);
    try {
      const page = await app.inject({ method: 'GET', url: '/v1/inspections?limit=25' });
      expect(page.statusCode).toBe(200);
      expect(page.headers['cache-control']).toBe('no-store');
      expect(inputs).toEqual([{ limit: 25 }]);
      for (const url of [
        '/v1/inspections?cursor=',
        '/v1/inspections?limit=101',
        '/v1/inspections?limit=1&limit=2',
        '/v1/inspections?unknown=1'
      ]) {
        expect((await app.inject({ method: 'GET', url })).statusCode).toBe(400);
      }
      expect(calls).toEqual(['queue']);
    } finally { await app.close(); }
  });

  it('rejects whitespace-only bomb memos and query aliases before service calls', async () => {
    const calls: string[] = [];
    const { app } = await appFor(actor('maid'), calls);
    try {
      const whitespace = await app.inject({ method: 'POST', url: `/v1/attempts/${id(2)}/bomb-room-reports`, headers: { 'idempotency-key': 'bomb-key-03' }, payload: { evidencePhotoIds: [id(8)], memo: '   ' } });
      expect(whitespace.statusCode).toBe(400);
      const queryAlias = await app.inject({ method: 'POST', url: `/v1/attempts/${id(2)}/submissions?unsafe=1`, headers: { 'idempotency-key': 'submit-key-01' }, payload: { clientSubmissionId: id(10), expectedRevision: 0, candleCount: 0 } });
      expect(queryAlias.statusCode).toBe(400);
      const oversized = await app.inject({ method: 'POST', url: `/v1/attempts/${id(2)}/submissions`,
        headers: { 'idempotency-key': 'submit-key-02' },
        payload: { clientSubmissionId: id(10), expectedRevision: 0, candleCount: 2147483648 } });
      expect(oversized.statusCode).toBe(400);
      expect(calls).toEqual([]);
    } finally { await app.close(); }
  });

  it('uses the limited upload_submit identity only for submission and keeps capability denial stable', async () => {
    const calls: string[] = [];
    const uploadOnly: SubmissionActor = { profileId: id(92), role: 'maid', mustChangePassword: false };
    const { app } = await appFor(actor('admin'), calls, async () => uploadOnly);
    try {
      const response = await app.inject({ method: 'POST', url: `/v1/attempts/${id(2)}/submissions`, headers: { 'idempotency-key': 'limited-submit-01' }, payload: { clientSubmissionId: id(10), expectedRevision: 0, candleCount: 0 } });
      expect(response.statusCode).toBe(201);
      expect(calls).toEqual(['submit']);
    } finally { await app.close(); }

    for (const fixture of ['missing', 'expired', 'revoked', 'evidence-only', 'deactivation-pending']) {
      const deniedCalls: string[] = [];
      const deniedService = service(deniedCalls);
      const errorCode = fixture === 'deactivation-pending' ? 'SUBMISSION_ACCESS_REQUIRED' : 'CAPABILITY_ACCESS_REQUIRED';
      deniedService.create = async () => { throw new AppError(403, errorCode, fixture); };
      const deniedApp = await appFor(actor('admin'), deniedCalls, async () => uploadOnly, deniedService);
      try {
        const response = await deniedApp.app.inject({ method: 'POST', url: `/v1/attempts/${id(2)}/submissions`, headers: { 'idempotency-key': `limited-${fixture}-01` }, payload: { clientSubmissionId: id(10), expectedRevision: 0, candleCount: 0 } });
        expect(response.statusCode).toBe(403);
        expect(response.json().error.code).toBe(errorCode);
        expect(deniedCalls).toEqual([]);
      } finally { await deniedApp.app.close(); }
    }
  });
});
