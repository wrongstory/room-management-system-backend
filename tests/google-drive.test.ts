import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { GoogleDriveProvider, type DriveObject } from '../src/modules/photos/google-drive.js';
import { photoFailureDiagnostic } from '../src/modules/photos/photo-binary.js';

const bytes = Uint8Array.from([1, 2, 3]);
const object: DriveObject = { fileId: 'synthetic_file_123', folderId: 'synthetic_folder_123', objectId: '00000000-0000-4000-8000-000000000001', mime: 'image/jpeg', sizeBytes: 3, sha256: createHash('sha256').update(bytes).digest('hex') };
function harness(options: { uploadStatus?: number; timeout?: boolean; digest?: string | null; media?: Uint8Array; badParent?: boolean; redirect?: boolean; quota?: unknown; uploadObject?: DriveObject; metadata?: Record<string, unknown> } = {}) {
  const expectedObject = options.uploadObject ?? object;
  const calls: { url: URL; init: RequestInit }[] = [];
  const transport: typeof fetch = async (input, init = {}) => {
    const url = new URL(String(input)); calls.push({ url, init });
    expect(init.redirect).toBe('error'); expect(init.signal).toBeInstanceOf(AbortSignal);
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'synthetic_access_token', expires_in: 3600, token_type: 'Bearer' });
    expect(url.hostname).toBe('www.googleapis.com');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer synthetic_access_token');
    if (options.redirect) return new Response(null, { status: 302, headers: { location: 'https://unsafe.invalid/credential' } });
    if (url.pathname.endsWith('/about')) return Response.json({ storageQuota: { usage: options.quota ?? '9000000000' } });
    if (url.pathname.endsWith('/generateIds')) {
      expect(url.searchParams.get('count')).toBe('3');
      return Response.json({ ids: ['synthetic_date_123', 'synthetic_room_123', expectedObject.fileId] });
    }
    if (init.method === 'DELETE') return new Response(null, { status: 404 });
    if (url.searchParams.get('alt') === 'media') return new Response(Uint8Array.from(options.media ?? bytes), { headers: { 'content-type': expectedObject.mime } });
    if (url.pathname.includes('/upload/')) {
      const body = init.body as Uint8Array;
      const text = new TextDecoder().decode(body);
      expect(text).toContain(expectedObject.fileId); expect(text).toContain(expectedObject.objectId);
      expect(text).not.toContain('createdTime'); expect(text).not.toContain('synthetic_access_token');
      if (options.timeout) throw new Error('raw provider secret body must never propagate');
      return new Response(null, { status: options.uploadStatus ?? 200 });
    }
    return Response.json({ id: expectedObject.fileId, name: expectedObject.fileName ?? `${expectedObject.objectId}.${expectedObject.mime === 'image/jpeg' ? 'jpg' : 'webp'}`, mimeType: expectedObject.mime, size: '3', parents: [options.badParent ? 'wrong_parent_123' : expectedObject.folderId],
      appProperties: { objectId: expectedObject.objectId, sha256: expectedObject.sha256 }, trashed: false, shared: false, createdTime: '2026-01-01T00:00:00.000Z',
      ...(options.digest === null ? {} : { sha256Checksum: options.digest ?? expectedObject.sha256 }), ...options.metadata });
  };
  const provider = new GoogleDriveProvider({ clientId: 'synthetic-client', clientSecret: 'synthetic-secret', refreshToken: 'synthetic-refresh', rootFolderId: 'synthetic_root_123' }, transport);
  return { provider, calls };
}
describe('Google Drive HTTP adapter, fake transport only', () => {
  it.each([401, 403, 429, 500, 503])('diagnoses HTTP %s without storing provider body or credentials', async status => {
    const provider = new GoogleDriveProvider({ clientId: 'synthetic', clientSecret: 'synthetic-secret', refreshToken: 'synthetic-refresh', rootFolderId: 'synthetic_root_123' },
      async input => String(input).includes('oauth2.googleapis.com')
        ? Response.json({ access_token: 'synthetic', token_type: 'Bearer', expires_in: 3600 })
        : new Response('synthetic-private-provider-body', { status }));
    const error = await provider.generateUploadIds().catch(error => error);
    expect(error).toMatchObject({ statusCode: 503, code: 'PHOTO_PROVIDER_UNAVAILABLE' });
    expect(photoFailureDiagnostic(error, '10000000-0000-4000-8000-000000000001')?.code)
      .toBe('PHOTO_PROVIDER_HTTP_' + (status === 401 || status === 403 ? 'AUTH' : status === 429 ? 'THROTTLED' : 'UPSTREAM'));
    expect(JSON.stringify(error)).not.toMatch(/synthetic|private/);
  });
  it('distinguishes OAuth rejection and transport failure', async () => {
    for (const transport of [
      async () => new Response('private', { status: 400 }),
      async () => { throw new Error('private transport message'); },
    ]) {
      const provider = new GoogleDriveProvider({ clientId: 'synthetic', clientSecret: 'synthetic', refreshToken: 'synthetic', rootFolderId: 'synthetic_root_123' }, transport);
      const error = await provider.quota().catch(error => error);
      expect(error).toMatchObject({ statusCode: 503, diagnostic: { phase: 'PROVIDER_AUTH' } });
      expect(JSON.stringify(error)).not.toContain('private');
    }
  });
  it.each([[], ['synthetic_one_123'], ['synthetic_one_123', 'synthetic_two_123', 'synthetic_three_123', 'synthetic_four_123'],
    ['synthetic_one_123', 'synthetic_one_123', 'synthetic_three_123'], ['synthetic_one_123', 'bad/id', 'synthetic_three_123']].map(ids => ({ ids })))('rejects malformed or duplicate candidate batches $ids', async ({ ids }) => {
    const provider = new GoogleDriveProvider({ clientId: 'synthetic', clientSecret: 'synthetic', refreshToken: 'synthetic', rootFolderId: 'synthetic_root_123' }, async input =>
      String(input).includes('oauth2.googleapis.com')
        ? Response.json({ access_token: 'synthetic', expires_in: 3600, token_type: 'Bearer' }) : Response.json({ ids }));
    await expect(provider.generateUploadIds()).rejects.toBeInstanceOf(Error);
  });
  it.each([false, true])('parallel folder reads never allow creation with a shared parent (existing=%s)', async exists => {
    let release = () => {}; const childStarted = new Promise<void>(resolve => { release = resolve; });
    const mutations: string[] = [];
    const provider = new GoogleDriveProvider({ clientId: 'synthetic', clientSecret: 'synthetic', refreshToken: 'synthetic', rootFolderId: 'synthetic_root_123' }, async (input, init = {}) => {
      const url = new URL(String(input));
      if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'synthetic', expires_in: 3600, token_type: 'Bearer' });
      if (init.method) mutations.push(init.method);
      if (url.pathname.endsWith('synthetic_root_123')) {
        await childStarted;
        return Response.json({ id: 'synthetic_root_123', mimeType: 'application/vnd.google-apps.folder', trashed: false, shared: true });
      }
      release();
      return exists ? Response.json({ id: 'synthetic_date_123', name: '2026-09-26', parents: ['synthetic_root_123'], mimeType: 'application/vnd.google-apps.folder', trashed: false, shared: false }) : new Response(null, { status: 404 });
    });
    await expect(provider.ensureFolder({ folderId: 'synthetic_date_123', parentFolderId: 'synthetic_root_123', name: '2026-09-26' })).rejects.toMatchObject({ code: 'PHOTO_PROVIDER_IDENTITY_CONFLICT' });
    expect(mutations).toEqual([]);
  });
  it('rejects a five-digit room folder before contacting Drive', async () => {
    const transport = vi.fn<typeof fetch>();
    const provider = new GoogleDriveProvider({ clientId:'synthetic',clientSecret:'synthetic',refreshToken:'synthetic',rootFolderId:'synthetic_root_123'}, transport);
    await expect(provider.ensureFolder({ folderId:'synthetic_room_123', parentFolderId:'synthetic_date_123', name:'00001' })).rejects.toMatchObject({ code:'PHOTO_PROVIDER_IDENTITY_CONFLICT' });
    expect(transport).not.toHaveBeenCalled();
  });
  it('existing-folder path uses eight HTTP calls and six waits at synthetic 100ms RTT (not a hosted benchmark)', async () => {
    vi.useFakeTimers();
    try {
      const calls: string[] = [], root = 'synthetic_root_123', date = 'synthetic_date_123';
      const start = Date.now();
      const provider = new GoogleDriveProvider({ clientId: 'synthetic', clientSecret: 'synthetic', refreshToken: 'synthetic', rootFolderId: root }, async (input, init = {}) => {
        const url = new URL(String(input)); calls.push(url.pathname);
        await new Promise(resolve => setTimeout(resolve, 100));
        if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'synthetic', expires_in: 3600, token_type: 'Bearer' });
        if (url.pathname.endsWith('/generateIds')) return Response.json({ ids: [date, object.folderId, object.fileId] });
        if (init.method === 'POST') return new Response(null, { status: 200 });
        const fileId = url.pathname.split('/').at(-1);
        if (fileId !== object.fileId) return Response.json({ id: fileId, name: fileId === date ? '2026-09-26' : '0001', parents: [fileId === date ? root : date], mimeType: 'application/vnd.google-apps.folder', trashed: false, shared: false });
        return Response.json({ id: object.fileId, name: `${object.objectId}.jpg`, parents: [object.folderId], mimeType: object.mime, size: '3', sha256Checksum: object.sha256, appProperties: { objectId: object.objectId }, trashed: false, shared: false, createdTime: '2026-01-01T00:00:00.000Z' });
      });
      const upload = (async () => {
        const [dateId, roomId, fileId] = await provider.generateUploadIds();
        expect(fileId).toBe(object.fileId);
        await provider.ensureFolder({ folderId: dateId, parentFolderId: root, name: '2026-09-26' });
        await provider.ensureFolder({ folderId: roomId, parentFolderId: dateId, name: '0001' });
        return provider.upload(object, bytes);
      })();
      await vi.runAllTimersAsync(); await upload;
      expect(calls).toHaveLength(8);
      expect(Date.now() - start).toBe(600);
      expect(calls.filter(path => path.endsWith(`/${date}`))).toHaveLength(2); // Privacy is checked again, not cached.
      expect(calls.at(-1)).toBe(`/drive/v3/files/${object.fileId}`); // Still reverify actual saved metadata.
    } finally { vi.useRealTimers(); }
  });
  it('two cold workers use the durable folder winner, never list names or create a loser candidate', async () => {
    const root = 'synthetic_root_123', winner = 'synthetic_winner_123';
    const created = new Map<string, Record<string, unknown>>();
    const posts: string[] = [], gets: string[] = [];
    let initialReads = 0, release = () => {};
    const bothReads = new Promise<void>(resolve => { release = resolve; });
    const transport: typeof fetch = async (input, init = {}) => {
      const url = new URL(String(input)); expect(init.redirect).toBe('error');
      if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'synthetic', expires_in: 3600, token_type: 'Bearer' });
      expect(url.searchParams.has('q')).toBe(false);
      if (init.method === 'POST') {
        const row = JSON.parse(String(init.body)) as Record<string, unknown>; posts.push(String(row.id));
        if (created.has(String(row.id))) return new Response(null, { status: 409 });
        created.set(String(row.id), { ...row, trashed: false, shared: false }); return Response.json({ id: row.id });
      }
      const fileId = url.pathname.split('/').at(-1); gets.push(String(fileId));
      if (fileId === root) return Response.json({ id: root, mimeType: 'application/vnd.google-apps.folder', trashed: false, shared: false });
      if (initialReads < 2) { initialReads++; if (initialReads === 2) release(); await bothReads; return new Response(null, { status: 404 }); }
      return Response.json(created.get(String(fileId)));
    };
    // The registry arbitrates different preallocated candidates before either provider can create.
    let reserved: string | undefined;
    const reserve = async (candidate: string) => { reserved ??= candidate; return reserved; };
    const candidates = [winner, 'synthetic_loser_123'];
    const folders = await Promise.all(candidates.map(async candidate => ({ folderId: await reserve(candidate), parentFolderId: root, name: '2026-09-09' })));
    await Promise.all(folders.map(folder => new GoogleDriveProvider({ clientId: 'synthetic-client', clientSecret: 'synthetic-secret', refreshToken: 'synthetic-refresh', rootFolderId: root }, transport).ensureFolder(folder)));
    expect(new Set(posts)).toEqual(new Set([winner])); expect(created.size).toBe(1);
    expect(gets).not.toContain(candidates[1]); expect(posts).not.toContain(candidates[1]);
  });
  it('generates three distinct candidates in one request and single-flights token acquisition', async () => {
    const { provider, calls } = harness();
    const result = await Promise.all([provider.generateUploadIds(), provider.quota()]);
    expect(result[0]).toEqual(['synthetic_date_123', 'synthetic_room_123', object.fileId]); expect(result[1]).toMatchObject({ usageBytes: '9000000000' });
    expect(calls.filter(c => c.url.pathname.endsWith('/generateIds'))).toHaveLength(1);
    expect(calls.filter(c => c.url.hostname === 'oauth2.googleapis.com')).toHaveLength(1);
    expect(JSON.stringify(provider)).not.toMatch(/synthetic|token|secret|root/);
  });
  it.each([200, 409])('verifies exact metadata and immutable provider clock after create %i', async status => {
    const { provider, calls } = harness({ uploadStatus: status });
    expect(await provider.upload(object, bytes)).toEqual({ uploadedAt: '2026-01-01T00:00:00.000Z' });
    expect(calls.filter(c => c.url.pathname.includes('/upload/'))).toHaveLength(1);
  });
  it('lost create response rechecks only the same preallocated ID', async () => {
    const { provider, calls } = harness({ timeout: true });
    expect(await provider.upload(object, bytes)).toEqual({ uploadedAt: '2026-01-01T00:00:00.000Z' });
    expect(calls.filter(c => c.init.method === 'POST' && c.url.hostname === 'www.googleapis.com')).toHaveLength(1);
    expect(calls.some(c => c.init.method === 'DELETE')).toBe(false);
  });
  it('does not trust appProperties hash when Drive checksum is missing; bounded download proves bytes', async () => {
    const valid = harness({ digest: null }); await valid.provider.upload(object, bytes);
    expect(valid.calls.some(c => c.url.searchParams.get('alt') === 'media')).toBe(true);
    const invalid = harness({ digest: null, media: Uint8Array.of(4, 5, 6) });
    await expect(invalid.provider.upload(object, bytes)).rejects.toMatchObject({ code: 'PHOTO_PROVIDER_IDENTITY_CONFLICT' });
  });
  it('wrong SHA/parent is not accepted or deleted on 409', async () => {
    for (const options of [{ digest: 'f'.repeat(64) }, { badParent: true }]) {
      const { provider, calls } = harness({ uploadStatus: 409, ...options });
      await expect(provider.upload(object, bytes)).rejects.toMatchObject({ code: 'PHOTO_PROVIDER_IDENTITY_CONFLICT' });
      expect(calls.some(c => c.init.method === 'DELETE')).toBe(false);
    }
  });
  it('no redirect, unknown quota, oversize response, or raw upstream errors reach a client', async () => {
    await expect(harness({ redirect: true }).provider.quota()).rejects.toMatchObject({ code: 'PHOTO_PROVIDER_UNAVAILABLE' });
    await expect(harness({ quota: 12000000000 }).provider.quota()).rejects.toMatchObject({ code: 'PHOTO_PROVIDER_UNAVAILABLE' });
    await expect(harness({ media: new Uint8Array(307201) }).provider.read(object)).rejects.toMatchObject({ code: 'PHOTO_PROVIDER_UNAVAILABLE' });
    const provider = new GoogleDriveProvider({ clientId: 'synthetic-client', clientSecret: 'synthetic-secret', refreshToken: 'synthetic-refresh', rootFolderId: 'synthetic_root_123' }, async () => { throw new Error('synthetic-secret provider raw body'); });
    await expect(provider.quota()).rejects.toMatchObject({ message: 'PHOTO_PROVIDER_UNAVAILABLE' });
    await expect(provider.quota()).rejects.not.toHaveProperty('cause');
  });
  it('provider delete 404 is idempotent; caller still must acquire DB compensation fence', async () => {
    expect(await harness().provider.remove(object.fileId)).toBe('not_found');
  });
});

function multipartMetadata(calls: { url: URL; init: RequestInit }[]): Record<string, unknown>[] {
  return calls.filter(call => call.url.pathname.includes('/upload/')).map(call => {
    const text = new TextDecoder().decode(call.init.body as Uint8Array);
    const start = text.indexOf('\r\n\r\n') + 4;
    return JSON.parse(text.slice(start, text.indexOf('\r\n--', start))) as Record<string, unknown>;
  });
}

describe('Google Drive immutable server-reserved photo names, fake transport only', () => {
  const kinds = ['일반방', '폭탄방', '특이사항'];
  const cases = kinds.flatMap(kind => (['image/jpeg', 'image/webp'] as const).map(mime => ({ kind, mime })));
  it.each(cases)('actual multipart metadata uses $kind name for $mime', async ({ kind, mime }) => {
    const named: DriveObject = { ...object, mime, fileName: `2026-01-01_${kind}_350_100.${mime === 'image/jpeg' ? 'jpg' : 'webp'}` };
    const { provider, calls } = harness({ uploadObject: named });
    await expect(provider.upload(named, bytes)).resolves.toEqual({ uploadedAt: '2026-01-01T00:00:00.000Z' });
    expect(multipartMetadata(calls)).toEqual([{ id: named.fileId, name: named.fileName, mimeType: mime,
      parents: [named.folderId], appProperties: { objectId: named.objectId } }]);
  });
  it.each([200, 409, 'response_lost'] as const)('same persisted name and identity survive retry/reconciliation after %s', async outcome => {
    const named: DriveObject = { ...object, fileName: '2026-01-01_일반방_350_9223372036854775807.jpg' };
    const { provider, calls } = harness({ uploadObject: named, ...(outcome === 'response_lost' ? { timeout: true } : { uploadStatus: outcome }) });
    await provider.upload(named, bytes);
    await provider.upload(named, bytes);
    await expect(provider.inspect(named)).resolves.toEqual({ uploadedAt: '2026-01-01T00:00:00.000Z' });
    expect(multipartMetadata(calls).map(metadata => ({ id: metadata.id, name: metadata.name })))
      .toEqual([{ id: named.fileId, name: named.fileName }, { id: named.fileId, name: named.fileName }]);
    expect(calls.filter(call => call.url.pathname.endsWith(`/files/${named.fileId}`))).toHaveLength(3);
    expect(calls.some(call => call.init.method === 'DELETE' || call.url.searchParams.has('q') || call.url.pathname.endsWith('/generateIds'))).toBe(false);
  });
  it.each([
    { name: `${object.objectId}.jpg` },
    { name: '2026-01-01_폭탄방_350_01.jpg' },
    { name: '2026-01-01_일반방_351_01.jpg' },
    { name: '2026-01-02_일반방_350_01.jpg' },
    { name: '2026-01-01_일반방_350_02.jpg' },
    { name: '2026-01-01_일반방_350_01.webp' },
    { name: '2026-01-01_일반방_350_01.jpg\r\n' },
    { id: 'different_file_123' },
    { parents: ['different_folder_123'] },
    { parents: [object.folderId, 'another_folder_123'] },
    { mimeType: 'image/webp' },
    { size: '4' },
    { appProperties: { objectId: '00000000-0000-4000-8000-000000000002' } },
    { sha256Checksum: 'f'.repeat(64) },
    { shared: true },
    { trashed: true },
    { createdTime: 'invalid' },
    { createdTime: '2999-01-01T00:00:00.000Z' },
  ])('inspect still rejects changed name or identity $metadata', async metadata => {
    const named: DriveObject = { ...object, fileName: '2026-01-01_일반방_350_01.jpg' };
    const { provider, calls } = harness({ uploadObject: named, metadata });
    await expect(provider.inspect(named)).rejects.toMatchObject({ code: 'PHOTO_PROVIDER_IDENTITY_CONFLICT' });
    expect(calls.some(call => call.init.method === 'POST' && call.url.hostname === 'www.googleapis.com' || call.init.method === 'DELETE')).toBe(false);
  });
  it('named photo without a provider checksum still requires the actual binary hash', async () => {
    const named: DriveObject = { ...object, fileName: '2026-01-01_특이사항_350_01.jpg' };
    const verified = harness({ uploadObject: named, digest: null });
    await verified.provider.inspect(named);
    expect(verified.calls.some(call => call.url.searchParams.get('alt') === 'media')).toBe(true);
    const different = harness({ uploadObject: named, digest: null, media: Uint8Array.of(4, 5, 6) });
    await expect(different.provider.inspect(named)).rejects.toMatchObject({ code: 'PHOTO_PROVIDER_IDENTITY_CONFLICT' });
  });
  it.each([undefined, null])('legacy name remains the opaque object UUID when fileName=%s', async fileName => {
    for (const mime of ['image/jpeg', 'image/webp'] as const) {
      const legacy: DriveObject = { ...object, mime, ...(fileName === null ? { fileName } : {}) };
      const { provider, calls } = harness({ uploadObject: legacy });
      await provider.upload(legacy, bytes); await provider.inspect(legacy);
      expect(multipartMetadata(calls)[0]?.name).toBe(`${object.objectId}.${mime === 'image/jpeg' ? 'jpg' : 'webp'}`);
      const unexpectedRename = harness({ uploadObject: legacy, metadata: { name: `2026-01-01_일반방_350_01.${mime === 'image/jpeg' ? 'jpg' : 'webp'}` } });
      await expect(unexpectedRename.provider.inspect(legacy)).rejects.toMatchObject({ code: 'PHOTO_PROVIDER_IDENTITY_CONFLICT' });
    }
  });
  it.each(['arbitrary-client-name.jpg', '2026-01-01_일반방_350_01.webp', '2026-01-01_일반방_350_01.jpg\r\n'])('invalid frozen DB name %s never reaches OAuth or Drive', async fileName => {
    const named: DriveObject = { ...object, fileName };
    const { provider, calls } = harness({ uploadObject: named });
    await expect(provider.upload(named, bytes)).rejects.toMatchObject({ statusCode: 500, code: 'PHOTO_UPLOAD_FAILED' });
    await expect(provider.inspect(named)).rejects.toMatchObject({ statusCode: 500, code: 'PHOTO_UPLOAD_FAILED' });
    expect(calls).toEqual([]);
  });
});
