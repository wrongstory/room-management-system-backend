-- #649. The inspection decision identifies a finished submission even when the
-- inspected work did not earn money. Previously recorded earning links stay intact.
alter table public.complaint_cases alter column original_earning_id drop not null;

-- Keep the previous immutable-source and post-approval compensation policies.
-- The NULL comparison was sufficient only while both earnings were NOT NULL.
do $patch$
declare
  patch record;
  definition text;
begin
  for patch in select * from (values
    ('private.guard_complaint_case_projection()'::regprocedure,
     'new.original_earning_id<>old.original_earning_id',
     'new.original_earning_id is distinct from old.original_earning_id'),
    ('public.materialize_complaint_rework(uuid,uuid,bigint,uuid,uuid,integer,text,text)'::regprocedure,
     'if v_original_target.id is null or v_original_target.source not in (',
     'if v_case.original_earning_id is null or v_original_target.id is null or v_original_target.source not in ('),
    ('private.dispatch_notification_from_audit()'::regprocedure,
     '승인된 청소에 컴플레인이 접수되었습니다.','검수한 청소에 컴플레인이 접수되었습니다.'),
    ('private.enqueue_complaint_notice(uuid,public.complaint_cases,text,bigint,timestamptz)'::regprocedure,
     '승인된 청소에 컴플레인이 접수되었습니다.','검수한 청소에 컴플레인이 접수되었습니다.')
  ) as edits(signature, previous, replacement) loop
    definition := pg_get_functiondef(patch.signature);
    if (length(definition)-length(replace(definition,patch.previous,''))) / length(patch.previous) <> 1 then
      raise exception 'COMPLAINT_INSPECTION_SOURCE_DEFINITION_DRIFT: %',patch.signature;
    end if;
    execute replace(definition,patch.previous,patch.replacement);
  end loop;
end $patch$;

-- Both the chooser and the command resolve the same immutable decision →
-- submission → performed attempt. A later inspection in the same room has its
-- own decision ID. Neither current assignments nor a payroll cycle select it.
create view private.complaint_inspection_sources with (security_invoker=true) as
select d.id as inspection_decision_id, s.id as submission_id,
  a.id as attempt_id, t.id as target_id, t.room_id, r.room_number,
  a.maid_profile_id, a.field_completed_at, d.decision as inspection_outcome, d.decided_at,
  case t.source when 'inspection_reclean' then 'inspection_reclean'
    when 'post_approval_complaint_reclean' then 'complaint_reclean' else 'original' end as source_kind
from public.inspection_decisions d
join public.cleaning_submissions s on s.id=d.submission_id
join public.cleaning_attempts a on a.id=s.cleaning_attempt_id and a.maid_profile_id=s.submitted_by
join public.cleaning_targets t on t.id=a.cleaning_target_id
join public.rooms r on r.id=t.room_id
where d.decision in ('approved','rejected') and s.status::text=d.decision
  and a.field_completed_at is not null and d.decided_at>=a.field_completed_at;
revoke all on private.complaint_inspection_sources from public,anon,authenticated,service_role;

create function public.list_complaint_inspection_sources(
  p_actor_profile_id uuid,p_session_id uuid,p_work_date date,p_room_id uuid,
  p_after_decision_id uuid,p_limit integer
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare items jsonb;
begin
  perform private.assert_attempt_actor_session(p_actor_profile_id,p_session_id,true);
  if p_work_date is null or p_work_date not between date '0001-01-01' and date '9999-12-31'
    or p_limit is null or p_limit not between 1 and 100 then
    raise exception using errcode='22023',message='INVALID_COMPLAINT_SOURCE_QUERY';
  end if;
  -- Range predicates can use cleaning_attempts_history_completed_idx. Fetch
  -- one extra decision so the API can return an exact continuation boundary.
  select coalesce(jsonb_agg(jsonb_build_object(
    'inspectionDecisionId',page.inspection_decision_id,'submissionId',page.submission_id,
    'roomId',page.room_id,'roomNumber',page.room_number,'maidProfileId',page.maid_profile_id,
    'workDate',p_work_date,'inspectionOutcome',page.inspection_outcome,'sourceKind',page.source_kind,
    'decidedAt',page.decided_at) order by page.inspection_decision_id),'[]'::jsonb) into items
  from (
    select source.* from private.complaint_inspection_sources source
    where source.field_completed_at >= p_work_date::timestamp at time zone 'Asia/Seoul'
      and source.field_completed_at < (p_work_date+1)::timestamp at time zone 'Asia/Seoul'
      and source.decided_at<=statement_timestamp()
      and (p_room_id is null or source.room_id=p_room_id)
      and (p_after_decision_id is null or source.inspection_decision_id>p_after_decision_id)
    order by source.inspection_decision_id limit p_limit+1
  ) page;
  return items;
end $$;

create function public.create_inspected_complaint_case(
  p_actor_profile_id uuid,p_session_id uuid,p_inspection_decision_id uuid,p_category text,
  p_expected_version bigint,p_idempotency_key text,p_request_hash text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  source private.complaint_inspection_sources;
  original_earning uuid;
  new_case public.complaint_cases;
  receipt jsonb;
  received_at timestamptz;
begin
  perform private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  if p_expected_version is distinct from 0 then raise exception using errcode='40001',message='STALE_VERSION'; end if;
  if p_category is null or p_category not in (
    'cleanliness_general','bathroom_cleanliness','bedding_quality','trash_not_removed',
    'amenity_missing','damage_or_loss','odor_or_smoke','access_or_handover'
  ) then raise exception using errcode='22023',message='INVALID_COMPLAINT_CATEGORY'; end if;
  -- replay_command takes the actor/command/key lock. Keep the same lock order
  -- and receipt namespace as the existing earning-based command.
  receipt := private.replay_command(p_actor_profile_id,'complaint.create',p_idempotency_key,p_request_hash);
  if receipt is null then
    perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  end if;
  perform private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  if receipt is not null then return receipt; end if;
  select s.* into source from private.complaint_inspection_sources s
    where s.inspection_decision_id=p_inspection_decision_id and s.decided_at<=clock_timestamp();
  if not found then raise exception using errcode='55000',message='COMPLAINT_SOURCE_NOT_INSPECTED'; end if;
  received_at := greatest(transaction_timestamp(),source.decided_at);
  if source.source_kind='original' and source.inspection_outcome='approved' then
    select e.id into original_earning from public.earnings e
    where e.submission_id=source.submission_id and e.earning_entitlement_id=source.submission_id
      and e.compensation_entitlement_id is null and e.maid_profile_id=source.maid_profile_id;
  end if;

  insert into public.complaint_cases(room_id,cleaning_target_id,cleaning_attempt_id,submission_id,
    inspection_decision_id,original_earning_id,maid_profile_id,category,status,version,received_by,received_at,updated_at)
  values(source.room_id,source.target_id,source.attempt_id,source.submission_id,source.inspection_decision_id,
    original_earning,source.maid_profile_id,p_category,'received',1,p_actor_profile_id,received_at,received_at)
  returning * into new_case;
  insert into public.complaint_case_events(complaint_case_id,event_type,from_status,to_status,case_version,actor_profile_id,occurred_at)
    values(new_case.id,'received',null,'received',1,p_actor_profile_id,received_at);
  perform private.enqueue_complaint_notice(new_case.maid_profile_id,new_case,'received',1,received_at);
  receipt := private.get_complaint_projection(new_case.id);
  insert into public.audit_events(actor_profile_id,event_type,entity_type,entity_id,effective_at,reason_code,after_state,idempotency_key)
    values(p_actor_profile_id,'complaint.received','complaint_case',new_case.id,received_at,p_category,
      jsonb_build_object('complaintId',new_case.id,'inspectionDecisionId',source.inspection_decision_id,
        'originalEarningId',original_earning,'status','received','version',1),
      private.audit_command_key(p_actor_profile_id,'complaint.create',p_idempotency_key));
  perform private.complete_command(p_actor_profile_id,'complaint.create',p_idempotency_key,p_request_hash,new_case.id,receipt);
  return receipt;
end $$;

revoke all on function public.list_complaint_inspection_sources(uuid,uuid,date,uuid,uuid,integer),
  public.create_inspected_complaint_case(uuid,uuid,uuid,text,bigint,text,text) from public,anon,authenticated,service_role;
grant execute on function public.list_complaint_inspection_sources(uuid,uuid,date,uuid,uuid,integer),
  public.create_inspected_complaint_case(uuid,uuid,uuid,text,bigint,text,text) to service_role;
