import { createECDH } from 'node:crypto';
import { describe,expect,it,vi } from 'vitest';
import { encryptWebPushAes128Gcm,parseRetryAfter,RfcWebPushProvider,serializeWebPushPayload,validateWebPushProviderConfig } from '../src/modules/notifications/web-push-provider.js';

const decode=(value:string)=>new Uint8Array(Buffer.from(value,'base64url'));
const receiver='BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const auth='BTBZMqHH6r4Tts7J_aSIgg';
const senderPublic='BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
const senderPrivate='yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
const notificationId='60000000-0000-4000-8000-000000000006';
const payload=JSON.stringify({notificationId,title:'PIN 1234 홍길동',body:'raw secret',deepLink:{kind:'cleaningTarget',entityId:'50000000-0000-4000-8000-000000000005'}});
const subscription={endpoint:'https://fcm.googleapis.com/send/opaque?token=%2F',expirationTime:null,keys:{p256dh:receiver,auth}};
const config={subject:'mailto:push@example.com',currentVersion:'v1',current:{publicKey:senderPublic,privateKey:senderPrivate},keyring:{}};

describe('business push lock-screen copy', () => {
  const permit = JSON.parse(payload);
  const summary = { change: 'added', serviceDate: '2028-02-29', roomCount: 1 };
  const generic = { title: '새 업무 알림', body: '앱에서 확인해 주세요' };

  it.each([
    ['added', 'cleaning_assignment_notified', 'cleaningTarget', '청소 배정 추가', '2월 29일 청소할 객실 1개가 추가됐습니다.'],
    ['removed', 'cleaning_assignment_revoked', 'cleaningTarget', '청소 배정 해제', '2월 29일 청소할 객실 1개가 해제됐습니다.'],
    ['removed', 'cleaning_assignment_rolled_over', 'cleaningTarget', '청소 배정 해제', '2월 29일 청소할 객실 1개가 해제됐습니다.'],
    ['removed', 'assignment_cancellation_approved', 'assignmentRequest', '청소 배정 해제', '2월 29일 청소할 객실 1개가 해제됐습니다.'],
  ])('sends the planned date for %s %s and preserves the original v1 fields', (change, category, kind, title, body) => {
    const deepLink = { ...permit.deepLink, kind };
    const input = { ...permit, category, deepLink, assignmentSummary: { ...summary, change } };
    expect(JSON.parse(serializeWebPushPayload(JSON.stringify(input), notificationId))).toEqual({
      payloadVersion: 1, notificationId, title, body, deepLink,
    });
  });

  it.each([
    undefined, null, [], { ...summary, change: 'other' }, { ...summary, roomCount: 2 },
    { ...summary, roomCount: '1' }, { ...summary, roomCount: -1 },
    { ...summary, serviceDate: '2026-02-29' }, { ...summary, serviceDate: '2026-04-31' },
    { ...summary, serviceDate: '0000-02-29' }, { ...summary, serviceDate: '2026-12-05T00:00Z' },
    { ...summary, title: 'private fixture text' },
  ])('keeps the generic v1 notification for an absent or invalid summary %#', (assignmentSummary) => {
    const input = { ...permit, category: 'cleaning_assignment_notified', assignmentSummary };
    expect(JSON.parse(serializeWebPushPayload(JSON.stringify(input), notificationId))).toEqual({
      payloadVersion: 1, notificationId, ...generic, deepLink: permit.deepLink,
    });
  });

  it.each([
    ['added', 'cleaning_assignment_notified', 'payrollCycle'],
    ['added', 'cleaning_assignment_notified', 'assignmentRequest'],
    ['added', 'assignment_cancellation_approved', 'assignmentRequest'],
    ['removed', 'assignment_cancellation_requested', 'assignmentRequest'],
    ['removed', 'assignment_cancellation_approved', 'cleaningTarget'],
    ['removed', 'cleaning_assignment_notified', 'cleaningTarget'],
    ['added', 'cleaning_assignment_rolled_over', 'cleaningTarget'],
    ['removed', 'cleaning_assignment_rolled_over', 'assignmentRequest'],
  ])('uses generic copy for an unrelated %s %s %s combination', (change, category, kind) => {
    const deepLink = { ...permit.deepLink, kind };
    const input = { ...permit, category, deepLink, assignmentSummary: { ...summary, change } };
    expect(JSON.parse(serializeWebPushPayload(JSON.stringify(input), notificationId))).toEqual({
      payloadVersion: 1, notificationId, ...generic, deepLink,
    });
  });
});

describe('RFC Web Push provider',()=>{
  it('matches the RFC 8291 official aes128gcm vector byte for byte',async()=>{
    const body=await encryptWebPushAes128Gcm('When I grow up, I want to be a watermelon',receiver,auth,{salt:decode('DGv6ra1nlYgDCS1FRnbzlw'),senderPrivateKey:decode(senderPrivate),senderPublicKey:decode(senderPublic)});
    expect(Buffer.from(body).toString('base64url')).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  });
  it('uses a short-lived encrypted device test without a business notification or caller-supplied content', async () => {
    const fetcher=vi.fn(async(_url:string|URL|Request,_init?:RequestInit)=>new Response(null,{status:201}));
    const provider = new RfcWebPushProvider(config,fetcher,()=>1000);
    const input = {kind:'device_test',testId:notificationId};
    expect(await provider.send(subscription,JSON.stringify(input),notificationId,5000,'v1')).toEqual({outcome:'accepted'});
    expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get('ttl')).toBe('60');
    expect(await provider.send(subscription,JSON.stringify({...input,body:'override'}),notificationId,5000,'v1')).toEqual({outcome:'payload_rejected'});
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('validates that each configured VAPID public/private key pair matches',async()=>{
    await expect(validateWebPushProviderConfig(config)).resolves.toBeUndefined();
    const other=createECDH('prime256v1');other.generateKeys();
    await expect(validateWebPushProviderConfig({...config,current:{...config.current,privateKey:other.getPrivateKey().toString('base64url')}})).rejects.toThrow();
    for(const subject of ['mailto:not-an-address','mailto:a@example.com?subject=leak','http://example.com','https://user@example.com/contact','https://example.com/contact#fragment']){
      await expect(validateWebPushProviderConfig({...config,subject})).rejects.toThrow();
    }
  });
  it.each([[201,'accepted'],[202,'accepted'],[204,'accepted'],[404,'endpoint_gone'],[410,'endpoint_gone'],[400,'payload_rejected'],[413,'payload_rejected'],[408,'retryable'],[500,'retryable'],[503,'retryable'],[401,'provider_configuration_error'],[403,'provider_configuration_error'],[302,'provider_configuration_error']])('maps provider status %i without reading body',async(status,outcome)=>{
    const fetcher=vi.fn(async()=>new Response(status===204?null:'forbidden raw provider body',{status}));
    const result=await new RfcWebPushProvider(config,fetcher as typeof fetch,()=>1_000).send(subscription,payload,notificationId,5_000,'v1');
    expect(result.outcome).toBe(outcome);expect(fetcher).toHaveBeenCalledOnce();
  });
  it('delivers availability request links through the same privacy-preserving push envelope',async()=>{
    const fetcher=vi.fn(async(_url:string|URL|Request,_init?:RequestInit)=>new Response(null,{status:201}));
    const availability=JSON.stringify({...JSON.parse(payload),deepLink:{kind:'availabilityRequest',entityId:notificationId}});
    expect((await new RfcWebPushProvider(config,fetcher as typeof fetch,()=>1_000).send(subscription,availability,notificationId,5_000,'v1')).outcome).toBe('accepted');
    expect(fetcher).toHaveBeenCalledOnce();
    const encrypted=Buffer.from(fetcher.mock.calls[0]?.[1]?.body as Uint8Array).toString('utf8');
    expect(encrypted).not.toContain('1234');
    expect(encrypted).not.toContain('raw secret');
  });
  it('normalizes Retry-After and keeps endpoint/title/PIN out of encrypted request bytes',async()=>{
    let request:RequestInit|undefined;
    const provider=new RfcWebPushProvider(config,async(_url,init)=>{request=init;return new Response(null,{status:429,headers:{'retry-after':'99999'}});},()=>1_000);
    expect(await provider.send(subscription,payload,notificationId,5_000,'v1')).toEqual({outcome:'retryable',reason:'RATE_LIMITED',retryAfterSeconds:3600});
    const body=Buffer.from(request?.body as Uint8Array).toString('utf8');expect(body).not.toContain('1234');expect(body).not.toContain('홍길동');expect((request?.redirect)).toBe('manual');
    expect(parseRetryAfter(new Date(4_000).toUTCString(),1_000)).toBe(3);
  });
  it('rejects SSRF/disallowed hosts and unknown VAPID versions before fetch',async()=>{
    for(const endpoint of ['http://fcm.googleapis.com/x','https://127.0.0.1/x','https://push.apple.com/x','https://evilpush.apple.com/x','https://fcm.googleapis.com:444/x','https://user@fcm.googleapis.com/x']){
      const fetcher=vi.fn();const result=await new RfcWebPushProvider(config,fetcher as typeof fetch,()=>0).send({...subscription,endpoint},payload,notificationId,5_000,'v1');expect(result.outcome).toBe('provider_configuration_error');expect(fetcher).not.toHaveBeenCalled();
    }
    const fetcher=vi.fn();expect((await new RfcWebPushProvider(config,fetcher as typeof fetch,()=>0).send(subscription,payload,notificationId,5_000,'missing')).outcome).toBe('provider_configuration_error');expect(fetcher).not.toHaveBeenCalled();
  });
  it('maps abort and network failures without leaking raw error detail',async()=>{
    const network=new RfcWebPushProvider(config,vi.fn(async()=>{throw new Error('DNS endpoint secret');}) as typeof fetch,()=>0);
    expect(await network.send(subscription,payload,notificationId,5_000,'v1')).toEqual({outcome:'retryable',reason:'NETWORK_ERROR'});
    expect((await network.send(subscription,payload,notificationId,-1,'v1'))).toEqual({outcome:'retryable',reason:'TIMEOUT'});
  });
});
