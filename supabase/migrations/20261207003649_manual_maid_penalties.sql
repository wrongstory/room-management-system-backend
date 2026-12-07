-- #647: a disciplinary record can have a maid and a reason without a cleaning source.
alter table public.complaint_cases
  alter column room_id drop not null,
  alter column cleaning_target_id drop not null,
  alter column cleaning_attempt_id drop not null,
  alter column submission_id drop not null,
  alter column inspection_decision_id drop not null,
  add column manual_penalty_reason text,
  drop constraint complaint_cases_category_check,
  add constraint complaint_case_source_shape check (
    (category='manual_penalty'
      and num_nonnulls(room_id,cleaning_target_id,cleaning_attempt_id,submission_id,inspection_decision_id,
        original_earning_id,current_compensation_decision_id)=0
      and manual_penalty_reason is not null and char_length(manual_penalty_reason) between 1 and 500)
    or (category in ('cleanliness_general','bathroom_cleanliness','bedding_quality','trash_not_removed',
        'amenity_missing','damage_or_loss','odor_or_smoke','access_or_handover')
      and num_nonnulls(room_id,cleaning_target_id,cleaning_attempt_id,submission_id,inspection_decision_id)=5
      and manual_penalty_reason is null)
  );

-- Room-backed notifications keep their normal grouping. For roomless cases,
-- group by the validated complaint ID so notices still resolve on response.
alter table private.notification_groups
  drop constraint notification_groups_scope_kind_check,
  add constraint notification_groups_scope_kind_check check
    (scope_kind in ('room','payrollCycle','payrollProfile','availabilityRequest','complaintCase'));

alter table private.complaint_response_attention_events
  alter column room_id drop not null,
  alter column cleaning_target_id drop not null;

do $patch$
declare
  patch record;
  definition text;
begin
  for patch in select * from (values
    ('private.guard_complaint_case_projection()'::regprocedure,
      'new.room_id<>old.room_id or new.cleaning_target_id<>old.cleaning_target_id
    or new.cleaning_attempt_id<>old.cleaning_attempt_id or new.submission_id<>old.submission_id
    or new.inspection_decision_id<>old.inspection_decision_id',
      'row(new.room_id,new.cleaning_target_id,new.cleaning_attempt_id,new.submission_id,new.inspection_decision_id,new.manual_penalty_reason)
      is distinct from row(old.room_id,old.cleaning_target_id,old.cleaning_attempt_id,old.submission_id,old.inspection_decision_id,old.manual_penalty_reason)'),
    ('private.guard_complaint_case_projection()'::regprocedure,
      'if old.status=''under_review'' and new.status=''decided''',
      'if (old.status=''under_review'' or (old.status=''received'' and old.category=''manual_penalty'')) and new.status=''decided'''),
    ('private.complaint_projection(public.complaint_cases)'::regprocedure,
      '''receivedAt'',p_case.received_at,''updatedAt'',p_case.updated_at)',
      '''receivedAt'',p_case.received_at,''updatedAt'',p_case.updated_at)
      || case when p_case.category=''manual_penalty'' then jsonb_build_object(''reason'',p_case.manual_penalty_reason) else ''{}''::jsonb end'),
    -- Only the actor-aware read has the reason. Existing command RPCs use the
    -- single-argument projection for both their initial response and receipt.
    ('private.get_complaint_projection(uuid)'::regprocedure,
      'return private.complaint_projection(v_case)||jsonb_build_object(',
      'return (private.complaint_projection(v_case)-''reason'')||jsonb_build_object('),
    ('public.list_complaint_history_page(uuid,uuid,bigint,integer)'::regprocedure,
      '''caseVersion'',k.case_version,''occurredAt'',k.occurred_at,',
      '''caseVersion'',k.case_version,''occurredAt'',k.occurred_at,
      ''reason'',case when k.event_type=''received'' then v_case.manual_penalty_reason end,'),
    ('private.emit_notification_v1(text,uuid,uuid,text,text,text,text,uuid,uuid,uuid,timestamptz)'::regprocedure,
      'v_scope:=case c.group_scope_kind when ''room'' then p_room else p_deep_link_entity end;',
      'if p_room is null and c.group_scope_kind=''room'' and c.deep_link_kind=''complaintCase'' then
        c.group_scope_kind:=''complaintCase'';
      end if;
      v_scope:=case c.group_scope_kind when ''room'' then p_room else p_deep_link_entity end;'),
    ('private.notification_source_before_availability(text,uuid,uuid,text,uuid,uuid,uuid)'::regprocedure,
      'and e.room_id=p_room and e.cleaning_target_id=p_cleaning_target',
      'and e.room_id is not distinct from p_room and e.cleaning_target_id is not distinct from p_cleaning_target'),
    ('public.correct_complaint_decision(uuid,uuid,bigint,text,integer,boolean,text,text)'::regprocedure,
      'select * into v_prior from public.complaint_decisions where id=v_case.current_decision_id for share;',
      'if v_case.category=''manual_penalty'' and p_rework_required then
        raise exception using errcode=''22023'',message=''INVALID_COMPLAINT_REWORK'';
      end if;
      select * into v_prior from public.complaint_decisions where id=v_case.current_decision_id for share;')
  ) as edits(signature, before, after) loop
    definition := pg_get_functiondef(patch.signature);
    if (length(definition)-length(replace(definition,patch.before,''))) / length(patch.before) <> 1 then
      raise exception 'MANUAL_PENALTY_SOURCE_DRIFT: %',patch.signature;
    end if;
    execute replace(definition,patch.before,patch.after);
  end loop;
end $patch$;

create function public.create_manual_maid_penalty(
  p_actor_profile_id uuid,p_session_id uuid,p_maid_profile_id uuid,p_penalty_score integer,
  p_reason text,p_expected_version bigint,p_idempotency_key text,p_request_hash text
) returns jsonb language plpgsql security definer set search_path='' as $function$
declare
  command_name constant text := 'complaint.manual_penalty';
  normalized_reason text := btrim(p_reason,
    U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
  case_id uuid;
  decision_id uuid;
  event_id bigint;
  receipt jsonb;
  recorded_at timestamptz;
begin
  perform private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  if p_expected_version is distinct from 0 then
    raise exception using errcode='40001',message='STALE_VERSION';
  end if;
  if normalized_reason is null or char_length(normalized_reason) not between 1 and 500
    or p_penalty_score is null or p_penalty_score not between 1 and 10 then
    raise exception using errcode='22023',message='INVALID_MANUAL_MAID_PENALTY';
  end if;
  receipt := private.replay_command(p_actor_profile_id,command_name,p_idempotency_key,p_request_hash);
  perform private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  if receipt is not null then
    select manual_penalty_reason into strict normalized_reason from public.complaint_cases
      where id=(receipt->>'id')::uuid and category='manual_penalty';
    return receipt || jsonb_build_object('reason',normalized_reason);
  end if;

  perform 1 from public.profiles
    where id=p_maid_profile_id and role='maid' and status='active' for share;
  if not found then
    raise exception using errcode='22023',message='INVALID_MANUAL_MAID_PENALTY_TARGET';
  end if;
  perform private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  recorded_at := transaction_timestamp();

  insert into public.complaint_cases(maid_profile_id,category,manual_penalty_reason,
    status,received_by,received_at,updated_at)
  values(p_maid_profile_id,'manual_penalty',normalized_reason,'received',
    p_actor_profile_id,recorded_at,recorded_at) returning id into case_id;
  insert into public.complaint_case_events(complaint_case_id,event_type,from_status,to_status,case_version,
    actor_profile_id,occurred_at)
  values(case_id,'received',null,'received',1,p_actor_profile_id,recorded_at);

  insert into public.complaint_decisions(complaint_case_id,decision_version,decision_kind,
    finding,penalty_score,rework_required,decided_by,decided_at)
  values(case_id,1,'initial','confirmed',p_penalty_score,false,p_actor_profile_id,recorded_at)
  returning id into decision_id;
  update public.complaint_cases set status='decided',version=2,current_decision_id=decision_id,
    first_decided_at=recorded_at,response_deadline=recorded_at+interval '7 days'
  where id=case_id;
  insert into public.complaint_case_events(complaint_case_id,event_type,from_status,to_status,case_version,
    actor_profile_id,decision_id,occurred_at)
  values(case_id,'decided','received','decided',2,p_actor_profile_id,decision_id,recorded_at)
  returning id into event_id;

  perform private.emit_notification_v1('complaint.decided',p_actor_profile_id,p_maid_profile_id,
    'complaint_case_event',event_id::text,'벌점 등록','벌점이 등록되었습니다.',null,null,case_id,recorded_at);
  insert into public.audit_events(actor_profile_id,event_type,entity_type,entity_id,effective_at,
    reason_code,after_state,idempotency_key)
  values(p_actor_profile_id,'complaint.decided','complaint_case',case_id,recorded_at,'manual_penalty',
    jsonb_build_object('complaintId',case_id,'decisionId',decision_id,'maidProfileId',p_maid_profile_id,
      'penaltyScore',p_penalty_score,'status','decided','version',2),
    private.audit_command_key(p_actor_profile_id,command_name,p_idempotency_key));
  receipt := private.get_complaint_projection(case_id);
  perform private.complete_command(p_actor_profile_id,command_name,p_idempotency_key,p_request_hash,case_id,receipt);
  return receipt || jsonb_build_object('reason',normalized_reason);
end $function$;

revoke all on function public.create_manual_maid_penalty(uuid,uuid,uuid,integer,text,bigint,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.create_manual_maid_penalty(uuid,uuid,uuid,integer,text,bigint,text,text) to service_role;

alter function private.operation_http_route(text) rename to operation_http_route_before_manual_penalty;
create function private.operation_http_route(p_route text) returns jsonb language sql immutable set search_path='' as $$
  select case p_route
    when 'createManualMaidPenalty' then jsonb_build_object(
      'routeId',p_route,'kind','BUSINESS_WRITE','authority','ACTIVE_SESSION','hashMode','CALLER',
      'commandName','complaint.manual_penalty','keyArgument','p_idempotency_key')
    else private.operation_http_route_before_manual_penalty(p_route) end
$$;
revoke all on function private.operation_http_route(text),private.operation_http_route_before_manual_penalty(text)
  from public,anon,authenticated,service_role;
