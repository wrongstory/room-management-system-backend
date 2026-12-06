-- #660 The immutable inspection decision owns the written rejection reason.
-- Keep the command receipt, audit, notifications and payroll snapshots free of the text.
-- Extend the existing transactional writer so both RPC signatures share its locks and CAS.
do $inspection_writer$
declare
  body text;
  edit record;
begin
  select prosrc into strict body from pg_proc
    where oid = 'private.finalize_submission_inspection_before_stay_segments(uuid,uuid,text,text,text,text)'::regprocedure;
  for edit in select * from (values
    ('values(s.id,p_decision,p_reason_code,null,bdecision.decision,p.id,at_time)',
     'values(s.id,p_decision,p_reason_code,p_reason_text,bdecision.decision,p.id,at_time)'),
    ('if replay is not null then return replay; end if;',
     $replay$if replay is not null then
    if p_decision = 'rejected' then
      if not exists (
        select 1 from public.inspection_decisions decision
        where decision.id = (replay->>'decisionId')::uuid and decision.submission_id = p_submission_id
          and decision.decision = 'rejected' and decision.reason_code = p_reason_code
          and decision.reason_detail is not distinct from p_reason_text
      ) then
        raise exception using errcode = '23505', message = 'IDEMPOTENCY_KEY_REUSED';
      end if;
      replay := replay || jsonb_build_object('reasonText', p_reason_text);
    end if;
    return replay;
  end if;$replay$),
    ('return result;',
     $result$return case when p_decision = 'rejected'
    then result || jsonb_build_object('reasonText', p_reason_text) else result end;$result$)
  ) as edits(needle, replacement) loop
    if length(body) - length(replace(body, edit.needle, '')) <> length(edit.needle) then
      raise exception 'INSPECTION_REASON_WRITER_SOURCE_DRIFT';
    end if;
    body := replace(body, edit.needle, edit.replacement);
  end loop;
  execute format($definition$
    create function private.finalize_submission_inspection_before_stay_segments(
      p_actor_profile_id uuid, p_submission_id uuid, p_decision text, p_reason_code text,
      p_idempotency_key text, p_request_hash text, p_reason_text text
    ) returns jsonb language plpgsql security definer set search_path = '' as %L
  $definition$, body);
end $inspection_writer$;
revoke all on function private.finalize_submission_inspection_before_stay_segments(uuid,uuid,text,text,text,text,text)
  from public, anon, authenticated, service_role;

-- The existing 5-argument public RPC and approval/stay-segment wrapper retain
-- their signatures, service-only privileges and historical code-only request hashes.
create or replace function private.finalize_submission_inspection_before_stay_segments(
  p_actor_profile_id uuid, p_submission_id uuid, p_decision text, p_reason_code text,
  p_idempotency_key text, p_request_hash text
) returns jsonb language sql security definer set search_path = '' as $function$
  select private.finalize_submission_inspection_before_stay_segments(
    p_actor_profile_id, p_submission_id, p_decision, p_reason_code, p_idempotency_key, p_request_hash, null
  )
$function$;

-- Exact overload, without a DEFAULT: omission uses the original RPC and explicit NULL is invalid.
create function public.reject_cleaning_submission(
  p_actor_profile_id uuid, p_submission_id uuid, p_reason_code text,
  p_idempotency_key text, p_request_hash text, p_reason_text text
) returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  -- The ECMAScript trim character set. Preserve all interior characters including CR/LF.
  normalized text := btrim(p_reason_text,
    U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
begin
  if normalized is null or char_length(normalized) not between 1 and 500 then
    raise exception using errcode = '22023', message = 'INSPECTION_REASON_TEXT_INVALID';
  end if;
  return private.finalize_submission_inspection_before_stay_segments(
    p_actor_profile_id, p_submission_id, 'rejected', p_reason_code, p_idempotency_key, p_request_hash, normalized
  );
end $function$;
revoke all on function public.reject_cleaning_submission(uuid,uuid,text,text,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.reject_cleaning_submission(uuid,uuid,text,text,text,text) to service_role;

-- Only authorized submission detail reads carry the manager's narrative.
-- Keep shared projections (including the inspection queue and create receipt) unchanged.
create function private.inspection_rejection_text_projection(p_submission_id uuid)
returns jsonb language sql stable set search_path = '' as $function$
  select jsonb_build_object('inspectionReasonText', (
    select decision.reason_detail
    from public.inspection_decisions decision
    where decision.submission_id = p_submission_id and decision.decision = 'rejected'
  ))
$function$;
revoke all on function private.inspection_rejection_text_projection(uuid)
  from public, anon, authenticated, service_role;

-- Edit only the projection expressions of the three existing authorized RPCs.
-- The signature, existing role/session/ownership filters and EXECUTE ACL survive.
do $read_projections$
declare
  item record;
  definition text;
begin
  for item in select * from (values
    ('public.get_cleaning_submission(uuid,uuid)',
     'v_result := public.get_cleaning_submission_before_retention_v2(p_actor_profile_id, p_submission_id);',
     'v_result := public.get_cleaning_submission_before_retention_v2(p_actor_profile_id, p_submission_id);
      v_result := v_result || private.inspection_rejection_text_projection(p_submission_id);'),
    ('public.get_cleaning_history_submission(uuid,uuid,uuid)',
     'result := private.submission_projection(submission.id) || jsonb_build_object(',
     'result := private.submission_projection(submission.id)
        || private.inspection_rejection_text_projection(submission.id) || jsonb_build_object('),
    ('public.list_cleaning_submissions(uuid,uuid,boolean)',
     'return query select private.submission_projection(s.id)',
     'return query select private.submission_projection(s.id)
        || case when p_attempt_id is not null and not p_pending_only
             then private.inspection_rejection_text_projection(s.id) else ''{}''::jsonb end')
  ) as edits(signature, needle, replacement) loop
    definition := pg_get_functiondef(item.signature::regprocedure);
    if (length(definition) - length(replace(definition, item.needle, ''))) / length(item.needle) <> 1 then
      raise exception 'INSPECTION_REASON_READ_SOURCE_DRIFT: %', item.signature;
    end if;
    execute replace(definition, item.needle, item.replacement);
  end loop;
end $read_projections$;
