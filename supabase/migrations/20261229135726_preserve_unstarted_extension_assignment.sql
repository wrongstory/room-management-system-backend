-- #721: an automatic checkout can be undone only for the same occupied stay.
-- Keep the target and replace its unstarted assignment snapshot atomically.
-- The existing command owns actor/CAS/replay checks, the reservation advisory
-- lock, room and obligation locks, and the audit/notification/receipt boundary.
create function private.preserve_extension_assignment(
  p_previous public.checkout_cleaning_obligations,
  p_checkout timestamptz, p_due timestamptz, p_actor uuid
) returns void language plpgsql security invoker set search_path='' as $$
declare
  t public.cleaning_targets;
  prior public.cleaning_assignments;
  replacement public.cleaning_assignments;
  work_day date := (p_checkout at time zone 'Asia/Seoul')::date;
  week_day date := work_day - (extract(isodow from work_day)::integer - 1);
  changed_at timestamptz;
  failed_index text;
begin
  select * into t from public.cleaning_targets
    where id=p_previous.current_cleaning_target_id for update;
  select * into prior from public.cleaning_assignments
    where cleaning_target_id=t.id and is_current for update;
  perform 1 from public.cleaning_attempts
    where cleaning_target_id=t.id order by id for update;
  if t.id is null or t.id is distinct from p_previous.planned_cleaning_target_id
    or t.checkout_obligation_id is distinct from p_previous.id
    or t.reservation_id is distinct from p_previous.reservation_id
    or t.room_id<>p_previous.room_id or p_previous.status<>'materialized'
    or t.source<>'scheduled_checkout' or t.cleaning_kind<>'checkout'
    or t.status not in ('unassigned','draft_assigned','notified')
    or (t.status='unassigned') is distinct from (prior.id is null)
    or (t.status='notified') is distinct from (prior.notified_at is not null)
    or (prior.id is not null and (prior.ended_at is not null or prior.revision<>t.assignment_version))
    or exists(select 1 from public.cleaning_attempts a where a.cleaning_target_id=t.id and (
      a.started_at is not null or a.field_completed_at is not null
      or a.status not in ('scheduled','superseded')
      or (a.status='scheduled' and (a.assignment_id is distinct from prior.id
        or a.assignment_revision is distinct from prior.revision or a.ended_at is not null))))
    or exists(select 1 from private.offline_work_leases l
      join public.cleaning_attempts a on a.id=l.attempt_id where a.cleaning_target_id=t.id)
    or exists(select 1 from private.room_pin_change_leases l
      where l.room_id=t.room_id and l.status='prepared')
    or exists(select 1 from public.checkout_presence_incidents i
      where i.cleaning_target_id=t.id and i.status='open') then
    raise exception using errcode='23514',message='RESERVATION_EXTENSION_ACCESS_CONFLICT';
  end if;
  -- An unrelated vacancy-only task may have been booked after checkout.
  -- Its command shares our reservation lock. Check only this final room and
  -- the additional stay interval [old checkout,new checkout), not all dates.
  -- An active execution can overrun its nominal deadline.
  if exists(
    select 1 from public.cleaning_targets other
    where other.room_id=t.room_id and other.id<>t.id
      and other.status not in ('approved','cancelled','rejected')
      and not (other.cleaning_kind='stayover' and other.reservation_id is not distinct from t.reservation_id)
      and (other.status='in_progress' or (
        (other.available_from is null or other.available_from<p_checkout)
        and (other.due_at is null or other.due_at>p_previous.available_from)
        and not exists(select 1 from public.cleaning_attempts finished
          where finished.cleaning_target_id=other.id and finished.field_completed_at<=p_previous.available_from
            and other.status in ('upload_pending','inspection_pending'))))
    for update of other
  ) then
    raise exception using errcode='23514',message='RESERVATION_EXTENSION_REPLAN_REQUIRED';
  end if;
  if prior.id is not null then
    perform 1 from public.profiles p where p.id=prior.maid_profile_id
      and p.role='maid' and p.status='active' and not p.must_change_password for share;
    if not found then
      raise exception using errcode='23514',message='RESERVATION_EXTENSION_REPLAN_REQUIRED';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(
      'availability:'||prior.maid_profile_id::text||':'||week_day::text,0));
    if not exists(select 1 from public.availability_versions v
      join public.availability_days d on d.availability_version_id=v.id
      where v.maid_profile_id=prior.maid_profile_id and v.week_start=week_day
        and v.is_current and v.status='submitted' and d.work_date=work_day and d.available)
      or exists(select 1 from public.assignment_change_requests r
        where r.assignment_id=prior.id and r.status='pending')
      or exists(select 1 from public.cleaning_assignments a
        join public.cleaning_targets other on other.id=a.cleaning_target_id
        where a.is_current and a.id<>prior.id and a.maid_profile_id=prior.maid_profile_id
          and a.sequence_number=prior.sequence_number
          and (a.service_date=work_day or private.assignment_report_day(other,a)=work_day)) then
      raise exception using errcode='23514',message='RESERVATION_EXTENSION_REPLAN_REQUIRED';
    end if;
  end if;

  changed_at:=clock_timestamp();
  update public.cleaning_attempts
    set status='superseded',ended_at=changed_at,end_reason='RESERVATION_EXTENDED'
    where cleaning_target_id=t.id and status='scheduled';
  -- Closing the revision ends the old PIN entitlement and outstanding reveals.
  -- Use schedule-change provenance here. The legacy writer reserves the
  -- RESERVATION_EXTENDED assignment reason for a true revocation.
  update public.cleaning_assignments
    set is_current=false,ended_at=changed_at,change_reason_code='RESERVATION_SCHEDULE_CHANGED'
    where id=prior.id;
  update public.cleaning_targets
    set effective_service_date=work_day,available_from=p_checkout,due_at=p_due,
        assignment_version=assignment_version+1
    where id=t.id returning * into t;
  insert into public.cleaning_target_schedule_revisions(
    cleaning_target_id,revision,effective_service_date,available_from,due_at,
    reason_code,changed_by,recorded_at
  ) values(t.id,t.assignment_version,work_day,p_checkout,p_due,
    'RESERVATION_EXTENDED',p_actor,changed_at);
  if prior.id is null then return; end if;

  -- INSERT snapshots the new service date, deadline and room on the same
  -- target. A draft remains silent. Do not create an attempt before checkout.
  insert into public.cleaning_assignments(
    cleaning_target_id,maid_profile_id,sequence_number,revision,is_current,
    notified_at,changed_by,created_at,instruction_memo
  ) values(t.id,prior.maid_profile_id,prior.sequence_number,t.assignment_version,true,
    case when prior.notified_at is not null then changed_at end,p_actor,changed_at,prior.instruction_memo)
  returning * into replacement;
  if prior.notified_at is not null then
    -- Use the existing reservation.changed terminal to resolve old notices,
    -- notify the new revision once and bind PIN access via the typed outbox.
    perform set_config('app.notification_extended_assignment_id','',true);
    perform set_config('app.notification_replan_pairs',(
      coalesce(nullif(current_setting('app.notification_replan_pairs',true),'')::jsonb,'[]'::jsonb)
      ||jsonb_build_array(jsonb_build_object(
        'oldAssignmentId',prior.id,'newAssignmentId',replacement.id,
        'cleaningTargetId',t.id,'reasonCode','RESERVATION_SCHEDULE_CHANGED')))::text,true);
  end if;
exception when unique_violation then
  get stacked diagnostics failed_index=constraint_name;
  if failed_index='cleaning_assignments_current_maid_date_sequence' then
    raise exception using errcode='23514',message='RESERVATION_EXTENSION_REPLAN_REQUIRED';
  end if;
  raise;
end $$;
revoke all on function private.preserve_extension_assignment(
  public.checkout_cleaning_obligations,timestamptz,timestamptz,uuid)
from public,anon,authenticated,service_role;

-- Change only the checked-out branch of the installed writer. In particular
-- preserve day-use validation, move-safe segment updates, cancellation and
-- existing PIN exposure/conflict checks. Fail closed if a patch anchor drifts.
do $extension$
declare
  writer regprocedure := 'public.change_reservation(uuid,uuid,uuid,timestamptz,timestamptz,integer,text,text,bigint,text,text,text)'::regprocedure;
  definition text;
  before_catalog jsonb;
  patch record;
  first_line text:=E'  if v_reopen_occupancy then\n    update public.cleaning_attempts a';
  last_line text:=E'    update public.room_pin_access_leases\n    set revoked_at = now(), revoke_reason_code = ''RESERVATION_EXTENDED''';
  old_block text;
begin
  select replace(pg_get_functiondef(p.oid),E'\r\n',E'\n'),to_jsonb(p)-'prosrc'
    into strict definition,before_catalog from pg_proc p where p.oid=writer;
  if cardinality(string_to_array(definition,first_line))<>2
    or cardinality(string_to_array(definition,last_line))<>2
    or strpos(definition,first_line)>=strpos(definition,last_line) then
    raise exception 'EXTENSION_RETIREMENT_SOURCE_DRIFT';
  end if;
  old_block:=substring(definition from strpos(definition,first_line)
    for strpos(definition,last_line)-strpos(definition,first_line));
  if md5(old_block)<>'9e20b0403a08d4da49b525782fef85bb' then
    raise exception 'EXTENSION_RETIREMENT_BODY_DRIFT';
  end if;
  for patch in select * from (values
    ('  v_reopen_occupancy boolean := false;',
$after$  v_extension_due timestamptz;
  v_reopen_occupancy boolean := false;$after$),
    ($before$    if v_checkout_event_type <> 'scheduled_checkout'
      or p_check_out_at <= now()$before$,
$after$    if v_checkout_event_type is distinct from 'scheduled_checkout'
      or v_reservation.actual_check_in_at is null
      or v_reservation.actual_checkout_at is null
      or v_reservation.actual_checkout_at is distinct from v_reservation.check_out_at
      or v_reservation.actual_check_in_at>=v_reservation.actual_checkout_at
      or p_check_out_at<=v_reservation.actual_checkout_at
      or exists(select 1 from private.room_occupancy_corrections c
        where c.reservation_id=v_reservation.id and c.effective_at<=clock_timestamp())
      or not exists(select 1 from public.room_occupancy_events e
        where e.reservation_id=v_reservation.id and e.room_id=v_operational_room_id
          and e.effective_at=v_reservation.actual_checkout_at and e.event_type='scheduled_checkout'
          and e.before_state->>'occupied'='true')
      or p_check_out_at <= clock_timestamp()$after$),
    ($before$        and l.revealed_at is not null
        and l.revoked_at is null$before$,
$after$        and l.revealed_at is not null
        and l.revoked_at is null and l.expires_at>clock_timestamp()$after$),
    ('    v_reopen_occupancy := true;',
$after$    if v_checkout_obligation.id is null or v_checkout_obligation.room_id<>v_operational_room_id
      or v_checkout_obligation.status<>'materialized'
      or v_checkout_obligation.current_cleaning_target_id is null then
      raise exception using errcode='23514',message='RESERVATION_EXTENSION_ACCESS_CONFLICT';
    end if;
    -- Match private.refresh_checkout_due_at and stage the new deadline on
    -- both records, before that routine checks other checkout duties.
    select min(segment.starts_at)-interval '30 minutes' into v_extension_due
      from private.stay_room_segments segment
      where segment.room_id=v_operational_room_id and segment.retired_at is null
        and segment.starts_at>=p_check_out_at;
    if v_extension_due<=p_check_out_at then
      raise exception using errcode='23514',message='CLEANING_DUE_REPLAN_REQUIRED';
    end if;
    v_reopen_occupancy := true;$after$),
    ('      current_cleaning_target_id = case when v_reopen_occupancy then null else current_cleaning_target_id end,',
$after$      current_cleaning_target_id = case when v_reopen_occupancy then null else current_cleaning_target_id end,
      due_at = case when v_reopen_occupancy then v_extension_due else due_at end,$after$),
    (old_block,
$after$  if v_reopen_occupancy then
    perform private.preserve_extension_assignment(
      v_checkout_obligation,p_check_out_at,v_extension_due,p_actor_profile_id);

$after$)
  ) edits(needle,replacement) loop
    if cardinality(string_to_array(definition,patch.needle))<>2 then
      raise exception 'EXTENSION_WRITER_SOURCE_DRIFT';
    end if;
    definition:=replace(definition,patch.needle,patch.replacement);
  end loop;
  execute definition;
  if (select to_jsonb(p)-'prosrc' from pg_proc p where p.oid=writer) is distinct from before_catalog then
    raise exception 'EXTENSION_WRITER_CATALOG_DRIFT';
  end if;
end $extension$;
