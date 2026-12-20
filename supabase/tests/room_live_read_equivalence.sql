-- #717. Rollback-only pgTAP, for the approved isolated release DB gate.
begin;
\ir room_pin_fixture.psql
select plan(20);

create function pg_temp.fid(n integer) returns uuid language sql immutable as $$
  select ('b7170000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id) values(pg_temp.fid(101)),(pg_temp.fid(102));
insert into auth.sessions(id,user_id) values
  (pg_temp.fid(201),pg_temp.fid(101)),(pg_temp.fid(202),pg_temp.fid(102));
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,
  login_id,login_id_normalized,login_sequence,role,status,must_change_password)
values
  (pg_temp.fid(1),pg_temp.fid(101),'live-admin','live-admin','live-admin','live-admin',0,'admin','active',false),
  (pg_temp.fid(2),pg_temp.fid(102),'live-maid','live-maid','live-maid','live-maid',0,'maid','active',false);

insert into public.rooms(id,room_number,room_type_id,elevator_zone,active,data_status,data_status_reason,
  deactivated_at,deactivated_by,deactivation_reason_code)
select pg_temp.fid(n),(9700+n)::text,t.id,'A',n<>18,
  (case when n=17 then 'verification_required' else 'verified' end)::public.data_status,
  case when n=17 then 'SYNTHETIC_REVIEW' end,
  case when n=18 then now() end,case when n=18 then pg_temp.fid(1) end,
  case when n=18 then 'SYNTHETIC_INACTIVE' end
from public.room_types t cross join generate_series(10,18) n where t.code='premium';

-- Rooms 10 and 11 have no occupancy/work history. Other axes still apply.
insert into public.room_candle_events(room_id,count_before,count_after,physically_verified,
  reason_code,actor_profile_id,effective_at)
values(pg_temp.fid(11),0,2,false,'FRONT_DESK_VERIFIED',pg_temp.fid(1),clock_timestamp());
insert into public.room_issues(room_id,category,severity,blocks_guest_assignment,reported_by,reported_at)
values(pg_temp.fid(11),'FACILITY','warning',true,pg_temp.fid(1),clock_timestamp());
insert into public.cleaning_targets(room_id,cleaning_kind,source,source_key,original_service_date,
  effective_service_date,available_from,status,room_type_snapshot,fee_snapshot,template_snapshot,created_by)
values(pg_temp.fid(12),'additional','manual_room_request','board717-pending',
  (now() at time zone 'Asia/Seoul')::date,(now() at time zone 'Asia/Seoul')::date,
  now(),'unassigned','{}',0,'{}',pg_temp.fid(1));

-- Exercise all six history sources through real transitions. Use minute-aligned
-- bookings with no dependency on the time of day of the release runner.
select pg_temp.install_room_pin_fixture(pg_temp.fid(n),pg_temp.fid(1))
from generate_series(14,16) n;
insert into public.room_pin_sync_events(room_id,sync_status,pin_version,reason_code,actor_profile_id,effective_at)
select pg_temp.fid(n),'verified',1,'SYNTHETIC_FIXTURE',pg_temp.fid(1),clock_timestamp()
from generate_series(14,16) n;
insert into public.cleaning_template_versions(room_type_id,cleaning_kind,version,status,duration_minutes,
  photo_slots,published_at,created_by)
select id,'checkout',717,'published',null,private.flat_cleaning_photo_slots(),clock_timestamp(),pg_temp.fid(1)
from public.room_types where code='premium';

create function pg_temp.rv(n integer) returns bigint language sql stable as $$
  select state_version from public.rooms where id=pg_temp.fid(n)
$$;
create function pg_temp.book(n integer) returns jsonb language sql as $$
  select public.create_reservation_v2(pg_temp.fid(1),pg_temp.fid(1000+n),pg_temp.fid(n),
    case when n=15 then 'standard' else 'long_stay' end,date_trunc('minute',now())-interval '5 minutes',
    case when n=15 then date_trunc('minute',now())+interval '2 days' end,
    2,null,pg_temp.rv(n),'board717-book-'||n,repeat('a',64))
$$;
select pg_temp.book(14);
select pg_temp.book(15);
select public.process_due_reservation_transitions(pg_temp.fid(1),clock_timestamp(),'board717-enter',repeat('b',64));
select public.correct_room_occupancy(pg_temp.fid(1),pg_temp.fid(201),pg_temp.fid(14),pg_temp.fid(1014),
  false,clock_timestamp(),pg_temp.rv(14),'FRONT_DESK_VERIFIED','board717-vacate',repeat('c',64));
create temp table board717_move as
select public.preview_reservation_room_move(pg_temp.fid(1),r.id,pg_temp.fid(16),r.version,
  pg_temp.rv(15),pg_temp.rv(16),clock_timestamp()+interval '15 minutes','ROOM_UNAVAILABLE') p
from public.reservations r where r.id=pg_temp.fid(1015);
select public.commit_reservation_room_move(pg_temp.fid(1),pg_temp.fid(1015),pg_temp.fid(16),
  (p->>'reservationVersion')::bigint,(p->>'sourceRoomVersion')::bigint,(p->>'targetRoomVersion')::bigint,
  (p->>'evaluatedAt')::timestamptz,(p->>'expiresAt')::timestamptz,(p->>'effectiveAt')::timestamptz,
  p->>'impactFingerprint','ROOM_UNAVAILABLE','board717-move',repeat('d',64)) from board717_move;
select pg_temp.book(13);

select ok(exists(select 1 from private.stay_room_segments where room_id=pg_temp.fid(13))
  and exists(select 1 from private.room_occupancy_corrections where room_id=pg_temp.fid(14))
  and exists(select 1 from public.room_occupancy_events where room_id=pg_temp.fid(14))
  and exists(select 1 from public.cleaning_targets where room_id=pg_temp.fid(12))
  and exists(select 1 from public.checkout_cleaning_obligations where reservation_id=pg_temp.fid(1015))
  and exists(select 1 from private.stay_segment_checkout_obligations where room_id=pg_temp.fid(15)),
  'the mixed board really contains all six history types');
select is((select array_agg(room_id order by room_id) from private.room_board_pristine_ids()
  where room_id in (select pg_temp.fid(n) from generate_series(10,18) n)),
  array[pg_temp.fid(10),pg_temp.fid(11)],'only active verified history-free rooms qualify');
select ok(not exists(select 1 from (values ('anon'),('authenticated'),('service_role')) roles(name)
  where has_function_privilege(roles.name::name,'private.room_board_pristine_ids()','execute')
     or has_function_privilege(roles.name::name,'private.room_cleanliness_from_required(uuid,timestamptz,boolean)','execute')),
  'no API role may supply computed facts or list private room eligibility');

select ok((select count(*)=2 and bool_and(not f.prosecdef and f.provolatile='s' and f.proowner=board.proowner)
  from pg_catalog.pg_proc f cross join pg_catalog.pg_proc board
  where board.oid='public.get_room_board_arrival_projection(uuid,uuid,date,uuid)'::regprocedure
    and f.oid in ('private.room_board_pristine_ids()'::regprocedure,
      'private.room_cleanliness_from_required(uuid,timestamptz,boolean)'::regprocedure)),
  'both private helpers remain stable invokers owned by the board owner');

-- Reverse only the six #717 edits, pinning BOTH original 189 bodies before
-- installing temporary copies. The ordinary two-argument cleanliness wrapper
-- independently recomputes cleaning_required. No migration history is executed.
do $baseline$
declare
  fn record;
  source text;
  definition text;
  prior text;
begin
  for fn in select * from (values
    ('public.get_room_board_projection','pg_temp.base189',
      'efe4e77e0b05d9bfcbd2dd189f87b021c79a340b48f435b6e879c53dced6cabf'),
    ('public.get_room_board_arrival_projection','pg_temp.arrival189',
      'd2a6934b74c4a9d82f24e013b76c96e68a39153a66b0908830a501db1d133007')
  ) as funcs(current_name,temp_name,sha) order by (temp_name='pg_temp.base189') desc loop
    select replace(p.prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(p.oid),E'\r\n',E'\n')
      into strict source,definition from pg_catalog.pg_proc p
      where p.oid=(fn.current_name||'(uuid,uuid,date,uuid)')::regprocedure;
    if fn.temp_name='pg_temp.base189' then
      prior:=replace(source,E'    with facts as materialized (\n','');
      prior:=replace(prior,E'    ) select * from facts\n','');
      prior:=replace(prior,
        E'    with override_value as materialized (\n'
        ||E'      select private.room_board_display_status_override_at(room.id, v_evaluated_at) as target_status\n'
        ||E'    ) select * from override_value',
        E'    select private.room_board_display_status_override_at(room.id, v_evaluated_at)\n'
        ||E'      as target_status');
    else
      prior:=split_part(source,'    with pristine as materialized (',1)
        ||E'    select to_jsonb(b) as payload, b.id, b.projection_mode,\n'
        ||split_part(source,E'fresh.room_id is not null as is_pristine,\n',2);
      prior:=replace(prior,E'    left join pristine fresh on b.projection_mode=''LIVE'' and fresh.room_id=b.id\n','');
      prior:=split_part(prior,'    if board.is_pristine',1)
        ||E'    select * into strict cleanliness\n    from private.room_cleanliness_state(board.id, board.evaluated_at);\n'
        ||split_part(prior,E'board.id, board.evaluated_at, board.cleaning_required);\n    end if;\n',2);
    end if;
    if source=prior or encode(sha256(convert_to(prior,'UTF8')),'hex') is distinct from fn.sha
       or cardinality(string_to_array(definition,source))<>2 then
      raise exception 'ROOM717_BASELINE_DRIFT: %',fn.current_name;
    end if;
    definition:=replace(definition,source,replace(prior,'public.get_room_board_projection(','pg_temp.base189('));
    execute replace(definition,fn.current_name||'(',fn.temp_name||'(');
  end loop;
end
$baseline$;

-- Capture the ordered arrays in the SAME statement, including the unmodified
-- server/evaluation clocks. Report only counts and elapsed time, never payloads.
set local role service_role;
create temporary table board717_comparison(
  scenario text, candidate jsonb[], baseline jsonb[], candidate_ms numeric, baseline_ms numeric
) on commit drop;
do $compare$
declare
  item record;
  started timestamptz;
  candidate jsonb[];
  baseline jsonb[];
  ms numeric;
  today date:=(statement_timestamp() at time zone 'Asia/Seoul')::date;
begin
  for item in select * from (values
    ('omitted',null::date,null::uuid),('today',today,null),
    ('past',today-1,null),('future',today+1,null),
    ('unused',today,pg_temp.fid(10)),('work',today,pg_temp.fid(12)),
    ('unknown',null,pg_temp.fid(99))
  ) scenarios(label,day_arg,room_arg)
  loop
    started:=clock_timestamp();
    select array_agg(card.payload order by card.ord) into candidate
    from public.get_room_board_arrival_projection(pg_temp.fid(1),pg_temp.fid(201),item.day_arg,item.room_arg)
      with ordinality card(payload,ord);
    ms:=1000*extract(epoch from clock_timestamp()-started);
    started:=clock_timestamp();
    select array_agg(card.payload order by card.ord) into baseline
    from pg_temp.arrival189(pg_temp.fid(1),pg_temp.fid(201),item.day_arg,item.room_arg)
      with ordinality card(payload,ord);
    insert into board717_comparison values(item.label,candidate,baseline,ms,
      1000*extract(epoch from clock_timestamp()-started));
  end loop;
end
$compare$;
select ok(candidate is not distinct from baseline, scenario||' matches ordered v189 JSON including clocks')
from board717_comparison order by scenario;
select ok((select a.candidate=b.candidate from board717_comparison a cross join board717_comparison b
  where a.scenario='omitted' and b.scenario='today'),'omitted and explicit KST today agree');
select ok((select bool_and(case when scenario='unknown' then candidate is null
    when scenario in ('unused','work') then coalesce(cardinality(candidate),0)=1
    else coalesce(cardinality(candidate),0)>=8 end) from board717_comparison),
  'both single-room scenarios and all lists have rows, unknown room is empty');
create temporary table board717_live as
select payload from board717_comparison c cross join lateral unnest(c.candidate) card(payload)
where scenario='omitted';
select is((select array_agg((payload->>'id')::uuid order by payload->>'room_number') from board717_live
  where (payload->>'id')::uuid in (select pg_temp.fid(n) from generate_series(10,18) n)),
  array(select pg_temp.fid(n) from generate_series(10,17) n),'eight active fixtures survive, inactive room excluded');
select ok((select payload->>'initial_readiness_status'='FIRST_USE_READY'
  and payload->>'allocation_ready'='false' and (payload->'detail_condition_codes') @> '["CANDLE_PRESENT","ROOM_ISSUE_PRESENT","PIN_SYNC_WARNING"]'::jsonb
  from board717_live where payload->>'id'=pg_temp.fid(11)::text),
  'pristine shortcut preserves candle, issue and PIN axes');
select ok((select payload->>'cleaning_required'='true' and payload->>'allocation_ready'='false'
  from board717_live where payload->>'id'=pg_temp.fid(12)::text),'precomputed work remains blocking');
select is((select payload#>>'{arrival,status}' from board717_live where payload->>'id'=pg_temp.fid(13)::text),
  'CHECKIN_PENDING','due booking still goes through arrival review');
select throws_ok($$select * from public.get_room_board_arrival_projection(
  pg_temp.fid(2),pg_temp.fid(202),null,null)$$,'42501','ADMIN_REQUIRED','maid cannot read list');
select throws_ok($$select * from public.get_room_board_arrival_projection(
  pg_temp.fid(1),pg_temp.fid(999),null,pg_temp.fid(99))$$,
  '42501','SESSION_REVOKED','empty filter cannot bypass session check');
-- Diagnostic samples only. No latency assertions or performance conclusions
-- from this single session, where execution order and cache warmth can differ.
select diag(format('board717 %s rows=%s candidate_ms=%s baseline_ms=%s',
  scenario,cardinality(candidate),candidate_ms,baseline_ms))
from board717_comparison where scenario in ('omitted','today','unused','work');
reset role;

-- A subsequent SQL statement must re-evaluate the formerly pristine room.
insert into public.cleaning_targets(room_id,cleaning_kind,source,source_key,original_service_date,
  effective_service_date,available_from,status,room_type_snapshot,fee_snapshot,template_snapshot,created_by)
values(pg_temp.fid(10),'additional','manual_room_request','board717-after-list',
  (now() at time zone 'Asia/Seoul')::date,(now() at time zone 'Asia/Seoul')::date,
  now(),'unassigned','{}',0,'{}',pg_temp.fid(1));
set local role service_role;
select ok((select payload->>'cleaning_required'='false' and payload->>'initial_readiness_status'='FIRST_USE_READY'
    from board717_live where payload->>'id'=pg_temp.fid(10)::text)
  and (select payload->>'cleaning_required'='true' and payload->>'allocation_ready'='false'
    from public.get_room_board_arrival_projection(pg_temp.fid(1),pg_temp.fid(201),null,null) as r(payload)
    where payload->>'id'=pg_temp.fid(10)::text),
  'new cleaning assignment demand invalidates first-use eligibility on the next read');
reset role;
-- Exercise deferred reservation, move and checkout obligations before rollback.
set constraints all immediate;
select * from finish();
rollback;
