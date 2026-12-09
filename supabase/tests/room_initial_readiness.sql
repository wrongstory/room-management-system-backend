-- #678: synthetic operational commands in an isolated release DB only.
begin;
\ir room_pin_fixture.psql
select no_plan();

create function pg_temp.fixture_id(n integer) returns uuid language sql immutable as $$
  select ('b6780000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
insert into auth.users(id) values (pg_temp.fixture_id(101)), (pg_temp.fixture_id(102));
insert into public.profiles(id, auth_user_id, display_name, display_name_normalized, login_id,
  login_id_normalized, login_sequence, role, status, must_change_password)
values (pg_temp.fixture_id(1),pg_temp.fixture_id(101),'준비 관리자','준비 관리자','ready-admin','ready-admin',0,'admin','active',false),
  (pg_temp.fixture_id(2),pg_temp.fixture_id(102),'준비 메이드','준비 메이드','ready-maid','ready-maid',0,'maid','active',false);
insert into auth.sessions(id,user_id)
values (pg_temp.fixture_id(201),pg_temp.fixture_id(101)), (pg_temp.fixture_id(202),pg_temp.fixture_id(102));
insert into public.rooms(id,room_number,room_type_id,elevator_zone,data_status)
select pg_temp.fixture_id(10+n), (9678+n)::text, t.id, 'A','verified'
from public.room_types t cross join generate_series(0,4) n where t.code='premium';
select pg_temp.install_room_pin_fixture(pg_temp.fixture_id(10+n),pg_temp.fixture_id(1))
from generate_series(0,4) n;
insert into public.room_pin_sync_events(room_id,sync_status,pin_version,reason_code,actor_profile_id,effective_at)
select pg_temp.fixture_id(10+n),'verified',1,'SYNTHETIC_FIXTURE',pg_temp.fixture_id(1),clock_timestamp()
from generate_series(0,4) n;
insert into public.cleaning_template_versions(room_type_id,cleaning_kind,version,status,duration_minutes,
  photo_slots,published_at,created_by)
select id,'checkout',678,'published',null,private.flat_cleaning_photo_slots(),clock_timestamp(),pg_temp.fixture_id(1)
from public.room_types where code='premium';

create function pg_temp.room_version(n integer) returns bigint language sql stable as $$
  select state_version from public.rooms where id=pg_temp.fixture_id(n)
$$;
create function pg_temp.board(n integer) returns jsonb language sql stable as $$
  select value from public.get_room_board_arrival_projection(
    pg_temp.fixture_id(1),pg_temp.fixture_id(201),null,pg_temp.fixture_id(n)) value
$$;
create function pg_temp.book(room_no integer, booking integer, starts timestamptz, ends timestamptz)
returns jsonb language sql as $$
  select public.create_reservation_v2(pg_temp.fixture_id(1),pg_temp.fixture_id(booking),pg_temp.fixture_id(room_no),
    case when ends is null then 'long_stay' else 'standard' end,starts,ends,2,null,
    pg_temp.room_version(room_no),'ready-book-' || booking,repeat('a',64))
$$;
create function pg_temp.confirm(room_no integer,v bigint,k text,actor integer default 1) returns jsonb language sql as $$
  select public.confirm_room_initial_readiness(pg_temp.fixture_id(actor),pg_temp.fixture_id(200+actor),
    pg_temp.fixture_id(room_no),v,true,k,repeat('b',64))
$$;
create function pg_temp.checkout(booking integer,k text,at_time timestamptz default clock_timestamp())
returns jsonb language sql as $$
  select public.manual_checkout_reservation(pg_temp.fixture_id(1),r.id,r.version,'GUEST_LEFT_EARLY',
    at_time,k,repeat('c',64)) from public.reservations r where r.id=pg_temp.fixture_id(booking)
$$;
create function pg_temp.clear_unstarted_checkout(room_no integer,k text) returns jsonb language plpgsql as $$
declare p jsonb;
begin
  p:=public.preview_room_ready_correction(pg_temp.fixture_id(1),pg_temp.fixture_id(201),pg_temp.fixture_id(room_no));
  return public.apply_room_ready_correction(pg_temp.fixture_id(1),pg_temp.fixture_id(201),pg_temp.fixture_id(room_no),
    (p->>'roomStateVersion')::bigint,p->>'impactFingerprint',(p->>'evaluatedAt')::timestamptz,(p->>'expiresAt')::timestamptz,
    true,true,false,'ADMIN_ROOM_READY_CORRECTION',k,repeat('d',64));
end $$;

create temp table first_ready_counters as select
  (select count(*) from public.cleaning_attempts) attempts, (select count(*) from public.cleaning_submissions) submissions,
  (select count(*) from public.inspection_decisions) inspections,(select count(*) from public.earnings) earnings;
select is(pg_temp.board(10)->>'initial_readiness_status','FIRST_USE_READY','unused verified room needs no synthetic inspection');
select is(pg_temp.board(10)->>'allocation_ready','true','unused vacant room is ready on the board');
select pg_temp.book(10,40,date_trunc('minute',now())-interval '5 minutes',null);
select is(pg_temp.board(10)#>>'{arrival,checkInReady}','true','late first booking uses fresh-room readiness');
select is(pg_temp.board(10)#>>'{arrival,status}','CHECKIN_PENDING','reservation read does not manufacture check-in');

-- A blocker introduced after registration is still checked by both reads and the transition.
insert into public.room_operation_blocks(id,room_id,reason_code,starts_at,created_by)
values (pg_temp.fixture_id(301),pg_temp.fixture_id(10),'SYNTHETIC_BLOCK',now()-interval '1 minute',pg_temp.fixture_id(1));
select ok(pg_temp.board(10)#>'{arrival,reasonCodes}' @> '["OPERATION_BLOCKED"]'::jsonb,'first-use exception cannot erase an operational block');
select public.process_due_reservation_transitions(pg_temp.fixture_id(1),clock_timestamp(),'initial-ready-blocked',repeat('e',64));
select ok((select actual_check_in_at is null from public.reservations where id=pg_temp.fixture_id(40)),'blocked booking remains pending');
update public.room_operation_blocks set released_at=clock_timestamp(),released_by=pg_temp.fixture_id(1),
  release_reason_code='SYNTHETIC_RELEASED',version=version+1 where id=pg_temp.fixture_id(301);
select public.process_due_reservation_transitions(pg_temp.fixture_id(1),now()-interval '3 minutes','initial-ready-first',repeat('e',64));
select public.process_due_reservation_transitions(pg_temp.fixture_id(1),clock_timestamp(),'initial-ready-first-again',repeat('f',64));
select is((select count(*) from public.room_occupancy_events where reservation_id=pg_temp.fixture_id(40)
  and event_type='scheduled_check_in'),1::bigint,'scheduler advances the first stay exactly once');
select is(pg_temp.board(10)->>'initial_readiness_status','NOT_APPLICABLE','occupied room cannot use the no-cleaning confirmation');

select pg_temp.checkout(40,'initial-ready-first-checkout',now()-interval '2 minutes');
select ok(not (pg_temp.board(10)->>'allocation_ready')::boolean,'outstanding checkout is not an initial ready room');
select throws_ok($$select pg_temp.confirm(10,pg_temp.room_version(10),'ready-open-checkout')$$,
  null,'ROOM_INITIAL_READINESS_NOT_ELIGIBLE','admin cannot bypass pending checkout cleaning');
select pg_temp.clear_unstarted_checkout(10,'initial-ready-clear-checkout');
select is(pg_temp.board(10)->>'initial_readiness_status','NEEDS_CONFIRMATION',
  'previously occupied vacant room with no work history needs explicit confirmation');
select is(pg_temp.board(10)->>'allocation_ready','false','vacant board and actual check-in both wait for explicit confirmation');

select pg_temp.book(10,41,date_trunc('minute',now()),null);
select ok(pg_temp.board(10)#>'{arrival,reasonCodes}' @> '["CLEANING_REQUIRED"]'::jsonb,
  'late booking of used room still waits for admin');
select throws_ok($$select pg_temp.confirm(10,pg_temp.room_version(10),'ready-maid',2)$$,
  '42501','ADMIN_REQUIRED','maid cannot approve readiness');
select throws_ok($$select pg_temp.confirm(10,pg_temp.room_version(10)-1,'ready-stale')$$,
  '40001','STALE_VERSION','admin cannot confirm an old room version');
create temp table confirmation as select pg_temp.room_version(10) as version;
alter table confirmation add column response jsonb;
update confirmation set response=pg_temp.confirm(10,version,'ready-explicit');
select is((select pg_temp.confirm(10,version,'ready-explicit') from confirmation),
  (select response from confirmation),'same confirmation replays the original receipt');
select is(pg_temp.board(10)->>'initial_readiness_status','CONFIRMED','manual confirmation is observable independently of inspection');
select is(pg_temp.board(10)#>>'{arrival,checkInReady}','true','pending reservation can check in now, after the scheduled time');
select public.process_due_reservation_transitions(pg_temp.fixture_id(1),clock_timestamp(),'initial-ready-second',repeat('f',64));
select is((select count(*) from public.room_occupancy_events where reservation_id=pg_temp.fixture_id(41)
  and event_type='scheduled_check_in'),1::bigint,'normal check-in consumes the manual confirmation');
select pg_temp.checkout(41,'initial-ready-second-checkout');
select pg_temp.clear_unstarted_checkout(10,'initial-ready-second-clear');
select is(pg_temp.board(10)->>'initial_readiness_status','NEEDS_CONFIRMATION','old proof is not reusable after a new stay');

-- A future planned checkout exists as soon as a bounded reservation is created.
-- It is a scheduling record, not evidence that the room has been used or cleaned.
select pg_temp.book(11,42,date_trunc('minute',now())+interval '2 days',date_trunc('minute',now())+interval '3 days');
select is(pg_temp.board(11)->>'initial_readiness_status','FIRST_USE_READY','future booking and planned checkout do not consume first use');
select public.cancel_reservation(pg_temp.fixture_id(1),pg_temp.fixture_id(42),
  (select version from public.reservations where id=pg_temp.fixture_id(42)),
  'GUEST_CANCELLED','initial-ready-cancel',repeat('1',64));
select pg_temp.book(11,43,date_trunc('minute',now())-interval '5 minutes',null);
select is(pg_temp.board(11)#>>'{arrival,checkInReady}','true','cancelled booking leaves first use available to its replacement');

select ok((select (select count(*) from public.cleaning_attempts)=attempts
  and (select count(*) from public.cleaning_submissions)=submissions
  and (select count(*) from public.inspection_decisions)=inspections
  and (select count(*) from public.earnings)=earnings from first_ready_counters),
  'readiness confirmation and first admission fabricate no work, inspection, or earnings');

-- Independent, fully linked synthetic work histories. Advance only the fixture
-- chronology; the registration/read commands always see the actual server clock.
create function pg_temp.inspected(room_no integer,n integer,kind public.cleaning_kind,
    outcome text, at_time timestamptz,booking integer default null)
returns void language plpgsql as $$
declare service_day date:=(at_time at time zone 'Asia/Seoul')::date;
begin
  insert into public.cleaning_targets(id,room_id,reservation_id,cleaning_kind,source,source_key,
    original_service_date,effective_service_date,available_from,due_at,status,room_type_snapshot,
    fee_snapshot,template_snapshot,created_by)
  values(pg_temp.fixture_id(1000+n),pg_temp.fixture_id(room_no),pg_temp.fixture_id(booking),kind,
    case when kind='stayover' then 'stayover_request' else 'manual_room_request' end,'inspected-'||n,
    service_day,service_day,at_time-interval '2 minutes',at_time+interval '1 minute',
    outcome::public.cleaning_target_status,'{}',12000,'{}',pg_temp.fixture_id(1));
  insert into public.cleaning_assignments(id,cleaning_target_id,maid_profile_id,service_date,sequence_number,
    revision,is_current,notified_at,changed_by)
  values(pg_temp.fixture_id(2000+n),pg_temp.fixture_id(1000+n),pg_temp.fixture_id(2),service_day,
    n+1,1,true,at_time-interval '2 minutes',pg_temp.fixture_id(1));
  insert into public.cleaning_attempts(id,cleaning_target_id,assignment_id,maid_profile_id,attempt_number,
    status,assignment_revision,started_at,field_completed_at,ended_at,template_snapshot,room_snapshot)
  values(pg_temp.fixture_id(3000+n),pg_temp.fixture_id(1000+n),pg_temp.fixture_id(2000+n),pg_temp.fixture_id(2),
    1,outcome::public.attempt_status,1,at_time-interval '1 minute',at_time,at_time,'{}','{}');
  insert into public.cleaning_submissions(id,cleaning_attempt_id,client_submission_id,version,status,
    photo_manifest,submitted_by,submitted_at)
  values(pg_temp.fixture_id(4000+n),pg_temp.fixture_id(3000+n),pg_temp.fixture_id(5000+n),1,
    outcome::public.submission_status,'{}',pg_temp.fixture_id(2),at_time);
  insert into public.inspection_decisions(id,submission_id,decision,reason_code,decided_by,decided_at)
  values(pg_temp.fixture_id(6000+n),pg_temp.fixture_id(4000+n),outcome,
    case when outcome='approved' then 'QUALITY_OK' else 'QUALITY_REWORK' end,pg_temp.fixture_id(1),at_time);
end $$;
select pg_temp.inspected(12,1,'additional','approved',now()-interval '60 minutes');
select pg_temp.inspected(12,2,'additional','approved',now()-interval '50 minutes');
select pg_temp.book(12,44,date_trunc('minute',now())-interval '35 minutes',null);
select is(pg_temp.board(12)#>>'{arrival,checkInReady}','true','valid work preceding registration can prepare a later-created booking');
select public.process_due_reservation_transitions(pg_temp.fixture_id(1),now()-interval '30 minutes','inspected-use',repeat('3',64));
select is((select count(*) from private.preparation_proof_usages where reservation_id=pg_temp.fixture_id(44)
  and approved_submission_id=pg_temp.fixture_id(4002)),1::bigint,'actual admission consumes the latest qualifying approval once');
select pg_temp.checkout(44,'inspected-checkout',now()-interval '25 minutes');
select pg_temp.clear_unstarted_checkout(12,'inspected-clear-checkout');
select pg_temp.book(12,45,date_trunc('minute',now()),null);
select is(pg_temp.board(12)#>>'{arrival,checkInReady}','false','two earlier approvals cannot pay for a later stay');
select throws_ok($$select pg_temp.confirm(12,pg_temp.room_version(12),'ready-has-physical-work')$$,
  null,'ROOM_INITIAL_READINESS_NOT_ELIGIBLE','admin exception cannot replace real cleaning for rooms with work history');
select pg_temp.inspected(12,4,'stayover','approved',now()-interval '27 minutes',44);
select is(pg_temp.board(12)#>>'{arrival,checkInReady}','false','stayover approval is not turnover proof');
select pg_temp.inspected(12,3,'additional','rejected',now()-interval '18 minutes');
select is(pg_temp.board(12)#>>'{arrival,checkInReady}','false','rejected physical work is not valid proof');
select pg_temp.inspected(12,5,'additional','approved',now()-interval '10 minutes');
select is(pg_temp.board(12)#>>'{arrival,checkInReady}','true','fresh approved work after last use restores admission');

-- Moving during a real stay is an occupancy event for the destination even
-- though the original reservation is still held against the source room.
select pg_temp.book(13,46,date_trunc('minute',now())-interval '5 minutes',
  date_trunc('minute',now())+interval '2 days');
select public.process_due_reservation_transitions(pg_temp.fixture_id(1),clock_timestamp(),'move-source-checkin',repeat('4',64));
create temp table initial_ready_move as
select public.preview_reservation_room_move(pg_temp.fixture_id(1),r.id,pg_temp.fixture_id(14),r.version,
  pg_temp.room_version(13),pg_temp.room_version(14),clock_timestamp()+interval '15 minutes','ROOM_UNAVAILABLE') p
from public.reservations r where r.id=pg_temp.fixture_id(46);
select public.commit_reservation_room_move(pg_temp.fixture_id(1),pg_temp.fixture_id(46),pg_temp.fixture_id(14),
  (p->>'reservationVersion')::bigint,(p->>'sourceRoomVersion')::bigint,(p->>'targetRoomVersion')::bigint,
  (p->>'evaluatedAt')::timestamptz,(p->>'expiresAt')::timestamptz,(p->>'effectiveAt')::timestamptz,
  p->>'impactFingerprint','ROOM_UNAVAILABLE','initial-ready-during-stay-move',repeat('5',64)) from initial_ready_move;
select is((select initial_readiness_status from initial_ready_move
  cross join lateral private.room_cleanliness_state(pg_temp.fixture_id(14),(p->>'effectiveAt')::timestamptz-interval '1 second')),
  'FIRST_USE_READY','future move plan alone does not count as actual use');
select is((select initial_readiness_status from initial_ready_move
  cross join lateral private.room_cleanliness_state(pg_temp.fixture_id(14),(p->>'effectiveAt')::timestamptz)),
  'NOT_APPLICABLE','destination is occupied at the move boundary without needing a room-local reservation row');
select ok(not has_function_privilege('authenticated',
  'public.confirm_room_initial_readiness(uuid,uuid,uuid,bigint,boolean,text,text)','EXECUTE'),
  'authenticated clients cannot directly execute the privileged confirmation RPC');
set constraints all immediate;
select * from finish();
rollback;
