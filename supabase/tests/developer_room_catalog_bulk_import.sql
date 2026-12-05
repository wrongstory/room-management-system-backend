-- #632 rollback-only synthetic integration. Run only in the approved final DB job.
begin;
select no_plan();

create function pg_temp.import_id(n integer) returns uuid language sql immutable as $$
  select ('06320000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id) values(pg_temp.import_id(101)),(pg_temp.import_id(102));
select public.bootstrap_first_developer_profile(pg_temp.import_id(1),pg_temp.import_id(101),
  'import-developer','import-developer','0632',repeat('6',64),'room-import-bootstrap');
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,login_id,login_id_normalized,
  login_sequence,role,status,must_change_password)
values(pg_temp.import_id(2),pg_temp.import_id(102),'import-admin','import-admin','import-admin','import-admin',0,'admin','active',false);
insert into auth.sessions(id,user_id,created_at,updated_at,not_after) values
  (pg_temp.import_id(201),pg_temp.import_id(101),now(),now(),now()+interval '1 hour'),
  (pg_temp.import_id(203),pg_temp.import_id(101),now(),now(),now()+interval '1 hour'),
  (pg_temp.import_id(202),pg_temp.import_id(102),now(),now(),now()+interval '1 hour');

-- The client retains its own input across preview and apply. These temporary
-- test rows do not represent a production-side workbook store.
create temp table import_client_inputs(fingerprint text primary key,workbook jsonb not null);
create function pg_temp.preview(workbook jsonb,actor_n integer default 1,session_n integer default 201)
returns jsonb language plpgsql as $$
declare result jsonb;
begin
  result:=public.preview_developer_room_catalog_import(pg_temp.import_id(actor_n),pg_temp.import_id(session_n),workbook);
  if result->>'impactFingerprint' is not null then
    insert into pg_temp.import_client_inputs values(result->>'impactFingerprint',workbook);
  end if;
  return result;
end $$;
create function pg_temp.apply_import(fingerprint text,key text,session_n integer default 201)
returns jsonb language sql as $$
  select public.apply_developer_room_catalog_import(pg_temp.import_id(1),pg_temp.import_id(session_n),
    $1,c.workbook,key,encode(extensions.digest(jsonb_build_array($1,c.workbook)::text,'sha256'),'hex'))
  from pg_temp.import_client_inputs c where c.fingerprint=$1
$$;
create temp table import_input as
select jsonb_build_object('roomTypes',jsonb_build_array(jsonb_build_object('rowNumber',2,'code','custom632',
  'name','테스트 객실','baseOccupancy',2,'maxOccupancy',4,'defaultDurationMinutes',48,'baseCleaningFee',23000)),
  'rooms',jsonb_agg(jsonb_build_object('rowNumber',n+1,'roomNumber',lpad(n::text,4,'0'),
    'roomTypeCode','custom632') order by n)) workbook from generate_series(1,101) n;

select ok(not has_function_privilege('authenticated','public.apply_developer_room_catalog_import(uuid,uuid,text,jsonb,text,text)','execute')
  and not has_function_privilege('anon','public.preview_developer_room_catalog_import(uuid,uuid,jsonb)','execute'),
  'browser roles cannot call either RPC directly');
select ok(not has_table_privilege('service_role','private.room_import_signing_key','SELECT')
  and not has_table_privilege('authenticated','private.room_import_signing_key','SELECT')
  and not has_table_privilege('anon','private.room_import_signing_key','SELECT')
  and not has_function_privilege('service_role','private.sign_room_import(text,uuid,uuid,text,jsonb)','execute'),
  'neither a browser role nor the API service can read the key or invoke the raw signer');
select throws_ok($$select pg_temp.preview((select workbook from import_input),2,202)$$,'42501','DEVELOPER_REQUIRED','admin cannot import');
select throws_ok($$select pg_temp.preview((select workbook from import_input),1,202)$$,'42501','DEVELOPER_REQUIRED','actor cannot use another session');
select throws_ok($$select pg_temp.preview('{"roomTypes":[],"rooms":[]}')$$,'22023','INVALID_ROOM_IMPORT','empty workbook rejected');
select throws_ok($$select pg_temp.preview('{"roomTypes":[],"rooms":[{"rowNumber":2,"pin":"fake"}]}')$$,'22023','INVALID_ROOM_IMPORT','unexpected columns rejected');
select throws_ok($$select pg_temp.preview(jsonb_build_object('roomTypes','[]'::jsonb,'rooms',
  (select jsonb_agg(jsonb_build_object('rowNumber',n+1)) from generate_series(1,501)n)))$$,
  '22023','INVALID_ROOM_IMPORT','sheet limit enforced');
select throws_ok($$select pg_temp.preview('{"roomTypes":[],"rooms":[{"roomNumber":"001","roomTypeCode":"standard"}]}')$$,
  '22023','INVALID_ROOM_IMPORT','row must be located in the source');
select is((pg_temp.preview('{"roomTypes":[],"rooms":[{"rowNumber":2,"roomNumber":1,"roomTypeCode":"standard"}]}')
  #>>'{rows,0,reasonCode}'),'INVALID_ROW','numeric room cell is never silently reformatted');
select is(pg_temp.preview('{"roomTypes":[],"rooms":[{"rowNumber":2,"roomNumber":"001","roomTypeCode":"unknown632"}]}')
  #>>'{rows,0,reasonCode}','TYPE_NOT_FOUND','missing type reference is a row error');
select ok((pg_temp.preview('{"roomTypes":[],"rooms":[{"rowNumber":2,"roomNumber":"001","roomTypeCode":"standard"},
  {"rowNumber":3,"roomNumber":"001","roomTypeCode":"standard"}]}')#>'{counts,errors}')='2'::jsonb,
  'both duplicate room rows are marked');
select is(pg_temp.preview('{"roomTypes":[],"rooms":[{"rowNumber":2,"roomNumber":"001","roomTypeCode":"standard"},
  {"rowNumber":2,"roomNumber":"002","roomTypeCode":"standard"}]}')#>>'{rows,0,reasonCode}','DUPLICATE_ROW','duplicate source line');
select is((select pg_temp.preview(jsonb_set(workbook,'{roomTypes}',
  (workbook->'roomTypes')||jsonb_build_array((workbook#>'{roomTypes,0}')||'{"rowNumber":3}')))#>>'{rows,0,reasonCode}'
  from import_input),'DUPLICATE_TYPE_CODE','both type inputs with one code invalidate the preview');
select is((select pg_temp.preview(jsonb_set(workbook,'{roomTypes,0,baseCleaningFee}','-1'))#>>'{rows,1,reasonCode}' from import_input),
  'TYPE_INVALID','room cannot refer to invalid type in same file');
select is((select count(*) from private.developer_catalog_previews where preview_kind='room_catalog_import'),0::bigint,
  'invalid workbook data is never retained');

create temp table import_preview as select pg_temp.preview(workbook) p from import_input;
select is((select p->'counts' from import_preview),'{"newTypes":1,"newRooms":101,"unchanged":0,"errors":0}'::jsonb,
  'preview covers a new type and 101 rooms');
select is((select count(*) from public.room_types where code='custom632'),0::bigint,'preview does not create the type');
select isnt((select pg_temp.preview(i.workbook)->>'impactFingerprint' from import_input i),
  (select p->>'impactFingerprint' from import_preview),'repeated previews of the same file are independent');
select is((select count(*) from private.developer_catalog_previews where preview_kind='room_catalog_import'),
  0::bigint,'neither applicable nor abandoned previews persist a row');
select ok((select (p->>'expiresAt')::timestamptz>clock_timestamp()
  and (p->>'expiresAt')::timestamptz<=clock_timestamp()+interval '5 minutes'
  and length(p->>'impactFingerprint')=64 from import_preview),'token has a bounded five-minute expiry');
select throws_ok($$select public.apply_developer_room_catalog_import(pg_temp.import_id(1),pg_temp.import_id(201),
  overlay((select p->>'impactFingerprint' from import_preview) placing
    (case right((select p->>'impactFingerprint' from import_preview),1) when '0' then '1' else '0' end) from 64),
  (select workbook from import_input),'signature-tampered-632',repeat('8',64))$$,
  '40001','STALE_VERSION','modifying one signature digit is rejected');
select throws_ok($$select public.apply_developer_room_catalog_import(pg_temp.import_id(1),pg_temp.import_id(201),
  (select p->>'impactFingerprint' from import_preview),
  (select jsonb_set(workbook,'{roomTypes,0,baseCleaningFee}','18000') from import_input),
  'different-content-632',repeat('9',64))$$,
  '40001','STALE_VERSION','changed sheet data cannot commit a previously approved preview');
select throws_ok($$select pg_temp.apply_import((select p->>'impactFingerprint' from import_preview),'wrong-session-632',203)$$,
  '40001','STALE_VERSION','preview belongs to the originating session');
create temp table import_result as select pg_temp.apply_import(p->>'impactFingerprint','full-import-632') r from import_preview;
select is((select r from import_result),'{"createdTypes":1,"createdRooms":101,"skippedRows":0}'::jsonb,'complete batch applied');
select ok((select request_payload=jsonb_build_object(
    'sessionDigest',private.operation_secret_digest(pg_temp.import_id(201)::text),
    'workbookHash',encode(extensions.digest(i.workbook::text,'sha256'),'hex'))
    and impact_payload='{}'::jsonb and consumed_at is not null
  from private.developer_catalog_previews p cross join import_input i
  where p.impact_fingerprint=(select v.p->>'impactFingerprint' from import_preview v)),
  'successful apply stores only input/session commitments and one-use metadata');
select ok(exists(select 1 from public.rooms r join public.room_types t on t.id=r.room_type_id where r.room_number='0001'
  and t.code='custom632' and r.elevator_zone is null and r.data_status='verification_required'),'leading zero and pending operational data');
select is((select count(*) from public.cleaning_template_versions v join public.room_types t on t.id=v.room_type_id where t.code='custom632'),
  0::bigint,'no cleaning template is implicitly copied');
select is((select pg_temp.apply_import(p->>'impactFingerprint','full-import-632') from import_preview),
  (select r from import_result),'lost response replays the same durable result');
select throws_ok($$select pg_temp.apply_import((select p->>'impactFingerprint' from import_preview),'full-import-another-key')$$,
  '40001','STALE_VERSION','distinct request cannot reuse consumed preview');
select is((select count(*) from public.audit_events where event_type='room.catalog_imported'),1::bigint,'replay does not duplicate audit');
create temp table imported_room_snapshot as
  select id,to_jsonb(r) content from public.rooms r where room_type_id=(select id from public.room_types where code='custom632');
create temp table imported_type_snapshot as select to_jsonb(rt) content from public.room_types rt where code='custom632';
create temp table same_preview as select pg_temp.preview(workbook) p from import_input;
select throws_ok($$select public.apply_developer_room_catalog_import(pg_temp.import_id(1),pg_temp.import_id(201),
  (select p->>'impactFingerprint' from same_preview),(select workbook from import_input),'full-import-632',
  (select encode(extensions.digest(jsonb_build_array(p->>'impactFingerprint',workbook)::text,'sha256'),'hex') from import_preview,import_input))$$,
  '23505','IDEMPOTENCY_KEY_REUSED','receipt cannot be replayed under another preview with a copied request hash');
select throws_ok($$select public.apply_developer_room_catalog_import(pg_temp.import_id(1),pg_temp.import_id(201),
  (select p->>'impactFingerprint' from import_preview),
  (select jsonb_set(workbook,'{roomTypes,0,baseCleaningFee}','1') from import_input),'full-import-632',
  (select encode(extensions.digest(jsonb_build_array(p->>'impactFingerprint',workbook)::text,'sha256'),'hex') from import_preview,import_input))$$,
  '23505','IDEMPOTENCY_KEY_REUSED','a copied hash cannot replay a receipt with changed file contents');
select is((select pg_temp.apply_import(p->>'impactFingerprint','same-input-632') from same_preview),
  '{"createdTypes":0,"createdRooms":0,"skippedRows":102}'::jsonb,'identical data is skipped');
select throws_ok($$select pg_temp.apply_import((select p->>'impactFingerprint' from same_preview),'full-import-632')$$,
  '23505','IDEMPOTENCY_KEY_REUSED','same key with different fingerprint conflicts');
select is((select count(*) from imported_room_snapshot s join public.rooms r on r.id=s.id and to_jsonb(r)=s.content),
  101::bigint,'identical import preserves every room column and version');
select is((select to_jsonb(rt) from public.room_types rt where code='custom632'),
  (select content from imported_type_snapshot),'identical import preserves every type column and version');
select is((select count(*) from public.audit_events where event_type='room.catalog_imported'),1::bigint,
  'all-unchanged import writes only its preview consumption and idempotency receipt');
create temp table invalid_width as select pg_temp.preview(
  '{"roomTypes":[],"rooms":[{"rowNumber":2,"roomNumber":"00001","roomTypeCode":"custom632"},
                           {"rowNumber":3,"roomNumber":"00000000000000000001","roomTypeCode":"custom632"}]}') p;
select ok((select not (p->>'canApply')::boolean and p->>'impactFingerprint' is null
  and p#>>'{rows,0,reasonCode}'='INVALID_ROW' and p#>>'{rows,1,reasonCode}'='INVALID_ROW' from invalid_width),
  'both five digits and twenty digits produce row errors without an applicable preview');
create temp table width_preview as select pg_temp.preview(jsonb_build_object('roomTypes','[]'::jsonb,'rooms',jsonb_build_array(
  jsonb_build_object('rowNumber',2,'roomNumber','1','roomTypeCode','custom632'),
  jsonb_build_object('rowNumber',3,'roomNumber','01','roomTypeCode','custom632'),
  jsonb_build_object('rowNumber',4,'roomNumber','001','roomTypeCode','custom632'),
  jsonb_build_object('rowNumber',5,'roomNumber','0001','roomTypeCode','custom632')))) p;
select is((select pg_temp.apply_import(p->>'impactFingerprint','room-width-boundaries-632') from width_preview),
  '{"createdTypes":0,"createdRooms":3,"skippedRows":1}'::jsonb,'one through four digits are valid, distinct room keys');
select is((select count(*) from public.rooms where room_number in ('1','01','001','0001')),4::bigint,
  'leading zeros are part of the room identity');

select is((select pg_temp.preview(jsonb_set(workbook,'{roomTypes,0,baseCleaningFee}','5000'))#>>'{rows,0,reasonCode}' from import_input),
  'TYPE_MISMATCH','existing fee cannot be overwritten');
select is(pg_temp.preview('{"roomTypes":[],"rooms":[{"rowNumber":2,"roomNumber":"001","roomTypeCode":"standard"}]}')
  #>>'{rows,0,reasonCode}','ROOM_TYPE_MISMATCH','existing room cannot be moved to another type via import');
update public.room_types set active=false where code='custom632';
select is((select pg_temp.preview(workbook)#>>'{rows,0,reasonCode}' from import_input),'TYPE_INACTIVE','inactive type marked');
update public.room_types set active=true where code='custom632';
update public.rooms set active=false,deactivated_at=now(),deactivated_by=pg_temp.import_id(1),
  deactivation_reason_code='IMPORT_TEST' where room_number='0001';
select is((select pg_temp.preview(workbook)#>>'{rows,1,reasonCode}' from import_input),'ROOM_INACTIVE','inactive room marked');

create temp table stale_preview as select pg_temp.preview(
  '{"roomTypes":[],"rooms":[{"rowNumber":2,"roomNumber":"0991","roomTypeCode":"custom632"},
                            {"rowNumber":3,"roomNumber":"0992","roomTypeCode":"custom632"}]}') p;
update public.room_types set name='테스트 변경' where code='custom632';
select throws_ok($$select pg_temp.apply_import((select p->>'impactFingerprint' from stale_preview),'version-stale-632')$$,
  '40001','STALE_VERSION','changed reference version invalidates preview');
select is((select count(*) from public.rooms where room_number in ('0991','0992')),0::bigint,'stale batch writes no subset');

create temp table duplicate_preview as select pg_temp.preview(
  '{"roomTypes":[],"rooms":[{"rowNumber":2,"roomNumber":"0991","roomTypeCode":"custom632"},
                            {"rowNumber":3,"roomNumber":"0992","roomTypeCode":"custom632"}]}') p;
insert into public.rooms(room_number,room_type_id,data_status)
  select '0992',id,'verification_required' from public.room_types where code='custom632';
select throws_ok($$select pg_temp.apply_import((select p->>'impactFingerprint' from duplicate_preview),'room-appeared-632')$$,
  '40001','STALE_VERSION','room created after preview forces refresh');
select is((select count(*) from public.rooms where room_number='0991'),0::bigint,'no partial write on new room conflict');
-- Sign actual past/future headers as the test DB owner so these failures prove
-- the lifetime boundary even for an otherwise valid, matching signature.
create function pg_temp.try_outside_window(offset_seconds integer) returns jsonb language plpgsql as $$
declare header text; token text; workbook jsonb:='{"roomTypes":[],"rooms":[{"rowNumber":2,"roomNumber":"0991","roomTypeCode":"custom632"}]}';
begin
  header:=lpad(to_hex(floor(extract(epoch from clock_timestamp()))::bigint+offset_seconds),8,'0')||repeat('a',12);
  token:=private.sign_room_import(header,pg_temp.import_id(1),pg_temp.import_id(201),
    encode(extensions.digest(workbook::text,'sha256'),'hex'),private.room_import_plan(workbook));
  return public.apply_developer_room_catalog_import(pg_temp.import_id(1),pg_temp.import_id(201),
    token,workbook,'out-of-window-632',repeat('1',64));
end $$;
select throws_ok($$select pg_temp.try_outside_window(-60)$$,'40001','STALE_VERSION','expired signed preview cannot commit');
select throws_ok($$select pg_temp.try_outside_window(600)$$,'40001','STALE_VERSION','signed future expiry cannot extend the five-minute window');
delete from auth.sessions where id=pg_temp.import_id(201);
select throws_ok($$select pg_temp.apply_import((select p->>'impactFingerprint' from import_preview),'full-import-632')$$,
  '42501','DEVELOPER_REQUIRED','revoked session cannot replay receipt');

select * from finish();
rollback;
