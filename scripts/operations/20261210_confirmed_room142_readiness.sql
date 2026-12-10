-- The operator explicitly confirmed current physical readiness in the support task.
-- This is a new observation, never a historical inspection approval.
-- The field-readiness API migration reads this audit after release. Until then,
-- the previous app may still show CLEANING_REQUIRED; PIN readiness is independent.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $observation$
declare
  room public.rooms; facts record; basis public.audit_events; at_time timestamptz;
  reasons text[]; children_before jsonb; children_after jsonb;
  command_key constant text:='ops-20261210-room142-field-readiness-confirmation';
begin
  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  select * into strict room from public.rooms where id='f6cee738-aa4d-4dcc-bc87-30f02e7c1495' for update;
  if exists(select 1 from public.audit_events where entity_id=room.id
    and event_type='room.field_readiness_confirmed' and idempotency_key=command_key) then return; end if;
  at_time:=clock_timestamp();
  select * into strict facts from private.room_cleanliness_state(room.id,at_time);
  reasons:=private.room_block_reason_codes(room.id,at_time,true,true);
  if room.room_number<>'142' or room.state_version<>5 or not room.active
    or not exists(select 1 from public.room_types where id=room.room_type_id and active)
    or facts.actually_occupied or facts.inspection_ready or facts.initial_readiness_status<>'NOT_APPLICABLE'
    or private.room_current_cleaning_required_at(room.id,at_time)
    or exists(select 1 from unnest(reasons) reason where reason not in ('CLEANING_REQUIRED','PIN_MISMATCH','PIN_UNCONFIGURED'))
    or exists(select 1 from private.room_ready_targets(room.id,at_time))
    or exists(select 1 from public.checkout_presence_incidents where room_id=room.id and status='open')
    or exists(select 1 from public.checkout_cleaning_obligations o where o.room_id=room.id
      and o.status in ('available','materialized') and (o.available_from is null or o.available_from<=at_time))
    or exists(select 1 from private.stay_segment_checkout_obligations o where o.room_id=room.id
      and o.status in ('available','materialized') and o.available_from<=at_time)
  then raise exception 'FIELD_CONFIRMATION_SNAPSHOT_STALE_OR_BLOCKED'; end if;
  select * into strict basis from public.audit_events e where e.id='76a5a178-ebe5-40d8-aa3a-6c646146e7ea'
    and e.entity_type='room' and e.entity_id=room.id and e.event_type='room.ready_corrected'
    and e.reason_code='ADMIN_ROOM_READY_CORRECTION' and e.effective_at<=at_time
    and exists(select 1 from public.cleaning_targets t join public.cleaning_attempts a on a.cleaning_target_id=t.id
      where t.room_id=room.id and t.cancelled_at=e.effective_at and a.started_at is not null
        and a.started_at<=e.effective_at and private.room_ready_cancelled_attempt(a));
  if exists(select 1 from public.room_occupancy_events e where e.room_id=room.id
      and e.effective_at>basis.effective_at and e.effective_at<=at_time)
    or exists(select 1 from private.stay_room_segments s join private.reservation_stays st on st.id=s.stay_id
      where s.room_id=room.id and st.actual_check_in_at is not null and st.actual_check_in_at<=at_time
        and s.starts_at<=at_time and (s.ends_at is null or s.ends_at>basis.effective_at)
        and (st.actual_checkout_at is null or st.actual_checkout_at>basis.effective_at))
    or exists(select 1 from public.cleaning_targets t join public.cleaning_attempts a on a.cleaning_target_id=t.id
      where t.room_id=room.id and (a.started_at>basis.effective_at or a.field_completed_at>basis.effective_at
        or a.ended_at>basis.effective_at
        or (a.started_at is null and (a.field_completed_at is not null
          or a.status in ('in_progress','field_completed','upload_pending','submitted','approved','rejected')))
        or (a.status in ('in_progress','field_completed','upload_pending','submitted')
          and not private.room_ready_cancelled_attempt(a))))
    or exists(select 1 from public.cleaning_targets t where t.room_id=room.id
      and t.status::text in ('in_progress','field_completed','upload_pending','submitted','inspection_pending','approved','rejected')
      and not exists(select 1 from public.cleaning_attempts a where a.cleaning_target_id=t.id and a.started_at is not null))
    or exists(select 1 from public.cleaning_targets t join public.cleaning_attempts a on a.cleaning_target_id=t.id
      join public.cleaning_submissions s on s.cleaning_attempt_id=a.id where t.room_id=room.id
        and s.submitted_at>basis.effective_at)
    or exists(select 1 from public.cleaning_targets t join public.cleaning_attempts a on a.cleaning_target_id=t.id
      join public.cleaning_submissions s on s.cleaning_attempt_id=a.id
      join public.inspection_decisions d on d.submission_id=s.id where t.room_id=room.id and d.decided_at>basis.effective_at)
  then raise exception 'FIELD_CONFIRMATION_REQUIRES_FRESH_WORK_REVIEW'; end if;
  select jsonb_build_object('targets',(select jsonb_agg(to_jsonb(t) order by id) from public.cleaning_targets t where t.room_id=room.id),
    'attempts',(select jsonb_agg(to_jsonb(a) order by a.id) from public.cleaning_attempts a
      join public.cleaning_targets t on t.id=a.cleaning_target_id where t.room_id=room.id)) into children_before;
  update public.rooms set state_version=state_version+1 where id=room.id;
  insert into public.audit_events(actor_profile_id,actor_display_name_snapshot,event_type,entity_type,entity_id,
    effective_at,reason_code,before_state,after_state,idempotency_key)
  values(null,null,'room.field_readiness_confirmed','room',room.id,at_time,'ADMIN_FIELD_READINESS_CONFIRMED',
    jsonb_build_object('basisAuditEventId',basis.id,'basisEffectiveAt',basis.effective_at,'roomStateVersion',room.state_version),
    jsonb_build_object('roomId',room.id,'roomStateVersion',room.state_version+1,'confirmedAt',at_time,
      'confirmationSource','operator_statement_in_support_task','executor','authorized_operational_repair',
      'initialReadinessStatusPreserved','NOT_APPLICABLE','inspectionApprovalCreated',false,
      'pinSyncStatusAtConfirmation',private.current_pin_sync_status(room.id)),command_key);
  select jsonb_build_object('targets',(select jsonb_agg(to_jsonb(t) order by id) from public.cleaning_targets t where t.room_id=room.id),
    'attempts',(select jsonb_agg(to_jsonb(a) order by a.id) from public.cleaning_attempts a
      join public.cleaning_targets t on t.id=a.cleaning_target_id where t.room_id=room.id)) into children_after;
  if children_before is distinct from children_after then raise exception 'FIELD_CONFIRMATION_HISTORY_CHANGED'; end if;
end $observation$;
set constraints all immediate;
commit;
select r.room_number,r.state_version,e.event_type,e.effective_at,e.reason_code,
  e.before_state->>'basisAuditEventId' basis_audit_id,private.current_pin_sync_status(r.id) pin_sync_status
from public.rooms r join public.audit_events e on e.entity_id=r.id and e.entity_type='room'
where r.id='f6cee738-aa4d-4dcc-bc87-30f02e7c1495'
  and e.idempotency_key='ops-20261210-room142-field-readiness-confirmation';
