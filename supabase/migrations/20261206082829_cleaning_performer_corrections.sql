-- #657. The preceding migration installs the immutable correction ledger and active-work transfer guards.
alter table public.payroll_adjustments
  add column performer_correction_id uuid references private.cleaning_performer_corrections(id),
  add column performer_source_adjustment_id uuid references public.payroll_adjustments(id);
-- Preserve all old source shapes including standalone #658 additions. Only
-- the two new kinds may omit the legacy source columns.
do $$ declare c record;
begin
  for c in select conname,pg_get_expr(conbin,conrelid) as expr from pg_constraint
    where conrelid='public.payroll_adjustments'::regclass and contype='c'
      and conname in ('payroll_adjustments_source_shape_check','payroll_adjustments_reason_kind_check',
        'payroll_adjustments_reason_code_check','payroll_adjustments_check','payroll_adjustments_check1')
      and (pg_get_expr(conbin,conrelid) like '%reason_code%'
        or pg_get_expr(conbin,conrelid) like '%num_nonnulls%')
  loop
    execute format('alter table public.payroll_adjustments drop constraint %I, add constraint %I check ((%s) or (performer_correction_id is not null and reason_code in (''performer_transfer_out'',''performer_transfer_in'')))',c.conname,c.conname,c.expr);
  end loop;
end $$;
alter table public.payroll_adjustments add constraint payroll_performer_source_shape check (
  (performer_correction_id is null and performer_source_adjustment_id is null
    and reason_code not in ('performer_transfer_out','performer_transfer_in'))
  or (performer_correction_id is not null and reason_code in ('performer_transfer_out','performer_transfer_in')
    and root_earning_id is not null and correction_of_earning_id is null and correction_of_adjustment_id is null
    and reversal_of_earning_id is null and reversal_of_adjustment_id is null and late_carried_earning_id is null)
);
create unique index performer_transfer_once_per_side on public.payroll_adjustments
  (performer_correction_id,root_earning_id,performer_source_adjustment_id,reason_code) nulls not distinct
  where performer_correction_id is not null;
create index performer_source_adjustment_lookup on public.payroll_adjustments(performer_source_adjustment_id)
  where performer_source_adjustment_id is not null;

create function private.performer_settlement_week(p_source date,p_previous uuid,p_new uuid) returns date
language plpgsql stable set search_path='' as $$
declare w date:=p_source;
begin
  while exists(select 1 from public.payroll_cycles c where c.maid_profile_id in (p_previous,p_new)
    and c.week_start=w and (c.status <> 'open' or c.offset_settled_at is not null or exists(
      select 1 from public.payroll_offset_settlements o where o.payroll_cycle_id=c.id))) loop
    w:=w+7;
  end loop;
  return w;
end $$;

create function private.assert_performer_amount_fits(p_week date,p_maid uuid,p_delta bigint)
returns void language plpgsql stable set search_path='' as $$
declare balance jsonb;
begin
  if p_delta=0 then return; end if;
  balance:=private.project_payroll_cycle_bounded(p_week,p_maid,1);
  if p_delta not between -2147483647 and 2147483647
    or (balance->>'adjustmentAmount')::bigint+p_delta not between -2147483647 and 2147483647
    or (balance->>'payableAmount')::bigint+p_delta not between -2147483647 and 2147483647 then
    raise exception using errcode='22003',message='INVALID_PAYROLL_AMOUNT'; end if;
end $$;

create function private.performer_pair(p_correction private.cleaning_performer_corrections,
  p_earning public.earnings,p_source uuid,p_previous uuid,p_new uuid,p_amount bigint,p_week date)
returns void language plpgsql set search_path='' as $$
declare side record; book_version bigint;
begin
  if p_amount=0 or p_previous=p_new then return; end if;
  for side in select * from (values (p_previous,-p_amount,'performer_transfer_out'),
    (p_new,p_amount,'performer_transfer_in')) s(maid,amount,kind) order by maid loop
    perform private.assert_performer_amount_fits(p_week,side.maid,side.amount);
    insert into public.payroll_adjustment_books(maid_profile_id,version) values(side.maid,1)
      on conflict(maid_profile_id) do update set version=public.payroll_adjustment_books.version+1,
        updated_at=clock_timestamp() returning version into book_version;
    insert into public.payroll_adjustments(maid_profile_id,book_version,amount,reason_code,root_earning_id,
      performer_correction_id,performer_source_adjustment_id,available_week_start,created_by)
    values(side.maid,book_version,side.amount,side.kind,p_earning.id,p_correction.id,p_source,p_week,p_correction.actor_id);
  end loop;
end $$;

-- Balance and provenance are checked on the stored pair, including transfer
-- of a later ordinary earning correction/reversal for the same submission.
create function private.check_performer_pair() returns trigger language plpgsql set search_path='' as $$
declare correction private.cleaning_performer_corrections; earning public.earnings;
  source public.payroll_adjustments; other public.payroll_adjustments;
begin
  select * into strict correction from private.cleaning_performer_corrections where id=new.performer_correction_id;
  select * into strict earning from public.earnings where id=new.root_earning_id;
  select * into other from public.payroll_adjustments x where x.performer_correction_id=correction.id
    and x.root_earning_id=earning.id and x.performer_source_adjustment_id is not distinct from new.performer_source_adjustment_id
    and x.reason_code<>new.reason_code;
  if new.performer_source_adjustment_id is not null then
    select * into strict source from public.payroll_adjustments where id=new.performer_source_adjustment_id;
    if source.root_earning_id is distinct from earning.id or source.performer_correction_id is not null
      or source.reason_code='late_earning_carry' then
      raise exception using errcode='23514',message='PERFORMER_SOURCE_MISMATCH'; end if;
  end if;
  if earning.submission_id is distinct from correction.submission_id or other.id is null or other.amount<>-new.amount
    or other.maid_profile_id=new.maid_profile_id or other.available_week_start<>new.available_week_start
    or new.created_by<>correction.actor_id or (new.reason_code='performer_transfer_in' and new.maid_profile_id<>correction.new_maid_id)
    or (new.reason_code='performer_transfer_out' and new.maid_profile_id not in (correction.previous_maid_id,earning.maid_profile_id))
  then raise exception using errcode='23514',message='PERFORMER_PAIR_MISMATCH'; end if;
  return null;
end $$;
create constraint trigger payroll_performer_pair_validate after insert on public.payroll_adjustments
  deferrable initially deferred for each row when (new.performer_correction_id is not null)
  execute function private.check_performer_pair();

-- Wrap the original validator by restricting its existing trigger to its
-- original non-transfer rows. Keep the separate standalone addition validator.
do $$ declare definition text; trigger_name text;
begin
  select tgname,pg_get_triggerdef(oid) into strict trigger_name,definition from pg_trigger
    where tgrelid='public.payroll_adjustments'::regclass and tgfoid='private.validate_payroll_adjustment()'::regprocedure;
  execute format('drop trigger %I on public.payroll_adjustments',trigger_name);
  if position(' WHEN (' in definition)>0 then
    definition:=replace(definition,' WHEN (',' WHEN (new.performer_correction_id is null AND ');
  else
    definition:=replace(definition,' EXECUTE FUNCTION ',' WHEN (new.performer_correction_id is null) EXECUTE FUNCTION ');
  end if;
  execute definition;
end $$;
create function private.protect_performer_pair() returns trigger language plpgsql set search_path='' as $$
begin
  if exists(select 1 from public.payroll_adjustments x where x.id in
    (new.correction_of_adjustment_id,new.reversal_of_adjustment_id) and x.performer_correction_id is not null) then
    raise exception using errcode='23514',message='PERFORMER_PAIR_IMMUTABLE'; end if;
  return new;
end $$;
create trigger payroll_adjustments_protect_performer_pair before insert on public.payroll_adjustments
  for each row when (new.correction_of_adjustment_id is not null or new.reversal_of_adjustment_id is not null)
  execute function private.protect_performer_pair();

create function private.performer_correction_plan(p_assignment uuid,p_submission uuid,p_maid uuid)
returns jsonb language plpgsql stable set search_path='' as $$
declare a public.cleaning_assignments; t public.cleaning_targets; x public.cleaning_attempts;
  s public.cleaning_submissions; e public.earnings; last_change private.cleaning_performer_corrections;
  previous uuid; source_week date; settlement_week date; adjustment_week date; amount bigint:=0;
  last_revision bigint; payment_stage text; basis jsonb;
begin
  if num_nonnulls(p_assignment,p_submission)<>1 or p_maid is null then
    raise exception using errcode='22023',message='INVALID_PERFORMER_SELECTION'; end if;
  if p_submission is not null then
    select q.* into x from public.cleaning_attempts q join public.cleaning_submissions original
      on original.cleaning_attempt_id=q.id where original.id=p_submission and original.status<>'superseded'
      and (exists(select 1 from private.submission_current_pointers p where p.submission_id=original.id)
        or (original.status in ('approved','rejected') and not exists(select 1 from private.submission_current_pointers p
          where p.cleaning_attempt_id=q.id)));
    select * into a from public.cleaning_assignments where id=x.assignment_id;
  else
    select * into a from public.cleaning_assignments where id=p_assignment;
    select * into x from public.cleaning_attempts where assignment_id=a.id
      order by attempt_number desc limit 1;
  end if;
  select * into t from public.cleaning_targets where id=a.cleaning_target_id;
  select q.* into s from public.cleaning_submissions q left join private.submission_current_pointers p
    on p.cleaning_attempt_id=q.cleaning_attempt_id where q.cleaning_attempt_id=x.id and q.status<>'superseded'
    and (p.submission_id=q.id or (p.submission_id is null and q.status in ('approved','rejected')))
    order by q.version desc limit 1;
  if a.id is null or t.id is null or (s.id is null and (not a.is_current or t.status='cancelled'
    or x.status in ('interrupted','superseded'))) then
    raise exception using errcode='P0002',message='PERFORMER_WORK_NOT_FOUND'; end if;
  if s.id is null and not private.performer_active_transfer_allowed(t,a,x) then
    raise exception using errcode='23514',message='PERFORMER_PREVIEW_STALE'; end if;
  if not exists(select 1 from public.profiles where id=p_maid and role='maid' and status='active') then
    raise exception using errcode='23514',message='PERFORMER_MAID_UNAVAILABLE'; end if;
  select * into last_change from private.cleaning_performer_corrections
    where submission_id=s.id order by revision desc limit 1;
  previous:=coalesce(last_change.new_maid_id,a.maid_profile_id);
  if previous=p_maid then raise exception using errcode='23514',message='PERFORMER_UNCHANGED'; end if;
  select * into e from public.earnings where submission_id=s.id;
  source_week:=date_trunc('week',coalesce(e.earned_on,(x.field_completed_at at time zone 'Asia/Seoul')::date,
    private.assignment_report_day(t,a),a.service_date)::timestamp)::date;
  if e.id is not null then
    select e.total_amount + coalesce(sum(j.amount) filter(where j.reason_code<>'late_earning_carry'
      and j.performer_correction_id is null),0),greatest(max(j.available_week_start),max(claim.week_start+7)
        filter(where claim.status<>'open' or claim.offset_settled_at is not null)) into amount,adjustment_week
      from public.payroll_adjustments j left join public.payroll_adjustment_items ai on ai.adjustment_id=j.id
      left join public.payroll_cycles claim on claim.id=ai.payroll_cycle_id where j.root_earning_id=e.id;
    -- Original earnings, late carries and incoming transfer legs can all be
    -- the source that was actually paid to the current holder.
    select claimed.status::text into payment_stage from (
      select c.status,c.week_start from public.payroll_items i join public.payroll_cycles c on c.id=i.payroll_cycle_id
        where i.earning_id=e.id and c.maid_profile_id=previous
      union all
      select c.status,c.week_start from public.payroll_adjustments j join public.payroll_adjustment_items ai on ai.adjustment_id=j.id
        join public.payroll_cycles c on c.id=ai.payroll_cycle_id where j.root_earning_id=e.id and j.maid_profile_id=previous
          and j.amount>0 and j.reason_code in ('performer_transfer_in','late_earning_carry')
    ) claimed order by claimed.week_start desc limit 1;
  end if;
  settlement_week:=private.performer_settlement_week(greatest(source_week,adjustment_week,last_change.settlement_week),previous,p_maid);
  perform private.assert_performer_amount_fits(settlement_week,previous,-amount);
  perform private.assert_performer_amount_fits(settlement_week,p_maid,amount);
  select coalesce(max(revision),0) into last_revision from private.cleaning_performer_corrections where cleaning_target_id=t.id;
  basis:=jsonb_build_array(a.revision,a.is_current,t.status,t.assignment_version,x.id,x.status,x.updated_at,
    s.version,s.status,e.id,e.total_amount,payment_stage,last_revision,(select coalesce(jsonb_agg(
      jsonb_build_array(b.maid_profile_id,b.version) order by b.maid_profile_id),'[]'::jsonb)
      from public.payroll_adjustment_books b where b.maid_profile_id in (previous,p_maid)));
  return jsonb_build_object('targetId',t.id,'assignmentId',a.id,'submissionId',s.id,'previousMaidProfileId',previous,
    'maidProfileId',p_maid,'sourceWeekStart',source_week,'settlementWeekStart',settlement_week,
    'previousDelta',-amount,'newDelta',amount,'stage',case when payment_stage='paid' then 'paid'
      when e.id is not null or s.status='approved' then 'approved' when s.status='rejected' then 'rejected'
      when s.id is not null then 'submitted' when x.status in ('field_completed','upload_pending') then 'field_completed'
      when x.status='in_progress' then 'in_progress' else 'unstarted' end,
    '_basis',basis,'_attemptId',x.id,'_revision',last_revision+1,'_earningId',e.id);
end $$;

create function private.performer_token_mac(p_payload text,p_actor uuid,p_session uuid)
returns text language sql stable strict set search_path='' as $$
  select encode(extensions.hmac(convert_to(jsonb_build_array('cleaning-performer-correction-v1',
    p_actor,p_session,p_payload)::text,'UTF8'),key_bytes,'sha256'),'hex') from private.room_import_signing_key where singleton
$$;

create function public.preview_cleaning_performer_correction(p_actor_profile_id uuid,p_session_id uuid,
  p_assignment_id uuid,p_submission_id uuid,p_maid_profile_id uuid,p_reason text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare plan jsonb; expiry timestamptz:=date_trunc('second',statement_timestamp())+interval '5 minutes'; payload text;
begin
  perform private.assert_attempt_actor_session(p_actor_profile_id,p_session_id,true);
  if p_reason is null or length(btrim(p_reason)) not between 1 and 200 or p_reason~'[[:cntrl:]]' then
    raise exception using errcode='22023',message='INVALID_PERFORMER_REASON'; end if;
  plan:=private.performer_correction_plan(p_assignment_id,p_submission_id,p_maid_profile_id);
  payload:=encode(convert_to(jsonb_build_object('a',p_assignment_id,'s',p_submission_id,'m',p_maid_profile_id,
    'r',btrim(p_reason),'x',extract(epoch from expiry)::bigint,'v',encode(extensions.digest(plan::text,'sha256'),'hex'))::text,'UTF8'),'hex');
  return (plan-array['_basis','_attemptId','_revision','_earningId']) ||jsonb_build_object('canConfirm',true,'expiresAt',expiry,
    'previewToken',payload||'.'||private.performer_token_mac(payload,p_actor_profile_id,p_session_id));
end $$;

insert into private.notification_event_catalog(event_family,category,source_entity_kind,recipient_capability,
  requires_action,push_eligible,resolver_kind,deep_link_kind,group_family,group_scope_kind) values
  ('payroll.performer_corrected','payroll_adjustment_recorded','performer_correction','maid.payroll_owner',
  false,true,'none','payrollProfile','payroll_adjustment_recorded','payrollProfile');
alter function private.notification_source_is_valid(text,uuid,uuid,text,uuid,uuid,uuid)
  rename to notification_source_before_performer;
create function private.notification_source_is_valid(p_event_family text,p_actor uuid,p_recipient uuid,p_source_id text,
  p_room uuid,p_cleaning_target uuid,p_deep_link_entity uuid) returns boolean
language plpgsql volatile security definer set search_path='' as $$
begin
  if p_event_family<>'payroll.performer_corrected' then return private.notification_source_before_performer(
    p_event_family,p_actor,p_recipient,p_source_id,p_room,p_cleaning_target,p_deep_link_entity); end if;
  return p_room is null and p_cleaning_target is null and p_deep_link_entity=p_recipient and exists(
    select 1 from private.cleaning_performer_corrections c where c.id::text=p_source_id and c.actor_id=p_actor
      and c.submission_id is not null and p_recipient in (c.previous_maid_id,c.new_maid_id));
end $$;

create function public.confirm_cleaning_performer_correction(p_actor_profile_id uuid,p_session_id uuid,
  p_preview_token text,p_idempotency_key text,p_request_hash text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare command_type constant text:='cleaning.performer_correction'; replay jsonb; payload text; request jsonb;
  plan jsonb; result jsonb; active_result jsonb; now_at timestamptz; recipient uuid;
  c private.cleaning_performer_corrections; e public.earnings;
begin
  perform private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  perform private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  replay:=private.replay_command(p_actor_profile_id,command_type,p_idempotency_key,p_request_hash);
  if replay is not null then return replay; end if;
  -- Assignment audit notification writers require typed mode. The completion
  -- receipt clears it and verifies delivery coverage in this transaction.
  perform set_config('app.notification_writer_mode','typed_v1',true);
  if p_preview_token is null or length(p_preview_token)>8192 or p_preview_token !~ '^[0-9a-f]+[.][0-9a-f]{64}$' then
    raise exception using errcode='22023',message='INVALID_PERFORMER_PREVIEW'; end if;
  payload:=split_part(p_preview_token,'.',1);
  if split_part(p_preview_token,'.',2) is distinct from private.performer_token_mac(payload,p_actor_profile_id,p_session_id) then
    raise exception using errcode='22023',message='INVALID_PERFORMER_PREVIEW'; end if;
  request:=convert_from(decode(payload,'hex'),'UTF8')::jsonb;
  plan:=private.performer_correction_plan((request->>'a')::uuid,(request->>'s')::uuid,(request->>'m')::uuid);
  perform 1 from public.cleaning_attempts where id=(plan->>'_attemptId')::uuid for update;
  perform 1 from public.cleaning_targets where id=(plan->>'targetId')::uuid for update;
  perform 1 from public.cleaning_assignments where id=(plan->>'assignmentId')::uuid for update;
  perform 1 from public.profiles where id in (p_actor_profile_id,(plan->>'previousMaidProfileId')::uuid,
    (plan->>'maidProfileId')::uuid) order by id for share;
  perform private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  now_at:=clock_timestamp();
  plan:=private.performer_correction_plan((request->>'a')::uuid,(request->>'s')::uuid,(request->>'m')::uuid);
  if now_at>=to_timestamp((request->>'x')::bigint) or request->>'v'<>encode(extensions.digest(plan::text,'sha256'),'hex') then
    raise exception using errcode='40001',message='PERFORMER_PREVIEW_STALE'; end if;
  insert into private.cleaning_performer_corrections(cleaning_target_id,assignment_id,attempt_id,submission_id,previous_maid_id,
    new_maid_id,actor_id,reason,revision,created_at,stage,source_week,settlement_week,previous_delta,new_delta)
  values((plan->>'targetId')::uuid,(plan->>'assignmentId')::uuid,(plan->>'_attemptId')::uuid,(plan->>'submissionId')::uuid,
    (plan->>'previousMaidProfileId')::uuid,(plan->>'maidProfileId')::uuid,p_actor_profile_id,request->>'r',
    (plan->>'_revision')::bigint,now_at,plan->>'stage',(plan->>'sourceWeekStart')::date,(plan->>'settlementWeekStart')::date,
    (plan->>'previousDelta')::bigint,(plan->>'newDelta')::bigint) returning * into c;
  if c.submission_id is null then
    active_result:=private.performer_transfer_active(c.cleaning_target_id,c.new_maid_id,c.actor_id,p_session_id,c.id,now_at);
  else
    select * into e from public.earnings where id=(plan->>'_earningId')::uuid;
    if e.id is not null then perform private.performer_pair(c,e,null,c.previous_maid_id,c.new_maid_id,c.new_delta,c.settlement_week); end if;
    perform private.end_pin_assignment_entitlement(c.assignment_id,'ASSIGNMENT_ENDED',now_at);
    foreach recipient in array array[c.previous_maid_id,c.new_maid_id] loop
      perform private.emit_notification_v1('payroll.performer_corrected',c.actor_id,recipient,'performer_correction',c.id::text,
        '청소 담당 변경','청소 담당자가 변경되었습니다. 주급 명세를 확인해 주세요.',null,null,recipient,now_at);
    end loop;
  end if;
  result:=(plan-array['_basis','_attemptId','_revision','_earningId']) ||jsonb_build_object(
    'correctionId',c.id,'operationalAssignmentId',active_result->'assignmentId');
  insert into public.audit_events(actor_profile_id,actor_display_name_snapshot,event_type,entity_type,entity_id,
    effective_at,reason_code,after_state,request_hash,idempotency_key)
  select p.id,p.display_name,'cleaning.performer_corrected','performer_correction',c.id,now_at,'PERFORMER_CORRECTION',
    result,p_request_hash,private.audit_command_key(p.id,command_type,p_idempotency_key)
  from public.profiles p where p.id=p_actor_profile_id;
  perform private.complete_command(p_actor_profile_id,command_type,p_idempotency_key,p_request_hash,c.id,result);
  return result;
end $$;

-- A submitted work item can change hands before a nonzero entitlement is
-- materialized. Allocate once when inspection creates the real earning.
create function private.allocate_corrected_earning() returns trigger language plpgsql set search_path='' as $$
declare c private.cleaning_performer_corrections; w date;
begin
  select * into c from private.cleaning_performer_corrections where submission_id=new.submission_id
    order by revision desc limit 1;
  if c.id is not null and new.maid_profile_id<>c.new_maid_id then
    w:=private.performer_settlement_week(greatest(date_trunc('week',new.earned_on::timestamp)::date,
      c.settlement_week),new.maid_profile_id,c.new_maid_id);
    perform private.performer_pair(c,new,null,new.maid_profile_id,c.new_maid_id,new.total_amount,w);
  end if;
  return null;
end $$;
create trigger earnings_allocate_corrected_performer after insert on public.earnings
  for each row execute function private.allocate_corrected_earning();

-- Existing commands insert the source adjustment and then advance its book.
-- Route the same delta to the current performer after that advance, so their
-- outer UPDATE cannot overwrite the version of either newly added leg.
create function private.allocate_corrected_source_adjustment() returns trigger language plpgsql set search_path='' as $$
declare source public.payroll_adjustments; e public.earnings; c private.cleaning_performer_corrections; w date;
begin
  select * into source from public.payroll_adjustments where maid_profile_id=new.maid_profile_id
    and book_version=new.version and reason_code in ('earning_correction','adjustment_correction',
      'earning_reversal','adjustment_reversal') and root_earning_id is not null;
  if source.id is null then return null; end if;
  select * into strict e from public.earnings where id=source.root_earning_id;
  select * into c from private.cleaning_performer_corrections where submission_id=e.submission_id
    order by revision desc limit 1;
  if c.id is not null and c.new_maid_id<>source.maid_profile_id then
    w:=private.performer_settlement_week(greatest(source.available_week_start,c.settlement_week),source.maid_profile_id,c.new_maid_id);
    perform private.performer_pair(c,e,source.id,source.maid_profile_id,c.new_maid_id,source.amount,w);
  end if;
  return null;
end $$;
create trigger payroll_route_future_performer_adjustment after update of version on public.payroll_adjustment_books
  for each row when (new.version<>old.version) execute function private.allocate_corrected_source_adjustment();

create function public.list_cleaning_performer_corrections(p_actor_profile_id uuid,p_session_id uuid,p_assignment_id uuid,
  p_submission_id uuid,p_before_revision bigint default null,p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.profiles; target uuid; result jsonb;
begin
  select * into actor from private.assert_attempt_actor_session(p_actor_profile_id,p_session_id,
    exists(select 1 from public.profiles p where p.id=p_actor_profile_id and p.role='admin'));
  if actor.role='developer' or actor.status<>'active' then
    raise exception using errcode='42501',message='PERFORMER_ACCESS_REQUIRED'; end if;
  if num_nonnulls(p_assignment_id,p_submission_id)<>1 or p_limit is null or p_limit not between 1 and 100
    or p_before_revision<=0 then raise exception using errcode='22023',message='INVALID_PERFORMER_SELECTION'; end if;
  if p_assignment_id is not null then
    select cleaning_target_id into target from public.cleaning_assignments where id=p_assignment_id;
  else
    select x.cleaning_target_id into target from public.cleaning_submissions s join public.cleaning_attempts x
      on x.id=s.cleaning_attempt_id where s.id=p_submission_id;
  end if;
  if target is null or (actor.role<>'admin' and not exists(select 1 from public.cleaning_assignments a
    where a.cleaning_target_id=target and a.notified_at is not null and a.maid_profile_id=actor.id)
    and not exists(select 1 from private.cleaning_performer_corrections c where c.cleaning_target_id=target
      and actor.id in (c.previous_maid_id,c.new_maid_id))) then
    raise exception using errcode='P0002',message='PERFORMER_WORK_NOT_FOUND'; end if;
  with page as materialized (select * from private.cleaning_performer_corrections c where c.cleaning_target_id=target
    and (actor.role='admin' or actor.id in (c.previous_maid_id,c.new_maid_id))
    and (p_before_revision is null or c.revision<p_before_revision) order by c.revision desc limit p_limit+1),
  visible as (select * from page order by revision desc limit p_limit),
  more as (select count(*)>p_limit has_more from page)
  select jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object(
    'correctionId',v.id,'targetId',v.cleaning_target_id,'assignmentId',v.assignment_id,'submissionId',v.submission_id,
    'previousMaidProfileId',v.previous_maid_id,'maidProfileId',v.new_maid_id,'sourceWeekStart',v.source_week,
    'settlementWeekStart',v.settlement_week,'previousDelta',v.previous_delta,'newDelta',v.new_delta,
    'stage',v.stage,'revision',v.revision,'reason',v.reason,'recordedAt',v.created_at,
    'postedPreviousDelta',posted.previous_amount,'postedNewDelta',posted.new_amount,'lastPostedWeekStart',posted.last_week)
    order by v.revision desc)
    from visible v cross join lateral (select
      coalesce(sum(j.amount) filter(where j.maid_profile_id=v.previous_maid_id),0) previous_amount,
      coalesce(sum(j.amount) filter(where j.maid_profile_id=v.new_maid_id),0) new_amount,
      max(j.available_week_start) last_week from public.payroll_adjustments j where j.performer_correction_id=v.id
    ) posted),'[]'::jsonb),'hasMore',has_more,'nextBeforeRevision',
    case when has_more then (select min(revision) from visible) end) into result from more;
  return result;
end $$;

create function private.performer_workflow_owner(p_attempt uuid,p_original uuid) returns uuid
language sql stable set search_path='' as $$
  select coalesce((select c.new_maid_id from private.cleaning_performer_corrections c
    join private.submission_current_pointers p on p.submission_id=c.submission_id
    where c.attempt_id=p_attempt and p.cleaning_attempt_id=p_attempt order by c.revision desc limit 1),p_original)
$$;

-- Report ownership on the actual earned-on week independently of the week in
-- which a balancing payment is possible. Earnings, penalties, manual pay,
-- and carry-forward payment rows remain distinct sources.
create function private.performer_accrual_amount(p_week date,p_maid uuid) returns bigint
language sql stable set search_path='' as $$
  with candidate as (
    select e.id,e.submission_id,e.maid_profile_id,e.total_amount from public.earnings e
      where e.maid_profile_id=p_maid and e.earned_on>=p_week and e.earned_on<p_week+7
    union all
    select e.id,e.submission_id,e.maid_profile_id,e.total_amount from (
      select distinct c.submission_id from private.cleaning_performer_corrections c
      where c.new_maid_id=p_maid and c.submission_id is not null
    ) incoming join public.earnings e on e.submission_id=incoming.submission_id
      where e.maid_profile_id<>p_maid and e.earned_on>=p_week and e.earned_on<p_week+7
  )
  select coalesce(sum(e.total_amount+coalesce((select sum(j.amount) from public.payroll_adjustments j
    where j.root_earning_id=e.id and j.performer_correction_id is null and j.reason_code<>'late_earning_carry'),0)),0)::bigint
  from candidate e where p_maid=coalesce((select c.new_maid_id from private.cleaning_performer_corrections c
    where c.submission_id=e.submission_id order by revision desc limit 1),e.maid_profile_id)
$$;

-- Apply narrow predicates to existing reads and preserve all upstream
-- auth, week bounds, cursors, metadata and financial snapshot logic.
do $$ declare entry record; definition text; target regprocedure;
begin
  for entry in select * from (values
    ('private.project_payroll_cycle_bounded(date,uuid,integer)',
      'where a.maid_profile_id=p_maid_profile_id and t.status',
      'where private.performer_workflow_owner(a.id,a.maid_profile_id)=p_maid_profile_id and t.status'),
    ('private.project_payroll_cycle_bounded(date,uuid,integer)',
      'from confirmed cross join summary',
      'from confirmed cross join summary cross join (select private.performer_accrual_amount(p_week_start,p_maid_profile_id) amount) performer'),
    ('private.project_payroll_cycle_bounded(date,uuid,integer)',
      '''accrualAmount'',confirmed.amount,',
      '''performerAccrualAmount'',performer.amount,''performerExpectedAmount'',performer.amount+summary.amount,''accrualAmount'',confirmed.amount,'),
    ('public.list_payroll_work_details_page(uuid,uuid,text,date,uuid,text,date,uuid,integer)',
      'where p_kind=''workflow'' and a.maid_profile_id=p_maid_profile_id',
      'where p_kind=''workflow'' and private.performer_workflow_owner(a.id,a.maid_profile_id)=p_maid_profile_id'),
    ('public.list_payroll_work_details_page(uuid,uuid,text,date,uuid,text,date,uuid,integer)',
      '''accrualAmount'',aggregate->''accrualAmount'',',
      '''performerAccrualAmount'',aggregate->''performerAccrualAmount'',''performerExpectedAmount'',aggregate->''performerExpectedAmount'',''accrualAmount'',aggregate->''accrualAmount'','),
    ('private.pin_assignment_binding_is_current(uuid,uuid,uuid)',
      'where a.id=p_assignment_id and a.maid_profile_id=p_maid_id',
      'where a.id=p_assignment_id and a.maid_profile_id=p_maid_id and not exists(select 1 from private.cleaning_performer_corrections c where c.assignment_id=a.id and c.submission_id is not null)'),
    ('private.submission_actor(uuid,uuid)',
      'if p.id is null or p.role',
      'if exists(select 1 from private.cleaning_performer_corrections c where c.attempt_id=a.id and c.submission_id is not null) or p.id is null or p.role'),
    ('private.validate_compensation_entitlement()',
      'or new.maid_profile_id is distinct from v_comp.assignee_maid_profile_id',
      'or (new.maid_profile_id is distinct from v_comp.assignee_maid_profile_id and not private.is_corrected_performer(v_target.id,v_attempt.assignment_id,new.maid_profile_id,v_attempt.assignment_revision))'),
    ('private.create_compensation_entitlement_earning(uuid,uuid,uuid,uuid,timestamp with time zone)',
      'v_comp.rework_cleaning_target_id,v_comp.assignee_maid_profile_id,v_attempt.id',
      'v_comp.rework_cleaning_target_id,v_attempt.maid_profile_id,v_attempt.id')
  ) as changes(signature,before_text,after_text) loop
    target:=entry.signature::regprocedure; definition:=pg_get_functiondef(target);
    if position(entry.before_text in definition)=0 then
      raise exception 'performer correction prerequisite changed: %',entry.signature; end if;
    execute replace(definition,entry.before_text,entry.after_text);
  end loop;
end $$;

alter function private.operation_http_route(text) rename to operation_http_route_before_performer;
create function private.operation_http_route(p_route text) returns jsonb language sql immutable set search_path='' as $$
  select case when p_route='confirmCleaningPerformerCorrection' then jsonb_build_object(
    'routeId',p_route,'kind','BUSINESS_WRITE','authority','ACTIVE_SESSION','hashMode','CALLER',
    'commandName','cleaning.performer_correction','keyArgument','p_idempotency_key')
    else private.operation_http_route_before_performer(p_route) end
$$;
revoke all on function private.performer_settlement_week(date,uuid,uuid),private.assert_performer_amount_fits(date,uuid,bigint),
  private.performer_pair(private.cleaning_performer_corrections,public.earnings,uuid,uuid,uuid,bigint,date),
  private.check_performer_pair(),private.protect_performer_pair(),private.performer_correction_plan(uuid,uuid,uuid),
  private.performer_token_mac(text,uuid,uuid),private.allocate_corrected_earning(),private.allocate_corrected_source_adjustment(),
  private.performer_workflow_owner(uuid,uuid),private.performer_accrual_amount(date,uuid),private.notification_source_is_valid(text,uuid,uuid,text,uuid,uuid,uuid),
  private.operation_http_route(text),private.operation_http_route_before_performer(text)
  from public,anon,authenticated,service_role;
revoke all on function public.preview_cleaning_performer_correction(uuid,uuid,uuid,uuid,uuid,text),
  public.confirm_cleaning_performer_correction(uuid,uuid,text,text,text),
  public.list_cleaning_performer_corrections(uuid,uuid,uuid,uuid,bigint,integer) from public,anon,authenticated,service_role;
grant execute on function public.preview_cleaning_performer_correction(uuid,uuid,uuid,uuid,uuid,text),
  public.confirm_cleaning_performer_correction(uuid,uuid,text,text,text),
  public.list_cleaning_performer_corrections(uuid,uuid,uuid,uuid,bigint,integer) to service_role;
