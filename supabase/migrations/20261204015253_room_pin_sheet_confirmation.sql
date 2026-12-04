begin;

-- A reservation contains only the request identity and the two immutable row IDs.
-- Keep its lookup bounded even when many unrelated commands have accumulated.
create index command_executions_sheet_check_window_idx
  on private.command_executions(entity_id,completed_at)
  where command_type='room.pin.sheet_check.reserve';

alter table private.room_pin_sheet_sync_outbox
  drop constraint room_pin_sheet_sync_outbox_reason_code_check,
  add constraint room_pin_sheet_sync_outbox_reason_code_check check (reason_code in (
    'PIN_CHANGE_CONFIRMED','PHYSICAL_ROLLBACK_CONFIRMED',
    'GENERATED_PIN_PHYSICALLY_CONFIRMED','SHEET_PIN_PHYSICALLY_CONFIRMED'
  ));

create function private.sheet_confirmation_actor(p_actor uuid,p_session uuid)
returns public.profiles language plpgsql security definer set search_path='' as $$
declare actor public.profiles;
begin
  actor := private.assert_room_pin_actor_session(p_actor,p_session);
  if actor.role <> 'admin' then
    raise exception using errcode='42501',message='ADMIN_REQUIRED';
  end if;
  -- is_active_auth_session uses statement time. Check expiry again after locking.
  if not exists (select 1 from auth.sessions s where s.id=p_session and s.user_id=actor.auth_user_id
        and (s.not_after is null or s.not_after>clock_timestamp())) then
    raise exception using errcode='42501',message='SESSION_REVOKED';
  end if;
  return actor;
end $$;

-- Read the revision, latest sync evidence, and unresolved lease under a single
-- statement snapshot. Neither these internal row identities nor an envelope
-- are part of the public metadata response.
create function private.room_pin_recovery_facts(p_room uuid,p_actor uuid)
returns table (room_number text,pin_version bigint,revision_id uuid,sync_id uuid,
  sync_status text,recovery_state text,allowed_action text)
language sql stable security definer set search_path='' as $$
  with facts as (
    select r.room_number,coalesce(c.pin_version,0) as version,c.pin_revision_id,
      e.id as event_id,private.current_pin_sync_status(r.id) as sync_status,
      l.actor_profile_id as lease_actor,
      case
        when l.status='prepared' and l.expires_at>statement_timestamp() then 'change_pending'
        when l.id is not null then 'change_expired'
        when c.room_id is null and (e.id is null or e.sync_status='unconfigured') then 'unconfigured'
        when e.pin_version=c.pin_version and e.sync_status='verified' then 'verified'
        when e.pin_version=c.pin_version and e.sync_status='mismatch'
          and e.reason_code='SHEET_PIN_AWAITING_PHYSICAL_CONFIRMATION' and v.source='sheet_import' then 'sheet_pending'
        when e.pin_version=c.pin_version and e.sync_status='mismatch'
          and e.reason_code='GENERATED_PIN_AWAITING_PHYSICAL_CONFIRMATION' and v.source='admin_initial_entry' then 'generated_pending'
        else 'unresolved'
      end as state
    from public.rooms r
    left join private.room_current_pin c on c.room_id=r.id
    left join private.room_pin_revisions v on v.id=c.pin_revision_id and v.room_id=r.id and v.pin_version=c.pin_version
    left join lateral (select s.* from public.room_pin_sync_events s where s.room_id=r.id
      order by s.recorded_at desc,s.id desc limit 1) e on true
    left join lateral (select x.* from private.room_pin_change_leases x where x.room_id=r.id
      and x.status in ('prepared','expired') order by (x.status='prepared') desc,x.prepared_at desc,x.id limit 1) l on true
    where r.id=p_room and r.active
  )
  select room_number,version,pin_revision_id,event_id,sync_status,state,case state
    when 'unconfigured' then 'initial_register'
    when 'generated_pending' then 'confirm_generated'
    when 'sheet_pending' then 'confirm_sheet'
    when 'change_pending' then case when lease_actor=p_actor then 'resume_change' end
    when 'change_expired' then 'resolve_expired'
  end from facts
$$;

create function public.get_room_pin_recovery_state(p_actor_profile_id uuid,p_session_id uuid,p_room_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare facts record;
begin
  perform private.sheet_confirmation_actor(p_actor_profile_id,p_session_id);
  select * into facts from private.room_pin_recovery_facts(p_room_id,p_actor_profile_id);
  if not found then raise exception using errcode='P0002',message='ROOM_NOT_FOUND'; end if;
  return jsonb_build_object('roomId',p_room_id,'pinVersion',facts.pin_version,
    'pinSyncStatus',facts.sync_status,'recoveryState',facts.recovery_state,'allowedActions',
    case when facts.allowed_action is null then '[]'::jsonb else jsonb_build_array(facts.allowed_action) end);
end $$;

create function private.check_sheet_pin(p_actor uuid,p_session uuid,p_room uuid,p_version bigint,
  p_key text,p_hash text,p_matched boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor public.profiles; facts record; reservation jsonb; result jsonb;
  binding jsonb; envelope jsonb; checked_at timestamptz;
  reserve_name constant text := 'room.pin.sheet_check.reserve';
  finish_name constant text := 'room.pin.sheet_check.finish';
begin
  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  perform pg_advisory_xact_lock(hashtextextended('room-pin:'||p_room::text,0));
  perform 1 from public.rooms r where r.id=p_room and r.active for update;
  actor := private.sheet_confirmation_actor(p_actor,p_session);
  select * into facts from private.room_pin_recovery_facts(p_room,p_actor);
  if not found then raise exception using errcode='P0002',message='ROOM_NOT_FOUND'; end if;
  if p_version is null or p_version<1 then raise exception using errcode='22023',message='INVALID_PIN_VERSION'; end if;

  -- p_hash is keyed server-side and binds the actor, session, room, expected
  -- revision and exact observed value. No low-entropy unkeyed PIN hash is kept.
  binding := jsonb_build_object('roomId',p_room,'sessionId',p_session,'pinVersion',p_version);
  reservation := private.replay_command(p_actor,reserve_name,p_key,p_hash);
  if reservation is not null and not (reservation @> binding) then
    raise exception using errcode='23505',message='IDEMPOTENCY_KEY_REUSED';
  end if;
  result := private.replay_command(p_actor,finish_name,p_key,p_hash);
  if result is not null then return result; end if;
  if facts.pin_version<>p_version then raise exception using errcode='40001',message='STALE_PIN_VERSION'; end if;
  if facts.recovery_state<>'sheet_pending' then
    raise exception using errcode='55000',message='SHEET_PIN_CONFIRMATION_NOT_ALLOWED';
  end if;
  binding := binding || jsonb_build_object('revisionId',facts.revision_id,'eventId',facts.sync_id);
  if reservation is null then
    if p_matched is not null then
      raise exception using errcode='55000',message='SHEET_PIN_CONFIRMATION_NOT_ALLOWED';
    end if;
    if (select count(*) from private.command_executions where command_type='room.pin.sheet_check.reserve'
      and entity_id=p_room and completed_at>clock_timestamp()-interval '10 minutes') >= 5 then
      raise exception using errcode='P0001',message='SHEET_PIN_CONFIRMATION_RATE_LIMITED';
    end if;
    -- Use post-lock time for the rolling window even if this call waited.
    insert into private.command_executions(actor_profile_id,command_type,idempotency_key,request_hash,
      entity_id,response_payload,completed_at)
    values(p_actor,reserve_name,p_key,p_hash,p_room,binding,clock_timestamp());
  elsif reservation is distinct from binding then
    raise exception using errcode='40001',message='STALE_PIN_VERSION';
  end if;
  if p_matched is null then
    select jsonb_build_object('envelopeFormat',v.envelope_format,'keyVersion',v.key_version,
      'ciphertextBase64',replace(encode(v.ciphertext,'base64'),E'\n',''),
      'nonceBase64',encode(v.nonce,'base64'),'authTagBase64',encode(v.auth_tag,'base64'),
      'aadEnvironment',v.aad_environment,'aadProjectRef',v.aad_project_ref)
    into strict envelope from private.room_pin_revisions v where v.id=facts.revision_id;
    return jsonb_build_object('kind','compare','roomNumber',facts.room_number,'envelope',envelope);
  end if;

  result := jsonb_build_object('kind',case when p_matched then 'verified' else 'not_matched' end);
  if p_matched then
    checked_at := clock_timestamp();
    insert into public.room_pin_sync_events(room_id,sync_status,pin_version,reason_code,actor_profile_id,effective_at,recorded_at)
      values(p_room,'verified',p_version,'SHEET_PIN_PHYSICALLY_CONFIRMED',p_actor,checked_at,checked_at);
    -- Only a verified physical observation enters the independent outgoing
    -- projection. The incoming source sheet is never a destination.
    insert into private.room_pin_sheet_sync_outbox(room_id,pin_version,sync_status,reason_code,next_attempt_at)
      values(p_room,p_version,'verified','SHEET_PIN_PHYSICALLY_CONFIRMED',checked_at);
    update public.rooms set state_version=state_version+1 where id=p_room;
    insert into public.audit_events(actor_profile_id,actor_display_name_snapshot,event_type,entity_type,
      entity_id,effective_at,reason_code,after_state,request_hash,idempotency_key)
    values(p_actor,actor.display_name,'room.pin_mismatch_resolved','room',p_room,checked_at,'SHEET_PIN_PHYSICALLY_CONFIRMED',
      jsonb_build_object('pinVersion',p_version,'status','verified'),p_hash,private.audit_command_key(p_actor,finish_name,p_key));
  end if;
  perform private.complete_command(p_actor,finish_name,p_key,p_hash,p_room,result);
  perform private.sheet_confirmation_actor(p_actor,p_session);
  return result;
end $$;

create function public.begin_room_pin_sheet_confirmation(
  p_actor_profile_id uuid,p_session_id uuid,p_room_id uuid,p_expected_pin_version bigint,p_idempotency_key text,p_request_hash text)
returns jsonb language sql security definer set search_path='' as $$
  select private.check_sheet_pin(p_actor_profile_id,p_session_id,p_room_id,p_expected_pin_version,p_idempotency_key,p_request_hash,null)
$$;
create function public.finish_room_pin_sheet_confirmation(
  p_actor_profile_id uuid,p_session_id uuid,p_room_id uuid,p_expected_pin_version bigint,p_idempotency_key text,p_request_hash text,p_matched boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_matched is null then raise exception using errcode='22023',message='INVALID_PIN_COMMAND'; end if;
  return private.check_sheet_pin(p_actor_profile_id,p_session_id,p_room_id,p_expected_pin_version,p_idempotency_key,p_request_hash,p_matched);
end $$;

alter function private.operation_http_route(text) rename to operation_http_route_before_sheet_confirmation;
revoke all on function private.operation_http_route_before_sheet_confirmation(text) from public,anon,authenticated,service_role;
create function private.operation_http_route(p_route text) returns jsonb language sql immutable set search_path='' as $$
  select case when p_route='confirmSheetRoomPin' then jsonb_build_object(
    'routeId',p_route,'kind','BUSINESS_WRITE','authority','ACTIVE_SESSION','hashMode','NONE',
    'commandName',null,'keyArgument','p_idempotency_key')
  else private.operation_http_route_before_sheet_confirmation(p_route) end
$$;

revoke all on function private.operation_http_route(text), private.sheet_confirmation_actor(uuid,uuid),
  private.room_pin_recovery_facts(uuid,uuid),private.check_sheet_pin(uuid,uuid,uuid,bigint,text,text,boolean)
  from public,anon,authenticated,service_role;
revoke all on function public.get_room_pin_recovery_state(uuid,uuid,uuid),
  public.begin_room_pin_sheet_confirmation(uuid,uuid,uuid,bigint,text,text),
  public.finish_room_pin_sheet_confirmation(uuid,uuid,uuid,bigint,text,text,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.get_room_pin_recovery_state(uuid,uuid,uuid),
  public.begin_room_pin_sheet_confirmation(uuid,uuid,uuid,bigint,text,text),
  public.finish_room_pin_sheet_confirmation(uuid,uuid,uuid,bigint,text,text,boolean) to service_role;

commit;
