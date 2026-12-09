import { readFile } from 'node:fs/promises';
import { ImageMagick, MagickColors, MagickFormat } from '@imagemagick/magick-wasm';
import Fastify from 'fastify';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { initializePhotoDecoder, PHOTO_INPUT_MAX_BYTES } from '../src/modules/photos/photo-binary.js';
import { createPhotoRoutes, createPhotoHttpServices } from '../src/modules/photos/photo.routes.js';
import { PhotoService, type PhotoIdentity } from '../src/modules/photos/photo-service.js';
import type { PhotoProvider } from '../src/modules/photos/google-drive.js';
import type { SupabaseClients } from '../src/lib/supabase.js';
import type { AppEnv } from '../src/config/env.js';
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const identity: PhotoIdentity = { profileId: id(1), sessionId: id(2), role: 'maid', profileStatus: 'active' };
let jpeg: Uint8Array;
beforeAll(async () => { await initializePhotoDecoder(await readFile(new URL(import.meta.resolve('@imagemagick/magick-wasm/magick.wasm'))));
  jpeg = ImageMagick.read(MagickColors.White, 16, 16, image => image.write(MagickFormat.Jpeg, b => Uint8Array.from(b))); });
function pad(n:number) { const out = new Uint8Array(n), chunks = [jpeg.slice(0,2)]; let remain = n - jpeg.length;
  while(remain) { const size = Math.min(65537,remain), c = new Uint8Array(size); c.set([255,254,(size-2)>>8,(size-2)&255]); chunks.push(c);remain-=size; }
  chunks.push(jpeg.slice(2));let p=0;for(const c of chunks){out.set(c,p);p+=c.length;}return out; }
describe('Fastify photo parity through actual raw parser/router', () => {
  it('forwards the authorized immutable name and exposes only its safe disposition header', async () => {
    const fileName = '2026-10-05_일반방_350_100.jpg';
    const service = new PhotoService({ rpc: async () => ({ error: null, data: {
      providerFileId: 'synthetic_file_383', mimeType: 'image/jpeg', sizeBytes: jpeg.length, sha256: 'a'.repeat(64),
      fileName, retentionPolicy: 'cleaning_submission', retentionStartsAt: null, expiresAt: null,
      purgedAt: null, mediaAvailability: 'available',
    } }) }, () => ({ read: async () => jpeg } as unknown as PhotoProvider), async () => {});
    const app = Fastify({ logger: false });
    await app.register(createPhotoRoutes({ service, authenticate: async () => identity, denied: async () => {} }));
    try {
      const res = await app.inject({ method: 'GET', url: `/v1/photos/${id(7)}/content` });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-disposition']).toBe(`inline; filename="photo.jpg"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
      expect(res.headers['access-control-expose-headers']).toBe('Content-Disposition, Server-Timing');
      expect(res.headers['server-timing']).toMatch(/photo_db;dur=\d+\.\d/);
      expect(res.headers['server-timing']).toContain('photo_drive;dur=');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers).not.toHaveProperty('location');
      expect(res.headers['content-disposition']).not.toContain('synthetic_file_383');
    } finally { await app.close(); }
  });
  it.each(['active', 'deactivation_pending', 'upload_only'])('rejects a false session decision before photo RPC/provider/decoder (%s)', async (status) => {
    const query = {
      select: () => query,
      eq: () => query,
      single: async () => ({ error: null, data: {
        id: id(1), auth_user_id: id(10), role: 'maid', status, must_change_password: false
      } })
    };
    const rpc = vi.fn(async () => ({ data: false, error: null }));
    const clients = {
      publicClient: { auth: { getUser: async () => ({ data: { user: { id: id(10) } }, error: null }) } },
      admin: { from: () => query, rpc }
    } as unknown as SupabaseClients;
    const provider = vi.fn(() => ({} as PhotoProvider));
    const decoder = vi.fn(async () => {});
    const services = createPhotoHttpServices(clients, {} as AppEnv);
    services.service = new PhotoService(clients.admin, provider, decoder);
    const app = Fastify({ logger: false });
    await app.register(createPhotoRoutes(services));
    const token = `header.${Buffer.from(JSON.stringify({ session_id: id(2) })).toString('base64url')}.synthetic`;
    const paths = [
      { method: 'GET' as const, url: `/v1/attempts/${id(3)}/photo-slots` },
      { method: 'GET' as const, url: `/v1/photo-uploads/${id(5)}` },
      { method: 'POST' as const, url: `/v1/attempts/${id(3)}/photo-slots/${id(4)}/upload?assignmentId=${id(8)}&assignmentRevision=1&expectedPhotoRevision=0` },
      ...(status === 'active' ? [{ method: 'GET' as const, url: `/v1/photos/${id(7)}/content` }] : [])
    ];
    try {
      for (const path of paths) {
        const response = await app.inject({ ...path, headers: {
          authorization: `Bearer ${token}`, 'content-type': 'image/jpeg', 'idempotency-key': 'session-expiry-352'
        }, ...(path.method === 'POST' ? { payload: Buffer.from(jpeg) } : {}) });
        expect(response.statusCode).toBe(401);
        expect(response.json().error.code).toBe('SESSION_REVOKED');
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.body).not.toContain(token);
        expect(response.body).not.toContain(id(2));
      }
      expect(rpc).toHaveBeenCalledTimes(paths.length);
      for (const call of rpc.mock.calls) {
        expect(call).toEqual(['is_active_auth_session', { p_auth_user_id: id(10), p_session_id: id(2) }]);
      }
      expect(provider).not.toHaveBeenCalled();
      expect(decoder).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('raw smartphone JPEG over 300KiB succeeds, over 5MiB rejects; malformed MIME and aliases do not execute', async () => {
    const calls:string[]=[]; const t = new Date().toISOString();
    const service = new PhotoService({ rpc: async name => { calls.push(name);return {error:null,data:name==='admit_photo_upload'?{admissionId:id(9),quotaWarning:false}:name==='begin_admitted_photo_upload'?{
      operationId:id(5),objectId:id(6),attemptId:id(3),targetSlotId:id(4),status:'accepted',leaseVersion:1,leaseExpiresAt:null,photoId:id(7),photoVersion:1,
      uploadedAt:t,purgeAfter:new Date(Date.parse(t)+604800000).toISOString(),retentionPolicy:'cleaning_submission',retentionStartsAt:t,
      expiresAt:new Date(Date.parse(t)+604800000).toISOString(),purgedAt:null,mediaAvailability:'available',compensationAllowed:false
    }:name==='get_attempt_photo_slots'?{attemptId:id(3),assignmentId:id(8),assignmentRevision:1,slots:[]}:null};}},()=>({} as PhotoProvider),async()=>{});
    const app=Fastify({logger:false});await app.register(createPhotoRoutes({service,authenticate:async()=>identity,denied:async()=>{}}));
    const url=`/v1/attempts/${id(3)}/photo-slots/${id(4)}/upload?assignmentId=${id(8)}&assignmentRevision=1&expectedPhotoRevision=0`;
    try {
      const good=await app.inject({method:'POST',url,headers:{'content-type':'image/jpeg','idempotency-key':'synthetic-key-01'},payload:Buffer.from(pad(307201))});
      expect(good.statusCode).toBe(200);expect(good.json().status).toBe('accepted');expect(good.headers['cache-control']).toBe('no-store');
      const large=await app.inject({method:'POST',url,headers:{'content-type':'image/jpeg','idempotency-key':'synthetic-key-02'},payload:Buffer.from(pad(PHOTO_INPUT_MAX_BYTES + 1))});
      expect(large.statusCode).toBe(413);expect(large.json().error.code).toBe('PHOTO_TOO_LARGE');
      const mime=await app.inject({method:'POST',url,headers:{'content-type':'image/png','idempotency-key':'synthetic-key-03'},payload:Buffer.from(jpeg)});
      expect(mime.statusCode).toBe(415); expect(calls.filter(x=>x==='begin_admitted_photo_upload')).toHaveLength(1);
      const alias=await app.inject({method:'GET',url});expect(alias.statusCode).toBe(404);
      expect(good.json()).not.toHaveProperty('photoSlots');
      expect(calls.filter(x=>x==='get_attempt_photo_slots')).toHaveLength(0);
      const snapshot=await app.inject({method:'POST',url:`${url}&includePhotoSlots=true`,headers:{'content-type':'image/jpeg','idempotency-key':'synthetic-key-01'},payload:Buffer.from(jpeg)});
      expect(snapshot.statusCode).toBe(200);
      expect(snapshot.json().photoSlots).toEqual({attemptId:id(3),assignmentId:id(8),assignmentRevision:1,slots:[]});
      expect(snapshot.headers['server-timing']).toContain('photo_db;dur=');
      expect(snapshot.headers['access-control-expose-headers']).toBe('Server-Timing');
      expect(calls.filter(x=>x==='get_attempt_photo_slots')).toHaveLength(1);
    } finally {await app.close();}
  });
  it.each(['PHOTO_UPLOAD_RATE_LIMITED', 'PHOTO_UPLOAD_LIMIT_EXCEEDED'])('reports safe admission timing and retries only the minute limit (%s)', async code => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: code, details: 'synthetic private detail' } }));
    const service = new PhotoService({ rpc }, () => ({} as PhotoProvider), async () => {});
    const app = Fastify({ logger: false });
    await app.register(createPhotoRoutes({ service, authenticate: async () => identity, denied: async () => {} }));
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/v1/attempts/${id(3)}/photo-slots/${id(4)}/upload?assignmentId=${id(8)}&assignmentRevision=1&expectedPhotoRevision=0`,
        headers: { 'content-type': 'image/jpeg', 'idempotency-key': 'synthetic-rate-check' },
        payload: Buffer.from(jpeg)
      });
      const rateLimited = code === 'PHOTO_UPLOAD_RATE_LIMITED';
      expect(res.statusCode).toBe(429);
      expect(res.json().error.code).toBe(code);
      expect(res.headers['retry-after']).toBe(rateLimited ? '60' : undefined);
      expect(res.headers['access-control-expose-headers']).toBe(rateLimited ? 'Server-Timing, Retry-After' : 'Server-Timing');
      expect(res.headers['server-timing']).toMatch(/photo_db_admit;dur=\d+\.\d/);
      expect(res.body).not.toContain('synthetic private detail');
      expect(rpc).toHaveBeenCalledOnce();
    } finally { await app.close(); }
  });
  it('separate photo authentication validates Auth, latest status, password and active session without exposing bearer', async () => {
    let role='maid',status='active',active=true,password=false;
    const query={select:()=>query,eq:()=>query,single:async()=>({error:null,data:{id:id(1),auth_user_id:id(10),role,status,must_change_password:password}})};
    const clients={publicClient:{auth:{getUser:async()=>({data:{user:{id:id(10)}},error:null})}},admin:{from:()=>query,rpc:async()=>({data:active,error:null})}} as unknown as SupabaseClients;
    const auth=createPhotoHttpServices(clients,{} as AppEnv).authenticate;
    const request=new Request('http://local/',{headers:{authorization:`Bearer h.${Buffer.from(JSON.stringify({session_id:id(2)})).toString('base64url')}.synthetic`}});
    expect(await auth(request,false)).toEqual(identity);
    for(const s of ['deactivation_pending','upload_only']){status=s;expect((await auth(request,false)).profileStatus).toBe(s);await expect(auth(request,true)).rejects.toMatchObject({code:'ACCOUNT_INACTIVE'});}
    for(const s of ['inactive','departed']){status=s;await expect(auth(request,false)).rejects.toMatchObject({code:'CAPABILITY_ACCESS_REQUIRED'});}
    status='active';role='developer';await expect(auth(request,false)).rejects.toMatchObject({code:'CAPABILITY_ACCESS_REQUIRED'});
    role='maid';active=false;await expect(auth(request,false)).rejects.toMatchObject({code:'SESSION_REVOKED'});
    active=true;password=true;await expect(auth(request,false)).rejects.toMatchObject({code:'PASSWORD_CHANGE_REQUIRED'});
  });
});
