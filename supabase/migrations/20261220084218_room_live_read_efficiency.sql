-- #717: statement-local reads only. No new API grants, persistence or session cache.
-- A planned, cancelled, retired or partial record also excludes the shortcut.
create function private.room_board_pristine_ids()
returns table(room_id uuid)
language sql stable security invoker set search_path='' as $pristine$
  select r.id
  from public.rooms r
  where r.active and r.data_status='verified'
    and not exists(select 1 from private.stay_room_segments s where s.room_id=r.id)
    and not exists(select 1 from private.room_occupancy_corrections c where c.room_id=r.id)
    and not exists(select 1 from public.room_occupancy_events e where e.room_id=r.id)
    and not exists(select 1 from public.cleaning_targets t where t.room_id=r.id)
    and not exists(select 1 from public.checkout_cleaning_obligations o where o.room_id=r.id)
    and not exists(select 1 from private.stay_segment_checkout_obligations o where o.room_id=r.id)
$pristine$;
revoke all on function private.room_board_pristine_ids() from public,anon,authenticated,service_role;

-- Factor the exact approved body rather than maintaining two readiness policies.
-- Only the board can pass its raw cleaning fact. All other callers recompute it
-- at the original point (after eligibility, occupancy and early return checks).
do $factor$
declare
  source text;
  needle constant text := 'private.room_current_cleaning_required_at(p_room,p_at)';
begin
  select replace(p.prosrc,E'\r\n',E'\n') into strict source from pg_catalog.pg_proc p
    where p.oid='private.room_cleanliness_state(uuid,timestamptz)'::regprocedure
      and p.provolatile='s' and p.prosecdef;
  if encode(sha256(convert_to(source,'UTF8')),'hex') <> 'a697717231a086ee46b430ef1bc1c5dd839cdbe4250e4ba9a7504093ed2e68f0'
     or cardinality(string_to_array(source,needle))<>2 then
    raise exception 'ROOM_CLEANLINESS_SOURCE_DRIFT';
  end if;
  execute format($definition$
    create function private.room_cleanliness_from_required(p_room uuid,p_at timestamptz,p_required boolean)
    returns table(initial_readiness_status text,inspection_ready boolean,proof_submission_id uuid,
      proof_attempt_id uuid,proof_decided_at timestamptz,actually_occupied boolean)
    language plpgsql stable security invoker set search_path='' as %L
  $definition$,replace(source,needle,'coalesce(p_required,'||needle||')'));
end $factor$;
revoke all on function private.room_cleanliness_from_required(uuid,timestamptz,boolean)
  from public,anon,authenticated,service_role;

create or replace function private.room_cleanliness_state(p_room uuid,p_at timestamptz)
returns table(initial_readiness_status text,inspection_ready boolean,proof_submission_id uuid,
  proof_attempt_id uuid,proof_decided_at timestamptz,actually_occupied boolean)
language plpgsql stable security definer set search_path='' as $wrapper$
begin
  return query select * from private.room_cleanliness_from_required(p_room,p_at,null::boolean);
end $wrapper$;

-- Patch the two read bodies in place. Preserve both session guards, all 36 base
-- fields, the original clock, ordering, owner, privileges and schema signatures.
do $board$
declare
  target record;
  fragment record;
  source text;
  revised text;
  definition text;
begin
  for target in select * from (values
    ('base','public.get_room_board_projection(uuid,uuid,date,uuid)'::regprocedure,
      'efe4e77e0b05d9bfcbd2dd189f87b021c79a340b48f435b6e879c53dced6cabf'),
    ('arrival','public.get_room_board_arrival_projection(uuid,uuid,date,uuid)'::regprocedure,
      'd2a6934b74c4a9d82f24e013b76c96e68a39153a66b0908830a501db1d133007')
  ) as inputs(kind,fn,sha) loop
    select replace(p.prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(p.oid),E'\r\n',E'\n')
    into strict source,definition from pg_catalog.pg_proc p
    where p.oid=target.fn and p.provolatile='s' and p.prosecdef;
    if encode(sha256(convert_to(source,'UTF8')),'hex')<>target.sha
       or cardinality(string_to_array(definition,source))<>2 then
      raise exception 'ROOM_LIVE_READ_SOURCE_DRIFT: %',target.fn;
    end if;
    revised:=source;
    for fragment in select replace(edits.needle,E'\r\n',E'\n') as needle,
      replace(edits.replacement,E'\r\n',E'\n') as replacement from (values
      ('base',
$old$    select
      case when v_projection_mode = 'LIVE'$old$,
$new$    with facts as materialized (
    select
      case when v_projection_mode = 'LIVE'$new$),
      ('base',
$old$      private.room_board_operation_blocked_at(room.id, v_evaluated_at) as operation_blocked
  ) raw_state$old$,
$new$      private.room_board_operation_blocked_at(room.id, v_evaluated_at) as operation_blocked
    ) select * from facts
  ) raw_state$new$),
      ('base',
$old$    select private.room_board_display_status_override_at(room.id, v_evaluated_at)
      as target_status$old$,
$new$    with override_value as materialized (
      select private.room_board_display_status_override_at(room.id, v_evaluated_at) as target_status
    ) select * from override_value$new$),
      ('arrival',
$old$    select to_jsonb(b) as payload, b.id, b.projection_mode,$old$,
$new$    with pristine as materialized (
      select f.room_id from private.room_board_pristine_ids() f
      where p_room_id is null and (p_service_date is null or
        p_service_date=(statement_timestamp() at time zone 'Asia/Seoul')::date)
    )
    select to_jsonb(b) as payload, b.id, b.projection_mode,
      b.cleaning_required, fresh.room_id is not null as is_pristine,$new$),
      ('arrival',
$old$    ) b
    left join public.reservations r$old$,
$new$    ) b
    left join pristine fresh on b.projection_mode='LIVE' and fresh.room_id=b.id
    left join public.reservations r$new$),
      ('arrival',
$old$    select * into strict cleanliness
    from private.room_cleanliness_state(board.id, board.evaluated_at);$old$,
$new$    if board.is_pristine and board.cleaning_required is false then
      select 'FIRST_USE_READY'::text as initial_readiness_status, false as inspection_ready,
        null::uuid as proof_submission_id, null::uuid as proof_attempt_id,
        null::timestamptz as proof_decided_at, false as actually_occupied
      into strict cleanliness;
    else
      select * into strict cleanliness from private.room_cleanliness_from_required(
        board.id, board.evaluated_at, board.cleaning_required);
    end if;$new$)
    ) as edits(kind,needle,replacement) where edits.kind=target.kind loop
      if cardinality(string_to_array(revised,fragment.needle))<>2 then
        raise exception 'ROOM_LIVE_READ_FRAGMENT_DRIFT: %',target.fn;
      end if;
      revised:=replace(revised,fragment.needle,fragment.replacement);
    end loop;
    execute replace(definition,source,revised);
    if (select replace(prosrc,E'\r\n',E'\n') from pg_catalog.pg_proc where oid=target.fn)
        is distinct from revised then
      raise exception 'ROOM_LIVE_READ_INSTALL_DRIFT: %',target.fn;
    end if;
  end loop;
end $board$;
