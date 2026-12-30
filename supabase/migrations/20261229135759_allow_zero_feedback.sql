-- #721 Keep the existing session, ownership, receipt and audit checks. A
-- score of zero is ordinary feedback. Never signal a score via the notice.
do $patch$
declare
  definition text := pg_get_functiondef(
    'public.create_manual_maid_penalty(uuid,uuid,uuid,integer,text,bigint,text,text)'::regprocedure);
  score_guard constant text := 'p_penalty_score not between 1 and 10';
  old_notice constant text := $text$'벌점 등록','벌점이 등록되었습니다.'$text$;
begin
  if (length(definition)-length(replace(definition,score_guard,'')))/length(score_guard)<>1
    or (length(definition)-length(replace(definition,old_notice,'')))/length(old_notice)<>1 then
    raise exception 'MANUAL_FEEDBACK_SOURCE_DRIFT';
  end if;
  definition := replace(definition,score_guard,'p_penalty_score not between 0 and 10');
  execute replace(definition,old_notice,$text$'근무 피드백','근무 피드백이 등록되었습니다.'$text$);
end $patch$;
