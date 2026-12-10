-- 2026-12-10: support independently identified, same-day use intervals.
-- No operational reservations, schedules, actual timestamps, targets or ledgers
-- are backfilled. Existing overnight/long-stay contracts remain unchanged.

create function private.assert_reservation_schedule(
  p_reservation_type text, p_check_in_at timestamptz, p_check_out_at timestamptz
) returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_reservation_type is null or p_reservation_type not in ('standard','long_stay','day_use') then
    raise exception using errcode='22023',message='UNSUPPORTED_RESERVATION_TYPE';
  end if;
  if p_check_out_at is null and p_reservation_type='standard' then
    raise exception using errcode='22023',message='STANDARD_RESERVATION_REQUIRES_END';
  elsif p_check_out_at is null and p_reservation_type='day_use' then
    raise exception using errcode='22023',message='DAY_USE_RESERVATION_REQUIRES_END';
  end if;
  if p_check_in_at is null or not isfinite(p_check_in_at)
    or p_check_in_at <> (date_trunc('minute',p_check_in_at at time zone 'UTC') at time zone 'UTC')
    or (p_check_out_at is not null and (
      not isfinite(p_check_out_at) or p_check_out_at<=p_check_in_at
      or p_check_out_at <> (date_trunc('minute',p_check_out_at at time zone 'UTC') at time zone 'UTC')
    )) then
    raise exception using errcode='22023',message='INVALID_RESERVATION_SCHEDULE';
  end if;
  if p_reservation_type='day_use' then
    if (p_check_out_at at time zone 'Asia/Seoul')::date
      is distinct from (p_check_in_at at time zone 'Asia/Seoul')::date then
      raise exception using errcode='22023',message='DAY_USE_DATE_MISMATCH';
    end if;
  elsif p_check_out_at is not null and (p_check_out_at at time zone 'Asia/Seoul')::date
    <= (p_check_in_at at time zone 'Asia/Seoul')::date then
    raise exception using errcode='22023',message='INVALID_RESERVATION_SCHEDULE';
  end if;
end
$$;
revoke all on function private.assert_reservation_schedule(text,timestamptz,timestamptz)
from public,anon,authenticated,service_role;

alter table public.reservations
  drop constraint reservations_minimum_stay_check,
  drop constraint reservations_type_schedule_shape_check,
  add constraint reservations_type_schedule_shape_check check (
    (reservation_type in ('standard','day_use') and check_out_at is not null)
    or reservation_type='long_stay'
  ),
  add constraint reservations_minimum_stay_check check (
    check_out_at is null or (check_out_at>check_in_at and case
      when reservation_type='day_use' then
        (check_out_at at time zone 'Asia/Seoul')::date=(check_in_at at time zone 'Asia/Seoul')::date
      else (check_out_at at time zone 'Asia/Seoul')::date>(check_in_at at time zone 'Asia/Seoul')::date
    end)
  );

alter table public.reservation_schedule_revisions
  drop constraint reservation_schedule_revisions_check,
  drop constraint reservation_schedule_revisions_type_shape_check,
  add constraint reservation_schedule_revisions_type_shape_check check (
    (reservation_type in ('standard','day_use') and check_out_at is not null)
    or reservation_type='long_stay'
  ),
  add constraint reservation_schedule_revisions_check check (
    check_out_at is null or (check_out_at>check_in_at and case
      when reservation_type='day_use' then
        (check_out_at at time zone 'Asia/Seoul')::date=(check_in_at at time zone 'Asia/Seoul')::date
      else (check_out_at at time zone 'Asia/Seoul')::date>(check_in_at at time zone 'Asia/Seoul')::date
    end)
  );

alter table private.reservation_stays
  drop constraint reservation_stays_type_shape_check,
  add constraint reservation_stays_type_shape_check check (
    (reservation_type in ('standard','day_use') and scheduled_check_out_at is not null)
    or reservation_type='long_stay'
  ),
  add constraint reservation_stays_day_use_schedule_check check (
    reservation_type<>'day_use' or (
      scheduled_check_out_at>scheduled_check_in_at and
      (scheduled_check_out_at at time zone 'Asia/Seoul')::date=
        (scheduled_check_in_at at time zone 'Asia/Seoul')::date
    )
  );

-- Patch only schedule/type validation and new-capture display classification.
-- All actor/session, lock order, receipts, CAS, immutable history, current
-- occupancy, checkout-target reuse, and audit/notification behavior is retained.
-- A missing or duplicate source anchor stops the migration without partial work.
do $migration$
declare
  patch record;
  definition text;
begin
  for patch in select * from (values
    ('public.create_reservation_v2(uuid,uuid,uuid,text,timestamptz,timestamptz,integer,text,bigint,text,text)',
$before$  if p_reservation_type not in ('standard','long_stay') then
    raise exception using errcode='22023',message='UNSUPPORTED_RESERVATION_TYPE';
  end if;
  if p_reservation_type='standard' and p_check_out_at is null then
    raise exception using errcode='22023',message='STANDARD_RESERVATION_REQUIRES_END';
  end if;
  if p_check_in_at is null or not isfinite(p_check_in_at)
    or p_check_in_at<>date_trunc('minute',p_check_in_at)
    or (p_check_out_at is not null and (
      not isfinite(p_check_out_at) or p_check_out_at<>date_trunc('minute',p_check_out_at)
      or (p_check_out_at at time zone 'Asia/Seoul')::date
        <=(p_check_in_at at time zone 'Asia/Seoul')::date)) then
    raise exception using errcode='22023',message='INVALID_RESERVATION_SCHEDULE';
  end if;
$before$,
$after$  perform private.assert_reservation_schedule(p_reservation_type,p_check_in_at,p_check_out_at);
$after$),
    ('public.change_reservation_v2(uuid,uuid,uuid,text,timestamptz,timestamptz,integer,text,text,bigint,text,text,text)',
$before$if p_reservation_type not in ('standard','long_stay')$before$,
$after$if p_reservation_type is null or p_reservation_type not in ('standard','long_stay','day_use')$after$),
    ('public.change_reservation_v2(uuid,uuid,uuid,text,timestamptz,timestamptz,integer,text,text,bigint,text,text,text)',
$before$  if p_reservation_type='standard' and p_check_out_at is null then
    raise exception using errcode='22023',message='STANDARD_RESERVATION_REQUIRES_END';
  end if;$before$,
$after$  perform private.assert_reservation_schedule(p_reservation_type,p_check_in_at,p_check_out_at);$after$),
    ('public.change_reservation(uuid,uuid,uuid,timestamptz,timestamptz,integer,text,text,bigint,text,text,text)',
$before$  if (p_check_out_at at time zone 'Asia/Seoul')::date
      <= (p_check_in_at at time zone 'Asia/Seoul')::date
    or p_check_in_at <> date_trunc('minute', p_check_in_at)
    or p_check_out_at <> date_trunc('minute', p_check_out_at) then
    raise exception using errcode = '22023', message = 'INVALID_RESERVATION_SCHEDULE';
  end if;
$before$,
$after$$after$),
    ('public.change_reservation(uuid,uuid,uuid,timestamptz,timestamptz,integer,text,text,bigint,text,text,text)',
$before$  if v_reservation.version <> p_expected_version then
    raise exception using errcode = '40001', message = 'STALE_VERSION';
  end if;$before$,
$after$  if v_reservation.version <> p_expected_version then
    raise exception using errcode = '40001', message = 'STALE_VERSION';
  end if;

  perform private.assert_reservation_schedule(
    v_reservation.reservation_type::text,p_check_in_at,p_check_out_at);$after$),
    ('public.preview_reservation_bookability(uuid,timestamptz,timestamptz,integer,uuid,uuid[],text)',
$before$if p_reservation_type not in ('standard', 'long_stay')$before$,
$after$if p_reservation_type is null or p_reservation_type not in ('standard', 'long_stay', 'day_use')$after$),
    ('public.preview_reservation_bookability(uuid,timestamptz,timestamptz,integer,uuid,uuid[],text)',
$before$  if p_check_in_at is null or not isfinite(p_check_in_at)
    or p_check_in_at <> date_trunc('minute', p_check_in_at)
    or (p_reservation_type = 'standard' and p_check_out_at is null)
    or (p_check_out_at is not null and (
      not isfinite(p_check_out_at) or p_check_out_at <= p_check_in_at
      or (p_check_out_at at time zone 'Asia/Seoul')::date
        <= (p_check_in_at at time zone 'Asia/Seoul')::date
      or p_check_out_at <> date_trunc('minute', p_check_out_at))) then
    raise exception using errcode = '22023', message = 'INVALID_RESERVATION_SCHEDULE';
  end if;
$before$,
$after$  perform private.assert_reservation_schedule(p_reservation_type,p_check_in_at,p_check_out_at);
$after$),
    ('private.guard_reservation_type_and_end()',
$before$  if new.reservation_type = 'standard' and new.check_out_at is null then
    raise exception using errcode = '23514', message = 'STANDARD_RESERVATION_REQUIRES_END';
  end if;$before$,
$after$  if new.reservation_type = 'standard' and new.check_out_at is null then
    raise exception using errcode = '23514', message = 'STANDARD_RESERVATION_REQUIRES_END';
  end if;
  if new.reservation_type='day_use' and new.check_out_at is null then
    raise exception using errcode='23514',message='DAY_USE_RESERVATION_REQUIRES_END';
  end if;$after$),
    ('public.get_room_board_projection(uuid,uuid,date,uuid)',
$before$      case when display_reservation.starts_at is not null
          and$before$,
$after$      case when display_reservation.starts_at is not null
          and not exists (select 1 from public.reservations day_use
            where day_use.id=display_reservation.id and day_use.reservation_type='day_use')
          and$after$),
    ('public.get_room_board_projection(uuid,uuid,date,uuid)',
$before$      case when display_reservation.ends_at is not null
          and$before$,
$after$      case when display_reservation.ends_at is not null
          and not exists (select 1 from public.reservations day_use
            where day_use.id=display_reservation.id and day_use.reservation_type='day_use')
          and$after$),
    -- A source day-use checkout and a following day-use arrival independently
    -- suppress overnight badges. Room moves and unknown facts remain null.
    -- Only INSERT capture changes; frozen revisions/notices are never rewritten.
    ('private.capture_cleaning_reservation_schedule()',
$before$    'isEarlyCheckIn',case when arrival_kind='check_in'
      then (next_reservation.check_in_at at time zone 'Asia/Seoul')::time<time '16:00' end,$before$,
$after$    'isEarlyCheckIn',case when arrival_kind='check_in'
      then next_reservation.reservation_type<>'day_use'
        and (next_reservation.check_in_at at time zone 'Asia/Seoul')::time<time '16:00' end,$after$),
    ('private.capture_cleaning_reservation_schedule()',
$before$    'isLateCheckout',case when target.source<>'stay_room_move_checkout'
        and source_reservation.check_out_at is not null
      then (source_reservation.check_out_at at time zone 'Asia/Seoul')::time>time '11:00' end,$before$,
$after$    'isLateCheckout',case when target.source<>'stay_room_move_checkout'
        and source_reservation.check_out_at is not null
      then source_reservation.reservation_type<>'day_use'
        and (source_reservation.check_out_at at time zone 'Asia/Seoul')::time>time '11:00' end,$after$)
  ) edits(signature,before_text,after_text) loop
    definition:=replace(pg_get_functiondef(patch.signature::regprocedure),E'\r\n',E'\n');
    if (length(definition)-length(replace(definition,patch.before_text,'')))/length(patch.before_text)<>1 then
      raise exception 'DAY_USE_MIGRATION_ANCHOR_MISMATCH: %',patch.signature;
    end if;
    execute replace(definition,patch.before_text,patch.after_text);
  end loop;
end
$migration$;
