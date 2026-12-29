begin;
\ir room_pin_fixture.psql
select no_plan();
create function pg_temp.pid(n integer) returns uuid language sql immutable as $$ select ('27000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;
insert into auth.users(id) select pg_temp.pid(n+100) from generate_series(1,6) n;
select public.bootstrap_first_developer_profile(pg_temp.pid(6),pg_temp.pid(106),'개발자','개발자','0006','prestart-test-phone-hash','prestart-bootstrap-0001');
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,login_id,login_id_normalized,login_sequence,role,status,must_change_password)
select pg_temp.pid(n),pg_temp.pid(n+100),'prestart-'||n,'prestart-'||n,'prestart-'||n,'prestart-'||n,0,
  case when n=1 then 'admin' else 'maid' end::public.app_role,case when n=4 then 'inactive' else 'active' end::public.account_status,false
from generate_series(1,5) n;
insert into public.availability_versions(id,maid_profile_id,week_start,version,submitted_at)
select pg_temp.pid(n+200),pg_temp.pid(n),'2027-09-27',1,'2027-09-26 20:00+09' from generate_series(2,5) n;
insert into public.availability_days(availability_version_id,work_date,available)
select pg_temp.pid(n+200),'2027-09-27'::date+d,n<>5 from generate_series(2,5) n cross join generate_series(0,6) d;
insert into public.cleaning_targets(id,room_id,cleaning_kind,source,source_key,original_service_date,effective_service_date,available_from,due_at,
  status,assignment_version,room_type_snapshot,fee_snapshot,template_snapshot,created_by)
select pg_temp.pid(n+300),(select id from public.rooms order by room_number offset n limit 1),'additional','manual_room_request','prestart-target-'||n,
  '2027-10-01','2027-10-01','2027-10-01 09:00+09','2027-10-01 15:00+09',
  case when n<=4 then 'draft_assigned' else 'notified' end::public.cleaning_target_status,2,'{}',10000,'{}',pg_temp.pid(1)
from generate_series(1,12) n;
insert into public.cleaning_assignments(id,cleaning_target_id,maid_profile_id,sequence_number,revision,changed_by,notified_at)
select pg_temp.pid(n+400),pg_temp.pid(n+300),pg_temp.pid(2),n,2,pg_temp.pid(1),case when n>4 then clock_timestamp() end from generate_series(1,12) n;
insert into public.notifications(recipient_profile_id,category,title,body,cleaning_target_id,dedupe_key,requires_action)
select pg_temp.pid(2),'cleaning_assignment_notified','테스트','합성 배정',pg_temp.pid(n+300),'initial-prestart-'||n,true from generate_series(5,12) n;

create function pg_temp.command(n integer,action text,k text,maid integer default 2,seq integer default 30,
  request_id uuid default null,decision text default 'approved',version bigint default null,assignment uuid default null,
  access_at timestamptz default null,deadline timestamptz default null,actor integer default 1,hash text default repeat('a',64))
returns jsonb language plpgsql as $$
declare a uuid; v bigint;
begin
  select id into a from public.cleaning_assignments where cleaning_target_id=pg_temp.pid(n+300) and is_current;
  select assignment_version into v from public.cleaning_targets where id=pg_temp.pid(n+300);
  a:=coalesce(assignment,a);v:=coalesce(version,v);
  case action
    when 'change' then return public.change_cleaning_assignment_prestart(pg_temp.pid(actor),pg_temp.pid(n+300),a,v,pg_temp.pid(maid),seq,'OPERATIONAL_CHANGE',k,hash,access_at,deadline);
    when 'unassign' then return public.unassign_cleaning_assignment_prestart(pg_temp.pid(actor),pg_temp.pid(n+300),a,v,'OPERATIONAL_CHANGE',k,hash);
    when 'request' then return public.request_assignment_cancellation(pg_temp.pid(maid),pg_temp.pid(n+300),a,v,'PERSONAL_REASON',k,hash,'개인 일정 조정');
    when 'decision' then return public.decide_assignment_cancellation_request(pg_temp.pid(actor),request_id,a,v,decision,'OPERATIONAL_CHANGE',k,hash);
  end case;
end;
$$;
create temp table results(name text primary key,value jsonb);
insert into results values('draft',pg_temp.command(1,'change','draft-reassign-0001',3,30));
select is((select value->>'maidProfileId' from results where name='draft'),pg_temp.pid(3)::text,'draft reassignment');
select is((select revision from public.cleaning_assignments where cleaning_target_id=pg_temp.pid(301) and is_current),3::bigint,'revision increments');
select is((select count(*) from public.cleaning_assignments where cleaning_target_id=pg_temp.pid(301) and is_current),1::bigint,'one current');
select ok((select not is_current and maid_profile_id=pg_temp.pid(2) and sequence_number=1 from public.cleaning_assignments where id=pg_temp.pid(401)),'old immutable snapshot retained');
select is((select count(*) from public.notifications where cleaning_target_id=pg_temp.pid(301)),0::bigint,'draft no notification');
select is(pg_temp.command(1,'change','draft-reassign-0001',3,30,version=>2,assignment=>pg_temp.pid(401)),(select value from results where name='draft'),'exact replay response');
select throws_ok($$select pg_temp.command(1,'change','draft-reassign-0001',hash=>repeat('b',64))$$,'23505','IDEMPOTENCY_KEY_REUSED','different hash conflicts');
select lives_ok($$select pg_temp.command(2,'change','draft-sequence-0002',2,31)$$,'draft sequence revision');
select lives_ok($$select pg_temp.command(3,'change','draft-schedule-0003',2,32,access_at=>'2027-10-01 10:00+09',deadline=>'2027-10-01 14:00+09')$$,'draft narrow schedule');
select is((select count(*) from public.cleaning_target_schedule_revisions where cleaning_target_id=pg_temp.pid(303)),1::bigint,'schedule revision append');
select lives_ok($$select pg_temp.command(4,'unassign','draft-unassign-0004')$$,'draft unassign');
select is((select status::text from public.cleaning_targets where id=pg_temp.pid(304)),'unassigned','unassign is not target cancel');
select is((select count(*) from public.notifications where cleaning_target_id=pg_temp.pid(304)),0::bigint,'draft unassign no notice');

insert into results values('notified',pg_temp.command(5,'change','notify-reassign-0005',3,33));
select is((select count(*) from public.notifications where cleaning_target_id=pg_temp.pid(305)),3::bigint,'notified old plus revoke and new notice');
select ok((select resolved_at is not null from public.notifications where dedupe_key='initial-prestart-5'),'old notice preserved/resolved');
select is((select count(*) from private.notification_delivery_outbox o join public.notifications n on n.id=o.notification_id where n.cleaning_target_id=pg_temp.pid(305)),2::bigint,'new actionable assignment and push-eligible informational revocation both enter typed delivery');
select lives_ok($$select pg_temp.command(5,'change','notify-reassign-0005',3,33,version=>2,assignment=>pg_temp.pid(405))$$,'notified replay');
select is((select count(*) from public.notifications where cleaning_target_id=pg_temp.pid(305)),3::bigint,'replay no new notices');
select lives_ok($$select pg_temp.command(6,'change','notify-sequence-0006',2,34)$$,'notified same maid sequence');
select is((select count(*) from public.notifications where cleaning_target_id=pg_temp.pid(306)),2::bigint,'same maid one change notice');
select lives_ok($$select pg_temp.command(7,'unassign','notify-unassign-0007')$$,'notified unassign');
select is((select count(*) from public.notifications where cleaning_target_id=pg_temp.pid(307)),2::bigint,'unassign one revoke');

select throws_ok($$select pg_temp.command(1,'change','bad-version-0001',version=>2)$$,'40001','ASSIGNMENT_VERSION_CONFLICT','stale version');
select throws_ok($$select pg_temp.command(1,'change','bad-identity-0001',assignment=>pg_temp.pid(402))$$,'40001','ASSIGNMENT_VERSION_CONFLICT','wrong current identity');
select throws_ok($$select pg_temp.command(1,'change','inactive-maid-0001',4)$$,'23514','ASSIGNMENT_MAID_UNAVAILABLE','inactive maid');
select throws_ok($$select pg_temp.command(1,'change','unavailable-maid-0001',5)$$,'23514','ASSIGNMENT_MAID_UNAVAILABLE','unavailable maid');
select throws_ok($$select pg_temp.command(1,'change','duplicate-sequence-0001',3,33)$$,'23514','ASSIGNMENT_SEQUENCE_CONFLICT','unique sequence');
select throws_ok($$select pg_temp.command(1,'change','extend-window-0001',access_at=>'2027-10-01 08:00+09')$$,'23514','ASSIGNMENT_SCHEDULE_INVALID','cannot widen source access');
select throws_ok($$update public.cleaning_assignments set sequence_number=999 where id=pg_temp.pid(401)$$,'23514','ASSIGNMENT_SNAPSHOT_IMMUTABLE','history immutable');

-- 실제 production command가 생성한 stayover_request + stayover를 #27이 처리한다.
create temp table stayover_case(reservation_id uuid,target_id uuid,room_id uuid,old_assignment_id uuid);
insert into stayover_case(reservation_id,target_id,room_id)
select pg_temp.pid(701),pg_temp.pid(702),id from public.rooms order by room_number offset 20 limit 1;
insert into public.cleaning_template_versions(room_type_id,cleaning_kind,version,status,duration_minutes,photo_slots,published_at,created_by)
select r.room_type_id,k,1,'published',60,'[]',now(),pg_temp.pid(1)
from stayover_case s join public.rooms r on r.id=s.room_id
cross join unnest(array['checkout','stayover']::public.cleaning_kind[]) k;
insert into public.room_pin_sync_events(room_id,sync_status,pin_version,reason_code,actor_profile_id,effective_at)
select room_id,'verified',1,'TEST',pg_temp.pid(1),now() from stayover_case;
select pg_temp.install_room_pin_fixture(room_id,pg_temp.pid(1),1) from stayover_case;
select public.create_reservation(pg_temp.pid(1),reservation_id,room_id,
  '2027-10-01 10:00+09','2027-10-03 11:00+09',2,null,
  (select state_version from public.rooms where id=room_id),
  'prestart-stayover-reservation',repeat('1',64)) from stayover_case;
-- 기존 DB 테스트와 같은 occupied fixture: 예약 자체는 production command로 생성하고 입실 projection만 고정한다.
update public.reservations set actual_check_in_at=check_in_at
where id=(select reservation_id from stayover_case);
select public.create_manual_cleaning_request(pg_temp.pid(1),target_id,room_id,reservation_id,'stayover',
  '2027-10-02','2027-10-02 10:00+09','2027-10-02 15:00+09',
  (select state_version from public.rooms where id=room_id),'STAYOVER_TEST',
  'prestart-stayover-create',repeat('3',64)) from stayover_case;
select is((select source from public.cleaning_targets where id=(select target_id from stayover_case)),
  'stayover_request','actual command creates stayover_request source');
select is((select cleaning_kind::text from public.cleaning_targets where id=(select target_id from stayover_case)),
  'stayover','actual command creates stayover kind');
select public.save_cleaning_assignment_draft(pg_temp.pid(1),(select target_id from stayover_case),pg_temp.pid(2),60,1,
  'prestart-stayover-draft',repeat('4',64));
update stayover_case s set old_assignment_id=a.id from public.cleaning_assignments a
where a.cleaning_target_id=s.target_id and a.is_current;
select lives_ok($test$ select public.change_cleaning_assignment_prestart(
  pg_temp.pid(1),target_id,old_assignment_id,2,pg_temp.pid(2),61,'SCHEDULE_CHANGED',
  'prestart-stayover-narrow',repeat('5',64),'2027-10-02 11:00+09','2027-10-02 14:00+09')
  from stayover_case $test$,'actual stayover window narrows');
select is((select count(*)::int from public.cleaning_target_schedule_revisions
  where cleaning_target_id=(select target_id from stayover_case) and reason_code='SCHEDULE_CHANGED'),1,
  'stayover change appends exactly one schedule revision');
select ok((select not is_current and sequence_number=60 and service_date='2027-10-02'
  and available_from_snapshot='2027-10-02 10:00+09'::timestamptz
  and due_at_snapshot='2027-10-02 15:00+09'::timestamptz
  from public.cleaning_assignments where id=(select old_assignment_id from stayover_case)),
  'stayover prior assignment snapshot is immutable');
select ok((select assignment_version=3 and available_from='2027-10-02 11:00+09'::timestamptz
  and due_at='2027-10-02 14:00+09'::timestamptz from public.cleaning_targets
  where id=(select target_id from stayover_case)),'stayover target version and narrowed window updated');

create function pg_temp.change_stayover(p_key text,p_access timestamptz,p_due timestamptz) returns jsonb language sql as $$
  select public.change_cleaning_assignment_prestart(pg_temp.pid(1),s.target_id,a.id,t.assignment_version,
    pg_temp.pid(2),61,'SCHEDULE_CHANGED',p_key,repeat('6',64),p_access,p_due)
  from stayover_case s join public.cleaning_targets t on t.id=s.target_id
  join public.cleaning_assignments a on a.cleaning_target_id=t.id and a.is_current
$$;
select throws_ok($$select pg_temp.change_stayover('stayover-expand-0001','2027-10-02 09:00+09','2027-10-02 16:00+09')$$,
  '23514','ASSIGNMENT_SCHEDULE_INVALID','stayover cannot expand prior window');
select throws_ok($$select pg_temp.change_stayover('stayover-move-date-0001','2027-10-03 11:00+09','2027-10-03 13:00+09')$$,
  '23514','ASSIGNMENT_SCHEDULE_INVALID','stayover cannot move service date');
update public.reservations set check_out_at='2027-10-02 13:00+09' where id=(select reservation_id from stayover_case);
select throws_ok($$select pg_temp.change_stayover('stayover-after-checkout-0001','2027-10-02 12:00+09','2027-10-02 13:30+09')$$,
  '23514','ASSIGNMENT_SCHEDULE_INVALID','stayover due time cannot exceed reservation checkout');
update public.reservations set check_out_at='2027-10-03 11:00+09',actual_check_in_at='2027-10-02 12:00+09'
where id=(select reservation_id from stayover_case);
select throws_ok($$select pg_temp.change_stayover('stayover-before-occupancy-0001','2027-10-02 11:30+09','2027-10-02 13:00+09')$$,
  '23514','ASSIGNMENT_SCHEDULE_INVALID','stayover access cannot precede actual occupancy');
update public.reservations set status='cancelled',actual_check_in_at=null,cancelled_at=now()
where id=(select reservation_id from stayover_case);
select throws_ok($$select pg_temp.change_stayover('stayover-cancelled-0001','2027-10-02 11:30+09','2027-10-02 13:00+09')$$,
  '23514','ASSIGNMENT_SCHEDULE_INVALID','cancelled reservation cannot change stayover schedule');
update public.reservations set status='checked_out',cancelled_at=null,actual_check_in_at='2027-10-01 10:00+09',
  actual_checkout_at='2027-10-02 12:00+09' where id=(select reservation_id from stayover_case);
select throws_ok($$select pg_temp.change_stayover('stayover-checkedout-0001','2027-10-02 11:30+09','2027-10-02 13:00+09')$$,
  '23514','ASSIGNMENT_SCHEDULE_INVALID','checked-out reservation cannot change stayover schedule');
update public.reservations set status='active',actual_check_in_at=null,actual_checkout_at=null
where id=(select reservation_id from stayover_case);
select throws_ok($$select pg_temp.change_stayover('stayover-not-occupied-0001','2027-10-02 11:30+09','2027-10-02 13:00+09')$$,
  '23514','ASSIGNMENT_SCHEDULE_INVALID','not-yet-occupied active reservation cannot change stayover schedule');
select throws_ok($$insert into public.cleaning_targets(id,room_id,reservation_id,cleaning_kind,source,source_key,
  original_service_date,effective_service_date,room_type_snapshot,fee_snapshot,template_snapshot,created_by)
  select pg_temp.pid(703),room_id,reservation_id,'stayover','manual_room_request','mismatch-manual-stayover',
  '2027-10-02','2027-10-02','{}',0,'{}',pg_temp.pid(1) from stayover_case$$,
  '23514',null,'manual_room_request + stayover rejected by source-kind invariant');
select throws_ok($$insert into public.cleaning_targets(id,room_id,reservation_id,cleaning_kind,source,source_key,
  original_service_date,effective_service_date,room_type_snapshot,fee_snapshot,template_snapshot,created_by)
  select pg_temp.pid(704),room_id,reservation_id,'additional','stayover_request','mismatch-stayover-additional',
  '2027-10-02','2027-10-02','{}',0,'{}',pg_temp.pid(1) from stayover_case$$,
  '23514',null,'stayover_request + additional rejected by source-kind invariant');

select throws_ok($$select pg_temp.command(8,'request','wrong-owner-0008',3)$$,'42501','ASSIGNMENT_CHANGE_REQUEST_ACCESS_REQUIRED','other maid request forbidden');
select throws_ok($$select pg_temp.command(2,'request','draft-request-0002')$$,'23514','ASSIGNMENT_PRESTART_REQUIRED','draft cannot request');
insert into results values('approve',pg_temp.command(8,'request','maid-request-0008'));
select is((select status from public.assignment_change_requests where assignment_id=pg_temp.pid(408)),'pending','own request pending');
select ok((select is_current from public.cleaning_assignments where id=pg_temp.pid(408)),'request preserves assignment');
select is((select count(*) from public.notifications where category='assignment_cancellation_requested'),1::bigint,'active admin request notice only');
select throws_ok($$select pg_temp.command(8,'request','second-request-0008')$$,'23514','ASSIGNMENT_CHANGE_REQUEST_EXISTS','pending exactly one');
select lives_ok($$select pg_temp.command(8,'decision','approve-request-0008',request_id=>(select (value->>'requestId')::uuid from results where name='approve'))$$,'approve request');
select is((select status::text from public.cleaning_targets where id=pg_temp.pid(308)),'unassigned','approval releases assignment');
select is((select status from public.assignment_change_requests where assignment_id=pg_temp.pid(408)),'approved','approved not superseded');
select throws_ok($$update public.assignment_change_requests set status='rejected' where assignment_id=pg_temp.pid(408)$$,'23514','ASSIGNMENT_CHANGE_REQUEST_IMMUTABLE','decision immutable');
select throws_ok($$delete from public.assignment_change_requests where assignment_id=pg_temp.pid(408)$$,'23514','ASSIGNMENT_CHANGE_REQUEST_IMMUTABLE','request delete forbidden');
insert into results values('reject',pg_temp.command(9,'request','maid-request-0009'));
select lives_ok($$select pg_temp.command(9,'decision','reject-request-0009',request_id=>(select (value->>'requestId')::uuid from results where name='reject'),decision=>'rejected')$$,'reject request');
select ok((select is_current from public.cleaning_assignments where id=pg_temp.pid(409)),'reject retains assignment');
select throws_ok($$select pg_temp.command(9,'decision','second-decision-0009',request_id=>(select (value->>'requestId')::uuid from results where name='reject'))$$,'23514','ASSIGNMENT_CHANGE_REQUEST_ALREADY_DECIDED','no second decision');
insert into results values('stale',pg_temp.command(10,'request','maid-request-0010'));
select lives_ok($$select pg_temp.command(10,'change','supersede-request-0010',3,35)$$,'reassignment supersedes request');
select is((select status from public.assignment_change_requests where assignment_id=pg_temp.pid(410)),'superseded','no ghost pending');
select throws_ok($$select pg_temp.command(10,'decision','stale-request-0010',request_id=>(select (value->>'requestId')::uuid from results where name='stale'))$$,'40001','ASSIGNMENT_CHANGE_REQUEST_STALE','stale cannot cancel new assignment');

insert into results values('started',pg_temp.command(11,'request','maid-request-0011'));
insert into public.cleaning_attempts(cleaning_target_id,assignment_id,maid_profile_id,attempt_number,status,assignment_revision,template_snapshot,room_snapshot)
values(pg_temp.pid(311),pg_temp.pid(411),pg_temp.pid(2),1,'scheduled',2,'{}','{}');
select throws_ok($$select pg_temp.command(11,'change','started-change-0011')$$,'23514','ASSIGNMENT_ALREADY_STARTED','attempt without started_at blocks change');
select throws_ok($$select pg_temp.command(11,'unassign','started-unassign-0011')$$,'23514','ASSIGNMENT_ALREADY_STARTED','attempt blocks unassign');
select throws_ok($$select pg_temp.command(11,'request','started-request-0011')$$,'23514','ASSIGNMENT_CHANGE_REQUEST_EXISTS','scheduled work still rejects duplicate requests');
select throws_ok($$select pg_temp.command(11,'decision','started-decision-0011',request_id=>(select (value->>'requestId')::uuid from results where name='started'),decision=>'approved')$$,'23514','ASSIGNMENT_ALREADY_STARTED','cannot unassign a scheduled attempt without execution CAS');
select lives_ok($$select pg_temp.command(11,'decision','keep-scheduled-0011',request_id=>(select (value->>'requestId')::uuid from results where name='started'),decision=>'rejected')$$,'manager can keep scheduled work');
select throws_ok($$insert into public.cleaning_attempts(cleaning_target_id,assignment_id,maid_profile_id,attempt_number,assignment_revision,template_snapshot,room_snapshot)
values(pg_temp.pid(301),pg_temp.pid(401),pg_temp.pid(2),1,2,'{}','{}')$$,'40001','ASSIGNMENT_VERSION_CONFLICT','stale activation blocked');

select ok(jsonb_array_length(public.list_assignment_change_requests(pg_temp.pid(1)))>=4,'admin request list');
select ok(jsonb_array_length(public.list_assignment_change_requests(pg_temp.pid(2)))>=4,'maid self request list');
select is(jsonb_array_length(public.list_assignment_change_requests(pg_temp.pid(3))),0,'other maid list empty');
select throws_ok($$select public.list_assignment_change_requests(pg_temp.pid(6))$$,'42501','ASSIGNMENT_ACCESS_REQUIRED','developer no business list');
select throws_ok($$select public.list_assignment_change_requests(pg_temp.pid(4))$$,'42501','ASSIGNMENT_ACCESS_REQUIRED','inactive no list');
select throws_ok($$select public.list_assignment_change_requests(pg_temp.pid(1),p_limit=>101)$$,'22023','ASSIGNMENT_QUERY_INVALID','limit 100');
select throws_ok($$select public.list_assignment_change_requests(pg_temp.pid(1),p_from=>now()-interval '32 days')$$,'22023','ASSIGNMENT_QUERY_INVALID','31 day bound');
select throws_ok($$select public.list_assignment_change_requests(pg_temp.pid(1),p_before_at=>now())$$,'22023','ASSIGNMENT_QUERY_INVALID','paired cursor');
select is(jsonb_array_length(public.list_assignment_change_requests(pg_temp.pid(1),p_limit=>1)),1,'bounded first page');
insert into results values('page-one',public.list_assignment_change_requests(pg_temp.pid(1),p_limit=>1)->0);
select ok(not exists(select 1 from jsonb_array_elements(public.list_assignment_change_requests(pg_temp.pid(1),
  p_before_at=>(select (value->>'requestedAt')::timestamptz from results where name='page-one'),
  p_before_id=>(select (value->>'requestId')::uuid from results where name='page-one'))) item
  where item->>'requestId'=(select value->>'requestId' from results where name='page-one')),'cursor next page excludes prior row');
select ok(not exists(select 1 from public.list_developer_audit_events(pg_temp.pid(6)) where event_type like 'assignment.%'
  and (summary ?| array['requestHash','reasonDetail','before_state','after_state','notificationBody'])),'safe developer audit only');
select is((select count(distinct event_type) from public.list_developer_audit_events(pg_temp.pid(6)) where event_type in
  ('assignment.prestart_changed','assignment.prestart_unassigned','assignment.cancellation_requested','assignment.cancellation_decided')),4::bigint,'all four audit event types visible');
select ok(not has_function_privilege('anon','public.change_cleaning_assignment_prestart(uuid,uuid,uuid,bigint,uuid,integer,text,text,text,timestamptz,timestamptz)','execute')
  and not has_function_privilege('authenticated','public.request_assignment_cancellation(uuid,uuid,uuid,bigint,text,text,text,text)','execute'),'privileged RPCs private');
select ok(not has_table_privilege('authenticated','public.assignment_change_requests','INSERT')
  and not has_table_privilege('authenticated','public.assignment_change_requests','UPDATE')
  and not has_table_privilege('authenticated','public.assignment_change_requests','DELETE'),'direct writes revoked');
set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.pid(102)::text,true);
select is((select count(*) from public.assignment_change_requests),4::bigint,'maid self RLS');
select set_config('request.jwt.claim.sub',pg_temp.pid(103)::text,true);
select is((select count(*) from public.assignment_change_requests),0::bigint,'other maid RLS');
select set_config('request.jwt.claim.sub',pg_temp.pid(106)::text,true);
select is((select count(*) from public.assignment_change_requests),0::bigint,'developer RLS zero');
select set_config('request.jwt.claim.sub',pg_temp.pid(101)::text,true);
select is((select count(*) from public.assignment_change_requests),4::bigint,'admin RLS all');
reset role;
select ok(not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace,
  unnest(array['anon','authenticated']) client_role where n.nspname='public'
  and p.proname in ('change_cleaning_assignment_prestart','unassign_cleaning_assignment_prestart',
    'request_assignment_cancellation','decide_assignment_cancellation_request','list_assignment_change_requests')
  and has_function_privilege(client_role,p.oid,'execute')),'all five public RPCs deny client roles/PUBLIC defaults');
update public.profiles set status='upload_only' where id=pg_temp.pid(2);
set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.pid(102)::text,true);
select is((select count(*) from public.assignment_change_requests),0::bigint,'upload-only cannot read general requests');
reset role;
update public.profiles set status='active' where id=pg_temp.pid(2);
-- #720. A maid may request relief without altering active work or earnings.
savepoint request_in_progress;
update public.cleaning_attempts set status='in_progress',execution_version=execution_version+1,
  started_at=clock_timestamp() where assignment_id=pg_temp.pid(411);
update public.cleaning_targets set status='in_progress' where id=pg_temp.pid(311);
select throws_ok($$select pg_temp.command(11,'request','wrong-maid-request-0011',maid=>3)$$,
  '42501','ASSIGNMENT_CHANGE_REQUEST_ACCESS_REQUIRED','no request for another worker');
select throws_ok($$select pg_temp.command(11,'request','stale-maid-request-0011',version=>1)$$,
  '40001','ASSIGNMENT_VERSION_CONFLICT','stale version never reaches the pending queue');
insert into results values('progress',pg_temp.command(11,'request','request-progress-0011'));
select is(pg_temp.command(11,'request','request-progress-0011'),(select value from results where name='progress'),
  'same key in progress replays the original request');
select ok(exists(select 1 from public.cleaning_assignments a join public.cleaning_attempts x on x.assignment_id=a.id
  join public.cleaning_targets t on t.id=a.cleaning_target_id where a.id=pg_temp.pid(411) and a.is_current
  and t.assignment_version=a.revision and t.status='in_progress' and x.status='in_progress' and x.ended_at is null),
  'request keeps current assignment and active attempt');
select lives_ok($$select pg_temp.command(11,'decision','keep-progress-0011',request_id=>(select (value->>'requestId')::uuid from results where name='progress'),decision=>'rejected')$$,'manager can keep active work');
insert into results values('final',pg_temp.command(11,'request','request-final-0011'));
update public.cleaning_attempts set status='field_completed',execution_version=execution_version+1,
  field_completed_at=statement_timestamp(),ended_at=statement_timestamp() where assignment_id=pg_temp.pid(411);
select is((select status from public.assignment_change_requests where id=(select (value->>'requestId')::uuid from results where name='final')),
  'superseded','field completion supersedes an unresolved request');
select ok(not exists(select from public.notifications where source_entity_id=(select value->>'requestId' from results where name='final')
  and requires_action and resolved_at is null),'no action survives completion');
select throws_ok($$select pg_temp.command(11,'request','request-after-complete-0011')$$,
  '23514','ASSIGNMENT_ALREADY_STARTED','completed work is never cancellable by a maid');
rollback to savepoint request_in_progress;
-- #584: effective privileges must deny destructive commands even with BYPASSRLS.
select ok(has_table_privilege('service_role','public.assignment_change_requests','SELECT')
  and has_table_privilege('service_role','public.assignment_change_requests','INSERT')
  and has_table_privilege('service_role','public.assignment_change_requests','UPDATE'),
  'service command read/insert/update grants retained');
select ok(not has_table_privilege('service_role','public.assignment_change_requests','DELETE')
  and not has_table_privilege('service_role','public.assignment_change_requests','TRUNCATE'),
  'service role has no effective delete or truncate privilege');
set local role service_role;
select lives_ok($$select pg_temp.command(12,'request','acl-maid-request-0012')$$,
  'service role can still create a cancellation request through RPC');
select lives_ok($$select pg_temp.command(12,'decision','acl-reject-request-0012',
  request_id=>(select id from public.assignment_change_requests where assignment_id=pg_temp.pid(412)),
  decision=>'rejected')$$,'service role can still decide a cancellation request through RPC');
reset role;
select is((select status from public.assignment_change_requests where assignment_id=pg_temp.pid(412)),
  'rejected','service RPC retains the decided request');
insert into results values('history-before-acl-denials',
  (select jsonb_agg(to_jsonb(r) order by r.id) from public.assignment_change_requests r));
set local role service_role;
select throws_ok($$delete from public.assignment_change_requests$$,'42501',
  'permission denied for table assignment_change_requests','service DELETE denied before row guard');
select throws_ok($$truncate table public.assignment_change_requests$$,'42501',
  'permission denied for table assignment_change_requests','service TRUNCATE denied');
select throws_ok($$truncate table public.assignment_change_requests cascade$$,'42501',
  'permission denied for table assignment_change_requests','service TRUNCATE CASCADE denied');
reset role;
select is((select jsonb_agg(to_jsonb(r) order by r.id) from public.assignment_change_requests r),
  (select value from results where name='history-before-acl-denials'),
  'denied destructive commands preserve every request field and row');
-- 재청소는 원 maid에게만 귀속한다. #27 재배정도 같은 불변식을 재검증한다.
insert into public.cleaning_attempts(id,cleaning_target_id,assignment_id,maid_profile_id,attempt_number,status,assignment_revision,ended_at,end_reason,template_snapshot,room_snapshot)
values(pg_temp.pid(512),pg_temp.pid(312),pg_temp.pid(412),pg_temp.pid(2),1,'rejected',2,now(),'INSPECTION_REJECTED','{}','{}');
insert into public.cleaning_submissions(id,cleaning_attempt_id,client_submission_id,version,status,photo_manifest,submitted_by)
values(pg_temp.pid(612),pg_temp.pid(512),pg_temp.pid(712),1,'rejected','{}',pg_temp.pid(2));
insert into public.inspection_decisions(id,submission_id,decision,reason_code,decided_by)
values(pg_temp.pid(812),pg_temp.pid(612),'rejected','QUALITY_REWORK',pg_temp.pid(1));
insert into public.cleaning_targets(id,room_id,cleaning_kind,source,source_key,original_service_date,effective_service_date,
  available_from,due_at,room_type_snapshot,fee_snapshot,template_snapshot,created_by,reclean_of_attempt_id,reclean_maid_profile_id,
  reclean_of_submission_id,reclean_of_inspection_decision_id)
select pg_temp.pid(313),room_id,'reclean','inspection_reclean','prestart-reclean','2027-10-01','2027-10-01',available_from,due_at,'{}',0,'{}',pg_temp.pid(1),pg_temp.pid(512),pg_temp.pid(2)
  ,pg_temp.pid(612),pg_temp.pid(812)
from public.cleaning_targets where id=pg_temp.pid(312);
select public.save_cleaning_assignment_draft(pg_temp.pid(1),pg_temp.pid(313),pg_temp.pid(2),40,1,'prestart-reclean-draft',repeat('d',64));
select throws_ok($$select pg_temp.command(13,'change','reclean-wrong-maid-0013',3,40)$$,'23514','RECLEAN_MAID_IMMUTABLE','prestart cannot reassign reclean to other maid');
select lives_ok($$select pg_temp.command(13,'change','reclean-sequence-0013',2,41)$$,'reclean sequence change retains original maid');
-- #586: service INSERT remains valid; UPDATE must fail at ACL, before row triggers.
grant select on stayover_case to service_role;
set local role service_role;
select lives_ok($$insert into public.room_occupancy_events(event_key,room_id,reservation_id,event_type,
  effective_at,actor_profile_id,reason_code,after_state)
  select 'authority33-occupancy',room_id,reservation_id,'occupancy_correction',now(),pg_temp.pid(1),'TEST','{}'
  from stayover_case$$,'service occupancy history append retained');
select lives_ok($$insert into public.room_candle_events(room_id,count_before,count_after,reason_code,actor_profile_id,effective_at)
  select room_id,0,0,'TEST',pg_temp.pid(1),now() from stayover_case$$,'service candle history append retained');
reset role;
create temporary table authority_history_before(name text primary key,rows jsonb);
insert into authority_history_before select 'room_occupancy_events',jsonb_agg(to_jsonb(r) order by r.id) from public.room_occupancy_events r;
insert into authority_history_before select 'room_pin_sync_events',jsonb_agg(to_jsonb(r) order by r.id) from public.room_pin_sync_events r;
insert into authority_history_before select 'room_candle_events',jsonb_agg(to_jsonb(r) order by r.id) from public.room_candle_events r;
insert into authority_history_before select 'cleaning_target_schedule_revisions',jsonb_agg(to_jsonb(r) order by r.id) from public.cleaning_target_schedule_revisions r;
insert into authority_history_before select 'reservation_schedule_revisions',jsonb_agg(to_jsonb(r) order by r.id) from public.reservation_schedule_revisions r;
select ok(rows is not null and jsonb_array_length(rows)>0,name||' fixture is nonempty') from authority_history_before order by name;
set local role service_role;
select throws_ok($$update public.room_occupancy_events set id=id$$,'42501','permission denied for table room_occupancy_events','service room_occupancy_events UPDATE denied by ACL');
select throws_ok($$update public.room_pin_sync_events set id=id$$,'42501','permission denied for table room_pin_sync_events','service room_pin_sync_events UPDATE denied by ACL');
select throws_ok($$update public.room_candle_events set id=id$$,'42501','permission denied for table room_candle_events','service room_candle_events UPDATE denied by ACL');
select throws_ok($$update public.cleaning_target_schedule_revisions set id=id$$,'42501','permission denied for table cleaning_target_schedule_revisions','service cleaning_target_schedule_revisions UPDATE denied by ACL');
select throws_ok($$update public.reservation_schedule_revisions set id=id$$,'42501','permission denied for table reservation_schedule_revisions','service reservation_schedule_revisions UPDATE denied by ACL');
reset role;
select is((select jsonb_agg(to_jsonb(r) order by r.id) from public.room_occupancy_events r),(select rows from authority_history_before where name='room_occupancy_events'),'room_occupancy_events all rows and fields preserved');
select is((select jsonb_agg(to_jsonb(r) order by r.id) from public.room_pin_sync_events r),(select rows from authority_history_before where name='room_pin_sync_events'),'room_pin_sync_events all rows and fields preserved');
select is((select jsonb_agg(to_jsonb(r) order by r.id) from public.room_candle_events r),(select rows from authority_history_before where name='room_candle_events'),'room_candle_events all rows and fields preserved');
select is((select jsonb_agg(to_jsonb(r) order by r.id) from public.cleaning_target_schedule_revisions r),(select rows from authority_history_before where name='cleaning_target_schedule_revisions'),'cleaning_target_schedule_revisions all rows and fields preserved');
select is((select jsonb_agg(to_jsonb(r) order by r.id) from public.reservation_schedule_revisions r),(select rows from authority_history_before where name='reservation_schedule_revisions'),'reservation_schedule_revisions all rows and fields preserved');
select * from finish();
rollback;
