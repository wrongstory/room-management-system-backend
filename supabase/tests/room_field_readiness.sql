-- Synthetic fixture only. Prepared for a separately approved isolated DB run.
-- Source/parser verification does not execute this file or prove SQL runtime behavior.
begin;
\ir room_pin_fixture.psql
select no_plan();
create function pg_temp.fid(n integer) returns uuid language sql immutable as $$
  select ('b8140000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id) values(pg_temp.fid(101)),(pg_temp.fid(102));
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,login_id,login_id_normalized,
  login_sequence,role,status,must_change_password)
values(pg_temp.fid(1),pg_temp.fid(101),'field-admin','field-admin','field-admin','field-admin',0,'admin','active',false),
  (pg_temp.fid(2),pg_temp.fid(102),'field-maid','field-maid','field-maid','field-maid',0,'maid','active',false);
insert into auth.sessions(id,user_id) values(pg_temp.fid(201),pg_temp.fid(101)),(pg_temp.fid(202),pg_temp.fid(102));
insert into public.rooms(id,room_number,room_type_id,elevator_zone,data_status)
select pg_temp.fid(n),(9800+n)::text,t.id,'A','verified'
from public.room_types t cross join generate_series(10,12) n where t.code='premium';
select pg_temp.install_room_pin_fixture(pg_temp.fid(n),pg_temp.fid(1)) from generate_series(10,12) n;
-- Make both recorded-time and effective-time reads deterministic inside the transaction.
create function pg_temp.record_pin(n integer,p_status text,p_reason text,p_order integer)
returns void language sql as $$
  insert into public.room_pin_sync_events(room_id,sync_status,pin_version,reason_code,actor_profile_id,effective_at,recorded_at)
  select pg_temp.fid(n),p_status,1,p_reason,pg_temp.fid(1),at_time,at_time
  from (select transaction_timestamp()-make_interval(secs=>4-p_order) as at_time) event_time
$$;
select pg_temp.record_pin(n,'verified','SYNTHETIC_FIXTURE',1) from generate_series(10,12) n;
insert into public.cleaning_template_versions(room_type_id,cleaning_kind,version,status,duration_minutes,photo_slots,published_at,created_by)
select id,'additional',814,'published',30,private.flat_cleaning_photo_slots(),clock_timestamp(),pg_temp.fid(1)
from public.room_types where code='premium';

create function pg_temp.version(n integer) returns bigint language sql stable as $$
  select state_version from public.rooms where id=pg_temp.fid(n)
$$;
create function pg_temp.resolution(n integer) returns jsonb language sql as $$
  select public.get_room_readiness_resolution(pg_temp.fid(1),pg_temp.fid(201),pg_temp.fid(n))
$$;
create function pg_temp.board(n integer) returns jsonb language sql as $$
  select value from public.get_room_board_arrival_projection(pg_temp.fid(1),pg_temp.fid(201),null,pg_temp.fid(n)) value
$$;
create function pg_temp.confirm(n integer,v bigint,k text,actor integer default 1) returns jsonb language sql as $$
  select public.confirm_room_field_readiness(pg_temp.fid(actor),pg_temp.fid(200+actor),pg_temp.fid(n),v,true,k,repeat('b',64))
$$;

-- Reproduce unfinished old physical work, then close only its workflow through
-- the supported audited correction. No fake submission or approval is inserted.
select public.create_manual_cleaning_request(pg_temp.fid(1),pg_temp.fid(100+n),pg_temp.fid(n),null,'additional',
  (clock_timestamp() at time zone 'Asia/Seoul')::date,clock_timestamp(),clock_timestamp()+interval '30 minutes',
  pg_temp.version(n),'SYNTHETIC_FIELD_TEST','field-request-'||n,repeat('1',64)) from generate_series(10,11) n;
update public.cleaning_targets set assignment_version=2,status='notified'
where id in(pg_temp.fid(110),pg_temp.fid(111));
insert into public.cleaning_assignments(id,cleaning_target_id,maid_profile_id,sequence_number,revision,notified_at,changed_by)
select pg_temp.fid(300+n),pg_temp.fid(100+n),pg_temp.fid(2),n,2,clock_timestamp(),pg_temp.fid(1) from generate_series(10,11) n;
insert into public.cleaning_attempts(id,cleaning_target_id,assignment_id,maid_profile_id,attempt_number,status,assignment_revision,template_snapshot,room_snapshot)
select pg_temp.fid(400+n),t.id,pg_temp.fid(300+n),pg_temp.fid(2),1,'scheduled',2,t.template_snapshot,
  t.room_type_snapshot||jsonb_build_object('roomId',t.room_id)
from generate_series(10,11) n join public.cleaning_targets t on t.id=pg_temp.fid(100+n);
-- One maid can complete work in both rooms, one attempt at a time.
do $physical_work$
declare n integer; completed_at timestamptz;
begin
  for n in 10..11 loop
    update public.cleaning_attempts
    set status='in_progress',execution_version=execution_version+1,started_at=clock_timestamp()
    where id=pg_temp.fid(400+n);
    update public.cleaning_targets set status='in_progress' where id=pg_temp.fid(100+n);
    completed_at:=clock_timestamp();
    update public.cleaning_attempts
    set status='field_completed',execution_version=execution_version+1,
      field_completed_at=completed_at,ended_at=completed_at
    where id=pg_temp.fid(400+n);
  end loop;
end
$physical_work$;
do $$ declare n integer; p jsonb; begin
  for n in 10..11 loop
    p:=public.preview_room_ready_correction(pg_temp.fid(1),pg_temp.fid(201),pg_temp.fid(n));
    perform public.apply_room_ready_correction(pg_temp.fid(1),pg_temp.fid(201),pg_temp.fid(n),
      (p->>'roomStateVersion')::bigint,p->>'impactFingerprint',(p->>'evaluatedAt')::timestamptz,(p->>'expiresAt')::timestamptz,
      true,true,false,'ADMIN_ROOM_READY_CORRECTION','field-close-'||n,repeat('c',64));
  end loop;
end $$;
create temp table field_history as select
  (select jsonb_agg(to_jsonb(t) order by id) from public.cleaning_targets t where id in(pg_temp.fid(110),pg_temp.fid(111))) targets,
  (select jsonb_agg(to_jsonb(a) order by id) from public.cleaning_assignments a where id in(pg_temp.fid(310),pg_temp.fid(311))) assignments,
  (select jsonb_agg(to_jsonb(a) order by id) from public.cleaning_attempts a where id in(pg_temp.fid(410),pg_temp.fid(411))) attempts,
  (select count(*) from public.cleaning_submissions) submissions,
  (select count(*) from public.inspection_decisions) inspections,
  (select count(*) from public.earnings) earnings;
select is(pg_temp.resolution(10)->>'initialReadinessStatus','NOT_APPLICABLE','cancelled field completion remains outside initial confirmation');
select is(pg_temp.resolution(10)->>'fieldReadinessStatus','NEEDS_CONFIRMATION','exact correction history exposes new current observation');
select is(pg_temp.resolution(10)->'allowedActions','["CONFIRM_FIELD_READINESS","CREATE_ADDITIONAL_CLEANING_REQUEST"]'::jsonb,
  'administrator may choose field observation or a real additional cleaning request');
select is(pg_temp.resolution(10)->'activeCleaningTargetIds','[]'::jsonb,'cancelled target is not offered as active work');
select is(pg_temp.board(10)->>'cleaning_required','false','current cleaning work is separate from cleanliness evidence');
select is(pg_temp.board(10)->>'allocation_ready','false','historical field completion alone never certifies ready');
select throws_ok($$select public.confirm_room_initial_readiness(pg_temp.fid(1),pg_temp.fid(201),pg_temp.fid(10),
  pg_temp.version(10),true,'field-wrong-initial',repeat('e',64))$$,null,'ROOM_INITIAL_READINESS_NOT_ELIGIBLE',
  'old initial-readiness command remains ineligible');
select throws_ok($$select pg_temp.confirm(12,pg_temp.version(12),'field-unnecessary')$$,null,'ROOM_FIELD_READINESS_NOT_ELIGIBLE',
  'never-used room cannot manufacture a historical recovery observation');
select throws_ok($$select pg_temp.confirm(10,pg_temp.version(10),'field-maid',2)$$,'42501','ADMIN_REQUIRED','maid cannot certify room readiness');
select throws_ok($$select pg_temp.confirm(10,pg_temp.version(10)-1,'field-stale')$$,'40001','STALE_VERSION','stale room version is rejected');

insert into public.room_operation_blocks(id,room_id,reason_code,starts_at,created_by)
values(pg_temp.fid(501),pg_temp.fid(10),'SYNTHETIC_BLOCK',clock_timestamp()-interval '1 minute',pg_temp.fid(1));
select ok(not ((pg_temp.resolution(10)->'allowedActions') ? 'CONFIRM_FIELD_READINESS'),'current operational block removes confirmation action');
select throws_ok($$select pg_temp.confirm(10,pg_temp.version(10),'field-blocked')$$,null,'ROOM_FIELD_READINESS_BLOCKED',
  'command rechecks current blockers independently of a prior resolution read');
update public.room_operation_blocks set released_at=clock_timestamp(),released_by=pg_temp.fid(1),release_reason_code='SYNTHETIC_RELEASE',version=version+1
where id=pg_temp.fid(501);
select pg_temp.record_pin(10,'mismatch','SYNTHETIC_PIN_MISMATCH',2);
select ok((pg_temp.resolution(10)->'allowedActions') ? 'CONFIRM_FIELD_READINESS',
  'PIN readiness is independent of recording the current cleanliness observation');
create temp table field_receipt as select pg_temp.version(10) version;
alter table field_receipt add column response jsonb;
update field_receipt set response=pg_temp.confirm(10,version,'field-confirmed');
select pg_temp.confirm(11,pg_temp.version(11),'field-second-room');
select is((select pg_temp.confirm(10,version,'field-confirmed') from field_receipt),(select response from field_receipt),
  'confirmation retry replays the original receipt despite the incremented version');
select is((select count(*) from public.audit_events where entity_id=pg_temp.fid(10) and event_type='room.field_readiness_confirmed'),1::bigint,
  'one attributable observation is recorded');
select is(pg_temp.resolution(10)->>'initialReadinessStatus','NOT_APPLICABLE','initial state is not relabelled by field confirmation');
select is(pg_temp.resolution(10)->>'fieldReadinessStatus','CONFIRMED','new observation is exposed independently');
-- A vacant room without an arriving reservation shows the independent PIN warning.
select is(pg_temp.board(10)->>'pin_sync_status','mismatch','field confirmation preserves the vacant-room PIN status');
select ok((pg_temp.board(10)->'detail_condition_codes') ? 'PIN_SYNC_WARNING',
  'the vacant room continues to show its PIN warning without an arriving reservation');
select ok((pg_temp.resolution(10)->'readinessReasonCodes') ? 'PIN_MISMATCH',
  'field resolution continues to report the PIN mismatch after cleanliness confirmation');
select pg_temp.record_pin(10,'verified','SYNTHETIC_PIN_VERIFIED',3);
select is(pg_temp.board(10)->>'allocation_ready','true','current observation resolves only cleanliness readiness');
select is((select inspection_ready from private.room_cleanliness_state(pg_temp.fid(10),clock_timestamp())),false,
  'the observation is never an inspection approval');
select ok((select targets=(select jsonb_agg(to_jsonb(t) order by id) from public.cleaning_targets t where id in(pg_temp.fid(110),pg_temp.fid(111)))
  and assignments=(select jsonb_agg(to_jsonb(a) order by id) from public.cleaning_assignments a where id in(pg_temp.fid(310),pg_temp.fid(311)))
  and attempts=(select jsonb_agg(to_jsonb(a) order by id) from public.cleaning_attempts a where id in(pg_temp.fid(410),pg_temp.fid(411)))
  and submissions=(select count(*) from public.cleaning_submissions)
  and inspections=(select count(*) from public.inspection_decisions)
  and earnings=(select count(*) from public.earnings) from field_history),
  'cancelled work assignment submission inspection and earnings histories are preserved');
select is(public.list_room_events(pg_temp.fid(1),pg_temp.fid(201),pg_temp.fid(10),30)->'items'->0->>'eventType',
  'room.field_readiness_confirmed','current observation appears in the room timeline');
select is((select array_agg(k order by k) from jsonb_object_keys(public.list_room_events(pg_temp.fid(1),pg_temp.fid(201),pg_temp.fid(10),30)->'items'->0->'summary') k),
  array['confirmedAt','roomStateVersion'],'timeline hides the private correction snapshot');

-- Real new work is exposed as its own target. The prior cancelled target stays cancelled.
select public.create_manual_cleaning_request(pg_temp.fid(1),pg_temp.fid(610),pg_temp.fid(10),null,'additional',
  (clock_timestamp() at time zone 'Asia/Seoul')::date,clock_timestamp(),clock_timestamp()+interval '30 minutes',
  pg_temp.version(10),'SYNTHETIC_FIELD_TEST','field-new-cleaning',repeat('2',64));
select ok((pg_temp.resolution(10)->'activeCleaningTargetIds') @> jsonb_build_array(pg_temp.fid(610)),
  'additional cleaning has an actionable new target');
select is(pg_temp.resolution(10)->'allowedActions','["PROCESS_ACTIVE_CLEANING"]'::jsonb,'active cleaning must follow normal execution and inspection');
select ok(pg_temp.board(10) @> '{"allocation_ready":false,"readiness_reason_codes":["CLEANING_REQUIRED"]}'::jsonb,
  'a previous confirmation cannot make new cleaning disappear from the board');
select throws_ok($$select pg_temp.confirm(10,pg_temp.version(10),'field-bypass-new-cleaning')$$,null,'ROOM_FIELD_READINESS_NOT_ELIGIBLE',
  'field confirmation cannot bypass a new cleaning workflow');

-- Independent synthetic actual entry. Merely booking future dates is not use.
select public.create_reservation_v2(pg_temp.fid(1),pg_temp.fid(711),pg_temp.fid(11),'long_stay',
  date_trunc('minute',clock_timestamp()),null,1,null,pg_temp.version(11),'field-next-use',repeat('3',64));
select is(pg_temp.resolution(11)->>'fieldReadinessStatus','CONFIRMED','unentered reservation does not consume the observation');
select pg_temp.record_pin(11,'mismatch','SYNTHETIC_ARRIVAL_PIN_MISMATCH',2);
select is(pg_temp.board(11) #>> '{arrival,checkInReady}','false',
  'confirmed cleanliness cannot make the arriving reservation eligible with a PIN mismatch');
select is(pg_temp.board(11) #> '{arrival,reasonCodes}','["PIN_MISMATCH"]'::jsonb,
  'the arrival projection reports the exact independent PIN blocker');
select pg_temp.record_pin(11,'verified','SYNTHETIC_ARRIVAL_PIN_VERIFIED',3);
select is(pg_temp.board(11) #>> '{arrival,checkInReady}','true',
  'the arriving reservation becomes ready after the PIN is verified');
-- #713 Use the non-board readiness path as the oracle for this due arrival.
-- Both reads share one statement clock, including evaluated_at and PIN events.
select is(pg_temp.board(11),(
  select to_jsonb(b) || jsonb_build_object(
    'initial_readiness_status','NOT_APPLICABLE','allocation_ready',true,'readiness_status','READY',
    'readiness_reason_codes',coalesce(to_jsonb(b.readiness_reason_codes),'[]'::jsonb)
      || to_jsonb(private.reservation_auto_arrival_review_reasons(r.id,b.evaluated_at)),
    'arrival',jsonb_build_object('status','CHECKIN_PENDING','checkInReady',true,
      'reasonCodes',private.room_block_reason_codes(b.id,b.evaluated_at,true,true,r.id)
        || private.reservation_auto_arrival_review_reasons(r.id,b.evaluated_at),
      'actualCheckInAt',null,'recordedAt',r.created_at,'actualCheckInSource',null,'actualCheckInRecordedAt',null))
  from public.get_room_board_projection(pg_temp.fid(1),pg_temp.fid(201),null,pg_temp.fid(11)) b
  join public.reservations r on r.id=b.display_reservation_id and r.id=pg_temp.fid(711)
), 'confirmed field evidence preserves the entire due-arrival payload and scheduler reasons');
select is((
  select jsonb_agg(card.value order by card.ord)
  from public.get_room_board_arrival_projection(pg_temp.fid(1),pg_temp.fid(201),null,null)
    with ordinality card(value,ord)
  where card.value->>'id' in (pg_temp.fid(10)::text,pg_temp.fid(11)::text,pg_temp.fid(12)::text)
),jsonb_build_array(pg_temp.board(10),pg_temp.board(11),pg_temp.board(12)),
  'new cleaning, confirmed arrival and first-use vacancy keep their own complete detail payloads');
update public.reservations set actual_check_in_at=clock_timestamp() where id=pg_temp.fid(711);
select is(private.room_field_readiness_confirmed(pg_temp.fid(11),clock_timestamp()),false,'next actual use invalidates the prior observation');
select throws_ok($$select pg_temp.confirm(11,pg_temp.version(11),'field-reuse-proof')$$,null,'ROOM_FIELD_READINESS_NOT_ELIGIBLE',
  'old correction cannot be reconfirmed after new actual use');
select ok(not has_function_privilege('authenticated','public.confirm_room_field_readiness(uuid,uuid,uuid,bigint,boolean,text,text)','EXECUTE'),
  'ordinary API users cannot bypass the service-only command boundary');
select ok(not has_function_privilege('service_role','private.room_field_readiness_evidence(uuid,timestamptz)','EXECUTE'),
  'private correction evidence is not an RPC surface');
select ok(not has_function_privilege(actor,helper,'EXECUTE'),actor::text||' cannot inject state into '||helper)
from (values ('anon'::name),('authenticated'),('service_role')) roles(actor)
cross join (values
  ('private.room_field_readiness_evidence_from_state(uuid,timestamptz,text,boolean,boolean)'),
  ('private.room_readiness_reasons_with_cleanliness(uuid,timestamptz,uuid,text[],boolean,uuid,timestamptz)')
) helpers(helper);
select * from finish();
rollback;
