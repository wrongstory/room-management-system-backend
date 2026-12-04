import { openApiDocument } from '../supabase/functions/_shared/openapi.js';
import { describe, expect, it, vi } from 'vitest';
import { encryptRoomPin, type RoomPinCryptoConfig } from '../src/modules/rooms/room-pin-crypto.js';
import { type PinRecoveryRpc, RoomPinRecovery } from '../src/modules/rooms/room-pin-recovery.js';

const roomId = '10000000-0000-4000-8000-000000000625';
const session = {
  profileId: '20000000-0000-4000-8000-000000000625',
  sessionId: '30000000-0000-4000-8000-000000000625',
};
const cryptoConfig: RoomPinCryptoConfig = {
  key: Buffer.alloc(32, 12).toString('base64'),
  keyVersion: 'test',
  keyring: {},
  environment: 'test',
  projectRef: 'test',
};
const secret = 'synthetic-recovery-fingerprint-only-625';
const suffix = '00-Synthetic@ 확인 ';
const key = 'synthetic-key-625';
const body = { expectedPinVersion: 4, observedPin: suffix };
const ok = (data: unknown) => ({ data, error: null });
const service = (rpc: PinRecoveryRpc) => new RoomPinRecovery(rpc, () => cryptoConfig, () => secret);

describe('room sheet PIN recovery', () => {
  it('projects only documented metadata and checks the room and its allowed action', async () => {
    const source = {
      roomId,
      pinVersion: 4,
      pinSyncStatus: 'mismatch',
      recoveryState: 'sheet_pending',
      allowedActions: ['confirm_sheet'],
      privateField: suffix,
    };
    const rpc = vi.fn(async () => ok(source));
    const recovery = service(rpc);
    const view = await recovery.state(session, roomId);
    expect(view).not.toHaveProperty('privateField');
    expect(view.allowedActions).toEqual(['confirm_sheet']);
    expect(rpc).toHaveBeenCalledWith('get_room_pin_recovery_state', {
      p_actor_profile_id: session.profileId,
      p_session_id: session.sessionId,
      p_room_id: roomId,
    });
    source.allowedActions = ['initial_register'];
    await expect(recovery.state(session, roomId)).rejects.toMatchObject({ status: 500 });
    source.recoveryState = 'change_pending';
    source.allowedActions = [];
    await expect(recovery.state(session, roomId)).resolves.toMatchObject({ allowedActions: [] });
  });

  it.each([[suffix, true], [suffix.trimEnd(), false], [suffix.slice(1), false]])(
    'compares the exact protected value without passing either value to SQL or back to a client',
    async (observedPin, matched) => {
      const envelope = await encryptRoomPin('A90-' + suffix, roomId, 4, cryptoConfig);
      const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
        if (name === 'begin_room_pin_sheet_confirmation') {
          return ok({ kind: 'compare', roomNumber: 'A90', envelope });
        }
        expect(name).toBe('finish_room_pin_sheet_confirmation');
        expect(args.p_matched).toBe(matched);
        return ok({ kind: args.p_matched ? 'verified' : 'not_matched' });
      });
      const work = service(rpc).confirm(session, roomId, { ...body, observedPin }, key);
      if (matched) {
        await expect(work).resolves.toEqual({ roomId, pinVersion: 4, pinSyncStatus: 'verified' });
      } else {
        await expect(work).rejects.toMatchObject({ status: 409, code: 'SHEET_PIN_NOT_MATCHED' });
      }
      const [begin, finish] = rpc.mock.calls;
      expect(begin?.[1].p_request_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(finish?.[1].p_request_hash).toBe(begin?.[1].p_request_hash);
      expect(JSON.stringify(rpc.mock.calls)).not.toContain('Synthetic@');
    },
  );

  it('binds the fingerprint to input, actor, session, version, room and key; replays never compare again', async () => {
    const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => ok({ kind: 'verified' }));
    const recovery = service(rpc);
    await recovery.confirm(session, roomId, body, key);
    await recovery.confirm(session, roomId, body, key);
    await recovery.confirm(session, roomId, { ...body, observedPin: suffix.trimEnd() }, key);
    await recovery.confirm(session, roomId, { ...body, expectedPinVersion: 5 }, key);
    await recovery.confirm(session, roomId, body, key + '2');
    await recovery.confirm({ ...session, sessionId: roomId }, roomId, body, key);
    await recovery.confirm({ ...session, profileId: roomId }, roomId, body, key);
    await recovery.confirm(session, session.sessionId, body, key);
    const hashes = rpc.mock.calls.map(([, args]) => args.p_request_hash);
    expect(hashes[0]).toBe(hashes[1]);
    expect(new Set(hashes).size).toBe(7);
    expect(rpc.mock.calls.every(([name]) => name === 'begin_room_pin_sheet_confirmation')).toBe(true);
  });

  it('preserves authorization, quota, stale and reused-key errors; unknown DB errors are redacted', async () => {
    for (
      const [message, status] of [
        ['SESSION_REVOKED', 401],
        ['ADMIN_REQUIRED', 403],
        ['ROOM_NOT_FOUND', 404],
        ['STALE_PIN_VERSION', 409],
        ['IDEMPOTENCY_KEY_REUSED', 409],
        ['SHEET_PIN_CONFIRMATION_NOT_ALLOWED', 409],
        ['SHEET_PIN_CONFIRMATION_RATE_LIMITED', 429],
        ['private detail: ' + suffix, 500],
      ] as const
    ) {
      const rpc = vi.fn(async () => ({ data: null, error: { message } }));
      await expect(service(rpc).confirm(session, roomId, body, key)).rejects.toMatchObject({
        status,
        code: status === 500 ? 'ROOM_PIN_RECOVERY_FAILED' : message,
        headers: status === 429 ? { 'Retry-After': '600' } : {},
      });
      expect(rpc).toHaveBeenCalledTimes(1);
    }
  });

  it('rejects invalid input or missing fingerprint key before allocating a comparison attempt', async () => {
    const rpc = vi.fn(async () => ok(null));
    for (
      const input of [
        { ...body, expectedPinVersion: 0 },
        { ...body, expectedPinVersion: 1.5 },
        { ...body, extra: suffix },
        { ...body, observedPin: ' ' },
        { ...body, observedPin: 'x'.repeat(129) },
        { ...body, observedPin: 123 },
      ]
    ) {
      await expect(service(rpc).confirm(session, roomId, input, key)).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    }
    const recovery = new RoomPinRecovery(rpc, () => cryptoConfig, () => undefined);
    await expect(recovery.confirm(session, roomId, body, key)).rejects.toMatchObject({ status: 503 });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('cannot verify with ciphertext from another room or a malformed completion result', async () => {
    const envelope = await encryptRoomPin('A90-' + suffix, session.sessionId, 4, cryptoConfig);
    const rpc = vi.fn(async () => ok({ kind: 'compare', roomNumber: 'A90', envelope }));
    await expect(service(rpc).confirm(session, roomId, body, key)).rejects.toThrow();
    expect(rpc).toHaveBeenCalledTimes(1);
    await expect(service(async () => ok({ kind: 'unknown' })).confirm(session, roomId, body, key)).rejects
      .toMatchObject({ status: 500 });
  });
});

it('documents the administrator confirmation, write-only observation and private errors', () => {
  const endpoint = openApiDocument.paths['/v1/rooms/{roomId}/pin-recovery/confirm-sheet'].post;
  expect(endpoint['x-required-roles']).toEqual(['admin']);
  expect(endpoint.parameters).toContainEqual(expect.objectContaining({ name: 'Idempotency-Key', required: true }));
  expect(openApiDocument.components.schemas.ConfirmSheetRoomPinRequest.properties.observedPin.writeOnly).toBe(true);
  for (const status of ['400', '401', '403', '404', '409', '413', '415', '429', '500', '503'] as const) {
    expect(endpoint.responses[status].headers['Cache-Control'].schema.const).toBe('no-store');
  }
  expect(endpoint.responses['429'].headers['Retry-After'].schema.minimum).toBe(1);
});
