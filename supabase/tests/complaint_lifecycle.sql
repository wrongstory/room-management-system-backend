begin;
select no_plan();

create function pg_temp.pid(n integer) returns uuid language sql immutable as $$
  select ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;

insert into auth.users(id) select pg_temp.pid(100+n) from generate_series(1,9)n;
select public.bootstrap_first_developer_profile(
  pg_temp.pid(6),pg_temp.pid(106),'complaint developer','complaint developer','0100',
  repeat('d',64),'complaint-developer-bootstrap'
);
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,
  login_id,login_id_normalized,login_sequence,role,status,must_change_password)
select pg_temp.pid(n),pg_temp.pid(100+n),'complaint-'||n,'complaint-'||n,
  'complaint-'||n,'complaint-'||n,0,
  case when n in (1,4,8,9) then 'admin' else 'maid' end::public.app_role,
  case when n=4 then 'inactive' when n=5 then 'upload_only' when n=7 then 'departed' else 'active' end::public.account_status,
  n=8
from generate_series(1,5)n
union all select pg_temp.pid(7),pg_temp.pid(107),'complaint-7','complaint-7','complaint-7','complaint-7',0,
  'maid'::public.app_role,'departed'::public.account_status,false
union all select pg_temp.pid(8),pg_temp.pid(108),'complaint-8','complaint-8','complaint-8','complaint-8',0,
  'admin'::public.app_role,'active'::public.account_status,true
union all select pg_temp.pid(9),pg_temp.pid(109),'complaint-9','complaint-9','complaint-9','complaint-9',0,
  'admin'::public.app_role,'active'::public.account_status,false;

insert into auth.sessions(id,user_id)
select pg_temp.pid(900+n),pg_temp.pid(100+n) from generate_series(1,9)n;

create function pg_temp.approved_source(
  n integer,p_maid integer default 2,p_age interval default interval '1 day',
  p_submission_status public.submission_status default 'approved',p_inspection text default 'approved',
  p_target_source text default 'manual_room_request'
) returns uuid language plpgsql as $$
declare v_room public.rooms; v_target uuid:=pg_temp.pid(1000+n); v_assignment uuid:=pg_temp.pid(2000+n);
  v_attempt uuid:=pg_temp.pid(3000+n); v_submission uuid:=pg_temp.pid(4000+n);
  v_inspection uuid:=pg_temp.pid(4500+n); v_earning uuid:=pg_temp.pid(5000+n);
  v_at timestamptz:=transaction_timestamp()-p_age;
begin
  select * into v_room from public.rooms order by room_number offset n limit 1;
  insert into public.cleaning_targets(id,room_id,cleaning_kind,source,source_key,original_service_date,
    effective_service_date,available_from,due_at,status,assignment_version,room_type_snapshot,
    fee_snapshot,template_snapshot,created_by)
  values(v_target,v_room.id,
    (case when p_target_source in ('inspection_reclean','post_approval_complaint_reclean')
      then 'reclean' else 'additional' end)::public.cleaning_kind,
    p_target_source,'complaint-source-'||n,
    (v_at at time zone 'Asia/Seoul')::date,(v_at at time zone 'Asia/Seoul')::date,
    v_at-interval '2 hours',v_at+interval '2 hours',
    (case when p_submission_status='approved' and p_inspection='approved' then 'approved' else 'rejected' end)::public.cleaning_target_status,
    1,jsonb_build_object('id',v_room.room_type_id),15000,'{}'::jsonb,pg_temp.pid(1));
  insert into public.cleaning_assignments(id,cleaning_target_id,maid_profile_id,service_date,
    sequence_number,revision,is_current,notified_at,changed_by)
  values(v_assignment,v_target,pg_temp.pid(p_maid),(v_at at time zone 'Asia/Seoul')::date,n+1,1,true,v_at-interval '2 hours',pg_temp.pid(1));
  insert into public.cleaning_attempts(id,cleaning_target_id,assignment_id,maid_profile_id,attempt_number,
    status,assignment_revision,started_at,field_completed_at,ended_at,template_snapshot,room_snapshot)
  values(v_attempt,v_target,v_assignment,pg_temp.pid(p_maid),1,
    (case when p_submission_status='approved' and p_inspection='approved' then 'approved' else 'rejected' end)::public.attempt_status,
    1,v_at-interval '90 minutes',v_at-interval '30 minutes',v_at-interval '20 minutes',
    '{}'::jsonb,jsonb_build_object('roomId',v_room.id));
  insert into public.cleaning_submissions(id,cleaning_attempt_id,client_submission_id,version,status,
    photo_manifest,submitted_by,submitted_at)
  values(v_submission,v_attempt,pg_temp.pid(6000+n),1,p_submission_status,'{}',pg_temp.pid(p_maid),v_at-interval '10 minutes');
  insert into public.inspection_decisions(id,submission_id,decision,reason_code,decided_by,decided_at)
  values(v_inspection,v_submission,p_inspection,'QUALITY_OK',pg_temp.pid(1),v_at);
  insert into public.earnings(id,earning_entitlement_id,submission_id,maid_profile_id,earned_on,base_amount,bomb_room_bonus)
  values(v_earning,v_submission,v_submission,pg_temp.pid(p_maid),(v_at at time zone 'Asia/Seoul')::date,15000,0);
  return v_earning;
end $$;

select pg_temp.approved_source(1,2,interval '30 days');
select pg_temp.approved_source(2,2,interval '30 days 1 second');
select pg_temp.approved_source(3,2,interval '1 day','rejected','rejected');
select pg_temp.approved_source(5,2,interval '1 day');
select pg_temp.approved_source(6,2,interval '1 day');
select pg_temp.approved_source(7,2,interval '1 day');
select pg_temp.approved_source(8,2,interval '1 day');

create temporary table complaint_results(label text primary key,value jsonb);
insert into complaint_results values('boundary',public.create_complaint_case(
  pg_temp.pid(1),pg_temp.pid(5001),'cleanliness_general',0,'complaint-create-boundary',repeat('a',64)));
select is((select value->>'status' from complaint_results where label='boundary'),'received',
  'approval age does not change valid complaint provenance');
insert into complaint_results values('over-window',public.create_complaint_case(pg_temp.pid(1),pg_temp.pid(5002),
  'cleanliness_general',0,'complaint-create-over',repeat('b',64)));
select is((select value->>'status' from complaint_results where label='over-window'),'received',
  'approval plus more than 30 days remains eligible for complaint intake');
select throws_ok($$select public.create_complaint_case(pg_temp.pid(1),pg_temp.pid(5003),
  'cleanliness_general',0,'complaint-create-rejected',repeat('c',64))$$,
  '55000','COMPLAINT_SOURCE_NOT_APPROVED','rejected provenance is not complaint intake provenance');
select throws_ok($$select public.create_complaint_case(pg_temp.pid(1),pg_temp.pid(5005),
  'free-form customer text',0,'complaint-create-free-text',repeat('d',64))$$,
  '22023','INVALID_COMPLAINT_CATEGORY','category is source controlled');
select throws_ok($$select public.create_complaint_case(pg_temp.pid(1),pg_temp.pid(5005),
  'cleanliness_general',null,'complaint-create-null-cas',repeat('d',64))$$,
  '40001','STALE_VERSION','null create CAS fails closed');

insert into complaint_results values('main',public.create_complaint_case(
  pg_temp.pid(1),pg_temp.pid(5005),'bathroom_cleanliness',0,'complaint-create-main',repeat('e',64)));
select is(public.create_complaint_case(pg_temp.pid(1),pg_temp.pid(5005),'bathroom_cleanliness',0,
  'complaint-create-main',repeat('e',64)),(select value from complaint_results where label='main'),
  'same idempotency key and canonical hash replay the exact receipt');
select throws_ok($$select public.create_complaint_case(pg_temp.pid(1),pg_temp.pid(5005),
  'bathroom_cleanliness',0,'complaint-create-main',repeat('f',64))$$,
  '23505','IDEMPOTENCY_KEY_REUSED','same idempotency key with a different payload hash fails');

select throws_ok($$select public.create_complaint_case(pg_temp.pid(6),pg_temp.pid(5006),
  'cleanliness_general',0,'complaint-developer',repeat('1',64))$$,'42501','ADMIN_REQUIRED','developer cannot create complaints');
select throws_ok($$select public.create_complaint_case(pg_temp.pid(4),pg_temp.pid(5006),
  'cleanliness_general',0,'complaint-inactive',repeat('2',64))$$,'42501','ADMIN_REQUIRED','inactive admin is denied');
select throws_ok($$select public.create_complaint_case(pg_temp.pid(8),pg_temp.pid(5006),
  'cleanliness_general',0,'complaint-temporary',repeat('3',64))$$,'42501','ADMIN_REQUIRED','temporary-password admin is denied');
select throws_ok($$select public.create_complaint_case(pg_temp.pid(5),pg_temp.pid(5006),
  'cleanliness_general',0,'complaint-upload-only',repeat('4',64))$$,'42501','ADMIN_REQUIRED','upload-only maid is denied');

select public.start_complaint_review(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='main'),1,
  'complaint-review-main',repeat('5',64));
select throws_ok($$select public.decide_complaint_case(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='main'),2,
  'confirmed',-1,false,'complaint-penalty-low',repeat('6',64))$$,
  '22023','INVALID_COMPLAINT_PENALTY','negative penalty is rejected');
select throws_ok($$select public.decide_complaint_case(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='main'),2,
  'confirmed',11,false,'complaint-penalty-high',repeat('7',64))$$,
  '22023','INVALID_COMPLAINT_PENALTY','penalty above ten is rejected');

create temporary table payroll_before as select
  (select count(*) from public.earnings) earnings_count,
  (select count(*) from public.payroll_cycles) cycles_count,
  (select count(*) from public.payroll_items) items_count;
insert into complaint_results values('decision',public.decide_complaint_case(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='main'),2,
  'confirmed',0,true,'complaint-decision-main',repeat('8',64)));
select is((select value->'currentDecision'->>'penaltyScore' from complaint_results where label='decision'),'0',
  'zero penalty is accepted as evaluation data');
select ok((select (select count(*) from public.earnings)=earnings_count
  and (select count(*) from public.payroll_cycles)=cycles_count
  and (select count(*) from public.payroll_items)=items_count from payroll_before),
  'complaint decision creates no earning, adjustment, or payroll side effect');

select throws_ok($$select public.respond_to_complaint(pg_temp.pid(3),
  (select (value->>'id')::uuid from complaint_results where label='main'),3,
  'acknowledged',null,'complaint-cross-maid',repeat('9',64))$$,
  '42501','COMPLAINT_MAID_MISMATCH','another maid cannot respond');
insert into complaint_results values('appeal',public.respond_to_complaint(pg_temp.pid(2),
  (select (value->>'id')::uuid from complaint_results where label='main'),3,
  'appealed','evidence_misinterpreted','complaint-appeal-main',repeat('a',64)));
select is((select value->>'status' from complaint_results where label='appeal'),'appealed',
  'owner maid may submit one source-controlled appeal');
select throws_ok($$select public.respond_to_complaint(pg_temp.pid(2),
  (select (value->>'id')::uuid from complaint_results where label='main'),4,
  'appealed','timeline_mismatch','complaint-appeal-twice',repeat('b',64))$$,
  '55000','COMPLAINT_INVALID_TRANSITION','a second response is rejected');
select throws_ok($$select public.close_complaint_case(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='main'),4,
  'complaint-close-unresolved',repeat('c',64))$$,
  '55000','COMPLAINT_APPEAL_UNRESOLVED','unresolved appeal cannot close');

insert into complaint_results values('correction',public.correct_complaint_decision(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='main'),4,
  'unverifiable',10,false,'complaint-correct-main',repeat('d',64)));
select is((select value->'currentDecision'->>'penaltyScore' from complaint_results where label='correction'),'10',
  'ten is an accepted evaluation-only correction penalty');
select is((select count(*) from public.complaint_decisions where complaint_case_id=
  (select (value->>'id')::uuid from complaint_results where label='main')),2::bigint,
  'correction preserves the initial decision and appends a linked version');
select is((select decision_version from public.complaint_decisions where complaint_case_id=
  (select (value->>'id')::uuid from complaint_results where label='main') order by decision_version desc limit 1),2,
  'correction advances immutable decision version');

insert into complaint_results values('closed',public.close_complaint_case(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='main'),5,
  'complaint-close-main',repeat('e',64)));
select is((select value->>'status' from complaint_results where label='closed'),'closed','resolved appeal closes');
select throws_ok($$select public.start_complaint_review(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='main'),6,
  'complaint-reopen-main',repeat('f',64))$$,'55000','COMPLAINT_INVALID_TRANSITION','closed case never reopens');
insert into complaint_results values('closed-correction',public.correct_complaint_decision(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='main'),6,
  'false',0,false,'complaint-correct-closed',repeat('1',64)));
select is((select value->>'status' from complaint_results where label='closed-correction'),'closed',
  'post-close correction appends history without reopening');
select is((select value->>'responseDeadline' from complaint_results where label='closed-correction'),
  (select value->>'responseDeadline' from complaint_results where label='decision'),
  'correction never resets the first-decision response window');

select is((select count(*) from public.audit_events where event_type like 'complaint.%'),9::bigint,
  'each successful lifecycle mutation appends one bounded audit event');
select is((select count(*) from private.notification_delivery_outbox o join public.notifications n on n.id=o.notification_id
  where n.category like 'complaint_%'),(select count(*) from public.notifications n
    join private.notification_event_catalog c on c.event_family=n.event_family
    where n.category like 'complaint_%' and c.push_eligible),
  'only push-eligible complaint notifications enter typed outbox atomically');

insert into complaint_results values('pre-corrected',public.create_complaint_case(
  pg_temp.pid(1),pg_temp.pid(5001),'damage_or_loss',0,'complaint-create-pre-corrected',repeat('2',64)));
select public.start_complaint_review(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='pre-corrected'),1,
  'complaint-review-pre-corrected',repeat('3',64));
select public.decide_complaint_case(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='pre-corrected'),2,
  'confirmed',1,true,'complaint-decide-pre-corrected',repeat('4',64));
select public.correct_complaint_decision(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='pre-corrected'),3,
  'unverifiable',2,false,'complaint-correct-before-response',repeat('5',64));
insert into complaint_results values('appeal-after-correction',public.respond_to_complaint(pg_temp.pid(2),
  (select (value->>'id')::uuid from complaint_results where label='pre-corrected'),4,
  'appealed','timeline_mismatch','complaint-appeal-after-correction',repeat('6',64)));
select is((select value->'maidResponse'->>'decisionId' from complaint_results where label='appeal-after-correction'),
  (select id::text from public.complaint_decisions where complaint_case_id=
    (select (value->>'id')::uuid from complaint_results where label='pre-corrected') and decision_version=1),
  'pre-response correction preserves the one response right against the initial decision');
select throws_ok($$select public.close_complaint_case(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='pre-corrected'),5,
  'complaint-close-pre-corrected-appeal',repeat('7',64))$$,
  '55000','COMPLAINT_APPEAL_UNRESOLVED','a correction before the appeal does not resolve that appeal');
select public.correct_complaint_decision(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='pre-corrected'),5,
  'false',0,false,'complaint-correct-after-response',repeat('8',64));
select lives_ok($$select public.close_complaint_case(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='pre-corrected'),6,
  'complaint-close-post-appeal-correction',repeat('9',64))$$,
  'only a correction appended after the appeal permits close');

insert into complaint_results values('deadline-equal',public.create_complaint_case(
  pg_temp.pid(1),pg_temp.pid(5006),'amenity_missing',0,'complaint-create-deadline-equal',repeat('2',64)));
select public.start_complaint_review(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='deadline-equal'),1,
  'complaint-review-deadline-equal',repeat('3',64));
select public.decide_complaint_case(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='deadline-equal'),2,
  'confirmed',0,false,'complaint-decide-deadline-equal',repeat('4',64));
alter table public.complaint_cases disable trigger complaint_case_projection_guard;
update public.complaint_cases set
  first_decided_at=transaction_timestamp()-interval '7 days',
  response_deadline=transaction_timestamp()
where id=(select (value->>'id')::uuid from complaint_results where label='deadline-equal');
alter table public.complaint_cases enable trigger complaint_case_projection_guard;
select lives_ok($$select public.respond_to_complaint(pg_temp.pid(2),
  (select (value->>'id')::uuid from complaint_results where label='deadline-equal'),3,
  'acknowledged',null,'complaint-response-deadline-equal',repeat('5',64))$$,
  'maid response is accepted at the inclusive seven-day deadline');

insert into complaint_results values('deadline-past',public.create_complaint_case(
  pg_temp.pid(1),pg_temp.pid(5007),'odor_or_smoke',0,'complaint-create-deadline-past',repeat('6',64)));
select public.start_complaint_review(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='deadline-past'),1,
  'complaint-review-deadline-past',repeat('7',64));
select public.decide_complaint_case(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='deadline-past'),2,
  'unverifiable',0,false,'complaint-decide-deadline-past',repeat('8',64));
alter table public.complaint_cases disable trigger complaint_case_projection_guard;
update public.complaint_cases set
  first_decided_at=transaction_timestamp()-interval '7 days'-interval '1 microsecond',
  response_deadline=transaction_timestamp()-interval '1 microsecond'
where id=(select (value->>'id')::uuid from complaint_results where label='deadline-past');
alter table public.complaint_cases enable trigger complaint_case_projection_guard;
select lives_ok($$select public.respond_to_complaint(pg_temp.pid(2),
  (select (value->>'id')::uuid from complaint_results where label='deadline-past'),3,
  'appealed','timeline_mismatch','complaint-response-deadline-past',repeat('9',64))$$,
  'maid response remains available after the attention threshold');
select is((select status::text from public.complaint_cases
  where id=(select (value->>'id')::uuid from complaint_results where label='deadline-past')),
  'appealed','late response records the same immutable appeal transition');

insert into complaint_results values('close-boundary',public.create_complaint_case(
  pg_temp.pid(1),pg_temp.pid(5008),'access_or_handover',0,'complaint-create-close-boundary',repeat('a',64)));
select public.start_complaint_review(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='close-boundary'),1,
  'complaint-review-close-boundary',repeat('b',64));
select public.decide_complaint_case(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='close-boundary'),2,
  'false',0,false,'complaint-decide-close-boundary',repeat('c',64));
alter table public.complaint_cases disable trigger complaint_case_projection_guard;
update public.complaint_cases set
  first_decided_at=transaction_timestamp()-interval '7 days',
  response_deadline=transaction_timestamp()
where id=(select (value->>'id')::uuid from complaint_results where label='close-boundary');
alter table public.complaint_cases enable trigger complaint_case_projection_guard;
select throws_ok($$select public.close_complaint_case(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='close-boundary'),3,
  'complaint-close-deadline-equal',repeat('d',64))$$,
  '55000','COMPLAINT_RESPONSE_REQUIRED','no-response case cannot close at the attention threshold');
alter table public.complaint_cases disable trigger complaint_case_projection_guard;
update public.complaint_cases set
  first_decided_at=transaction_timestamp()-interval '7 days'-interval '1 microsecond',
  response_deadline=transaction_timestamp()-interval '1 microsecond'
where id=(select (value->>'id')::uuid from complaint_results where label='close-boundary');
alter table public.complaint_cases enable trigger complaint_case_projection_guard;
select throws_ok($$select public.close_complaint_case(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='close-boundary'),3,
  'complaint-close-deadline-past',repeat('e',64))$$,
  '55000','COMPLAINT_RESPONSE_REQUIRED','time passage alone never closes the maid response right');

select is((select bool_and(not requires_action) from public.notifications
  where category in ('complaint_received','complaint_corrected','complaint_acknowledged','complaint_closed')),true,
  'received, correction, acknowledgement, and close notices are informational');
select is((select bool_and(requires_action) from public.notifications
  where category in ('complaint_decided','complaint_appealed')),true,
  'initial decision and unresolved appeal notices retain their intended action flag');

select ok(not exists(select 1 from information_schema.columns where table_schema='public'
  and table_name in ('complaint_cases','complaint_decisions','complaint_maid_responses','complaint_case_events')
  and column_name ~ '(note|detail|body|customer|phone|pin|photo|locator|payload|error)'),
  'complaint tables expose no free-text, PII, PIN, locator, payload, or raw-error columns');

select throws_ok($$update public.complaint_decisions set penalty_score=1$$,
  '55000','COMPLAINT_HISTORY_IMMUTABLE','decision history rejects update');
select throws_ok($$delete from public.complaint_maid_responses$$,
  '55000','COMPLAINT_HISTORY_IMMUTABLE','maid response history rejects delete');
select throws_ok($$delete from public.complaint_cases$$,
  '55000','COMPLAINT_CASE_DELETE_FORBIDDEN','complaint cases cannot be deleted');

select ok(has_function_privilege('service_role','public.create_complaint_case(uuid,uuid,text,bigint,text,text)','EXECUTE')
  and has_function_privilege('service_role','public.list_complaint_cases_page(uuid,timestamptz,timestamptz,timestamptz,uuid,integer)','EXECUTE')
  and not has_function_privilege('authenticated','public.create_complaint_case(uuid,uuid,text,bigint,text,text)','EXECUTE'),
  'Data API grants expose reviewed complaint RPCs only to service_role');
select ok(has_function_privilege('authenticated','private.complaint_rls_session_is_active()','EXECUTE')
  and not has_function_privilege('anon','private.complaint_rls_session_is_active()','EXECUTE')
  and not has_function_privilege('service_role','private.complaint_rls_session_is_active()','EXECUTE'),
  'session predicate grants only the authenticated policy execution role');
select lives_ok($$select public.record_authorization_denial(pg_temp.pid(6),
  'edge.authorization.complaints','COMPLAINT_ACCESS_REQUIRED',clock_timestamp())$$,
  'complaint authorization denial uses a source-controlled aggregate');
select is((select count(*) from private.actor_authorization_denial_aggregates
  where source='edge.authorization.complaints' and reason_code='COMPLAINT_ACCESS_REQUIRED'),1::bigint,
  'complaint authorization denial records no raw route or payload');
select ok(not exists(select 1 from (values('anon'),('authenticated')) r(role_name)
  cross join (values('complaint_cases'),('complaint_decisions'),('complaint_maid_responses'),('complaint_case_events')) t(table_name)
  cross join unnest(array['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p(privilege)
  where has_table_privilege(r.role_name,'public.'||t.table_name,p.privilege)),
  'anon and authenticated have no raw complaint write privilege');
select throws_ok($$select public.list_complaint_cases_page(pg_temp.pid(1),transaction_timestamp()-interval '32 days',
  transaction_timestamp(),null,null,50)$$,'22023','COMPLAINT_PERIOD_INVALID','list period is bounded to 31 days');
select throws_ok($$select public.list_complaint_cases_page(pg_temp.pid(1),transaction_timestamp()-interval '1 day',
  transaction_timestamp()+interval '1 day',null,null,101)$$,'22023','COMPLAINT_PAGE_LIMIT_INVALID','list page is bounded to 100');
select throws_ok($$select public.list_complaint_cases_page(pg_temp.pid(1),transaction_timestamp()-interval '1 day',
  transaction_timestamp()+interval '1 day',transaction_timestamp(),null,50)$$,'22023','INVALID_COMPLAINT_CURSOR','partial cursor is rejected');

create temporary table complaint_rls_counts as select
  (select count(*) from public.complaint_cases) all_cases,
  (select count(*) from public.complaint_decisions) all_decisions,
  (select count(*) from public.complaint_maid_responses) all_responses,
  (select count(*) from public.complaint_case_events) all_events,
  (select count(*) from public.complaint_cases where maid_profile_id=pg_temp.pid(2)) maid_cases,
  (select count(*) from public.complaint_decisions d join public.complaint_cases c
    on c.id=d.complaint_case_id where c.maid_profile_id=pg_temp.pid(2)) maid_decisions,
  (select count(*) from public.complaint_maid_responses r join public.complaint_cases c
    on c.id=r.complaint_case_id where c.maid_profile_id=pg_temp.pid(2)) maid_responses,
  (select count(*) from public.complaint_case_events e join public.complaint_cases c
    on c.id=e.complaint_case_id where c.maid_profile_id=pg_temp.pid(2)) maid_events;
grant select on complaint_rls_counts to authenticated;

set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000101';
set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000101"}';
select is((select count(*) from public.complaint_cases),0::bigint,
  'missing session claim hides complaint_cases');
select is((select count(*) from public.complaint_decisions),0::bigint,
  'missing session claim hides complaint_decisions');
select is((select count(*) from public.complaint_maid_responses),0::bigint,
  'missing session claim hides complaint_maid_responses');
select is((select count(*) from public.complaint_case_events),0::bigint,
  'missing session claim hides complaint_case_events');

set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000101","session_id":"not-a-uuid"}';
select is((select count(*) from public.complaint_cases),0::bigint,
  'malformed session claim hides complaint_cases without a cast error');
select is((select count(*) from public.complaint_decisions),0::bigint,
  'malformed session claim hides complaint_decisions without a cast error');
select is((select count(*) from public.complaint_maid_responses),0::bigint,
  'malformed session claim hides complaint_maid_responses without a cast error');
select is((select count(*) from public.complaint_case_events),0::bigint,
  'malformed session claim hides complaint_case_events without a cast error');

set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000101","session_id":"10000000-0000-4000-8000-000000000999"}';
select is((select count(*) from public.complaint_cases),0::bigint,
  'missing auth.sessions row hides complaint_cases');
select is((select count(*) from public.complaint_decisions),0::bigint,
  'missing auth.sessions row hides complaint_decisions');
select is((select count(*) from public.complaint_maid_responses),0::bigint,
  'missing auth.sessions row hides complaint_maid_responses');
select is((select count(*) from public.complaint_case_events),0::bigint,
  'missing auth.sessions row hides complaint_case_events');

set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000101","session_id":"10000000-0000-4000-8000-000000000902"}';
select is((select count(*) from public.complaint_cases),0::bigint,
  'session bound to another auth user hides complaint_cases');
select is((select count(*) from public.complaint_decisions),0::bigint,
  'session bound to another auth user hides complaint_decisions');
select is((select count(*) from public.complaint_maid_responses),0::bigint,
  'session bound to another auth user hides complaint_maid_responses');
select is((select count(*) from public.complaint_case_events),0::bigint,
  'session bound to another auth user hides complaint_case_events');

reset role;
update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id=pg_temp.pid(901);
set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000101';
set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000101","session_id":"10000000-0000-4000-8000-000000000901"}';
select is((select count(*) from public.complaint_cases),0::bigint,
  'expired auth session hides complaint_cases');
select is((select count(*) from public.complaint_decisions),0::bigint,
  'expired auth session hides complaint_decisions');
select is((select count(*) from public.complaint_maid_responses),0::bigint,
  'expired auth session hides complaint_maid_responses');
select is((select count(*) from public.complaint_case_events),0::bigint,
  'expired auth session hides complaint_case_events');
reset role;
update auth.sessions set not_after=null where id=pg_temp.pid(901);

set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000101';
set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000101","session_id":"10000000-0000-4000-8000-000000000901"}';
select is((select count(*) from public.complaint_cases),(select all_cases from pg_temp.complaint_rls_counts),
  'valid exact admin session authorizes complaint_cases');
select is((select count(*) from public.complaint_decisions),(select all_decisions from pg_temp.complaint_rls_counts),
  'valid exact admin session authorizes complaint_decisions');
select is((select count(*) from public.complaint_maid_responses),(select all_responses from pg_temp.complaint_rls_counts),
  'valid exact admin session authorizes complaint_maid_responses');
select is((select count(*) from public.complaint_case_events),(select all_events from pg_temp.complaint_rls_counts),
  'valid exact admin session authorizes complaint_case_events');
reset role;

set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000102';
set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000102","session_id":"10000000-0000-4000-8000-000000000902"}';
select is((select count(*) from public.complaint_cases),(select maid_cases from pg_temp.complaint_rls_counts),
  'active password-complete maid sees only self complaints');
select is((select count(*) from public.complaint_decisions),(select maid_decisions from pg_temp.complaint_rls_counts),
  'active password-complete maid sees only self complaint decisions');
select is((select count(*) from public.complaint_maid_responses),(select maid_responses from pg_temp.complaint_rls_counts),
  'active password-complete maid sees only self complaint responses');
select is((select count(*) from public.complaint_case_events),(select maid_events from pg_temp.complaint_rls_counts),
  'active password-complete maid sees only self complaint events');
select is((select count(*) from public.complaint_cases where maid_profile_id=pg_temp.pid(3)),0::bigint,
  'maid RLS denies cross-maid rows');
reset role;

set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000106';
set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000106","session_id":"10000000-0000-4000-8000-000000000906"}';
select is((select count(*) from public.complaint_cases),0::bigint,'developer RLS sees no complaint cases');
reset role;

set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000104';
set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000104","session_id":"10000000-0000-4000-8000-000000000904"}';
select is((select count(*) from public.complaint_cases),0::bigint,'inactive admin RLS sees no complaint cases');
reset role;

set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000108';
set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000108","session_id":"10000000-0000-4000-8000-000000000908"}';
select is((select count(*) from public.complaint_cases),0::bigint,
  'temporary-password admin RLS sees no complaint cases');
reset role;

-- #586: owner-definer RPC still generates an identity without direct sequence grants.
select pg_temp.approved_source(9,2,interval '1 day');
create temporary table authority_complaint_before as select id,to_jsonb(e) as row_value from public.complaint_case_events e;
grant select,insert on complaint_results to service_role;
set local role service_role;
insert into complaint_results values('authority33',public.create_complaint_case(
  pg_temp.pid(1),pg_temp.pid(5009),'cleanliness_general',0,'complaint-authority33',repeat('7',64)));
reset role;
select is((select value->>'status' from complaint_results where label='authority33'),'received',
  'service complaint RPC succeeds after sequence privilege revocation');
select is((select count(*) from public.complaint_case_events e
  where e.complaint_case_id=(select (value->>'id')::uuid from complaint_results where label='authority33')
    and e.id>0 and e.event_type='received'),1::bigint,'normal complaint append generates one identity');
select ok(not exists(select 1 from authority_complaint_before b left join public.complaint_case_events e on e.id=b.id
  where e.id is null or to_jsonb(e) is distinct from b.row_value),'prior complaint events retain all rows and fields');
-- No nextval/setval denial probes: sequence changes would survive rollback if a guard regressed.
select ok(not has_sequence_privilege('service_role','public.complaint_case_events_id_seq','USAGE')
  and not has_sequence_privilege('service_role','public.complaint_case_events_id_seq','UPDATE'),
  'service cannot advance or reset the sequence directly');
set local role service_role;
select throws_ok($$select last_value from public.complaint_case_events_id_seq$$,'42501',
  'permission denied for sequence complaint_case_events_id_seq','direct sequence read is denied');
reset role;

-- Both intake paths share key/hash receipts; selecting the same inspected
-- visit by ID preserves the original earning when it exists.
insert into complaint_results values('inspected-existing',public.create_inspected_complaint_case(
  pg_temp.pid(1),pg_temp.pid(901),pg_temp.pid(4502),'bedding_quality',0,'inspected-legacy-source',repeat('1',64)));
select is((select value->>'originalEarningId' from complaint_results where label='inspected-existing'),pg_temp.pid(5002)::text,
  'an old approved decision preserves the original earning independent of its age');
select throws_ok($$select public.create_complaint_case(pg_temp.pid(1),pg_temp.pid(5002),'bedding_quality',0,
  'inspected-legacy-source',repeat('2',64))$$,'23505','IDEMPOTENCY_KEY_REUSED','key cannot be reused across source selectors');
select throws_ok($$select public.list_complaint_inspection_sources(pg_temp.pid(2),pg_temp.pid(902),current_date,null,null,40)$$,
  '42501','ADMIN_REQUIRED','a maid cannot enumerate other inspected visits');
select throws_ok($$select public.create_inspected_complaint_case(pg_temp.pid(2),pg_temp.pid(902),pg_temp.pid(4502),
  'bedding_quality',0,'inspected-maid-denied',repeat('3',64))$$,'42501','ADMIN_REQUIRED','only an admin can open a case');
select throws_ok($$select public.create_inspected_complaint_case(pg_temp.pid(1),pg_temp.pid(902),pg_temp.pid(4502),
  'bedding_quality',0,'inspected-legacy-source',repeat('1',64))$$,'42501','SESSION_REVOKED','foreign session cannot replay a receipt');
select throws_ok($$select public.create_inspected_complaint_case(pg_temp.pid(1),pg_temp.pid(901),pg_temp.pid(4002),
  'bedding_quality',0,'inspected-submission-id',repeat('4',64))$$,'55000','COMPLAINT_SOURCE_NOT_INSPECTED',
  'a submitted work ID cannot stand in for an actual inspection decision');
select throws_ok($$select public.list_complaint_inspection_sources(pg_temp.pid(1),pg_temp.pid(901),current_date,null,null,101)$$,
  '22023','INVALID_COMPLAINT_SOURCE_QUERY','source list bounds the lookahead');

create temp table inspected_page as select (field_completed_at at time zone 'Asia/Seoul')::date as day from public.cleaning_attempts
  where id=pg_temp.pid(3005);
select is(jsonb_array_length(public.list_complaint_inspection_sources(pg_temp.pid(1),pg_temp.pid(901),day,null,null,1)),
  2,'first source page includes one lookahead') from inspected_page;
select is(public.list_complaint_inspection_sources(pg_temp.pid(1),pg_temp.pid(901),day,null,(page->0->>'inspectionDecisionId')::uuid,1)->0,
  page->1,'strict decision cursor returns the lookahead as the next item')
from inspected_page cross join lateral (select public.list_complaint_inspection_sources(pg_temp.pid(1),pg_temp.pid(901),day,null,null,1) page) first_page;
select is(public.list_complaint_inspection_sources(pg_temp.pid(1),pg_temp.pid(901),day,pg_temp.pid(99999),null,10),'[]'::jsonb,
  'room scope cannot leak another room') from inspected_page;
insert into complaint_results values('inspected-rejected',public.create_inspected_complaint_case(
  pg_temp.pid(1),pg_temp.pid(901),pg_temp.pid(4503),'cleanliness_general',0,'inspected-rejected',repeat('5',64)));
select throws_ok($$update public.complaint_cases set original_earning_id=pg_temp.pid(5003),version=version+1 where
  id=(select (value->>'id')::uuid from complaint_results where label='inspected-rejected')$$,
  '55000','COMPLAINT_CASE_SOURCE_IMMUTABLE','a nullable earning link cannot be attached later');
select public.start_complaint_review(pg_temp.pid(1),(select (value->>'id')::uuid from complaint_results where label='inspected-rejected'),1,
  'inspected-rejected-review',repeat('6',64));
insert into complaint_results values('inspected-penalty',public.decide_complaint_case(pg_temp.pid(1),
  (select (value->>'id')::uuid from complaint_results where label='inspected-rejected'),2,'confirmed',2,true,
  'inspected-rejected-penalty',repeat('7',64)));
select is((select value#>>'{currentDecision,penaltyScore}' from complaint_results where label='inspected-penalty'),'2',
  'the rejected visit supports an explicit subsequent penalty decision');
select throws_ok($$select public.materialize_complaint_rework(pg_temp.pid(1), (select (value->>'id')::uuid
  from complaint_results where label='inspected-penalty'),3,(select (value->>'currentDecisionId')::uuid
  from complaint_results where label='inspected-penalty'),pg_temp.pid(2),0,'inspected-duplicate-reclean',repeat('8',64))$$,
  '55000','COMPLAINT_SOURCE_NOT_APPROVED','a new complaint cannot duplicate the inspection rejection reclean');

-- #647 uses a real maid account without any cleaning, inspection, or earning.
insert into auth.users(id) values(pg_temp.pid(110));
insert into auth.sessions(id,user_id) values(pg_temp.pid(910),pg_temp.pid(110));
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,
  login_id,login_id_normalized,login_sequence,role,status,must_change_password)
values(pg_temp.pid(10),pg_temp.pid(110),'manual-penalty maid','manual-penalty maid',
  'manual-penalty-maid','manual-penalty-maid',0,'maid','active',false);
create function pg_temp.manual_penalty(p_reason text default E' \t장비 반환 안내를 다시 확인해 주세요.\n두 번째 안내입니다. ',
  p_key text default 'manual-penalty-key',p_hash text default repeat('9',64)) returns jsonb language sql as $$
  select public.create_manual_maid_penalty(pg_temp.pid(1),pg_temp.pid(901),pg_temp.pid(10),3,p_reason,0,p_key,p_hash)
$$;
create function pg_temp.manual_penalty_id() returns uuid language sql stable as $$
  select (value->>'id')::uuid from complaint_results where label='manual-penalty'
$$;
select throws_ok($$select pg_temp.manual_penalty(E' \n\t　','manual-penalty-blank')$$,
  '22023','INVALID_MANUAL_MAID_PENALTY','blank reasons cannot create penalties');
select throws_ok($$select pg_temp.manual_penalty(repeat('가',501),'manual-penalty-long')$$,
  '22023','INVALID_MANUAL_MAID_PENALTY','the normalized reason is limited to 500 characters');
select throws_ok($$select public.create_manual_maid_penalty(pg_temp.pid(1),pg_temp.pid(901),
  pg_temp.pid(1),3,'test',0,'manual-penalty-wrong-target',repeat('9',64))$$,
  '22023','INVALID_MANUAL_MAID_PENALTY_TARGET','an admin cannot be selected as a maid');
select ok(not has_function_privilege('anon','public.create_manual_maid_penalty(uuid,uuid,uuid,integer,text,bigint,text,text)','execute')
  and not has_function_privilege('authenticated','public.create_manual_maid_penalty(uuid,uuid,uuid,integer,text,bigint,text,text)','execute')
  and has_function_privilege('service_role','public.create_manual_maid_penalty(uuid,uuid,uuid,integer,text,bigint,text,text)','execute'),
  'only the backend may call the registration RPC');
select throws_ok($$select public.create_manual_maid_penalty(pg_temp.pid(2),pg_temp.pid(902),
  pg_temp.pid(10),3,'test',0,'manual-penalty-maid-call',repeat('9',64))$$,
  '42501','ADMIN_REQUIRED','a maid cannot create direct penalties');
select throws_ok($$select public.create_manual_maid_penalty(pg_temp.pid(1),pg_temp.pid(902),
  pg_temp.pid(10),3,'test',0,'manual-penalty-other-session',repeat('9',64))$$,
  '42501','SESSION_REVOKED','an admin profile cannot use another person’s session');
insert into complaint_results values('manual-penalty',pg_temp.manual_penalty());
select is((select value->>'category' from complaint_results where label='manual-penalty'),'manual_penalty',
  'registration returns the manual category');
select is((select value->>'reason' from complaint_results where label='manual-penalty'),
  E'장비 반환 안내를 다시 확인해 주세요.\n두 번째 안내입니다.','the receipt preserves interior newlines');
select is((select value#>>'{currentDecision,penaltyScore}' from complaint_results where label='manual-penalty'),'3',
  'the initial decision is finalised in the same command');
select ok((select num_nonnulls(room_id,cleaning_target_id,cleaning_attempt_id,submission_id,inspection_decision_id,
  original_earning_id,current_compensation_decision_id)=0 from public.complaint_cases where id=pg_temp.manual_penalty_id()),
  'the case never claims any room, cleaning, or earning');
select is(pg_temp.manual_penalty(),(select value from complaint_results where label='manual-penalty'),
  'identical retry returns the same receipt');
select throws_ok($$select pg_temp.manual_penalty('same key with another reason','manual-penalty-key',repeat('8',64))$$,
  '23505','IDEMPOTENCY_KEY_REUSED','the reused key cannot identify another body');
select is((select count(*) from public.complaint_cases where maid_profile_id=pg_temp.pid(10)),1::bigint,
  'one case exists for the maid after retry');
select is((select count(*) from public.notifications where deep_link_entity_id=pg_temp.manual_penalty_id()
  and room_id is null and cleaning_target_id is null and recipient_profile_id=pg_temp.pid(10)
  and event_family='complaint.decided'),1::bigint,'one roomless decision notice reaches the affected maid');
select ok(not exists(select from private.command_executions where idempotency_key='manual-penalty-key'
  and response_payload ? 'reason'),'the command receipt does not duplicate the reason');
select ok(not exists(select from public.audit_events where entity_id=pg_temp.manual_penalty_id()
  and after_state::text like '%장비 반환%'),'audit does not duplicate the reason');
select is(public.get_complaint_case(pg_temp.pid(10),pg_temp.manual_penalty_id())->>'reason',
  E'장비 반환 안내를 다시 확인해 주세요.\n두 번째 안내입니다.','the affected maid can read the reason');
select throws_ok($$select public.get_complaint_case(pg_temp.pid(3),pg_temp.manual_penalty_id())$$,
  '42501','COMPLAINT_MAID_MISMATCH','another maid cannot read the case');
select is(jsonb_array_length(public.list_complaint_history_page(pg_temp.pid(10),pg_temp.manual_penalty_id())->'events'),
  2,'registration and decision are both in the case history');
select is((select item->>'reason' from jsonb_array_elements(
  public.list_complaint_history_page(pg_temp.pid(10),pg_temp.manual_penalty_id())->'events') item
  where item->>'eventType'='received'),E'장비 반환 안내를 다시 확인해 주세요.\n두 번째 안내입니다.',
  'initial history event shows the original reason to the affected maid');
select throws_ok($$select public.correct_complaint_decision(pg_temp.pid(1),pg_temp.manual_penalty_id(),
  2,'confirmed',2,true,'manual-penalty-rework',repeat('7',64))$$,
  '22023','INVALID_COMPLAINT_REWORK','a manual penalty cannot be corrected into a rework decision');
select is(public.respond_to_complaint(pg_temp.pid(10),pg_temp.manual_penalty_id(),2,'appealed','not_responsible',
  'manual-penalty-appeal',repeat('6',64))->>'status','appealed','the affected maid can appeal without a room');
select is(public.correct_complaint_decision(pg_temp.pid(1),pg_temp.manual_penalty_id(),3,'unverifiable',0,false,
  'manual-penalty-correct',repeat('5',64))#>>'{currentDecision,penaltyScore}','0','the admin can append a correction');
select is(pg_temp.manual_penalty(),(select value from complaint_results where label='manual-penalty'),
  'retry preserves the initial receipt after a separate decision correction');
select ok(not exists(select from private.command_executions where entity_id=pg_temp.manual_penalty_id()
  and response_payload ? 'reason'),'neither registration nor later appeal/correction receipts store the original reason');

-- #721 Initial zero is a real, reviewable decision. Only corrections append
-- new versions, and neither operation changes earnings or assignment state.
create function pg_temp.feedback(score integer, request_hash text default repeat('7',64))
returns jsonb language sql as $$
  select public.create_manual_maid_penalty(pg_temp.pid(1),pg_temp.pid(901),pg_temp.pid(10),
    score,'정리 순서 안내',0,'manual-feedback-zero',request_hash)
$$;
select throws_ok($$select pg_temp.feedback(-1)$$,'22023','INVALID_MANUAL_MAID_PENALTY','negative feedback is invalid');
select throws_ok($$select pg_temp.feedback(11)$$,'22023','INVALID_MANUAL_MAID_PENALTY','feedback cannot exceed ten');
select throws_ok($$select pg_temp.feedback(null)$$,'22023','INVALID_MANUAL_MAID_PENALTY','zero must be supplied explicitly');
insert into complaint_results values('zero-feedback',pg_temp.feedback(0));
select ok(value#>>'{currentDecision,penaltyScore}'='0' and value->>'status'='decided'
  and value#>>'{currentDecision,reworkRequired}'='false' and value->>'reason'='정리 순서 안내',
  'the first decision records zero without opening a rework task')
from complaint_results where label='zero-feedback';
select is(pg_temp.feedback(0),(select value from complaint_results where label='zero-feedback'),
  'retrying a zero-score decision returns the original receipt');
select throws_ok($$select pg_temp.feedback(1,repeat('8',64))$$,'23505','IDEMPOTENCY_KEY_REUSED',
  'the original key cannot identify a different score');
select is((select count(*) from public.complaint_cases where maid_profile_id=pg_temp.pid(10)
  and manual_penalty_reason='정리 순서 안내'),1::bigint,'a retry never duplicates the feedback');
select is((select count(*) from public.notifications where recipient_profile_id=pg_temp.pid(10)
  and deep_link_entity_id in (pg_temp.manual_penalty_id(),
    (select (value->>'id')::uuid from complaint_results where label='zero-feedback'))
  and event_family='complaint.decided' and title='근무 피드백' and body='근무 피드백이 등록되었습니다.'),
  2::bigint,'zero and nonzero decisions use identical score-free notification copy');
select is(public.correct_complaint_decision(pg_temp.pid(1),(value->>'id')::uuid,2,'confirmed',10,false,
  'manual-feedback-adjust',repeat('8',64))#>>'{currentDecision,penaltyScore}','10',
  'an administrator can adjust an initial zero to the upper limit')
from complaint_results where label='zero-feedback';
select is((select array_agg(penalty_score order by decision_version) from public.complaint_decisions
  where complaint_case_id=(select (value->>'id')::uuid from complaint_results where label='zero-feedback')),
  array[0,10],'the original zero-score decision is preserved alongside its correction');
select ok(not exists(select from public.cleaning_attempts where maid_profile_id=pg_temp.pid(10))
  and not exists(select from public.cleaning_assignments where maid_profile_id=pg_temp.pid(10))
  and not exists(select from public.earnings where maid_profile_id=pg_temp.pid(10))
  and not exists(select from public.payroll_adjustments where maid_profile_id=pg_temp.pid(10)),
  'penalty, appeal and correction create no cleaning or payroll rows');

insert into complaint_results values('administrative-close-candidate',
  pg_temp.manual_penalty('보존할 벌점 사유','administrative-close-penalty'));
create function pg_temp.administrative_close_candidate() returns uuid language sql stable as $$
  select (value->>'id')::uuid from complaint_results where label='administrative-close-candidate'
$$;
create function pg_temp.administrative_close(
  p_reason text default 'MAID_INACTIVE',p_version bigint default 2,
  p_actor integer default 1,p_session integer default 901,p_hash text default repeat('a',64)
) returns jsonb language sql as $$
  select public.administratively_close_complaint_case(pg_temp.pid(p_actor),pg_temp.pid(p_session),
    pg_temp.administrative_close_candidate(),p_version,p_reason,'administrative-close-test',p_hash)
$$;
select ok(not has_function_privilege('anon',
  'public.administratively_close_complaint_case(uuid,uuid,uuid,bigint,text,text,text)','execute')
  and not has_function_privilege('authenticated',
  'public.administratively_close_complaint_case(uuid,uuid,uuid,bigint,text,text,text)','execute')
  and has_function_privilege('service_role',
  'public.administratively_close_complaint_case(uuid,uuid,uuid,bigint,text,text,text)','execute'),
  'administrative closure is a server-only command');
select throws_ok($$select pg_temp.administrative_close(p_actor=>10,p_session=>910)$$,
  '42501','ADMIN_REQUIRED','the original maid cannot administratively close their own case');
select throws_ok($$select pg_temp.administrative_close(p_actor=>3,p_session=>903)$$,
  '42501','ADMIN_REQUIRED','another maid cannot administratively close the case');
select throws_ok($$select pg_temp.administrative_close(p_actor=>4,p_session=>904)$$,
  '42501','ADMIN_REQUIRED','an inactive admin lacks closure authority');
select throws_ok($$select pg_temp.administrative_close(p_actor=>5,p_session=>905)$$,
  '42501','ADMIN_REQUIRED','an upload-only account lacks closure authority');
select throws_ok($$select pg_temp.administrative_close(p_actor=>6,p_session=>906)$$,
  '42501','ADMIN_REQUIRED','a developer lacks business admin authority');
select throws_ok($$select pg_temp.administrative_close(p_actor=>8,p_session=>908)$$,
  '42501','PASSWORD_CHANGE_REQUIRED','admin must have completed required password change');
select throws_ok($$select pg_temp.administrative_close(p_session=>903)$$,
  '42501','SESSION_REVOKED','a session belonging to another profile is rejected');
select throws_ok($$select pg_temp.administrative_close(p_reason=>'TIME_ELAPSED')$$,
  '22023','INVALID_COMPLAINT_ADMINISTRATIVE_CLOSE_REASON','time elapsed is not a closure reason');
select throws_ok($$select pg_temp.administrative_close(p_version=>1)$$,
  '40001','STALE_VERSION','stale case versions cannot close');
select throws_ok($$select pg_temp.administrative_close()$$,
  '55000','COMPLAINT_ADMINISTRATIVE_CLOSE_NOT_ELIGIBLE','an active maid retains the response route');
select ok(not (public.get_complaint_case(pg_temp.pid(1),pg_temp.administrative_close_candidate())
  ? 'administrativeCloseEligibleReasonCode'),'active cases offer no administrative closure');
select throws_ok($$update public.complaint_cases set status='closed',version=version+1
  where id=pg_temp.administrative_close_candidate()$$,'55000','COMPLAINT_INVALID_TRANSITION',
  'a direct decided-to-closed transition without evidence remains impossible');

select public.change_account_status(pg_temp.pid(1),pg_temp.pid(10),'inactive',
  'ADMIN_DEACTIVATE','administrative-close-deactivate',repeat('b',64));
select is(public.get_complaint_case(pg_temp.pid(1),pg_temp.administrative_close_candidate())
  ->>'administrativeCloseEligibleReasonCode','MAID_INACTIVE','the latest original maid state is the admin action hint');
select throws_ok($$select pg_temp.administrative_close('MAID_DEPARTED')$$,
  '55000','COMPLAINT_ADMINISTRATIVE_CLOSE_NOT_ELIGIBLE','inactive and departed evidence cannot be interchanged');
select throws_ok($$select public.close_complaint_case(pg_temp.pid(1),pg_temp.administrative_close_candidate(),2,
  'ordinary-close-inactive',repeat('a',64))$$,'55000','COMPLAINT_RESPONSE_REQUIRED',
  'ordinary closure still requires a real response');
select throws_ok($$select public.administratively_close_complaint_case(pg_temp.pid(1),pg_temp.pid(901),
  pg_temp.manual_penalty_id(),4,'MAID_INACTIVE','administrative-close-appeal',repeat('a',64))$$,
  '55000','COMPLAINT_INVALID_TRANSITION','a real appeal stays in the ordinary closure workflow');
insert into complaint_results values('administrative-close-result',pg_temp.administrative_close());
select is(value->>'status','closed','administrator closes an inactive maid’s unanswered case')
from complaint_results where label='administrative-close-result';
select ok(value->'maidResponse'='null'::jsonb and value->>'version'='3'
  and value->>'reason'='보존할 벌점 사유','closure preserves the absence of a response and the source reason')
from complaint_results where label='administrative-close-result';
select is((select value->'currentDecision' from complaint_results where label='administrative-close-result'),
  (select value->'currentDecision' from complaint_results where label='administrative-close-candidate'),
  'the original penalty decision is unchanged');
select is(public.list_complaint_history_page(pg_temp.pid(1),pg_temp.administrative_close_candidate())
  #>>'{events,0,actorProfileId}',pg_temp.pid(1)::text,'history names the actual closing administrator');
select is(public.list_complaint_history_page(pg_temp.pid(1),pg_temp.administrative_close_candidate())
  #>>'{events,0,administrativeCloseReasonCode}','MAID_INACTIVE','history stores immutable closure evidence');
select ok(exists(select from public.audit_events where entity_id=pg_temp.administrative_close_candidate()
  and event_type='complaint.closed' and reason_code='MAID_INACTIVE' and actor_profile_id=pg_temp.pid(1)),
  'audit records the actual actor and status reason');
select ok(exists(select from public.notifications where deep_link_entity_id=pg_temp.administrative_close_candidate()
  and event_family='complaint.decided' and resolved_at is not null)
  and exists(select from public.notifications where deep_link_entity_id=pg_temp.administrative_close_candidate()
  and event_family='complaint.closed' and not requires_action),
  'the old response action is resolved and the standard closure notice is informational');
select ok(not exists(select from public.complaint_maid_responses where complaint_case_id=pg_temp.administrative_close_candidate())
  and not exists(select from private.command_executions where command_type='complaint.administrative_close'
    and entity_id=pg_temp.administrative_close_candidate() and response_payload ? 'reason'),
  'there is no synthetic response and no copy of the penalty reason in the receipt');

select public.change_account_status(pg_temp.pid(1),pg_temp.pid(10),'active',
  'ADMIN_REACTIVATE','administrative-close-reactivate',repeat('c',64));
select is(pg_temp.administrative_close(),(select value from complaint_results where label='administrative-close-result'),
  'a replay returns the exact original closure even after the maid account reactivates');
select throws_ok($$select pg_temp.administrative_close('MAID_DEPARTED',p_hash=>repeat('d',64))$$,
  '23505','IDEMPOTENCY_KEY_REUSED','the receipt key cannot identify a different close reason');
select ok(not (public.get_complaint_case(pg_temp.pid(10),pg_temp.administrative_close_candidate())
  ->'administrativeClosure' ? 'actorProfileId'),
  'the reactivated original maid can see why the case was closed without the administrator profile ID');
select throws_ok($$select public.respond_to_complaint(pg_temp.pid(10),pg_temp.administrative_close_candidate(),3,
  'acknowledged',null,'administrative-close-late-response',repeat('e',64))$$,
  '55000','COMPLAINT_INVALID_TRANSITION','a closed case cannot acquire a response after reactivation');

select public.start_complaint_review(pg_temp.pid(1),(select (value->>'id')::uuid from complaint_results where label='boundary'),
  1,'administrative-close-room-review',repeat('b',64));
select public.decide_complaint_case(pg_temp.pid(1),(select (value->>'id')::uuid from complaint_results where label='boundary'),
  2,'confirmed',2,false,'administrative-close-room-decision',repeat('b',64));
select public.change_account_status(pg_temp.pid(1),pg_temp.pid(2),'inactive',
  'ADMIN_DEACTIVATE','administrative-close-room-deactivate',repeat('b',64));
select public.change_account_status(pg_temp.pid(1),pg_temp.pid(2),'departed',
  'ADMIN_DEPARTURE','administrative-close-room-departure',repeat('b',64));
insert into complaint_results
select 'administrative-close-room-result',public.administratively_close_complaint_case(pg_temp.pid(1),pg_temp.pid(901),
  (value->>'id')::uuid,3,'MAID_DEPARTED','administrative-close-room-test',repeat('e',64))
from complaint_results where label='boundary';
select ok(value->>'status'='closed' and value#>>'{administrativeClosure,reasonCode}'='MAID_DEPARTED'
  and value->>'originalEarningId'=pg_temp.pid(5001)::text and value->>'maidProfileId'=pg_temp.pid(2)::text,
  'a departed original maid permits closure while preserving the room-backed case provenance')
from complaint_results where label='administrative-close-room-result';
update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id=pg_temp.pid(901);
select throws_ok($$select pg_temp.administrative_close()$$,'42501','SESSION_REVOKED',
  'an expired session cannot replay a completed administrative close');

select * from finish();
rollback;
