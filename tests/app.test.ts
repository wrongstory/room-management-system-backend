import { describe, expect, it, vi } from 'vitest';
import { requestHash } from '../src/lib/command.js';
import { RoomCatalogImportService } from '../src/modules/rooms/room-catalog-import.js';
import { SupabaseRoomService } from '../src/modules/rooms/room.service.js';
import { RecleanTemplates } from '../src/modules/cleaning-templates/reclean-templates.js';
import { submissionDatabaseError } from '../src/modules/submissions/submission.service.js';
import { RoomPinRecovery } from '../src/modules/rooms/room-pin-recovery.js';
import { type AppServices, buildApp } from '../src/app.js';
import type { AppEnv } from '../src/config/env.js';
import { AppError } from '../src/lib/app-error.js';
import type { SupabaseClients } from '../src/lib/supabase.js';
import * as supabaseRuntime from '../src/lib/supabase.js';
import { SupabasePostApprovalRoomIssueEvidenceService } from '../src/modules/post-approval-room-issues/post-approval-room-issue-evidence.service.js';
import { SupabaseAuthService } from '../src/modules/auth/auth.service.js';
import { LimitedAttemptService } from '../src/modules/limited-attempts/limited-attempt.service.js';
import type { PhotoHttpServices } from '../src/modules/photos/photo.routes.js';
import type { SubmissionService } from '../src/modules/submissions/submission.service.js';
import { flatTemplateRequest, flatTemplateSlotPermutations, historicalTemplateRequest, invalidFlatTemplateRequests, templateProjection } from './fixtures/cleaning-template-contract.js';

import type { PostApprovalRoomIssueModuleServices } from '../src/modules/post-approval-room-issues/post-approval-room-issue.module.js';
import { SupabaseResetPreviewService } from '../src/modules/developer-reset/reset-preview.routes.js';
import { resetRelationGroups } from '../src/modules/developer-reset/reset-preview-groups.js';

describe('#657 registered performer correction routes', () => {
  it('provides scoped history, denies maid mutations, and rejects invalid content before the write', async () => {
    const sessionId='a6570000-0000-4000-8000-000000000004', profileId='a6570000-0000-4000-8000-000000000003';
    const token='header.'+Buffer.from(JSON.stringify({session_id:sessionId})).toString('base64url')+'.sig';
    const actor={authUserId:profileId,profileId,displayName:'합성',accessToken:token,role:'maid' as const,mustChangePassword:false};
    const appServices=services();
    vi.mocked(appServices.auth.authenticate).mockResolvedValue(actor);
    const rpc=vi.fn().mockResolvedValue({data:{items:[],hasMore:false,nextBeforeRevision:null},error:null});
    appServices.performerCorrectionRpc=rpc;
    const app=await buildApp({env,services:appServices,logger:false});
    const path='/v1/cleaning/performer-corrections', headers={authorization:'Bearer '+token};
    try {
      const read=await app.inject({method:'GET',url:path+'?assignmentId='+profileId,headers});
      expect(read.statusCode).toBe(200);
      expect(read.headers['cache-control']).toBe('no-store');
      expect(rpc).toHaveBeenCalledWith('list_cleaning_performer_corrections',expect.objectContaining({p_actor_profile_id:profileId,p_session_id:sessionId}));
      for (const url of [path,path+'/preview']) {
        const result=await app.inject({method:'POST',url,headers,payload:{previewToken:'x'}});
        expect(result.statusCode).toBe(403);
      }
      vi.mocked(appServices.auth.authenticate).mockResolvedValue({...actor,role:'admin'});
      for (const [type,payload,status] of [['application/json','{',400],['text/plain','text',415],['application/json','x'.repeat(32769),413]] as const)
        expect((await app.inject({method:'POST',url:path,headers:{...headers,'content-type':type},payload})).statusCode).toBe(status);
      expect(rpc).toHaveBeenCalledTimes(1);
    } finally { await app.close(); }
  });
});

describe('#654 maid current attempt summaries HTTP', () => {
  it('validates the body, media type and role at the registered Fastify route before one scoped read', async () => {
    const assignmentId = 'ac000000-0000-4000-8000-000000000654';
    const profileId = 'bc000000-0000-4000-8000-000000000654';
    const sessionId = 'cc000000-0000-4000-8000-000000000654';
    const token = 'header.' + Buffer.from(JSON.stringify({ session_id: sessionId })).toString('base64url') + '.sig';
    const actor = { authUserId: profileId, profileId, displayName: 'Synthetic', accessToken: token,
      role: 'maid' as const, mustChangePassword: false };
    const appServices = services();
    vi.mocked(appServices.auth.authenticate).mockResolvedValue(actor);
    const rpc = vi.fn(async () => ({ data: [{ assignmentId, assignmentRevision: 4, maidProfileId: profileId, attempt: null }], error: null }));
    appServices.currentAttemptBatchRpc = rpc;
    const app = await buildApp({ env, services: appServices, logger: false });
    const url = '/v1/attempts/current/batch';
    const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
    const valid = JSON.stringify({ assignmentIds: [assignmentId] });
    try {
      const response = await app.inject({ method: 'POST', url, headers, payload: valid });
      expect(response.statusCode).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toEqual({ items: [{ assignmentId, assignmentRevision: 4, attempt: null }] });
      expect(rpc).toHaveBeenCalledWith('list_current_cleaning_attempt_summaries', {
        p_actor_profile_id: profileId, p_session_id: sessionId, p_assignment_ids: [assignmentId],
      });
      for (const [suffix, type, payload, status, code] of [
        ['', 'application/json', '{', 400, 'VALIDATION_ERROR'],
        ['', 'application/json', '', 400, 'VALIDATION_ERROR'],
        ['', 'application/json', ' '.repeat(65_537), 413, 'REQUEST_TOO_LARGE'],
        ['', 'text/plain', valid, 415, 'UNSUPPORTED_MEDIA_TYPE'],
        ['?actor=other', 'application/json', valid, 400, 'VALIDATION_ERROR'],
      ] as const) {
        const denied = await app.inject({ method: 'POST', url: url + suffix,
          headers: { ...headers, 'content-type': type }, payload });
        expect([denied.statusCode, denied.json().error.code]).toEqual([status, code]);
        expect(denied.headers['cache-control']).toBe('no-store');
      }
      vi.mocked(appServices.auth.authenticate).mockResolvedValue({ ...actor, role: 'admin' });
      const denied = await app.inject({ method: 'POST', url, headers, payload: valid });
      expect([denied.statusCode, denied.json().error.code]).toEqual([403, 'MAID_REQUIRED']);
      expect(rpc).toHaveBeenCalledTimes(1);
    } finally { await app.close(); }
  });
});

describe('#625 PIN recovery HTTP', () => {
  const room = '10000000-0000-4000-8000-000000000625';
  const url = '/v1/rooms/' + room + '/pin-recovery';
  const sessionId = '20000000-0000-4000-8000-000000000625';
  const token = 'header.' + Buffer.from(JSON.stringify({session_id:sessionId})).toString('base64url') + '.sig';
  const state = {roomId:room,pinVersion:2,pinSyncStatus:'mismatch',recoveryState:'sheet_pending',allowedActions:['confirm_sheet']};
  const observedPin = 'synthetic-physical-canary-625';
  const headers = {authorization:'Bearer '+token,'idempotency-key':'synthetic-625-key'};

  it('serves no-store status, denies other roles and sanitizes malformed inputs with no RPC', async () => {
    const rpc = vi.fn(async () => ({data:{...state,internalField:observedPin},error:null}));
    const appServices = services();
    appServices.roomPinRecovery = new RoomPinRecovery(rpc, () => { throw new Error(); }, () => undefined);
    const actor = {authUserId:room,profileId:room,displayName:'Synthetic',accessToken:token,role:'admin' as const,mustChangePassword:false};
    vi.mocked(appServices.auth.authenticate).mockResolvedValue(actor);
    const app = await buildApp({env,services:appServices,logger:false});
    try {
      const success = await app.inject({method:'GET',url,headers});
      expect(success.statusCode).toBe(200);
      expect(success.json()).toEqual({recovery:state});
      expect(success.headers['cache-control']).toBe('no-store');
      for (const [method,path,payload] of [
        ['GET',url+'?unexpected='+observedPin,undefined],
        ['POST',url+'/confirm-sheet', JSON.stringify({expectedPinVersion:1,observedPin, [observedPin]:true})],
        ['POST',url+'/confirm-sheet','{"'+observedPin+'":'],
      ] as const) {
        const response = await app.inject({method,url:path,headers:{...headers,'content-type':'application/json'},
          ...(payload === undefined ? {} : {payload})});
        expect(response.statusCode).toBe(400);
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.body).not.toContain(observedPin);
      }
      vi.mocked(appServices.auth.authenticate).mockResolvedValue({...actor,role:'maid'});
      const denied = await app.inject({method:'GET',url,headers});
      expect(denied.statusCode).toBe(403);
      expect(denied.headers['cache-control']).toBe('no-store');
      expect(rpc).toHaveBeenCalledTimes(1);
    } finally { await app.close(); }
  });
});

describe('room READY correction error responses', () => {
  const roomId = '11111111-1111-4111-8111-111111111111';
  const paths = [`/v1/rooms/${roomId}/ready-correction`, `/v1/rooms/${roomId}/ready-correction/preview`];

  it.each(paths)('keeps authentication and authorization failures no-store for %s', async url => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    try {
      for (const scenario of [
        { role: 'admin', mustChangePassword: false, authenticated: false, status: 401, code: 'MISSING_ACCESS_TOKEN' },
        { role: 'maid', mustChangePassword: false, authenticated: true, status: 403, code: 'ADMIN_REQUIRED' },
        { role: 'developer', mustChangePassword: false, authenticated: true, status: 403, code: 'ADMIN_REQUIRED' },
        { role: 'admin', mustChangePassword: true, authenticated: true, status: 403, code: 'PASSWORD_CHANGE_REQUIRED' },
      ] as const) {
        vi.mocked(appServices.auth.authenticate).mockResolvedValue({ authUserId: roomId, profileId: roomId,
          displayName: 'synthetic', accessToken: 'synthetic-token', role: scenario.role,
          mustChangePassword: scenario.mustChangePassword });
        const response = await app.inject({ method: 'POST', url,
          headers: scenario.authenticated ? { authorization: 'Bearer synthetic-token' } : {},
          payload: { targetStatus: 'READY', reasonCode: 'ADMIN_ROOM_READY_CORRECTION' } });
        expect(response.statusCode).toBe(scenario.status);
        expect(response.json().error.code).toBe(scenario.code);
        expect(response.headers['cache-control']).toBe('no-store');
      }
      expect(appServices.rooms.previewReadyCorrection).not.toHaveBeenCalled();
      expect(appServices.rooms.applyReadyCorrection).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });

  it.each(paths)('returns a safe no-store 400 for malformed or empty JSON on %s', async url => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    try {
      for (const payload of ['{"privateRaw":"synthetic-body-canary",', '']) {
        const response = await app.inject({ method: 'POST', url,
          headers: { authorization: 'Bearer synthetic-token', 'content-type': 'application/json' }, payload });
        expect(response.statusCode).toBe(400);
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.json().error).toEqual({ code: 'ROOM_READY_CORRECTION_INVALID_INPUT',
          message: '객실 상태 변경 입력이 올바르지 않습니다.' });
        expect(response.body).not.toContain('synthetic-body-canary');
      }
      expect(appServices.auth.authenticate).not.toHaveBeenCalled();
      expect(appServices.rooms.previewReadyCorrection).not.toHaveBeenCalled();
      expect(appServices.rooms.applyReadyCorrection).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });
});

describe('developer read-only reset preview route', () => {
  it('reuses authentication, denies business roles, accepts no target override and exposes no execution route', async () => {
    const appServices = services(); const session = '00000000-0000-4000-8000-000000000001';
    const accessToken = `verified.${Buffer.from(JSON.stringify({ session_id: session })).toString('base64url')}.signature`;
    const rpc = vi.fn(async () => ({ data: { format: 'reset-preview-inventory-v1', readOnly: true,
      capturedAt: '2026-10-25T00:00:00Z', snapshotId: 'a'.repeat(64),
      relations: Object.values(resetRelationGroups).flat().map(relation => ({ relation, kind: 'r', partition: false, observedRows: 0, exact: true })) }, error: null }));
    appServices.resetPreview = new SupabaseResetPreviewService(rpc);
    const app = await buildApp({ env, services: appServices, logger: false });
    const path = '/v1/developer/reset/preview'; const headers = { authorization: `Bearer ${accessToken}` };
    try {
      expect((await app.inject({ method: 'GET', url: path })).statusCode).toBe(401);
      expect((await app.inject({ method: 'GET', url: path, headers })).statusCode).toBe(403);
      expect(rpc).not.toHaveBeenCalled();
      vi.mocked(appServices.auth.authenticate).mockResolvedValue({ profileId: session, authUserId: session,
        displayName: 'synthetic', role: 'developer', mustChangePassword: false, accessToken });
      const success = await app.inject({ method: 'GET', url: path, headers });
      expect(success.statusCode).toBe(200); expect(success.headers['cache-control']).toBe('no-store');
      expect(success.json().preview).toMatchObject({ diagnosticComplete: true, executionEnabled: false });
      expect(rpc).toHaveBeenCalledOnce();
      expect((await app.inject({ method: 'GET', url: `${path}?target=other`, headers })).statusCode).toBe(400);
      for (const method of ['POST', 'DELETE', 'HEAD'] as const) expect((await app.inject({ method, url: path, headers })).statusCode).toBe(404);
      expect((await app.inject({ method: 'POST', url: '/v1/developer/reset/execute', headers })).statusCode).toBe(404);
      expect(rpc).toHaveBeenCalledOnce();
    } finally { await app.close(); }
  });
});

describe('common business handler timing', () => {
  it('measures successful authenticated responses and never trusts supplied timing headers', async () => {
    const app = await buildApp({ env, services: services(), logger: false });
    try {
      const result = await app.inject({ method: 'GET', url: '/v1/rooms', headers: {
        authorization: 'Bearer synthetic-token', 'server-timing': 'private-secret', origin: env.corsOrigins[0]!,
      } });
      expect(result.statusCode).toBe(200);
      expect(result.headers['server-timing']).toMatch(/^api_total;dur=\d+\.\d$/);
      expect(result.headers['access-control-expose-headers']).toContain('Server-Timing');
      expect(result.headers['server-timing']).not.toContain('private-secret');
      const denied = await app.inject({ method: 'GET', url: '/v1/rooms' });
      expect(denied.statusCode).toBe(401);
      expect(denied.headers).not.toHaveProperty('server-timing');
      const unknown = await app.inject({ method: 'GET', url: '/v1/rooms/not/a/route' });
      expect(unknown.statusCode).toBe(404);
      expect(unknown.headers).not.toHaveProperty('server-timing');
    } finally { await app.close(); }
  });
});

describe('supplemental default app runtime', () => {
  const operationId = '10000000-0000-4000-8000-000000000001';
  const path = `/v1/post-approval-room-issue-evidence-uploads/${operationId}/handover`;
  function supplemental(): PostApprovalRoomIssueModuleServices {
    return {
      reports: { source: vi.fn(), list: vi.fn(), draft: vi.fn(), saveDraft: vi.fn(), finalize: vi.fn(), report: vi.fn(), close: vi.fn() },
      evidence: { upload: vi.fn(), status: vi.fn(), content: vi.fn() },
      handover: { recover: vi.fn(async () => ({ operationId, evidenceId: operationId, status: 'accepted' as const,
        leaseVersion: 2, itemRevision: 1, evidenceRevision: 1, mimeType: 'image/jpeg' as const, sizeBytes: 3, sha256: 'a'.repeat(64) })) }
    };
  }
  it('exposes supplemental paths by default and authenticates before the lazy key boundary', async () => {
    const app = await buildApp({ env, services: services(), logger: false });
    try { expect((await app.inject({ method: 'POST', url: path,
      headers: { 'idempotency-key': 'synthetic-key-001' }, payload: { expectedLeaseVersion: 1 } })).statusCode).toBe(401); }
    finally { await app.close(); }
  });
  it('does not construct default supplemental clients for startup, siblings or unauthenticated requests with an injected minimal environment', async () => {
    const clientFactory = vi.spyOn(supabaseRuntime, 'createSupabaseClients').mockImplementation(() => {
      throw new Error('Supplemental clients must remain lazy');
    });
    const app = await buildApp({ env: { LOG_LEVEL: 'silent', corsOrigins: ['http://127.0.0.1:4173'] } as AppEnv,
      services: services(), photoServices: {} as PhotoHttpServices, logger: false });
    try {
      expect((await app.inject('/health')).statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: '/v1/room-types', headers: { authorization: 'Bearer synthetic-access' } })).statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: `/v1/cleaning-history/submissions/${operationId}/supplemental-room-issues/source` })).statusCode).toBe(401);
      expect(clientFactory).not.toHaveBeenCalled();
    } finally { await app.close(); clientFactory.mockRestore(); }
  });
  it.each(['development', 'production'] as const)('preserves the explicit dependency override in %s', async APP_ENV => {
    const candidate = supplemental();
    const app = await buildApp({ env: { ...env, APP_ENV }, services: services(), logger: false,
      postApprovalRoomIssueServices: candidate });
    try {
      expect((await app.inject({ method: 'POST', url: path, headers: { authorization: 'Bearer synthetic-access',
        'idempotency-key': 'synthetic-key-001' }, payload: { expectedLeaseVersion: 1 } })).statusCode).toBe(200);
      expect(candidate.handover.recover).toHaveBeenCalledOnce();
    } finally { await app.close(); }
  });
  it('uses the default RPC adapter for source/status while missing handover configuration causes no domain work', async () => {
    const rpc = vi.fn(async (name: string) => ({ data: name === 'get_post_approval_room_issue_source'
      ? { source: { sourceSubmissionId: operationId, originalPerformerProfileId: operationId, sourceStatus: 'approved' } }
      : { operationId, evidenceId: operationId, status: 'reserved', leaseVersion: 0,
        itemRevision: 0, evidenceRevision: 0, mimeType: 'image/jpeg', sizeBytes: 3, sha256: 'a'.repeat(64) }, error: null }));
    const clients = { admin: { rpc }, publicClient: {}, forAccessToken: vi.fn() } as unknown as SupabaseClients;
    const clientFactory = vi.spyOn(supabaseRuntime, 'createSupabaseClients').mockReturnValue(clients);
    const appServices = services();
    const token = `verified.${Buffer.from(JSON.stringify({ session_id: operationId })).toString('base64url')}.signature`;
    vi.mocked(appServices.auth.authenticate).mockResolvedValue({ authUserId: operationId, profileId: operationId,
      displayName: 'synthetic', role: 'admin', mustChangePassword: false, accessToken: token });
    const app = await buildApp({ env, services: appServices, logger: false });
    try {
      expect(rpc).not.toHaveBeenCalled();
      expect((await app.inject('/health')).statusCode).toBe(200);
      expect(rpc).not.toHaveBeenCalled();
      const headers = { authorization: `Bearer ${token}`, 'idempotency-key': 'synthetic-key-001' };
      const source = await app.inject({ method: 'GET', url: `/v1/cleaning-history/submissions/${operationId}/supplemental-room-issues/source`, headers });
      expect(source.statusCode).toBe(200); expect(source.headers['cache-control']).toBe('no-store');
      expect(rpc).toHaveBeenCalledWith('get_post_approval_room_issue_source', {
        p_actor_profile_id: operationId, p_session_id: operationId, p_source_submission_id: operationId
      });
      const status = await app.inject({ method: 'GET', url: path.replace('/handover', ''), headers });
      expect(status.statusCode).toBe(200); expect(status.json().operationId).toBe(operationId);
      const missing = await app.inject({ method: 'POST', url: path, headers, payload: { expectedLeaseVersion: 1 } });
      expect(missing.statusCode).toBe(503);
      expect(missing.json().error.code).toBe('POST_APPROVAL_ROOM_ISSUE_EVIDENCE_RETRY_REQUIRED');
      expect(missing.headers['cache-control']).toBe('no-store'); expect(rpc).toHaveBeenCalledTimes(2);
      const invalid = await app.inject({ method: 'POST', url: path, headers, payload: { expectedLeaseVersion: 8 } });
      expect(invalid.statusCode).toBe(400); expect(rpc).toHaveBeenCalledTimes(2);
      vi.mocked(appServices.auth.authenticate).mockRejectedValueOnce(new AppError(403, 'ACCOUNT_INACTIVE', 'private-canary'));
      expect((await app.inject({ method: 'GET', url: path.replace('/handover', ''), headers })).statusCode).toBe(403);
      expect(rpc).toHaveBeenCalledTimes(2);
    } finally { await app.close(); clientFactory.mockRestore(); }
  });
  it('rejects supplemental aliases and unsupported methods before authentication without affecting siblings or preflight', async () => {
    const appServices = services(), candidate = supplemental();
    const app = await buildApp({ env, services: appServices, logger: false, postApprovalRoomIssueServices: candidate });
    const sourcePath = `/v1/cleaning-history/submissions/${operationId}/supplemental-room-issues/source`;
    const origin = 'http://127.0.0.1:4173';
    try {
      for (const url of [path + '/', path.replace('/v1/', '/v1//'), path.replace('handover', '%68andover'),
        sourcePath.replace(operationId, `%31${operationId.slice(1)}`)]) {
        const response = await app.inject({ method: 'POST', url, headers: { origin }, payload: { expectedLeaseVersion: 1 } });
        expect(response.statusCode, url).toBe(404); expect(response.headers['cache-control'], url).toBe('no-store');
        expect(response.headers['access-control-allow-origin'], url).toBe(origin);
      }
      for (const method of ['HEAD', 'PUT', 'DELETE'] as const) {
        expect((await app.inject({ method, url: sourcePath })).statusCode).toBe(404);
      }
      expect(appServices.auth.authenticate).not.toHaveBeenCalled();
      expect(candidate.handover.recover).not.toHaveBeenCalled();
      expect((await app.inject({ method: 'HEAD', url: '/health' })).statusCode).toBe(200);
      expect((await app.inject({ method: 'OPTIONS', url: sourcePath, headers: {
        origin, 'access-control-request-method': 'GET'
      } })).statusCode).toBe(204);
    } finally { await app.close(); }
  });
  it('connects the configured dedicated key to default authenticated handover and the shared evidence recovery', async () => {
    const operation = { operationId, evidenceId: operationId, status: 'accepted' as const,
      leaseVersion: 2, itemRevision: 1, evidenceRevision: 1, mimeType: 'image/jpeg' as const, sizeBytes: 3, sha256: 'a'.repeat(64) };
    const rpc = vi.fn(async () => ({ data: operation, error: null }));
    const clients = { admin: { rpc }, publicClient: {}, forAccessToken: vi.fn() } as unknown as SupabaseClients;
    const clientFactory = vi.spyOn(supabaseRuntime, 'createSupabaseClients').mockReturnValue(clients);
    const recovery = vi.spyOn(SupabasePostApprovalRoomIssueEvidenceService.prototype, 'recoverHandover').mockResolvedValue(operation);
    const appServices = services();
    const token = `verified.${Buffer.from(JSON.stringify({ session_id: operationId })).toString('base64url')}.signature`;
    vi.mocked(appServices.auth.authenticate).mockResolvedValue({ authUserId: operationId, profileId: operationId,
      displayName: 'synthetic', role: 'admin', mustChangePassword: false, accessToken: token });
    const app = await buildApp({ env: { ...env, POST_APPROVAL_ROOM_ISSUE_HANDOVER_KEY_BASE64: Buffer.alloc(32, 73).toString('base64') },
      services: appServices, logger: false });
    try {
      expect(rpc).not.toHaveBeenCalled();
      const response = await app.inject({ method: 'POST', url: path, headers: { authorization: `Bearer ${token}`,
        'idempotency-key': 'synthetic-key-001' }, payload: { expectedLeaseVersion: 1 } });
      expect(response.statusCode).toBe(200); expect(response.json()).toEqual(operation);
      expect(rpc).toHaveBeenCalledExactlyOnceWith('handover_post_approval_room_issue_evidence_upload', {
        p_actor_profile_id: operationId, p_session_id: operationId, p_operation_id: operationId,
        p_expected_lease_version: 1, p_idempotency_key_digest: expect.stringMatching(/^[0-9a-f]{64}$/),
        p_request_hash: expect.stringMatching(/^[0-9a-f]{64}$/), p_fence_token_digest: expect.stringMatching(/^[0-9a-f]{64}$/)
      });
      expect(recovery).toHaveBeenCalledOnce();
      expect(recovery).toHaveBeenCalledWith(expect.objectContaining({ profileId: operationId, accessToken: token }), operation,
        expect.stringMatching(/^[0-9a-f]{64}$/));
    } finally { await app.close(); recovery.mockRestore(); clientFactory.mockRestore(); }
  });
  it('uses app bearer authentication and password guard before handover', async () => {
    const appServices = services(), candidate = supplemental();
    const app = await buildApp({ env, services: appServices, logger: false, postApprovalRoomIssueServices: candidate });
    const send = (authorization?: string) => app.inject({ method: 'POST', url: path,
      headers: { 'idempotency-key': 'synthetic-key-001', ...(authorization ? { authorization } : {}) }, payload: { expectedLeaseVersion: 1 } });
    try {
      expect((await send()).statusCode).toBe(401);
      expect(candidate.handover.recover).not.toHaveBeenCalled();
      const success = await send('Bearer synthetic-access');
      expect(success.statusCode).toBe(200); expect(success.headers['cache-control']).toBe('no-store');
      expect(appServices.auth.authenticate).toHaveBeenCalledWith('synthetic-access');
      expect(candidate.handover.recover).toHaveBeenCalledOnce();
      vi.mocked(appServices.auth.authenticate).mockResolvedValueOnce({ authUserId: operationId, profileId: operationId,
        displayName: 'synthetic', role: 'admin', mustChangePassword: true, accessToken: 'synthetic-access' });
      expect((await send('Bearer synthetic-access')).statusCode).toBe(403);
      vi.mocked(appServices.auth.authenticate).mockRejectedValueOnce(new AppError(401, 'SESSION_REVOKED', 'private-canary'));
      const denied = await send('Bearer synthetic-access'); expect(denied.statusCode).toBe(401);
      expect(denied.body).not.toContain('private-canary'); expect(candidate.handover.recover).toHaveBeenCalledOnce();
    } finally { await app.close(); }
  });
});

describe('#317 PIN failure correlation', () => {
  const paths = ['pins/bootstrap', 'room/pin/reveal', 'room/pin/generated/confirm', 'room/pin-changes/prepare', 'room/pin-changes/lease/confirm', 'room/pin-changes/lease/rollback'];
  it.each(paths)('uses server UUID and closed diagnostic for %s', async (path) => {
    const service = services();
    const error = new AppError(503, 'ROOM_PIN_KEY_UNAVAILABLE', 'safe message');
    vi.mocked(service.auth.authenticate).mockRejectedValue(error);
    const app = await buildApp({ env, services: service, logger: false });
    const log = vi.spyOn(app.log, 'error');
    try {
      const ids = new Set<string>();
      for (const supplied of ['spoofed-secret', '10000000-0000-4000-8000-000000000001']) {
        const response = await app.inject({ method: 'POST', url: `/v1/rooms/${path}?pin=synthetic-secret`, headers: { authorization: 'Bearer synthetic', 'x-request-id': supplied }, payload: {} });
        expect(response.statusCode).toBe(503);
        expect(response.headers['cache-control']).toBe('no-store');
        const id = response.json().requestId;
        expect(id).toMatch(/^[0-9a-f-]{14}4[0-9a-f-]{21}$/);
        expect(id).not.toBe(supplied);
        ids.add(id);
        const record = log.mock.calls.at(-1)?.[0];
        expect(record).toMatchObject({ requestId: id, status: 503, code: 'ROOM_PIN_KEY_UNAVAILABLE' });
        expect(Object.keys(record as object).sort()).toEqual(['code', 'operation', 'requestId', 'status']);
      }
      expect(ids.size).toBe(2);
      expect(log).toHaveBeenCalledTimes(2);
    } finally { await app.close(); }
  });
  it('logs unknown exceptions once without raw message and does not log expected 4xx', async () => {
    const service = services();
    vi.mocked(service.auth.authenticate).mockRejectedValueOnce(new Error('synthetic-secret-raw')).mockRejectedValueOnce(new AppError(401, 'INVALID_ACCESS_TOKEN', 'denied'));
    const app = await buildApp({ env, services: service, logger: false });
    const log = vi.spyOn(app.log, 'error');
    try {
      for (const status of [500, 401]) {
        const response = await app.inject({ method: 'POST', url: '/v1/rooms/room/pin/reveal', headers: { authorization: 'Bearer synthetic' }, payload: {} });
        expect(response.statusCode).toBe(status);
        expect(response.body).not.toContain('synthetic-secret-raw');
      }
      expect(log).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(log.mock.calls)).not.toContain('synthetic-secret-raw');
    } finally { await app.close(); }
  });
});

const env: AppEnv = {
  APP_ENV: 'local',
  NODE_ENV: 'test',
  HOST: '127.0.0.1',
  PORT: 3000,
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: 'http://127.0.0.1:4173',
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_PUBLISHABLE_KEY: 'publishable-test',
  SUPABASE_SECRET_KEY: 'secret-test',
  ACCOUNT_PHONE_PEPPER: 'test-phone-pepper-at-least-32-characters',
  RESERVATION_PII_KEY_BASE64: Buffer.alloc(32, 7).toString('base64'),
  ROOM_PIN_KEY_BASE64: Buffer.alloc(32, 8).toString('base64'),
  ROOM_PIN_KEY_VERSION: 'pin-v1',
  ROOM_PIN_KEYRING_JSON: '{}',
  RESERVATION_PII_KEY_VERSION: 'test-v1',
  RESERVATION_PII_KEYRING_JSON: '{}',
  RESERVATION_GUEST_NAME_PEPPER: 'reservation-guest-name-pepper-test-value',
  PAYROLL_CURSOR_HMAC_SECRET: 'payroll-cursor-secret-for-tests-123456',
  NOTIFICATION_CURSOR_HMAC_SECRET: 'notification-cursor-secret-tests-123456',
  INSPECTION_CURSOR_HMAC_SECRET: 'inspection-cursor-secret-tests-1234567',
  WEB_PUSH_SUBSCRIPTION_KEY_BASE64: Buffer.alloc(32, 4).toString('base64'),
  WEB_PUSH_SUBSCRIPTION_KEY_VERSION: 'v1',
  WEB_PUSH_SUBSCRIPTION_KEYRING_JSON: '{}',
  WEB_PUSH_BINDING_DIGEST_SECRET: 'web-push-binding-secret-tests-123456789',
  VAPID_CURRENT_KEY_VERSION: 'vapid-v1',
  VAPID_PUBLIC_KEY: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  VAPID_PUBLIC_KEYRING_JSON: '{}',
  RESERVATION_SCHEDULER_INTERVAL_SECONDS: 60,
  corsOrigins: ['http://127.0.0.1:4173']
};

function services(): AppServices {
  return {
    auth: {
      login: vi.fn(async () => ({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
        expiresIn: 3600,
        user: {
          authUserId: 'auth-user-1',
          profileId: 'profile-1',
          displayName: '관리자 데모',
          role: 'admin' as const,
          mustChangePassword: false
        }
      })),
      changePassword: vi.fn(async () => undefined),
      authenticate: vi.fn(async (accessToken: string) => ({
        authUserId: 'auth-user-1',
        profileId: 'profile-1',
        displayName: '관리자 데모',
        role: 'admin' as const,
        mustChangePassword: false,
        accessToken
      }))
    },
    accounts: {
      list: vi.fn(async () => []),
      create: vi.fn(async (_actor, input) => ({
        account: {
          id: '11111111-1111-4111-8111-111111111111',
          displayName: input.displayName,
          loginId: input.displayName,
          role: input.role,
          status: 'active' as const,
          phoneLastFour: '5678',
          mustChangePassword: true,
          failedLoginCount: 0,
          lockedUntil: null,
          createdAt: '2026-08-26T00:00:00.000Z',
          updatedAt: '2026-08-26T00:00:00.000Z'
        },
        temporaryPassword: '5678'
      })),
      changeRole: vi.fn(),
      changeStatus: vi.fn(),
      unlock: vi.fn(),
      resetPassword: vi.fn()
    },
    availability: {
      listCurrent: vi.fn(async () => []),
      listChangeRequests: vi.fn(async () => []),
      submit: vi.fn(),
      requestChange: vi.fn(),
      decideChange: vi.fn(),
      listCandidates: vi.fn(async () => [])
    },
    rooms: {
      getReadinessResolution: vi.fn(),
      confirmFieldReadiness: vi.fn(),
      confirmInitialReadiness: vi.fn(),
      setTypeCleaningFee: vi.fn(),
      listTypes: vi.fn(async () => [
        { id: '10000000-0000-4000-8000-000000000001', code: 'oceanFamily', displayName: '파셜 오션뷰 패밀리 투룸 로프트', baseCleaningFee: 30000, baseOccupancy: 4, maxOccupancy: 6, active: true, version: 1, roomCount: 35 },
        { id: '10000000-0000-4000-8000-000000000002', code: 'oceanPremium', displayName: '파셜 오션뷰 프리미어 더블 로프트', baseCleaningFee: 20000, baseOccupancy: 2, maxOccupancy: 4, active: true, version: 1, roomCount: 13 },
        { id: '10000000-0000-4000-8000-000000000003', code: 'premium', displayName: '프리미어 더블 로프트', baseCleaningFee: 20000, baseOccupancy: 2, maxOccupancy: 3, active: true, version: 1, roomCount: 51 },
        { id: '10000000-0000-4000-8000-000000000004', code: 'standard', displayName: '스탠다드 더블 로프트', baseCleaningFee: 16000, baseOccupancy: 2, maxOccupancy: 2, active: true, version: 1, roomCount: 22 }
      ]),
      listOperationBlocks: vi.fn(async () => ({
        roomId: '11111111-1111-4111-8111-111111111111', roomStateVersion: 4, evaluatedAt: '2026-09-20T00:00:00.000Z',
        items: [{ id: '50000000-0000-4000-8000-000000000001', reasonCode: 'MAINTENANCE', startsAt: '2026-09-20T00:00:00.000Z', endsAt: null, status: 'active' as const, createdAt: '2026-09-19T00:00:00.000Z' }],
        hasMore: false,
        nextCursor: null
      })),
      listReports: vi.fn(async () => ({
        roomId: '11111111-1111-4111-8111-111111111111', roomStateVersion: 5, evaluatedAt: '2026-09-20T00:00:00.000Z',
        items: [], hasMore: false, nextCursor: null
      })),
      listIssues: vi.fn(async () => ({
        roomId: '11111111-1111-4111-8111-111111111111', roomStateVersion: 5, evaluatedAt: '2026-09-20T00:00:00.000Z',
        items: [{ id: '60000000-0000-4000-8000-000000000001', category: 'FACILITY', severity: 'warning' as const, blocksGuestAssignment: true, description: '창문 점검', status: 'open' as const, reportedAt: '2026-09-19T00:00:00.000Z' }],
        hasMore: false,
        nextCursor: null
      })),
      listEvents: vi.fn(async () => ({
        roomId: '11111111-1111-4111-8111-111111111111', roomStateVersion: 6, evaluatedAt: '2026-09-20T00:00:00.000Z',
        items: [{ id: '70000000-0000-4000-8000-000000000001', eventKey: 'occupancy:70000000-0000-4000-8000-000000000001', source: 'occupancy' as const, category: 'occupancy' as const, eventType: 'scheduled_check_in', actorProfileId: '10000000-0000-4000-8000-000000000001', actorDisplayName: null, entityId: '80000000-0000-4000-8000-000000000001', reasonCode: 'SCHEDULED_TRANSITION', effectiveAt: '2026-09-20T00:00:00.000Z', recordedAt: '2026-09-20T00:00:01.000Z', reservationId: '80000000-0000-4000-8000-000000000001', summary: { occupiedBefore: false, occupiedAfter: true } }]
      })),
      list: vi.fn(async () => [{
        arrival: null,
        initialReadinessStatus: 'FIRST_USE_READY' as const,
        id: 'room-1',
        roomNumber: '117',
        roomTypeCode: 'premium',
        roomTypeName: '프리미어',
        elevatorZone: 'A' as const,
        dataStatus: 'verified' as const,
        stateVersion: 1,
        serviceDate: '2026-09-16',
        projectionMode: 'LIVE' as const,
        detailConditionCodes: ['VACANT' as const],
        evaluatedAt: '2026-09-16T08:00:00.000Z',
        reservationPhase: 'upcoming' as const,
        serverTime: '2026-09-16T08:00:00.000Z',
        occupancyStatus: 'VACANT' as const,
        reservationLifecycle: 'FUTURE' as const,
        readinessStatus: 'READY' as const,
        primaryDisplayStatus: 'READY' as const,
        canonicalPrimaryDisplayStatus: 'READY' as const,
        displayStatusOverride: null,
        nextReservationId: '40000000-0000-4000-8000-000000000001',
        nextCheckInAt: '2026-09-18T07:00:00.000Z',
        nextCheckOutAt: '2026-09-19T02:00:00.000Z',
        displayReservationId: '40000000-0000-4000-8000-000000000001',
        displayCheckInAt: '2026-09-18T07:00:00.000Z',
        displayCheckOutAt: '2026-09-19T02:00:00.000Z',
        displayGuestCount: 2,
        displayBaseOccupancy: 2,
        blockingReasonCodes: [],
        readinessReasonCodes: [],
        occupied: false,
        cleaningRequired: false,
        candleCount: 0,
        pinSyncStatus: 'unconfigured' as const,
        allocationBlocked: false,
        allocationReady: true,
        reasonCodes: []
      }]),
      get: vi.fn(),
      changeMasterData: vi.fn(),
      mutateOperation: vi.fn(),
      getFixedMemo: vi.fn(),
      getFixedMemosBatch: vi.fn(),
      setFixedMemo: vi.fn(),
      listCandles: vi.fn(),
      correctOccupancy: vi.fn(async (_actor, input) => ({
        correctionId: '71000000-0000-4000-8000-000000000001',
        roomId: input.roomId,
        reservationId: input.reservationId,
        occupied: input.occupied,
        effectiveAt: input.effectiveAt,
        roomStateVersion: input.expectedRoomVersion + 1,
        recordedAt: '2026-09-20T00:00:01.000Z'
      })),
      previewReadyCorrection: vi.fn(),
      applyReadyCorrection: vi.fn(),
      overrideDisplayStatus: vi.fn(async (_actor, input) => ({
        overrideId: '72000000-0000-4000-8000-000000000001',
        roomId: input.roomId,
        targetStatus: input.targetStatus,
        roomStateVersion: input.expectedRoomVersion + 1,
        recordedAt: '2026-09-20T00:00:01.000Z'
      })),
      preparePinChange: vi.fn(),
      confirmPinChange: vi.fn(),
      rollbackPinChange: vi.fn(),
      revealPin: vi.fn(),
      bootstrapPins: vi.fn(async () => ({
        initializedRoomIds: ['11111111-1111-4111-8111-111111111111'],
        skippedRoomIds: [],
        initializedCount: 1,
        skippedCount: 0,
        remainingCount: 120,
        completedAt: '2026-09-13T00:00:00.000Z',
        generatedPins: [{
          roomId: '11111111-1111-4111-8111-111111111111',
          credential: '117-0042',
          pinVersion: 1,
          clearAfterSeconds: 30,
          expiresAt: '2026-09-13T00:00:30.000Z'
        }]
      })),
      confirmGeneratedPin: vi.fn(async () => ({
        roomId: '11111111-1111-4111-8111-111111111111',
        pinVersion: 1,
        status: 'verified' as const,
        confirmedAt: '2026-09-13T00:01:00.000Z'
      })),
      getDeveloperCatalog: vi.fn(async () => ({
        generatedAt: '2026-09-20T00:00:00.000Z',
        summary: { total: 121, active: 121, inactive: 0 },
        roomTypes: [], rooms: []
      })),
      previewRoomTypeCapacity: vi.fn(),
      changeRoomTypeCapacity: vi.fn(),
      createDeveloperRoom: vi.fn(),
      previewRoomDeactivation: vi.fn(),
      deactivateDeveloperRoom: vi.fn()
    },
    reservations: {
      list: vi.fn(async () => []),
      listPage: vi.fn(async () => ({
        reservations: [],
        nextCursor: null,
        serverTime: '2026-09-16T08:00:00.000Z'
      })),
      previewBookability: vi.fn(async (_actor, input) => ({
        reservationType: input.reservationType,
        checkInAt: input.checkInAt,
        checkOutAt: input.checkOutAt,
        guestCount: input.guestCount,
        excludeReservationId: input.excludeReservationId ?? null,
        evaluatedAt: '2026-09-16T08:00:00.000Z',
        candidates: [],
        commitAuthority: 'CREATE_OR_CHANGE_REVALIDATES' as const
      })),
      get: vi.fn(),
      create: vi.fn(async (_actor, input) => ({
        id: '41000000-0000-4000-8000-000000000001',
        roomId: input.roomId,
        reservationType: input.reservationType,
        checkInAt: input.checkInAt,
        checkOutAt: input.checkOutAt,
        guestCount: input.guestCount,
        status: 'active' as const,
        preparationObligationId: '42000000-0000-4000-8000-000000000001',
        checkoutObligationId: input.checkOutAt === null
          ? null
          : '43000000-0000-4000-8000-000000000001',
        version: 1,
        roomStateVersion: 2,
        actualCheckInAt: null,
        actualCheckoutAt: null,
        cancelledAt: null,
        createdAt: '2026-08-28T00:00:00.000Z',
        updatedAt: '2026-08-28T00:00:00.000Z'
      })),
      change: vi.fn(),
      previewRoomMove: vi.fn(),
      commitRoomMove: vi.fn(),
      cancel: vi.fn(),
      manualCheckout: vi.fn(),
      processDue: vi.fn(),
      createManualCleaningRequest: vi.fn(),
      cancelManualCleaningRequest: vi.fn()
    },
    cleaningTemplates: {
      listCheckout: vi.fn(async () => ({
        cleaningKind: 'checkout' as const,
        roomTypes: ['standard', 'premium', 'oceanPremium', 'oceanFamily'].map((roomTypeCode) => ({
          roomTypeCode: roomTypeCode as 'standard' | 'premium' | 'oceanPremium' | 'oceanFamily',
          roomTypeName: roomTypeCode,
          cleaningKind: 'checkout' as const,
          configured: false,
          expectedVersion: 0,
          currentPublished: null
        }))
      })),
      publishCheckout: vi.fn(async (_actor, input) => ({
        id: '54000000-0000-4000-8000-000000000001',
        version: 8,
        status: 'published' as const,
        durationMinutes: input.durationMinutes ?? null,
        slots: input.slots,
        publishedAt: '2026-09-14T00:00:00.000Z',
        createdAt: '2026-09-14T00:00:00.000Z'
      }))
    },
    payroll: {
      getRemittanceMarker: vi.fn(), setRemittanceMarker: vi.fn(),
      reconfirmRemittanceMarker: vi.fn(), listRemittanceMarkerHistory: vi.fn(),
      listWorkDetails: vi.fn(),
      getAdjustmentBook: vi.fn(),
      createManualAddition: vi.fn(),
      list: vi.fn(async () => ({ payroll: [], nextCursor: null })),
      get: vi.fn(),
      listEntries: vi.fn(async () => ({
        kind: 'items' as const,
        entries: [],
        nextCursor: null
      })),
      start: vi.fn()
      , correct: vi.fn(), reverse: vi.fn(), carryForward: vi.fn(), carryLateEarning: vi.fn(),
      recordPaymentCheck: vi.fn(), recordPaymentPaid: vi.fn(), reopenPayment: vi.fn()
    }
  };
}

describe('application', () => {
  it.each([false, true])('uses the real Auth session decision before room work (active=%s)', async (active) => {
    const authUserId = '35200000-0000-4000-8000-000000000001';
    const profileId = '35200000-0000-4000-8000-000000000002';
    const sessionId = '35200000-0000-4000-8000-000000000003';
    const token = `header.${Buffer.from(JSON.stringify({ session_id: sessionId })).toString('base64url')}.synthetic`;
    const query = {
      select: () => query,
      eq: () => query,
      single: async () => ({ data: {
        id: profileId, auth_user_id: authUserId, display_name: '합성 관리자',
        role: 'admin', status: 'active', must_change_password: false, locked_until: null
      }, error: null })
    };
    const rpc = vi.fn(async () => ({ data: active ? { code: 'OK', profile: (await query.single()).data }
      : { code: 'SESSION_REVOKED' }, error: null }));
    const clients = {
      publicClient: { auth: { getUser: vi.fn(async () => ({ data: { user: { id: authUserId } }, error: null })) } },
      admin: { from: () => query, rpc }
    } as unknown as SupabaseClients;
    const appServices = services();
    appServices.auth = new SupabaseAuthService(clients, env.ACCOUNT_PHONE_PEPPER);
    const app = await buildApp({ env, services: appServices, logger: false });
    try {
      const response = await app.inject({ method: 'GET', url: '/v1/rooms', headers: { authorization: `Bearer ${token}` } });
      expect(rpc).toHaveBeenCalledExactlyOnceWith('get_active_auth_context', { p_auth_user_id: authUserId, p_session_id: sessionId });
      expect(response.statusCode).toBe(active ? 200 : 401);
      if (active) {
        expect(appServices.rooms.list).toHaveBeenCalledOnce();
      } else {
        expect(response.json().error.code).toBe('SESSION_REVOKED');
        expect(appServices.rooms.list).not.toHaveBeenCalled();
        expect(response.body).not.toContain(token);
        expect(response.body).not.toContain(sessionId);
      }
    } finally {
      await app.close();
    }
  });

  it('returns health status', async () => {
    const app = await buildApp({ env, services: services(), logger: false });
    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'ok' });
    await app.close();
  });

  it('rejects protected routes without a bearer token', async () => {
    const app = await buildApp({ env, services: services(), logger: false });
    const response = await app.inject({ method: 'GET', url: '/v1/rooms' });

    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('MISSING_ACCESS_TOKEN');
    await app.close();
  });

  it('serializes only explicit room-move conflict metadata', async () => {
    const appServices = services();
    const conflict = {
      reloadResources: ['reservation', 'sourceRoom', 'targetRoom', 'roomMovePreview'] as const,
      latestVersions: {
        reservationVersion: 5,
        sourceRoomVersion: 8,
        targetRoomVersion: 13
      }
    };
    appServices.reservations.previewRoomMove = vi.fn(async () => {
      throw new AppError(
        409,
        'TARGET_ROOM_VERSION_CONFLICT',
        '도착 객실 상태가 변경됐습니다. 다시 확인해 주세요.',
        undefined,
        { ...conflict, reloadResources: [...conflict.reloadResources] }
      );
    });
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/reservations/11000000-0000-4000-8000-000000000001/room-change/preview',
      headers: { authorization: 'Bearer access-token' },
      payload: {
        targetRoomId: '12000000-0000-4000-8000-000000000001',
        reasonCode: 'GUEST_REQUEST',
        expectedReservationVersion: 4,
        expectedSourceRoomVersion: 8,
        expectedTargetRoomVersion: 12
      }
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      error: {
        code: 'TARGET_ROOM_VERSION_CONFLICT',
        message: '도착 객실 상태가 변경됐습니다. 다시 확인해 주세요.',
        conflict
      },
      requestId: response.json().requestId
    });
    expect(Object.keys(response.json().error).sort()).toEqual(['code', 'conflict', 'message']);
    await app.close();
  });

  it('serializes room-move idempotency reuse with the exact conflict envelope', async () => {
    const appServices = services();
    const conflict = {
      reloadResources: ['reservation', 'sourceRoom', 'targetRoom', 'roomMovePreview'] as const,
      latestVersions: {
        reservationVersion: 5,
        sourceRoomVersion: 8,
        targetRoomVersion: 13
      }
    };
    appServices.reservations.commitRoomMove = vi.fn(async () => {
      throw new AppError(
        409,
        'IDEMPOTENCY_KEY_REUSED',
        '이미 다른 요청에 사용한 Idempotency-Key입니다.',
        undefined,
        { ...conflict, reloadResources: [...conflict.reloadResources] }
      );
    });
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/reservations/11000000-0000-4000-8000-000000000001/room-change',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'room-move-reused-0001'
      },
      payload: {
        targetRoomId: '12000000-0000-4000-8000-000000000001',
        expectedReservationVersion: 4,
        expectedSourceRoomVersion: 8,
        expectedTargetRoomVersion: 12,
        evaluatedAt: '2026-09-16T08:00:00Z',
        expiresAt: '2026-09-16T08:05:00Z',
        effectiveAt: '2026-09-17T07:00:00Z',
        impactFingerprint: 'a'.repeat(64),
        reasonCode: 'GUEST_REQUEST'
      }
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      error: {
        code: 'IDEMPOTENCY_KEY_REUSED',
        message: '이미 다른 요청에 사용한 Idempotency-Key입니다.',
        conflict
      },
      requestId: response.json().requestId
    });
    await app.close();
  });

  it('returns Retry-After for durable password-verification limits', async () => {
    const appServices = services();
    appServices.auth.changePassword = vi.fn(async () => {
      throw new AppError(
        429,
        'PASSWORD_VERIFICATION_RATE_LIMITED',
        '비밀번호 확인 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        { 'Retry-After': '37' }
      );
    });
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/auth/password',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'password-retry-after-0001'
      },
      payload: { currentPassword: '1234', newPassword: '654321' }
    });

    expect(response.statusCode).toBe(429);
    expect(response.headers['retry-after']).toBe('37');
    expect(response.json().error.code).toBe('PASSWORD_VERIFICATION_RATE_LIMITED');
    await app.close();
  });

  it('returns rooms for an authenticated administrator', async () => {
    const app = await buildApp({ env, services: services(), logger: false });
    const response = await app.inject({
      method: 'GET',
      url: '/v1/rooms',
      headers: { authorization: 'Bearer access-token' }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().rooms).toHaveLength(1);
    expect(response.json().rooms[0]).toMatchObject({
      roomNumber: '117',
      evaluatedAt: '2026-09-16T08:00:00.000Z',
      reservationPhase: 'upcoming',
      serverTime: '2026-09-16T08:00:00.000Z',
      occupancyStatus: 'VACANT',
      reservationLifecycle: 'FUTURE',
      readinessStatus: 'READY',
      primaryDisplayStatus: 'READY',
      occupied: false,
      cleaningRequired: false,
      allocationReady: true
    });
    await app.close();
  });

  it('serves registered reports no-store with strict bounded query parameters', async () => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    const url = '/v1/rooms/11111111-1111-4111-8111-111111111111/reports';
    const headers = { authorization: 'Bearer access-token' };
    const result = await app.inject({ method: 'GET', url, headers });
    expect(result.statusCode).toBe(200);
    expect(result.headers['cache-control']).toBe('no-store');
    expect(result.json()).toMatchObject({ items: [], hasMore: false, nextCursor: null });
    expect(appServices.rooms.listReports).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }), '11111111-1111-4111-8111-111111111111', { limit: 5, cursor: undefined }
    );
    for (const query of ['limit=11', 'limit=0', 'limit=1&limit=2', 'status=open', 'cursor=', 'unknown=x']) {
      expect((await app.inject({ method: 'GET', url: `${url}?${query}`, headers })).statusCode).toBe(400);
    }
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
    await app.close();
  });

  it('passes one strict calendar serviceDate to the admin room board', async () => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    const headers = { authorization: 'Bearer access-token' };
    const response = await app.inject({
      method: 'GET',
      url: '/v1/rooms?serviceDate=2026-09-22',
      headers
    });

    expect(response.statusCode).toBe(200);
    expect(appServices.rooms.list).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }),
      { serviceDate: '2026-09-22' }
    );

    for (const query of [
      'serviceDate=2026-02-30',
      'serviceDate=2026-9-22',
      'serviceDate=2026-09-22&unexpected=true'
    ]) {
      const invalid = await app.inject({
        method: 'GET',
        url: `/v1/rooms?${query}`,
        headers
      });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json().error.code).toBe('VALIDATION_ERROR');
    }
    await app.close();
  });

  it('returns actionable operation blocks with the current room version', async () => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'GET',
      url: '/v1/rooms/11111111-1111-4111-8111-111111111111/operation-blocks?status=actionable',
      headers: { authorization: 'Bearer access-token' }
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toMatchObject({
      roomId: '11111111-1111-4111-8111-111111111111',
      roomStateVersion: 4,
      items: [{
        id: '50000000-0000-4000-8000-000000000001',
        status: 'active'
      }]
    });
    expect(appServices.rooms.listOperationBlocks).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }),
      '11111111-1111-4111-8111-111111111111',
      { limit: 50, cursor: undefined }
    );
    await app.close();
  });

  it('forwards bounded room-operation pagination and rejects malformed query fields', async () => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    const roomId = '11111111-1111-4111-8111-111111111111';
    const cursor = 'opaque.cursor';
    const page = await app.inject({
      method: 'GET',
      url: `/v1/rooms/${roomId}/issues?status=open&limit=25&cursor=${cursor}`,
      headers: { authorization: 'Bearer access-token' }
    });
    expect(page.statusCode).toBe(200);
    expect(appServices.rooms.listIssues).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }),
      roomId,
      { limit: 25, cursor }
    );

    for (const [query, code] of [
      ['limit=0', 'ROOM_OPERATION_PAGE_LIMIT_INVALID'],
      ['limit=101', 'ROOM_OPERATION_PAGE_LIMIT_INVALID'],
      ['limit=01', 'ROOM_OPERATION_PAGE_LIMIT_INVALID'],
      ['status=active&cursor=x', 'INVALID_ROOM_OPERATION_QUERY'],
      ['cursor=', 'INVALID_ROOM_OPERATION_CURSOR'],
      ['status=actionable&status=actionable', 'INVALID_ROOM_OPERATION_QUERY'],
      ['unknown=value', 'INVALID_ROOM_OPERATION_QUERY']
    ] as const) {
      const response = await app.inject({
        method: 'GET',
        url: `/v1/rooms/${roomId}/operation-blocks?${query}`,
        headers: { authorization: 'Bearer access-token' }
      });
      expect(response.statusCode, query).toBe(400);
      expect(response.json().error.code, query).toBe(code);
    }
    expect(appServices.rooms.listOperationBlocks).not.toHaveBeenCalled();
    await app.close();
  });

  it('records an admin occupancy correction with CAS, effective time, and idempotency', async () => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/rooms/11111111-1111-4111-8111-111111111111/occupancy-corrections',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'occupancy-correction-0001'
      },
      payload: {
        reservationId: '80000000-0000-4000-8000-000000000001',
        occupied: false,
        effectiveAt: '2026-09-20T00:00:00.000Z',
        expectedRoomVersion: 6,
        reasonCode: 'FRONT_DESK_VERIFIED'
      }
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().correction).toMatchObject({
      correctionId: '71000000-0000-4000-8000-000000000001',
      occupied: false,
      roomStateVersion: 7
    });
    expect(appServices.rooms.correctOccupancy).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }),
      expect.objectContaining({
        roomId: '11111111-1111-4111-8111-111111111111',
        reservationId: '80000000-0000-4000-8000-000000000001',
        idempotencyKey: 'occupancy-correction-0001'
      })
    );
    await app.close();
  });

  it.each(['maid', 'developer'] as const)('denies occupancy correction to %s', async (role) => {
    const appServices = services();
    appServices.auth.authenticate = vi.fn(async (accessToken: string) => ({
      authUserId: `auth-${role}`, profileId: `${role}-1`, displayName: role,
      role, mustChangePassword: false, accessToken
    }));
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/rooms/11111111-1111-4111-8111-111111111111/occupancy-corrections',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'occupancy-correction-denied-0001'
      },
      payload: {
        reservationId: '80000000-0000-4000-8000-000000000001',
        occupied: false,
        effectiveAt: '2026-09-20T00:00:00.000Z',
        expectedRoomVersion: 6,
        reasonCode: 'FRONT_DESK_VERIFIED'
      }
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('ADMIN_REQUIRED');
    expect(appServices.rooms.correctOccupancy).not.toHaveBeenCalled();
    await app.close();
  });

  it.each([
    'BLOCKED',
    'OCCUPIED',
    'ARRIVAL_PENDING',
    'RESERVATION_PRESENT',
    'CLEANING_REQUIRED',
    'READY',
    null
  ] as const)('records the %s display classification override without changing source axes', async (targetStatus) => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/rooms/11111111-1111-4111-8111-111111111111/display-status-overrides',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': `display-status-${targetStatus ?? 'clear'}`
      },
      payload: {
        targetStatus,
        expectedRoomVersion: 7,
        reasonCode: 'FRONT_DESK_VERIFIED'
      }
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().statusOverride).toMatchObject({
      overrideId: '72000000-0000-4000-8000-000000000001',
      targetStatus,
      roomStateVersion: 8
    });
    expect(appServices.rooms.overrideDisplayStatus).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }),
      expect.objectContaining({
        roomId: '11111111-1111-4111-8111-111111111111',
        targetStatus,
        expectedRoomVersion: 7
      })
    );
    await app.close();
  });

  it('returns open issues and rejects unsupported room-operation filters', async () => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'GET',
      url: '/v1/rooms/11111111-1111-4111-8111-111111111111/issues?status=open',
      headers: { authorization: 'Bearer access-token' }
    });
    const invalid = await app.inject({
      method: 'GET',
      url: '/v1/rooms/11111111-1111-4111-8111-111111111111/operation-blocks?status=active',
      headers: { authorization: 'Bearer access-token' }
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toMatchObject({
      roomId: '11111111-1111-4111-8111-111111111111',
      roomStateVersion: 5,
      items: [{
        id: '60000000-0000-4000-8000-000000000001',
        status: 'open'
      }]
    });
    expect(invalid.statusCode).toBe(400);
    expect(appServices.rooms.listOperationBlocks).not.toHaveBeenCalled();
    await app.close();
  });

  it.each(['admin', 'maid', 'developer'] as const)('keeps candle HTTP access narrow for %s', async (role) => {
    const appServices = services();
    appServices.auth.authenticate = vi.fn(async (accessToken: string) => ({ authUserId: 'synthetic', profileId: 'synthetic', displayName: '합성', role, mustChangePassword: false, accessToken }));
    appServices.rooms.listCandles = vi.fn(async () => ({ items: [], nextCursor: null }));
    appServices.rooms.mutateOperation = vi.fn(async () => ({ entityId: 'test', roomId: 'test', roomStateVersion: 2, recordedAt: '2026-09-30T00:00:00Z' }));
    const app = await buildApp({ env, services: appServices, logger: false });
    const headers = { authorization: 'Bearer token', 'idempotency-key': 'candle-route-key' };
    const roomId = '33000000-0000-4000-8000-000000000001';
    const read = await app.inject({ method: 'GET', url: `/v1/rooms/candles?roomId=${roomId}`, headers });
    const write = await app.inject({ method: 'POST', url: `/v1/rooms/${roomId}/candles`, headers, payload: { expectedRoomVersion: 1, reasonCode: 'CANDLE_COLLECTED', count: 0, physicallyVerified: true } });
    expect(read.statusCode).toBe(role === 'developer' ? 403 : 200);
    expect(write.statusCode).toBe(role === 'developer' ? 403 : 201);
    if (role !== 'developer') {
      expect(read.headers['cache-control']).toBe('no-store');
      expect(write.headers['cache-control']).toBe('no-store');
      for (const query of ['limit=51', 'limit=01', 'limit=1&limit=2', `roomId=${roomId}&cursor=${roomId}`, 'pin=true']) {
        expect((await app.inject({ method: 'GET', url: `/v1/rooms/candles?${query}`, headers })).statusCode).toBe(400);
      }
      for (const patch of [{ count: -1 }, { count: 2147483648 }, { count: 1.5 }, { assignmentId: roomId }]) {
        expect((await app.inject({ method: 'POST', url: `/v1/rooms/${roomId}/candles`, headers, payload: { expectedRoomVersion: 1, reasonCode: 'CANDLE_ADJUSTED', count: 1, ...patch } })).statusCode).toBe(400);
      }
    }
    if (role === 'maid') {
      expect((await app.inject({ method: 'GET', url: `/v1/rooms/${roomId}`, headers })).statusCode).toBe(403);
      expect((await app.inject({ method: 'POST', url: `/v1/rooms/${roomId}/issues`, headers, payload: {} })).statusCode).toBe(403);
    }
    await app.close();
  });

  it('returns the bounded room event timeline and rejects an invalid limit', async () => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'GET',
      url: '/v1/rooms/11111111-1111-4111-8111-111111111111/events?limit=12',
      headers: { authorization: 'Bearer access-token' }
    });
    const invalidResponses = await Promise.all(
      ['51', '01', '1.0', '%2B1'].map((limit) => app.inject({
        method: 'GET',
        url: `/v1/rooms/11111111-1111-4111-8111-111111111111/events?limit=${limit}`,
        headers: { authorization: 'Bearer access-token' }
      }))
    );

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toMatchObject({
      roomId: '11111111-1111-4111-8111-111111111111',
      roomStateVersion: 6,
      items: [{
        eventKey: 'occupancy:70000000-0000-4000-8000-000000000001',
        source: 'occupancy', category: 'occupancy', eventType: 'scheduled_check_in',
        actorDisplayName: null,
        entityId: '80000000-0000-4000-8000-000000000001'
      }]
    });
    expect(appServices.rooms.listEvents).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }),
      '11111111-1111-4111-8111-111111111111',
      12
    );
    expect(invalidResponses.map((item) => item.statusCode)).toEqual([400, 400, 400, 400]);
    expect(appServices.rooms.listEvents).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('does not expose room operation reads to a maid', async () => {
    const appServices = services();
    appServices.auth.authenticate = vi.fn(async (accessToken: string) => ({
      authUserId: 'auth-maid-1', profileId: 'maid-1', displayName: '메이드',
      role: 'maid' as const, mustChangePassword: false, accessToken
    }));
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'GET',
      url: '/v1/rooms/11111111-1111-4111-8111-111111111111/issues?status=open',
      headers: { authorization: 'Bearer access-token' }
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('ADMIN_REQUIRED');
    expect(appServices.rooms.listIssues).not.toHaveBeenCalled();
    await app.close();
  });

  it('returns the four room types with room counts for an administrator', async () => {
    const app = await buildApp({ env, services: services(), logger: false });
    const response = await app.inject({
      method: 'GET', url: '/v1/room-types',
      headers: { authorization: 'Bearer access-token' }
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json().items).toHaveLength(4);
    expect(response.json().items).toContainEqual(expect.objectContaining({
      code: 'standard', displayName: '스탠다드 더블 로프트',
      baseCleaningFee: 16000, baseOccupancy: 2, maxOccupancy: 2,
      active: true, version: 1, roomCount: 22
    }));
    await app.close();
  });

  it('does not expose room types to a maid', async () => {
    const appServices = services();
    appServices.auth.authenticate = vi.fn(async (accessToken: string) => ({
      authUserId: 'auth-maid-1', profileId: 'maid-1', displayName: '메이드',
      role: 'maid' as const, mustChangePassword: false, accessToken
    }));
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'GET', url: '/v1/room-types',
      headers: { authorization: 'Bearer access-token' }
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('ADMIN_REQUIRED');
    expect(appServices.rooms.listTypes).not.toHaveBeenCalled();
    await app.close();
  });

  it('exposes only the dedicated room catalog commands to a developer', async () => {
    const appServices = services();
    appServices.auth.authenticate = vi.fn(async (accessToken: string) => ({
      authUserId: 'auth-developer-1', profileId: 'developer-1', displayName: '개발자',
      role: 'developer' as const, mustChangePassword: false, accessToken
    }));
    appServices.rooms.previewRoomTypeCapacity = vi.fn(async (_actor, input) => ({
      roomTypeId: input.roomTypeId,
      current: { baseOccupancy: 2, maxOccupancy: 2, version: 1 },
      proposed: { baseOccupancy: input.baseOccupancy, maxOccupancy: input.maxOccupancy },
      roomCount: 22,
      activeReservationCount: 0,
      exceedingActiveReservationCount: 0,
      reasonCodes: [],
      impactFingerprint: 'a'.repeat(64),
      evaluatedAt: '2026-09-21T00:00:00.000Z',
      expiresAt: '2026-09-21T00:05:00.000Z'
    }));
    const app = await buildApp({ env, services: appServices, logger: false });
    const headers = { authorization: 'Bearer access-token' };
    const catalog = await app.inject({ method: 'GET', url: '/v1/developer/room-catalog', headers });
    expect(catalog.statusCode).toBe(200);
    expect(catalog.headers['cache-control']).toBe('no-store');
    expect(catalog.json().catalog.summary).toEqual({ total: 121, active: 121, inactive: 0 });

    const preview = await app.inject({
      method: 'POST',
      url: '/v1/developer/room-types/10000000-0000-4000-8000-000000000004/capacity/preview',
      headers,
      payload: { baseOccupancy: 2, maxOccupancy: 3, expectedVersion: 1 }
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().preview.maxOccupancy).toBeUndefined();
    expect(appServices.rooms.previewRoomTypeCapacity).toHaveBeenCalledOnce();

    const operational = await app.inject({ method: 'GET', url: '/v1/rooms', headers });
    expect(operational.statusCode).toBe(403);
    expect(operational.json().error.code).toBe('ADMIN_REQUIRED');
    await app.close();
  });

  it('rejects admin access and invalid capacity values on developer catalog routes', async () => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    const headers = { authorization: 'Bearer access-token' };
    const denied = await app.inject({ method: 'GET', url: '/v1/developer/room-catalog', headers });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe('DEVELOPER_REQUIRED');
    expect(appServices.rooms.getDeveloperCatalog).not.toHaveBeenCalled();
    await app.close();

    const developerServices = services();
    developerServices.auth.authenticate = vi.fn(async (accessToken: string) => ({
      authUserId: 'auth-developer-1', profileId: 'developer-1', displayName: '개발자',
      role: 'developer' as const, mustChangePassword: false, accessToken
    }));
    const developerApp = await buildApp({ env, services: developerServices, logger: false });
    for (const payload of [
      { baseOccupancy: 0, maxOccupancy: 2, expectedVersion: 1 },
      { baseOccupancy: 2, maxOccupancy: 0, expectedVersion: 1 },
      { baseOccupancy: 2.5, maxOccupancy: 3, expectedVersion: 1 },
      { baseOccupancy: 4, maxOccupancy: 3, expectedVersion: 1 }
    ]) {
      const response = await developerApp.inject({
        method: 'POST',
        url: '/v1/developer/room-types/10000000-0000-4000-8000-000000000004/capacity/preview',
        headers,
        payload
      });
      expect(response.statusCode).toBe(400);
    }
    expect(developerServices.rooms.previewRoomTypeCapacity).not.toHaveBeenCalled();
    await developerApp.close();
  });

  it('accepts a version-zero PIN edit through the no-store prepare route', async () => {
    const appServices = services();
    appServices.rooms.preparePinChange = vi.fn(async () => ({
      leaseId: '40000000-0000-4000-8000-000000000001',
      roomId: '11111111-1111-4111-8111-111111111111',
      currentPinVersion: 0,
      proposedPinVersion: 1,
      status: 'prepared',
      expiresAt: '2026-09-21T00:05:00.000Z'
    }));
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/rooms/11111111-1111-4111-8111-111111111111/pin-changes/prepare',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'room-pin-initial-test-0001'
      },
      payload: {
        pinDigits: '0012',
        expectedPinVersion: 0,
        reasonCode: 'ADMIN_PHYSICAL_CHANGE'
      }
    });

    expect(response.statusCode).toBe(201);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json().change).toMatchObject({
      currentPinVersion: 0,
      proposedPinVersion: 1,
      status: 'prepared'
    });
    expect(JSON.stringify(response.json())).not.toContain('0012');
    expect(appServices.rooms.preparePinChange).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }),
      {
        roomId: '11111111-1111-4111-8111-111111111111',
        pinDigits: '0012',
        expectedPinVersion: 0,
        reasonCode: 'ADMIN_PHYSICAL_CHANGE',
        idempotencyKey: 'room-pin-initial-test-0001'
      }
    );
    await app.close();
  });

  it('returns generated PIN material only in a no-store bootstrap response', async () => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/rooms/pins/bootstrap',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'room-pin-bootstrap-test-0001'
      },
      payload: { limit: 1 }
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual({
      bootstrap: {
        initializedRoomIds: ['11111111-1111-4111-8111-111111111111'],
        skippedRoomIds: [],
        initializedCount: 1,
        skippedCount: 0,
        remainingCount: 120,
        completedAt: '2026-09-13T00:00:00.000Z',
        generatedPins: [{
          roomId: '11111111-1111-4111-8111-111111111111',
          credential: '117-0042',
          pinVersion: 1,
          clearAfterSeconds: 30,
          expiresAt: '2026-09-13T00:00:30.000Z'
        }]
      }
    });
    expect(response.json().bootstrap.generatedPins[0].credential).toBe('117-0042');
    expect(JSON.stringify(response.json())).not.toMatch(/ciphertext|nonce|authTag/i);
    expect(appServices.rooms.bootstrapPins).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }),
      { limit: 1, idempotencyKey: 'room-pin-bootstrap-test-0001' }
    );
    await app.close();
  });

  it('confirms a generated PIN only through the admin no-store route', async () => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/rooms/11111111-1111-4111-8111-111111111111/pin/generated/confirm',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'generated-pin-confirm-test-0001'
      },
      payload: { expectedPinVersion: 1 }
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json().confirmation).toMatchObject({ pinVersion: 1, status: 'verified' });
    expect(appServices.rooms.confirmGeneratedPin).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }),
      {
        roomId: '11111111-1111-4111-8111-111111111111',
        expectedPinVersion: 1,
        idempotencyKey: 'generated-pin-confirm-test-0001'
      }
    );
    await app.close();
  });

  it('runs the reservation transition worker when an administrator profile is configured', async () => {
    const appServices = services();
    appServices.reservations.processDue = vi.fn(async () => ({
      asOf: '2026-08-29T00:00:00.000Z',
      checkedInCount: 0,
      checkedOutCount: 0,
      blockedCheckInCount: 0,
      purgedGuestNameCount: 0
    }));
    const app = await buildApp({
      env: {
        ...env,
        RESERVATION_SCHEDULER_ACTOR_PROFILE_ID: 'profile-1'
      },
      services: appServices,
      logger: false
    });

    await app.ready();

    expect(appServices.reservations.processDue).toHaveBeenCalledWith(
      expect.objectContaining({
        profileId: 'profile-1',
        role: 'admin'
      }),
      expect.stringMatching(/^reservation-scheduler-/)
    );
    const schedulerKey = String(
      (appServices.reservations.processDue as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]
    );
    const manualResponse = await app.inject({
      method: 'POST',
      url: '/v1/reservations/transitions/process',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': schedulerKey
      }
    });

    expect(manualResponse.statusCode).toBe(400);
    expect(manualResponse.json().error.code).toBe('RESERVED_IDEMPOTENCY_KEY');
    expect(appServices.reservations.processDue).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('rejects the scheduler idempotency namespace on the manual transition route', async () => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/reservations/transitions/process',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'reservation-scheduler-202609010430'
      }
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('RESERVED_IDEMPOTENCY_KEY');
    expect(appServices.reservations.processDue).not.toHaveBeenCalled();
    await app.close();
  });

  it('does not expose the global room projection to a maid', async () => {
    const appServices = services();
    appServices.auth.authenticate = vi.fn(async (accessToken: string) => ({
      authUserId: 'auth-maid-1',
      profileId: 'maid-1',
      displayName: '메이드',
      role: 'maid' as const,
      mustChangePassword: false,
      accessToken
    }));
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'GET',
      url: '/v1/rooms',
      headers: { authorization: 'Bearer access-token' }
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('ADMIN_REQUIRED');
    expect(appServices.rooms.list).not.toHaveBeenCalled();
    await app.close();
  });

  it('validates numeric login passwords', async () => {
    const app = await buildApp({ env, services: services(), logger: false });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { loginId: '관리자', password: 'abc' }
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('VALIDATION_ERROR');
    await app.close();
  });

  it('creates an individual maid account without exposing internal auth fields', async () => {
    const app = await buildApp({ env, services: services(), logger: false });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/accounts',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'account-create-0001'
      },
      payload: { displayName: '김민지', role: 'maid', phone: '010-1234-5678' }
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      account: { displayName: '김민지', loginId: '김민지', role: 'maid' },
      temporaryPassword: '5678'
    });
    expect(JSON.stringify(response.json())).not.toContain('@auth.castletheart.invalid');
    expect(JSON.stringify(response.json())).not.toContain('authUserId');
    await app.close();
  });

  it('blocks business routes until the temporary password is changed', async () => {
    const appServices = services();
    appServices.auth.authenticate = vi.fn(async (accessToken: string) => ({
      authUserId: 'auth-user-1',
      profileId: 'profile-1',
      displayName: '관리자 데모',
      role: 'admin' as const,
      mustChangePassword: true,
      accessToken
    }));
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'GET',
      url: '/v1/rooms',
      headers: { authorization: 'Bearer access-token' }
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    await app.close();
  });

  it('allows the four-digit temporary password but rejects five digits', async () => {
    const app = await buildApp({ env, services: services(), logger: false });
    const temporary = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { loginId: '김민지', password: '5678' }
    });
    const invalid = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { loginId: '김민지', password: '12345' }
    });

    expect(temporary.statusCode).toBe(200);
    expect(invalid.statusCode).toBe(400);
    await app.close();
  });

  it('returns the shared login rate-limit error contract', async () => {
    const app = await buildApp({ env, services: services(), logger: false });
    const responses = [];
    for (let attempt = 0; attempt < 11; attempt += 1) {
      responses.push(await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { loginId: '관리자', password: '123456' }
      }));
    }

    expect(responses.slice(0, 10).every((response) => response.statusCode === 200)).toBe(true);
    expect(responses[10]?.statusCode).toBe(429);
    expect(responses[10]?.json().error.code).toBe('LOGIN_RATE_LIMITED');
    expect(Number(responses[10]?.headers['retry-after'])).toBeGreaterThan(0);
    await app.close();
  });

  it('submits a maid weekly availability with an idempotency key', async () => {
    const appServices = services();
    appServices.auth.authenticate = vi.fn(async (accessToken: string) => ({
      authUserId: 'auth-maid-1',
      profileId: '11111111-1111-4111-8111-111111111111',
      displayName: '김민지',
      role: 'maid' as const,
      mustChangePassword: false,
      accessToken
    }));
    appServices.availability.submit = vi.fn(async (_actor, input) => ({
      id: '22222222-2222-4222-8222-222222222222',
      maidProfileId: '11111111-1111-4111-8111-111111111111',
      weekStart: input.weekStart,
      version: 1,
      status: 'submitted' as const,
      current: true,
      submittedAt: '2026-08-30T03:00:00.000Z',
      days: input.availableDates.map((workDate: string) => ({ workDate, available: true }))
    }));

    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/availability/submissions',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'availability-submit-0001'
      },
      payload: {
        weekStart: '2026-08-31',
        availableDates: ['2026-08-31', '2026-09-02'],
        expectedVersion: 0
      }
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().availability).toMatchObject({ version: 1, current: true });
    expect(appServices.availability.submit).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'maid' }),
      expect.objectContaining({ idempotencyKey: 'availability-submit-0001' })
    );
    await app.close();
  });

  it('requires an administrator for the availability candidate list', async () => {
    const appServices = services();
    appServices.auth.authenticate = vi.fn(async (accessToken: string) => ({
      authUserId: 'auth-maid-1',
      profileId: '11111111-1111-4111-8111-111111111111',
      displayName: '김민지',
      role: 'maid' as const,
      mustChangePassword: false,
      accessToken
    }));
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'GET',
      url: '/v1/availability/candidates?workDate=2026-08-31',
      headers: { authorization: 'Bearer access-token' }
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('ADMIN_REQUIRED');
    expect(appServices.availability.listCandidates).not.toHaveBeenCalled();
    await app.close();
  });

  it('creates a reservation through an administrator command without returning encrypted PII', async () => {
    const app = await buildApp({ env, services: services(), logger: false });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/reservations',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'reservation-create-0001'
      },
      payload: {
        roomId: '51000000-0000-4000-8000-000000000001',
        reservationType: 'standard',
        checkInAt: '2026-09-01T16:00:00+09:00',
        checkOutAt: '2026-09-02T11:00:00+09:00',
        guestCount: 2,
        guestName: '홍길동',
        expectedRoomVersion: 1
      }
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().reservation).toMatchObject({
      status: 'active',
      guestCount: 2,
      version: 1
    });
    expect(JSON.stringify(response.json())).not.toContain('guest_name_encrypted');
    expect(JSON.stringify(response.json())).not.toContain('홍길동');
    await app.close();
  });

  it('creates an open-ended long-stay and rejects a standard reservation without checkout', async () => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    const payload = {
      roomId: '51000000-0000-4000-8000-000000000001',
      reservationType: 'long_stay',
      checkInAt: '2026-09-01T16:00:00+09:00',
      checkOutAt: null,
      guestCount: 1,
      expectedRoomVersion: 1
    };
    const response = await app.inject({
      method: 'POST',
      url: '/v1/reservations',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'reservation-open-ended-create-0001'
      },
      payload
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().reservation).toMatchObject({
      reservationType: 'long_stay',
      checkOutAt: null,
      checkoutObligationId: null
    });
    expect(appServices.reservations.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ reservationType: 'long_stay', checkOutAt: null })
    );

    const invalid = await app.inject({
      method: 'POST',
      url: '/v1/reservations',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'reservation-standard-without-end-0001'
      },
      payload: { ...payload, reservationType: 'standard' }
    });
    expect(invalid.statusCode).toBe(400);
    expect(appServices.reservations.create).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('keeps the legacy reservation list envelope and adds bounded range mode', async () => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    const legacy = await app.inject({
      method: 'GET',
      url: '/v1/reservations',
      headers: { authorization: 'Bearer access-token' }
    });
    expect(legacy.statusCode).toBe(200);
    expect(legacy.json()).toEqual({ reservations: [] });
    expect(appServices.reservations.list).toHaveBeenCalledTimes(1);
    expect(appServices.reservations.listPage).not.toHaveBeenCalled();

    const ranged = await app.inject({
      method: 'GET',
      url: '/v1/reservations?from=2026-09-01T00%3A00%3A00Z&to=2026-09-30T00%3A00%3A00Z',
      headers: { authorization: 'Bearer access-token' }
    });
    expect(ranged.statusCode).toBe(200);
    expect(ranged.json()).toEqual({
      reservations: [],
      nextCursor: null,
      serverTime: '2026-09-16T08:00:00.000Z'
    });
    expect(appServices.reservations.listPage).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }),
      {
        from: '2026-09-01T00:00:00Z',
        to: '2026-09-30T00:00:00Z'
      }
    );
    await app.close();
  });

  it('dispatches the static reservation bookability preview before detail routes', async () => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/reservations/bookability/preview',
      headers: { authorization: 'Bearer access-token' },
      payload: {
        reservationType: 'standard',
        checkInAt: '2026-10-01T16:00:00+09:00',
        checkOutAt: '2026-10-02T11:00:00+09:00',
        guestCount: 2,
        roomTypeIds: [],
        excludeReservationId: null
      }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().preview).toMatchObject({
      candidates: [],
      commitAuthority: 'CREATE_OR_CHANGE_REVALIDATES'
    });
    expect(appServices.reservations.previewBookability).toHaveBeenCalledTimes(1);
    expect(appServices.reservations.previewBookability).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }),
      expect.objectContaining({
        reservationType: 'standard', roomTypeIds: [], excludeReservationId: null
      })
    );
    expect(appServices.reservations.get).not.toHaveBeenCalled();
    const omittedGuestCount = await app.inject({
      method: 'POST',
      url: '/v1/reservations/bookability/preview',
      headers: { authorization: 'Bearer access-token' },
      payload: {
        reservationType: 'standard',
        checkInAt: '2026-10-01T16:00:00+09:00',
        checkOutAt: '2026-10-02T11:00:00+09:00'
      }
    });
    expect(omittedGuestCount.statusCode).toBe(200);
    expect(appServices.reservations.previewBookability).toHaveBeenLastCalledWith(
      expect.objectContaining({ role: 'admin' }),
      expect.objectContaining({ guestCount: null })
    );
    const openEnded = await app.inject({
      method: 'POST',
      url: '/v1/reservations/bookability/preview',
      headers: { authorization: 'Bearer access-token' },
      payload: {
        reservationType: 'long_stay',
        checkInAt: '2026-10-01T16:00:00+09:00',
        checkOutAt: null,
        guestCount: null
      }
    });
    expect(openEnded.statusCode).toBe(200);
    expect(openEnded.json().preview).toMatchObject({
      reservationType: 'long_stay',
      checkOutAt: null,
      guestCount: null
    });
    const invalid = await app.inject({
      method: 'POST',
      url: '/v1/reservations/bookability/preview',
      headers: { authorization: 'Bearer access-token' },
      payload: {
        reservationType: 'standard',
        checkInAt: '2026-10-01T16:00:00+09:00',
        checkOutAt: null,
        guestCount: 2
      }
    });
    expect(invalid.statusCode).toBe(400);
    expect(appServices.reservations.previewBookability).toHaveBeenCalledTimes(3);

    const invalidGuestCount = await app.inject({
      method: 'POST',
      url: '/v1/reservations/bookability/preview',
      headers: { authorization: 'Bearer access-token' },
      payload: {
        reservationType: 'standard',
        checkInAt: '2026-10-01T16:00:00+09:00',
        checkOutAt: '2026-10-02T11:00:00+09:00',
        guestCount: 0
      }
    });
    expect(invalidGuestCount.statusCode).toBe(400);
    expect(appServices.reservations.previewBookability).toHaveBeenCalledTimes(3);
    await app.close();
  });

  it('previews and commits a strict before-check-in room move', async () => {
    const appServices = services();
    const reservationId = '41000000-0000-4000-8000-000000000001';
    const targetRoomId = '51000000-0000-4000-8000-000000000002';
    const evaluatedAt = '2026-09-16T08:00:00.000Z';
    const expiresAt = '2026-09-16T08:05:00.000Z';
    const impactFingerprint = 'a'.repeat(64);
    const preview = {
      mode: 'BEFORE_CHECKIN' as const,
      reservationType: 'standard' as const,
      eligible: true,
      rejectionReasonCodes: [],
      blockingReasonCodes: [],
      warnings: [],
      targetBlockReasonCodes: [],
      sourceOutcome: { occupancyStatus: 'VACANT' as const, readinessStatus: 'READY' as const, stateVersion: 1 },
      targetOutcome: { occupancyStatus: 'VACANT' as const, readinessStatus: 'READY' as const, stateVersion: 1 },
      impactFingerprint,
      evaluatedAt,
      expiresAt,
      effectiveAt: '2026-09-17T07:00:00.000Z',
      reservationId,
      reservationVersion: 1,
      stayId: '45000000-0000-4000-8000-000000000001',
      stayVersion: 1,
      sourceSegmentId: '46000000-0000-4000-8000-000000000001',
      sourceSegmentVersion: 1,
      sourceRoomId: '51000000-0000-4000-8000-000000000001',
      sourceRoomVersion: 1,
      targetRoomId,
      targetRoomVersion: 1,
      checkInAt: '2026-09-17T07:00:00.000Z',
      checkOutAt: '2026-09-18T02:00:00.000Z',
      guestCount: 2,
      preparationObligationId: '42000000-0000-4000-8000-000000000001',
      checkoutObligationId: '43000000-0000-4000-8000-000000000001',
      checkoutObligationVersion: 1,
      plannedCheckoutTargetId: '44000000-0000-4000-8000-000000000001',
      plannedCheckoutTargetVersion: 1
    };
    appServices.reservations.previewRoomMove = vi.fn(async () => preview);
    appServices.reservations.commitRoomMove = vi.fn(async () => ({
      reservation: {
        id: reservationId,
        roomId: targetRoomId,
        reservationType: 'standard' as const,
        checkInAt: preview.checkInAt,
        checkOutAt: preview.checkOutAt,
        guestCount: 2,
        status: 'active' as const,
        preparationObligationId: preview.preparationObligationId,
        checkoutObligationId: preview.checkoutObligationId,
        version: 2,
        actualCheckInAt: null,
        actualCheckoutAt: null,
        cancelledAt: null,
        createdAt: evaluatedAt,
        updatedAt: evaluatedAt
      },
      mode: 'BEFORE_CHECKIN' as const,
      evaluatedAt,
      expiresAt,
      effectiveAt: preview.effectiveAt,
      movedAt: '2026-09-16T08:01:00.000Z',
      sourceRoomId: preview.sourceRoomId,
      targetRoomId,
      sourceRoomVersion: 2,
      targetRoomVersion: 2,
      plannedCheckoutTargetId: preview.plannedCheckoutTargetId,
      plannedCheckoutTargetVersion: 2,
      sourceOutcome: { ...preview.sourceOutcome, stateVersion: 2 },
      targetOutcome: { ...preview.targetOutcome, stateVersion: 2 }
    }));
    const app = await buildApp({ env, services: appServices, logger: false });
    const previewResponse = await app.inject({
      method: 'POST',
      url: `/v1/reservations/${reservationId}/room-change/preview`,
      headers: { authorization: 'Bearer access-token' },
      payload: {
        targetRoomId,
        reasonCode: 'GUEST_REQUEST',
        expectedReservationVersion: 1,
        expectedSourceRoomVersion: 1,
        expectedTargetRoomVersion: 1
      }
    });
    const commitResponse = await app.inject({
      method: 'POST',
      url: `/v1/reservations/${reservationId}/room-change`,
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'reservation-room-move-0001'
      },
      payload: {
        targetRoomId,
        expectedReservationVersion: 1,
        expectedSourceRoomVersion: 1,
        expectedTargetRoomVersion: 1,
        evaluatedAt,
        expiresAt,
        effectiveAt: preview.effectiveAt,
        impactFingerprint,
        reasonCode: 'GUEST_REQUEST'
      }
    });
    const legacyCommitResponse = await app.inject({
      method: 'POST',
      url: `/v1/reservations/${reservationId}/room-change/commit`,
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'reservation-room-move-legacy'
      },
      payload: {
        targetRoomId,
        expectedReservationVersion: 1,
        expectedSourceRoomVersion: 1,
        expectedTargetRoomVersion: 1,
        evaluatedAt,
        expiresAt,
        effectiveAt: preview.effectiveAt,
        impactFingerprint,
        reasonCode: 'GUEST_REQUEST'
      }
    });

    expect(previewResponse.statusCode).toBe(200);
    expect(previewResponse.json().preview).toEqual(preview);
    expect(commitResponse.statusCode).toBe(200);
    expect(legacyCommitResponse.statusCode).toBe(404);
    expect(commitResponse.json().result).toMatchObject({
      evaluatedAt,
      expiresAt,
      effectiveAt: preview.effectiveAt,
      targetRoomId
    });
    expect(appServices.reservations.commitRoomMove).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }),
      expect.objectContaining({
        reservationId,
        reasonCode: 'GUEST_REQUEST',
        idempotencyKey: 'reservation-room-move-0001'
      })
    );
    for (const [caseName, historicalSegmentId] of [
      ['same-instant checked-out', '46000000-0000-4000-8000-000000000001'],
      ['cancelled retired', '46000000-0000-4000-8000-000000000009']
    ] as const) {
      appServices.reservations.previewRoomMove = vi.fn(async () => ({
        ...preview,
        mode: 'DURING_STAY' as const,
        sourceSegmentId: historicalSegmentId,
        eligible: false,
        rejectionReasonCodes: ['RESERVATION_NOT_ACTIVE' as const]
      }));
      const inactivePreviewResponse = await app.inject({
        method: 'POST',
        url: `/v1/reservations/${reservationId}/room-change/preview`,
        headers: { authorization: 'Bearer access-token' },
        payload: {
          targetRoomId,
          reasonCode: 'GUEST_REQUEST',
          expectedReservationVersion: 1,
          expectedSourceRoomVersion: 1,
          expectedTargetRoomVersion: 1
        }
      });
      expect(inactivePreviewResponse.statusCode, caseName).toBe(200);
      expect(inactivePreviewResponse.json().preview, caseName).toMatchObject({
        eligible: false,
        sourceSegmentId: historicalSegmentId,
        rejectionReasonCodes: ['RESERVATION_NOT_ACTIVE']
      });
    }
    await app.close();
  });

  it('passes through the during-stay room-move contract on the existing routes', async () => {
    const appServices = services();
    const reservationId = '41000000-0000-4000-8000-000000000001';
    const sourceRoomId = '51000000-0000-4000-8000-000000000001';
    const targetRoomId = '51000000-0000-4000-8000-000000000002';
    const effectiveAt = '2026-09-17T09:20:00.000Z';
    const evaluatedAt = '2026-09-17T09:19:00.000Z';
    const expiresAt = '2026-09-17T09:24:00.000Z';
    const sourceSegmentId = '46000000-0000-4000-8000-000000000001';
    const targetSegmentId = '46000000-0000-4000-8000-000000000002';
    const stayId = '45000000-0000-4000-8000-000000000001';
    const sourceCleaningTargetId = '44000000-0000-4000-8000-000000000002';
    appServices.reservations.previewRoomMove = vi.fn(async () => ({
      mode: 'DURING_STAY' as const,
      reservationType: 'standard' as const,
      eligible: true,
      rejectionReasonCodes: [],
      blockingReasonCodes: [],
      warnings: [],
      targetBlockReasonCodes: [],
      sourceOutcome: { occupancyStatus: 'OCCUPIED' as const, readinessStatus: 'READY' as const, stateVersion: 3 },
      targetOutcome: { occupancyStatus: 'VACANT' as const, readinessStatus: 'READY' as const, stateVersion: 4 },
      impactFingerprint: 'b'.repeat(64),
      evaluatedAt,
      expiresAt,
      effectiveAt,
      reservationId,
      reservationVersion: 2,
      stayId,
      stayVersion: 2,
      sourceSegmentId,
      sourceSegmentVersion: 1,
      sourceRoomId,
      sourceRoomVersion: 3,
      targetRoomId,
      targetRoomVersion: 4,
      checkInAt: '2026-09-16T07:00:00.000Z',
      checkOutAt: '2026-09-18T02:00:00.000Z',
      guestCount: 2,
      preparationObligationId: '42000000-0000-4000-8000-000000000001',
      checkoutObligationId: '43000000-0000-4000-8000-000000000001',
      checkoutObligationVersion: 1,
      plannedCheckoutTargetId: '44000000-0000-4000-8000-000000000001',
      plannedCheckoutTargetVersion: 1
    }));
    appServices.reservations.commitRoomMove = vi.fn(async () => ({
      reservation: {
        id: reservationId, roomId: sourceRoomId,
        reservationType: 'standard' as const,
        checkInAt: '2026-09-16T07:00:00.000Z', checkOutAt: '2026-09-18T02:00:00.000Z',
        guestCount: 2, status: 'active' as const,
        preparationObligationId: '42000000-0000-4000-8000-000000000001',
        checkoutObligationId: '43000000-0000-4000-8000-000000000001', version: 3,
        actualCheckInAt: '2026-09-16T07:00:00.000Z', actualCheckoutAt: null,
        cancelledAt: null, createdAt: evaluatedAt, updatedAt: effectiveAt
      },
      mode: 'DURING_STAY' as const,
      evaluatedAt, expiresAt, effectiveAt, movedAt: effectiveAt,
      sourceRoomId, targetRoomId, sourceRoomVersion: 4, targetRoomVersion: 5,
      plannedCheckoutTargetId: '44000000-0000-4000-8000-000000000001',
      plannedCheckoutTargetVersion: 2,
      sourceOutcome: { occupancyStatus: 'VACANT' as const, readinessStatus: 'CLEANING_REQUIRED' as const, stateVersion: 4 },
      targetOutcome: { occupancyStatus: 'OCCUPIED' as const, readinessStatus: 'READY' as const, stateVersion: 5 },
      stay: { id: stayId, version: 3, currentRoomId: sourceRoomId },
      segments: [
        { id: sourceSegmentId, roomId: sourceRoomId, startsAt: '2026-09-16T07:00:00.000Z', endsAt: effectiveAt },
        { id: targetSegmentId, roomId: targetRoomId, startsAt: effectiveAt, endsAt: '2026-09-18T02:00:00.000Z' }
      ],
      sourceCleaningTargetId,
      pinAccessEndsAt: effectiveAt
    }));
    const app = await buildApp({ env, services: appServices, logger: false });

    const previewResponse = await app.inject({
      method: 'POST',
      url: `/v1/reservations/${reservationId}/room-change/preview`,
      headers: { authorization: 'Bearer access-token' },
      payload: {
        targetRoomId, effectiveAt, reasonCode: 'GUEST_REQUEST',
        expectedReservationVersion: 2, expectedSourceRoomVersion: 3,
        expectedTargetRoomVersion: 4
      }
    });
    const commitResponse = await app.inject({
      method: 'POST',
      url: `/v1/reservations/${reservationId}/room-change`,
      headers: { authorization: 'Bearer access-token', 'idempotency-key': 'during-stay-move-0001' },
      payload: {
        targetRoomId, effectiveAt, evaluatedAt, expiresAt,
        impactFingerprint: 'b'.repeat(64), reasonCode: 'GUEST_REQUEST',
        expectedReservationVersion: 2, expectedSourceRoomVersion: 3,
        expectedTargetRoomVersion: 4
      }
    });

    expect(previewResponse.statusCode).toBe(200);
    expect(previewResponse.json().preview).toMatchObject({ mode: 'DURING_STAY', stayId, sourceSegmentId });
    expect(commitResponse.statusCode).toBe(200);
    expect(commitResponse.json().result).toMatchObject({
      mode: 'DURING_STAY', stay: { id: stayId, currentRoomId: sourceRoomId },
      sourceCleaningTargetId, pinAccessEndsAt: effectiveAt
    });
    expect(appServices.reservations.previewRoomMove).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }),
      expect.objectContaining({ reservationId, targetRoomId, effectiveAt })
    );
    await app.close();
  });

  it('accepts all six v9 array orders without changing role fields (#382)', async () => {
    const appServices = services();
    if (!appServices.cleaningTemplates) throw new Error('missing template service');
    const publish = vi.fn(async () => templateProjection() as Awaited<ReturnType<typeof appServices.cleaningTemplates.publishCheckout>>);
    appServices.cleaningTemplates.publishCheckout = publish;
    const app = await buildApp({ env, services: appServices, logger: false });
    try {
      for (const { name, body, fastifyAccepted } of flatTemplateSlotPermutations()) {
        const fixtureBefore = structuredClone(body);
        const before = publish.mock.calls.length;
        const response = await app.inject({
          method: 'POST', url: '/v1/cleaning-templates', payload: body,
          headers: { authorization: 'Bearer access-token', 'idempotency-key': 'template-permutation-fixture' }
        });
        expect(response.statusCode, name).toBe(fastifyAccepted ? 201 : 400);
        expect(response.headers['cache-control'], name).toBe('no-store');
        expect(publish.mock.calls.length, name).toBe(before + Number(fastifyAccepted));
        if (!fastifyAccepted) expect(response.json().error.code, name).toBe('VALIDATION_ERROR');
        else expect(response.json().template.slots, name).toEqual(flatTemplateRequest.slots);
        expect(body, name).toEqual(fixtureBefore);
      }
      expect(publish).toHaveBeenCalledTimes(6);
    } finally { await app.close(); }
  });

  it('validates shared v9 template wire fixtures before reaching the publisher', async () => {
    const appServices = services();
    if (!appServices.cleaningTemplates) throw new Error('missing template service');
    const publish = vi.fn(async () => templateProjection() as Awaited<ReturnType<typeof appServices.cleaningTemplates.publishCheckout>>);
    appServices.cleaningTemplates.publishCheckout = publish;
    const app = await buildApp({ env, services: appServices, logger: false });
    const send = (payload: unknown) => app.inject({
      method: 'POST', url: '/v1/cleaning-templates', payload: JSON.stringify(payload),
      headers: { authorization: 'Bearer access-token', 'idempotency-key': 'template-shared-fixture', 'content-type': 'application/json' }
    });
    try {
      for (const roomTypeCode of ['standard', 'premium', 'oceanPremium', 'oceanFamily']) {
        for (const expectedVersion of [0, 9]) {
          const response = await send({ ...flatTemplateRequest, roomTypeCode, expectedVersion });
          expect(response.statusCode).toBe(201);
          expect(response.headers['cache-control']).toBe('no-store');
        }
        for (const legacy of [false, true]) {
          expect((await send(historicalTemplateRequest(roomTypeCode, legacy))).statusCode).toBe(201);
        }
      }
      expect(publish).toHaveBeenCalledTimes(16);
      for (const [name, payload] of invalidFlatTemplateRequests()) {
        expect((await send(payload)).statusCode, name).toBe(400);
      }
      expect(publish).toHaveBeenCalledTimes(16);
      for (const code of ['CLEANING_TEMPLATE_VERSION_CONFLICT', 'IDEMPOTENCY_KEY_REUSED']) {
        publish.mockRejectedValueOnce(new AppError(409, code, '충돌'));
        expect((await send(flatTemplateRequest)).json().error.code).toBe(code);
      }
    } finally { await app.close(); }
  });

  it('lists and publishes strict checkout templates for active business admins', async () => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    const listed = await app.inject({
      method: 'GET',
      url: '/v1/cleaning-templates?cleaningKind=checkout',
      headers: { authorization: 'Bearer access-token' }
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.headers['cache-control']).toBe('no-store');
    expect(listed.json().templates.roomTypes).toHaveLength(4);

    const slots = Array.from({ length: 9 }, (_, displayOrder) => ({
      slotKey: displayOrder === 0 ? 'tv-on' : displayOrder === 1 ? 'entry-storage' :
        displayOrder === 8 ? 'extra-proof' : `slot-${displayOrder}`,
      displayOrder,
      required: displayOrder < 8,
      label: `사진 ${displayOrder + 1}`,
      maxPhotos: displayOrder === 8 ? 10 : 1
    }));
    const published = await app.inject({
      method: 'POST',
      url: '/v1/cleaning-templates',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'cleaning-template-publish-0001'
      },
      payload: {
        roomTypeCode: 'standard', cleaningKind: 'checkout', expectedVersion: 0, slots
      }
    });
    expect(published.statusCode).toBe(201);
    expect(published.headers['cache-control']).toBe('no-store');
    expect(published.json().template).toMatchObject({ version: 8, status: 'published' });
    expect(appServices.cleaningTemplates?.publishCheckout).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }),
      expect.objectContaining({
        roomTypeCode: 'standard',
        durationMinutes: null,
        idempotencyKey: 'cleaning-template-publish-0001'
      })
    );

    const legacyReplaySlots = Array.from({ length: 10 }, (_, displayOrder) => ({
      slotKey: displayOrder === 0 ? 'tv-on' : `legacy-${displayOrder}`,
      displayOrder,
      required: displayOrder < 9,
      label: `과거 사진 ${displayOrder + 1}`
    }));
    const legacyReplay = await app.inject({
      method: 'POST', url: '/v1/cleaning-templates',
      headers: { authorization: 'Bearer access-token', 'idempotency-key': 'template-v7-replay' },
      payload: {
        roomTypeCode: 'standard', cleaningKind: 'checkout', expectedVersion: 0,
        durationMinutes: 60, slots: legacyReplaySlots
      }
    });
    expect(legacyReplay.statusCode).toBe(201);

    const firstSlot = slots[0];
    if (!firstSlot) throw new Error('slot fixture is empty');
    const invalidRows: typeof slots = [
      { ...firstSlot, displayOrder: 1 },
      { ...firstSlot, slotKey: 'TV_ON' },
      { ...firstSlot, label: '' }
    ];
    for (const invalid of invalidRows) {
      const badSlots = [...slots]; badSlots[0] = invalid;
      const response = await app.inject({
        method: 'POST', url: '/v1/cleaning-templates',
        headers: { authorization: 'Bearer access-token', 'idempotency-key': `template-invalid-${invalid.slotKey}` },
        payload: { roomTypeCode: 'standard', cleaningKind: 'checkout', expectedVersion: 0, durationMinutes: 60, slots: badSlots }
      });
      expect(response.statusCode).toBe(400);
    }
    for (const [name, invalidSlots] of [
      ['entry-number', slots.map((slot, index) => index === 2 ? { ...slot, slotKey: 'entry-number' } : slot)],
      ['former-v7-count', [...slots, { ...firstSlot, slotKey: 'slot-9', displayOrder: 9 }]],
      ['bad-extra-limit', slots.map((slot) => slot.slotKey === 'extra-proof' ? { ...slot, maxPhotos: 9 } : slot)]
    ] as const) {
      const response = await app.inject({
        method: 'POST', url: '/v1/cleaning-templates',
        headers: { authorization: 'Bearer access-token', 'idempotency-key': `template-invalid-${name}` },
        payload: { roomTypeCode: 'standard', cleaningKind: 'checkout', expectedVersion: 0, slots: invalidSlots }
      });
      expect(response.statusCode).toBe(400);
    }
    expect(appServices.cleaningTemplates?.publishCheckout).toHaveBeenCalledTimes(2);
    await app.close();
  });

  it('lists payroll projections for an authenticated reader without side effects', async () => {
    const appServices = services();
    appServices.payroll.list = vi.fn(async () => ({ payroll: [], nextCursor: null }));
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'GET',
      url: '/v1/payroll?weekStart=2026-08-24',
      headers: { authorization: 'Bearer access-token' }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ payroll: [], nextCursor: null });
    expect(appServices.payroll.list).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }),
      expect.objectContaining({ weekStart: '2026-08-24' })
    );

    for (const url of [
      '/v1/payroll/?weekStart=2026-08-24',
      '/v1/payroll/extra?weekStart=2026-08-24'
    ]) {
      const alias = await app.inject({
        method: 'GET',
        url,
        headers: { authorization: 'Bearer access-token' }
      });
      expect(alias.statusCode).toBe(404);
    }
    await app.close();
  });

  it('keeps Fastify payroll query parsing identical to the strict Edge contract', async () => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    for (const url of [
      '/v1/payroll?weekStart=2026-08-24&limit=1e1',
      '/v1/payroll?weekStart=2026-08-24&limit=1.0',
      '/v1/payroll?weekStart=2026-08-24&limit=%2010%20',
      '/v1/payroll?weekStart=2026-08-24&limit=10&limit=9',
      '/v1/payroll?weekStart=2026-08-24&unknown=1',
      '/v1/payroll/entries?weekStart=2026-08-24&maidProfileId=62000000-0000-4000-8000-000000000001&kind=items&limit=25&kind=lateEarnings'
    ]) {
      const response = await app.inject({
        method: 'GET',
        url,
        headers: { authorization: 'Bearer access-token' }
      });
      expect(response.statusCode, url).toBe(400);
      expect(response.json().error.code, url).toBe('VALIDATION_ERROR');
    }
    expect(appServices.payroll.list).not.toHaveBeenCalled();
    expect(appServices.payroll.listEntries).not.toHaveBeenCalled();
    await app.close();
  });

  it('resolves one materialized payroll cycle by stable ID without side effects', async () => {
    const appServices = services();
    const cycleId = '76000000-0000-4000-8000-000000000001';
    appServices.payroll.get = vi.fn(async () => ({ cycleId, status: 'check' } as never));
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'GET',
      url: `/v1/payroll/${cycleId}`,
      headers: { authorization: 'Bearer access-token' }
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual({ payroll: { cycleId, status: 'check' } });
    expect(appServices.payroll.get).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }),
      cycleId
    );

    for (const [url, expected] of [
      [`/v1/payroll/${cycleId}?extra=1`, 400],
      ['/v1/payroll/not-a-uuid', 404]
    ] as const) {
      const invalid = await app.inject({
        method: 'GET', url, headers: { authorization: 'Bearer access-token' }
      });
      expect(invalid.statusCode).toBe(expected);
    }
    await app.close();
  });

  it('pages payroll entries through the authenticated reader contract', async () => {
    const appServices = services();
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'GET',
      url: '/v1/payroll/entries?weekStart=2026-08-24&maidProfileId=62000000-0000-4000-8000-000000000001&kind=items&limit=25',
      headers: { authorization: 'Bearer access-token' }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ kind: 'items', entries: [], nextCursor: null });
    expect(appServices.payroll.listEntries).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }),
      expect.objectContaining({ kind: 'items', limit: 25 })
    );
    await app.close();
  });

  it('fails closed when any payroll HTTP envelope exceeds 128 KiB', async () => {
    const huge = '가'.repeat(128 * 1024);
    const appServices = services();
    appServices.payroll.list = vi.fn(async () => ({ payroll: [{ huge }] as never, nextCursor: null }));
    appServices.payroll.listEntries = vi.fn(async () => ({
      kind: 'items' as const,
      entries: [{ huge }] as never,
      nextCursor: null
    }));
    appServices.payroll.get = vi.fn(async () => ({ huge } as never));
    appServices.payroll.start = vi.fn(async () => ({ huge } as never));
    const app = await buildApp({ env, services: appServices, logger: false });
    const requests = [
      app.inject({
        method: 'GET',
        url: '/v1/payroll?weekStart=2026-08-24',
        headers: { authorization: 'Bearer access-token' }
      }),
      app.inject({
        method: 'GET',
        url: '/v1/payroll/entries?weekStart=2026-08-24&maidProfileId=62000000-0000-4000-8000-000000000001&kind=items',
        headers: { authorization: 'Bearer access-token' }
      }),
      app.inject({
        method: 'GET',
        url: '/v1/payroll/76000000-0000-4000-8000-000000000001',
        headers: { authorization: 'Bearer access-token' }
      }),
      app.inject({
        method: 'POST',
        url: '/v1/payroll/start',
        headers: {
          authorization: 'Bearer access-token',
          'idempotency-key': 'payroll-start-size-cap'
        },
        payload: {
          maidProfileId: '62000000-0000-4000-8000-000000000001',
          weekStart: '2026-08-24',
          expectedVersion: 0
        }
      })
    ];
    for (const request of requests) {
      const response = await request;
      expect(response.statusCode).toBe(500);
      expect(response.json().error.code).toBe('PAYROLL_RESPONSE_TOO_LARGE');
    }
    await app.close();
  });

  it('starts payroll with an exact body and Idempotency-Key', async () => {
    const appServices = services();
    appServices.payroll.start = vi.fn(async (_actor, input) => ({
      cycleId: '61000000-0000-4000-8000-000000000001',
      maidProfileId: input.maidProfileId,
      weekStart: input.weekStart,
      status: 'paying' as const,
      version: 1,
      lockedAmount: 30000,
      paymentStartedAt: '2026-09-10T00:00:00Z',
      itemCount: 1,
      totalAmount: 30000,
      items: [],
      itemsNextCursor: null,
      lateEarningCount: 0,
      lateEarningAmount: 0,
      lateEarnings: [],
      lateEarningsNextCursor: null
      , offsetSettled: false, adjustmentAmount: 0, carryInAmount: 0,
      carryOutAmount: 0, payableAmount: 30000, adjustmentCount: 0
      , paymentAttemptId: '61500000-0000-4000-8000-000000000001', paymentAttemptNumber: 1,
      paidAt: null, checkReasonCode: null, lastReopenReasonCode: null
    }));
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/payroll/start',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'payroll-start-0001'
      },
      payload: {
        maidProfileId: '62000000-0000-4000-8000-000000000001',
        weekStart: '2026-08-24',
        expectedVersion: 0
      }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().payroll.status).toBe('paying');
    expect(appServices.payroll.start).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }),
      expect.objectContaining({ idempotencyKey: 'payroll-start-0001' })
    );

    const invalid = await app.inject({
      method: 'POST',
      url: '/v1/payroll/start',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'payroll-start-0002'
      },
      payload: {
        maidProfileId: '62000000-0000-4000-8000-000000000001',
        weekStart: '2026-08-24',
        expectedVersion: 0,
        amount: 30000
      }
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe('VALIDATION_ERROR');
    const queryAlias = await app.inject({
      method: 'POST',
      url: '/v1/payroll/start?amount=30000',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'payroll-start-0004'
      },
      payload: {
        maidProfileId: '62000000-0000-4000-8000-000000000001',
        weekStart: '2026-08-24',
        expectedVersion: 0
      }
    });
    expect(queryAlias.statusCode).toBe(400);
    await app.close();
  });

  it('ports signed correction, reversal, carry-forward and late earning carry with no-store', async () => {
    const appServices = services();
    const adjustment = {
      adjustmentId: '71000000-0000-4000-8000-000000000001', maidProfileId: '62000000-0000-4000-8000-000000000001',
      bookVersion: 1, amount: -1000, currency: 'KRW' as const, reasonCode: 'earning_correction' as const,
      rootEarningId: '72000000-0000-4000-8000-000000000001', correctionOfEarningId: '72000000-0000-4000-8000-000000000001',
      availableWeekStart: '2026-08-24', createdAt: '2026-09-10T00:00:00Z', alreadyClaimed: false
    };
    appServices.payroll.correct = vi.fn(async () => adjustment);
    appServices.payroll.reverse = vi.fn(async () => ({ ...adjustment, bookVersion: 2, amount: 1000,
      reasonCode: 'adjustment_reversal' as const, correctionOfEarningId: undefined,
      reversalOfAdjustmentId: adjustment.adjustmentId }));
    appServices.payroll.carryLateEarning = vi.fn(async () => ({ ...adjustment, amount: 1000,
      reasonCode: 'late_earning_carry' as const, correctionOfEarningId: undefined,
      lateCarriedEarningId: adjustment.rootEarningId }));
    appServices.payroll.carryForward = vi.fn(async () => ({
      cycleId: '73000000-0000-4000-8000-000000000001', maidProfileId: adjustment.maidProfileId,
      weekStart: '2026-08-24', status: 'open' as const, version: 1, lockedAmount: null,
      paymentStartedAt: null, itemCount: 0, totalAmount: 0, items: [], itemsNextCursor: null,
      lateEarningCount: 0, lateEarningAmount: 0, lateEarnings: [], lateEarningsNextCursor: null,
      offsetSettled: true, adjustmentAmount: -1000, carryInAmount: 0, carryOutAmount: -1000,
      payableAmount: -1000, adjustmentCount: 1
      , paymentAttemptId: null, paymentAttemptNumber: null, paidAt: null,
      checkReasonCode: null, lastReopenReasonCode: null
    }));
    const app = await buildApp({ env, services: appServices, logger: false });
    const requests = [
      ['POST', '/v1/payroll/adjustments/corrections', { sourceEarningId: adjustment.rootEarningId, amount: -1000, expectedVersion: 0 }, 201],
      ['POST', '/v1/payroll/adjustments/reversals', { sourceAdjustmentId: adjustment.adjustmentId, expectedVersion: 1 }, 201],
      ['POST', '/v1/payroll/carry-forward', { maidProfileId: adjustment.maidProfileId, weekStart: '2026-08-24', expectedVersion: 0 }, 200],
      ['POST', `/v1/payroll/late-earnings/${adjustment.rootEarningId}/carry`, { expectedVersion: 1 }, 201]
    ] as const;
    for (const [method, url, payload, status] of requests) {
      const response = await app.inject({ method, url, payload, headers: {
        authorization: 'Bearer access-token', 'idempotency-key': `payroll-${status}-${url.length}`
      } });
      expect(response.statusCode, url).toBe(status);
      expect(response.headers['cache-control'], url).toBe('no-store');
    }
    const unauthorized = await app.inject({
      method: 'POST',
      url: '/v1/payroll/carry-forward',
      headers: { 'idempotency-key': 'payroll-no-store-error' },
      payload: { maidProfileId: adjustment.maidProfileId, weekStart: '2026-08-24', expectedVersion: 0 }
    });
    expect(unauthorized.statusCode).toBe(401);
    expect(unauthorized.headers['cache-control']).toBe('no-store');
    await app.close();
  });

  it('records only exact external payment result bodies with no-store', async () => {
    const appServices = services();
    const paymentResult = {
      paymentResultId: '74000000-0000-4000-8000-000000000001',
      paymentAttemptId: '75000000-0000-4000-8000-000000000001',
      payrollCycleId: '76000000-0000-4000-8000-000000000001', resultType: 'paid' as const,
      beforeStatus: 'paying' as const, afterStatus: 'paid' as const, cycleVersion: 2,
      lockedAmount: 30000, paymentMethod: 'bank_transfer' as const,
      providerReferenceId: 'BANK.AB12', occurredAt: '2026-09-10T00:00:00Z'
    };
    appServices.payroll.recordPaymentPaid = vi.fn(async () => paymentResult);
    appServices.payroll.recordPaymentCheck = vi.fn(async () => ({ ...paymentResult, resultType: 'check' as const,
      afterStatus: 'check' as const, paymentMethod: undefined, providerReferenceId: undefined,
      reasonCode: 'TRANSFER_RESULT_UNCERTAIN' as const }));
    appServices.payroll.reopenPayment = vi.fn(async () => ({ ...paymentResult, resultType: 'reopened' as const,
      afterStatus: 'open' as const, paymentMethod: undefined, providerReferenceId: undefined,
      reasonCode: 'NO_TRANSFER_CONFIRMED' as const }));
    const app = await buildApp({ env, services: appServices, logger: false });
    for (const [suffix, payload] of [
      ['check', { expectedVersion: 1, reasonCode: 'TRANSFER_RESULT_UNCERTAIN' }],
      ['paid', { expectedVersion: 1, paymentMethod: 'bank_transfer', providerReferenceId: 'bank.ab12' }],
      ['reopen', { expectedVersion: 1, reasonCode: 'NO_TRANSFER_CONFIRMED' }]
    ] as const) {
      const response = await app.inject({ method: 'POST',
        url: `/v1/payroll/payment-attempts/${paymentResult.paymentAttemptId}/${suffix}`,
        headers: { authorization: 'Bearer access-token', 'idempotency-key': `payment-${suffix}-result` }, payload });
      expect(response.statusCode, suffix).toBe(200);
      expect(response.headers['cache-control'], suffix).toBe('no-store');
    }
    for (const extra of [{ amount: 1 }, { paidAt: '2026-09-10T00:00:00Z' },
      { receipt: 'secret' }, { payeeAccount: 'private' }]) {
      const response = await app.inject({ method: 'POST',
        url: `/v1/payroll/payment-attempts/${paymentResult.paymentAttemptId}/paid`,
        headers: { authorization: 'Bearer access-token', 'idempotency-key': `payment-reject-${Object.keys(extra)[0]}` },
        payload: { expectedVersion: 1, paymentMethod: 'bank_transfer', providerReferenceId: 'BANK.AB12', ...extra } });
      expect(response.statusCode).toBe(400);
      expect(response.headers['cache-control']).toBe('no-store');
    }
    const zeroVersion = await app.inject({ method: 'POST',
      url: `/v1/payroll/payment-attempts/${paymentResult.paymentAttemptId}/check`,
      headers: { authorization: 'Bearer access-token', 'idempotency-key': 'payment-zero-version' },
      payload: { expectedVersion: 0, reasonCode: 'TRANSFER_RESULT_UNCERTAIN' } });
    expect(zeroVersion.statusCode).toBe(400);
    expect(zeroVersion.headers['cache-control']).toBe('no-store');
    expect(appServices.payroll.recordPaymentCheck).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('requires exact business admin role for payroll start', async () => {
    const appServices = services();
    appServices.auth.authenticate = vi.fn(async (accessToken: string) => ({
      authUserId: 'auth-maid-1',
      profileId: '62000000-0000-4000-8000-000000000001',
      displayName: '메이드',
      role: 'maid' as const,
      mustChangePassword: false,
      accessToken
    }));
    const app = await buildApp({ env, services: appServices, logger: false });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/payroll/start',
      headers: {
        authorization: 'Bearer access-token',
        'idempotency-key': 'payroll-start-0003'
      },
      payload: {
        maidProfileId: '62000000-0000-4000-8000-000000000001',
        weekStart: '2026-08-24',
        expectedVersion: 0
      }
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('ADMIN_REQUIRED');
    expect(appServices.payroll.start).not.toHaveBeenCalled();
    await app.close();
  });

  it('registers limited discovery/single/complete and keeps the verified session in submission identity', async () => {
    const id = (n: number) => `69000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const identity = { profileId: id(90), sessionId: id(91), role: 'maid' as const, profileStatus: 'deactivation_pending' };
    const attempt = { attemptId: id(1), assignmentId: id(2), cleaningTargetId: id(5), maidProfileId: id(90), assignmentRevision: 3,
      executionVersion: 2, status: 'in_progress', startedAt: '2026-10-03T00:00:00Z', fieldCompletedAt: null,
      endedAt: null, effectiveAt: '2026-10-03T00:00:00Z', recordedAt: '2026-10-03T00:00:00Z' };
    const capability = { capabilityId: id(7), attemptId: id(1), assignmentId: id(2), assignmentRevision: 3, kind: 'finish_current',
      allowedActions: ['complete_field_work'], issuedAt: '2026-10-03T00:00:00Z', expiresAt: '2026-10-03T02:00:00Z', revokedAt: null };
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const limited = new LimitedAttemptService({ rpc: async (name, args) => {
      calls.push({ name, args });
      const data = name === 'list_limited_cleaning_attempts' ? { profileStatus: identity.profileStatus, evaluatedAt: '2026-10-03T01:00:00Z', items: [] }
        : name === 'get_limited_cleaning_attempt' ? { attempt, capability, profileStatus: identity.profileStatus }
        : { attempt: { ...attempt, status: 'field_completed', executionVersion: 3, fieldCompletedAt: '2026-10-03T01:00:00Z', endedAt: '2026-10-03T01:00:00Z' },
          capability: { ...capability, kind: 'upload_submit', allowedActions: ['upload_evidence', 'validate_evidence', 'submit'] }, profileStatus: 'upload_only',
          profileVersion: 2, nextAttempt: null, effectiveAt: '2026-10-03T01:00:00Z', recordedAt: '2026-10-03T01:00:00Z' };
      return { data, error: null };
    } });
    const photoServices = { authenticate: vi.fn(async () => identity), service: {}, denied: vi.fn() } as unknown as PhotoHttpServices;
    const create = vi.fn(async () => ({ id: id(8), attemptId: id(1) }));
    const appServices = services();
    appServices.auth.authenticate = vi.fn(async () => { throw new Error('ordinary active-only auth must not run'); });
    const app = await buildApp({ env, services: appServices, logger: false, photoServices, limitedAttemptService: limited,
      submissionService: { create } as unknown as SubmissionService });
    for (const url of ['/v1/limited/attempts', `/v1/limited/attempts/${id(1)}?assignmentRevision=3`]) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode).toBe(200); expect(response.headers['cache-control']).toBe('no-store');
    }
    const complete = await app.inject({ method: 'POST', url: `/v1/limited/attempts/${id(1)}/complete-field-work`,
      headers: { 'idempotency-key': 'limited-build-app-01' }, payload: { expectedExecutionVersion: 2, expectedAssignmentId: id(2), expectedAssignmentRevision: 3 } });
    expect(complete.statusCode).toBe(200);
    expect(calls.map((call) => call.name)).toEqual(['list_limited_cleaning_attempts', 'get_limited_cleaning_attempt', 'complete_limited_cleaning_attempt_field_work']);
    expect(calls.every((call) => call.args.p_actor_profile_id === id(90) && call.args.p_session_id === id(91))).toBe(true);
    const submit = await app.inject({ method: 'POST', url: `/v1/attempts/${id(1)}/submissions`, headers: { 'idempotency-key': 'submit-build-app-01' },
      payload: { clientSubmissionId: id(8), expectedRevision: 0, candleCount: 0 } });
    expect(submit.statusCode).toBe(201);
    expect(create).toHaveBeenCalledWith({ profileId: id(90), sessionId: id(91), role: 'maid', mustChangePassword: false }, id(1), id(8), 0, 0, 'submit-build-app-01');
    expect(appServices.auth.authenticate).not.toHaveBeenCalled();
    await app.close();
  });

  it('exposes bounded developer/admin PIN Sheet status and fenced full-resync routes', async () => {
    const appServices = services();
    appServices.roomPinSheetOperations = {
      status: vi.fn(async () => ({
        pending: 0, failed: 0, operatorBlocked: false, oldestPendingAt: null,
        lastSuccessAt: null, lastErrorCode: null, version: 4,
        checkedAt: '2026-09-13T00:00:00.000Z'
      })),
      requestFullResync: vi.fn(async () => ({ status: 'pending' as const, roomCount: 137, version: 4 }))
    };
    const app = await buildApp({ env, services: appServices, logger: false });
    const status = await app.inject({ method: 'GET', url: '/v1/room-pin-sheet-sync/status',
      headers: { authorization: 'Bearer access-token' } });
    expect(status.statusCode).toBe(200);
    expect(status.headers['cache-control']).toBe('no-store');
    expect(Object.keys(status.json().sync).sort()).toEqual([
      'checkedAt', 'failed', 'lastErrorCode', 'lastSuccessAt', 'oldestPendingAt',
      'operatorBlocked', 'pending', 'version'
    ]);
    const accepted = await app.inject({ method: 'POST', url: '/v1/room-pin-sheet-sync/full-resync',
      headers: { authorization: 'Bearer access-token', 'idempotency-key': 'full-resync-route-0001' },
      payload: { expectedVersion: 4 } });
    expect(accepted.statusCode).toBe(202);
    expect(accepted.headers['cache-control']).toBe('no-store');
    expect(accepted.json()).toEqual({ sync: { status: 'pending', roomCount: 137, version: 4 } });
    expect(appServices.roomPinSheetOperations.requestFullResync).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'admin' }), 4, 'full-resync-route-0001', undefined
    );
    const extra = await app.inject({ method: 'POST', url: '/v1/room-pin-sheet-sync/full-resync',
      headers: { authorization: 'Bearer access-token', 'idempotency-key': 'full-resync-route-0002' },
      payload: { expectedVersion: 4, spreadsheetId: 'forbidden' } });
    expect(extra.statusCode).toBe(400);
    await app.close();
  });
});


describe('#711 room fixed memo batch HTTP', () => {
  it('performs one no-store admin read and denies malformed or unauthorized requests before the RPC', async () => {
    const roomId = 'ac000000-0000-4000-8000-000000000711';
    const profileId = 'bc000000-0000-4000-8000-000000000711';
    const sessionId = 'cc000000-0000-4000-8000-000000000711';
    const token = `header.${Buffer.from(JSON.stringify({ session_id: sessionId })).toString('base64url')}.sig`;
    const actor = { authUserId: profileId, profileId, displayName: '합성', accessToken: token,
      role: 'admin' as const, mustChangePassword: false };
    const result = { items: [{ roomId, version: 0, memo: null, updatedAt: null }] };
    const rpc = vi.fn().mockResolvedValue({ data: result, error: null });
    const appServices = services();
    vi.mocked(appServices.auth.authenticate).mockResolvedValue(actor);
    appServices.rooms = new SupabaseRoomService({ admin: { rpc } } as unknown as SupabaseClients);
    const app = await buildApp({ env, services: appServices, logger: false });
    const url = '/v1/rooms/fixed-memos/batch';
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const payload = JSON.stringify({ roomIds: [roomId.toUpperCase()] });
    try {
      const response = await app.inject({ method: 'POST', url, headers, payload });
      expect(response.statusCode).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toEqual(result);
      expect(rpc).toHaveBeenCalledWith('get_room_fixed_memos_batch', {
        p_actor_profile_id: profileId, p_session_id: sessionId, p_room_ids: [roomId]
      });
      for (const [suffix, mediaType, body, status, code] of [
        ['?other=1', 'application/json', payload, 400, 'ROOM_FIXED_MEMO_INVALID'],
        ['', 'text/plain', payload, 415, 'UNSUPPORTED_MEDIA_TYPE'],
        ['', 'application/json', '{"sensitive-test":', 400, 'VALIDATION_ERROR'],
        ['', 'application/json', '[]', 400, 'VALIDATION_ERROR'],
        ['', 'application/json', '{"roomIds":[]}', 400, 'ROOM_FIXED_MEMO_INVALID'],
        ['', 'application/json', ' '.repeat(16_385), 413, 'REQUEST_TOO_LARGE']
      ] as const) {
        const error = await app.inject({ method: 'POST', url: url + suffix,
          headers: { ...headers, 'content-type': mediaType }, payload: body });
        expect([error.statusCode, error.json().error.code]).toEqual([status, code]);
        expect(error.headers['cache-control']).toBe('no-store');
        expect(error.body).not.toContain('sensitive-test');
      }
      const anonymous = await app.inject({ method: 'POST', url, payload });
      expect(anonymous.statusCode).toBe(401);
      expect(anonymous.headers['cache-control']).toBe('no-store');
      for (const role of ['admin', 'developer', 'maid'] as const) {
        vi.mocked(appServices.auth.authenticate).mockResolvedValue({ ...actor, role, mustChangePassword: role === 'admin' });
        const denied = await app.inject({ method: 'POST', url, headers, payload });
        expect(denied.statusCode).toBe(403);
        expect(denied.headers['cache-control']).toBe('no-store');
      }
      expect(rpc).toHaveBeenCalledTimes(1);
    } finally { await app.close(); }
  });
});

describe('#551 room fixed memo HTTP',()=>{
 it.each(['admin','maid'] as const)('exposes safe envelope and admin-only write for %s',async(role)=>{
  const appServices=services(),roomId='33000000-0000-4000-8000-000000000001';
  appServices.auth.authenticate=vi.fn(async(accessToken:string)=>({authUserId:roomId,profileId:roomId,displayName:'합성',role,mustChangePassword:false,accessToken}));
  const result={roomId,memo:'화요일마다 청소',version:1,updatedAt:'2026-11-01T01:00:00Z'};
  appServices.rooms.getFixedMemo=vi.fn(async()=>result);appServices.rooms.setFixedMemo=vi.fn(async()=>result);
  const app=await buildApp({env,services:appServices,logger:false});
  try{
   const url=`/v1/rooms/${roomId}/fixed-memo`,headers={authorization:'Bearer token','idempotency-key':'memo-http-001'};
   const read=await app.inject({method:'GET',url,headers});expect(read.statusCode).toBe(200);expect(read.json()).toEqual({fixedMemo:result});expect(read.headers['cache-control']).toBe('no-store');
   const write=await app.inject({method:'PUT',url,headers,payload:{memo:result.memo,expectedVersion:0}});expect(write.statusCode).toBe(role==='admin'?200:403);
   if(role==='maid')expect(appServices.rooms.setFixedMemo).not.toHaveBeenCalled();
   expect((await app.inject({method:'GET',url:url+'?actorId=spoof',headers})).statusCode).toBe(400);
  }finally{await app.close();}
 });
});

describe('admin room-type fee HTTP contract577',()=>{
 const typeId='10000000-0000-4000-8000-000000000004';
 it('routes only the confirmed fee command with no-store and Idempotency-Key',async()=>{
  const appServices=services();const body={baseCleaningFee:18000,expectedVersion:1,confirmFutureTargetsOnly:true};
  vi.mocked(appServices.rooms.setTypeCleaningFee).mockResolvedValue({roomTypeId:typeId,baseCleaningFee:18000,version:2,effectiveFor:'NEW_TARGETS_ONLY'});
  const app=await buildApp({env,services:appServices,logger:false});
  try {const response=await app.inject({method:'PUT',url:`/v1/room-types/${typeId}/cleaning-fee`,headers:{authorization:'Bearer access-token','idempotency-key':'fee577-http'},payload:body});
   expect(response.statusCode).toBe(200);expect(response.headers['cache-control']).toBe('no-store');
   expect(appServices.rooms.setTypeCleaningFee).toHaveBeenCalledWith(expect.objectContaining({role:'admin'}),{roomTypeId:typeId,body,idempotencyKey:'fee577-http'});
   expect((await app.inject({method:'PUT',url:`/v1/room-types/${typeId}/cleaning-fee?reprice=true`,headers:{authorization:'Bearer access-token','idempotency-key':'fee577-query'},payload:body})).statusCode).toBe(400);
  } finally {await app.close();}
 });
 it('rejects maid and absent request key without calling the mutation',async()=>{
  const appServices=services();const app=await buildApp({env,services:appServices,logger:false});
  try {expect((await app.inject({method:'PUT',url:`/v1/room-types/${typeId}/cleaning-fee`,headers:{authorization:'Bearer access-token'},payload:{}})).statusCode).toBe(400);
   vi.mocked(appServices.auth.authenticate).mockResolvedValue({authUserId:typeId,profileId:typeId,role:'maid',displayName:'합성',mustChangePassword:false,accessToken:'synthetic'});
   expect((await app.inject({method:'PUT',url:`/v1/room-types/${typeId}/cleaning-fee`,headers:{authorization:'Bearer access-token','idempotency-key':'fee577-forbidden'},payload:{}})).statusCode).toBe(403);
   expect(appServices.rooms.setTypeCleaningFee).not.toHaveBeenCalled();
  } finally {await app.close();}
 });
});

describe('fee577 pre-handler safety boundary',()=>{
 const url='/v1/room-types/10000000-0000-4000-8000-000000000004/cleaning-fee';
 it('returns no-store auth/role/password failures before any mutation',async()=>{
  const appServices=services();const app=await buildApp({env,services:appServices,logger:false});
  try {for(const scenario of [{role:'admin',password:false,auth:false,status:401},{role:'maid',password:false,auth:true,status:403},{role:'developer',password:false,auth:true,status:403},{role:'admin',password:true,auth:true,status:403}] as const){
   vi.mocked(appServices.auth.authenticate).mockResolvedValue({authUserId:'10000000-0000-4000-8000-000000000004',profileId:'10000000-0000-4000-8000-000000000004',role:scenario.role,displayName:'합성',accessToken:'synthetic',mustChangePassword:scenario.password});
   const response=await app.inject({method:'PUT',url,headers:scenario.auth?{authorization:'Bearer access-token','idempotency-key':'fee577-boundary'}:{},payload:{}});
   expect(response.statusCode).toBe(scenario.status);expect(response.headers['cache-control']).toBe('no-store');
  }expect(appServices.rooms.setTypeCleaningFee).not.toHaveBeenCalled();}finally{await app.close();}
 });
 it.each(['','{"private":"PRIVATE_FEE_BODY_CANARY",'])('returns safe400/no-store on malformed JSON %j',async payload=>{
  const appServices=services();const app=await buildApp({env,services:appServices,logger:false});
  try{const response=await app.inject({method:'PUT',url,headers:{authorization:'Bearer access-token','idempotency-key':'fee577-malformed','content-type':'application/json'},payload});
   expect(response.statusCode).toBe(400);expect(response.headers['cache-control']).toBe('no-store');expect(response.json().error.code).toBe('ROOM_TYPE_CLEANING_FEE_INVALID');expect(response.body).not.toContain('PRIVATE_FEE_BODY_CANARY');expect(appServices.rooms.setTypeCleaningFee).not.toHaveBeenCalled();
  }finally{await app.close();}
 });
});

describe('#632 developer catalog import HTTP', () => {
  const url = '/v1/developer/room-catalog/import';
  const session = '63200000-0000-4000-8000-000000000001';
  const token = 'e30.' + Buffer.from(JSON.stringify({session_id:session})).toString('base64url') + '.test';
  const headers = { authorization: 'Bearer ' + token, 'idempotency-key': 'room-import-test-632' };
  const roomTypes = [{ rowNumber: 2, code: 'special', name: '신규 타입', baseOccupancy: 1, maxOccupancy: 2,
    defaultDurationMinutes: 35, baseCleaningFee: 15000 }];
  const rooms = Array.from({length:105}, (_,i) => ({rowNumber:i+2,roomNumber:String(i+1).padStart(4,'0'),roomTypeCode:'special'}));
  const input = { roomTypes, rooms };
  const impactFingerprint = 'a'.repeat(64);
  const applyInput = {...input,impactFingerprint};
  const preview = { canApply:true, impactFingerprint, expiresAt:'2030-01-01T00:05:00Z',
    rows:[...roomTypes.map(row => ({sheet:'roomTypes',rowNumber:row.rowNumber,status:'new',reasonCode:null})),
      ...rooms.map(row => ({sheet:'rooms',rowNumber:row.rowNumber,status:'new',reasonCode:null}))],
    counts:{newTypes:1,newRooms:105,unchanged:0,errors:0} };
  const applied = {createdTypes:1, createdRooms:105, skippedRows:0};
  const create = () => {
    const rpc = vi.fn(async (name: string, _args: Record<string, unknown>): Promise<{data: unknown; error: { message: string } | null}> => ({
      data: name === 'preview_developer_room_catalog_import' ? preview : applied, error:null,
    }));
    const deps = services();
    const actor = {authUserId:'auth-id',profileId:'developer-id',role:'developer' as const,
      displayName:'테스트 개발자', mustChangePassword:false, accessToken:token};
    vi.mocked(deps.auth.authenticate).mockResolvedValue(actor);
    deps.roomCatalogImport = new RoomCatalogImportService(rpc, requestHash, (s,c,m) => new AppError(s,c,m));
    return {rpc,deps,actor};
  };
  it('downloads the protected workbook and binds 100+ text room numbers, the actor, session and stable apply hash', async () => {
    const {rpc,deps,actor} = create();
    const app = await buildApp({env,services:deps,logger:false});
    try {
      const template = await app.inject({method:'GET',url:url+'/template',headers});
      expect(template.statusCode).toBe(200);
      expect(template.headers['content-disposition']).toContain('room-catalog-template.xlsx');
      expect(template.rawPayload.subarray(0,2).toString()).toBe('PK');
      expect(template.headers['cache-control']).toBe('no-store');
      expect(rpc).not.toHaveBeenCalled();
      const response = await app.inject({method:'POST',url:url+'/preview',headers,payload:input});
      expect(response.json()).toEqual({preview});
      expect(rpc).toHaveBeenNthCalledWith(1,'preview_developer_room_catalog_import',{
        p_actor_profile_id:actor.profileId,p_session_id:session,p_workbook:input,
      });
      const apply = () => app.inject({method:'POST',url:url+'/apply',headers,payload:applyInput});
      expect((await apply()).json()).toEqual({result:applied});
      expect((await apply()).json()).toEqual({result:applied});
      const args = {p_actor_profile_id:actor.profileId,p_session_id:session,p_impact_fingerprint:impactFingerprint,p_workbook:input,
        p_idempotency_key:headers['idempotency-key'],p_request_hash:requestHash({command:'developer.room_catalog.import',impactFingerprint,workbook:input})};
      expect(rpc).toHaveBeenNthCalledWith(2,'apply_developer_room_catalog_import',args);
      expect(rpc).toHaveBeenNthCalledWith(3,'apply_developer_room_catalog_import',args);
      const changedWorkbook = {roomTypes, rooms:[...rooms].reverse()};
      rpc.mockResolvedValueOnce({data:null,error:{message:'IDEMPOTENCY_KEY_REUSED'}});
      const changed = await app.inject({method:'POST',url:url+'/apply',headers,payload:{impactFingerprint,...changedWorkbook}});
      expect(changed.statusCode).toBe(409);
      const changedArgs = rpc.mock.calls.at(-1)?.[1];
      expect(changedArgs?.p_request_hash).not.toEqual(args.p_request_hash);
      expect(changedArgs?.p_workbook).toEqual(changedWorkbook);
    } finally { await app.close(); }
  });
  it('sends cell errors to preview and blocks unknown fields, hidden inputs and out-of-bounds requests', async () => {
    const {rpc,deps} = create();
    const app = await buildApp({env,services:deps,logger:false});
    try {
      const badRow = {rowNumber:7,roomNumber:17,roomTypeCode:'missing'};
      const invalid = {canApply:false,impactFingerprint:null,expiresAt:null,
        rows:[{sheet:'rooms',rowNumber:7,status:'error',reasonCode:'INVALID_ROW'}],
        counts:{newRooms:0,newTypes:0,unchanged:0,errors:1}};
      rpc.mockResolvedValueOnce({data:invalid,error:null});
      const withErrors = await app.inject({method:'POST',url:url+'/preview',headers,payload:{roomTypes:[],rooms:[badRow]}});
      expect(withErrors.json()).toEqual({preview:invalid});
      rpc.mockClear();
      for (const payload of [{...input,pin:'x'}, {roomTypes:[],rooms:[{...badRow,unknown:'x'}]},
        {roomTypes:[],rooms:[{...badRow,rowNumber:1}]}, {rooms:[],roomTypes:[]}, {rooms:Array(501).fill(badRow),roomTypes:[]}]) {
        expect((await app.inject({method:'POST',url:url+'/preview',headers,payload})).statusCode).toBe(400);
        expect((await app.inject({method:'POST',url:url+'/apply',headers,payload:{...payload,impactFingerprint}})).statusCode).toBe(400);
      }
      expect((await app.inject({method:'POST',url:url+'/apply',headers,payload:{impactFingerprint}})).statusCode).toBe(400);
      expect((await app.inject({method:'POST',url:url+'/apply',headers:{authorization:headers.authorization},payload:applyInput})).statusCode).toBe(400);
      expect((await app.inject({method:'POST',url:url+'/apply?extra=yes',headers,payload:applyInput})).statusCode).toBe(400);
      expect((await app.inject({method:'POST',url:url+'/preview',headers:{...headers,'content-type':'text/plain'},payload:'x'})).statusCode).toBe(415);
      expect((await app.inject({method:'POST',url:url+'/apply',headers,payload:{impactFingerprint:'x'.repeat(262273)}})).statusCode).toBe(413);
      expect(rpc).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });
  it('denies other roles and rejects stale or corrupt receipts without exposing arbitrary RPC data', async () => {
    const {rpc,deps,actor} = create();
    const app = await buildApp({env,services:deps,logger:false});
    try {
      for (const denied of [{...actor,role:'admin' as const}, {...actor,role:'maid' as const}, {...actor,mustChangePassword:true}]) {
        vi.mocked(deps.auth.authenticate).mockResolvedValue(denied);
        expect((await app.inject({method:'GET',url:url+'/template',headers})).statusCode).toBe(403);
        expect((await app.inject({method:'POST',url:url+'/preview',headers,payload:input})).statusCode).toBe(403);
        expect((await app.inject({method:'POST',url:url+'/apply',headers,payload:applyInput})).statusCode).toBe(403);
      }
      expect(rpc).not.toHaveBeenCalled();
      vi.mocked(deps.auth.authenticate).mockResolvedValue(actor);
      rpc.mockResolvedValueOnce({data:null,error:{message:'STALE_VERSION'}});
      expect((await app.inject({method:'POST',url:url+'/apply',headers,payload:applyInput})).json().error.code).toBe('STALE_VERSION');
      for (const badCounts of [{createdTypes:0,createdRooms:0,skippedRows:1}, {createdTypes:2,createdRooms:104,skippedRows:0}]) {
        rpc.mockResolvedValueOnce({data:badCounts,error:null});
        expect((await app.inject({method:'POST',url:url+'/apply',headers,payload:applyInput})).statusCode).toBe(500);
      }
      for (const invalid of [{...preview, rows:[]}, {...preview,internal:'private-canary'},
        {...preview,rows:[...preview.rows.slice(1),preview.rows[1]]}, {...preview,counts:{...preview.counts,newRooms:0}}]) {
        rpc.mockResolvedValueOnce({data:invalid,error:null});
        const failed = await app.inject({method:'POST',url:url+'/preview',headers,payload:input});
        expect(failed.statusCode).toBe(500);
        expect(failed.body).not.toContain('private-canary');
      }
    } finally { await app.close(); }
  });
});

describe('#633 관리자 재청소 기준', () => {
  const url = '/v1/admin/reclean-templates';
  const session = '52000000-0000-4000-8000-000000000001';
  const token = 'e30.' + Buffer.from(JSON.stringify({ session_id: session })).toString('base64url') + '.test';
  const headers = { authorization: 'Bearer ' + token, 'idempotency-key': 'reclean-test-01' };
  const input = { roomTypeCode: 'premium', expectedVersion: 0, instructions: '  지적 부위를 다시 청소합니다.  ', durationMinutes: 15 };
  const current = { id: '51000000-0000-4000-8000-000000000001', version: 9, status: 'published',
    instructions: input.instructions.trim(), durationMinutes: 15, publishedAt: '2030-01-01T00:00:00Z', createdAt: '2030-01-01T00:00:00Z' };
  const catalog = { cleaningKind: 'reclean', roomTypes: [{ roomTypeCode: 'premium', roomTypeName: '프리미어', cleaningKind: 'reclean',
    configured: false, expectedVersion: 0, currentPublished: null }] };
  function makeServices() {
    const rpc = vi.fn(async (name: string, _args: Record<string, unknown>) =>
      ({ data: name === 'list_reclean_cleaning_templates' ? catalog : current, error: null }));
    const deps = services();
    deps.recleanTemplates = new RecleanTemplates(rpc, requestHash, (status, code, message) => new AppError(status, code, message));
    return { rpc, deps };
  }
  it('reads types without a published version and publishes user-written instructions with session, CAS and receipt', async () => {
    const { deps, rpc } = makeServices();
    const app = await buildApp({ env, services: deps, logger: false });
    try {
      const listed = await app.inject({ method: 'GET', url, headers });
      expect(listed.statusCode).toBe(200);
      expect(listed.json()).toEqual({ templates: catalog });
      const published = await app.inject({ method: 'POST', url, headers, payload: input });
      expect(published.statusCode).toBe(201);
      expect(published.json()).toEqual({ template: current });
      expect(published.headers['cache-control']).toBe('no-store');
      expect(rpc).toHaveBeenNthCalledWith(2, 'publish_reclean_cleaning_template', {
        p_actor_profile_id: 'profile-1', p_session_id: session, p_room_type_code: 'premium', p_instructions: current.instructions,
        p_duration_minutes: 15, p_expected_version: 0, p_idempotency_key: headers['idempotency-key'],
        p_request_hash: requestHash({ command: 'cleaning_template.publish_reclean', ...input, instructions: current.instructions })
      });
    } finally { await app.close(); }
  });
  it('rejects malformed input, unauthorized roles, and invalid publication receipts', async () => {
    const { deps, rpc } = makeServices();
    const app = await buildApp({ env, services: deps, logger: false });
    try {
      for (const patch of [{ instructions: ' \n ' }, { instructions: 'x'.repeat(2001) }, { roomTypeCode: 'missing' },
        { durationMinutes: null }, { durationMinutes: 0 }, { expectedVersion: -1 }, { cleaningKind: 'checkout' }]) {
        expect((await app.inject({ method:'POST', url, headers, payload: { ...input, ...patch } })).statusCode).toBe(400);
      }
      expect((await app.inject({ method:'GET', url: url + '?extra=1', headers })).statusCode).toBe(400);
      expect((await app.inject({ method:'POST', url, headers: { ...headers, 'content-type':'application/json' }, payload: '{"private":' })).statusCode).toBe(400);
      expect((await app.inject({ method:'POST', url, headers: { authorization: headers.authorization }, payload: input })).statusCode).toBe(400);
      expect(rpc).not.toHaveBeenCalled();
      const actor = await deps.auth.authenticate(token);
      for (const role of ['maid', 'developer'] as const) {
        vi.mocked(deps.auth.authenticate).mockResolvedValue({ ...actor, role });
        expect((await app.inject({ method:'GET', url, headers })).statusCode).toBe(403);
        expect((await app.inject({ method:'POST', url, headers, payload:input })).statusCode).toBe(403);
      }
      expect(rpc).not.toHaveBeenCalled();
      vi.mocked(deps.auth.authenticate).mockResolvedValue(actor);
      rpc.mockResolvedValueOnce({ data: { ...current, instructions: '다른 결과' }, error: null });
      expect((await app.inject({ method:'POST', url, headers, payload:input })).statusCode).toBe(500);
    } finally { await app.close(); }
  });
  it('reads a legacy published standard without instructions alongside an unconfigured type', async () => {
    const historic = { ...current, version: 6, instructions: null, durationMinutes: 12000, publishedAt: null };
    const catalogWithLegacy = { ...catalog, roomTypes: [...catalog.roomTypes, {
      roomTypeCode: 'standard', roomTypeName: '스탠다드', configured: true, expectedVersion: 6,
      cleaningKind: 'reclean', currentPublished: historic
    }] };
    const deps = services();
    deps.recleanTemplates = new RecleanTemplates(async () => ({ data: catalogWithLegacy, error: null }),
      requestHash, (status, code, message) => new AppError(status, code, message));
    const app = await buildApp({ env, services: deps, logger: false });
    try {
      const listed = await app.inject({ method: 'GET', url, headers });
      expect(listed.statusCode).toBe(200);
      expect(listed.json()).toEqual({ templates: catalogWithLegacy });
    } finally { await app.close(); }
  });
  it('keeps the legacy inspection error distinct from a stale version without asking the admin to publish', () => {
    const missing = submissionDatabaseError({ message:'RECLEAN_TEMPLATE_NOT_CONFIGURED' });
    expect(missing).toMatchObject({ statusCode:409, code:'RECLEAN_TEMPLATE_NOT_CONFIGURED' });
    expect(missing.message).toContain('반려가 저장되지 않았습니다');
    expect(missing.message).not.toMatch(/기준|게시/);
    expect(submissionDatabaseError({ message:'STALE_VERSION' }).message).not.toBe(missing.message);
  });
});

describe('#632 single-room number contract', () => {
  it('preserves each allowed room key and rejects a fifth digit before creation', async () => {
    const deps = services();
    const subject = '63200000-0000-4000-8000-000000000001';
    vi.mocked(deps.auth.authenticate).mockResolvedValue({
      authUserId:subject, profileId:subject, role:'developer', mustChangePassword:false, displayName:'개발자', accessToken:'synthetic'
    });
    const app = await buildApp({env,services:deps,logger:false});
    try {
      for (const roomNumber of ['1','001','0001','1234','12345']) {
        const result = await app.inject({method:'POST', url:'/v1/developer/rooms',
          headers:{authorization:'Bearer synthetic','idempotency-key':'test-room-'+roomNumber},
          payload:{roomNumber,roomTypeId:subject,expectedRoomTypeVersion:1,reasonCode:'ROOM_CATALOG_ADD'}});
        expect(result.statusCode).toBe(roomNumber.length <= 4 ? 201 : 400);
      }
      expect(vi.mocked(deps.rooms.createDeveloperRoom).mock.calls.map(([,input]) => input.roomNumber))
        .toEqual(['1','001','0001','1234']);
    } finally { await app.close(); }
  });
});
