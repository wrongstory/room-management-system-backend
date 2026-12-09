begin;
select no_plan();
\ir limited_existing_session_fixture.psql

select pg_temp.lmanage(1,'allow_finish');
select pg_temp.lmanage(2,'allow_upload');
select private.issue_attempt_capability(a,'evidence_upload',pg_temp.lid(1),clock_timestamp())
  from public.cleaning_attempts a where a.id=pg_temp.lid(503);

create function pg_temp.detail(maid integer, session_id integer, attempt integer, revision integer default 2)
returns jsonb language sql stable as $$
  select public.get_limited_cleaning_attempt(pg_temp.lid(maid),pg_temp.lid(session_id),pg_temp.lid(attempt),revision)
$$;
select is(pg_temp.detail(3,203,502)->'submissionRevision','0'::jsonb,'verified absence gives numeric zero');
select ok(not (pg_temp.detail(2,202,501) ? 'submissionRevision'),'finish-only detail omits submission CAS');
select ok(not (pg_temp.detail(4,204,503) ? 'submissionRevision'),'evidence-only detail omits submission CAS');
select ok(not ((public.list_limited_cleaning_attempts(pg_temp.lid(3),pg_temp.lid(203))#>'{items,0}') ? 'submissionRevision'),
  'discovery stays minimal');
insert into auth.sessions(id,user_id) values(pg_temp.lid(803),pg_temp.lid(103));
select throws_ok($$select pg_temp.detail(3,803,502)$$,'42501','CAPABILITY_ACCESS_REQUIRED','post-freeze session denied');
select throws_ok($$select pg_temp.detail(2,202,502)$$,'42501','CAPABILITY_ACCESS_REQUIRED','another maid denied');
select throws_ok($$select pg_temp.detail(3,203,502,1)$$,'42501','CAPABILITY_ACCESS_REQUIRED','stale assignment denied');

select ok(not (public.complete_limited_cleaning_attempt_field_work(pg_temp.lid(2),pg_temp.lid(202),
  pg_temp.lid(501),1,pg_temp.lid(401),2,'limited-641-complete',repeat('a',64)) ? 'submissionRevision'),
  'completion receipt keeps its existing projection');
select is(pg_temp.detail(2,202,501)->'submissionRevision','0'::jsonb,'successor grant can discover its own pointer');
update auth.sessions set not_after=statement_timestamp() where id=pg_temp.lid(302);
select throws_ok($$select pg_temp.detail(2,302,501)$$,'42501','SESSION_REVOKED','expired eligible session denied');
insert into private.attempt_capability_revocations(capability_id,revoked_at,reason_code,actor_profile_id)
  select id,clock_timestamp(),'ACCOUNT_CHANGED',pg_temp.lid(1) from private.attempt_capability_grants
  where attempt_id=pg_temp.lid(501) and kind='upload_submit';
select throws_ok($$select pg_temp.detail(2,202,501)$$,'42501','CAPABILITY_ACCESS_REQUIRED','revoked submit grant denied');

-- Seed a sealed submission with the real binding writer, leaving the synthetic attempt uploadable.
create temp table upload as select (public.begin_photo_upload(pg_temp.lid(3),pg_temp.lid(203),
  pg_temp.lid(502),pg_temp.lid(402),2,pg_temp.lslot(2),0,repeat('a',64),'image/jpeg',100,
  repeat('b',64),repeat('c',64))->>'operationId')::uuid as id;
select public.claim_photo_upload(pg_temp.lid(3),pg_temp.lid(203),id,repeat('d',64)) from upload;
select public.record_photo_provider_success(id,1,repeat('d',64),'limited_synthetic_pointer',clock_timestamp()) from upload;
select public.finalize_photo_upload(pg_temp.lid(3),pg_temp.lid(203),id,1,repeat('d',64)) from upload;
insert into public.cleaning_submissions(id,cleaning_attempt_id,client_submission_id,version,photo_manifest,submitted_by)
  values(pg_temp.lid(901),pg_temp.lid(502),pg_temp.lid(902),1,'{"source":"verified_photo_bindings"}',pg_temp.lid(3));
select private.bind_submission_photo_model(pg_temp.lid(3),pg_temp.lid(901),0);
select is(pg_temp.detail(3,203,502)->'submissionRevision','1'::jsonb,'eligible detail returns the existing sealed pointer');
select throws_ok($$select public.create_cleaning_submission_with_session(pg_temp.lid(3),pg_temp.lid(203),
  pg_temp.lid(502),pg_temp.lid(903),0,0,'limited-stale-revision',repeat('e',64))$$,
  '40001','SUBMISSION_VERSION_CONFLICT','stale initial estimate cannot overwrite pointer');
select is(public.create_cleaning_submission_with_session(pg_temp.lid(3),pg_temp.lid(203),pg_temp.lid(502),
  pg_temp.lid(903),(pg_temp.detail(3,203,502)->>'submissionRevision')::bigint,0,'limited-current-revision',
  repeat('f',64))->>'status','submitted','fresh detail value authorizes the existing CAS path');
select throws_ok($$select pg_temp.detail(3,203,502)$$,'42501','CAPABILITY_ACCESS_REQUIRED',
  'terminal attempt cannot rediscover pointer or submit again');
select * from finish();
rollback;
