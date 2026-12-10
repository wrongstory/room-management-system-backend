-- Synthetic planning/notification regression. No production identifiers or media.
-- Execution requires the separately approved final DB validation run.
begin;
\ir room_pin_fixture.psql
select no_plan();

create function pg_temp.round_id(n integer) returns uuid language sql immutable as $$
  select ('d1012000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id) values(pg_temp.round_id(101)),(pg_temp.round_id(102));
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,login_id,
  login_id_normalized,login_sequence,role,status,must_change_password) values
  (pg_temp.round_id(1),pg_temp.round_id(101),'round-admin','round-admin','round-admin','round-admin',0,'admin','active',false),
  (pg_temp.round_id(2),pg_temp.round_id(102),'round-maid','round-maid','round-maid','round-maid',0,'maid','active',false);
insert into auth.sessions(id,user_id) values
  (pg_temp.round_id(401),pg_temp.round_id(101)),(pg_temp.round_id(402),pg_temp.round_id(102));
insert into public.cleaning_template_versions(room_type_id,cleaning_kind,version,status,duration_minutes,
  photo_slots,published_at,created_by)
select id,'checkout',1,'published',60,'[]',clock_timestamp(),pg_temp.round_id(1) from public.room_types;

create temp table checkout_rounds(label text primary key,reservation_id uuid,target_id uuid,
  room_id uuid,assignment_id uuid,result jsonb);
create function pg_temp.make_checkout_round(p_label text,p_number integer,p_type text,
  p_in timestamptz,p_out timestamptz) returns void language plpgsql as $$
declare room public.rooms; response jsonb; target_id uuid;
begin
  select * into strict room from public.rooms order by room_number limit 1;
  if not exists(select 1 from checkout_rounds) then
    insert into public.room_pin_sync_events(room_id,sync_status,pin_version,reason_code,actor_profile_id,effective_at)
      values(room.id,'verified',1,'TEST',pg_temp.round_id(1),clock_timestamp());
    perform pg_temp.install_room_pin_fixture(room.id,pg_temp.round_id(1),1);
  end if;
  response:=public.create_reservation_v2(pg_temp.round_id(1),pg_temp.round_id(p_number),room.id,
    p_type,p_in,p_out,2,null,room.state_version,'checkout-round-create-'||p_label,repeat('a',64));
  select o.planned_cleaning_target_id into strict target_id
    from public.checkout_cleaning_obligations o where o.reservation_id=pg_temp.round_id(p_number);
  insert into checkout_rounds values(p_label,pg_temp.round_id(p_number),target_id,room.id,null,response);
end;
$$;

select pg_temp.make_checkout_round('overnight',201,'standard','2038-06-06 16:00+09','2038-06-07 11:00+09');
create temp table original_round_schedule as
select s.id,s.reservation_schedule_snapshot from public.cleaning_target_schedule_revisions s
join checkout_rounds r on r.target_id=s.cleaning_target_id;
select pg_temp.make_checkout_round('day-use',202,'day_use','2038-06-07 12:00+09','2038-06-07 16:00+09');
select pg_temp.make_checkout_round('next-overnight',203,'standard','2038-06-07 18:00+09','2038-06-08 11:00+09');
select ok((select bool_and(s.reservation_schedule_snapshot is not distinct from original.reservation_schedule_snapshot)
  from original_round_schedule original join public.cleaning_target_schedule_revisions s on s.id=original.id),
  'adding day-use rounds never rewrites an earlier immutable cleaning schedule snapshot');
select is((select s.reservation_schedule_snapshot->>'isEarlyCheckIn'
  from public.cleaning_target_schedule_revisions s join checkout_rounds r on r.target_id=s.cleaning_target_id
  where r.label='overnight' order by s.revision desc limit 1),'false',
  'a new cleaning snapshot does not classify the next 12:00 day-use arrival as overnight early check-in');
select is((select s.reservation_schedule_snapshot->>'isLateCheckout'
  from public.cleaning_target_schedule_revisions s join checkout_rounds r on r.target_id=s.cleaning_target_id
  where r.label='day-use' order by s.revision desc limit 1),'false',
  'a new day-use cleaning snapshot does not classify 16:00 checkout as overnight late checkout');

select is((select count(distinct target_id) from checkout_rounds),3::bigint,
  'each reservation retains a distinct planned checkout target in the same room');
select is((select count(*) from public.cleaning_targets where room_id=(select room_id from checkout_rounds limit 1)),
  3::bigint,'no room-level deduplication discards another checkout round');
select is((select due_at from public.cleaning_targets where id=(select target_id from checkout_rounds where label='overnight')),
  '2038-06-07 11:30+09'::timestamptz,'first round ends before the day-use arrival preparation boundary');
select is((select due_at from public.cleaning_targets where id=(select target_id from checkout_rounds where label='day-use')),
  '2038-06-07 17:30+09'::timestamptz,'second round keeps its own later preparation boundary');
select ok((select private.assignment_checkout_rounds_sequential(earlier,later,'2038-06-07 09:00+09')
  from public.cleaning_targets earlier,public.cleaning_targets later
  where earlier.id=(select target_id from checkout_rounds where label='overnight')
    and later.id=(select target_id from checkout_rounds where label='day-use')),
  'current planned reservation and obligation graph proves separate same-day checkout rounds');
select ok((select not private.assignment_checkout_rounds_sequential(
    jsonb_populate_record(null::public.cleaning_targets,to_jsonb(earlier)||'{"due_at":null}'),
    later,'2038-06-07 09:00+09')
  from public.cleaning_targets earlier,public.cleaning_targets later
  where earlier.id=(select target_id from checkout_rounds where label='overnight')
    and later.id=(select target_id from checkout_rounds where label='day-use')),
  'an open earlier deadline is not inferred to be a completed cleaning window');
select ok((select not private.assignment_checkout_rounds_sequential(later,earlier,'2038-06-07 09:00+09')
  from public.cleaning_targets earlier,public.cleaning_targets later
  where earlier.id=(select target_id from checkout_rounds where label='overnight')
    and later.id=(select target_id from checkout_rounds where label='day-use')),
  'rounds cannot be reversed');
select ok(not has_function_privilege('authenticated',
  'private.assignment_checkout_rounds_sequential(public.cleaning_targets,public.cleaning_targets,timestamptz)','execute'),
  'planning proof is not a new client-callable privilege');

insert into public.availability_versions(id,maid_profile_id,week_start,version,submitted_at)
values(pg_temp.round_id(301),pg_temp.round_id(2),'2038-06-07',1,clock_timestamp());
insert into public.availability_days(availability_version_id,work_date,available)
select pg_temp.round_id(301),'2038-06-07'::date+i,true from generate_series(0,6) i;
do $$
declare item record; response jsonb;
begin
  for item in select t.*,row_number() over(order by t.available_from)::integer seq
    from public.cleaning_targets t join checkout_rounds r on r.target_id=t.id
    where t.effective_service_date='2038-06-07' order by t.available_from
  loop
    response:=public.save_cleaning_assignment_draft(pg_temp.round_id(1),item.id,pg_temp.round_id(2),
      item.seq,item.assignment_version,'checkout-round-draft-'||item.id,repeat('b',64));
    update checkout_rounds set assignment_id=(response->>'assignmentId')::uuid where target_id=item.id;
  end loop;
end;
$$;
create temp table round_notice as
select private.commit_and_notify_assignments_at(pg_temp.round_id(1),'2038-06-07',
  private.assignment_commit_impact_at('2038-06-07','2038-06-07 09:00+09')->>'impactFingerprint',
  (select jsonb_agg(jsonb_build_object('cleaningTargetId',t.id,
    'expectedAssignmentVersion',t.assignment_version,'expectedAvailabilityVersion',1) order by t.available_from)
    from public.cleaning_targets t join checkout_rounds r on r.target_id=t.id
    where t.effective_service_date='2038-06-07'),
  'checkout-round-notify',repeat('c',64),'2038-06-07 09:00+09') response;

select is((select count(*) from public.cleaning_assignments a join checkout_rounds r on r.target_id=a.cleaning_target_id
  where a.is_current and a.notified_at is not null),2::bigint,
  'one maid receives two independently notified same-room assignments');
select is((select a.notified_reservation_schedule_snapshot->>'isEarlyCheckIn'
  from public.cleaning_assignments a join checkout_rounds r on r.assignment_id=a.id where r.label='overnight'),'false',
  'first notification preserves the false day-use arrival badge');
select is((select a.notified_reservation_schedule_snapshot->>'isLateCheckout'
  from public.cleaning_assignments a join checkout_rounds r on r.assignment_id=a.id where r.label='day-use'),'false',
  'first notification preserves the false day-use departure badge');
select is((select array_agg(a.sequence_number order by t.available_from) from public.cleaning_assignments a
  join public.cleaning_targets t on t.id=a.cleaning_target_id join checkout_rounds r on r.target_id=t.id
  where a.is_current),array[1,2],'same-room assignment order follows the cleaning rounds');
select is((select count(distinct n.cleaning_target_id) from public.notifications n
  where n.event_family='assignment.commit_notified' and n.cleaning_target_id in(select target_id from checkout_rounds)),
  2::bigint,'notifications retain separate target identity for both rounds');
select is((select count(*) from private.notification_delivery_outbox o join public.notifications n on n.id=o.notification_id
  where n.event_family='assignment.commit_notified' and n.cleaning_target_id in(select target_id from checkout_rounds)),
  2::bigint,'both round notifications retain their delivery outbox item');
select is((select count(*) from public.cleaning_attempts where cleaning_target_id in(select target_id from checkout_rounds)),
  0::bigint,'planning and notification create no pre-checkout attempts');
select ok((select bool_and(o.status='private' and o.current_cleaning_target_id is null)
  from public.checkout_cleaning_obligations o join checkout_rounds r on r.reservation_id=o.reservation_id),
  'notification never pretends any guest already departed');
select is((select private.activation_reason_at(t,a,'2038-06-07 16:00+09')
  from public.cleaning_targets t join public.cleaning_assignments a on a.cleaning_target_id=t.id and a.is_current
  where t.id=(select target_id from checkout_rounds where label='day-use')),
  'CHECKOUT_NOT_MATERIALIZED','scheduled departure alone does not permit the next cleaning to execute');

create temp table round_preserved as
select jsonb_build_object(
  'targets',(select jsonb_agg(to_jsonb(t) order by t.id) from public.cleaning_targets t),
  'assignments',(select jsonb_agg(to_jsonb(a) order by a.id) from public.cleaning_assignments a),
  'obligations',(select jsonb_agg(to_jsonb(o) order by o.id) from public.checkout_cleaning_obligations o),
  'notifications',(select jsonb_agg(to_jsonb(n) order by n.id) from public.notifications n),
  'auditCount',(select count(*) from public.audit_events),
  'receiptCount',(select count(*) from private.command_executions)
) value;
create temp table round_schedule_reads as
select r.label,a.notified_reservation_schedule_snapshot expected_snapshot,
  public.get_assignment_schedule_read(pg_temp.round_id(2),pg_temp.round_id(402),array[a.id],false,'maid')->0 history,
  public.get_assignment_schedule_read_for_plan(pg_temp.round_id(2),pg_temp.round_id(402),array[a.id],true,'maid')->0 current_plan
from checkout_rounds r join public.cleaning_assignments a on a.id=r.assignment_id;
select ok((select count(*)=2 and bool_and(history->'scheduleSnapshot'=private.assignment_schedule_public_snapshot(expected_snapshot)
  and current_plan->'scheduleSnapshot'=history->'scheduleSnapshot') from round_schedule_reads),
  'history and current planning reads preserve the captured day-use flags without time-only recomputation');
select ok((select bool_and(history->'currentDeparture'='null'::jsonb) from round_schedule_reads),
  'historical reads never turn frozen planned day-use times into current actual departure');
select ok((select bool_and(a.notified_reservation_schedule_snapshot=r.expected_snapshot)
  from round_schedule_reads r join checkout_rounds round on round.label=r.label
  join public.cleaning_assignments a on a.id=round.assignment_id),
  'current planning and historical reads cannot rewrite a notified schedule snapshot');
select ok((select count(*)=2 and bool_and(item->>'blockedReason' is null)
  from jsonb_array_elements(private.assignment_preview_snapshot_at(
    pg_temp.round_id(1),'2038-06-07','2038-06-07 09:00+09')->'targets') item
  where (item->>'cleaningTargetId')::uuid in(select target_id from checkout_rounds)),
  'both notified rounds are independently present in the read-only planning snapshot');
select is(jsonb_build_object(
  'targets',(select jsonb_agg(to_jsonb(t) order by t.id) from public.cleaning_targets t),
  'assignments',(select jsonb_agg(to_jsonb(a) order by a.id) from public.cleaning_assignments a),
  'obligations',(select jsonb_agg(to_jsonb(o) order by o.id) from public.checkout_cleaning_obligations o),
  'notifications',(select jsonb_agg(to_jsonb(n) order by n.id) from public.notifications n),
  'auditCount',(select count(*) from public.audit_events),
  'receiptCount',(select count(*) from private.command_executions)
),(select value from round_preserved),'preview preserves exact target, assignment, notification and obligation histories');
select * from finish();
rollback;
