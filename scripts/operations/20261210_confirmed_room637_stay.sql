-- One-time repair explicitly confirmed by the operator, not a migration.
-- Preserve the original reservation schedule and the exact existing checkout target.
-- Refuse to touch newly assigned/notified/started/submitted/inspected/paid work.
-- The technical executor is recorded without attributing a fabricated human actor.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $repair$
declare
  reservation public.reservations;
  updated public.reservations;
  room public.rooms;
  target public.cleaning_targets;
  obligation public.checkout_cleaning_obligations;
  segment private.stay_room_segments;
  before_state jsonb;
  after_state jsonb;
  schedule_snapshot jsonb;
  next_reservation public.reservations;
  next_segment private.stay_room_segments;
  arrival_kind text;
  confirmed_in constant timestamptz:='2026-12-09T19:00:00+09:00';
  confirmed_out constant timestamptz:='2026-12-10T09:30:00+09:00';
  command_key constant text:='ops-20261210-room637-actual-times-confirmation';
begin
  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  if confirmed_out>statement_timestamp() then raise exception 'ACTUAL_CHECKOUT_NOT_YET_OCCURRED'; end if;
  select * into strict reservation from public.reservations
    where id='15ea6de6-cddb-47cf-a1c8-5f7996efa5e9' for update;
  select * into strict room from public.rooms where id=reservation.room_id for update;
  select * into strict obligation from public.checkout_cleaning_obligations
    where id=reservation.checkout_obligation_id for update;
  select * into strict target from public.cleaning_targets
    where id='be943f50-c520-45b2-89fe-4b48df465c55' for update;
  if exists(select 1 from public.audit_events where event_type='reservation.actual_times_corrected'
    and entity_id=reservation.id and idempotency_key=command_key) then
    if reservation.actual_check_in_at is distinct from confirmed_in
      or reservation.actual_checkout_at is distinct from confirmed_out then
      raise exception 'REPAIR_RECEIPT_STATE_MISMATCH'; end if;
    return;
  end if;
  if room.id<>'b2dbd922-57e9-4ea9-91bb-6669fc4bdb12'::uuid or room.room_number<>'637'
    or room.state_version<>12 or reservation.version<>3 or reservation.status<>'checked_out'
    or reservation.check_in_at<>'2026-12-09T16:00:00+09:00'::timestamptz
    or reservation.check_out_at<>'2026-12-10T11:00:00+09:00'::timestamptz
    or reservation.actual_check_in_at is distinct from '2026-12-10T07:42:00.894+09:00'::timestamptz
    or reservation.actual_checkout_at is distinct from '2026-12-10T09:11:12.823+09:00'::timestamptz
    or obligation.id<>'abdb18c8-9c68-46e1-b361-b63a0d0ec9e1'::uuid
    or obligation.version<>2 or obligation.status<>'materialized'
    or obligation.current_cleaning_target_id is distinct from target.id or obligation.planned_cleaning_target_id is distinct from target.id
    or target.reservation_id is distinct from reservation.id or target.checkout_obligation_id is distinct from obligation.id
    or target.assignment_version<>2 or target.status<>'unassigned'
    or target.available_from is distinct from reservation.actual_checkout_at
    or target.effective_service_date<>'2026-12-10'::date
    or target.due_at is not null
    or exists(select 1 from public.checkout_presence_incidents where reservation_id=reservation.id and status='open')
    or exists(select 1 from public.cleaning_assignments where cleaning_target_id=target.id)
    or exists(select 1 from public.cleaning_attempts where cleaning_target_id=target.id)
    or exists(select 1 from public.cleaning_attempts a join public.cleaning_targets t on t.id=a.cleaning_target_id
      where t.room_id=room.id and (
        (a.started_at<confirmed_out and coalesce(a.field_completed_at,a.ended_at,'infinity'::timestamptz)>confirmed_in)
        or (a.field_completed_at>=confirmed_in and a.field_completed_at<confirmed_out)
        or (a.ended_at>=reservation.actual_checkout_at and a.ended_at<confirmed_out)))
    or exists(select 1 from private.reservation_room_move_events where reservation_id=reservation.id)
  then raise exception 'REPAIR_SNAPSHOT_STALE_OR_WORKFLOW_PROGRESS'; end if;
  if (select count(*) from private.stay_room_segments where source_reservation_id=reservation.id and retired_at is null)<>1
    or (select count(*) from public.cleaning_targets where reservation_id=reservation.id and cleaning_kind='checkout')<>1
  then raise exception 'REPAIR_GRAPH_REVIEW_REQUIRED'; end if;
  select * into strict segment from private.stay_room_segments
    where source_reservation_id=reservation.id and retired_at is null for update;
  if segment.starts_at is distinct from reservation.actual_check_in_at
    or segment.ends_at is distinct from reservation.actual_checkout_at
    or segment.move_event_id is not null then raise exception 'REPAIR_SEGMENT_REVIEW_REQUIRED'; end if;
  before_state:=jsonb_build_object('reservation',private.reservation_response(reservation),
    'segment',to_jsonb(segment),'checkoutObligation',to_jsonb(obligation),
    'cleaningTarget',to_jsonb(target),'roomVersion',room.state_version);
  update public.reservations set actual_check_in_at=confirmed_in,
    actual_checkout_at=confirmed_out,version=version+1 where id=reservation.id returning * into updated;
  -- The existing ledger trigger appends a corrected segment and preserves all predecessors.
  -- A materialized plan has an immutable target identity. Update only its release time/CAS.
  update public.checkout_cleaning_obligations set available_from=confirmed_out,version=version+1
    where id=obligation.id;
  update public.cleaning_targets set available_from=confirmed_out,assignment_version=assignment_version+1
    where id=target.id;
  update public.rooms set state_version=state_version+1 where id=room.id;
  if updated.check_in_at is distinct from reservation.check_in_at
    or updated.check_out_at is distinct from reservation.check_out_at
    or not exists(select 1 from private.reservation_stays st where st.reservation_id=reservation.id
      and st.status='completed' and st.actual_check_in_at=confirmed_in and st.actual_checkout_at=confirmed_out
      and st.scheduled_check_in_at=reservation.check_in_at and st.scheduled_check_out_at=reservation.check_out_at)
    or not exists(select 1 from private.stay_room_segments s where s.source_reservation_id=reservation.id
      and s.retired_at is null and s.room_id=room.id and s.starts_at=confirmed_in and s.ends_at=confirmed_out)
    or not exists(select 1 from private.stay_room_segments s where s.id=segment.id
      and s.retired_at is not null and s.terminal_reason_code='ACTUAL_CHECK_IN_CORRECTED')
    or not exists(select 1 from public.checkout_cleaning_obligations o join public.cleaning_targets t on t.id=o.current_cleaning_target_id
      where o.id=obligation.id and t.id=target.id and o.planned_cleaning_target_id=target.id
        and t.available_from=confirmed_out and o.available_from=confirmed_out
        and t.status='unassigned' and t.fee_snapshot=target.fee_snapshot
        and t.template_snapshot=target.template_snapshot and t.room_type_snapshot=target.room_type_snapshot)
  then raise exception 'REPAIR_PRESERVATION_CHECK_FAILED'; end if;
  after_state:=jsonb_build_object('reservation',private.reservation_response(updated),
    'segments',(select jsonb_agg(to_jsonb(s) order by created_at,id)
      from private.stay_room_segments s where s.source_reservation_id=reservation.id),
    'checkoutObligation',(select to_jsonb(o) from public.checkout_cleaning_obligations o where id=obligation.id),
    'cleaningTarget',(select to_jsonb(t) from public.cleaning_targets t where id=target.id),
    'roomVersion',room.state_version+1,'confirmationSource','operator_statement_in_support_task',
    'executor','authorized_operational_repair','originalScheduledTimesPreserved',true,
    'plannedTargetIdentityPreserved',true,'existingAuditAndScheduleHistoryPreserved',true);
  select s.* into next_segment from private.stay_room_segments s
    join public.reservations r on r.id=s.source_reservation_id
    where s.room_id=room.id and s.retired_at is null and s.starts_at>=confirmed_out
      and r.status='active' and r.actual_checkout_at is null and r.id<>reservation.id
    order by s.starts_at,s.id limit 1;
  if next_segment.id is not null then
    select * into strict next_reservation from public.reservations where id=next_segment.source_reservation_id;
    arrival_kind:=case when next_segment.move_event_id is not null then 'room_move'
      when next_segment.starts_at=coalesce(next_reservation.actual_check_in_at,next_reservation.check_in_at)
        then 'check_in' end;
  end if;
  schedule_snapshot:=jsonb_build_object(
    'capturedAt',clock_timestamp(),'scheduleRevision',target.assignment_version+1,
    'scheduleReasonCode','OPERATOR_CONFIRMED_ACTUAL_TIMES','sourceReservationVersion',updated.version,
    'plannedCheckoutAt',reservation.check_out_at,'actualCheckoutAt',confirmed_out,
    'plannedRoomDepartureAt',null,'actualRoomDepartureAt',null,
    'nextCheckInAt',next_reservation.check_in_at,'nextRoomArrivalAt',next_segment.starts_at,
    'nextArrivalKind',arrival_kind,
    'isEarlyCheckIn',case when arrival_kind='check_in' then
      (next_reservation.check_in_at at time zone 'Asia/Seoul')::time<time '16:00' end,
    'isLateCheckout',(reservation.check_out_at at time zone 'Asia/Seoul')::time>time '11:00',
    'isScheduleUpdated',true,'sourceReservationId',reservation.id,'sourceRoomId',room.id);
  insert into public.audit_events(actor_profile_id,actor_display_name_snapshot,event_type,
    entity_type,entity_id,effective_at,reason_code,before_state,after_state,idempotency_key)
  values(null,null,'reservation.actual_times_corrected','reservation',reservation.id,
    confirmed_out,'OPERATOR_CONFIRMED_ACTUAL_TIMES',before_state,after_state,command_key);
  -- Keep schedule revisions unchanged: a support executor must not impersonate
  -- a profile in their required changed_by column. This separate immutable audit
  -- records the complete target before/after and correction reason.
  insert into public.audit_events(actor_profile_id,actor_display_name_snapshot,event_type,
    entity_type,entity_id,effective_at,reason_code,before_state,after_state,idempotency_key)
  values(null,null,'cleaning_target.actual_checkout_corrected','cleaning_target',target.id,
    confirmed_out,'OPERATOR_CONFIRMED_ACTUAL_TIMES',
    jsonb_build_object('target',to_jsonb(target),'obligation',to_jsonb(obligation)),
    jsonb_build_object('target',after_state->'cleaningTarget','obligation',after_state->'checkoutObligation',
      'reservationId',reservation.id,'confirmationAuditKey',command_key,'executor','authorized_operational_repair',
      'reservationScheduleSnapshot',schedule_snapshot),
    command_key||':cleaning');
end $repair$;
set constraints all immediate;
commit;
select r.room_number,v.status,v.version,v.check_in_at,v.check_out_at,v.actual_check_in_at,v.actual_checkout_at,
  co.planned_cleaning_target_id,co.current_cleaning_target_id,t.status cleaning_status,t.available_from,
  (select count(*) from public.cleaning_assignments where cleaning_target_id=t.id) assignment_count,
  (select count(*) from public.cleaning_attempts where cleaning_target_id=t.id) attempt_count
from public.reservations v join public.rooms r on r.id=v.room_id
join public.checkout_cleaning_obligations co on co.id=v.checkout_obligation_id
join public.cleaning_targets t on t.id=co.current_cleaning_target_id
where v.id='15ea6de6-cddb-47cf-a1c8-5f7996efa5e9';
