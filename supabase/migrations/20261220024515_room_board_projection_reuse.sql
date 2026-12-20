-- #713. Reuse only facts from this LIVE row and this statement snapshot.
-- Do not install over a different eligibility policy or an unreviewed board.
do $source_guard$
declare previous record;
begin
  for previous in select * from (values
    ('private.room_field_readiness_evidence(uuid,timestamptz)',
      '07c5ef60e6b037ee28a88f93ee4325c992e29f453db6099ecc3773aa728a7d05'),
    ('private.room_readiness_reasons_from_state(uuid,timestamptz,uuid,text[],text,uuid,timestamptz)',
      'e52ce883013772450aa75350067b67d8dec4adc92538a174eaad436aa3f05f87'),
    ('public.get_room_board_arrival_projection(uuid,uuid,date,uuid)',
      'b9028a41a5415afdbcc8b3dbea77d1144fb784de0d0c0518c5a4be4bf23860df')
  ) as expected(signature,source_hash) loop
    if (select encode(sha256(convert_to(replace(p.prosrc,E'\r\n',E'\n'),'UTF8')),'hex')
        from pg_catalog.pg_proc p where p.oid=previous.signature::regprocedure
          and p.provolatile='s' and p.prosecdef)
        is distinct from previous.source_hash then
      raise exception 'ROOM_BOARD_REUSE_SOURCE_DRIFT: %',previous.signature;
    end if;
  end loop;
end
$source_guard$;

-- The board has already computed these three fields. The external two-argument
-- entry still obtains them itself. No API role can supply its own evidence.
create function private.room_field_readiness_evidence_from_state(
  p_room uuid,p_at timestamptz,p_initial_status text,p_inspection_ready boolean,p_actually_occupied boolean)
returns table(basis_audit_id uuid,basis_at timestamptz,confirmed_at timestamptz)
language plpgsql stable security invoker set search_path='' as $$
declare basis public.audit_events;
begin
  if p_actually_occupied or p_inspection_ready or p_initial_status<>'NOT_APPLICABLE'
    or private.room_current_cleaning_required_at(p_room,p_at)
    or exists(select 1 from public.checkout_cleaning_obligations o where o.room_id=p_room
      and o.status in ('available','materialized') and (o.available_from is null or o.available_from<=p_at))
    or exists(select 1 from private.stay_segment_checkout_obligations o where o.room_id=p_room
      and o.status in ('available','materialized') and o.available_from<=p_at)
  then return; end if;

  -- The existing #532 verifier binds target, attempt, ended assignment, versions
  -- and audit before/after state. A naked cancellation flag is never enough.
  select e.* into basis from public.audit_events e
  where e.entity_type='room' and e.entity_id=p_room and e.event_type='room.ready_corrected'
    and e.reason_code='ADMIN_ROOM_READY_CORRECTION' and e.effective_at<=p_at
    and exists(select 1 from public.cleaning_targets t
      join public.cleaning_attempts a on a.cleaning_target_id=t.id
      where t.room_id=p_room and t.cancelled_at=e.effective_at
        and a.started_at is not null and a.started_at<=e.effective_at
        and private.room_ready_cancelled_attempt(a))
  order by e.effective_at desc,e.id desc limit 1;
  if basis.id is null then return; end if;

  -- Actual entry, checkout, movement or a new occupancy correction consumes the
  -- old vacancy. Future reservations and planned checkout targets do not.
  if exists(select 1 from public.room_occupancy_events e where e.room_id=p_room
      and e.effective_at>basis.effective_at and e.effective_at<=p_at
      and (e.event_type in ('scheduled_check_in','occupancy_resumed','manual_checkout','occupancy_correction')
        or e.after_state->>'occupied'='true'
        or (e.event_type='scheduled_checkout' and e.before_state->>'occupied'='true')))
    or exists(select 1 from private.stay_room_segments s
      join private.reservation_stays st on st.id=s.stay_id
      where s.room_id=p_room and st.actual_check_in_at is not null
        and s.starts_at<=p_at and st.actual_check_in_at<=p_at
        and (s.ends_at is null or s.ends_at>st.actual_check_in_at)
        and (st.actual_checkout_at is null or st.actual_checkout_at>s.starts_at)
        and (greatest(s.starts_at,st.actual_check_in_at)>basis.effective_at
          or (st.actual_checkout_at>basis.effective_at and st.actual_checkout_at<=p_at
            and (s.ends_at is null or s.ends_at>=st.actual_checkout_at))))
    or exists(select 1 from public.cleaning_targets t
      where t.room_id=p_room and t.status in ('in_progress','upload_pending','inspection_pending','approved','rejected')
        and not exists(select 1 from public.cleaning_attempts a where a.cleaning_target_id=t.id and a.started_at is not null))
    or exists(select 1 from public.cleaning_targets t
      join public.cleaning_attempts a on a.cleaning_target_id=t.id
      where t.room_id=p_room and (
        (a.started_at>basis.effective_at and a.started_at<=p_at)
        or (a.field_completed_at>basis.effective_at and a.field_completed_at<=p_at)
        or (a.ended_at>basis.effective_at and a.ended_at<=p_at)
        or (a.started_at is null and (a.field_completed_at is not null
          or a.status in ('in_progress','field_completed','upload_pending','submitted','approved','rejected')))
        or (a.status in ('in_progress','field_completed','upload_pending','submitted')
          and not private.room_ready_cancelled_attempt(a))))
    or exists(select 1 from public.cleaning_targets t
      join public.cleaning_attempts a on a.cleaning_target_id=t.id
      join public.cleaning_submissions s on s.cleaning_attempt_id=a.id
      where t.room_id=p_room and s.submitted_at>basis.effective_at and s.submitted_at<=p_at)
    or exists(select 1 from public.cleaning_targets t
      join public.cleaning_attempts a on a.cleaning_target_id=t.id
      join public.cleaning_submissions s on s.cleaning_attempt_id=a.id
      join public.inspection_decisions d on d.submission_id=s.id
      where t.room_id=p_room and d.decided_at>basis.effective_at and d.decided_at<=p_at)
  then return; end if;

  basis_audit_id:=basis.id;
  basis_at:=basis.effective_at;
  select max(e.effective_at) into confirmed_at from public.audit_events e
  where e.entity_type='room' and e.entity_id=p_room and e.event_type='room.field_readiness_confirmed'
    and e.reason_code='ADMIN_FIELD_READINESS_CONFIRMED'
    and e.before_state->>'basisAuditEventId'=basis.id::text
    and e.effective_at>basis.effective_at and e.effective_at<=p_at;
  return next;
end $$;
revoke all on function private.room_field_readiness_evidence_from_state(uuid,timestamptz,text,boolean,boolean)
  from public,anon,authenticated,service_role;

create or replace function private.room_field_readiness_evidence(p_room uuid,p_at timestamptz)
returns table(basis_audit_id uuid,basis_at timestamptz,confirmed_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare facts record;
begin
  select * into strict facts from private.room_cleanliness_state(p_room,p_at);
  return query select * from private.room_field_readiness_evidence_from_state(
    p_room,p_at,facts.initial_readiness_status,facts.inspection_ready,facts.actually_occupied);
end $$;

-- Share the existing preparation, earliest reservation and proof-usage checks.
-- Only the caller computes the initial cleanliness decision.
create function private.room_readiness_reasons_with_cleanliness(p_room_id uuid,p_at timestamptz,
  p_preparation_reservation_id uuid,reasons text[],p_clean boolean,p_proof uuid,p_proof_at timestamptz)
returns text[] language plpgsql stable security invoker set search_path='' as $$
declare clean boolean:=p_clean; reservation public.reservations; obligation public.preparation_obligations;
begin
  if p_preparation_reservation_id is not null then
    select * into reservation from public.reservations r where r.id=p_preparation_reservation_id
      and r.room_id=p_room_id and r.status='active' and r.actual_check_in_at is null and r.actual_checkout_at is null;
    -- Callers may check a hypothetical/unrelated ID. It has no reservation-specific obligation.
    if not found then return reasons; end if;
    select * into obligation from public.preparation_obligations o where o.reservation_id=reservation.id
      and o.room_id=p_room_id;
    -- The first eligible unentered reservation owns this readiness. A later
    -- reservation cannot consume the same vacant-room proof ahead of it.
    clean:=clean and found and obligation.status<>'cancelled'
        and not exists(select 1 from public.reservations earlier where earlier.room_id=p_room_id
          and earlier.status='active' and earlier.actual_check_in_at is null and earlier.actual_checkout_at is null
          and (earlier.check_out_at is null or earlier.check_out_at>p_at)
          and (earlier.check_in_at,earlier.id)<(reservation.check_in_at,reservation.id))
        and (p_proof is null or
          ((obligation.status<>'invalidated' or p_proof_at>=obligation.updated_at)
            and not exists(select 1 from private.preparation_proof_usages u
              where u.approved_submission_id=p_proof and u.reservation_id<>reservation.id)));
  end if;
  if clean then return array_remove(reasons,'CLEANING_REQUIRED'); end if;
  if not ('CLEANING_REQUIRED'=any(reasons)) then return array_append(reasons,'CLEANING_REQUIRED'); end if;
  return reasons;
end $$;
revoke all on function private.room_readiness_reasons_with_cleanliness(uuid,timestamptz,uuid,text[],boolean,uuid,timestamptz)
  from public,anon,authenticated,service_role;

create or replace function private.room_readiness_reasons_from_state(p_room_id uuid,p_at timestamptz,
  p_preparation_reservation_id uuid,reasons text[],p_initial_status text,p_proof uuid,p_proof_at timestamptz)
returns text[] language plpgsql stable security definer set search_path='' as $$
declare clean boolean;
begin
  clean:=p_proof is not null or p_initial_status in ('CONFIRMED','FIRST_USE_READY') or private.room_field_readiness_confirmed(p_room_id,p_at);
  return private.room_readiness_reasons_with_cleanliness(
    p_room_id,p_at,p_preparation_reservation_id,reasons,clean,p_proof,p_proof_at);
end $$;

-- Keep the existing public signature, owner and grants. No change to the
-- scheduler, write commands, base projection, historical or future clocks.
create or replace function public.get_room_board_arrival_projection(
  p_actor_profile_id uuid,
  p_session_id uuid,
  p_service_date date,
  p_room_id uuid default null
) returns setof jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  board record;
  result jsonb;
  arrival_status text;
  checkin_reasons text[];
  checkin_ready boolean;
  cleanliness record;
  field_confirmed boolean;
  auto_review_reasons text[];
  needs_cleanliness boolean;
begin
  -- Also deny an ineligible session when the room filter returns no rows.
  perform private.assert_attempt_actor_session(p_actor_profile_id, p_session_id, true);
  for board in
    select to_jsonb(b) as payload, b.id, b.projection_mode,
      b.display_check_in_at, b.evaluated_at, b.service_date,
      r.id as reservation_id, r.actual_check_in_at, r.created_at
    from public.get_room_board_projection(
      p_actor_profile_id, p_session_id, p_service_date, p_room_id
    ) b
    left join public.reservations r
      on b.projection_mode = 'LIVE' and r.id = b.display_reservation_id
      and r.status = 'active' and r.actual_checkout_at is null
    order by b.room_number
  loop
    result := board.payload;
    if board.projection_mode <> 'LIVE' then
      return next result || jsonb_build_object('arrival', null, 'initial_readiness_status', null);
      continue;
    end if;
    select * into strict cleanliness
    from private.room_cleanliness_state(board.id, board.evaluated_at);
    result := result || jsonb_build_object('initial_readiness_status', cleanliness.initial_readiness_status);
    -- The partial index rules out rooms without any confirmation. A hit is
    -- never proof: recheck cancellation, work, stay and audit linkage below.
    field_confirmed := false;
    if not cleanliness.actually_occupied and not cleanliness.inspection_ready
      and cleanliness.initial_readiness_status = 'NOT_APPLICABLE'
      and exists (
        select 1 from public.audit_events e
        where e.entity_type='room' and e.entity_id=board.id
          and e.event_type='room.field_readiness_confirmed'
          and e.reason_code='ADMIN_FIELD_READINESS_CONFIRMED'
          and e.effective_at<=board.evaluated_at
      ) then
      select exists (
        select 1 from private.room_field_readiness_evidence_from_state(
          board.id,board.evaluated_at,cleanliness.initial_readiness_status,
          cleanliness.inspection_ready,cleanliness.actually_occupied)
        where confirmed_at is not null
      ) into field_confirmed;
    end if;
    arrival_status := 'NONE';
    checkin_reasons := null;
    auto_review_reasons := null;
    checkin_ready := null;
    if board.reservation_id is not null then
      if board.actual_check_in_at is not null
        and board.display_check_in_at > board.evaluated_at then
        arrival_status := 'ROOM_MOVE_PENDING';
      elsif board.actual_check_in_at is not null then
        arrival_status := 'CHECKED_IN';
      elsif board.display_check_in_at > board.evaluated_at then
        arrival_status := 'SCHEDULED';
      else
        arrival_status := 'CHECKIN_PENDING';
      end if;
      if arrival_status in ('SCHEDULED', 'CHECKIN_PENDING')
        and (board.display_check_in_at at time zone 'Asia/Seoul')::date <= board.service_date then
        checkin_reasons := private.room_readiness_reasons_with_cleanliness(
          board.id, board.evaluated_at, board.reservation_id,
          private.room_block_reason_codes_before_initial_ready(board.id,board.evaluated_at,true,true,board.reservation_id),
          cleanliness.proof_submission_id is not null or
            cleanliness.initial_readiness_status in ('CONFIRMED','FIRST_USE_READY') or field_confirmed,
          cleanliness.proof_submission_id,cleanliness.proof_decided_at);
        if cleanliness.actually_occupied and not ('OCCUPIED'=any(checkin_reasons)) then
          checkin_reasons:=array_append(checkin_reasons,'OCCUPIED');
        end if;
        auto_review_reasons := private.reservation_auto_arrival_review_reasons(
          board.reservation_id,board.evaluated_at);
        checkin_reasons := checkin_reasons || auto_review_reasons;
        checkin_ready := cardinality(checkin_reasons) = 0;
      end if;
    end if;

    -- A due reservation uses the scheduler's judgment. Without one, compare
    -- the latest cleanliness evidence to actual use, never to a booking alone.
    if checkin_reasons is not null then
      needs_cleanliness := 'CLEANING_REQUIRED' = any(checkin_reasons);
      result := jsonb_set(result,'{readiness_reason_codes}',coalesce(result->'readiness_reason_codes','[]'::jsonb) || to_jsonb(auto_review_reasons));
      result := result || jsonb_build_object(
        'allocation_ready', checkin_ready,
        'readiness_status', case
          when checkin_ready then 'READY'
          when checkin_reasons <@ array['CLEANING_REQUIRED']::text[] then 'CLEANING_REQUIRED'
          else 'CHECKIN_BLOCKED' end
      );
    elsif cleanliness.actually_occupied and not (board.payload->>'occupied')::boolean then
      needs_cleanliness:=false;
      result:=result || jsonb_build_object('allocation_ready',false,'readiness_status','CHECKIN_BLOCKED');
      if not ((result->'readiness_reason_codes') ? 'OCCUPIED') then
        result:=jsonb_set(result,'{readiness_reason_codes}',(result->'readiness_reason_codes') || '["OCCUPIED"]'::jsonb);
      end if;
    else
      needs_cleanliness := not (board.payload->>'occupied')::boolean
        and (not (cleanliness.inspection_ready or
          cleanliness.initial_readiness_status in ('FIRST_USE_READY', 'CONFIRMED') or field_confirmed)
          or (board.payload->>'cleaning_required')::boolean);
      if needs_cleanliness then
        result := result || jsonb_build_object(
          'allocation_ready', false,
          'readiness_status', case when board.payload->>'readiness_status' = 'CHECKIN_BLOCKED'
            then 'CHECKIN_BLOCKED' else 'CLEANING_REQUIRED' end
        );
      end if;
    end if;
    if needs_cleanliness then
      if not ((result->'readiness_reason_codes') ? 'CLEANING_REQUIRED') then
        result := jsonb_set(result, '{readiness_reason_codes}',
          (result->'readiness_reason_codes') || '["CLEANING_REQUIRED"]'::jsonb);
      end if;
    end if;
    -- Preserve occupancy, schedule and cleaning-work status as independent
    -- facts. A presentation override cannot make a blocked room ready to use.
    if not (result->>'allocation_ready')::boolean then
      if result->>'canonical_primary_display_status' = 'READY' then
        result := jsonb_set(result, '{canonical_primary_display_status}',
          to_jsonb(case when needs_cleanliness and result->>'readiness_status' <> 'CHECKIN_BLOCKED'
            then 'CLEANING_REQUIRED'::text else 'BLOCKED'::text end));
      end if;
      if result->>'primary_display_status' = 'READY' then
        result := jsonb_set(result, '{primary_display_status}', result->'canonical_primary_display_status');
      end if;
    end if;
    return next result || jsonb_build_object('arrival', jsonb_build_object(
      'status', arrival_status,
      'checkInReady', checkin_ready,
      'reasonCodes', checkin_reasons,
      'actualCheckInAt', board.actual_check_in_at,
      'recordedAt', board.created_at
    ) || private.reservation_arrival_evidence(board.reservation_id,board.actual_check_in_at));
  end loop;
end
$$;
