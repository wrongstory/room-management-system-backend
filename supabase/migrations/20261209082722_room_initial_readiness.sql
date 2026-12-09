-- #678. A reservation interval is not evidence that a guest used the room.
-- Derive first use, fresh physical inspection and the one-vacancy administrative
-- confirmation from durable history. Do not create housekeeping or payroll rows.
create index audit_room_initial_readiness_idx on public.audit_events(entity_id,effective_at desc)
  where entity_type='room' and event_type='room.initial_readiness_confirmed';

-- Re-cleaning inherits its original purpose. A complaint/payment decision
-- alone is not evidence; qualifying work still needs a physical inspection.
create function private.room_turnover_work(p_target uuid,p_room uuid) returns boolean
language sql stable security definer set search_path='' as $$
  with recursive lineage(id,kind,source,parent_attempt) as (
    select t.id,t.cleaning_kind,t.source,t.reclean_of_attempt_id
    from public.cleaning_targets t where t.id=p_target and t.room_id=p_room
    union
    select t.id,t.cleaning_kind,t.source,t.reclean_of_attempt_id
    from lineage l
    left join public.cleaning_attempts parent on l.source='inspection_reclean' and parent.id=l.parent_attempt
    left join public.complaint_compensation_decisions complaint
      on l.source='post_approval_complaint_reclean' and complaint.rework_cleaning_target_id=l.id
    join public.cleaning_targets t on t.id=coalesce(parent.cleaning_target_id,complaint.original_cleaning_target_id)
    where t.room_id=p_room
  )
  select exists(select 1 from lineage where kind in ('checkout','additional'));
$$;
revoke all on function private.room_turnover_work(uuid,uuid) from public,anon,authenticated,service_role;

-- A vacated room has its own checkout obligation, separate from the final
-- reservation checkout. Only a physical approval on its exact inspection
-- lineage can settle it. UNION terminates even for malformed cyclic history.
create function private.stay_segment_checkout_work_approved(p_obligation uuid,p_at timestamptz,p_submission uuid)
returns boolean language sql stable security definer set search_path='' as $$
  with recursive lineage(target_id,room_id,available_from) as (
    select t.id,o.room_id,o.available_from
    from private.stay_segment_checkout_obligations o join public.cleaning_targets t
      on t.id=o.cleaning_target_id and t.stay_segment_checkout_obligation_id=o.id and t.room_id=o.room_id
    where o.id=p_obligation and t.source='stay_room_move_checkout' and t.cleaning_kind='checkout'
    union
    select child.id,l.room_id,l.available_from
    from lineage l
    join public.cleaning_attempts a on a.cleaning_target_id=l.target_id and a.status='rejected'
    join public.cleaning_submissions s on s.cleaning_attempt_id=a.id and s.status='rejected'
    join public.inspection_decisions d on d.submission_id=s.id and d.decision='rejected' and d.decided_at<=p_at
    join public.cleaning_targets child on child.room_id=l.room_id and child.source='inspection_reclean'
      and child.cleaning_kind='reclean' and child.reclean_of_attempt_id=a.id
      and child.reclean_of_submission_id=s.id and child.reclean_of_inspection_decision_id=d.id
  )
  select exists(select 1 from lineage l
    join public.cleaning_attempts a on a.cleaning_target_id=l.target_id and a.status='approved'
    join public.cleaning_submissions s on s.cleaning_attempt_id=a.id and s.status='approved'
    where (p_submission is null or s.id=p_submission)
      and private.approved_submission_work_proof(s.id,a.id,l.room_id,l.available_from,p_at));
$$;
revoke all on function private.stay_segment_checkout_work_approved(uuid,timestamptz,uuid)
  from public,anon,authenticated,service_role;

-- Older segment checkouts can still be materialized after an approved re-clean.
-- Reservation and room-move commands both recalculate cleaning deadlines here.
-- Extend only the segment loop's post-lock terminal check, preserving the
-- public checkout loop and its separate assignment and revision safeguards.
do $segment_deadline$ declare
  definition text;
  terminal_check constant text := 'if target.id is null or target.status in(''approved'',''cancelled'') then continue; end if;';
begin
  definition:=pg_get_functiondef('private.refresh_checkout_due_at(uuid,uuid)'::regprocedure);
  if cardinality(string_to_array(definition,terminal_check))<>2 then
    raise exception 'SEGMENT_CHECKOUT_DEADLINE_DEFINITION_CHANGED';
  end if;
  execute replace(definition,terminal_check,terminal_check || $guard$
    if target.status='rejected' and private.stay_segment_checkout_work_approved(item.id,statement_timestamp(),null) then
      continue;
    end if;$guard$);
end $segment_deadline$;

-- Keep the original direct approval, decisions, payment and command receipt in
-- their existing transaction. Only a newly approved inspection re-clean needs
-- to close a segment obligation through its ancestor instead of its own FK.
create or replace function private.finalize_submission_inspection(
  p_actor_profile_id uuid,p_submission_id uuid,p_decision text,p_reason_code text,
  p_idempotency_key text,p_request_hash text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; target public.cleaning_targets; submission public.cleaning_submissions;
  approved_at timestamptz;
begin
  select s.* into submission from public.cleaning_submissions s where s.id=p_submission_id;
  select t.* into target from public.cleaning_targets t
    join public.cleaning_attempts a on a.cleaning_target_id=t.id where a.id=submission.cleaning_attempt_id;
  result:=private.finalize_submission_inspection_before_stay_segments(
    p_actor_profile_id,p_submission_id,p_decision,p_reason_code,p_idempotency_key,p_request_hash);
  if p_decision='approved' and target.stay_segment_checkout_obligation_id is not null then
    update private.stay_segment_checkout_obligations set status='completed',
      completion_submission_id=p_submission_id,completed_at=clock_timestamp(),version=version+1
    where id=target.stay_segment_checkout_obligation_id and status='materialized';
    if not found and not exists(select 1 from private.stay_segment_checkout_obligations
      where id=target.stay_segment_checkout_obligation_id and status='completed'
        and completion_submission_id=p_submission_id) then
      raise exception using errcode='55000',message='INSPECTION_INVALID_TRANSITION';
    end if;
  elsif p_decision='approved' and target.source='inspection_reclean' and submission.status<>'approved' then
    select d.decided_at into strict approved_at from public.inspection_decisions d
      where d.submission_id=p_submission_id and d.decision='approved';
    update private.stay_segment_checkout_obligations o set status='completed',
      completion_submission_id=p_submission_id,completed_at=approved_at,version=version+1
    where o.room_id=target.room_id and o.status='materialized'
      and private.stay_segment_checkout_work_approved(o.id,approved_at,p_submission_id);
  end if;
  return result;
end $$;
revoke all on function private.finalize_submission_inspection(uuid,uuid,text,text,text,text)
  from public,anon,authenticated,service_role;

create or replace function private.room_current_cleaning_required_at(p_room_id uuid,p_at timestamptz)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.cleaning_targets t where t.room_id=p_room_id and (
    (t.cleaning_kind='checkout' and t.status not in ('approved','cancelled') and exists(
      select 1 from public.checkout_cleaning_obligations o join public.reservations r on r.id=o.reservation_id
      where o.id=t.checkout_obligation_id and o.current_cleaning_target_id=t.id and o.status='materialized'
        and r.actual_checkout_at is not null and r.actual_checkout_at<=p_at))
    or (t.cleaning_kind<>'checkout' and t.status in
      ('unassigned','draft_assigned','notified','in_progress','upload_pending','inspection_pending')
      and t.effective_service_date<=(p_at at time zone 'Asia/Seoul')::date
      and (t.available_from is null or t.available_from<=p_at))
  )) or exists(select 1 from private.stay_segment_checkout_obligations o where o.room_id=p_room_id
    and o.available_from<=p_at and (o.status='materialized' or (o.status='completed' and o.completed_at>p_at))
    and not private.stay_segment_checkout_work_approved(o.id,p_at,null));
$$;
revoke all on function private.room_current_cleaning_required_at(uuid,timestamptz)
  from public,anon,authenticated,service_role;

create function private.room_cleanliness_state(p_room uuid,p_at timestamptz)
returns table(initial_readiness_status text,inspection_ready boolean,proof_submission_id uuid,
  proof_attempt_id uuid,proof_decided_at timestamptz,actually_occupied boolean)
language plpgsql stable security definer set search_path='' as $$
declare
  last_use timestamptz;
  latest_work timestamptz;
  incomplete_work_at timestamptz;
  confirmed_at timestamptz;
begin
  initial_readiness_status:='NOT_APPLICABLE';
  inspection_ready:=false;
  actually_occupied:=false;
  if not exists(select 1 from public.rooms r where r.id=p_room and r.active and r.data_status='verified') then
    return next; return;
  end if;

  -- Intersect a live segment with the actual stay. In particular, an earlier
  -- cancelled booking, a planned destination or a vacant correction is not a stay.
  with presence as (
    select greatest(s.starts_at,st.actual_check_in_at) entered,
      case when exists(select 1 from private.stay_room_segments later
            where later.stay_id=st.id and later.retired_at is null and later.starts_at>s.starts_at)
          or exists(select 1 from private.room_occupancy_corrections vacated
            where vacated.successor_segment_id=s.id and not vacated.occupied)
        then least(s.ends_at,st.actual_checkout_at)
        else st.actual_checkout_at end departed
    from private.stay_room_segments s
    join private.reservation_stays st on st.id=s.stay_id
    where s.room_id=p_room and s.retired_at is null and s.starts_at<=p_at
      and st.actual_check_in_at is not null and st.actual_check_in_at<=p_at
      and (s.ends_at is null or s.ends_at>st.actual_check_in_at)
      and (st.actual_checkout_at is null or st.actual_checkout_at>s.starts_at)
  )
  select coalesce(bool_or(entered<=p_at and (departed is null or departed>p_at)),false),
    max(case when departed<=p_at then departed else entered end)
    into actually_occupied,last_use from presence;
  actually_occupied:=actually_occupied or exists(select 1 from private.room_occupancy_corrections c
    join private.stay_room_segments s on s.id=c.successor_segment_id
    join private.reservation_stays st on st.id=s.stay_id
    where c.room_id=p_room and c.occupied and s.retired_at is null and st.status in ('active','scheduled')
      and s.starts_at<=p_at and (s.ends_at is null or s.ends_at>p_at));
  if actually_occupied then return next; return; end if;
  select greatest(last_use,max(e.effective_at)) into last_use
  from public.room_occupancy_events e
  where e.room_id=p_room and e.effective_at<=p_at and
    (e.event_type in ('scheduled_check_in','occupancy_resumed','manual_checkout')
      or e.after_state->>'occupied'='true'
      or (e.event_type='scheduled_checkout' and e.before_state->>'occupied'='true')
      or (e.event_type='occupancy_correction' and
        (e.reason_code='MIGRATION_BASELINE' or (e.before_state->>'occupied'='true' and exists(
          select 1 from public.room_occupancy_events used where used.room_id=e.room_id
            and used.reservation_id=e.reservation_id and used.after_state->>'occupied'='true'
            and used.effective_at<=e.effective_at)))));

  -- Future/private checkout planning is not physical work. An outstanding
  -- checkout, including one not materialized to a target yet, precludes OK.
  if private.room_current_cleaning_required_at(p_room,p_at)
    or exists(select 1 from public.checkout_cleaning_obligations o where o.room_id=p_room
      and o.status in ('available','materialized') and (o.available_from is null or o.available_from<=p_at))
  then return next; return; end if;

  select max(a.started_at) into latest_work
  from public.cleaning_targets t join public.cleaning_attempts a on a.cleaning_target_id=t.id
  where t.room_id=p_room and a.started_at<=p_at;
  -- Legacy imports with a terminal/started work state but missing timestamps
  -- cannot prove either no history or valid completion.
  select max(uncertain.work_at) into incomplete_work_at from (
    select t.updated_at as work_at from public.cleaning_targets t
    where t.room_id=p_room and t.status in ('in_progress','upload_pending','inspection_pending','approved','rejected')
      and not exists(select 1 from public.cleaning_attempts a where a.cleaning_target_id=t.id and a.started_at is not null)
    union all
    select greatest(a.ended_at,a.field_completed_at,a.updated_at) from public.cleaning_targets t
      join public.cleaning_attempts a on a.cleaning_target_id=t.id
      where t.room_id=p_room and a.started_at is null and (a.field_completed_at is not null
        or a.status in ('in_progress','field_completed','upload_pending','submitted','approved','rejected')
        or exists(select 1 from public.cleaning_submissions s where s.cleaning_attempt_id=a.id))
  ) uncertain;
  if incomplete_work_at is not null and (latest_work is null or incomplete_work_at>=latest_work) then
    return next; return;
  end if;
  if latest_work is not null then
    -- The last work must itself be an inspected completion. An intervening
    -- rejection, a re-clean still underway, or a stayover is not proof.
    select s.id,a.id,d.decided_at into proof_submission_id,proof_attempt_id,proof_decided_at
    from public.cleaning_targets t
    join public.cleaning_attempts a on a.cleaning_target_id=t.id
    join public.cleaning_submissions s on s.cleaning_attempt_id=a.id
    join public.inspection_decisions d on d.submission_id=s.id
    where t.room_id=p_room and a.started_at=latest_work
      and a.started_at>=coalesce(last_use,'-infinity'::timestamptz)
      and private.room_turnover_work(t.id,p_room)
      and private.approved_submission_work_proof(s.id,a.id,p_room,'-infinity'::timestamptz,p_at)
      and not exists(select 1 from public.cleaning_targets other
        join public.cleaning_attempts other_work on other_work.cleaning_target_id=other.id
        where other.room_id=p_room and other_work.id<>a.id and other_work.started_at<=p_at
          and greatest(other_work.started_at,other_work.field_completed_at,other_work.ended_at)>=a.started_at)
    order by d.decided_at desc,s.id limit 1;
    inspection_ready:=proof_submission_id is not null;
    return next; return;
  end if;

  if last_use is null then
    initial_readiness_status:='FIRST_USE_READY';
  else
    select max(e.effective_at) into confirmed_at from public.audit_events e
    where e.entity_id=p_room and e.entity_type='room' and e.event_type='room.initial_readiness_confirmed'
      and e.effective_at<=p_at;
    initial_readiness_status:=case when confirmed_at>last_use then 'CONFIRMED' else 'NEEDS_CONFIRMATION' end;
  end if;
  return next;
end $$;
revoke all on function private.room_cleanliness_state(uuid,timestamptz) from public,anon,authenticated,service_role;

-- Both reservation creation/bookability and the scheduler use this private
-- function. Preserve PIN, guest, candle, checkout incident and operations checks.
-- Keep the original function's OID (including existing SQL-language dependants).
do $copy_prior$ declare definition text; copied text; begin
  definition:=pg_get_functiondef('private.room_block_reason_codes(uuid,timestamptz,boolean,boolean,uuid)'::regprocedure);
  copied:=replace(definition,'FUNCTION private.room_block_reason_codes(',
    'FUNCTION private.room_block_reason_codes_before_initial_ready(');
  if definition=copied then raise exception 'ROOM_BLOCK_REASON_DEFINITION_CHANGED'; end if;
  execute copied;
end $copy_prior$;

create function private.room_readiness_reasons_from_state(p_room_id uuid,p_at timestamptz,
  p_preparation_reservation_id uuid,reasons text[],p_initial_status text,p_proof uuid,p_proof_at timestamptz)
returns text[] language plpgsql stable security definer set search_path='' as $$
declare clean boolean; reservation public.reservations; obligation public.preparation_obligations;
begin
  clean:=p_proof is not null or p_initial_status in ('CONFIRMED','FIRST_USE_READY');
  if p_preparation_reservation_id is not null then
    select * into reservation from public.reservations r where r.id=p_preparation_reservation_id
      and r.room_id=p_room_id and r.status='active' and r.actual_check_in_at is null and r.actual_checkout_at is null;
    -- Callers may check a hypothetical/unrelated ID. It has no reservation-specific obligation.
    if not found then return reasons; end if;
    select * into obligation from public.preparation_obligations o where o.reservation_id=reservation.id
      and o.room_id=p_room_id;
    -- The first eligible unentered reservation owns this readiness. A later
    -- reservation cannot consume the same vacant-room proof ahead of it.
    clean:=clean and found and obligation.status<>'cancelled'
        and not exists(select 1 from public.reservations earlier where earlier.room_id=p_room_id
          and earlier.status='active' and earlier.actual_check_in_at is null and earlier.actual_checkout_at is null
          and (earlier.check_out_at is null or earlier.check_out_at>p_at)
          and (earlier.check_in_at,earlier.id)<(reservation.check_in_at,reservation.id))
        and (p_proof is null or
          ((obligation.status<>'invalidated' or p_proof_at>=obligation.updated_at)
            and not exists(select 1 from private.preparation_proof_usages u
              where u.approved_submission_id=p_proof and u.reservation_id<>reservation.id)));
  end if;
  if clean then return array_remove(reasons,'CLEANING_REQUIRED'); end if;
  if not ('CLEANING_REQUIRED'=any(reasons)) then return array_append(reasons,'CLEANING_REQUIRED'); end if;
  return reasons;
end $$;
revoke all on function private.room_readiness_reasons_from_state(uuid,timestamptz,uuid,text[],text,uuid,timestamptz)
  from public,anon,authenticated,service_role;

create or replace function private.room_block_reason_codes(p_room_id uuid,p_at timestamptz,
  p_include_occupancy boolean default true,p_include_cleaning boolean default true,
  p_preparation_reservation_id uuid default null)
returns text[] language plpgsql stable security definer set search_path='' as $$
declare reasons text[]; facts record;
begin
  reasons:=private.room_block_reason_codes_before_initial_ready(
    p_room_id,p_at,p_include_occupancy,p_include_cleaning,p_preparation_reservation_id);
  if not p_include_cleaning then return reasons; end if;
  select * into strict facts from private.room_cleanliness_state(p_room_id,p_at);
  if facts.actually_occupied then
    if p_include_occupancy and not ('OCCUPIED'=any(reasons)) then reasons:=array_append(reasons,'OCCUPIED'); end if;
    if p_preparation_reservation_id is null then return reasons; end if;
  end if;
  return private.room_readiness_reasons_from_state(p_room_id,p_at,p_preparation_reservation_id,
    reasons,facts.initial_readiness_status,facts.proof_submission_id,facts.proof_decided_at);
end $$;
revoke all on function private.room_block_reason_codes(uuid,timestamptz,boolean,boolean,uuid),
  private.room_block_reason_codes_before_initial_ready(uuid,timestamptz,boolean,boolean,uuid)
  from public,anon,authenticated,service_role;

-- #532 explicitly reconciles operational blocks and cancels eligible work. It
-- checks that those physical blockers were removed, without certifying cleanliness.
do $correct_postcondition$ declare definition text; patched text; begin
  definition:=pg_get_functiondef('public.apply_room_ready_correction(uuid,uuid,uuid,bigint,text,timestamptz,timestamptz,boolean,boolean,boolean,text,text,text)'::regprocedure);
  patched:=replace(definition,'cardinality(private.room_block_reason_codes(p_room_id,clock_timestamp(),true,true))',
    'cardinality(private.room_block_reason_codes_before_initial_ready(p_room_id,clock_timestamp(),true,true))');
  if definition=patched then raise exception 'ROOM_READY_POSTCONDITION_DEFINITION_CHANGED'; end if;
  execute patched;
end $correct_postcondition$;

-- Late bookings may be registered after a real approval. Record its consumption
-- on the same transaction as the actual check-in, in the original one-use ledger.
-- The original approval/deadline and immutable submission are left intact.
create function private.consume_late_room_inspection() returns trigger
language plpgsql security definer set search_path='' as $$
declare facts record;
begin
  select * into strict facts from private.room_cleanliness_state(new.room_id,new.actual_check_in_at);
  if facts.inspection_ready and not ('CLEANING_REQUIRED'=any(private.room_readiness_reasons_from_state(
      new.room_id,new.actual_check_in_at,new.id,array[]::text[],facts.initial_readiness_status,
      facts.proof_submission_id,facts.proof_decided_at))) then
    insert into private.preparation_proof_usages(preparation_obligation_id,reservation_id,room_id,
      approved_submission_id,cleaning_attempt_id)
    select o.id,o.reservation_id,o.room_id,facts.proof_submission_id,facts.proof_attempt_id
    from public.preparation_obligations o
    where o.reservation_id=new.id and o.room_id=new.room_id
      and not exists(select 1 from private.preparation_proof_usages u
        where u.approved_submission_id=facts.proof_submission_id and u.reservation_id=new.id);
  end if;
  return new;
end $$;
revoke all on function private.consume_late_room_inspection() from public,anon,authenticated,service_role;
create trigger reservations_consume_late_room_inspection before update of actual_check_in_at on public.reservations
for each row when (old.actual_check_in_at is null and new.actual_check_in_at is not null)
execute function private.consume_late_room_inspection();

create function public.confirm_room_initial_readiness(p_actor_profile_id uuid,p_session_id uuid,p_room_id uuid,
  p_expected_room_version bigint,p_confirmed boolean,p_idempotency_key text,p_request_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.profiles; room public.rooms; receipt jsonb; at_time timestamptz; facts record;
  command_name constant text:='room.initial_readiness.confirm';
begin
  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  perform 1 from public.profiles where id=p_actor_profile_id for share;
  perform 1 from auth.sessions where id=p_session_id and user_id=(select auth_user_id from public.profiles where id=p_actor_profile_id) for share;
  if not found then raise exception using errcode='42501',message='SESSION_REVOKED'; end if;
  actor:=private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  if p_room_id is null or p_confirmed is distinct from true or p_expected_room_version is null or p_expected_room_version<1
    or p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode='22023',message='ROOM_INITIAL_READINESS_INVALID_INPUT'; end if;
  receipt:=private.replay_command(p_actor_profile_id,command_name,p_idempotency_key,p_request_hash);
  if receipt is not null then return receipt; end if;
  select * into room from public.rooms where id=p_room_id for update;
  if not found then raise exception using errcode='P0002',message='ROOM_NOT_FOUND'; end if;
  if room.state_version<>p_expected_room_version then raise exception using errcode='40001',message='STALE_VERSION'; end if;
  at_time:=clock_timestamp();
  select * into strict facts from private.room_cleanliness_state(room.id,at_time);
  if facts.initial_readiness_status<>'NEEDS_CONFIRMATION' then
    raise exception using errcode='55000',message='ROOM_INITIAL_READINESS_NOT_ELIGIBLE'; end if;
  update public.rooms set state_version=state_version+1 where id=room.id returning * into room;
  receipt:=jsonb_build_object('roomId',room.id,'roomStateVersion',room.state_version,'confirmedAt',at_time);
  insert into public.audit_events(actor_profile_id,actor_display_name_snapshot,event_type,entity_type,entity_id,
    effective_at,reason_code,after_state,request_hash,idempotency_key)
  values(p_actor_profile_id,actor.display_name,'room.initial_readiness_confirmed','room',room.id,
    at_time,'ADMIN_VERIFIED_ROOM_READY',receipt,p_request_hash,
    private.audit_command_key(p_actor_profile_id,command_name,p_idempotency_key));
  perform private.complete_command(p_actor_profile_id,command_name,p_idempotency_key,p_request_hash,room.id,receipt);
  return receipt;
end $$;
revoke all on function public.confirm_room_initial_readiness(uuid,uuid,uuid,bigint,boolean,text,text) from public,anon,authenticated;
grant execute on function public.confirm_room_initial_readiness(uuid,uuid,uuid,bigint,boolean,text,text) to service_role;

alter function private.operation_http_route(text) rename to operation_http_route_before_room_initial_ready;
create function private.operation_http_route(p_route text) returns jsonb language sql immutable set search_path='' as $$
  select case p_route when 'confirmRoomInitialReadiness' then jsonb_build_object(
    'routeId',p_route,'kind','BUSINESS_WRITE','authority','ACTIVE_SESSION','hashMode','CALLER',
    'commandName','room.initial_readiness.confirm','keyArgument','p_idempotency_key')
    else private.operation_http_route_before_room_initial_ready(p_route) end
$$;
revoke all on function private.operation_http_route(text),private.operation_http_route_before_room_initial_ready(text)
  from public,anon,authenticated,service_role;

create or replace function public.get_room_board_arrival_projection(
  p_actor_profile_id uuid,
  p_session_id uuid,
  p_service_date date,
  p_room_id uuid default null
) returns setof jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  board record;
  result jsonb;
  arrival_status text;
  checkin_reasons text[];
  checkin_ready boolean;
  cleanliness record;
  needs_cleanliness boolean;
begin
  -- Also deny an ineligible session when the room filter returns no rows.
  perform private.assert_attempt_actor_session(p_actor_profile_id, p_session_id, true);
  for board in
    select to_jsonb(b) as payload, b.id, b.projection_mode,
      b.display_check_in_at, b.evaluated_at, b.service_date,
      r.id as reservation_id, r.actual_check_in_at, r.created_at
    from public.get_room_board_projection(
      p_actor_profile_id, p_session_id, p_service_date, p_room_id
    ) b
    left join public.reservations r
      on b.projection_mode = 'LIVE' and r.id = b.display_reservation_id
      and r.status = 'active' and r.actual_checkout_at is null
    order by b.room_number
  loop
    result := board.payload;
    if board.projection_mode <> 'LIVE' then
      return next result || jsonb_build_object('arrival', null, 'initial_readiness_status', null);
      continue;
    end if;
    select * into strict cleanliness
    from private.room_cleanliness_state(board.id, board.evaluated_at);
    result := result || jsonb_build_object('initial_readiness_status', cleanliness.initial_readiness_status);
    arrival_status := 'NONE';
    checkin_reasons := null;
    checkin_ready := null;
    if board.reservation_id is not null then
      if board.actual_check_in_at is not null
        and board.display_check_in_at > board.evaluated_at then
        arrival_status := 'ROOM_MOVE_PENDING';
      elsif board.actual_check_in_at is not null then
        arrival_status := 'CHECKED_IN';
      elsif board.display_check_in_at > board.evaluated_at then
        arrival_status := 'SCHEDULED';
      else
        arrival_status := 'CHECKIN_PENDING';
      end if;
      if arrival_status in ('SCHEDULED', 'CHECKIN_PENDING')
        and (board.display_check_in_at at time zone 'Asia/Seoul')::date <= board.service_date then
        checkin_reasons := private.room_readiness_reasons_from_state(
          board.id, board.evaluated_at, board.reservation_id,
          private.room_block_reason_codes_before_initial_ready(board.id,board.evaluated_at,true,true,board.reservation_id),
          cleanliness.initial_readiness_status,cleanliness.proof_submission_id,cleanliness.proof_decided_at);
        if cleanliness.actually_occupied and not ('OCCUPIED'=any(checkin_reasons)) then
          checkin_reasons:=array_append(checkin_reasons,'OCCUPIED');
        end if;
        checkin_ready := cardinality(checkin_reasons) = 0;
      end if;
    end if;

    -- A due reservation uses the scheduler's judgment. Without one, compare
    -- the latest cleanliness evidence to actual use, never to a booking alone.
    if checkin_reasons is not null then
      needs_cleanliness := 'CLEANING_REQUIRED' = any(checkin_reasons);
      result := result || jsonb_build_object(
        'allocation_ready', checkin_ready,
        'readiness_status', case
          when checkin_ready then 'READY'
          when checkin_reasons <@ array['CLEANING_REQUIRED']::text[] then 'CLEANING_REQUIRED'
          else 'CHECKIN_BLOCKED' end
      );
    elsif cleanliness.actually_occupied and not (board.payload->>'occupied')::boolean then
      needs_cleanliness:=false;
      result:=result || jsonb_build_object('allocation_ready',false,'readiness_status','CHECKIN_BLOCKED');
      if not ((result->'readiness_reason_codes') ? 'OCCUPIED') then
        result:=jsonb_set(result,'{readiness_reason_codes}',(result->'readiness_reason_codes') || '["OCCUPIED"]'::jsonb);
      end if;
    else
      needs_cleanliness := not (board.payload->>'occupied')::boolean
        and (not (cleanliness.inspection_ready or
          cleanliness.initial_readiness_status in ('FIRST_USE_READY', 'CONFIRMED'))
          or (board.payload->>'cleaning_required')::boolean);
      if needs_cleanliness then
        result := result || jsonb_build_object(
          'allocation_ready', false,
          'readiness_status', case when board.payload->>'readiness_status' = 'CHECKIN_BLOCKED'
            then 'CHECKIN_BLOCKED' else 'CLEANING_REQUIRED' end
        );
      end if;
    end if;
    if needs_cleanliness then
      if not ((result->'readiness_reason_codes') ? 'CLEANING_REQUIRED') then
        result := jsonb_set(result, '{readiness_reason_codes}',
          (result->'readiness_reason_codes') || '["CLEANING_REQUIRED"]'::jsonb);
      end if;
    end if;
    -- Preserve occupancy, schedule and cleaning-work status as independent
    -- facts. A presentation override cannot make a blocked room ready to use.
    if not (result->>'allocation_ready')::boolean then
      if result->>'canonical_primary_display_status' = 'READY' then
        result := jsonb_set(result, '{canonical_primary_display_status}',
          to_jsonb(case when needs_cleanliness and result->>'readiness_status' <> 'CHECKIN_BLOCKED'
            then 'CLEANING_REQUIRED'::text else 'BLOCKED'::text end));
      end if;
      if result->>'primary_display_status' = 'READY' then
        result := jsonb_set(result, '{primary_display_status}', result->'canonical_primary_display_status');
      end if;
    end if;
    return next result || jsonb_build_object('arrival', jsonb_build_object(
      'status', arrival_status,
      'checkInReady', checkin_ready,
      'reasonCodes', checkin_reasons,
      'actualCheckInAt', board.actual_check_in_at,
      'recordedAt', board.created_at
    ));
  end loop;
end
$$;
