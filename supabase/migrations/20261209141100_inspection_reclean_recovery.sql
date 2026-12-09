-- A rejected submission remains a final decision even when the successor work
-- cannot be assigned. The initial schedule revision records the pending need.
create function private.inspection_reclean_block_reason(p_target public.cleaning_targets)
returns text language sql stable set search_path='' as $$
  select initial.reason_code
  from public.cleaning_target_schedule_revisions initial
  where p_target.source='inspection_reclean' and p_target.status in ('unassigned','draft_assigned','notified')
    and initial.cleaning_target_id=p_target.id and initial.revision=1
    and initial.reason_code in (
      'RECLEAN_ORIGINAL_MAID_UNAVAILABLE','RECLEAN_WINDOW_NOT_AVAILABLE','CLEANING_TEMPLATE_NOT_CONFIGURED')
    and not exists(select 1 from public.cleaning_target_schedule_revisions revision
      where revision.cleaning_target_id=p_target.id and revision.reason_code='INSPECTION_RECLEAN_RESUMED');
$$;
revoke all on function private.inspection_reclean_block_reason(public.cleaning_targets)
  from public,anon,authenticated,service_role;

create function private.guard_pending_inspection_reclean_assignment()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.is_current and exists(select 1 from public.cleaning_targets target
    where target.id=new.cleaning_target_id and private.inspection_reclean_block_reason(target) is not null) then
    raise exception using errcode='55000',message='INSPECTION_RECLEAN_RECOVERY_REQUIRED';
  end if;
  return new;
end $$;
revoke all on function private.guard_pending_inspection_reclean_assignment()
  from public,anon,authenticated,service_role;
create trigger cleaning_assignments_guard_pending_inspection_reclean
before insert or update of is_current,notified_at,cleaning_target_id,maid_profile_id on public.cleaning_assignments
for each row execute function private.guard_pending_inspection_reclean_assignment();

-- A replacement shares the cancelled reclean's ancestry only when the
-- server-owned successor key and the cancelled responsibility agree.
create function private.inspection_reclean_parent(p_target public.cleaning_targets)
returns uuid language sql stable set search_path='' as $$
  select case
    when p_target.source='inspection_reclean' then (
      select attempt.cleaning_target_id from public.cleaning_attempts attempt
      join public.cleaning_submissions submission on submission.id=p_target.reclean_of_submission_id
        and submission.cleaning_attempt_id=attempt.id and submission.status='rejected'
      join public.inspection_decisions decision on decision.id=p_target.reclean_of_inspection_decision_id
        and decision.submission_id=submission.id and decision.decision='rejected'
      where attempt.id=p_target.reclean_of_attempt_id and attempt.status='rejected')
    when p_target.source='manual_room_request' and p_target.cleaning_kind='additional'
      and p_target.source_key ~ '^inspection-recovery:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then (
      select cancelled.id from public.cleaning_targets cancelled
      where cancelled.id=substring(p_target.source_key from 21)::uuid
        and cancelled.source='inspection_reclean' and cancelled.status='cancelled'
        and cancelled.room_id=p_target.room_id and cancelled.cancelled_by=p_target.created_by
        and cancelled.cancellation_reason_code in ('MAID_DEPARTED','MAID_INJURED','MAID_UNAVAILABLE'))
  end;
$$;
revoke all on function private.inspection_reclean_parent(public.cleaning_targets)
  from public,anon,authenticated,service_role;

create function private.inspection_reclean_ancestors(p_target uuid)
returns table(target_id uuid) language sql stable set search_path='' as $$
  with recursive lineage(id) as (
    select p_target
    union
    select parent.id from lineage
    join public.cleaning_targets child on child.id=lineage.id
    join public.cleaning_targets parent on parent.id=private.inspection_reclean_parent(child)
      and parent.room_id=child.room_id
  )
  select id from lineage;
$$;
revoke all on function private.inspection_reclean_ancestors(uuid)
  from public,anon,authenticated,service_role;

create function private.inspection_reclean_original_target(p_reclean uuid)
returns public.cleaning_targets language sql stable set search_path='' as $$
  with recursive lineage(id) as (
    select p_reclean
    union
    select parent.id from lineage
    join public.cleaning_targets child on child.id=lineage.id and child.source='inspection_reclean'
    join public.cleaning_targets parent on parent.id=private.inspection_reclean_parent(child)
      and parent.room_id=child.room_id
  )
  select target.* from lineage join public.cleaning_targets target on target.id=lineage.id
  where target.source not in ('inspection_reclean','post_approval_complaint_reclean');
$$;
revoke all on function private.inspection_reclean_original_target(uuid)
  from public,anon,authenticated,service_role;

-- Use the same server-observed window for immediate assignment and recovery.
-- The fallback covers legacy arrivals while segment state covers room moves.
create function private.inspection_reclean_vacancy_window(p_room uuid,p_at timestamptz)
returns table(due_at timestamptz,window_available boolean) language sql stable set search_path='' as $$
  select access_window.due_at,access_window.reservation_lifecycle<>'OCCUPIED'
    and (access_window.due_at is null or access_window.due_at>p_at)
  from (
    select lifecycle.reservation_lifecycle,
      least(lifecycle.next_check_in_at,fallback.check_in_at)-interval '30 minutes' as due_at
    from private.room_reservation_lifecycle_at(p_room,p_at) lifecycle
    cross join lateral (select min(reservation.check_in_at) as check_in_at from public.reservations reservation
      where reservation.room_id=p_room and reservation.status='active' and reservation.check_in_at>p_at) fallback
  ) access_window;
$$;
revoke all on function private.inspection_reclean_vacancy_window(uuid,timestamptz)
  from public,anon,authenticated,service_role;

-- Patch only the existing writer's rejection behavior and ancestry lookup.
-- The approval/earning branches are owned by their existing migrations.
do $writer$
declare
  definition text:=pg_get_functiondef(
    'private.finalize_submission_inspection_before_stay_segments(uuid,uuid,text,text,text,text,text)'::regprocedure);
  edit record;
begin
  for edit in select * from (values
    ($old$  reclean_assignment_id uuid; earning_id uuid;$old$,
     $new$  reclean_block_reason text; reclean_window_available boolean;
  reclean_assignment_id uuid; earning_id uuid;$new$),
    ($old$    if not exists(select 1 from public.profiles maid where maid.id=a.maid_profile_id
      and maid.role='maid' and maid.status='active') then
      raise exception using errcode='55000',message='RECLEAN_ORIGINAL_MAID_UNAVAILABLE';
    end if;$old$,
     $new$    perform 1 from public.profiles maid where maid.id=a.maid_profile_id
      and maid.role='maid' and maid.status='active' and not maid.must_change_password for share;
    if not found then
      reclean_block_reason:='RECLEAN_ORIGINAL_MAID_UNAVAILABLE';
    elsif private.catalog_room_requires_checkout_template(t.room_id) then
      reclean_block_reason:='CLEANING_TEMPLATE_NOT_CONFIGURED';
    end if;
    at_time:=clock_timestamp();$new$),
    ($old$    select min(reservation.check_in_at-interval '30 minutes') into reclean_due_at
      from public.reservations reservation where reservation.room_id=t.room_id
        and reservation.status='active' and reservation.check_in_at>at_time;
    if reclean_due_at is not null and reclean_due_at<=at_time then
      raise exception using errcode='55000',message='RECLEAN_WINDOW_NOT_AVAILABLE'; end if;$old$,
     $new$    select access.due_at,access.window_available into reclean_due_at,reclean_window_available
    from private.inspection_reclean_vacancy_window(t.room_id,at_time) access;
    if reclean_window_available is not true then
      reclean_block_reason:=coalesce(reclean_block_reason,'RECLEAN_WINDOW_NOT_AVAILABLE');
      reclean_due_at:=null;
    end if;$new$),
    ($old$    with recursive ancestry(target_id,depth) as (
      select t.id,0 union all
      select origin_attempt.cleaning_target_id,ancestry.depth+1 from ancestry
        join public.cleaning_targets child on child.id=ancestry.target_id and child.source='inspection_reclean'
        join public.cleaning_attempts origin_attempt on origin_attempt.id=child.reclean_of_attempt_id
      where ancestry.depth<32
    ) select target.checkout_obligation_id into checkout_obligation_id from ancestry
      join public.cleaning_targets target on target.id=ancestry.target_id
      where target.checkout_obligation_id is not null order by ancestry.depth desc limit 1;$old$,
     $new$    select target.checkout_obligation_id into checkout_obligation_id
    from private.inspection_reclean_ancestors(t.id) ancestry
    join public.cleaning_targets target on target.id=ancestry.target_id
    where target.checkout_obligation_id is not null;$new$),
    ($old$      reclean_due_at,'notified',1,t.room_type_snapshot,0,$old$,
     $new$      reclean_due_at,case when reclean_block_reason is null then 'notified'::public.cleaning_target_status
        else 'unassigned'::public.cleaning_target_status end,1,t.room_type_snapshot,0,$new$),
    ($old$      'INSPECTION_REJECTED',p.id);
    reclean_assignment_id:=gen_random_uuid();
    insert into public.cleaning_assignments(id,cleaning_target_id,maid_profile_id,sequence_number,revision,
      is_current,notified_at,changed_by)
    values(reclean_assignment_id,reclean_id,a.maid_profile_id,reclean_sequence,1,true,at_time,p.id);$old$,
     $new$      coalesce(reclean_block_reason,'INSPECTION_REJECTED'),p.id);
    if reclean_block_reason is null then
      reclean_assignment_id:=gen_random_uuid();
      insert into public.cleaning_assignments(id,cleaning_target_id,maid_profile_id,sequence_number,revision,
        is_current,notified_at,changed_by)
      values(reclean_assignment_id,reclean_id,a.maid_profile_id,reclean_sequence,1,true,at_time,p.id);
    end if;$new$),
    ($old$    'recleanTargetId',reclean_id,'recleanAssignmentId',reclean_assignment_id);$old$,
     $new$    'recleanTargetId',reclean_id,'recleanAssignmentId',reclean_assignment_id,
    'recleanAssignmentBlockReason',reclean_block_reason);$new$),
    ($old$      'recleanTargetId',reclean_id,'earningProvenance',$old$,
     $new$      'recleanTargetId',reclean_id,'recleanAssignmentBlockReason',reclean_block_reason,
      'earningProvenance',$new$)
  ) edits(before_text,after_text) loop
    if cardinality(string_to_array(definition,edit.before_text))<>2 then
      raise exception 'INSPECTION_RECLEAN_WRITER_SOURCE_DRIFT: %',edit.before_text;
    end if;
    definition:=replace(definition,edit.before_text,edit.after_text);
  end loop;
  execute definition;
end $writer$;

-- A replacement retains the original evidence contract, even when the
-- operational identity is "additional" and the immutable template is checkout.
do $evidence$
declare definition text:=pg_get_functiondef('private.materialize_target_photo_snapshot(public.cleaning_targets,boolean)'::regprocedure);
  anchor constant text:='  if not p_legacy and not valid';
begin
  if cardinality(string_to_array(definition,anchor))<>2 then
    raise exception 'INSPECTION_RECLEAN_EVIDENCE_SOURCE_DRIFT';
  end if;
  execute replace(definition,anchor,$patch$
  if p_target.source='manual_room_request' and p_target.source_key like 'inspection-recovery:%' then
    if not exists (
      select 1
      from private.inspection_reclean_original_target(private.inspection_reclean_parent(p_target)) origin
      join private.target_photo_snapshot_contracts contract on contract.cleaning_target_id=origin.id
      where origin.id is not null and origin.room_id=p_target.room_id
        and origin.fee_snapshot=p_target.fee_snapshot and origin.room_type_snapshot=p_target.room_type_snapshot
        and origin.template_snapshot=p_target.template_snapshot
        and contract.ready and contract.frozen_snapshot->'slots'=snapshot->'slots'
    ) or not valid then
      raise exception using errcode='23514',message='PHOTO_TEMPLATE_INVALID';
    end if;
    insert into private.target_photo_snapshot_contracts(cleaning_target_id,ready,frozen_snapshot)
      values(p_target.id,true,snapshot);
    insert into private.target_photo_slot_snapshots(
      cleaning_target_id,template_version_id,slot_key,display_order,required,slot_snapshot)
    select p_target.id,(snapshot->>'templateVersionId')::uuid,value->>'slotKey',
      (value->>'displayOrder')::integer,(value->>'required')::boolean,value
    from jsonb_array_elements(snapshot->'slots');
    return;
  end if;
$patch$||anchor);
end $evidence$;

create or replace function private.checkout_submission_proves_completion(p_obligation uuid,p_submission uuid)
returns boolean language sql stable set search_path='' as $$
  select exists (
    select 1 from public.cleaning_submissions submission
    join public.cleaning_attempts attempt on attempt.id=submission.cleaning_attempt_id
    cross join lateral private.inspection_reclean_ancestors(attempt.cleaning_target_id) lineage
    join public.checkout_cleaning_obligations obligation
      on obligation.id=p_obligation and obligation.current_cleaning_target_id=lineage.target_id
    join public.cleaning_targets root on root.id=obligation.current_cleaning_target_id
    where submission.id=p_submission and private.approved_submission_work_proof(
      submission.id,attempt.id,root.room_id,root.available_from,'infinity'::timestamptz));
$$;

create or replace function private.stay_segment_checkout_work_approved(p_obligation uuid,p_at timestamptz,p_submission uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from private.stay_segment_checkout_obligations obligation
    join public.cleaning_targets root on root.id=obligation.cleaning_target_id
      and root.stay_segment_checkout_obligation_id=obligation.id and root.room_id=obligation.room_id
      and root.source='stay_room_move_checkout' and root.cleaning_kind='checkout'
    join public.cleaning_targets target on target.room_id=obligation.room_id and target.status='approved'
    join public.cleaning_attempts attempt on attempt.cleaning_target_id=target.id and attempt.status='approved'
    join public.cleaning_submissions submission on submission.cleaning_attempt_id=attempt.id and submission.status='approved'
    where obligation.id=p_obligation and (p_submission is null or submission.id=p_submission)
      and private.approved_submission_work_proof(submission.id,attempt.id,obligation.room_id,obligation.available_from,p_at)
      and exists(select 1 from private.inspection_reclean_ancestors(target.id) where target_id=root.id));
$$;

do $projection$
declare edit record; definition text;
begin
  for edit in select * from (values
    ('private.assignment_preview_source_reason(public.cleaning_targets,integer,timestamptz)',
      'if private.catalog_room_requires_checkout_template(p_target.room_id)',
      $patch$if private.inspection_reclean_block_reason(p_target) is not null then
    return private.inspection_reclean_block_reason(p_target);
  end if;
  if private.catalog_room_requires_checkout_template(p_target.room_id)$patch$),
    ('private.assignment_target_read_metadata(uuid,uuid)',
      $old$'canCancel',cancel_reason is null,'cancelReasonCode',cancel_reason$old$,
      $new$'canCancel',cancel_reason is null,'cancelReasonCode',cancel_reason,
    'recleanAssignmentBlockReason',private.inspection_reclean_block_reason(target)$new$),
    ('private.finalize_submission_inspection(uuid,uuid,text,text,text,text)',
      $old$target.source='inspection_reclean' and submission.status<>'approved'$old$,
      $new$private.inspection_reclean_parent(target) is not null and submission.status<>'approved'$new$)
  ) edits(signature,before_text,after_text) loop
    definition:=pg_get_functiondef(edit.signature::regprocedure);
    if cardinality(string_to_array(definition,edit.before_text))<>2 then
      raise exception 'INSPECTION_RECLEAN_PROJECTION_SOURCE_DRIFT: %',edit.signature;
    end if;
    execute replace(definition,edit.before_text,edit.after_text);
  end loop;
end $projection$;

-- Preserve the informational outcome for the original participant and give
-- active administrators a separately resolvable action for the blocked work.
insert into private.notification_event_catalog(
  event_family,category,source_entity_kind,recipient_capability,requires_action,
  push_eligible,resolver_kind,deep_link_kind,group_family,group_scope_kind
) values
  ('inspection.reclean_recovery_required','assignment_reassignment_required','inspection_decision',
    'admin.assignment_decider',true,true,'inspection_reclean_recovered','cleaningTarget',
    'assignment_reassignment_required','room'),
  ('inspection.rejected_reclean_pending','cleaning_inspection_rejected','inspection_decision',
    'maid.inspection_subject',false,false,'none','submission','cleaning_inspection_rejected','room');

alter function private.notification_source_is_valid(text,uuid,uuid,text,uuid,uuid,uuid)
  rename to notification_source_before_inspection_reclean_recovery;
revoke all on function private.notification_source_before_inspection_reclean_recovery(text,uuid,uuid,text,uuid,uuid,uuid)
  from public,anon,authenticated,service_role;

create function private.notification_source_is_valid(
  p_event_family text,p_actor uuid,p_recipient uuid,p_source_id text,
  p_room uuid,p_cleaning_target uuid,p_deep_link_entity uuid
) returns boolean language plpgsql volatile security definer set search_path='' as $$
begin
  if p_event_family in ('inspection.reclean_recovery_required','inspection.rejected_reclean_pending') then
    return exists(
      select 1 from public.inspection_decisions decision
      join public.cleaning_submissions submission on submission.id=decision.submission_id
      join public.cleaning_attempts attempt on attempt.id=submission.cleaning_attempt_id
      join public.cleaning_targets reclean on reclean.reclean_of_inspection_decision_id=decision.id
      join public.profiles recipient on recipient.id=p_recipient
      where decision.id=p_source_id::uuid and decision.decision='rejected' and decision.decided_by=p_actor
        and reclean.room_id=p_room and private.inspection_reclean_block_reason(reclean) is not null
        and case when p_event_family='inspection.reclean_recovery_required' then
          recipient.role='admin' and recipient.status='active' and not recipient.must_change_password
          and reclean.id=p_cleaning_target and reclean.id=p_deep_link_entity
        else attempt.maid_profile_id=recipient.id and attempt.cleaning_target_id=p_cleaning_target
          and submission.id=p_deep_link_entity end);
  end if;
  return private.notification_source_before_inspection_reclean_recovery(
    p_event_family,p_actor,p_recipient,p_source_id,p_room,p_cleaning_target,p_deep_link_entity);
exception when invalid_text_representation then return false;
end $$;
revoke all on function private.notification_source_is_valid(text,uuid,uuid,text,uuid,uuid,uuid)
  from public,anon,authenticated,service_role;

alter function private.notification_resolution_is_valid(text,text,text,text,text)
  rename to notification_resolution_before_inspection_reclean_recovery;
revoke all on function private.notification_resolution_before_inspection_reclean_recovery(text,text,text,text,text)
  from public,anon,authenticated,service_role;

create function private.notification_resolution_is_valid(
  p_event_family text,p_source_kind text,p_source_id text,p_terminal_kind text,p_terminal_id text
) returns boolean language plpgsql volatile security definer set search_path='' as $$
begin
  if p_event_family='inspection.reclean_recovery_required' then
    return p_source_kind='inspection_decision' and p_terminal_kind='audit_event' and exists(
      select 1 from public.audit_events event
      join public.cleaning_targets target on target.id=event.entity_id
      where event.id=p_terminal_id::uuid and event.event_type='assignment.inspection_reclean_recovered'
        and target.reclean_of_inspection_decision_id=p_source_id::uuid);
  end if;
  return private.notification_resolution_before_inspection_reclean_recovery(
    p_event_family,p_source_kind,p_source_id,p_terminal_kind,p_terminal_id);
exception when invalid_text_representation then return false;
end $$;
revoke all on function private.notification_resolution_is_valid(text,text,text,text,text)
  from public,anon,authenticated,service_role;

do $notifications$
declare
  definition text:=pg_get_functiondef('private.dispatch_notification_from_audit()'::regprocedure);
  anchor constant text:= $branch$    if d.decision='approved' then
      fam:=case when t.source='post_approval_complaint_reclean'$branch$;
  emit_anchor constant text:=$branch$    perform private.emit_notification_v1(fam,new.actor_profile_id,attempt.maid_profile_id,'inspection_decision',d.id::text,$branch$;
  emit_end constant text:=$branch$      t.room_id,case when deep_id=s.id then t.id else deep_id end,deep_id,new.recorded_at);$branch$;
begin
  if cardinality(string_to_array(definition,anchor))<>2
    or cardinality(string_to_array(definition,emit_anchor))<>2
    or cardinality(string_to_array(definition,emit_end))<>2 then
    raise exception 'INSPECTION_RECLEAN_NOTIFICATION_SOURCE_DRIFT';
  end if;
  definition:=replace(definition,anchor,$patch$
    if d.decision='rejected' and new.after_state->>'recleanAssignmentBlockReason' is not null then
      deep_id:=(new.after_state->>'recleanTargetId')::uuid;
      perform private.emit_notification_v1('inspection.rejected_reclean_pending',new.actor_profile_id,
        attempt.maid_profile_id,'inspection_decision',d.id::text,'청소 검수 반려',
        '제출한 청소가 반려되었습니다. 재청소 계획은 관리자가 확인합니다.',
        t.room_id,t.id,s.id,new.recorded_at);
      for item in select id from public.profiles where role='admin' and status='active'
        and not must_change_password order by id for share skip locked loop
        perform private.emit_notification_v1('inspection.reclean_recovery_required',new.actor_profile_id,
          item.id,'inspection_decision',d.id::text,'재청소 배정 확인 필요',
          '검수 반려 건의 재청소 담당 또는 일정을 확인해 주세요.',
          t.room_id,deep_id,deep_id,new.recorded_at);
      end loop;
    elsif d.decision='approved' then
      fam:=case when t.source='post_approval_complaint_reclean'$patch$);
  definition:=replace(definition,emit_anchor,'    if fam is not null then'||chr(10)||emit_anchor);
  execute replace(definition,emit_end,emit_end||chr(10)||'    end if;');
end $notifications$;

create function public.resolve_inspection_reclean_recovery(
  p_actor_profile_id uuid,p_session_id uuid,p_cleaning_target_id uuid,p_expected_assignment_version bigint,
  p_action text,p_reason_code text,p_idempotency_key text,p_request_hash text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  command_name constant text:='assignment.inspection_reclean_recovery';
  actor public.profiles;
  target public.cleaning_targets;
  origin public.cleaning_targets;
  replacement public.cleaning_targets;
  reclean_due timestamptz;
  window_available boolean;
  recovery_date date;
  recovered_at timestamptz;
  audit_id uuid;
  replay jsonb;
  result jsonb;
begin
  perform private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  replay:=private.replay_command(p_actor_profile_id,command_name,p_idempotency_key,p_request_hash);
  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  perform private.assert_submission_admin(p_actor_profile_id);
  actor:=private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  if replay is not null then return replay; end if;
  if p_expected_assignment_version is null or p_expected_assignment_version<1
    or p_action is null or p_action not in ('resume_original','replace_unavailable')
    or (p_action='resume_original' and p_reason_code is not null)
    or (p_action='replace_unavailable' and (p_reason_code is null or
      p_reason_code not in ('MAID_DEPARTED','MAID_INJURED','MAID_UNAVAILABLE'))) then
    raise exception using errcode='22023',message='INSPECTION_RECLEAN_RECOVERY_INPUT_INVALID';
  end if;
  select * into target from public.cleaning_targets where id=p_cleaning_target_id for update;
  if target.id is null then
    raise exception using errcode='P0002',message='CLEANING_TARGET_NOT_FOUND';
  end if;
  if target.assignment_version<>p_expected_assignment_version then
    raise exception using errcode='40001',message='ASSIGNMENT_VERSION_CONFLICT';
  end if;
  if target.status<>'unassigned' or private.inspection_reclean_block_reason(target) is null
    or exists(select 1 from public.cleaning_assignments assignment
      where assignment.cleaning_target_id=target.id and assignment.is_current)
    or exists(select 1 from public.cleaning_attempts attempt where attempt.cleaning_target_id=target.id) then
    raise exception using errcode='55000',message='INSPECTION_RECLEAN_RECOVERY_NOT_ALLOWED';
  end if;
  if private.catalog_room_requires_checkout_template(target.room_id) then
    raise exception using errcode='55000',message='CLEANING_TEMPLATE_NOT_CONFIGURED';
  end if;
  if p_action='resume_original' then
    perform 1 from public.profiles maid where maid.id=target.reclean_maid_profile_id and maid.role='maid'
      and maid.status='active' and not maid.must_change_password for share;
    if not found then
      raise exception using errcode='55000',message='RECLEAN_ORIGINAL_MAID_UNAVAILABLE';
    end if;
  end if;
  perform private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  recovered_at:=clock_timestamp();
  recovery_date:=(recovered_at at time zone 'Asia/Seoul')::date;
  select access.due_at,access.window_available into reclean_due,window_available
  from private.inspection_reclean_vacancy_window(target.room_id,recovered_at) access;
  if window_available is not true then
    raise exception using errcode='55000',message='RECLEAN_WINDOW_NOT_AVAILABLE';
  end if;

  if p_action='resume_original' then
    update public.cleaning_targets set assignment_version=assignment_version+1,
      available_from=recovered_at,due_at=reclean_due,effective_service_date=recovery_date
    where id=target.id returning * into target;
    insert into public.cleaning_target_schedule_revisions(
      cleaning_target_id,revision,effective_service_date,available_from,due_at,reason_code,changed_by
    ) values(target.id,target.assignment_version,recovery_date,recovered_at,reclean_due,
      'INSPECTION_RECLEAN_RESUMED',actor.id);
  else
    select * into origin from private.inspection_reclean_original_target(target.id);
    if origin.id is null then
      raise exception using errcode='23514',message='RECLEAN_ORIGIN_NOT_FOUND';
    end if;
    update public.cleaning_targets set status='cancelled',assignment_version=assignment_version+1,
      cancellation_reason_code=p_reason_code,cancelled_at=recovered_at,cancelled_by=actor.id
    where id=target.id returning * into target;
    insert into public.cleaning_targets(
      room_id,reservation_id,cleaning_kind,source,source_key,original_service_date,effective_service_date,
      carryover_count,available_from,due_at,status,assignment_version,room_type_snapshot,fee_snapshot,
      template_snapshot,created_by
    ) values(origin.room_id,null,'additional','manual_room_request','inspection-recovery:'||target.id,
      target.original_service_date,recovery_date,target.carryover_count,recovered_at,reclean_due,
      'unassigned',1,origin.room_type_snapshot,origin.fee_snapshot,origin.template_snapshot,actor.id)
    returning * into replacement;
    insert into public.cleaning_target_schedule_revisions(
      cleaning_target_id,revision,effective_service_date,available_from,due_at,reason_code,changed_by
    ) values(replacement.id,1,recovery_date,recovered_at,reclean_due,p_reason_code,actor.id);
  end if;

  result:=jsonb_build_object('action',p_action,'cleaningTargetId',target.id,'replacementTargetId',replacement.id,
    'targetAssignmentVersion',coalesce(replacement.assignment_version,target.assignment_version),
    'availableFrom',recovered_at,'dueAt',reclean_due);
  insert into public.audit_events(event_type,entity_type,entity_id,actor_profile_id,
    actor_display_name_snapshot,effective_at,reason_code,after_state,request_hash,idempotency_key)
  values('assignment.inspection_reclean_recovered','cleaning_target',target.id,actor.id,actor.display_name,
    recovered_at,coalesce(p_reason_code,'INSPECTION_RECLEAN_RESUMED'),result,p_request_hash,
    private.audit_command_key(actor.id,command_name,p_idempotency_key))
  returning id into audit_id;
  perform set_config('app.notification_terminal_kind','audit_event',true);
  perform set_config('app.notification_terminal_id',audit_id::text,true);
  perform private.resolve_notifications_v1('inspection.reclean_recovery_required','inspection_decision',
    target.reclean_of_inspection_decision_id::text,recovered_at);
  perform private.complete_command(actor.id,command_name,p_idempotency_key,p_request_hash,target.id,result);
  return result;
end $$;
revoke all on function public.resolve_inspection_reclean_recovery(uuid,uuid,uuid,bigint,text,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.resolve_inspection_reclean_recovery(uuid,uuid,uuid,bigint,text,text,text,text)
  to service_role;

alter function private.operation_http_route(text) rename to operation_http_route_before_inspection_reclean_recovery;
revoke all on function private.operation_http_route_before_inspection_reclean_recovery(text)
  from public,anon,authenticated,service_role;
create function private.operation_http_route(p_route text)
returns jsonb language sql immutable set search_path='' as $$
  select case when p_route='resolveInspectionRecleanRecovery' then jsonb_build_object(
    'routeId',p_route,'kind','BUSINESS_WRITE','authority','ACTIVE_SESSION','hashMode','CALLER',
    'commandName','assignment.inspection_reclean_recovery','keyArgument','p_idempotency_key')
  else private.operation_http_route_before_inspection_reclean_recovery(p_route) end;
$$;
revoke all on function private.operation_http_route(text) from public,anon,authenticated,service_role;
