import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PHOTO_INPUT_MAX_BYTES, photoFailureDiagnostic, readPhotoBody, readPhotoUploadBody } from '../src/modules/photos/photo-binary.js';

function openBody(cancel = vi.fn<() => void | Promise<void>>()) {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(value) { controller = value; },
    cancel
  });
  return { stream, controller, cancel };
}

describe('photo upload request stream', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('keeps receiving bytes past 30 seconds when each idle period stays below 30 seconds', async () => {
    const { stream, controller, cancel } = openBody();
    const result = readPhotoUploadBody(stream, '3');
    for (const byte of [1, 2, 3]) {
      await vi.advanceTimersByTimeAsync(29_000);
      controller.enqueue(Uint8Array.of(byte));
    }
    controller.close();
    await expect(result).resolves.toEqual(Uint8Array.of(1, 2, 3));
    expect(cancel).not.toHaveBeenCalled();
    expect(stream.locked).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('times out after 30 seconds without the first byte without waiting for transport cleanup', async () => {
    const { stream, cancel } = openBody(vi.fn(() => new Promise<void>(() => {})));
    const result = readPhotoUploadBody(stream, null).catch(error => error);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(cancel).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const error: unknown = await result;
    expect(error).toMatchObject({ statusCode: 408, code: 'PHOTO_BODY_TIMEOUT' });
    expect(photoFailureDiagnostic(error, 'private')).toEqual({ status: 408, code: 'PHOTO_BODY_LIMIT', requestId: 'unavailable' });
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('times out 30 seconds after the last byte even with empty chunks and a late cancellation rejection', async () => {
    let rejectCleanup!: (error: Error) => void;
    const cleanup = new Promise<void>((_resolve, reject) => { rejectCleanup = reject; });
    const { stream, controller, cancel } = openBody(vi.fn(() => cleanup));
    const result = expect(readPhotoUploadBody(stream, '2')).rejects.toMatchObject({ statusCode: 408, code: 'PHOTO_BODY_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(25_000);
    controller.enqueue(Uint8Array.of(1));
    await vi.advanceTimersByTimeAsync(29_999);
    controller.enqueue(new Uint8Array());
    expect(cancel).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await result;
    rejectCleanup(new Error('synthetic transport cleanup failure'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps non-upload readers on their five-second total limit', async () => {
    const { stream, controller, cancel } = openBody();
    const result = expect(readPhotoBody(stream, null)).rejects.toMatchObject({ statusCode: 408, code: 'PHOTO_BODY_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(4_999);
    controller.enqueue(Uint8Array.of(1));
    await vi.advanceTimersByTimeAsync(1);
    await result;
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('accepts exactly 5 MiB and rejects extra bytes even with a smaller declared length', async () => {
    const limit = new Uint8Array(PHOTO_INPUT_MAX_BYTES);
    const exact = openBody();
    exact.controller.enqueue(limit);
    exact.controller.close();
    const bytes = await readPhotoUploadBody(exact.stream, String(limit.length));
    expect(bytes.byteLength).toBe(PHOTO_INPUT_MAX_BYTES);
    expect(exact.cancel).not.toHaveBeenCalled();
    expect(exact.stream.locked).toBe(false);

    const oversized = openBody(vi.fn(() => Promise.reject(new Error('synthetic oversized cleanup failure'))));
    oversized.controller.enqueue(limit);
    oversized.controller.enqueue(Uint8Array.of(1));
    await expect(readPhotoUploadBody(oversized.stream, '2')).rejects.toMatchObject({ statusCode: 413, code: 'PHOTO_TOO_LARGE' });
    expect(oversized.cancel).toHaveBeenCalledOnce();
    expect(oversized.stream.locked).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['bogus', String(PHOTO_INPUT_MAX_BYTES + 1)])('rejects invalid declared length %s before consuming the stream', async declared => {
    const { stream, cancel } = openBody();
    await expect(readPhotoUploadBody(stream, declared)).rejects.toMatchObject({ statusCode: 413, code: 'PHOTO_TOO_LARGE' });
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects empty bodies, mismatched length, non-byte chunks and transport errors with clean reader ownership', async () => {
    const empty = openBody();
    empty.controller.close();
    const short = openBody();
    short.controller.enqueue(Uint8Array.of(1));
    short.controller.close();
    const broken = openBody();
    broken.controller.enqueue('synthetic non-byte input' as unknown as Uint8Array);
    const disconnected = openBody();
    disconnected.controller.error(new Error('synthetic transport failure'));
    for (const [body, declared] of [[empty, null], [short, '2'], [broken, null], [disconnected, null]] as const) {
      await expect(readPhotoUploadBody(body.stream, declared)).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_PHOTO_BINARY' });
      expect(body.stream.locked).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    }
    expect(broken.cancel).toHaveBeenCalledOnce();
  });
});
