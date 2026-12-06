import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';

function assert(value,message) { if(!value) throw new Error(message); }
function ok(result,label) { assert(!result.error,`${label}: ${result.error?.message}`);return result.data; }

// 기존 runner의 fresh/local client만 받는다. production 연결을 구성하지 않는다.
export async function testPrestartConcurrency(client,actorProfileId,sessionId) {
  const maids=[];
  const day=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  const weekday=new Date(`${day}T00:00:00Z`).getUTCDay() || 7;
  const week=new Date(Date.parse(`${day}T00:00:00Z`)-(weekday-1)*86400000).toISOString().slice(0,10);
  for(let i=0;i<2;i++) {
    const id=randomUUID();
    ok(await client.auth.admin.createUser({id,email:`prestart-${id}@test.invalid`,password:`T:${randomUUID()}`,email_confirm:true}),'maid Auth fixture');
    const profile=randomUUID();
    ok(await client.from('profiles').insert({id:profile,auth_user_id:id,display_name:`prestart-${id}`,display_name_normalized:`prestart-${id}`,
      login_id:`prestart-${id}`,login_id_normalized:`prestart-${id}`,login_sequence:0,role:'maid',status:'active',must_change_password:false}),'maid fixture');
    const v=randomUUID();
    ok(await client.from('availability_versions').insert({id:v,maid_profile_id:profile,week_start:week,version:1,submitted_at:new Date().toISOString()}),'availability fixture');
    ok(await client.from('availability_days').insert(Array.from({length:7},(_,d)=>({availability_version_id:v,
      work_date:new Date(Date.parse(`${week}T00:00:00Z`)+d*86400000).toISOString().slice(0,10),available:true}))),'availability days');
    maids.push(profile);
  }
  const rooms=ok(await client.from('rooms').select('id').order('room_number').range(90,105),'rooms');
  let n=0;
  async function fixture() {
    const target=randomUUID();const assignment=randomUUID();const seq=++n;
    ok(await client.from('cleaning_targets').insert({id:target,room_id:rooms[seq].id,cleaning_kind:'additional',source:'manual_room_request',
      source_key:`prestart-race-${target}`,original_service_date:day,effective_service_date:day,available_from:`${day}T08:00:00+09:00`,due_at:`${day}T23:00:00+09:00`,
      status:'notified',assignment_version:2,room_type_snapshot:{},fee_snapshot:10000,template_snapshot:{},created_by:actorProfileId}),'target fixture');
    ok(await client.from('cleaning_assignments').insert({id:assignment,cleaning_target_id:target,maid_profile_id:maids[0],sequence_number:seq,revision:2,
      notified_at:new Date().toISOString(),changed_by:actorProfileId}),'assignment fixture');
    return {target,assignment,seq};
  }
  const args=f=>({p_actor_profile_id:actorProfileId,p_cleaning_target_id:f.target,p_expected_current_assignment_id:f.assignment,
    p_expected_assignment_version:2,p_reason_code:'OPERATIONAL_CHANGE',p_idempotency_key:`prestart-${randomUUID()}`,p_request_hash:'a'.repeat(64)});
  const change=f=>({...args(f),p_maid_profile_id:maids[1],p_sequence_number:f.seq});
  const request=f=>({...args(f),p_actor_profile_id:maids[0],p_reason_code:'PERSONAL_REASON'});
  const decision=(f,q)=>{const a=args(f);delete a.p_cleaning_target_id;return {...a,p_request_id:q.requestId,p_decision:'approved'};};
  function closed(results,pattern) { assert(results.filter(r=>r.error).every(r=>pattern.test(r.error.message)),'race loser must be stable, not deadlock/provider failure'); }

  // A scheduled row is preparation. Only a physical start blocks an owner change.
  for(let repeat=0;repeat<3;repeat++) {
    const f=await fixture();
    const results=await Promise.all([client.rpc('change_cleaning_assignment_prestart',change(f)),client.from('cleaning_attempts').insert({
      cleaning_target_id:f.target,assignment_id:f.assignment,maid_profile_id:maids[0],attempt_number:1,assignment_revision:2,status:'scheduled',template_snapshot:{},room_snapshot:{}})]);
    ok(results[0],'same-day owner change succeeds in either order with scheduled insertion');
    const prior = ok(await client.from('cleaning_attempts').select('status,started_at,ended_at')
      .eq('assignment_id',f.assignment),'prior scheduled history');
    if (results[1].error) {
      assert(results[1].error.message === 'ASSIGNMENT_VERSION_CONFLICT' && prior.length === 0,
        'a stale scheduled insert cannot attach to A after the change');
    } else {
      assert(prior.length === 1 && prior[0].status === 'superseded' && prior[0].started_at === null && prior[0].ended_at !== null,
        'an earlier scheduled insert is retired with its original history');
    }
  }
  const f=await fixture();
  const changes=await Promise.all([client.rpc('change_cleaning_assignment_prestart',change(f)),client.rpc('change_cleaning_assignment_prestart',change(f))]);
  assert(changes.filter(r=>!r.error).length===1,'two changes same version exactly one winner');closed(changes,/ASSIGNMENT_VERSION_CONFLICT/);

  const g=await fixture();
  const changeRequest=await Promise.all([client.rpc('change_cleaning_assignment_prestart',change(g)),client.rpc('request_assignment_cancellation',request(g))]);
  ok(changeRequest[0],'change/request change winner');closed(changeRequest,/ASSIGNMENT_VERSION_CONFLICT|ASSIGNMENT_CHANGE_REQUEST_ACCESS_REQUIRED/);
  const pending=ok(await client.from('assignment_change_requests').select('id').eq('assignment_id',g.assignment).eq('status','pending'),'pending query');
  assert(pending.length===0,'no ghost request after reassignment');

  const h=await fixture();const q=ok(await client.rpc('request_assignment_cancellation',request(h)),'decision race request');
  const decisionChange=await Promise.all([client.rpc('decide_assignment_cancellation_request',decision(h,q)),client.rpc('change_cleaning_assignment_prestart',change(h))]);
  assert(decisionChange.filter(r=>!r.error).length===1,'decision versus change exactly one winner');
  closed(decisionChange,/ASSIGNMENT_CHANGE_REQUEST_STALE|ASSIGNMENT_NOT_FOUND|ASSIGNMENT_VERSION_CONFLICT/);
  const current=ok(await client.from('cleaning_assignments').select('id,maid_profile_id').eq('cleaning_target_id',h.target).eq('is_current',true),'current query');
  assert(decisionChange[1].error ? current.length===0 : current.length===1 && current[0].maid_profile_id===maids[1],'stale request never cancels new assignment');

  const j=await fixture();const jq=ok(await client.rpc('request_assignment_cancellation',request(j)),'double decision request');
  const requestNoticeBefore=Number(execFileSync('docker',[
    'exec','-i','supabase_db_room-management-system-backend','psql','-X','-qAt','-U','postgres','-d','postgres',
    '-c',`select count(*) from public.notifications where contract_version=1 and recipient_profile_id='${actorProfileId}'::uuid and event_family='assignment.cancellation_requested' and source_entity_kind='assignment_change_request' and source_entity_id='${jq.requestId}' and resolved_at is null`
  ],{encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim());
  assert(requestNoticeBefore===1,'request creates one unresolved typed admin notice before terminal decision');
  const d=decision(j,jq);
  const decisions=await Promise.all([client.rpc('decide_assignment_cancellation_request',d),client.rpc('decide_assignment_cancellation_request',d)]);
  assert(decisions.every(r=>!r.error) && JSON.stringify(decisions[0].data)===JSON.stringify(decisions[1].data),'concurrent decision replay same logical response');
  const noticeCount=Number(execFileSync('docker',[
    'exec','-i','supabase_db_room-management-system-backend','psql','-X','-qAt','-U','postgres','-d','postgres',
    '-c',`select count(*) from public.notifications where contract_version=1 and event_family='assignment.cancellation_approved' and source_entity_kind='assignment_change_request' and source_entity_id='${jq.requestId}'`
  ],{encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim());
  const requestNoticeAfter=Number(execFileSync('docker',[
    'exec','-i','supabase_db_room-management-system-backend','psql','-X','-qAt','-U','postgres','-d','postgres',
    '-c',`select count(*) from public.notifications where contract_version=1 and recipient_profile_id='${actorProfileId}'::uuid and event_family='assignment.cancellation_requested' and source_entity_kind='assignment_change_request' and source_entity_id='${jq.requestId}' and resolved_at is not null`
  ],{encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim());
  const audits=ok(await client.from('audit_events').select('id').eq('entity_id',jq.requestId).eq('event_type','assignment.cancellation_decided'),'decision audit');
  assert(noticeCount===1 && requestNoticeAfter===1 && audits.length===1,'exactly one typed decision notification/audit and request resolution');

  const unavailable=(f,key=`unavailable-${randomUUID()}`)=>({
    p_actor_profile_id:actorProfileId,p_session_id:sessionId,p_cleaning_target_id:f.target,
    p_expected_assignment_id:f.assignment,p_expected_assignment_version:2,
    p_expected_attempt_id:null,p_expected_execution_version:null,p_reason_code:'MAID_UNAVAILABLE',
    p_idempotency_key:key,p_request_hash:'b'.repeat(64)
  });
  const replayFixture=await fixture();const replayKey=`unavailable-replay-${randomUUID()}`;
  const replays=await Promise.all([
    client.rpc('cancel_unavailable_cleaning_assignment',unavailable(replayFixture,replayKey)),
    client.rpc('cancel_unavailable_cleaning_assignment',unavailable(replayFixture,replayKey))
  ]);
  assert(replays.every(result=>!result.error) && JSON.stringify(replays[0].data)===JSON.stringify(replays[1].data),
    'concurrent unavailable cancellation replay converges to one logical response');
  const unavailableEvidence=Number(execFileSync('docker',[
    'exec','-i','supabase_db_room-management-system-backend','psql','-X','-qAt','-U','postgres','-d','postgres',
    '-c',`select count(*) from private.assignment_unavailability_cancellations where assignment_id='${replayFixture.assignment}'::uuid`
  ],{encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim());
  assert(unavailableEvidence===1,'concurrent unavailable replay creates one immutable evidence row');

  for(let repeat=0;repeat<3;repeat++) {
    const raceFixture=await fixture();
    const results=await Promise.all([
      client.rpc('cancel_unavailable_cleaning_assignment',unavailable(raceFixture)),
      client.from('cleaning_attempts').insert({cleaning_target_id:raceFixture.target,
        assignment_id:raceFixture.assignment,maid_profile_id:maids[0],attempt_number:1,
        assignment_revision:2,status:'scheduled',template_snapshot:{},room_snapshot:{}})
    ]);
    assert(results.filter(result=>!result.error).length===1,'unavailable cancellation versus activation exactly one winner');
    closed(results,/ASSIGNMENT_VERSION_CONFLICT|ASSIGNMENT_NOT_CURRENT|ASSIGNMENT_NOT_FOUND/);
  }
  const reassignFixture=await fixture();
  const unavailableChange=await Promise.all([
    client.rpc('cancel_unavailable_cleaning_assignment',unavailable(reassignFixture)),
    client.rpc('change_cleaning_assignment_prestart',change(reassignFixture))
  ]);
  assert(unavailableChange.filter(result=>!result.error).length===1,
    'unavailable cancellation versus reassignment exactly one winner');
  closed(unavailableChange,/ASSIGNMENT_VERSION_CONFLICT|ASSIGNMENT_NOT_FOUND/);
  console.log('Prestart races PASS: change/activation, change/request, decision/change, unavailable replay/activation/reassignment; no ghost pending or duplicate evidence.');
}
