-- #713. One fresh CI database, no reapplication of migration files.
begin;
set local lock_timeout='2s';
set local statement_timeout='285s';
set local idle_in_transaction_session_timeout='30s';
set local client_min_messages='warning';
do $fresh$
begin
  if current_database()<>'postgres' or current_user<>'postgres'
     or (select count(*) from supabase_migrations.schema_migrations)<>189
     or (select name from supabase_migrations.schema_migrations order by version desc limit 1)
       is distinct from 'room_board_projection_reuse'
     or exists(select from public.profiles) or exists(select from auth.users)
     or exists(select from auth.sessions) or (select count(*) from public.rooms)<>121 then
    raise exception 'BENCH713_REQUIRES_ISOLATED_FRESH_HEAD';
  end if;
end
$fresh$;

-- Reuse the fresh migration seed. Never add rooms to reach the expected count.
create temporary table bench713_rooms on commit drop as
  select row_number() over (order by room_number, id) as n, id, state_version
  from public.rooms where active;

do $guard$
begin
  if (select count(*) from pg_temp.bench713_rooms) <> 121
    or exists (select 1 from public.reservations)
    or exists (select 1 from public.cleaning_targets) then
    raise exception 'BENCH713_REQUIRES_CLEAN_121_ROOM_FIXTURE';
  end if;
end
$guard$;

insert into auth.users(id) values ('b7131000-0000-4000-8000-000000000001');
insert into auth.sessions(id,user_id)
values ('b7133000-0000-4000-8000-000000000001','b7131000-0000-4000-8000-000000000001');
insert into public.profiles(id,auth_user_id,display_name,display_name_normalized,
  login_id,login_id_normalized,login_sequence,role,status,must_change_password)
values ('b7132000-0000-4000-8000-000000000001','b7131000-0000-4000-8000-000000000001',
  'bench713-admin','bench713-admin','bench713-admin','bench713-admin',0,'admin','active',false);

-- Due arrivals without an actual check-in. An open end avoids any checkout
-- template dependency or moving end boundary when the KST day changes.
do $arrivals$
declare
  fixture record;
begin
  for fixture in select * from pg_temp.bench713_rooms where n<=40 order by n loop
    perform public.create_reservation_v2(
      'b7132000-0000-4000-8000-000000000001',
      ('b7135000-0000-4000-8000-'||lpad(fixture.n::text,12,'0'))::uuid,
      fixture.id,'long_stay',date_trunc('minute',transaction_timestamp())-interval '5 minutes',
      null,2,null,fixture.state_version,'bench713-arrival-'||fixture.n,repeat('a',64));
  end loop;
end
$arrivals$;

-- 20 due arrivals and 20 unreserved rooms have work outstanding. Room 1
-- exercises both readiness and arrival review. No payment or PIN fixtures.
insert into public.cleaning_targets(room_id,cleaning_kind,source,source_key,
  original_service_date,effective_service_date,available_from,status,
  room_type_snapshot,fee_snapshot,template_snapshot,created_by)
select id,'additional','manual_room_request','bench713-cleaning-'||n,
  (transaction_timestamp() at time zone 'Asia/Seoul')::date,
  (transaction_timestamp() at time zone 'Asia/Seoul')::date,
  transaction_timestamp(),'unassigned','{}',0,'{}','b7132000-0000-4000-8000-000000000001'
from pg_temp.bench713_rooms where n<=20 or n between 41 and 60;

-- INSERT BASELINE HERE

create temporary table bench713_timings(variant text, elapsed_ms double precision) on commit drop;

-- All reads share one statement timestamp. The timed portion materializes the
-- ordered RPC result. Pairwise comparisons and statistics are outside it.
do $measure$
declare
  actor_id constant uuid := 'b7132000-0000-4000-8000-000000000001';
  session_key constant uuid := 'b7133000-0000-4000-8000-000000000001';
  detail_id uuid;
  selected_room uuid;
  scenario text;
  expected_count integer;
  v integer;
  started timestamptz;
  elapsed double precision;
  previous_result jsonb[];
  current_result jsonb[];
begin
  select id into strict detail_id from pg_temp.bench713_rooms where n=1;
  foreach scenario in array array['list','detail'] loop
    selected_room := case when scenario='detail' then detail_id end;
    expected_count := case when scenario='detail' then 1 else 121 end;
    -- Five warm-up pairs, then 25 AB and 25 BA pairs.
    for sample in -4..50 loop
      for turn in 0..1 loop
        v := case when (sample+turn)%2=0 then 188 else 189 end;
        started := clock_timestamp();
        if v=188 then
          select array_agg(r.payload order by r.seq) into previous_result
          from pg_temp.before_get_room_board_arrival_projection(actor_id,session_key,null,selected_room)
            with ordinality r(payload,seq);
        else
          select array_agg(r.payload order by r.seq) into current_result
          from public.get_room_board_arrival_projection(actor_id,session_key,null,selected_room)
            with ordinality r(payload,seq);
        end if;
        elapsed := 1000*extract(epoch from (clock_timestamp()-started));
        if sample>0 then
          insert into pg_temp.bench713_timings values (scenario||v::text,elapsed);
        end if;
      end loop;
      if cardinality(current_result) is distinct from expected_count
        or previous_result is distinct from current_result then
        raise exception 'BENCH713_RESPONSE_MISMATCH';
      end if;
      if sample=0 and (
         (select count(*) from unnest(current_result) item where item->>'projection_mode'='LIVE')<>expected_count
         or (select count(*) from unnest(current_result) item where item#>>'{arrival,status}'='CHECKIN_PENDING')
            <>case when scenario='detail' then 1 else 40 end
      ) then raise exception 'BENCH713_UNEXPECTED_WORKLOAD'; end if;
    end loop;
  end loop;
end
$measure$;

select json_agg(s order by variant)
from (
  select variant,count(*) as samples,
    round((percentile_cont(0.5) within group (order by elapsed_ms))::numeric,4) as median,
    round((percentile_cont(0.95) within group (order by elapsed_ms))::numeric,4) as p95
  from pg_temp.bench713_timings group by variant
) s;
rollback;
