import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { assignmentMemoLocalConnection, closeAssignmentMemoConnections } from './test-assignment-instruction-concurrency.mjs';
import { observeRoomFixedMemoLock } from './test-room-fixed-memo-concurrency.mjs';

const beginComparison = `select public.begin_room_pin_sheet_confirmation(
  $1::uuid,$2::uuid,$3::uuid,1,$4::text,$5::text)->>'kind' as kind`;
const finishComparison = `select public.finish_room_pin_sheet_confirmation(
  $1::uuid,$2::uuid,$3::uuid,1,$4::text,$5::text,true)->>'kind' as kind`;
const confirmationReason = 'SHEET_PIN_PHYSICALLY_CONFIRMED';

export function assertSheetFinishDenied(result, expected) {
  const code = { SHEET_PIN_CONFIRMATION_NOT_ALLOWED: '55000', SESSION_REVOKED: '42501' }[expected];
  assert.ok(code && result?.code === code && result.message === expected, 'Unexpected sheet confirmation outcome');
}

export function assertSheetFinishEffects(rows, fixture, count, winningActor, reserves) {
  assert.deepEqual(rows, [{ version: fixture.version + count, revision: fixture.revision, pin_version: 1,
    sync: count ? 'verified' : 'mismatch', revisions: 1, events: count, audits: count, audit_actor: winningActor, outgoing: count,
    reserves, receipts: count }], 'Unexpected committed room status, revision, receipt, audit or outbox effects');
}

// Called only from the approved final local DB suite. The parent already owns
// this disposable fixture stack. Starting or resetting a database is unnecessary.
export async function testRoomPinSheetConfirmationConcurrency(connectionString) {
  const config = { ...assignmentMemoLocalConnection(connectionString), application_name: 'sheet_confirmation_625_fixture' };
  const entries = Array.from({length: 3}, () => ({
    client: new Client(config), connected: false, busy: false, failed: false,
  }));
  const [observer, holder, contender] = entries;
  for (const entry of entries) entry.client.on('error', () => { entry.failed = true; });
  async function query(entry, text, values = []) {
    assert(!entry.busy && !entry.failed, 'Unavailable sheet confirmation fixture connection');
    entry.busy = true;
    try { return await entry.client.query(text, values); }
    finally { entry.busy = false; }
  }
  async function newActor() {
    const actor = randomUUID(), user = randomUUID(), session = randomUUID();
    const label = `sheet625-${actor}`;
    await query(observer, 'insert into auth.users(id) values($1)', [user]);
    await query(observer, `insert into public.profiles
      (id,auth_user_id,display_name,display_name_normalized,login_id,login_id_normalized,login_sequence,role,status,must_change_password)
      values($1,$2,$3,$3,$3,$3,0,'admin','active',false)`, [actor, user, label]);
    await query(observer, 'insert into auth.sessions(id,user_id) values($1,$2)', [session, user]);
    return { actor, user, session };
  }
  async function newRoom(actor, number) {
    const room = randomUUID(), revision = randomUUID();
    const created = await query(observer, `insert into public.rooms(id,room_number,room_type_id,elevator_zone,data_status)
      select $1,$2,id,'A','verified' from public.room_types where active order by id limit 1 returning state_version`, [room, number]);
    assert.equal(created.rowCount, 1, 'Missing active fixture room type');
    await query(observer, `insert into private.room_pin_revisions(id,room_id,pin_version,envelope_format,ciphertext,nonce,auth_tag,
      key_version,aad_environment,aad_project_ref,recorded_by,recorded_by_role,source)
      values($1,$2,1,1,$3,$4,$5,'fixture-sheet-race','test','local',$6,'admin','sheet_import')`,
    [revision, room, randomBytes(16), randomBytes(12), randomBytes(16), actor]);
    await query(observer, 'insert into private.room_current_pin(room_id,pin_revision_id,pin_version) values($1,$2,1)', [room, revision]);
    await query(observer, `insert into public.room_pin_sync_events(room_id,sync_status,pin_version,reason_code,actor_profile_id,effective_at)
      values($1,'mismatch',1,'SHEET_PIN_AWAITING_PHYSICAL_CONFIRMATION',$2,clock_timestamp())`, [room, actor]);
    return { room, revision, version: Number(created.rows[0].state_version) };
  }
  async function beginActorTransaction(entry) {
    await query(entry, 'begin');
    await query(entry, 'set local role service_role');
  }
  async function reserve(entry, actor, room) {
    const args = [actor.actor, actor.session, room, randomUUID(), randomBytes(32).toString('hex')];
    await beginActorTransaction(entry);
    assert.equal((await query(entry, beginComparison, args)).rows[0].kind, 'compare');
    await query(entry, 'commit');
    return args;
  }
  async function tryFinish(entry, args) {
    try { return { kind: (await query(entry, finishComparison, args)).rows[0].kind }; }
    catch (error) { return { code: error.code, message: error.message }; }
  }
  async function assertEffects(fixture, count, winningActor, reserves) {
    const state = await query(observer, `select
      r.state_version::integer as version, c.pin_revision_id as revision, c.pin_version::integer as pin_version,
      private.current_pin_sync_status(r.id)::text as sync,
      (select count(*)::int from private.room_pin_revisions where room_id=r.id) as revisions,
      (select count(*)::int from public.room_pin_sync_events where room_id=r.id and reason_code=$2) as events,
      (select count(*)::int from public.audit_events where entity_id=r.id and reason_code=$2) as audits,
      (select actor_profile_id from public.audit_events where entity_id=r.id and reason_code=$2) as audit_actor,
      (select count(*)::int from private.room_pin_sheet_sync_outbox where room_id=r.id and reason_code=$2) as outgoing,
      (select count(*)::int from private.command_executions where entity_id=r.id and command_type='room.pin.sheet_check.reserve') as reserves,
      (select count(*)::int from private.command_executions where entity_id=r.id and command_type='room.pin.sheet_check.finish') as receipts
      from public.rooms r join private.room_current_pin c on c.room_id=r.id where r.id=$1`, [fixture.room, confirmationReason]);
    assertSheetFinishEffects(state.rows, fixture, count, winningActor, reserves);
  }
  try {
    for (const entry of entries) { await entry.client.connect(); entry.connected = true; }
    const pids = await Promise.all(entries.map(async entry => (await query(entry, 'select pg_backend_pid() as pid')).rows[0].pid));
    assert.equal(new Set(pids).size, 3, 'Independent observer and two actors required');
    const observeWait = () => observeRoomFixedMemoLock(async (blocking, waiting) =>
      (await query(observer, `select exists(select 1 from pg_stat_activity where pid=$1 and wait_event_type='Lock'
        and $2=any(pg_blocking_pids(pid))) as blocked`, [waiting, blocking])).rows[0].blocked, pids[1], pids[2]);

    await query(observer, 'begin');
    const first = await newActor(), second = await newActor();
    const contested = await newRoom(first.actor, '962501'), revoked = await newRoom(first.actor, '962502');
    await query(observer, 'commit');
    const left = await reserve(holder, first, contested.room);
    const right = await reserve(contender, second, contested.room);
    await beginActorTransaction(holder);
    assert.equal((await tryFinish(holder, left)).kind, 'verified');
    await beginActorTransaction(contender);
    const pending = tryFinish(contender, right);
    await observeWait();
    await query(holder, 'commit');
    assertSheetFinishDenied(await pending, 'SHEET_PIN_CONFIRMATION_NOT_ALLOWED');
    await query(contender, 'rollback');
    await assertEffects(contested, 1, first.actor, 2);

    // The second actor observed the sheet while its session was live. Revoke
    // that exact session while its real finish RPC is waiting for the room row.
    const beforeRevocation = await reserve(contender, second, revoked.room);
    await query(holder, 'begin');
    await query(holder, 'select id from public.rooms where id=$1 for update', [revoked.room]);
    await beginActorTransaction(contender);
    const waitingFinish = tryFinish(contender, beforeRevocation);
    await observeWait();
    assert.equal((await query(observer, 'delete from auth.sessions where id=$1 and user_id=$2',
      [second.session, second.user])).rowCount, 1);
    await query(holder, 'commit');
    assertSheetFinishDenied(await waitingFinish, 'SESSION_REVOKED');
    await query(contender, 'rollback');
    await assertEffects(revoked, 0, null, 1);
  } finally {
    await closeAssignmentMemoConnections(entries);
  }
  console.log('Sheet confirmation concurrency passed: one administrator committed, a blocked finish rejected a revoked session.');
}
