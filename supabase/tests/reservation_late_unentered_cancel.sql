-- #682. Exercise actual reservation commands in the release's isolated DB.
begin;
\ir room_pin_fixture.psql
select no_plan();

create function pg_temp.cid(n integer) returns uuid language sql immutable as $$
  select ('b6820000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id) values (pg_temp.cid(101)),(pg_temp.cid(102));
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,login_id,
  login_id_normalized,login_sequence,role,status,must_change_password)
values (pg_temp.cid(1),pg_temp.cid(101),'취소 관리자','취소 관리자','cancel-admin','cancel-admin',0,'admin','active',false),
  (pg_temp.cid(2),pg_temp.cid(102),'취소 메이드','취소 메이드','cancel-maid','cancel-maid',0,'maid','active',false);

create temporary table bookings as
with day as (select (transaction_timestamp() at time zone 'Asia/Seoul')::date kst)
select n,pg_temp.cid(10+n) room_id,pg_temp.cid(20+n) reservation_id,
  ((day.kst + offset_days + arrival_time) at time zone 'Asia/Seoul') starts_at,
  ((day.kst + 4 + time '11:00') at time zone 'Asia/Seoul') ends_at
from day cross join (values
  (1,0,time '00:00'), (2,-1,time '16:00'), (3,1,time '16:00'), (4,-1,time '16:00')
) cases(n,offset_days,arrival_time);
insert into public.rooms(id,room_number,room_type_id,elevator_zone,data_status)
select b.room_id,(9680+b.n)::text,t.id,'A','verified'
from bookings b cross join public.room_types t where t.code='premium';
select pg_temp.install_room_pin_fixture(b.room_id,pg_temp.cid(1)) from bookings b;
insert into public.room_pin_sync_events(room_id,sync_status,pin_version,reason_code,actor_profile_id,effective_at)
select b.room_id,'verified',1,'SYNTHETIC_FIXTURE',pg_temp.cid(1),clock_timestamp() from bookings b;
insert into public.cleaning_template_versions(room_type_id,cleaning_kind,version,status,duration_minutes,
  photo_slots,published_at,created_by)
select id,'checkout',682,'published',null,private.flat_cleaning_photo_slots(),clock_timestamp(),pg_temp.cid(1)
from public.room_types where code='premium';

select public.create_reservation_v2(pg_temp.cid(1),b.reservation_id,b.room_id,'standard',
  b.starts_at,b.ends_at,2,null,r.state_version,'late-cancel-create-'||b.n,repeat('a',64))
from bookings b join public.rooms r on r.id=b.room_id;
create temporary table original as
select b.*,r.version,o.planned_cleaning_target_id target_id,st.id stay_id
from bookings b join public.reservations r on r.id=b.reservation_id
join public.checkout_cleaning_obligations o on o.reservation_id=r.id
join private.reservation_stays st on st.reservation_id=r.id;
select is((select count(*)::int from original where target_id is not null),4,
  'standard reservations all have a real checkout plan before cancellation');

create function pg_temp.cancel(n integer,actor integer,version_delta integer,k text,h text default 'b')
returns jsonb language sql as $$
  select public.cancel_reservation(pg_temp.cid(actor),b.reservation_id,b.version+version_delta,
    'GUEST_CANCELLED',k,repeat(h,64)) from original b where b.n=$1
$$;
select throws_ok($$select pg_temp.cancel(1,2,0,'late-cancel-maid')$$,'42501','ADMIN_REQUIRED',
  'a maid cannot cancel an unentered booking even after its scheduled time');
select throws_ok($$select pg_temp.cancel(1,1,-1,'late-cancel-stale')$$,'40001','STALE_VERSION',
  'a stale administrator version is rejected on the same late booking');
select is((select count(*)::int from public.audit_events where entity_id=pg_temp.cid(21)
  and event_type='reservation.cancelled'),0,'rejected requests do not write cancellation audit');

create temporary table receipts as
select o.n,pg_temp.cancel(o.n,1,0,'late-cancel-ok-'||o.n) receipt from original o where n in (1,2,3);
select is((select count(*)::int from receipts where receipt->>'status'='cancelled'),3,
  'midnight today, yesterday and future unentered bookings all return a cancellation');
select is(pg_temp.cancel(1,1,0,'late-cancel-ok-1'),(select receipt from receipts where n=1),
  'a repeated request with the pre-cancellation version returns its original receipt');
select throws_ok($$select pg_temp.cancel(1,1,0,'late-cancel-ok-1','f')$$,'23505','IDEMPOTENCY_KEY_REUSED',
  'an existing successful key cannot be reused with different input');
select is((select count(*)::int from original b join public.reservations r on r.id=b.reservation_id
    join public.preparation_obligations po on po.reservation_id=r.id
    join public.checkout_cleaning_obligations co on co.reservation_id=r.id
    join public.cleaning_targets t on t.id=b.target_id
    join private.reservation_stays st on st.id=b.stay_id
    where b.n in (1,2,3) and r.status='cancelled' and r.version=b.version+1 and r.cancelled_at is not null
      and r.updated_by=pg_temp.cid(1) and r.check_in_at=b.starts_at and r.check_out_at=b.ends_at
      and r.actual_check_in_at is null and r.actual_checkout_at is null and st.status='cancelled'
      and not exists(select 1 from private.stay_room_segments seg where seg.stay_id=st.id and seg.retired_at is null)
      and po.status='cancelled' and co.status='cancelled' and t.status='cancelled'
      and not exists(select 1 from public.cleaning_attempts a where a.cleaning_target_id=b.target_id)),3,
  'cancellation preserves planned times and soft-cancels the stay and its original checkout plan without fake work');
select is((select count(*)::int from original b where b.n in (1,2,3)
    and (select count(*) from public.audit_events e where e.entity_id=b.reservation_id
      and e.event_type='reservation.cancelled' and e.actor_profile_id=pg_temp.cid(1)
      and e.reason_code='GUEST_CANCELLED' and e.before_state->>'status'='active'
      and e.after_state->>'status'='cancelled')=1
    and exists(select 1 from public.audit_events e where e.entity_id=b.reservation_id
      and e.event_type='reservation.created')),3,'each cancellation preserves creation history and appends one attributed transition');

-- Process the due arrivals twice. Cancellations won for bookings 1 and 2; the
-- ready fourth booking gives the other committed ordering without sleeps.
select public.process_due_reservation_transitions(pg_temp.cid(1),clock_timestamp(),
  'late-cancel-scheduler-1',repeat('c',64));
select public.process_due_reservation_transitions(pg_temp.cid(1),clock_timestamp(),
  'late-cancel-scheduler-2',repeat('d',64));
select is((select count(*)::int from public.room_occupancy_events e join original b on b.reservation_id=e.reservation_id
  where b.n in (1,2,3) and e.event_type in ('scheduled_check_in','scheduled_checkout','manual_checkout')),0,
  'processing due reservations after cancellation records no phantom check-in or checkout');
select ok(exists(select 1 from public.reservations r where r.id=pg_temp.cid(24)
  and r.status='active' and r.actual_check_in_at is not null and r.actual_checkout_at is null
  and (select count(*) from public.room_occupancy_events e where e.reservation_id=r.id
    and e.event_type='scheduled_check_in')=1),'the scheduler really checked in the remaining ready booking once');
create function pg_temp.cancel_current(k text) returns jsonb language sql as $$
  select public.cancel_reservation(pg_temp.cid(1),r.id,r.version,'GUEST_CANCELLED',k,repeat('e',64))
  from public.reservations r where r.id=pg_temp.cid(24)
$$;
select throws_ok($$select pg_temp.cancel_current('after-real-checkin')$$,'23514','RESERVATION_CANCELLATION_NOT_ALLOWED',
  'once actual check-in wins, even a fresh-version cancellation is rejected');
select public.manual_checkout_reservation(pg_temp.cid(1),r.id,r.version,'GUEST_LEFT_EARLY',clock_timestamp(),
  'late-cancel-actual-checkout',repeat('f',64)) from public.reservations r where r.id=pg_temp.cid(24);
select throws_ok($$select pg_temp.cancel_current('after-real-checkout')$$,'23514','RESERVATION_CANCELLATION_NOT_ALLOWED',
  'a checked-out reservation cannot subsequently be cancelled');
select ok(exists(select 1 from public.reservations r where r.id=pg_temp.cid(24) and r.status='checked_out'
    and r.actual_check_in_at is not null and r.actual_checkout_at is not null
    and not exists(select 1 from public.audit_events e where e.entity_id=r.id and e.event_type='reservation.cancelled')),
  'rejected cancellations preserve both actual times and the completed stay');

set constraints all immediate;
select * from finish();
rollback;
