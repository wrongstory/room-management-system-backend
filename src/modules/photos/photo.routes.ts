import { Readable } from 'node:stream';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import type { AppEnv } from '../../config/env.js';
import type { SupabaseClients } from '../../lib/supabase.js';
import { AppError } from '../../lib/app-error.js';
import { PhotoError, PHOTO_INPUT_MAX_BYTES } from './photo-binary.js';
import { PhotoService, PhotoTiming, photoError, photoErrorHeaders, photoRoute, type PhotoIdentity } from './photo-service.js';
import { createPhotoRuntimeDependencies, type PhotoRuntimeDependencies } from './photo.runtime.js';

export interface PhotoHttpServices {
  service: PhotoService;
  authenticate(request: Request, read: boolean): Promise<PhotoIdentity>;
  denied(identity: PhotoIdentity, code: string): Promise<void>;
}
function admissionFailure(error: unknown): PhotoError | undefined {
  return error instanceof AppError && error.statusCode === 503 && [
    'OPERATION_ADMISSION_UNAVAILABLE', 'OPERATION_MAINTENANCE_REQUESTED', 'OPERATION_ATOMIC_RPC_UNAVAILABLE',
  ].includes(error.code) ? new PhotoError(503, error.code) : undefined;
}
export function createPhotoHttpServices(clients: SupabaseClients, env: AppEnv,
  runtime: PhotoRuntimeDependencies = createPhotoRuntimeDependencies(env)): PhotoHttpServices {
  return {
    service: new PhotoService(clients.admin, runtime.provider, runtime.initializeDecoder),
    async authenticate(request, read) {
      const auth = request.headers.get('authorization');
      if (!auth?.startsWith('Bearer ') || !auth.slice(7).trim()) throw new PhotoError(401, 'MISSING_ACCESS_TOKEN');
      const token = auth.slice(7).trim();
      const user = await clients.publicClient.auth.getUser(token);
      if (user.error || !user.data.user) throw new PhotoError(401, 'INVALID_ACCESS_TOKEN');
      const profile = await clients.admin.from('profiles').select('id,auth_user_id,role,status,must_change_password').eq('auth_user_id', user.data.user.id).single();
      if (profile.error || !profile.data || profile.data.auth_user_id !== user.data.user.id) throw new PhotoError(401, 'PROFILE_NOT_FOUND');
      const p = profile.data;
      if (read ? p.status !== 'active' : p.role !== 'maid' || !['active', 'deactivation_pending', 'upload_only'].includes(p.status)) throw new PhotoError(403, read ? 'ACCOUNT_INACTIVE' : 'CAPABILITY_ACCESS_REQUIRED');
      if (p.must_change_password !== false) throw new PhotoError(403, 'PASSWORD_CHANGE_REQUIRED');
      let session: unknown;
      try { session = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')).session_id; }
      catch { throw new PhotoError(401, 'INVALID_ACCESS_TOKEN'); }
      if (typeof session !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(session)) throw new PhotoError(401, 'INVALID_ACCESS_TOKEN');
      const active = await clients.admin.rpc('is_active_auth_session', { p_auth_user_id: user.data.user.id, p_session_id: session });
      if (active.error || active.data !== true) throw new PhotoError(401, 'SESSION_REVOKED');
      return { profileId: p.id, sessionId: session, role: p.role, profileStatus: p.status };
    },
    async denied(identity, code) {
      const result = await clients.admin.rpc('record_authorization_denial', { p_actor_profile_id: identity.profileId, p_source: 'edge.authorization.photos', p_reason_code: code });
      if (result.error) throw new PhotoError(500, 'ACTIVITY_RECORD_FAILED');
    }
  };
}
export function webRequest(request: FastifyRequest, body = false): Request {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(',') : value);
  const init: RequestInit & { duplex?: 'half' } = { method: request.method, headers };
  if (body && request.body instanceof Readable) { init.body = Readable.toWeb(request.body) as ReadableStream; init.duplex = 'half'; }
  return new Request(new URL(request.raw.url ?? '/', 'http://backend.internal'), init);
}
export function createPhotoRoutes(services: PhotoHttpServices): FastifyPluginAsync {
  return async app => {
    // Encapsulated raw-stream parser. No multipart/base64 buffering or caller MIME parser is used.
    app.removeAllContentTypeParsers();
    app.addContentTypeParser('*', (_request, payload, done) => done(null, payload));
    const identities = new WeakMap<FastifyRequest, PhotoIdentity>();
    const timings = new WeakMap<FastifyRequest, PhotoTiming>();
    app.setErrorHandler(async (error, request, reply) => {
      const frameworkCode = error && typeof error === 'object' && 'code' in error ? error.code : null;
      let safe = frameworkCode === 'FST_ERR_CTP_BODY_TOO_LARGE' ? new PhotoError(413, 'PHOTO_TOO_LARGE')
        : frameworkCode === 'FST_ERR_CTP_INVALID_CONTENT_LENGTH' ? new PhotoError(400, 'INVALID_PHOTO_BINARY') : admissionFailure(error) ?? photoError(error);
      const identity = identities.get(request);
      if (identity && ['PHOTO_ACCESS_REQUIRED', 'CAPABILITY_ACCESS_REQUIRED'].includes(safe.code)) {
        try { await services.denied(identity, safe.code); } catch (auditError) { safe = admissionFailure(auditError) ?? new PhotoError(500, 'ACTIVITY_RECORD_FAILED'); }
      }
      return reply.code(safe.statusCode).header('cache-control', 'no-store')
        .headers(photoErrorHeaders(safe.code, timings.get(request)?.header()))
        .send({ error: { code: safe.code, message: '사진 작업 조건을 확인해 주세요.' }, requestId: request.id });
    });
    const routes = [
      ['POST', '/v1/attempts/:attemptId/photo-slots/:slotId/upload'],
      ['POST', '/v1/attempts/:attemptId/photo-slots/:slotId/photos/:photoItemId/upload'],
      ['POST', '/v1/attempts/:attemptId/photo-slots/:slotId/upload-batches'],
      ['DELETE', '/v1/attempts/:attemptId/photo-slots/:slotId/photos/:photoItemId'],
      ['GET', '/v1/attempts/:attemptId/photo-slots'],
      ['GET', '/v1/photo-uploads/:operationId'],
      ['GET', '/v1/photos/:photoId/content'],
      ['GET', '/v1/photos/:photoId/thumbnail']
    ] as const;
    for (const [method, url] of routes) app.route({ method, url, bodyLimit: method === 'POST' ? PHOTO_INPUT_MAX_BYTES : 307200, logLevel: 'silent',
      onRequest: async request => { identities.set(request, await services.authenticate(webRequest(request), url.endsWith('/content') || url.endsWith('/thumbnail'))); },
      handler: async (request, reply) => {
        const web = webRequest(request, method === 'POST'), route = photoRoute(method, new URL(web.url).pathname), identity = identities.get(request);
        if (!route || !identity) throw new PhotoError(404, 'ROUTE_NOT_FOUND');
        const timing = new PhotoTiming();
        timings.set(request, timing);
        const service = services.service.withTiming(timing);
        if (route.kind === 'content' || route.kind === 'thumbnail') {
          const result = await service.content(web, identity, route.photoId, route.kind);
          result.headers.forEach((value, name) => { reply.header(name, value); });
          reply.header('server-timing', service.timingHeader() ?? '').header('access-control-expose-headers', 'Content-Disposition, Server-Timing');
          return reply.code(result.status).send(Buffer.from(await result.arrayBuffer()));
        }
        const result = route.kind === 'admit-batch' ? await service.admitBatch(web, identity, route.attemptId, route.slotId)
          : route.kind === 'upload' ? await service.upload(web, identity, route.attemptId, route.slotId, route.photoItemId)
          : route.kind === 'delete-item' ? await service.deleteItem(web, identity, route.attemptId, route.slotId, route.photoItemId)
          : route.kind === 'slots' ? await service.slots(web, identity, route.attemptId) : await service.status(web, identity, route.operationId);
        reply.header('server-timing', service.timingHeader() ?? '').header('access-control-expose-headers', 'Server-Timing');
        return reply.header('cache-control', 'no-store').send(result);
      }
    });
  };
}
