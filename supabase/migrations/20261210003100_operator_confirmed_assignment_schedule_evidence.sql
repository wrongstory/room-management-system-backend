-- Read explicit operator corrections without editing old occupancy events,
-- schedule revisions, notified cards, work, inspection or payroll history.
-- No operational row is changed by installation.
create index audit_cleaning_actual_checkout_corrections_idx
  on public.audit_events(entity_id,recorded_at desc,id)
  where entity_type='cleaning_target' and event_type='cleaning_target.actual_checkout_corrected';

create function private.operator_confirmed_checkout_evidence(p_target public.cleaning_targets,p_at timestamptz)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare target_audit public.audit_events; reservation_audit public.audit_events;
  before_target public.cleaning_targets; after_target public.cleaning_targets;
  before_obligation public.checkout_cleaning_obligations; after_obligation public.checkout_cleaning_obligations;
  obligation public.checkout_cleaning_obligations; reservation public.reservations;
  before_reservation jsonb; after_reservation jsonb; snapshot jsonb; item text;
begin
  if p_target.id is null or p_target.cleaning_kind<>'checkout'
    or p_target.source not in ('scheduled_checkout','manual_checkout')
    or p_target.reservation_id is null or p_target.checkout_obligation_id is null
    or p_target.status='cancelled' then return null; end if;
  select * into target_audit from public.audit_events e
  where e.entity_type='cleaning_target' and e.entity_id=p_target.id
    and e.event_type='cleaning_target.actual_checkout_corrected'
    and e.reason_code='OPERATOR_CONFIRMED_ACTUAL_TIMES'
    and e.effective_at<=p_at and e.recorded_at<=p_at
  order by e.recorded_at desc,e.id desc limit 1;
  if target_audit.id is null then return null; end if;
  select * into reservation_audit from public.audit_events e
  where e.entity_type='reservation' and e.entity_id=p_target.reservation_id
    and e.event_type='reservation.actual_times_corrected'
    and e.reason_code='OPERATOR_CONFIRMED_ACTUAL_TIMES'
    and e.idempotency_key=target_audit.after_state->>'confirmationAuditKey'
    and e.effective_at=target_audit.effective_at and e.recorded_at<=p_at
  order by e.recorded_at desc,e.id desc limit 1;
  if reservation_audit.id is null
    or target_audit.actor_profile_id is distinct from reservation_audit.actor_profile_id
    or target_audit.idempotency_key is distinct from reservation_audit.idempotency_key||':cleaning'
    or target_audit.after_state->>'reservationId' is distinct from p_target.reservation_id::text
    or target_audit.before_state->'target' is distinct from reservation_audit.before_state->'cleaningTarget'
    or target_audit.after_state->'target' is distinct from reservation_audit.after_state->'cleaningTarget'
    or target_audit.before_state->'obligation' is distinct from reservation_audit.before_state->'checkoutObligation'
    or target_audit.after_state->'obligation' is distinct from reservation_audit.after_state->'checkoutObligation'
  then return null; end if;
  if jsonb_typeof(target_audit.before_state->'target') is distinct from 'object'
    or jsonb_typeof(target_audit.after_state->'target') is distinct from 'object'
    or jsonb_typeof(target_audit.before_state->'obligation') is distinct from 'object'
    or jsonb_typeof(target_audit.after_state->'obligation') is distinct from 'object'
    or jsonb_typeof(reservation_audit.before_state->'reservation') is distinct from 'object'
    or jsonb_typeof(reservation_audit.after_state->'reservation') is distinct from 'object'
  then return null; end if;
  before_target:=jsonb_populate_record(null::public.cleaning_targets,target_audit.before_state->'target');
  after_target:=jsonb_populate_record(null::public.cleaning_targets,target_audit.after_state->'target');
  before_obligation:=jsonb_populate_record(null::public.checkout_cleaning_obligations,target_audit.before_state->'obligation');
  after_obligation:=jsonb_populate_record(null::public.checkout_cleaning_obligations,target_audit.after_state->'obligation');
  before_reservation:=reservation_audit.before_state->'reservation';
  after_reservation:=reservation_audit.after_state->'reservation';
  select * into reservation from public.reservations where id=p_target.reservation_id;
  select * into obligation from public.checkout_cleaning_obligations where id=p_target.checkout_obligation_id;

  -- Admit only the same original plan and exact before/after correction pair.
  -- Later normal assignment revisions are allowed; target identity never is.
  if before_target.id is distinct from p_target.id or after_target.id is distinct from p_target.id
    or before_target.room_id is distinct from p_target.room_id or after_target.room_id is distinct from p_target.room_id
    or before_target.reservation_id is distinct from p_target.reservation_id or after_target.reservation_id is distinct from p_target.reservation_id
    or before_target.checkout_obligation_id is distinct from obligation.id or after_target.checkout_obligation_id is distinct from obligation.id
    or before_target.cleaning_kind is distinct from p_target.cleaning_kind or after_target.cleaning_kind is distinct from p_target.cleaning_kind
    or before_target.source is distinct from p_target.source or after_target.source is distinct from p_target.source
    or before_target.source_key is distinct from p_target.source_key or after_target.source_key is distinct from p_target.source_key
    or before_target.status is distinct from 'unassigned' or after_target.status is distinct from 'unassigned'
    or before_target.assignment_version is null or after_target.assignment_version is null
    or after_target.assignment_version is distinct from before_target.assignment_version+1
    or p_target.assignment_version<after_target.assignment_version
    or before_target.effective_service_date is distinct from after_target.effective_service_date
    or before_target.due_at is distinct from after_target.due_at
    or before_target.room_type_snapshot is distinct from after_target.room_type_snapshot
    or before_target.fee_snapshot is distinct from after_target.fee_snapshot
    or before_target.template_snapshot is distinct from after_target.template_snapshot
    or p_target.room_type_snapshot is distinct from after_target.room_type_snapshot
    or p_target.fee_snapshot is distinct from after_target.fee_snapshot
    or p_target.template_snapshot is distinct from after_target.template_snapshot
    or before_obligation.id is distinct from obligation.id or after_obligation.id is distinct from obligation.id
    or before_obligation.room_id is distinct from p_target.room_id or after_obligation.room_id is distinct from p_target.room_id
    or before_obligation.reservation_id is distinct from reservation.id or after_obligation.reservation_id is distinct from reservation.id
    or before_obligation.status is distinct from 'materialized' or after_obligation.status is distinct from 'materialized'
    or before_obligation.version is null or after_obligation.version is null
    or after_obligation.version is distinct from before_obligation.version+1
    or obligation.status not in ('materialized','completed') or obligation.version<after_obligation.version
    or obligation.room_id is distinct from p_target.room_id or obligation.reservation_id is distinct from reservation.id
    or before_obligation.planned_cleaning_target_id is distinct from p_target.id
    or after_obligation.planned_cleaning_target_id is distinct from p_target.id
    or before_obligation.current_cleaning_target_id is distinct from p_target.id
    or after_obligation.current_cleaning_target_id is distinct from p_target.id
    or obligation.planned_cleaning_target_id is distinct from p_target.id
    or obligation.current_cleaning_target_id is distinct from p_target.id
    or reservation.checkout_obligation_id is distinct from obligation.id
    or reservation.status is distinct from 'checked_out'
    or before_reservation->>'id' is distinct from reservation.id::text
    or after_reservation->>'id' is distinct from reservation.id::text
    or before_reservation->>'status' is distinct from 'checked_out' or after_reservation->>'status' is distinct from 'checked_out'
    or before_reservation->>'checkout_obligation_id' is distinct from obligation.id::text
    or after_reservation->>'checkout_obligation_id' is distinct from obligation.id::text
    or before_reservation->>'reservation_type' is distinct from reservation.reservation_type::text
    or after_reservation->>'reservation_type' is distinct from reservation.reservation_type::text
    or before_reservation->>'room_id' is distinct from p_target.room_id::text
    or after_reservation->>'room_id' is distinct from p_target.room_id::text
    or (after_reservation->>'version')::bigint is distinct from (before_reservation->>'version')::bigint+1
    or reservation.version<(after_reservation->>'version')::bigint
    or (before_reservation->>'check_in_at')::timestamptz is distinct from reservation.check_in_at
    or (after_reservation->>'check_in_at')::timestamptz is distinct from reservation.check_in_at
    or (before_reservation->>'check_out_at')::timestamptz is distinct from reservation.check_out_at
    or (after_reservation->>'check_out_at')::timestamptz is distinct from reservation.check_out_at
    or (after_reservation->>'actual_check_in_at')::timestamptz is distinct from reservation.actual_check_in_at
    or (after_reservation->>'actual_checkout_at')::timestamptz is distinct from reservation.actual_checkout_at
    or reservation.actual_check_in_at is null or reservation.actual_checkout_at is null
    or reservation.actual_check_in_at>=reservation.actual_checkout_at or reservation.actual_checkout_at>p_at
    or target_audit.effective_at is distinct from reservation.actual_checkout_at
    or after_target.available_from is distinct from reservation.actual_checkout_at
    or after_obligation.available_from is distinct from reservation.actual_checkout_at
    or before_target.available_from is distinct from before_obligation.available_from
    or before_target.available_from is distinct from (before_reservation->>'actual_checkout_at')::timestamptz
    or not exists(select 1 from private.reservation_stays st
      join private.stay_room_segments s on s.stay_id=st.id
      where st.reservation_id=reservation.id and st.status='completed'
        and st.actual_check_in_at=reservation.actual_check_in_at and st.actual_checkout_at=reservation.actual_checkout_at
        and st.scheduled_check_in_at=reservation.check_in_at and st.scheduled_check_out_at=reservation.check_out_at
        and s.source_reservation_id=reservation.id and s.room_id=p_target.room_id and s.retired_at is null
        and s.starts_at=reservation.actual_check_in_at and s.ends_at=reservation.actual_checkout_at)
  then return null; end if;

  snapshot:=target_audit.after_state->'reservationScheduleSnapshot';
  if jsonb_typeof(snapshot) is distinct from 'object' then return null; end if;
  if not snapshot ?& array['capturedAt','scheduleRevision','scheduleReasonCode','sourceReservationVersion',
      'plannedCheckoutAt','actualCheckoutAt','plannedRoomDepartureAt','actualRoomDepartureAt',
      'nextCheckInAt','nextRoomArrivalAt','nextArrivalKind','isEarlyCheckIn','isLateCheckout','isScheduleUpdated',
      'sourceReservationId','sourceRoomId']
    or (select count(*) from jsonb_object_keys(snapshot))<>16
    or jsonb_typeof(snapshot->'scheduleRevision') is distinct from 'number'
    or jsonb_typeof(snapshot->'sourceReservationVersion') is distinct from 'number'
    or (snapshot->>'scheduleRevision')::bigint is distinct from after_target.assignment_version
    or snapshot->>'scheduleReasonCode' is distinct from 'OPERATOR_CONFIRMED_ACTUAL_TIMES'
    or (snapshot->>'sourceReservationVersion')::bigint is distinct from (after_reservation->>'version')::bigint
    or snapshot->>'sourceReservationId' is distinct from reservation.id::text
    or snapshot->>'sourceRoomId' is distinct from p_target.room_id::text
    or (snapshot->>'plannedCheckoutAt')::timestamptz is distinct from reservation.check_out_at
    or (snapshot->>'actualCheckoutAt')::timestamptz is distinct from reservation.actual_checkout_at
    or snapshot->'plannedRoomDepartureAt' is distinct from 'null'::jsonb
    or snapshot->'actualRoomDepartureAt' is distinct from 'null'::jsonb
    or snapshot->'isScheduleUpdated' is distinct from 'true'::jsonb
    or jsonb_typeof(snapshot->'isLateCheckout') is distinct from 'boolean'
    or (snapshot->>'isLateCheckout')::boolean is distinct from
      (reservation.reservation_type::text<>'day_use' and (reservation.check_out_at at time zone 'Asia/Seoul')::time>time '11:00')
    or jsonb_typeof(snapshot->'isEarlyCheckIn') not in ('boolean','null')
    or (snapshot->>'nextArrivalKind' is not null and snapshot->>'nextArrivalKind' not in ('check_in','room_move'))
  then return null; end if;
  foreach item in array array['capturedAt','plannedCheckoutAt','actualCheckoutAt','nextCheckInAt','nextRoomArrivalAt'] loop
    if snapshot->>item is not null and (jsonb_typeof(snapshot->item)<>'string'
      or not isfinite((snapshot->>item)::timestamptz)) then return null; end if;
  end loop;
  if snapshot->>'capturedAt' is null or (snapshot->>'capturedAt')::timestamptz>p_at
    or (snapshot->>'capturedAt')::timestamptz<reservation.actual_checkout_at
  then return null; end if;
  return jsonb_build_object('snapshot',snapshot,'effectiveServiceDate',after_target.effective_service_date,
    'availableFrom',after_target.available_from,'dueAt',after_target.due_at,'targetVersion',after_target.assignment_version);
exception when invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow or invalid_parameter_value then
  return null;
end $$;
revoke all on function private.operator_confirmed_checkout_evidence(public.cleaning_targets,timestamptz)
  from public,anon,authenticated,service_role;

create function private.assignment_corrected_schedule_snapshot(p_target public.cleaning_targets,p_revision bigint,
  p_service_date date,p_available_from timestamptz,p_due_at timestamptz,p_at timestamptz)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare evidence jsonb; corrected_version bigint;
begin
  evidence:=private.operator_confirmed_checkout_evidence(p_target,p_at);
  if evidence is null then return null; end if;
  corrected_version:=(evidence->>'targetVersion')::bigint;
  if p_revision is null or p_revision<corrected_version
    or p_service_date is distinct from (evidence->>'effectiveServiceDate')::date
    or p_available_from is distinct from (evidence->>'availableFrom')::timestamptz
    or p_due_at is distinct from (evidence->>'dueAt')::timestamptz
    or exists(select 1 from public.cleaning_target_schedule_revisions s
      where s.cleaning_target_id=p_target.id and s.revision>corrected_version and s.revision<=p_revision)
  then return null; end if;
  return evidence->'snapshot';
end $$;
revoke all on function private.assignment_corrected_schedule_snapshot(public.cleaning_targets,bigint,date,timestamptz,timestamptz,timestamptz)
  from public,anon,authenticated,service_role;

-- Keep the existing canonical reservation/stay/room predicate, admission checks,
-- first-notification immutability and exact public DTO. Only add an audited
-- alternative to the missing event/plan evidence, never rewrite earlier cards.
do $assignment_evidence$
declare definition text; needle text; replacement text; signature text;
begin
  definition:=pg_get_functiondef('private.assignment_departure_fact_at(public.cleaning_targets,timestamptz,boolean)'::regprocedure);
  needle:='and (not p_require_event or exists(select 1 from public.room_occupancy_events event';
  replacement:='and (not p_require_event or private.operator_confirmed_checkout_evidence(p_target,p_at) is not null or exists(select 1 from public.room_occupancy_events event';
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'OPERATOR_CHECKOUT_DEPARTURE_SOURCE_DRIFT'; end if;
  execute replace(definition,needle,replacement);

  definition:=pg_get_functiondef('private.capture_assignment_reservation_schedule()'::regprocedure);
  needle:='  if snapshot is not null then';
  replacement:=$capture$  if snapshot is null and (tg_op='INSERT' or (
      new.service_date=target.effective_service_date
      and new.available_from_snapshot is not distinct from target.available_from
      and new.due_at_snapshot is not distinct from target.due_at)) then
    snapshot:=private.assignment_corrected_schedule_snapshot(target,new.revision,
      target.effective_service_date,target.available_from,target.due_at,captured_at);
  end if;
  if snapshot is not null then$capture$;
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'OPERATOR_CHECKOUT_CAPTURE_SOURCE_DRIFT'; end if;
  execute replace(definition,needle,replacement);

  foreach signature in array array['public.get_assignment_schedule_read(uuid,uuid,uuid[],boolean,text)',
    'public.get_assignment_schedule_read_for_plan(uuid,uuid,uuid[],boolean,text)'] loop
    definition:=pg_get_functiondef(signature::regprocedure);
    needle:=E'      order by schedule.revision desc limit 1;\n    end if;';
    replacement:=$read$      order by schedule.revision desc limit 1;
      if snapshot is null then
        snapshot:=private.assignment_corrected_schedule_snapshot(target,assignment.revision,
          assignment.service_date,assignment.available_from_snapshot,assignment.due_at_snapshot,evaluated_at);
      end if;
    end if;$read$;
    if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
      raise exception 'OPERATOR_CHECKOUT_READ_SOURCE_DRIFT: %',signature; end if;
    execute replace(definition,needle,replacement);
  end loop;
end $assignment_evidence$;
