-- #636: freeze only the verified change and its planned cleaning day when the
-- recipient's existing immutable outbox intent is created. Older intents stay generic.
alter table private.notification_delivery_outbox
  add column assignment_change text,
  add column assignment_service_date date,
  add constraint delivery_outbox_assignment_summary_check check (
    (assignment_change is null and assignment_service_date is null) or
    (assignment_change is not null and assignment_change in ('added','removed')
     and assignment_service_date is not null
     and assignment_service_date between date '0001-01-01' and date '9999-12-31')
  );

-- The decision's FK did not previously have an index. Probing this exact
-- immutable assignment must not scan unrelated guest-presence decisions.
create index checkout_presence_decisions_next_assignment_idx
on public.checkout_presence_incident_decisions(next_assignment_id);

create function private.snapshot_assignment_push_summary()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  change_kind text;
  notice public.notifications;
  source_id uuid;
  assignee public.cleaning_assignments;
  evidence_revision public.cleaning_assignments;
  predecessor public.cleaning_assignments;
  planned_day text;
begin
  new.assignment_change := null;
  new.assignment_service_date := null;
  if new.event_family in ('assignment.commit_notified','assignment.prestart_new_notified','attempt.handover_next_notified') then
    change_kind := 'added';
  elsif new.event_family in ('assignment.prestart_old_revoked','assignment.prestart_unassigned','attempt.handover_previous_revoked',
    'reservation.extension_revoked','reservation.cancelled_revoked','cleaning_request.cancelled_revoked','assignment.cancellation_approved',
    'assignment.scheduled_rolled_over') then
    change_kind := 'removed';
  else
    return new;
  end if;

  select * into notice from public.notifications n where n.id=new.notification_id
    and n.contract_version=1 and n.event_family=new.event_family and n.actor_profile_id<>n.recipient_profile_id;
  if not found or notice.cleaning_target_id is null then return new; end if;

  if new.event_family='assignment.cancellation_approved' then
    if notice.source_entity_kind<>'assignment_change_request' or notice.deep_link_kind<>'assignmentRequest'
      or notice.source_entity_id is distinct from notice.deep_link_entity_id::text then return new; end if;
    select r.assignment_id into source_id from public.assignment_change_requests r
      where r.id=notice.deep_link_entity_id and r.cleaning_target_id=notice.cleaning_target_id
        and r.maid_profile_id=notice.recipient_profile_id and r.status='approved';
  else
    if notice.source_entity_kind<>'cleaning_assignment' or notice.deep_link_kind<>'cleaningTarget'
      or notice.deep_link_entity_id is distinct from notice.cleaning_target_id
      or not pg_input_is_valid(notice.source_entity_id,'uuid') then return new; end if;
    source_id := notice.source_entity_id::uuid;
  end if;

  select a.* into assignee from public.cleaning_assignments a join public.cleaning_targets t on t.id=a.cleaning_target_id
    where a.id=source_id and a.cleaning_target_id=notice.cleaning_target_id and t.room_id=notice.room_id
      and a.maid_profile_id=notice.recipient_profile_id and a.notified_at is not null
      and ((change_kind='added' and a.is_current) or (change_kind='removed' and not a.is_current and a.ended_at is not null));
  if not found then return new; end if;

  if new.event_family='assignment.scheduled_rolled_over' then
    select e.after_state->>'rolloverFromDate' into planned_day from public.audit_events e
    where e.entity_type='cleaning_target' and e.entity_id=assignee.cleaning_target_id and e.event_type='assignment.rolled_over'
      and e.recorded_at=notice.occurred_at and e.after_state->>'assignmentId'=assignee.id::text
      and e.after_state->>'assignmentRevision'=assignee.revision::text
      and e.after_state->>'maidProfileId'=assignee.maid_profile_id::text;
  end if;
  -- In a commit/notify audit the command's serviceDate is the requested
  -- cleaning day. In a prestart edit only planningDate carries that meaning.
  -- Never substitute the historical assignment/checkout date, the current room
  -- state, or another assignee's date if this revision lacks exact evidence.
  evidence_revision := assignee;
  while planned_day is null loop
    select case e.event_type when 'assignment.notified' then e.after_state->>'serviceDate'
           else e.after_state->>'planningDate' end
    into planned_day
    from public.audit_events e where e.entity_type='cleaning_assignment' and e.entity_id=evidence_revision.id
      and e.event_type in ('assignment.notified','assignment.prestart_changed')
      and e.after_state->>'assignmentId'=evidence_revision.id::text and e.after_state->>'revision'=evidence_revision.revision::text
      and e.after_state->>'cleaningTargetId'=evidence_revision.cleaning_target_id::text and e.after_state->>'maidProfileId'=evidence_revision.maid_profile_id::text
    order by e.recorded_at desc,e.id desc limit 1;
    exit when found;
    -- These commands record a separately validated new schedule and a link to
    -- the new assignment. An ordinary schedule row alone cannot prove a plan.
    select to_char(s.effective_service_date,'YYYY-MM-DD') into planned_day
    from public.cleaning_target_schedule_revisions s
    where s.cleaning_target_id=evidence_revision.cleaning_target_id and s.revision=evidence_revision.revision
      and s.available_from is not distinct from evidence_revision.available_from_snapshot
      and s.due_at is not distinct from evidence_revision.due_at_snapshot
      and (exists(select 1 from public.cleaning_attempts x join private.attempt_handover_events h on h.next_attempt_id=x.id
                  where x.assignment_id=evidence_revision.id and x.assignment_revision=evidence_revision.revision)
        or exists(select 1 from public.checkout_presence_incidents i
                  join public.checkout_presence_incident_decisions d on d.incident_id=i.id
                  where i.cleaning_target_id=evidence_revision.cleaning_target_id and d.next_assignment_id=evidence_revision.id));
    exit when found;
    -- #446 carries the proven plan only along consecutive notified revisions
    -- of the same maid and slot, created by these two reservation operations.
    select prev.* into predecessor from public.cleaning_assignments prev
    join public.cleaning_target_schedule_revisions s on s.cleaning_target_id=evidence_revision.cleaning_target_id
      and s.revision=evidence_revision.revision and s.effective_service_date=evidence_revision.service_date
      and s.available_from is not distinct from evidence_revision.available_from_snapshot
      and s.due_at is not distinct from evidence_revision.due_at_snapshot
    where prev.cleaning_target_id=evidence_revision.cleaning_target_id and prev.revision=evidence_revision.revision-1
      and prev.maid_profile_id=evidence_revision.maid_profile_id and prev.sequence_number=evidence_revision.sequence_number
      and not prev.is_current and prev.ended_at is not null and prev.notified_at is not null
      and ((prev.change_reason_code='MANUAL_CHECKOUT_RESCHEDULE' and s.reason_code='MANUAL_CHECKOUT')
        or (prev.change_reason_code='RESERVATION_SCHEDULE_CHANGED' and s.reason_code='RESERVATION_SCHEDULE_CHANGED'));
    if not found then return new; end if;
    evidence_revision := predecessor;
  end loop;
  if planned_day ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and pg_input_is_valid(planned_day,'date') then
    new.assignment_change := change_kind;
    new.assignment_service_date := planned_day::date;
    if evidence_revision.id<>assignee.id then
      new.assignment_service_date := greatest(new.assignment_service_date,assignee.service_date);
    end if;
  end if;
  return new;
end $$;
revoke all on function private.snapshot_assignment_push_summary() from public,anon,authenticated,service_role;
create trigger snapshot_assignment_push_summary before insert on private.notification_delivery_outbox
for each row execute function private.snapshot_assignment_push_summary();

-- Preserve the exact existing public RPC, grants, fences, size check and
-- replay semantics. Extend the same two payload constructors (first permit
-- and replay). The outbox represents one notification for one room.
do $patch$
declare
  signature regprocedure := 'public.permit_notification_delivery(uuid,integer,text,uuid)'::regprocedure;
  source text;
  old_fragment text := E'''groupId'',v_notice.notification_group_id,''occurredAt'',v_notice.occurred_at\n      );';
  new_fragment text := $fragment$'groupId',v_notice.notification_group_id,'occurredAt',v_notice.occurred_at
      ) || coalesce((
        select jsonb_build_object('assignmentSummary',jsonb_build_object(
          'change',o.assignment_change,'serviceDate',to_char(o.assignment_service_date,'YYYY-MM-DD'),'roomCount',1))
        from private.notification_delivery_outbox o
        where o.id=v_target.outbox_id and o.notification_id=v_notice.id and o.assignment_change is not null
      ),'{}'::jsonb);$fragment$;
begin
  source := replace(pg_get_functiondef(signature),E'\r\n',E'\n');
  if (length(source)-length(replace(source,old_fragment,'')))/length(old_fragment)<>2 then
    raise exception 'ASSIGNMENT_PUSH_PERMIT_SOURCE_DRIFT';
  end if;
  execute replace(source,old_fragment,new_fragment);
end $patch$;
