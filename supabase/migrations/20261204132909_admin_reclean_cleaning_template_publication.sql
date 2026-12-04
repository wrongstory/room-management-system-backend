-- #633. Reclean criteria are authored per room type. A historical version may
-- have no written instructions; publishing a replacement never rewrites it.
alter table public.cleaning_template_versions
  add column reclean_instructions text,
  add constraint reclean_template_instructions_scope check (
    reclean_instructions is null or (
      cleaning_kind = 'reclean' and char_length(reclean_instructions) between 1 and 2000
      and reclean_instructions !~ '^[[:space:]]|[[:space:]]$'
    )
  );

create function private.reclean_template_projection(p_template public.cleaning_template_versions)
returns jsonb language sql stable set search_path = '' as $$
  select case when (p_template).id is not null then jsonb_build_object(
    'id', (p_template).id, 'version', (p_template).version, 'status', (p_template).status,
    'instructions', (p_template).reclean_instructions, 'durationMinutes', (p_template).duration_minutes,
    'publishedAt', (p_template).published_at, 'createdAt', (p_template).created_at
  ) end
$$;

create function public.list_reclean_cleaning_templates(p_actor_profile_id uuid, p_session_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare catalog jsonb;
begin
  perform private.assert_attempt_actor_session(p_actor_profile_id, p_session_id, true);
  select jsonb_agg(jsonb_build_object(
    'roomTypeCode', rt.code, 'roomTypeName', rt.name, 'cleaningKind', 'reclean',
    'configured', v.id is not null, 'expectedVersion', coalesce(v.version, 0),
    'currentPublished', private.reclean_template_projection(v)
  ) order by array_position(array['standard','premium','oceanPremium','oceanFamily'], rt.code))
  into catalog
  from public.room_types rt
  left join public.cleaning_template_versions v
    on v.room_type_id = rt.id and v.cleaning_kind = 'reclean' and v.status = 'published'
  where rt.active and rt.code in ('standard','premium','oceanPremium','oceanFamily');
  return jsonb_build_object('cleaningKind', 'reclean', 'roomTypes', coalesce(catalog, '[]'::jsonb));
end $$;

create function public.publish_reclean_cleaning_template(
  p_actor_profile_id uuid, p_session_id uuid, p_room_type_code text, p_expected_version integer,
  p_instructions text, p_duration_minutes integer, p_idempotency_key text, p_request_hash text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  command_name constant text := 'cleaning_template.publish_reclean';
  actor public.profiles;
  room_type public.room_types;
  current_template public.cleaning_template_versions;
  published public.cleaning_template_versions;
  instructions text := regexp_replace(p_instructions, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  next_version bigint;
  result jsonb;
begin
  actor := private.assert_attempt_actor_session_fresh(p_actor_profile_id, p_session_id, true);
  if p_room_type_code is null or p_room_type_code not in ('standard','premium','oceanPremium','oceanFamily')
    or p_expected_version is null or p_expected_version < 0
    or instructions is null or char_length(instructions) not between 1 and 2000
    or p_duration_minutes is null or p_duration_minutes not between 1 and 10080 then
    raise exception using errcode = '22023', message = 'INVALID_CLEANING_TEMPLATE';
  end if;

  -- Revocation/role changes and concurrent publications cannot pass a stale
  -- authorization check while another request holds the command or type lock.
  perform 1 from public.profiles where id = actor.id for share;
  perform 1 from auth.sessions where id = p_session_id and user_id = actor.auth_user_id for share;
  result := private.replay_command(actor.id, command_name, p_idempotency_key, p_request_hash);
  actor := private.assert_attempt_actor_session_fresh(p_actor_profile_id, p_session_id, true);
  if result is not null then return result; end if;
  perform pg_advisory_xact_lock(hashtextextended('cleaning-template:reclean:' || p_room_type_code, 0));
  select * into room_type from public.room_types where code = p_room_type_code and active for share;
  if not found then raise exception using errcode = 'P0002', message = 'ROOM_TYPE_NOT_FOUND'; end if;
  select * into current_template from public.cleaning_template_versions
    where room_type_id = room_type.id and cleaning_kind = 'reclean' and status = 'published' for update;
  if coalesce(current_template.version, 0) <> p_expected_version then
    raise exception using errcode = '40001', message = 'CLEANING_TEMPLATE_VERSION_CONFLICT';
  end if;
  select greatest(coalesce(max(version)::bigint, 0) + 1, 9) into next_version
    from public.cleaning_template_versions where room_type_id = room_type.id and cleaning_kind = 'reclean';
  if next_version > 2147483647 then
    raise exception using errcode = '22003', message = 'CLEANING_TEMPLATE_VERSION_EXHAUSTED';
  end if;

  update public.cleaning_template_versions set status = 'retired' where id = current_template.id;
  insert into public.cleaning_template_versions(
    room_type_id, cleaning_kind, version, status, reclean_instructions, duration_minutes,
    photo_slots, published_at, created_by
  ) values (
    room_type.id, 'reclean', next_version::integer, 'published', instructions, p_duration_minutes,
    private.flat_cleaning_photo_slots(), clock_timestamp(), actor.id
  ) returning * into published;
  result := private.reclean_template_projection(published);

  insert into public.audit_events(
    actor_profile_id, actor_display_name_snapshot, event_type, entity_type,
    entity_id, effective_at, after_state, idempotency_key
  ) values (
    actor.id, actor.display_name, 'cleaning_template.published', 'cleaning_template_version',
    published.id, published.published_at,
    jsonb_build_object('roomTypeCode', room_type.code, 'cleaningKind', 'reclean',
      'version', published.version, 'durationMinutes', published.duration_minutes),
    private.audit_command_key(actor.id, command_name, p_idempotency_key)
  );
  perform private.complete_command(actor.id, command_name, p_idempotency_key, p_request_hash, published.id, result);
  perform private.assert_attempt_actor_session_fresh(p_actor_profile_id, p_session_id, true);
  return result;
end $$;

-- The rejection and compensation commands already select the exact published
-- version when creating a target. Add its instructions to this frozen snapshot
-- only at creation; an attempt subsequently inherits the same snapshot.
create function private.freeze_reclean_instructions()
returns trigger language plpgsql security definer set search_path = '' as $$
declare instructions text;
begin
  select v.reclean_instructions into instructions
    from public.cleaning_template_versions v join public.room_types rt on rt.id = v.room_type_id
    where rt.code = new.room_type_snapshot->>'code' and v.cleaning_kind = 'reclean'
      and v.id::text = new.template_snapshot->>'id' and v.version::text = new.template_snapshot->>'version'
      and v.status in ('published','retired');
  new.template_snapshot := new.template_snapshot - 'recleanInstructions';
  if instructions is not null then
    new.template_snapshot := new.template_snapshot || jsonb_build_object('recleanInstructions', instructions);
  end if;
  return new;
end $$;
create trigger reclean_instructions_before_target_insert before insert on public.cleaning_targets
  for each row when (new.cleaning_kind = 'reclean') execute function private.freeze_reclean_instructions();

alter function private.operation_http_route(text) rename to operation_http_route_before_reclean_template;
create function private.operation_http_route(p_route text) returns jsonb language sql immutable set search_path = '' as $$
  select case when p_route = 'publishRecleanTemplate' then jsonb_build_object(
    'routeId', p_route, 'kind', 'BUSINESS_WRITE', 'authority', 'ACTIVE_SESSION',
    'hashMode', 'CALLER', 'commandName', 'cleaning_template.publish_reclean', 'keyArgument', 'p_idempotency_key')
  else private.operation_http_route_before_reclean_template(p_route) end
$$;

revoke all on function private.freeze_reclean_instructions(),
  private.reclean_template_projection(public.cleaning_template_versions),
  private.operation_http_route(text), private.operation_http_route_before_reclean_template(text)
  from public, anon, authenticated, service_role;
revoke all on function public.list_reclean_cleaning_templates(uuid,uuid),
  public.publish_reclean_cleaning_template(uuid,uuid,text,integer,text,integer,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.list_reclean_cleaning_templates(uuid,uuid),
  public.publish_reclean_cleaning_template(uuid,uuid,text,integer,text,integer,text,text)
  to service_role;
