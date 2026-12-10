import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const migration = read('supabase/migrations/20261210003100_operator_confirmed_assignment_schedule_evidence.sql');
const fixture = read('supabase/tests/operator_confirmed_assignment_schedule_evidence.sql');
const original = read('supabase/migrations/20261002101126_assignment_reservation_schedule_snapshot.sql');
const require = createRequire(import.meta.url);

describe('operator-confirmed checkout schedule source checks (DB NOT RUN)', () => {
  it.each([15, 17])('parses statements for PG%i without connecting to PostgreSQL', async version => {
    const parser = require(`@pgsql/parser/v${version}`) as { parse(text: string): Promise<{ stmts: unknown[] }> };
    expect((await parser.parse(migration)).stmts.length).toBeGreaterThan(4);
    expect((await parser.parse(fixture.replace(/^\s*\\[^\n]*$/gm, ''))).stmts.length).toBeGreaterThan(35);
  });

  it('requires the exact reservation/target audit pair and unchanged original plan identity', () => {
    for (const needle of ["e.event_type='cleaning_target.actual_checkout_corrected'", "e.event_type='reservation.actual_times_corrected'",
      "e.reason_code='OPERATOR_CONFIRMED_ACTUAL_TIMES'", "e.idempotency_key=target_audit.after_state->>'confirmationAuditKey'",
      "target_audit.before_state->'target' is distinct from reservation_audit.before_state->'cleaningTarget'",
      'obligation.planned_cleaning_target_id is distinct from p_target.id',
      'obligation.current_cleaning_target_id is distinct from p_target.id',
      's.starts_at=reservation.actual_check_in_at and s.ends_at=reservation.actual_checkout_at',
      'p_target.assignment_version<after_target.assignment_version',
      'p_target.fee_snapshot is distinct from after_target.fee_snapshot']) expect(migration).toContain(needle);
    expect(migration).not.toMatch(/p_target\.assignment_version\s*<>\s*after_target\.assignment_version/);
    expect(migration).not.toContain('exception when others');
  });

  it('adds alternatives to the three existing paths without editing operational or historical rows', () => {
    expect(migration).not.toMatch(/^\s*(?:update|insert into|delete from|truncate)\s+(?:public|private)\./im);
    for (const needle of [
      'and (not p_require_event or exists(select 1 from public.room_occupancy_events event',
      '  if snapshot is not null then',
      '      order by schedule.revision desc limit 1;\n    end if;',
    ]) expect(original.split(needle).length - 1).toBe(1);
    expect(migration).toContain('public.get_assignment_schedule_read_for_plan(uuid,uuid,uuid[],boolean,text)');
    expect(migration).toContain("snapshot is null and (tg_op='INSERT'");
    expect(migration).toContain('p_revision<corrected_version');
    expect(migration).toContain('p_available_from is distinct from');
    expect(migration).toContain('s.revision>corrected_version and s.revision<=p_revision');
    expect(migration).toContain('from public,anon,authenticated,service_role');
  });

  it('prepares synthetic regression for corrected facts, new notices, drafts, identity and history preservation', () => {
    for (const marker of ['corrected actual time without an event or exact audit pair remains unknown',
      'exact audit pair supplies corrected departure', 'wrong room cannot reuse', 'another cleaning target cannot reuse',
      'new admin draft receives the corrected schedule', 'planning and ordinary schedule projections agree',
      'first notification captures the exact corrected snapshot', 'maid current departure uses the corrected fact',
      'all original schedule revisions are unchanged', 'all original occupancy events are unchanged',
      'later assignment revision retains the same audited plan basis', 'previous notified snapshot remains immutable',
      'unpaired latest audit is not a valid correction proof']) expect(fixture).toContain(marker);
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
  });
});
