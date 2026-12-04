import type { SupabaseClient } from '@supabase/supabase-js';

const dayMs = 86_400_000;
const kstOffsetMs = 9 * 3_600_000;
const pageSize = 200;
const maxHistoryRows = 10_000;

/** Read only the immutable zone and performer of completed attempts. The caller
 * has validated the planning snapshot and supplies its eligible maid IDs. */
export async function readAssignmentZoneHistory(
  client: Pick<SupabaseClient, 'from'>,
  maidIds: readonly string[],
  serviceDate: string,
  planningAt: string
): Promise<Map<string, number>> {
  const counts = new Map(maidIds.map(id => [id, 0]));
  if (counts.size === 0) return counts;
  const end = Date.parse(`${serviceDate}T00:00:00+09:00`);
  const start = end - 7 * dayMs;
  const snapshotTime = Date.parse(planningAt);
  const seenAttempts = new Set<string>();
  const zonesByMaidDay = new Map<string, Set<string>>();
  let total: number | undefined;
  do {
    const offset = seenAttempts.size;
    const { data, count, error } = await client.from('cleaning_attempts')
      .select('id,maid_profile_id,field_completed_at,elevator_zone:room_snapshot->>elevatorZone', { count: 'exact' })
      .in('maid_profile_id', [...counts.keys()])
      .gte('field_completed_at', new Date(start).toISOString())
      .lt('field_completed_at', new Date(end).toISOString())
      .lte('field_completed_at', planningAt)
      .order('field_completed_at').order('id')
      .range(offset, offset + pageSize - 1);

    // A configured PostgREST page cap may be lower than pageSize. Advance by
    // actual rows and require the complete, stable count before using the data.
    if (error || !Array.isArray(data) || !Number.isSafeInteger(count) || count === null ||
        count < 0 || count > maxHistoryRows || (total !== undefined && count !== total) ||
        data.length > pageSize || offset + data.length > count ||
        (data.length === 0 && offset < count)) {
      throw new Error('Assignment zone history is incomplete');
    }
    total = count;
    for (const row of data) {
      const priorDays = counts.get(row.maid_profile_id);
      const completedAt = Date.parse(row.field_completed_at);
      if (typeof row.id !== 'string' || row.id.length === 0 || seenAttempts.has(row.id) ||
          priorDays === undefined || typeof row.field_completed_at !== 'string' || !Number.isFinite(completedAt) ||
          completedAt < start || completedAt >= end || completedAt > snapshotTime ||
          !Object.hasOwn(row, 'elevator_zone')) {
        throw new Error('Invalid assignment zone history row');
      }
      seenAttempts.add(row.id);
      const zone = row.elevator_zone;
      if (zone !== 'A' && zone !== 'B' && zone !== 'C') continue;
      const day = new Date(completedAt + kstOffsetMs).toISOString().slice(0, 10);
      const key = `${row.maid_profile_id}/${day}`;
      const zones = zonesByMaidDay.get(key) ?? new Set<string>();
      if (zones.size === 1 && !zones.has(zone)) {
        counts.set(row.maid_profile_id, priorDays + 1);
      }
      zones.add(zone);
      zonesByMaidDay.set(key, zones);
    }
  } while (seenAttempts.size < total);
  return counts;
}
