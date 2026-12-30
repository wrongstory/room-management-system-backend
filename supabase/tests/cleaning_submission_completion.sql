begin;
select no_plan();

create function pg_temp.pid(n integer) returns uuid language sql immutable as $$
  select ('91000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id) select pg_temp.pid(100+n) from generate_series(1,6)n;
insert into auth.sessions(id,user_id) values
  (pg_temp.pid(201),pg_temp.pid(101)),
  (pg_temp.pid(202),pg_temp.pid(102)),
  (pg_temp.pid(203),pg_temp.pid(103));
select public.bootstrap_first_developer_profile(pg_temp.pid(6),pg_temp.pid(106),'submission developer','submission developer','0031','submission-bootstrap-hash','submission-bootstrap-key');
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,login_id,login_id_normalized,login_sequence,role,status,must_change_password)
select pg_temp.pid(n),pg_temp.pid(100+n),'submission-'||n,'submission-'||n,'submission-'||n,'submission-'||n,0,
  case when n=1 then 'admin' else 'maid' end::public.app_role,
  (case when n=4 then 'inactive' when n=5 then 'upload_only' else 'active' end)::public.account_status,false
from generate_series(1,5)n;

update public.cleaning_template_versions set status='retired' where cleaning_kind='additional' and status='published'
  and room_type_id=(select id from public.room_types where code='standard');
insert into public.cleaning_template_versions(id,room_type_id,cleaning_kind,version,status,duration_minutes,photo_slots,created_by)
select pg_temp.pid(200),id,'additional',9,'published',30,private.flat_cleaning_photo_slots(),pg_temp.pid(1)
from public.room_types where code='standard';

create function pg_temp.fixture(n integer,started timestamptz default clock_timestamp()-interval '2 hours')
returns void language plpgsql as $$
declare
  room_row public.rooms;
  snapshot jsonb;
  work_day date:=(started at time zone 'Asia/Seoul')::date;
begin
  select * into strict room_row from public.rooms where room_type_id=(select id from public.room_types where code='standard')
    order by room_number offset n limit 1;
  snapshot:=jsonb_build_object('id',pg_temp.pid(200),'version',9,'durationMinutes',30,'photoSlots',private.flat_cleaning_photo_slots());
  insert into public.cleaning_targets(id,room_id,cleaning_kind,source,source_key,original_service_date,effective_service_date,
    available_from,due_at,status,assignment_version,room_type_snapshot,fee_snapshot,template_snapshot,created_by)
  values(pg_temp.pid(300+n),room_row.id,'additional','manual_room_request','completion-target-'||n,work_day,work_day,
    started-interval '1 hour',clock_timestamp()+interval '1 day','notified',2,
    jsonb_build_object('id',room_row.room_type_id,'code','standard'),12000,snapshot,pg_temp.pid(1));
  insert into public.cleaning_assignments(id,cleaning_target_id,maid_profile_id,service_date,sequence_number,revision,is_current,notified_at,changed_by)
  values(pg_temp.pid(400+n),pg_temp.pid(300+n),pg_temp.pid(2),work_day,n+1,2,true,started-interval '1 hour',pg_temp.pid(1));
  insert into public.cleaning_attempts(id,cleaning_target_id,assignment_id,maid_profile_id,attempt_number,status,assignment_revision,
    started_at,field_completed_at,ended_at,template_snapshot,room_snapshot)
  values(pg_temp.pid(500+n),pg_temp.pid(300+n),pg_temp.pid(400+n),pg_temp.pid(2),1,'field_completed',2,
    started,started+interval '1 hour',started+interval '1 hour',snapshot,
    jsonb_build_object('roomId',room_row.id,'roomNumber',room_row.room_number,'roomType',jsonb_build_object('code','standard')));
  perform private.record_validated_collection_photo(pg_temp.pid(2),pg_temp.pid(500+n),
    (select id from private.target_photo_slot_snapshots where cleaning_target_id=pg_temp.pid(300+n) and slot_key='cleaning-proof'),
    gen_random_uuid(),0,0,repeat('a',64),'image/jpeg',100,clock_timestamp());
end $$;

create temp table completion_results(n integer primary key,receipt jsonb not null);
create function pg_temp.complete(n integer) returns jsonb language sql as $$
  select public.complete_cleaning_submission_with_session(pg_temp.pid(2),pg_temp.pid(202),
    pg_temp.pid(500+n),pg_temp.pid(600+n),0,0,'complete-716-'||n,repeat('d',64))
$$;
create function pg_temp.sid(p_job integer) returns uuid language sql stable as $$
  select (receipt->>'id')::uuid from completion_results where n=p_job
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

-- A completed ordinary job with a single general photo, no reports.
-- The fixture's acceptance trigger models a verified provider upload.
create function pg_temp.check_cleaning_revision(
  p_submission uuid,p_maid uuid,p_session uuid,p_other_maid uuid,p_other_session uuid
) returns boolean language plpgsql as $$
declare
  s public.cleaning_submissions; a public.cleaning_attempts;
  room_identity uuid; original_inventory integer; original_amount bigint;
  original_photo uuid; bomb_photo uuid; issue_photo uuid;
  slots jsonb; bomb_slot uuid; issue_slot uuid; detail jsonb; proof record; readable jsonb;
  changes jsonb; state jsonb; first_result jsonb; second_result jsonb; deadline timestamptz;
begin
  select * into strict s from public.cleaning_submissions where id=p_submission;
  select * into strict a from public.cleaning_attempts where id=s.cleaning_attempt_id;
  select room_id into strict room_identity from public.cleaning_targets where id=a.cleaning_target_id;
  original_inventory:=private.current_candle_count(room_identity);
  select total_amount into strict original_amount from public.earnings where submission_id=s.id;
  select b.photo_version_id into strict original_photo from private.submission_photo_bindings b
    join private.target_photo_slot_snapshots sl on sl.id=b.target_photo_slot_id
    where b.submission_id=s.id and sl.slot_key='cleaning-proof';
  state:=private.cleaning_revision_state(s.id,p_maid);
  deadline:=private.cleaning_revision_deadline(s.submitted_at);
  if state is null or not (state @> '{"revision":1,"canEdit":true,"bombReported":false}')
    or (state->>'editableUntil')::timestamptz<>deadline
    or private.cleaning_revision_deadline('2026-12-20 14:59:59+00')<>'2026-12-20 15:00:00+00'::timestamptz
    or private.cleaning_revision_deadline('2026-12-20 15:00:00+00')<>'2026-12-21 15:00:00+00'::timestamptz
    or (private.cleaning_revision_state_at(s.id,p_maid,deadline)->>'canEdit')::boolean is not false
    or (private.cleaning_revision_state(s.id,p_other_maid)->>'canEdit')::boolean is not false then
    raise exception 'Revision eligibility must end at the first KST midnight for only the original maid';
  end if;
  changes:=jsonb_build_object('photoIds',jsonb_build_array(original_photo),'candleCount',3,
    'roomIssues','[{"memo":"첫 정정","evidencePhotoIds":[]}]'::jsonb,'bombReport',null);
  begin
    perform public.revise_completed_cleaning(p_other_maid,p_other_session,s.id,1,changes,'other-716',repeat('1',64));
    raise exception 'Another maid edited the submission';
  exception when sqlstate '42501' then
    if sqlerrm<>'CLEANING_REVISION_ACCESS_REQUIRED' then raise; end if;
  end;
  begin
    perform public.revise_completed_cleaning(p_maid,p_session,s.id,1,
      jsonb_set(changes,'{photoIds}',jsonb_build_array(original_photo,original_photo)),'duplicate-716',repeat('2',64));
    raise exception 'Duplicate evidence accepted';
  exception when sqlstate '22023' then
    if sqlerrm<>'INVALID_CLEANING_REVISION' then raise; end if;
  end;
  begin
    perform public.revise_completed_cleaning(p_maid,p_session,s.id,1,
      jsonb_set(changes,'{photoIds}',jsonb_build_array(gen_random_uuid())),'foreign-716',repeat('3',64));
    raise exception 'Unrelated evidence accepted';
  exception when sqlstate '55000' then
    if sqlerrm<>'PHOTO_EVIDENCE_INCOMPLETE' then raise; end if;
  end;
  first_result:=public.revise_completed_cleaning(p_maid,p_session,s.id,1,changes,'edit-716-first',repeat('4',64));
  if first_result is distinct from public.revise_completed_cleaning(
      p_maid,p_session,s.id,1,changes,'edit-716-first',repeat('4',64))
    or (first_result->>'revision')::bigint is distinct from 2 then
    raise exception 'The same edit must replay the original receipt';
  end if;
  begin
    perform public.revise_completed_cleaning(p_maid,p_session,s.id,1,changes,'stale-716',repeat('5',64));
    raise exception 'A stale expected revision overwrote the submitted edit';
  exception when sqlstate '40001' then
    if sqlerrm<>'SUBMISSION_VERSION_CONFLICT' then raise; end if;
  end;

  -- Discover the upload destinations through the same public RPC as the client.
  slots:=public.get_attempt_photo_slots(p_maid,p_session,a.id);
  if (slots->>'attemptId')::uuid is distinct from a.id
    or (slots->>'assignmentId')::uuid is distinct from a.assignment_id
    or (slots->>'assignmentRevision')::bigint is distinct from a.assignment_revision
    or (slots->'slots' @> '[{"slotKey":"cleaning-proof","photoCount":1},
      {"slotKey":"bomb-proof","collectionRevision":0},{"slotKey":"issue-proof","collectionRevision":0}]'::jsonb) is not true then
    raise exception 'The owner cannot discover the editable slots of the approved attempt';
  end if;
  select (value->>'slotId')::uuid into strict bomb_slot from jsonb_array_elements(slots->'slots')
    where value->>'slotKey'='bomb-proof';
  select (value->>'slotId')::uuid into strict issue_slot from jsonb_array_elements(slots->'slots')
    where value->>'slotKey'='issue-proof';
  begin
    perform public.get_attempt_photo_slots(p_other_maid,p_other_session,a.id);
    raise exception 'Another maid discovered the edit slots';
  exception when insufficient_privilege then
    if sqlerrm<>'PHOTO_ACCESS_REQUIRED' then raise; end if;
  end;
  bomb_photo:=private.record_validated_collection_photo(p_maid,a.id,bomb_slot,
    gen_random_uuid(),0,0,repeat('a',64),'image/jpeg',100,clock_timestamp());
  issue_photo:=private.record_validated_collection_photo(p_maid,a.id,issue_slot,
    gen_random_uuid(),0,0,repeat('b',64),'image/jpeg',100,clock_timestamp());
  begin
    perform public.revise_completed_cleaning(p_maid,p_session,s.id,2,
      jsonb_set(changes,'{photoIds}',jsonb_build_array(bomb_photo)),'slot-716',repeat('6',64));
    raise exception 'Bomb proof replaced required cleaning evidence';
  exception when sqlstate '55000' then
    if sqlerrm<>'PHOTO_EVIDENCE_INCOMPLETE' then raise; end if;
  end;
  changes:=changes||jsonb_build_object('candleCount',4,
    'roomIssues',jsonb_build_array(jsonb_build_object('memo','두 번째 정정','evidencePhotoIds',jsonb_build_array(issue_photo))),
    'bombReport',jsonb_build_object('memo','추가 확인','evidencePhotoIds',jsonb_build_array(bomb_photo)));
  second_result:=public.revise_completed_cleaning(p_maid,p_session,s.id,2,changes,'edit-716-second',repeat('7',64));
  if second_result is null or not (second_result @> '{"revision":3,"canEdit":true,"bombReported":true}')
    or (second_result->>'editableUntil')::timestamptz is distinct from deadline
    or private.cleaning_revision_detail_at(s.id,2)#>>'{roomIssues,0,memo}' is distinct from '첫 정정'
    or private.cleaning_revision_detail(s.id)#>>'{roomIssues,0,memo}' is distinct from '두 번째 정정'
    or (private.cleaning_revision_detail(s.id)->>'photoCount')::integer is distinct from 3
    or (select count(*) from private.cleaning_revisions where submission_id=s.id)<>2
    or (select count(*) from private.cleaning_revision_photos where submission_id=s.id)<>4
    or (select count(*) from private.photo_retention_records where photo_version_id in (original_photo,bomb_photo,issue_photo)
      and expires_at=s.submitted_at+interval '168 hours')<>3
    or private.current_candle_count(room_identity) is distinct from original_inventory
    or (select candle_count from public.cleaning_submissions where id=s.id) is distinct from s.candle_count
    or (select total_amount from public.earnings where submission_id=s.id) is distinct from original_amount
    or (select count(*) from public.inspection_decisions where submission_id=s.id)<>1 then
    raise exception 'An edit changed an existing decision, inventory, payment, retention deadline or previous version';
  end if;
  slots:=public.get_attempt_photo_slots(p_maid,p_session,a.id);
  detail:=public.get_cleaning_history_submission(p_maid,p_session,s.id);
  for proof in select * from (values ('cleaning-proof',original_photo),
    ('bomb-proof',bomb_photo),('issue-proof',issue_photo)) as evidence(slot_key,photo_id) loop
    if (slots->'slots' @> jsonb_build_array(jsonb_build_object(
        'slotKey',proof.slot_key,'collectionRevision',1,'photoCount',1,
        'photos',jsonb_build_array(jsonb_build_object('photoId',proof.photo_id,'uploadStatus','verified'))))) is not true
      or (detail->'photos' @> jsonb_build_array(jsonb_build_object(
        'slotKey',proof.slot_key,'photoId',proof.photo_id,'mediaAvailability','available'))) is not true then
      raise exception 'The editable slots and history must expose the same verified evidence';
    end if;
    readable:=public.authorize_photo_read(p_maid,p_session,proof.photo_id);
    if (readable->>'photoId')::uuid is distinct from proof.photo_id
      or (readable->>'expiresAt')::timestamptz is distinct from s.submitted_at+interval '168 hours'
      or (public.authorize_photo_read(pg_temp.pid(1),pg_temp.pid(201),proof.photo_id)->>'photoId')::uuid
          is distinct from proof.photo_id then
      raise exception 'Original and revised evidence must remain readable by the maid and administrator';
    end if;
    begin
      perform public.authorize_photo_read(p_other_maid,p_other_session,proof.photo_id);
      raise exception 'Another maid read submission evidence';
    exception when insufficient_privilege then
      if sqlerrm<>'PHOTO_ACCESS_REQUIRED' then raise; end if;
    end;
  end loop;
  return true;
end $$;

-- Run in the caller's rollback-only synthetic fixture after the final submission.
create function pg_temp.test_cleaning_submission_pay(
  p_admin uuid,p_admin_session uuid,p_maid uuid,p_maid_session uuid,p_submission_id uuid
) returns void language plpgsql as $$
declare
  base integer;
  revision_number bigint;
  receipt jsonb;
  receipt_key text:='pay-first-'||p_submission_id;
  history jsonb;
begin
  select total_amount into strict base from public.earnings where submission_id=p_submission_id;
  select coalesce((private.cleaning_revision_state(s.id,p_admin)->>'revision')::bigint,p.revision,s.version)
    into strict revision_number from public.cleaning_submissions s
    left join private.submission_current_pointers p on p.cleaning_attempt_id=s.cleaning_attempt_id
    where s.id=p_submission_id;
  if private.cleaning_submission_pay_state(p_submission_id) is distinct from
    jsonb_build_object('currentAmount',base,'payRevision',0,'bonusStatus','none','bonusAmount',null) then
    raise exception 'cleaning pay should start at the original amount';
  end if;
  begin
    perform public.adjust_cleaning_submission_pay(p_maid,p_maid_session,p_submission_id,
      revision_number,base,0,'total',base+1,'권한 검사',receipt_key,repeat('a',64));
    raise exception 'maid adjusted pay';
  exception when insufficient_privilege then
    if sqlerrm<>'ADMIN_REQUIRED' then raise; end if;
  end;
  begin
    perform public.adjust_cleaning_submission_pay(p_admin,p_maid_session,p_submission_id,
      revision_number,base,0,'total',base+1,'세션 검사',receipt_key,repeat('a',64));
    raise exception 'another session adjusted pay';
  exception when insufficient_privilege then
    if sqlerrm<>'SESSION_REVOKED' then raise; end if;
  end;
  begin
    perform public.adjust_cleaning_submission_pay(p_admin,p_admin_session,p_submission_id,
      revision_number,base,0,'total',base+1,'   ',receipt_key,repeat('a',64));
    raise exception 'empty reason accepted';
  exception when invalid_parameter_value then
    if sqlerrm<>'INVALID_CLEANING_PAY_QUERY' then raise; end if;
  end;
  begin
    perform public.adjust_cleaning_submission_pay(p_admin,p_admin_session,p_submission_id,
      revision_number+1,base,0,'total',base+1,'제출 버전 검사',receipt_key,repeat('a',64));
    raise exception 'wrong revision accepted';
  exception when serialization_failure then
    if sqlerrm<>'CLEANING_PAY_STALE' then raise; end if;
  end;
  begin
    perform public.adjust_cleaning_submission_pay(p_admin,p_admin_session,p_submission_id,
      revision_number,base,0,'bomb_bonus',1000,'신고 누락 검사',receipt_key,repeat('a',64));
    raise exception 'bonus without evidence accepted';
  exception when object_not_in_prerequisite_state then
    if sqlerrm<>'CLEANING_BONUS_UNAVAILABLE' then raise; end if;
  end;

  receipt:=public.adjust_cleaning_submission_pay(p_admin,p_admin_session,p_submission_id,
    revision_number,base,0,'total',base+731,'단가 보정',receipt_key,repeat('a',64));
  if (receipt->>'delta')::integer is distinct from 731 or (receipt->>'payRevision')::bigint is distinct from 1
      or not exists(select 1 from public.payroll_adjustments j where j.id=(receipt->>'adjustmentId')::uuid
        and j.amount=731 and j.maid_profile_id=p_maid) then
    raise exception 'correction must post only the difference';
  end if;
  begin
    perform public.adjust_cleaning_submission_pay(p_admin,p_admin_session,p_submission_id,
      revision_number,base,0,'total',base+732,'단가 보정',receipt_key,repeat('a',64));
    raise exception 'same key, different correction was accepted';
  exception when unique_violation then
    if sqlerrm<>'IDEMPOTENCY_KEY_REUSED' then raise; end if;
  end;
  perform public.adjust_cleaning_submission_pay(p_admin,p_admin_session,p_submission_id,
    revision_number,base+731,1,'total',base,'보정 취소','pay-return-'||p_submission_id,repeat('b',64));
  if public.adjust_cleaning_submission_pay(p_admin,p_admin_session,p_submission_id,
      revision_number,base,0,'total',base+731,'단가 보정',receipt_key,repeat('a',64)) is distinct from receipt then
    raise exception 'lost response must replay even after another correction';
  end if;
  begin
    perform public.adjust_cleaning_submission_pay(p_admin,p_admin_session,p_submission_id,
      revision_number,base,0,'total',base+1,'이전 화면','pay-stale-'||p_submission_id,repeat('c',64));
    raise exception 'stale revision accepted after restoring amount';
  exception when serialization_failure then
    if sqlerrm<>'CLEANING_PAY_STALE' then raise; end if;
  end;
  history:=private.cleaning_submission_pay_history(p_submission_id,p_admin);
  if private.cleaning_submission_pay_history(p_submission_id,p_maid) is not null
    or jsonb_array_length(history) is distinct from 2 or history#>>'{0,reason}' is distinct from '보정 취소'
    or public.get_cleaning_history_submission(p_admin,p_admin_session,p_submission_id)->'payHistory'
      is distinct from history
    or public.get_cleaning_history_submission(p_maid,p_maid_session,p_submission_id)->'payHistory'
      is distinct from 'null'::jsonb
    or private.cleaning_submission_pay_state(p_submission_id) is distinct from
      jsonb_build_object('currentAmount',base,'payRevision',2,'bonusStatus','none','bonusAmount',null)
    or (select total_amount from public.earnings where submission_id=p_submission_id) is distinct from base then
    raise exception 'history access, replay or original earning changed';
  end if;
end $$;

create function pg_temp.test_cleaning_submission_bonus(
  p_admin uuid,p_admin_session uuid,p_maid uuid,p_maid_session uuid,p_submission_id uuid,p_bonus integer
) returns void language plpgsql as $$
declare
  base integer;
  revision_number bigint:=(private.cleaning_revision_state(p_submission_id,p_admin)->>'revision')::bigint;
  receipt jsonb;
  receipt_key text:='bonus-'||p_submission_id;
  bonus_state text:=case when p_bonus=0 then 'declined' else 'confirmed' end;
begin
  select total_amount into strict base from public.earnings where submission_id=p_submission_id;
  if private.cleaning_submission_pay_state(p_submission_id) is distinct from
      jsonb_build_object('currentAmount',base,'payRevision',0,'bonusStatus','pending','bonusAmount',null) then
    raise exception 'pending bonus affected base';
  end if;
  begin
    perform public.adjust_cleaning_submission_pay(p_maid,p_maid_session,p_submission_id,
      revision_number,base,0,'bomb_bonus',p_bonus,'대상자 확인',receipt_key,repeat('4',64));
    raise exception 'maid awarded own bonus';
  exception when insufficient_privilege then
    if sqlerrm<>'ADMIN_REQUIRED' then raise; end if;
  end;
  receipt:=public.adjust_cleaning_submission_pay(p_admin,p_admin_session,p_submission_id,
    revision_number,base,0,'bomb_bonus',p_bonus,'증빙 확인',receipt_key,repeat('4',64));
  if public.adjust_cleaning_submission_pay(p_admin,p_admin_session,p_submission_id,
      revision_number,base,0,'bomb_bonus',p_bonus,'증빙 확인',receipt_key,repeat('4',64)) is distinct from receipt
    or (receipt->>'adjustmentId' is null) is distinct from (p_bonus=0)
    or (receipt->>'delta')::integer is distinct from p_bonus
    or private.cleaning_submission_pay_state(p_submission_id) is distinct from
      jsonb_build_object('currentAmount',base+p_bonus,'payRevision',1,'bonusStatus',bonus_state,'bonusAmount',p_bonus) then
    raise exception 'manual bonus decision or replay mismatch';
  end if;
  begin
    perform public.adjust_cleaning_submission_pay(p_admin,p_admin_session,p_submission_id,
      revision_number,base+p_bonus,1,'bomb_bonus',500,'중복 판정','repeat-'||receipt_key,repeat('5',64));
    raise exception 'bonus was decided twice';
  exception when object_not_in_prerequisite_state then
    if sqlerrm<>'CLEANING_BONUS_UNAVAILABLE' then raise; end if;
  end;
  if (select count(*) from private.submission_pay_adjustments where submission_id=p_submission_id)<>1
    or (select total_amount from public.earnings where submission_id=p_submission_id) is distinct from base then
    raise exception 'bonus must not overwrite the base or duplicate decisions';
  end if;
end $$;

create function pg_temp.test_cleaning_submission_settled_transfer(
  p_admin uuid,p_admin_session uuid,p_submission_id uuid,p_new_maid uuid
) returns void language plpgsql as $$
declare
  original public.earnings;
  source_week date;
  cycle_id uuid;
  paid_snapshot jsonb;
  plan jsonb;
  revision_number bigint;
  receipt jsonb;
begin
  select * into strict original from public.earnings where submission_id=p_submission_id;
  source_week:=date_trunc('week',original.earned_on::timestamp)::date;
  select coalesce((private.cleaning_revision_state(s.id,p_admin)->>'revision')::bigint,p.revision,s.version)
    into strict revision_number from public.cleaning_submissions s
    left join private.submission_current_pointers p on p.cleaning_attempt_id=s.cleaning_attempt_id
    where s.id=p_submission_id;
  perform public.start_payroll_cycle(p_admin,original.maid_profile_id,source_week,0,
    'pay-716-start-'||p_submission_id,repeat('6',64));
  select c.id into strict cycle_id from public.payroll_cycles c
    where c.maid_profile_id=original.maid_profile_id and c.week_start=source_week;
  begin
    perform public.adjust_cleaning_submission_pay(p_admin,p_admin_session,p_submission_id,
      revision_number,original.total_amount,0,'total',original.total_amount+100,'지급 진행 확인',
      'pay-716-locked-'||p_submission_id,repeat('7',64));
    raise exception 'uncertain payment changed';
  exception when object_not_in_prerequisite_state then
    if sqlerrm<>'PAYROLL_SOURCE_PAYMENT_UNCERTAIN' then raise; end if;
  end;
  perform public.record_payroll_payment_paid(p_admin,p.id,c.version,'bank_transfer','PAY-716-SETTLED',
    'pay-716-settled-'||p_submission_id,repeat('8',64))
    from public.payroll_cycles c join public.payroll_payment_attempts p on p.payroll_cycle_id=c.id
    where c.id=cycle_id;
  select to_jsonb(c) into strict paid_snapshot from public.payroll_cycles c where c.id=cycle_id and c.status='paid';
  plan:=public.preview_cleaning_performer_correction(p_admin,p_admin_session,null,p_submission_id,p_new_maid,'담당 변경');
  perform public.confirm_cleaning_performer_correction(p_admin,p_admin_session,plan->>'previewToken',
    'pay-716-owner-'||p_submission_id,repeat('9',64));
  begin
    perform public.adjust_cleaning_submission_pay(p_admin,p_admin_session,p_submission_id,
      revision_number,original.total_amount,0,'total',original.total_amount+100,'교대 전 화면',
      'pay-716-prior-'||p_submission_id,repeat('a',64));
    raise exception 'stale pay after transfer';
  exception when serialization_failure then
    if sqlerrm<>'CLEANING_PAY_STALE' then raise; end if;
  end;
  receipt:=public.adjust_cleaning_submission_pay(p_admin,p_admin_session,p_submission_id,
    revision_number,original.total_amount,1,'total',original.total_amount+100,'지급 후 단가 보정',
    'pay-716-correction-'||p_submission_id,repeat('b',64));
  if (receipt->>'payRevision')::bigint is distinct from 2
    or (receipt->>'availableWeekStart')::date is distinct from source_week+7
    or (select to_jsonb(c) from public.payroll_cycles c where c.id=cycle_id) is distinct from paid_snapshot
    or (select to_jsonb(e) from public.earnings e where e.id=original.id) is distinct from to_jsonb(original)
    or (select sum(j.amount) from public.payroll_adjustments j where j.root_earning_id=original.id
      and j.maid_profile_id=p_new_maid) is distinct from original.total_amount+100
    or (select sum(j.amount) from public.payroll_adjustments j where j.root_earning_id=original.id
      and j.maid_profile_id=original.maid_profile_id) is distinct from -original.total_amount then
    raise exception 'paid snapshot or corrected performer amount changed';
  end if;
end $$;

-- Closed, isolated prior week. Neither the payment nor its correction can affect
-- the current-week test even when this suite runs just after Monday midnight.
savepoint prior_week;
select pg_temp.fixture(3,(date_trunc('week',clock_timestamp() at time zone 'Asia/Seoul')-interval '6 days') at time zone 'Asia/Seoul');
insert into completion_results values(3,pg_temp.complete(3));
select pg_temp.test_cleaning_submission_settled_transfer(pg_temp.pid(1),pg_temp.pid(201),pg_temp.sid(3),pg_temp.pid(3));
set constraints payroll_performer_pair_validate immediate;
do $$
declare replay jsonb;
begin
  if (private.cleaning_revision_state(pg_temp.sid(3),pg_temp.pid(2))->>'canEdit')::boolean is not false then
    raise exception 'Original maid can still edit after performer transfer';
  end if;
  if public.get_cleaning_history_submission(pg_temp.pid(2),pg_temp.pid(202),pg_temp.sid(3))->'pay'
      is distinct from 'null'::jsonb then
    raise exception 'Original maid received pay data of the new owner';
  end if;
  replay:=pg_temp.complete(3);
  if (replay->>'id')::uuid is distinct from pg_temp.sid(3)
    or replay ? 'pay' or (replay#>>'{completion,canEdit}')::boolean is not false then
    raise exception 'A replay must not restore pay or edit access after a transfer';
  end if;
  if (select count(*) from public.notifications n
    join public.payroll_adjustments j on j.id::text=n.source_entity_id
    where n.event_family='payroll.adjustment_recorded' and n.recipient_profile_id=pg_temp.pid(3)
      and j.reason_code='performer_transfer_in' and j.amount=100)<>1 then
    raise exception 'New owner must receive the later pay correction exactly once';
  end if;
end $$;
rollback to prior_week;
select pass('Payment lock, transfer and post-payment correction preserve the original snapshots');

select pg_temp.fixture(1);
insert into completion_results values(1,pg_temp.complete(1));
select is(pg_temp.complete(1),(select receipt from completion_results where n=1),
  'A lost final submission response replays the same result');
select ok(exists(
  select 1 from public.cleaning_submissions s
  join public.cleaning_attempts a on a.id=s.cleaning_attempt_id
  join public.cleaning_targets t on t.id=a.cleaning_target_id
  join public.inspection_decisions d on d.submission_id=s.id
  join public.earnings e on e.submission_id=s.id
  join private.submission_completions c on c.submission_id=s.id
  where s.id=pg_temp.sid(1) and s.status='approved' and a.status='approved' and t.status='approved'
    and d.decision='approved' and d.reason_code='FINAL_SUBMISSION' and d.decided_by is null
    and c.completed_at=s.submitted_at and e.maid_profile_id=pg_temp.pid(2)
    and e.earned_on=(a.field_completed_at at time zone 'Asia/Seoul')::date
    and e.base_amount=12000 and e.total_amount=12000 and e.bomb_room_bonus=0)
  and (select count(*) from public.earnings where submission_id=pg_temp.sid(1))=1
  and (select count(*) from public.cleaning_submissions where cleaning_attempt_id=pg_temp.pid(501))=1,
  'New ordinary submission completes once and earns the base fee on the field completion date');
select ok(not exists(select 1 from public.list_cleaning_submissions(pg_temp.pid(1),pg_temp.pid(501),true))
  and not exists(select 1 from public.notifications where source_entity_id=pg_temp.sid(1)::text
    and event_family in ('submission.initial_requested','submission.reinspection_requested')),
  'Completed work has neither an inspection queue entry nor a review notification');
select throws_ok($$select public.approve_cleaning_submission(pg_temp.pid(1),pg_temp.sid(1),
  'QUALITY_OK','approve-716',repeat('c',64))$$,'40001','STALE_VERSION',
  'An administrator cannot approve completed work a second time');

savepoint ordinary_pay;
select pg_temp.test_cleaning_submission_pay(pg_temp.pid(1),pg_temp.pid(201),pg_temp.pid(2),pg_temp.pid(202),pg_temp.sid(1));
rollback to ordinary_pay;
select pass('Manual pay corrections enforce authorization, versioning, audit and idempotency');

-- Exercise real admission separately so this reservation is rolled back before
-- the synthetic provider acceptance trigger records the evidence.
savepoint revision_admission;
select public.refresh_photo_storage_quota(clock_timestamp(),1000);
do $$
declare slots jsonb; slot_id uuid; admission jsonb;
begin
  slots:=public.get_attempt_photo_slots(pg_temp.pid(2),pg_temp.pid(202),pg_temp.pid(501));
  select (value->>'slotId')::uuid into strict slot_id from jsonb_array_elements(slots->'slots')
    where value->>'slotKey'='bomb-proof';
  begin
    perform public.admit_photo_collection_upload(pg_temp.pid(3),pg_temp.pid(203),pg_temp.pid(501),
      pg_temp.pid(401),2,slot_id,gen_random_uuid(),0,0,repeat('8',64));
    raise exception 'Another maid reserved a revision upload';
  exception when insufficient_privilege then
    if sqlerrm<>'PHOTO_ACCESS_REQUIRED' then raise; end if;
  end;
  admission:=public.admit_photo_collection_upload(pg_temp.pid(2),pg_temp.pid(202),pg_temp.pid(501),
    pg_temp.pid(401),2,slot_id,gen_random_uuid(),0,0,repeat('9',64));
  if (admission->>'admissionId')::uuid is null then raise exception 'Missing revision upload admission'; end if;
end $$;
rollback to revision_admission;
select pass('Only the original maid can reserve a new collection upload after completion');

select ok(pg_temp.check_cleaning_revision(pg_temp.sid(1),pg_temp.pid(2),pg_temp.pid(202),pg_temp.pid(3),pg_temp.pid(203)),
  'Revisions preserve deadlines, earnings and inventory and keep photos readable only by the submitting maid and admins');
select ok(public.get_cleaning_history_submission(pg_temp.pid(2),pg_temp.pid(202),pg_temp.sid(1)) @>
  '{"completion":{"revision":3,"canEdit":true,"bombReported":true},"pay":{"bonusStatus":"pending","currentAmount":12000},
    "photoCount":3,"roomIssues":[{"memo":"두 번째 정정"}],"candleCount":4}'::jsonb,
  'The editing maid reads the latest evidence with the unchanged base amount');
select throws_ok($$select public.get_cleaning_history_submission(pg_temp.pid(3),pg_temp.pid(203),pg_temp.sid(1))$$,
  '42501','CLEANING_HISTORY_ACCESS_REQUIRED','Other maids cannot see revised submission details');
select ok((select public.search_cleaning_history(pg_temp.pid(1),pg_temp.pid(201),e.earned_on,pg_temp.pid(2),
    p_from_date=>e.earned_on-30,p_room_number=>a.room_snapshot->>'roomNumber',
    p_room_type_code=>'standard',p_cleaning_kind=>'additional') from public.earnings e
    join public.cleaning_attempts a on a.id=pg_temp.pid(501) where e.submission_id=pg_temp.sid(1))
    @> '{"items":[{"photoCount":3,"completion":{"revision":3,"canEdit":false,"bombReported":true},
      "pay":{"bonusStatus":"pending","currentAmount":12000}}]}'::jsonb,
  'Filtered admin history shows the same current photo count, pending bonus and base amount');
savepoint zero_bonus;
select pg_temp.test_cleaning_submission_bonus(pg_temp.pid(1),pg_temp.pid(201),pg_temp.pid(2),pg_temp.pid(202),pg_temp.sid(1),0);
rollback to zero_bonus;
select pass('A zero decision rejects the bonus without a payroll adjustment');
select lives_ok($$select pg_temp.test_cleaning_submission_bonus(pg_temp.pid(1),pg_temp.pid(201),
  pg_temp.pid(2),pg_temp.pid(202),pg_temp.sid(1),7103)$$,
  'A confirmed manual bonus is applied only once');

select lives_ok($$select public.revise_completed_cleaning(pg_temp.pid(2),pg_temp.pid(202),pg_temp.sid(1),3,
    (select changes||jsonb_build_object('bombReport',null) from private.cleaning_revisions
     where submission_id=pg_temp.sid(1) and revision=3),'bonus-edited-716',repeat('d',64))$$,
  'Evidence can still be amended on the same day after a bonus decision');
select is(private.cleaning_submission_pay_state(pg_temp.sid(1)),
  '{"currentAmount":19103,"payRevision":1,"bonusStatus":"confirmed","bonusAmount":7103}'::jsonb,
  'A later edit cannot revoke a confirmed bonus');

-- A later arrival closes both editing and the extra upload permission, even before midnight.
insert into public.reservations(id,room_id,reservation_type,check_in_at,check_out_at,guest_count,created_by,updated_by)
select pg_temp.pid(701),room_id,'standard',date_trunc('minute',statement_timestamp()),
  date_trunc('minute',statement_timestamp())+interval '1 day',2,pg_temp.pid(1),pg_temp.pid(1)
from public.cleaning_targets where id=pg_temp.pid(301);
insert into public.room_occupancy_events(event_key,room_id,reservation_id,event_type,
  effective_at,actor_profile_id,reason_code,after_state)
select '716-occupancy',room_id,id,'scheduled_check_in',clock_timestamp(),pg_temp.pid(1),
  'SCHEDULED_TRANSITION','{"occupied":true}'::jsonb from public.reservations where id=pg_temp.pid(701);
select throws_ok($$select public.revise_completed_cleaning(pg_temp.pid(2),pg_temp.pid(202),pg_temp.sid(1),4,
  (select changes from private.cleaning_revisions where submission_id=pg_temp.sid(1) and revision=4),
  'occupied-716',repeat('f',64))$$,'55000','CLEANING_REVISION_CLOSED','A subsequent arrival stops revisions');
select throws_ok($$select public.get_attempt_photo_slots(pg_temp.pid(2),pg_temp.pid(202),pg_temp.pid(501))$$,
  '42501','PHOTO_ACCESS_REQUIRED','A subsequent arrival closes the upload slots');
select throws_ok($$select public.admit_photo_collection_upload(pg_temp.pid(2),pg_temp.pid(202),pg_temp.pid(501),
  pg_temp.pid(401),2,(select id from private.target_photo_slot_snapshots
    where cleaning_target_id=pg_temp.pid(301) and slot_key='bomb-proof'),gen_random_uuid(),1,0,repeat('9',64))$$,
  '42501','PHOTO_ACCESS_REQUIRED','A subsequent arrival stops uploads even with a cached slot ID');

select pg_temp.fixture(2);
insert into completion_results values(2,public.create_cleaning_submission_with_session(pg_temp.pid(2),pg_temp.pid(202),
  pg_temp.pid(502),pg_temp.pid(602),0,0,'legacy-716-submit',repeat('b',64)));
select ok(exists(select 1 from public.list_cleaning_submissions(pg_temp.pid(1),pg_temp.pid(502),true))
  and private.cleaning_revision_state(pg_temp.sid(2),pg_temp.pid(2)) is null
  and not exists(select 1 from public.earnings where submission_id=pg_temp.sid(2))
  and exists(select 1 from public.notifications where source_entity_id=pg_temp.sid(2)::text
    and event_family='submission.initial_requested'),
  'Legacy submissions still request inspection and remain unpaid until reviewed');

select * from finish();
rollback;
