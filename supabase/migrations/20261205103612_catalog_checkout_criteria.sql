-- #632. An imported room type has no usable ordinary-cleaning publication until
-- an admin explicitly authors its cleaning-proof instructions. Snapshot readers
-- continue to accept the exact historical contracts after the type is retired.
create function private.catalog_checkout_slots(p_slots jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_slots) = 'array' then
    jsonb_array_length(p_slots) = 3
    and p_slots->0 ? 'description'
    and not exists (
      select 1 from jsonb_array_elements(p_slots) with ordinality as s(slot, n)
      where case when jsonb_typeof(slot) is distinct from 'object' then true else
        (slot - 'description') is distinct from (private.flat_cleaning_photo_slots() -> (n::integer-1))
        or (slot ? 'description' and (
          jsonb_typeof(slot->'description') is distinct from 'string'
          or char_length(slot->>'description') not between 1 and 200
          or slot->>'description' ~ '^[[:space:]]|[[:space:]]$'
        )) end
    ) else false end
$$;
revoke all on function private.catalog_checkout_slots(jsonb) from public,anon,authenticated,service_role;

create function private.flat_photo_roles(p_slots jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_slots = private.flat_cleaning_photo_slots() or private.catalog_checkout_slots(p_slots),false)
$$;
revoke all on function private.flat_photo_roles(jsonb) from public,anon,authenticated,service_role;

create or replace function private.photo_snapshot_valid(p_snapshot jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  code text := p_snapshot->>'roomTypeCode';
  kind text := p_snapshot->>'cleaningKind';
  builtin boolean := code in ('standard','premium','oceanPremium','oceanFamily');
  slots jsonb := p_snapshot->'slots';
begin
  if private.flat_photo_roles(slots) then
    return coalesce(jsonb_typeof(p_snapshot)='object' and jsonb_typeof(p_snapshot->'roomTypeCode')='string'
      and code ~ '^[A-Za-z][A-Za-z0-9_]{0,63}$'
      and p_snapshot->>'templateVersionId' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      and jsonb_typeof(p_snapshot->'version')='number' and p_snapshot->>'version' ~ '^[1-9][0-9]*$'
      and (p_snapshot->>'version')::integer >= 9
      and kind in ('checkout','stayover','additional','reclean')
      and case when not builtin and kind='checkout' then private.catalog_checkout_slots(slots)
               else slots=private.flat_cleaning_photo_slots() end, false);
  end if;
  return private.photo_snapshot_valid_before_flat(p_snapshot);
exception when invalid_text_representation or numeric_value_out_of_range then return false;
end $$;

create or replace function public.list_checkout_cleaning_templates(p_actor_profile_id uuid, p_session_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_templates jsonb;
begin
  perform private.assert_attempt_actor_session(p_actor_profile_id, p_session_id, true);
  select jsonb_agg(private.checkout_cleaning_template_projection(rt, v)
    order by case rt.code when 'standard' then 1 when 'premium' then 2
      when 'oceanPremium' then 3 when 'oceanFamily' then 4 else 5 end, rt.code collate "C")
    into v_templates
    from public.room_types rt left join public.cleaning_template_versions v
      on v.room_type_id=rt.id and v.cleaning_kind='checkout' and v.status='published'
    where rt.code in ('standard','premium','oceanPremium','oceanFamily')
       or (rt.active and rt.code ~ '^[A-Za-z][A-Za-z0-9_]{0,63}$');
  if (select count(*) from public.room_types where code in ('standard','premium','oceanPremium','oceanFamily'))<>4 then
    raise exception using errcode='23514',message='ROOM_TYPE_CATALOG_INVALID';
  end if;
  return jsonb_build_object('cleaningKind','checkout','roomTypes',v_templates);
end $$;

-- Preserve the deployed publisher's actor/session, receipt replay, resource
-- locks and original command identity. Flat-role consumers key off the role
-- metadata while the full authored text stays in the immutable snapshot.
do $migration$
declare r record; definition text;
begin
  for r in select * from (values
    ('public.publish_checkout_cleaning_template(uuid,uuid,text,integer,integer,jsonb,text,text)',
      $a$p_room_type_code not in ('standard', 'premium', 'oceanPremium', 'oceanFamily')$a$,
      $a$p_room_type_code !~ '^[A-Za-z][A-Za-z0-9_]{0,63}$'$a$),
    ('public.publish_checkout_cleaning_template(uuid,uuid,text,integer,integer,jsonb,text,text)',
      'where code = p_room_type_code for share','where code = p_room_type_code and active for share'),
    ('public.publish_checkout_cleaning_template(uuid,uuid,text,integer,integer,jsonb,text,text)',
      'case when v_slots = private.flat_cleaning_photo_slots() then 9 else 8 end',
      'case when private.flat_photo_roles(v_slots) then 9 else 8 end'),
    ('private.photo_slot_max_photos(uuid,uuid)',
      $a$c.frozen_snapshot -> 'slots' = private.flat_cleaning_photo_slots()$a$,
      $a$private.flat_photo_roles(c.frozen_snapshot -> 'slots')$a$),
    ('public.report_bomb_room(uuid,uuid,uuid[],text,text,text)',
      $a$t.template_snapshot->'photoSlots' <> private.flat_cleaning_photo_slots()$a$,
      $a$not private.flat_photo_roles(t.template_snapshot->'photoSlots')$a$),
    ('private.guard_photo_storage_name_binding()',
      $a$contract.frozen_snapshot->'slots' = private.flat_cleaning_photo_slots()$a$,
      $a$private.flat_photo_roles(contract.frozen_snapshot->'slots')$a$),
    ('public.reserve_named_photo_provider_identity(uuid,uuid,uuid,integer,text,text,text)',
      $a$contract.frozen_snapshot->'slots' = private.flat_cleaning_photo_slots()$a$,
      $a$private.flat_photo_roles(contract.frozen_snapshot->'slots')$a$),
    ('private.inspect_reset_template_shape(jsonb,text,bigint)',
      'normalized=private.flat_cleaning_photo_slots()', 'private.flat_photo_roles(normalized)'),
    ('private.assert_reset_template_handover_rows(jsonb,boolean,timestamptz)',
      'normalized=private.flat_cleaning_photo_slots()', 'private.flat_photo_roles(normalized)')
  ) as patches(signature, needle, replacement)
  loop
    definition := pg_get_functiondef(r.signature::regprocedure);
    if (length(definition)-length(replace(definition,r.needle,'')))/length(r.needle) <> 1 then
      raise exception 'CATALOG_CHECKOUT_CRITERIA_SOURCE_DRIFT %',r.signature;
    end if;
    execute replace(definition,r.needle,r.replacement);
  end loop;
end $migration$;

-- Normal room/target creation already checks the template for its own kind.
-- This additional prerequisite applies to all cleaning assignments for new
-- types, including standalone manually created work and assignment notification.
create function private.catalog_room_requires_checkout_template(p_room_id uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.rooms room join public.room_types rt on rt.id=room.room_type_id
    where room.id=p_room_id and rt.code not in ('standard','premium','oceanPremium','oceanFamily')
      and not exists (select 1 from public.cleaning_template_versions v
        where v.room_type_id=rt.id and v.cleaning_kind='checkout' and v.status='published'
          and private.catalog_checkout_slots(v.photo_slots))
  )
$$;
revoke all on function private.catalog_room_requires_checkout_template(uuid) from public,anon,authenticated,service_role;

create function private.require_assignment_checkout_template()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.is_current and exists(select 1 from public.cleaning_targets t
     where t.id=new.cleaning_target_id and private.catalog_room_requires_checkout_template(t.room_id)) then
    raise exception using errcode='23514', message='CLEANING_TEMPLATE_NOT_CONFIGURED';
  end if;
  return new;
end $$;
revoke all on function private.require_assignment_checkout_template() from public,anon,authenticated,service_role;
create trigger cleaning_assignments_require_checkout_template
before insert or update of is_current,notified_at,cleaning_target_id,maid_profile_id on public.cleaning_assignments
for each row execute function private.require_assignment_checkout_template();

do $preview$
declare definition text; anchor text := 'if p_target.available_from is null';
begin
  definition:=pg_get_functiondef('private.assignment_preview_source_reason(public.cleaning_targets,integer,timestamptz)'::regprocedure);
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then
    raise exception 'CATALOG_CHECKOUT_PREVIEW_SOURCE_DRIFT';
  end if;
  execute replace(definition,anchor,
    $a$if private.catalog_room_requires_checkout_template(p_target.room_id) then return 'CLEANING_TEMPLATE_NOT_CONFIGURED'; end if;
  if p_target.available_from is null$a$);
end $preview$;
