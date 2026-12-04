-- Synthetic room and envelope fixtures. Run only as part of approved DB validation.
begin;
select no_plan();
create function pg_temp.sid(n integer) returns uuid language sql immutable as $$
  select ('62500000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id) select pg_temp.sid(n) from generate_series(101,103) n;
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,
  login_id,login_id_normalized,login_sequence,role,status,must_change_password)
select pg_temp.sid(n),pg_temp.sid(n+100),'sheet-check-'||n,'sheet-check-'||n,
  'sheet-check-'||n,'sheet-check-'||n,0,(case when n=3 then 'maid' else 'admin' end)::public.app_role,'active',false
from generate_series(1,3) n;
insert into auth.sessions(id,user_id) select pg_temp.sid(n+200),pg_temp.sid(n+100) from generate_series(1,3) n;
insert into public.rooms(id,room_number,room_type_id,elevator_zone,data_status)
select pg_temp.sid(n),'9625'||n,(select id from public.room_types where active order by id limit 1),'A','verified'
from generate_series(11,15) n;

create function pg_temp.state(actor integer,room integer) returns jsonb language sql as $$
  select public.get_room_pin_recovery_state(pg_temp.sid(actor),pg_temp.sid(actor+200),pg_temp.sid(room))
$$;
create function pg_temp.phase(actor integer,room integer,req text,matched boolean default null) returns jsonb language sql as $$
  select case when matched is null then public.begin_room_pin_sheet_confirmation(
    pg_temp.sid(actor),pg_temp.sid(actor+200),pg_temp.sid(room),1,req,repeat('a',64))
  else public.finish_room_pin_sheet_confirmation(
    pg_temp.sid(actor),pg_temp.sid(actor+200),pg_temp.sid(room),1,req,repeat('a',64),matched) end
$$;
select is(pg_temp.state(1,11),jsonb_build_object('roomId',pg_temp.sid(11),'pinVersion',0,
  'pinSyncStatus','unconfigured','recoveryState','unconfigured','allowedActions',jsonb_build_array('initial_register')),
  'unset room exposes version 0 and initial registration');
select throws_ok($$select pg_temp.state(3,11)$$,'42501','ADMIN_REQUIRED','maid cannot query admin recovery metadata');
select throws_ok($$select pg_temp.phase(3,11,'sheet-check-001')$$,'42501','ADMIN_REQUIRED','maid cannot request comparison');
select throws_ok($$select pg_temp.state(1,99)$$,'P0002','ROOM_NOT_FOUND','unknown room is unavailable');
select ok(not has_function_privilege('authenticated','public.begin_room_pin_sheet_confirmation(uuid,uuid,uuid,bigint,text,text)','execute')
  and not has_function_privilege('anon','public.get_room_pin_recovery_state(uuid,uuid,uuid)','execute')
  and not has_function_privilege('authenticated','public.finish_room_pin_sheet_confirmation(uuid,uuid,uuid,bigint,text,text,boolean)','execute')
  and not has_function_privilege('service_role','private.check_sheet_pin(uuid,uuid,uuid,bigint,text,text,boolean)','execute'),
  'only service-role public wrappers expose recovery commands');

-- The fixture uses arbitrary envelope bytes and never calls a lock or decrypts a PIN.
insert into private.room_pin_revisions(id,room_id,pin_version,envelope_format,ciphertext,nonce,auth_tag,
  key_version,aad_environment,aad_project_ref,recorded_by,recorded_by_role,source)
select pg_temp.sid(n+1000),pg_temp.sid(n),1,1,decode(md5(n::text),'hex'),
  decode(substr(md5(n::text||'nonce'),1,24),'hex'),decode(md5(n::text||'tag'),'hex'),
  'sheet-check-test','test','local',pg_temp.sid(1),'admin',
  case when n=13 then 'admin_initial_entry' else 'sheet_import' end
from generate_series(11,15) n;
insert into private.room_current_pin(room_id,pin_revision_id,pin_version)
select pg_temp.sid(n),pg_temp.sid(n+1000),1 from generate_series(11,15) n;
insert into public.room_pin_sync_events(room_id,sync_status,pin_version,reason_code,actor_profile_id,effective_at,recorded_at)
select pg_temp.sid(n),'mismatch',1,
  case when n=13 then 'GENERATED_PIN_AWAITING_PHYSICAL_CONFIRMATION' else 'SHEET_PIN_AWAITING_PHYSICAL_CONFIRMATION' end,
  pg_temp.sid(1),clock_timestamp(),clock_timestamp() from generate_series(11,15) n;
select is(pg_temp.state(1,13)->'allowedActions','["confirm_generated"]'::jsonb,'generated credential keeps its own confirmation route');
select throws_ok($$select pg_temp.phase(1,13,'sheet-generated')$$,'55000','SHEET_PIN_CONFIRMATION_NOT_ALLOWED','generated credential not comparable here');
select is(pg_temp.state(1,11),jsonb_build_object('roomId',pg_temp.sid(11),'pinVersion',1,'pinSyncStatus','mismatch',
  'recoveryState','sheet_pending','allowedActions',jsonb_build_array('confirm_sheet')),'sheet-pending metadata contains no envelope or internal reference');
select throws_ok($$select pg_temp.phase(1,11,'sheet-no-begin',true)$$,'55000','SHEET_PIN_CONFIRMATION_NOT_ALLOWED','finish requires a reserved attempt');
select is(pg_temp.phase(1,11,'sheet-wrong-001')->>'kind','compare','server-only comparison is reserved');
select is(pg_temp.phase(1,11,'sheet-wrong-001',false),'{"kind":"not_matched"}'::jsonb,'mismatch leaves state intact');
select is(pg_temp.phase(1,11,'sheet-wrong-001'),'{"kind":"not_matched"}'::jsonb,'identical failed replay returns the original safe outcome');
select throws_ok($$select public.begin_room_pin_sheet_confirmation(pg_temp.sid(1),pg_temp.sid(201),pg_temp.sid(11),1,
  'sheet-wrong-001',repeat('b',64))$$,'23505','IDEMPOTENCY_KEY_REUSED','changed input cannot reuse a comparison');
select is(pg_temp.state(1,11)->>'recoveryState','sheet_pending','failed comparison does not clear mismatch');
select is(pg_temp.phase(1,11,'sheet-right-001')->>'kind','compare','reserved matching attempt');
select is(pg_temp.phase(2,11,'sheet-other-001')->>'kind','compare','second administrator can start before confirmation');
create function pg_temp.fail_confirmation_audit() returns trigger language plpgsql as $$
begin
  if new.reason_code='SHEET_PIN_PHYSICALLY_CONFIRMED' then
    raise exception using errcode='P0001',message='SYNTHETIC_AUDIT_FAILURE';
  end if;
  return new;
end $$;
create trigger synthetic_sheet_confirmation_audit before insert on public.audit_events
for each row execute function pg_temp.fail_confirmation_audit();
select throws_ok($$select pg_temp.phase(1,11,'sheet-right-001',true)$$,'P0001','SYNTHETIC_AUDIT_FAILURE','late audit failure rolls back confirmation');
select is(pg_temp.state(1,11)->>'pinSyncStatus','mismatch','failed transaction preserves prior status');
select is((select count(*) from private.room_pin_sheet_sync_outbox where room_id=pg_temp.sid(11)),0::bigint,'failed transaction leaves no outgoing work');
drop trigger synthetic_sheet_confirmation_audit on public.audit_events;
select is(pg_temp.phase(1,11,'sheet-right-001',true),'{"kind":"verified"}'::jsonb,'matching current sheet revision confirmed');
select is(pg_temp.phase(1,11,'sheet-right-001'),'{"kind":"verified"}'::jsonb,'response-loss replay does not decrypt or write again');
select throws_ok($$select pg_temp.phase(2,11,'sheet-other-001',true)$$,'55000','SHEET_PIN_CONFIRMATION_NOT_ALLOWED','other administrator cannot confirm twice');
select is(pg_temp.state(1,11)->>'pinSyncStatus','verified','confirmation visible in authoritative status projection');
select is((select count(*) from private.room_pin_revisions where room_id=pg_temp.sid(11)),1::bigint,'existing revision preserved');
select is((select count(*) from public.audit_events where entity_id=pg_temp.sid(11) and reason_code='SHEET_PIN_PHYSICALLY_CONFIRMED'),1::bigint,'one confirmation audit');
select is((select count(*) from private.room_pin_sheet_sync_outbox where room_id=pg_temp.sid(11) and reason_code='SHEET_PIN_PHYSICALLY_CONFIRMED'),1::bigint,'one normal outgoing projection');
select is((select count(*) from generate_series(1,5) n where pg_temp.phase(case when n%2=0 then 1 else 2 end,
  12,'sheet-budget-'||n)->>'kind'='compare'),5::bigint,'five attempts shared by two administrators');
select throws_ok($$select pg_temp.phase(1,12,'sheet-budget-new')$$,'P0001','SHEET_PIN_CONFIRMATION_RATE_LIMITED','room budget enforced across admins');
select is(pg_temp.phase(2,12,'sheet-budget-1')->>'kind','compare','exact attempt retry consumes no extra budget');
select is(pg_temp.phase(1,15,'sheet-before-import')->>'kind','compare','begin before a newer sheet value is imported');
select lives_ok($$select public.apply_room_pin_transfer(pg_temp.sid(2),pg_temp.sid(202),
  jsonb_build_array(jsonb_build_object('roomId',pg_temp.sid(15),'envelopeFormat',1,'keyVersion','sheet-check-test',
    'ciphertextBase64',encode(decode('99','hex'),'base64'),'nonceBase64',encode(decode(repeat('ab',12),'hex'),'base64'),
    'authTagBase64',encode(decode(repeat('cd',16),'hex'),'base64'),'aadEnvironment','test','aadProjectRef','local')),
  private.room_pin_transfer_versions(),'sheet-import-newer',repeat('b',64),0,clock_timestamp()+interval '5 minutes')$$,
  'a newer import commits between begin and finish');
select throws_ok($$select pg_temp.phase(1,15,'sheet-before-import',true)$$,'40001','STALE_PIN_VERSION','old comparison cannot confirm newer import');
select is(pg_temp.state(1,15)->>'pinVersion','2','new revision remains current');
select is(pg_temp.state(1,15)->>'recoveryState','sheet_pending','new revision still needs its own observation');
select is(pg_temp.phase(1,14,'sheet-before-change')->>'kind','compare','starts comparison before concurrent physical change');

insert into private.room_pin_change_leases(room_id,expected_pin_version,proposed_pin_version,actor_profile_id,actor_role_snapshot,
  reason_code,envelope_format,ciphertext,nonce,auth_tag,key_version,aad_environment,aad_project_ref,request_hash,idempotency_key,
  status,prepared_at,expires_at)
values(pg_temp.sid(14),1,2,pg_temp.sid(1),'admin','ADMIN_PHYSICAL_CHANGE',1,decode('01','hex'),
  decode(repeat('02',12),'hex'),decode(repeat('03',16),'hex'),'sheet-check-test','test','local',repeat('c',64),
  'change-in-progress','prepared',clock_timestamp(),clock_timestamp()+interval '4 minutes');
select is(pg_temp.state(1,14)->'allowedActions','["resume_change"]'::jsonb,'owner can resume current physical change');
select is(pg_temp.state(2,14)->'allowedActions','[]'::jsonb,'other administrator cannot confirm the owner-bound change');
select throws_ok($$select pg_temp.phase(1,14,'sheet-before-change',true)$$,'55000','SHEET_PIN_CONFIRMATION_NOT_ALLOWED','concurrent change blocks finalization');
update private.room_pin_change_leases set status='expired',resolved_at=clock_timestamp()
  where room_id=pg_temp.sid(14) and status='prepared';
select is(pg_temp.state(2,14)->'allowedActions','["resolve_expired"]'::jsonb,'expired physical change keeps its own resolution');
select throws_ok($$select public.begin_room_pin_sheet_confirmation(pg_temp.sid(1),pg_temp.sid(201),pg_temp.sid(13),2,
  'sheet-stale-version',repeat('c',64))$$,'40001','STALE_PIN_VERSION','stale version rejected before comparison');
update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id=pg_temp.sid(201);
select throws_ok($$select pg_temp.phase(1,11,'sheet-right-001')$$,'42501','SESSION_REVOKED','expired session cannot replay success');

select * from finish();
rollback;
