import {describe,it,expect,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {SupabaseRoomService} from '../src/modules/rooms/room.service.js';
import {fixedMemoRoomId,normalizeRoomFixedMemo,parseRoomFixedMemoInput,parseRoomFixedMemo} from '../src/modules/rooms/room-fixed-memo-contract.js';
import type {Actor} from '../src/domain/actor.js';
import type {SupabaseClients} from '../src/lib/supabase.js';
import {httpAdmissionRoute} from '../src/modules/developer-reset/http-admission.js';
const roomId='30000000-0000-4000-8000-000000000001',session='50000000-0000-4000-8000-000000000001';
const actor:Actor={authUserId:'10000000-0000-4000-8000-000000000001',profileId:'20000000-0000-4000-8000-000000000001',role:'admin',displayName:'관리자',mustChangePassword:false,accessToken:`e30.${Buffer.from(JSON.stringify({session_id:session})).toString('base64url')}.signature`};
const empty={roomId,memo:null,version:0,updatedAt:null};
const saved={roomId,memo:'화요일마다 청소',version:1,updatedAt:'2026-11-01T01:00:00Z'};
function service(data:unknown=saved,error:unknown=null){const rpc=vi.fn(async()=>({data,error}));return {rpc,api:new SupabaseRoomService({admin:{rpc}} as unknown as SupabaseClients)};}
describe('#711 admin fixed memo batch', () => {
  const ids = Array.from({ length: 121 }, (_, i) =>
    `abc00000-0000-4000-8000-${(i + 1).toString().padStart(12, '0')}`);
  const rows = ids.map(roomId => ({ ...saved, roomId }));
  const request = { roomIds: ids.slice(0, 2) };

  it.each([1, 49, 50])('reads %d distinct rooms in one RPC, preserving request order and public fields', async n => {
    const items = rows.slice(0, n);
    const { api, rpc } = service({ items: items.map(item => ({ ...item, actorId: 'internal' })).reverse() });
    const roomIds = ids.slice(0, n);
    expect(await api.getFixedMemosBatch(actor, { roomIds: roomIds.map(id => id.toUpperCase()) })).toEqual({ items });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('get_room_fixed_memos_batch', {
      p_actor_profile_id: actor.profileId, p_session_id: session, p_room_ids: roomIds
    });
  });

  it('keeps a cleared version distinct from an unwritten memo', async () => {
    const cleared = { ...saved, roomId: ids[0], version: 3, memo: null };
    const unwritten = { ...empty, roomId: ids[1] };
    const { api } = service({ items: [unwritten, cleared] });
    expect(await api.getFixedMemosBatch(actor, request)).toEqual({ items: [cleared, unwritten] });
  });

  it('rejects non-admin, pending password change, invalid token and malformed input before the RPC', async () => {
    const { api, rpc } = service();
    for (const role of ['maid', 'developer'] as const) {
      await expect(api.getFixedMemosBatch({ ...actor, role }, request)).rejects.toMatchObject({ statusCode: 403 });
    }
    await expect(api.getFixedMemosBatch({ ...actor, mustChangePassword: true }, request))
      .rejects.toMatchObject({ code: 'PASSWORD_CHANGE_REQUIRED' });
    await expect(api.getFixedMemosBatch({ ...actor, accessToken: 'invalid' }, request))
      .rejects.toMatchObject({ statusCode: 401 });
    for (const body of [
      {}, null, { ...request, actorId: actor.profileId }, { roomIds: ids[0] }, { roomIds: [] },
      { roomIds: [ids[0], ids[0]?.toUpperCase()] }, { roomIds: ['invalid'] },
      { roomIds: [null] }, { roomIds: ids.slice(0, 51) }, { roomIds: ids }
    ]) {
      await expect(api.getFixedMemosBatch(actor, body)).rejects.toMatchObject({ statusCode: 400, code: 'ROOM_FIXED_MEMO_INVALID' });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it('fails closed on missing, duplicate, extra, foreign or malformed results', async () => {
    for (const data of [
      null, {}, { items: null }, { items: [rows[0]] }, { items: [rows[0], rows[0]] },
      { items: rows.slice(0, 3) }, { items: [rows[0], rows[2]] }, { items: [null, rows[1]] },
      { items: [rows[0], { ...rows[1], version: 0 }] }, { items: [rows[0], { ...rows[1], memo: 'www.example.org' }] }
    ]) {
      await expect(service(data).api.getFixedMemosBatch(actor, request))
        .rejects.toMatchObject({ statusCode: 500, code: 'ROOM_FIXED_MEMO_RESPONSE_INVALID' });
    }
  });

  it.each([
    ['ROOM_NOT_FOUND', 404, 'ROOM_NOT_FOUND'], ['ADMIN_REQUIRED', 403, 'FORBIDDEN'],
    ['PASSWORD_CHANGE_REQUIRED', 403, 'PASSWORD_CHANGE_REQUIRED'], ['SESSION_REVOKED', 401, 'SESSION_REVOKED'],
    ['ROOM_FIXED_MEMO_INVALID', 400, 'ROOM_FIXED_MEMO_INVALID']
  ] as const)('maps %s without returning partial data', async (message, statusCode, code) => {
    const { api } = service({ items: rows.slice(0, 2) }, { message });
    await expect(api.getFixedMemosBatch(actor, request)).rejects.toMatchObject({ statusCode, code });
  });
});

describe('room persistent memo551',()=>{
 it('normalizes clearing and Unicode with strict independent versions',()=>{expect(parseRoomFixedMemoInput({memo:' 화요일마다 청소 ',expectedVersion:0})).toEqual({memo:'화요일마다 청소',expectedVersion:0});expect(normalizeRoomFixedMemo(' \n')).toBeNull();expect(normalizeRoomFixedMemo(null)).toBeNull();expect(normalizeRoomFixedMemo('😀'.repeat(250))).toHaveLength(500);expect(fixedMemoRoomId(roomId.toUpperCase())).toBe(roomId);});
 it.each([undefined,{},[],{memo:'a'},{memo:'a',expectedVersion:-1},{memo:'a',expectedVersion:0.1},{memo:'a',expectedVersion:Number.MAX_SAFE_INTEGER},{memo:'a',expectedVersion:0,roomId}])('rejects malformed input %j',v=>expect(()=>parseRoomFixedMemoInput(v)).toThrow());
 it.each(['x'.repeat(501),'😀'.repeat(251),'\ud800','\udc00','\0','x@y.example','https://example.com','010-1234-5678','PIN: 1234'])('rejects unsafe memo %j',v=>expect(()=>normalizeRoomFixedMemo(v)).toThrow());
 it('returns only safe projection fields and empty baseline',()=>{expect(parseRoomFixedMemo({...saved,actorId:'hidden',pin:'hidden'},roomId)).toEqual(saved);expect(parseRoomFixedMemo(empty,roomId)).toEqual(empty);});
 it.each([{...saved,roomId:'wrong'},{...saved,version:0},{...saved,version:1.5},{...saved,updatedAt:null},{...saved,memo:' untrimmed '},{}])('rejects invalid database output %j',v=>expect(()=>parseRoomFixedMemo(v,roomId)).toThrow());
 it.each(['admin','maid'] as const)('binds %s current session on GET',async role=>{const {api,rpc}=service(empty);expect(await api.getFixedMemo({...actor,role},roomId)).toEqual(empty);expect(rpc).toHaveBeenCalledWith('get_room_fixed_memo',{p_actor_profile_id:actor.profileId,p_session_id:session,p_room_id:roomId});});
 it('binds normalized command and independent CAS',async()=>{const {api,rpc}=service();expect(await api.setFixedMemo(actor,{roomId,body:{memo:' 화요일마다 청소 ',expectedVersion:0},idempotencyKey:'memo-key-001'})).toEqual(saved);expect(rpc).toHaveBeenCalledWith('set_room_fixed_memo',expect.objectContaining({p_memo:'화요일마다 청소',p_expected_version:0,p_session_id:session,p_request_hash:expect.stringMatching(/^[a-f0-9]{64}$/)}));});
 it('blocks maid edits/password gate before any RPC',async()=>{const {api,rpc}=service();await expect(api.setFixedMemo({...actor,role:'maid'},{roomId,body:{memo:null,expectedVersion:0},idempotencyKey:'memo-key-001'})).rejects.toMatchObject({statusCode:403});await expect(api.getFixedMemo({...actor,mustChangePassword:true},roomId)).rejects.toMatchObject({statusCode:403});expect(rpc).not.toHaveBeenCalled();});
 it.each([['ROOM_FIXED_MEMO_FORBIDDEN',403],['STALE_VERSION',409],['ROOM_FIXED_MEMO_INVALID',400],['PASSWORD_CHANGE_REQUIRED',403]] as const)('preserves %s database rejection',async(message,statusCode)=>{const {api}=service(null,{message,code:'P0001'});await expect(api.getFixedMemo(actor,roomId)).rejects.toMatchObject({statusCode,code:message});});
 it('admits only the exact admin write route',()=>{expect(httpAdmissionRoute('PUT',`/v1/rooms/${roomId}/fixed-memo`)).toMatchObject({routeId:'setRoomFixedMemo',rpc:'set_room_fixed_memo',authority:'ACTIVE_SESSION'});expect(httpAdmissionRoute('GET',`/v1/rooms/${roomId}/fixed-memo`)).toBeUndefined();});
 it('preserves immutable history, authorization after waits and no scheduling side effects',()=>{const sql=readFileSync('supabase/migrations/20261101131722_room_fixed_memo.sql','utf8');expect(sql.match(/private\.assert_attempt_actor_session_fresh\(/g)).toHaveLength(3);expect(sql).toContain('a.notified_room_id_snapshot=t.room_id');expect(sql).toContain('a.revision=t.assignment_version');expect(sql).toContain('private.pin_assignment_outbox_evidence(a.id)');expect(sql).toContain('before update or delete');expect(sql).toContain('for update');expect(sql).toContain('current_version<>p_expected_version');expect(sql).not.toMatch(/insert into public\.(cleaning_targets|cleaning_assignments|notification_outbox)/);});
});
