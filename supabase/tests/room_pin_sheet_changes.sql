begin;
\ir room_pin_fixture.psql
select no_plan();

create function pg_temp.sheet_id(n integer) returns uuid language sql immutable as $$
  select ('b6830000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id) values (pg_temp.sheet_id(101)),(pg_temp.sheet_id(102));
insert into auth.sessions(id,user_id)
values (pg_temp.sheet_id(201),pg_temp.sheet_id(101)),(pg_temp.sheet_id(202),pg_temp.sheet_id(102));
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,login_id,login_id_normalized,
  login_sequence,role,status,must_change_password)
values (pg_temp.sheet_id(1),pg_temp.sheet_id(101),'Sheet change admin','sheet change admin',
    'sheet-change-admin','sheet-change-admin',0,'admin','active',false),
  (pg_temp.sheet_id(2),pg_temp.sheet_id(102),'Sheet change maid','sheet change maid',
    'sheet-change-maid','sheet-change-maid',0,'maid','active',false);
insert into public.rooms(id,room_number,room_type_id,elevator_zone,data_status)
select pg_temp.sheet_id(n),(9688+n)::text,t.id,'A','verified'
from generate_series(11,14) n cross join public.room_types t where t.code='premium';
select pg_temp.install_room_pin_fixture(pg_temp.sheet_id(n),pg_temp.sheet_id(1))
from generate_series(11,14) n;
select pg_temp.install_room_pin_fixture(pg_temp.sheet_id(11),pg_temp.sheet_id(1),2);

create function pg_temp.request_changes(key text, actor integer default 1, fence_delta bigint default 0,
  request_digest text default repeat('b',64)) returns jsonb language sql as $$
  select public.request_room_pin_sheet_changes(pg_temp.sheet_id(actor),pg_temp.sheet_id(200+actor),
    lease_fence+fence_delta,'test','local',repeat('a',64),key,request_digest)
  from private.room_pin_sheet_sync_worker_state where singleton
$$;
select is(pg_temp.request_changes('sheet-changes-empty')->>'roomCount','0','unmodified rooms create no work');
insert into private.room_pin_sheet_sync_outbox(room_id,pin_version,sync_status,reason_code,status)
values (pg_temp.sheet_id(11),1,'verified','PIN_CHANGE_CONFIRMED','pending'),
  (pg_temp.sheet_id(11),2,'verified','PIN_CHANGE_CONFIRMED','pending'),
  (pg_temp.sheet_id(13),1,'verified','PIN_CHANGE_CONFIRMED','pending'),
  (pg_temp.sheet_id(14),1,'verified','PIN_CHANGE_CONFIRMED','succeeded');
create temp table sheet_changes_before as select * from private.room_pin_sheet_sync_outbox;
create temp table sheet_changes_full_before as select * from private.room_pin_sheet_full_resync_runs;
create temp table sheet_changes_receipt as select pg_temp.request_changes('sheet-changes-valid') receipt;
select is((select receipt->>'roomCount' from sheet_changes_receipt),'2',
  'only two current unreflected versions count, despite a stale version and a settled room');
select is(pg_temp.request_changes('sheet-changes-valid'),(select receipt from sheet_changes_receipt),
  'same request replays the recorded count');
select throws_ok($$select pg_temp.request_changes('sheet-changes-valid',1,0,repeat('c',64))$$,
  '23505','IDEMPOTENCY_KEY_REUSED','a changed request cannot replay the original key');
select throws_ok($$select pg_temp.request_changes('sheet-changes-stale',1,1)$$,
  '40001','ROOM_PIN_SHEET_FULL_RESYNC_STALE','stale fence is rejected');
select throws_ok($$select pg_temp.request_changes('sheet-changes-maid',2)$$,
  '42501','ROOM_PIN_SHEET_OPERATOR_REQUIRED','maid cannot request PIN sheet updates');
select ok(not has_function_privilege('authenticated',
    'public.request_room_pin_sheet_changes(uuid,uuid,bigint,text,text,text,text,text)','EXECUTE'),
  'client role cannot invoke the operator RPC directly');
select is((select jsonb_agg(to_jsonb(o) order by id) from private.room_pin_sheet_sync_outbox o),
  (select jsonb_agg(to_jsonb(o) order by id) from sheet_changes_before o),
  'request leaves retry timing, current work and original provider state intact');
select is((select jsonb_agg(to_jsonb(r) order by id) from private.room_pin_sheet_full_resync_runs r),
  (select jsonb_agg(to_jsonb(r) order by id) from sheet_changes_full_before r),
  'request does not queue a full board write');
select * from finish();
rollback;
