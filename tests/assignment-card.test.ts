import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../src/domain/actor.js';
import { AssignmentListTiming } from '../src/lib/api-timing.js';
import { AppError } from '../src/lib/app-error.js';
import { frozenSchedule } from './fixtures/assignment-schedule.js';
import { flatTemplateRequest } from './fixtures/cleaning-template-contract.js';
import { createAssignmentRoutes } from '../src/modules/assignments/assignment.routes.js';
import {
  type AssignmentService,
  SupabaseAssignmentService
} from '../src/modules/assignments/assignment.service.js';

const maidId = '10000000-0000-4000-8000-000000000001';
const otherMaidId = '10000000-0000-4000-8000-000000000002';
const targetIds = [1, 2, 3, 4].map((value) => `20000000-0000-4000-8000-00000000000${value}`);
const assignmentIds = [1, 2, 3, 4].map((value) => `30000000-0000-4000-8000-00000000000${value}`);
const sessionId = '90000000-0000-4000-8000-000000000001';
const accessToken = `unit.${Buffer.from(JSON.stringify({ session_id: sessionId })).toString('base64url')}.unit`;

const admin: Actor = {
  authUserId: '40000000-0000-4000-8000-000000000001',
  profileId: '50000000-0000-4000-8000-000000000001',
  displayName: '관리자',
  role: 'admin',
  mustChangePassword: false,
  accessToken
};
const maid: Actor = {
  authUserId: '40000000-0000-4000-8000-000000000002',
  profileId: maidId,
  displayName: '메이드',
  role: 'maid',
  mustChangePassword: false,
  accessToken
};

const assignments = assignmentIds.map((id, index) => ({
  id,
  cleaning_target_id: targetIds[index],
  maid_profile_id: maidId,
  service_date: index === 3 ? '2026-09-21' : '2026-09-20',
  sequence_number: index + 1,
  revision: index === 3 ? 2 : 1,
  is_current: index !== 3,
  available_from_snapshot: '2026-09-20T02:00:00Z',
  due_at_snapshot: null,
  notified_at: '2026-09-19T00:00:00Z',
  notified_room_id_snapshot: `60000000-0000-4000-8000-00000000000${index + 1}`,
  notified_room_number_snapshot: `통보-${index + 1}`,
  ended_at: index === 3 ? '2026-09-20T15:00:00Z' : null,
  created_at: '2026-09-19T00:00:00Z'
}));

const kinds = ['checkout', 'stayover', 'additional', 'reclean'];
const targets = targetIds.map((id, index) => ({
  id,
  room_id: `70000000-0000-4000-8000-00000000000${index + 1}`,
  cleaning_kind: kinds[index],
  source: ['scheduled_checkout', 'stayover_request', 'manual_room_request', 'inspection_reclean'][index],
  original_service_date: '2026-09-20',
  effective_service_date: index === 3 ? '2026-09-22' : '2026-09-20',
  carryover_count: index === 3 ? 2 : 0,
  status: index === 3 ? 'draft_assigned' : 'unassigned',
  assignment_version: index === 3 ? 3 : 1,
  room_type_snapshot: {
    code: `TYPE-${index + 1}`,
    name: `객실 유형 ${index + 1}`,
    elevatorZone: index % 2 === 0 ? 'A' : null
  },
  fee_snapshot: 10000 + index * 1000,
  template_snapshot: { durationMinutes: index === 0 ? null : 30 + index },
  rooms: { room_number: `현재-${index + 1}` }
}));

type Row = Record<string, unknown>;

function query(initialRows: Row[], countOverride?: number | null, onIds?: (ids: unknown[]) => void, beforeRead?: () => Promise<void>) {
  let rows = [...initialRows];
  let maximum = 1000;
  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => {
      rows = rows.filter((row) => row[column] === value);
      return builder;
    },
    not: (column: string, operator: string, value?: string) => {
      if (operator === 'is') rows = rows.filter((row) => row[column] !== null);
      if (column === 'cleaning_targets.status') rows = rows.filter((row) => !(value ?? '').slice(1, -1).split(',').includes((row.cleaning_targets as Row).status as string));
      return builder;
    },
    lt: (column: string, value: string) => {
      rows = rows.filter((row) => (row[column] as string) < value);
      return builder;
    },
    limit: (value: number) => { maximum = value; return builder; },
    in: (column: string, values: unknown[]) => {
      onIds?.(values);
      rows = rows.filter((row) => values.includes(row[column]));
      return builder;
    },
    order: () => builder,
    // biome-ignore lint/suspicious/noThenProperty: Supabase query builders are intentionally awaitable.
    then: (resolve: (value: { data: Row[]; error: null; count: number | null }) => unknown, reject: (error: unknown) => unknown) =>
      Promise.resolve().then(beforeRead).then(() => ({ data: rows.slice(0, maximum), error: null, count: countOverride === undefined ? rows.length : countOverride })).then(resolve, reject)
  };
  return builder;
}

function service(overrides: Partial<Record<string, Row[]>> = {}, clock: () => Date = () => new Date(), counts: Partial<Record<string, number | null>> = {}, onIds?: (ids: unknown[]) => void,
  read?: (args: Record<string, unknown>) => { data: unknown; error: { message: string } | null },
  beforeRead?: (table: string) => Promise<void>, onRpc?: (name: string) => void) {
  const tables: Record<string, Row[]> = {
    cleaning_assignments: assignments,
    cleaning_targets: targets,
    profiles: [{ id: maidId, display_name: '메이드' }],
    cleaning_attempts: [{
      id: '80000000-0000-4000-8000-000000000001',
      assignment_id: assignmentIds[0],
      attempt_number: 1,
      status: 'in_progress'
    }],
    cleaning_submissions: [{
      cleaning_attempt_id: '80000000-0000-4000-8000-000000000001',
      version: 2,
      status: 'submitted'
    }],
    cleaning_target_schedule_revisions: [{
      cleaning_target_id: targetIds[3],
      revision: 2,
      effective_service_date: '2026-09-21',
      reason_code: 'ROLLED_OVER_NOT_STARTED'
    }, {
      cleaning_target_id: targetIds[3],
      revision: 3,
      effective_service_date: '2026-09-22',
      reason_code: 'ROLLED_OVER_UNASSIGNED'
    }],
    ...overrides
  };
  const from = (table: string) => query(table === 'cleaning_assignments'
    ? (tables[table] ?? []).map((row) => ({ ...row, cleaning_targets: tables.cleaning_targets?.find((target) => target.id === row.cleaning_target_id) }))
    : tables[table] ?? [], counts[table], onIds, () => beforeRead?.(table) ?? Promise.resolve());
  return new SupabaseAssignmentService({
    admin: { from, rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      onRpc?.(name);
      if (name === 'list_assignment_rows_for_planning_date') {
        expect(args.p_session_id).toBe(sessionId);
        const today = args.p_expected_actor_role === 'maid' && !args.p_include_history
          ? new Date(clock().getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10) : null;
        const rows = (tables.cleaning_assignments ?? []).filter(row => {
          const day = row.planning_date ?? row.service_date;
          if (args.p_maid_profile_id && row.maid_profile_id !== args.p_maid_profile_id) return false;
          if (args.p_expected_actor_role === 'admin') return day === args.p_date && (args.p_include_history || row.is_current);
          if (row.maid_profile_id !== args.p_actor_profile_id || row.notified_at === null) return false;
          if (args.p_include_history) return day === args.p_date;
          if (!row.is_current) return false;
          const target = tables.cleaning_targets?.find(target => target.id === row.cleaning_target_id);
          if (target?.status === 'rejected') return false;
          if (day === args.p_date) return true;
          if (typeof day !== 'string' || day >= String(args.p_date)) return false;
          if (target?.source === 'inspection_reclean' && target.status === 'approved' && row.approved_on === args.p_date) return true;
          return args.p_date === today && target?.status !== 'approved' && target?.status !== 'cancelled';
        }).sort((a,b) => String(a.service_date).localeCompare(String(b.service_date)) ||
          Number(a.sequence_number) - Number(b.sequence_number) || Number(a.revision) - Number(b.revision));
        await beforeRead?.(name);
        return {data: rows, error: counts.cleaning_assignments !== undefined && counts.cleaning_assignments !== rows.length
          ? {message:'ASSIGNMENT_QUERY_LIMIT'} : null};
      }
      expect(args.p_session_id).toBe(sessionId);
      if (name === 'get_assignment_card_hydration') {
        const ids = args.p_assignment_ids as string[];
        onIds?.(ids);
        await beforeRead?.(name);
        const selected = (tables.cleaning_assignments ?? []).filter(row => ids.includes(row.id as string));
        const targetIds = [...new Set(selected.map(row => row.cleaning_target_id))];
        const maidIds = [...new Set(selected.map(row => row.maid_profile_id))];
        const pack = async (table: string, key: string, values: unknown[]) => {
          const result = await query(tables[table] ?? [], counts[table]).in(key, values).limit(1000);
          return { rows: result.data, count: result.count };
        };
        const attempts = await pack('cleaning_attempts', 'assignment_id', ids);
        attempts.rows.sort((a,b) => (b.attempt_number as number) - (a.attempt_number as number));
        const latest = new Map();
        for (const row of attempts.rows) if (!latest.has(row.assignment_id)) latest.set(row.assignment_id, row.id);
        return { data: {
          assignments: selected.map(({id, cleaning_target_id, maid_profile_id}) => ({id, cleaning_target_id, maid_profile_id})),
          targets: await pack('cleaning_targets', 'id', targetIds), profiles: await pack('profiles', 'id', maidIds), attempts,
          submissions: latest.size ? await pack('cleaning_submissions', 'cleaning_attempt_id', [...latest.values()]) : { rows: [], count: 0 },
          schedules: await pack('cleaning_target_schedule_revisions', 'cleaning_target_id', targetIds)
        }, error: null };
      }
      expect(name).toBe('get_assignment_schedule_read_for_plan');
      expect(['admin', 'maid']).toContain(args.p_expected_actor_role);
      return read?.(args) ?? { data: (args.p_assignment_ids as string[]).map((assignmentId) =>
        ({ assignmentId, scheduleSnapshot: null, currentDeparture: null })), error: null };
    }) },
    publicClient: {},
    forAccessToken: () => ({ from })
  } as never, clock);
}

describe('assignment hydration dependency pipeline', () => {
  it('waits for complete bounded hydration and then revalidates authority last', async () => {
    let release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    const events: string[] = [];
    const read = vi.fn(() => { events.push('authority'); return { data: [], error: { message: 'SESSION_REVOKED' } }; });
    const pending = service({}, undefined, {}, undefined, read, async name => {
      if (name !== 'get_assignment_card_hydration') return;
      events.push('hydration'); await gate; events.push('hydrated');
    }).list(admin, { serviceDate: '2026-09-20' });
    const rejection = expect(pending).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
    try {
      await vi.waitFor(() => expect(events).toEqual(['hydration']));
      expect(read).not.toHaveBeenCalled();
    } finally { release(); }
    await rejection;
    expect(events).toEqual(['hydration', 'hydrated', 'authority']);
  });

  it.each([null, 1001, 2])('rejects incomplete submissions (%s), without returning partial cards', async (count) => {
    const read = vi.fn();
    await expect(service({}, undefined, { cleaning_submissions: count }, undefined, read)
      .list(admin, { serviceDate: '2026-09-20' })).rejects.toMatchObject({ code: 'ASSIGNMENT_QUERY_FAILED' });
    expect(read).not.toHaveBeenCalled();
  });

  it.each([1, 100, 1000])('keeps bounded calls, order and payload for %s complete cards', async (size) => {
    const rows = Array.from({ length: size }, (_, i) => ({ ...assignments[0], id: `assignment-${i}`, cleaning_target_id: `target-${i}`, sequence_number: i + 1 }));
    const targetRows = rows.map((row) => ({ ...targets[0], id: row.cleaning_target_id }));
    const attempts = rows.map((row, i) => ({ id: `attempt-${i}`, assignment_id: row.id, attempt_number: 1, status: 'in_progress' }));
    const submissions = attempts.map((row) => ({ cleaning_attempt_id: row.id, version: 1, status: 'submitted' }));
    const calls: string[] = [];
    const rpcCalls: string[] = [];
    const batches: number[] = [];
    const authorityBatches: number[] = [];
    const result = await service({ cleaning_assignments: rows, cleaning_targets: targetRows, cleaning_attempts: attempts,
      cleaning_submissions: submissions, cleaning_target_schedule_revisions: [] }, () => new Date('2026-09-18T00:00:00Z'), {},
      (ids) => batches.push(ids.length), (args) => {
        const ids = args.p_assignment_ids as string[];
        authorityBatches.push(ids.length);
        return { data: ids.map((assignmentId) => ({ assignmentId, scheduleSnapshot: null, currentDeparture: null })), error: null };
      }, async (table) => { calls.push(table); }, name => rpcCalls.push(name))
      .list(admin, { serviceDate: '2026-09-20' });
    expect(result).toHaveLength(size);
    expect(batches.every((size) => size <= 100)).toBe(true);
    // Exact-date list: one list read plus one hydration and one final guard per batch.
    expect(calls.filter(name => name === 'list_assignment_rows_for_planning_date')).toHaveLength(1);
    expect(rpcCalls.length).toBe(size === 1000 ? 21 : 3);
    expect(rpcCalls.shift()).toBe('list_assignment_rows_for_planning_date');
    expect(rpcCalls).toHaveLength(2 * Math.ceil(size / 100));
    expect(rpcCalls.slice(0, Math.ceil(size / 100))).toEqual(Array(Math.ceil(size / 100)).fill('get_assignment_card_hydration'));
    expect(rpcCalls.slice(Math.ceil(size / 100))).toEqual(Array(Math.ceil(size / 100)).fill('get_assignment_schedule_read_for_plan'));
    expect(authorityBatches).toHaveLength(Math.ceil(size / 100));
    expect(authorityBatches.every((size) => size <= 100)).toBe(true);
    for (let i = 0; i < size; i++) {
      expect(result[i]).toEqual({ ...(result[0] as Row), assignmentId: `assignment-${i}`, cleaningTargetId: `target-${i}`, sequenceNumber: i + 1 });
      expect(result[i]).toMatchObject({ attemptStatus: 'in_progress', submissionStatus: 'submitted', scheduleSnapshot: null, currentDeparture: null });
    }
  });
});

describe('today current assignment backlog', () => {
  const midnight = () => new Date('2026-09-20T15:00:00Z');
  const oldRow = assignments[0] as Row;
  const todayRow = { ...assignments[1], service_date: '2026-09-21' } as Row;
  const currentTargets = targets.map((row, index) => ({ ...row, status: index === 1 ? 'approved' : 'submitted' }));

  it.each(['checkout', 'stayover', 'additional', 'reclean'])('keeps a notified %s visible to its original maid after a week', async (kind) => {
    const source = kind === 'reclean' ? 'inspection_reclean' : targets[kinds.indexOf(kind)]?.source;
    const current = { ...assignments[0], service_date: '2026-09-20' } as Row;
    const ended = { ...current, id: assignmentIds[1], revision: 1, is_current: false, ended_at: '2026-09-19T00:00:00Z' };
    const target = { ...targets[0], cleaning_kind: kind, source, status: 'notified' };
    const subject = service({
      cleaning_assignments: [current, ended], cleaning_targets: [target], cleaning_submissions: [],
      cleaning_attempts: [{ id: 'existing', assignment_id: current.id, attempt_number: 1, status: 'scheduled' }]
    }, () => new Date('2026-09-27T15:01:00Z'));
    const cards = await subject.list(maid, { serviceDate: '2026-09-28' });
    expect(cards).toMatchObject([{ assignmentId: current.id, maidProfileId: maid.profileId, serviceDate: '2026-09-20',
      isCurrent: true, targetStatus: 'notified', attemptStatus: 'scheduled', cleaningKind: kind }]);
    expect(await subject.list({ ...maid, profileId: otherMaidId }, { serviceDate: '2026-09-28' })).toEqual([]);
  });

  it('includes past unfinished and today terminal rows without changing original dates or snapshots', async () => {
    const result = await service({ cleaning_assignments: [todayRow, oldRow], cleaning_targets: currentTargets }, midnight)
      .list(maid, { serviceDate: '2026-09-21' });
    expect(result.map((row) => (row as Row).serviceDate)).toEqual(['2026-09-20', '2026-09-21']);
    expect(result[0]).toMatchObject({ assignmentId: oldRow.id, sequenceNumber: 1, roomNumber: '통보-1' });
  });

  it('shows the approved reclean on the completion date and keeps rejected work in history', async () => {
    const approved = { ...assignments[1], service_date: '2026-09-20', approved_on: '2026-09-21' };
    const subject = service({
      cleaning_assignments: [oldRow, approved],
      cleaning_targets: [
        { ...currentTargets[0], status: 'rejected' },
        { ...currentTargets[1], status: 'approved', source: 'inspection_reclean', cleaning_kind: 'reclean' },
      ],
      cleaning_attempts: [{ id: 'terminal-reclean', assignment_id: approved.id, attempt_number: 1, status: 'approved' }],
    }, midnight);
    const rows = await subject.list(maid, { serviceDate: '2026-09-21' });
    expect(rows).toMatchObject([{ assignmentId: approved.id, attemptStatus: 'approved', serviceDate: '2026-09-20' }]);
    const history = await subject.list(maid, { serviceDate: '2026-09-20', includeHistory: true });
    expect(history).toEqual(expect.arrayContaining([expect.objectContaining({ assignmentId: oldRow.id, targetStatus: 'rejected' })]));
  });

  it('starts both scoped reads before hydration and records successful phases without identifiers', async () => {
    let release!: () => void;
    const blockedDay = new Promise<void>(resolve => { release = resolve; });
    let started = 0;
    const rpcs: string[] = [];
    const subject = service({ cleaning_assignments: [todayRow, oldRow], cleaning_targets: currentTargets },
      midnight, {}, undefined, undefined, async (name) => {
        if (name === 'cleaning_assignments' && ++started === 1) await blockedDay;
      }, name => rpcs.push(name));
    const timing = new AssignmentListTiming();
    const pending = subject.list(admin, { serviceDate: '2026-09-21' }, timing);
    await new Promise(resolve => setTimeout(resolve, 0));
    const whileBlocked = { started, rpcs: [...rpcs] };
    release();
    const cards = await pending;
    expect(whileBlocked).toEqual({ started: 2, rpcs: [] });
    expect(cards.map(value => (value as Row).assignmentId)).toEqual([oldRow.id, todayRow.id]);
    expect(rpcs).toEqual(['get_assignment_card_hydration', 'get_assignment_schedule_read_for_plan']);
    expect(timing.metrics(cards.length)).toEqual({
      event: 'assignment_list_timing', mode: 'today', candidates: 2, returned: 2, batches: 1,
      durationsMs: { day: expect.any(Number), backlog: expect.any(Number), cards: expect.any(Number), schedules: expect.any(Number) }
    });
  });

  it.each(['incomplete', 'rejected'])('returns a %s day error while the backlog is still pending', async (invalidDay) => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const dayError = new Error('day transport error');
    let reads = 0;
    const rpc = vi.fn();
    const subject = service({ cleaning_assignments: [] }, midnight, { cleaning_assignments: 1 },
      undefined, undefined, async () => {
        if (++reads === 1) {
          if (invalidDay === 'rejected') throw dayError;
        } else {
          await gate;
          throw new Error('late backlog error');
        }
      }, rpc);
    let failure: unknown;
    const pending = subject.list(admin, { serviceDate: '2026-09-21' }).catch(error => { failure = error; });
    await new Promise(resolve => setTimeout(resolve, 0));
    const earlyFailure = failure;
    release();
    await pending;
    if (invalidDay === 'rejected') expect(earlyFailure).toBe(dayError);
    else expect(earlyFailure).toMatchObject({ code: 'ASSIGNMENT_QUERY_FAILED' });
    expect(reads).toBe(2);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(['approved', 'cancelled'])('excludes terminal past %s while retaining today cards', async (status) => {
    const result = await service({ cleaning_assignments: [todayRow, oldRow], cleaning_targets: currentTargets.map((row, index) => index === 0 ? { ...row, status } : row) }, midnight)
      .list(admin, { serviceDate: '2026-09-21' });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ assignmentId: todayRow.id });
  });

  it('expands admin tomorrow backlog but keeps history and maid tomorrow exact-date', async () => {
    const clock = vi.fn(midnight);
    const subject = service({ cleaning_assignments: [oldRow, todayRow], cleaning_targets: currentTargets }, clock);
    expect(await subject.list(admin, { serviceDate: '2026-09-22' })).toHaveLength(1);
    expect(await subject.list(admin, { serviceDate: '2026-09-21', includeHistory: true })).toHaveLength(1);
    expect(clock).toHaveBeenCalledTimes(2);
    expect(await service({ cleaning_assignments: [oldRow, todayRow], cleaning_targets: currentTargets }, () => new Date('2026-09-20T14:59:59.999Z'))
      .list(admin, { serviceDate: '2026-09-21' })).toHaveLength(2);
    expect(await subject.list(maid, { serviceDate: '2026-09-22' })).toEqual([]);
    expect(await subject.list(admin, { serviceDate: '2026-09-23' })).toEqual([]);
    expect(await service({ cleaning_assignments: [oldRow], cleaning_targets: currentTargets.map(row => ({ ...row, status: 'inspection_pending' })) }, midnight)
      .list(admin, { serviceDate: '2026-09-22' })).toEqual([]);
  });

  it('shows a past assignment on the maid notified planning day, not prematurely on today', async () => {
    const subject = service({ cleaning_assignments: [{ ...oldRow, planning_date: '2026-09-22' }], cleaning_targets: currentTargets }, midnight, {}, undefined,
      args => ({ data: (args.p_assignment_ids as string[]).map(assignmentId => ({ assignmentId,
        scheduleSnapshot: null, currentDeparture: null, planningDate: '2026-09-22' })), error: null }));
    expect(await subject.list(maid, { serviceDate: '2026-09-21' })).toEqual([]);
    const tomorrow = await subject.list(maid, { serviceDate: '2026-09-22' });
    expect(tomorrow).toHaveLength(1);
    expect(tomorrow[0]).toMatchObject({ serviceDate: oldRow.service_date, planningDate: '2026-09-22' });
  });

  it.each([null, 1001, 2])('rejects unavailable, excessive or truncated counts (%s) without returning partial cards', async (count) => {
    await expect(service({ cleaning_assignments: [oldRow] }, midnight, { cleaning_assignments: count })
      .list(admin, { serviceDate: '2026-09-20' })).rejects.toMatchObject({ code: 'ASSIGNMENT_QUERY_FAILED' });
  });

  it.each(['approved', 'cancelled', 'inspection_pending', 'upload_pending', 'rejected'])('excludes past %s from admin tomorrow planning', async (status) => {
    expect(await service({ cleaning_assignments: [oldRow], cleaning_targets: currentTargets.map(row => ({ ...row, status })) }, midnight)
      .list(admin, { serviceDate: '2026-09-22' })).toEqual([]);
  });

  it('rejects truncated related histories rather than projecting a wrong attempt or rollover', async () => {
    await expect(service({}, midnight, { cleaning_attempts: 1001 }).list(admin, { serviceDate: '2026-09-20' }))
      .rejects.toMatchObject({ code: 'ASSIGNMENT_QUERY_FAILED' });
  });

  it('accepts exactly 1000 complete cards with bounded 100-ID hydration batches', async () => {
    const rows = Array.from({ length: 1000 }, (_, index) => ({ ...oldRow, id: `assignment-${index}`, cleaning_target_id: `target-${index}` }));
    const targetRows = rows.map((row) => ({ ...targets[0], id: row.cleaning_target_id, status: 'submitted' }));
    const batches: number[] = [];
    const result = await service({ cleaning_assignments: rows, cleaning_targets: targetRows, cleaning_attempts: [], cleaning_target_schedule_revisions: [] }, midnight, {}, (ids) => batches.push(ids.length))
      .list(admin, { serviceDate: '2026-09-21' });
    expect(result).toHaveLength(1000);
    expect(Math.max(...batches)).toBe(100);
    expect(batches.filter((size) => size === 100)).toHaveLength(10);
  });

  it('rejects a combined currentday and past board above 1000 even when each DB read is complete', async () => {
    const rows = Array.from({ length: 1001 }, (_, index) => ({ ...oldRow, id: `assignment-${index}`, cleaning_target_id: `target-${index}`, service_date: index < 500 ? '2026-09-21' : '2026-09-20' }));
    const targetRows = rows.map((row) => ({ ...targets[0], id: row.cleaning_target_id, status: 'submitted' }));
    const hydration = vi.fn();
    await expect(service({ cleaning_assignments: rows, cleaning_targets: targetRows }, midnight, {}, hydration).list(admin, { serviceDate: '2026-09-21' }))
      .rejects.toMatchObject({ code: 'ASSIGNMENT_QUERY_FAILED' });
    expect(hydration).not.toHaveBeenCalled();
  });
});

describe('assignment card projection', () => {
  it('adds immutable provenance and preserves historical effective dates instead of future target dates', async () => {
    const current = await service().list(admin, { serviceDate: '2026-09-20' });
    expect(current[1]).toMatchObject({ sourceKind: 'stayover_request', canCancel: true, cancelReasonCode: null,
      roomTypeSnapshot: { code: 'TYPE-2', name: '객실 유형 2', elevatorZone: null }, effectiveServiceDate: '2026-09-20' });
    const past = await service().history(admin, targetIds[3] as string);
    expect(past[0]).toMatchObject({ sourceKind: 'inspection_reclean', effectiveServiceDate: '2026-09-21',
      rolloverCount: 1, canCancel: false, cancelReasonCode: 'ASSIGNMENT_NOT_CURRENT' });
    const maidRows = await service().list(maid, { serviceDate: '2026-09-20' });
    expect(maidRows.every((row) => (row as Row).canCancel === false && (row as Row).cancelReasonCode === 'ADMIN_REQUIRED')).toBe(true);
  });

  it('allows stale current drafts and scheduled attempts without PIN or due-date conditions', async () => {
    const row = { ...assignments[2], revision: 1, service_date: '2026-09-20' } as Row;
    const target = { ...targets[2], status: 'draft_assigned', assignment_version: 9,
      effective_service_date: '2026-09-23', fee_snapshot: 0, room_type_snapshot: {} } as Row;
    const result = await service({ cleaning_assignments: [row], cleaning_targets: [target],
      cleaning_attempts: [{ id: 'scheduled', assignment_id: row.id, attempt_number: 3, status: 'scheduled', started_at: null },
        { id: 'old', assignment_id: row.id, attempt_number: 1, status: 'superseded', started_at: '2026-09-19T01:00:00Z' }] }).history(admin, targetIds[2] as string);
    expect(result[0]).toMatchObject({ canCancel: true, cancelReasonCode: null, targetAssignmentVersion: 9,
      effectiveServiceDate: '2026-09-20', feeSnapshot: 0, roomTypeSnapshot: { code: null, name: null, elevatorZone: null } });
  });

  it.each([
    ['scheduled', '2026-09-20T02:00:00Z', 'CLEANING_REQUEST_CANCEL_CONFLICT'],
    ['in_progress', null, 'CLEANING_REQUEST_CANCEL_CONFLICT'],
    ['field_completed', null, 'CLEANING_REQUEST_CANCEL_CONFLICT'],
    ['scheduled', undefined, 'CAPABILITY_UNAVAILABLE'],
  ])('uses all relevant attempts rather than the newest display row: %s/%s', async (status, startedAt, reason) => {
    const row = assignments[2] as Row;
    const result = await service({ cleaning_assignments: [row], cleaning_targets: [targets[2] as Row],
      cleaning_attempts: [{ id: 'latest', assignment_id: row.id, attempt_number: 3, status: 'scheduled', started_at: null },
        { id: 'earlier', assignment_id: row.id, attempt_number: 2, status, ...(startedAt === undefined ? {} : { started_at: startedAt }) }] }).history(admin, targetIds[2] as string);
    expect(result[0]).toMatchObject({ attemptStatus: 'scheduled', canCancel: false, cancelReasonCode: reason });
  });

  it.each(['approved', 'cancelled', 'submitted', 'in_progress'])('denies terminal or started target state %s', async (status) => {
    const result = await service({ cleaning_assignments: [assignments[2] as Row], cleaning_targets: [{ ...targets[2], status }] })
      .history(admin, targetIds[2] as string);
    expect(result[0]).toMatchObject({ canCancel: false, cancelReasonCode: 'CLEANING_REQUEST_CANCEL_CONFLICT' });
  });

  it('keeps missing legacy source unknown without inferring it from cleaning kind', async () => {
    const legacy = { ...targets[2] } as Row;
    delete legacy.source;
    const result = await service({ cleaning_assignments: [assignments[2] as Row], cleaning_targets: [legacy] })
      .history(admin, targetIds[2] as string);
    expect(result[0]).toMatchObject({ sourceKind: null, canCancel: false, cancelReasonCode: 'CAPABILITY_UNAVAILABLE' });
  });

  it.each([
    {}, { code: '', name: '', elevatorZone: '' },
    { code: 1234, name: false, elevatorZone: ['A'] },
    { code: null, name: {}, elevatorZone: null }
  ])('normalizes raw stored snapshot optional attributes like the SQL projection: %j', async (roomType) => {
    // Stored historical optional values are normalized by SQL too. This does
    // not weaken the separate fresh canonical metadata corruption gate.
    const result = await service({ cleaning_targets: [{ ...targets[2], room_type_snapshot: roomType }] })
      .history(admin, targetIds[2] as string);
    expect(result[0]).toMatchObject({ roomTypeCode: null, roomTypeName: null, elevatorZone: null,
      roomTypeSnapshot: { code: null, name: null, elevatorZone: null }, feeSnapshot: 12000 });
  });

  it.each([101, 1001])('preserves a historical snapshot name of %i characters without inventing a display limit', async (length) => {
    // Baseline card text and the stored TEXT/OpenAPI contract have no length
    // cap. Keep fresh canonical corruption checks separate from valid length.
    const name = 'n'.repeat(length);
    const result = await service({ cleaning_targets: [{ ...targets[2], room_type_snapshot: { code: 'a'.repeat(101), name, elevatorZone: 'A' } }] })
      .history(admin, targetIds[2] as string);
    expect(result[0]).toMatchObject({ roomTypeCode: 'a'.repeat(101), roomTypeName: name,
      roomTypeSnapshot: { code: 'a'.repeat(101), name, elevatorZone: 'A' } });
  });

  it('projects every cleaning kind and immutable card snapshots for admin', async () => {
    const result = await service().list(admin, {
      serviceDate: '2026-09-20',
      includeHistory: true
    });

    expect(result).toHaveLength(3);
    expect(result.map((row) => (row as Row).cleaningKind)).toEqual([
      'checkout',
      'stayover',
      'additional'
    ]);
    expect(result[0]).toMatchObject({
      roomNumber: '현재-1',
      roomTypeCode: 'TYPE-1',
      roomTypeName: '객실 유형 1',
      elevatorZone: 'A',
      feeSnapshot: 10000,
      durationMinutes: null,
      originalServiceDate: '2026-09-20',
      rolloverCount: 0,
      rolloverReason: null,
      targetStatus: 'unassigned',
      attemptStatus: 'in_progress',
      submissionStatus: 'submitted'
    });
    expect(result[1]).toMatchObject({ durationMinutes: 31, attemptStatus: null, submissionStatus: null });
  });

  it('keeps per-target rollover facts separate in a multi-card read', async () => {
    const result = await service({
      cleaning_targets: targets.map(target => ({ ...target, carryover_count: 5 })),
      cleaning_target_schedule_revisions: [
        { cleaning_target_id: targetIds[0], revision: 1, effective_service_date: '2026-09-20', reason_code: 'ROLLED_OVER_NOT_STARTED' },
        { cleaning_target_id: targetIds[1], revision: 1, effective_service_date: '2026-09-20', reason_code: 'ROLLED_OVER_UNASSIGNED' },
        { cleaning_target_id: targetIds[0], revision: 2, effective_service_date: '2026-09-21', reason_code: 'ROLLED_OVER_UNASSIGNED' },
        { cleaning_target_id: targetIds[2], revision: 1, effective_service_date: '2026-09-20', reason_code: 'RESERVATION_CHANGED' }
      ]
    }).list(admin, { serviceDate: '2026-09-20', includeHistory: true });
    expect(result.map(value => {
      const card = value as Row;
      return [card.rolloverCount, card.rolloverReason];
    })).toEqual([[1, 'ROLLED_OVER_NOT_STARTED'], [1, 'ROLLED_OVER_UNASSIGNED'], [0, null]]);
  });

  it('keeps a historical maid card on its notified room and assignment revision', async () => {
    const result = await service().history(maid, '20000000-0000-4000-8000-000000000004');

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      cleaningKind: 'reclean',
      roomId: '60000000-0000-4000-8000-000000000004',
      roomNumber: '통보-4',
      targetAssignmentVersion: 2,
      originalServiceDate: '2026-09-20',
      rolloverCount: 1,
      rolloverReason: 'ROLLED_OVER_NOT_STARTED',
      targetStatus: null
    });
    expect(result[0]).not.toMatchObject({ roomNumber: '현재-4', targetAssignmentVersion: 3 });
  });

  it('does not infer rollover from reservation schedule dates moving backward or forward', async () => {
    for (const serviceDate of ['2026-09-19', '2026-09-22']) {
      const row = {
        ...(assignments[0] ?? {}),
        service_date: serviceDate,
        revision: 4
      } as Row;
      const target = {
        ...(targets[0] ?? {}),
        effective_service_date: serviceDate,
        carryover_count: 2,
        assignment_version: 6
      } as Row;
      const result = await service({
        cleaning_assignments: [row],
        cleaning_targets: [target],
        cleaning_target_schedule_revisions: [{
          cleaning_target_id: targetIds[0],
          revision: 4,
          effective_service_date: serviceDate,
          reason_code: 'RESERVATION_CHANGED'
        }, {
          cleaning_target_id: targetIds[0],
          revision: 5,
          effective_service_date: '2026-09-23',
          reason_code: 'ROLLED_OVER_NOT_STARTED'
        }, {
          cleaning_target_id: targetIds[0],
          revision: 6,
          effective_service_date: '2026-09-24',
          reason_code: 'ROLLED_OVER_UNASSIGNED'
        }]
      }).history(admin, '20000000-0000-4000-8000-000000000001');

      expect(result[0]).toMatchObject({
        serviceDate,
        originalServiceDate: '2026-09-20',
        rolloverCount: 0,
        rolloverReason: null
      });
    }
  });

  it('keeps developer and cross-maid reads denied', async () => {
    await expect(service().list({ ...admin, role: 'developer' }, { serviceDate: '2026-09-20' }))
      .rejects.toMatchObject({ statusCode: 403, code: 'ASSIGNMENT_ACCESS_REQUIRED' });
    await expect(service().list(maid, { serviceDate: '2026-09-20', maidProfileId: otherMaidId }))
      .rejects.toMatchObject({ statusCode: 403, code: 'ASSIGNMENT_ACCESS_REQUIRED' });
  });
});

describe('assignment schedule reads', () => {
  it.each([admin, maid])('moves the same notified planning day from tomorrow to today at KST midnight ($role)', async (actor) => {
    let instant = '2026-09-20T14:59:59.999Z';
    const row = { ...assignments[0], service_date: '2026-09-20', planning_date: '2026-09-21' } as Row;
    const subject = service({ cleaning_assignments: [row] }, () => new Date(instant), {}, undefined,
      args => ({ data: (args.p_assignment_ids as string[]).map(assignmentId => ({ assignmentId,
        scheduleSnapshot: null, currentDeparture: null, planningDate: '2026-09-21' })), error: null }));
    expect(await subject.list(actor, { serviceDate: '2026-09-20' })).toEqual([]);
    const before = await subject.list(actor, { serviceDate: '2026-09-21' });
    expect(before).toHaveLength(1);
    instant = '2026-09-20T15:00:00.000Z';
    const after = await subject.list(actor, { serviceDate: '2026-09-21' });
    expect(after).toEqual(before);
    expect(after[0]).toMatchObject({ assignmentId: assignmentIds[0], serviceDate: '2026-09-20', planningDate: '2026-09-21' });
  });

  it('requests current actual facts only for current list, never target history or includeHistory', async () => {
    const modes: unknown[] = [];
    const currentDeparture = { evaluatedAt: '2026-10-02T03:00:00Z', actualCheckoutAt: '2026-10-02T02:00:00Z', actualRoomDepartureAt: null };
    const read = (args: Record<string, unknown>) => {
      expect(args.p_actor_profile_id).toBe(maid.profileId);
      expect(args.p_expected_actor_role).toBe('maid');
      expect(args.p_assignment_ids).toEqual([assignmentIds[0]]);
      modes.push(args.p_include_current);
      return { data: [{ assignmentId: assignmentIds[0], scheduleSnapshot: frozenSchedule,
        currentDeparture: args.p_include_current ? currentDeparture : null }], error: null };
    };
    const subject = service({ cleaning_assignments: [assignments[0] as Row] }, undefined, {}, undefined, read);
    const current = await subject.list(maid, { serviceDate: '2026-09-20' });
    expect(current[0]).toMatchObject({ scheduleSnapshot: frozenSchedule, currentDeparture });
    for (const result of [await subject.history(maid, targetIds[0] as string),
      await subject.list(maid, { serviceDate: '2026-09-20', includeHistory: true })]) {
      expect(result[0]).toMatchObject({ scheduleSnapshot: frozenSchedule, currentDeparture: null });
    }
    expect(modes).toEqual([true, false, false]);
  });
  it.each(['ASSIGNMENT_ACCESS_REQUIRED', 'SESSION_REVOKED', 'PASSWORD_CHANGE_REQUIRED', 'unsafe SQL secret'])
  ('does not publish partial cards after latest DB authorization failure: %s', async (message) => {
    await expect(service({}, undefined, {}, undefined, () => ({ data: null, error: { message } }))
      .history(maid, targetIds[0] as string)).rejects.toMatchObject({
        code: message === 'unsafe SQL secret' ? 'ASSIGNMENT_QUERY_FAILED' : message
      });
  });
  it.each([[], [{ assignmentId: assignmentIds[1], scheduleSnapshot: null, currentDeparture: null }],
    [{ assignmentId: assignmentIds[0], scheduleSnapshot: { ...frozenSchedule, guestName: 'private' }, currentDeparture: null }]].map((data) => [data]))
  ('fails safely on truncated/cross-ID/private metadata RPC: %j', async (data) => {
    await expect(service({}, undefined, {}, undefined, () => ({ data, error: null }))
      .history(maid, targetIds[0] as string)).rejects.toMatchObject({ code: 'ASSIGNMENT_QUERY_FAILED' });
  });
  it('denies invalid bearer session claims and password-incomplete actor', async () => {
    await expect(service().history({ ...maid, accessToken: 'bad-token' }, targetIds[0] as string))
      .rejects.toMatchObject({ code: 'INVALID_ACCESS_TOKEN' });
    await expect(service().history({ ...maid, mustChangePassword: true }, targetIds[0] as string))
      .rejects.toMatchObject({ code: 'PASSWORD_CHANGE_REQUIRED' });
  });
  it.each([['admin', 'maid'], ['maid', 'admin']] as const)
  ('rejects the entire history when role changes from %s to %s during hydration', async (initialRole, latestRole) => {
    const original = { ...maid, role: initialRole };
    await expect(service({}, undefined, {}, undefined, (args) => {
      expect(args.p_expected_actor_role).toBe(initialRole);
      expect(args.p_expected_actor_role).not.toBe(latestRole);
      return { data: null, error: { message: 'ASSIGNMENT_ACCESS_REQUIRED' } };
    }).history(original, targetIds[0] as string)).rejects.toMatchObject({
      statusCode: 403, code: 'ASSIGNMENT_ACCESS_REQUIRED'
    });
  });
});

describe('#534 assignment instruction read snapshots', () => {
  it('returns the exact per-assignment memo to each administrator and its notified maid', async () => {
    const rows = assignments.map((row, index) => ({ ...row,
      instruction_memo: index === 0 ? '수건 5. 물 캡슐 2.\n쓰레기만 치워주세요' : null }));
    for (const actor of [admin, { ...admin, profileId: otherMaidId }, maid]) {
      const result = await service({ cleaning_assignments: rows }).list(actor, {
        serviceDate: '2026-09-20', includeHistory: true
      });
      expect(result[0]).toMatchObject({ assignmentId: assignmentIds[0], instructionMemo: rows[0]?.instruction_memo });
      expect(result[1]).toMatchObject({ assignmentId: assignmentIds[1], instructionMemo: null });
    }
  });

  it('preserves a past memo without hydrating a new assignee or draft memo into its history', async () => {
    const old = { ...assignments[0], revision: 1, is_current: false, instruction_memo: '쓰레기만 치워주세요' };
    const newer = { ...old, id: assignmentIds[1], maid_profile_id: otherMaidId, revision: 2,
      is_current: true, notified_at: null, instruction_memo: '수건 5. 물 캡슐 2.' };
    const result = await service({ cleaning_assignments: [old, newer] }).history(maid, targetIds[0] as string);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ instructionMemo: old.instruction_memo, revision: 1 });
    expect(JSON.stringify(result)).not.toContain(newer.instruction_memo);
  });

  it('keeps a cleared memo null even when a previous revision contains text', async () => {
    const old = { ...assignments[0], is_current: false, instruction_memo: '쓰레기만 치워주세요' };
    const cleared = { ...old, id: assignmentIds[1], revision: 2, is_current: true, instruction_memo: null };
    const result = await service({ cleaning_assignments: [old, cleared] }).history(admin, targetIds[0] as string);
    expect(result.map(row => (row as Row).instructionMemo)).toEqual([old.instruction_memo, null]);
  });

  it.each([false, 5, {}, ' ', ' x ', 'x'.repeat(501), '🚿'.repeat(251), 'a\u0000b'])('fails closed on malformed stored memo %#', async (instruction_memo) => {
    await expect(service({ cleaning_assignments: [{ ...assignments[0], instruction_memo }] })
      .history(admin, targetIds[0] as string)).rejects.toMatchObject({ code: 'ASSIGNMENT_QUERY_FAILED' });
  });

  it('returns legacy missing fields as null without looking up current note text', async () => {
    const result = await service().history(maid, targetIds[0] as string);
    expect(result[0]).toMatchObject({ instructionMemo: null });
  });
});

describe('assignment card Fastify routes', () => {
  it('keeps caller-provided request IDs and business IDs out of aggregate metrics', async () => {
    const lines: string[] = [];
    const app = Fastify({ requestIdHeader: 'x-request-id',
      logger: { level: 'info', stream: { write: (line: string) => { lines.push(line); } } } });
    app.decorateRequest('actor');
    app.decorate('authenticate', async request => { request.actor = maid; });
    app.decorate('requirePasswordChanged', async () => {});
    app.decorate('requireAdmin', async () => {});
    await app.register(createAssignmentRoutes(service({}, () => new Date('2026-09-22T00:00:00Z'))), { prefix: '/v1/assignments' });
    try {
      const callerId = 'synthetic-private-request-id';
      const url = '/v1/assignments?serviceDate=2026-09-20';
      const result = await app.inject({ method: 'GET', url, headers: { 'x-request-id': callerId } });
      expect(result.statusCode).toBe(200);
      expect(result.headers['server-timing']).toMatch(/assignment_planned;dur=\d+\.\d/);
      const records = lines.map(line => JSON.parse(line));
      expect(records.some(record => record.reqId === callerId)).toBe(true);
      const events = records.filter(record => record.event === 'assignment_list_timing');
      expect(events).toHaveLength(1);
      expect(events[0]).not.toHaveProperty('reqId');
      for (const identifier of [callerId, maid.profileId, targetIds[0], assignmentIds[0]]) {
        expect(JSON.stringify(events[0])).not.toContain(identifier);
      }
    } finally {
      await app.close();
    }
  });

  it('returns no-store list/history envelopes and rejects query aliases', async () => {
    const assignmentService: AssignmentService = {
      recallCandidate: vi.fn(), forceRecall: vi.fn(), recoverReclean: vi.fn(), cancelNoShow: vi.fn(),
      list: vi.fn(async () => [{ assignmentId: assignmentIds[0], cleaningKind: 'checkout' }]),
      history: vi.fn(async () => [{ assignmentId: assignmentIds[0], cleaningKind: 'checkout' }])
    };
    const app = Fastify();
    app.decorateRequest('actor');
    app.decorate('authenticate', async (request) => { request.actor = admin; });
    app.decorate('requirePasswordChanged', async () => {});
    app.decorate('requireAdmin', async () => { if (admin.role !== 'admin') throw new AppError(403,'ADMIN_REQUIRED','관리자만 허용됩니다.'); });
    app.setErrorHandler((error, _request, reply) => reply
      .code(error instanceof AppError ? error.statusCode : 400)
      .send({ error: { code: error instanceof AppError ? error.code : 'VALIDATION_ERROR' } }));
    await app.register(createAssignmentRoutes(assignmentService), { prefix: '/v1/assignments' });

    const recallPath = `/v1/assignments/${targetIds[0]}/force-recall`;
    const candidate = {expectedCurrentAssignmentId: assignmentIds[0], expectedAssignmentVersion: 2,
      expectedAttemptId: targetIds[0], expectedExecutionVersion: 3};
    vi.mocked(assignmentService.recallCandidate).mockResolvedValue({candidate});
    vi.mocked(assignmentService.forceRecall).mockResolvedValue({status:'unassigned'});
    const preview = await app.inject({method:'GET',url:recallPath});
    expect(preview.json()).toEqual({candidate});
    expect(preview.headers['cache-control']).toBe('no-store');
    const recall = await app.inject({method:'POST',url:recallPath,payload:candidate,headers:{'idempotency-key':'recall-http-142'}});
    expect(recall.statusCode).toBe(200);
    expect(assignmentService.forceRecall).toHaveBeenCalledWith(admin,targetIds[0],candidate,'recall-http-142');
    const recoveryPath = `/v1/assignments/${targetIds[0]}/reclean-recovery`;
    const recoveryInput = { action: 'resume_original', expectedAssignmentVersion: 2 };
    const recovery = { action: recoveryInput.action, cleaningTargetId: targetIds[0], replacementTargetId: null,
      targetAssignmentVersion: 3, availableFrom: '2026-09-20T00:00:00Z', dueAt: null };
    vi.mocked(assignmentService.recoverReclean).mockResolvedValue({ recovery });
    const resumed = await app.inject({method:'POST',url:recoveryPath,payload:recoveryInput,
      headers:{'idempotency-key':'recovery-http-142'}});
    expect(resumed.statusCode).toBe(200);
    expect(resumed.headers['cache-control']).toBe('no-store');
    expect(resumed.json()).toEqual({ recovery });
    expect(assignmentService.recoverReclean).toHaveBeenCalledWith(admin,targetIds[0],recoveryInput,'recovery-http-142');

    const listed = await app.inject({ method: 'GET', url: '/v1/assignments?serviceDate=2026-09-20' });
    const history = await app.inject({ method: 'GET', url: `/v1/assignments/${targetIds[0]}/history` });
    const alias = await app.inject({ method: 'GET', url: '/v1/assignments?service_date=2026-09-20' });

    expect(listed.statusCode).toBe(200);
    expect(listed.headers['cache-control']).toBe('no-store');
    expect(listed.json()).toEqual({ assignments: [{ assignmentId: assignmentIds[0], cleaningKind: 'checkout' }] });
    expect(history.statusCode).toBe(200);
    expect(history.headers['cache-control']).toBe('no-store');
    expect(alias.statusCode).toBe(400);
    expect(assignmentService.list).toHaveBeenCalledOnce();
    expect(assignmentService.history).toHaveBeenCalledOnce();
    await app.close();
  });
});


describe('#616 planned date history', () => {
  it('finds the notice by the date of that revision, never by its original checkout date', async () => {
    const past = {...assignments[0], revision:1, service_date:'2026-10-08', planning_date:'2026-11-07',
      is_current:false, notified_at:'2026-11-06T09:00:00Z', ended_at:'2026-11-06T10:00:00Z'};
    const current = {...past, id:assignmentIds[1], revision:past.revision+1, is_current:true,
      ended_at:null, planning_date:'2026-11-08'};
    const rows = [past,current];
    const subject=service({cleaning_assignments:rows},()=>new Date('2026-11-10T00:00:00Z'),{},undefined,args=>({
      data:(args.p_assignment_ids as string[]).map(id=>({assignmentId:id,scheduleSnapshot:null,currentDeparture:null,
        planningDate:rows.find(row=>row.id===id)?.planning_date})),error:null
    }));
    for(const actor of [admin,maid]) {
      expect(await subject.list(actor,{serviceDate:'2026-10-08',includeHistory:true})).toEqual([]);
      expect(await subject.list(actor,{serviceDate:'2026-11-07',includeHistory:true})).toMatchObject([
        {assignmentId:past.id,serviceDate:'2026-10-08',planningDate:'2026-11-07'}
      ]);
      expect(await subject.list(actor,{serviceDate:'2026-11-07'})).toEqual([]);
      expect(await subject.list(actor,{serviceDate:'2026-11-08'})).toMatchObject([{assignmentId:current.id}]);
    }
    expect(await subject.list({...maid,profileId:otherMaidId},{serviceDate:'2026-11-07',includeHistory:true})).toEqual([]);
  });
});

it('exposes frozen reclean instructions only on authorized reclean assignment cards', async () => {
  const subject = service({ cleaning_targets: targets.map(target => ({
    ...target, template_snapshot: { ...target.template_snapshot, recleanInstructions: '해당 부분을 다시 확인합니다.' }
  })) });
  for (const actor of [admin, maid]) {
    const reclean = await subject.history(actor, targetIds[3] as string);
    expect(reclean[0]).toHaveProperty('recleanInstructions', '해당 부분을 다시 확인합니다.');
    const ordinary = await subject.history(actor, targetIds[0] as string);
    expect(ordinary[0]).not.toHaveProperty('recleanInstructions');
  }
});

it('returns the frozen checkout directions for each authored role on the maid list and detail', async () => {
  const instructions = [
    { slotKey: 'cleaning-proof', description: '테라스 창틀 확인' },
    { slotKey: 'bomb-proof', description: '오염 부위를 촬영' },
    { slotKey: 'issue-proof', description: '파손 부분 기록' }
  ];
  const photoSlots = flatTemplateRequest.slots.map((slot, i) => ({ ...slot, ...instructions[i], internalId: 'fixture-only' }));
  const subject = service({ cleaning_targets: targets.map(target => ({ ...target,
    template_snapshot: { ...target.template_snapshot, version: 9, photoSlots }
  })) });
  const checkoutId = targetIds[0], recleanId = targetIds[3];
  if (!checkoutId || !recleanId) throw new Error('Missing checkout/reclean fixtures');
  for (const actor of [maid, admin]) {
    const cards = await subject.list(actor, { serviceDate: '2026-09-20' });
    expect(cards.find(card => (card as { cleaningTargetId: string }).cleaningTargetId === targetIds[0]))
      .toHaveProperty('checkoutInstructions', instructions);
    expect((await subject.history(actor, checkoutId))[0]).toHaveProperty('checkoutInstructions', instructions);
    expect((await subject.history(actor, recleanId))[0]).not.toHaveProperty('checkoutInstructions');
  }
  await expect(subject.history({ ...maid, profileId: otherMaidId }, checkoutId))
    .rejects.toMatchObject({ statusCode: 403 });
  const historical = await service().history(maid, checkoutId);
  expect(historical[0]).not.toHaveProperty('checkoutInstructions');
});

describe('#720 admin-only no-show capability', () => {
  const attemptId = '80000000-0000-4000-8000-000000000001';
  const input = { serviceDate: '2026-09-20' };
  const fixture = assignments[0];
  if (!fixture?.cleaning_target_id) throw new Error('Missing checkout fixture');
  const row = { ...fixture, revision: 8 };
  const checkoutTarget = fixture.cleaning_target_id;
  const base = { ...targets[0], status: 'in_progress', assignment_version: 8 };
  const noShowCancellation = { assignmentId: row.id, attemptId, executionVersion: 4 };
  function subject(capability: unknown) {
    return service({
      cleaning_assignments: [row], cleaning_submissions: [],
      cleaning_targets: [{ ...base, noShowCancellation: capability }]
    });
  }

  it('returns fresh target and execution versions only on current admin cards', async () => {
    const current = subject(noShowCancellation);
    const [card] = await current.list(admin, input);
    expect(card).toMatchObject({ targetAssignmentVersion: 8, canCancel: false, attemptStatus: 'in_progress' });
    expect(card).toHaveProperty('noShowCancellation', { attemptId, executionVersion: 4 });
    expect((await current.list(maid, input))[0]).not.toHaveProperty('noShowCancellation');
    expect((await current.list(admin, { ...input, includeHistory: true }))[0]).not.toHaveProperty('noShowCancellation');
    expect((await current.history(admin, checkoutTarget))[0]).not.toHaveProperty('noShowCancellation');
  });

  it.each([undefined, null, {}, { ...noShowCancellation, assignmentId: assignmentIds[1] },
    { ...noShowCancellation, attemptId: row.id }, { ...noShowCancellation, executionVersion: null },
    { ...noShowCancellation, attemptId: null, executionVersion: null }])('omits missing or mismatched evidence', async value => {
    expect((await subject(value).list(admin, input))[0]).not.toHaveProperty('noShowCancellation');
  });

  it('refuses stale permissions for a different revision, draft or already submitted work', async () => {
    for (const assignment of [row, { ...row, revision: 7 }, { ...row, notified_at: null }]) {
      const stale = service({
        cleaning_assignments: [assignment], cleaning_targets: [{ ...base, noShowCancellation }],
        ...(assignment === row ? {} : { cleaning_submissions: [] }),
      });
      expect((await stale.list(admin, input))[0]).not.toHaveProperty('noShowCancellation');
    }
  });

  it('allows explicit null/null only when no execution exists', async () => {
    const pair = { attemptId: null, executionVersion: null };
    const withoutAttempt = service({
      cleaning_assignments: [row], cleaning_submissions: [], cleaning_attempts: [],
      cleaning_targets: [{ ...base, status: 'notified', noShowCancellation: { assignmentId: row.id, ...pair } }],
    });
    expect((await withoutAttempt.list(admin, input))[0]).toHaveProperty('noShowCancellation', pair);
  });
});
