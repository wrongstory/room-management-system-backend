import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { parseRoomArrival } from '../src/modules/rooms/room-arrival-contract.js';
import { schedulerTransitionCount } from '../supabase/functions/_shared/scheduler-transition-count.js';

const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const migration = read('supabase/migrations/20261210002147_reservation_arrival_evidence_guard.sql');
const checkoutReviewSql = migration.split('create function private.reservation_auto_checkout_review_required')[1]
  ?.split('as $$')[1]?.split('$$;')[0] ?? '';
const arrivalReviewFixture = read('supabase/tests/reservation_arrival_review.sql').replace(/^\s*\\[^\n]*$/gm, '');
const require = createRequire(import.meta.url);
const arrival = {
  status: 'CHECKED_IN', checkInReady: null, reasonCodes: null,
  actualCheckInAt: '2026-12-09T17:00:00+09:00', recordedAt: '2026-12-09T18:00:00+09:00'
};

describe('actual arrival evidence and operator correction boundaries', () => {
  it.each(['OPERATOR_CONFIRMED', 'SCHEDULER_PROCESSING_TIME'])('exposes %s without replacing the actual or scheduled facts', source => {
    const value = { ...arrival, actualCheckInSource: source, actualCheckInRecordedAt: '2026-12-10T09:00:00+09:00' };
    expect(parseRoomArrival(value)).toEqual(value);
    expect(parseRoomArrival(value)?.recordedAt).toBe('2026-12-09T18:00:00+09:00');
  });
  it('does not invent provenance for old receipts and marks unproved legacy records explicitly', () => {
    expect(parseRoomArrival(arrival)).toEqual(arrival);
    expect(parseRoomArrival({ ...arrival, actualCheckInSource: 'LEGACY_UNVERIFIED', actualCheckInRecordedAt: null })?.actualCheckInSource)
      .toBe('LEGACY_UNVERIFIED');
  });
  it.each(['OCCUPANCY_CORRECTION_REQUIRES_REVIEW', 'STAY_SEGMENT_REQUIRES_REVIEW'])('keeps %s blocked even when cleaning is ready', reason => {
    const value = { ...arrival, status: 'CHECKIN_PENDING', actualCheckInAt: null,
      checkInReady: false, reasonCodes: [reason], actualCheckInSource: null, actualCheckInRecordedAt: null };
    expect(parseRoomArrival(value)).toEqual(value);
    expect(() => parseRoomArrival({ ...value, checkInReady: true })).toThrow('ROOM_ARRIVAL_INVALID');
  });
  it.each([
    { actualCheckInSource: 'OPERATOR_CONFIRMED', actualCheckInRecordedAt: null },
    { actualCheckInSource: 'SCHEDULER_PROCESSING_TIME', actualCheckInRecordedAt: 'invalid' },
    { actualCheckInSource: null, actualCheckInRecordedAt: null },
    { actualCheckInSource: 'UNRESTRICTED_OVERRIDE', actualCheckInRecordedAt: null },
    { actualCheckInRecordedAt: '2026-12-10T09:00:00+09:00' },
    { actualCheckInSource: 'OPERATOR_CONFIRMED' },
  ])('rejects inconsistent provenance %j', patch => {
    expect(() => parseRoomArrival({ ...arrival, ...patch })).toThrow('ROOM_ARRIVAL_INVALID');
  });
  it('includes held checkouts in the scheduler heartbeat while accepting older receipts', () => {
    const reservation = { checked_in_count: 1, checked_out_count: 2, blocked_check_in_count: 3, purged_guest_name_count: 0 };
    const assignment = { activatedCount: 0, rolledOverCount: 0 };
    expect(schedulerTransitionCount(reservation, assignment)).toBe(6);
    expect(schedulerTransitionCount({ ...reservation, blocked_checkout_count: 2 }, assignment)).toBe(8);
    expect(schedulerTransitionCount({ ...reservation, blocked_checkout_count: -1 }, assignment)).toBeNull();
    expect(schedulerTransitionCount({ ...reservation, blocked_checkout_count: null }, assignment)).toBeNull();
  });
});

describe('arrival guard migration source review (Full DB NOT RUN)', () => {
  it.each([15, 17])('parses migration and guarded operational scripts with PostgreSQL %i grammar only', async version => {
    const parser = require(`@pgsql/parser/v${version}`) as { parse(value: string): Promise<{ stmts: unknown[] }> };
    expect((await parser.parse(migration)).stmts.length).toBeGreaterThan(8);
    expect((await parser.parse(checkoutReviewSql)).stmts).toHaveLength(1);
    expect((await parser.parse(arrivalReviewFixture)).stmts.length).toBeGreaterThan(80);
    for (const file of ['20261210_confirmed_long_stay_arrivals.sql', '20261210_confirmed_room637_stay.sql']) {
      expect((await parser.parse(read(`scripts/operations/${file}`))).stmts.length).toBe(7);
    }
    // Grammar parsing does not compile or execute PL/pgSQL bodies.
  });
  it('matches every scheduler and arrival projection patch boundary once', () => {
    const bounded = read('supabase/migrations/20260916210000_reservation_during_stay_room_move.sql')
      .split('create or replace function public.process_due_reservation_transitions(')[1]?.split('$$;')[0] ?? '';
    const open = read('supabase/migrations/20260919102042_long_stay_open_ended_reservations.sql')
      .split('create function public.process_due_reservation_transitions(')[1]?.split('$$;')[0] ?? '';
    const board = read('supabase/migrations/20261209082722_room_initial_readiness.sql')
      .split('create or replace function public.get_room_board_arrival_projection(')[1]?.split('$$;')[0] ?? '';
    for (const [body, needles] of [
      [bounded, ['    if cardinality(v_reason_codes) > 0 then', '  v_checked_out integer := 0;',
        "    if v_operational_room_id is null then\n      raise exception using errcode = '23514', message = 'STAY_SEGMENT_CONTRACT_MISMATCH';\n    end if;",
        "'blocked_check_in_count', v_blocked,"]],
      [open, ['    reason_codes:=private.room_block_reason_codes(\n      reservation.room_id,p_as_of,true,true,reservation.id);',
        "'blocked_check_in_count',coalesce((bounded->>'blocked_check_in_count')::integer,0)+open_blocked,"]],
      [board, ['        checkin_ready := cardinality(checkin_reasons) = 0;',
        "      needs_cleanliness := 'CLEANING_REQUIRED' = any(checkin_reasons);", "      'recordedAt', board.created_at\n    ));"]],
    ] as [string, string[]][]) {
      expect(body.length).toBeGreaterThan(500);
      for (const needle of needles) expect(body.split(needle), needle).toHaveLength(2);
    }
  });
  it('requires live segments and review after occupancy corrections for both arrival and checkout', () => {
    const checkOut = migration.split('create function private.reservation_auto_checkout_review_required')[1]?.split('$$;')[0] ?? '';
    expect(checkOut).toContain('private.room_occupancy_corrections');
    expect(checkOut).toContain('s.retired_at is null');
    expect(checkOut).toContain("s.ends_at>r.check_out_at-interval '1 microsecond'");
    expect(checkOut).not.toContain('actual_check_in_at is not null');
    expect(migration).toContain('private.reservation_auto_checkout_review_required(v_reservation.id,p_as_of)');
    expect(migration).toContain('private.reservation_auto_arrival_review_reasons(reservation.id,p_as_of)');
    expect(migration).toContain('private.reservation_auto_arrival_review_reasons(v_reservation.id,p_as_of)');
    expect(migration).not.toMatch(/^\s*(update|delete from|insert into)\s+(public|private)\./im);
  });
  it('groups missing actual arrival with day_use only, while keeping independent correction and segment holds', async () => {
    const parser = require('@pgsql/parser/v17') as { parse(value: string): Promise<{ stmts: unknown[] }> };
    const column = (name: string) => ({ ColumnRef: { fields: name.split('.').map(sval => ({ String: { sval } })) } });
    const equals = (name: string, value: string) => ({ A_Expr: {
      kind: 'AEXPR_OP', name: [{ String: { sval: '=' } }], lexpr: column(name),
      rexpr: { A_Const: { sval: { sval: value } } }
    } });
    // Check the parsed boolean grouping: an unqualified IS NULL would change
    // the established overnight/long-stay no-show behavior. No SQL is executed.
    expect((await parser.parse(checkoutReviewSql)).stmts).toMatchObject([{
      stmt: { SelectStmt: { targetList: [{ ResTarget: { val: { SubLink: {
        subLinkType: 'EXISTS_SUBLINK', subselect: { SelectStmt: { whereClause: { BoolExpr: {
          boolop: 'AND_EXPR', args: [
            { A_Expr: { lexpr: column('r.id'), rexpr: column('p_reservation_id') } },
            equals('r.status', 'active'),
            { BoolExpr: { boolop: 'OR_EXPR', args: [
              { BoolExpr: { boolop: 'AND_EXPR', args: [
                equals('r.reservation_type', 'day_use'),
                { NullTest: { arg: column('r.actual_check_in_at'), nulltesttype: 'IS_NULL' } }
              ] } },
              { SubLink: { subLinkType: 'EXISTS_SUBLINK' } },
              { BoolExpr: { boolop: 'NOT_EXPR', args: [{ SubLink: { subLinkType: 'EXISTS_SUBLINK' } }] } }
            ] } }
          ]
        } } } }
      } } } }] } }
    }]);
  });
  it('preserves the legacy no-show checkout candidate policy and late-unentered cancellation command', () => {
    const bounded = read('supabase/migrations/20260916210000_reservation_during_stay_room_move.sql')
      .split('create or replace function public.process_due_reservation_transitions(')[1] ?? '';
    const checkoutLoop = bounded.split('for v_reservation in')[1]?.split('end loop;')[0] ?? '';
    expect(checkoutLoop).toContain("where r.status = 'active'\n      and r.actual_checkout_at is null\n      and r.check_out_at <= p_as_of");
    expect(checkoutLoop).toContain('actual_checkout_at = v_reservation.check_out_at');
    expect(checkoutLoop).not.toContain('and r.actual_check_in_at');
    const cancellation = read('supabase/migrations/20261209114930_cancel_unentered_reservation_after_schedule.sql');
    expect(cancellation).toContain("execute replace(definition, scheduled_check, 'or v_reservation.actual_checkout_at is not null then')");
    expect(migration).not.toContain('public.cancel_reservation');
    expect(arrivalReviewFixture).toContain('public.cancel_reservation(');
    expect(arrivalReviewFixture).not.toMatch(/^\s*(update|delete from)\s+(public|private)\./im);
    expect(arrivalReviewFixture.trimEnd()).toMatch(/rollback;$/);
  });
  it('uses exact user-confirmed times, CAS and append-only audit without bypassing triggers or schedules', () => {
    const long = read('scripts/operations/20261210_confirmed_long_stay_arrivals.sql');
    const single = read('scripts/operations/20261210_confirmed_room637_stay.sql');
    for (const source of [long, single]) {
      expect(source).toContain('set constraints all immediate;');
      expect(source).toContain('pg_advisory_xact_lock');
      expect(source).toContain('reservation.actual_times_corrected');
      expect(source).toContain('operator_statement_in_support_task');
      expect(source).not.toMatch(/disable\s+trigger|delete\s+from|truncate\s|session_replication_role/i);
      expect(source).not.toMatch(/set\s+check_in_at\s*=|set\s+check_out_at\s*=/i);
    }
    expect(long).toContain("'2026-12-09T17:00:00+09:00'");
    expect(single).toContain("'2026-12-09T19:00:00+09:00'");
    expect(single).toContain("'2026-12-10T09:30:00+09:00'");
    expect(single).toContain('ACTUAL_CHECKOUT_NOT_YET_OCCURRED');
    expect(single).toContain('REPAIR_SNAPSHOT_STALE_OR_WORKFLOW_PROGRESS');
  });
});
