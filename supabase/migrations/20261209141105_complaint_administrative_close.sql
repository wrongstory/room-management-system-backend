-- Administrative closure records why an original maid cannot respond. Reuse
-- the closed event so notification resolution and evidence retention observe
-- the same terminal fact as ordinary closure.
alter table public.complaint_case_events
  add column administrative_close_reason_code text,
  add constraint complaint_case_events_administrative_close_check check (
    administrative_close_reason_code is null or (
      administrative_close_reason_code in ('MAID_INACTIVE','MAID_DEPARTED')
      and event_type='closed' and from_status is not distinct from 'decided'
      and to_status='closed' and decision_id is not null and maid_response_id is null
      and compensation_decision_id is null
    )
  );
create unique index complaint_events_administrative_close_case_idx
  on public.complaint_case_events(complaint_case_id)
  where administrative_close_reason_code is not null;

create function private.complaint_administrative_close_reason(p_status public.account_status)
returns text language sql immutable set search_path='' as $$
  select case p_status when 'inactive' then 'MAID_INACTIVE' when 'departed' then 'MAID_DEPARTED' end
$$;
revoke all on function private.complaint_administrative_close_reason(public.account_status)
  from public,anon,authenticated,service_role;

-- Keep the existing response, appeal, correction, nullable-source and rework
-- guard branches. This transition needs its exact prior-decision event and
-- independent evidence of the original owner's current non-response status.
do $patch$
declare
  definition text;
  anchor text := '  if old.status=''acknowledged'' and new.status=''closed''';
begin
  definition := pg_get_functiondef('private.guard_complaint_case_projection()'::regprocedure);
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then
    raise exception 'COMPLAINT_ADMINISTRATIVE_CLOSE_GUARD_DRIFT';
  end if;
  execute replace(definition,anchor,$guard$  if old.status='decided' and new.status='closed'
    and new.current_decision_id=old.current_decision_id
    and new.first_decided_at is not distinct from old.first_decided_at
    and new.response_deadline is not distinct from old.response_deadline
    and not exists(select 1 from public.complaint_maid_responses response where response.complaint_case_id=old.id)
    and exists(
      select 1 from public.complaint_case_events event
      join public.profiles original_maid on original_maid.id=old.maid_profile_id
      join public.profiles closing_admin on closing_admin.id=event.actor_profile_id
      where event.complaint_case_id=old.id and event.event_type='closed'
        and event.from_status='decided' and event.to_status='closed'
        and event.case_version=new.version and event.decision_id=old.current_decision_id
        and event.occurred_at=new.updated_at
        and event.administrative_close_reason_code=private.complaint_administrative_close_reason(original_maid.status)
        and closing_admin.role='admin' and closing_admin.status='active' and not closing_admin.must_change_password
    ) then return new; end if;
$guard$||anchor);

  anchor := '      ''caseVersion'',k.case_version,''occurredAt'',k.occurred_at,';
  definition := pg_get_functiondef('public.list_complaint_history_page(uuid,uuid,bigint,integer)'::regprocedure);
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then
    raise exception 'COMPLAINT_ADMINISTRATIVE_CLOSE_HISTORY_DRIFT';
  end if;
  execute replace(definition,anchor,anchor||$history$
      'administrativeCloseReasonCode',k.administrative_close_reason_code,
      'actorProfileId',case when k.administrative_close_reason_code is not null and v_actor.role='admin'
        then k.actor_profile_id end,$history$);
end $patch$;

create or replace function private.get_complaint_projection(p_case_id uuid,p_actor_profile_id uuid)
returns jsonb language plpgsql stable set search_path='' as $$
declare v_case public.complaint_cases; v_decision public.complaint_decisions;
  v_response public.complaint_maid_responses; v_comp public.complaint_compensation_decisions;
  v_closure public.complaint_case_events; v_is_admin boolean; v_close_reason text;
begin
  select * into v_case from public.complaint_cases where id=p_case_id;
  if v_case.id is null then return null; end if;
  select * into v_decision from public.complaint_decisions where id=v_case.current_decision_id;
  select * into v_response from public.complaint_maid_responses where complaint_case_id=v_case.id;
  select * into v_comp from public.complaint_compensation_decisions where id=v_case.current_compensation_decision_id;
  select role='admin' and status='active' and not must_change_password into v_is_admin
    from public.profiles where id=p_actor_profile_id;
  if v_is_admin and v_case.status='decided' and v_response.id is null then
    select private.complaint_administrative_close_reason(status) into v_close_reason
      from public.profiles where id=v_case.maid_profile_id;
  end if;
  if v_case.status='closed' then
    select * into v_closure from public.complaint_case_events
    where complaint_case_id=v_case.id and administrative_close_reason_code is not null;
  end if;

  return private.complaint_projection(v_case)||jsonb_build_object(
    'currentDecision',private.complaint_decision_projection(v_decision),
    'maidResponse',private.complaint_response_projection(v_response),
    'reworkDecision',private.complaint_compensation_projection_for_actor(
      v_comp,v_case.current_decision_id,p_actor_profile_id))
    || case when v_close_reason is not null
      then jsonb_build_object('administrativeCloseEligibleReasonCode',v_close_reason) else '{}'::jsonb end
    || case when v_closure.id is not null then jsonb_build_object('administrativeClosure',
      jsonb_strip_nulls(jsonb_build_object('reasonCode',v_closure.administrative_close_reason_code,
        'occurredAt',v_closure.occurred_at, 'actorProfileId',case when v_is_admin then v_closure.actor_profile_id end)))
      else '{}'::jsonb end;
end $$;

create function public.administratively_close_complaint_case(
  p_actor_profile_id uuid,p_session_id uuid,p_complaint_id uuid,p_expected_version bigint,
  p_reason_code text,p_idempotency_key text,p_request_hash text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  command_name constant text := 'complaint.administrative_close';
  v_case public.complaint_cases;
  v_maid_status public.account_status;
  v_manual_penalty_reason text;
  v_result jsonb;
  v_at timestamptz;
begin
  perform private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  if p_reason_code is null or p_reason_code not in ('MAID_INACTIVE','MAID_DEPARTED') then
    raise exception using errcode='22023',message='INVALID_COMPLAINT_ADMINISTRATIVE_CLOSE_REASON';
  end if;

  v_result := private.replay_command(p_actor_profile_id,command_name,p_idempotency_key,p_request_hash);
  if v_result is not null then
    perform private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
    -- The manual penalty reason is immutable and stays out of command receipts.
    select manual_penalty_reason into v_manual_penalty_reason from public.complaint_cases
      where id=(v_result->>'id')::uuid;
    return v_result||case when v_manual_penalty_reason is not null
      then jsonb_build_object('reason',v_manual_penalty_reason) else '{}'::jsonb end;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  select * into v_case from public.complaint_cases where id=p_complaint_id for update;
  -- Account transitions use conflicting row locks. Keep either status change or
  -- closure entirely ahead of the other operation and check session after waits.
  perform 1 from public.profiles where id in (p_actor_profile_id,v_case.maid_profile_id) order by id for share;
  perform private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  if v_case.id is null then raise exception using errcode='P0002',message='COMPLAINT_NOT_FOUND'; end if;
  if v_case.version is distinct from p_expected_version then
    raise exception using errcode='40001',message='STALE_VERSION';
  end if;
  if v_case.status<>'decided' or v_case.current_decision_id is null
    or exists(select 1 from public.complaint_maid_responses response where response.complaint_case_id=v_case.id) then
    raise exception using errcode='55000',message='COMPLAINT_INVALID_TRANSITION';
  end if;
  select status into v_maid_status from public.profiles where id=v_case.maid_profile_id;
  if p_reason_code is distinct from private.complaint_administrative_close_reason(v_maid_status) then
    raise exception using errcode='55000',message='COMPLAINT_ADMINISTRATIVE_CLOSE_NOT_ELIGIBLE';
  end if;
  v_at := clock_timestamp();

  insert into public.complaint_case_events(complaint_case_id,event_type,from_status,to_status,case_version,
    actor_profile_id,decision_id,occurred_at,administrative_close_reason_code)
  values(v_case.id,'closed','decided','closed',v_case.version+1,p_actor_profile_id,
    v_case.current_decision_id,v_at,p_reason_code);
  update public.complaint_cases set status='closed',version=version+1,updated_at=v_at
  where id=v_case.id returning * into v_case;

  -- Emit via the existing typed writer, so the initial response action is
  -- resolved by the closure event. The account's push eligibility still applies.
  perform set_config('app.notification_writer_mode','typed_v1',true);
  insert into public.audit_events(actor_profile_id,event_type,entity_type,entity_id,effective_at,recorded_at,
    reason_code,after_state,idempotency_key)
  values(p_actor_profile_id,'complaint.closed','complaint_case',v_case.id,v_at,v_at,p_reason_code,
    jsonb_build_object('complaintId',v_case.id,'status','closed','version',v_case.version,
      'administrativeCloseReasonCode',p_reason_code,'decisionId',v_case.current_decision_id),
    private.audit_command_key(p_actor_profile_id,command_name,p_idempotency_key));

  v_result := private.get_complaint_projection(v_case.id,p_actor_profile_id);
  perform private.complete_command(p_actor_profile_id,command_name,p_idempotency_key,p_request_hash,v_case.id,v_result-'reason');
  return v_result;
end $$;

revoke all on function public.administratively_close_complaint_case(uuid,uuid,uuid,bigint,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.administratively_close_complaint_case(uuid,uuid,uuid,bigint,text,text,text) to service_role;

alter function private.operation_http_route(text) rename to operation_http_route_before_complaint_admin_close;
create function private.operation_http_route(p_route text) returns jsonb language sql immutable set search_path='' as $$
  select case p_route
    when 'administrativelyCloseComplaint' then jsonb_build_object(
      'routeId',p_route,'kind','BUSINESS_WRITE','authority','ACTIVE_SESSION','hashMode','CALLER',
      'commandName','complaint.administrative_close','keyArgument','p_idempotency_key')
    else private.operation_http_route_before_complaint_admin_close(p_route) end
$$;
revoke all on function private.operation_http_route(text),private.operation_http_route_before_complaint_admin_close(text)
  from public,anon,authenticated,service_role;
