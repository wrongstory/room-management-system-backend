import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../src/lib/app-error.js';
import { readCurrentAttemptSummaries } from '../src/modules/assignments/current-attempt-batch.js';

const id = (n: number) => 'ace00000-0000-4000-8000-' + String(n).padStart(12, '0');
const actor = id(1001);
const session = id(1002);
const fail = (status: number, code: string, message: string) => new AppError(status, code, message);
const attempt = { attemptId: id(1003), executionVersion: 3, status: 'field_completed',
  startedAt: '2026-12-05T00:08:05Z', fieldCompletedAt: '2026-12-05T00:18:20Z' };
const item = { assignmentId: id(2), assignmentRevision: 2, maidProfileId: actor, attempt };

describe('maid current attempt summaries', () => {
  it('reads a 1,000-assignment board with one RPC, preserving eligible order, null and CAS fields', async () => {
    const ids = Array.from({ length: 1000 }, (_, index) => id(index + 1));
    const rpc = vi.fn(async () => ({
      data: [
        { ...item, assignmentId: id(1), attempt: null },
        { ...item, instructionMemo: 'extra', attempt: { ...attempt, internal: 'extra' } },
      ], error: null,
    }));
    expect(await readCurrentAttemptSummaries(rpc, actor, session,
      { assignmentIds: ids.map(value => value.toUpperCase()) }, fail)).toEqual({ items: [
        { assignmentId: id(1), assignmentRevision: 2, attempt: null },
        { assignmentId: id(2), assignmentRevision: 2, attempt },
      ] });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('list_current_cleaning_attempt_summaries', {
      p_actor_profile_id: actor, p_session_id: session, p_assignment_ids: ids,
    });
  });

  it('rejects invalid, oversized or duplicate ids and caller identity before querying', async () => {
    const rpc = vi.fn();
    for (const body of [null, [], {}, { assignmentIds: [] }, { assignmentIds: ['bad'] },
      { assignmentIds: [id(1), id(1).toUpperCase()] }, { assignmentIds: [id(1)], maidProfileId: actor },
      { assignmentIds: Array.from({ length: 1001 }, (_, index) => id(index + 1)) }]) {
      await expect(readCurrentAttemptSummaries(rpc, actor, session, body, fail)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it('fails closed on cross-owner, unknown, duplicate, out-of-order or malformed database replies', async () => {
    for (const data of [null, [{}], [{ ...item, maidProfileId: id(1004) }], [{ ...item, assignmentId: id(3) }],
      [item, item], [item, { ...item, assignmentId: id(1) }], [{ ...item, assignmentRevision: 0 }],
      [{ ...item, attempt: { ...attempt, fieldCompletedAt: 'invalid' } }],
      [{ ...item, attempt: { ...attempt, status: 'superseded' } }], [{ ...item, attempt: undefined }]]) {
      await expect(readCurrentAttemptSummaries(async () => ({ data, error: null }), actor, session,
        { assignmentIds: [id(1), id(2)] }, fail)).rejects.toMatchObject({ code: 'ATTEMPT_SUMMARY_QUERY_FAILED' });
    }
  });
});
