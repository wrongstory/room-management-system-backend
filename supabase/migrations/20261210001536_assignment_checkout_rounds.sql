-- 2026-12-10: separate checkout obligations in one room may be planned as
-- ordered rounds. This is only a planning rule; actual checkout, availability,
-- prior workflow completion, readiness and start/PIN guards remain mandatory.
create or replace function private.assignment_checkout_rounds_sequential(
  p_earlier public.cleaning_targets,p_later public.cleaning_targets,p_command_at timestamptz
) returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(
    p_earlier.room_id=p_later.room_id
    and p_earlier.effective_service_date=p_later.effective_service_date
    and p_earlier.reservation_id<>p_later.reservation_id
    and p_earlier.checkout_obligation_id<>p_later.checkout_obligation_id
    and p_earlier.cleaning_kind='checkout' and p_later.cleaning_kind='checkout'
    and p_earlier.source in ('scheduled_checkout','manual_checkout')
    and p_later.source in ('scheduled_checkout','manual_checkout')
    and p_earlier.available_from is not null and isfinite(p_earlier.available_from)
    and p_later.available_from is not null and isfinite(p_later.available_from)
    and p_earlier.due_at is not null and isfinite(p_earlier.due_at)
    and p_earlier.available_from<p_earlier.due_at
    and p_earlier.available_from<p_later.available_from
    -- Validate the current reservation/obligation/target graph rather than
    -- inferring a round from dates or treating an open deadline as a duration.
    and private.assignment_preview_source_reason(p_earlier,null,p_command_at) is null
    and private.assignment_preview_source_reason(p_later,null,p_command_at) is null
    and exists (
      select 1 from public.reservations earlier
      join public.reservations later on later.id=p_later.reservation_id
      where earlier.id=p_earlier.reservation_id
        and earlier.check_in_at<coalesce(earlier.actual_checkout_at,earlier.check_out_at)
        and later.check_in_at<coalesce(later.actual_checkout_at,later.check_out_at)
        and coalesce(earlier.actual_checkout_at,earlier.check_out_at)<=p_earlier.available_from
        and coalesce(later.actual_checkout_at,later.check_out_at)<=p_later.available_from
        and coalesce(earlier.actual_checkout_at,earlier.check_out_at)<=later.check_in_at
        and p_earlier.due_at<=later.check_in_at
    ),false);
$$;
revoke all on function private.assignment_checkout_rounds_sequential(
  public.cleaning_targets,public.cleaning_targets,timestamptz
) from public,anon,authenticated,service_role;
comment on function private.assignment_checkout_rounds_sequential(
  public.cleaning_targets,public.cleaning_targets,timestamptz
) is 'Read-only planning proof for separate ordered checkout rounds; never grants execution or readiness.';

-- Keep the accumulated snapshot metadata and room-ready/reclean protections.
-- Only a proven earlier round stops blocking future planning. In particular,
-- private.activation_reason_at and the start command are deliberately unchanged.
do $$
declare
  definition text:=replace(pg_get_functiondef(
    'private.assignment_preview_snapshot_at(uuid,date,timestamptz)'::regprocedure),E'\r\n',E'\n');
  needle text:='where previous_target.room_id=t.room_id and previous_target.id<>t.id';
begin
  if cardinality(string_to_array(definition,needle))<>2 then
    raise exception 'ASSIGNMENT_CHECKOUT_ROUNDS_SOURCE_DRIFT';
  end if;
  execute replace(definition,needle,needle||E'\n          and not private.assignment_checkout_rounds_sequential(previous_target,t,p_command_at)');
end;
$$;
