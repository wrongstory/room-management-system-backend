begin;
\ir room_pin_fixture.psql
select no_plan();
insert into auth.users(id) values ('a1000000-0000-4000-8000-000000000001'),('a1000000-0000-4000-8000-000000000002');
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,login_id,login_id_normalized,login_sequence,role,status,must_change_password) values
('a2000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','계획 관리자','계획 관리자','계획 관리자','계획 관리자',0,'admin','active',false),
('a2000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000002','계획 메이드','계획 메이드','계획 메이드','계획 메이드',0,'maid','active',false);
insert into public.cleaning_template_versions(room_type_id,cleaning_kind,version,status,duration_minutes,photo_slots,published_at,created_by)
select id,'checkout',1,'published',60,'[]',now(),'a2000000-0000-4000-8000-000000000001' from public.room_types;
create temp table plans(label text primary key,reservation_id uuid,target_id uuid,room_id uuid,assignment_id uuid,result jsonb);
create function pg_temp.make_plan(p_label text,p_out timestamptz,p_in timestamptz default null) returns uuid language plpgsql as $$
declare room public.rooms%rowtype; rid uuid:=gen_random_uuid(); tid uuid; response jsonb;
begin
 select * into room from public.rooms r where not exists(select 1 from plans p where p.room_id=r.id) order by room_number limit 1;
 insert into public.room_pin_sync_events(room_id,sync_status,pin_version,reason_code,actor_profile_id,effective_at)
 values(room.id,'verified',1,'TEST','a2000000-0000-4000-8000-000000000001',now());
 perform pg_temp.install_room_pin_fixture(room.id,'a2000000-0000-4000-8000-000000000001',1);
 response:=public.create_reservation('a2000000-0000-4000-8000-000000000001',rid,room.id,
   coalesce(p_in,((p_out at time zone 'Asia/Seoul')::date-1 + time '16:00') at time zone 'Asia/Seoul'),
   p_out,2,null,room.state_version,'planning-create-'||p_label,repeat('a',64));
 select planned_cleaning_target_id into tid from public.checkout_cleaning_obligations where reservation_id=rid;
 insert into plans values(p_label,rid,tid,room.id,null,response);
 return tid;
end; $$;
-- A previous Sunday -> Monday boundary is readable regardless of the test runner date.
create function pg_temp.plan_day() returns date language sql stable as $$
 select date_trunc('week',transaction_timestamp() at time zone 'Asia/Seoul')::date-8
$$;
create function pg_temp.local_at(d date,tm time) returns timestamptz language sql immutable as $$
 select (d+tm) at time zone 'Asia/Seoul'
$$;
create function pg_temp.staff(n integer) returns uuid language sql immutable as $$
 select ('a2000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.sess(n integer) returns uuid language sql immutable as $$
 select ('a3000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id) values('a1000000-0000-4000-8000-000000000003');
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,login_id,login_id_normalized,login_sequence,role,status,must_change_password)
values(pg_temp.staff(3),'a1000000-0000-4000-8000-000000000003','다른 메이드','다른 메이드','plan-other','plan-other',0,'maid','active',false);
insert into auth.sessions(id,user_id)
select pg_temp.sess(n),('a1000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid from generate_series(1,3)n;
select pg_temp.make_plan('delayed',pg_temp.local_at(pg_temp.plan_day()-30,'11:00'));
select public.process_due_reservation_transitions(pg_temp.staff(1),pg_temp.local_at(pg_temp.plan_day()-30,'13:00'),'delayed-checkout-process',repeat('a',64));
select is((select t.effective_service_date from public.cleaning_targets t join plans p on p.target_id=t.id),pg_temp.plan_day()-30,'checkout work day recorded');
insert into public.availability_versions(maid_profile_id,week_start,version,submitted_at)
values(pg_temp.staff(2),pg_temp.plan_day()-6,1,pg_temp.local_at(pg_temp.plan_day()-7,'12:00'));
insert into public.availability_days(availability_version_id,work_date,available)
select v.id,v.week_start+n,n=6 from public.availability_versions v cross join generate_series(0,6)n
where v.maid_profile_id=pg_temp.staff(2);
select public.save_cleaning_assignment_draft_with_instruction(pg_temp.staff(1),t.id,pg_temp.staff(2),1,t.assignment_version,
  'delayed-memo-draft',repeat('b',64),'퇴실 이후 청소')
from public.cleaning_targets t join plans p on p.target_id=t.id;
select private.commit_and_notify_assignments_at(pg_temp.staff(1),pg_temp.plan_day(),
  private.assignment_commit_impact_at(pg_temp.plan_day(),pg_temp.local_at(pg_temp.plan_day()-1,'12:00'))->>'impactFingerprint',
  jsonb_build_array(jsonb_build_object('cleaningTargetId',t.id,'expectedAssignmentVersion',t.assignment_version,'expectedAvailabilityVersion',1)),
  'delayed-notify',repeat('c',64),pg_temp.local_at(pg_temp.plan_day()-1,'12:00'))
from public.cleaning_targets t join plans p on p.target_id=t.id;
update plans p set assignment_id=a.id from public.cleaning_assignments a where a.cleaning_target_id=p.target_id and a.is_current;
create function pg_temp.push_changes(label_value text,family text) returns jsonb language sql stable as $$
  select jsonb_agg(jsonb_build_array(n.recipient_profile_id,o.assignment_change,o.assignment_service_date)
                   order by n.recipient_profile_id)
  from private.notification_delivery_outbox o join public.notifications n on n.id=o.notification_id
  join plans p on p.target_id=n.cleaning_target_id where p.label=label_value and o.event_family=family
$$;
select is(pg_temp.push_changes('delayed','assignment.commit_notified'),
 jsonb_build_array(jsonb_build_array(pg_temp.staff(2),'added'::text,pg_temp.plan_day())),
 'delayed checkout notification snapshots the requested plan day, not the old assignment date');
create function pg_temp.rows(actor integer,d date,hist boolean default true) returns jsonb language sql stable as $$
 select public.list_assignment_rows_for_planning_date(pg_temp.staff(actor),pg_temp.sess(actor),
   case when actor=1 then 'admin' else 'maid' end,d,null,hist)
$$;
select is(pg_temp.rows(2,pg_temp.plan_day())->0->>'instruction_memo','퇴실 이후 청소','own notified memo found on planned day');
select is(pg_temp.rows(1,pg_temp.plan_day(),false)->0->>'service_date',(pg_temp.plan_day()-30)::text,'original assignment date retained');
select is(pg_temp.rows(1,pg_temp.plan_day()-30),'[]'::jsonb,'original day no longer shows the delayed task');
select is(pg_temp.rows(3,pg_temp.plan_day()),'[]'::jsonb,'another maid cannot discover it');
select throws_ok($$select public.list_assignment_rows_for_planning_date(pg_temp.staff(3),pg_temp.sess(3),'maid',
 pg_temp.plan_day(),pg_temp.staff(2),true)$$,'42501','ASSIGNMENT_ACCESS_REQUIRED','cross-maid filter rejected');
create function pg_temp.week_read(d date) returns jsonb language sql stable as $$
 select public.list_work_history(pg_temp.staff(1),pg_temp.sess(1),d,pg_temp.staff(2),100,null)
$$;
select is(pg_temp.week_read(pg_temp.plan_day()-6)#>>'{summary,notifiedDayCount}','1','notified week tracks planned Sunday');
select is(private.activation_reason_at(t,a,pg_temp.local_at(pg_temp.plan_day()-1,'15:00')),'CLEANING_SERVICE_DATE_NOT_DUE',
  'tomorrow plan cannot start early') from public.cleaning_targets t join plans p on p.target_id=t.id join public.cleaning_assignments a on a.id=p.assignment_id;
select private.activate_cleaning_attempt_at(pg_temp.staff(1),p.target_id,pg_temp.local_at(pg_temp.plan_day(),'23:00'),a.id,a.revision)
from plans p join public.cleaning_assignments a on a.id=p.assignment_id;
create function pg_temp.detail(d date) returns jsonb language sql stable as $$
 select public.list_payroll_work_details_page(pg_temp.staff(1),pg_temp.sess(1),'admin',d,pg_temp.staff(2),'workflow',null,null,25)
$$;
select is(pg_temp.detail(pg_temp.plan_day()-6)#>>'{entries,0,entryDate}',pg_temp.plan_day()::text,'expected detail on planned Sunday');
select is((pg_temp.detail(pg_temp.plan_day()-6)#>>'{summary,expectedAmount}')::bigint,(select fee_snapshot::bigint from public.cleaning_targets t join plans p on p.target_id=t.id),'aggregate and scheduled detail agree');
select private.execute_cleaning_attempt_at(pg_temp.staff(2),x.id,x.execution_version,x.assignment_id,x.assignment_revision,
  'delayed-start',repeat('d',64),'start',pg_temp.local_at(pg_temp.plan_day(),'23:30'))
from public.cleaning_attempts x join plans p on x.assignment_id=p.assignment_id;
select private.execute_cleaning_attempt_at(pg_temp.staff(2),x.id,x.execution_version,x.assignment_id,x.assignment_revision,
  'delayed-complete',repeat('e',64),'complete_field_work',pg_temp.local_at(pg_temp.plan_day()+1,'00:10'))
from public.cleaning_attempts x join plans p on x.assignment_id=p.assignment_id;
select is(pg_temp.detail(pg_temp.plan_day()-6)->'entries','[]'::jsonb,'completed work leaves previous expected week');
select is(pg_temp.detail(pg_temp.plan_day()+1)#>>'{entries,0,entryDate}',(pg_temp.plan_day()+1)::text,'actual KST Monday completion wins');
select is(pg_temp.week_read(pg_temp.plan_day()+1)#>>'{summary,fieldCompletedDayCount}','1','actual Monday counts in new work week');
select is(pg_temp.week_read(pg_temp.plan_day()+1)#>>'{summary,notifiedDayCount}','0','completion does not move notification history');
select is((select t.original_service_date from public.cleaning_targets t join plans p on p.target_id=t.id),pg_temp.plan_day()-30,'source checkout day survives completion');

-- A notified tomorrow task moves to today. The former revision still belongs to tomorrow.
create function pg_temp.today() returns date language sql stable as $$select (transaction_timestamp() at time zone 'Asia/Seoul')::date$$;
select pg_temp.make_plan('reschedule',pg_temp.local_at(pg_temp.today()-25,'11:00'));
select public.process_due_reservation_transitions(pg_temp.staff(1),pg_temp.local_at(pg_temp.today()-25,'13:00'),
 'reschedule-checkout-process',repeat('1',64));
insert into public.availability_versions(maid_profile_id,week_start,version,submitted_at)
select pg_temp.staff(n),w,1,transaction_timestamp() from generate_series(2,3)n cross join
  (select distinct day-(extract(isodow from day)::int-1) as w from (values(pg_temp.today()),(pg_temp.today()+1)) dates(day)) weeks;
insert into public.availability_days(availability_version_id,work_date,available)
select v.id,v.week_start+d,(v.week_start+d=pg_temp.today()+1 or (v.week_start+d=pg_temp.today() and v.maid_profile_id=pg_temp.staff(2)))
from public.availability_versions v cross join generate_series(0,6)d
where v.maid_profile_id in(pg_temp.staff(2),pg_temp.staff(3)) and v.week_start+6>=pg_temp.today() and v.week_start<=pg_temp.today()+1;
select public.save_cleaning_assignment_draft_with_instruction(pg_temp.staff(1),t.id,pg_temp.staff(2),2,t.assignment_version,
  'reschedule-draft-memo',repeat('2',64),'내일 예정')
from public.cleaning_targets t join plans p on p.target_id=t.id where p.label='reschedule';
select private.commit_and_notify_assignments_at(pg_temp.staff(1),pg_temp.today()+1,
 private.assignment_commit_impact_at(pg_temp.today()+1,transaction_timestamp())->>'impactFingerprint',
 jsonb_build_array(jsonb_build_object('cleaningTargetId',t.id,'expectedAssignmentVersion',t.assignment_version,'expectedAvailabilityVersion',1)),
 'reschedule-tomorrow',repeat('3',64),transaction_timestamp())
from public.cleaning_targets t join plans p on p.target_id=t.id where p.label='reschedule';
create function pg_temp.reschedule(n integer,k text) returns jsonb language sql as $$
 select public.change_cleaning_assignment_for_plan_with_instruction(pg_temp.staff(1),t.id,a.id,t.assignment_version,
 pg_temp.staff(n),a.sequence_number,'OPERATIONAL_CHANGE',k,repeat('4',64),pg_temp.today(),'오늘로 변경',null,null)
 from public.cleaning_targets t join plans p on p.target_id=t.id join public.cleaning_assignments a on a.cleaning_target_id=t.id and a.is_current
 where p.label='reschedule'
$$;
-- One enrolled synthetic device. Exercise the real fenced permit and replay
-- for a current operational notice; no push provider is contacted.
select public.register_web_push_subscription(pg_temp.staff(2),pg_temp.sess(2),pg_temp.sess(22),null,null,
 repeat('1',64),repeat('2',64),repeat('3',64),null,'v1',encode(convert_to('sealed-summary','utf8'),'base64'),
 encode(repeat('n',12)::bytea,'base64'),encode(repeat('t',16)::bytea,'base64'),'register-summary-fixture',repeat('4',64),'vapid-v1');
create temp table summary_claim_json as select public.claim_notification_deliveries(repeat('9',64),10) as payload;
create temp table summary_claim as
select (item->>'targetId')::uuid as id,(item->>'leaseVersion')::integer as lease
from summary_claim_json c cross join lateral jsonb_array_elements(c.payload->'items') item
join private.notification_delivery_targets dt on dt.id=(item->>'targetId')::uuid
join public.notifications n on n.id=dt.notification_id join plans p on p.target_id=n.cleaning_target_id
where n.event_family='assignment.commit_notified' and p.label='reschedule';
select is((select count(*) from summary_claim),1::bigint,'current notified room has one independently claimed device target');
select public.get_notification_delivery_envelope(id,lease,repeat('9',64)) from summary_claim;
create function pg_temp.summary_permit() returns jsonb language sql volatile as $$
 select public.permit_notification_delivery(id,lease,repeat('9',64),pg_temp.sess(2))#>'{payload,assignmentSummary}' from summary_claim
$$;
select is(pg_temp.summary_permit(),jsonb_build_object('change','added','serviceDate',to_char(pg_temp.today()+1,'YYYY-MM-DD'),'roomCount',1),
 'authorized first permit contains exactly the approved lock-screen facts for one notice');
select is(pg_temp.summary_permit(),jsonb_build_object('change','added','serviceDate',to_char(pg_temp.today()+1,'YYYY-MM-DD'),'roomCount',1),
 'permit replay returns the original planned date and count');
select throws_ok($$select pg_temp.reschedule(3,'reschedule-unavailable')$$,'23514','ASSIGNMENT_MAID_UNAVAILABLE','tomorrow availability cannot authorize today');
select pg_temp.reschedule(2,'reschedule-available');
select is(pg_temp.push_changes('reschedule','assignment.prestart_same_maid_changed'),
 jsonb_build_array(jsonb_build_array(pg_temp.staff(2),null::text,null::date)),'same-maid changes keep a generic notice');
savepoint summary_reassign;
select public.change_cleaning_assignment_for_plan_with_instruction(pg_temp.staff(1),t.id,a.id,t.assignment_version,
 pg_temp.staff(3),a.sequence_number,'OPERATIONAL_CHANGE','summary-reassign-future',repeat('4',64),pg_temp.today()+1,'배정 메모',null,null)
from plans p join public.cleaning_targets t on t.id=p.target_id join public.cleaning_assignments a on a.cleaning_target_id=t.id and a.is_current
where p.label='reschedule';
select is(pg_temp.push_changes('reschedule','assignment.prestart_old_revoked'),
 jsonb_build_array(jsonb_build_array(pg_temp.staff(2),'removed'::text,pg_temp.today())),'former maid gets one removal for the former revision');
select is(pg_temp.push_changes('reschedule','assignment.prestart_new_notified'),
 jsonb_build_array(jsonb_build_array(pg_temp.staff(3),'added'::text,pg_temp.today()+1)),'replacement maid gets one addition');
rollback to summary_reassign;
savepoint summary_decision;
create temp table summary_request as select public.request_assignment_cancellation(pg_temp.staff(2),t.id,a.id,t.assignment_version,
 'PERSONAL_REASON','summary-cancel-request',repeat('6',64),null) as payload
from plans p join public.cleaning_targets t on t.id=p.target_id join public.cleaning_assignments a on a.cleaning_target_id=t.id and a.is_current
where p.label='reschedule';
select public.decide_assignment_cancellation_request(pg_temp.staff(1),(r.payload->>'requestId')::uuid,a.id,t.assignment_version,
 'approved','OPERATIONAL_CHANGE','summary-cancel-approval',repeat('7',64))
from summary_request r cross join plans p join public.cleaning_targets t on t.id=p.target_id
join public.cleaning_assignments a on a.cleaning_target_id=t.id and a.is_current where p.label='reschedule';
select is(pg_temp.push_changes('reschedule','assignment.cancellation_approved'),
 jsonb_build_array(jsonb_build_array(pg_temp.staff(2),'removed'::text,pg_temp.today())),'approved cancellation uses the new revision day');
select is(pg_temp.push_changes('reschedule','assignment.commit_notified'),
 jsonb_build_array(jsonb_build_array(pg_temp.staff(2),'added'::text,pg_temp.today()+1)),'historical outbox intent retains the original recommendation day');
rollback to summary_decision;
select is(pg_temp.rows(2,pg_temp.today(),false)->0->>'instruction_memo','오늘로 변경','current list uses changed day and note');
select is(pg_temp.rows(2,pg_temp.today()+1,true)->0->>'instruction_memo','내일 예정','superseded notice retains former day');
select is(pg_temp.rows(2,pg_temp.today()+1,false),'[]'::jsonb,'former day has no current revision');
select ok(not has_function_privilege('authenticated','public.list_assignment_rows_for_planning_date(uuid,uuid,text,date,uuid,boolean)','EXECUTE'),
 'no direct authenticated RPC');
-- Both legacy change commands omit the date. Yesterday is unavailable, but
-- the current draft has rolled to today and the maid has submitted availability.
select pg_temp.make_plan('rolled-draft',pg_temp.local_at(pg_temp.today()-1,'11:00'));
select public.process_due_reservation_transitions(pg_temp.staff(1),pg_temp.local_at(pg_temp.today()-1,'13:00'),'rolled-checkout-process',repeat('5',64));
select private.rollover_assignment_midnight_at(pg_temp.staff(1),t.id,pg_temp.local_at(pg_temp.today(),'00:01'),t.assignment_version)
from public.cleaning_targets t join plans p on p.target_id=t.id where p.label='rolled-draft';
select public.save_cleaning_assignment_draft_with_instruction(pg_temp.staff(1),t.id,pg_temp.staff(2),3,t.assignment_version,
 'rolled-initial-draft',repeat('5',64),'이월 메모')
from public.cleaning_targets t join plans p on p.target_id=t.id where p.label='rolled-draft';
savepoint rolled_draft;
select public.change_cleaning_assignment_prestart(pg_temp.staff(1),t.id,a.id,t.assignment_version,
 pg_temp.staff(2),4,'SEQUENCE_CHANGED','rolled-omit-day',repeat('6',64))
from plans p join public.cleaning_targets t on t.id=p.target_id
join public.cleaning_assignments a on a.cleaning_target_id=t.id and a.is_current where p.label='rolled-draft';
select is((select private.assignment_report_day(t,a) from plans p join public.cleaning_targets t on t.id=p.target_id
 join public.cleaning_assignments a on a.cleaning_target_id=t.id and a.is_current
 where p.label='rolled-draft' and a.sequence_number=4),pg_temp.today(),'date omitted: ordinary change uses available rollover day');
rollback to rolled_draft;
select public.change_cleaning_assignment_prestart_with_instruction(pg_temp.staff(1),t.id,a.id,t.assignment_version,
 pg_temp.staff(2),4,'SEQUENCE_CHANGED','rolled-memo-omit-day',repeat('7',64),'변경 메모',null,null)
from plans p join public.cleaning_targets t on t.id=p.target_id
join public.cleaning_assignments a on a.cleaning_target_id=t.id and a.is_current where p.label='rolled-draft';
select is((select private.assignment_report_day(t,a) from plans p join public.cleaning_targets t on t.id=p.target_id
 join public.cleaning_assignments a on a.cleaning_target_id=t.id and a.is_current
 where p.label='rolled-draft' and a.instruction_memo='변경 메모'),pg_temp.today(),'date omitted: memo change uses available rollover day');

-- The scheduler has created today's attempt, but the notified maid has not started.
-- Maid 3 is unavailable today. Maid 4 can take this already-notified checkout.
insert into auth.users(id) values('a1000000-0000-4000-8000-000000000004');
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,login_id,login_id_normalized,login_sequence,role,status,must_change_password)
values(pg_temp.staff(4),'a1000000-0000-4000-8000-000000000004','교체 메이드','교체 메이드','plan-replacement','plan-replacement',0,'maid','active',false);
insert into public.availability_versions(maid_profile_id,week_start,version,submitted_at)
values(pg_temp.staff(4),date_trunc('week',pg_temp.today()::timestamp)::date,1,transaction_timestamp());
insert into public.availability_days(availability_version_id,work_date,available)
select v.id,v.week_start+d,v.week_start+d=pg_temp.today()
from public.availability_versions v cross join generate_series(0,6)d where v.maid_profile_id=pg_temp.staff(4);
select private.activate_cleaning_attempt_at(pg_temp.staff(1),p.target_id,transaction_timestamp(),a.id,a.revision)
from plans p join public.cleaning_assignments a on a.cleaning_target_id=p.target_id and a.is_current where p.label='reschedule';
create temp table scheduled_source as
select x.id as attempt_id,to_jsonb(x) as original_attempt,a.cleaning_target_id as target_id,a.id as assignment_id,a.revision,a.sequence_number
from plans p join public.cleaning_assignments a on a.cleaning_target_id=p.target_id and a.is_current
join public.cleaning_attempts x on x.assignment_id=a.id and x.assignment_revision=a.revision and x.maid_profile_id=a.maid_profile_id
where p.label='reschedule' and a.maid_profile_id=pg_temp.staff(2) and x.status='scheduled' and x.started_at is null;
select is((select count(*) from scheduled_source),1::bigint,'one current notified A assignment has an activated, unstarted attempt');
create function pg_temp.replace_scheduled(p_maid integer,p_version_offset integer,p_key text,p_day_offset integer default 0) returns jsonb language sql as $$
 select public.change_cleaning_assignment_for_plan_with_instruction(pg_temp.staff(1),s.target_id,s.assignment_id,s.revision+p_version_offset,
   pg_temp.staff(p_maid),s.sequence_number,'OPERATIONAL_CHANGE',p_key,repeat('8',64),pg_temp.today()+p_day_offset,'후임에게 인계',null,null)
 from scheduled_source s
$$;
select throws_ok($$select public.change_cleaning_assignment_prestart(pg_temp.staff(1),s.target_id,s.assignment_id,s.revision,
 pg_temp.staff(3),s.sequence_number,'OPERATIONAL_CHANGE','scheduled-unavailable',repeat('7',64))
 from scheduled_source s$$,
 '23514','ASSIGNMENT_MAID_UNAVAILABLE','unavailable replacement is rejected on the planned cleaning day');
select throws_ok($$select pg_temp.replace_scheduled(4,-1,'scheduled-stale')$$,
 '40001','ASSIGNMENT_VERSION_CONFLICT','a stale assignment version cannot retire the original attempt');
select throws_ok($$select pg_temp.replace_scheduled(4,0,'scheduled-wrong-day',1)$$,
 '23514','ASSIGNMENT_ALREADY_STARTED','same-day handoff cannot also move an activated job to tomorrow');
select is((select to_jsonb(x) from scheduled_source s join public.cleaning_attempts x on x.id=s.attempt_id),
 (select original_attempt from scheduled_source),'failed changes preserve the entire scheduled attempt');
select ok(exists(select 1 from scheduled_source s join public.cleaning_assignments a on a.id=s.assignment_id
 where a.is_current and a.ended_at is null),'A remains assigned after failed handoffs');
select is((select count(*) from public.notifications n join scheduled_source s on s.target_id=n.cleaning_target_id
 where n.event_family in ('assignment.prestart_old_revoked','assignment.prestart_new_notified')),0::bigint,'failed handoffs notify neither maid');

create temp table scheduled_result as select pg_temp.replace_scheduled(4,0,'scheduled-reassign') as payload;
select is(pg_temp.replace_scheduled(4,0,'scheduled-reassign'),(select payload from scheduled_result),
 'retry using the original assignment and key returns the same result');
select ok(exists(select 1 from scheduled_source s join public.cleaning_assignments a on a.id=s.assignment_id
 join public.cleaning_attempts x on x.id=s.attempt_id where not a.is_current and a.ended_at is not null
 and x.assignment_id=a.id and x.assignment_revision=a.revision and x.maid_profile_id=pg_temp.staff(2)
 and x.status='superseded' and x.started_at is null and x.field_completed_at is null and x.ended_at is not null
 and x.end_reason='ASSIGNEE_CHANGED' and x.execution_version=(s.original_attempt->>'execution_version')::bigint+1
 and x.room_snapshot=s.original_attempt->'room_snapshot' and x.template_snapshot=s.original_attempt->'template_snapshot'),
 'the retired attempt retains its original maid, assignment, room, and template history');
select is((select count(*) from scheduled_source s join public.cleaning_assignments a on a.cleaning_target_id=s.target_id
 where a.is_current and a.maid_profile_id=pg_temp.staff(4) and a.notified_at is not null and a.revision=s.revision+1
 and a.instruction_memo='후임에게 인계'),1::bigint,'one new current revision is notified to B with the instruction');
select is((select jsonb_agg(jsonb_build_array(n.recipient_profile_id,n.event_family) order by n.recipient_profile_id)
 from public.notifications n join scheduled_source s on s.target_id=n.cleaning_target_id
 where n.event_family in ('assignment.prestart_old_revoked','assignment.prestart_new_notified')),
 jsonb_build_array(jsonb_build_array(pg_temp.staff(2),'assignment.prestart_old_revoked'::text),
                   jsonb_build_array(pg_temp.staff(4),'assignment.prestart_new_notified'::text)),
 'after retry A has exactly one removal notice and B has exactly one addition notice');
select throws_ok($$select private.execute_cleaning_attempt_at(pg_temp.staff(2),s.attempt_id,
 (s.original_attempt->>'execution_version')::bigint,s.assignment_id,s.revision,'scheduled-former-start',repeat('f',64),'start',clock_timestamp())
 from scheduled_source s$$,'40001','ASSIGNMENT_VERSION_CONFLICT','A cannot use the previous assignment to start after replacement');
select is(pg_temp.push_changes('reschedule','assignment.prestart_old_revoked'),
 jsonb_build_array(jsonb_build_array(pg_temp.staff(2),'removed'::text,pg_temp.today())),'one removal push for A with the planned day');
select is(pg_temp.push_changes('reschedule','assignment.prestart_new_notified'),
 jsonb_build_array(jsonb_build_array(pg_temp.staff(4),'added'::text,pg_temp.today())),'one addition push for B with the same planned day');
select private.activate_cleaning_attempt_at(pg_temp.staff(1),s.target_id,clock_timestamp(),a.id,a.revision)
from scheduled_source s join public.cleaning_assignments a on a.cleaning_target_id=s.target_id and a.is_current;
select is((select count(*) from scheduled_source s join public.cleaning_attempts x on x.cleaning_target_id=s.target_id
 join public.cleaning_assignments a on a.id=x.assignment_id and a.is_current and a.revision=x.assignment_revision
 where x.status='scheduled' and x.maid_profile_id=pg_temp.staff(4)),1::bigint,'normal activation finds exactly one scheduled attempt for B');
select private.execute_cleaning_attempt_at(pg_temp.staff(4),x.id,x.execution_version,x.assignment_id,x.assignment_revision,
 'scheduled-replacement-start',repeat('9',64),'start',clock_timestamp())
from scheduled_source s join public.cleaning_attempts x on x.cleaning_target_id=s.target_id and x.status='scheduled';
select throws_ok($$select public.change_cleaning_assignment_for_plan_with_instruction(pg_temp.staff(1),s.target_id,a.id,a.revision,
 pg_temp.staff(2),a.sequence_number,'OPERATIONAL_CHANGE','started-replacement',repeat('a',64),pg_temp.today(),null,null,null)
 from scheduled_source s join public.cleaning_assignments a on a.cleaning_target_id=s.target_id and a.is_current$$,
 '23514','ASSIGNMENT_ALREADY_STARTED','once B actually starts, a prestart reassignment back to A is rejected');

select * from finish();
rollback;
