-- #721. Raw SELECT must not defeat the API's role-specific projections.
-- Existing RLS remains in force for the named columns. Admin details use the
-- authenticated business API (service-only RPCs), never direct table access.
revoke select on public.payroll_adjustments, public.complaint_decisions from authenticated;
revoke select (manual_reason) on public.payroll_adjustments from authenticated;
revoke select (penalty_score) on public.complaint_decisions from authenticated;
grant select (id,maid_profile_id,book_version,amount,currency,reason_code,root_earning_id,
  correction_of_earning_id,correction_of_adjustment_id,reversal_of_earning_id,
  reversal_of_adjustment_id,late_carried_earning_id,available_week_start,created_by,
  created_at,manual_addition_id,manual_week_start,performer_correction_id,performer_source_adjustment_id)
  on public.payroll_adjustments to authenticated;
grant select (id,complaint_case_id,decision_version,decision_kind,prior_decision_id,
  finding,rework_required,decided_by,decided_at)
  on public.complaint_decisions to authenticated;
do $guard$
begin
  if has_column_privilege('authenticated','public.payroll_adjustments','manual_reason','select')
    or has_column_privilege('authenticated','public.complaint_decisions','penalty_score','select')
    or exists(select 1 from pg_class where oid in (
      'public.payroll_adjustments'::regclass,'public.complaint_decisions'::regclass
    ) and not relrowsecurity) then
    raise exception 'PRIVATE_MAID_COLUMN_ACL_DRIFT';
  end if;
end
$guard$;

-- The old server decoder requires a non-empty string while a deployment
-- rolls out. Preserve that wire type, never the private note. The new HTTP
-- projection drops the key altogether for non-admin readers.
do $manual_reason_projection$
declare
  definition text := pg_get_functiondef(
    'public.list_payroll_entries_page(uuid,date,uuid,text,date,uuid,integer)'::regprocedure);
  original text := $old$'reason',a.manual_reason,$old$;
  masked text := $new$'reason',case when v_actor.role='admin' then a.manual_reason else '급여 조정' end,$new$;
begin
  if (length(definition)-length(replace(definition,original,'')))<>length(original) then
    raise exception 'MANUAL_ADJUSTMENT_PROJECTION_DRIFT';
  end if;
  execute replace(definition,original,masked);
end
$manual_reason_projection$;
