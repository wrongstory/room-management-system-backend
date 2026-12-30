-- Two real-clock checkout/cleaning/admission rounds using public domain commands.
-- Synthetic fixture metadata only; no external provider calls or production data.
-- No future processing clock, rewritten actual time, fabricated inspection,
-- disabled trigger, or replaced production helper is used. Everything rolls back.
-- Reservation times have minute precision: wait for the next real minute before
-- admitting the next guest (normally at most one minute per transition).
begin;
\ir room_pin_fixture.psql
select no_plan();

create function pg_temp.cycle_id(n integer) returns uuid language sql immutable as $$
  select ('d1212000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.wait_real_clock(p_at timestamptz) returns void language plpgsql as $$
begin
  while clock_timestamp()<p_at loop
    perform pg_sleep(greatest(0,least(10,extract(epoch from p_at-clock_timestamp()))));
  end loop;
end;
$$;
-- A day-use booking needs a later minute on the same KST date. At the end of
-- the day, wait for actual midnight before beginning; never shift a DB clock.
do $$
declare local_at timestamp:=clock_timestamp() at time zone 'Asia/Seoul';
begin
  if local_at::time>=time '23:57' then
    perform pg_temp.wait_real_clock((local_at::date+1)::timestamp at time zone 'Asia/Seoul');
  end if;
end;
$$;
create temp table cycle_clock as select (clock_timestamp() at time zone 'Asia/Seoul')::date service_date;
insert into auth.users(id) values(pg_temp.cycle_id(101)),(pg_temp.cycle_id(102));
insert into auth.sessions(id,user_id) values
  (pg_temp.cycle_id(201),pg_temp.cycle_id(101)),(pg_temp.cycle_id(202),pg_temp.cycle_id(102));
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,login_id,
  login_id_normalized,login_sequence,role,status,must_change_password) values
  (pg_temp.cycle_id(1),pg_temp.cycle_id(101),'cycle-admin','cycle-admin','cycle-admin','cycle-admin',0,'admin','active',false),
  (pg_temp.cycle_id(2),pg_temp.cycle_id(102),'cycle-maid','cycle-maid','cycle-maid','cycle-maid',0,'maid','active',false);
insert into public.rooms(id,room_number,room_type_id,elevator_zone,data_status)
select pg_temp.cycle_id(10),'9821',id,'A','verified' from public.room_types where code='standard';
select pg_temp.install_room_pin_fixture(pg_temp.cycle_id(10),pg_temp.cycle_id(1));
insert into public.room_pin_sync_events(room_id,sync_status,pin_version,reason_code,actor_profile_id,effective_at)
values(pg_temp.cycle_id(10),'verified',1,'SYNTHETIC_FIXTURE',pg_temp.cycle_id(1),clock_timestamp());
insert into public.cleaning_template_versions(room_type_id,cleaning_kind,version,status,duration_minutes,
  photo_slots,published_at,created_by)
select id,'checkout',121212,'published',null,private.flat_cleaning_photo_slots(),clock_timestamp(),pg_temp.cycle_id(1)
  from public.room_types where code='standard';
insert into public.availability_versions(id,maid_profile_id,week_start,version,submitted_at)
select pg_temp.cycle_id(301),pg_temp.cycle_id(2),service_date-(extract(isodow from service_date)::integer-1),
  1,clock_timestamp() from cycle_clock;
insert into public.availability_days(availability_version_id,work_date,available)
select v.id,v.week_start+i,true from public.availability_versions v cross join generate_series(0,6) i
  where v.id=pg_temp.cycle_id(301);

create temp table cycle_rounds(
  label text primary key,reservation_id uuid,planned_in timestamptz,planned_out timestamptz,
  target_id uuid,assignment_id uuid,attempt_id uuid,submission_id uuid,decision_id uuid,earning_id uuid,
  checkout_at timestamptz,checkout_version bigint,checkout_response jsonb,approval_response jsonb
);
create function pg_temp.cycle_book(p_label text,p_number integer,p_kind text,p_in timestamptz,p_out timestamptz)
returns void language plpgsql as $$
declare target_id uuid;
begin
  perform public.create_reservation_v2(pg_temp.cycle_id(1),pg_temp.cycle_id(p_number),pg_temp.cycle_id(10),
    p_kind,p_in,p_out,2,null,(select state_version from public.rooms where id=pg_temp.cycle_id(10)),
    'cycle-book-'||p_label,repeat('a',64));
  select planned_cleaning_target_id into strict target_id from public.checkout_cleaning_obligations
    where reservation_id=pg_temp.cycle_id(p_number);
  insert into cycle_rounds(label,reservation_id,planned_in,planned_out,target_id)
    values(p_label,pg_temp.cycle_id(p_number),p_in,p_out,target_id);
end;
$$;
create function pg_temp.cycle_checkout(p_label text) returns jsonb language plpgsql as $$
declare r public.reservations; result jsonb; departed timestamptz:=clock_timestamp();
begin
  select reservation.* into strict r from public.reservations reservation
    join cycle_rounds c on c.reservation_id=reservation.id where c.label=p_label;
  result:=public.manual_checkout_reservation(pg_temp.cycle_id(1),r.id,r.version,
    'SYNTHETIC_ACTUAL_DEPARTURE',departed,'cycle-checkout-'||p_label,repeat('b',64));
  update cycle_rounds set checkout_at=departed,checkout_version=r.version,checkout_response=result where label=p_label;
  return result;
end;
$$;
create function pg_temp.cycle_assign(p_label text,p_sequence integer) returns void language plpgsql as $$
declare t public.cleaning_targets; a public.cleaning_attempts; result jsonb;
begin
  select target.* into strict t from public.cleaning_targets target
    join cycle_rounds c on c.target_id=target.id where c.label=p_label;
  result:=public.save_cleaning_assignment_draft(pg_temp.cycle_id(1),t.id,pg_temp.cycle_id(2),
    p_sequence,t.assignment_version,'cycle-draft-'||p_label,repeat('c',64));
  update cycle_rounds set assignment_id=(result->>'assignmentId')::uuid where label=p_label;
  select * into strict t from public.cleaning_targets where id=t.id;
  perform public.commit_and_notify_assignments(pg_temp.cycle_id(1),t.effective_service_date,
    public.get_assignment_commit_impact(pg_temp.cycle_id(1),t.effective_service_date)->>'impactFingerprint',
    jsonb_build_array(jsonb_build_object('cleaningTargetId',t.id,
      'expectedAssignmentVersion',t.assignment_version,'expectedAvailabilityVersion',1)),
    'cycle-notify-'||p_label,repeat('d',64));
  perform public.process_due_assignment_lifecycle(pg_temp.cycle_id(1),clock_timestamp(),
    'cycle-activate-'||p_label,repeat('e',64));
  select attempt.* into strict a from public.cleaning_attempts attempt
    where attempt.cleaning_target_id=t.id and attempt.status='scheduled';
  update cycle_rounds set attempt_id=a.id where label=p_label;
end;
$$;
create function pg_temp.cycle_assign_and_complete(p_label text,p_sequence integer) returns void language plpgsql as $$
declare a public.cleaning_attempts;
begin
  perform pg_temp.cycle_assign(p_label,p_sequence);
  select * into strict a from public.cleaning_attempts where id=(select attempt_id from cycle_rounds where label=p_label);
  perform public.start_cleaning_attempt_with_lease(pg_temp.cycle_id(2),pg_temp.cycle_id(202),a.id,
    a.execution_version,a.assignment_id,a.assignment_revision,'cycle-start-'||p_label,repeat('f',64));
  select * into strict a from public.cleaning_attempts where id=a.id;
  perform public.complete_cleaning_attempt_field_work(pg_temp.cycle_id(2),a.id,a.execution_version,
    a.assignment_id,a.assignment_revision,'cycle-field-complete-'||p_label,repeat('1',64));
end;
$$;

-- Only the external photo-provider acknowledgement is modelled with fixture
-- metadata, as in room_ready_correction.sql. Actual attempt, submission, review
-- and earning transitions still run through their unmodified public commands.
create function pg_temp.cycle_submit(p_label text,p_number integer) returns jsonb language plpgsql as $$
declare c cycle_rounds; a public.cleaning_attempts; photo uuid; result jsonb;
begin
  select * into strict c from cycle_rounds where label=p_label;
  select * into strict a from public.cleaning_attempts where id=c.attempt_id;
  photo:=private.record_validated_collection_photo(pg_temp.cycle_id(2),a.id,
    (select id from private.target_photo_slot_snapshots where cleaning_target_id=c.target_id and slot_key='cleaning-proof'),
    pg_temp.cycle_id(400+p_number),0,0,repeat(p_number::text,64),'image/jpeg',100,clock_timestamp());
  insert into private.photo_upload_operations(id,actor_profile_id,command_type,idempotency_key_digest,request_hash,
    cleaning_attempt_id,cleaning_target_id,assignment_id,assignment_revision,target_photo_slot_id,
    expected_photo_revision,sha256,mime_type,size_bytes,collection_item_id,expected_item_revision)
  select pg_temp.cycle_id(500+p_number),pg_temp.cycle_id(2),'photo.collection.upload',repeat(p_number::text,64),
    repeat(p_number::text,64),cleaning_attempt_id,cleaning_target_id,a.assignment_id,a.assignment_revision,
    target_photo_slot_id,0,sha256,mime_type,size_bytes,collection_item_id,0
    from private.attempt_photo_versions where id=photo;
  insert into private.photo_provider_objects(id,operation_id,provider_locator,uploaded_at,purge_after)
  select pg_temp.cycle_id(600+p_number),pg_temp.cycle_id(500+p_number),'cycle_synthetic_object_'||p_number,
    uploaded_at,purge_after from private.attempt_photo_versions where id=photo;
  insert into private.photo_upload_states(operation_id,cleaning_attempt_id,target_photo_slot_id,actor_profile_id,
    status,lease_version,revision)
  select pg_temp.cycle_id(500+p_number),cleaning_attempt_id,target_photo_slot_id,pg_temp.cycle_id(2),
    'provider_succeeded',0,1 from private.attempt_photo_versions where id=photo;
  insert into private.photo_upload_acceptances(operation_id,object_id,photo_version_id)
    values(pg_temp.cycle_id(500+p_number),pg_temp.cycle_id(600+p_number),photo);
  update private.photo_upload_states set status='accepted',revision=revision+1
    where operation_id=pg_temp.cycle_id(500+p_number);
  result:=public.create_cleaning_submission_with_session(pg_temp.cycle_id(2),pg_temp.cycle_id(202),
    a.id,pg_temp.cycle_id(700+p_number),0,0,'cycle-submit-'||p_label,repeat('2',64));
  update cycle_rounds set submission_id=(result->>'id')::uuid where label=p_label;
  return result;
end;
$$;
create function pg_temp.cycle_approve(p_label text) returns jsonb language plpgsql as $$
declare result jsonb;
begin
  result:=public.approve_cleaning_submission(pg_temp.cycle_id(1),
    (select submission_id from cycle_rounds where label=p_label),'QUALITY_OK',
    'cycle-approve-'||p_label,repeat('3',64));
  update cycle_rounds set decision_id=(result->>'decisionId')::uuid,earning_id=(result->>'earningId')::uuid,
    approval_response=result where label=p_label;
  return result;
end;
$$;
create function pg_temp.cycle_history(p_label text) returns jsonb language sql stable as $$
  select jsonb_build_object('target',to_jsonb(t),'assignment',to_jsonb(a),'attempt',to_jsonb(work),
    'submission',to_jsonb(s),'inspection',to_jsonb(d),'earning',to_jsonb(e))
  from cycle_rounds c join public.cleaning_targets t on t.id=c.target_id
    join public.cleaning_assignments a on a.id=c.assignment_id
    join public.cleaning_attempts work on work.id=c.attempt_id
    join public.cleaning_submissions s on s.id=c.submission_id
    join public.inspection_decisions d on d.id=c.decision_id
    join public.earnings e on e.id=c.earning_id where c.label=p_label
$$;

-- First stay: its scheduled interval is preserved even though actual departure
-- happens earlier. Both actual timestamps come from ordinary public commands.
select pg_temp.cycle_book('overnight',21,'standard',
  ((service_date-1)+time '16:00') at time zone 'Asia/Seoul',
  ((service_date+1)+time '11:00') at time zone 'Asia/Seoul') from cycle_clock;
select public.process_due_reservation_transitions(pg_temp.cycle_id(1),clock_timestamp(),
  'cycle-arrive-overnight',repeat('4',64));
select ok((select actual_check_in_at is not null and actual_checkout_at is null
  from public.reservations where id=pg_temp.cycle_id(21)),'first ready stay actually enters through the scheduler');
select pg_temp.cycle_checkout('overnight');
select ok((select o.current_cleaning_target_id=c.target_id and o.planned_cleaning_target_id=c.target_id
  and o.status='materialized' from cycle_rounds c join public.checkout_cleaning_obligations o on o.reservation_id=c.reservation_id
  where c.label='overnight'),'actual overnight departure activates the existing planned checkout target');
select pg_temp.cycle_assign_and_complete('overnight',1);
select is((select status::text from public.cleaning_attempts where id=(select attempt_id from cycle_rounds where label='overnight')),
  'field_completed','first round uses normal start and physical completion commands');
select is((select count(*) from public.earnings),0::bigint,'field completion alone earns no inspected cleaning fee');
select ok('CLEANING_REQUIRED'=any(private.room_block_reason_codes(pg_temp.cycle_id(10),clock_timestamp(),true,true)),
  'physical completion does not yet permit the next guest to enter');
select pg_temp.cycle_submit('overnight',1);
select ok('CLEANING_REQUIRED'=any(private.room_block_reason_codes(pg_temp.cycle_id(10),clock_timestamp(),true,true)),
  'submission without inspection still blocks the next arrival');
select pg_temp.cycle_approve('overnight');
select ok(not ('CLEANING_REQUIRED'=any(private.room_block_reason_codes(pg_temp.cycle_id(10),clock_timestamp(),true,true))),
  'genuine public inspection approval supplies the first readiness proof');
create temp table cycle_first_preserved as select pg_temp.cycle_history('overnight') value;

-- The next interval starts at the next real minute, after the prior departure.
-- Its end is later on the same KST date; the example does not fix a product duration.
select pg_temp.cycle_book('day-use',22,'day_use',date_trunc('minute',clock_timestamp())+interval '1 minute',
  (service_date+time '23:59') at time zone 'Asia/Seoul') from cycle_clock;
select pg_temp.wait_real_clock((select planned_in from cycle_rounds where label='day-use'));
select public.process_due_reservation_transitions(pg_temp.cycle_id(1),clock_timestamp(),
  'cycle-arrive-day-use',repeat('5',64));
select ok((select actual_check_in_at is not null and actual_checkout_at is null
  from public.reservations where id=pg_temp.cycle_id(22)),'day-use guest enters only after the first cleaning was approved');
select is((select approved_submission_id from private.preparation_proof_usages where reservation_id=pg_temp.cycle_id(22)),
  (select submission_id from cycle_rounds where label='overnight'),'day-use arrival consumes the exact first-round approved proof');
select pg_temp.cycle_checkout('day-use');
select ok((select o.current_cleaning_target_id=c.target_id and o.planned_cleaning_target_id=c.target_id and o.status='materialized'
  from cycle_rounds c join public.checkout_cleaning_obligations o on o.reservation_id=c.reservation_id
  where c.label='day-use'),'day-use actual departure activates its separate existing target');
select pg_temp.cycle_assign_and_complete('day-use',2);
select ok('CLEANING_REQUIRED'=any(private.room_block_reason_codes(pg_temp.cycle_id(10),clock_timestamp(),true,true)),
  'the earlier approval cannot prove cleanliness after a later guest used the room');
select pg_temp.cycle_submit('day-use',2);
select is((select count(*) from public.earnings),1::bigint,'second submission preserves the first fee and creates no unapproved second fee');
select pg_temp.cycle_approve('day-use');
select is(pg_temp.cycle_history('overnight'),(select value from cycle_first_preserved),
  'second cleaning preserves every first-round target, assignment, attempt, submission, inspection and earning row');

select pg_temp.cycle_book('next-overnight',23,'standard',date_trunc('minute',clock_timestamp())+interval '1 minute',
  ((service_date+1)+time '11:00') at time zone 'Asia/Seoul') from cycle_clock;
select pg_temp.wait_real_clock((select planned_in from cycle_rounds where label='next-overnight'));
select public.process_due_reservation_transitions(pg_temp.cycle_id(1),clock_timestamp(),
  'cycle-arrive-next-overnight',repeat('6',64));
select ok((select actual_check_in_at is not null and actual_checkout_at is null and status='active'
  from public.reservations where id=pg_temp.cycle_id(23)),'next overnight guest enters after the second genuine inspection');
select is((select approved_submission_id from private.preparation_proof_usages where reservation_id=pg_temp.cycle_id(23)),
  (select submission_id from cycle_rounds where label='day-use'),'next overnight arrival consumes the distinct second-round proof');

select ok((select count(*)=2 and count(distinct target_id)=2 and count(distinct assignment_id)=2
  and count(distinct attempt_id)=2 and count(distinct submission_id)=2 and count(distinct decision_id)=2
  and count(distinct earning_id)=2 from cycle_rounds where label in('overnight','day-use')),
  'both rounds retain distinct target, assignment, attempt, submission, inspection and earning identities');
select ok((select count(*)=2 and bool_and(t.effective_service_date=(select service_date from cycle_clock))
  from cycle_rounds c join public.cleaning_targets t on t.id=c.target_id where c.label in('overnight','day-use')),
  'both completed checkout cleanings belong to the same actual service date and room');
select ok((select count(*)=2 and bool_and(e.base_amount=t.fee_snapshot and e.maid_profile_id=pg_temp.cycle_id(2))
  from cycle_rounds c join public.earnings e on e.id=c.earning_id join public.cleaning_targets t on t.id=c.target_id),
  'each approved round creates its own earning using its immutable fee snapshot');
select ok((select bool_and(work.started_at>=r.actual_checkout_at
    and work.field_completed_at>=work.started_at and work.ended_at>=work.field_completed_at
    and s.submitted_at>=work.ended_at and d.decided_at>=s.submitted_at)
  from cycle_rounds c join public.reservations r on r.id=c.reservation_id
    join public.cleaning_attempts work on work.id=c.attempt_id
    join public.cleaning_submissions s on s.id=c.submission_id
    join public.inspection_decisions d on d.id=c.decision_id),
  'both rounds preserve actual departure, physical work, submission and approval chronology');
select ok((select later.actual_check_in_at>=first_review.decided_at
    and next_guest.actual_check_in_at>=second_review.decided_at
  from public.reservations later,public.reservations next_guest,
    public.inspection_decisions first_review,public.inspection_decisions second_review
  where later.id=pg_temp.cycle_id(22) and next_guest.id=pg_temp.cycle_id(23)
    and first_review.id=(select decision_id from cycle_rounds where label='overnight')
    and second_review.id=(select decision_id from cycle_rounds where label='day-use')),
  'each later guest actually enters after the preceding round was inspected');
select is((select sum(base_amount) from public.earnings where id in(select earning_id from cycle_rounds)),
  (select sum(t.fee_snapshot) from public.cleaning_targets t join cycle_rounds c on c.target_id=t.id
    where c.earning_id is not null),'maid earnings add both rounds without room/date deduplication');
select is((select count(distinct cleaning_target_id) from public.notifications where event_family='assignment.commit_notified'
  and cleaning_target_id in(select target_id from cycle_rounds where label in('overnight','day-use'))),
  2::bigint,'both assignment notifications remain separately attributable to their round');
select is((select count(*) from private.notification_delivery_outbox o join public.notifications n on n.id=o.notification_id
  where n.event_family='assignment.commit_notified' and n.cleaning_target_id in(select target_id from cycle_rounds)),
  2::bigint,'each round retains its separate assignment-delivery outbox history');
select ok((select bool_and(r.check_in_at=c.planned_in and r.check_out_at=c.planned_out)
  from public.reservations r join cycle_rounds c on c.reservation_id=r.id),
  'manual departure and cleaning never overwrite original reservation scheduled times');

-- Response loss and new scheduler ticks cannot create additional targets or pay.
select is(public.manual_checkout_reservation(pg_temp.cycle_id(1),reservation_id,checkout_version,
  'SYNTHETIC_ACTUAL_DEPARTURE',checkout_at,'cycle-checkout-'||label,repeat('b',64)),checkout_response,
  label||' checkout retry replays its exact receipt') from cycle_rounds where checkout_response is not null;
select is(public.approve_cleaning_submission(pg_temp.cycle_id(1),submission_id,'QUALITY_OK',
  'cycle-approve-'||label,repeat('3',64)),approval_response,label||' approval retry replays without another earning')
  from cycle_rounds where approval_response is not null;
select public.process_due_reservation_transitions(pg_temp.cycle_id(1),clock_timestamp(),
  'cycle-scheduler-retry',repeat('7',64));
select public.process_due_assignment_lifecycle(pg_temp.cycle_id(1),clock_timestamp(),
  'cycle-activation-retry',repeat('8',64));
select ok((select count(*)=3 and count(distinct reservation_id)=3 from public.cleaning_targets
  where reservation_id in(select reservation_id from cycle_rounds)),
  'three reservations retain exactly three planned targets after scheduler retries');
select is((select count(*) from public.cleaning_attempts where cleaning_target_id in(select target_id from cycle_rounds)),
  2::bigint,'retries create no duplicate attempt and no pre-checkout attempt for the next guest');
select is((select count(*) from public.earnings),2::bigint,'retries preserve exactly two earned cleaning fees');
select is(pg_temp.cycle_history('overnight'),(select value from cycle_first_preserved),
  'all later guest and retry commands preserve the complete first-round history');
-- An administrator cannot convert completed, paid work into a no-show.
select throws_ok($$select public.cancel_no_show_cleaning_assignment(
  pg_temp.cycle_id(1),pg_temp.cycle_id(201),c.target_id,c.assignment_id,t.assignment_version,
  c.attempt_id,x.execution_version,'cycle-reject-paid-cancel',repeat('d',64))
  from cycle_rounds c join public.cleaning_targets t on t.id=c.target_id
  join public.cleaning_attempts x on x.id=c.attempt_id where c.label='overnight'$$,
  '40001','ASSIGNMENT_NO_SHOW_CONFLICT','completed, paid work rejects a no-show even with fresh versions');
select is(pg_temp.cycle_history('overnight'),(select value from cycle_first_preserved),
  'failed no-show cancellation preserves the exact original earning, decision and submission');

-- A scheduler admission has consumed the day-use approval. Closing the next
-- checkout before start may allow a separate observation, never reuse that
-- approval or set the room ready from the no-show command itself.
create temp table cycle_second_preserved as select pg_temp.cycle_history('day-use') value;
select pg_temp.cycle_checkout('next-overnight');
select pg_temp.cycle_assign('next-overnight',3);
select is(public.cancel_no_show_cleaning_assignment(
  pg_temp.cycle_id(1),pg_temp.cycle_id(201),c.target_id,c.assignment_id,t.assignment_version,
  c.attempt_id,x.execution_version,'cycle-unused-no-show',repeat('b',64))->>'status','cancelled',
  'administrator cancels only the unstarted third round')
  from cycle_rounds c join public.cleaning_targets t on t.id=c.target_id
  join public.cleaning_attempts x on x.id=c.attempt_id where c.label='next-overnight';
select ok(resolution->>'fieldReadinessStatus'='NEEDS_CONFIRMATION'
  and resolution->>'initialReadinessStatus'='NOT_APPLICABLE'
  and (resolution->'allowedActions') ? 'CONFIRM_FIELD_READINESS'
  and (resolution->'readinessReasonCodes') ? 'CLEANING_REQUIRED',
  'consumed approval is not reused and a separate field confirmation is available')
  from public.get_room_readiness_resolution(pg_temp.cycle_id(1),pg_temp.cycle_id(201),pg_temp.cycle_id(10)) as r(resolution);
select throws_ok($$select public.confirm_room_field_readiness(pg_temp.cycle_id(2),pg_temp.cycle_id(202),
  id,state_version,true,'cycle-maid-confirm',repeat('c',64)) from public.rooms where id=pg_temp.cycle_id(10)$$,
  '42501','ADMIN_REQUIRED','maid cannot confirm room readiness after no-show');
select public.confirm_room_field_readiness(pg_temp.cycle_id(1),pg_temp.cycle_id(201),id,state_version,true,
  'cycle-admin-confirm',repeat('c',64)) from public.rooms where id=pg_temp.cycle_id(10);
select ok(resolution->>'fieldReadinessStatus'='CONFIRMED'
  and not ((resolution->'readinessReasonCodes') ? 'CLEANING_REQUIRED'),
  'only the subsequent administrator observation clears the cleaning reason')
  from public.get_room_readiness_resolution(pg_temp.cycle_id(1),pg_temp.cycle_id(201),pg_temp.cycle_id(10)) as r(resolution);
select ok(pg_temp.cycle_history('day-use')=(select value from cycle_second_preserved)
  and pg_temp.cycle_history('overnight')=(select value from cycle_first_preserved)
  and (select count(*)=2 from public.earnings) and (select count(*)=2 from public.inspection_decisions),
  'no-show and separate confirmation preserve both real approvals and both earnings');
set constraints all immediate;
select * from finish();
rollback;
