-- #641. A frozen-session submitter can recover the CAS value after a cold start.
-- The existing STABLE authority checks and the pointer use one statement snapshot.
create or replace function public.get_limited_cleaning_attempt(
  p_actor_profile_id uuid, p_session_id uuid, p_attempt_id uuid, p_assignment_revision bigint
)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  p public.profiles%rowtype;
  a public.cleaning_attempts%rowtype;
  g private.attempt_capability_grants%rowtype;
  result jsonb;
begin
  p:=private.assert_attempt_actor_session(p_actor_profile_id,p_session_id,false);
  g:=private.live_attempt_capability(p_actor_profile_id,p_attempt_id,p_assignment_revision,null,statement_timestamp());
  select * into strict a from public.cleaning_attempts where id=g.attempt_id;
  result:=jsonb_build_object('attempt',private.attempt_instruction_read(a),
    'capability',private.attempt_capability_projection(g),'profileStatus',p.status);
  if g.kind='upload_submit' and 'submit'=any(g.allowed_actions) then
    result:=result || jsonb_build_object('submissionRevision',coalesce((
      select ptr.revision from private.submission_current_pointers ptr
      where ptr.cleaning_attempt_id=a.id
    ),0));
  end if;
  return result;
end $$;
