-- #633. Inspection rejection is sufficient to assign a reclean, including
-- submissions made before this migration. The evidence format belongs to the
-- rejection when no usable room-type publication exists. Nothing is published
-- or backfilled, and complaint compensation keeps its separate contract.
create function private.inspection_decision_evidence_snapshot(p_decision_id uuid)
returns jsonb language sql immutable strict set search_path = '' as $$
  select jsonb_build_object(
    'snapshotSource','inspection_decision','id',p_decision_id,
    'version',9,'durationMinutes',null,'photoSlots',private.flat_cleaning_photo_slots())
$$;
revoke all on function private.inspection_decision_evidence_snapshot(uuid)
from public, anon, authenticated, service_role;

create or replace function private.materialize_target_photo_snapshot(p_target public.cleaning_targets,p_legacy boolean default false)
returns void language plpgsql set search_path='' as $$
declare snapshot jsonb:=private.normalized_target_photo_snapshot(p_target); valid boolean:=private.photo_snapshot_valid(snapshot);
begin
  if not p_legacy and not valid and coalesce(p_target.template_snapshot->>'version','') ~ '^[0-9]{1,8}$'
    and (p_target.template_snapshot->>'version')::integer>=7 then
    raise exception using errcode='23514',message='PHOTO_TEMPLATE_INVALID'; end if;
  if p_target.template_snapshot->>'snapshotSource' = 'inspection_decision' then
    -- A decision supplies its own evidence identity only for the reclean
    -- assigned to the original worker for that exact rejected submission.
    if p_target.source is distinct from 'inspection_reclean'
      or p_target.cleaning_kind is distinct from 'reclean'
      or p_target.fee_snapshot is distinct from 0 or valid is not true
      or p_target.template_snapshot is distinct from private.inspection_decision_evidence_snapshot(p_target.reclean_of_inspection_decision_id)
      or not exists (
        select 1 from public.inspection_decisions d
        join public.cleaning_submissions s on s.id=d.submission_id
        join public.cleaning_attempts a on a.id=s.cleaning_attempt_id
        join public.cleaning_targets origin on origin.id=a.cleaning_target_id
        where d.id=p_target.reclean_of_inspection_decision_id and d.decision='rejected'
          and d.decided_by=p_target.created_by and s.id=p_target.reclean_of_submission_id
          and a.id=p_target.reclean_of_attempt_id and a.maid_profile_id=p_target.reclean_maid_profile_id
          and origin.room_id=p_target.room_id and origin.room_type_snapshot=p_target.room_type_snapshot
      ) then raise exception using errcode='23514',message='PHOTO_TEMPLATE_INVALID'; end if;
  elsif not p_legacy and valid then
    -- Match the already chosen immutable catalog version, never fill from the latest one.
    perform 1 from public.cleaning_template_versions t join public.room_types rt on rt.id=t.room_type_id
    where t.id=(snapshot->>'templateVersionId')::uuid and t.version=(snapshot->>'version')::integer
      and t.cleaning_kind=p_target.cleaning_kind and rt.code=snapshot->>'roomTypeCode'
      and t.photo_slots=p_target.template_snapshot->'photoSlots' and t.status in ('published','retired')
    for share of t;
    if not found then raise exception using errcode='23514',message='PHOTO_TEMPLATE_INVALID'; end if;
  end if;
  insert into private.target_photo_snapshot_contracts(cleaning_target_id,ready,frozen_snapshot)
    values(p_target.id,valid,snapshot);
  if valid then
    insert into private.target_photo_slot_snapshots(cleaning_target_id,template_version_id,slot_key,display_order,required,slot_snapshot)
    select p_target.id,(snapshot->>'templateVersionId')::uuid,value->>'slotKey',(value->>'displayOrder')::integer,(value->>'required')::boolean,value
    from jsonb_array_elements(snapshot->'slots');
  end if;
end; $$;

-- Keep the public entry points, payroll fence and stay-segment wrapper intact.
create or replace function private.finalize_submission_inspection_before_stay_segments(
  p_actor_profile_id uuid,p_submission_id uuid,p_decision text,p_reason_code text,
  p_idempotency_key text,p_request_hash text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.profiles; s public.cleaning_submissions; a public.cleaning_attempts; t public.cleaning_targets;
  bseal private.bomb_room_report_seals; bdecision private.bomb_room_decisions; replay jsonb; result jsonb;
  reclean_template public.cleaning_template_versions; reclean_due_at timestamptz;
  reclean_sequence integer; checkout_obligation_id uuid; decision_id uuid; reclean_id uuid;
  reclean_assignment_id uuid; earning_id uuid; notice_id uuid; at_time timestamptz:=clock_timestamp();
begin
  replay:=private.replay_command(p_actor_profile_id,'inspection.'||p_decision,p_idempotency_key,p_request_hash);
  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  p:=private.assert_submission_admin(p_actor_profile_id);
  if replay is not null then return replay; end if;
  s:=private.assert_current_submission(p_submission_id);
  select * into a from public.cleaning_attempts where id=s.cleaning_attempt_id for update;
  select * into t from public.cleaning_targets where id=a.cleaning_target_id for update;
  if not private.inspection_reason_valid(p_decision,p_reason_code)
    or a.status<>'submitted' or t.status<>'inspection_pending' then
    raise exception using errcode='55000',message='INSPECTION_INVALID_TRANSITION'; end if;
  select * into bseal from private.bomb_room_report_seals where submission_id=s.id;
  if bseal.report_id is not null then
    select * into bdecision from private.bomb_room_decisions where submission_id=s.id;
    if bdecision.id is null then raise exception using errcode='55000',message='BOMB_DECISION_REQUIRED'; end if;
  end if;
  if t.source='post_approval_complaint_reclean' and bseal.report_id is not null then
    raise exception using errcode='55000',message='BOMB_REPORT_NOT_ALLOWED'; end if;
  if p_decision='rejected' and t.source<>'post_approval_complaint_reclean' then
    if not exists(select 1 from public.profiles maid where maid.id=a.maid_profile_id
      and maid.role='maid' and maid.status='active') then
      raise exception using errcode='55000',message='RECLEAN_ORIGINAL_MAID_UNAVAILABLE';
    end if;
    -- Serialize the optional catalog lookup with publication for this room type.
    perform pg_advisory_xact_lock(hashtextextended('cleaning-template:reclean:' || (t.room_type_snapshot->>'code'),0));
    select template.* into reclean_template from public.cleaning_template_versions template
      join public.room_types room_type on room_type.id=template.room_type_id
      where room_type.code=t.room_type_snapshot->>'code' and template.cleaning_kind='reclean'
        and template.status='published'
        and private.photo_snapshot_valid(jsonb_build_object(
          'templateVersionId',template.id,'version',template.version,'roomTypeCode',room_type.code,
          'cleaningKind','reclean','slots',template.photo_slots))
      for share of template;
    select min(reservation.check_in_at-interval '30 minutes') into reclean_due_at
      from public.reservations reservation where reservation.room_id=t.room_id
        and reservation.status='active' and reservation.check_in_at>at_time;
    if reclean_due_at is not null and reclean_due_at<=at_time then
      raise exception using errcode='55000',message='RECLEAN_WINDOW_NOT_AVAILABLE'; end if;
    select coalesce(max(assignment.sequence_number),0)+1 into reclean_sequence
      from public.cleaning_assignments assignment
      join public.cleaning_targets target on target.id=assignment.cleaning_target_id
      where assignment.maid_profile_id=a.maid_profile_id and assignment.is_current
        and target.effective_service_date=(at_time at time zone 'Asia/Seoul')::date;
  end if;
  insert into public.inspection_decisions(submission_id,decision,reason_code,reason_detail,
    bomb_room_decision,decided_by,decided_at)
  values(s.id,p_decision,p_reason_code,null,bdecision.decision,p.id,at_time)
  returning id into decision_id;
  update public.cleaning_submissions set status=p_decision::public.submission_status where id=s.id;
  update public.cleaning_attempts set status=p_decision::public.attempt_status where id=a.id;
  update public.cleaning_targets set status=p_decision::public.cleaning_target_status where id=t.id;
  if p_decision='approved' then
    with recursive ancestry(target_id,depth) as (
      select t.id,0 union all
      select origin_attempt.cleaning_target_id,ancestry.depth+1 from ancestry
        join public.cleaning_targets child on child.id=ancestry.target_id and child.source='inspection_reclean'
        join public.cleaning_attempts origin_attempt on origin_attempt.id=child.reclean_of_attempt_id
      where ancestry.depth<32
    ) select target.checkout_obligation_id into checkout_obligation_id from ancestry
      join public.cleaning_targets target on target.id=ancestry.target_id
      where target.checkout_obligation_id is not null order by ancestry.depth desc limit 1;
    if checkout_obligation_id is not null then
      update public.checkout_cleaning_obligations set status='completed',completion_submission_id=s.id,
        version=version+1 where id=checkout_obligation_id;
    end if;
    update public.preparation_obligations obligation set status='approved',current_attempt_id=a.id,
      approved_submission_id=s.id,invalidated_reason_code=null,version=version+1
    where obligation.id=(select candidate.id from public.preparation_obligations candidate
      join public.reservations r on r.id=candidate.reservation_id
      where candidate.room_id=t.room_id and candidate.status in ('pending','invalidated') and r.status='active'
        and r.check_in_at>=at_time and t.available_from is not null
        and t.available_from>=coalesce((select max(coalesce(previous.actual_checkout_at,previous.check_out_at))
          from public.reservations previous where previous.room_id=r.room_id and previous.id<>r.id
            and previous.status<>'cancelled' and previous.check_in_at<r.check_in_at),candidate.created_at)
        and a.started_at is not null and a.field_completed_at is not null and a.ended_at is not null
        and a.started_at>=t.available_from and a.field_completed_at>=a.started_at
        and a.ended_at>=a.field_completed_at and s.submitted_at>=a.ended_at
        and at_time>=s.submitted_at and at_time<=r.check_in_at order by r.check_in_at limit 1);
    if t.source not in ('inspection_reclean','post_approval_complaint_reclean') then
      insert into public.earnings(earning_entitlement_id,compensation_entitlement_id,submission_id,
        maid_profile_id,earned_on,base_amount,bomb_room_bonus,bomb_room_decision_id)
      values(s.id,null,s.id,a.maid_profile_id,(a.field_completed_at at time zone 'Asia/Seoul')::date,
        t.fee_snapshot,case when bdecision.decision='approved' then t.fee_snapshot else 0 end,
        case when bdecision.decision='approved' then bdecision.id end) returning id into earning_id;
    elsif t.source='post_approval_complaint_reclean' then
      earning_id:=private.create_compensation_entitlement_earning(
        t.complaint_compensation_decision_id,a.id,s.id,decision_id,at_time);
    end if;
  elsif t.source<>'post_approval_complaint_reclean' then
    reclean_id:=gen_random_uuid();
    insert into public.cleaning_targets(id,room_id,reservation_id,cleaning_kind,source,source_key,
      original_service_date,effective_service_date,carryover_count,available_from,due_at,status,
      assignment_version,room_type_snapshot,fee_snapshot,template_snapshot,created_by,
      reclean_of_attempt_id,reclean_maid_profile_id,reclean_of_submission_id,
      reclean_of_inspection_decision_id)
    values(reclean_id,t.room_id,null,'reclean','inspection_reclean','inspection-reclean:'||decision_id::text,
      (at_time at time zone 'Asia/Seoul')::date,(at_time at time zone 'Asia/Seoul')::date,0,at_time,
      reclean_due_at,'notified',1,t.room_type_snapshot,0,
      case when reclean_template.id is null then private.inspection_decision_evidence_snapshot(decision_id)
        else jsonb_build_object('id',reclean_template.id,'version',reclean_template.version,
        'durationMinutes',reclean_template.duration_minutes,'photoSlots',reclean_template.photo_slots) end,
      p.id,a.id,a.maid_profile_id,s.id,decision_id);
    insert into public.cleaning_target_schedule_revisions(cleaning_target_id,revision,effective_service_date,
      available_from,due_at,reason_code,changed_by)
    values(reclean_id,1,(at_time at time zone 'Asia/Seoul')::date,at_time,reclean_due_at,
      'INSPECTION_REJECTED',p.id);
    reclean_assignment_id:=gen_random_uuid();
    insert into public.cleaning_assignments(id,cleaning_target_id,maid_profile_id,sequence_number,revision,
      is_current,notified_at,changed_by)
    values(reclean_assignment_id,reclean_id,a.maid_profile_id,reclean_sequence,1,true,at_time,p.id);
  end if;
  insert into public.notifications(recipient_profile_id,category,title,body,room_id,cleaning_target_id,
    dedupe_key,requires_action,occurred_at)
  values(a.maid_profile_id,'cleaning_inspection_'||p_decision,
    case when p_decision='approved' then '청소 검수 승인' else '청소 검수 반려' end,
    case when p_decision='approved' then '제출한 청소가 승인되었습니다.'
      when t.source='post_approval_complaint_reclean' then '컴플레인 재작업 제출이 반려되었습니다.'
      else '제출한 청소가 반려되어 재청소가 필요합니다.' end,
    t.room_id,case when p_decision='approved' or t.source='post_approval_complaint_reclean'
      then t.id else reclean_id end,'inspection:'||decision_id::text,
    p_decision='rejected' and t.source<>'post_approval_complaint_reclean',at_time)
  returning id into notice_id;
  insert into private.notification_outbox(notification_id,channel,delivery_status,next_attempt_at,created_at)
  values(notice_id,'web_push','pending',at_time,at_time);
  result:=jsonb_build_object('submissionId',s.id,'decisionId',decision_id,'decision',p_decision,
    'reasonCode',p_reason_code,'decidedAt',at_time,'earningId',earning_id,
    'recleanTargetId',reclean_id,'recleanAssignmentId',reclean_assignment_id);
  insert into public.audit_events(event_type,entity_type,entity_id,actor_profile_id,
    actor_display_name_snapshot,effective_at,reason_code,after_state,idempotency_key)
  values('inspection.'||p_decision,'inspection_decision',decision_id,p.id,p.display_name,at_time,p_reason_code,
    jsonb_build_object('submissionId',s.id,'attemptId',a.id,'cleaningTargetId',t.id,
      'maidProfileId',a.maid_profile_id,'decision',p_decision,'earningId',earning_id,
      'recleanTargetId',reclean_id,'earningProvenance',case when earning_id is null then null
        when t.source='post_approval_complaint_reclean' then 'compensation' else 'original' end),
    private.audit_command_key(p.id,'inspection.'||p_decision,p_idempotency_key));
  perform private.complete_command(p.id,'inspection.'||p_decision,p_idempotency_key,
    p_request_hash,decision_id,result);
  return result;
end $$;
