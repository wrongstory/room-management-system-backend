-- #642. Every full resync retains its own immutable, nonempty room catalog.
-- Existing snapshots, idempotency receipts, PIN revisions and fences remain valid.
alter table private.room_pin_sheet_full_resync_runs
  drop constraint room_pin_sheet_full_resync_runs_snapshot_room_count_check,
  add constraint room_pin_sheet_full_resync_runs_snapshot_room_count_check check (snapshot_room_count>0);
alter table private.room_pin_sheet_full_resync_items
  drop constraint room_pin_sheet_full_resync_items_sheet_row_check,
  add constraint room_pin_sheet_full_resync_items_sheet_row_check check (sheet_row>=2);

create index room_pin_sheet_full_resync_target_write_idx
on private.room_pin_sheet_full_resync_runs(aad_environment,aad_project_ref,target_identity_digest,lease_fence desc)
where provider_write_started_at is not null;

comment on table private.room_pin_sheet_full_resync_items is
  'Immutable ordered room identity/version snapshot. Envelopes remain in the private revision ledger.';

create function private.room_pin_sheet_catalog_matches(p_run_id uuid,p_room_count integer)
returns boolean language sql stable security definer set search_path='' as $$
  select (select count(*) from public.rooms)=p_room_count
    and count(*)=p_room_count and coalesce(min(item.sheet_row)=2
      and max(item.sheet_row)::bigint=p_room_count::bigint+1
      and bool_and(room.id is not null and room.room_number=item.room_number_snapshot),false)
  from private.room_pin_sheet_full_resync_items item left join public.rooms room on room.id=item.room_id
  where item.run_id=p_run_id
$$;
revoke all on function private.room_pin_sheet_catalog_matches(uuid,integer)
from public,anon,authenticated,service_role;

create or replace function public.request_room_pin_sheet_full_resync(
  p_actor_profile_id uuid,p_session_id uuid,p_expected_fence bigint,
  p_expected_environment text,p_expected_project_ref text,
  p_expected_target_identity_digest text,
  p_idempotency_key text,p_request_hash text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor public.profiles;
  state private.room_pin_sheet_sync_worker_state;
  blocked_run private.room_pin_sheet_full_resync_runs;
  root_run private.room_pin_sheet_full_resync_runs;
  v_run_id uuid:=gen_random_uuid();
  v_recovery_root_run_id uuid;
  at_time timestamptz:=clock_timestamp();
  response jsonb;
  room_count integer;
  pending_count integer;
begin
  if p_expected_fence is null or p_expected_fence<0
    or p_expected_environment is null or p_expected_environment !~ '^[A-Za-z0-9._:-]{1,80}$'
    or p_expected_project_ref is null or p_expected_project_ref !~ '^[A-Za-z0-9._:-]{1,80}$'
    or p_expected_target_identity_digest is null
    or p_expected_target_identity_digest !~ '^[0-9a-f]{64}$' then
    raise exception using errcode='22023',message='ROOM_PIN_SHEET_FULL_RESYNC_INVALID';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  actor:=private.assert_room_pin_sheet_operator(p_actor_profile_id,p_session_id);
  response:=private.replay_command(actor.id,'room_pin_sheet.full_resync',p_idempotency_key,p_request_hash);
  if response is not null then return response; end if;

  select * into state from private.room_pin_sheet_sync_worker_state where singleton=true for update;
  if state.lease_fence<>p_expected_fence then
    raise exception using errcode='40001',message='ROOM_PIN_SHEET_FULL_RESYNC_STALE';
  end if;
  if state.status='leased' and state.lease_expires_at>at_time then
    raise exception using errcode='55000',message='ROOM_PIN_SHEET_WORKER_BUSY';
  end if;
  if state.status='leased' and state.lease_expires_at<=at_time and (
    exists(select 1 from private.room_pin_sheet_sync_outbox o
      where o.status='processing' and o.claim_id=state.claim_id and o.lease_fence=state.lease_fence
        and o.provider_write_started_at is not null)
    or exists(select 1 from private.room_pin_sheet_full_resync_runs f
      where f.status='processing' and f.claim_id=state.claim_id and f.lease_fence=state.lease_fence
        and f.provider_write_started_at is not null)
  ) then
    -- A full-board provider marker is a linearization point. Once its lease
    -- expires, preserve the exact run/fence evidence and require an explicit
    -- fenced recovery instead of leaving an orphan processing row that could
    -- be claimed again. This update and the singleton transition commit in the
    -- same request transaction.
    update private.room_pin_sheet_full_resync_runs set
      status='operator_blocked',last_error_code='WRITE_OUTCOME_UNCERTAIN',
      completed_at=coalesce(completed_at,at_time)
    where status='processing' and claim_id=state.claim_id
      and lease_fence=state.lease_fence and provider_write_started_at is not null;
    update private.room_pin_sheet_sync_worker_state set status='operator_blocked',claim_id=null,
      lease_expires_at=null,blocked_reason_code='WRITE_OUTCOME_UNCERTAIN',updated_at=at_time
    where singleton=true returning * into state;
  elsif state.status='leased' and state.lease_expires_at<=at_time then
    update private.room_pin_sheet_sync_worker_state set status='idle',claim_id=null,
      lease_expires_at=null,blocked_reason_code=null,updated_at=at_time
    where singleton=true returning * into state;
  end if;
  if state.status='operator_blocked' then
    select count(*)::integer into pending_count
    from private.room_pin_sheet_full_resync_runs
    where status in ('pending','processing','failed')
      and reconciles_blocked_fence=state.lease_fence
      and coalesce(last_error_code,'')<>'RETRY_EXHAUSTED';
    if pending_count>0 then
      raise exception using errcode='55000',message='ROOM_PIN_SHEET_FULL_RESYNC_PENDING';
    end if;
    update private.room_pin_sheet_full_resync_runs set status='superseded',completed_at=at_time
    where status in ('pending','failed') and provider_write_started_at is null;
    select * into blocked_run from private.room_pin_sheet_full_resync_runs
    where status='operator_blocked' and lease_fence=state.lease_fence
    order by completed_at desc,requested_at desc,id desc limit 1 for update;
    if blocked_run.id is not null then
      if exists(
        select 1 from private.room_pin_sheet_full_resync_runs duplicate_block
        where duplicate_block.id<>blocked_run.id
          and duplicate_block.status='operator_blocked'
          and duplicate_block.lease_fence=state.lease_fence
      ) then
        raise exception using errcode='55000',message='ROOM_PIN_SHEET_FULL_RESYNC_LINEAGE_INVALID';
      end if;
      select * into root_run from private.room_pin_sheet_full_resync_runs
      where id=blocked_run.recovery_root_run_id for key share;
      if root_run.id is null or root_run.recovery_root_run_id<>root_run.id
        or root_run.requested_at>blocked_run.requested_at then
        raise exception using errcode='55000',message='ROOM_PIN_SHEET_FULL_RESYNC_LINEAGE_INVALID';
      end if;
      v_recovery_root_run_id:=root_run.id;
    else
      -- An incremental outbox block starts a new full-resync lineage because
      -- there is no prior full run from which a root can be inherited.
      v_recovery_root_run_id:=v_run_id;
    end if;
  else
    v_recovery_root_run_id:=v_run_id;
    select count(*)::integer into pending_count
    from private.room_pin_sheet_full_resync_runs
    where status in ('pending','processing','failed')
      and coalesce(last_error_code,'')<>'RETRY_EXHAUSTED';
    if pending_count>0 then
      raise exception using errcode='55000',message='ROOM_PIN_SHEET_FULL_RESYNC_PENDING';
    end if;
  end if;
  -- One statement snapshot binds the receipt, the room identities and the PIN
  -- revisions to the same catalog, including concurrent room inserts/renames.
  with catalog as materialized (
    select room.id,room.room_number,
      (row_number() over(order by room.room_number,room.id)+1)::integer as sheet_row,
      current_pin.pin_revision_id,coalesce(current_pin.pin_version,0) as pin_version,
      private.current_pin_sync_status(room.id) as sync_status
    from public.rooms room
    left join private.room_current_pin current_pin on current_pin.room_id=room.id
  ), new_run as (
    insert into private.room_pin_sheet_full_resync_runs(
      id,actor_profile_id,actor_role_snapshot,expected_fence,reconciles_blocked_fence,recovery_root_run_id,
      aad_environment,aad_project_ref,target_identity_digest,snapshot_room_count,idempotency_key,request_hash,requested_at
    )
    select v_run_id,actor.id,actor.role,p_expected_fence,
      case when state.status='operator_blocked' then state.lease_fence end,v_recovery_root_run_id,
      p_expected_environment,p_expected_project_ref,p_expected_target_identity_digest,
      count(*)::integer,p_idempotency_key,p_request_hash,at_time
    from catalog having count(*)>0
    returning id
  )
  insert into private.room_pin_sheet_full_resync_items(
    run_id,room_id,room_number_snapshot,sheet_row,pin_revision_id,pin_version,sync_status,effective_at,reason_code
  )
  select new_run.id,catalog.id,catalog.room_number,catalog.sheet_row,catalog.pin_revision_id,
    catalog.pin_version,catalog.sync_status,at_time,'FULL_RESYNC_REPAIR'
  from new_run cross join catalog;
  get diagnostics room_count=row_count;
  if room_count=0 then
    raise exception using errcode='55000',message='ROOM_PIN_SHEET_ROOM_MASTER_INVALID';
  end if;
  response:=jsonb_build_object('status','pending','roomCount',room_count,'version',state.lease_fence);
  insert into public.audit_events(
    actor_profile_id,actor_display_name_snapshot,event_type,entity_type,entity_id,
    effective_at,reason_code,after_state,request_hash,idempotency_key
  ) values(
    actor.id,actor.display_name,'room_pin_sheet.full_resync_requested','room_pin_sheet_full_resync',v_run_id,
    at_time,'FULL_RESYNC_REQUESTED',jsonb_build_object(
      'status','pending','roomCount',room_count,'expectedFence',state.lease_fence,
      'reconciliation',state.status='operator_blocked'
    ),p_request_hash,private.audit_command_key(actor.id,'room_pin_sheet.full_resync',p_idempotency_key)
  );
  perform private.complete_command(actor.id,'room_pin_sheet.full_resync',p_idempotency_key,
    p_request_hash,v_run_id,response);
  return response;
end $$;

create or replace function private.room_pin_sheet_full_resync_context(p_run_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  -- The singleton grants monotonically increasing fences even for retries.
  -- Only a marked write on this exact target is evidence of row ownership.
  with target as (
    select * from private.room_pin_sheet_full_resync_runs where id=p_run_id
  ), last_success as (
    select history.lease_fence
    from private.room_pin_sheet_full_resync_runs history cross join target
    where history.aad_environment=target.aad_environment and history.aad_project_ref=target.aad_project_ref
      and history.target_identity_digest=target.target_identity_digest
      and history.provider_write_started_at is not null and history.status='succeeded'
      and history.lease_fence<target.lease_fence
    order by history.lease_fence desc limit 1
  ), possible_writes as materialized (
    select history.id,history.snapshot_room_count
    from target
    join private.room_pin_sheet_full_resync_runs history
      on history.aad_environment=target.aad_environment and history.aad_project_ref=target.aad_project_ref
      and history.target_identity_digest=target.target_identity_digest
      and history.provider_write_started_at is not null and history.lease_fence<target.lease_fence
      and history.lease_fence>=coalesce((select lease_fence from last_success),0)
  ), ownership as (
    -- A marked shrink may have cleared rows even if its acknowledgement was
    -- lost. Only the overlap of every possible result is known to be owned.
    select case when exists(select 1 from last_success)
      then min(snapshot_room_count) else 0 end as guaranteed_count from possible_writes
  ), tail_rows as (
    select old_item.sheet_row,array_agg(distinct old_item.room_number_snapshot order by old_item.room_number_snapshot) as room_numbers
    from possible_writes join private.room_pin_sheet_full_resync_items old_item on old_item.run_id=possible_writes.id
    cross join target cross join ownership
    where old_item.sheet_row>least(target.snapshot_room_count,ownership.guaranteed_count)::bigint+1
    group by old_item.sheet_row
  )
  select jsonb_build_object(
    'runId',run.id,'leaseFence',run.lease_fence,'roomCount',run.snapshot_room_count,
    'previousRoomCount',(select guaranteed_count from ownership),
    'previousTail',coalesce((select jsonb_agg(jsonb_build_object(
      'sheetRow',sheet_row,'roomNumbers',room_numbers
    ) order by sheet_row) from tail_rows),'[]'::jsonb),
    'items',coalesce(jsonb_agg(
      jsonb_strip_nulls(jsonb_build_object(
        'roomId',item.room_id,'roomNumber',item.room_number_snapshot,'sheetRow',item.sheet_row,
        'pinVersion',item.pin_version,'syncStatus',item.sync_status,'effectiveAt',item.effective_at,
        'reasonCode',item.reason_code,
        'envelope',case when revision.id is null then null else jsonb_build_object(
          'envelopeFormat',revision.envelope_format,'keyVersion',revision.key_version,
          'ciphertextBase64',replace(encode(revision.ciphertext,'base64'),E'\n',''),
          'nonceBase64',replace(encode(revision.nonce,'base64'),E'\n',''),
          'authTagBase64',replace(encode(revision.auth_tag,'base64'),E'\n',''),
          'aadEnvironment',revision.aad_environment,'aadProjectRef',revision.aad_project_ref
        ) end
      )) order by item.sheet_row
    ),'[]'::jsonb)
  )
  from private.room_pin_sheet_full_resync_runs run
  join private.room_pin_sheet_full_resync_items item on item.run_id=run.id
  left join private.room_pin_revisions revision on revision.id=item.pin_revision_id
  where run.id=p_run_id
  group by run.id,run.lease_fence
$$;

create or replace function public.authorize_room_pin_sheet_full_resync_write(
  p_run_id uuid,p_claim_id uuid,p_lease_fence bigint
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  at_time timestamptz:=clock_timestamp();
  state private.room_pin_sheet_sync_worker_state;
  run private.room_pin_sheet_full_resync_runs;
  changed boolean;
begin
  if p_run_id is null or p_claim_id is null or p_lease_fence is null or p_lease_fence<1 then
    raise exception using errcode='22023',message='ROOM_PIN_SHEET_FULL_RESYNC_AUTHORIZE_INVALID';
  end if;
  -- Room inserts and renames can run again when this short permit transaction ends.
  lock table public.rooms in share mode;
  select * into state from private.room_pin_sheet_sync_worker_state where singleton=true for update;
  select * into run from private.room_pin_sheet_full_resync_runs where id=p_run_id for update;
  at_time:=clock_timestamp();
  if run.id is null then raise exception using errcode='P0002',message='ROOM_PIN_SHEET_FULL_RESYNC_NOT_FOUND'; end if;
  if state.status<>'leased' or state.claim_id<>p_claim_id or state.lease_fence<>p_lease_fence
    or state.lease_expires_at<=at_time or run.status<>'processing' or run.claim_id<>p_claim_id
    or run.lease_fence<>p_lease_fence or run.claim_expires_at<=at_time then
    raise exception using errcode='40001',message='ROOM_PIN_SHEET_LEASE_LOST';
  end if;
  if run.provider_write_started_at is not null then
    raise exception using errcode='55000',message='ROOM_PIN_SHEET_FULL_RESYNC_ALREADY_AUTHORIZED';
  end if;
  select not private.room_pin_sheet_catalog_matches(p_run_id,run.snapshot_room_count) or exists(
    select 1 from private.room_pin_sheet_full_resync_items item
    left join private.room_current_pin current_pin on current_pin.room_id=item.room_id
    where item.run_id=p_run_id and (
      private.current_pin_sync_status(item.room_id)<>item.sync_status
      or coalesce(current_pin.pin_version,0)<>item.pin_version
      or current_pin.pin_revision_id is distinct from item.pin_revision_id
    )
  )
  into changed;
  if changed then
    if run.reconciles_blocked_fence is not null then
      -- A stale recovery snapshot has not repaired the lineage's original
      -- uncertainty. Preserve the root and current execution fence, and keep
      -- the singleton blocked until a new exact-fence recovery is requested.
      update private.room_pin_sheet_full_resync_runs set status='operator_blocked',
        last_error_code='SNAPSHOT_STALE',completed_at=at_time where id=p_run_id;
      update private.room_pin_sheet_sync_worker_state set status='operator_blocked',claim_id=null,
        lease_expires_at=null,blocked_reason_code='SNAPSHOT_STALE',updated_at=at_time
      where singleton=true;
      return jsonb_build_object('status','operator_blocked','leaseFence',p_lease_fence);
    else
      update private.room_pin_sheet_full_resync_runs set status='superseded',claim_id=null,
        claimed_at=null,claim_expires_at=null,lease_fence=null,last_error_code='SNAPSHOT_STALE',completed_at=at_time
        where id=p_run_id;
      return jsonb_build_object('status','superseded');
    end if;
  end if;
  update private.room_pin_sheet_full_resync_runs set provider_write_started_at=at_time where id=p_run_id;
  return jsonb_build_object('status','authorized','leaseFence',p_lease_fence);
end $$;

create or replace function public.settle_room_pin_sheet_full_resync(
  p_run_id uuid,p_claim_id uuid,p_lease_fence bigint,p_outcome text,p_reason_code text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  at_time timestamptz:=clock_timestamp();
  state private.room_pin_sheet_sync_worker_state;
  run private.room_pin_sheet_full_resync_runs;
  root_run private.room_pin_sheet_full_resync_runs;
  predecessor_count integer;
  eligible_cleanup_count integer;
  cleaned_count integer;
  remaining_cleanup_exists boolean;
  delay_seconds integer;
  cleanup_limit constant integer:=32;
begin
  if p_run_id is null or p_claim_id is null or p_lease_fence is null or p_lease_fence<1
    or p_outcome not in ('succeeded','retryable','operator_blocked')
    or (p_outcome='succeeded' and p_reason_code is not null)
    or (p_outcome='retryable' and coalesce(p_reason_code,'') not in ('RATE_LIMITED','PROVIDER_UNAVAILABLE'))
    or (p_outcome='operator_blocked' and coalesce(p_reason_code,'') not in (
      'AUTHENTICATION_FAILED','AUTHORIZATION_FAILED','PROVIDER_CONFIGURATION_ERROR',
      'PROVIDER_RESPONSE_INVALID','WRITE_OUTCOME_UNCERTAIN','DB_SETTLE_UNCERTAIN'
    )) then raise exception using errcode='22023',message='ROOM_PIN_SHEET_FULL_RESYNC_SETTLE_INVALID'; end if;
  if p_outcome='succeeded' then
    lock table public.rooms in share mode;
  end if;
  select * into state from private.room_pin_sheet_sync_worker_state where singleton=true for update;
  select * into run from private.room_pin_sheet_full_resync_runs where id=p_run_id for update;
  at_time:=clock_timestamp();
  if run.id is null then raise exception using errcode='P0002',message='ROOM_PIN_SHEET_FULL_RESYNC_NOT_FOUND'; end if;
  if run.status='succeeded' and p_outcome='succeeded' then
    return jsonb_build_object('status','succeeded','roomCount',run.snapshot_room_count);
  end if;
  if state.status<>'leased' or state.claim_id<>p_claim_id or state.lease_fence<>p_lease_fence
    or state.lease_expires_at<=at_time or run.status<>'processing' or run.claim_id<>p_claim_id
    or run.lease_fence<>p_lease_fence then
    raise exception using errcode='40001',message='ROOM_PIN_SHEET_LEASE_LOST';
  end if;
  if p_outcome='succeeded' and run.provider_write_started_at is null then
    raise exception using errcode='55000',message='ROOM_PIN_SHEET_FULL_RESYNC_NOT_AUTHORIZED';
  end if;
  select * into root_run from private.room_pin_sheet_full_resync_runs
  where id=run.recovery_root_run_id for key share;
  if root_run.id is null or root_run.recovery_root_run_id<>root_run.id
    or root_run.requested_at>run.requested_at
    or (run.reconciles_blocked_fence is null and run.recovery_root_run_id<>run.id) then
    raise exception using errcode='55000',message='ROOM_PIN_SHEET_FULL_RESYNC_LINEAGE_INVALID';
  end if;
  if run.reconciles_blocked_fence is not null then
    select count(*)::integer into predecessor_count
    from private.room_pin_sheet_full_resync_runs blocked
    where blocked.status='operator_blocked'
      and blocked.lease_fence=run.reconciles_blocked_fence
      and blocked.requested_at<run.requested_at
      and blocked.completed_at is not null
      and blocked.completed_at<=run.requested_at
      and blocked.recovery_root_run_id=run.recovery_root_run_id;
    if (run.recovery_root_run_id=run.id and predecessor_count<>0)
      or (run.recovery_root_run_id<>run.id and predecessor_count<>1) then
      raise exception using errcode='55000',message='ROOM_PIN_SHEET_FULL_RESYNC_LINEAGE_INVALID';
    end if;
  end if;
  if p_outcome='succeeded' then
    -- A changed catalog during the remote call leaves a possibly stale sheet.
    -- Keep the write marker so a newly requested fenced repair can reconcile it.
    -- A newer PIN on an otherwise unchanged catalog remains incremental work.
    if not private.room_pin_sheet_catalog_matches(p_run_id,run.snapshot_room_count) then
      update private.room_pin_sheet_full_resync_runs set status='operator_blocked',
        last_error_code='SNAPSHOT_STALE',completed_at=at_time where id=p_run_id;
      update private.room_pin_sheet_sync_worker_state set status='operator_blocked',claim_id=null,
        lease_expires_at=null,blocked_reason_code='SNAPSHOT_STALE',updated_at=at_time where singleton=true;
      return jsonb_build_object('status','operator_blocked','roomCount',run.snapshot_room_count,'reasonCode','SNAPSHOT_STALE');
    end if;
    -- The full-board write repairs exactly the snapshot authorized immediately
    -- before the provider call. A v50 uncertain settle clears lease_fence, so
    -- fence equality alone cannot identify every repaired outbox row. Match the
    -- immutable room snapshot and the provider linearization bound for every
    -- successful full-board write, including an ordinary maintenance run.
    -- Any PIN change committed after authorization has a later outbox row and
    -- must remain claimable for incremental convergence.
    update private.room_pin_sheet_sync_outbox outbox set
      status='superseded',completed_at=at_time,
      claim_id=null,claimed_at=null,claim_expires_at=null,lease_fence=null
    where outbox.status in ('pending','processing','failed')
      and outbox.created_at<=run.provider_write_started_at
      and exists(
        select 1 from private.room_pin_sheet_full_resync_items item
        where item.run_id=p_run_id and item.room_id=outbox.room_id
          and outbox.pin_version<=item.pin_version
      );
    if run.reconciles_blocked_fence is not null then
      -- A recovery may span several failed attempts and execution fences. The
      -- immutable root binds only that lineage; the exact state/claim/fence CAS
      -- above still authorizes this settle. Clean a bounded, temporal prefix so
      -- unrelated or later blocks can never be swept into this success.
      select count(*)::integer into eligible_cleanup_count from (
        select 1
        from private.room_pin_sheet_full_resync_runs blocked
        where blocked.id<>p_run_id and blocked.status='operator_blocked'
          and blocked.recovery_root_run_id=run.recovery_root_run_id
          and blocked.requested_at<run.requested_at
          and blocked.completed_at is not null and blocked.completed_at<=run.requested_at
        order by blocked.completed_at,blocked.requested_at,blocked.id
        limit cleanup_limit+1
      ) bounded_cleanup;
      with cleanup_candidates as (
        select blocked.id
        from private.room_pin_sheet_full_resync_runs blocked
        where blocked.id<>p_run_id and blocked.status='operator_blocked'
          and blocked.recovery_root_run_id=run.recovery_root_run_id
          and blocked.requested_at<run.requested_at
          and blocked.completed_at is not null and blocked.completed_at<=run.requested_at
        order by blocked.completed_at,blocked.requested_at,blocked.id
        limit cleanup_limit for update
      )
      update private.room_pin_sheet_full_resync_runs blocked set status='superseded'
      from cleanup_candidates candidate where blocked.id=candidate.id;
      get diagnostics cleaned_count=row_count;
      select exists(
        select 1 from private.room_pin_sheet_full_resync_runs blocked
        where blocked.id<>p_run_id and blocked.status='operator_blocked'
          and blocked.recovery_root_run_id=run.recovery_root_run_id
          and blocked.requested_at<run.requested_at
          and blocked.completed_at is not null and blocked.completed_at<=run.requested_at
      ) into remaining_cleanup_exists;
      if eligible_cleanup_count>cleanup_limit
        or cleaned_count<>least(eligible_cleanup_count,cleanup_limit)
        or remaining_cleanup_exists then
        -- The provider write is already linearized, so preserve its marker and
        -- make this run the next exact-fence reconciliation predecessor. The
        -- operator-blocked status prevents this same run from being reclaimed
        -- or automatically re-written.
        update private.room_pin_sheet_full_resync_runs set status='operator_blocked',
          last_error_code='DB_SETTLE_UNCERTAIN',completed_at=at_time where id=p_run_id;
        update private.room_pin_sheet_sync_worker_state set status='operator_blocked',claim_id=null,
          lease_expires_at=null,blocked_reason_code='DB_SETTLE_UNCERTAIN',updated_at=at_time
        where singleton=true;
        return jsonb_build_object('status','operator_blocked','roomCount',run.snapshot_room_count);
      end if;
    end if;
    update private.room_pin_sheet_full_resync_runs set status='succeeded',completed_at=at_time,
      last_error_code=null where id=p_run_id;
    insert into public.audit_events(
      actor_profile_id,actor_display_name_snapshot,event_type,entity_type,entity_id,
      effective_at,reason_code,after_state,idempotency_key
    ) select profile.id,profile.display_name,'room_pin_sheet.full_resync_succeeded',
      'room_pin_sheet_full_resync',run.id,at_time,'FULL_RESYNC_SUCCEEDED',
      jsonb_build_object('status','succeeded','roomCount',run.snapshot_room_count,'leaseFence',p_lease_fence),
      private.audit_command_key(run.actor_profile_id,'room_pin_sheet.full_resync.succeeded',run.id::text)
    from public.profiles profile where profile.id=run.actor_profile_id;
  elsif p_outcome='retryable' then
    delay_seconds:=least(3600,30*(2^least(run.retry_count,7))::integer)+
      (get_byte(extensions.digest(convert_to(run.id::text||(run.retry_count+1)::text,'UTF8'),'sha256'),0)%16);
    update private.room_pin_sheet_full_resync_runs set
      status=case when retry_count+1>=8 then 'operator_blocked' else 'failed' end,
      retry_count=retry_count+1,next_attempt_at=at_time+make_interval(secs=>delay_seconds),
      last_error_code=case when retry_count+1>=8 then 'RETRY_EXHAUSTED' else p_reason_code end,
      claim_id=null,claimed_at=null,claim_expires_at=null,
      lease_fence=case when retry_count+1>=8 then p_lease_fence else null end,
      provider_write_started_at=null,completed_at=case when retry_count+1>=8 then at_time else null end
    where id=p_run_id;
    if run.retry_count+1>=8 then
      update private.room_pin_sheet_sync_worker_state set status='operator_blocked',claim_id=null,
        lease_expires_at=null,blocked_reason_code='RETRY_EXHAUSTED',updated_at=at_time where singleton=true;
    end if;
  else
    update private.room_pin_sheet_full_resync_runs set status='operator_blocked',last_error_code=p_reason_code,
      completed_at=at_time where id=p_run_id;
    update private.room_pin_sheet_sync_worker_state set status='operator_blocked',claim_id=null,
      lease_expires_at=null,blocked_reason_code=p_reason_code,updated_at=at_time where singleton=true;
  end if;
  return jsonb_build_object(
    'status',case when (select status from private.room_pin_sheet_sync_worker_state where singleton)='operator_blocked'
      then 'operator_blocked' else (select status from private.room_pin_sheet_full_resync_runs where id=p_run_id) end,
    'roomCount',run.snapshot_room_count
  );
end $$;
