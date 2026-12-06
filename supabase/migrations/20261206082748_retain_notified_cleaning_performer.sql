-- #657. A correction records responsibility separately from the original
-- assignment, evidence, inspection and immutable earning/payment snapshots.
create table private.cleaning_performer_corrections (
  id uuid primary key default gen_random_uuid(),
  cleaning_target_id uuid not null references public.cleaning_targets(id),
  assignment_id uuid not null references public.cleaning_assignments(id),
  attempt_id uuid references public.cleaning_attempts(id),
  submission_id uuid references public.cleaning_submissions(id),
  previous_maid_id uuid not null references public.profiles(id),
  new_maid_id uuid not null references public.profiles(id),
  actor_id uuid not null references public.profiles(id),
  reason text not null check (reason=btrim(reason) and length(reason) between 1 and 200 and reason !~ '[[:cntrl:]]'),
  revision bigint not null check (revision > 0),
  created_at timestamptz not null,
  stage text not null,
  source_week date not null check (extract(isodow from source_week)=1),
  settlement_week date not null check (extract(isodow from settlement_week)=1 and settlement_week>=source_week),
  previous_delta bigint not null,
  new_delta bigint not null check (previous_delta = -new_delta),
  check (previous_maid_id <> new_maid_id),
  unique(cleaning_target_id, revision)
);
alter table private.cleaning_performer_corrections enable row level security;
alter table private.cleaning_performer_corrections force row level security;
revoke all on private.cleaning_performer_corrections from public,anon,authenticated,service_role;
create trigger cleaning_performer_corrections_immutable before update or delete
  on private.cleaning_performer_corrections for each row execute function private.prevent_append_only_mutation();
create index performer_history_assignment on private.cleaning_performer_corrections(assignment_id,revision desc);
create index performer_history_attempt on private.cleaning_performer_corrections(attempt_id,revision desc) where attempt_id is not null;
create index performer_history_submission on private.cleaning_performer_corrections(submission_id,revision desc) where submission_id is not null;
create index performer_history_previous on private.cleaning_performer_corrections(previous_maid_id);
create index performer_history_new on private.cleaning_performer_corrections(new_maid_id);
create index performer_history_actor on private.cleaning_performer_corrections(actor_id);

-- #657. A published responsibility survives midnight without rewriting its original schedule.
-- Exact source guards protect the previous registration/authorization and occupancy checks.
-- Correction row and successor assignment deliberately share a UUID. The predecessor
-- relation and exact revision bind a reclean exception to a single authorized assignment.
create function private.is_corrected_performer(p_target uuid,p_assignment uuid,p_maid uuid,p_revision bigint)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
  return exists (
    select 1 from private.cleaning_performer_corrections c
    join public.cleaning_assignments prev on prev.id=c.assignment_id
    where c.id=p_assignment and c.cleaning_target_id=p_target and c.new_maid_id=p_maid
      and prev.cleaning_target_id=p_target and prev.revision+1=p_revision
      and not prev.is_current and prev.ended_at is not null
      and prev.maid_profile_id=c.previous_maid_id
  );
end $$;
revoke all on function private.is_corrected_performer(uuid,uuid,uuid,bigint)
  from public,anon,authenticated,service_role;
grant execute on function private.is_corrected_performer(uuid,uuid,uuid,bigint) to service_role;

-- An invoker trigger can run without USAGE on its own schema. Resolve the
-- private helper only in the branch that can use a confirmed correction.
create or replace function private.enforce_cleaning_assignment_contract()
returns trigger language plpgsql security invoker set search_path='' as $$
declare
  v_target public.cleaning_targets;
  v_expected_maid uuid;
  v_rejection_reason text;
  v_corrected boolean := false;
begin
  if not exists(select 1 from public.profiles p where p.id=new.maid_profile_id
    and p.role='maid' and p.status='active') then
    raise exception using errcode='23514',message='ACTIVE_MAID_REQUIRED';
  end if;
  select * into v_target from public.cleaning_targets where id=new.cleaning_target_id;
  if v_target.source='inspection_reclean' then
    v_expected_maid:=v_target.reclean_maid_profile_id;
    v_rejection_reason:='RECLEAN_MAID_IMMUTABLE';
  elsif v_target.source='post_approval_complaint_reclean' then
    select assignee_maid_profile_id into v_expected_maid from public.complaint_compensation_decisions
      where id=v_target.complaint_compensation_decision_id;
    if not found then
      raise exception using errcode='23514',message='COMPLAINT_REWORK_ASSIGNEE_IMMUTABLE';
    end if;
    v_rejection_reason:='COMPLAINT_REWORK_ASSIGNEE_IMMUTABLE';
  else
    return new;
  end if;
  if new.maid_profile_id is not distinct from v_expected_maid then return new; end if;
  if pg_catalog.has_schema_privilege(current_user,'private','USAGE') then
    if pg_catalog.has_function_privilege(current_user,'private.is_corrected_performer(uuid,uuid,uuid,bigint)','EXECUTE') then
      v_corrected:=private.is_corrected_performer(v_target.id,new.id,new.maid_profile_id,new.revision);
    end if;
  end if;
  if not v_corrected then
    raise exception using errcode='23514',message=v_rejection_reason;
  end if;
  return new;
end $$;

create or replace function private.guard_complaint_rework_attempt()
returns trigger language plpgsql security invoker set search_path='' as $$
declare
  v_target public.cleaning_targets;
  v_comp public.complaint_compensation_decisions;
  v_case public.complaint_cases;
  v_decision public.complaint_decisions;
  v_corrected boolean := false;
begin
  select * into v_target from public.cleaning_targets where id=new.cleaning_target_id;
  if v_target.source<>'post_approval_complaint_reclean' then return new; end if;
  if tg_op='UPDATE' and not (old.status='scheduled' and new.status='in_progress') then return new; end if;
  select * into v_comp from public.complaint_compensation_decisions
    where id=v_target.complaint_compensation_decision_id;
  select * into v_case from public.complaint_cases where id=v_comp.complaint_case_id for share;
  select * into v_decision from public.complaint_decisions where id=v_case.current_decision_id;
  if v_comp.id is null or v_case.current_compensation_decision_id is distinct from v_comp.id
    or v_comp.complaint_decision_id is null
    or v_decision.finding<>'confirmed' or not v_decision.rework_required then
    raise exception using errcode='40001',message='COMPLAINT_REWORK_DECISION_STALE';
  end if;
  if new.maid_profile_id is not distinct from v_comp.assignee_maid_profile_id then return new; end if;
  if pg_catalog.has_schema_privilege(current_user,'private','USAGE') then
    if pg_catalog.has_function_privilege(current_user,'private.is_corrected_performer(uuid,uuid,uuid,bigint)','EXECUTE') then
      v_corrected:=private.is_corrected_performer(v_target.id,new.assignment_id,new.maid_profile_id,new.assignment_revision);
    end if;
  end if;
  if not v_corrected then
    raise exception using errcode='40001',message='COMPLAINT_REWORK_DECISION_STALE';
  end if;
  return new;
end $$;

do $guards$
declare item record; definition text;
begin
  for item in select * from (values
    ('private.rollover_assignment_midnight_at(uuid,uuid,timestamptz,bigint)',
      $old$if t.status not in ('unassigned','draft_assigned','notified')$old$,
      $new$if t.status not in ('unassigned','draft_assigned') or a.notified_at is not null$new$,1),
    ('private.process_assignment_midnight_rollovers_at(uuid,timestamptz)',
      $old$where status in ('unassigned','draft_assigned','notified')$old$,
      $new$where status in ('unassigned','draft_assigned')$new$,2),
    ('private.activation_reason_at(public.cleaning_targets,public.cleaning_assignments,timestamptz)',
      $old$  if p_target.source<>'inspection_reclean' and p_target.cleaning_kind<>'reclean'
    and private.assignment_current_planning_date(p_target,p_assignment)<(p_command_at at time zone 'Asia/Seoul')::date then
    return 'ASSIGNMENT_VERSION_CONFLICT';
  end if;$old$,'',1),
    ('private.activation_reason_at_before_stay_segments(public.cleaning_targets,public.cleaning_assignments,timestamptz)',
      'p_target.reclean_maid_profile_id is distinct from p_assignment.maid_profile_id',
      '(p_target.reclean_maid_profile_id is distinct from p_assignment.maid_profile_id and not private.is_corrected_performer(p_target.id,p_assignment.id,p_assignment.maid_profile_id,p_assignment.revision))',1),
    ('private.activation_reason_at_before_stay_segments(public.cleaning_targets,public.cleaning_assignments,timestamptz)',
      'v_comp.assignee_maid_profile_id is distinct from p_assignment.maid_profile_id',
      '(v_comp.assignee_maid_profile_id is distinct from p_assignment.maid_profile_id and not private.is_corrected_performer(p_target.id,p_assignment.id,p_assignment.maid_profile_id,p_assignment.revision))',1)
  ) patches(signature,old_text,new_text,expected_count) loop
    definition:=replace(pg_get_functiondef(item.signature::regprocedure),E'\r\n',E'\n');
    if (length(definition)-length(replace(definition,item.old_text,'')))/length(item.old_text)<>item.expected_count then
      raise exception 'PERFORMER_CARRYOVER_SOURCE_DRIFT: %',item.signature;
    end if;
    execute replace(definition,item.old_text,item.new_text);
  end loop;
end $guards$;

-- Only the confirmed correction command calls this function under its idempotency receipt.
-- Preview and confirm consume the same pre-submission state predicate.
create function private.performer_active_transfer_allowed(t public.cleaning_targets,a public.cleaning_assignments,x public.cleaning_attempts)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(t.id=a.cleaning_target_id and a.is_current and a.ended_at is null and a.revision=t.assignment_version
    and t.status in ('draft_assigned','notified','in_progress','upload_pending')
    and case when t.status='draft_assigned' then a.notified_at is null and x.id is null else a.notified_at is not null end
    and (x.id is null or (x.assignment_id=a.id and x.assignment_revision=a.revision and x.maid_profile_id=a.maid_profile_id
      and x.cleaning_target_id=t.id and x.status in ('scheduled','in_progress','field_completed','upload_pending')
      and not exists(select 1 from public.cleaning_submissions s where s.cleaning_attempt_id=x.id))), false)
$$;
revoke all on function private.performer_active_transfer_allowed(public.cleaning_targets,public.cleaning_assignments,public.cleaning_attempts)
  from public,anon,authenticated,service_role;

-- Unpublished drafts remain unpublished. The audit writer resolves the previous notification
-- and emits independent durable revoke/assign notifications for a published transfer.
create function private.performer_transfer_active(
  p_target uuid,p_next_maid uuid,p_actor uuid,p_session uuid,p_correction_id uuid,p_command_at timestamptz
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor public.profiles; target public.cleaning_targets; previous public.cleaning_assignments;
  successor public.cleaning_assignments; attempt public.cleaning_attempts; next_attempt public.cleaning_attempts;
  original_status public.attempt_status; planning_day date; next_sequence integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  actor:=private.assert_attempt_actor_session_fresh(p_actor,p_session,true);
  select * into target from public.cleaning_targets where id=p_target for update;
  select * into previous from public.cleaning_assignments where cleaning_target_id=p_target and is_current for update;
  if previous.id is null or previous.revision<>target.assignment_version or previous.maid_profile_id=p_next_maid
    or not exists(select 1 from private.cleaning_performer_corrections c where c.id=p_correction_id
      and c.cleaning_target_id=target.id and c.actor_id=actor.id and c.assignment_id=previous.id
      and c.previous_maid_id=previous.maid_profile_id and c.new_maid_id=p_next_maid) then
    raise exception using errcode='40001',message='PERFORMER_PREVIEW_STALE';
  end if;
  perform 1 from public.profiles where id=p_next_maid and role='maid' and status='active' for share;
  if not found then raise exception using errcode='23514',message='PERFORMER_MAID_UNAVAILABLE'; end if;
  select * into attempt from public.cleaning_attempts where assignment_id=previous.id
    and status<>'superseded' order by attempt_number desc limit 1 for update;
  original_status:=attempt.status;
  if not private.performer_active_transfer_allowed(target,previous,attempt) then
    raise exception using errcode='40001',message='PERFORMER_PREVIEW_STALE';
  end if;
  planning_day:=private.assignment_report_day(target,previous);
  if attempt.id is not null then
    if original_status in ('scheduled','in_progress') then
      update public.cleaning_attempts set status=case when original_status='in_progress' then 'interrupted'
          else 'superseded' end::public.attempt_status, ended_at=p_command_at,end_reason='ADMIN_HANDOVER',
          execution_version=execution_version+1 where id=attempt.id;
    else
      -- Actual completion timestamp, photos and uploader identity remain on the original.
      update public.cleaning_attempts set status='superseded',end_reason='ADMIN_HANDOVER' where id=attempt.id;
    end if;
    insert into private.attempt_capability_revocations(capability_id,revoked_at,reason_code,actor_profile_id)
      select id,p_command_at,'ADMIN_FORCE_RECALL',actor.id from private.attempt_capability_grants
      where attempt_id=attempt.id on conflict(capability_id) do nothing;
    insert into private.offline_work_lease_revocations(lease_id,revoked_at,reason_code,metadata_expires_at)
      select id,p_command_at,'ADMIN_FORCE_RECALL',metadata_expires_at from private.offline_work_leases
      where attempt_id=attempt.id on conflict(lease_id) do nothing;
  end if;
  update public.cleaning_assignments set is_current=false,ended_at=p_command_at,change_reason_code='ADMIN_HANDOVER'
    where id=previous.id;
  update public.cleaning_targets set assignment_version=assignment_version+1,
    status=case when original_status='in_progress' then 'notified'::public.cleaning_target_status else status end
    where id=target.id returning * into target;
  select coalesce(max(sequence_number),0)+1 into next_sequence from public.cleaning_assignments
    where is_current and maid_profile_id=p_next_maid and service_date=previous.service_date;
  insert into public.cleaning_assignments(id,cleaning_target_id,maid_profile_id,sequence_number,revision,changed_by,notified_at,instruction_memo)
    values(p_correction_id,target.id,p_next_maid,next_sequence,target.assignment_version,actor.id,
      case when previous.notified_at is not null then p_command_at end,previous.instruction_memo) returning * into successor;
  if attempt.id is not null then
    insert into public.cleaning_attempts(cleaning_target_id,assignment_id,maid_profile_id,attempt_number,assignment_revision,status,
        started_at,field_completed_at,ended_at,template_snapshot,room_snapshot)
      select target.id,successor.id,p_next_maid,coalesce(max(attempt_number),0)+1,successor.revision,
        case when original_status in ('field_completed','upload_pending') then original_status else 'scheduled' end::public.attempt_status,
        case when attempt.field_completed_at is not null then attempt.started_at end,attempt.field_completed_at,
        attempt.field_completed_at,attempt.template_snapshot,attempt.room_snapshot
      from public.cleaning_attempts where cleaning_target_id=target.id returning * into next_attempt;
    if original_status='in_progress' then
      insert into private.attempt_handover_events(previous_attempt_id,next_attempt_id,actor_profile_id,reason_code,occurred_at)
        values(attempt.id,next_attempt.id,actor.id,'ADMIN_HANDOVER',p_command_at);
    end if;
  end if;
  insert into public.audit_events(event_type,entity_type,entity_id,actor_profile_id,actor_display_name_snapshot,
      effective_at,recorded_at,reason_code,after_state)
    values('assignment.prestart_changed','cleaning_assignment',successor.id,actor.id,actor.display_name,
      p_command_at,p_command_at,'ADMIN_HANDOVER',jsonb_build_object('assignmentId',successor.id,'cleaningTargetId',target.id,
      'previousAssignmentId',previous.id,'maidProfileId',p_next_maid,'revision',successor.revision,'planningDate',planning_day,
      'sourceAttemptId',attempt.id,'nextAttemptId',next_attempt.id,'sourceStage',original_status,'correctionId',p_correction_id));
  return jsonb_build_object('assignmentId',successor.id,'attemptId',next_attempt.id,
    'previousAssignmentId',previous.id,'previousAttemptId',attempt.id);
end $$;
revoke all on function private.performer_transfer_active(uuid,uuid,uuid,uuid,uuid,timestamptz)
  from public,anon,authenticated,service_role;
