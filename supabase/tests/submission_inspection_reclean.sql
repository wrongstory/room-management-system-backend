begin;
\ir room_pin_fixture.psql
select no_plan();

create function pg_temp.pid(n integer) returns uuid language sql immutable as $$
  select ('91000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id) select pg_temp.pid(100+n) from generate_series(1,6)n;
insert into auth.sessions(id,user_id) values
  (pg_temp.pid(201),pg_temp.pid(101)),
  (pg_temp.pid(202),pg_temp.pid(102));
select public.bootstrap_first_developer_profile(pg_temp.pid(6),pg_temp.pid(106),'submission developer','submission developer','0031','submission-bootstrap-hash','submission-bootstrap-key');
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,login_id,login_id_normalized,login_sequence,role,status,must_change_password)
select pg_temp.pid(n),pg_temp.pid(100+n),'submission-'||n,'submission-'||n,'submission-'||n,'submission-'||n,0,
  case when n=1 then 'admin' else 'maid' end::public.app_role,
  (case when n=4 then 'inactive' when n=5 then 'upload_only' else 'active' end)::public.account_status,false
from generate_series(1,5)n;

create function pg_temp.slots() returns jsonb language sql immutable as $$
 select jsonb_build_array(jsonb_build_object('slotKey','proof','required',true,'displayOrder',0,
  'sectionKey','submission','label','완료 증빙','description','합성 테스트 증빙','instanceNumber',1,'instanceCount',1))
$$;
insert into public.cleaning_template_versions(id,room_type_id,cleaning_kind,version,status,duration_minutes,photo_slots,created_by)
select pg_temp.pid(200),id,'additional',6,'published',30,pg_temp.slots(),pg_temp.pid(1) from public.room_types where code='standard';
insert into public.cleaning_template_versions(id,room_type_id,cleaning_kind,version,status,duration_minutes,photo_slots,created_by)
select pg_temp.pid(201),id,'reclean',6,'published',25,pg_temp.slots(),pg_temp.pid(1) from public.room_types where code='standard';
insert into public.cleaning_template_versions(id,room_type_id,cleaning_kind,version,status,duration_minutes,photo_slots,created_by)
select pg_temp.pid(202),id,'checkout',6,'published',30,pg_temp.slots(),pg_temp.pid(1) from public.room_types where code='standard';
insert into public.cleaning_template_versions(id,room_type_id,cleaning_kind,version,status,duration_minutes,photo_slots,created_by)
select pg_temp.pid(203),id,'stayover',6,'published',30,pg_temp.slots(),pg_temp.pid(1) from public.room_types where code='standard';

create function pg_temp.fixture(n integer,p_maid integer default 2,p_status public.attempt_status default 'field_completed',p_fee integer default 12000,p_kind public.cleaning_kind default 'additional',p_started timestamptz default null,p_work_day date default current_date)
returns void language plpgsql as $$
declare room_row public.rooms; snapshot jsonb; started timestamptz:=coalesce(p_started,clock_timestamp()-interval '2 hours');
begin
 select * into room_row from public.rooms where room_type_id=(select id from public.room_types where code='standard') order by room_number offset n limit 1;
 snapshot:=jsonb_build_object('id',case when p_kind='stayover' then pg_temp.pid(203) else pg_temp.pid(200) end,'version',6,'durationMinutes',30,'photoSlots',pg_temp.slots());
 insert into public.cleaning_targets(id,room_id,cleaning_kind,source,source_key,original_service_date,effective_service_date,
   available_from,due_at,status,assignment_version,room_type_snapshot,fee_snapshot,template_snapshot,created_by)
 values(pg_temp.pid(300+n),room_row.id,p_kind,case when p_kind='stayover' then 'stayover_request' else 'manual_room_request' end,'submission-target-'||n,p_work_day,p_work_day,
   started-interval '1 hour',clock_timestamp()+interval '1 day','notified',2,
   jsonb_build_object('id',(select id from public.room_types where code='standard'),'code','standard'),
   p_fee,snapshot,pg_temp.pid(1));
 insert into public.cleaning_assignments(id,cleaning_target_id,maid_profile_id,service_date,sequence_number,revision,is_current,notified_at,changed_by)
 values(pg_temp.pid(400+n),pg_temp.pid(300+n),pg_temp.pid(p_maid),p_work_day,n+1,2,true,started-interval '1 hour',pg_temp.pid(1));
 insert into public.cleaning_attempts(id,cleaning_target_id,assignment_id,maid_profile_id,attempt_number,status,assignment_revision,
   started_at,field_completed_at,ended_at,template_snapshot,room_snapshot)
 values(pg_temp.pid(500+n),pg_temp.pid(300+n),pg_temp.pid(400+n),pg_temp.pid(p_maid),1,p_status,2,
   case when p_status='scheduled' then null else started end,
   case when p_status='field_completed' then started+interval '1 hour' end,
   case when p_status='field_completed' then started+interval '1 hour' end,
   snapshot,jsonb_build_object('roomId',room_row.id,'roomNumber',room_row.room_number));
end $$;
create function pg_temp.slot(n integer) returns uuid language sql stable as $$
 select id from private.target_photo_slot_snapshots where cleaning_target_id=pg_temp.pid(300+n) and slot_key='proof'
$$;
create function pg_temp.photo(n integer,p_actor integer default 2,p_revision bigint default 0) returns uuid language sql as $$
 select private.record_validated_attempt_photo(pg_temp.pid(p_actor),pg_temp.pid(500+n),pg_temp.slot(n),p_revision,
   repeat(substr(n::text,1,1),64),'image/jpeg',100,clock_timestamp()-interval '10 minutes')
$$;
create function pg_temp.submit(n integer,p_actor integer default 2,p_revision bigint default 0,p_key text default null) returns jsonb language sql as $$
 select public.create_cleaning_submission(pg_temp.pid(p_actor),pg_temp.pid(500+n),gen_random_uuid(),p_revision,0,
   coalesce(p_key,'submission-key-'||n),repeat(substr(n::text,1,1),64))
$$;

-- This domain suite records model photos directly. Mirror the exact accepted
-- provider identity created by the real upload finalizer so the retention
-- trigger validates the same storage-backed evidence contract.
create function pg_temp.accept_direct_submission_photo() returns trigger
language plpgsql as $$
declare
  attempt_row public.cleaning_attempts;
  v_operation_id uuid := gen_random_uuid();
  v_object_id uuid := gen_random_uuid();
begin
  select * into strict attempt_row from public.cleaning_attempts where id = new.cleaning_attempt_id;
  insert into private.photo_upload_operations(
    id, actor_profile_id, command_type, idempotency_key_digest, request_hash,
    cleaning_attempt_id, cleaning_target_id, assignment_id, assignment_revision,
    target_photo_slot_id, expected_photo_revision, sha256, mime_type, size_bytes,
    collection_item_id, expected_item_revision
  ) values (
    v_operation_id, attempt_row.maid_profile_id,
    case when new.collection_item_id is null then 'photo.upload' else 'photo.collection.upload' end,
    encode(extensions.digest(new.id::text || ':submission-fixture-key', 'sha256'), 'hex'),
    encode(extensions.digest(new.id::text || ':submission-fixture-request', 'sha256'), 'hex'),
    new.cleaning_attempt_id, new.cleaning_target_id, attempt_row.assignment_id,
    attempt_row.assignment_revision, new.target_photo_slot_id, new.version - 1,
    new.sha256, new.mime_type, new.size_bytes, new.collection_item_id,
    case when new.collection_item_id is null then null else new.item_revision - 1 end
  );
  insert into private.photo_provider_objects(
    id, operation_id, provider_locator, uploaded_at, purge_after
  ) values (
    v_object_id, v_operation_id, 'fixture_' || replace(new.id::text, '-', ''),
    new.uploaded_at, new.purge_after
  );
  insert into private.photo_upload_states(
    operation_id, cleaning_attempt_id, target_photo_slot_id, actor_profile_id,
    status, lease_version, revision
  ) values (
    v_operation_id, new.cleaning_attempt_id, new.target_photo_slot_id,
    attempt_row.maid_profile_id, 'provider_succeeded', 0, 1
  );
  insert into private.photo_upload_acceptances(operation_id, object_id, photo_version_id)
  values(v_operation_id, v_object_id, new.id);
  update private.photo_upload_states
  set status = 'accepted', revision = revision + 1
  where private.photo_upload_states.operation_id = v_operation_id;
  return new;
end $$;
create trigger accept_direct_submission_photo
after insert on private.attempt_photo_versions
for each row execute function pg_temp.accept_direct_submission_photo();

select pg_temp.fixture(1); select pg_temp.fixture(2); select pg_temp.fixture(3,p_started=>((date_trunc('week',transaction_timestamp() at time zone 'Asia/Seoul')
  -interval '7 days 30 minutes') at time zone 'Asia/Seoul')); select pg_temp.fixture(4);
select pg_temp.fixture(5); select pg_temp.fixture(6,2,'scheduled'); select pg_temp.fixture(7); select pg_temp.fixture(8,3);
select pg_temp.fixture(14,2,'field_completed',0);
select is((select count(*) from public.cleaning_submissions),0::bigint,'field_completed alone creates no submission');
select is((select count(*) from public.earnings),0::bigint,'field_completed alone creates no earning');
select is((select count(*) from public.notifications),0::bigint,'field_completed alone creates no notification');
select throws_ok($$select pg_temp.submit(4)$$,'55000','PHOTO_EVIDENCE_INCOMPLETE','required current evidence is mandatory');

select pg_temp.photo(1); select pg_temp.photo(2); select pg_temp.photo(3); select pg_temp.photo(5); select pg_temp.photo(7); select pg_temp.photo(8,3);
select pg_temp.photo(14);
create temp table submission_results(label text primary key,value jsonb);
insert into submission_results values('approve',pg_temp.submit(1));
-- The submission command won: use the current versions so this checks the submitted boundary itself.
select throws_ok($$select public.force_recall_cleaning_assignment(pg_temp.pid(1),pg_temp.pid(201),t.id,
  x.assignment_id,t.assignment_version,x.id,x.execution_version,'submitted-force-recall',repeat('d',64))
  from public.cleaning_attempts x join public.cleaning_targets t on t.id=x.cleaning_target_id
  where x.id=pg_temp.pid(501)$$,'55000','ASSIGNMENT_FORCE_RECALL_NOT_ALLOWED','submitted work cannot be forcibly recalled')
where to_regprocedure('public.force_recall_cleaning_assignment(uuid,uuid,uuid,uuid,bigint,uuid,bigint,text,text)') is not null;

select is((select value->>'version' from submission_results where label='approve'),'1','first submission version is immutable version one');
select is((select value->>'currentRevision' from submission_results where label='approve'),'1','first submission advances current pointer CAS');
select is((select count(*) from private.submission_photo_bindings where submission_id=(select (value->>'id')::uuid from submission_results where label='approve')),1::bigint,'submission seals exact current photo set');
select is((public.get_cleaning_submission(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='approve'))
  ->'reviewContext'->>'cleaningTargetId')::uuid,pg_temp.pid(301),
  'admin detail identifies the immutable cleaning work item');
select ok(public.get_cleaning_submission(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='approve'))
  ->'reviewContext' @> jsonb_build_object('cleaningKind','additional','serviceDate',current_date::text,'maidProfileId',pg_temp.pid(2)),
  'admin detail includes safe service date, kind and maid identity from frozen work records');
select ok(not ((select result from public.list_cleaning_submissions(pg_temp.pid(2),pg_temp.pid(501),false) result limit 1) ? 'reviewContext'),
  'maid submission history never exposes admin review context or other-maid identity');

-- Real reservation/manual-stayover commands omit roomNumber from the target
-- type snapshot. Review context must therefore use the immutable notified
-- assignment snapshot, never live room master or a synthetic target field.
create temp table stayover_review_case(room_id uuid,reservation_id uuid,target_id uuid,assignment_id uuid,attempt_id uuid);
insert into stayover_review_case
select room.id,pg_temp.pid(816),pg_temp.pid(316),pg_temp.pid(416),pg_temp.pid(516)
from public.rooms room
where room.room_type_id=(select id from public.room_types where code='standard')
order by room.room_number offset 16 limit 1;
insert into public.room_pin_sync_events(room_id,sync_status,pin_version,reason_code,actor_profile_id,effective_at)
select room_id,'verified',1,'TEST',pg_temp.pid(1),clock_timestamp() from stayover_review_case;
select pg_temp.install_room_pin_fixture(room_id,pg_temp.pid(1),1) from stayover_review_case;
select public.create_reservation(pg_temp.pid(1),reservation_id,room_id,
  date_trunc('minute',clock_timestamp())-interval '1 day',date_trunc('minute',clock_timestamp())+interval '1 day',2,null,
  (select state_version from public.rooms room where room.id=stayover_review_case.room_id),
  'submission-stayover-reservation',repeat('f',64)) from stayover_review_case;
update public.reservations set actual_check_in_at=check_in_at
where id=(select reservation_id from stayover_review_case);
select public.create_manual_cleaning_request(pg_temp.pid(1),target_id,room_id,reservation_id,'stayover',
  ((date_trunc('minute',clock_timestamp())-interval '2 hours') at time zone 'Asia/Seoul')::date,
  date_trunc('minute',clock_timestamp())-interval '2 hours',
  date_trunc('minute',clock_timestamp())+interval '6 hours',
  (select state_version from public.rooms room where room.id=stayover_review_case.room_id),'STAYOVER_TEST',
  'submission-stayover-target',repeat('f',64)) from stayover_review_case;
insert into public.cleaning_assignments(id,cleaning_target_id,maid_profile_id,sequence_number,revision,is_current,notified_at,changed_by)
select assignment_id,target_id,pg_temp.pid(2),96,1,true,clock_timestamp()-interval '3 hours',pg_temp.pid(1)
from stayover_review_case;
update public.cleaning_targets set status='notified' where id=(select target_id from stayover_review_case);
insert into public.cleaning_attempts(id,cleaning_target_id,assignment_id,maid_profile_id,attempt_number,status,assignment_revision,
 started_at,field_completed_at,ended_at,template_snapshot,room_snapshot)
select c.attempt_id,t.id,c.assignment_id,pg_temp.pid(2),1,'field_completed',1,
 clock_timestamp()-interval '2 hours',clock_timestamp()-interval '1 hour',clock_timestamp()-interval '1 hour',
 t.template_snapshot,jsonb_build_object('roomId',t.room_id)
from stayover_review_case c join public.cleaning_targets t on t.id=c.target_id;
select private.record_validated_attempt_photo(pg_temp.pid(2),attempt_id,
  (select id from private.target_photo_slot_snapshots slot where slot.cleaning_target_id=stayover_review_case.target_id and slot.slot_key='proof'),
  0,repeat('f',64),'image/jpeg',100,clock_timestamp()-interval '30 minutes') from stayover_review_case;
insert into submission_results
select 'stayover-context',public.create_cleaning_submission(pg_temp.pid(2),attempt_id,gen_random_uuid(),0,0,
  'submission-stayover-submit',repeat('f',64)) from stayover_review_case;
select ok(not ((select room_type_snapshot from public.cleaning_targets where id=(select target_id from stayover_review_case)) ? 'roomNumber'),
  'real stayover target does not provide a room number snapshot fallback');
select is(public.get_cleaning_submission(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='stayover-context'))
  ->'reviewContext'->>'roomNumber',
  (select notified_room_number_snapshot from public.cleaning_assignments where id=(select assignment_id from stayover_review_case)),
  'stayover review context uses the immutable notified assignment room snapshot');
select is((select count(*) from public.inspection_decisions),0::bigint,'submission itself creates no review decision');
select is((select count(*) from public.earnings),0::bigint,'submission itself creates no earning');
select throws_ok($$select public.create_cleaning_submission(pg_temp.pid(3),pg_temp.pid(501),gen_random_uuid(),1,0,'other-maid-key',repeat('a',64))$$,
 '42501','SUBMISSION_ACCESS_REQUIRED','other maid cannot submit another attempt');
select throws_ok($$select public.create_cleaning_submission(pg_temp.pid(1),pg_temp.pid(501),gen_random_uuid(),1,0,'admin-submit-key',repeat('b',64))$$,
 '42501','SUBMISSION_ACCESS_REQUIRED','admin cannot fabricate a maid submission');
select throws_ok($$select public.create_cleaning_submission(pg_temp.pid(6),pg_temp.pid(501),gen_random_uuid(),1,0,'developer-submit-key',repeat('c',64))$$,
 '42501','SUBMISSION_ACCESS_REQUIRED','developer cannot submit');

-- Account lifecycle capability is checked by the public submission command,
-- not inferred from helper-only coverage.
update public.profiles set status='active' where id in (pg_temp.pid(4),pg_temp.pid(5));
select pg_temp.fixture(9,5); select pg_temp.fixture(10,5); select pg_temp.fixture(11,5);
select pg_temp.fixture(12,5); select pg_temp.fixture(13,4); select pg_temp.fixture(17,5);
select pg_temp.photo(9,5); select pg_temp.photo(10,5); select pg_temp.photo(11,5); select pg_temp.photo(12,5); select pg_temp.photo(13,4); select pg_temp.photo(17,5);
insert into auth.sessions(id,user_id) values(pg_temp.pid(205),pg_temp.pid(105));
update public.profiles set status='upload_only' where id=pg_temp.pid(5);
update public.profiles set status='inactive' where id=pg_temp.pid(4);
insert into private.attempt_capability_grants(id,actor_profile_id,attempt_id,assignment_id,assignment_revision,kind,allowed_actions,issued_at,expires_at,granted_by)
values
 (pg_temp.pid(909),pg_temp.pid(5),pg_temp.pid(509),pg_temp.pid(409),2,'upload_submit',array['upload_evidence','validate_evidence','submit'],now()-interval '1 minute',now()+interval '23 hours 59 minutes',pg_temp.pid(1)),
 (pg_temp.pid(910),pg_temp.pid(5),pg_temp.pid(510),pg_temp.pid(410),2,'evidence_upload',array['upload_evidence','validate_evidence'],now()-interval '1 minute',now()+interval '23 hours 59 minutes',pg_temp.pid(1)),
 (pg_temp.pid(911),pg_temp.pid(5),pg_temp.pid(511),pg_temp.pid(411),2,'upload_submit',array['upload_evidence','validate_evidence','submit'],now()-interval '25 hours',now()-interval '1 hour',pg_temp.pid(1)),
 (pg_temp.pid(912),pg_temp.pid(5),pg_temp.pid(512),pg_temp.pid(412),2,'upload_submit',array['upload_evidence','validate_evidence','submit'],now()-interval '1 minute',now()+interval '23 hours 59 minutes',pg_temp.pid(1)),
 (pg_temp.pid(917),pg_temp.pid(5),pg_temp.pid(517),pg_temp.pid(417),2,'finish_current',array['complete_field_work'],now()-interval '1 minute',now()+interval '119 minutes',pg_temp.pid(1));
insert into private.attempt_capability_revocations(capability_id,revoked_at,reason_code,actor_profile_id)
values(pg_temp.pid(912),clock_timestamp(),'ACCOUNT_CHANGED',pg_temp.pid(1));
select is((public.create_cleaning_submission_with_session(pg_temp.pid(5),pg_temp.pid(205),pg_temp.pid(509),gen_random_uuid(),0,0,
  'upload-only-live-submit',repeat('a',64)))->>'status','submitted',
  'upload_only maid with exact live upload_submit capability may submit owned completed work');
select throws_ok($$select public.create_cleaning_submission_with_session(pg_temp.pid(5),pg_temp.pid(205),pg_temp.pid(510),gen_random_uuid(),0,0,
  'evidence-only-submit',repeat('b',64))$$,'42501','CAPABILITY_ACCESS_REQUIRED',
  'evidence_upload capability never grants submission');
select throws_ok($$select public.create_cleaning_submission_with_session(pg_temp.pid(5),pg_temp.pid(205),pg_temp.pid(511),gen_random_uuid(),0,0,
  'expired-upload-submit',repeat('c',64))$$,'42501','CAPABILITY_ACCESS_REQUIRED',
  'expired upload_submit capability cannot submit');
select throws_ok($$select public.create_cleaning_submission_with_session(pg_temp.pid(5),pg_temp.pid(205),pg_temp.pid(512),gen_random_uuid(),0,0,
  'revoked-upload-submit',repeat('d',64))$$,'42501','CAPABILITY_ACCESS_REQUIRED',
  'revoked upload_submit capability cannot submit');
select throws_ok($$select public.create_cleaning_submission(pg_temp.pid(4),pg_temp.pid(513),gen_random_uuid(),0,0,
  'inactive-submit',repeat('e',64))$$,'42501','SUBMISSION_ACCESS_REQUIRED',
  'inactive maid without a live capability cannot submit');
update public.profiles set status='deactivation_pending' where id=pg_temp.pid(5);
select throws_ok($$select public.create_cleaning_submission_with_session(pg_temp.pid(5),pg_temp.pid(205),pg_temp.pid(517),gen_random_uuid(),0,0,
  'deactivation-pending-submit',repeat('f',64))$$,'42501','SUBMISSION_ACCESS_REQUIRED',
  'deactivation_pending finish_current capability never grants submission');
update public.profiles set status='upload_only' where id=pg_temp.pid(5);

select lives_ok($$select public.record_authorization_denial(
  pg_temp.pid(1),'edge.authorization.attempts','BOMB_REPORT_ACCESS_REQUIRED')$$,
  'bomb report denial uses the bounded source-controlled activity ledger');
select lives_ok($$select public.record_authorization_denial(
  pg_temp.pid(5),'edge.authorization.attempts','SUBMISSION_ACCESS_REQUIRED')$$,
  'limited upload_only submit denial uses the bounded source-controlled activity ledger');
select is((select count(*) from private.actor_authorization_denial_aggregates
  where actor_profile_id=pg_temp.pid(1) and source='edge.authorization.attempts'
    and reason_code='BOMB_REPORT_ACCESS_REQUIRED'),1::bigint,
  'bomb report denial creates one bounded aggregate row');
select is((select count(*) from private.actor_authorization_denial_aggregates
  where actor_profile_id=pg_temp.pid(5) and source='edge.authorization.attempts'
    and reason_code='SUBMISSION_ACCESS_REQUIRED'),1::bigint,
  'submission denial creates one bounded aggregate row');
select ok(not exists(select 1 from information_schema.columns
  where table_schema='private' and table_name='actor_authorization_denial_aggregates'
    and column_name in ('request_body','raw_url','raw_ip','access_token','session_token','authorization_header')),
  'denial aggregate has no raw request, URL, IP, token or authorization fields');

-- A scheduled owner may preserve bomb evidence/report before field work, but it
-- cannot satisfy full submission completeness until evidence is captured after start.
select pg_temp.photo(6);
insert into submission_results values('scheduled-report',public.report_bomb_room(pg_temp.pid(2),pg_temp.pid(506),array[(select photo_version_id from private.attempt_photo_current where cleaning_attempt_id=pg_temp.pid(506))],
 '시작 전 발견한 특이 상태','scheduled-bomb-key',repeat('d',64)));
select is((select value->>'evidenceCount' from submission_results where label='scheduled-report'),'1','scheduled assigned maid can report bomb evidence');
select ok(not private.photo_attempt_complete(pg_temp.pid(506),clock_timestamp()),'pre-start bomb evidence cannot become full submission proof');
select throws_ok($$select public.report_bomb_room(pg_temp.pid(3),pg_temp.pid(506),array[(select photo_version_id from private.attempt_photo_current where cleaning_attempt_id=pg_temp.pid(506))],
 '다른 메이드','other-bomb-key',repeat('e',64))$$,'42501','SUBMISSION_ACCESS_REQUIRED','other maid cannot read or replay report command');

-- Resubmission keeps old immutable versions and rejects stale review.
insert into submission_results values('first-v',pg_temp.submit(5));
select pg_temp.photo(5,2,1);
insert into submission_results values('second-v',pg_temp.submit(5,2,1,'submission-key-5-v2'));
select is((select status::text from public.cleaning_submissions where id=(select (value->>'id')::uuid from submission_results where label='first-v')),'superseded','prior current submission is superseded');
select is((select value->>'version' from submission_results where label='second-v'),'2','replacement creates a second immutable version');
select is((public.get_cleaning_submission(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='first-v'))
  ->'photos'->0->>'photoId')::uuid,
  (select id from private.attempt_photo_versions where cleaning_attempt_id=pg_temp.pid(505) and version=1),
  'superseded detail preserves the immutable first photo binding');
select is((public.get_cleaning_submission(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='second-v'))
  ->'photos'->0->>'photoId')::uuid,
  (select id from private.attempt_photo_versions where cleaning_attempt_id=pg_temp.pid(505) and version=2),
  'current resubmission detail exposes the new immutable photo binding');
select isnt((public.get_cleaning_submission(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='first-v'))
  ->'photos'->0->>'photoId'),
  (public.get_cleaning_submission(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='second-v'))
  ->'photos'->0->>'photoId'),
  'resubmission never rewrites the old submission evidence identity');
select ok(not (public.get_cleaning_submission(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='second-v'))
  ->'photos'->0 ?| array['providerLocator','sha256','fileName','requestHash']),
  'admin photo projection contains no provider locator, hash, file name or request hash');
select throws_ok($$select public.approve_cleaning_submission(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='first-v'),
 'QUALITY_OK','stale-review-key',repeat('f',64))$$,'40001','STALE_VERSION','stale submission review is rejected with the product contract code');
select throws_ok($$select public.reject_cleaning_submission(pg_temp.pid(1),
  (select (value->>'id')::uuid from submission_results where label='first-v'),
  'QUALITY_REWORK','stale-written-rejection',repeat('f',64),'바닥 확인')$$,
  '40001','STALE_VERSION','written rejection of a superseded submission fails with the HTTP 409 conflict code');
select ok(not exists(select from public.inspection_decisions where submission_id=
  (select (value->>'id')::uuid from submission_results where label='first-v')),
  'a stale written rejection records no decision or reason');
select throws_ok($$select public.approve_cleaning_submission(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='approve'),
 'ARBITRARY_BUT_VALID_FORMAT','invalid-reason-key',repeat('9',64))$$,'55000','INSPECTION_INVALID_TRANSITION','regex-valid unapproved inspection reason is rejected');

-- Bomb report evidence is an immutable selected subset exposed only by admin detail.
insert into submission_results values('bomb-report',public.report_bomb_room(pg_temp.pid(2),pg_temp.pid(503),
 array[(select photo_version_id from private.attempt_photo_current where cleaning_attempt_id=pg_temp.pid(503))],
 '폭탄방 합성 메모','bomb-report-key',repeat('1',64)));
insert into submission_results values('bomb-submission',pg_temp.submit(3));
select is((public.list_room_reports_page(pg_temp.pid(1),pg_temp.pid(201),
 (select room_id from public.cleaning_targets where id=pg_temp.pid(303)))->'items'->0->>'status'),
 'pending','sealed report status means awaiting bomb decision, not early approval');
select is((public.list_room_reports_page(pg_temp.pid(1),pg_temp.pid(201),
 (select room_id from public.cleaning_targets where id=pg_temp.pid(303)))->'items'->0->>'sealedSubmissionId'),
 (select value->>'id' from submission_results where label='bomb-submission'),'report links only the immutable sealed submission');
select is((select ((public.get_cleaning_submission(pg_temp.pid(1),(value->>'id')::uuid)->'bombReport'->'evidencePhotoIds'->>0)::uuid)
  from submission_results where label='bomb-submission'),
 (select photo_version_id from private.attempt_photo_current where cleaning_attempt_id=pg_temp.pid(503)),'admin detail receives exact sealed evidence photo ID');
select ok(not (public.get_cleaning_submission(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='bomb-submission'))::text ~* 'locator|requestHash|sha256'),
 'admin detail excludes provider locator, hash and command request hash');
select throws_ok($$select public.approve_cleaning_submission(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='bomb-submission'),
 'QUALITY_OK','bomb-approve-too-early',repeat('2',64))$$,'55000','BOMB_DECISION_REQUIRED','bomb predecision is required before final review');
select throws_ok($$select public.decide_bomb_room(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='bomb-submission'),
 'approved','ARBITRARY_BUT_VALID_FORMAT','invalid-bomb-reason-key',repeat('8',64))$$,'22023','INVALID_BOMB_DECISION','regex-valid unapproved bomb reason is rejected');
insert into submission_results values('bomb-decision',public.decide_bomb_room(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='bomb-submission'),
 'approved','BOMB_CONFIRMED','bomb-decision-key',repeat('3',64)));
insert into submission_results values('bomb-approved',public.approve_cleaning_submission(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='bomb-submission'),
 'QUALITY_OK','bomb-approve-key',repeat('4',64)));
select is((public.list_room_reports_page(pg_temp.pid(1),pg_temp.pid(201),
 (select room_id from public.cleaning_targets where id=pg_temp.pid(303)))->'items'->0->>'status'),
 'approved','registered report history retains the existing bomb decision after final approval');
select is((select e.earned_on from public.earnings e where e.submission_id=(select (value->>'id')::uuid from submission_results where label='bomb-submission')),
  (select (a.field_completed_at at time zone 'Asia/Seoul')::date from public.cleaning_attempts a join public.cleaning_submissions s on s.cleaning_attempt_id=a.id
    where s.id=(select (value->>'id')::uuid from submission_results where label='bomb-submission')),
  'approved pay is attributed to the actual KST field completion date');
select is((select e.earned_on from public.earnings e where e.submission_id=(select (value->>'id')::uuid from submission_results where label='bomb-submission')),
  date_trunc('week',transaction_timestamp() at time zone 'Asia/Seoul')::date-7,'Sunday start and Monday completion earn on Monday');
select (to_regprocedure('public.list_payroll_work_details_page(uuid,uuid,text,date,uuid,text,date,uuid,integer)') is not null) as has_payroll_details \gset
\if :has_payroll_details
select ok(exists(select 1 from jsonb_array_elements(public.list_payroll_work_details_page(pg_temp.pid(1),pg_temp.pid(201),'admin',
  date_trunc('week',transaction_timestamp() at time zone 'Asia/Seoul')::date-7,pg_temp.pid(2),'earnings',null,null,50)->'entries') item
  where item->>'submissionId'=(select value->>'id' from submission_results where label='bomb-submission')
  and item->>'entryDate'=(date_trunc('week',transaction_timestamp() at time zone 'Asia/Seoul')::date-7)::text),
  'Monday approved earnings appear in the actual completion week');
\endif
select is((select base_amount from public.earnings where submission_id=(select (value->>'id')::uuid from submission_results where label='bomb-submission')),12000,'approved submission earns frozen base fee');
select is((select bomb_room_bonus from public.earnings where submission_id=(select (value->>'id')::uuid from submission_results where label='bomb-submission')),12000,'approved bomb decision adds exactly one frozen-fee bonus');
select ok((select e.bomb_room_decision_id=d.id from public.earnings e join private.bomb_room_decisions d on d.submission_id=e.submission_id
 where e.submission_id=(select (value->>'id')::uuid from submission_results where label='bomb-submission')),'earning retains immutable approved bomb decision source');
select is(public.approve_cleaning_submission(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='bomb-submission'),
 'QUALITY_OK','bomb-approve-key',repeat('4',64)),(select value from submission_results where label='bomb-approved'),'approval retry replays exact logical result after terminal transition');
select is((select count(*) from public.earnings where submission_id=(select (value->>'id')::uuid from submission_results where label='bomb-submission')),1::bigint,'approval retry cannot duplicate earning');
select ok(not (select requires_action from public.notifications
  where event_family like 'inspection.%approved' and source_entity_id=(select value->>'decisionId' from submission_results where label='bomb-approved')),
  'approval notification is informational and creates no false unresolved action');
select ok(exists(select 1 from private.notification_delivery_outbox o join public.notifications n on n.id=o.notification_id
  where n.event_family='inspection.original_approved' and not n.requires_action),
  'inspection approval queues device push while remaining informational');

select is(public.report_bomb_room(pg_temp.pid(2),pg_temp.pid(503),array[(select photo_version_id from private.attempt_photo_current where cleaning_attempt_id=pg_temp.pid(503))],
 '폭탄방 합성 메모','bomb-report-key',repeat('1',64)),(select value from submission_results where label='bomb-report'),'bomb report retry remains replayable after approval');

insert into submission_results values('zero-fee-report',public.report_bomb_room(pg_temp.pid(2),pg_temp.pid(514),
 array[(select photo_version_id from private.attempt_photo_current where cleaning_attempt_id=pg_temp.pid(514))],
 '0원 원청소 폭탄방 증빙','zero-fee-report-key',repeat('0',64)));
insert into submission_results values('zero-fee-submission',pg_temp.submit(14));
select public.decide_bomb_room(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='zero-fee-submission'),
 'approved','BOMB_CONFIRMED','zero-fee-bomb-decision',repeat('0',64));
select public.approve_cleaning_submission(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='zero-fee-submission'),
 'QUALITY_OK','zero-fee-approve',repeat('0',64));
select ok((select base_amount=0 and bomb_room_bonus=0 and bomb_room_decision_id is not null
  from public.earnings where submission_id=(select (value->>'id')::uuid from submission_results where label='zero-fee-submission')),
 'zero-fee source preserves approved bomb provenance with bonus exactly equal to frozen base');

select pg_temp.fixture(15); select pg_temp.photo(15);
insert into submission_results values('sealed-report',public.report_bomb_room(pg_temp.pid(2),pg_temp.pid(515),
 array[(select photo_version_id from private.attempt_photo_current where cleaning_attempt_id=pg_temp.pid(515))],
 '버전에 고정되는 신고','sealed-report-key',repeat('a',64)));
insert into submission_results values('sealed-submission',pg_temp.submit(15));
select pg_temp.photo(15,2,1);
select throws_ok($$select pg_temp.submit(15,2,1,'sealed-resubmit-key')$$,
 '55000','BOMB_REPORT_SEALED','bomb report and evidence never move to another immutable submission version');
select is((select count(*) from private.bomb_room_report_seals
  where report_id=(select (value->>'id')::uuid from submission_results where label='sealed-report')),1::bigint,
 'failed bomb-bearing resubmit leaves the original immutable report seal unchanged');
select is(
  (select array_agg((item->>'submittedAt')::timestamptz) from public.list_cleaning_submissions(pg_temp.pid(1),null,true) item),
  (select array_agg((item->>'submittedAt')::timestamptz order by (item->>'submittedAt')::timestamptz,item->>'id')
    from public.list_cleaning_submissions(pg_temp.pid(1),null,true) item),
  'bounded inspection queue is oldest-first so newer submissions cannot starve older work');

create temp table inspection_pages(page integer primary key,value jsonb);
insert into inspection_pages values(
  1,
  public.list_cleaning_inspections_page(pg_temp.pid(1),pg_temp.pid(201),null,null,2)
);
insert into inspection_pages
select 2,public.list_cleaning_inspections_page(
  pg_temp.pid(1),
  pg_temp.pid(201),
  (value->>'lastSubmittedAt')::timestamptz,
  (value->>'lastId')::uuid,
  2
)
from inspection_pages where page=1;
select ok(
  (select (value->>'hasMore')::boolean and jsonb_array_length(value->'submissions')=2
    from inspection_pages where page=1),
  'inspection queue page returns the bounded limit and continuation position'
);
select is(
  (
    select array_agg(item.value->>'id' order by page,item.ordinality)
    from inspection_pages
    cross join lateral jsonb_array_elements(value->'submissions') with ordinality as item(value,ordinality)
  ),
  (
    select array_agg(submission.id::text order by submission.submitted_at,submission.id)
    from (
      select submission.id,submission.submitted_at
      from public.cleaning_submissions submission
      where submission.status='submitted'
      order by submission.submitted_at,submission.id
      limit 4
    ) submission
  ),
  'successive inspection pages follow the stable submitted-at and id keyset without gaps or duplicates'
);
select throws_ok(
  $$select public.list_cleaning_inspections_page(pg_temp.pid(1),pg_temp.pid(201),null,null,101)$$,
  '22023','INSPECTION_PAGE_LIMIT_INVALID','inspection queue rejects limits above the fixed maximum'
);
select throws_ok(
  $$select public.list_cleaning_inspections_page(pg_temp.pid(1),pg_temp.pid(201),clock_timestamp(),null,2)$$,
  '22023','INVALID_INSPECTION_CURSOR','inspection queue rejects a partial keyset cursor'
);
select throws_ok(
  $$select public.list_cleaning_inspections_page(pg_temp.pid(2),pg_temp.pid(202),null,null,2)$$,
  '42501','ADMIN_REQUIRED','inspection queue rejects a non-admin live session'
);
select throws_ok(
  $$select public.list_cleaning_inspections_page(pg_temp.pid(1),pg_temp.pid(299),null,null,2)$$,
  '42501','ADMIN_REQUIRED','inspection queue rejects a missing or revoked admin session'
);

create temp table inspection_stability_cursor as
select
  (item.value->>'submittedAt')::timestamptz as submitted_at,
  (item.value->>'id')::uuid as id
from jsonb_array_elements(
  public.list_cleaning_inspections_page(pg_temp.pid(1),pg_temp.pid(201),null,null,100)->'submissions'
) with ordinality as item(value,ordinality)
order by item.ordinality desc
limit 1;
insert into submission_results values('reject-submission',pg_temp.submit(2));
select public.approve_cleaning_submission(
  pg_temp.pid(1),
  (select (value->>'id')::uuid from submission_results where label='approve'),
  'QUALITY_OK','pagination-concurrent-decision',repeat('7',64)
);
select is(
  (
    select array_agg(item.value->>'id' order by item.ordinality)
    from inspection_stability_cursor cursor_position
    cross join lateral jsonb_array_elements(
      public.list_cleaning_inspections_page(
        pg_temp.pid(1),pg_temp.pid(201),cursor_position.submitted_at,cursor_position.id,100
      )->'submissions'
    ) with ordinality as item(value,ordinality)
  ),
  array[(select value->>'id' from submission_results where label='reject-submission')],
  'a new submission appears after the prior keyset while a decided item never rewinds the queue'
);

-- Rejection atomically notifies the reclean owned by the original active maid.
-- It becomes visible immediately but #28 remains the only attempt activation owner.
insert into submission_results values('rejected',public.reject_cleaning_submission(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='reject-submission'),
 'QUALITY_REWORK','reject-key',repeat('5',64)));
select is((select value->'reasonText' from submission_results where label='rejected'),'null'::jsonb,
  'legacy five-argument rejection returns an explicit null written reason');
select ok((select target.cleaning_kind='reclean' and target.source='inspection_reclean' and target.status='notified'
  and target.fee_snapshot=0 and target.reclean_maid_profile_id=pg_temp.pid(2)
  and target.reclean_of_attempt_id=pg_temp.pid(502) and target.reclean_of_submission_id=(select (value->>'id')::uuid from submission_results where label='reject-submission')
  from public.cleaning_targets target where target.id=(select (value->>'recleanTargetId')::uuid from submission_results where label='rejected')),
 'reject creates one zero-fee reclean target with exact origin chain and original maid');
select ok((select assignment.maid_profile_id=pg_temp.pid(2) and assignment.is_current and assignment.notified_at is not null
  and assignment.notified_room_id_snapshot is not null and assignment.notified_room_number_snapshot is not null
  from public.cleaning_assignments assignment where assignment.id=(select (value->>'recleanAssignmentId')::uuid from submission_results where label='rejected')),
 'reclean ownership is fixed and notification captures an immutable room snapshot');
select is((select count(*) from public.cleaning_attempts attempt
  where attempt.cleaning_target_id=(select (value->>'recleanTargetId')::uuid from submission_results where label='rejected')),
  0::bigint,'rejection does not create an attempt before the normal activation worker');
select is((select count(*) from public.cleaning_targets target
  join public.cleaning_assignments assignment on assignment.cleaning_target_id=target.id and assignment.is_current
  where target.id=(select (value->>'recleanTargetId')::uuid from submission_results where label='rejected')
    and target.status='notified' and assignment.notified_at is not null
    and assignment.maid_profile_id=target.reclean_maid_profile_id),1::bigint,
  'notified reclean is eligible for the normal activation scan without availability reassignment');
select set_config('test.reclean_assignment_id',
  (select value->>'recleanAssignmentId' from submission_results where label='rejected'),true);
set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.pid(102)::text,true);
select is((select count(*) from public.cleaning_assignments assignment
  where assignment.id=current_setting('test.reclean_assignment_id')::uuid),
  1::bigint,'original maid can read the automatically notified reclean assignment through RLS');
reset role;
select is((select count(*) from public.earnings where submission_id=(select (value->>'id')::uuid from submission_results where label='reject-submission')),0::bigint,'rejection creates no earning');
select ok((select requires_action from public.notifications
  where event_family='inspection.original_rejected_reclean_created'
    and source_entity_id=(select value->>'decisionId' from submission_results where label='rejected')),
  'rejection notification remains actionable for the required reclean');
select is(public.reject_cleaning_submission(pg_temp.pid(1),(select (value->>'id')::uuid from submission_results where label='reject-submission'),
 'QUALITY_REWORK','reject-key',repeat('5',64)),(select value from submission_results where label='rejected'),'rejection retry replays without duplicate reclean');
select is((select count(*) from public.cleaning_targets where reclean_of_submission_id=(select (value->>'id')::uuid from submission_results where label='reject-submission')),1::bigint,'rejection exactly once creates one reclean target');

-- A checkout obligation may be completed by an approved terminal descendant,
-- including more than one rejected reclean, without rewriting its root target.
create temp table checkout_chain(label text primary key,value uuid);
do $$ declare room_row public.rooms; v_reservation_id uuid:=pg_temp.pid(800); v_target_id uuid; v_assignment_id uuid:=pg_temp.pid(801);
  attempt_id uuid:=pg_temp.pid(802); submission jsonb; first_reject jsonb; first_reclean uuid;
  reclean_attempt_one uuid:=pg_temp.pid(803); reclean_submission_one jsonb; second_reject jsonb; second_reclean uuid;
  reclean_attempt_two uuid:=pg_temp.pid(804); reclean_submission_two jsonb; current_assignment public.cleaning_assignments;
begin
 select * into room_row from public.rooms room where room.room_type_id=(select id from public.room_types where code='standard')
   and not exists(select 1 from public.cleaning_targets target where target.room_id=room.id) order by room.room_number limit 1;
 insert into public.room_pin_sync_events(room_id,sync_status,pin_version,reason_code,actor_profile_id,effective_at)
 values(room_row.id,'verified',1,'TEST',pg_temp.pid(1),clock_timestamp());
 perform pg_temp.install_room_pin_fixture(room_row.id,pg_temp.pid(1),1);
 perform public.create_reservation(pg_temp.pid(1),v_reservation_id,room_row.id,date_trunc('minute',clock_timestamp())-interval '1 day',
   date_trunc('minute',clock_timestamp())+interval '1 day',2,null,room_row.state_version,'checkout-chain-create',repeat('7',64));
 update public.reservations set actual_check_in_at=check_in_at where id=v_reservation_id;
 perform public.manual_checkout_reservation(pg_temp.pid(1),v_reservation_id,1,'TEST',date_trunc('minute',clock_timestamp()),'checkout-chain-manual',repeat('7',64));
 select obligation.current_cleaning_target_id into v_target_id from public.checkout_cleaning_obligations obligation where obligation.reservation_id=v_reservation_id;
 insert into public.cleaning_assignments(id,cleaning_target_id,maid_profile_id,service_date,sequence_number,revision,is_current,notified_at,changed_by)
 select v_assignment_id,v_target_id,pg_temp.pid(2),target.effective_service_date,90,target.assignment_version,true,clock_timestamp(),pg_temp.pid(1)
   from public.cleaning_targets target where target.id=v_target_id;
 update public.cleaning_targets set status='notified' where id=v_target_id;
 insert into public.cleaning_attempts(id,cleaning_target_id,assignment_id,maid_profile_id,attempt_number,status,assignment_revision,
   started_at,field_completed_at,ended_at,template_snapshot,room_snapshot)
 select attempt_id,target.id,v_assignment_id,pg_temp.pid(2),1,'field_completed',target.assignment_version,
   clock_timestamp()-interval '20 minutes',clock_timestamp()-interval '10 minutes',clock_timestamp()-interval '10 minutes',target.template_snapshot,target.room_type_snapshot
 from public.cleaning_targets target where target.id=v_target_id;
 perform private.record_validated_attempt_photo(pg_temp.pid(2),attempt_id,
   (select id from private.target_photo_slot_snapshots where cleaning_target_id=v_target_id),0,repeat('7',64),'image/jpeg',100,clock_timestamp()-interval '5 minutes');
 submission:=public.create_cleaning_submission(pg_temp.pid(2),attempt_id,gen_random_uuid(),0,0,'checkout-chain-submit',repeat('7',64));
 first_reject:=public.reject_cleaning_submission(pg_temp.pid(1),(submission->>'id')::uuid,'QUALITY_REWORK','checkout-chain-reject-1',repeat('7',64));
 first_reclean:=(first_reject->>'recleanTargetId')::uuid;
 select * into current_assignment from public.cleaning_assignments where cleaning_target_id=first_reclean and is_current;
 insert into public.cleaning_attempts(id,cleaning_target_id,assignment_id,maid_profile_id,attempt_number,status,assignment_revision,
   started_at,field_completed_at,ended_at,template_snapshot,room_snapshot)
 select reclean_attempt_one,target.id,current_assignment.id,pg_temp.pid(2),1,'field_completed',current_assignment.revision,
   target.available_from,target.available_from,target.available_from,target.template_snapshot,target.room_type_snapshot
 from public.cleaning_targets target where target.id=first_reclean;
 perform private.record_validated_attempt_photo(pg_temp.pid(2),reclean_attempt_one,
   (select id from private.target_photo_slot_snapshots where cleaning_target_id=first_reclean),0,repeat('8',64),'image/jpeg',100,clock_timestamp());
 reclean_submission_one:=public.create_cleaning_submission(pg_temp.pid(2),reclean_attempt_one,gen_random_uuid(),0,0,'checkout-chain-submit-r1',repeat('8',64));
 second_reject:=public.reject_cleaning_submission(pg_temp.pid(1),(reclean_submission_one->>'id')::uuid,'QUALITY_REWORK','checkout-chain-reject-2',repeat('8',64));
 second_reclean:=(second_reject->>'recleanTargetId')::uuid;
 select * into current_assignment from public.cleaning_assignments where cleaning_target_id=second_reclean and is_current;
 insert into public.cleaning_attempts(id,cleaning_target_id,assignment_id,maid_profile_id,attempt_number,status,assignment_revision,
   started_at,field_completed_at,ended_at,template_snapshot,room_snapshot)
 select reclean_attempt_two,target.id,current_assignment.id,pg_temp.pid(2),1,'field_completed',current_assignment.revision,
   target.available_from,target.available_from,target.available_from,target.template_snapshot,target.room_type_snapshot
 from public.cleaning_targets target where target.id=second_reclean;
 perform private.record_validated_attempt_photo(pg_temp.pid(2),reclean_attempt_two,
   (select id from private.target_photo_slot_snapshots where cleaning_target_id=second_reclean),0,repeat('9',64),'image/jpeg',100,clock_timestamp());
 reclean_submission_two:=public.create_cleaning_submission(pg_temp.pid(2),reclean_attempt_two,gen_random_uuid(),0,0,'checkout-chain-submit-r2',repeat('9',64));
 perform public.approve_cleaning_submission(pg_temp.pid(1),(reclean_submission_two->>'id')::uuid,'QUALITY_OK','checkout-chain-approve',repeat('9',64));
 insert into checkout_chain values('reservation',v_reservation_id),('root',v_target_id),('reclean-one',first_reclean),('reclean-two',second_reclean),('final-submission',(reclean_submission_two->>'id')::uuid);
end $$;
select ok((select obligation.status='completed' and obligation.current_cleaning_target_id=(select value from checkout_chain where label='root')
  and obligation.completion_submission_id=(select value from checkout_chain where label='final-submission')
  from public.checkout_cleaning_obligations obligation where obligation.reservation_id=(select value from checkout_chain where label='reservation')),
 'two rejected recleans followed by approval complete checkout obligation with immutable final proof');
select ok((select bool_and(target.reservation_id is null
    and assignment.notified_reservation_schedule_snapshot is not null
    and assignment.notified_reservation_schedule_snapshot->'sourceReservationVersion'='null'::jsonb
    and assignment.notified_reservation_schedule_snapshot->'plannedCheckoutAt'='null'::jsonb
    and assignment.notified_reservation_schedule_snapshot->'actualCheckoutAt'='null'::jsonb
    and assignment.notified_reservation_schedule_snapshot->'isLateCheckout'='null'::jsonb)
  from public.cleaning_targets target join public.cleaning_assignments assignment on assignment.cleaning_target_id=target.id
  where target.id in(select value from checkout_chain where label in('reclean-one','reclean-two'))),
  '#328 inspection descendants capture unknown source instead of inheriting original reservation checkout');
select ok((select bool_and(card->'scheduleSnapshot'->'actualCheckoutAt'='null'::jsonb
    and card->'currentDeparture'->'actualCheckoutAt'='null'::jsonb)
  from jsonb_array_elements(public.get_assignment_schedule_read(pg_temp.pid(2),pg_temp.pid(202),
    (select array_agg(assignment.id) from public.cleaning_assignments assignment
      where cleaning_target_id in(select value from checkout_chain where label in('reclean-one','reclean-two'))),
    true,'maid')) card),'#328 own reclean card never queries ancestor reservation as current actual source');
select ok(private.checkout_submission_proves_completion(
  (select id from public.checkout_cleaning_obligations where reservation_id=(select value from checkout_chain where label='reservation')),
  (select value from checkout_chain where label='final-submission')),'recursive checkout completion helper verifies the exact terminal descendant');
select throws_ok($$update public.checkout_cleaning_obligations set completion_submission_id=null
  where reservation_id=(select value from checkout_chain where label='reservation')$$,
  '23514','CHECKOUT_COMPLETION_PROOF_REQUIRED',
  'completed checkout cannot be newly persisted from target status without immutable approved submission proof');
select is(public.approve_cleaning_submission(pg_temp.pid(1),(select value from checkout_chain where label='final-submission'),
  'QUALITY_OK','checkout-chain-approve',repeat('9',64))->>'earningId',
 (select id::text from public.earnings where submission_id=(select value from checkout_chain where label='final-submission')),
 'same approval replays the original-fee earning');
select is((select count(*) from public.earnings e
  join public.cleaning_submissions root on root.id=e.earning_entitlement_id
  join public.cleaning_attempts a on a.id=root.cleaning_attempt_id
  join public.cleaning_targets t on t.id=a.cleaning_target_id
  where t.id=(select value from checkout_chain where label='root') and root.status='rejected'
    and e.maid_profile_id=pg_temp.pid(2) and e.base_amount=t.fee_snapshot and e.bomb_room_bonus=0
    and e.submission_id=(select value from checkout_chain where label='final-submission')),
  1::bigint,'two rejections yield one base fee from the immutable original and no bonus');
select ok((select bool_and((item->>'cleaning_target_id')::uuid not in
    (select value from checkout_chain where label in ('root','reclean-one')))
  from jsonb_array_elements(public.list_assignment_rows_for_planning_date(pg_temp.pid(2),pg_temp.pid(202),'maid',
    (now() at time zone 'Asia/Seoul')::date,null,false)) item),
  'earlier rejections are absent from the maid current list');
select ok(exists(select 1 from jsonb_array_elements(public.list_assignment_rows_for_planning_date(
  pg_temp.pid(2),pg_temp.pid(202),'maid',(now() at time zone 'Asia/Seoul')::date,null,false)) item
  where (item->>'cleaning_target_id')::uuid=(select value from checkout_chain where label='reclean-two')),
  'the final approved reclean is in the maid current list');

-- An optional standard-room publication may be added while a submission is pending.
update public.cleaning_template_versions set status='retired' where id=pg_temp.pid(201);
insert into submission_results values('missing-template-submission',pg_temp.submit(7));
select is((select item->'currentPublished' from jsonb_array_elements(
  public.list_reclean_cleaning_templates(pg_temp.pid(1),pg_temp.pid(201))->'roomTypes') item
  where item->>'roomTypeCode'='standard'),'null'::jsonb,'unconfigured reclean type has no current version');
select throws_ok($$select public.publish_reclean_cleaning_template(pg_temp.pid(2),pg_temp.pid(202),
  'standard',0,'Recheck the sink',15,'publish-reclean-maid',repeat('7',64))$$,
  '42501','ADMIN_REQUIRED','maid cannot publish reclean criteria');
select throws_ok($$select public.publish_reclean_cleaning_template(pg_temp.pid(1),pg_temp.pid(202),
  'standard',0,'Recheck the sink',15,'publish-reclean-wrong-session',repeat('7',64))$$,
  '42501','SESSION_REVOKED','another user session cannot publish reclean criteria');
select throws_ok($$select public.publish_reclean_cleaning_template(pg_temp.pid(1),pg_temp.pid(201),
  'standard',0,E' \n\t ',15,'publish-reclean-blank',repeat('7',64))$$,
  '22023','INVALID_CLEANING_TEMPLATE','blank instructions cannot be published');
select throws_ok($$select public.publish_reclean_cleaning_template(pg_temp.pid(1),pg_temp.pid(201),
  'standard',0,'Recheck the sink',null,'publish-reclean-no-duration',repeat('7',64))$$,
  '22023','INVALID_CLEANING_TEMPLATE','publication must provide a real scheduling duration');
insert into public.cleaning_template_versions(room_type_id,cleaning_kind,version,status,duration_minutes,created_by)
  select id,'reclean',10,'draft',20,pg_temp.pid(1) from public.room_types where code='standard';
insert into submission_results values ('published-reclean',
  public.publish_reclean_cleaning_template(pg_temp.pid(1),pg_temp.pid(201),'standard',0,
    'Recheck the sink',15,'publish-reclean-standard',repeat('7',64)));
select is((select (value->>'version')::integer from submission_results where label='published-reclean'),
  11,'publication advances past existing retired and draft versions');
select is((select item->'currentPublished' from jsonb_array_elements(
  public.list_reclean_cleaning_templates(pg_temp.pid(1),pg_temp.pid(201))->'roomTypes') item
  where item->>'roomTypeCode'='standard'),(select value from submission_results where label='published-reclean'),
  'configured type returns its exact published criteria');
select is(public.publish_reclean_cleaning_template(pg_temp.pid(1),pg_temp.pid(201),'standard',0,
  'Recheck the sink',15,'publish-reclean-standard',repeat('7',64)),
  (select value from submission_results where label='published-reclean'),'same publication receipt replays');
select throws_ok($$select public.publish_reclean_cleaning_template(pg_temp.pid(1),pg_temp.pid(201),
  'standard',0,'Different instructions',15,'publish-reclean-standard',repeat('8',64))$$,
  '23505','IDEMPOTENCY_KEY_REUSED','reused publication key cannot change the criteria');
select throws_ok($$select public.publish_reclean_cleaning_template(pg_temp.pid(1),pg_temp.pid(201),
  'standard',0,'Different instructions',15,'publish-reclean-stale',repeat('8',64))$$,
  '40001','CLEANING_TEMPLATE_VERSION_CONFLICT','a stale editor cannot replace the fresh version');

create function pg_temp.reject_pending_after_publish() returns jsonb language sql as $$
  select public.reject_cleaning_submission(pg_temp.pid(1),
    (select (value->>'id')::uuid from submission_results where label='missing-template-submission'),
    'QUALITY_REWORK','missing-template-key',repeat('6',64))
$$;
insert into submission_results values ('recovered-rejection',pg_temp.reject_pending_after_publish());
select is(pg_temp.reject_pending_after_publish(),(select value from submission_results where label='recovered-rejection'),
  'retrying the original rejection returns the same decision and notified assignment');
select is((select count(*) from public.inspection_decisions
  where submission_id=(select (value->>'id')::uuid from submission_results where label='missing-template-submission')
    and decision='rejected'),1::bigint,'the previously pending submission is rejected exactly once');
select is((select count(*) from public.cleaning_targets t join public.cleaning_assignments a on a.cleaning_target_id=t.id
  join private.target_photo_snapshot_contracts snap on snap.cleaning_target_id=t.id
  where t.reclean_of_submission_id=(select (value->>'id')::uuid from submission_results where label='missing-template-submission')
    and t.fee_snapshot=0 and t.status='notified' and a.is_current and a.maid_profile_id=pg_temp.pid(2)
    and a.notified_at is not null and snap.ready and snap.frozen_snapshot->'slots'=private.flat_cleaning_photo_slots()
    and t.template_snapshot->>'id'=(select value->>'id' from submission_results where label='published-reclean')
    and t.template_snapshot->>'recleanInstructions'='Recheck the sink'),1::bigint,
  'original maid receives a single zero-fee reclean with the new criteria and a usable photo snapshot');
insert into submission_results values ('republished-reclean',public.publish_reclean_cleaning_template(
  pg_temp.pid(1),pg_temp.pid(201),'standard',11,'Check the window instead',25,'publish-reclean-newer',repeat('9',64)));
select ok((select t.template_snapshot->>'recleanInstructions'='Recheck the sink' and v.status='retired'
  from public.cleaning_targets t join public.cleaning_template_versions v on v.id=(t.template_snapshot->>'id')::uuid
  where t.id=(select (value->>'recleanTargetId')::uuid from submission_results where label='recovered-rejection')),
  'republishing does not replace an assigned target snapshot or mutate the old authored version');
select is((select status from public.cleaning_template_versions where id=pg_temp.pid(202)),'published',
  'reclean publications keep the independent checkout version published');
select is(private.operation_http_route('publishRecleanTemplate')->>'commandName','cleaning_template.publish_reclean',
  'maintenance admission uses the same command name as the durable publication receipt');
select ok(not has_function_privilege('authenticated','public.publish_reclean_cleaning_template(uuid,uuid,text,integer,text,integer,text,text)','EXECUTE')
  and has_function_privilege('service_role','public.publish_reclean_cleaning_template(uuid,uuid,text,integer,text,integer,text,text)','EXECUTE'),
  'publication is exposed only through the server-owned RPC');

-- Exercise a real scheduled checkout and its outstanding checkout obligation
-- with no reclean template of this type and no estimated checkout duration.
insert into public.cleaning_template_versions(room_type_id,cleaning_kind,version,status,duration_minutes,photo_slots,published_at,created_by)
  select id,'checkout',6,'published',null,pg_temp.slots(),clock_timestamp(),pg_temp.pid(1)
  from public.room_types where code='premium';
do $fixture$
declare room_row public.rooms; target public.cleaning_targets; submitted jsonb;
  checkout_at timestamptz := date_trunc('minute',clock_timestamp())-interval '2 days';
begin
  select r.* into strict room_row from public.rooms r join public.room_types rt on rt.id=r.room_type_id
    where rt.code='premium' and not exists(select from public.cleaning_targets t where t.room_id=r.id)
    order by r.room_number limit 1;
  insert into public.room_pin_sync_events(room_id,sync_status,pin_version,reason_code,actor_profile_id,effective_at)
    values(room_row.id,'verified',1,'TEST',pg_temp.pid(1),clock_timestamp());
  perform pg_temp.install_room_pin_fixture(room_row.id,pg_temp.pid(1),1);
  perform public.create_reservation(pg_temp.pid(1),pg_temp.pid(861),room_row.id,checkout_at-interval '1 day',
    checkout_at,2,null,room_row.state_version,'reclean-scheduled-create',repeat('1',64));
  update public.reservations set actual_check_in_at=check_in_at where id=pg_temp.pid(861);
  perform public.process_due_reservation_transitions(pg_temp.pid(1),checkout_at+interval '1 minute',
    'reclean-scheduled-checkout',repeat('2',64));
  select t.* into strict target from public.checkout_cleaning_obligations o
    join public.cleaning_targets t on t.id=o.current_cleaning_target_id
    where o.reservation_id=pg_temp.pid(861) and t.source='scheduled_checkout' and o.status='materialized';
  insert into public.cleaning_assignments(id,cleaning_target_id,maid_profile_id,service_date,sequence_number,revision,is_current,notified_at,changed_by)
    values(pg_temp.pid(862),target.id,pg_temp.pid(2),target.effective_service_date,91,target.assignment_version,true,checkout_at,pg_temp.pid(1));
  update public.cleaning_targets set status='notified' where id=target.id;
  insert into public.cleaning_attempts(id,cleaning_target_id,assignment_id,maid_profile_id,attempt_number,status,assignment_revision,
    started_at,field_completed_at,ended_at,template_snapshot,room_snapshot)
    values(pg_temp.pid(863),target.id,pg_temp.pid(862),pg_temp.pid(2),1,'field_completed',target.assignment_version,
      clock_timestamp()-interval '20 minutes',clock_timestamp()-interval '10 minutes',clock_timestamp()-interval '10 minutes',
      target.template_snapshot,target.room_type_snapshot);
  perform private.record_validated_attempt_photo(pg_temp.pid(2),pg_temp.pid(863),
    (select id from private.target_photo_slot_snapshots where cleaning_target_id=target.id and slot_key='proof'),
    0,repeat('b',64),'image/jpeg',100,clock_timestamp()-interval '5 minutes');
  submitted:=public.create_cleaning_submission(pg_temp.pid(2),pg_temp.pid(863),gen_random_uuid(),0,0,
    'reclean-scheduled-submit',repeat('3',64));
  insert into submission_results values('scheduled-pending',submitted);
end $fixture$;
create function pg_temp.reject_scheduled() returns jsonb language sql as $$
  select public.reject_cleaning_submission(pg_temp.pid(1),
    (select (value->>'id')::uuid from submission_results where label='scheduled-pending'),
    'QUALITY_REWORK','reclean-scheduled-reject',repeat('4',64),
    E' \t욕실 바닥을 다시 확인해 주세요.\r\n수건  2장 & 컵 <2개> 🧹\n ')
$$;
select is((select count(*) from public.cleaning_template_versions v join public.room_types rt on rt.id=v.room_type_id
  where rt.code='premium' and v.cleaning_kind='reclean'),0::bigint,
  'no reclean criteria have ever been configured for this checkout type');
select ok(exists(select from jsonb_array_elements(public.list_cleaning_inspections_page(
  pg_temp.pid(1),pg_temp.pid(201),null,null,100)->'submissions') item
  where item->>'id'=(select value->>'id' from submission_results where label='scheduled-pending')),
  'an already submitted checkout is visible for inspection before any reclean publication');
select throws_ok($$select public.reject_cleaning_submission(pg_temp.pid(2),
  (select (value->>'id')::uuid from submission_results where label='scheduled-pending'),
  'QUALITY_REWORK','reclean-maid-reject',repeat('b',64))$$,'42501','ADMIN_REQUIRED',
  'removing the criteria prerequisite does not give the maid inspection authority');
create function pg_temp.scheduled_submission_id() returns uuid language sql stable as $$
  select (value->>'id')::uuid from submission_results where label='scheduled-pending'
$$;
create function pg_temp.expected_reason() returns text language sql immutable as $$
  select E'욕실 바닥을 다시 확인해 주세요.\r\n수건  2장 & 컵 <2개> 🧹'
$$;
select throws_ok($$select public.reject_cleaning_submission(pg_temp.pid(1),pg_temp.scheduled_submission_id(),
  'QUALITY_REWORK','reclean-invalid-blank',repeat('6',64),E' \t\n　')$$,
  '22023','INSPECTION_REASON_TEXT_INVALID','a whitespace-only reason leaves the submission pending');
select throws_ok($$select public.reject_cleaning_submission(pg_temp.pid(1),pg_temp.scheduled_submission_id(),
  'QUALITY_REWORK','reclean-invalid-length',repeat('6',64),repeat('가',501))$$,
  '22023','INSPECTION_REASON_TEXT_INVALID','overlong reason leaves the submission pending');
select ok(not exists(select from public.inspection_decisions where submission_id=pg_temp.scheduled_submission_id()),
  'invalid text writes no decision');
insert into submission_results values('scheduled-rejection',pg_temp.reject_scheduled());
select is((select value->>'reasonText' from submission_results where label='scheduled-rejection'),pg_temp.expected_reason(),
  'rejection returns the normalized multiline Korean text with interior whitespace and Unicode intact');
select is((select reason_detail from public.inspection_decisions where submission_id=pg_temp.scheduled_submission_id()),
  pg_temp.expected_reason(),'original immutable decision stores the exact normalized reason');
select is(public.get_cleaning_submission(pg_temp.pid(1),pg_temp.scheduled_submission_id())->>'inspectionReasonText',
  pg_temp.expected_reason(),'administrator can retrieve the reason on the original submission');
select is((select item->>'inspectionReasonText' from public.list_cleaning_submissions(pg_temp.pid(2),pg_temp.pid(863),false) item
  where item->>'id'=pg_temp.scheduled_submission_id()::text),pg_temp.expected_reason(),
  'original maid sees the written reason on the rejected attempt');
select is(public.get_cleaning_history_submission(pg_temp.pid(2),pg_temp.pid(202),pg_temp.scheduled_submission_id())->>'inspectionReasonText',
  pg_temp.expected_reason(),'original maid history displays the same written reason');
select is(public.get_cleaning_history_submission(pg_temp.pid(1),pg_temp.pid(201),pg_temp.scheduled_submission_id())->>'inspectionReasonText',
  pg_temp.expected_reason(),'admin history displays the same written reason');
select throws_ok($$select item from public.list_cleaning_submissions(pg_temp.pid(3),pg_temp.pid(863),false) item$$,
  '42501','SUBMISSION_ACCESS_REQUIRED','another maid cannot read the original attempt');
select throws_ok($$select public.reject_cleaning_submission(pg_temp.pid(1),pg_temp.scheduled_submission_id(),
  'QUALITY_REWORK','reclean-scheduled-reject',repeat('4',64),'변경된 사유')$$,
  '23505','IDEMPOTENCY_KEY_REUSED','same key cannot change stored text even if provided the same hash');
select ok(not exists(select from public.audit_events where entity_id=(select (value->>'decisionId')::uuid
  from submission_results where label='scheduled-rejection') and after_state::text like '%욕실 바닥%'),
  'the narrative is absent from inspection audit payloads');
select ok(not has_function_privilege('anon','public.reject_cleaning_submission(uuid,uuid,text,text,text,text)','execute')
  and not has_function_privilege('authenticated','public.reject_cleaning_submission(uuid,uuid,text,text,text,text)','execute')
  and has_function_privilege('service_role','public.reject_cleaning_submission(uuid,uuid,text,text,text,text)','execute'),
  'only the backend can invoke the written-reason rejection RPC');
select set_config('test.written_reason_submission_id',pg_temp.scheduled_submission_id()::text,true);
set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.pid(102)::text,true);
select is((select reason_detail from public.inspection_decisions
  where submission_id=current_setting('test.written_reason_submission_id')::uuid),pg_temp.expected_reason(),
  'raw decision RLS allows the original maid to see her own rejection');
select set_config('request.jwt.claim.sub',pg_temp.pid(103)::text,true);
select is((select count(*) from public.inspection_decisions
  where submission_id=current_setting('test.written_reason_submission_id')::uuid),0::bigint,
  'raw decision RLS hides another maid’s rejection even when the submission ID is known');
reset role;
select set_config('request.jwt.claim.sub',pg_temp.pid(102)::text,true);
select is(pg_temp.reject_scheduled(),(select value from submission_results where label='scheduled-rejection'),
  'repeated rejection of the same premium checkout reuses its decision');
select throws_ok($$select public.reject_cleaning_submission(pg_temp.pid(1),
  (select (value->>'id')::uuid from submission_results where label='scheduled-pending'),
  'QUALITY_REWORK','reclean-rejected-again',repeat('a',64))$$,'40001','STALE_VERSION',
  'a separate decision on an already rejected submission still fails');
select is((select count(*) from public.checkout_cleaning_obligations o
  join public.cleaning_targets original on original.id=o.current_cleaning_target_id
  join public.cleaning_attempts a on a.cleaning_target_id=original.id
  join public.cleaning_submissions s on s.cleaning_attempt_id=a.id
  join public.inspection_decisions d on d.submission_id=s.id
  join public.cleaning_targets child on child.reclean_of_inspection_decision_id=d.id
  join public.cleaning_assignments assigned on assigned.cleaning_target_id=child.id and assigned.is_current
  where o.reservation_id=pg_temp.pid(861) and o.status='materialized' and o.completion_submission_id is null
    and original.source='scheduled_checkout' and original.status='rejected' and s.status='rejected'
    and d.decision='rejected' and child.source='inspection_reclean' and child.fee_snapshot=0 and child.status='notified'
    and child.reclean_of_attempt_id=a.id and child.reclean_of_submission_id=s.id
    and child.template_snapshot->>'snapshotSource'='inspection_decision' and child.template_snapshot->>'id'=d.id::text
    and assigned.maid_profile_id=a.maid_profile_id and assigned.notified_at is not null
    and child.template_snapshot->>'recleanInstructions' is null
    and child.template_snapshot->>'durationMinutes' is null),1::bigint,
  'admin rejection alone creates one notified zero-fee reclean for the original maid and keeps checkout open');
select ok((select snap.ready and snap.frozen_snapshot->'slots'=private.flat_cleaning_photo_slots()
  from private.target_photo_snapshot_contracts snap
  where snap.cleaning_target_id=(select (value->>'recleanTargetId')::uuid from submission_results where label='scheduled-rejection')),
  'the reclean has a frozen, usable set of general photo slots without borrowing instructions from another type');

-- Probe the materializer with a copy of the real target; each copy changes one fact about its origin.
select throws_ok($$select private.materialize_target_photo_snapshot(jsonb_populate_record(t,jsonb_build_object(
    'reclean_of_inspection_decision_id',other.value->>'decisionId',
    'template_snapshot',jsonb_set(t.template_snapshot,'{id}',other.value->'decisionId'))))
  from public.cleaning_targets t cross join submission_results other
  where t.id=(select (value->>'recleanTargetId')::uuid from submission_results where label='scheduled-rejection')
    and other.label='recovered-rejection'$$,'23514','PHOTO_TEMPLATE_INVALID',
  'a genuine decision and matching snapshot ID from another submission cannot authorize this target');
select throws_ok($$select private.materialize_target_photo_snapshot(jsonb_populate_record(t,jsonb_build_object(
    'reclean_maid_profile_id',pg_temp.pid(3))))
  from public.cleaning_targets t
  where t.id=(select (value->>'recleanTargetId')::uuid from submission_results where label='scheduled-rejection')$$,
  '23514','PHOTO_TEMPLATE_INVALID','a genuine decision cannot authorize a reclean for a different maid');

-- Exercise the new target through the normal activation, maid work, photo and submission commands.
insert into submission_results
  select 'scheduled-reclean-active',private.activate_cleaning_attempt_at(pg_temp.pid(1),
    (value->>'recleanTargetId')::uuid,clock_timestamp(),(value->>'recleanAssignmentId')::uuid,1)
  from submission_results where label='scheduled-rejection';
select is((select value->>'status' from submission_results where label='scheduled-reclean-active'),'activated',
  'reclean without a published template activates through the normal worker');
do $fixture$
declare
  attempt_id uuid := (select (value->>'attemptId')::uuid from submission_results where label='scheduled-reclean-active');
  assignment_id uuid := (select (value->>'recleanAssignmentId')::uuid from submission_results where label='scheduled-rejection');
  proof_slot uuid;
  submitted jsonb;
begin
  perform public.start_cleaning_attempt(pg_temp.pid(2),attempt_id,1,assignment_id,1,'reclean-default-start',repeat('5',64));
  perform public.complete_cleaning_attempt_field_work(pg_temp.pid(2),attempt_id,2,assignment_id,1,'reclean-default-finish',repeat('6',64));
  select slot.id into strict proof_slot from private.target_photo_slot_snapshots slot
    join public.cleaning_attempts a on a.cleaning_target_id=slot.cleaning_target_id
    where a.id=attempt_id and slot.slot_key='cleaning-proof';
  perform private.record_validated_collection_photo(pg_temp.pid(2),attempt_id,proof_slot,pg_temp.pid(864),0,0,
    repeat('c',64),'image/jpeg',100,clock_timestamp());
  submitted:=public.create_cleaning_submission(pg_temp.pid(2),attempt_id,gen_random_uuid(),0,0,'reclean-default-submit',repeat('7',64));
  insert into submission_results values('scheduled-reclean-submitted',submitted);
  perform public.approve_cleaning_submission(pg_temp.pid(1),(submitted->>'id')::uuid,'QUALITY_OK','reclean-default-approve',repeat('8',64));
end $fixture$;
select ok((select o.status='completed' and o.completion_submission_id=(select (value->>'id')::uuid
  from submission_results where label='scheduled-reclean-submitted') from public.checkout_cleaning_obligations o
  where o.reservation_id=pg_temp.pid(861)),'the new submission completes the original checkout obligation on approval');
select ok((select count(*)=2 and count(distinct submission_id)=2 and count(distinct photo_version_id)=2
  from private.submission_photo_bindings where submission_id in
    (select (value->>'id')::uuid from submission_results where label in ('scheduled-pending','scheduled-reclean-submitted'))),
  'the original submission and the new reclean submission each retain their own distinct photo evidence');
-- #649: a customer can report either inspected visit, even though neither
-- submission is a payroll entry. Use the actual inspection results above.
create temporary table inspected_visits as
select d.id as decision_id, d.decision, s.id as submission_id, t.room_id,
  (a.field_completed_at at time zone 'Asia/Seoul')::date as work_date,
  case r.label when 'scheduled-pending' then 'original' else 'inspection_reclean' end as kind
from submission_results r join public.cleaning_submissions s on s.id=(r.value->>'id')::uuid
join public.inspection_decisions d on d.submission_id=s.id
join public.cleaning_attempts a on a.id=s.cleaning_attempt_id
join public.cleaning_targets t on t.id=a.cleaning_target_id
where r.label in ('scheduled-pending','scheduled-reclean-submitted');
select is((select count(*) from inspected_visits),2::bigint,'both final inspection decisions are present');
select ok(exists(select 1 from jsonb_array_elements(public.list_complaint_inspection_sources(
  pg_temp.pid(1),pg_temp.pid(201),v.work_date,v.room_id,null,100)) item
  where item->>'inspectionDecisionId'=v.decision_id::text and item->>'sourceKind'=v.kind
    and item->>'inspectionOutcome'=v.decision and item->>'submissionId'=v.submission_id::text),
  v.kind||' appears under its own work day and inspection result')
from inspected_visits v;
create temporary table source_counts as select (select count(*) from public.cleaning_targets) targets,
  (select count(*) from public.earnings) earnings, (select count(*) from public.payroll_items) payroll,
  (select count(*) from public.complaint_compensation_decisions) compensation;
create temporary table inspected_cases as
select v.*,public.create_inspected_complaint_case(pg_temp.pid(1),pg_temp.pid(201),v.decision_id,
  'bathroom_cleanliness',0,'inspect-complaint-'||v.kind,repeat('a',64)) as receipt from inspected_visits v;
select is((select count(distinct receipt->>'id') from inspected_cases
  where receipt->>'inspectionDecisionId'=decision_id::text and receipt->>'submissionId'=submission_id::text
    and receipt->'originalEarningId'='null'::jsonb),2::bigint,'both visits have their own case without an earning');
select is(public.create_inspected_complaint_case(pg_temp.pid(1),pg_temp.pid(201),v.decision_id,
  'bathroom_cleanliness',0,'inspect-complaint-'||v.kind,repeat('a',64)),v.receipt,'same intake replays') from inspected_cases v;
select is((select count(*) from public.notifications n join inspected_cases c on n.deep_link_entity_id=(c.receipt->>'id')::uuid
  where n.event_family='complaint.received' and n.body='검수한 청소에 컴플레인이 접수되었습니다.'),2::bigint,
  'each inspected visit emits one neutral intake notification even on replay');
select ok((select targets=(select count(*) from public.cleaning_targets) and earnings=(select count(*) from public.earnings)
  and payroll=(select count(*) from public.payroll_items) and compensation=(select count(*) from public.complaint_compensation_decisions)
  from source_counts),'intake creates no duplicate reclean, earning, payroll item or compensation');
select is((select count(*) from public.earnings where submission_id in
  (select (value->>'id')::uuid from submission_results where label in ('scheduled-pending','scheduled-reclean-submitted'))),
  1::bigint,'only the final approved reclean credits the original base fee');
select is((select count(*) from public.cleaning_template_versions v join public.room_types rt on rt.id=v.room_type_id
  where rt.code='premium' and v.cleaning_kind='reclean'),0::bigint,
  'completing the entire reclean lifecycle creates no catalog criteria');

select throws_ok($$update private.bomb_room_reports set memo='변조'$$,'55000','SUBMISSION_INSPECTION_IMMUTABLE','bomb report is immutable');
select throws_ok($$delete from private.bomb_room_report_evidence$$,'55000','SUBMISSION_INSPECTION_IMMUTABLE','bomb evidence selection is immutable');
select throws_ok($$update public.earnings set base_amount=0$$,'55000','APPEND_ONLY_LEDGER','earning is append-only');
select ok(bool_and(c.relrowsecurity),'private submission tables have RLS') from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='private' and c.relname in ('bomb_room_reports','bomb_room_report_evidence','bomb_room_report_seals','bomb_room_decisions');
select ok(not has_table_privilege(role_name,'private.bomb_room_reports','SELECT'),role_name||' cannot read raw bomb reports')
 from unnest(array['anon','authenticated','service_role']) role_name;
select ok(not has_function_privilege(role_name,signature,'EXECUTE'),role_name||' cannot execute private lifecycle helper')
 from unnest(array['anon','authenticated','service_role']) role_name cross join unnest(array[
  'private.finalize_submission_inspection(uuid,uuid,text,text,text,text)',
  'private.submission_actor(uuid,uuid)','private.submission_receipt_actor(uuid,uuid)','private.bomb_report_actor(uuid,uuid)',
  'private.submission_review_context(uuid)']) signature;
select ok(has_function_privilege('service_role','public.create_cleaning_submission(uuid,uuid,uuid,bigint,integer,text,text)','EXECUTE'),'service role can execute public submission command');
select ok(not has_function_privilege('authenticated','public.create_cleaning_submission(uuid,uuid,uuid,bigint,integer,text,text)','EXECUTE'),'authenticated cannot bypass server-owned command');
select ok(not has_function_privilege('authenticated','public.record_authorization_denial(uuid,text,text,timestamptz)','EXECUTE'),
 'authenticated cannot forge submission authorization activity');
select ok(not exists(select 1 from unnest(array['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) privilege
  cross join unnest(array['public.inspection_decisions','public.earnings']) relation
  where has_table_privilege('service_role',relation,privilege)),
 'service role has no raw decision or earning mutation/DDL-adjacent grant');

-- #330: a different maid can adjust a room after an actual approved submission.
insert into auth.sessions(id,user_id) values(pg_temp.pid(203),pg_temp.pid(103));
select throws_ok($$select public.get_cleaning_history_submission(pg_temp.pid(3),pg_temp.pid(203),pg_temp.scheduled_submission_id())$$,
  '42501','CLEANING_HISTORY_ACCESS_REQUIRED','another active maid using her own session cannot read this rejection reason');
create temporary table candle_preserved_snapshots as
select 'submission' as kind,to_jsonb(s) as value from public.cleaning_submissions s
union all select 'inspection',to_jsonb(d) from public.inspection_decisions d
union all select 'earning',to_jsonb(e) from public.earnings e
union all select 'photo',to_jsonb(p) from private.submission_photo_bindings p;
create temporary table candle_approved_room as
select t.room_id from public.cleaning_submissions s join public.cleaning_attempts a on a.id=s.cleaning_attempt_id
join public.cleaning_targets t on t.id=a.cleaning_target_id
where s.id=(select (value->>'id')::uuid from submission_results where label='bomb-submission');
select lives_ok($$select public.set_room_candle_count(pg_temp.pid(3),pg_temp.pid(203),(select room_id from candle_approved_room),
 (select state_version from public.rooms where id=(select room_id from candle_approved_room)),
 'CANDLE_ADDED','{"count":4,"physicallyVerified":false}','approved-other-maid-add',repeat('a',64))$$,
 'other maid adjusts current candles after approved work');
select lives_ok($$select public.set_room_candle_count(pg_temp.pid(3),pg_temp.pid(203),(select room_id from candle_approved_room),
 (select state_version from public.rooms where id=(select room_id from candle_approved_room)),
 'CANDLE_COLLECTED','{"count":0,"physicallyVerified":true}','approved-other-maid-reset',repeat('b',64))$$,
 'other maid resets approved room without reopening submission');
select is((select count(*) from (
 select kind,value from candle_preserved_snapshots except
 (select 'submission',to_jsonb(s) from public.cleaning_submissions s
 union all select 'inspection',to_jsonb(d) from public.inspection_decisions d
 union all select 'earning',to_jsonb(e) from public.earnings e
 union all select 'photo',to_jsonb(p) from private.submission_photo_bindings p)
) changed),0::bigint,'submission/photo/inspection/earning snapshots unchanged');
-- #657: real commands on synthetic work spanning a KST week, using each actor's own attempt.
select pg_temp.fixture(18,p_status=>'scheduled',p_started=>now()-interval '8 days',
  p_work_day=>(now() at time zone 'Asia/Seoul')::date-8);
select is(private.rollover_assignment_midnight_at(pg_temp.pid(1),pg_temp.pid(318),clock_timestamp(),2)->>'status',
 'blocked','published unstarted work stays assigned after eight days');
select public.start_cleaning_attempt(pg_temp.pid(2),pg_temp.pid(518),1,pg_temp.pid(418),2,'late-start-18',repeat('8',64));
select public.complete_cleaning_attempt_field_work(pg_temp.pid(2),pg_temp.pid(518),2,pg_temp.pid(418),2,'late-complete-18',repeat('8',64));
select private.record_validated_attempt_photo(pg_temp.pid(2),pg_temp.pid(518),pg_temp.slot(18),0,repeat('8',64),
  'image/jpeg',100,clock_timestamp());
select is((pg_temp.submit(18)->>'status'),'submitted','original notified maid submits the carried assignment after eight days');
select is((select submitted_by from public.cleaning_submissions where cleaning_attempt_id=pg_temp.pid(518)),
  pg_temp.pid(2),'late submission keeps the original performer');

select pg_temp.fixture(19,p_status=>'scheduled');
select public.start_cleaning_attempt(pg_temp.pid(2),pg_temp.pid(519),1,pg_temp.pid(419),2,'transfer-start-19',repeat('9',64));
create temp table transfer_stages(stage text primary key, result jsonb);
insert into transfer_stages
 select 'running',public.confirm_cleaning_performer_correction(pg_temp.pid(1),pg_temp.pid(201),
    public.preview_cleaning_performer_correction(pg_temp.pid(1),pg_temp.pid(201),pg_temp.pid(419),null,pg_temp.pid(3),'Shift change')->>'previewToken',
    'transfer-running-19',repeat('9',64));
select is((select count(*) from private.attempt_handover_events h join public.cleaning_attempts a on a.id=h.next_attempt_id
 where h.previous_attempt_id=pg_temp.pid(519) and a.maid_profile_id=pg_temp.pid(3) and a.status='scheduled'),1::bigint,
 'in-progress transfer preserves interrupted A and a linked new B attempt');
select throws_ok($$select public.complete_cleaning_attempt_field_work(pg_temp.pid(2),pg_temp.pid(519),2,pg_temp.pid(419),2,
  'former-owner-complete-19',repeat('9',64))$$,'40001','ASSIGNMENT_VERSION_CONFLICT','A cannot complete a transferred attempt');
select public.start_cleaning_attempt(pg_temp.pid(3),x.id,1,x.assignment_id,x.assignment_revision,'transfer-b-start-19',repeat('9',64))
 from public.cleaning_attempts x where x.assignment_id=(select (result->>'operationalAssignmentId')::uuid from transfer_stages where stage='running');
select public.complete_cleaning_attempt_field_work(pg_temp.pid(3),x.id,2,x.assignment_id,x.assignment_revision,'transfer-b-complete-19',repeat('9',64))
 from public.cleaning_attempts x where x.assignment_id=(select (result->>'operationalAssignmentId')::uuid from transfer_stages where stage='running');
select private.record_validated_attempt_photo(pg_temp.pid(3),x.id,pg_temp.slot(19),0,repeat('a',64),'image/jpeg',100,clock_timestamp())
 from public.cleaning_attempts x where x.assignment_id=(select (result->>'operationalAssignmentId')::uuid from transfer_stages where stage='running');
insert into transfer_stages
 select 'field',public.confirm_cleaning_performer_correction(pg_temp.pid(1),pg_temp.pid(201),
  public.preview_cleaning_performer_correction(pg_temp.pid(1),pg_temp.pid(201),(result->>'operationalAssignmentId')::uuid,
  null,pg_temp.pid(2),'Submission handoff')->>'previewToken','transfer-field-19',repeat('8',64))
 from transfer_stages where stage='running';
select ok((select old.status='superseded' and successor.status='field_completed' and old.field_completed_at=successor.field_completed_at
  and old.maid_profile_id=pg_temp.pid(3) and successor.maid_profile_id=pg_temp.pid(2)
  and exists(select 1 from private.attempt_photo_versions v where v.cleaning_attempt_id=old.id)
  from public.cleaning_attempts old cross join public.cleaning_attempts successor
  where old.assignment_id=(select (result->>'operationalAssignmentId')::uuid from transfer_stages where stage='running')
    and successor.assignment_id=(select (result->>'operationalAssignmentId')::uuid from transfer_stages where stage='field')),
  'field-complete transfer keeps actual completion time and original photo on the prior performer');
select is((select public.authorize_photo_read(pg_temp.pid(1),pg_temp.pid(201),v.id)->>'photoId'
  from private.attempt_photo_versions v join public.cleaning_attempts x on x.id=v.cleaning_attempt_id
  where x.assignment_id=(select (result->>'operationalAssignmentId')::uuid from transfer_stages where stage='running')),
  (select v.id::text from private.attempt_photo_versions v join public.cleaning_attempts x on x.id=v.cleaning_attempt_id
  where x.assignment_id=(select (result->>'operationalAssignmentId')::uuid from transfer_stages where stage='running')),
  'administrator can read the original verified evidence after transfer');
select throws_ok($$select public.authorize_photo_read(pg_temp.pid(2),pg_temp.pid(202),v.id)
  from private.attempt_photo_versions v join public.cleaning_attempts x on x.id=v.cleaning_attempt_id
  where x.assignment_id=(select (result->>'operationalAssignmentId')::uuid from transfer_stages where stage='running')$$,
  '42501','PHOTO_ACCESS_REQUIRED','successor cannot read private predecessor media');
select private.record_validated_attempt_photo(pg_temp.pid(2),x.id,pg_temp.slot(19),0,repeat('b',64),'image/jpeg',100,clock_timestamp())
 from public.cleaning_attempts x where x.assignment_id=(select (result->>'operationalAssignmentId')::uuid from transfer_stages where stage='field');
select is((select public.create_cleaning_submission(pg_temp.pid(2),x.id,gen_random_uuid(),0,0,
    'transfer-field-submit-19',repeat('a',64))->>'status' from public.cleaning_attempts x
    where x.assignment_id=(select (result->>'operationalAssignmentId')::uuid from transfer_stages where stage='field')),
  'submitted','successor submits their own verified evidence without repeating prior physical work');
select is((select s.submitted_by from public.cleaning_submissions s join public.cleaning_attempts x on x.id=s.cleaning_attempt_id
  where x.assignment_id=(select (result->>'operationalAssignmentId')::uuid from transfer_stages where stage='field')),
  pg_temp.pid(2),'submission records the actual submitter of successor evidence');
select is((select count(*) from public.notifications n where n.cleaning_target_id=pg_temp.pid(319)
  and n.event_family in ('assignment.prestart_old_revoked','assignment.prestart_new_notified')),4::bigint,
  'each explicit handoff notifies both affected maids once');
-- Responsibility changes once more after A submits. Approving the immutable
-- original submission must credit B through the real earning INSERT path.
create temp table submitted_transfer as select s.id submission_id,s.submitted_by,s.photo_manifest from public.cleaning_submissions s
  join public.cleaning_attempts x on x.id=s.cleaning_attempt_id where x.assignment_id=(
    select (result->>'operationalAssignmentId')::uuid from transfer_stages where stage='field');
insert into transfer_stages select 'submitted',public.confirm_cleaning_performer_correction(pg_temp.pid(1),pg_temp.pid(201),
  public.preview_cleaning_performer_correction(pg_temp.pid(1),pg_temp.pid(201),null,submission_id,pg_temp.pid(3),
    '검수 대기 중 담당자 정정')->>'previewToken','performer-submitted-19',repeat('b',64)) from submitted_transfer;
select is((select result->>'stage' from transfer_stages where stage='submitted'),'submitted','admin corrects a submitted item');
select is((select result->>'newDelta' from transfer_stages where stage='submitted'),'0','unapproved work posts no entitlement');
insert into auth.users(id) values(pg_temp.pid(107));
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,login_id,login_id_normalized,
  login_sequence,role,status,must_change_password)
  values(pg_temp.pid(7),pg_temp.pid(107),'submission-7','submission-7','submission-7','submission-7',0,'maid','active',false);
insert into transfer_stages select 'forward',public.confirm_cleaning_performer_correction(pg_temp.pid(1),pg_temp.pid(201),
  public.preview_cleaning_performer_correction(pg_temp.pid(1),pg_temp.pid(201),null,submission_id,pg_temp.pid(7),
    '검수 전 최종 담당 변경')->>'previewToken','performer-submitted-forward-19',repeat('d',64)) from submitted_transfer;
select public.approve_cleaning_submission(pg_temp.pid(1),submission_id,'QUALITY_OK','performer-submitted-approve-19',
  repeat('c',64)) from submitted_transfer;
select is((select count(*)::integer from public.payroll_adjustments where performer_correction_id=(
  select (result->>'correctionId')::uuid from transfer_stages where stage='forward')),2,
  'later real approval allocates exactly one balanced transfer pair');
select is((select (public.list_cleaning_performer_corrections(pg_temp.pid(1),pg_temp.pid(201),null,submission_id)
  ->'items'->0->>'postedNewDelta')::integer from submitted_transfer),
  (select e.total_amount from public.earnings e join submitted_transfer s on s.submission_id=e.submission_id),
  'scoped history exposes the actual monetary impact of approval after a zero preview');
select is((select public.list_cleaning_performer_corrections(pg_temp.pid(1),pg_temp.pid(201),null,submission_id)
  ->'items'->0->>'postedPreviousDelta' from submitted_transfer),'0',
  'intermediate B never pays a debit when A authored and C holds the entitlement at approval');
select ok((select s.submitted_by=f.submitted_by and s.photo_manifest=f.photo_manifest from submitted_transfer f
  join public.cleaning_submissions s on s.id=f.submission_id),'corrected approval preserves the original author and photo references');
-- Move-source checkout is distinct from the reservation's final checkout.
-- Use real room moves and inspection commands, including their immutable decisions.
create temp table moved_inspection_cases (
  scenario text primary key, room_id uuid, reservation_id uuid, obligation_id uuid,
  root_target_id uuid, move_at timestamptz, approved_submission_id uuid
);
insert into public.rooms(id,room_number,room_type_id,elevator_zone,data_status)
select pg_temp.pid(6800+n),(9600+n)::text,t.id,'A','verified'
from generate_series(0,7) n cross join public.room_types t where t.code='premium';
select pg_temp.install_room_pin_fixture(pg_temp.pid(6800+n),pg_temp.pid(1)) from generate_series(0,7) n;
insert into public.room_pin_sync_events(room_id,sync_status,pin_version,reason_code,actor_profile_id,effective_at)
select pg_temp.pid(6800+n),'verified',1,'TEST',pg_temp.pid(1),clock_timestamp() from generate_series(0,7) n;
do $move_cases$
declare scenario text; idx integer:=0; source_id uuid; dest_id uuid; booking uuid;
  preview jsonb; move_at timestamptz;
begin
  foreach scenario in array array['chain','direct','cancelled','assigned-replacement'] loop
    source_id:=pg_temp.pid(6800+idx*2);
    dest_id:=pg_temp.pid(6801+idx*2);
    booking:=pg_temp.pid(6900+idx);
    perform public.create_reservation(pg_temp.pid(1),booking,source_id,date_trunc('minute',now())-interval '1 day',
      date_trunc('minute',now())+interval '2 days',2,null,(select state_version from public.rooms where id=source_id),
      'segment-inspection-book-'||scenario,repeat('a',64));
    update public.reservations set actual_check_in_at=check_in_at where id=booking;
    move_at:=clock_timestamp()+interval '15 seconds';
    select public.preview_reservation_room_move(pg_temp.pid(1),booking,dest_id,r.version,
      src.state_version,dest.state_version,move_at,'OPERATIONAL_ADJUSTMENT') into strict preview
      from public.reservations r join public.rooms src on src.id=source_id
      join public.rooms dest on dest.id=dest_id where r.id=booking;
    perform public.commit_reservation_room_move(pg_temp.pid(1),booking,dest_id,
      (preview->>'reservationVersion')::bigint,(preview->>'sourceRoomVersion')::bigint,
      (preview->>'targetRoomVersion')::bigint,(preview->>'evaluatedAt')::timestamptz,
      (preview->>'expiresAt')::timestamptz,(preview->>'effectiveAt')::timestamptz,
      preview->>'impactFingerprint','OPERATIONAL_ADJUSTMENT','segment-inspection-move-'||scenario,repeat('b',64));
    insert into moved_inspection_cases(scenario,room_id,reservation_id,obligation_id,root_target_id,move_at)
    select scenario,source_id,booking,o.id,o.cleaning_target_id,move_at
      from private.stay_segment_checkout_obligations o where o.room_id=source_id;
    if scenario='cancelled' then
      perform public.manual_checkout_reservation(pg_temp.pid(1),booking,
        (select version from public.reservations where id=booking),'TEST',clock_timestamp(),
        'segment-inspection-early-checkout',repeat('c',64));
    end if;
    idx:=idx+1;
  end loop;
  perform pg_sleep(greatest(0,extract(epoch from ((select max(c.move_at) from moved_inspection_cases c)-clock_timestamp()))));
end $move_cases$;

create function pg_temp.submit_moved_work(target_id uuid,command_key text,p_maid integer default 2)
returns uuid language plpgsql as $$
declare t public.cleaning_targets; a public.cleaning_assignments; attempt_id uuid:=gen_random_uuid();
  slot private.target_photo_slot_snapshots; worked_at timestamptz:=clock_timestamp(); submitted jsonb;
begin
  select * into strict t from public.cleaning_targets where id=target_id;
  select * into a from public.cleaning_assignments where cleaning_target_id=t.id and is_current;
  if not found then
    insert into public.cleaning_assignments(cleaning_target_id,maid_profile_id,service_date,sequence_number,
      revision,is_current,notified_at,changed_by)
    select t.id,pg_temp.pid(p_maid),t.effective_service_date,coalesce(max(sequence_number),0)+1,
      t.assignment_version,true,worked_at,pg_temp.pid(1)
      from public.cleaning_assignments where maid_profile_id=pg_temp.pid(p_maid) and service_date=t.effective_service_date
      returning * into a;
    update public.cleaning_targets set status='notified' where id=t.id;
  end if;
  insert into public.cleaning_attempts(id,cleaning_target_id,assignment_id,maid_profile_id,attempt_number,status,
    assignment_revision,started_at,field_completed_at,ended_at,template_snapshot,room_snapshot)
  values(attempt_id,t.id,a.id,a.maid_profile_id,1,'field_completed',a.revision,worked_at,worked_at,worked_at,
    t.template_snapshot,t.room_type_snapshot);
  select * into strict slot from private.target_photo_slot_snapshots where cleaning_target_id=t.id
    and slot_key in ('proof','cleaning-proof');
  if slot.slot_key='cleaning-proof' then
    perform private.record_validated_collection_photo(a.maid_profile_id,attempt_id,slot.id,gen_random_uuid(),0,0,
      repeat('a',64),'image/jpeg',100,clock_timestamp());
  else
    perform private.record_validated_attempt_photo(a.maid_profile_id,attempt_id,slot.id,0,
      repeat('a',64),'image/jpeg',100,clock_timestamp());
  end if;
  submitted:=public.create_cleaning_submission(a.maid_profile_id,attempt_id,gen_random_uuid(),0,0,command_key,repeat('d',64));
  return (submitted->>'id')::uuid;
end $$;
create temp table moved_rejections as select public.reject_cleaning_submission(pg_temp.pid(1),
  pg_temp.submit_moved_work(root_target_id,'move-root-submit'),'QUALITY_REWORK','move-root-reject',repeat('a',64)) first_rejection
  from moved_inspection_cases where scenario='chain';
alter table moved_rejections add column second_rejection jsonb;
update moved_rejections set second_rejection=public.reject_cleaning_submission(pg_temp.pid(1),
  pg_temp.submit_moved_work((first_rejection->>'recleanTargetId')::uuid,'move-first-reclean-submit'),
  'QUALITY_REWORK','move-first-reclean-reject',repeat('b',64));
update moved_inspection_cases set approved_submission_id=pg_temp.submit_moved_work(root_target_id,'move-direct-submit')
  where scenario='direct';
select public.approve_cleaning_submission(pg_temp.pid(1),approved_submission_id,'QUALITY_OK','move-direct-approve',repeat('c',64))
  from moved_inspection_cases where scenario='direct';
select ok((select o.status='completed' and o.completion_submission_id=c.approved_submission_id from moved_inspection_cases c
  join private.stay_segment_checkout_obligations o on o.id=c.obligation_id where c.scenario='direct'),
  'direct inspection still completes its own moved-source checkout');
select ok((select o.status='materialized' and o.completion_submission_id is null and not state.inspection_ready
  from moved_inspection_cases c join private.stay_segment_checkout_obligations o on o.id=c.obligation_id
  cross join lateral private.room_cleanliness_state(c.room_id,clock_timestamp()) state where c.scenario='chain'),
  'neither the two rejections nor approval for another moved room clears this checkout');
insert into public.cleaning_template_versions(id,room_type_id,cleaning_kind,version,status,duration_minutes,photo_slots,created_by)
select pg_temp.pid(6950),id,'additional',6,'published',30,pg_temp.slots(),pg_temp.pid(1) from public.room_types where code='premium';
insert into public.cleaning_targets(id,room_id,cleaning_kind,source,source_key,original_service_date,effective_service_date,
  available_from,due_at,room_type_snapshot,fee_snapshot,template_snapshot,created_by)
select pg_temp.pid(6951),root.room_id,'additional','manual_room_request','unrelated-move-work',
  root.effective_service_date,root.effective_service_date,clock_timestamp(),clock_timestamp()+interval '1 day',root.room_type_snapshot,12000,
  jsonb_build_object('id',pg_temp.pid(6950),'version',6,'durationMinutes',30,'photoSlots',pg_temp.slots()),pg_temp.pid(1)
from moved_inspection_cases c join public.cleaning_targets root on root.id=c.root_target_id where c.scenario='chain';
select public.approve_cleaning_submission(pg_temp.pid(1),pg_temp.submit_moved_work(pg_temp.pid(6951),'move-unrelated-submit'),
  'QUALITY_OK','move-unrelated-approve',repeat('f',64));
select ok((select o.status='materialized' and o.completion_submission_id is null and not state.inspection_ready
  from moved_inspection_cases c join private.stay_segment_checkout_obligations o on o.id=c.obligation_id
  cross join lateral private.room_cleanliness_state(c.room_id,clock_timestamp()) state where c.scenario='chain'),
  'an unrelated approved cleaning in the same source room cannot discharge the open segment checkout');
create temp table unaffected_move_obligations as select o.* from private.stay_segment_checkout_obligations o
  join moved_inspection_cases c on c.obligation_id=o.id where c.scenario in ('direct','cancelled');
create temp table unaffected_final_checkout as select o.* from public.checkout_cleaning_obligations o
  join moved_inspection_cases c on c.reservation_id=o.reservation_id;
update moved_inspection_cases set approved_submission_id=pg_temp.submit_moved_work(
  (select (second_rejection->>'recleanTargetId')::uuid from moved_rejections),'move-second-reclean-submit') where scenario='chain';
create temp table terminal_move_receipt as select public.approve_cleaning_submission(pg_temp.pid(1),approved_submission_id,
  'QUALITY_OK','move-second-reclean-approve',repeat('e',64)) receipt from moved_inspection_cases where scenario='chain';
create temp table terminal_move_version as select o.version from private.stay_segment_checkout_obligations o
  join moved_inspection_cases c on c.obligation_id=o.id where c.scenario='chain';
select ok((select o.status='completed' and o.completion_submission_id=c.approved_submission_id
    and o.cleaning_target_id=c.root_target_id and root.status='rejected' and state.inspection_ready
    and state.proof_submission_id=c.approved_submission_id
  from moved_inspection_cases c join private.stay_segment_checkout_obligations o on o.id=c.obligation_id
  join public.cleaning_targets root on root.id=c.root_target_id
  cross join lateral private.room_cleanliness_state(c.room_id,clock_timestamp()) state where c.scenario='chain'),
  'approved second reclean releases only its moved-source room while preserving the rejected original');
select is((select public.approve_cleaning_submission(pg_temp.pid(1),approved_submission_id,
  'QUALITY_OK','move-second-reclean-approve',repeat('e',64)) from moved_inspection_cases where scenario='chain'),
  (select receipt from terminal_move_receipt),'approval replay returns the same receipt');
select is((select o.version from private.stay_segment_checkout_obligations o join moved_inspection_cases c
  on c.obligation_id=o.id where c.scenario='chain'),(select version from terminal_move_version),
  'replaying approval preserves the completed segment revision');
select ok((select count(*)=2 and bool_and(to_jsonb(o)=to_jsonb(snapshot))
    and count(*) filter (where snapshot.status='cancelled')=1 and count(*) filter (where snapshot.status='completed')=1
  from unaffected_move_obligations snapshot join private.stay_segment_checkout_obligations o using(id))
  and (select count(*)=4 and bool_and(to_jsonb(o)=to_jsonb(snapshot)) from unaffected_final_checkout snapshot
    join public.checkout_cleaning_obligations o using(id)),
  'previously completed and cancelled segments and all final reservation checkouts keep their original facts and versions');
-- Reproduce the prior release's stored shape inside this disposable transaction.
update private.stay_segment_checkout_obligations o set status='materialized',completed_at=null,completion_submission_id=null
  from moved_inspection_cases c where c.scenario='chain' and c.obligation_id=o.id;
select is((select public.approve_cleaning_submission(pg_temp.pid(1),approved_submission_id,
  'QUALITY_OK','move-second-reclean-approve',repeat('e',64)) from moved_inspection_cases where scenario='chain'),
  (select receipt from terminal_move_receipt),'replaying a prior-release approval returns its stored receipt');
select ok((select not before_decision.inspection_ready and after_decision.inspection_ready
    and after_decision.proof_submission_id=c.approved_submission_id and o.status='materialized' and o.completion_submission_id is null
  from moved_inspection_cases c join private.stay_segment_checkout_obligations o on o.id=c.obligation_id
  join public.inspection_decisions d on d.submission_id=c.approved_submission_id
  cross join lateral private.room_cleanliness_state(c.room_id,d.decided_at-interval '1 microsecond') before_decision
  cross join lateral private.room_cleanliness_state(c.room_id,d.decided_at) after_decision where c.scenario='chain'),
  'historical stranded checkout is only ready from the actual approval time and reads preserve its original obligation');

-- A new bounded reservation calls refresh_checkout_due_at after creating its
-- segment. The earlier rejected target remains historical even though the old
-- release left its obligation materialized. Its due date must not be replanned.
create temp view stranded_checkout_history as
select to_jsonb(o) as obligation,to_jsonb(root) as original_target,to_jsonb(s) as terminal_submission,
  to_jsonb(d) as terminal_inspection,
  (select jsonb_agg(to_jsonb(a) order by a.id) from public.audit_events a
   where a.event_type in ('inspection.approved','inspection.rejected')) as inspection_audit,
  (select jsonb_agg(to_jsonb(e) order by e.id) from public.earnings e) as earnings,
  (select jsonb_agg(to_jsonb(p) order by p.id) from public.payroll_payment_results p) as payments
from moved_inspection_cases c join private.stay_segment_checkout_obligations o on o.id=c.obligation_id
join public.cleaning_targets root on root.id=o.cleaning_target_id
join public.cleaning_submissions s on s.id=c.approved_submission_id
join public.inspection_decisions d on d.submission_id=s.id where c.scenario='chain';
create temp table history_before_booking as select * from stranded_checkout_history;
create temp table next_source_booking as
select c.room_id,r.check_out_at+interval '1 day' as arrival_at,r.check_out_at+interval '2 days' as departure_at
from moved_inspection_cases c join public.reservations r on r.id=c.reservation_id where c.scenario='chain';
select ok((select o.status='materialized' and t.status='rejected' and t.due_at is distinct from b.arrival_at-interval '30 minutes'
    and o.due_at is distinct from b.arrival_at-interval '30 minutes'
  from next_source_booking b join moved_inspection_cases c on c.room_id=b.room_id
  join private.stay_segment_checkout_obligations o on o.id=c.obligation_id
  join public.cleaning_targets t on t.id=o.cleaning_target_id),
  'the next arrival requires a different due date if the historical source checkout is incorrectly treated as open');
select public.create_reservation(pg_temp.pid(1),pg_temp.pid(6960),b.room_id,b.arrival_at,b.departure_at,
  2,null,r.state_version,'stranded-source-new-reservation',repeat('e',64))
from next_source_booking b join public.rooms r on r.id=b.room_id;
select ok(exists(select 1 from next_source_booking b join public.reservations r on r.room_id=b.room_id
    and r.id=pg_temp.pid(6960) and r.status='active' and r.check_in_at=b.arrival_at and r.check_out_at=b.departure_at
  join private.reservation_stays st on st.reservation_id=r.id
  join private.stay_room_segments seg on seg.stay_id=st.id and seg.room_id=b.room_id
    and seg.starts_at=b.arrival_at and seg.ends_at=b.departure_at and seg.retired_at is null),
  'a new reservation and its room segment are recorded after the historical source checkout was inspected');
select is((select to_jsonb(h) from stranded_checkout_history h),(select to_jsonb(h) from history_before_booking h),
  'new booking preserves the original obligation, target, submission, inspection audit, earnings and payment results');

-- #264 is the already-assigned counterpart to pending reclean recovery.
-- Starting the second reclean must still leave one payable ordinary replacement if its maid becomes unavailable.
create temp table assigned_reclean_rejections as
select public.reject_cleaning_submission(pg_temp.pid(1),pg_temp.submit_moved_work(root_target_id,'assigned-reclean-root-submit'),
  'QUALITY_REWORK','assigned-reclean-root-reject',repeat('a',64)) as first_rejection
from moved_inspection_cases where scenario='assigned-replacement';
alter table assigned_reclean_rejections add column second_rejection jsonb;
update assigned_reclean_rejections set second_rejection=public.reject_cleaning_submission(pg_temp.pid(1),
  pg_temp.submit_moved_work((first_rejection->>'recleanTargetId')::uuid,'assigned-reclean-first-submit'),
  'QUALITY_REWORK','assigned-reclean-first-reject',repeat('a',64));

insert into public.cleaning_attempts(id,cleaning_target_id,assignment_id,maid_profile_id,attempt_number,status,
  assignment_revision,template_snapshot,room_snapshot)
select pg_temp.pid(6953),target.id,assignment.id,assignment.maid_profile_id,1,'scheduled',
  assignment.revision,target.template_snapshot,target.room_type_snapshot||jsonb_build_object('roomId',target.room_id)
from assigned_reclean_rejections reclean
join public.cleaning_assignments assignment on assignment.id=(reclean.second_rejection->>'recleanAssignmentId')::uuid
join public.cleaning_targets target on target.id=assignment.cleaning_target_id;
select public.start_cleaning_attempt(pg_temp.pid(2),attempt.id,1,attempt.assignment_id,attempt.assignment_revision,
  'assigned-second-reclean-start',repeat('b',64))
from public.cleaning_attempts attempt where attempt.id=pg_temp.pid(6953);

create function pg_temp.cancel_assigned_reclean(p_key text,p_hash text default repeat('c',64),p_assignment_version bigint default 1)
returns jsonb language sql as $$
  select public.cancel_unavailable_cleaning_assignment(pg_temp.pid(1),pg_temp.pid(201),
    attempt.cleaning_target_id,attempt.assignment_id,p_assignment_version,attempt.id,2,
    'MAID_INJURED',p_key,p_hash)
  from public.cleaning_attempts attempt where attempt.id=pg_temp.pid(6953)
$$;
select throws_ok($$select pg_temp.cancel_assigned_reclean('assigned-reclean-stale',p_assignment_version=>2)$$,
  '40001','ASSIGNMENT_VERSION_CONFLICT','an active reclean replacement still requires the exact assignment version');
create temp table assigned_reclean_notice_before as
select notice.* from public.notifications notice join assigned_reclean_rejections reclean
  on notice.source_entity_id=reclean.second_rejection->>'decisionId'
  and notice.cleaning_target_id=(reclean.second_rejection->>'recleanTargetId')::uuid
where notice.event_family='inspection.original_rejected_reclean_created'
  and notice.source_entity_kind='inspection_decision' and notice.recipient_profile_id=pg_temp.pid(2)
  and notice.requires_action and notice.resolved_at is null;
select is((select count(*) from assigned_reclean_notice_before),1::bigint,
  'the active reclean retains its original maid action until an exact cancellation succeeds');
create temp table assigned_reclean_cancellation as
select pg_temp.cancel_assigned_reclean('assigned-second-reclean-cancel') as receipt;
select is(pg_temp.cancel_assigned_reclean('assigned-second-reclean-cancel'),receipt,
  'an active reclean cancellation replays the original replacement receipt')
from assigned_reclean_cancellation;
select throws_ok($$select pg_temp.cancel_assigned_reclean('assigned-second-reclean-cancel',repeat('d',64))$$,
  '23505','IDEMPOTENCY_KEY_REUSED','the established cancellation receipt rejects a new fingerprint');

select ok((select predecessor.status='cancelled' and predecessor.fee_snapshot=0
    and attempt.status='interrupted' and attempt.end_reason='MAID_INJURED'
    and not assignment.is_current and assignment.ended_at=attempt.ended_at
    and replacement.status='unassigned' and replacement.cleaning_kind='additional'
    and replacement.fee_snapshot=origin.fee_snapshot and origin.fee_snapshot>0
    and replacement.template_snapshot=origin.template_snapshot and replacement.room_type_snapshot=origin.room_type_snapshot
    and replacement.available_from=predecessor.available_from and replacement.due_at is not distinct from predecessor.due_at
    and photo.ready and photo.frozen_snapshot->'slots'=original_photo.frozen_snapshot->'slots'
    and private.inspection_reclean_parent(replacement)=predecessor.id
    and exists(select 1 from private.inspection_reclean_ancestors(replacement.id) where target_id=origin.id)
  from assigned_reclean_cancellation cancellation
  join public.cleaning_targets replacement on replacement.id=(cancellation.receipt->>'replacementTargetId')::uuid
  join public.cleaning_targets predecessor on predecessor.id=(cancellation.receipt->>'cleaningTargetId')::uuid
  join public.cleaning_attempts attempt on attempt.cleaning_target_id=predecessor.id
  join public.cleaning_assignments assignment on assignment.id=attempt.assignment_id
  join moved_inspection_cases moved on moved.scenario='assigned-replacement'
  join public.cleaning_targets origin on origin.id=moved.root_target_id
  join private.target_photo_snapshot_contracts photo on photo.cleaning_target_id=replacement.id
  join private.target_photo_snapshot_contracts original_photo on original_photo.cleaning_target_id=origin.id),
  'the active original reclean is kept as history, and the paid successor keeps the root fee, evidence and checkout lineage');
select is((select count(*) from private.assignment_unavailability_cancellations
  where attempt_id=pg_temp.pid(6953)),1::bigint,'active reclean cancellation creates one immutable event');
select ok((select notice.resolved_at=greatest(cancellation.occurred_at,notice.occurred_at)
    and (to_jsonb(notice)-'resolved_at')=(to_jsonb(prior)-'resolved_at')
  from assigned_reclean_notice_before prior
  join public.notifications notice on notice.id=prior.id
  join private.assignment_unavailability_cancellations cancellation
    on cancellation.cleaning_target_id=notice.cleaning_target_id and cancellation.attempt_id=pg_temp.pid(6953)),
  'the cancellation and its replay resolve the prior action without rewriting or replacing the original notice');
select ok((select private.notification_resolution_is_valid(
    'inspection.original_rejected_reclean_created','inspection_decision',
    rejections.second_rejection->>'decisionId','audit_event',audit.id::text)
  and not private.notification_resolution_is_valid(
    'inspection.original_rejected_reclean_created','inspection_decision',
    rejections.first_rejection->>'decisionId','audit_event',audit.id::text)
  and not private.notification_resolution_is_valid(
    'inspection.original_rejected_reclean_created','cleaning_assignment',
    rejections.second_rejection->>'decisionId','audit_event',audit.id::text)
  from assigned_reclean_rejections rejections
  join private.assignment_unavailability_cancellations cancellation on cancellation.attempt_id=pg_temp.pid(6953)
  join public.audit_events audit on audit.entity_id=cancellation.id and audit.event_type='assignment.unavailability_cancelled'),
  'only the cancellation for the same rejected inspection and typed source is a valid terminal event');

update moved_inspection_cases set approved_submission_id=pg_temp.submit_moved_work(
  (select (receipt->>'replacementTargetId')::uuid from assigned_reclean_cancellation),'assigned-reclean-replacement-submit',3)
where scenario='assigned-replacement';
select public.approve_cleaning_submission(pg_temp.pid(1),approved_submission_id,'QUALITY_OK',
  'assigned-reclean-replacement-approve',repeat('e',64))
from moved_inspection_cases where scenario='assigned-replacement';
select ok((select obligation.status='completed' and obligation.completion_submission_id=moved.approved_submission_id
    and prior.status='rejected' and earning.maid_profile_id=pg_temp.pid(3)
    and earning.base_amount=prior.fee_snapshot and earning.bomb_room_bonus=0
  from moved_inspection_cases moved join private.stay_segment_checkout_obligations obligation on obligation.id=moved.obligation_id
  join public.cleaning_targets prior on prior.id=moved.root_target_id
  join public.earnings earning on earning.submission_id=moved.approved_submission_id
  where moved.scenario='assigned-replacement'),
  'approval after two rejections settles the moved checkout and credits the original base fee to the replacement maid only');
select is((select count(*) from moved_inspection_cases moved
  join public.cleaning_attempts attempt on attempt.cleaning_target_id=moved.root_target_id
  join public.cleaning_submissions submission on submission.cleaning_attempt_id=attempt.id
  join public.earnings earning on earning.earning_entitlement_id=submission.id
  where moved.scenario='assigned-replacement'),0::bigint,'the rejected original never receives a second earning');

-- A final rejection persists when the original performer has left or there is
-- no immediate assignment window. Use distinct standard-room fixtures.
select pg_temp.fixture(0,3);
select pg_temp.fixture(20);
select pg_temp.fixture(21);
select pg_temp.photo(0,3);
select pg_temp.photo(20);
select pg_temp.photo(21);
insert into submission_results values
  ('recovery-departed',pg_temp.submit(0,3)),('recovery-window',pg_temp.submit(20)),('recovery-occupied',pg_temp.submit(21));
update public.profiles set status='departed',deactivated_at=clock_timestamp() where id=pg_temp.pid(3);

select public.create_reservation(pg_temp.pid(1),pg_temp.pid(6970),t.room_id,
  date_trunc('minute',statement_timestamp())+interval '20 minutes',
  date_trunc('minute',statement_timestamp())+interval '2 days',
  2,null,r.state_version,'recovery-window-booking',repeat('e',64))
from public.cleaning_targets t join public.rooms r on r.id=t.room_id where t.id=pg_temp.pid(320);
select public.create_reservation(pg_temp.pid(1),pg_temp.pid(6971),t.room_id,
  date_trunc('minute',statement_timestamp())-interval '30 minutes',
  date_trunc('minute',statement_timestamp())+interval '2 days',
  2,null,r.state_version,'recovery-occupied-booking',repeat('e',64))
from public.cleaning_targets t join public.rooms r on r.id=t.room_id where t.id=pg_temp.pid(321);
update public.reservations set actual_check_in_at=check_in_at where id=pg_temp.pid(6971);
create temp table recovery_cases as
select label,(value->>'id')::uuid as submission_id,
  case label when 'recovery-departed' then 'RECLEAN_ORIGINAL_MAID_UNAVAILABLE'
    else 'RECLEAN_WINDOW_NOT_AVAILABLE' end as block_reason,
  public.reject_cleaning_submission(pg_temp.pid(1),(value->>'id')::uuid,'QUALITY_REWORK',
    label||'-reject',repeat('b',64)) as receipt
from submission_results where label in ('recovery-departed','recovery-window','recovery-occupied');
select ok((select count(*)=3 and bool_and(submission.status='rejected' and original.status='rejected'
  and decision.decision='rejected' and task.status='unassigned' and task.fee_snapshot=0
  and task.reclean_of_submission_id=submission.id and task.reclean_of_inspection_decision_id=decision.id
  and task.reclean_maid_profile_id=attempt.maid_profile_id and c.receipt->>'recleanAssignmentId' is null
  and c.receipt->>'recleanAssignmentBlockReason'=c.block_reason
  and private.assignment_target_read_metadata(task.id)->>'recleanAssignmentBlockReason'=c.block_reason
  and not exists(select 1 from public.cleaning_assignments a where a.cleaning_target_id=task.id)
  and not exists(select 1 from public.earnings e where e.submission_id=submission.id))
  from recovery_cases c join public.cleaning_submissions submission on submission.id=c.submission_id
  join public.cleaning_attempts attempt on attempt.id=submission.cleaning_attempt_id
  join public.cleaning_targets original on original.id=attempt.cleaning_target_id
  join public.inspection_decisions decision on decision.submission_id=submission.id
  join public.cleaning_targets task on task.id=(c.receipt->>'recleanTargetId')::uuid),
  'the original refusal, photos, worker provenance and unassigned reclean survive departure, imminent arrival and actual occupancy');
select is((select count(*) from public.notifications n join recovery_cases c
  on n.source_entity_id=c.receipt->>'decisionId' and n.source_entity_kind='inspection_decision'
  where n.recipient_profile_id=pg_temp.pid(1) and n.event_family='inspection.reclean_recovery_required'
    and n.requires_action and n.resolved_at is null),3::bigint,'blocked tasks are actionable for active admins');
select is((select count(*) from public.notifications n join recovery_cases c
  on n.source_entity_id=c.receipt->>'decisionId' and n.source_entity_kind='inspection_decision'
  where n.event_family='inspection.rejected_reclean_pending' and not n.requires_action),
  3::bigint,'rejection informs the original submitter without assigning the blocked task');
select ok((select bool_and(public.reject_cleaning_submission(pg_temp.pid(1),submission_id,'QUALITY_REWORK',
  label||'-reject',repeat('b',64))=receipt) from recovery_cases),'rejection retries retain the same decision and pending target');
select throws_ok($$
  insert into public.cleaning_assignments(cleaning_target_id,maid_profile_id,sequence_number,revision,changed_by)
  select (receipt->>'recleanTargetId')::uuid,pg_temp.pid(2),1000,1,pg_temp.pid(1)
  from recovery_cases where label='recovery-window'
$$,'55000','INSPECTION_RECLEAN_RECOVERY_REQUIRED','regular draft insertion cannot bypass pending recovery');

create function pg_temp.restore_reclean(p_label text,p_action text,p_reason text,p_key text,p_hash text,p_version bigint default 1,
  p_actor uuid default pg_temp.pid(1),p_session uuid default pg_temp.pid(201)) returns jsonb language sql as $$
  select public.resolve_inspection_reclean_recovery(p_actor,p_session,(receipt->>'recleanTargetId')::uuid,p_version,
    p_action,p_reason,p_key,repeat(p_hash,64)) from recovery_cases where label=p_label
$$;
select throws_ok($$select pg_temp.restore_reclean('recovery-window','resume_original',null,'recover-window','c')$$,
  '55000','RECLEAN_WINDOW_NOT_AVAILABLE','the restricted window is enforced at action time');
select throws_ok($$select pg_temp.restore_reclean('recovery-occupied','resume_original',null,'recover-occupied','c')$$,
  '55000','RECLEAN_WINDOW_NOT_AVAILABLE','occupied rooms remain blocked when no future arrival exists');
select throws_ok($$select pg_temp.restore_reclean('recovery-departed','resume_original',null,'recover-original','c')$$,
  '55000','RECLEAN_ORIGINAL_MAID_UNAVAILABLE','departed performer cannot be assigned or reactivated');
select throws_ok($$select pg_temp.restore_reclean('recovery-departed','replace_unavailable','MAID_DEPARTED','recover-stale','c',2)$$,
  '40001','ASSIGNMENT_VERSION_CONFLICT','recovery checks the pending target version');
select throws_ok($$select pg_temp.restore_reclean('recovery-departed','replace_unavailable','MAID_DEPARTED','recover-maid','c',1,pg_temp.pid(2),pg_temp.pid(202))$$,
  '42501','ADMIN_REQUIRED','a maid with an active session cannot recover a blocked task');
select throws_ok($$select pg_temp.restore_reclean('recovery-departed','replace_unavailable','MAID_DEPARTED','recover-revoked','c',1,pg_temp.pid(1),pg_temp.pid(206))$$,
  '42501','SESSION_REVOKED','recovery requires a live admin session');
select ok(not has_function_privilege('authenticated',
  'public.resolve_inspection_reclean_recovery(uuid,uuid,uuid,bigint,text,text,text,text)','execute'),
  'authenticated clients cannot bypass the server recovery adapter');
select public.cancel_reservation(pg_temp.pid(1),r.id,r.version,'REVIEW_TEST','recovery-cancel-booking',repeat('e',64))
from public.reservations r where r.id=pg_temp.pid(6970);
create temp table recovery_results(label text,value jsonb);
insert into recovery_results values
  ('resume',pg_temp.restore_reclean('recovery-window','resume_original',null,'recover-window','c')),
  ('replace',pg_temp.restore_reclean('recovery-departed','replace_unavailable','MAID_DEPARTED','recover-replacement','c'));
select is(pg_temp.restore_reclean('recovery-departed','replace_unavailable','MAID_DEPARTED','recover-replacement','c'),
  (select value from recovery_results where label='replace'),'lost recovery response replays the same replacement ID');
select throws_ok($$select pg_temp.restore_reclean('recovery-departed','replace_unavailable','MAID_UNAVAILABLE','recover-replacement','d')$$,
  '23505','IDEMPOTENCY_KEY_REUSED','changed recovery payload cannot reuse its receipt key');
select ok((select t.status='unassigned' and t.assignment_version=2 and t.reclean_maid_profile_id=pg_temp.pid(2)
  and private.inspection_reclean_block_reason(t) is null
  from recovery_results r join public.cleaning_targets t on t.id=(r.value->>'cleaningTargetId')::uuid
  where r.label='resume'),'safe reopening keeps the 0 won reclean identity and original performer');
select ok((select t.status='cancelled' and next.status='unassigned' and next.fee_snapshot=original.fee_snapshot
  and next.template_snapshot=original.template_snapshot and proof.ready
  and exists(select 1 from private.inspection_reclean_ancestors(next.id) where target_id=original.id)
  from recovery_results r join public.cleaning_targets t on t.id=(r.value->>'cleaningTargetId')::uuid
  join public.cleaning_targets next on next.id=(r.value->>'replacementTargetId')::uuid
  join public.cleaning_targets original on original.id=pg_temp.pid(300)
  join private.target_photo_snapshot_contracts proof on proof.cleaning_target_id=next.id
  where r.label='replace'),'paid replacement preserves fee, immutable photos contract and lineage');
select is((select count(*) from public.notifications n join recovery_cases c
  on n.source_entity_id=c.receipt->>'decisionId' and n.source_entity_kind='inspection_decision'
  where n.event_family='inspection.reclean_recovery_required' and n.resolved_at is not null
    and c.label in ('recovery-departed','recovery-window')),
  (select count(*) from public.notifications n join recovery_cases c
    on n.source_entity_id=c.receipt->>'decisionId' and n.source_entity_kind='inspection_decision'
    where n.event_family='inspection.reclean_recovery_required'
      and c.label in ('recovery-departed','recovery-window')),'recovery resolves the corresponding admin actions atomically');
select public.approve_cleaning_submission(pg_temp.pid(1),
  pg_temp.submit_moved_work((value->>'replacementTargetId')::uuid,'submit-recovery-replacement'),
  'QUALITY_OK','approve-recovery-replacement',repeat('e',64))
from recovery_results where label='replace';
select ok(exists(select 1 from recovery_results r join public.cleaning_attempts a
  on a.cleaning_target_id=(r.value->>'replacementTargetId')::uuid
  join public.cleaning_submissions s on s.cleaning_attempt_id=a.id
  join public.earnings e on e.submission_id=s.id and e.maid_profile_id=pg_temp.pid(2)
  where r.label='replace' and e.base_amount=12000 and e.bomb_room_bonus=0),
  'only the replacement performer earns the approved snapshot fee');

set constraints private.stay_segment_checkout_obligation_validate, public.stay_segment_checkout_target_validate immediate;
select * from finish();
rollback;
