import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { assertPushEnqueueRace, assertPushPermitRace, testCurrentDeviceTestPushConcurrency }
  from '../scripts/test-current-device-test-push-concurrency.mjs';

vi.mock('pg', () => ({ Client: vi.fn(() => { throw new Error('DB disabled for synthetic tests'); }) }));
const receipt = {id: 'synthetic-job', status: 'queued', requestedAt: '2026-01-01T00:00:00Z'};
const winner = {result: receipt};
const rate = {error: 'WEB_PUSH_TEST_RATE_LIMITED', code: 'P0001'};

describe('current-device diagnostic race validation', () => {
  it('imports inertly and rejects a remote target before any connection is constructed', async () => {
    expect(Client).not.toHaveBeenCalled();
    await expect(testCurrentDeviceTestPushConcurrency('postgres://remote.invalid/postgres')).rejects.toThrow();
    expect(Client).not.toHaveBeenCalled();
  });
  it('requires the original response for concurrent identical requests', () => {
    expect(() => assertPushEnqueueRace(true, winner, {result: {...receipt}})).not.toThrow();
    for (const contender of [rate, {result: {...receipt, id: 'second-job'}}, {result: {...receipt, status: 'processing'}},
      {result: {...receipt, requestedAt: 'later'}}, {}]) expect(() => assertPushEnqueueRace(true, winner, contender)).toThrow();
    expect(() => assertPushEnqueueRace(true, {result: {...receipt, envelope: 'opaque'}}, winner)).toThrow();
  });
  it('requires the exact cooldown error for simultaneous different keys', () => {
    expect(() => assertPushEnqueueRace(false, winner, rate)).not.toThrow();
    for (const contender of [winner, {error: 'WEB_PUSH_TEST_RATE_LIMITED', code: '40P01'}, {error: 'OTHER', code: 'P0001'},
      {error: 'UNEXPECTED_DB_FAILURE'}]) expect(() => assertPushEnqueueRace(false, winner, contender)).toThrow();
  });
  it('requires one provider authorization even when two workers use the same valid claim', () => {
    expect(() => assertPushPermitRace({result: true}, {result: false})).not.toThrow();
    for (const pair of [[true,true], [false,false], [false,true]]) {
      expect(() => assertPushPermitRace({result: pair[0]}, {result: pair[1]})).toThrow();
    }
    expect(() => assertPushPermitRace({result: true}, {error: 'UNEXPECTED_DB_FAILURE'})).toThrow();
  });
  it('wires real locks and exact physical effects into the existing final suite', () => {
    const runner = readFileSync('scripts/test-reservation-concurrency.mjs','utf8');
    expect(runner).toMatch(/await testRoomPinSheetConfirmationConcurrency\(status\.DB_URL\);\s+await testCurrentDeviceTestPushConcurrency\(status\.DB_URL\);/);
    const suite = readFileSync('scripts/test-current-device-test-push-concurrency.mjs','utf8');
    for (const evidence of ['pg_blocking_pids(pid)', 'contend(request', 'contend(permit', 'set local role service_role',
      'winning_receipt: 1', 'inbox: 0', 'public.claim_current_device_test_push', 'public.settle_current_device_test_push'])
      expect(suite).toContain(evidence);
    expect(suite).not.toMatch(/fetch\(|db reset|migration up/);
  });
});
