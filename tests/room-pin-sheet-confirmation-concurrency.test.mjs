import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { Client } from 'pg';
import { assertSheetFinishDenied, assertSheetFinishEffects, testRoomPinSheetConfirmationConcurrency }
  from '../scripts/test-room-pin-sheet-confirmation-concurrency.mjs';

vi.mock('pg', () => ({ Client: vi.fn(() => { throw Error('Source checks cannot construct a DB client'); }) }));
const fixture = { version: 4, revision: 'synthetic-revision' };
const committed = { version: 5, revision: fixture.revision, pin_version: 1, sync: 'verified', revisions: 1,
  events: 1, audits: 1, audit_actor: 'admin-a', outgoing: 1, reserves: 2, receipts: 1 };
const unchanged = { version: 4, revision: fixture.revision, pin_version: 1, sync: 'mismatch', revisions: 1,
  events: 0, audits: 0, audit_actor: null, outgoing: 0, reserves: 1, receipts: 0 };

describe('approved sheet confirmation concurrency gate', () => {
  it('rejects a remote URL before opening any connection, and import alone never opens one', async () => {
    expect(Client).not.toHaveBeenCalled();
    await expect(testRoomPinSheetConfirmationConcurrency('postgres://postgres@remote.invalid:54322/postgres'))
      .rejects.toThrow('MEMO_LOCAL_TARGET_REQUIRED');
    expect(Client).not.toHaveBeenCalled();
  });
  it.each([['55000', 'SHEET_PIN_CONFIRMATION_NOT_ALLOWED'], ['42501', 'SESSION_REVOKED']])(
    'requires the exact rejected finalization %s %s', (code, message) => {
      expect(() => assertSheetFinishDenied({ code, message }, message)).not.toThrow();
      expect(() => assertSheetFinishDenied({ code: '40P01', message }, message)).toThrow();
      expect(() => assertSheetFinishDenied({ code, message: 'other failure' }, message)).toThrow();
      expect(() => assertSheetFinishDenied({ kind: 'verified' }, message)).toThrow();
    });
  it('requires the exact committed winner, original revision and one set of effects', () => {
    const check = value => assertSheetFinishEffects([value], fixture, 1, 'admin-a', 2);
    expect(() => check(committed)).not.toThrow();
    for (const patch of [{ version: 4 }, { revision: 'next' }, { pin_version: 2 }, { sync: 'mismatch' }, { revisions: 2 },
      { events: 2 }, { audits: 0 }, { audit_actor: 'admin-b' }, { outgoing: 0 }, { reserves: 1 }, { receipts: 2 }])
      expect(() => check({ ...committed, ...patch })).toThrow();
  });
  it('keeps the reservation while rejecting any committed effect after revocation', () => {
    const check = value => assertSheetFinishEffects([value], fixture, 0, null, 1);
    expect(() => check(unchanged)).not.toThrow();
    for (const patch of [{ version: 5 }, { sync: 'verified' }, { events: 1 }, { audits: 1 }, { outgoing: 1 }, { reserves: 0 }, { receipts: 1 }])
      expect(() => check({ ...unchanged, ...patch })).toThrow();
  });
  it('uses the reservation suite and its final-only database window for both observed lock races', () => {
    const runner = readFileSync('scripts/test-reservation-concurrency.mjs', 'utf8');
    expect(runner.match(/await testRoomPinSheetConfirmationConcurrency\(status\.DB_URL\)/g)).toHaveLength(1);
    const suite = readFileSync('scripts/test-room-pin-sheet-confirmation-concurrency.mjs', 'utf8');
    for (const token of ['pg_blocking_pids(pid)', 'pg_backend_pid()', 'set local role service_role',
      'delete from auth.sessions where id=$1 and user_id=$2', 'select id from public.rooms where id=$1 for update',
      'finally {', 'await closeAssignmentMemoConnections(entries)']) expect(suite).toContain(token);
    expect(suite.match(/await observeWait\(\)/g)).toHaveLength(2);
    expect(suite).not.toMatch(/db reset|migration up|process\.env/);
  });
});
