-- Exact operational repair authorized by the operator on 2026-12-10.
-- Actual arrival confirmed: 2026-12-09 17:00 Asia/Seoul for these 13 rooms.
-- This is not a migration and is not run by any deployment/CI script.
-- All historical events/segments and all scheduled times/cleaning identities remain.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $repair$
declare
  expected jsonb;
  reservation public.reservations;
  updated public.reservations;
  room public.rooms;
  segment private.stay_room_segments;
  before_state jsonb;
  cleaning_before jsonb;
  cleaning_after jsonb;
  command_key text;
  confirmed_at constant timestamptz := '2026-12-09T17:00:00+09:00';
  targets constant jsonb := '[{"room":"117","reservation_id":"dc365783-5d5e-42cf-bd71-8d8ed46c1056","reservation_version":2,"room_version":9},{"room":"332","reservation_id":"b6c1ad10-3e2d-486d-a2b1-ac939816da63","reservation_version":2,"room_version":8},{"room":"359","reservation_id":"64c2ac64-fe7c-4418-9d60-0cf8b9196ea7","reservation_version":2,"room_version":6},{"room":"449","reservation_id":"80b6ee6f-979e-4086-954e-942821ec6097","reservation_version":2,"room_version":6},{"room":"454","reservation_id":"1e84f582-3402-45ab-ad03-3ab79ef09aee","reservation_version":2,"room_version":5},{"room":"455","reservation_id":"5f6c23d2-aebd-4ca6-8e46-7e825c85a698","reservation_version":2,"room_version":8},{"room":"459","reservation_id":"acb8b297-f8fd-46d1-95bf-6ac6ce5e9ecf","reservation_version":2,"room_version":8},{"room":"461","reservation_id":"52cfe175-2722-45a5-b47d-3ab4b733b1c2","reservation_version":2,"room_version":9},{"room":"510","reservation_id":"25badc2b-840e-415a-a606-a22d3e1fb383","reservation_version":2,"room_version":5},{"room":"553","reservation_id":"57f44094-f91b-4d62-aa3b-99cc717922ea","reservation_version":2,"room_version":6},{"room":"558","reservation_id":"60251cc0-2aab-45e7-ad6d-b8ec3e5aaa9a","reservation_version":2,"room_version":6},{"room":"559","reservation_id":"e4f547b8-f590-4509-89a6-36e936adb55b","reservation_version":2,"room_version":6},{"room":"762","reservation_id":"dff050c9-b0b2-45ff-a8b7-267cbcc0de25","reservation_version":3,"room_version":8}]'::jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  if jsonb_array_length(targets) <> 13 or confirmed_at > statement_timestamp() then
    raise exception 'REPAIR_INPUT_INVALID';
  end if;
  for expected in select value from jsonb_array_elements(targets) order by value->>'reservation_id'
  loop
    command_key := 'ops-20261210-long-stay-confirmation:'||(expected->>'reservation_id');
    select * into strict reservation from public.reservations
      where id=(expected->>'reservation_id')::uuid for update;
    select * into strict room from public.rooms where id=reservation.room_id for update;
    if exists(select 1 from public.audit_events where event_type='reservation.actual_times_corrected'
      and entity_id=reservation.id and idempotency_key=command_key) then
      if reservation.actual_check_in_at is distinct from confirmed_at then
        raise exception 'REPAIR_RECEIPT_STATE_MISMATCH';
      end if;
      continue;
    end if;
    if room.room_number <> expected->>'room'
      or room.state_version <> (expected->>'room_version')::bigint
      or reservation.version <> (expected->>'reservation_version')::bigint
      or reservation.status <> 'active' or reservation.reservation_type <> 'long_stay'
      or reservation.actual_checkout_at is not null
      or reservation.check_in_at <> '2026-12-09T16:00:00+09:00'::timestamptz
      or reservation.actual_check_in_at is distinct from '2026-12-10T07:42:00.894+09:00'::timestamptz
      or exists(select 1 from private.room_occupancy_corrections c where c.reservation_id=reservation.id)
      or exists(select 1 from private.stay_room_segments s where s.source_reservation_id=reservation.id
        and s.move_event_id is not null)
      or exists(select 1 from public.checkout_presence_incidents
        where reservation_id=reservation.id and status='open') then
      raise exception 'REPAIR_SNAPSHOT_STALE';
    end if;
    if (select count(*) from private.stay_room_segments s where s.source_reservation_id=reservation.id
      and s.retired_at is null) <> 1 then raise exception 'REPAIR_SEGMENT_REVIEW_REQUIRED'; end if;
    select * into strict segment from private.stay_room_segments s
      where s.source_reservation_id=reservation.id and s.retired_at is null for update;
    if segment.room_id <> reservation.room_id or segment.starts_at <> reservation.actual_check_in_at
      or segment.move_event_id is not null
      or segment.ends_at is distinct from reservation.check_out_at then
      raise exception 'REPAIR_SEGMENT_REVIEW_REQUIRED';
    end if;
    select jsonb_build_object(
      'obligations',(select jsonb_agg(to_jsonb(o) order by id) from public.checkout_cleaning_obligations o where o.reservation_id=reservation.id),
      'targets',(select jsonb_agg(to_jsonb(t) order by id) from public.cleaning_targets t where t.reservation_id=reservation.id)
    ) into cleaning_before;
    before_state:=jsonb_build_object('reservation',private.reservation_response(reservation),
      'segment',to_jsonb(segment),'roomVersion',room.state_version);
    update public.reservations set actual_check_in_at=confirmed_at,version=version+1
      where id=reservation.id returning * into updated;
    -- The existing stay-ledger trigger retires the old segment and appends its successor.
    update public.rooms set state_version=state_version+1 where id=room.id;
    select jsonb_build_object(
      'obligations',(select jsonb_agg(to_jsonb(o) order by id) from public.checkout_cleaning_obligations o where o.reservation_id=reservation.id),
      'targets',(select jsonb_agg(to_jsonb(t) order by id) from public.cleaning_targets t where t.reservation_id=reservation.id)
    ) into cleaning_after;
    if cleaning_before is distinct from cleaning_after
      or updated.check_in_at is distinct from reservation.check_in_at
      or updated.check_out_at is distinct from reservation.check_out_at
      or not exists(select 1 from private.stay_room_segments s where s.source_reservation_id=reservation.id
        and s.retired_at is null and s.starts_at=confirmed_at and s.room_id=reservation.room_id
        and s.ends_at is not distinct from reservation.check_out_at)
      or not exists(select 1 from private.reservation_stays st where st.reservation_id=reservation.id
        and st.status='active' and st.actual_check_in_at=confirmed_at and st.actual_checkout_at is null
        and st.scheduled_check_in_at=reservation.check_in_at
        and st.scheduled_check_out_at is not distinct from reservation.check_out_at)
      or not exists(select 1 from private.stay_room_segments s where s.id=segment.id
        and s.retired_at is not null and s.terminal_reason_code='ACTUAL_CHECK_IN_CORRECTED') then
      raise exception 'REPAIR_PRESERVATION_CHECK_FAILED';
    end if;
    insert into public.audit_events(
      actor_profile_id,actor_display_name_snapshot,event_type,entity_type,entity_id,
      effective_at,reason_code,before_state,after_state,idempotency_key
    ) values(null,null,'reservation.actual_times_corrected','reservation',reservation.id,
      confirmed_at,'OPERATOR_CONFIRMED_ACTUAL_ARRIVAL',before_state,
      jsonb_build_object('reservation',private.reservation_response(updated),
        'segments',(select jsonb_agg(to_jsonb(s) order by s.starts_at,s.id)
          from private.stay_room_segments s where s.source_reservation_id=reservation.id),
        'roomVersion',room.state_version+1,'confirmationSource','operator_statement_in_support_task',
        'confirmedRoomOccupied',true,'executor','authorized_operational_repair',
        'originalScheduledTimesPreserved',true,'cleaningGraphPreserved',true),command_key);
  end loop;
end
$repair$;
set constraints all immediate;
commit;
select r.room_number,v.id,v.status,v.check_in_at,v.check_out_at,v.actual_check_in_at,v.actual_checkout_at,
  v.version,r.state_version from public.reservations v join public.rooms r on r.id=v.room_id
where v.id in(select (value->>'reservation_id')::uuid from jsonb_array_elements('[{"room":"117","reservation_id":"dc365783-5d5e-42cf-bd71-8d8ed46c1056","reservation_version":2,"room_version":9},{"room":"332","reservation_id":"b6c1ad10-3e2d-486d-a2b1-ac939816da63","reservation_version":2,"room_version":8},{"room":"359","reservation_id":"64c2ac64-fe7c-4418-9d60-0cf8b9196ea7","reservation_version":2,"room_version":6},{"room":"449","reservation_id":"80b6ee6f-979e-4086-954e-942821ec6097","reservation_version":2,"room_version":6},{"room":"454","reservation_id":"1e84f582-3402-45ab-ad03-3ab79ef09aee","reservation_version":2,"room_version":5},{"room":"455","reservation_id":"5f6c23d2-aebd-4ca6-8e46-7e825c85a698","reservation_version":2,"room_version":8},{"room":"459","reservation_id":"acb8b297-f8fd-46d1-95bf-6ac6ce5e9ecf","reservation_version":2,"room_version":8},{"room":"461","reservation_id":"52cfe175-2722-45a5-b47d-3ab4b733b1c2","reservation_version":2,"room_version":9},{"room":"510","reservation_id":"25badc2b-840e-415a-a606-a22d3e1fb383","reservation_version":2,"room_version":5},{"room":"553","reservation_id":"57f44094-f91b-4d62-aa3b-99cc717922ea","reservation_version":2,"room_version":6},{"room":"558","reservation_id":"60251cc0-2aab-45e7-ad6d-b8ec3e5aaa9a","reservation_version":2,"room_version":6},{"room":"559","reservation_id":"e4f547b8-f590-4509-89a6-36e936adb55b","reservation_version":2,"room_version":6},{"room":"762","reservation_id":"dff050c9-b0b2-45ff-a8b7-267cbcc0de25","reservation_version":3,"room_version":8}]'::jsonb))
order by r.room_number;
