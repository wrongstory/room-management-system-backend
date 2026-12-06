import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { configureRoomPinForConcurrency } from './test-room-pin-concurrency.mjs';

function assert(value, message) {
  if (!value) throw new Error(message);
}

function ok(result, label) {
  assert(!result.error, `${label}: ${result.error?.message}`);
  return result.data;
}

function kstDate(date = new Date()) {
  return new Date(date.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
}

export async function testAttemptActivationConcurrency(client, actor) {
  assert(['localhost', '127.0.0.1'].includes(new URL(client.supabaseUrl).hostname),
    'Attempt activation races require disposable local Supabase');
  const actorProfileId = actor.profileId;
  const today = kstDate();
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay() || 7;
  const week = new Date(Date.parse(`${today}T00:00:00Z`) - (weekday - 1) * 86_400_000)
    .toISOString().slice(0, 10);
  const now = new Date();
  const yesterday = kstDate(new Date(now.getTime() - 86_400_000));
  const expiredAvailableFrom = new Date(`${yesterday}T09:00:00+09:00`).toISOString();
  const expiredDueAt = new Date(`${yesterday}T15:00:00+09:00`).toISOString();
  const availableFrom = new Date(now.getTime() - 3_600_000).toISOString();
  const dueAt = new Date(now.getTime() + 3_600_000).toISOString();
  const maids = [];

  for (let index = 0; index < 2; index += 1) {
    const authId = randomUUID();
    const profileId = randomUUID();
    ok(await client.auth.admin.createUser({
      id: authId,
      email: `activation-${authId}@test.invalid`,
      password: `T:${randomUUID()}`,
      email_confirm: true
    }), 'activation maid Auth fixture');
    ok(await client.from('profiles').insert({
      id: profileId,
      auth_user_id: authId,
      display_name: `activation-${authId}`,
      display_name_normalized: `activation-${authId}`,
      login_id: `activation-${authId}`,
      login_id_normalized: `activation-${authId}`,
      login_sequence: 0,
      role: 'maid',
      status: 'active',
      must_change_password: false
    }), 'activation maid profile fixture');
    const availabilityId = randomUUID();
    ok(await client.from('availability_versions').insert({
      id: availabilityId,
      maid_profile_id: profileId,
      week_start: week,
      version: 1,
      submitted_at: now.toISOString()
    }), 'activation availability fixture');
    ok(await client.from('availability_days').insert(Array.from({ length: 7 }, (_, offset) => ({
      availability_version_id: availabilityId,
      work_date: new Date(Date.parse(`${week}T00:00:00Z`) + offset * 86_400_000)
        .toISOString().slice(0, 10),
      available: true
    }))), 'activation availability days');
    maids.push(profileId);
  }

  // Earlier suites intentionally retain unfinished workflows. Pick untouched
  // rooms instead of positional slices, so their real room-workflow guard does
  // not legitimately block an unrelated activation fixture.
  const isolatedRooms = JSON.parse(execFileSync('docker', [
    'exec', '-i', 'supabase_db_room-management-system-backend',
    'psql', '-X', '-qAt', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
    '-c', `select coalesce(json_agg(r order by r.room_number,r.id),'[]'::json)::text from (
      select r.id,r.room_number,r.room_type_id,r.state_version from public.rooms r
      where r.active and r.data_status='verified' and r.operation_suspended_at is null
        and r.occupancy_override is null
        and not exists(select 1 from public.cleaning_targets t where t.room_id=r.id)
        and not exists(select 1 from public.reservations v where v.room_id=r.id)
        and not exists(select 1 from private.stay_room_segments s where s.room_id=r.id)
      order by r.room_number,r.id limit 11
    ) r`
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000 }).trim());
  assert(isolatedRooms.length === 11, 'Eleven untouched rooms are required for isolated activation races');
  const rooms = isolatedRooms.slice(0, 8);
  let sequence = 300;
  async function fixture({ expired = false } = {}) {
    const targetId = randomUUID();
    const assignmentId = randomUUID();
    const currentSequence = sequence++;
    ok(await client.from('cleaning_targets').insert({
      id: targetId,
      room_id: rooms[currentSequence - 300].id,
      cleaning_kind: 'additional',
      source: 'manual_room_request',
      source_key: `activation-race-${targetId}`,
      original_service_date: expired ? kstDate(new Date(now.getTime() - 86_400_000)) : today,
      effective_service_date: expired ? kstDate(new Date(now.getTime() - 86_400_000)) : today,
      available_from: expired ? expiredAvailableFrom : availableFrom,
      due_at: expired ? expiredDueAt : dueAt,
      status: 'notified',
      assignment_version: 2,
      room_type_snapshot: {},
      fee_snapshot: 10000,
      template_snapshot: { durationMinutes: 60 },
      created_by: actorProfileId
    }), 'activation target fixture');
    ok(await client.from('cleaning_assignments').insert({
      id: assignmentId,
      cleaning_target_id: targetId,
      maid_profile_id: maids[0],
      sequence_number: currentSequence,
      revision: 2,
      notified_at: now.toISOString(),
      changed_by: actorProfileId
    }), 'activation assignment fixture');
    return { targetId, assignmentId, sequence: currentSequence };
  }

  const lifecycle = (label) => ({
    p_actor_profile_id: actorProfileId,
    p_as_of: now.toISOString(),
    p_idempotency_key: `activation-race-${label}-${randomUUID()}`,
    p_request_hash: 'a'.repeat(64)
  });
  const change = (item) => ({
    p_actor_profile_id: actorProfileId,
    p_cleaning_target_id: item.targetId,
    p_expected_current_assignment_id: item.assignmentId,
    p_expected_assignment_version: 2,
    p_maid_profile_id: maids[1],
    p_sequence_number: item.sequence,
    p_reason_code: 'OPERATIONAL_CHANGE',
    p_idempotency_key: `activation-change-${randomUUID()}`,
    p_request_hash: 'b'.repeat(64)
  });
  const unassign = (item) => ({
    p_actor_profile_id: actorProfileId,
    p_cleaning_target_id: item.targetId,
    p_expected_current_assignment_id: item.assignmentId,
    p_expected_assignment_version: 2,
    p_reason_code: 'OPERATIONAL_CHANGE',
    p_idempotency_key: `activation-unassign-${randomUUID()}`,
    p_request_hash: 'c'.repeat(64)
  });

  for (let repeat = 0; repeat < 3; repeat += 1) {
    const item = await fixture();
    const results = await Promise.all([
      client.rpc('process_due_assignment_lifecycle', lifecycle(`change-${repeat}`)),
      client.rpc('change_cleaning_assignment_prestart', change(item))
    ]);
    ok(results[0], 'concurrent scheduler');
    ok(results[1], 'a scheduler creating an unstarted attempt cannot block a same-day reassignment');
    ok(await client.rpc('process_due_assignment_lifecycle', lifecycle(`after-change-${repeat}`)), 'activate final assignment');
    const attempts = ok(await client.from('cleaning_attempts').select('assignment_id,assignment_revision,maid_profile_id,attempt_number,status,started_at,ended_at')
      .eq('cleaning_target_id', item.targetId).order('attempt_number'), 'activation/change attempts');
    const assignments = ok(await client.from('cleaning_assignments').select('id,maid_profile_id,revision,is_current,ended_at,change_reason_code')
      .eq('cleaning_target_id', item.targetId), 'activation/change assignments');
    const current = assignments.filter((assignment) => assignment.is_current);
    const target = ok(await client.from('cleaning_targets').select('assignment_version,status,effective_service_date,available_from,due_at')
      .eq('id', item.targetId).single(), 'activation/change target');
    assert(current.length === 1 && current[0].revision === 3 &&
      target.assignment_version === current[0].revision && target.status === 'notified' &&
      target.effective_service_date === today && Date.parse(target.available_from) === Date.parse(availableFrom) &&
      Date.parse(target.due_at) === Date.parse(dueAt),
    'activation/change keeps one exact current revision and never reschedules the target');
    const original = assignments.find((assignment) => assignment.id === item.assignmentId);
    assert(original && assignments.length === 2 && !original.is_current && original.ended_at !== null &&
      original.change_reason_code === 'OPERATIONAL_CHANGE' && current[0].maid_profile_id === maids[1],
    'the former notified assignment remains in history');
    const successor = attempts.at(-1);
    assert((attempts.length === 1 || attempts.length === 2) && successor.status === 'scheduled' &&
      successor.assignment_id === current[0].id && successor.maid_profile_id === maids[1] &&
      successor.assignment_revision === 3 && successor.attempt_number === attempts.length,
    'the scheduler activates the successor exactly once in either order');
    if (attempts.length === 2) {
      const first = attempts[0];
      assert(first.assignment_id === original.id && first.assignment_revision === 2 && first.maid_profile_id === maids[0] &&
        first.attempt_number === 1 && first.status === 'superseded' && first.started_at === null && first.ended_at !== null,
      'an earlier activation survives as unstarted history');
    }
  }

  const unassignItem = await fixture();
  const activationVsUnassign = await Promise.all([
    client.rpc('process_due_assignment_lifecycle', lifecycle('unassign')),
    client.rpc('unassign_cleaning_assignment_prestart', unassign(unassignItem))
  ]);
  assert(activationVsUnassign.every((result) => !result.error || /ASSIGNMENT_ALREADY_STARTED|ASSIGNMENT_VERSION_CONFLICT/.test(result.error.message)),
    'activation versus unassign must fail closed');
  const unassignAttempts = ok(await client.from('cleaning_attempts').select('id').eq('cleaning_target_id', unassignItem.targetId), 'activation/unassign attempts');
  const unassignTarget = ok(await client.from('cleaning_targets').select('status').eq('id', unassignItem.targetId).single(), 'activation/unassign target');
  assert((unassignAttempts.length === 1 && unassignTarget.status === 'notified') ||
    (unassignAttempts.length === 0 && unassignTarget.status === 'unassigned'),
  'activation and unassign produce one complete winner state');

  const duplicateItem = await fixture();
  const duplicateWorkers = await Promise.all([
    client.rpc('process_due_assignment_lifecycle', lifecycle('duplicate-a')),
    client.rpc('process_due_assignment_lifecycle', lifecycle('duplicate-b'))
  ]);
  assert(duplicateWorkers.every((result) => !result.error), 'two activation workers must complete');
  const duplicateAttempts = ok(await client.from('cleaning_attempts').select('attempt_number').eq('cleaning_target_id', duplicateItem.targetId), 'duplicate attempts');
  assert(duplicateAttempts.length === 1 && duplicateAttempts[0].attempt_number === 1,
    'two activation workers create exactly attempt one');

  const rolloverItem = await fixture({ expired: true });
  const oldAttemptId = randomUUID();
  ok(await client.from('cleaning_attempts').insert({
    id: oldAttemptId, cleaning_target_id: rolloverItem.targetId,
    assignment_id: rolloverItem.assignmentId, maid_profile_id: maids[0],
    attempt_number: 1, status: 'scheduled', assignment_revision: 2,
    template_snapshot: {}, room_snapshot: {}
  }), 'unstarted yesterday attempt fixture');
  const rolloverCommands = [lifecycle('rollover-a'), lifecycle('rollover-b')];
  const rolloverWorkers = await Promise.all([
    client.rpc('process_due_assignment_lifecycle', rolloverCommands[0]),
    client.rpc('process_due_assignment_lifecycle', rolloverCommands[1])
  ]);
  assert(rolloverWorkers.every((result) => !result.error), 'two midnight workers must complete without deadlock');
  const matchingRollovers = rolloverWorkers.flatMap(result => result.data.rolloverResults)
    .filter(result => result.cleaningTargetId === rolloverItem.targetId);
  assert(matchingRollovers.length === 1 && matchingRollovers[0].rolloverToDate === today,
    'parallel workers report exactly one transition for the same old responsibility');
  const rolled = ok(await client.from('cleaning_targets').select('carryover_count,assignment_version,original_service_date,effective_service_date,available_from,due_at,status').eq('id', rolloverItem.targetId).single(), 'rolled target');
  const revisions = ok(await client.from('cleaning_target_schedule_revisions').select('id').eq('cleaning_target_id', rolloverItem.targetId).eq('reason_code', 'ROLLED_OVER_NOT_STARTED'), 'rollover revisions');
  const overdueAssignments = ok(await client.from('cleaning_assignments').select('id,service_date,is_current,ended_at,change_reason_code')
    .eq('cleaning_target_id', rolloverItem.targetId), 'overdue assignment history');
  const overdueAttempts = ok(await client.from('cleaning_attempts').select('id,assignment_id,attempt_number,status,execution_version,started_at,ended_at,end_reason')
    .eq('cleaning_target_id', rolloverItem.targetId), 'overdue attempts');
  const rolloverAudits = ok(await client.from('audit_events').select('id,after_state')
    .eq('entity_id', rolloverItem.targetId).eq('event_type', 'assignment.rolled_over'), 'rollover audit');
  assert(rolled.carryover_count === 1 && rolled.assignment_version === 3 && rolled.status === 'unassigned' && revisions.length === 1 &&
    rolled.original_service_date === rolled.effective_service_date &&
    rolled.effective_service_date === kstDate(new Date(now.getTime() - 86_400_000)) &&
    Date.parse(rolled.available_from) === Date.parse(expiredAvailableFrom) &&
    Date.parse(rolled.due_at) === Date.parse(expiredDueAt) &&
    overdueAssignments.length === 1 && overdueAssignments[0].id === rolloverItem.assignmentId &&
    overdueAssignments[0].service_date === rolled.effective_service_date &&
    !overdueAssignments[0].is_current && overdueAssignments[0].ended_at !== null &&
    overdueAssignments[0].change_reason_code === 'ROLLED_OVER_NOT_STARTED' &&
    overdueAttempts.length === 1 && overdueAttempts[0].assignment_id === rolloverItem.assignmentId &&
    overdueAttempts[0].id === oldAttemptId && overdueAttempts[0].attempt_number === 1 &&
    overdueAttempts[0].status === 'superseded' && overdueAttempts[0].execution_version === 2 &&
    overdueAttempts[0].started_at === null && overdueAttempts[0].ended_at !== null &&
    overdueAttempts[0].end_reason === 'ROLLED_OVER_NOT_STARTED' && rolloverAudits.length === 1 &&
    rolloverAudits[0].after_state.rolloverToDate === today,
  'parallel midnight workers preserve source dates, retire yesterday owner/attempt and append exactly one revision/audit');

  // Reassign through the real draft/notify commands using today's availability.
  // Replaying old worker receipts must not release this newly notified owner.
  ok(await client.rpc('save_cleaning_assignment_draft', {
    p_actor_profile_id: actorProfileId, p_cleaning_target_id: rolloverItem.targetId,
    p_maid_profile_id: maids[1], p_sequence_number: rolloverItem.sequence,
    p_expected_assignment_version: 3,
    p_idempotency_key: `midnight-draft-${randomUUID()}`, p_request_hash: '8'.repeat(64)
  }), 'midnight successor draft');
  const successorImpact = ok(await client.rpc('get_assignment_commit_impact', {
    p_actor_profile_id: actorProfileId, p_service_date: today
  }), 'midnight successor impact');
  ok(await client.rpc('commit_and_notify_assignments', {
    p_actor_profile_id: actorProfileId, p_service_date: today,
    p_expected_impact_fingerprint: successorImpact.impactFingerprint,
    p_items: [{ cleaningTargetId: rolloverItem.targetId, expectedAssignmentVersion: 4, expectedAvailabilityVersion: 1 }],
    p_idempotency_key: `midnight-notify-${randomUUID()}`, p_request_hash: '9'.repeat(64)
  }), 'midnight successor notification');
  const successor = ok(await client.from('cleaning_assignments').select('id,revision,maid_profile_id,notified_at')
    .eq('cleaning_target_id', rolloverItem.targetId).eq('is_current', true).single(), 'midnight successor identity');
  const replayedWorkers = await Promise.all(rolloverCommands.map(command => client.rpc('process_due_assignment_lifecycle', command)));
  replayedWorkers.forEach((result, index) => { assert(
    JSON.stringify(ok(result, 'midnight receipt replay')) === JSON.stringify(rolloverWorkers[index].data),
    'each concurrent worker replays its own immutable receipt'); });
  ok(await client.rpc('process_due_assignment_lifecycle', lifecycle('midnight-successor')), 'midnight successor activation');
  const successorTarget = ok(await client.from('cleaning_targets').select('status,assignment_version,carryover_count,effective_service_date')
    .eq('id', rolloverItem.targetId).single(), 'midnight successor target');
  const successorAssignments = ok(await client.from('cleaning_assignments').select('id,is_current,ended_at')
    .eq('cleaning_target_id', rolloverItem.targetId), 'midnight successor history');
  const successorAttempts = ok(await client.from('cleaning_attempts').select('assignment_id,assignment_revision,maid_profile_id,status,attempt_number')
    .eq('cleaning_target_id', rolloverItem.targetId).neq('status', 'superseded'), 'midnight successor attempt');
  const finalRolloverAudits = ok(await client.from('audit_events').select('id')
    .eq('entity_id', rolloverItem.targetId).eq('event_type', 'assignment.rolled_over'), 'midnight successor audit count');
  assert(successor.revision === 4 && successor.maid_profile_id === maids[1] && successor.notified_at !== null &&
    successorTarget.status === 'notified' && successorTarget.assignment_version === 4 && successorTarget.carryover_count === 1 &&
    successorTarget.effective_service_date === rolled.effective_service_date && successorAssignments.length === 2 &&
    successorAssignments.filter(row => row.is_current).length === 1 &&
    successorAssignments.some(row => row.id === successor.id && row.is_current && row.ended_at === null) &&
    successorAttempts.length === 1 && successorAttempts[0].assignment_id === successor.id &&
    successorAttempts[0].assignment_revision === 4 && successorAttempts[0].maid_profile_id === maids[1] &&
    successorAttempts[0].status === 'scheduled' && successorAttempts[0].attempt_number === 2 && finalRolloverAudits.length === 1,
  'old receipt replay and fresh scheduler preserve the new owner and exactly one successor attempt without a second rollover');

  const decisionItem = await fixture();
  const request = ok(await client.rpc('request_assignment_cancellation', {
    p_actor_profile_id: maids[0],
    p_cleaning_target_id: decisionItem.targetId,
    p_expected_current_assignment_id: decisionItem.assignmentId,
    p_expected_assignment_version: 2,
    p_reason_code: 'PERSONAL_REASON',
    p_idempotency_key: `activation-request-${randomUUID()}`,
    p_request_hash: 'd'.repeat(64)
  }), 'activation cancellation request');
  const decisionVsActivation = await Promise.all([
    client.rpc('decide_assignment_cancellation_request', {
      p_actor_profile_id: actorProfileId,
      p_request_id: request.requestId,
      p_expected_current_assignment_id: decisionItem.assignmentId,
      p_expected_assignment_version: 2,
      p_decision: 'approved',
      p_reason_code: 'OPERATIONAL_CHANGE',
      p_idempotency_key: `activation-decision-${randomUUID()}`,
      p_request_hash: 'e'.repeat(64)
    }),
    client.rpc('process_due_assignment_lifecycle', lifecycle('decision'))
  ]);
  assert(decisionVsActivation.every((result) => !result.error || /ASSIGNMENT_ALREADY_STARTED|ASSIGNMENT_CHANGE_REQUEST_STALE|ASSIGNMENT_VERSION_CONFLICT/.test(result.error.message)),
    'activation versus cancellation decision must fail closed');
  const decisionAttempts = ok(await client.from('cleaning_attempts').select('id').eq('cleaning_target_id', decisionItem.targetId), 'decision attempts');
  const decisionTarget = ok(await client.from('cleaning_targets').select('status').eq('id', decisionItem.targetId).single(), 'decision target');
  assert((decisionAttempts.length === 1 && decisionTarget.status === 'notified') ||
    (decisionAttempts.length === 0 && decisionTarget.status === 'unassigned'),
  'activation and cancellation approval cannot both mutate the revision');

  // Use one real execution clock for commands and clock_timestamp trigger guards.
  // A future synthetic scheduler clock would activate unrelated future checkout
  // fixtures after deadline removal, while their actual execution guard denies it.
  const startRace = await fixture();
  ok(await client.rpc('process_due_assignment_lifecycle', lifecycle('before-start-race')), 'prepare scheduled start/change race');
  const scheduled = ok(await client.from('cleaning_attempts').select('id,execution_version')
    .eq('assignment_id', startRace.assignmentId).single(), 'read A scheduled attempt');
  const [started, reassigned] = await Promise.all([
    client.rpc('start_cleaning_attempt', {
      p_actor_profile_id: maids[0], p_attempt_id: scheduled.id, p_expected_execution_version: scheduled.execution_version,
      p_expected_assignment_id: startRace.assignmentId, p_expected_assignment_revision: 2,
      p_idempotency_key: randomUUID(), p_request_hash: 'a'.repeat(64)
    }),
    client.rpc('change_cleaning_assignment_prestart', change(startRace))
  ]);
  const currentOwner = ok(await client.from('cleaning_assignments').select('maid_profile_id')
    .eq('cleaning_target_id', startRace.targetId).eq('is_current', true).single(), 'owner after physical start/change race');
  const priorAttempt = ok(await client.from('cleaning_attempts').select('status,started_at')
    .eq('id', scheduled.id).single(), 'original attempt after physical start/change race');
  if (started.error) {
    ok(reassigned, 'reassignment wins before physical start');
    assert(started.error.message === 'ASSIGNMENT_VERSION_CONFLICT' && currentOwner.maid_profile_id === maids[1] &&
      priorAttempt.status === 'superseded' && priorAttempt.started_at === null, 'A cannot start after B takes responsibility');
  } else {
    assert(reassigned.error?.message === 'ASSIGNMENT_ALREADY_STARTED' && currentOwner.maid_profile_id === maids[0] &&
      priorAttempt.status === 'in_progress' && priorAttempt.started_at !== null, 'a real start requires a managed handover');
  }
  const sourceRooms = isolatedRooms.slice(8);
  for (const roomTypeId of new Set(sourceRooms.map((room) => room.room_type_id))) {
    // stayover is not part of #156's confirmed admin API. Install this older
    // synthetic fixture through the local postgres test harness, never by
    // reopening raw Data API template DML.
    execFileSync('docker', [
      'exec', '-i', 'supabase_db_room-management-system-backend',
      'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
      '-c', `insert into public.cleaning_template_versions(
        room_type_id,cleaning_kind,version,status,duration_minutes,photo_slots,published_at,created_by
      ) select '${roomTypeId}'::uuid,'stayover',1,'published',60,'[]'::jsonb,clock_timestamp(),'${actorProfileId}'::uuid
      where not exists(select 1 from public.cleaning_template_versions where room_type_id='${roomTypeId}'::uuid
        and cleaning_kind='stayover' and status='published')`
    ], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 15000 });
  }
  const reservationClock = Math.floor(now.getTime() / 60_000) * 60_000;
  const stayCheckIn = new Date(reservationClock - 2 * 86_400_000).toISOString();
  const stayCheckOut = new Date(reservationClock + 86_400_000).toISOString();
  const elapsedToday = now.getTime() - Date.parse(`${today}T00:00:00+09:00`);
  assert(elapsedToday > 0, 'Source-window fixtures need a nonzero elapsed current day');
  // These races test due-time expiry, not midnight. Keep both window timestamps
  // inside today even when the harness runs shortly after KST 00:00.
  const overdueAvailableFrom = new Date(now.getTime() - Math.min(2 * 3_600_000, Math.floor(elapsedToday / 2))).toISOString();
  const overdueDueAt = new Date(now.getTime() - Math.min(3_600_000, Math.floor(elapsedToday / 4))).toISOString();
  const overdueServiceDate = kstDate(new Date(overdueAvailableFrom));
  const rolloverAt = now.toISOString();
  async function reservationFixture(room, checkIn = stayCheckIn, checkOut = stayCheckOut) {
    const reservationId = randomUUID();
    await configureRoomPinForConcurrency(client, actor, {
      id: room.id,
      roomNumber: room.room_number
    });
    const currentRoom = ok(await client.from('rooms').select('state_version')
      .eq('id', room.id).single(), 'source window room version');
    ok(await client.rpc('create_reservation', {
      p_actor_profile_id: actorProfileId, p_reservation_id: reservationId,
      p_room_id: room.id, p_check_in_at: checkIn, p_check_out_at: checkOut,
      p_guest_count: 2, p_guest_name_encrypted: null,
      p_expected_room_version: currentRoom.state_version,
      p_idempotency_key: `source-reservation-${reservationId}`, p_request_hash: '2'.repeat(64)
    }), 'source window create reservation');
    // 합성 점유 전제만 fixture로 설정; target은 반드시 실제 생성 command를 사용한다.
    ok(await client.from('reservations').update({ actual_check_in_at: checkIn })
      .eq('id', reservationId), 'source window occupied fixture');
    return reservationId;
  }
  async function stayoverFixture(room) {
    const reservationId = await reservationFixture(room);
    // Keep this new observation in the first bounded overdue scan page.
    const targetId = `00000000-0000-4000-8000-${randomUUID().slice(-12)}`;
    const currentRoom = ok(await client.from('rooms').select('state_version')
      .eq('id', room.id).single(), 'stayover request room version');
    ok(await client.rpc('create_manual_cleaning_request', {
      p_actor_profile_id: actorProfileId, p_target_id: targetId, p_room_id: room.id,
      p_reservation_id: reservationId, p_cleaning_kind: 'stayover',
      p_service_date: overdueServiceDate, p_available_from: overdueAvailableFrom,
      p_due_at: overdueDueAt,
      p_expected_room_version: currentRoom.state_version,
      p_reason_code: 'ACTIVATION_SOURCE_RACE_FIXTURE',
      p_idempotency_key: `source-stayover-${targetId}`, p_request_hash: '3'.repeat(64)
    }), 'actual create_manual_cleaning_request stayover fixture');
    return { reservationId, targetId, roomId: room.id };
  }
  async function stayoverSnapshot(item, originalNoticeIds = null) {
    const snapshot = {};
    snapshot.target = ok(await client.from('cleaning_targets').select('*')
      .eq('id', item.targetId).single(), 'source race target snapshot');
    for (const table of ['cleaning_assignments', 'cleaning_target_schedule_revisions']) {
      snapshot[table] = ok(await client.from(table).select('*')
        .eq('cleaning_target_id', item.targetId).order('id'), `source race ${table} snapshot`);
    }
    snapshot.notifications = JSON.parse(execFileSync('docker',[
      'exec','-i','supabase_db_room-management-system-backend','psql','-X','-qAt','-U','postgres','-d','postgres',
      '-c',`select coalesce(json_agg(n order by n.id),'[]'::json)::text from public.notifications n where cleaning_target_id='${item.targetId}'::uuid`
    ],{encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim());
    if (originalNoticeIds !== null) {
      snapshot.notifications = snapshot.notifications.filter((notice) =>
        notice.event_family !== 'cleaning.overdue_admin' || originalNoticeIds.includes(notice.id));
    }
    snapshot.audit = ok(await client.from('audit_events').select('id')
      .eq('entity_id', item.targetId).eq('event_type', 'assignment.rolled_over').order('id'),
    'source race rollover audit snapshot');
    return JSON.stringify(snapshot);
  }
  for (const [index, action] of ['checkout', 'change'].entries()) {
    const item = await stayoverFixture(sourceRooms[index]);
    const before = await stayoverSnapshot(item);
    const originalNoticeIds = JSON.parse(before).notifications.map((notice) => notice.id);
    execFileSync('docker', ['exec', '-i', 'supabase_db_room-management-system-backend',
      'psql', '-X', '-qAt', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
      '-c', 'update private.cleaning_overdue_scan_cursor set last_target_id=null where singleton'],
    { stdio: ['ignore', 'ignore', 'pipe'], timeout: 15000 });
    const reservationCommand = action === 'checkout'
      ? client.rpc('manual_checkout_reservation', {
        p_actor_profile_id: actorProfileId, p_reservation_id: item.reservationId,
        p_expected_version: 1, p_effective_at: rolloverAt,
        p_reason_code: 'SOURCE_WINDOW_RACE',
        p_idempotency_key: `source-checkout-${item.reservationId}`, p_request_hash: '4'.repeat(64)
      })
      : client.rpc('change_reservation', {
        p_actor_profile_id: actorProfileId, p_reservation_id: item.reservationId,
        p_room_id: item.roomId, p_check_in_at: stayCheckIn,
        p_check_out_at: new Date(Date.parse(stayCheckOut) + 3_600_000).toISOString(), p_guest_count: 2,
        p_guest_name_mode: 'keep', p_guest_name_encrypted: null, p_expected_version: 1,
        p_reason_code: 'SOURCE_WINDOW_RACE',
        p_idempotency_key: `source-change-${item.reservationId}`, p_request_hash: '5'.repeat(64)
      });
    const race = await Promise.all([
      reservationCommand,
      client.rpc('process_due_assignment_lifecycle', {
        ...lifecycle(`source-${action}`), p_as_of: rolloverAt
      })
    ]);
    for (const result of race) ok(result, `overdue stayover preservation versus ${action}: no deadlock`);
    assert(await stayoverSnapshot(item, originalNoticeIds) === before,
      `overdue stayover versus ${action} keeps schedule/version/assignment/revision/notice/audit unchanged`);
    const overdue = JSON.parse(execFileSync('docker', ['exec', '-i', 'supabase_db_room-management-system-backend',
      'psql', '-X', '-qAt', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
      '-c', `select json_build_object(
        'events',(select count(*) from private.cleaning_overdue_events where cleaning_target_id='${item.targetId}'),
        'admins',(select count(*) from public.profiles where role='admin' and status='active' and not must_change_password),
        'enrollments',count(r.recipient_profile_id),'notices',count(n.id),'outboxes',count(o.id),
        'valid',coalesce(bool_and(n.contract_version=1 and n.category='cleaning_overdue'
          and n.actor_profile_id='${actorProfileId}' and not n.requires_action
          and n.cleaning_target_id=e.cleaning_target_id and n.occurred_at=e.occurred_at
          and n.deep_link_kind='cleaningTarget' and n.deep_link_entity_id=e.cleaning_target_id),false),
        'selfNotices',count(n.id) filter(where n.recipient_profile_id='${actorProfileId}'),
        'selfOutboxes',count(o.id) filter(where n.recipient_profile_id='${actorProfileId}'))
        from private.cleaning_overdue_events e
        join private.cleaning_overdue_recipients r on r.event_id=e.id
        left join public.notifications n on n.event_family='cleaning.overdue_admin'
          and n.source_entity_id=e.id::text and n.recipient_profile_id=r.recipient_profile_id
        left join private.notification_delivery_outbox o on o.notification_id=n.id
        where e.cleaning_target_id='${item.targetId}'`
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000 }).trim());
    assert(overdue.events === 1 && overdue.enrollments === overdue.admins &&
      overdue.notices === overdue.admins && overdue.outboxes === overdue.admins - 1 &&
      overdue.valid && overdue.selfNotices === 1 && overdue.selfOutboxes === 0,
    `overdue stayover versus ${action} adds exactly one typed observation with exact admin fanout, no self push`);
  }

  // 실제 퇴실이 먼저면 같은 batch에서, 나중이면 다음 batch에서 attempt 1건으로 수렴한다.
  const checkoutAt = new Date(Math.floor(now.getTime() / 60_000) * 60_000).toISOString();
  const checkoutCheckIn = new Date(Date.parse(checkoutAt) - 2 * 86_400_000).toISOString();
  const checkoutReservationId = await reservationFixture(sourceRooms[2], checkoutCheckIn, checkoutAt);
  const obligation = ok(await client.from('checkout_cleaning_obligations')
    .select('planned_cleaning_target_id').eq('reservation_id', checkoutReservationId).single(),
  'checkout activation planned identity');
  const checkoutTargetId = obligation.planned_cleaning_target_id;
  ok(await client.rpc('save_cleaning_assignment_draft', {
    p_actor_profile_id: actorProfileId, p_cleaning_target_id: checkoutTargetId,
    p_maid_profile_id: maids[0], p_sequence_number: sequence++,
    p_expected_assignment_version: 1,
    p_idempotency_key: `source-checkout-draft-${checkoutTargetId}`, p_request_hash: '6'.repeat(64)
  }), 'checkout activation draft command');
  const impact = ok(await client.rpc('get_assignment_commit_impact', {
    p_actor_profile_id: actorProfileId, p_service_date: today
  }), 'checkout activation preflight');
  ok(await client.rpc('commit_and_notify_assignments', {
    p_actor_profile_id: actorProfileId, p_service_date: today,
    p_expected_impact_fingerprint: impact.impactFingerprint,
    p_items: [{ cleaningTargetId: checkoutTargetId, expectedAssignmentVersion: 2, expectedAvailabilityVersion: 1 }],
    p_idempotency_key: `source-checkout-notify-${checkoutTargetId}`, p_request_hash: '7'.repeat(64)
  }), 'checkout activation notify command');
  const checkoutAssignment = ok(await client.from('cleaning_assignments').select('id')
    .eq('cleaning_target_id', checkoutTargetId).eq('is_current', true).single(),
  'checkout activation current assignment');
  const materializationRace = await Promise.all([
    client.rpc('process_due_reservation_transitions', {
      ...lifecycle('checkout-materialize'), p_as_of: checkoutAt
    }),
    client.rpc('process_due_assignment_lifecycle', {
      ...lifecycle('checkout-activate'), p_as_of: checkoutAt
    })
  ]);
  for (const result of materializationRace) ok(result, 'checkout materialization versus activation');
  ok(await client.rpc('process_due_assignment_lifecycle', {
    ...lifecycle('checkout-converge'), p_as_of: checkoutAt
  }), 'checkout activation convergence');
  const checkoutAttempts = ok(await client.from('cleaning_attempts')
    .select('assignment_id,attempt_number').eq('cleaning_target_id', checkoutTargetId),
  'checkout materialization attempts');
  const materialized = ok(await client.from('checkout_cleaning_obligations')
    .select('planned_cleaning_target_id,current_cleaning_target_id,status')
    .eq('reservation_id', checkoutReservationId).single(), 'checkout current identity');
  assert(checkoutAttempts.length === 1 && checkoutAttempts[0].attempt_number === 1 &&
    checkoutAttempts[0].assignment_id === checkoutAssignment.id &&
    materialized.planned_cleaning_target_id === checkoutTargetId &&
    materialized.current_cleaning_target_id === checkoutTargetId && materialized.status === 'materialized',
  'checkout materialization race preserves target/assignment identity and creates exactly attempt one');

  console.log('Attempt activation races PASS: change (3), unassign, cancellation decision, duplicate activation, midnight retirement and successor receipt replay, same-day stayover preservation versus checkout/change, checkout materialization versus activation; exactly-one/fail-closed state preserved.');
}
