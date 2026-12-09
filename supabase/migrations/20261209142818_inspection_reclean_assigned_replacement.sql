-- #264. If an already assigned reclean cannot be performed, recover the
-- ordinary source through the rejected inspections. The pending-recovery
-- migration owns the shared provenance and photo contract for replacements.
do $replacement$
declare
  definition text:=pg_get_functiondef(
    'private.cancel_unavailable_cleaning_assignment_at(uuid,uuid,uuid,uuid,bigint,uuid,bigint,text,text,text,timestamptz)'::regprocedure);
  edit record;
begin
  for edit in select * from (values
    ($old$    select parent.* into origin_t from public.cleaning_attempts origin_attempt
      join public.cleaning_targets parent on parent.id=origin_attempt.cleaning_target_id
      where origin_attempt.id=t.reclean_of_attempt_id;$old$,
     $new$    select * into origin_t from private.inspection_reclean_original_target(t.id);$new$),
    ($old$      t.room_id,null,'additional','manual_room_request','unavailability-replacement:'||a.id::text,
      t.original_service_date,t.effective_service_date,t.carryover_count,t.available_from,t.due_at,
      'unassigned',1,t.room_type_snapshot,origin_t.fee_snapshot,origin_t.template_snapshot,p_actor_profile_id$old$,
     $new$      t.room_id,null,'additional','manual_room_request','inspection-recovery:'||t.id::text,
      t.original_service_date,t.effective_service_date,t.carryover_count,t.available_from,t.due_at,
      'unassigned',1,origin_t.room_type_snapshot,origin_t.fee_snapshot,origin_t.template_snapshot,p_actor_profile_id$new$)
  ) edits(before_text,after_text) loop
    if cardinality(string_to_array(definition,edit.before_text))<>2 then
      raise exception 'ASSIGNED_RECLEAN_REPLACEMENT_SOURCE_DRIFT';
    end if;
    definition:=replace(definition,edit.before_text,edit.after_text);
  end loop;
  execute definition;
end $replacement$;

-- The original maid's reclean action ends with the proven #264 cancellation.
-- Reuse the typed audit dispatcher so resolution and the receipt commit together.
do $reclean_notification$
declare
  definition text;
  resolver_anchor constant text:='  return private.notification_resolution_before_inspection_reclean_recovery(';
  dispatch_anchor constant text:=$anchor$  elsif new.event_type='reservation.changed' then$anchor$;
begin
  definition:=pg_get_functiondef('private.notification_resolution_is_valid(text,text,text,text,text)'::regprocedure);
  if cardinality(string_to_array(definition,resolver_anchor))<>2 then
    raise exception 'ASSIGNED_RECLEAN_NOTIFICATION_RESOLVER_SOURCE_DRIFT';
  end if;
  execute replace(definition,resolver_anchor,$patch$
  if p_event_family='inspection.original_rejected_reclean_created'
    and p_source_kind='inspection_decision' and p_terminal_kind='audit_event' then
    if exists (
      select 1 from public.audit_events audit
      join private.assignment_unavailability_cancellations cancellation on cancellation.id=audit.entity_id
        and cancellation.actor_profile_id=audit.actor_profile_id and cancellation.occurred_at=audit.effective_at
        and cancellation.reason_code=audit.reason_code and cancellation.replacement_target_id is not null
      join public.cleaning_targets target on target.id=cancellation.cleaning_target_id
        and target.source='inspection_reclean' and target.status='cancelled'
        and target.reclean_maid_profile_id=cancellation.maid_profile_id
        and target.cancelled_by=cancellation.actor_profile_id and target.cancelled_at=cancellation.occurred_at
        and target.cancellation_reason_code=cancellation.reason_code
      where audit.id=p_terminal_id::uuid and audit.event_type='assignment.unavailability_cancelled'
        and audit.entity_type='assignment_unavailability_cancellation'
        and target.reclean_of_inspection_decision_id=p_source_id::uuid
    ) then return true; end if;
  end if;
$patch$||resolver_anchor);

  definition:=pg_get_functiondef('private.dispatch_notification_from_audit()'::regprocedure);
  if cardinality(string_to_array(definition,dispatch_anchor))<>2 then
    raise exception 'ASSIGNED_RECLEAN_NOTIFICATION_DISPATCH_SOURCE_DRIFT';
  end if;
  execute replace(definition,dispatch_anchor,$patch$
  elsif new.event_type='assignment.unavailability_cancelled'
    and new.entity_type='assignment_unavailability_cancellation' then
    select target.* into t from private.assignment_unavailability_cancellations cancellation
    join public.cleaning_targets target on target.id=cancellation.cleaning_target_id
    where cancellation.id=new.entity_id and target.source='inspection_reclean';
    if t.reclean_of_inspection_decision_id is not null then
      perform private.resolve_notifications_v1('inspection.original_rejected_reclean_created',
        'inspection_decision',t.reclean_of_inspection_decision_id::text,new.effective_at);
    end if;

$patch$||dispatch_anchor);
end $reclean_notification$;
