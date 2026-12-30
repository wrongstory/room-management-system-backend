-- #716. Only the new authenticated submit entry point completes a first
-- ordinary submission. No backfill of pending work or settled earnings.
create table private.submission_completions (
  submission_id uuid primary key references public.cleaning_submissions(id),
  completed_at timestamptz not null
);
create table private.submission_bonus_decisions (
  submission_id uuid primary key references private.submission_completions(submission_id),
  amount integer not null check (amount >= 0),
  revision bigint not null check (revision > 0),
  decided_by uuid not null references public.profiles(id),
  decided_at timestamptz not null
);
create index submission_bonus_decisions_actor_idx on private.submission_bonus_decisions(decided_by);
alter table private.submission_completions enable row level security;
alter table private.submission_bonus_decisions enable row level security;
revoke all on private.submission_completions, private.submission_bonus_decisions
  from public,anon,authenticated,service_role;
create trigger submission_completions_immutable before update or delete on private.submission_completions
  for each row execute function private.prevent_append_only_mutation();
create trigger submission_bonus_decisions_immutable before update or delete on private.submission_bonus_decisions
  for each row execute function private.prevent_append_only_mutation();

-- An automatic completion is a terminal proof for readiness, complaints
-- and photo retention. Never attribute a fictitious review to a staff member.
alter table public.inspection_decisions alter column decided_by drop not null,
  add constraint inspection_decision_actor_kind check (
    (decided_by is not null and reason_code is distinct from 'FINAL_SUBMISSION')
    or (decided_by is null and reason_code is not distinct from 'FINAL_SUBMISSION'
        and decision='approved' and bomb_room_decision is null and reason_detail is null)
  );

alter function private.operation_http_route(text) rename to operation_http_route_before_submission_pay;
create function private.operation_http_route(p_route text) returns jsonb
language sql immutable set search_path='' as $$
  select case when p_route in ('reviseCompletedCleaning','adjustCleaningSubmissionPay') then
    jsonb_build_object('routeId',p_route,'kind','BUSINESS_WRITE','authority','ACTIVE_SESSION',
      'hashMode','CALLER','keyArgument','p_idempotency_key','commandName',
      case p_route when 'reviseCompletedCleaning' then 'cleaning.revise_completed'
        else 'cleaning.submission_pay_adjustment' end)
    else private.operation_http_route_before_submission_pay(p_route) end
$$;
revoke all on function private.operation_http_route(text),private.operation_http_route_before_submission_pay(text)
  from public,anon,authenticated,service_role;

-- A correction is a new immutable description of completed work. The original
-- submission and its inspection, payout basis and room state never move.
create table private.cleaning_revisions (
  submission_id uuid not null references private.submission_completions(submission_id),
  revision bigint not null check (revision >= 2),
  edited_by uuid not null references public.profiles(id),
  edited_at timestamptz not null,
  changes jsonb not null check (jsonb_typeof(changes) = 'object'),
  primary key (submission_id, revision)
);
create index cleaning_revisions_actor_idx on private.cleaning_revisions(edited_by);
create table private.cleaning_revision_photos (
  submission_id uuid not null,
  revision bigint not null,
  photo_version_id uuid not null references private.attempt_photo_versions(id),
  display_order integer not null check (display_order between 1 and 40),
  primary key (submission_id, revision, photo_version_id),
  unique (submission_id, revision, display_order),
  foreign key (submission_id, revision) references private.cleaning_revisions(submission_id, revision)
);
create index cleaning_revision_photos_source_idx on private.cleaning_revision_photos(photo_version_id);
alter table private.cleaning_revisions enable row level security;
alter table private.cleaning_revision_photos enable row level security;
revoke all on private.cleaning_revisions, private.cleaning_revision_photos from public,anon,authenticated,service_role;
create trigger cleaning_revisions_immutable before update or delete on private.cleaning_revisions
  for each row execute function private.prevent_append_only_mutation();
create trigger cleaning_revision_photos_immutable before update or delete on private.cleaning_revision_photos
  for each row execute function private.prevent_append_only_mutation();

create function private.cleaning_revision_deadline(p_submitted_at timestamptz)
returns timestamptz language sql immutable strict set search_path='' as $$
  select ((p_submitted_at at time zone 'Asia/Seoul')::date + 1)::timestamp at time zone 'Asia/Seoul'
$$;

-- Both the read projection and every write use this predicate. The original
-- field completion is the cutoff for later actual stays, even on late upload.
create function private.cleaning_revision_state_at(p_submission_id uuid,p_actor_profile_id uuid,p_at timestamptz)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object(
    'revision',coalesce(r.revision,1),
    'editableUntil',private.cleaning_revision_deadline(s.submitted_at),
    'bombReported',case when r.revision is null then s.bomb_room_snapshot is not null
      else r.changes->'bombReport'<>'null'::jsonb end,
    'canEdit',coalesce(
      s.submitted_by=p_actor_profile_id and a.maid_profile_id=p_actor_profile_id
      and s.status='approved' and a.status='approved' and t.status='approved'
      and a.field_completed_at is not null and p_at>=s.submitted_at and p_at<private.cleaning_revision_deadline(s.submitted_at)
      and exists(select 1 from public.profiles p where p.id=p_actor_profile_id
        and p.status='active' and p.role='maid' and not p.must_change_password)
      and exists(select 1 from private.submission_current_pointers ptr
        where ptr.cleaning_attempt_id=a.id and ptr.submission_id=s.id)
      and exists(select 1 from public.cleaning_assignments ass
        where ass.id=a.assignment_id and ass.cleaning_target_id=t.id and ass.maid_profile_id=p_actor_profile_id
          and ass.is_current and ass.notified_at is not null and ass.ended_at is null
          and ass.revision=a.assignment_revision and t.assignment_version=ass.revision)
      and not exists(select 1 from private.cleaning_performer_corrections pc
        where pc.attempt_id=a.id and pc.submission_id is not null)
      and not exists(select 1 from public.room_occupancy_events e where e.room_id=t.room_id
        and e.effective_at>=a.field_completed_at and e.effective_at<=p_at
        and (e.event_type in ('scheduled_check_in','occupancy_resumed')
          or e.after_state->>'occupied'='true'))
      and not exists(select 1 from private.stay_room_segments seg
        join private.reservation_stays st on st.id=seg.stay_id
        where seg.room_id=t.room_id and seg.retired_at is null and st.actual_check_in_at is not null
          and greatest(seg.starts_at,st.actual_check_in_at) between a.field_completed_at and p_at
          and (seg.ends_at is null or seg.ends_at>st.actual_check_in_at)
          and (st.actual_checkout_at is null or st.actual_checkout_at>seg.starts_at)),false))
  from private.submission_completions c
  join public.cleaning_submissions s on s.id=c.submission_id
  join public.cleaning_attempts a on a.id=s.cleaning_attempt_id
  join public.cleaning_targets t on t.id=a.cleaning_target_id
  left join lateral (select rev.revision,rev.changes from private.cleaning_revisions rev
    where rev.submission_id=s.id order by rev.revision desc limit 1) r on true
  where c.submission_id=p_submission_id
$$;
create function private.cleaning_revision_state(p_submission_id uuid,p_actor_profile_id uuid)
returns jsonb language sql stable set search_path='' as $$
  select private.cleaning_revision_state_at(p_submission_id,p_actor_profile_id,clock_timestamp())
$$;

-- Version one continues to use get_cleaning_history_submission's frozen
-- bindings. Resolve retention at read time, including for past revisions.
create function private.cleaning_revision_detail_at(p_submission_id uuid,p_revision bigint)
returns jsonb language sql stable set search_path='' as $$
  select coalesce((select jsonb_build_object(
    'candleCount',r.changes->'candleCount','roomIssues',r.changes->'roomIssues',
    'bombReport',r.changes->'bombReport','photoCount',jsonb_array_length(media.photos),'photos',media.photos)
    from private.cleaning_revisions r
    cross join lateral (
      select jsonb_agg(jsonb_build_object('photoId',p.id,'slotKey',slot.slot_key,
        'label',slot.slot_snapshot->>'label','expiresAt',ret.expires_at,
        'mediaAvailability',case when ret.media_availability='purged' then 'purged'
          when ret.expires_at<=clock_timestamp() then 'expired' else coalesce(ret.media_availability,'unavailable') end)
        order by b.display_order) photos
      from private.cleaning_revision_photos b
      join private.attempt_photo_versions p on p.id=b.photo_version_id
      join private.target_photo_slot_snapshots slot on slot.id=p.target_photo_slot_id
      left join private.photo_upload_acceptances acc on acc.photo_version_id=p.id
      left join private.photo_retention_records ret on ret.object_id=acc.object_id
      where b.submission_id=r.submission_id and b.revision=r.revision
    ) media
    where r.submission_id=p_submission_id and (p_revision is null or r.revision=p_revision)
    order by r.revision desc limit 1),'{}'::jsonb)
$$;
create function private.cleaning_revision_detail(p_submission_id uuid)
returns jsonb language sql stable set search_path='' as $$
  select private.cleaning_revision_detail_at(p_submission_id,null)
$$;

-- Retain the existing capability checks for all other actions. Only the
-- verified photo path is reopened for an eligible completed job.
alter function private.assert_photo_model_actor(uuid,uuid,text) rename to assert_photo_model_actor_before_revisions;
create function private.assert_photo_model_actor(p_actor uuid,p_attempt uuid,p_action text)
returns public.cleaning_attempts language plpgsql set search_path='' as $$
declare a public.cleaning_attempts; sid uuid;
begin
  if p_action in ('upload_evidence','validate_evidence') then
    perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
    select ptr.submission_id into sid from private.submission_current_pointers ptr
      join private.submission_completions c on c.submission_id=ptr.submission_id
      where ptr.cleaning_attempt_id=p_attempt;
    if sid is not null then
      perform 1 from public.profiles where id=p_actor for no key update;
      select * into a from public.cleaning_attempts where id=p_attempt for update;
      if (private.cleaning_revision_state(sid,p_actor)->>'canEdit')::boolean is not true then
        raise exception using errcode='42501',message='PHOTO_ACCESS_REQUIRED';
      end if;
      return a;
    end if;
  end if;
  return private.assert_photo_model_actor_before_revisions(p_actor,p_attempt,p_action);
end $$;

-- Even an abandoned edit must not leave new uploads with an indefinite
-- attempt hold. The existing completed decision supplies the same 168h clock.
create function private.anchor_cleaning_revision_upload()
returns trigger language plpgsql security definer set search_path='' as $$
declare sid uuid; owner_id uuid; aid uuid;
begin
  select c.submission_id,s.submitted_by,s.cleaning_attempt_id into sid,owner_id,aid
    from private.attempt_photo_versions v
    join private.submission_current_pointers ptr on ptr.cleaning_attempt_id=v.cleaning_attempt_id
    join private.submission_completions c on c.submission_id=ptr.submission_id
    join public.cleaning_submissions s on s.id=c.submission_id
    where v.id=new.photo_version_id;
  if sid is null then return new; end if;
  if (private.cleaning_revision_state(sid,owner_id)->>'canEdit')::boolean is not true then
    raise exception using errcode='42501',message='PHOTO_ACCESS_REQUIRED';
  end if;
  update private.photo_retention_links set active=false,retired_at=clock_timestamp()
    where object_id=new.object_id and policy_kind='cleaning_submission'
      and domain_kind='cleaning_attempt' and domain_id=aid and active;
  perform private.attach_photo_retention_link(new.object_id,'cleaning_submission','cleaning_submission',sid,owner_id);
  return new;
end $$;
create trigger zzz_cleaning_revision_upload after insert on private.photo_upload_acceptances
  for each row execute function private.anchor_cleaning_revision_upload();

-- Produce the exact, ordered binding set. Reject a photo used twice, including
-- across different reports; never infer a photo's category from client input.
create function private.cleaning_revision_media(p_changes jsonb)
returns table(photo_id uuid,slot_key text,display_order integer)
language plpgsql stable set search_path='' as $$
declare item jsonb; evidence jsonb; slot text; position_no integer:=0;
  seen uuid[]:=array[]::uuid[]; issue_count integer:=0;
begin
  if jsonb_typeof(p_changes) is distinct from 'object'
    or jsonb_typeof(p_changes->'photoIds') is distinct from 'array'
    or jsonb_typeof(p_changes->'roomIssues') is distinct from 'array'
    or jsonb_typeof(p_changes->'candleCount') is distinct from 'number'
    or not (p_changes ? 'bombReport') then
    raise exception using errcode='22023',message='INVALID_CLEANING_REVISION';
  end if;
  if (p_changes-array['photoIds','candleCount','roomIssues','bombReport'])<>'{}'::jsonb
    or jsonb_array_length(p_changes->'photoIds') not between 1 and 20
    or jsonb_array_length(p_changes->'roomIssues')>10
    or (p_changes->>'candleCount') !~ '^[0-9]{1,10}$'
    or (p_changes->>'candleCount')::numeric>2147483647 then
    raise exception using errcode='22023',message='INVALID_CLEANING_REVISION';
  end if;
  for slot,item in
    select 'cleaning-proof',jsonb_build_object('evidencePhotoIds',p_changes->'photoIds')
    union all select 'issue-proof',value from jsonb_array_elements(p_changes->'roomIssues')
    union all select 'bomb-proof',p_changes->'bombReport' where p_changes->'bombReport'<>'null'::jsonb
  loop
    if jsonb_typeof(item) is distinct from 'object'
      or jsonb_typeof(item->'evidencePhotoIds') is distinct from 'array' then
      raise exception using errcode='22023',message='INVALID_CLEANING_REVISION';
    end if;
    if slot<>'cleaning-proof' and (
      (item-array['memo','evidencePhotoIds'])<>'{}'::jsonb
      or jsonb_typeof(item->'memo') is distinct from 'string'
      or length(item->>'memo') not between 1 and 500 or item->>'memo' !~ '[^[:space:]]'
      or translate(item->>'memo',E'\r\n\t','') ~ '[[:cntrl:]]') then
      raise exception using errcode='22023',message='INVALID_CLEANING_REVISION';
    end if;
    if slot='issue-proof' then issue_count:=issue_count+jsonb_array_length(item->'evidencePhotoIds'); end if;
    if issue_count>10 or (slot='bomb-proof' and jsonb_array_length(item->'evidencePhotoIds') not between 1 and 10) then
      raise exception using errcode='22023',message='INVALID_CLEANING_REVISION';
    end if;
    for evidence in select value from jsonb_array_elements(item->'evidencePhotoIds') loop
      if jsonb_typeof(evidence)<>'string'
        or evidence#>>'{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception using errcode='22023',message='INVALID_CLEANING_REVISION';
      end if;
      photo_id:=(evidence#>>'{}')::uuid;
      if photo_id=any(seen) then raise exception using errcode='22023',message='INVALID_CLEANING_REVISION'; end if;
      seen:=array_append(seen,photo_id);
      position_no:=position_no+1;
      slot_key:=slot;
      display_order:=position_no;
      return next;
    end loop;
  end loop;
end $$;

create function public.revise_completed_cleaning(
  p_actor_profile_id uuid,p_session_id uuid,p_submission_id uuid,p_expected_revision bigint,
  p_changes jsonb,p_idempotency_key text,p_request_hash text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  command_type constant text:='cleaning.revise_completed';
  actor public.profiles; submission public.cleaning_submissions; target_id uuid;
  replay jsonb; state jsonb; result jsonb; next_revision bigint; edited_at timestamptz;
  session_deadline timestamptz; requested integer; bound integer;
begin
  replay:=private.replay_command(p_actor_profile_id,command_type,p_idempotency_key,p_request_hash);
  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  select * into actor from public.profiles where id=p_actor_profile_id and status='active'
    and role='maid' and not must_change_password for no key update;
  if actor.id is null then raise exception using errcode='42501',message='CLEANING_REVISION_ACCESS_REQUIRED'; end if;
  select not_after into session_deadline from auth.sessions
    where id=p_session_id and user_id=actor.auth_user_id for share;
  if not found or session_deadline<=clock_timestamp() then
    raise exception using errcode='42501',message='SESSION_REVOKED'; end if;
  select s.* into submission from public.cleaning_submissions s
    join private.submission_completions c on c.submission_id=s.id
    join public.cleaning_attempts a on a.id=s.cleaning_attempt_id
    where s.id=p_submission_id and s.submitted_by=actor.id and a.maid_profile_id=actor.id
    for update of a,s;
  if submission.id is null then
    raise exception using errcode='42501',message='CLEANING_REVISION_ACCESS_REQUIRED'; end if;
  if session_deadline<=clock_timestamp() then
    raise exception using errcode='42501',message='SESSION_REVOKED'; end if;
  if replay is not null then
    -- Replaying a successful request does not reopen the editing window.
    return replay||jsonb_build_object('canEdit',private.cleaning_revision_state(submission.id,actor.id)->'canEdit');
  end if;
  state:=private.cleaning_revision_state(submission.id,actor.id);
  if (state->>'canEdit')::boolean is not true then
    raise exception using errcode='55000',message='CLEANING_REVISION_CLOSED'; end if;
  if p_expected_revision is distinct from (state->>'revision')::bigint then
    raise exception using errcode='40001',message='SUBMISSION_VERSION_CONFLICT'; end if;
  if jsonb_typeof(p_changes) is distinct from 'object' then
    raise exception using errcode='22023',message='INVALID_CLEANING_REVISION'; end if;
  select cleaning_target_id into strict target_id from public.cleaning_attempts where id=submission.cleaning_attempt_id;
  next_revision:=p_expected_revision+1;
  edited_at:=clock_timestamp();
  insert into private.cleaning_revisions(submission_id,revision,edited_by,edited_at,changes)
    values(submission.id,next_revision,actor.id,edited_at,p_changes);
  -- A replaced photograph may still belong to a previous saved revision.
  -- Exclude discarded drafts and photos from other attempts, even on the same room.
  with selected as materialized (select * from private.cleaning_revision_media(p_changes)),
  saved as (
    insert into private.cleaning_revision_photos(submission_id,revision,photo_version_id,display_order)
    select submission.id,next_revision,v.id,m.display_order from selected m
    join private.attempt_photo_versions v on v.id=m.photo_id and v.cleaning_attempt_id=submission.cleaning_attempt_id
    join private.photo_upload_acceptances accept on accept.photo_version_id=v.id
    join private.photo_upload_states upload on upload.operation_id=accept.operation_id and upload.status='accepted'
    join private.photo_retention_records ret on ret.object_id=accept.object_id and ret.photo_version_id=v.id
      and ret.performer_maid_profile_id=actor.id
    join private.target_photo_slot_snapshots slot on slot.id=v.target_photo_slot_id and slot.cleaning_target_id=target_id
      and (slot.slot_key=m.slot_key or (m.slot_key='cleaning-proof' and slot.slot_key not in ('issue-proof','bomb-proof')))
    where private.photo_media_usable(v.id,edited_at) and (
      exists(select 1 from private.submission_photo_bindings b where b.submission_id=submission.id and b.photo_version_id=v.id)
      or exists(select 1 from private.cleaning_revision_photos b where b.submission_id=submission.id and b.photo_version_id=v.id)
      or exists(select 1 from private.attempt_photo_current current_photo
        where current_photo.cleaning_attempt_id=v.cleaning_attempt_id and current_photo.photo_version_id=v.id)
      or exists(select 1 from private.attempt_photo_collection_items i where i.cleaning_attempt_id=v.cleaning_attempt_id
        and i.active and i.photo_version_id=v.id))
    returning photo_version_id
  )
  select (select count(*) from selected),(select count(*) from saved) into requested,bound;
  if requested=0 or requested<>bound then
    raise exception using errcode='55000',message='PHOTO_EVIDENCE_INCOMPLETE'; end if;
  -- A pre-flat template can have several different mandatory sections.
  -- Replacing an old proof must not turn one required image into two.
  if exists(
    select 1 from private.target_photo_slot_snapshots slot
    left join (
      select v.target_photo_slot_id,count(*) n from private.cleaning_revision_photos b
      join private.attempt_photo_versions v on v.id=b.photo_version_id
      where b.submission_id=submission.id and b.revision=next_revision group by v.target_photo_slot_id
    ) selected on selected.target_photo_slot_id=slot.id
    where slot.cleaning_target_id=target_id and (coalesce(selected.n,0)<case when slot.required then 1 else 0 end
      or selected.n>private.photo_slot_max_photos(slot.id,target_id))
  ) then raise exception using errcode='55000',message='PHOTO_EVIDENCE_INCOMPLETE'; end if;

  -- Only the historical candle count changes. Physical inventory and existing
  -- room incidents have their own verification, resolution and retention paths.
  insert into public.audit_events(event_type,entity_type,entity_id,actor_profile_id,actor_display_name_snapshot,
    effective_at,after_state,idempotency_key)
  values('cleaning.completed_revised','cleaning_submission',submission.id,actor.id,actor.display_name,edited_at,
    jsonb_build_object('revision',next_revision,'photoCount',bound),
    private.audit_command_key(actor.id,command_type,p_idempotency_key));
  result:=private.cleaning_revision_state(submission.id,actor.id)||jsonb_build_object('submissionId',submission.id);
  perform private.complete_command(actor.id,command_type,p_idempotency_key,p_request_hash,submission.id,result);
  if session_deadline<=clock_timestamp() then
    raise exception using errcode='42501',message='SESSION_REVOKED'; end if;
  if clock_timestamp()>=private.cleaning_revision_deadline(submission.submitted_at) then
    raise exception using errcode='55000',message='CLEANING_REVISION_CLOSED'; end if;
  return result;
end $$;

revoke all on function private.cleaning_revision_deadline(timestamptz),
  private.cleaning_revision_state_at(uuid,uuid,timestamptz),
  private.cleaning_revision_state(uuid,uuid),private.cleaning_revision_detail_at(uuid,bigint),
  private.cleaning_revision_detail(uuid),private.assert_photo_model_actor(uuid,uuid,text),
  private.anchor_cleaning_revision_upload(),private.cleaning_revision_media(jsonb),
  public.revise_completed_cleaning(uuid,uuid,uuid,bigint,jsonb,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.revise_completed_cleaning(uuid,uuid,uuid,bigint,jsonb,text,text) to service_role;

-- Keep the operator's reason on a restricted ledger. A declined bonus has no
-- money movement. All other decisions reference a signed payroll correction.
create table private.submission_pay_adjustments (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.cleaning_submissions(id),
  revision bigint not null check (revision > 0),
  pay_revision bigint not null check (pay_revision > 0),
  kind text not null check (kind in ('total','bomb_bonus')),
  previous_amount integer not null check (previous_amount >= 0),
  current_amount integer not null check (current_amount >= 0),
  adjustment_id uuid unique references public.payroll_adjustments(id),
  reason text not null check (length(btrim(reason)) between 1 and 200 and reason !~ '[[:cntrl:]]'),
  decided_by uuid not null references public.profiles(id),
  decided_at timestamptz not null default clock_timestamp(),
  unique (submission_id,pay_revision),
  check ((adjustment_id is null) = (previous_amount = current_amount)),
  check ((kind='total' and adjustment_id is not null)
      or (kind='bomb_bonus' and current_amount >= previous_amount))
);
create index submission_pay_actor_idx on private.submission_pay_adjustments(decided_by,decided_at);
create unique index submission_pay_bonus_once on private.submission_pay_adjustments(submission_id)
  where kind='bomb_bonus';
alter table private.submission_pay_adjustments enable row level security;
revoke all on private.submission_pay_adjustments from public,anon,authenticated,service_role;
create trigger submission_pay_append_only before update or delete on private.submission_pay_adjustments
  for each row execute function private.prevent_payroll_ledger_mutation();

-- Match performer_accrual_amount. Transfers move an entitlement between
-- people and late carries move it between weeks. Neither changes its value.
-- Count each independent money/ownership change, even a change back to the
-- original amount or owner. A zero bonus decision has no adjustment row.
create function private.cleaning_submission_pay_state(p_submission_id uuid)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  state jsonb;
begin
  select jsonb_build_object(
    -- Legacy manual corrections may exceed the nonnegative edit range.
    -- Keep history readable and route such cases to the existing ledger.
    'currentAmount',case when e.total_amount+coalesce(changes.delta,0) between 0 and 2147483647
      then e.total_amount+coalesce(changes.delta,0) end,
    'payRevision',changes.revisions
      + (select count(*) from private.cleaning_performer_corrections c where c.submission_id=s.id)
      + case when bonus.amount=0 then 1 else 0 end,
    'bonusStatus',case
      when bonus.amount=0 then 'declined'
      when bonus.amount>0 then 'confirmed'
      when completion.submission_id is not null then
        case when (private.cleaning_revision_state(s.id,s.submitted_by)->>'bombReported')::boolean
          then 'pending' else 'none' end
      when e.bomb_room_decision_id is not null then 'confirmed'
      when legacy.decision='rejected' then 'declined'
      else 'none' end,
    'bonusAmount',coalesce(bonus.amount,
      case when e.bomb_room_decision_id is not null then e.bomb_room_bonus
           when legacy.decision='rejected' then 0 end)
  ) into state
  from public.cleaning_submissions s
  left join public.earnings e on e.submission_id=s.id and e.earning_entitlement_id=s.id
  left join private.submission_completions completion on completion.submission_id=s.id
  left join private.submission_bonus_decisions bonus on bonus.submission_id=s.id
  left join private.bomb_room_decisions legacy on legacy.submission_id=s.id
  cross join lateral (
    select sum(j.amount) as delta,count(*) as revisions
    from public.payroll_adjustments j
    where j.root_earning_id=e.id and j.performer_correction_id is null and j.reason_code<>'late_earning_carry'
  ) changes
  where s.id=p_submission_id;
  return state;
end $$;
revoke all on function private.cleaning_submission_pay_state(uuid) from public,anon,authenticated,service_role;

-- This helper runs inside the already session-checked detail read. Keep the
-- operator's text out of the maid projection and the generic audit record.
create function private.cleaning_submission_pay_history(p_submission_id uuid,p_actor_profile_id uuid)
returns jsonb language sql stable set search_path='' as $$
  select case when exists(select 1 from public.profiles p where p.id=p_actor_profile_id
      and p.role='admin' and p.status='active' and not p.must_change_password)
    then coalesce((select jsonb_agg(jsonb_build_object(
      'kind',entry.kind,'revision',entry.revision,'payRevision',entry.pay_revision,
      'previousAmount',entry.previous_amount,'currentAmount',entry.current_amount,
      'reason',entry.reason,'decidedBy',entry.decided_by,'decidedAt',entry.decided_at
    ) order by entry.pay_revision desc)
    from (select * from private.submission_pay_adjustments
      where submission_id=p_submission_id order by pay_revision desc limit 50) entry),'[]'::jsonb)
  end
$$;
revoke all on function private.cleaning_submission_pay_history(uuid,uuid) from public,anon,authenticated,service_role;

create function public.adjust_cleaning_submission_pay(
  p_actor_profile_id uuid,p_session_id uuid,p_submission_id uuid,p_expected_revision bigint,
  p_expected_amount integer,p_expected_pay_revision bigint,p_kind text,p_amount integer,
  p_reason text,p_idempotency_key text,p_request_hash text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  command constant text:='cleaning.submission_pay_adjustment';
  event_id uuid:=gen_random_uuid();
  actor public.profiles;
  original public.earnings;
  current_revision bigint;
  new_policy boolean;
  normalized_reason text:=btrim(p_reason);
  before_pay jsonb;
  after_pay jsonb;
  prior_amount bigint;
  new_amount bigint;
  delta integer;
  book_version bigint;
  adjustment jsonb;
  adjustment_id uuid;
  settlement_week date;
  response jsonb;
begin
  perform private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
    or p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$'
    or p_submission_id is null or p_expected_revision is null or p_expected_revision<1
    or p_expected_amount is null or p_expected_amount<0
    or p_expected_pay_revision is null or p_expected_pay_revision<0
    or p_kind is null or p_kind not in ('total','bomb_bonus') or p_amount is null or p_amount<0
    or normalized_reason is null or length(normalized_reason) not between 1 and 200 or normalized_reason ~ '[[:cntrl:]]' then
    raise exception using errcode='22023',message='INVALID_CLEANING_PAY_QUERY';
  end if;
  -- Use the existing receipt -> reservation/payroll fence -> profile -> live
  -- session order. Validate after waiting, including on an idempotent replay.
  perform pg_advisory_xact_lock(hashtextextended(p_actor_profile_id::text||':'||command||':'||p_idempotency_key,0));
  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  select * into actor from public.profiles where id=p_actor_profile_id for no key update;
  perform 1 from auth.sessions where id=p_session_id and user_id=actor.auth_user_id for share;
  perform private.assert_attempt_actor_session_fresh(p_actor_profile_id,p_session_id,true);
  response:=private.replay_command(actor.id,command,p_idempotency_key,p_request_hash);
  if response is not null then
    if not exists (
      select 1 from private.submission_pay_adjustments entry
      where entry.submission_id=p_submission_id and entry.pay_revision=p_expected_pay_revision+1
        and entry.revision=p_expected_revision and entry.previous_amount=p_expected_amount
        and entry.kind=p_kind and entry.reason=normalized_reason and entry.decided_by=actor.id
        and case when p_kind='total' then entry.current_amount else entry.current_amount-entry.previous_amount end=p_amount
        and entry.id=(select receipt.entity_id from private.command_executions receipt
          where receipt.actor_profile_id=actor.id and receipt.command_type=command and receipt.idempotency_key=p_idempotency_key)
    ) then raise exception using errcode='23505',message='IDEMPOTENCY_KEY_REUSED'; end if;
    return response;
  end if;

  -- Only the original approved paid submission qualifies. In particular,
  -- #686 recoveries are credited against another submission's entitlement.
  select e.* into original
  from public.cleaning_submissions s
  join public.cleaning_attempts a on a.id=s.cleaning_attempt_id
  join public.cleaning_targets t on t.id=a.cleaning_target_id
  join public.inspection_decisions d on d.submission_id=s.id and d.decision='approved'
  join public.earnings e on e.submission_id=s.id and e.earning_entitlement_id=s.id
  where s.id=p_submission_id and s.status='approved'
    and t.source not in ('inspection_reclean','post_approval_complaint_reclean')
    and a.maid_profile_id=e.maid_profile_id and s.submitted_by=e.maid_profile_id
  for update of s;
  if not found then
    raise exception using errcode='P0002',message='CLEANING_PAY_SOURCE_NOT_FOUND';
  end if;
  select completion.submission_id is not null,
    case when completion.submission_id is not null then
      (private.cleaning_revision_state(s.id,actor.id)->>'revision')::bigint
      else coalesce(pointer.revision,s.version) end
    into new_policy,current_revision
    from public.cleaning_submissions s
    left join private.submission_completions completion on completion.submission_id=s.id
    left join private.submission_current_pointers pointer on pointer.cleaning_attempt_id=s.cleaning_attempt_id
    where s.id=p_submission_id and (pointer.submission_id is null or pointer.submission_id=s.id);
  before_pay:=private.cleaning_submission_pay_state(p_submission_id);
  prior_amount:=(before_pay->>'currentAmount')::bigint;
  if current_revision is distinct from p_expected_revision
    or prior_amount is distinct from p_expected_amount
    or (before_pay->>'payRevision')::bigint is distinct from p_expected_pay_revision then
    raise exception using errcode='40001',message='CLEANING_PAY_STALE';
  end if;
  if p_kind='bomb_bonus' then
    if not new_policy or before_pay->>'bonusStatus' is distinct from 'pending' then
      raise exception using errcode='55000',message='CLEANING_BONUS_UNAVAILABLE';
    end if;
    new_amount:=prior_amount+p_amount;
    if new_amount>2147483647 then
      raise exception using errcode='22003',message='PAYROLL_AMOUNT_LIMIT_EXCEEDED';
    end if;
    insert into private.submission_bonus_decisions(submission_id,amount,revision,decided_by,decided_at)
      values(p_submission_id,p_amount,current_revision,actor.id,clock_timestamp());
  else
    new_amount:=p_amount;
    if prior_amount=new_amount then
      raise exception using errcode='55000',message='CLEANING_PAY_UNCHANGED';
    end if;
  end if;

  delta:=new_amount-prior_amount;
  if delta<>0 then
    -- The existing correction command preserves paid cycles, routes both
    -- performer transfer legs, checks payroll provenance and emits notices.
    -- The internal key is unique to this transaction's immutable decision.
    insert into public.payroll_adjustment_books(maid_profile_id)
      values(original.maid_profile_id) on conflict do nothing;
    select b.version into strict book_version from public.payroll_adjustment_books b
      where b.maid_profile_id=original.maid_profile_id for update;
    settlement_week:=private.payroll_source_available_week(original.maid_profile_id,original.id,null);
    begin
      perform private.assert_performer_amount_fits(settlement_week,original.maid_profile_id,delta);
      adjustment:=public.record_payroll_correction(actor.id,original.id,null,delta,book_version,
        'submission-pay:'||event_id::text,p_request_hash);
    exception when numeric_value_out_of_range then
      raise exception using errcode='22003',message='PAYROLL_AMOUNT_LIMIT_EXCEEDED';
    end;
    adjustment_id:=(adjustment->>'adjustmentId')::uuid;
    select coalesce((select j.available_week_start from public.payroll_adjustments j
      where j.performer_source_adjustment_id=adjustment_id and j.reason_code='performer_transfer_in'),
      (adjustment->>'availableWeekStart')::date) into settlement_week;
  end if;

  after_pay:=private.cleaning_submission_pay_state(p_submission_id);
  if (after_pay->>'currentAmount')::bigint is distinct from new_amount
    or (after_pay->>'payRevision')::bigint is distinct from p_expected_pay_revision+1 then
    raise exception using errcode='40001',message='CLEANING_PAY_STALE';
  end if;
  insert into private.submission_pay_adjustments(id,submission_id,revision,pay_revision,kind,
    previous_amount,current_amount,adjustment_id,reason,decided_by)
    values(event_id,p_submission_id,current_revision,p_expected_pay_revision+1,p_kind,
      prior_amount,new_amount,adjustment_id,normalized_reason,actor.id);
  response:=after_pay || jsonb_build_object('submissionId',p_submission_id,'kind',p_kind,
    'revision',current_revision,'previousAmount',prior_amount,'delta',delta,
    'adjustmentId',adjustment_id,'availableWeekStart',settlement_week);
  insert into public.audit_events(actor_profile_id,actor_display_name_snapshot,event_type,entity_type,
    entity_id,effective_at,reason_code,after_state,request_hash,idempotency_key)
    values(actor.id,actor.display_name,'cleaning.submission_pay_adjusted','submission_pay_adjustment',
      event_id,clock_timestamp(),upper(p_kind),response,p_request_hash,
      private.audit_command_key(actor.id,command,p_idempotency_key));
  perform private.assert_attempt_actor_session_fresh(actor.id,p_session_id,true);
  perform private.complete_command(actor.id,command,p_idempotency_key,p_request_hash,event_id,response);
  return response;
end $$;
revoke all on function public.adjust_cleaning_submission_pay(uuid,uuid,uuid,bigint,integer,bigint,text,integer,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.adjust_cleaning_submission_pay(uuid,uuid,uuid,bigint,integer,bigint,text,integer,text,text,text)
  to service_role;

-- Called only inside the locked, verified initial submission writer. Retain
-- the original decision workflow for every existing submission and rework.
create function private.complete_new_ordinary_submission(p_submission uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  s public.cleaning_submissions;
  a public.cleaning_attempts;
  t public.cleaning_targets;
  at_time timestamptz;
  checkout_id uuid;
begin
  select * into strict s from public.cleaning_submissions where id=p_submission for update;
  select * into strict a from public.cleaning_attempts where id=s.cleaning_attempt_id for update;
  select * into strict t from public.cleaning_targets where id=a.cleaning_target_id for update;
  if s.version<>1 or t.cleaning_kind='reclean'
      or t.source in ('inspection_reclean','post_approval_complaint_reclean') then
    return private.submission_projection(s.id);
  end if;
  perform private.assert_current_submission(s.id);
  if a.status<>'submitted' or t.status<>'inspection_pending'
      or s.submitted_by is distinct from a.maid_profile_id or a.field_completed_at is null
      or a.field_completed_at>s.submitted_at then
    raise exception using errcode='55000',message='SUBMISSION_INVALID_TRANSITION';
  end if;
  at_time:=s.submitted_at;
  insert into private.submission_completions(submission_id,completed_at) values(s.id,at_time);
  insert into public.inspection_decisions(submission_id,decision,reason_code,decided_by,decided_at)
    values(s.id,'approved','FINAL_SUBMISSION',null,at_time);
  update public.cleaning_submissions set status='approved' where id=s.id;
  update public.cleaning_attempts set status='approved' where id=a.id;
  update public.cleaning_targets set status='approved' where id=t.id;

  -- The original work can be a paid replacement for a cancelled reclean.
  select target.checkout_obligation_id into checkout_id
  from private.inspection_reclean_ancestors(t.id) ancestry
  join public.cleaning_targets target on target.id=ancestry.target_id
  where target.checkout_obligation_id is not null;
  if checkout_id is not null then
    update public.checkout_cleaning_obligations set status='completed',completion_submission_id=s.id,
      version=version+1 where id=checkout_id;
  end if;
  if t.stay_segment_checkout_obligation_id is not null then
    update private.stay_segment_checkout_obligations set status='completed',
      completion_submission_id=s.id,completed_at=at_time,version=version+1
    where id=t.stay_segment_checkout_obligation_id and status='materialized';
    if not found then raise exception using errcode='55000',message='SUBMISSION_INVALID_TRANSITION'; end if;
  elsif private.inspection_reclean_parent(t) is not null then
    update private.stay_segment_checkout_obligations o set status='completed',
      completion_submission_id=s.id,completed_at=at_time,version=version+1
    where o.room_id=t.room_id and o.status='materialized'
      and private.stay_segment_checkout_work_approved(o.id,at_time,s.id);
  end if;

  update public.preparation_obligations obligation set status='approved',current_attempt_id=a.id,
    approved_submission_id=s.id,invalidated_reason_code=null,version=version+1
  where obligation.id=(select candidate.id from public.preparation_obligations candidate
    join public.reservations r on r.id=candidate.reservation_id
    where candidate.room_id=t.room_id and candidate.status in ('pending','invalidated') and r.status='active'
      and r.check_in_at>=at_time and t.available_from is not null
      and t.available_from>=coalesce((select max(coalesce(previous.actual_checkout_at,previous.check_out_at))
        from public.reservations previous where previous.room_id=r.room_id and previous.id<>r.id
          and previous.status<>'cancelled' and previous.check_in_at<r.check_in_at),candidate.created_at)
      and a.started_at is not null and a.ended_at is not null
      and a.started_at>=t.available_from and a.field_completed_at>=a.started_at
      and a.ended_at>=a.field_completed_at and s.submitted_at>=a.ended_at
      and at_time<=r.check_in_at order by r.check_in_at limit 1);

  insert into public.earnings(earning_entitlement_id,submission_id,maid_profile_id,earned_on,base_amount,bomb_room_bonus)
    values(s.id,s.id,a.maid_profile_id,(a.field_completed_at at time zone 'Asia/Seoul')::date,t.fee_snapshot,0);
  return private.submission_projection(s.id) || jsonb_build_object(
    'completion',private.cleaning_revision_state(s.id,s.submitted_by),
    'pay',case when exists(select 1 from public.profiles p where p.id=s.submitted_by and p.status='active')
      then private.cleaning_submission_pay_state(s.id) end);
end $$;
revoke all on function private.complete_new_ordinary_submission(uuid) from public,anon,authenticated,service_role;

-- Reuse the verified writer, including its session, capability, command receipt,
-- version checks and photo seals. Complete before the audit and receipt so even
-- a lost response replays the same terminal result. Old RPCs keep their policy.
do $writer$
declare
  definition text:=pg_get_functiondef(
    'private.create_cleaning_submission_session_core(uuid,uuid,uuid,uuid,bigint,integer,text,text)'::regprocedure);
  writer_name constant text:='private.create_cleaning_submission_session_core(';
  projection constant text:='result:=private.submission_projection(sid);';
  first_guard constant text:='if p_session_id is not null then';
  replay_guard constant text:='if replay is not null then return replay; end if;';
  guard_position integer:=strpos(definition,first_guard);
begin
  if cardinality(string_to_array(definition,writer_name))<>2
     or cardinality(string_to_array(definition,projection))<>2 or guard_position=0
     or cardinality(string_to_array(definition,replay_guard))<>2 then
    raise exception 'FINAL_SUBMISSION_WRITER_DRIFT';
  end if;
  definition:=overlay(definition placing
    $guard$if p_session_id is null then raise exception using errcode='42501',message='SESSION_REVOKED'; end if;
  $guard$ from guard_position for 0);
  definition:=replace(definition,writer_name,'public.complete_cleaning_submission_with_session(');
  -- A retry can outlive an active account or the earning's ownership.
  definition:=replace(definition,replay_guard,$receipt$if replay is not null then
    if p.status<>'active' or private.performer_workflow_owner(a.id,a.maid_profile_id)<>p.id then
      replay:=replay-'pay';
    end if;
    if replay->'completion'->>'revision' is not null then
      replay:=jsonb_set(replay,'{completion,canEdit}',coalesce(
        private.cleaning_revision_state((replay->>'id')::uuid,p.id)->'canEdit','false'::jsonb));
    end if;
    return replay;
  end if;$receipt$);
  execute replace(definition,projection,'result:=private.complete_new_ordinary_submission(sid);');
end $writer$;
revoke all on function public.complete_cleaning_submission_with_session(uuid,uuid,uuid,uuid,bigint,integer,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.complete_cleaning_submission_with_session(uuid,uuid,uuid,uuid,bigint,integer,text,text)
  to service_role;

-- Resolve prior assignment notices but never enqueue an inspection request
-- for already completed work. Retain dispatcher context cleanup on all paths.
do $notifications$
declare
  definition text:=pg_get_functiondef('private.dispatch_notification_from_audit()'::regprocedure);
  first_emit constant text:=$fragment$    fam:=case when t.source in ('inspection_reclean','post_approval_complaint_reclean')$fragment$;
  next_branch constant text:=$fragment$  elsif new.event_type in ('inspection.approved','inspection.rejected') then$fragment$;
  payroll_emit constant text:='      title_text,body_text,null,null,adj.maid_profile_id,new.recorded_at);';
begin
  if cardinality(string_to_array(definition,first_emit))<>2
     or cardinality(string_to_array(definition,next_branch))<>2
     or cardinality(string_to_array(definition,payroll_emit))<>2 then
    raise exception 'FINAL_SUBMISSION_NOTIFICATION_DRIFT';
  end if;
  definition:=replace(definition,first_emit,
    '    if not exists(select 1 from private.submission_completions where submission_id=s.id) then'||chr(10)||first_emit);
  definition:=replace(definition,next_branch,'    end if;'||chr(10)||next_branch);
  -- If a correction has moved to another maid, notify the owner of the
  -- incoming ledger entry as well. Verify against that entry's own actor.
  execute replace(definition,payroll_emit,payroll_emit||$transfer$
    if new.event_type='payroll.adjustment_recorded' then
      for item in select id,created_by,maid_profile_id from public.payroll_adjustments j
        where j.performer_source_adjustment_id=adj.id and j.reason_code='performer_transfer_in'
          and j.maid_profile_id<>adj.maid_profile_id
      loop
        perform private.emit_notification_v1(new.event_type,item.created_by,item.maid_profile_id,
          'payroll_adjustment',item.id::text,title_text,body_text,null,null,item.maid_profile_id,new.recorded_at);
      end loop;
    end if;$transfer$);
end $notifications$;

-- Filter immutable performer and room snapshots before applying the keyset.
create function public.search_cleaning_history(
  p_actor_profile_id uuid,
  p_session_id uuid,
  p_date date,
  p_maid_profile_id uuid default null,
  p_query text default null,
  p_limit integer default 50,
  p_cursor_field_completed_at timestamptz default null,
  p_cursor_attempt_id uuid default null,
  p_from_date date default null,
  p_room_number text default null,
  p_room_type_code text default null,
  p_cleaning_kind text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  actor public.profiles%rowtype;
  start_date date := coalesce(p_from_date, p_date - 6);
  v_as_of timestamptz := statement_timestamp();
  normalized_query text := nullif(btrim(p_query), '');
  window_start timestamptz;
  window_end timestamptz;
  result jsonb;
begin
  select * into actor
  from public.profiles
  where id = p_actor_profile_id;

  if not found
    or actor.role not in ('admin', 'maid')
    or actor.status <> 'active'
    or actor.must_change_password
  then
    raise exception using errcode = '42501', message = 'CLEANING_HISTORY_ACCESS_REQUIRED';
  end if;

  if p_session_id is null
    or not public.is_active_auth_session(actor.auth_user_id, p_session_id)
  then
    raise exception using errcode = '42501', message = 'ACTIVE_SESSION_REQUIRED';
  end if;

  if actor.role = 'maid'
    and p_maid_profile_id is not null
    and p_maid_profile_id <> actor.id
  then
    raise exception using errcode = '42501', message = 'CLEANING_HISTORY_MAID_SCOPE_REQUIRED';
  end if;

  if p_date is null or not isfinite(p_date) or not isfinite(start_date)
    or p_date - start_date not between 0 and 30
    or (p_room_number is not null and char_length(btrim(p_room_number)) not between 1 and 40)
    or (p_room_type_code is not null and char_length(btrim(p_room_type_code)) not between 1 and 40)
    or (p_cleaning_kind is not null and p_cleaning_kind not in ('checkout','stayover','additional','reclean'))
    or p_limit is null or p_limit < 1 or p_limit > 100
    or (p_query is not null and (normalized_query is null or char_length(normalized_query) > 80))
    or ((p_cursor_field_completed_at is null) <> (p_cursor_attempt_id is null))
    or (p_cursor_field_completed_at is not null and not isfinite(p_cursor_field_completed_at))
  then
    raise exception using errcode = '22023', message = 'INVALID_CLEANING_HISTORY_QUERY';
  end if;

  window_start := start_date::timestamp at time zone 'Asia/Seoul';
  window_end := (p_date + 1)::timestamp at time zone 'Asia/Seoul';

  with candidates as materialized (
    select a.*
    from public.cleaning_attempts a
    where a.field_completed_at >= window_start
      and a.field_completed_at < window_end
      and (actor.role = 'admin' or a.maid_profile_id = actor.id)
      and (p_maid_profile_id is null or a.maid_profile_id = p_maid_profile_id)
      and (p_room_number is null or a.room_snapshot->>'roomNumber'=btrim(p_room_number))
      and (p_room_type_code is null or coalesce(a.room_snapshot #>> '{roomType,code}',
          a.room_snapshot->>'code')=btrim(p_room_type_code))
      and (p_cleaning_kind is null or exists (
        select 1 from public.cleaning_targets ct
        where ct.id=a.cleaning_target_id and ct.cleaning_kind::text=p_cleaning_kind
      ))
      and (
        normalized_query is null
        or position(lower(normalized_query) in lower(coalesce(a.room_snapshot ->> 'roomNumber', ''))) > 0
        or position(lower(normalized_query) in lower(coalesce(a.room_snapshot #>> '{roomType,code}', a.room_snapshot ->> 'code', ''))) > 0
        or position(lower(normalized_query) in lower(coalesce(a.room_snapshot #>> '{roomType,name}', a.room_snapshot ->> 'name', ''))) > 0
        or exists (
          select 1 from public.profiles performer
          where performer.id = a.maid_profile_id
            and position(lower(normalized_query) in lower(performer.display_name)) > 0
        )
      )
      and (
        p_cursor_field_completed_at is null
        or (a.field_completed_at, a.id) < (p_cursor_field_completed_at, p_cursor_attempt_id)
      )
    order by a.field_completed_at desc, a.id desc
    limit p_limit + 1
  ), page as materialized (
    select * from candidates
    order by field_completed_at desc, id desc
    limit p_limit
  ), projected as (
    select
      a.id as attempt_id,
      jsonb_build_object(
        'submissionId', s.id,
        'submissionVersion', s.version,
        'currentRevision', cp.revision,
        'completion', private.cleaning_revision_state(s.id,actor.id),
        'pay', case when s.id is not null and (actor.role='admin'
          or private.performer_workflow_owner(a.id,a.maid_profile_id)=actor.id)
          then private.cleaning_submission_pay_state(s.id) end,
        'attemptId', a.id,
        'cleaningTargetId', a.cleaning_target_id,
        'roomId', t.room_id,
        'roomNumber', a.room_snapshot ->> 'roomNumber',
        'roomTypeCode', coalesce(a.room_snapshot #>> '{roomType,code}', a.room_snapshot ->> 'code'),
        'roomTypeName', coalesce(a.room_snapshot #>> '{roomType,name}', a.room_snapshot ->> 'name'),
        'performerProfileId', a.maid_profile_id,
        'performerDisplayName', performer.display_name,
        'cleaningKind', t.cleaning_kind,
        'originalServiceDate', t.original_service_date,
        'serviceDate', t.effective_service_date,
        'startedAt', a.started_at,
        'fieldCompletedAt', a.field_completed_at,
        'submittedAt', s.submitted_at,
        'inspectionStatus', case
          when s.id is null then 'not_submitted'
          when d.id is null then 'pending'
          else d.decision
        end,
        'decidedAt', d.decided_at,
        'photoCount', case when latest.revision is null then coalesce(seal.photo_count,0) else media.photo_count end,
        'mediaAvailability', case
          when s.id is null then 'not_submitted'
          when coalesce(media.photo_count, 0) = 0 then 'unavailable'
          when media.available_count = media.photo_count then 'available'
          when media.purged_count = media.photo_count then 'purged'
          else 'unavailable'
        end,
        'expiresAt', media.expires_at,
        'baseFeeSnapshot', t.fee_snapshot,
        'earningTotalAmount', e.total_amount
      ) as item
    from page a
    join public.cleaning_targets t on t.id = a.cleaning_target_id
    join public.profiles performer on performer.id = a.maid_profile_id
    left join private.submission_current_pointers cp on cp.cleaning_attempt_id = a.id
    left join lateral (
      select candidate.* from public.cleaning_submissions candidate
      where candidate.cleaning_attempt_id=a.id and
        (candidate.id=cp.submission_id or
         (cp.submission_id is null and candidate.status in ('approved','rejected')))
      order by candidate.version desc limit 1
    ) s on true
    left join private.submission_photo_binding_sets seal on seal.submission_id = s.id
    left join public.inspection_decisions d on d.submission_id = s.id
    left join public.earnings e on e.submission_id = s.id
    left join lateral (
      select max(revision) as revision from private.cleaning_revisions where submission_id=s.id
    ) latest on true
    left join lateral (
      select
        count(*)::integer as photo_count,
        count(*) filter (where (r.expires_at is null or r.expires_at>v_as_of) and coalesce(r.media_availability,
          case when purge.photo_version_id is not null then 'purged'
               when pv.purge_after > v_as_of then 'available'
               else 'unavailable' end) = 'available')::integer as available_count,
        count(*) filter (where coalesce(r.media_availability,
          case when purge.photo_version_id is not null then 'purged'
               when pv.purge_after > v_as_of then 'available'
               else 'unavailable' end) = 'purged')::integer as purged_count,
        case
          when count(*) filter (where r.object_id is not null and r.expires_at is null) > 0 then null
          else min(case when r.object_id is null then pv.purge_after else r.expires_at end)
        end as expires_at
      from (
        select original.photo_version_id
        from private.submission_photo_bindings original
        where original.submission_id=s.id and latest.revision is null
        union all
        select changed.photo_version_id
        from private.cleaning_revision_photos changed
        where changed.submission_id=s.id and changed.revision=latest.revision
      ) b
      join private.attempt_photo_versions pv on pv.id = b.photo_version_id
      left join private.photo_upload_acceptances acceptance on acceptance.photo_version_id = pv.id
      left join private.photo_retention_records r on r.object_id = acceptance.object_id
      left join private.attempt_photo_purge_states purge on purge.photo_version_id = pv.id
    ) media on true
    order by a.field_completed_at desc, a.id desc
  )
  select jsonb_build_object(
    'date', p_date,
    'fromDate', start_date,
    'toDate', p_date,
    'items', coalesce(jsonb_agg(projected.item order by page.field_completed_at desc, page.id desc), '[]'::jsonb),
    'nextCursor', case when (select count(*) from candidates) > p_limit then
      jsonb_build_object(
        'fieldCompletedAt', (select field_completed_at from page order by field_completed_at, id limit 1),
        'attemptId', (select id from page order by field_completed_at, id limit 1)
      ) else null end
  ) into result
  from page
  left join projected on projected.attempt_id = page.id;

  return coalesce(result, jsonb_build_object(
    'date', p_date,
    'fromDate', start_date,
    'toDate', p_date,
    'items', '[]'::jsonb,
    'nextCursor', null
  ));
end;
$$;
revoke all on function public.search_cleaning_history(uuid,uuid,date,uuid,text,integer,timestamptz,uuid,date,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.search_cleaning_history(uuid,uuid,date,uuid,text,integer,timestamptz,uuid,date,text,text,text)
  to service_role;

create or replace function public.list_cleaning_history(
  p_actor_profile_id uuid,
  p_session_id uuid,
  p_date date,
  p_maid_profile_id uuid default null,
  p_query text default null,
  p_limit integer default 50,
  p_cursor_field_completed_at timestamptz default null,
  p_cursor_attempt_id uuid default null
)
returns jsonb
language sql stable security definer set search_path='' as $$
  select public.search_cleaning_history(p_actor_profile_id,p_session_id,p_date,p_maid_profile_id,p_query,
    p_limit,p_cursor_field_completed_at,p_cursor_attempt_id)
$$;

create or replace function public.get_cleaning_history_submission(p_actor_profile_id uuid,p_session_id uuid,p_submission_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor public.profiles; submission public.cleaning_submissions; attempt public.cleaning_attempts; result jsonb;
begin
  select * into actor from public.profiles where id=p_actor_profile_id;
  if actor.id is null or actor.status<>'active' or actor.must_change_password or actor.role not in ('admin','maid')
    or p_session_id is null or not public.is_active_auth_session(actor.auth_user_id,p_session_id) then
    raise exception using errcode='42501',message='CLEANING_HISTORY_ACCESS_REQUIRED';
  end if;
  select * into submission from public.cleaning_submissions where id=p_submission_id;
  select * into attempt from public.cleaning_attempts where id=submission.cleaning_attempt_id;
  if submission.id is null or attempt.id is null or (actor.role='maid' and attempt.maid_profile_id<>actor.id) then
    raise exception using errcode='42501',message='CLEANING_HISTORY_ACCESS_REQUIRED';
  end if;
  result := private.submission_projection(submission.id)
    || private.inspection_rejection_text_projection(submission.id) || jsonb_build_object(
    'roomNumber',attempt.room_snapshot->>'roomNumber',
    'roomTypeCode',coalesce(attempt.room_snapshot#>>'{roomType,code}',attempt.room_snapshot->>'code'),
    'roomTypeName',coalesce(attempt.room_snapshot#>>'{roomType,name}',attempt.room_snapshot->>'name'),
    'performerProfileId',attempt.maid_profile_id,
    'performerDisplayName',(select display_name from public.profiles where id=attempt.maid_profile_id),
    'completion',private.cleaning_revision_state(submission.id,actor.id),
    'pay',case when actor.role='admin'
      or private.performer_workflow_owner(attempt.id,attempt.maid_profile_id)=actor.id
      then private.cleaning_submission_pay_state(submission.id) end,
    'payHistory',private.cleaning_submission_pay_history(submission.id,actor.id),
    'reviewContext',private.submission_review_context(submission.id),
    'fieldCompletedAt',attempt.field_completed_at,
    'photos',coalesce((select jsonb_agg(jsonb_build_object(
      'photoId',b.photo_version_id,'slotKey',s.slot_key,'label',s.slot_snapshot->>'label',
      'mediaAvailability',case when r.expires_at<=statement_timestamp() then 'expired' else coalesce(r.media_availability,'unavailable') end,
      'expiresAt',r.expires_at) order by s.display_order,coalesce(b.item_display_order,0),b.photo_version_id)
      from private.submission_photo_bindings b join private.target_photo_slot_snapshots s on s.id=b.target_photo_slot_id
      left join private.photo_upload_acceptances a on a.photo_version_id=b.photo_version_id
      left join private.photo_retention_records r on r.object_id=a.object_id
      where b.submission_id=submission.id),'[]'::jsonb),
    'bombReport',(select jsonb_build_object('id',b.id,'memo',b.memo,'reportedAt',b.reported_at,
      'evidencePhotoIds',(select jsonb_agg(e.photo_version_id) from private.bomb_room_report_evidence e where e.report_id=b.id))
      from private.bomb_room_report_seals seal join private.bomb_room_reports b on b.id=seal.report_id where seal.submission_id=submission.id)
  );
  return result || coalesce(private.cleaning_revision_detail(submission.id),'{}'::jsonb);
end $$;
