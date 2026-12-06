import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../src/lib/app-error.js';
import { requestHash } from '../src/lib/command.js';
import { runPerformerCorrection, type PerformerCorrectionAction, type PerformerCorrectionRpc } from '../src/modules/assignments/performer-corrections.js';
import { openApiDocument } from '../supabase/functions/_shared/openapi.js';

const id = (n:number) => 'a6570000-0000-4000-8000-' + String(n).padStart(12, '0');
const admin={profileId:id(1),role:'admin'}, previous=id(2), next=id(3), session=id(4);
const base={targetId:id(5),assignmentId:id(6),submissionId:id(7),previousMaidProfileId:previous,maidProfileId:next,
  previousDelta:-14000,newDelta:14000,sourceWeekStart:'2026-11-16',settlementWeekStart:'2026-11-30',stage:'paid'};
const preview={...base,canConfirm:true,expiresAt:'2026-12-01T00:05:00Z',previewToken:'synthetic-signed-token'};
const receipt={...base,correctionId:id(8),operationalAssignmentId:null};
const history={...base,correctionId:id(8),revision:3,reason:'업무 인계',recordedAt:'2026-12-01T00:02:00Z',
  postedPreviousDelta:-14000,postedNewDelta:14000,lastPostedWeekStart:'2026-11-30'};
function execute(rpc:PerformerCorrectionRpc, action:PerformerCorrectionAction, body?:unknown, query='', role=admin, key='performer-test-1') {
  return runPerformerCorrection(rpc,action,role,session,new URLSearchParams(query),body,key,(s,c,m)=>new AppError(s,c,m));
}
describe('#657 담당자 교대와 정산 API',()=>{
  it.each(['unstarted','in_progress','field_completed','submitted','rejected','approved','paid'])('각 단계에서 권한을 확인하고 미리보기 결과를 전달한다 %s',async stage=>{
    const data={...preview,stage,...(['paid','approved'].includes(stage)?{}:{submissionId:null,previousDelta:0,newDelta:0})};
    const rpc=vi.fn().mockResolvedValue({data:{...data,privateDecision:'hidden'},error:null});
    expect(await execute(rpc,'preview',{assignmentId:id(6),maidProfileId:next,reason:'  업무 인계  '})).toEqual(data);
    expect(rpc).toHaveBeenCalledWith('preview_cleaning_performer_correction',{p_actor_profile_id:admin.profileId,p_session_id:session,
      p_assignment_id:id(6),p_submission_id:null,p_maid_profile_id:next,p_reason:'업무 인계'});
  });
  it('지급 후 차액은 부호를 보존하고 같은 확인을 재전송하면 동일 요청으로 전달한다',async()=>{
    const rpc=vi.fn().mockResolvedValue({data:receipt,error:null});
    for(let i=0;i<2;i++) expect(await execute(rpc,'confirm',{previewToken:preview.previewToken})).toEqual(receipt);
    expect(rpc.mock.calls[0]).toEqual(['confirm_cleaning_performer_correction',{p_actor_profile_id:admin.profileId,p_session_id:session,
      p_preview_token:preview.previewToken,p_idempotency_key:'performer-test-1',
      p_request_hash:requestHash({actorProfileId:admin.profileId,command:'cleaning.performer_correction',previewToken:preview.previewToken})}]);
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
    expect(receipt.previousDelta+receipt.newDelta).toBe(0);
  });
  it('관리자와 교대 당사자에게 이력을 제공하고 다른 메이드의 결과는 노출하지 않는다',async()=>{
    const rpc=vi.fn().mockResolvedValue({data:{items:[history],hasMore:true,nextBeforeRevision:3},error:null});
    for(const actor of [admin,{role:'maid',profileId:previous},{role:'maid',profileId:next}])
      expect(await execute(rpc,'history',undefined,'assignmentId='+id(6)+'&beforeRevision=4&limit=1',actor))
        .toEqual({items:[history],hasMore:true,nextBeforeRevision:3});
    await expect(execute(rpc,'history',undefined,'assignmentId='+id(6)+'&limit=1',{role:'maid',profileId:id(9)}))
      .rejects.toMatchObject({code:'PERFORMER_CORRECTION_FAILED'});
  });
  it('검수 전 교대는 당시 차액과 후속 승인 때 기록한 차액을 구별한다',async()=>{
    const row={...history,stage:'submitted',previousDelta:0,newDelta:0};
    const rpc=vi.fn().mockResolvedValue({data:{items:[row],hasMore:false,nextBeforeRevision:null},error:null});
    const res=await execute(rpc,'history',undefined,'submissionId='+id(7));
    expect(res).toMatchObject({items:[{previousDelta:0,newDelta:0,postedPreviousDelta:-14000,postedNewDelta:14000}]});
  });
  it('승인 전 A→B→C 교대에서 C에게만 후속 수익이 이전된 이력을 읽는다',async()=>{
    const row={...history,stage:'submitted',previousDelta:0,newDelta:0,postedPreviousDelta:0,postedNewDelta:14000};
    const rpc=vi.fn().mockResolvedValue({data:{items:[row],hasMore:false,nextBeforeRevision:null},error:null});
    expect(await execute(rpc,'history',undefined,'assignmentId='+id(6))).toMatchObject({items:[row]});
  });
  it('교대 명령은 관리자만 요청하며 요청에 본문·대상·키 오류가 있으면 RPC 전에 거부한다',async()=>{
    const rpc=vi.fn();
    for(const body of [{},{assignmentId:id(6),submissionId:id(7),maidProfileId:next,reason:'업무 인계'},
      {assignmentId:id(6),maidProfileId:next,reason:'\n\t'}, {assignmentId:id(6),maidProfileId:next,reason:'x',delta:100}])
      await expect(execute(rpc,'preview',body)).rejects.toMatchObject({statusCode:400});
    await expect(execute(rpc,'preview',{},'',{profileId:previous,role:'maid'})).rejects.toMatchObject({statusCode:403});
    await expect(execute(rpc,'confirm',{previewToken:'valid-token'},'',admin,'x')).rejects.toMatchObject({statusCode:400});
    await expect(execute(rpc,'history',undefined,'assignmentId='+id(6)+'&assignmentId='+id(7))).rejects.toMatchObject({statusCode:400});
    expect(rpc).not.toHaveBeenCalled();
  });
  it('accepts a supplementary character in a reason and rejects either half by itself before RPC', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: preview, error: null });
    const body = { assignmentId: id(6), maidProfileId: next };
    const reason = String.fromCodePoint(0x1f9f9);
    for (const invalid of ['\uD83E', '\uDDF9']) {
      await expect(execute(rpc, 'preview', { ...body, reason: invalid })).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(rpc).not.toHaveBeenCalled();
    await expect(execute(rpc, 'preview', { ...body, reason })).resolves.toEqual(preview);
    expect(rpc).toHaveBeenCalledWith('preview_cleaning_performer_correction', expect.objectContaining({ p_reason: reason }));
  });
  it.each([['PERFORMER_PREVIEW_STALE',409],['IDEMPOTENCY_KEY_REUSED',409],['PERFORMER_WORK_NOT_FOUND',404],
    ['PERFORMER_ACCESS_REQUIRED',403],['invalid raw details',500]])('오류 응답을 구분한다 %s',async(message,statusCode)=>{
    const rpc=vi.fn().mockResolvedValue({data:null,error:{message}});
    await expect(execute(rpc,'confirm',{previewToken:'valid-token'})).rejects.toMatchObject({statusCode});
  });
  it('OpenAPI가 관리자 확정 및 메이드 자기 이력 조회 계약을 제공한다',()=>{
    const path=openApiDocument.paths['/v1/cleaning/performer-corrections'];
    expect(path.post['x-required-roles']).toEqual(['admin']);
    expect(path.get['x-required-roles']).toEqual(['admin','maid']);
    expect(path.post.parameters[0]?.name).toBe('Idempotency-Key');
  });
});
