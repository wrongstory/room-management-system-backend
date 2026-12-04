-- A test push is a one-shot delivery to one proven device, outside the business inbox.
-- Logical identifiers avoid retaining auth sessions or blocking the subscription purge.
create table private.web_push_test_requests (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete restrict,
  subscription_id uuid not null,
  revision_id uuid not null,
  endpoint_digest text not null check (endpoint_digest ~ '^[0-9a-f]{64}$'),
  requested_at timestamptz not null default clock_timestamp(),
  status text not null default 'queued' check (status in ('queued','processing','provider_accepted',
    'registration_expired','provider_failed','outcome_unknown')),
  claim_digest text check (claim_digest ~ '^[0-9a-f]{64}$'),
  claimed_at timestamptz,
  permitted_at timestamptz,
  admission_id uuid,
  check ((claimed_at is null) = (claim_digest is null))
);
create index web_push_test_profile_idx on private.web_push_test_requests(profile_id);
create index web_push_test_endpoint_idx on private.web_push_test_requests(endpoint_digest, requested_at desc);
create index web_push_test_retention_idx on private.web_push_test_requests(requested_at,id)
  where admission_id is null or status in ('provider_accepted','registration_expired','provider_failed');
create index web_push_test_queue_idx on private.web_push_test_requests(requested_at,id) where status='queued';
alter table private.web_push_test_requests enable row level security;
alter table private.web_push_test_requests force row level security;
revoke all on private.web_push_test_requests from public,anon,authenticated,service_role;

create function private.web_push_test_result(p_row private.web_push_test_requests) returns jsonb
language sql volatile set search_path='' as $$
  select jsonb_build_object('id',p_row.id,'requestedAt',p_row.requested_at,'status',
    case when p_row.status='processing' and p_row.claimed_at < clock_timestamp()-interval '1 minute'
         then case when p_row.permitted_at is null then 'provider_failed' else 'outcome_unknown' end
         when p_row.status='queued' and p_row.requested_at < clock_timestamp()-interval '5 minutes'
         then 'provider_failed' else p_row.status end)
$$;
revoke all on function private.web_push_test_result(private.web_push_test_requests) from public,anon,authenticated,service_role;

create function public.request_current_device_test_push(p_actor_profile_id uuid,p_session_id uuid,p_subscription_id uuid,
  p_expected_version integer,p_session_digest text,p_endpoint_digest text,p_material_digest text,p_idempotency_key text,
  p_request_hash text) returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare
  actor public.profiles;
  sub private.web_push_subscriptions;
  revision private.web_push_subscription_revisions;
  receipt private.command_executions;
  job private.web_push_test_requests;
  next_at timestamptz;
  session_not_after timestamptz;
begin
  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$'
    or p_expected_version is null or p_expected_version < 1
    or p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$'
    or p_session_digest is null or p_session_digest !~ '^[0-9a-f]{64}$'
    or p_endpoint_digest is null or p_endpoint_digest !~ '^[0-9a-f]{64}$'
    or p_material_digest is null or p_material_digest !~ '^[0-9a-f]{64}$' then
    raise exception using message='INVALID_WEB_PUSH_SUBSCRIPTION';
  end if;
  select * into actor from public.profiles where id=p_actor_profile_id for share;
  if actor.id is null or actor.role <> 'maid' or actor.status <> 'active' or actor.must_change_password then
    raise exception using message='WEB_PUSH_ACCESS_REQUIRED';
  end if;
  select not_after into session_not_after from auth.sessions where id=p_session_id and user_id=actor.auth_user_id
    and (not_after is null or not_after>clock_timestamp()) for share;
  if not found then raise exception using message='WEB_PUSH_SESSION_REVOKED'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor.id::text||':test-push:'||p_idempotency_key,0));
  select * into sub from private.web_push_subscriptions where id=p_subscription_id and profile_id=actor.id for share;
  select * into revision from private.web_push_subscription_revisions where id=sub.current_revision_id;
  if sub.id is null or revision.id is null or revision.session_digest is distinct from p_session_digest
    or revision.endpoint_digest is distinct from p_endpoint_digest
    or revision.material_digest is distinct from p_material_digest then
    raise exception using message='WEB_PUSH_SUBSCRIPTION_NOT_FOUND';
  end if;
  if sub.status <> 'active' or (sub.expiration_at is not null and sub.expiration_at<=clock_timestamp()) then
    raise exception using message='WEB_PUSH_REGISTRATION_EXPIRED';
  end if;
  if sub.version <> p_expected_version then raise exception using message='WEB_PUSH_STALE_VERSION'; end if;
  if session_not_after <= clock_timestamp() then raise exception using message='WEB_PUSH_SESSION_REVOKED'; end if;
  select * into receipt from private.command_executions where actor_profile_id=actor.id
    and command_type='web_push.test' and idempotency_key=p_idempotency_key;
  if found then
    if receipt.request_hash is distinct from p_request_hash then raise exception using message='IDEMPOTENCY_KEY_REUSED'; end if;
    select * into job from private.web_push_test_requests where id=receipt.entity_id for share;
    if not found or job.requested_at < clock_timestamp()-interval '7 days' then
      raise exception using message='WEB_PUSH_TEST_RESULT_EXPIRED';
    end if;
    return private.web_push_test_result(job);
  end if;
  -- Stable through registration and VAPID rotation for the same endpoint.
  perform pg_advisory_xact_lock(hashtextextended('test-push:device:'||p_endpoint_digest,0));
  select requested_at+interval '1 minute' into next_at from private.web_push_test_requests
    where endpoint_digest=p_endpoint_digest order by requested_at desc limit 1;
  if next_at > clock_timestamp() then
    raise exception using message='WEB_PUSH_TEST_RATE_LIMITED',detail=greatest(1,ceil(extract(epoch from next_at-clock_timestamp())))::int::text;
  end if;
  if session_not_after <= clock_timestamp() then raise exception using message='WEB_PUSH_SESSION_REVOKED'; end if;
  if sub.expiration_at <= clock_timestamp() then raise exception using message='WEB_PUSH_REGISTRATION_EXPIRED'; end if;
  insert into private.web_push_test_requests(profile_id,subscription_id,revision_id,endpoint_digest)
    values(actor.id,sub.id,revision.id,p_endpoint_digest) returning * into job;
  insert into private.command_executions(actor_profile_id,command_type,idempotency_key,request_hash,entity_id,response_payload)
    values(actor.id,'web_push.test',p_idempotency_key,p_request_hash,job.id,private.web_push_test_result(job));
  return private.web_push_test_result(job);
end $$;

-- Claim commits before decryption/network I/O. A lost claim never authorizes a second send.
create function public.claim_current_device_test_push(p_claim_digest text) returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare job private.web_push_test_requests; envelope jsonb;
begin
  if p_claim_digest is null or p_claim_digest !~ '^[0-9a-f]{64}$' then raise exception using message='INVALID_TEST_CLAIM'; end if;
  perform 1 from private.developer_operation_control where singleton for share;
  if found and exists(select from private.developer_operation_control where singleton and (maintenance<>'OPEN' or lifecycle='UNKNOWN')) then
    return '{}'::jsonb;
  end if;
  -- Retain unresolved tracked effects for reset diagnostics. Idempotency receipts survive cleanup.
  with removable as (select id from private.web_push_test_requests where requested_at<clock_timestamp()-interval '7 days'
    and (admission_id is null or status in ('provider_accepted','registration_expired','provider_failed'))
    order by requested_at,id limit 32 for update skip locked)
  delete from private.web_push_test_requests j using removable r where j.id=r.id;
  select * into job from private.web_push_test_requests where status='queued'
    and requested_at>=clock_timestamp()-interval '5 minutes'
    order by requested_at,id limit 1 for update skip locked;
  if not found then return '{}'::jsonb; end if;
  select jsonb_build_object('actorProfileId',job.profile_id,'subscriptionId',s.id,'keyVersion',r.key_version,
    'vapidKeyVersion',r.vapid_key_version,'revisionNo',r.revision_no,'sessionDigest',r.session_digest,
    'endpointDigest',r.endpoint_digest,'nonceBase64',encode(k.nonce,'base64'),
    'ciphertextBase64',replace(encode(k.ciphertext,'base64'),chr(10),''),
    'authTagBase64',encode(k.auth_tag,'base64')) into envelope
    from private.web_push_subscriptions s join private.web_push_subscription_revisions r on r.id=s.current_revision_id
    join private.web_push_subscription_secrets k on k.revision_id=r.id
    where s.id=job.subscription_id and r.id=job.revision_id and s.profile_id=job.profile_id and s.status='active'
      and r.vapid_key_version is not null and (s.expiration_at is null or s.expiration_at>clock_timestamp());
  if envelope is null then
    update private.web_push_test_requests set status='registration_expired' where id=job.id;
    return jsonb_build_object('skipped',true);
  end if;
  update private.web_push_test_requests set status='processing',claimed_at=clock_timestamp(),claim_digest=p_claim_digest where id=job.id;
  return jsonb_build_object('id',job.id,'envelope',envelope);
end $$;

-- Last authorization check before contacting the provider. The worker obtains the session from the sealed revision.
create function public.permit_current_device_test_push(p_id uuid,p_claim_digest text,p_session_id uuid,p_target text)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare job private.web_push_test_requests; control private.developer_operation_control; admission uuid;
  session_end timestamptz; subscription_end timestamptz;
begin
  select * into job from private.web_push_test_requests where id=p_id and status='processing'
    and claim_digest=p_claim_digest and permitted_at is null for update;
  if not found then return false; end if;
  select a.not_after,s.expiration_at into session_end,subscription_end
    from private.web_push_subscriptions s join public.profiles p on p.id=s.profile_id
    join auth.sessions a on a.user_id=p.auth_user_id and a.id=p_session_id
    where s.id=job.subscription_id and s.current_revision_id=job.revision_id and p.id=job.profile_id
    and s.status='active' and p.status='active' and p.role='maid' and not p.must_change_password
    and (s.expiration_at is null or s.expiration_at>clock_timestamp()) and (a.not_after is null or a.not_after>clock_timestamp())
    for share of s,p,a;
  if not found then
    update private.web_push_test_requests set status='registration_expired' where id=p_id;
    return false;
  end if;
  if job.claimed_at < clock_timestamp()-interval '30 seconds' or job.requested_at < clock_timestamp()-interval '5 minutes' then
    update private.web_push_test_requests set status='provider_failed' where id=p_id;
    return false;
  end if;
  select * into control from private.developer_operation_control where singleton for update;
  if not found and p_target is not null then
    update private.web_push_test_requests set status='provider_failed' where id=p_id;
    return false;
  end if;
  if control.singleton is true then
    admission:=private.acquire_developer_operation_admission(p_target,control.version,'BACKGROUND_WORKER',
      private.operation_secret_digest('WEB_PUSH_TEST:'||p_id::text),p_claim_digest,clock_timestamp()+interval '30 seconds');
  end if;
  if least(session_end,subscription_end)<=clock_timestamp() then
    if admission is not null then perform private.complete_developer_operation_admission(admission,
      private.operation_secret_digest('WEB_PUSH_TEST:'||p_id::text),p_claim_digest); end if;
    update private.web_push_test_requests set status='registration_expired' where id=p_id;
    return false;
  end if;
  update private.web_push_test_requests set permitted_at=clock_timestamp(),admission_id=admission where id=p_id;
  return true;
end $$;

create function public.settle_current_device_test_push(p_id uuid,p_claim_digest text,p_status text)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare job private.web_push_test_requests;
begin
  if p_status is null or p_status not in ('provider_accepted','registration_expired','provider_failed','outcome_unknown')
    then raise exception using message='INVALID_TEST_OUTCOME'; end if;
  select * into job from private.web_push_test_requests where id=p_id and status='processing' and claim_digest=p_claim_digest for update;
  if not found or (job.permitted_at is null and p_status <> 'provider_failed') then return false; end if;
  update private.web_push_test_requests set status=p_status where id=p_id;
  if job.admission_id is not null and p_status <> 'outcome_unknown' then
    perform private.complete_developer_operation_admission(job.admission_id,
      private.operation_secret_digest('WEB_PUSH_TEST:'||p_id::text),p_claim_digest);
  end if;
  return true;
end $$;

revoke all on function public.request_current_device_test_push(uuid,uuid,uuid,integer,text,text,text,text,text),
  public.claim_current_device_test_push(text),public.permit_current_device_test_push(uuid,text,uuid,text),
  public.settle_current_device_test_push(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.request_current_device_test_push(uuid,uuid,uuid,integer,text,text,text,text,text),
  public.claim_current_device_test_push(text),public.permit_current_device_test_push(uuid,text,uuid,text),
  public.settle_current_device_test_push(uuid,text,text) to service_role;

alter function private.operation_http_route(text) rename to operation_http_route_before_test_push;
revoke all on function private.operation_http_route_before_test_push(text) from public,anon,authenticated,service_role;
create function private.operation_http_route(p_route text) returns jsonb language sql immutable set search_path='' as $$
  select case when p_route='requestCurrentDeviceTestPush' then jsonb_build_object('routeId',p_route,'kind','BUSINESS_WRITE',
    'authority','ACTIVE_SESSION','hashMode','CALLER','commandName','web_push.test','keyArgument','p_idempotency_key')
    else private.operation_http_route_before_test_push(p_route) end
$$;
revoke all on function private.operation_http_route(text) from public,anon,authenticated,service_role;
