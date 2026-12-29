-- #720. Asking to be relieved never cancels a target or changes the current
-- assignment. Rejecting a request keeps the current worker. An actual handover
-- after activation must still use a command with an execution-version check.
do $request_window$
declare
  signature regprocedure := 'private.assignment_prestart_command_for_plan(uuid,text,uuid,uuid,bigint,uuid,integer,timestamptz,timestamptz,uuid,text,text,text,text,text,date)'::regprocedure;
  definition text := replace(pg_get_functiondef(signature),E'\r\n',E'\n');
  target_lock text := $target$  select * into t from public.cleaning_targets where id=p_target for update;$target$;
  attempt_lock text := $attempt$  -- Match submission order. Completion shares the advisory lock. A decision first
  -- discovers the target without a row lock, then rechecks the locked request.
  if p_action='request' or (p_action='decision' and p_decision='rejected') then
    perform 1 from public.cleaning_attempts x where x.cleaning_target_id=p_target
      and private.attempt_blocks_assignment(x) order by x.id for update;
  end if;
$attempt$;
  previous text := $old$  if exists(select 1 from public.cleaning_attempts attempt where cleaning_target_id=t.id and private.attempt_blocks_assignment(attempt)) then
    raise exception using errcode='23514',message='ASSIGNMENT_ALREADY_STARTED'; end if;
  if t.status not in ('draft_assigned','notified') or (p_action in ('request','decision') and t.status<>'notified') then
    raise exception using errcode='23514',message='ASSIGNMENT_PRESTART_REQUIRED'; end if;$old$;
  replacement text := $new$  if p_action='request' or (p_action='decision' and p_decision='rejected') then
    if a.notified_at is null or a.ended_at is not null or a.revision is distinct from t.assignment_version then
      raise exception using errcode='23514',message='ASSIGNMENT_PRESTART_REQUIRED';
    end if;
    -- The reservation command, target and current assignment are already locked.
    -- A concurrent start is allowed, but a finished or stale attempt is not.
    if exists(select 1 from public.cleaning_attempts x where x.cleaning_target_id=t.id
        and private.attempt_blocks_assignment(x) and (
          x.assignment_id is distinct from a.id or x.maid_profile_id is distinct from a.maid_profile_id
          or x.assignment_revision is distinct from a.revision or x.field_completed_at is not null
          or x.ended_at is not null or not (
            (x.status='scheduled' and x.started_at is null and t.status='notified')
            or (x.status='in_progress' and x.started_at is not null and t.status='in_progress')
          ))) then
      raise exception using errcode='23514',message='ASSIGNMENT_ALREADY_STARTED';
    end if;
    if t.status not in ('notified','in_progress') or
      (t.status='in_progress' and not exists(select 1 from public.cleaning_attempts x
        where x.assignment_id=a.id and x.status='in_progress' and x.cleaning_target_id=t.id)) then
      raise exception using errcode='23514',message='ASSIGNMENT_PRESTART_REQUIRED';
    end if;
  else
    if exists(select 1 from public.cleaning_attempts attempt where cleaning_target_id=t.id and private.attempt_blocks_assignment(attempt)) then
      raise exception using errcode='23514',message='ASSIGNMENT_ALREADY_STARTED'; end if;
    if t.status not in ('draft_assigned','notified') or (p_action='decision' and t.status<>'notified') then
      raise exception using errcode='23514',message='ASSIGNMENT_PRESTART_REQUIRED'; end if;
  end if;$new$;
begin
  if (length(definition)-length(replace(definition,previous,'')))<>length(previous) then
    raise exception 'ASSIGNMENT_REQUEST_GUARD_DRIFT';
  end if;
  if (length(definition)-length(replace(definition,target_lock,'')))<>length(target_lock) then
    raise exception 'ASSIGNMENT_REQUEST_LOCK_SOURCE_DRIFT';
  end if;
  definition:=replace(definition,target_lock,attempt_lock||target_lock);
  execute replace(definition,previous,replacement);
end
$request_window$;

-- A worker can finish while the request is pending. Keep the request as
-- history, without leaving an administrator action on an already finished job.
create function private.close_completed_assignment_request()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.assignment_change_requests set status='superseded'
    where assignment_id=new.assignment_id and cleaning_target_id=new.cleaning_target_id
      and status='pending';
  return null;
end;
$$;
revoke all on function private.close_completed_assignment_request() from public,anon,authenticated,service_role;
create trigger close_completed_assignment_request after update of field_completed_at on public.cleaning_attempts
  for each row when (old.field_completed_at is null and new.field_completed_at is not null)
  execute function private.close_completed_assignment_request();

-- A terminal request is evidence only for its own action. Neither the
-- caller setting alone nor a different assignment's receipt suffices.
alter function private.notification_resolution_is_valid(text,text,text,text,text)
  rename to notification_resolution_before_request_close;
revoke all on function private.notification_resolution_before_request_close(text,text,text,text,text)
  from public,anon,authenticated,service_role;
create function private.notification_resolution_is_valid(
  p_event_family text,p_source_kind text,p_source_id text,p_terminal_kind text,p_terminal_id text
) returns boolean language plpgsql volatile security definer set search_path='' as $$
begin
  if p_terminal_kind='assignment_request_superseded' then
    return coalesce(p_event_family='assignment.cancellation_requested'
      and p_source_kind='assignment_change_request' and p_source_id=p_terminal_id
      and exists(select 1 from public.assignment_change_requests q
        join public.cleaning_assignments a on a.id=q.assignment_id
        where q.id=p_source_id::uuid and q.status='superseded'
          and q.cleaning_target_id=a.cleaning_target_id and q.maid_profile_id=a.maid_profile_id
          and (not a.is_current or exists(select 1 from public.cleaning_attempts x
            where x.assignment_id=a.id and x.field_completed_at is not null))),false);
  end if;
  return private.notification_resolution_before_request_close(
    p_event_family,p_source_kind,p_source_id,p_terminal_kind,p_terminal_id);
exception when invalid_text_representation then return false;
end;
$$;
revoke all on function private.notification_resolution_is_valid(text,text,text,text,text)
  from public,anon,authenticated,service_role;

-- Both the field-completion trigger and the existing reassignment trigger can
-- supersede a request. Resolve only that request's legacy and v1 notices.
create function private.resolve_superseded_assignment_notice()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  previous_kind text:=current_setting('app.notification_terminal_kind',true);
  previous_id text:=current_setting('app.notification_terminal_id',true);
begin
  perform set_config('app.notification_terminal_kind','assignment_request_superseded',true);
  perform set_config('app.notification_terminal_id',new.id::text,true);
  perform private.resolve_notifications_v1('assignment.cancellation_requested',
    'assignment_change_request',new.id::text,clock_timestamp());
  perform set_config('app.notification_terminal_kind',coalesce(previous_kind,''),true);
  perform set_config('app.notification_terminal_id',coalesce(previous_id,''),true);
  update public.notifications set resolved_at=clock_timestamp()
    where dedupe_key='assignment-request:'||new.id::text and requires_action and resolved_at is null;
  return null;
end;
$$;
revoke all on function private.resolve_superseded_assignment_notice() from public,anon,authenticated,service_role;
create trigger resolve_superseded_assignment_notice after update of status on public.assignment_change_requests
  for each row when (old.status='pending' and new.status='superseded')
  execute function private.resolve_superseded_assignment_notice();
