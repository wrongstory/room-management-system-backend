-- Manual additions are entitlements in the same append-only settlement ledger.
-- They do not manufacture an earning, cleaning target, or payroll cycle.
alter table public.payroll_adjustments
  alter column root_earning_id drop not null,
  add column manual_addition_id uuid references public.payroll_adjustments(id) on delete restrict,
  add column manual_week_start date,
  add column manual_reason text;

-- Replace only the original source-discriminating checks. The checks against
-- self-correction, zero amounts, non-Mondays and currency remain in place.
do $$
declare source_shape name; reason_kind name;
begin
  select conname into strict source_shape from pg_constraint
    where conrelid='public.payroll_adjustments'::regclass and contype='c'
      and pg_get_constraintdef(oid) like '%num_nonnulls(%';
  select conname into strict reason_kind from pg_constraint
    where conrelid='public.payroll_adjustments'::regclass and contype='c'
      and pg_get_constraintdef(oid) like '%reason_code%'
      and pg_get_constraintdef(oid) like '%late_carried_earning_id%';
  execute format('alter table public.payroll_adjustments drop constraint %I, drop constraint %I',source_shape,reason_kind);
end $$;
alter table public.payroll_adjustments
  drop constraint payroll_adjustments_reason_code_check,
  add constraint payroll_adjustments_source_shape_check check (
    num_nonnulls(correction_of_earning_id,correction_of_adjustment_id,
      reversal_of_earning_id,reversal_of_adjustment_id,late_carried_earning_id)
      = case reason_code when 'MANUAL_PAYROLL_ADDITION' then 0 else 1 end
  ),
  add constraint payroll_adjustments_reason_kind_check check (
    (reason_code='earning_correction' and correction_of_earning_id is not null)
    or (reason_code='adjustment_correction' and correction_of_adjustment_id is not null)
    or (reason_code='earning_reversal' and reversal_of_earning_id is not null)
    or (reason_code='adjustment_reversal' and reversal_of_adjustment_id is not null)
    or (reason_code='late_earning_carry' and late_carried_earning_id is not null and amount>0)
    or (reason_code='MANUAL_PAYROLL_ADDITION' and amount>0)
  ),
  add constraint payroll_adjustments_entitlement_root_check check (
    num_nonnulls(root_earning_id,manual_addition_id)=1
  ),
  add constraint payroll_adjustments_manual_fields_check check (
    (reason_code='MANUAL_PAYROLL_ADDITION' and manual_addition_id is not null and manual_addition_id=id
      and manual_week_start is not null and isfinite(manual_week_start) and extract(isodow from manual_week_start)=1
      and available_week_start>=manual_week_start and manual_reason is not null and manual_reason=btrim(manual_reason)
      and length(manual_reason) between 1 and 200 and manual_reason !~ '[[:cntrl:]]')
    or (reason_code<>'MANUAL_PAYROLL_ADDITION' and manual_week_start is null and manual_reason is null
      and (manual_addition_id is null or reason_code in ('adjustment_correction','adjustment_reversal')))
  );
create index payroll_adjustments_manual_addition_idx on public.payroll_adjustments(manual_addition_id)
  where manual_addition_id is not null;
create index payroll_adjustments_manual_deferred_week_idx on public.payroll_adjustments(maid_profile_id,manual_week_start,available_week_start,id)
  where manual_week_start<available_week_start;

create function private.validate_manual_payroll_adjustment()
returns trigger language plpgsql set search_path='' as $$
declare source public.payroll_adjustments; current_entitlement bigint;
begin
  if new.reason_code='MANUAL_PAYROLL_ADDITION' then
    new.manual_addition_id:=new.id;
    return new;
  end if;
  select * into source from public.payroll_adjustments
    where id=coalesce(new.correction_of_adjustment_id,new.reversal_of_adjustment_id);
  if source.id is null or source.root_earning_id is not null or source.manual_addition_id is null
    or source.maid_profile_id<>new.maid_profile_id or source.currency<>new.currency or source.created_at>new.created_at
    or (new.manual_addition_id is not null and new.manual_addition_id<>source.manual_addition_id) then
    raise exception using errcode='23514',message='PAYROLL_SOURCE_MISMATCH';
  end if;
  if new.reason_code='adjustment_reversal' and new.amount::bigint<>-source.amount::bigint then
    raise exception using errcode='23514',message='PAYROLL_REVERSAL_AMOUNT_INVALID';
  end if;
  new.manual_addition_id:=source.manual_addition_id;
  select sum(amount) into current_entitlement from public.payroll_adjustments where manual_addition_id=new.manual_addition_id;
  if current_entitlement+new.amount<0 then
    raise exception using errcode='23514',message='PAYROLL_ROOT_ENTITLEMENT_NEGATIVE';
  end if;
  return new;
end $$;
revoke all on function private.validate_manual_payroll_adjustment() from public,anon,authenticated,service_role;
drop trigger payroll_adjustments_validate on public.payroll_adjustments;
create trigger payroll_adjustments_validate before insert on public.payroll_adjustments
  for each row when (new.root_earning_id is not null) execute function private.validate_payroll_adjustment();
create trigger payroll_adjustments_manual_validate before insert on public.payroll_adjustments
  for each row when (new.root_earning_id is null) execute function private.validate_manual_payroll_adjustment();

-- Enforce null-safe source matching in the existing earning validator now
-- that a correction or reversal can point to an independent entitlement.
do $$
declare source text:=pg_get_functiondef('private.validate_payroll_adjustment()'::regprocedure);
  changed text;
begin
  changed:=replace(source,'v_source.root_earning_id<>new.root_earning_id',
    'v_source.root_earning_id is distinct from new.root_earning_id');
  if changed=source then raise exception 'payroll adjustment validator definition changed'; end if;
  execute changed;
end $$;

create function public.create_manual_payroll_addition(
  p_actor_profile_id uuid,p_session_id uuid,p_maid_profile_id uuid,p_week_start date,
  p_amount integer,p_reason text,p_idempotency_key text,p_request_hash text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  command constant text:='payroll.manual_addition';
  actor public.profiles;
  deadline timestamptz;
  reason text:=btrim(p_reason);
  week_available date:=p_week_start;
  new_id uuid:=gen_random_uuid();
  next_version bigint;
  totals jsonb;
  result jsonb;
begin
  -- Use the payment/correction lock order. Revalidate profile and session
  -- after waits and before inspecting an existing command's payload or result.
  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$' then
    raise exception using errcode='22023',message='INVALID_IDEMPOTENCY_KEY'; end if;
  if p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode='22023',message='INVALID_REQUEST_HASH'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_actor_profile_id::text||':'||command||':'||p_idempotency_key,0));
  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  perform 1 from public.profiles where id in (p_actor_profile_id,p_maid_profile_id) order by id for no key update;
  select * into actor from public.profiles where id=p_actor_profile_id;
  if actor.id is null or actor.role<>'admin' or actor.status<>'active' then
    raise exception using errcode='42501',message='ADMIN_REQUIRED'; end if;
  if actor.must_change_password then raise exception using errcode='42501',message='PASSWORD_CHANGE_REQUIRED'; end if;
  select not_after into deadline from auth.sessions where id=p_session_id and user_id=actor.auth_user_id for share;
  if not found or deadline<=clock_timestamp() then raise exception using errcode='42501',message='SESSION_REVOKED'; end if;
  if not exists(select 1 from public.profiles where id=p_maid_profile_id and role='maid') then
    raise exception using errcode='P0002',message='PAYROLL_MAID_NOT_FOUND'; end if;
  if p_week_start is null or not isfinite(p_week_start) or extract(year from p_week_start) not between 1 and 9999 then
    raise exception using errcode='22023',message='PAYROLL_WEEK_MUST_START_MONDAY'; end if;
  perform private.assert_readable_payroll_week(p_week_start);
  if p_amount is null or p_amount<=0 or reason is null or length(reason) not between 1 and 200 or reason ~ '[[:cntrl:]]' then
    raise exception using errcode='22023',message='PAYROLL_ADDITION_INVALID'; end if;
  result:=private.replay_command(actor.id,command,p_idempotency_key,p_request_hash);
  if result is not null then
    if not (result->'addition' @> jsonb_build_object('maidProfileId',p_maid_profile_id,'weekStart',p_week_start,'amount',p_amount,'reason',reason)) then
      raise exception using errcode='23505',message='IDEMPOTENCY_KEY_REUSED'; end if;
    return result;
  end if;
  insert into public.payroll_adjustment_books(maid_profile_id) values(p_maid_profile_id) on conflict do nothing;
  select version+1 into strict next_version from public.payroll_adjustment_books where maid_profile_id=p_maid_profile_id for update;
  while exists(select 1 from public.payroll_cycles c where c.maid_profile_id=p_maid_profile_id
    and c.week_start=week_available and (c.status<>'open' or c.offset_settled_at is not null or exists(
      select 1 from public.payroll_offset_settlements settled where settled.payroll_cycle_id=c.id))) loop
    week_available:=week_available+7;
  end loop;
  totals:=private.project_payroll_cycle_bounded(week_available,p_maid_profile_id,1);
  if greatest((totals->>'payableAmount')::bigint,(totals->>'adjustmentAmount')::bigint)+p_amount>2147483647 then
    raise exception using errcode='22003',message='PAYROLL_AMOUNT_LIMIT_EXCEEDED';
  end if;
  insert into public.payroll_adjustments(id,maid_profile_id,book_version,amount,reason_code,manual_week_start,
    manual_reason,available_week_start,created_by,created_at)
  values(new_id,p_maid_profile_id,next_version,p_amount,'MANUAL_PAYROLL_ADDITION',p_week_start,reason,week_available,actor.id,clock_timestamp());
  update public.payroll_adjustment_books set version=next_version,updated_at=clock_timestamp() where maid_profile_id=p_maid_profile_id;
  insert into public.audit_events(actor_profile_id,event_type,entity_type,entity_id,effective_at,reason_code,
    after_state,idempotency_key)
  values(actor.id,'payroll.manual_addition','payroll_adjustment',new_id,clock_timestamp(),'MANUAL_PAYROLL_ADDITION',
    jsonb_build_object('maidProfileId',p_maid_profile_id,'weekStart',p_week_start,'availableWeekStart',week_available,
      'amount',p_amount,'bookVersion',next_version),private.audit_command_key(actor.id,command,p_idempotency_key));
  result:=jsonb_build_object('addition',jsonb_build_object('id',new_id,'maidProfileId',p_maid_profile_id,
    'weekStart',p_week_start,'availableWeekStart',week_available,'amount',p_amount,'reason',reason));
  if deadline<=clock_timestamp() then raise exception using errcode='42501',message='SESSION_REVOKED'; end if;
  perform private.complete_command(actor.id,command,p_idempotency_key,p_request_hash,new_id,result);
  return result;
end $$;
revoke all on function public.create_manual_payroll_addition(uuid,uuid,uuid,date,integer,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.create_manual_payroll_addition(uuid,uuid,uuid,date,integer,text,text,text) to service_role;

create or replace function public.list_payroll_entries_page(
  p_actor_profile_id uuid,p_week_start date,p_maid_profile_id uuid,p_kind text,
  p_after_earned_on date default null,p_after_earning_id uuid default null,p_limit integer default 25
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_actor public.profiles; v_cycle public.payroll_cycles; v_rows jsonb;
  v_count integer; v_last_date date; v_last_id uuid;
begin
  perform private.assert_readable_payroll_week(p_week_start);
  v_actor:=private.assert_payroll_reader(p_actor_profile_id);
  if p_limit is null or p_limit<1 or p_limit>50 then
    raise exception using errcode='22023',message='PAYROLL_PAGE_LIMIT_INVALID'; end if;
  if p_kind not in ('items','lateEarnings','adjustments') then
    raise exception using errcode='22023',message='PAYROLL_PAGE_KIND_INVALID'; end if;
  if (p_after_earned_on is null)<>(p_after_earning_id is null) then
    raise exception using errcode='22023',message='PAYROLL_CURSOR_INVALID'; end if;
  if v_actor.role='maid' and p_maid_profile_id<>v_actor.id then
    raise exception using errcode='42501',message='PAYROLL_ACCESS_REQUIRED';
  elsif v_actor.role='admin' and not exists(select 1 from public.profiles maid
    where maid.id=p_maid_profile_id and maid.role='maid') then
    raise exception using errcode='P0002',message='PAYROLL_MAID_NOT_FOUND'; end if;
  select * into v_cycle from public.payroll_cycles where maid_profile_id=p_maid_profile_id and week_start=p_week_start;
  with earning_items as (
    select i.earning_id id,e.earned_on entry_date,i.locked_amount amount,true already_claimed,null::text reason
    from public.payroll_items i join public.earnings e on e.id=i.earning_id where i.payroll_cycle_id=v_cycle.id
    union all select e.id,e.earned_on,e.total_amount,false,null from public.earnings e
    where e.maid_profile_id=p_maid_profile_id and e.earned_on>=p_week_start and e.earned_on<p_week_start+7
      and e.total_amount>0
      and coalesce(v_cycle.status='open' and v_cycle.offset_settled_at is null,true)
      and not exists(select 1 from public.payroll_items i where i.earning_id=e.id)
      and not exists(select 1 from public.payroll_adjustments a where a.late_carried_earning_id=e.id)
  ), late_items as (
    select e.id,e.earned_on,e.total_amount,null::boolean,null::text from public.earnings e
    where e.maid_profile_id=p_maid_profile_id and e.earned_on>=p_week_start and e.earned_on<p_week_start+7
      and e.total_amount>0
      and v_cycle.id is not null and (v_cycle.status<>'open' or v_cycle.offset_settled_at is not null)
      and not exists(select 1 from public.payroll_items i where i.earning_id=e.id)
      and not exists(select 1 from public.payroll_adjustments a where a.late_carried_earning_id=e.id)
  ), adjustment_items as (
    select a.id,a.available_week_start,i.locked_amount,true,a.reason_code
    from public.payroll_adjustment_items i join public.payroll_adjustments a on a.id=i.adjustment_id
    where i.payroll_cycle_id=v_cycle.id
    union all select a.id,a.available_week_start,a.amount,false,a.reason_code from public.payroll_adjustments a
    where a.maid_profile_id=p_maid_profile_id and a.available_week_start=p_week_start
      and coalesce(v_cycle.status='open' and v_cycle.offset_settled_at is null,true)
      and not exists(select 1 from public.payroll_adjustment_items i where i.adjustment_id=a.id)
    -- The requested week can show a deferred addition without making it a
    -- second payable item. Settlement continues to claim the available week.
    union all select a.id,a.available_week_start,a.amount,
      exists(select 1 from public.payroll_adjustment_items i where i.adjustment_id=a.id),a.reason_code
    from public.payroll_adjustments a
    where a.maid_profile_id=p_maid_profile_id and a.manual_week_start=p_week_start
      and a.manual_week_start<a.available_week_start
  ), selected as (
    select * from earning_items where p_kind='items' union all
    select * from late_items where p_kind='lateEarnings' union all
    select * from adjustment_items where p_kind='adjustments'
  ), candidates as (
    select * from selected where p_after_earned_on is null or (entry_date,id)>(p_after_earned_on,p_after_earning_id)
    order by entry_date,id limit p_limit+1
  ), page as (select * from candidates order by entry_date,id limit p_limit)
  select coalesce(jsonb_agg(case when p_kind='adjustments' then jsonb_build_object(
      'adjustmentId',id,'availableWeekStart',entry_date,'amount',amount,
      'reasonCode',reason,'alreadyClaimed',already_claimed) ||
      case when reason='MANUAL_PAYROLL_ADDITION' then (
        select jsonb_build_object('weekStart',a.manual_week_start,'reason',a.manual_reason,'paidWeekStart',paid.week_start)
        from public.payroll_adjustments a
        left join public.payroll_adjustment_items item on item.adjustment_id=a.id
        left join public.payroll_cycles paid on paid.id=item.payroll_cycle_id and paid.status='paid'
        where a.id=page.id
      ) else '{}'::jsonb end
    when p_kind='items' then jsonb_build_object('earningId',id,'earnedOn',entry_date,
      'amount',amount,'alreadyClaimed',already_claimed)
    else jsonb_build_object('earningId',id,'earnedOn',entry_date,'amount',amount) end
    order by entry_date,id),'[]'::jsonb),
    (select count(*) from candidates),(select entry_date from page order by entry_date desc,id desc limit 1),
    (select id from page order by entry_date desc,id desc limit 1)
  into v_rows,v_count,v_last_date,v_last_id from page;
  return jsonb_build_object('entries',v_rows,'hasMore',v_count>p_limit,
    'lastEarnedOn',v_last_date,'lastEarningId',v_last_id);
end $$;

-- Existing correction/reversal receipts can identify a standalone entitlement.
create or replace function private.payroll_adjustment_projection(p_adjustment public.payroll_adjustments)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'adjustmentId',p_adjustment.id,'maidProfileId',p_adjustment.maid_profile_id,
    'bookVersion',p_adjustment.book_version,'amount',p_adjustment.amount,
    'currency',p_adjustment.currency,'reasonCode',p_adjustment.reason_code,
    'rootEarningId',p_adjustment.root_earning_id,'manualAdditionId',p_adjustment.manual_addition_id,
    'correctionOfEarningId',p_adjustment.correction_of_earning_id,
    'correctionOfAdjustmentId',p_adjustment.correction_of_adjustment_id,
    'reversalOfEarningId',p_adjustment.reversal_of_earning_id,
    'reversalOfAdjustmentId',p_adjustment.reversal_of_adjustment_id,
    'lateCarriedEarningId',p_adjustment.late_carried_earning_id,
    'availableWeekStart',p_adjustment.available_week_start,'createdAt',p_adjustment.created_at))
$$;

alter function private.operation_http_route(text) rename to operation_http_route_before_manual_payroll;
create function private.operation_http_route(p_route text) returns jsonb language sql immutable set search_path='' as $$
  select case p_route
    when 'createManualPayrollAddition' then jsonb_build_object(
      'routeId',p_route,'kind','BUSINESS_WRITE','authority','ACTIVE_SESSION','hashMode','CALLER',
      'commandName','payroll.manual_addition','keyArgument','p_idempotency_key')
    else private.operation_http_route_before_manual_payroll(p_route) end
$$;
revoke all on function private.operation_http_route(text),private.operation_http_route_before_manual_payroll(text)
  from public,anon,authenticated,service_role;
