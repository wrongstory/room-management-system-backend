import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const read = (name) => readFileSync('supabase/' + name, 'utf8').replaceAll('\r\n', '\n');
const migration = (name) => read('migrations/' + name + '.sql');
const noShow = migration('20261229134140_admin_no_show_cancellation');
const request = migration('20261229134305_assignment_request_during_cleaning');
const acl = migration('20261229135100_restrict_maid_private_columns');
const extension = migration('20261229135726_preserve_unstarted_extension_assignment');
const feedback = migration('20261229135759_allow_zero_feedback');
const prior = migration('20260916210000_reservation_during_stay_room_move');
const once = (source, needle) => {
  expect(needle?.trim()).toBeTruthy();
  expect(source.split(needle)).toHaveLength(2);
};

describe('#720 #721 SQL source checks (no database execution)', () => {
  it.each([15, 17])('parses outer PostgreSQL %i statements, including rollback fixtures', async (version) => {
    const { parse } = createRequire(import.meta.url)('@pgsql/parser/v' + version);
    for (const script of [noShow, request, acl, extension, feedback,
      read('tests/admin_no_show_cancellation.sql'), read('tests/assignment_prestart_change.sql'),
      read('tests/complaint_lifecycle.sql'), read('tests/payroll_adjustments.sql')]) {
      // The parser does not run triggers, commands, privileges or PL/pgSQL.
      const sql = script.replace(/^\\ir .+$/gm, '');
      expect((await parse(sql)).stmts.length).toBeGreaterThan(0);
    }
  });

  it('locates the live prestart command and locks active attempts before the target and pending decision', () => {
    const base = prior.split('create or replace function private.assignment_prestart_command(')[1].split('end $$;')[0];
    const target = request.split('$target$')[1];
    const guard = request.split('$old$')[1];
    once(base, target);
    once(base, guard);
    const patched = base.replace(target, request.split('$attempt$')[1] + target)
      .replace(guard, request.split('$new$')[1]);
    expect(patched.indexOf('from public.cleaning_attempts x')).toBeLessThan(patched.indexOf(target));
    expect(patched.indexOf(target)).toBeLessThan(patched.indexOf('where id=p_request for update'));
    expect(patched).toContain("if p_action='request' and a.maid_profile_id<>p_actor");
    expect(patched).toContain('if t.assignment_version<>p_version or a.id<>p_assignment');
    expect(patched).toContain("p_action='decision' and p_decision='rejected'");
    expect(patched).toContain("x.status='in_progress' and x.started_at is not null");
    expect(patched).toContain('x.field_completed_at is not null');
    expect(request).toContain("old.status='pending' and new.status='superseded'");
    expect(request).toContain('q.cleaning_target_id=a.cleaning_target_id and q.maid_profile_id=a.maid_profile_id');
  });

  it('patches only verified card and readiness anchors and keeps cancellation independent of pay and reservations', () => {
    const card = migration('20261208002539_assignment_room_read_performance');
    const readiness = migration('20261220024515_room_board_projection_reuse');
    once(card, noShow.split('$old$')[1]);
    once(readiness, noShow.split('$old$')[3]);
    expect(noShow).toContain("actor.role='admin'");
    expect(noShow).toContain("o.status='materialized'");
    expect(noShow).toContain('o.current_cleaning_target_id=t.id');
    expect(noShow).toContain("e.event_type='assignment.no_show_cancelled'");
    expect(noShow).toContain('a.ended_at=e.effective_at');
    expect(noShow).not.toMatch(/(?:update|insert into|delete from) public\.(?:reservations|earnings|payroll_adjustments|cleaning_submissions)\b/i);
  });

  it('keeps prior feedback and grants intact except for score and manual reason visibility', () => {
    once(migration('20261206082653_manual_payroll_additions'), acl.split('$old$')[1]);
    expect(acl).toContain("case when v_actor.role='admin' then a.manual_reason else '급여 조정' end");
    const original = migration('20261207003649_manual_maid_penalties');
    once(original, 'p_penalty_score not between 1 and 10');
    once(original, feedback.split('$text$')[1]);
    expect(feedback).toContain('p_penalty_score not between 0 and 10');
    expect(acl).toContain("has_column_privilege('authenticated','public.payroll_adjustments','manual_reason','select')");
    expect(acl).toContain("has_column_privilege('authenticated','public.complaint_decisions','penalty_score','select')");
    expect(acl).not.toMatch(/disable row level security|grant select on/i);
  });
});
