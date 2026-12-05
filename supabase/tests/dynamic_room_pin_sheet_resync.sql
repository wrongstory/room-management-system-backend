-- Synthetic, transaction-local integration test. It never contacts Google.
begin;
select no_plan();

create function pg_temp.uid(n integer) returns uuid language sql immutable as $$
  select ('f6420000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id) values(pg_temp.uid(1));
insert into auth.sessions(id,user_id) values(pg_temp.uid(2),pg_temp.uid(1));
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,login_id,login_id_normalized,
  login_sequence,role,status,must_change_password)
values(pg_temp.uid(3),pg_temp.uid(1),'dynamic admin','dynamic admin','dynamic-admin','dynamic-admin',0,'admin','active',false);

create temp table claims(seq integer primary key,claim_id uuid not null,receipt jsonb not null);
create function pg_temp.request(n integer,target text default 'a') returns jsonb language sql as $$
  select public.request_room_pin_sheet_full_resync(pg_temp.uid(3),pg_temp.uid(2),
    (select lease_fence from private.room_pin_sheet_sync_worker_state where singleton),
    'synthetic','fixture',repeat(target,64),'dynamic-request-'||n,repeat('d',64))
$$;
create function pg_temp.claim(n integer,target text default 'a') returns jsonb language plpgsql as $$
declare result jsonb; claim uuid:=gen_random_uuid();
begin
  result:=public.claim_room_pin_sheet_full_resync(claim,'synthetic','fixture',repeat(target,64));
  insert into pg_temp.claims values(n,claim,result);
  return result->'operation';
end $$;
create function pg_temp.permit(n integer) returns text language sql as $$
  select public.authorize_room_pin_sheet_full_resync_write((receipt#>>'{operation,runId}')::uuid,
    claim_id,(receipt->>'leaseFence')::bigint)->>'status' from pg_temp.claims where seq=n
$$;
create function pg_temp.settle(n integer,outcome text default 'succeeded',reason text default null) returns text language sql as $$
  select public.settle_room_pin_sheet_full_resync((receipt#>>'{operation,runId}')::uuid,
    claim_id,(receipt->>'leaseFence')::bigint,outcome,reason)->>'status' from pg_temp.claims where seq=n
$$;
create function pg_temp.heartbeat(n integer,was_superseded boolean default false) returns text language sql as $$
  select public.record_room_pin_sheet_sync_heartbeat(claim_id,(receipt->>'leaseFence')::bigint,
    'succeeded',1,(not was_superseded)::integer,0,was_superseded::integer,0,0,null)->>'status'
  from pg_temp.claims where seq=n
$$;

select ok(not has_function_privilege('service_role','private.room_pin_sheet_catalog_matches(uuid,integer)','execute')
  and not has_function_privilege('authenticated','private.room_pin_sheet_full_resync_context(uuid)','execute'),
  'worker-only snapshot details and the catalog helper remain private');
insert into public.rooms(id,room_number,room_type_id)
select pg_temp.uid(10+n),lpad(n::text,4,'0'),(select id from public.room_types order by id limit 1)
from unnest(array[1,2,3,5,6,7,8,9,10,11]) n;
select is((pg_temp.request(1,'b')->>'roomCount')::bigint,(select count(*) from public.rooms),
  'request uses the actual expanded catalog on the base table');
select ok((select count(*) from public.rooms)>121,'fixture crosses the former board ceiling');
select is((pg_temp.claim(1,'b')->>'roomCount')::bigint,(select count(*) from public.rooms),'claim keeps the expanded count');
select is(pg_temp.permit(1),'authorized','expanded catalog is valid at the write boundary');
select is(pg_temp.settle(1),'succeeded','expanded catalog completes');
select is(pg_temp.heartbeat(1),'succeeded','worker releases the full-board lease');

-- Room identity history deliberately prevents hard deletion. Use a temporary
-- transaction-local projection of the real table to model fresh smaller sites
-- and shrink/restore without deleting any existing catalog or receipt.
alter table public.rooms rename to seeded_rooms_642;
create view public.rooms as select * from public.seeded_rooms_642
where room_number=any(string_to_array(current_setting('fixture642.visible_rooms'),','));
-- Permit and settle already planned their catalog calls against the base
-- table. Replan both in this test session against the replacement view.
discard plans;
set local fixture642.visible_rooms='';
select throws_ok($$select pg_temp.request(2)$$,'55000','ROOM_PIN_SHEET_ROOM_MASTER_INVALID',
  'zero rooms cannot queue an empty external write');
select is((select count(*) from private.room_pin_sheet_full_resync_runs where actor_profile_id=pg_temp.uid(3)),1::bigint,
  'an empty request leaves no run behind');
set local fixture642.visible_rooms='0003,0001,0002';
select is(pg_temp.request(3)->>'roomCount','3','a small site can use a full resync');
select is(pg_temp.claim(3)->>'previousRoomCount','0','a successful write to another target grants no ownership');
select is((select receipt#>'{operation,previousTail}' from claims where seq=3),'[]'::jsonb,
  'other targets contribute no tail rows');
select is((select jsonb_agg(jsonb_build_array(item->'sheetRow',item->'roomNumber') order by ord)
  from claims,jsonb_array_elements(receipt#>'{operation,items}') with ordinality x(item,ord) where seq=3),
  '[[2,"0001"],[3,"0002"],[4,"0003"]]'::jsonb,'rows are dense and leading zeros survive');
update public.seeded_rooms_642 set room_number='0004' where id=pg_temp.uid(13);
set local fixture642.visible_rooms='0004,0001,0002';
select is(pg_temp.permit(3),'superseded','same-cardinality renumber after request stops before provider write');
select ok((select provider_write_started_at is null from private.room_pin_sheet_full_resync_runs
  where idempotency_key='dynamic-request-3'),'stale unpermitted run leaves no write marker');
select is(pg_temp.heartbeat(3,true),'succeeded','superseded pre-write claim releases its lease');

select is(pg_temp.request(4)->>'roomCount','3','fresh request captures the renamed catalog');
select is(pg_temp.claim(4)->>'roomCount','3','claim uses its immutable run count');
select is(pg_temp.permit(4),'authorized','current three-room snapshot receives a permit');
select is((select public.settle_room_pin_sheet_full_resync((receipt#>>'{operation,runId}')::uuid,
  claim_id,(receipt->>'leaseFence')::bigint,'succeeded',null) from pg_temp.claims where seq=4),
  '{"status":"succeeded","roomCount":3}'::jsonb,'three-room board becomes the last proven write');
select is(pg_temp.heartbeat(4),'succeeded','three-room write releases its lease');
set local fixture642.visible_rooms='0001,0002,0005,0006';
select is(pg_temp.request(5)->>'roomCount','4','larger request has four rooms');
select is(pg_temp.claim(5)->>'previousRoomCount','3','only a successful exact-target write grants the previous extent');
select is(pg_temp.permit(5),'authorized','four-room snapshot obtains one permit');
select is(pg_temp.settle(5,'operator_blocked','WRITE_OUTCOME_UNCERTAIN'),'operator_blocked','uncertain write retains its footprint');
set local fixture642.visible_rooms='0001';
select is(pg_temp.request(6)->>'roomCount','1','a one-room fenced recovery can be queued');
select is(pg_temp.claim(6)->>'previousRoomCount','3','an uncertain larger write does not inflate proven row ownership');
select is((select receipt#>'{operation,previousTail}' from claims where seq=6),
  '[{"sheetRow":3,"roomNumbers":["0002"]},{"sheetRow":4,"roomNumbers":["0004","0005"]},{"sheetRow":5,"roomNumbers":["0006"]}]'::jsonb,
  'tail candidates use only the latest success plus later marked writes in the same target');
select is(pg_temp.permit(6),'authorized','the smaller board receives an exact-fence permit');
set local fixture642.visible_rooms='0001,0002';
select throws_ok($$select pg_temp.permit(6)$$,'55000','ROOM_PIN_SHEET_FULL_RESYNC_ALREADY_AUTHORIZED',
  'a repeated permit never drops an existing external-write marker');
select is((select public.settle_room_pin_sheet_full_resync((receipt#>>'{operation,runId}')::uuid,
  claim_id,(receipt->>'leaseFence')::bigint,'succeeded',null) from claims where seq=6),
  '{"status":"operator_blocked","roomCount":1,"reasonCode":"SNAPSHOT_STALE"}'::jsonb,
  'adding a room during the provider call reports the specific blocked heartbeat reason');
select ok((select provider_write_started_at is not null and last_error_code='SNAPSHOT_STALE'
  from private.room_pin_sheet_full_resync_runs where idempotency_key='dynamic-request-6'),
  'mid-write catalog drift retains its marker for a later repair');
select is(pg_temp.request(6)->>'roomCount','1','same-key replay retains the original count after drift');
set local fixture642.visible_rooms='0001';
select is(pg_temp.request(7)->>'roomCount','1','a fresh recovery captures the one-room snapshot');
select is(pg_temp.claim(7)->>'roomCount','1','the one-room claim keeps the saved count');
select is(pg_temp.permit(7),'authorized','a fresh single-room recovery is permitted');
select is(pg_temp.settle(7),'succeeded','a single-room write completes and reconciles the lineage');
select is(pg_temp.heartbeat(7),'succeeded','a successful recovery releases the singleton');
select is(pg_temp.request(8)->>'roomCount','1','next request starts from the last repaired footprint');
select is(pg_temp.claim(8)->'previousTail','[]'::jsonb,'old larger footprints retire after successful repair');
set local fixture642.visible_rooms='0001,0005';
select is(pg_temp.permit(8),'superseded','adding a room before the permit never authorizes a partial board');
select is(pg_temp.heartbeat(8,true),'succeeded','release the superseded ordinary lease');

-- Last success 1, uncertain expansion to 3, repair with a different second
-- room. The uncertain write may own an interior row, not just the final tail.
set local fixture642.visible_rooms='0001,0002,0004';
select is(pg_temp.request(9)->>'roomCount','3','queue expansion after the one-room success');
select is(pg_temp.claim(9)->>'previousRoomCount','1','only the first older row is guaranteed');
select is(pg_temp.permit(9),'authorized','expansion is permitted');
select is(pg_temp.settle(9,'operator_blocked','WRITE_OUTCOME_UNCERTAIN'),'operator_blocked','three-row result is uncertain');
set local fixture642.visible_rooms='0001,0005';
select is(pg_temp.request(10)->>'roomCount','2','queue two different rooms for recovery');
select is(pg_temp.claim(10)->>'previousRoomCount','1','uncertain expansion does not grant ownership of row three');
select is((select receipt#>'{operation,previousTail}' from claims where seq=10),
  '[{"sheetRow":3,"roomNumbers":["0002"]},{"sheetRow":4,"roomNumbers":["0004"]}]'::jsonb,
  'recovery can validate the uncertain old room both inside and outside its new extent');
select is(pg_temp.permit(10),'authorized','recovery can write the two-room snapshot');
select is(pg_temp.settle(10),'succeeded','two-room recovery succeeds');
select is(pg_temp.heartbeat(10),'succeeded','release the two-room recovery lease');

-- A 10-room success followed by an unacknowledged shrink to 2 may have
-- released all lower rows to the operator. Recovering to 5 cannot blindly
-- overwrite the notes someone could have placed in those cleared rows.
set local fixture642.visible_rooms='0001,0002,0004,0005,0006,0007,0008,0009,0010,0011';
select is(pg_temp.request(11)->>'roomCount','10','queue the ten-room catalog');
select is(pg_temp.claim(11)->>'previousRoomCount','2','the previous two rows are owned');
select is(pg_temp.permit(11),'authorized','ten-room run is permitted');
select is(pg_temp.settle(11),'succeeded','ten-room board is the last confirmed write');
select is(pg_temp.heartbeat(11),'succeeded','release the ten-room lease');
set local fixture642.visible_rooms='0001,0002';
select is(pg_temp.request(12)->>'roomCount','2','queue shrink from ten to two');
select is(pg_temp.claim(12)->>'previousRoomCount','10','all ten rows are owned before the shrink');
select is(pg_temp.permit(12),'authorized','shrink may reach the provider');
select is(pg_temp.settle(12,'operator_blocked','WRITE_OUTCOME_UNCERTAIN'),'operator_blocked','shrink outcome is unknown');
set local fixture642.visible_rooms='0001,0002,0004,0005,0008';
select is(pg_temp.request(13)->>'roomCount','5','queue five-room recovery');
select is(pg_temp.claim(13)->>'previousRoomCount','2','uncertain shrink reduces guaranteed ownership to two');
select is((select receipt#>'{operation,previousTail}' from claims where seq=13),
  '[{"sheetRow":4,"roomNumbers":["0004"]},{"sheetRow":5,"roomNumbers":["0005"]},
    {"sheetRow":6,"roomNumbers":["0006"]},{"sheetRow":7,"roomNumbers":["0007"]},
    {"sheetRow":8,"roomNumbers":["0008"]},{"sheetRow":9,"roomNumbers":["0009"]},
    {"sheetRow":10,"roomNumbers":["0010"]},{"sheetRow":11,"roomNumbers":["0011"]}]'::jsonb,
  'recovering to five provides only conditional room-number evidence beyond the second owned row');

select * from finish();
rollback;
