-- #686. Recover the original base fee only at the successful end of the
-- same maid's immutable inspection-reclean chain.
create function private.accrue_inspection_reclean_original_fee(p_submission_id uuid)
returns uuid
language plpgsql
set search_path=''
as $$
declare
  final_attempt public.cleaning_attempts;
  final_target public.cleaning_targets;
  original_submission_id uuid;
  original_base_amount integer;
  earning_id uuid;
begin
  select a.* into final_attempt
  from public.cleaning_submissions s
  join public.inspection_decisions d on d.submission_id=s.id and d.decision='approved'
  join public.cleaning_attempts a on a.id=s.cleaning_attempt_id
  join public.cleaning_targets t on t.id=a.cleaning_target_id
  where s.id=p_submission_id and s.status='approved'
    and s.submitted_by=a.maid_profile_id and a.status='approved'
    and a.field_completed_at is not null and t.status='approved'
    and t.source='inspection_reclean' and t.reclean_maid_profile_id=a.maid_profile_id;
  if not found then
    raise exception using errcode='55000',message='INSPECTION_INVALID_TRANSITION';
  end if;

  select * into strict final_target from public.cleaning_targets where id=final_attempt.cleaning_target_id;

  with recursive lineage(target_id,submission_id) as (
    select final_target.id,p_submission_id
    union
    select prior_attempt.cleaning_target_id,prior_submission.id
    from lineage
    join public.cleaning_targets child on child.id=lineage.target_id
      and child.source='inspection_reclean' and child.reclean_maid_profile_id=final_attempt.maid_profile_id
    join public.cleaning_attempts prior_attempt on prior_attempt.id=child.reclean_of_attempt_id
      and prior_attempt.maid_profile_id=final_attempt.maid_profile_id and prior_attempt.status='rejected'
    join public.cleaning_submissions prior_submission on prior_submission.id=child.reclean_of_submission_id
      and prior_submission.cleaning_attempt_id=prior_attempt.id and prior_submission.status='rejected'
      and prior_submission.submitted_by=final_attempt.maid_profile_id
    join public.inspection_decisions rejection on rejection.id=child.reclean_of_inspection_decision_id
      and rejection.submission_id=prior_submission.id and rejection.decision='rejected'
    join public.cleaning_targets prior_target on prior_target.id=prior_attempt.cleaning_target_id
      and prior_target.room_id=final_target.room_id and prior_target.status='rejected'
  )
  select l.submission_id,t.fee_snapshot into original_submission_id,original_base_amount
  from lineage l join public.cleaning_targets t on t.id=l.target_id
  where t.source not in ('inspection_reclean','post_approval_complaint_reclean');
  if not found then
    raise exception using errcode='55000',message='INSPECTION_INVALID_TRANSITION';
  end if;
  if original_base_amount=0 then return null; end if;

  -- The existing unique entitlement is the original submission; the final
  -- approved submission owns the credited work and its KST completion date.
  insert into public.earnings(earning_entitlement_id,submission_id,maid_profile_id,earned_on,
    base_amount,bomb_room_bonus)
  values(original_submission_id,p_submission_id,final_attempt.maid_profile_id,
    (final_attempt.field_completed_at at time zone 'Asia/Seoul')::date,original_base_amount,0)
  on conflict (earning_entitlement_id) do nothing returning id into earning_id;
  if earning_id is null then
    select id into earning_id from public.earnings
    where earning_entitlement_id=original_submission_id and submission_id=p_submission_id;
  end if;
  return earning_id;
end $$;
revoke all on function private.accrue_inspection_reclean_original_fee(uuid)
  from public,anon,authenticated,service_role;

-- Put the credit in the existing approval transaction, before the audit and
-- idempotency receipt. Keep the normal, complaint, and rejection branches intact.
do $inspection$
declare
  writer text:=pg_get_functiondef(
    'private.finalize_submission_inspection_before_stay_segments(uuid,uuid,text,text,text,text,text)'::regprocedure
  );
  branch constant text:='    elsif t.source=''post_approval_complaint_reclean'' then';
begin
  if cardinality(string_to_array(writer,branch))<>2 then
    raise exception 'RECLEAN_ORIGINAL_FEE_INSPECTION_WRITER_DRIFT';
  end if;
  execute replace(writer,branch,$patch$    elsif t.source='inspection_reclean' then
      earning_id:=private.accrue_inspection_reclean_original_fee(s.id);
$patch$||branch);
end $inspection$;

-- Use the same session and ownership checks for the work list and historical
-- read. A terminal rejection is still accessible in history.
create or replace function public.list_assignment_rows_for_planning_date(
  p_actor_profile_id uuid,p_session_id uuid,p_expected_actor_role text,p_date date,
  p_maid_profile_id uuid,p_include_history boolean
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  actor public.profiles;
  result jsonb;
  local_today date:=(statement_timestamp() at time zone 'Asia/Seoul')::date;
  day_start timestamptz;
  day_end timestamptz;
begin
  select * into actor from public.profiles where id=p_actor_profile_id;
  if actor.id is null or actor.status<>'active' or actor.role not in ('admin','maid')
    or actor.role::text is distinct from p_expected_actor_role or
    (actor.role='maid' and p_maid_profile_id is not null and p_maid_profile_id<>actor.id) then
    raise exception using errcode='42501',message='ASSIGNMENT_ACCESS_REQUIRED';
  end if;
  perform private.assert_attempt_actor_session(actor.id,p_session_id,actor.role='admin');
  if p_date is null or not isfinite(p_date) or p_include_history is null then
    raise exception using errcode='22023',message='ASSIGNMENT_DATE_INVALID';
  end if;
  day_start:=p_date::timestamp at time zone 'Asia/Seoul';
  day_end:=(p_date+1)::timestamp at time zone 'Asia/Seoul';

  select coalesce(jsonb_agg(to_jsonb(s) order by case when actor.role='maid' and not p_include_history then s.service_date end,s.sequence_number,s.revision,s.id),'[]'::jsonb) into result
  from (
    select a.id,a.cleaning_target_id,a.maid_profile_id,a.service_date,a.sequence_number,a.revision,
      a.is_current,a.available_from_snapshot,a.due_at_snapshot,a.notified_at,a.notified_room_id_snapshot,
      a.notified_room_number_snapshot,a.ended_at,a.created_at,a.instruction_memo
    from public.cleaning_assignments a join public.cleaning_targets t on t.id=a.cleaning_target_id
    where (p_include_history or a.is_current) and a.service_date<=p_date
      and (actor.role='admin' or (a.maid_profile_id=actor.id and a.notified_at is not null))
      and (p_maid_profile_id is null or a.maid_profile_id=p_maid_profile_id)
      and case when actor.role='maid' and not p_include_history then
        t.status<>'rejected' and (
          private.assignment_report_day(t,a)=p_date
          or (p_date=local_today and t.status not in ('approved','cancelled')
            and private.assignment_report_day(t,a)<p_date)
          or (t.source='inspection_reclean' and t.status='approved' and exists (
            select 1 from public.cleaning_attempts attempt
            join public.cleaning_submissions submission on submission.cleaning_attempt_id=attempt.id
              and submission.status='approved'
            join public.inspection_decisions decision on decision.submission_id=submission.id
              and decision.decision='approved'
            where attempt.assignment_id=a.id and attempt.cleaning_target_id=t.id
              and attempt.maid_profile_id=actor.id and attempt.status='approved'
              and ((attempt.field_completed_at>=day_start and attempt.field_completed_at<day_end)
                or (decision.decided_at>=day_start and decision.decided_at<day_end))
          ))
        )
      else private.assignment_report_day(t,a)=p_date end
    order by case when actor.role='maid' and not p_include_history then a.service_date end,a.sequence_number,a.revision,a.id limit 1001
  ) s;
  if jsonb_array_length(result)>1000 then raise exception using errcode='54000',message='ASSIGNMENT_QUERY_LIMIT'; end if;
  return result;
end $$;
