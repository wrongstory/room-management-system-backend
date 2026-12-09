import { createLegacyUpgradeHistory } from './lib/legacy-upgrade-history.mjs';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { shouldRestoreLocalUpgrade } from './run-db-upgrade-suite.mjs';

// Only the fresh synthetic local Supabase database; never a linked remote.
const cli = 'node_modules/supabase/dist/supabase.js';
const run = (command, args, input) => execFileSync(command, args, {
  encoding: 'utf8', input, stdio: input ? ['pipe', 'pipe', 'pipe'] : 'inherit'
});
const sql = (input) => run('docker', ['exec', '-i', 'supabase_db_room-management-system-backend',
  'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres'], input).trim();
const history = createLegacyUpgradeHistory(sql, ['public.cleaning_targets', 'public.cleaning_assignments',
  'public.cleaning_attempts', 'public.cleaning_target_schedule_revisions', 'public.notifications',
  'public.audit_events', 'private.command_executions']);
const snapshot = () => history.snapshot();
const id = n => '28000000-0000-4000-8000-' + String(n).padStart(12, '0');
const firstRun = `select public.process_due_assignment_lifecycle(
  '${id(1)}','2037-10-01 11:00+09','overdue-upgrade-preserve',repeat('f',64));`;
const nextRun = `select public.process_due_assignment_lifecycle(
  '${id(1)}','2037-10-02 11:00+09','overdue-upgrade-later',repeat('e',64));`;

try {
  run(process.execPath, [cli, 'db', 'reset', '--local', '--no-seed', '--version', '20260928095656']);
  const fixture = readFileSync('supabase/tests/assignment_attempt_activation.sql', 'utf8')
    .split('-- Today, tomorrow, inactive maid, past unassigned and past notified fixtures.')[0]
    .replace('select no_plan();', '')
    .replace('\\ir room_pin_fixture.psql', () => readFileSync('supabase/tests/room_pin_fixture.psql', 'utf8'));
  assert(fixture.includes('create function pg_temp.add_target('), 'Source-controlled legacy fixture boundary must exist');
  sql(`create extension if not exists pgtap with schema extensions; set search_path=public,extensions;
    ${fixture}
    select pg_temp.add_target(4,'unassigned','2037-09-30','2037-09-30 09:00+09','2037-09-30 15:00+09');
    select pg_temp.add_target(5,'notified','2037-09-30','2037-09-30 09:00+09','2037-09-30 15:00+09');
    select pg_temp.add_target(6,'notified','2037-09-30','2037-09-30 08:00+09','2037-09-30 14:00+09');
    insert into public.cleaning_attempts(id,cleaning_target_id,assignment_id,maid_profile_id,
      attempt_number,status,assignment_revision,template_snapshot,room_snapshot,started_at)
    select pg_temp.pid(506),t.id,pg_temp.pid(406),pg_temp.pid(2),1,'in_progress',2,t.template_snapshot,
      jsonb_build_object('roomId',t.room_id),'2037-09-30 09:00+09'::timestamptz
      from public.cleaning_targets t where t.id=pg_temp.pid(306);
    commit;`);
  const before = snapshot();
  run(process.execPath, [cli, 'migration', 'up', '--local']);
  history.requireMemoColumn();
  history.assertUnchanged(before, 'Upgrade must not rewrite historical or overdue business rows');
  // Only 304 is unpublished. 305 keeps its overdue notification and can activate
  // against assignment 405. 306 already has an in-progress attempt on 406.
  const response = JSON.parse(sql(firstRun));
  assert.equal(response.rolledOverCount, 1);
  assert.deepEqual(response.rolloverResults.map(r => [r.cleaningTargetId, r.reasonCode, r.targetAssignmentVersion,
    r.carryoverCount, r.rolloverFromDate, r.rolloverToDate]), [[id(304), 'ROLLED_OVER_UNASSIGNED', 3, 1, '2037-09-30', '2037-10-01']]);
  assert.equal(response.activatedCount, 1);
  assert.equal(response.alreadyActiveCount, 1);
  assert.equal(response.blockedCount, 0);
  assert.equal(response.notReadyCount, 0);
  assert.deepEqual(response.activationResults.map(r => [r.cleaningTargetId, r.assignmentId, r.maidProfileId,
    r.status, r.assignmentRevision, r.serviceDate]).sort(), [
    [id(305), id(405), id(2), 'activated', 2, '2037-09-30'],
    [id(306), id(406), id(2), 'alreadyActive', 2, '2037-09-30'],
  ]);
  assert.equal(response.overdueCount, 3);
  assert.equal(sql('select count(*) from private.cleaning_overdue_events;'), '3');
  assert.equal(sql("select count(*) from public.notifications where event_family='cleaning.overdue_admin';"), '3');
  assert.equal(sql("select count(*) from private.notification_delivery_outbox where event_family='cleaning.overdue_admin';"), '0');
  const overdueHistory = sql(`select md5(string_agg(row_to_json(e)::text,'|' order by e.id))
    from private.cleaning_overdue_events e;`);
  const afterFirst = snapshot();
  assert.deepEqual(JSON.parse(sql(firstRun)), response, 'replay returns the stored first-day response');
  history.assertUnchanged(afterFirst, 'replay must not add a schedule revision, assignment, attempt, receipt, notice or audit');
  const later = JSON.parse(sql(nextRun));
  assert.equal(later.rolledOverCount, 1);
  assert.deepEqual(later.rolloverResults.map(r => [r.cleaningTargetId, r.reasonCode, r.targetAssignmentVersion,
    r.carryoverCount, r.rolloverFromDate, r.rolloverToDate]), [[id(304), 'ROLLED_OVER_UNASSIGNED', 4, 2, '2037-10-01', '2037-10-02']]);
  assert.equal(later.activatedCount, 0);
  assert.equal(later.alreadyActiveCount, 2);
  assert.equal(later.blockedCount, 0);
  assert.equal(later.notReadyCount, 0);
  assert.deepEqual(later.activationResults.map(r => [r.cleaningTargetId, r.attemptId, r.status]).sort(),
    response.activationResults.map(r => [r.cleaningTargetId, r.attemptId, 'alreadyActive']).sort());
  assert.equal(later.overdueCount, 0);
  assert.equal(sql(`select md5(string_agg(row_to_json(e)::text,'|' order by e.id))
    from private.cleaning_overdue_events e;`), overdueHistory, 'A later day must reuse original overdue evidence');
  assert.equal(sql("select count(*) from public.notifications where event_family='cleaning.overdue_admin';"), '3');
  assert.equal(sql(`select effective_service_date='2037-09-30' and assignment_version=4 and carryover_count=2 and status='unassigned'
    from public.cleaning_targets where id='${id(304)}';`), 't');
  assert.equal(sql(`select count(*)=2 and bool_and(t.original_service_date='2037-09-30' and t.effective_service_date='2037-09-30'
    and t.assignment_version=2 and t.carryover_count=0 and t.status='notified' and a.maid_profile_id='${id(2)}'
    and a.is_current and a.ended_at is null and a.notified_at is not null and a.revision=2 and a.service_date='2037-09-30')
    from public.cleaning_targets t join public.cleaning_assignments a on a.cleaning_target_id=t.id
    where (t.id,a.id) in (('${id(305)}','${id(405)}'),('${id(306)}','${id(406)}'));`), 't');
  assert.equal(sql(`select count(*)=2 and count(*) filter(where cleaning_target_id='${id(305)}'
      and assignment_id='${id(405)}' and maid_profile_id='${id(2)}' and assignment_revision=2 and status='scheduled'
      and started_at is null and created_at=timestamptz '2037-10-01 11:00+09')=1
    and count(*) filter(where cleaning_target_id='${id(306)}' and assignment_id='${id(406)}' and id='${id(506)}'
      and maid_profile_id='${id(2)}' and assignment_revision=2 and status='in_progress'
      and started_at=timestamptz '2037-09-30 09:00+09')=1
    from public.cleaning_attempts where cleaning_target_id in ('${id(304)}','${id(305)}','${id(306)}');`), 't');
  assert.equal(sql(`select count(*) from public.cleaning_target_schedule_revisions
    where cleaning_target_id='${id(304)}' and reason_code='ROLLED_OVER_UNASSIGNED' and revision in (3,4);`), '2');
  assert.equal(sql(`select count(*) from public.cleaning_target_schedule_revisions
    where reason_code='ROLLED_OVER_NOT_STARTED' or
      (reason_code='ROLLED_OVER_UNASSIGNED' and cleaning_target_id in ('${id(305)}','${id(306)}'));`), '0');
  assert.equal(sql(`select count(*)=2 and bool_and(entity_id='${id(304)}' and reason_code='ROLLED_OVER_UNASSIGNED')
    from public.audit_events where event_type='assignment.rolled_over';`), 't');
  assert.equal(sql(`select count(*) from public.notifications where event_family='assignment.scheduled_rolled_over';`), '0');
  console.log('Cleaning overdue upgrade 85→latest: PASS; unpublished work rolls forward, notified assignments retain their performers, and overdue evidence is stable across retries.');
} finally {
  if (shouldRestoreLocalUpgrade()) run(process.execPath, [cli, 'db', 'reset', '--local', '--no-seed']);
}
