-- #659. The four public change RPCs delegate to these two private command bodies.
-- Keep their existing role, availability, schedule, idempotency and notification paths.
do $migration$
declare
  command_signature regprocedure;
  command_definition text;
  old_guard constant text := $old$  if exists(select 1 from public.cleaning_attempts attempt where cleaning_target_id=t.id and private.attempt_blocks_assignment(attempt)) then
    raise exception using errcode='23514',message='ASSIGNMENT_ALREADY_STARTED'; end if;$old$;
  new_guard constant text := $new$  if exists(select 1 from public.cleaning_attempts attempt where cleaning_target_id=t.id and private.attempt_blocks_assignment(attempt)) then
    if p_action <> 'change' or t.status <> 'notified' or a.notified_at is null
      or p_maid is null or p_maid = a.maid_profile_id or t.cleaning_kind = 'reclean' then
      raise exception using errcode='23514',message='ASSIGNMENT_ALREADY_STARTED';
    end if;
    if a.id <> p_assignment or t.assignment_version <> p_version or a.revision <> p_version then
      raise exception using errcode='40001',message='ASSIGNMENT_VERSION_CONFLICT';
    end if;

    -- The command already owns the domain lock, target and current assignment.
    -- Recheck the admin after locking their profile, then change only A's unstarted revision.
    perform 1 from public.profiles where id=p_actor for share;
    perform private.assert_room_admin(p_actor);
    v_now := clock_timestamp();
    planning_day := private.assignment_report_day(t,a);
    if planning_day is distinct from (v_now at time zone 'Asia/Seoul')::date
      or (p_planning_date is not null and p_planning_date is distinct from planning_day) then
      raise exception using errcode='23514',message='ASSIGNMENT_ALREADY_STARTED';
    end if;

    update public.cleaning_attempts attempt
    set status='superseded', ended_at=v_now, end_reason='ASSIGNEE_CHANGED',
        execution_version=attempt.execution_version+1
    where attempt.cleaning_target_id=t.id and attempt.assignment_id=a.id
      and attempt.assignment_revision=a.revision and attempt.maid_profile_id=a.maid_profile_id
      and attempt.status='scheduled' and attempt.started_at is null
      and attempt.field_completed_at is null and attempt.ended_at is null;
    if not found or exists(select 1 from public.cleaning_attempts attempt
      where attempt.cleaning_target_id=t.id and private.attempt_blocks_assignment(attempt)) then
      raise exception using errcode='23514',message='ASSIGNMENT_ALREADY_STARTED';
    end if;
    -- Later validation failures roll back this retirement. Successful reassignment writes
    -- the ordinary A/B audit and notifications. B uses normal due-attempt activation.
  end if;$new$;
begin
  foreach command_signature in array array[
    'private.assignment_prestart_command_for_plan(uuid,text,uuid,uuid,bigint,uuid,integer,timestamptz,timestamptz,uuid,text,text,text,text,text,date)'::regprocedure,
    'private.assignment_prestart_command_for_plan_with_instruction(uuid,text,uuid,uuid,bigint,uuid,integer,timestamptz,timestamptz,uuid,text,text,text,text,text,date,text)'::regprocedure
  ] loop
    command_definition := replace(pg_get_functiondef(command_signature),E'\r\n',E'\n');
    if (length(command_definition)-length(replace(command_definition,old_guard,'')))/length(old_guard) <> 1 then
      raise exception 'SCHEDULED_ASSIGNEE_CHANGE_SOURCE_DRIFT: %',command_signature;
    end if;
    execute replace(command_definition,old_guard,new_guard);
  end loop;
end $migration$;
