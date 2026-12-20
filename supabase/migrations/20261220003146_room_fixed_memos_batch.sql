-- #711 Read one snapshot for an administrator's fixed-memo search.
-- Keep assigned maids on get_room_fixed_memo and its notification checks.
create function public.get_room_fixed_memos_batch(
  p_actor_profile_id uuid, p_session_id uuid, p_room_ids uuid[]
)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  requested_count integer := cardinality(p_room_ids);
  items jsonb;
begin
  perform private.assert_attempt_actor_session(p_actor_profile_id,p_session_id,true);
  if p_room_ids is null or requested_count not between 1 and 50
    or array_ndims(p_room_ids) <> 1 then
    raise exception using errcode='22023',message='ROOM_FIXED_MEMO_INVALID';
  end if;
  -- COUNT(DISTINCT) excludes NULLs and collapses duplicate UUIDs.
  if (select count(distinct id) from unnest(p_room_ids) as input(id)) <> requested_count then
    raise exception using errcode='22023',message='ROOM_FIXED_MEMO_INVALID';
  end if;

  -- The (room_id, revision) PK supports a backward index scan per requested
  -- room. Preserve a cleared revision and distinguish it from no revision.
  select jsonb_agg(jsonb_build_object(
    'roomId', r.id, 'version', coalesce(m.revision,0),
    'memo', m.memo, 'updatedAt', m.recorded_at
  ) order by requested.position)
  into items
  from unnest(p_room_ids) with ordinality as requested(room_id,position)
  join public.rooms r on r.id=requested.room_id
  left join lateral (
    select revision,memo,recorded_at
    from private.room_fixed_memo_revisions
    where room_id=r.id order by revision desc limit 1
  ) m on true;

  if jsonb_array_length(items) is distinct from requested_count then
    raise exception using errcode='P0002',message='ROOM_NOT_FOUND';
  end if;
  return jsonb_build_object('items',items);
end $$;
revoke all on function public.get_room_fixed_memos_batch(uuid,uuid,uuid[])
  from public,anon,authenticated,service_role;
grant execute on function public.get_room_fixed_memos_batch(uuid,uuid,uuid[]) to service_role;
