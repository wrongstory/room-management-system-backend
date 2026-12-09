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
