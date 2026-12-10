-- Isolated synthetic acceptance fixture. Prepared only; DB execution needs approval.
begin;
select no_plan();
create function pg_temp.oid(n integer) returns uuid language sql immutable as $$
  select ('b8150000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id) values(pg_temp.oid(101)),(pg_temp.oid(102));
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,login_id,login_id_normalized,
  login_sequence,role,status,must_change_password)
values(pg_temp.oid(1),pg_temp.oid(101),'audit-admin','audit-admin','audit-admin','audit-admin',0,'admin','active',false),
  (pg_temp.oid(2),pg_temp.oid(102),'audit-maid','audit-maid','audit-maid','audit-maid',0,'maid','active',false);
insert into auth.sessions(id,user_id) values(pg_temp.oid(201),pg_temp.oid(101)),(pg_temp.oid(202),pg_temp.oid(102));
insert into public.rooms(id,room_number,room_type_id,elevator_zone,data_status)
select pg_temp.oid(10),'9815',id,'A','verified' from public.room_types where code='premium';
insert into public.cleaning_template_versions(room_type_id,cleaning_kind,version,status,duration_minutes,photo_slots,published_at,created_by)
select id,'checkout',815,'published',null,private.flat_cleaning_photo_slots(),clock_timestamp(),pg_temp.oid(1)
from public.room_types where code='premium';
select public.create_reservation_v2(pg_temp.oid(1),pg_temp.oid(20),pg_temp.oid(10),'standard',
  '2020-01-01 16:00+09','2020-01-02 11:00+09',1,null,
  (select state_version from public.rooms where id=pg_temp.oid(10)),'audited-schedule-book',repeat('a',64));
update public.reservations set actual_check_in_at='2020-01-02 07:00+09' where id=pg_temp.oid(20);
select public.manual_checkout_reservation(pg_temp.oid(1),pg_temp.oid(20),
  (select version from public.reservations where id=pg_temp.oid(20)),
  'SYNTHETIC_DEPARTURE','2020-01-02 09:00+09','audited-old-checkout',repeat('b',64));
create temp table correction_case as select r.id reservation_id,t.id target_id,
  jsonb_build_object('reservation',private.reservation_response(r),'cleaningTarget',to_jsonb(t),'checkoutObligation',to_jsonb(o)) before_state,
  null::jsonb after_state,null::jsonb snapshot,
  (select jsonb_agg(to_jsonb(s) order by revision) from public.cleaning_target_schedule_revisions s where s.cleaning_target_id=t.id) old_revisions,
  (select jsonb_agg(to_jsonb(e) order by id) from public.room_occupancy_events e where e.reservation_id=r.id) old_events
from public.reservations r join public.checkout_cleaning_obligations o on o.id=r.checkout_obligation_id
join public.cleaning_targets t on t.id=o.current_cleaning_target_id where r.id=pg_temp.oid(20);

-- Simulate the separately authorized technical repair. Keep old ledger rows and
-- write an explicit pair of immutable audit records instead of a false actor.
update public.reservations set actual_check_in_at='2020-01-01 19:00+09',actual_checkout_at='2020-01-02 09:30+09',version=version+1
where id=pg_temp.oid(20);
update public.checkout_cleaning_obligations set available_from='2020-01-02 09:30+09',version=version+1
where reservation_id=pg_temp.oid(20);
update public.cleaning_targets set available_from='2020-01-02 09:30+09',assignment_version=assignment_version+1
where id=(select target_id from correction_case);
update correction_case c set after_state=jsonb_build_object('reservation',private.reservation_response(r),
  'cleaningTarget',to_jsonb(t),'checkoutObligation',to_jsonb(o)),
  snapshot=jsonb_build_object('capturedAt',clock_timestamp(),'scheduleRevision',t.assignment_version,
    'scheduleReasonCode','OPERATOR_CONFIRMED_ACTUAL_TIMES','sourceReservationVersion',r.version,
    'plannedCheckoutAt',r.check_out_at,'actualCheckoutAt',r.actual_checkout_at,
    'plannedRoomDepartureAt',null,'actualRoomDepartureAt',null,'nextCheckInAt',null,'nextRoomArrivalAt',null,
    'nextArrivalKind',null,'isEarlyCheckIn',null,'isLateCheckout',false,'isScheduleUpdated',true,
    'sourceReservationId',r.id,'sourceRoomId',t.room_id)
from public.reservations r join public.checkout_cleaning_obligations o on o.id=r.checkout_obligation_id
join public.cleaning_targets t on t.id=o.current_cleaning_target_id where r.id=c.reservation_id;
select is((select private.assignment_departure_fact_at(t,clock_timestamp(),true)->>'actualCheckoutAt'
  from public.cleaning_targets t where t.id=(select target_id from correction_case)),null::text,
  'corrected actual time without an event or exact audit pair remains unknown');
insert into public.audit_events(actor_profile_id,actor_display_name_snapshot,event_type,entity_type,entity_id,
  effective_at,recorded_at,reason_code,before_state,after_state,idempotency_key)
select null,null,'reservation.actual_times_corrected','reservation',reservation_id,'2020-01-02 09:30+09',clock_timestamp(),
  'OPERATOR_CONFIRMED_ACTUAL_TIMES',before_state,after_state,'synthetic-audited-actual-times' from correction_case;
insert into public.audit_events(actor_profile_id,actor_display_name_snapshot,event_type,entity_type,entity_id,
  effective_at,recorded_at,reason_code,before_state,after_state,idempotency_key)
select null,null,'cleaning_target.actual_checkout_corrected','cleaning_target',target_id,'2020-01-02 09:30+09',clock_timestamp(),
  'OPERATOR_CONFIRMED_ACTUAL_TIMES',
  jsonb_build_object('target',before_state->'cleaningTarget','obligation',before_state->'checkoutObligation'),
  jsonb_build_object('target',after_state->'cleaningTarget','obligation',after_state->'checkoutObligation',
    'reservationId',reservation_id,'confirmationAuditKey','synthetic-audited-actual-times','reservationScheduleSnapshot',snapshot),
  'synthetic-audited-actual-times:cleaning' from correction_case;
select is((select (private.assignment_departure_fact_at(t,clock_timestamp(),true)->>'actualCheckoutAt')::timestamptz
  from public.cleaning_targets t where t.id=(select target_id from correction_case)),
  '2020-01-02 09:30+09'::timestamptz,'exact audit pair supplies corrected departure without rewriting occupancy events');
select ok((select private.operator_confirmed_checkout_evidence(jsonb_populate_record(null::public.cleaning_targets,
  to_jsonb(t)||jsonb_build_object('room_id',pg_temp.oid(999))),clock_timestamp()) is null
  from public.cleaning_targets t where t.id=(select target_id from correction_case)),
  'wrong room cannot reuse the correction evidence');
select ok((select private.operator_confirmed_checkout_evidence(jsonb_populate_record(null::public.cleaning_targets,
  to_jsonb(t)||jsonb_build_object('id',pg_temp.oid(999))),clock_timestamp()) is null
  from public.cleaning_targets t where t.id=(select target_id from correction_case)),
  'another cleaning target cannot reuse the original plan evidence');

update public.cleaning_targets set assignment_version=assignment_version+1,status='draft_assigned'
where id=(select target_id from correction_case);
insert into public.cleaning_assignments(id,cleaning_target_id,maid_profile_id,sequence_number,revision,changed_by)
select pg_temp.oid(30),t.id,pg_temp.oid(2),1,t.assignment_version,pg_temp.oid(1)
from public.cleaning_targets t where t.id=(select target_id from correction_case);
create function pg_temp.read_schedule(actor integer,planned boolean default false) returns jsonb language plpgsql as $$
begin
  if planned then return public.get_assignment_schedule_read_for_plan(pg_temp.oid(actor),pg_temp.oid(200+actor),
    array[pg_temp.oid(30)],true,case when actor=1 then 'admin' else 'maid' end)->0; end if;
  return public.get_assignment_schedule_read(pg_temp.oid(actor),pg_temp.oid(200+actor),array[pg_temp.oid(30)],true,
    case when actor=1 then 'admin' else 'maid' end)->0;
end $$;
select is(pg_temp.read_schedule(1)->'scheduleSnapshot',(select private.assignment_schedule_public_snapshot(snapshot) from correction_case),
  'new admin draft receives the corrected schedule with no fabricated revision author');
select is(pg_temp.read_schedule(1,true)->'scheduleSnapshot',pg_temp.read_schedule(1)->'scheduleSnapshot',
  'planning and ordinary schedule projections agree');
select is(pg_temp.read_schedule(1)->'currentDeparture','null'::jsonb,'unnotified draft does not expose live departure metadata');
update public.cleaning_assignments set notified_at=clock_timestamp() where id=pg_temp.oid(30);
create temp table corrected_notice as select notified_reservation_schedule_snapshot snapshot
from public.cleaning_assignments where id=pg_temp.oid(30);
select is(pg_temp.read_schedule(2)->'scheduleSnapshot',(select private.assignment_schedule_public_snapshot(snapshot) from correction_case),
  'first notification captures the exact corrected snapshot');
select is((pg_temp.read_schedule(2)#>>'{currentDeparture,actualCheckoutAt}')::timestamptz,
  '2020-01-02 09:30+09'::timestamptz,'maid current departure uses the corrected fact');
select ok(not ((pg_temp.read_schedule(2)->'scheduleSnapshot') ?| array['sourceReservationId','sourceRoomId','confirmationAuditKey','target']),
  'public schedule still contains no internal audit or linkage keys');
select is((select old_revisions from correction_case),(select jsonb_agg(to_jsonb(s) order by revision)
  from public.cleaning_target_schedule_revisions s where s.cleaning_target_id=(select target_id from correction_case)),
  'all original schedule revisions are unchanged');
select is((select old_events from correction_case),(select jsonb_agg(to_jsonb(e) order by id)
  from public.room_occupancy_events e where e.reservation_id=pg_temp.oid(20)),
  'all original occupancy events are unchanged');

-- Assignment changes advance their own revision; immutable correction identity
-- stays usable until a real newer schedule supersedes the corrected window.
update public.cleaning_assignments set is_current=false,ended_at=clock_timestamp(),change_reason_code='SYNTHETIC_REASSIGN'
where id=pg_temp.oid(30);
update public.cleaning_targets set assignment_version=assignment_version+1,status='notified'
where id=(select target_id from correction_case);
insert into public.cleaning_assignments(id,cleaning_target_id,maid_profile_id,sequence_number,revision,notified_at,changed_by)
select pg_temp.oid(31),t.id,pg_temp.oid(2),1,t.assignment_version,clock_timestamp(),pg_temp.oid(1)
from public.cleaning_targets t where t.id=(select target_id from correction_case);
select is((select notified_reservation_schedule_snapshot from public.cleaning_assignments where id=pg_temp.oid(31)),
  (select snapshot from corrected_notice),'later assignment revision retains the same audited plan basis');
select is((select notified_reservation_schedule_snapshot from public.cleaning_assignments where id=pg_temp.oid(30)),
  (select snapshot from corrected_notice),'previous notified snapshot remains immutable');
select ok((select private.assignment_corrected_schedule_snapshot(t,t.assignment_version,t.effective_service_date,
  t.available_from+interval '1 minute',t.due_at,clock_timestamp()) is null from public.cleaning_targets t
  where t.id=(select target_id from correction_case)),'a changed work window cannot use an old correction snapshot');

-- An unpaired latest audit fails closed; it never changes a frozen notice.
insert into public.audit_events(actor_profile_id,actor_display_name_snapshot,event_type,entity_type,entity_id,
  effective_at,recorded_at,reason_code,before_state,after_state,idempotency_key)
select null,null,'cleaning_target.actual_checkout_corrected','cleaning_target',target_id,'2020-01-02 09:30+09',clock_timestamp(),
  'OPERATOR_CONFIRMED_ACTUAL_TIMES',jsonb_build_object('target',before_state->'cleaningTarget','obligation',before_state->'checkoutObligation'),
  jsonb_build_object('target',after_state->'cleaningTarget','obligation',after_state->'checkoutObligation',
    'reservationId',reservation_id,'confirmationAuditKey','unpaired-audit','reservationScheduleSnapshot',snapshot),
  'unpaired-audit:cleaning' from correction_case;
select ok((select private.operator_confirmed_checkout_evidence(t,clock_timestamp()) is null from public.cleaning_targets t
  where t.id=(select target_id from correction_case)),'unpaired latest audit is not a valid correction proof');
select is((select notified_reservation_schedule_snapshot from public.cleaning_assignments where id=pg_temp.oid(31)),
  (select snapshot from corrected_notice),'unknown later evidence cannot rewrite the notification snapshot');
select ok(not has_function_privilege('service_role','private.operator_confirmed_checkout_evidence(public.cleaning_targets,timestamp with time zone)','EXECUTE'),
  'private audit proof is not callable through RPC');
select * from finish();
rollback;
