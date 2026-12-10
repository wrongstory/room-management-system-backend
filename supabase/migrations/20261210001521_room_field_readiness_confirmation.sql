-- A past administrative cancellation is not an inspection approval. A currently
-- vacant room may receive a NEW, attributable physical-readiness observation
-- only when that exact cancellation is proved and no later use/work occurred.
-- Installing this migration changes no operational rows.
create index audit_room_field_readiness_idx on public.audit_events(entity_id,effective_at desc)
  where entity_type='room' and event_type='room.field_readiness_confirmed';

create function private.room_field_readiness_evidence(p_room uuid,p_at timestamptz)
returns table(basis_audit_id uuid,basis_at timestamptz,confirmed_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare facts record; basis public.audit_events;
begin
  select * into strict facts from private.room_cleanliness_state(p_room,p_at);
  if facts.actually_occupied or facts.inspection_ready or facts.initial_readiness_status<>'NOT_APPLICABLE'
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
revoke all on function private.room_field_readiness_evidence(uuid,timestamptz) from public,anon,authenticated,service_role;

create function private.room_field_readiness_confirmed(p_room uuid,p_at timestamptz)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from private.room_field_readiness_evidence(p_room,p_at) where confirmed_at is not null)
$$;
revoke all on function private.room_field_readiness_confirmed(uuid,timestamptz) from public,anon,authenticated,service_role;

-- Preserve the OIDs and every occupancy/PIN/preparation/inspection condition.
-- The new observation is its own proof; no synthetic submission ID is issued.
do $readiness$
declare definition text; needle text; replacement text;
begin
  definition:=pg_get_functiondef('private.room_readiness_reasons_from_state(uuid,timestamptz,uuid,text[],text,uuid,timestamptz)'::regprocedure);
  needle:='clean:=p_proof is not null or p_initial_status in (''CONFIRMED'',''FIRST_USE_READY'');';
  replacement:='clean:=p_proof is not null or p_initial_status in (''CONFIRMED'',''FIRST_USE_READY'') or private.room_field_readiness_confirmed(p_room_id,p_at);';
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'ROOM_FIELD_READINESS_SOURCE_DRIFT'; end if;
  execute replace(definition,needle,replacement);

  definition:=pg_get_functiondef('public.get_room_board_arrival_projection(uuid,uuid,date,uuid)'::regprocedure);
  needle:='cleanliness.initial_readiness_status in (''FIRST_USE_READY'', ''CONFIRMED''))';
  replacement:='cleanliness.initial_readiness_status in (''FIRST_USE_READY'', ''CONFIRMED'') or private.room_field_readiness_confirmed(board.id,board.evaluated_at))';
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'ROOM_FIELD_READINESS_BOARD_SOURCE_DRIFT'; end if;
  execute replace(definition,needle,replacement);
end $readiness$;

create function private.room_readiness_resolution(p_room uuid,p_at timestamptz)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare room public.rooms; facts record; evidence record; reasons text[]; blockers text[]; physical_blockers text[];
  actions text[]:=array[]::text[]; targets uuid[]; field_status text; pin_status text;
begin
  select * into room from public.rooms where id=p_room;
  if not found then raise exception using errcode='P0002',message='ROOM_NOT_FOUND'; end if;
  select * into strict facts from private.room_cleanliness_state(p_room,p_at);
  select * into evidence from private.room_field_readiness_evidence(p_room,p_at);
  field_status:=case when evidence.confirmed_at is not null then 'CONFIRMED'
    when evidence.basis_audit_id is not null then 'NEEDS_CONFIRMATION' else 'NOT_APPLICABLE' end;
  reasons:=private.room_block_reason_codes(p_room,p_at,true,true);
  pin_status:=private.current_pin_sync_status(p_room);
  if pin_status='mismatch' then reasons:=array_append(reasons,'PIN_MISMATCH');
  elsif pin_status='unconfigured' then reasons:=array_append(reasons,'PIN_UNCONFIGURED'); end if;
  if not room.active then reasons:=array_append(reasons,'ROOM_INACTIVE'); end if;
  if not exists(select 1 from public.room_types where id=room.room_type_id and active) then
    reasons:=array_append(reasons,'ROOM_TYPE_INACTIVE'); end if;
  if exists(select 1 from public.checkout_presence_incidents where room_id=p_room and status='open')
    and not ('CHECKOUT_NOT_COMPLETED'=any(reasons)) then reasons:=array_append(reasons,'CHECKOUT_NOT_COMPLETED'); end if;
  select coalesce(array_agg(distinct reason order by reason),array[]::text[]) into reasons from unnest(reasons) reason;
  blockers:=array_remove(reasons,'CLEANING_REQUIRED');
  -- A PIN is a separate admission condition, not proof of physical cleanliness.
  -- Recording a fresh observation must not erase the PIN warning or bypass it.
  physical_blockers:=array_remove(array_remove(blockers,'PIN_MISMATCH'),'PIN_UNCONFIGURED');
  select coalesce(array_agg(t.id order by t.id),array[]::uuid[]) into targets
  from (select id from private.room_ready_targets(p_room,p_at) limit 101) t;
  if cardinality(targets)>100 then raise exception using errcode='54000',message='ROOM_READY_CORRECTION_LIMIT_EXCEEDED'; end if;
  if cardinality(blockers)>0 then actions:=array_append(actions,'RESOLVE_ROOM_BLOCKS'); end if;
  if cardinality(targets)>0 then actions:=array_append(actions,'PROCESS_ACTIVE_CLEANING');
  elsif cardinality(physical_blockers)=0 then
    if facts.initial_readiness_status='NEEDS_CONFIRMATION' then
      actions:=array_append(actions,'CONFIRM_INITIAL_READINESS');
    elsif field_status='NEEDS_CONFIRMATION' then
      actions:=array_append(actions,'CONFIRM_FIELD_READINESS');
    end if;
    if 'CLEANING_REQUIRED'=any(reasons) then
      -- The existing creation command still validates the chosen access window,
      -- template, version and overlapping reservations at commit time.
      if not private.room_current_cleaning_required_at(p_room,p_at)
        and not exists(select 1 from public.checkout_cleaning_obligations o where o.room_id=p_room
          and o.status in ('available','materialized') and (o.available_from is null or o.available_from<=p_at))
        and not exists(select 1 from private.stay_segment_checkout_obligations o where o.room_id=p_room
          and o.status in ('available','materialized') and o.available_from<=p_at)
        and exists(select 1 from public.cleaning_template_versions where room_type_id=room.room_type_id
        and cleaning_kind='additional' and status='published') then
        actions:=array_append(actions,'CREATE_ADDITIONAL_CLEANING_REQUEST'); end if;
      if facts.initial_readiness_status='NOT_APPLICABLE' and field_status='NOT_APPLICABLE' then
        actions:=array_append(actions,'REVIEW_CLEANING_HISTORY'); end if;
    end if;
  end if;
  return jsonb_build_object('roomId',room.id,'roomStateVersion',room.state_version,'evaluatedAt',p_at,
    'initialReadinessStatus',facts.initial_readiness_status,'fieldReadinessStatus',field_status,
    'readinessReasonCodes',to_jsonb(reasons),'allowedActions',to_jsonb(actions),'activeCleaningTargetIds',to_jsonb(targets));
end $$;
revoke all on function private.room_readiness_resolution(uuid,timestamptz) from public,anon,authenticated,service_role;

create function public.get_room_readiness_resolution(p_actor_profile_id uuid,p_session_id uuid,p_room_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  if p_room_id is null then raise exception using errcode='22023',message='ROOM_FIELD_READINESS_INVALID_INPUT'; end if;
  return private.room_readiness_resolution(p_room_id,clock_timestamp());
end $$;
revoke all on function public.get_room_readiness_resolution(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.get_room_readiness_resolution(uuid,uuid,uuid) to service_role;

create function public.confirm_room_field_readiness(p_actor_profile_id uuid,p_session_id uuid,p_room_id uuid,
  p_expected_room_version bigint,p_confirmed boolean,p_idempotency_key text,p_request_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.profiles; room public.rooms; receipt jsonb; at_time timestamptz; evidence record; resolution jsonb;
  command_name constant text:='room.field_readiness.confirm';
begin
  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  perform 1 from public.profiles where id=p_actor_profile_id for share;
  perform 1 from auth.sessions where id=p_session_id and user_id=(select auth_user_id from public.profiles where id=p_actor_profile_id) for share;
  if not found then raise exception using errcode='42501',message='SESSION_REVOKED'; end if;
  actor:=private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  if p_room_id is null or p_confirmed is distinct from true or p_expected_room_version is null or p_expected_room_version<1
    or p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode='22023',message='ROOM_FIELD_READINESS_INVALID_INPUT'; end if;
  receipt:=private.replay_command(p_actor_profile_id,command_name,p_idempotency_key,p_request_hash);
  if receipt is not null then return receipt; end if;
  select * into room from public.rooms where id=p_room_id for update;
  if not found then raise exception using errcode='P0002',message='ROOM_NOT_FOUND'; end if;
  if room.state_version<>p_expected_room_version then raise exception using errcode='40001',message='STALE_VERSION'; end if;
  at_time:=clock_timestamp();
  resolution:=private.room_readiness_resolution(room.id,at_time);
  if resolution->>'fieldReadinessStatus'<>'NEEDS_CONFIRMATION' then
    raise exception using errcode='55000',message='ROOM_FIELD_READINESS_NOT_ELIGIBLE'; end if;
  if not ((resolution->'allowedActions') ? 'CONFIRM_FIELD_READINESS') then
    raise exception using errcode='55000',message='ROOM_FIELD_READINESS_BLOCKED'; end if;
  select * into strict evidence from private.room_field_readiness_evidence(room.id,at_time);
  perform private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  update public.rooms set state_version=state_version+1 where id=room.id returning * into room;
  receipt:=jsonb_build_object('roomId',room.id,'roomStateVersion',room.state_version,'confirmedAt',at_time);
  insert into public.audit_events(actor_profile_id,actor_display_name_snapshot,event_type,entity_type,entity_id,
    effective_at,reason_code,before_state,after_state,request_hash,idempotency_key)
  values(p_actor_profile_id,actor.display_name,'room.field_readiness_confirmed','room',room.id,
    at_time,'ADMIN_FIELD_READINESS_CONFIRMED',jsonb_build_object('basisAuditEventId',evidence.basis_audit_id,
      'basisEffectiveAt',evidence.basis_at,'roomStateVersion',p_expected_room_version),receipt,p_request_hash,
    private.audit_command_key(p_actor_profile_id,command_name,p_idempotency_key));
  perform private.complete_command(p_actor_profile_id,command_name,p_idempotency_key,p_request_hash,room.id,receipt);
  return receipt;
end $$;
revoke all on function public.confirm_room_field_readiness(uuid,uuid,uuid,bigint,boolean,text,text) from public,anon,authenticated;
grant execute on function public.confirm_room_field_readiness(uuid,uuid,uuid,bigint,boolean,text,text) to service_role;

alter function private.operation_http_route(text) rename to operation_http_route_before_room_field_readiness;
create function private.operation_http_route(p_route text) returns jsonb language sql immutable set search_path='' as $$
  select case p_route when 'confirmRoomFieldReadiness' then jsonb_build_object(
    'routeId',p_route,'kind','BUSINESS_WRITE','authority','ACTIVE_SESSION','hashMode','CALLER',
    'commandName','room.field_readiness.confirm','keyArgument','p_idempotency_key')
    else private.operation_http_route_before_room_field_readiness(p_route) end
$$;
revoke all on function private.operation_http_route(text),private.operation_http_route_before_room_field_readiness(text)
  from public,anon,authenticated,service_role;

-- Room history exposes only observation time/version, never the internal
-- correction snapshot, cancelled workflow details, PIN or worker information.
do $room_history$
declare definition text; needle text; replacement text;
begin
  definition:=pg_get_functiondef('public.list_room_events(uuid,uuid,uuid,integer)'::regprocedure);
  needle:='when ''room.master_data_changed'' then ''room_configuration''';
  replacement:=needle||E'\n            when ''room.field_readiness_confirmed'' then ''room_configuration''';
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'ROOM_FIELD_READINESS_HISTORY_SOURCE_DRIFT'; end if;
  definition:=replace(definition,needle,replacement);
  needle:='''summary'', case audit.event_type';
  replacement:=needle||E'\n            when ''room.field_readiness_confirmed'' then jsonb_build_object(''roomStateVersion'',audit.after_state->''roomStateVersion'',''confirmedAt'',audit.after_state->''confirmedAt'')';
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'ROOM_FIELD_READINESS_HISTORY_SOURCE_DRIFT'; end if;
  definition:=replace(definition,needle,replacement);
  needle:='''room.master_data_changed'',';
  replacement:=needle||E'\n          ''room.field_readiness_confirmed'',';
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'ROOM_FIELD_READINESS_HISTORY_SOURCE_DRIFT'; end if;
  execute replace(definition,needle,replacement);
end $room_history$;
