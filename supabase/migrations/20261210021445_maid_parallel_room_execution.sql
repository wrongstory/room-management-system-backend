-- #706: execution remains scoped to the current assignment and its room.
create or replace function private.execute_cleaning_attempt_at(
  p_actor_profile_id uuid,p_attempt_id uuid,p_expected_execution_version bigint,
  p_expected_assignment_id uuid,p_expected_assignment_revision bigint,
  p_idempotency_key text,p_request_hash text,p_action text,p_command_at timestamptz
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_profile public.profiles%rowtype; v_attempt public.cleaning_attempts%rowtype;
  v_target public.cleaning_targets%rowtype; v_assignment public.cleaning_assignments%rowtype;
  v_command text; v_event text; v_replay jsonb; v_result jsonb; v_reason text;
  v_command_at timestamptz;
begin
  if p_action not in ('start','complete_field_work') or p_action is null
    or p_expected_execution_version is null or p_expected_execution_version<1
    or p_expected_assignment_revision is null or p_expected_assignment_revision<1
    or p_expected_assignment_id is null or p_attempt_id is null then
    raise exception using errcode='22023',message='INVALID_ATTEMPT_COMMAND';
  end if;
  select * into v_profile from public.profiles where id=p_actor_profile_id and status='active';
  if not found or v_profile.role<>'maid' then raise exception using errcode='42501',message='MAID_REQUIRED'; end if;
  v_command:='cleaning.attempt.'||p_action;
  v_event:=case when p_action='start' then 'cleaning.attempt_started' else 'cleaning.field_completed' end;
  v_replay:=private.replay_command(p_actor_profile_id,v_command,p_idempotency_key,p_request_hash);
  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  select * into v_profile from public.profiles where id=p_actor_profile_id and status='active' for share;
  if not found or v_profile.role<>'maid' then raise exception using errcode='42501',message='MAID_REQUIRED'; end if;
  if v_profile.must_change_password then raise exception using errcode='42501',message='PASSWORD_CHANGE_REQUIRED'; end if;
  select * into v_attempt from public.cleaning_attempts where id=p_attempt_id and maid_profile_id=p_actor_profile_id;
  if not found then raise exception using errcode='42501',message='ATTEMPT_ACCESS_REQUIRED'; end if;
  select * into v_target from public.cleaning_targets where id=v_attempt.cleaning_target_id for update;
  select * into v_assignment from public.cleaning_assignments where id=v_attempt.assignment_id for update;
  select * into v_attempt from public.cleaning_attempts where id=p_attempt_id for update;
  v_command_at:=coalesce(p_command_at,clock_timestamp());
  if not v_assignment.is_current or v_assignment.notified_at is null
    or v_assignment.maid_profile_id<>p_actor_profile_id
    or v_assignment.id<>p_expected_assignment_id
    or v_assignment.revision<>p_expected_assignment_revision
    or v_attempt.assignment_revision<>v_assignment.revision
    or v_target.assignment_version<>v_assignment.revision
    or v_target.status='cancelled' then
    raise exception using errcode='40001',message='ASSIGNMENT_VERSION_CONFLICT';
  end if;
  if v_replay is not null then return v_replay; end if;
  if v_attempt.execution_version<>p_expected_execution_version then
    raise exception using errcode='40001',message='ATTEMPT_VERSION_CONFLICT';
  end if;
  if p_action='start' then
    if v_attempt.status<>'scheduled' then raise exception using errcode='55000',message='ATTEMPT_INVALID_TRANSITION'; end if;
    v_reason:=private.activation_reason_at(v_target,v_assignment,v_command_at);
    if v_reason is not null then raise exception using errcode='55000',message=v_reason; end if;
    if v_assignment.notified_room_id_snapshot is distinct from v_target.room_id
      or (v_attempt.room_snapshot->>'roomId') is distinct from v_target.room_id::text then
      raise exception using errcode='40001',message='ASSIGNMENT_VERSION_CONFLICT';
    end if;
    if v_target.cleaning_kind='additional' and exists(
      select 1 from private.stay_room_segments segment
      join private.reservation_stays stay on stay.id=segment.stay_id
      where segment.room_id=v_target.room_id and segment.retired_at is null
        and stay.status in('scheduled','active')
        and segment.starts_at<=v_command_at
        and (segment.ends_at is null or segment.ends_at>v_command_at)
    ) then raise exception using errcode='55000',message='ATTEMPT_ACTIVATION_NOT_ALLOWED'; end if;
    update public.cleaning_attempts set status='in_progress',started_at=v_command_at,
      execution_version=execution_version+1 where id=p_attempt_id returning * into v_attempt;
    update public.cleaning_targets set status='in_progress' where id=v_target.id;
  else
    if v_attempt.status<>'in_progress' or v_attempt.started_at is null or v_attempt.started_at>v_command_at then
      raise exception using errcode='55000',message='ATTEMPT_INVALID_TRANSITION';
    end if;
    update public.cleaning_attempts set status='field_completed',field_completed_at=v_command_at,ended_at=v_command_at,
      execution_version=execution_version+1 where id=p_attempt_id returning * into v_attempt;
  end if;
  v_result:=private.attempt_execution_projection(v_attempt);
  insert into public.audit_events(event_type,entity_type,entity_id,actor_profile_id,actor_display_name_snapshot,
    effective_at,recorded_at,after_state,idempotency_key)
  values(v_event,'cleaning_attempt',v_attempt.id,p_actor_profile_id,v_profile.display_name,
    v_command_at,clock_timestamp(),v_result,private.audit_command_key(p_actor_profile_id,v_command,p_idempotency_key));
  perform private.complete_command(p_actor_profile_id,v_command,p_idempotency_key,p_request_hash,p_attempt_id,v_result);
  return v_result;
end;
$$;

-- A one-attempt finish capability must never strand other active attempts.
create or replace function private.guard_running_maid_account_change()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.account_lifecycle_version<>old.account_lifecycle_version then
    raise exception using errcode='23514',message='ACCOUNT_VERSION_CONFLICT';
  end if;
  if new.role is distinct from old.role or new.status is distinct from old.status then
    if old.role='maid' and exists(select 1 from public.cleaning_attempts a where a.maid_profile_id=old.id and a.status='in_progress') then
      if not (old.status='active' and new.status='deactivation_pending' and new.role='maid'
        and exists(select 1 from private.attempt_capability_grants g join public.cleaning_attempts a on a.id=g.attempt_id
          where g.actor_profile_id=old.id and g.kind='finish_current' and g.expires_at>clock_timestamp()
            and a.status='in_progress' and not exists(select 1 from private.attempt_capability_revocations r where r.capability_id=g.id)
            and not exists(select 1 from public.cleaning_attempts other_attempt
              where other_attempt.maid_profile_id=old.id and other_attempt.status='in_progress' and other_attempt.id<>a.id))) then
        raise exception using errcode='55000',message='ACCOUNT_EXECUTION_LIFECYCLE_REQUIRED';
      end if;
    end if;
    new.account_lifecycle_version:=old.account_lifecycle_version+1;
    -- A terminal/generic account change permanently revokes all grants. Restoring
    -- an account later cannot resurrect a previously authorized limited action.
    if new.role<>'maid' or new.status in ('inactive','departed')
      or (old.status in ('deactivation_pending','upload_only') and new.status='active') then
      insert into private.attempt_capability_revocations(capability_id,revoked_at,reason_code,actor_profile_id)
      select g.id,clock_timestamp(),'ACCOUNT_CHANGED',old.id from private.attempt_capability_grants g
      where g.actor_profile_id=old.id on conflict(capability_id) do nothing;
    end if;
  end if;
  return new;
end; $$;

-- The non-unique maid lookup index and all target/assignment guards remain.
drop index public.cleaning_attempts_one_in_progress_per_maid;
