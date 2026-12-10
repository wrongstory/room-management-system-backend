-- Synthetic scheduler/occupancy-correction regression. Run only as part of an
-- explicitly approved isolated DB validation; this file rolls back all fixtures.
begin;
\ir room_pin_fixture.psql
select no_plan();

create function pg_temp.arrival_id(n integer) returns uuid language sql immutable as $$
  select ('d1211000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create temp table arrival_clock as select
  date_trunc('minute',clock_timestamp())-interval '1 day' planned_in,
  date_trunc('minute',clock_timestamp())+interval '1 day' planned_out,
  date_trunc('minute',clock_timestamp())-interval '5 minutes' vacant_at;
insert into auth.users(id) values(pg_temp.arrival_id(101));
insert into auth.sessions(id,user_id) values(pg_temp.arrival_id(201),pg_temp.arrival_id(101));
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,login_id,
  login_id_normalized,login_sequence,role,status,must_change_password)
values(pg_temp.arrival_id(1),pg_temp.arrival_id(101),'arrival-review-admin','arrival-review-admin',
  'arrival-review-admin','arrival-review-admin',0,'admin','active',false);
insert into public.rooms(id,room_number,room_type_id,elevator_zone,data_status)
select pg_temp.arrival_id(10+n),(9800+n)::text,t.id,'A','verified'
  from generate_series(1,8) n cross join public.room_types t where t.code='standard';
select pg_temp.install_room_pin_fixture(pg_temp.arrival_id(10+n),pg_temp.arrival_id(1))
  from generate_series(1,8) n;
insert into public.room_pin_sync_events(room_id,sync_status,pin_version,reason_code,actor_profile_id,effective_at)
select pg_temp.arrival_id(10+n),'verified',1,'SYNTHETIC_FIXTURE',pg_temp.arrival_id(1),clock_timestamp()
  from generate_series(1,8) n;
insert into public.cleaning_template_versions(room_type_id,cleaning_kind,version,status,duration_minutes,
  photo_slots,published_at,created_by)
select id,'checkout',121211,'published',null,private.flat_cleaning_photo_slots(),clock_timestamp(),pg_temp.arrival_id(1)
  from public.room_types where code='standard';

create function pg_temp.arrival_book(n integer,p_open boolean) returns jsonb language sql as $$
  select public.create_reservation_v2(pg_temp.arrival_id(1),pg_temp.arrival_id(20+n),pg_temp.arrival_id(10+n),
    case when p_open then 'long_stay' else 'standard' end,c.planned_in,
    case when p_open then null else c.planned_out end,2,null,r.state_version,
    'arrival-review-book-'||n,repeat('a',64))
  from arrival_clock c,public.rooms r where r.id=pg_temp.arrival_id(10+n)
$$;
select pg_temp.arrival_book(1,false);
select pg_temp.arrival_book(2,true);
select pg_temp.arrival_book(3,false);
select pg_temp.arrival_book(4,false);
select pg_temp.arrival_book(5,true);
create temp table arrival_original as
select r.id,r.room_id,r.check_in_at,r.check_out_at,o.id obligation_id,o.planned_cleaning_target_id target_id
from public.reservations r left join public.checkout_cleaning_obligations o on o.reservation_id=r.id
where r.id in(select pg_temp.arrival_id(20+n) from generate_series(1,5) n);

create function pg_temp.arrival_vacate(n integer,p_at timestamptz) returns jsonb language sql as $$
  select public.correct_room_occupancy(pg_temp.arrival_id(1),pg_temp.arrival_id(201),r.id,
    pg_temp.arrival_id(20+n),false,p_at,r.state_version,'SYNTHETIC_CONFIRMED_VACANCY',
    'arrival-review-vacate-'||n,repeat('b',64))
  from public.rooms r where r.id=pg_temp.arrival_id(10+n)
$$;
select pg_temp.arrival_vacate(1,(select vacant_at from arrival_clock));
select pg_temp.arrival_vacate(2,(select vacant_at from arrival_clock));
select ok((select bool_and(r.status='active' and r.actual_check_in_at is null and r.actual_checkout_at is null)
  from public.reservations r where r.id in(pg_temp.arrival_id(21),pg_temp.arrival_id(22))),
  'vacancy correction does not pretend to be an actual check-in or checkout');
select is(private.reservation_auto_arrival_review_reasons(pg_temp.arrival_id(21),clock_timestamp()),
  array['OCCUPANCY_CORRECTION_REQUIRES_REVIEW']::text[],'bounded corrected stay requires an explicit review');
select is(private.reservation_auto_arrival_review_reasons(pg_temp.arrival_id(22),clock_timestamp()),
  array['OCCUPANCY_CORRECTION_REQUIRES_REVIEW']::text[],'open-ended corrected stay requires the same explicit review');
select is((select transition_review->'checkInReasonCodes'
  from public.get_reservation_detail_with_review(pg_temp.arrival_id(1),pg_temp.arrival_id(201),pg_temp.arrival_id(21))),
  '["OCCUPANCY_CORRECTION_REQUIRES_REVIEW"]'::jsonb,
  'administrator detail explains the held reservation even without a current stay segment');
select is((select transition_review
  from public.get_reservation_detail_with_review(pg_temp.arrival_id(1),pg_temp.arrival_id(201),pg_temp.arrival_id(24))),
  '{"checkInReasonCodes":[],"checkoutReasonCode":null}'::jsonb,
  'a normal reservation has no review holds');
select ok((select bool_and(f.initial_readiness_status='FIRST_USE_READY')
  from public.rooms r cross join lateral private.room_cleanliness_state(r.id,clock_timestamp()) f
  where r.id in(pg_temp.arrival_id(11),pg_temp.arrival_id(12))),
  'first-use readiness alone cannot undo the explicit vacancy correction');

create temp table arrival_runs(label text primary key,as_of timestamptz,response jsonb);
insert into arrival_runs(label,as_of) values('first',clock_timestamp());
update arrival_runs set response=public.process_due_reservation_transitions(pg_temp.arrival_id(1),as_of,
  'arrival-review-first',repeat('c',64)) where label='first';
select ok((select bool_and(actual_check_in_at is null and actual_checkout_at is null and status='active')
  from public.reservations where id in(pg_temp.arrival_id(21),pg_temp.arrival_id(22))),
  'scheduler leaves bounded and open-ended corrected reservations untouched');
select ok((select bool_and(actual_check_in_at=(select as_of from arrival_runs where label='first')
    and actual_checkout_at is null and status='active')
  from public.reservations where id in(pg_temp.arrival_id(23),pg_temp.arrival_id(24),pg_temp.arrival_id(25))),
  'unrelated ready bounded and open-ended reservations still enter in the same scheduler batch');
select ok((select (response->>'blocked_check_in_count')::integer>=2 from arrival_runs where label='first'),
  'both corrected arrivals are counted as blocked, not admitted silently');
select is(private.reservation_arrival_evidence(pg_temp.arrival_id(24),
  (select actual_check_in_at from public.reservations where id=pg_temp.arrival_id(24)))->>'actualCheckInSource',
  'SCHEDULER_PROCESSING_TIME','automatic timestamp is explicitly labelled as scheduler processing time');

-- Reproduce a correction after a real automatic actual-check-in was recorded.
-- The current-room helper still has a fallback room, so checkout must validate
-- the live segment itself rather than only checking that a room id exists.
select pg_temp.arrival_vacate(3,clock_timestamp());
select ok((select actual_check_in_at is not null and actual_checkout_at is null and status='active'
  from public.reservations where id=pg_temp.arrival_id(23)),
  'post-arrival vacancy correction preserves the existing actual arrival record');
select ok(private.reservation_current_room_at(pg_temp.arrival_id(23),
  (select planned_out from arrival_clock)-interval '1 microsecond') is not null,
  'legacy room fallback remains nonnull despite the terminated canonical stay');

create function pg_temp.corrected_arrival_state() returns jsonb language sql stable as $$
  select jsonb_build_object(
    'reservations',(select jsonb_agg(to_jsonb(r) order by r.id) from public.reservations r
      where r.id in(pg_temp.arrival_id(21),pg_temp.arrival_id(22),pg_temp.arrival_id(23))),
    'stays',(select jsonb_agg(to_jsonb(s) order by s.id) from private.reservation_stays s
      where s.reservation_id in(pg_temp.arrival_id(21),pg_temp.arrival_id(22),pg_temp.arrival_id(23))),
    'segments',(select jsonb_agg(to_jsonb(s) order by s.id) from private.stay_room_segments s
      where s.source_reservation_id in(pg_temp.arrival_id(21),pg_temp.arrival_id(22),pg_temp.arrival_id(23))),
    'obligations',(select jsonb_agg(to_jsonb(o) order by o.id) from public.checkout_cleaning_obligations o
      where o.reservation_id in(pg_temp.arrival_id(21),pg_temp.arrival_id(22),pg_temp.arrival_id(23))),
    'targets',(select jsonb_agg(to_jsonb(t) order by t.id) from public.cleaning_targets t
      where t.reservation_id in(pg_temp.arrival_id(21),pg_temp.arrival_id(22),pg_temp.arrival_id(23))),
    'corrections',(select jsonb_agg(to_jsonb(c) order by c.id) from private.room_occupancy_corrections c
      where c.reservation_id in(pg_temp.arrival_id(21),pg_temp.arrival_id(22),pg_temp.arrival_id(23))),
    'occupancy',(select jsonb_agg(to_jsonb(e) order by e.id) from public.room_occupancy_events e
      where e.reservation_id in(pg_temp.arrival_id(21),pg_temp.arrival_id(22),pg_temp.arrival_id(23)))
  )
$$;
create temp table corrected_preserved as select pg_temp.corrected_arrival_state() value;
insert into arrival_runs(label,as_of) select 'repeat',as_of+interval '1 minute' from arrival_runs where label='first';
update arrival_runs set response=public.process_due_reservation_transitions(pg_temp.arrival_id(1),as_of,
  'arrival-review-repeat',repeat('d',64)) where label='repeat';
select is(pg_temp.corrected_arrival_state(),(select value from corrected_preserved),
  'repeated scheduler ticks preserve corrected reservations, segments, events and cleaning identity');

insert into arrival_runs(label,as_of) select 'checkout',planned_out from arrival_clock;
update arrival_runs set response=public.process_due_reservation_transitions(pg_temp.arrival_id(1),as_of,
  'arrival-review-checkout',repeat('e',64)) where label='checkout';
select is(pg_temp.corrected_arrival_state(),(select value from corrected_preserved),
  'scheduled checkout also preserves both corrected bounded stays, including the one with actual arrival');
select is((select (response->>'blocked_checkout_count')::integer from arrival_runs where label='checkout'),2,
  'the two corrected bounded checkout candidates are counted as blocked');
select ok((select status='checked_out' and actual_checkout_at=(select planned_out from arrival_clock)
  from public.reservations where id=pg_temp.arrival_id(24)),
  'normal due checkout still proceeds instead of rolling back the whole scheduler batch');
select ok((select status='active' and actual_check_in_at is not null and actual_checkout_at is null
  from public.reservations where id=pg_temp.arrival_id(25)),
  'normal open-ended long stay remains occupied without invented departure');
select ok((select bool_and(o.planned_cleaning_target_id=original.target_id
    and (original.id<>pg_temp.arrival_id(24) or o.current_cleaning_target_id=original.target_id))
  from arrival_original original join public.checkout_cleaning_obligations o on o.reservation_id=original.id),
  'normal materialization and blocked correction paths both preserve each planned target id');
select is((select count(*) from public.cleaning_targets where reservation_id in(pg_temp.arrival_id(22),pg_temp.arrival_id(25))),
  0::bigint,'no checkout cleaning is created for either open-ended long stay');
select ok((select bool_and(r.check_in_at=original.check_in_at and r.check_out_at is not distinct from original.check_out_at)
  from public.reservations r join arrival_original original on original.id=r.id),
  'every original scheduled interval remains unchanged');
select is(public.process_due_reservation_transitions(pg_temp.arrival_id(1),
  (select as_of from arrival_runs where label='checkout'),'arrival-review-checkout',repeat('e',64)),
  (select response from arrival_runs where label='checkout'),'response-loss retry replays the exact scheduler receipt');
select public.process_due_reservation_transitions(pg_temp.arrival_id(1),
  (select as_of from arrival_runs where label='checkout'),'arrival-review-checkout-new-key',repeat('f',64));
select is((select count(*) from public.cleaning_targets where reservation_id=pg_temp.arrival_id(24)),1::bigint,
  'new-key scheduler rerun creates no second target for the normal checkout');
select is(pg_temp.corrected_arrival_state(),(select value from corrected_preserved),
  'both same-key and new-key retries preserve all corrected records');

-- Entirely missed day use must not invent a departure or activate cleaning.
-- Keep the old overnight/long-stay catch-up policy in the same normal command
-- batch. These reservations are created after the earlier future-as-of checks,
-- and this section uses the real clock with wholly expired KST intervals.
create temp table missed_bookings as
with day as (select (clock_timestamp() at time zone 'Asia/Seoul')::date kst)
select n,pg_temp.arrival_id(20+n) reservation_id,pg_temp.arrival_id(10+n) room_id,
  reservation_type::public.reservation_type,
  ((day.kst+start_day+start_time) at time zone 'Asia/Seoul') starts_at,
  ((day.kst-1+end_time) at time zone 'Asia/Seoul') ends_at
from day cross join (values
  (6,'day_use',-1,time '12:00',time '16:00'),
  (7,'standard',-2,time '16:00',time '11:00'),
  (8,'long_stay',-3,time '16:00',time '11:00')
) cases(n,reservation_type,start_day,start_time,end_time);
select public.create_reservation_v2(pg_temp.arrival_id(1),b.reservation_id,b.room_id,b.reservation_type::text,
  b.starts_at,b.ends_at,2,null,r.state_version,'arrival-review-missed-book-'||b.n,repeat('1',64))
from missed_bookings b join public.rooms r on r.id=b.room_id;
create temp table missed_original as
select b.*,r.version,o.id obligation_id,o.planned_cleaning_target_id target_id,st.id stay_id
from missed_bookings b join public.reservations r on r.id=b.reservation_id
join public.checkout_cleaning_obligations o on o.reservation_id=r.id
join private.reservation_stays st on st.reservation_id=r.id;
select is((select count(*) from missed_original where target_id is not null),3::bigint,
  'all missed bounded reservations already have their own planned checkout target');
select is(private.reservation_auto_checkout_review_required(pg_temp.arrival_id(26),clock_timestamp()),true,
  'expired day use without actual arrival requires review before automatic checkout');
select is((select transition_review->>'checkoutReasonCode'
  from public.get_reservation_detail_with_review(pg_temp.arrival_id(1),pg_temp.arrival_id(201),pg_temp.arrival_id(26))),
  'DAY_USE_ACTUAL_ARRIVAL_REQUIRED','detail distinguishes an expired unused day use from ordinary checkout');
select is(private.reservation_auto_checkout_review_required(pg_temp.arrival_id(27),clock_timestamp()),false,
  'the existing standard no-show catch-up remains allowed without actual arrival');
select is(private.reservation_auto_checkout_review_required(pg_temp.arrival_id(28),clock_timestamp()),false,
  'the existing bounded long-stay no-show catch-up remains allowed without actual arrival');

create function pg_temp.missed_day_use_state() returns jsonb language sql stable as $$
  select jsonb_build_object(
    'reservation',(select to_jsonb(r) from public.reservations r where r.id=pg_temp.arrival_id(26)),
    'stay',(select to_jsonb(st) from private.reservation_stays st where st.reservation_id=pg_temp.arrival_id(26)),
    'segments',(select jsonb_agg(to_jsonb(s) order by s.id) from private.stay_room_segments s
      where s.source_reservation_id=pg_temp.arrival_id(26)),
    'preparation',(select to_jsonb(o) from public.preparation_obligations o where o.reservation_id=pg_temp.arrival_id(26)),
    'obligation',(select to_jsonb(o) from public.checkout_cleaning_obligations o where o.reservation_id=pg_temp.arrival_id(26)),
    'targets',(select jsonb_agg(to_jsonb(t) order by t.id) from public.cleaning_targets t
      where t.reservation_id=pg_temp.arrival_id(26)),
    'occupancy',(select jsonb_agg(to_jsonb(e) order by e.id) from public.room_occupancy_events e
      where e.reservation_id=pg_temp.arrival_id(26)),
    'audit',(select jsonb_agg(to_jsonb(e) order by e.id) from public.audit_events e
      where e.entity_id=pg_temp.arrival_id(26)))
$$;
create temp table missed_preserved as select pg_temp.missed_day_use_state() value;
insert into arrival_runs(label,as_of) values('missed',clock_timestamp());
update arrival_runs set response=public.process_due_reservation_transitions(pg_temp.arrival_id(1),as_of,
  'arrival-review-missed',repeat('2',64)) where label='missed';
select is((select (response->>'blocked_checkout_count')::integer from arrival_runs where label='missed'),1,
  'the unentered day-use departure is counted as held instead of silently materialized');
select is(pg_temp.missed_day_use_state(),(select value from missed_preserved),
  'expired day use preserves the full unentered reservation, canonical stay, planned target and audit');
select ok(exists(select 1 from missed_original b join public.reservations r on r.id=b.reservation_id
  join public.checkout_cleaning_obligations o on o.id=b.obligation_id
  join public.cleaning_targets t on t.id=b.target_id
  where b.n=6 and r.status='active' and r.actual_check_in_at is null and r.actual_checkout_at is null
    and o.status='private' and o.current_cleaning_target_id is null
    and o.planned_cleaning_target_id=t.id and t.status='unassigned'
    and not exists(select 1 from public.cleaning_attempts a where a.cleaning_target_id=t.id)),
  'missed day use keeps its one private plan and creates no execution attempt');
select is((select count(*) from missed_original b join public.reservations r on r.id=b.reservation_id
  join public.checkout_cleaning_obligations o on o.id=b.obligation_id
  where b.n in(7,8) and r.status='checked_out' and r.actual_check_in_at is null
    and r.actual_checkout_at=b.ends_at and o.status='materialized'
    and o.planned_cleaning_target_id=b.target_id and o.current_cleaning_target_id=b.target_id),2::bigint,
  'standard and bounded long-stay no-shows retain legacy closure without inventing check-in');
select is(public.process_due_reservation_transitions(pg_temp.arrival_id(1),
  (select as_of from arrival_runs where label='missed'),'arrival-review-missed',repeat('2',64)),
  (select response from arrival_runs where label='missed'),'missed-day-use retry replays the exact scheduler receipt');
insert into arrival_runs(label,as_of) values('missed-retry',clock_timestamp());
update arrival_runs set response=public.process_due_reservation_transitions(pg_temp.arrival_id(1),as_of,
  'arrival-review-missed-new-key',repeat('3',64)) where label='missed-retry';
select is((select (response->>'blocked_checkout_count')::integer from arrival_runs where label='missed-retry'),1,
  'a later new-key scheduler retry keeps the missed day-use departure held');
select is(pg_temp.missed_day_use_state(),(select value from missed_preserved),
  'same-key and new-key retries preserve the original day-use target and all related records');
select is((select count(*) from public.cleaning_targets t join missed_original b on b.reservation_id=t.reservation_id),
  3::bigint,'retries create no extra cleaning target for any missed reservation type');

-- #682 remains the normal resolution for a confirmed unused booking, including
-- after both scheduled endpoints passed. Preserve the creation and plan history.
create temp table missed_cancelled as
select public.cancel_reservation(pg_temp.arrival_id(1),b.reservation_id,b.version,
  'GUEST_CANCELLED','arrival-review-missed-cancel',repeat('4',64)) response
from missed_original b where b.n=6;
select is(public.cancel_reservation(pg_temp.arrival_id(1),b.reservation_id,b.version,
  'GUEST_CANCELLED','arrival-review-missed-cancel',repeat('4',64)),
  (select response from missed_cancelled),'cancellation retry replays with the pre-cancellation version')
from missed_original b where b.n=6;
select ok(exists(select 1 from missed_original b join public.reservations r on r.id=b.reservation_id
  join public.checkout_cleaning_obligations o on o.id=b.obligation_id
  join public.preparation_obligations po on po.reservation_id=r.id
  join public.cleaning_targets t on t.id=b.target_id
  join private.reservation_stays st on st.id=b.stay_id
  where b.n=6 and r.status='cancelled' and r.version=b.version+1
    and r.actual_check_in_at is null and r.actual_checkout_at is null
    and r.check_in_at=b.starts_at and r.check_out_at=b.ends_at
    and o.status='cancelled' and o.planned_cleaning_target_id=t.id and o.current_cleaning_target_id is null
    and t.status='cancelled' and po.status='cancelled' and st.status='cancelled'
    and not exists(select 1 from private.stay_room_segments s where s.stay_id=st.id and s.retired_at is null)
    and not exists(select 1 from public.cleaning_attempts a where a.cleaning_target_id=t.id)),
  'normal cancellation closes the unused day use and soft-cancels the original target without fictional work');
select is((select count(*) from public.audit_events e where e.entity_id=pg_temp.arrival_id(26)
  and e.event_type='reservation.cancelled' and e.actor_profile_id=pg_temp.arrival_id(1)
  and e.reason_code='GUEST_CANCELLED' and e.before_state->>'status'='active'
  and e.after_state->>'status'='cancelled'),1::bigint,
  'unused day-use cancellation appends one attributed audit transition');
select is((select count(*) from public.audit_events e where e.entity_id=pg_temp.arrival_id(26)
  and e.event_type='reservation.created'),1::bigint,'the original reservation creation audit is retained');
select public.process_due_reservation_transitions(pg_temp.arrival_id(1),clock_timestamp(),
  'arrival-review-missed-after-cancel',repeat('5',64));
select is((select count(*) from public.room_occupancy_events e where e.reservation_id=pg_temp.arrival_id(26)
  and e.event_type in('scheduled_check_in','scheduled_checkout','manual_checkout')),0::bigint,
  'scheduler after cancellation cannot invent a day-use check-in or checkout');
select is((select count(*) from public.cleaning_targets where reservation_id=pg_temp.arrival_id(26)),1::bigint,
  'the cancelled day-use plan retains one stable target identity after another scheduler retry');
select is((select count(*) from generate_series(26,28) n
  cross join lateral public.get_reservation_detail_with_review(
    pg_temp.arrival_id(1),pg_temp.arrival_id(201),pg_temp.arrival_id(n)) d
  where d.transition_review='{"checkInReasonCodes":[],"checkoutReasonCode":null}'::jsonb),
  3::bigint,'cancelled and checked-out reservations do not retain automatic review prompts');

set constraints all immediate;
select * from finish();
rollback;
