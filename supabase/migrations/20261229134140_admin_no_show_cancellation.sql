-- #720, 2026-12-29. A maid can ask to relinquish an assignment, but only
-- an active business administrator can retire a checkout as unused.
-- This migration installs code only. It never changes an existing reservation.

-- Extend the two revocation reason allowlists without relaxing any old rule.
do $reasons$
declare item record; expression text;
begin
  for item in select * from (values
    ('attempt_capability_revocations','attempt_capability_revocations_reason_code_check'),
    ('offline_work_lease_revocations','offline_work_lease_revocations_reason_code_check')
  ) x(table_name,constraint_name) loop
    select pg_get_expr(c.conbin,c.conrelid) into strict expression from pg_catalog.pg_constraint c
      where c.conrelid=('private.'||item.table_name)::regclass and c.conname=item.constraint_name and c.contype='c';
    execute format('alter table private.%I drop constraint %I',item.table_name,item.constraint_name);
    execute format('alter table private.%I add constraint %I check ((%s) or reason_code=''GUEST_NO_SHOW'')',
      item.table_name,item.constraint_name,expression);
  end loop;
end $reasons$;

-- Return a hint only for an assignment in the authorized, bounded input batch.
-- A future checkout plan is deliberately ineligible. Only materialized duties
-- may be retired independently of a reservation's future lifecycle.
create function private.no_show_assignment_candidate(p_target uuid,p_assignments uuid[],p_at timestamptz)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('assignmentId',a.id,'attemptId',x.id,'executionVersion',x.execution_version)
  from public.cleaning_targets t
  join public.rooms room on room.id=t.room_id and room.active and room.data_status='verified'
  join public.cleaning_assignments a on a.cleaning_target_id=t.id and a.is_current
  left join public.cleaning_attempts x on x.assignment_id=a.id and x.cleaning_target_id=t.id
  where t.id=p_target and t.cleaning_kind='checkout'
    and t.source in ('scheduled_checkout','manual_checkout','stay_room_move_checkout')
    and t.reclean_of_attempt_id is null and t.complaint_compensation_decision_id is null
    and a.id=any(p_assignments) and a.revision=t.assignment_version
    and a.ended_at is null and a.notified_at is not null
    and (x.id is null or (x.assignment_revision=a.revision and x.maid_profile_id=a.maid_profile_id
      and x.ended_at is null and x.field_completed_at is null))
    and ((t.status='notified' and (x.id is null or (x.status='scheduled' and x.started_at is null)))
      or (t.status='in_progress' and x.status='in_progress' and x.started_at<=p_at))
    and (exists(
      select 1 from public.checkout_cleaning_obligations o join public.reservations r on r.id=o.reservation_id
      where o.id=t.checkout_obligation_id and o.reservation_id=t.reservation_id and o.room_id=t.room_id
        and o.planned_cleaning_target_id=t.id and o.current_cleaning_target_id=t.id and o.status='materialized'
        and r.status='checked_out' and r.actual_checkout_at<=p_at and o.completion_submission_id is null
    ) or exists(
      select 1 from private.stay_segment_checkout_obligations o join private.reservation_stays st on st.id=o.stay_id
      where o.id=t.stay_segment_checkout_obligation_id and o.room_id=t.room_id and st.reservation_id=t.reservation_id
        and o.cleaning_target_id=t.id and o.status='materialized' and o.available_from<=p_at
        and o.completion_submission_id is null
    ))
    and not exists(select 1 from public.checkout_presence_incidents i where i.room_id=t.room_id and i.status='open')
    and not exists(select 1 from public.cleaning_attempts h where h.cleaning_target_id=t.id and
      (h.field_completed_at is not null or h.status not in ('scheduled','in_progress','superseded','interrupted')
        or (h.id is distinct from x.id and h.status in ('scheduled','in_progress'))
        or exists(select 1 from public.cleaning_submissions s where s.cleaning_attempt_id=h.id)))
    and not exists(select 1 from private.photo_upload_operations op
      left join private.photo_upload_states st on st.operation_id=op.id
      where op.cleaning_target_id=t.id and (st.status is null or st.status not in ('accepted','compensated')))
    and not exists(select 1 from private.photo_upload_admissions ad where ad.cleaning_target_id=t.id
      and ad.expires_at>p_at and not exists(select 1 from private.photo_upload_admission_bindings b where b.admission_id=ad.id))
    and (select c.actually_occupied is false from private.room_cleanliness_state(t.room_id,p_at) c)
$$;
revoke all on function private.no_show_assignment_candidate(uuid,uuid[],timestamptz)
  from public,anon,authenticated,service_role;

-- Keep the existing session checks and the five bounded hydration relations.
-- Avoid a second network round trip and never return the hint to a maid.
do $hydrate$
declare definition text;
  needle text:=$old$select coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) into targets from ($old$;
  replacement text:=$new$select coalesce(jsonb_agg(to_jsonb(r) ||
    case when actor.role='admin' and r.cleaning_kind='checkout' and r.status in ('notified','in_progress') then
      coalesce((select jsonb_build_object('noShowCancellation',candidate)
        from private.no_show_assignment_candidate(r.id,p_assignment_ids,statement_timestamp()) as c(candidate)
        where candidate is not null),'{}'::jsonb)
    else '{}'::jsonb end),'[]'::jsonb) into targets from ($new$;
begin
  definition:=pg_get_functiondef('public.get_assignment_card_hydration(uuid,uuid,uuid[],text)'::regprocedure);
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'NO_SHOW_HYDRATION_SOURCE_DRIFT';
  end if;
  execute replace(definition,needle,replacement);
end $hydrate$;

-- Only authoritative terminal evidence may resolve the old assignment card.
alter function private.notification_resolution_is_valid(text,text,text,text,text)
  rename to notification_resolution_before_no_show;
revoke all on function private.notification_resolution_before_no_show(text,text,text,text,text)
  from public,anon,authenticated,service_role;
create function private.notification_resolution_is_valid(
  p_event_family text,p_source_kind text,p_source_id text,p_terminal_kind text,p_terminal_id text
) returns boolean language plpgsql volatile security definer set search_path='' as $$
begin
  if p_terminal_kind='audit_event' and p_source_kind='cleaning_assignment' and exists (
    select 1 from public.audit_events e
    join public.cleaning_assignments a on a.id::text=p_source_id and a.id::text=e.after_state->>'assignmentId'
    join public.cleaning_targets t on t.id=a.cleaning_target_id and t.id::text=e.after_state->>'cleaningTargetId'
    join private.notification_event_catalog c on c.event_family=p_event_family
      and c.resolver_kind='assignment_terminal' and c.source_entity_kind=p_source_kind
    where e.id::text=p_terminal_id and e.event_type='assignment.no_show_cancelled'
      and e.entity_type='room' and e.entity_id=t.room_id and e.reason_code='GUEST_NO_SHOW'
      and not a.is_current and a.ended_at=e.effective_at and a.change_reason_code=e.reason_code
      and t.status='cancelled' and t.cancelled_at=e.effective_at and t.cancelled_by=e.actor_profile_id
      and t.cancellation_reason_code=e.reason_code and t.assignment_version=a.revision+1
  ) then return true; end if;
  return private.notification_resolution_before_no_show(p_event_family,p_source_kind,p_source_id,p_terminal_kind,p_terminal_id);
end $$;
revoke all on function private.notification_resolution_is_valid(text,text,text,text,text)
  from public,anon,authenticated,service_role;

create function public.cancel_no_show_cleaning_assignment(
  p_actor_profile_id uuid,p_session_id uuid,p_cleaning_target_id uuid,
  p_expected_assignment_id uuid,p_expected_assignment_version bigint,
  p_expected_attempt_id uuid,p_expected_execution_version bigint,
  p_idempotency_key text,p_request_hash text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor public.profiles; target public.cleaning_targets; assignee public.cleaning_assignments;
  attempt public.cleaning_attempts; result jsonb; candidate jsonb; cancelled_time timestamptz;
  audit_id uuid; notice record;
  command_name constant text:='assignment.cancel_no_show';
  previous_kind text:=current_setting('app.notification_terminal_kind',true);
  previous_id text:=current_setting('app.notification_terminal_id',true);
begin
  actor:=private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  if p_cleaning_target_id is null or p_expected_assignment_id is null
    or p_expected_assignment_version is null or p_expected_assignment_version<1
    or (p_expected_attempt_id is null)<>(p_expected_execution_version is null)
    or p_expected_execution_version<1 then
    raise exception using errcode='22023',message='ASSIGNMENT_NO_SHOW_INVALID';
  end if;

  -- Serialize with start, completion, reassignment, checkout and scheduler.
  -- Take the same actor/session locks as other reservation commands.
  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  perform 1 from public.profiles where id=actor.id for share;
  perform 1 from auth.sessions where id=p_session_id and user_id=actor.auth_user_id for share;
  result:=private.replay_command(actor.id,command_name,p_idempotency_key,p_request_hash);
  actor:=private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  if result is not null then return result; end if;
  perform set_config('app.notification_writer_mode','typed_v1',true);

  -- Match submission's attempt -> target order. Re-read eligibility after all
  -- locks, including when a caller claims that an attempt does not yet exist.
  select * into attempt from public.cleaning_attempts where id=p_expected_attempt_id
    and cleaning_target_id=p_cleaning_target_id for update;
  select * into target from public.cleaning_targets where id=p_cleaning_target_id for update;
  select * into assignee from public.cleaning_assignments where cleaning_target_id=target.id and is_current for update;
  perform 1 from public.rooms where id=target.room_id for update;
  perform 1 from public.checkout_cleaning_obligations where id=target.checkout_obligation_id for update;
  perform 1 from private.stay_segment_checkout_obligations where id=target.stay_segment_checkout_obligation_id for update;
  actor:=private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  cancelled_time:=clock_timestamp();
  candidate:=private.no_show_assignment_candidate(target.id,array[assignee.id],cancelled_time);
  if candidate is null or assignee.id is distinct from p_expected_assignment_id
    or target.assignment_version is distinct from p_expected_assignment_version
    or attempt.id is distinct from p_expected_attempt_id
    or attempt.execution_version is distinct from p_expected_execution_version
    or candidate is distinct from jsonb_build_object('assignmentId',p_expected_assignment_id,
      'attemptId',p_expected_attempt_id,'executionVersion',p_expected_execution_version) then
    raise exception using errcode='40001',message='ASSIGNMENT_NO_SHOW_CONFLICT';
  end if;

  if attempt.id is not null then
    update public.cleaning_attempts set
      status=case when attempt.status='scheduled' then 'superseded'::public.attempt_status
        else 'interrupted'::public.attempt_status end,
      ended_at=cancelled_time,end_reason='GUEST_NO_SHOW',execution_version=execution_version+1
      where id=attempt.id;
  end if;
  -- Revoke any remaining limited work and offline grants, including those of
  -- a former assignee on this same target. Keep evidence and historical reads.
  insert into private.attempt_capability_revocations(capability_id,revoked_at,reason_code,actor_profile_id)
    select g.id,cancelled_time,'GUEST_NO_SHOW',actor.id from private.attempt_capability_grants g
    join public.cleaning_attempts x on x.id=g.attempt_id where x.cleaning_target_id=target.id
    on conflict(capability_id) do nothing;
  insert into private.offline_work_lease_revocations(lease_id,revoked_at,reason_code,metadata_expires_at)
    select l.id,cancelled_time,'GUEST_NO_SHOW',l.metadata_expires_at from private.offline_work_leases l
    join public.cleaning_attempts x on x.id=l.attempt_id where x.cleaning_target_id=target.id
      and l.metadata_expires_at>cancelled_time on conflict(lease_id) do nothing;
  update public.room_pin_access_leases set revoked_at=cancelled_time,revoke_reason_code='GUEST_NO_SHOW'
    where cleaning_target_id=target.id and revoked_at is null;
  -- The existing assignment end triggers revoke PIN entitlements and
  -- supersede this assignment's outstanding change request.
  update public.cleaning_assignments set is_current=false,ended_at=cancelled_time,change_reason_code='GUEST_NO_SHOW'
    where id=assignee.id;
  update public.cleaning_targets set status='cancelled',assignment_version=assignment_version+1,
    cancelled_at=cancelled_time,cancelled_by=actor.id,cancellation_reason_code='GUEST_NO_SHOW' where id=target.id;
  if target.checkout_obligation_id is not null then
    update public.checkout_cleaning_obligations set status='cancelled',version=version+1,
      cancelled_at=cancelled_time,cancellation_reason_code='GUEST_NO_SHOW'
      where id=target.checkout_obligation_id and current_cleaning_target_id=target.id and status='materialized';
  else
    update private.stay_segment_checkout_obligations set status='cancelled',version=version+1
      where id=target.stay_segment_checkout_obligation_id and cleaning_target_id=target.id and status='materialized';
  end if;
  if not found then raise exception using errcode='40001',message='ASSIGNMENT_NO_SHOW_CONFLICT'; end if;
  update public.rooms set state_version=state_version+1 where id=target.room_id;

  result:=jsonb_build_object('status','cancelled','cleaningTargetId',target.id,'assignmentId',assignee.id,
    'attemptId',attempt.id,'reasonCode','GUEST_NO_SHOW');
  insert into public.audit_events(actor_profile_id,actor_display_name_snapshot,event_type,entity_type,entity_id,
    effective_at,reason_code,before_state,after_state,request_hash,idempotency_key)
  values(actor.id,actor.display_name,'assignment.no_show_cancelled','room',target.room_id,cancelled_time,
    'GUEST_NO_SHOW',jsonb_build_object('assignmentVersion',target.assignment_version,'maidProfileId',assignee.maid_profile_id,
      'executionVersion',attempt.execution_version,'attemptStatus',attempt.status,'targetStatus',target.status),
    result,p_request_hash,private.audit_command_key(actor.id,command_name,p_idempotency_key))
    returning id into audit_id;

  perform set_config('app.notification_terminal_kind','audit_event',true);
  perform set_config('app.notification_terminal_id',audit_id::text,true);
  for notice in select distinct n.event_family,n.source_entity_kind,n.source_entity_id
    from public.notifications n join private.notification_event_catalog c on c.event_family=n.event_family
    where n.contract_version=1 and n.source_entity_kind='cleaning_assignment' and n.source_entity_id=assignee.id::text
      and n.resolved_at is null and c.resolver_kind='assignment_terminal'
  loop
    perform private.resolve_notifications_v1(notice.event_family,notice.source_entity_kind,notice.source_entity_id,cancelled_time);
  end loop;
  perform set_config('app.notification_terminal_kind',coalesce(previous_kind,''),true);
  perform set_config('app.notification_terminal_id',coalesce(previous_id,''),true);
  perform private.emit_notification_v1('assignment.prestart_unassigned',actor.id,assignee.maid_profile_id,
    'cleaning_assignment',assignee.id::text,'퇴실 청소 취소','관리자가 객실 미사용을 확인해 퇴실 청소를 취소했습니다.',
    target.room_id,target.id,target.id,cancelled_time);

  perform private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  perform private.complete_command(actor.id,command_name,p_idempotency_key,p_request_hash,assignee.id,result);
  return result;
end $$;
revoke all on function public.cancel_no_show_cleaning_assignment(uuid,uuid,uuid,uuid,bigint,uuid,bigint,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.cancel_no_show_cleaning_assignment(uuid,uuid,uuid,uuid,bigint,uuid,bigint,text,text)
  to service_role;

alter function private.operation_http_route(text) rename to operation_http_route_before_no_show;
revoke all on function private.operation_http_route_before_no_show(text) from public,anon,authenticated,service_role;
create function private.operation_http_route(p_route text) returns jsonb language sql immutable set search_path='' as $$
  select case when p_route='cancelNoShowCleaningAssignment' then jsonb_build_object(
    'routeId',p_route,'kind','BUSINESS_WRITE','authority','ACTIVE_SESSION','hashMode','CALLER',
    'commandName','assignment.cancel_no_show','keyArgument','p_idempotency_key')
  else private.operation_http_route_before_no_show(p_route) end
$$;
revoke all on function private.operation_http_route(text) from public,anon,authenticated,service_role;

-- A prior approval can have been consumed by automatic check-in even when
-- nobody used the room. The cancellation is a basis for a subsequent admin
-- observation, never proof of completed work. Keep all the existing checks
-- for occupancy, later activity, other duties and initial readiness.
do $field$
declare definition text;
  needle text:=$old$e.event_type='room.ready_corrected'
    and e.reason_code='ADMIN_ROOM_READY_CORRECTION' and e.effective_at<=p_at
    and exists(select 1 from public.cleaning_targets t
      join public.cleaning_attempts a on a.cleaning_target_id=t.id
      where t.room_id=p_room and t.cancelled_at=e.effective_at
        and a.started_at is not null and a.started_at<=e.effective_at
        and private.room_ready_cancelled_attempt(a))$old$;
  extra text:=$new$ or (e.event_type='assignment.no_show_cancelled' and e.reason_code='GUEST_NO_SHOW'
    and e.effective_at<=p_at and e.after_state->>'status'='cancelled'
    and e.after_state->>'reasonCode'=e.reason_code
    and exists(select 1 from public.cleaning_targets t
      join public.cleaning_assignments a on a.cleaning_target_id=t.id
      left join public.cleaning_attempts x on x.assignment_id=a.id
      where t.room_id=p_room and t.cleaning_kind='checkout' and t.status='cancelled' and t.cancelled_at=e.effective_at
        and t.cancelled_by=e.actor_profile_id and t.cancellation_reason_code=e.reason_code
        and t.id::text=e.after_state->>'cleaningTargetId' and a.id::text=e.after_state->>'assignmentId'
        and a.maid_profile_id::text=e.before_state->>'maidProfileId' and a.notified_at is not null
        and a.revision+1=t.assignment_version and a.revision::text=e.before_state->>'assignmentVersion'
        and not a.is_current and a.ended_at=e.effective_at and a.change_reason_code=e.reason_code
        and (
          (x.id is null and e.before_state->>'targetStatus'='notified'
            and e.before_state->'attemptStatus'='null'::jsonb and e.before_state->'executionVersion'='null'::jsonb
            and e.after_state->'attemptId'='null'::jsonb)
          or (x.cleaning_target_id=t.id and x.assignment_revision=a.revision and x.maid_profile_id=a.maid_profile_id
            and x.id::text=e.after_state->>'attemptId' and (x.execution_version-1)::text=e.before_state->>'executionVersion'
            and x.ended_at=e.effective_at and x.end_reason=e.reason_code and x.field_completed_at is null
            and ((e.before_state->>'targetStatus'='notified' and e.before_state->>'attemptStatus'='scheduled'
                    and x.status='superseded' and x.started_at is null)
              or (e.before_state->>'targetStatus'='in_progress' and e.before_state->>'attemptStatus'='in_progress'
                    and x.status='interrupted' and x.started_at<=e.effective_at)))
        ))))$new$;
begin
  definition:=replace(pg_get_functiondef(
    'private.room_field_readiness_evidence_from_state(uuid,timestamptz,text,boolean,boolean)'::regprocedure),E'\r\n',E'\n');
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'NO_SHOW_FIELD_READINESS_SOURCE_DRIFT';
  end if;
  execute replace(definition,needle,'(('||needle||')'||extra);
end $field$;
