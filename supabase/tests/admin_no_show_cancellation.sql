-- Synthetic #720 cases, executed only by an approved integration run.
begin;
\ir room_pin_fixture.psql
select no_plan();
create function pg_temp.ns(n integer) returns uuid language sql immutable as $$
  select ('d7200000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id) select pg_temp.ns(100+n) from generate_series(1,3)n;
insert into auth.sessions(id,user_id) select pg_temp.ns(200+n),pg_temp.ns(100+n) from generate_series(1,3)n;
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,login_id,login_id_normalized,
  login_sequence,role,status,must_change_password)
select pg_temp.ns(n),pg_temp.ns(100+n),'no-show-'||n,'no-show-'||n,'no-show-'||n,'no-show-'||n,0,
  case when n=1 then 'admin' else 'maid' end::public.app_role,'active',false from generate_series(1,3)n;
insert into public.rooms(id,room_number,room_type_id,elevator_zone,data_status)
select pg_temp.ns(10+n),(9750+n)::text,rt.id,'A','verified' from generate_series(1,4)n
  cross join public.room_types rt where rt.code='standard';
insert into public.cleaning_template_versions(room_type_id,cleaning_kind,version,status,duration_minutes,
  photo_slots,published_at,created_by)
select id,'checkout',720,'published',60,private.flat_cleaning_photo_slots(),clock_timestamp(),pg_temp.ns(1)
from public.room_types where code='standard';
select pg_temp.install_room_pin_fixture(pg_temp.ns(10+n),pg_temp.ns(1)) from generate_series(1,4)n;
insert into public.room_pin_sync_events(room_id,sync_status,pin_version,reason_code,actor_profile_id,effective_at)
select pg_temp.ns(10+n),'verified',1,'SYNTHETIC_FIXTURE',pg_temp.ns(1),clock_timestamp() from generate_series(1,4)n;

-- An overnight checkout followed by day use in the same room. The other
-- rooms exercise a scheduled attempt, work in progress and field completion.
select public.create_reservation_v2(pg_temp.ns(1),pg_temp.ns(30+n),r.id,'standard',
  '2025-06-06 16:00+09','2025-06-07 11:00+09',2,null,r.state_version,'no-show-book-'||n,repeat('a',64))
from generate_series(1,4)n join public.rooms r on r.id=pg_temp.ns(10+n);
select public.create_reservation_v2(pg_temp.ns(1),pg_temp.ns(35),r.id,'day_use',
  '2025-06-07 12:00+09','2025-06-07 16:00+09',2,null,r.state_version,'no-show-day-use',repeat('b',64))
from public.rooms r where r.id=pg_temp.ns(11);
select public.process_due_reservation_transitions(pg_temp.ns(1),'2025-06-07 17:00+09',
  'no-show-checkouts',repeat('c',64));
create temp table ns_cases as
  select n,o.room_id,o.reservation_id,o.current_cleaning_target_id as target_id,
    o.status as obligation_status,o.planned_cleaning_target_id as planned_target_id,
    pg_temp.ns(40+n) assignment_id,case when n between 2 and 4 then pg_temp.ns(50+n) end attempt_id
  from generate_series(1,5)n join public.checkout_cleaning_obligations o on o.reservation_id=pg_temp.ns(30+n);
select is((select count(*)::int from ns_cases where n<=4 and obligation_status='materialized'
  and target_id=planned_target_id),4,'only the four standard stays materialize their checkout duties');
select ok(exists(select 1 from ns_cases c join public.cleaning_targets t on t.id=c.planned_target_id
  join public.reservations r on r.id=c.reservation_id where c.n=5 and c.obligation_status='private'
    and c.target_id is null and t.reservation_id=r.id and r.actual_check_in_at is null and r.actual_checkout_at is null),
  'day use awaits admission and retains its private, unmaterialized checkout plan');
update public.cleaning_targets t set assignment_version=assignment_version+1,status='notified'
  from ns_cases c where t.id=c.target_id and c.n<=4;
alter table ns_cases add column revision bigint;
update ns_cases c set revision=t.assignment_version from public.cleaning_targets t where t.id=c.target_id;
insert into public.cleaning_assignments(id,cleaning_target_id,maid_profile_id,sequence_number,revision,notified_at,changed_by)
select assignment_id,target_id,pg_temp.ns(2),n,revision,clock_timestamp(),pg_temp.ns(1)
from ns_cases where n<=4;
select private.emit_notification_v1('assignment.commit_notified',pg_temp.ns(1),pg_temp.ns(2),
  'cleaning_assignment',assignment_id::text,'합성 배정','합성 배정 확인',room_id,target_id,target_id,clock_timestamp())
from ns_cases where n<=4;
insert into public.cleaning_attempts(id,cleaning_target_id,assignment_id,maid_profile_id,attempt_number,
  assignment_revision,status,template_snapshot,room_snapshot)
select c.attempt_id,c.target_id,c.assignment_id,pg_temp.ns(2),1,c.revision,'scheduled',
  t.template_snapshot,jsonb_build_object('roomId',c.room_id) from ns_cases c
  join public.cleaning_targets t on t.id=c.target_id where c.attempt_id is not null;
insert into public.room_pin_access_leases(room_id,reservation_id,cleaning_target_id,assignment_id,attempt_id,
  pin_version,issued_to,issued_at,expires_at,revealed_at)
select room_id,reservation_id,target_id,assignment_id,attempt_id,1,pg_temp.ns(2),
  transaction_timestamp(),transaction_timestamp()+interval '15 seconds',transaction_timestamp()
from ns_cases where n=2;

create function pg_temp.hint(i integer,who integer default 1) returns jsonb language sql stable as $$
  select public.get_assignment_card_hydration(pg_temp.ns(who),pg_temp.ns(200+who),array[assignment_id],
    case when who=1 then 'admin' else 'maid' end)#>'{targets,rows,0,noShowCancellation}'
  from ns_cases where n=i
$$;
create function pg_temp.cancel_ns(i integer,ver bigint,who integer default 1,k text default 'no-show-cancel-',
  hash text default repeat('d',64)) returns jsonb language sql as $$
  select public.cancel_no_show_cleaning_assignment(pg_temp.ns(who),pg_temp.ns(200+who),target_id,
    assignment_id,revision,attempt_id,ver,k||i,hash) from ns_cases where n=i
$$;
select ok(not has_function_privilege('authenticated',
  'public.cancel_no_show_cleaning_assignment(uuid,uuid,uuid,uuid,bigint,uuid,bigint,text,text)','execute')
  and not has_function_privilege('service_role','private.no_show_assignment_candidate(uuid,uuid[],timestamptz)','execute'),
  'only the service command is callable and the private hint cannot be queried directly');
select is(pg_temp.hint(1),jsonb_build_object('assignmentId',pg_temp.ns(41),'attemptId',null,'executionVersion',null),
  'no attempt yet is represented by a pair of explicit nulls');
select is(pg_temp.hint(3)->>'executionVersion','1','admin sees the scheduled execution version');
select is(pg_temp.hint(3,2),null::jsonb,'even the notified maid does not receive a direct cancel hint');
select throws_ok($$select pg_temp.cancel_ns(3,1,2)$$,'42501','ADMIN_REQUIRED','assigned maid cannot use an old client');
select throws_ok($$select pg_temp.cancel_ns(3,1,3)$$,'42501','ADMIN_REQUIRED','another maid cannot cancel it');
select throws_ok($$select pg_temp.cancel_ns(3,null)$$,'22023','ASSIGNMENT_NO_SHOW_INVALID','unpaired version rejected');
select throws_ok($$select public.cancel_no_show_cleaning_assignment(pg_temp.ns(1),pg_temp.ns(201),target_id,
  assignment_id,revision,null,null,'no-show-claim-empty',repeat('f',64)) from ns_cases where n=3$$,
  '40001','ASSIGNMENT_NO_SHOW_CONFLICT','attempt activation invalidates the no-attempt hint');

update public.cleaning_attempts set status='in_progress',execution_version=execution_version+1,started_at=clock_timestamp()
  where id in (pg_temp.ns(53),pg_temp.ns(54));
update public.cleaning_targets set status='in_progress' where id in (select target_id from ns_cases where n in (3,4));
update public.cleaning_attempts set status='field_completed',execution_version=execution_version+1,
  field_completed_at=statement_timestamp(),ended_at=statement_timestamp() where id=pg_temp.ns(54);
select is(pg_temp.hint(3)->>'executionVersion','2','after start admin sees the latest execution version');
select throws_ok($$select pg_temp.cancel_ns(3,1)$$,'40001','ASSIGNMENT_NO_SHOW_CONFLICT','start wins over stale cancel');
select is(pg_temp.hint(4),null::jsonb,'field completion is not a candidate');
select throws_ok($$select pg_temp.cancel_ns(4,3)$$,'40001','ASSIGNMENT_NO_SHOW_CONFLICT','completed work cannot be cancelled');
select public.request_assignment_cancellation(pg_temp.ns(2),target_id,assignment_id,revision,'OPERATIONAL_CHANGE',
  'no-show-request-help',repeat('5',64),null) from ns_cases where n=3;
select ok((select a.is_current and t.status='in_progress' and q.status='pending'
  from ns_cases c join public.cleaning_assignments a on a.id=c.assignment_id
  join public.cleaning_targets t on t.id=c.target_id join public.assignment_change_requests q on q.assignment_id=a.id
  where c.n=3),'maid request leaves work and responsibility intact');

create temp table ns_before as select
  (select jsonb_agg(to_jsonb(r) order by r.id) from public.reservations r) bookings,
  (select to_jsonb(t) from public.cleaning_targets t join ns_cases c on c.planned_target_id=t.id where c.n=5) next_round,
  (select jsonb_agg(to_jsonb(e) order by e.id) from public.earnings e) earnings;
create temp table ns_results as select pg_temp.cancel_ns(3,2) as receipt;
select is((select receipt from ns_results),(select jsonb_build_object('status','cancelled','reasonCode','GUEST_NO_SHOW',
  'cleaningTargetId',target_id,'assignmentId',assignment_id,'attemptId',attempt_id) from ns_cases where n=3),
  'exact cancellation receipt');
select is(pg_temp.cancel_ns(3,2),(select receipt from ns_results),'lost response returns the identical receipt');
select throws_ok($$select pg_temp.cancel_ns(3,2,1,'no-show-cancel-',repeat('e',64))$$,
  '23505','IDEMPOTENCY_KEY_REUSED','mismatched replay fails');
select throws_ok($$select pg_temp.cancel_ns(3,2,1,'no-show-other-')$$,
  '40001','ASSIGNMENT_NO_SHOW_CONFLICT','a competing command cannot cancel the same work');
select is((select count(*)::int from public.audit_events where event_type='assignment.no_show_cancelled'
  and entity_id=pg_temp.ns(13)),1,'exactly one audit event');
select is((select count(*)::int from public.notifications where event_family='assignment.prestart_unassigned'
  and source_entity_id=pg_temp.ns(43)::text),1,'one notice to the previous assignee');
select ok((select q.status='superseded' and not exists(select 1 from public.notifications n
  where n.source_entity_id=q.id::text and n.requires_action and n.resolved_at is null)
  from public.assignment_change_requests q where q.assignment_id=pg_temp.ns(43)),
  'no outstanding assignment request or actionable notice remains');
select ok((select status='interrupted' and started_at is not null and field_completed_at is null and ended_at is not null
  from public.cleaning_attempts where id=pg_temp.ns(53)),'history shows interruption, never invented field completion');
select is(pg_temp.hint(3),null::jsonb,'no second cancel offered');
select ok(exists(select 1 from private.room_field_readiness_evidence(pg_temp.ns(13),clock_timestamp())
  where basis_audit_id is not null and confirmed_at is null),'an interrupted cleaning can be separately confirmed on site');
select is(pg_temp.cancel_ns(1,null)->>'status','cancelled','unstarted checkout without an attempt');
select is(pg_temp.cancel_ns(2,1)->>'status','cancelled','scheduled after PIN reveal');
-- Exercise both branches of the evidence check with a consumed prior
-- inspection. The public full-cycle test also derives this state from work.
select is((select count(*)::int from ns_cases c
  cross join lateral private.room_field_readiness_evidence_from_state(
    c.room_id,clock_timestamp(),'NOT_APPLICABLE',false,false) proof
  join public.audit_events e on e.id=proof.basis_audit_id
  where c.n in (1,2) and proof.confirmed_at is null and e.event_type='assignment.no_show_cancelled'
    and e.after_state->>'assignmentId'=c.assignment_id::text and e.after_state->>'cleaningTargetId'=c.target_id::text),
  2,'unstarted and scheduled cancellations supply exact evidence but no automatic field confirmation');
select is((select count(*)::int from ns_cases c
  cross join lateral private.room_field_readiness_evidence(c.room_id,clock_timestamp()) proof where c.n in (1,2)),
  0,'rooms with no prior work still use initial readiness instead of the field confirmation shortcut');
select ok((select revealed_at is not null and revoked_at is not null from public.room_pin_access_leases
  where assignment_id=pg_temp.ns(42)),'PIN history remains but access ends');
select ok(not exists(select 1 from private.room_pin_assignment_entitlements where assignment_id in
  (pg_temp.ns(41),pg_temp.ns(42),pg_temp.ns(43)) and ended_at is null),'no live assignment entitlement survives');
select ok((select count(*)=3 from public.checkout_cleaning_obligations o join ns_cases c on c.target_id=o.current_cleaning_target_id
  join public.cleaning_targets t on t.id=c.target_id where c.n<=3 and o.status='cancelled' and t.status='cancelled'),
  'only the exact duties are terminal');
select is((select jsonb_agg(to_jsonb(r) order by r.id) from public.reservations r),(select bookings from ns_before),
  'all reservations and actual checkout facts preserved');
select ok(exists(select 1 from ns_cases c join public.checkout_cleaning_obligations o on o.reservation_id=c.reservation_id
  join public.cleaning_targets t on t.id=o.planned_cleaning_target_id where c.n=5 and o.status='private'
    and o.current_cleaning_target_id is null and o.planned_cleaning_target_id=c.planned_target_id
    and to_jsonb(t)=(select next_round from ns_before)),'same room same day second checkout plan unchanged');
select is((select jsonb_agg(to_jsonb(e) order by e.id) from public.earnings e),(select earnings from ns_before),
  'no new earnings or changes to existing earnings');
delete from auth.sessions where id=pg_temp.ns(201);
select throws_ok($$select pg_temp.cancel_ns(3,2)$$,'42501','SESSION_REVOKED','receipt replay revalidates the admin session');
set constraints all immediate;
select * from finish();
rollback;
