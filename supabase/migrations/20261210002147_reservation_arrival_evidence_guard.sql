-- A room occupancy correction is an explicit operator decision. It must never
-- be undone by catching up a scheduled check-in, even after readiness changes.
-- No operational timestamps, reservations or cleaning rows are backfilled here.
create function private.reservation_auto_arrival_review_reasons(p_reservation_id uuid,p_at timestamptz)
returns text[] language plpgsql stable security definer set search_path='' as $$
declare reservation public.reservations; evaluated_at timestamptz;
begin
  select * into reservation from public.reservations where id=p_reservation_id;
  if reservation.id is null or reservation.status<>'active'
    or reservation.actual_check_in_at is not null then return array[]::text[]; end if;
  if exists(select 1 from private.room_occupancy_corrections c
    where c.reservation_id=reservation.id and c.effective_at<=p_at) then
    return array['OCCUPANCY_CORRECTION_REQUIRES_REVIEW']::text[];
  end if;
  -- Scheduled future arrivals are checked against their own start, while due
  -- arrivals require a currently live canonical segment. Retired lineage is not
  -- authority to invent another stay segment.
  evaluated_at:=greatest(p_at,reservation.check_in_at);
  if not exists(select 1 from private.reservation_stays st
    join private.stay_room_segments s on s.stay_id=st.id
    where st.reservation_id=reservation.id and st.status in ('scheduled','active')
      and s.retired_at is null and s.room_id=reservation.room_id
      and s.starts_at<=evaluated_at and (s.ends_at is null or s.ends_at>evaluated_at)) then
    return array['STAY_SEGMENT_REQUIRES_REVIEW']::text[];
  end if;
  return array[]::text[];
end $$;
revoke all on function private.reservation_auto_arrival_review_reasons(uuid,timestamptz)
  from public,anon,authenticated,service_role;

-- Checkout needs its own check: an existing actual arrival does not authorize
-- overriding a later vacancy correction. The room resolver deliberately falls
-- back to historical/scheduled rooms, so its non-null result is not occupancy proof.
-- Day use without any actual arrival stays unmaterialized for explicit review or
-- cancellation. Preserve the existing standard/long-stay no-show catch-up policy.
create function private.reservation_auto_checkout_review_required(p_reservation_id uuid,p_at timestamptz)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.reservations r where r.id=p_reservation_id
    and r.status='active' and (
      (r.reservation_type='day_use' and r.actual_check_in_at is null)
      or exists(select 1 from private.room_occupancy_corrections c
        where c.reservation_id=r.id and c.effective_at<=p_at)
      or not exists(select 1 from private.reservation_stays st
        join private.stay_room_segments s on s.stay_id=st.id
        where st.reservation_id=r.id and st.status in ('scheduled','active')
          and s.retired_at is null
          and s.starts_at<=r.check_out_at-interval '1 microsecond'
          and (s.ends_at is null or s.ends_at>r.check_out_at-interval '1 microsecond'))
    ))
$$;
revoke all on function private.reservation_auto_checkout_review_required(uuid,timestamptz)
  from public,anon,authenticated,service_role;

create function public.get_reservation_detail_with_review(
  p_actor_profile_id uuid,
  p_session_id uuid,
  p_reservation_id uuid
) returns table(reservation jsonb, transition_review jsonb)
language plpgsql stable security definer set search_path='' as $$
declare
  source public.reservations;
  evaluated_at timestamptz := statement_timestamp();
  checkout_review text := null;
begin
  perform private.assert_attempt_actor_session(p_actor_profile_id,p_session_id,true);
  select * into source from public.reservations where id=p_reservation_id;
  if not found then return; end if;
  if source.actual_checkout_at is null and source.check_out_at<=evaluated_at
    and private.reservation_auto_checkout_review_required(source.id,evaluated_at) then
    checkout_review:=case when source.reservation_type='day_use' and source.actual_check_in_at is null
      then 'DAY_USE_ACTUAL_ARRIVAL_REQUIRED' else 'CHECKOUT_REQUIRES_REVIEW' end;
  end if;
  source.room_id:=private.reservation_projected_room_id(source,evaluated_at);
  return query select to_jsonb(source),jsonb_build_object(
    'checkInReasonCodes',private.reservation_auto_arrival_review_reasons(source.id,evaluated_at),
    'checkoutReasonCode',checkout_review);
end $$;
revoke all on function public.get_reservation_detail_with_review(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.get_reservation_detail_with_review(uuid,uuid,uuid) to service_role;

create index audit_reservation_actual_time_corrections_idx
  on public.audit_events(entity_id,recorded_at desc,id)
  where entity_type='reservation' and event_type='reservation.actual_times_corrected';

create function private.reservation_arrival_evidence(p_reservation_id uuid,p_actual_at timestamptz)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare recorded_at timestamptz;
begin
  if p_actual_at is null then return jsonb_build_object(
    'actualCheckInSource',null,'actualCheckInRecordedAt',null); end if;
  select e.recorded_at into recorded_at from public.audit_events e
  where e.entity_type='reservation' and e.entity_id=p_reservation_id
    and e.event_type='reservation.actual_times_corrected'
    and e.reason_code in ('OPERATOR_CONFIRMED_ACTUAL_ARRIVAL','OPERATOR_CONFIRMED_ACTUAL_TIMES')
    and (e.after_state->'reservation'->>'actual_check_in_at')::timestamptz=p_actual_at
  order by e.recorded_at desc,e.id desc limit 1;
  if found then return jsonb_build_object('actualCheckInSource','OPERATOR_CONFIRMED',
    'actualCheckInRecordedAt',recorded_at); end if;
  select e.recorded_at into recorded_at from public.room_occupancy_events e
  where e.reservation_id=p_reservation_id and e.event_type='scheduled_check_in'
    and e.effective_at=p_actual_at order by e.recorded_at desc,e.id desc limit 1;
  if found then return jsonb_build_object('actualCheckInSource','SCHEDULER_PROCESSING_TIME',
    'actualCheckInRecordedAt',recorded_at); end if;
  return jsonb_build_object('actualCheckInSource','LEGACY_UNVERIFIED',
    'actualCheckInRecordedAt',null);
end $$;
revoke all on function private.reservation_arrival_evidence(uuid,timestamptz)
  from public,anon,authenticated,service_role;

do $arrival_guard$
declare definition text; needle text; replacement text;
begin
  definition:=pg_get_functiondef('public.process_due_reservation_transitions(uuid,timestamptz,text,text)'::regprocedure);
  needle:=E'    reason_codes:=private.room_block_reason_codes(\n      reservation.room_id,p_as_of,true,true,reservation.id);';
  replacement:=needle||E'\n    reason_codes:=reason_codes || private.reservation_auto_arrival_review_reasons(reservation.id,p_as_of);';
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'OPEN_ENDED_ARRIVAL_GUARD_SOURCE_DRIFT'; end if;
  definition:=replace(definition,needle,replacement);
  needle:='''blocked_check_in_count'',coalesce((bounded->>''blocked_check_in_count'')::integer,0)+open_blocked,';
  replacement:=needle||E'\n    ''blocked_checkout_count'',coalesce((bounded->>''blocked_checkout_count'')::integer,0),';
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'OPEN_ENDED_ARRIVAL_COUNT_SOURCE_DRIFT'; end if;
  execute replace(definition,needle,replacement);

  definition:=pg_get_functiondef('public.process_due_reservation_transitions_v65(uuid,timestamptz,text,text)'::regprocedure);
  needle:=E'    if cardinality(v_reason_codes) > 0 then';
  replacement:=E'    v_reason_codes := v_reason_codes || private.reservation_auto_arrival_review_reasons(v_reservation.id,p_as_of);\n\n'||needle;
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'BOUNDED_ARRIVAL_GUARD_SOURCE_DRIFT'; end if;
  definition:=replace(definition,needle,replacement);
  needle:='  v_checked_out integer := 0;';
  replacement:=needle||E'\n  v_blocked_checkout integer := 0;';
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'BOUNDED_CHECKOUT_DECLARE_SOURCE_DRIFT'; end if;
  definition:=replace(definition,needle,replacement);
  -- A terminated/corrected segment cannot justify a scheduled actual checkout.
  -- Keep that reservation for explicit review, and continue processing other
  -- rooms instead of rolling back the scheduler's entire batch.
  needle:=E'    if v_operational_room_id is null then\n      raise exception using errcode = ''23514'', message = ''STAY_SEGMENT_CONTRACT_MISMATCH'';\n    end if;';
  replacement:=E'    if v_operational_room_id is null\n      or private.reservation_auto_checkout_review_required(v_reservation.id,p_as_of) then\n      v_blocked_checkout := v_blocked_checkout + 1;\n      continue;\n    end if;';
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'BOUNDED_CHECKOUT_REVIEW_SOURCE_DRIFT'; end if;
  definition:=replace(definition,needle,replacement);
  needle:='''blocked_check_in_count'', v_blocked,';
  replacement:=needle||E'\n    ''blocked_checkout_count'', v_blocked_checkout,';
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'BOUNDED_CHECKOUT_COUNT_SOURCE_DRIFT'; end if;
  execute replace(definition,needle,replacement);

  definition:=pg_get_functiondef('public.get_room_board_arrival_projection(uuid,uuid,date,uuid)'::regprocedure);
  needle:='        checkin_ready := cardinality(checkin_reasons) = 0;';
  replacement:=E'        checkin_reasons := checkin_reasons || private.reservation_auto_arrival_review_reasons(board.reservation_id,board.evaluated_at);\n'||needle;
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'ARRIVAL_BOARD_GUARD_SOURCE_DRIFT'; end if;
  definition:=replace(definition,needle,replacement);
  needle:=E'      needs_cleanliness := ''CLEANING_REQUIRED'' = any(checkin_reasons);';
  replacement:=needle||E'\n      result := jsonb_set(result,''{readiness_reason_codes}'',coalesce(result->''readiness_reason_codes'',''[]''::jsonb) || to_jsonb(private.reservation_auto_arrival_review_reasons(board.reservation_id,board.evaluated_at)));';
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'ARRIVAL_BOARD_REASONS_SOURCE_DRIFT'; end if;
  definition:=replace(definition,needle,replacement);
  needle:=E'      ''recordedAt'', board.created_at\n    ));';
  replacement:=E'      ''recordedAt'', board.created_at\n    ) || private.reservation_arrival_evidence(board.reservation_id,board.actual_check_in_at));';
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'ARRIVAL_BOARD_EVIDENCE_SOURCE_DRIFT'; end if;
  execute replace(definition,needle,replacement);
end $arrival_guard$;

comment on function private.reservation_auto_arrival_review_reasons(uuid,timestamptz) is
  'Auto-admission hold after occupancy correction or missing/ended canonical stay. Never changes scheduled or actual timestamps.';
