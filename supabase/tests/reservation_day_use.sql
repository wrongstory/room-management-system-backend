-- Day-use public-command contract. Synthetic fixtures only; transaction rolls back.
-- Run in the isolated release DB after both day-use migrations, never on production.
begin;
\ir room_pin_fixture.psql
select no_plan();

create function pg_temp.duid(n integer) returns uuid language sql immutable as $$
  select ('d1210000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid
$$;
create temporary table day_use_clock as
select (transaction_timestamp() at time zone 'Asia/Seoul')::date+2 service_date;
create function pg_temp.du_time(t time,days integer default 0) returns timestamptz language sql stable as $$
  select (service_date+days+t) at time zone 'Asia/Seoul' from pg_temp.day_use_clock
$$;
insert into auth.users(id) values(pg_temp.duid(101));
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,login_id,
  login_id_normalized,login_sequence,role,status,must_change_password)
values(pg_temp.duid(1),pg_temp.duid(101),'대실 합성 관리자','대실 합성 관리자',
  'synthetic-day-use-admin','synthetic-day-use-admin',0,'admin','active',false);
insert into auth.sessions(id,user_id) values(pg_temp.duid(201),pg_temp.duid(101));
insert into public.rooms(id,room_number,room_type_id,elevator_zone,data_status)
select pg_temp.duid(n),(9710+n)::text,t.id,'A','verified'
from generate_series(10,13) n cross join public.room_types t where t.code='premium';
select pg_temp.install_room_pin_fixture(pg_temp.duid(n),pg_temp.duid(1)) from generate_series(10,13) n;
insert into public.room_pin_sync_events(room_id,sync_status,pin_version,reason_code,actor_profile_id,effective_at)
select pg_temp.duid(n),'verified',1,'SYNTHETIC_FIXTURE',pg_temp.duid(1),clock_timestamp()
from generate_series(10,13) n;
insert into public.cleaning_template_versions(room_type_id,cleaning_kind,version,status,duration_minutes,
  photo_slots,published_at,created_by)
select id,'checkout',121210,'published',null,private.flat_cleaning_photo_slots(),clock_timestamp(),pg_temp.duid(1)
from public.room_types where code='premium';

create function pg_temp.du_book(n integer,room_no integer,kind text,starts timestamptz,ends timestamptz)
returns jsonb language sql as $$
  select public.create_reservation_v2(pg_temp.duid(1),pg_temp.duid(n),pg_temp.duid(room_no),
    kind,starts,ends,2,null,r.state_version,'day-use-create-'||n,repeat('a',64))
  from public.rooms r where r.id=pg_temp.duid(room_no)
$$;
create function pg_temp.du_change(kind text,starts timestamptz,ends timestamptz,k text)
returns jsonb language sql as $$
  select public.change_reservation_v2(pg_temp.duid(1),r.id,r.room_id,kind,starts,ends,
    r.guest_count,'keep',null,r.version,'GUEST_REQUEST',k,repeat('b',64))
  from public.reservations r where r.id=pg_temp.duid(20)
$$;
create function pg_temp.du_bookable(starts timestamptz,ends timestamptz,kind text default 'day_use')
returns jsonb language sql as $$
  select candidate from jsonb_array_elements(public.preview_reservation_bookability(
    pg_temp.duid(1),starts,ends,null,null,null,kind)->'candidates') candidate
  where candidate->>'room_id'=pg_temp.duid(10)::text
$$;

select lives_ok($$select pg_temp.du_book(20,10,'day_use',pg_temp.du_time('12:00'),pg_temp.du_time('16:00'))$$,
  'a four-hour same-day reservation creates through the public v2 command');
create temporary table original_day_use as
select r.id,r.version,r.check_in_at,r.check_out_at,co.id obligation_id,co.planned_cleaning_target_id target_id,st.id stay_id
from public.reservations r join public.checkout_cleaning_obligations co on co.reservation_id=r.id
join private.reservation_stays st on st.reservation_id=r.id where r.id=pg_temp.duid(20);
select ok(exists(select 1 from original_day_use o join public.cleaning_targets t on t.id=o.target_id
  where t.reservation_id=o.id and t.cleaning_kind='checkout' and t.status='unassigned'),
  'day-use registration creates one identified checkout plan without actual cleaning');
select lives_ok($$select pg_temp.du_change('day_use',pg_temp.du_time('12:05'),pg_temp.du_time('16:05'),'day-use-change-four-hours')$$,
  'a four-hour interval can move within its KST date');
select is((select count(*)::integer from public.reservation_schedule_revisions where reservation_id=pg_temp.duid(20)),2,
  'changing a day-use interval appends its schedule revision');
select ok(exists(select 1 from public.reservation_schedule_revisions rev join original_day_use o on o.id=rev.reservation_id
  where rev.version=o.version and rev.reservation_type='day_use' and rev.check_in_at=o.check_in_at and rev.check_out_at=o.check_out_at),
  'the original four-hour plan remains in immutable schedule history');
select is((select planned_cleaning_target_id from public.checkout_cleaning_obligations where reservation_id=pg_temp.duid(20)),
  (select target_id from original_day_use),'schedule change retains the same checkout target identity');
select ok((select actual_check_in_at is null and actual_checkout_at is null from public.reservations where id=pg_temp.duid(20)),
  'registration and editing never copy the planned interval into actual timestamps');

select throws_ok($$select pg_temp.du_book(90,11,'day_use',pg_temp.du_time('12:00'),null)$$,
  '22023','DAY_USE_RESERVATION_REQUIRES_END','day use always has a finite checkout plan');
select throws_ok($$select pg_temp.du_book(91,11,'day_use',pg_temp.du_time('12:00'),pg_temp.du_time('12:00'))$$,
  '22023','INVALID_RESERVATION_SCHEDULE','a zero-length interval is rejected');
select throws_ok($$select pg_temp.du_book(92,11,'day_use',pg_temp.du_time('12:00'),pg_temp.du_time('11:59'))$$,
  '22023','INVALID_RESERVATION_SCHEDULE','a reversed interval is rejected');
select throws_ok($$select pg_temp.du_book(93,11,'day_use',pg_temp.du_time('23:59'),pg_temp.du_time('00:01',1))$$,
  '22023','DAY_USE_DATE_MISMATCH','day use is same-date in Asia/Seoul, even across UTC offsets');
select throws_ok($$select pg_temp.du_change('standard',pg_temp.du_time('12:05'),pg_temp.du_time('16:05'),'day-use-type-change')$$,
  '23514','RESERVATION_TYPE_IMMUTABLE','editing does not relabel a day-use reservation as an overnight stay');
select lives_ok($$select pg_temp.du_book(23,11,'day_use',pg_temp.du_time('18:00'),pg_temp.du_time('18:01'))$$,
  'one-minute day use preserves existing timestamp precision without a fixed or minimum-hour product');
select lives_ok($$select pg_temp.du_book(26,11,'day_use',pg_temp.du_time('12:05'),pg_temp.du_time('16:05'))$$,
  'a separate four-hour booking exercises checkout at the scheduled deadline');
create temporary table scheduled_day_use_target as
select planned_cleaning_target_id target_id from public.checkout_cleaning_obligations where reservation_id=pg_temp.duid(26);
select lives_ok($$select public.preview_reservation_bookability(pg_temp.duid(1),
  pg_temp.du_time('00:30'),pg_temp.du_time('01:07'),null,null,null,'day_use')$$,
  'preview uses KST dates rather than UTC calendar dates and permits 37 minutes');
select throws_ok($$select pg_temp.du_book(94,12,'standard',pg_temp.du_time('12:00'),pg_temp.du_time('16:00'))$$,
  '22023','INVALID_RESERVATION_SCHEDULE','the existing standard overnight contract remains intact');
select lives_ok($$select pg_temp.du_book(24,12,'standard',pg_temp.du_time('20:00'),pg_temp.du_time('11:00',1))$$,
  'ordinary overnight registration still succeeds');
select lives_ok($$select pg_temp.du_book(25,13,'long_stay',pg_temp.du_time('20:00'),null)$$,
  'open-ended long-stay registration still succeeds');
select is((select count(*)::integer from public.cleaning_targets where reservation_id=pg_temp.duid(25)),0,
  'open-ended long stays still create no unnecessary checkout cleaning');

select is((pg_temp.du_bookable(pg_temp.du_time('15:00'),pg_temp.du_time('16:30'))->>'interval_bookable')::boolean,false,
  'an actual interval overlap is rejected by bookability');
select throws_ok($$select pg_temp.du_book(95,10,'day_use',pg_temp.du_time('15:00'),pg_temp.du_time('16:30'))$$,
  '23P01','RESERVATION_OVERLAP','the database exclusion contract rejects overlapping day use');
select is((pg_temp.du_bookable(pg_temp.du_time('16:05'),pg_temp.du_time('16:20'))->>'interval_bookable')::boolean,true,
  'adjacent half-open intervals do not overlap; actual admission still requires readiness');
select lives_ok($$select pg_temp.du_book(21,10,'day_use',pg_temp.du_time('17:00'),pg_temp.du_time('18:00'))$$,
  'a second independent use interval can be booked in the same room on the same day');
select lives_ok($$select pg_temp.du_book(22,10,'standard',pg_temp.du_time('19:00'),pg_temp.du_time('11:00',1))$$,
  'the same room can then have an ordinary overnight reservation');
select is((select count(distinct co.planned_cleaning_target_id)::integer from public.checkout_cleaning_obligations co
  where co.reservation_id in(pg_temp.duid(20),pg_temp.duid(21),pg_temp.duid(22))),3,
  'each reservation owns a distinct checkout target despite a shared room and date');
select is((select due_at from public.checkout_cleaning_obligations where reservation_id=pg_temp.duid(20)),
  pg_temp.du_time('16:30'),'the preceding checkout keeps the existing 30-minute preparation deadline');
select is(jsonb_array_length(public.list_reservations_page(pg_temp.duid(1),pg_temp.du_time('00:00'),
  pg_temp.du_time('00:00',1),pg_temp.duid(10))->'reservations'),3,
  'a same-day interval query returns all rounds, including both day-use reservations');
select ok((select display_reservation_id=pg_temp.duid(20)
    and not detail_condition_codes&&array['EARLY_CHECK_IN','LATE_CHECK_OUT']
  from public.get_room_board_projection(pg_temp.duid(1),pg_temp.duid(201),
    (select service_date from day_use_clock),pg_temp.duid(10))),
  'day-use times are not classified as ordinary overnight early arrival or late checkout');

select is((select initial_readiness_status from private.room_cleanliness_state(pg_temp.duid(10),pg_temp.du_time('12:05'))),
  'FIRST_USE_READY','a verified never-used fixture remains first-use ready despite its future planned cleanings');
select public.process_due_reservation_transitions(pg_temp.duid(1),pg_temp.du_time('12:05'),
  'day-use-check-in',repeat('c',64));
select is((select actual_check_in_at from public.reservations where id=pg_temp.duid(20)),pg_temp.du_time('12:05'),
  'the first ready day-use booking enters through the ordinary admission gate');
create temporary table day_use_checkout_receipt as
select r.version expected_version,public.manual_checkout_reservation(pg_temp.duid(1),r.id,r.version,
  'GUEST_LEFT_EARLY',pg_temp.du_time('16:04'),'day-use-manual-checkout',repeat('d',64)) response
from public.reservations r where r.id=pg_temp.duid(20);
select is((select public.manual_checkout_reservation(pg_temp.duid(1),pg_temp.duid(20),expected_version,
    'GUEST_LEFT_EARLY',pg_temp.du_time('16:04'),'day-use-manual-checkout',repeat('d',64))
  from day_use_checkout_receipt),(select response from day_use_checkout_receipt),
  'checkout retry returns its original receipt even with the original version');
select public.process_due_reservation_transitions(pg_temp.duid(1),pg_temp.du_time('16:05'),
  'day-use-due-after-manual',repeat('e',64));
select public.process_due_reservation_transitions(pg_temp.duid(1),pg_temp.du_time('16:05'),
  'day-use-due-after-manual-again',repeat('f',64));
select ok(exists(select 1 from public.reservations r
  join public.checkout_cleaning_obligations co on co.reservation_id=r.id
  where r.id=pg_temp.duid(26) and r.status='checked_out'
    and r.actual_check_in_at=pg_temp.du_time('12:05') and r.actual_checkout_at=pg_temp.du_time('16:05')
    and r.actual_checkout_at-r.actual_check_in_at=interval '4 hours'
    and co.planned_cleaning_target_id=(select target_id from scheduled_day_use_target)
    and co.current_cleaning_target_id=(select target_id from scheduled_day_use_target)
    and (select count(*) from public.cleaning_targets t where t.reservation_id=r.id and t.cleaning_kind='checkout')=1),
  'a complete four-hour day-use stay activates its original checkout target once at the scheduled deadline');
select ok(exists(select 1 from public.reservations r join original_day_use o on o.id=r.id
  join private.reservation_stays st on st.id=o.stay_id
  where r.status='checked_out' and r.check_in_at=pg_temp.du_time('12:05') and r.check_out_at=pg_temp.du_time('16:05')
    and r.actual_check_in_at=pg_temp.du_time('12:05') and r.actual_checkout_at=pg_temp.du_time('16:04')
    and st.actual_checkout_at=r.actual_checkout_at and st.scheduled_check_out_at=r.check_out_at),
  'manual checkout preserves the scheduled interval and distinct actual stay facts');
select ok(exists(select 1 from original_day_use o
  join public.checkout_cleaning_obligations co on co.id=o.obligation_id
  join public.cleaning_targets t on t.id=o.target_id
  where co.planned_cleaning_target_id=o.target_id and co.current_cleaning_target_id=o.target_id
    and co.status='materialized' and t.available_from=pg_temp.du_time('16:04')
    and (select count(*) from public.cleaning_targets same_booking
      where same_booking.reservation_id=o.id and same_booking.cleaning_kind='checkout')=1),
  'manual checkout and scheduler retries activate the existing target exactly once');
select is((select count(*)::integer from public.room_occupancy_events where reservation_id=pg_temp.duid(20)
  and event_type in('manual_checkout','scheduled_checkout')),1,
  'checkout retry and a later scheduled deadline do not create a second checkout event');
select public.process_due_reservation_transitions(pg_temp.duid(1),pg_temp.du_time('17:00'),
  'day-use-next-stay-blocked',repeat('1',64));
select ok((select actual_check_in_at is null from public.reservations where id=pg_temp.duid(21)),
  'the next guest cannot enter while the prior checkout cleaning remains unapproved');
select is((select count(*)::integer from public.inspection_decisions i join public.cleaning_submissions s on s.id=i.submission_id
  join public.cleaning_attempts a on a.id=s.cleaning_attempt_id where a.cleaning_target_id=(select target_id from original_day_use)),0,
  'registration, checkout, and scheduler processing do not invent an inspection approval');

set constraints all immediate;
select * from finish();
rollback;
