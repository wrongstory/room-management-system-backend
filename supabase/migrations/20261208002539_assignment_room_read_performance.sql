-- #675: reduce repeated reads without changing public response contracts.
-- Preserve the approved planning-date, limit, metadata and fingerprint
-- patches to the original function. Abort on an unexpected upgrade input.
do $impact_source$
begin
  if (select encode(sha256(convert_to(replace(p.prosrc, E'\r\n', E'\n'), 'UTF8')), 'hex')
      from pg_catalog.pg_proc p
      where p.oid = 'private.assignment_commit_impact_at(date,timestamptz)'::regprocedure)
      is distinct from '4a3f71ba39adcebbdee06c24ff8489a1bc37761ec34fc90bc844bc91b6d3ce05' then
    raise exception 'ASSIGNMENT_COMMIT_IMPACT_SOURCE_DRIFT';
  end if;
end
$impact_source$;

-- Collect every preflight projection from the same candidate set. Commit still
-- validates the fingerprint under lock and calculates a fresh one after writes.
create or replace function private.assignment_commit_impact_at(
  p_service_date date,
  p_command_at timestamptz
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_fingerprint_payload jsonb;
  v_fingerprint text;
  v_committable jsonb;
  v_blocked jsonb;
  v_unassigned jsonb;
begin
  if p_service_date is null or p_command_at is null then
    raise exception using errcode = '22023', message = 'ASSIGNMENT_COMMIT_NOT_ALLOWED';
  end if;

  if exists (
    select 1 from public.cleaning_targets target
    where private.assignment_planning_includes_date(
      target.effective_service_date, p_service_date, p_command_at
    ) and target.status in ('unassigned', 'draft_assigned')
    offset 1000 limit 1
  ) then
    raise exception using errcode = '54000', message = 'ASSIGNMENT_COMMIT_LIMIT_EXCEEDED';
  end if;

  select
    coalesce(jsonb_agg(jsonb_build_object(
      'cleaningTargetId', candidate.target_id,
      'targetAssignmentVersion', candidate.target_assignment_version,
      'targetStatus', candidate.target_status,
      'availableFrom', candidate.target_available_from,
      'dueAt', candidate.target_due_at,
      'assignmentId', candidate.assignment_id,
      'revision', candidate.assignment_revision,
      'maidProfileId', candidate.maid_profile_id,
      'availabilityVersion', candidate.availability_version,
      'available', candidate.availability_day_available,
      'reasonCode', candidate.reason_code
    ) order by candidate.target_id), '[]'::jsonb),
    coalesce(jsonb_agg(jsonb_build_object(
      'assignmentId', candidate.assignment_id,
      'cleaningTargetId', candidate.target_id,
      'roomId', candidate.room_id,
      'roomNumber', candidate.room_number,
      'maidProfileId', candidate.maid_profile_id,
      'maidDisplayName', candidate.maid_display_name,
      'serviceDate', candidate.assignment_service_date,
      'sequenceNumber', candidate.sequence_number,
      'revision', candidate.assignment_revision,
      'targetAssignmentVersion', candidate.target_assignment_version,
      'expectedAvailabilityVersion', candidate.availability_version,
      'availableFrom', candidate.assignment_available_from,
      'dueAt', candidate.assignment_due_at
    ) order by candidate.sequence_number, candidate.target_id)
      filter (where candidate.target_status = 'draft_assigned' and candidate.reason_code is null),
      '[]'::jsonb),
    coalesce(jsonb_agg(jsonb_build_object(
      'assignmentId', candidate.assignment_id,
      'cleaningTargetId', candidate.target_id,
      'roomId', candidate.room_id,
      'roomNumber', candidate.room_number,
      'maidProfileId', candidate.maid_profile_id,
      'maidDisplayName', candidate.maid_display_name,
      'serviceDate', candidate.assignment_service_date,
      'sequenceNumber', candidate.sequence_number,
      'revision', candidate.assignment_revision,
      'targetAssignmentVersion', candidate.target_assignment_version,
      'currentAvailabilityVersion', candidate.availability_version,
      'reasonCodes', jsonb_build_array(candidate.reason_code),
      'availableFrom', candidate.target_available_from,
      'dueAt', candidate.target_due_at
    ) order by candidate.sequence_number nulls last, candidate.target_id)
      filter (where candidate.target_status = 'draft_assigned' and candidate.reason_code is not null),
      '[]'::jsonb),
    coalesce(jsonb_agg(jsonb_build_object(
      'cleaningTargetId', candidate.target_id,
      'roomId', candidate.room_id,
      'roomNumber', candidate.room_number,
      'serviceDate', (select target.effective_service_date from public.cleaning_targets target
                      where target.id = candidate.target_id),
      'status', candidate.target_status,
      'targetAssignmentVersion', candidate.target_assignment_version,
      'availableFrom', candidate.target_available_from,
      'dueAt', candidate.target_due_at
    ) order by candidate.room_number, candidate.target_id)
      filter (where candidate.target_status = 'unassigned'), '[]'::jsonb)
  into v_fingerprint_payload, v_committable, v_blocked, v_unassigned
  from private.assignment_commit_candidates_at(p_service_date, p_command_at) candidate;

  v_fingerprint := encode(extensions.digest(jsonb_build_object(
    'serviceDate', p_service_date,
    'items', v_fingerprint_payload
  )::text, 'sha256'), 'hex');

  return private.assignment_commit_read_metadata(jsonb_build_object(
    'serviceDate', p_service_date,
    'impactFingerprint', v_fingerprint,
    'committableDrafts', v_committable,
    'blockedDrafts', v_blocked,
    'remainingUnassignedTargets', v_unassigned
  ));
end;
$$;

create or replace function public.get_assignment_card_hydration(
  p_actor_profile_id uuid,p_session_id uuid,p_assignment_ids uuid[],p_expected_actor_role text
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare bindings jsonb; targets jsonb; profiles jsonb; attempts jsonb; submissions jsonb; schedules jsonb;
  target_ids uuid[]; maid_ids uuid[]; latest_attempt_ids uuid[];
  actor public.profiles;
begin
  -- Scope the batch before reading display data. The adapter still calls the
  -- authoritative schedule RPC after all display batches have completed.
  select * into actor from public.profiles where id = p_actor_profile_id;
  if actor.id is null or actor.status <> 'active' or actor.role not in ('admin','maid')
    or actor.role::text is distinct from p_expected_actor_role then
    raise exception using errcode='42501', message='ASSIGNMENT_ACCESS_REQUIRED';
  end if;
  if actor.must_change_password then
    raise exception using errcode='42501', message='PASSWORD_CHANGE_REQUIRED';
  end if;
  if not public.is_active_auth_session(actor.auth_user_id, p_session_id) then
    raise exception using errcode='42501', message='SESSION_REVOKED';
  end if;
  if p_assignment_ids is null or cardinality(p_assignment_ids) not between 1 and 100
    or cardinality(p_assignment_ids) <> (select count(distinct id) from unnest(p_assignment_ids) ids(id)) then
    raise exception using errcode='22023', message='ASSIGNMENT_SCHEDULE_QUERY_INVALID';
  end if;

  select jsonb_agg(jsonb_build_object('id',a.id,'cleaning_target_id',a.cleaning_target_id,
      'maid_profile_id',a.maid_profile_id) order by a.id),
    array_agg(distinct a.cleaning_target_id),array_agg(distinct a.maid_profile_id)
    into bindings,target_ids,maid_ids
  from public.cleaning_assignments a
  where a.id = any(p_assignment_ids)
    and (actor.role = 'admin' or (a.maid_profile_id = actor.id and a.notified_at is not null));
  if coalesce(jsonb_array_length(bindings), 0) <> cardinality(p_assignment_ids) then
    raise exception using errcode='42501', message='ASSIGNMENT_ACCESS_REQUIRED';
  end if;

  select coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) into targets from (
    select t.id,t.room_id,t.cleaning_kind,t.source,t.original_service_date,t.effective_service_date,
      t.carryover_count,t.status,t.assignment_version,t.room_type_snapshot,t.fee_snapshot,t.template_snapshot,
      jsonb_build_object('room_number',room.room_number) rooms
    from public.cleaning_targets t join public.rooms room on room.id=t.room_id
    where t.id=any(target_ids) order by t.id limit 1001
  ) r;
  select coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) into profiles from (
    select p.id,p.display_name from public.profiles p where p.id=any(maid_ids) order by p.id limit 1001
  ) r;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.attempt_number desc,r.id),'[]'::jsonb) into attempts from (
    select a.id,a.assignment_id,a.attempt_number,a.status,a.started_at from public.cleaning_attempts a
    where a.assignment_id=any(p_assignment_ids) order by a.attempt_number desc,a.id limit 1001
  ) r;
  select array_agg(r.id) into latest_attempt_ids from (
    select distinct on(a.assignment_id) a.id from public.cleaning_attempts a
    where a.assignment_id=any(p_assignment_ids) order by a.assignment_id,a.attempt_number desc,a.id
  ) r;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.version desc,r.cleaning_attempt_id),'[]'::jsonb) into submissions from (
    select s.cleaning_attempt_id,s.version,s.status from public.cleaning_submissions s
    where s.cleaning_attempt_id=any(latest_attempt_ids) order by s.version desc,s.cleaning_attempt_id limit 1001
  ) r;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.revision desc,r.cleaning_target_id),'[]'::jsonb) into schedules from (
    select s.cleaning_target_id,s.revision,s.effective_service_date,s.reason_code
    from public.cleaning_target_schedule_revisions s where s.cleaning_target_id=any(target_ids)
    order by s.revision desc,s.cleaning_target_id limit 1001
  ) r;
  -- 1001 is a sentinel, never a successful truncated response. Every relation
  -- retains the old exact-count cap, including all attempts for cancellation.
  if jsonb_array_length(targets)<>cardinality(target_ids)
    or jsonb_array_length(profiles)<>cardinality(maid_ids)
    or greatest(jsonb_array_length(targets),jsonb_array_length(profiles),jsonb_array_length(attempts),
      jsonb_array_length(submissions),jsonb_array_length(schedules))>1000 then
    raise exception using errcode='22023',message='ASSIGNMENT_HYDRATION_INCOMPLETE';
  end if;
  return jsonb_build_object('assignments',bindings,
    'targets',jsonb_build_object('rows',targets,'count',jsonb_array_length(targets)),
    'profiles',jsonb_build_object('rows',profiles,'count',jsonb_array_length(profiles)),
    'attempts',jsonb_build_object('rows',attempts,'count',jsonb_array_length(attempts)),
    'submissions',jsonb_build_object('rows',submissions,'count',jsonb_array_length(submissions)),
    'schedules',jsonb_build_object('rows',schedules,'count',jsonb_array_length(schedules)));
end $$;

-- Join only the public arrival facts. Keep the board payload and its field order/shape
-- independent of any private columns read from the reservation.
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
      return next result || jsonb_build_object('arrival', null);
      continue;
    end if;
    arrival_status := 'NONE';
    checkin_reasons := null;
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
        checkin_reasons := private.room_block_reason_codes(
          board.id, board.evaluated_at, true, true, board.reservation_id
        );
        checkin_ready := cardinality(checkin_reasons) = 0;
        if not checkin_ready then
          result := result || jsonb_build_object(
            'allocation_ready', false,
            'readiness_status', case
              when checkin_reasons <@ array['CLEANING_REQUIRED']::text[]
                then 'CLEANING_REQUIRED' else 'CHECKIN_BLOCKED' end
          );
        end if;
      end if;
    end if;
    return next result || jsonb_build_object('arrival', jsonb_build_object(
      'status', arrival_status,
      'checkInReady', checkin_ready,
      'reasonCodes', checkin_reasons,
      'actualCheckInAt', board.actual_check_in_at,
      'recordedAt', board.created_at
    ));
  end loop;
end
$$;
