import { describe, expect, it } from 'vitest';
import { readAssignmentZoneHistory } from '../src/modules/assignments/assignment-zone-history.js';
import { historyTestClient, historyTestPage, zoneHistoryRow } from './fixtures/assignment-zone-history.js';

const serviceDate = '2026-12-04';
const snapshotTime = '2026-12-03T23:10:00+09:00';
const first = '20000000-0000-4000-8000-000000000001';
const second = '20000000-0000-4000-8000-000000000002';

describe('zone history for eligible maids', () => {
  it('batches eligible maids, uses immutable zones, pages through a server cap and groups by KST completion date', async () => {
    const rows = [
      zoneHistoryRow('1', first, '2026-11-26T15:00:00Z', 'A'),
      zoneHistoryRow('2', first, '2026-11-26T16:00:00Z', 'B'),
      zoneHistoryRow('3', first, '2026-11-27T14:50:00Z', 'C'),
      zoneHistoryRow('4', first, '2026-11-27T15:00:00Z', 'A'),
      zoneHistoryRow('5', second, '2026-11-27T16:00:00Z', 'B'),
      zoneHistoryRow('6', first, '2026-11-27T17:00:00Z', null),
      zoneHistoryRow('7', first, '2026-12-03T14:10:00Z', 'A')
    ];
    const calls: number[] = [];
    const client = historyTestClient((url, headers) => {
      expect(url.pathname).toBe('/rest/v1/cleaning_attempts');
      expect(url.searchParams.get('select')).toBe('id,maid_profile_id,field_completed_at,elevator_zone:room_snapshot->>elevatorZone');
      expect(url.searchParams.get('maid_profile_id')).toBe(`in.(${first},${second})`);
      expect(url.searchParams.getAll('field_completed_at')).toEqual([
        'gte.2026-11-26T15:00:00.000Z', 'lt.2026-12-03T15:00:00.000Z', `lte.${snapshotTime}`
      ]);
      expect(url.searchParams.get('order')).toBe('field_completed_at.asc,id.asc');
      expect(headers.get('prefer')).toContain('count=exact');
      const offset = Number(url.searchParams.get('offset'));
      calls.push(offset);
      return historyTestPage(rows.slice(offset, offset + 3), rows.length, offset);
    });
    expect(await readAssignmentZoneHistory(client, [first, second], serviceDate, snapshotTime))
      .toEqual(new Map([[first, 1], [second, 0]]));
    expect(calls).toEqual([0, 3, 6]);
  });

  it('returns genuine zero counts, and does not read without candidates', async () => {
    const empty = historyTestClient(() => historyTestPage([], 0));
    expect(await readAssignmentZoneHistory(empty, [first, second], serviceDate, snapshotTime))
      .toEqual(new Map([[first, 0], [second, 0]]));
    const unused = historyTestClient(() => { throw new Error('unexpected read'); });
    expect(await readAssignmentZoneHistory(unused, [], serviceDate, snapshotTime)).toEqual(new Map());
  });

  const row = zoneHistoryRow('1', first, snapshotTime, 'B');
  it.each([
    { name: 'missing rows', reply: () => historyTestPage([], 1) },
    { name: 'malformed count', reply: () => Response.json([row]) },
    { name: 'size ceiling', reply: () => historyTestPage([row], 10_001) },
    { name: 'duplicate attempt', reply: () => historyTestPage([row, row], 2) },
    { name: 'out of scope maid', reply: () => historyTestPage([{ ...row, maid_profile_id: second }], 1) },
    { name: 'missing zone projection', reply: () => historyTestPage([{ id: row.id, field_completed_at: snapshotTime, maid_profile_id: first }], 1) },
    { name: 'attempt outside the KST range', reply: () => historyTestPage([{ ...row, field_completed_at: '2026-12-03T15:00:00Z' }], 1) },
    { name: 'result changes between pages', reply: (url: URL) => historyTestPage([row], Number(url.searchParams.get('offset')) ? 1 : 2) },
    { name: 'data access error', reply: () => Response.json({ message: 'private reason' }, { status: 403 }) }
  ])('fails closed on $name', async ({ reply }) => {
    await expect(readAssignmentZoneHistory(historyTestClient(reply), [first], serviceDate, snapshotTime)).rejects.toThrow();
  });
});
