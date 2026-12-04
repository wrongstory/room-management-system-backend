import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { assignmentMemoLocalConnection, closeAssignmentMemoConnections } from './test-assignment-instruction-concurrency.mjs';
import { observeRoomFixedMemoLock } from './test-room-fixed-memo-concurrency.mjs';

const request = `select public.request_current_device_test_push($1,$2,$3,1,$4,$5,$6,$7,$8) as result`;
const permit = 'select public.permit_current_device_test_push($1,$2,$3,$4) as result';
const digest = () => randomBytes(32).toString('hex');

export function assertPushEnqueueRace(sameKey, winner, contender) {
  const receipt = winner.result;
  assert.ok(receipt && receipt.status === 'queued' && typeof receipt.id === 'string' && receipt.id.length > 0
    && Number.isFinite(Date.parse(receipt.requestedAt)), 'Expected one queued diagnostic');
  assert.deepEqual(Object.keys(receipt).sort(), ['id', 'requestedAt', 'status']);
  if (sameKey) assert.deepEqual(contender, winner, 'Identical request must replay the original receipt');
  else {
    assert.deepEqual(contender, { error: 'WEB_PUSH_TEST_RATE_LIMITED', code: 'P0001' },
      'A different request for the same device must lose to the cooldown');
  }
}

export function assertPushPermitRace(winner, contender) {
  assert.deepEqual(winner, {result: true}, 'Expected one provider permit');
  assert.deepEqual(contender, {result: false}, 'A repeated permit must be denied');
}

// This is called exclusively by the approved final, loopback-only DB suite.
// The synthetic registration contains random envelope bytes and has no real endpoint.
export async function testCurrentDeviceTestPushConcurrency(connectionString) {
  const config = { ...assignmentMemoLocalConnection(connectionString), application_name: 'current_device_push622_race' };
  const connections = Array.from({ length: 3 }, () => ({
    client: new Client(config), connected: false, busy: false, failed: false,
  }));
  const [observer, first, second] = connections;
  for (const entry of connections) entry.client.on('error', () => { entry.failed = true; });
  async function query(entry, text, args = []) {
    assert(!entry.busy && !entry.failed, 'Unavailable diagnostic race connection');
    entry.busy = true;
    try { return await entry.client.query(text, args); }
    finally { entry.busy = false; }
  }
  async function fixture() {
    const actor = randomUUID(), user = randomUUID(), session = randomUUID(), device = randomUUID();
    const endpointDigest = digest(), sessionDigest = digest(), materialDigest = digest();
    await query(observer, 'begin');
    await query(observer, 'insert into auth.users(id) values($1)', [user]);
    await query(observer, `insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,
      login_id,login_id_normalized,login_sequence,role,status,must_change_password)
      values($1,$2,$3,$3,$3,$3,0,'maid','active',false)`, [actor, user, `probe622-${actor}`]);
    await query(observer, 'insert into auth.sessions(id,user_id) values($1,$2)', [session, user]);
    await query(observer, 'set local role service_role');
    const registered = await query(observer, `select public.register_web_push_subscription(
      $1,$2,$3,null,null,$4,$5,$6,null,'probe-race',$7,$8,$9,$10,$11,'vapid-race')->>'id' as id`,
    [actor, session, device, endpointDigest, sessionDigest, materialDigest, randomBytes(16).toString('base64'),
      randomBytes(12).toString('base64'), randomBytes(16).toString('base64'), randomUUID(), digest()]);
    assert.equal(registered.rows[0].id, device);
    await query(observer, 'commit');
    return [actor, session, device, sessionDigest, endpointDigest, materialDigest];
  }
  async function invoke(entry, text, args) {
    try { return {result: (await query(entry, text, args)).rows[0].result}; }
    catch (error) {
      // Only allow the named domain denial; never print raw database details.
      if (error.code === 'P0001' && error.message === 'WEB_PUSH_TEST_RATE_LIMITED')
        return {error: 'WEB_PUSH_TEST_RATE_LIMITED', code: 'P0001'};
      return {error: 'UNEXPECTED_DB_FAILURE'};
    }
  }
  try {
    for (const entry of connections) { await entry.client.connect(); entry.connected = true; }
    const pids = await Promise.all(connections.map(async c => (await query(c, 'select pg_backend_pid() as pid')).rows[0].pid));
    assert.equal(new Set(pids).size, 3);
    async function contend(text, left, right) {
      for (const entry of [first, second]) {
        await query(entry, 'begin');
        await query(entry, 'set local role service_role');
      }
      const winner = await invoke(first, text, left);
      assert(!winner.error, 'First diagnostic operation must succeed');
      const pending = invoke(second, text, right);
      await observeRoomFixedMemoLock(async (blocker, waiter) =>
        (await query(observer, `select exists(select 1 from pg_stat_activity where pid=$1 and wait_event_type='Lock'
          and $2=any(pg_blocking_pids(pid))) as blocked`, [waiter, blocker])).rows[0].blocked, pids[1], pids[2]);
      await query(first, 'commit');
      const contender = await pending;
      await query(second, contender.error ? 'rollback' : 'commit');
      return [winner, contender];
    }
    const control = await query(observer, 'select target_ref from private.developer_operation_control where singleton');
    const target = control.rows[0]?.target_ref ?? null;
    for (const sameKey of [true, false]) {
      const binding = await fixture(), [actor, session, device] = binding;
      const key = randomUUID(), hash = digest();
      const [winner, contender] = await contend(request, [...binding, key, hash],
        [...binding, sameKey ? key : randomUUID(), hash]);
      assertPushEnqueueRace(sameKey, winner, contender);
      const job = winner.result.id;
      const effects = await query(observer, `select
        (select count(*)::int from private.web_push_test_requests where profile_id=$1) as jobs,
        (select count(*)::int from private.web_push_test_requests where id=$2 and subscription_id=$3
          and status='queued' and permitted_at is null) as exact_job,
        (select count(*)::int from private.command_executions where actor_profile_id=$1 and command_type='web_push.test') as receipts,
        (select count(*)::int from private.command_executions where actor_profile_id=$1 and command_type='web_push.test'
          and entity_id=$2 and idempotency_key=$4) as winning_receipt,
        (select count(*)::int from public.notifications where recipient_profile_id=$1) as inbox`, [actor, job, device, key]);
      assert.deepEqual(effects.rows, [{jobs: 1, exact_job: 1, receipts: 1, winning_receipt: 1, inbox: 0}]);

      // A claim is global FIFO. Explicitly require this one eligible synthetic
      // request before claiming so the test cannot drain another fixture's work.
      const eligible = await query(observer, `select id from private.web_push_test_requests where status='queued'
        and requested_at>=clock_timestamp()-interval '5 minutes'`);
      assert.deepEqual(eligible.rows, [{id: job}]);
      const claim = digest();
      await query(observer, 'begin');
      await query(observer, 'set local role service_role');
      assert.equal((await query(observer,
        "select public.claim_current_device_test_push($1)->>'id' as id", [claim])).rows[0].id, job);
      await query(observer, 'commit');
      const permitArgs = [job, claim, session, target];
      const [permitted, denied] = await contend(permit, permitArgs, permitArgs);
      assertPushPermitRace(permitted, denied);
      await query(observer, 'begin');
      await query(observer, 'set local role service_role');
      // No network send. Record the definite synthetic non-send to close the job and its admission.
      assert.equal((await query(observer,
        "select public.settle_current_device_test_push($1,$2,'provider_failed') as settled", [job, claim])).rows[0].settled, true);
      await query(observer, 'commit');
    }
  } finally {
    await closeAssignmentMemoConnections(connections);
  }
  console.log('Current-device diagnostic races passed: duplicate replay, different-key cooldown, and single-use provider permission.');
}
