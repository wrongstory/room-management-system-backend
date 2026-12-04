begin;
select no_plan();

create function pg_temp.probe_id(n integer) returns uuid language sql immutable as $$
  select ('f6220000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;

-- The synthetic material below never addresses a browser or a push provider.
insert into auth.users(id) values (pg_temp.probe_id(101)),(pg_temp.probe_id(102)),(pg_temp.probe_id(103));
insert into auth.sessions(id,user_id) values
  (pg_temp.probe_id(201),pg_temp.probe_id(101)),
  (pg_temp.probe_id(202),pg_temp.probe_id(101)),
  (pg_temp.probe_id(203),pg_temp.probe_id(102)),
  (pg_temp.probe_id(204),pg_temp.probe_id(103));
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,
  login_id,login_id_normalized,login_sequence,role,status,must_change_password)
values (pg_temp.probe_id(1),pg_temp.probe_id(101),'push a','push a','probe-a','probe-a',0,'maid','active',false),
  (pg_temp.probe_id(2),pg_temp.probe_id(102),'push b','push b','probe-b','probe-b',0,'maid','active',false),
  (pg_temp.probe_id(3),pg_temp.probe_id(103),'push admin','push admin','probe-admin','probe-admin',0,'admin','active',false);

create function pg_temp.register_probe(n integer,session_n integer,device integer,seed text) returns jsonb language sql as $$
  select public.register_web_push_subscription(pg_temp.probe_id(n),pg_temp.probe_id(session_n),pg_temp.probe_id(device),null,null,
    repeat(seed,64),repeat(seed,64),repeat(seed,64),null,'v1',encode(convert_to('opaque-fixture','utf8'),'base64'),
    encode(repeat('n',12)::bytea,'base64'),encode(repeat('t',16)::bytea,'base64'),
    'fixture-register-'||device,repeat(seed,64),'vapid-v1')
$$;
select pg_temp.register_probe(1,201,301,'a');
select pg_temp.register_probe(1,202,302,'b');
select pg_temp.register_probe(2,203,303,'c');

create function pg_temp.request_probe(n integer,session_n integer,device integer,session_seed text,device_seed text,
  material text,request_key text,request_hash text,expected integer default 1) returns jsonb language sql as $$
  select public.request_current_device_test_push(pg_temp.probe_id(n),pg_temp.probe_id(session_n),pg_temp.probe_id(device),
    expected,repeat(session_seed,64),repeat(device_seed,64),repeat(material,64),request_key,repeat(request_hash,64))
$$;

select ok(not has_table_privilege('service_role','private.web_push_test_requests','SELECT'),'raw queue is private');
select ok(not has_function_privilege('authenticated','public.claim_current_device_test_push(text)','EXECUTE'),'clients cannot claim jobs');
select ok(not has_function_privilege('anon','public.request_current_device_test_push(uuid,uuid,uuid,integer,text,text,text,text,text)','EXECUTE'),'anonymous cannot enqueue');
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid='private.web_push_test_requests'::regclass),'queue has forced RLS');
select is(private.operation_http_route('requestCurrentDeviceTestPush')->>'commandName','web_push.test','admission linked to command receipt');
create temporary table probe_inbox_before as select count(*) as count from public.notifications;
create temporary table probe_receipt as select pg_temp.request_probe(1,201,301,'a','a','a','fixture-probe-one','d') as result;
select is((select result->>'status' from probe_receipt),'queued','current device accepted once');
select is((select array_agg(k order by k) from probe_receipt, lateral jsonb_object_keys(result) k),
  array['id','requestedAt','status'],'no subscription secrets in result');
select is(pg_temp.request_probe(1,201,301,'a','a','a','fixture-probe-one','d'),(select result from probe_receipt),'same key replays the job');
select throws_ok($$select pg_temp.request_probe(1,201,301,'a','a','a','fixture-probe-one','e')$$,'P0001','IDEMPOTENCY_KEY_REUSED','changed input conflicts');
select throws_ok($$select pg_temp.request_probe(1,201,301,'a','a','a','fixture-probe-two','e')$$,'P0001','WEB_PUSH_TEST_RATE_LIMITED','consecutive new attempts share device cooldown');
select throws_ok($$select pg_temp.request_probe(1,201,302,'a','a','a','fixture-probe-other','e')$$,'P0001','WEB_PUSH_SUBSCRIPTION_NOT_FOUND','second device ID is insufficient');
select throws_ok($$select pg_temp.request_probe(1,201,301,'a','a','e','fixture-probe-material','e')$$,'P0001','WEB_PUSH_SUBSCRIPTION_NOT_FOUND','device material must match');
select throws_ok($$select pg_temp.request_probe(2,203,301,'c','a','a','fixture-probe-cross','e')$$,'P0001','WEB_PUSH_SUBSCRIPTION_NOT_FOUND','other account cannot select a device');
select throws_ok($$select pg_temp.request_probe(3,204,301,'a','a','a','fixture-probe-admin','e')$$,'P0001','WEB_PUSH_ACCESS_REQUIRED','test requires an eligible maid');
select throws_ok($$select pg_temp.request_probe(1,201,301,'a','a','a','fixture-probe-stale','e',2)$$,'P0001','WEB_PUSH_STALE_VERSION','stale registration version rejected');

create temporary table probe_claim as select public.claim_current_device_test_push(repeat('f',64)) as job;
select is((select job->>'id' from probe_claim),(select result->>'id' from probe_receipt),'worker claims exact job');
select is(public.claim_current_device_test_push(repeat('e',64)),'{}'::jsonb,'second worker cannot claim the same job');
select ok(public.permit_current_device_test_push((select (job->>'id')::uuid from probe_claim),repeat('f',64),pg_temp.probe_id(201),null),'worker permit checks live device before send');
select ok(not public.permit_current_device_test_push((select (job->>'id')::uuid from probe_claim),repeat('f',64),pg_temp.probe_id(201),null),'second permit cannot authorize another send');
select ok(public.settle_current_device_test_push((select (job->>'id')::uuid from probe_claim),repeat('f',64),'provider_accepted'),'synthetic supplier acceptance is settled');
select is(pg_temp.request_probe(1,201,301,'a','a','a','fixture-probe-one','d')->>'status','provider_accepted','receipt returns supplier acceptance on retry');
select is((select count(*) from private.web_push_test_requests where profile_id=pg_temp.probe_id(1)),1::bigint,'single job after retries');

-- The actual single-use send permit distinguishes certain non-send from a lost supplier response.
select is(private.web_push_test_result(jsonb_populate_record(null::private.web_push_test_requests,
  jsonb_build_object('status','processing','claimed_at',clock_timestamp()-interval '2 minutes')))->>'status',
  'provider_failed','abandoned claim before provider permission was not sent');
select is(private.web_push_test_result(jsonb_populate_record(null::private.web_push_test_requests,
  jsonb_build_object('status','processing','claimed_at',clock_timestamp()-interval '2 minutes','permitted_at',clock_timestamp()-interval '2 minutes')))->>'status',
  'outcome_unknown','lost response after provider permission is indeterminate');

-- A deployment configured to require admission must fail closed if its control row is absent.
select pg_temp.request_probe(1,202,302,'b','b','b','fixture-probe-required','a');
create temporary table required_claim as select public.claim_current_device_test_push(repeat('b',64)) as job;
select ok(not public.permit_current_device_test_push((select (job->>'id')::uuid from required_claim),repeat('b',64),pg_temp.probe_id(202),'synthetic-target'),'missing required control prevents provider call');
select is(pg_temp.request_probe(1,202,302,'b','b','b','fixture-probe-required','a')->>'status','provider_failed','required admission failure returns a definitive non-send');

-- Revocation between enqueue and provider permit invalidates the exact target.
select pg_temp.request_probe(2,203,303,'c','c','c','fixture-probe-revoked','f');
create temporary table revoked_claim as select public.claim_current_device_test_push(repeat('c',64)) as job;
update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id=pg_temp.probe_id(203);
select ok(not public.permit_current_device_test_push((select (job->>'id')::uuid from revoked_claim),repeat('c',64),pg_temp.probe_id(203),'synthetic-target'),'expired session stops pending send');
select throws_ok($$select pg_temp.request_probe(2,203,303,'c','c','c','fixture-probe-revoked','f')$$,'P0001','WEB_PUSH_SESSION_REVOKED','replay revalidates session');
select is((select count(*) from public.notifications),(select count from probe_inbox_before),'business inbox remains unchanged');
select * from finish();
rollback;
