-- #654: the badge counts individual unread inbox rows, including resolved ones.
create index notifications_unread_recipient_idx
on public.notifications (recipient_profile_id) where read_at is null;

create function public.get_notification_unread_count(p_actor_profile_id uuid, p_session_id uuid)
returns bigint
language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform private.assert_notification_actor(p_actor_profile_id, p_session_id);
  return (
    select count(*)
    from public.notifications notice
    where notice.recipient_profile_id = p_actor_profile_id and notice.read_at is null
  );
end
$$;

revoke all on function public.get_notification_unread_count(uuid, uuid)
from public, anon, authenticated, service_role;
grant execute on function public.get_notification_unread_count(uuid, uuid) to service_role;

-- One snapshot for current role/session, notified ownership and the same latest
-- non-superseded attempt/revision as get_current_cleaning_attempt. Missing and
-- inaccessible assignments have the same representation (no item).
create function public.list_current_cleaning_attempt_summaries(
  p_actor_profile_id uuid, p_session_id uuid, p_assignment_ids uuid[]
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor public.profiles%rowtype;
begin
  select * into actor from public.profiles where id = p_actor_profile_id;
  if not found or actor.status <> 'active' or actor.role <> 'maid' then
    raise exception using errcode = '42501', message = 'MAID_REQUIRED';
  end if;
  if actor.must_change_password then
    raise exception using errcode = '42501', message = 'PASSWORD_CHANGE_REQUIRED';
  end if;
  if not public.is_active_auth_session(actor.auth_user_id, p_session_id) then
    raise exception using errcode = '42501', message = 'SESSION_REVOKED';
  end if;
  if p_assignment_ids is null or array_ndims(p_assignment_ids) <> 1
    or cardinality(p_assignment_ids) not between 1 and 1000 then
    raise exception using errcode = '22023', message = 'INVALID_ASSIGNMENT_IDS';
  end if;
  if cardinality(p_assignment_ids) <> (select count(distinct id) from unnest(p_assignment_ids) as ids(id)) then
    raise exception using errcode = '22023', message = 'INVALID_ASSIGNMENT_IDS';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'assignmentId', a.id, 'assignmentRevision', a.revision, 'maidProfileId', a.maid_profile_id,
      'attempt', case when x.id is not null then jsonb_build_object(
        'attemptId', x.id, 'executionVersion', x.execution_version, 'status', x.status,
        'startedAt', x.started_at, 'fieldCompletedAt', x.field_completed_at
      ) end
    ) order by requested.position), '[]'::jsonb)
    from unnest(p_assignment_ids) with ordinality as requested(id, position)
    join public.cleaning_assignments a on a.id = requested.id
      and a.maid_profile_id = actor.id and a.is_current and a.notified_at is not null
    left join lateral (
      select ca.id, ca.execution_version, ca.status, ca.started_at, ca.field_completed_at
      from public.cleaning_attempts ca
      where ca.assignment_id = a.id and ca.maid_profile_id = actor.id
        and ca.assignment_revision = a.revision and ca.status <> 'superseded'
      order by ca.attempt_number desc limit 1
    ) x on true
  );
end
$$;

revoke all on function public.list_current_cleaning_attempt_summaries(uuid,uuid,uuid[])
from public, anon, authenticated, service_role;
grant execute on function public.list_current_cleaning_attempt_summaries(uuid,uuid,uuid[]) to service_role;
