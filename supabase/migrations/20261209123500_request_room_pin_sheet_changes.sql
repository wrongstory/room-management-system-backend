-- #683. PIN confirmation already queues an immutable room/version projection.
-- Accept an incremental update without creating a full-board write or replaying
-- an uncertain provider write. The existing worker retains claims and retries.
create function public.request_room_pin_sheet_changes(
  p_actor_profile_id uuid,p_session_id uuid,p_expected_fence bigint,
  p_expected_environment text,p_expected_project_ref text,
  p_expected_target_identity_digest text,
  p_idempotency_key text,p_request_hash text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor public.profiles;
  state private.room_pin_sheet_sync_worker_state;
  response jsonb;
  room_count integer;
  at_time timestamptz;
begin
  actor:=private.assert_room_pin_sheet_operator(p_actor_profile_id,p_session_id);
  if p_expected_fence is null or p_expected_fence<0
    or p_expected_environment is null or p_expected_environment !~ '^[A-Za-z0-9._:-]{1,80}$'
    or p_expected_project_ref is null or p_expected_project_ref !~ '^[A-Za-z0-9._:-]{1,80}$'
    or p_expected_target_identity_digest is null or p_expected_target_identity_digest !~ '^[0-9a-f]{64}$' then
    raise exception using errcode='22023',message='ROOM_PIN_SHEET_FULL_RESYNC_INVALID';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  -- Both modes share a receipt namespace but have different request hashes.
  response:=private.replay_command(actor.id,'room_pin_sheet.full_resync',p_idempotency_key,p_request_hash);
  if response is not null then return response; end if;

  select * into strict state from private.room_pin_sheet_sync_worker_state where singleton for update;
  at_time:=clock_timestamp();
  if state.lease_fence<>p_expected_fence then
    raise exception using errcode='40001',message='ROOM_PIN_SHEET_FULL_RESYNC_STALE';
  end if;
  if state.status='operator_blocked' or (state.status='leased' and state.lease_expires_at<=at_time
    and exists(select 1 from private.room_pin_sheet_sync_outbox o
      where o.status='processing' and o.provider_write_started_at is not null
        and o.claim_id=state.claim_id and o.lease_fence=state.lease_fence)) then
    raise exception using errcode='55000',message='ROOM_PIN_SHEET_WORKER_BUSY';
  end if;
  if exists(select 1 from private.room_pin_sheet_full_resync_runs
    where status in ('pending','processing','failed','operator_blocked')) then
    raise exception using errcode='55000',message='ROOM_PIN_SHEET_FULL_RESYNC_PENDING';
  end if;

  select count(distinct item.room_id)::integer into room_count
  from private.room_pin_sheet_sync_outbox item
  join private.room_current_pin current_pin on current_pin.room_id=item.room_id
    and current_pin.pin_version=item.pin_version
  join private.room_pin_revisions revision on revision.id=current_pin.pin_revision_id
  where revision.aad_environment=p_expected_environment and revision.aad_project_ref=p_expected_project_ref
    and (item.status='pending'
      or (item.status='failed' and item.provider_write_started_at is null
        and coalesce(item.last_error_code,'')<>'RETRY_EXHAUSTED')
      or (item.status='processing' and item.claim_id=state.claim_id and item.lease_fence=state.lease_fence));

  response:=jsonb_build_object('status','pending','roomCount',room_count,'version',state.lease_fence);
  perform private.complete_command(actor.id,'room_pin_sheet.full_resync',p_idempotency_key,p_request_hash,null,response);
  return response;
end $$;

revoke all on function public.request_room_pin_sheet_changes(uuid,uuid,bigint,text,text,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.request_room_pin_sheet_changes(uuid,uuid,bigint,text,text,text,text,text)
  to service_role;
