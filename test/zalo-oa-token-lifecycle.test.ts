import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ZaloOaRefreshClient, ZALO_OA_REFRESH_ENDPOINT } from "../src/integrations/zalo-oa/zalo-oa-refresh-client";
import { encodeBase64Url, ZaloOaTokenCipher } from "../src/integrations/zalo-oa/zalo-oa-token-crypto";
import { ZaloOaTokenError } from "../src/integrations/zalo-oa/zalo-oa-token-errors";
import { PINO_ZALO_OA_INTEGRATION_KEY, ZaloOaTokenService } from "../src/integrations/zalo-oa/zalo-oa-token-service";
import { ZaloOaTokenStore } from "../src/integrations/zalo-oa/zalo-oa-token-store";

const NOW = "2026-08-24T02:00:00.000Z";
const ACCESS = "dummy-access-token-original";
const REFRESH = "dummy-refresh-token-original";
const NEW_ACCESS = "dummy-access-token-replacement";
const NEW_REFRESH = "dummy-refresh-token-replacement";
const APP_SECRET = "dummy-app-secret";
const KEY = encodeBase64Url(new Uint8Array(32).fill(7));
let fixtureOrdinal = 0;

describe("Zalo OA token lifecycle", () => {
  it("encrypts bootstrap tokens and returns a safely valid access token without provider I/O", async () => {
    let fetchCount=0;
    const fixture=await createFixture(()=>{fetchCount+=1;return Promise.resolve(response({}));});
    await fixture.service.bootstrapInitial(fixture.context,bootstrapInput(60));
    const row=await rawRow(fixture.store.integrationKey);
    expect(JSON.stringify(row)).not.toContain(ACCESS);
    expect(JSON.stringify(row)).not.toContain(REFRESH);
    expect(row?.access_token_iv).not.toBe(row?.refresh_token_iv);
    await expect(fixture.service.getValidZaloOaAccessToken(fixture.context,NOW)).resolves.toBe(ACCESS);
    expect(fetchCount).toBe(0);
    expect(await auditPayloads()).not.toContain(ACCESS);
    expect(await auditPayloads()).not.toContain(REFRESH);
    expect(await auditPayloads()).not.toContain(APP_SECRET);
    await expect(env.DB.prepare(`UPDATE zalo_oa_token_states SET token_version=token_version+1 WHERE integration_key=?`).bind(fixture.store.integrationKey).run()).rejects.toThrow(/INVALID_UPDATE/);
    await expect(env.DB.prepare(`DELETE FROM zalo_oa_token_states WHERE integration_key=?`).bind(fixture.store.integrationKey).run()).rejects.toThrow(/IMMUTABLE/);
  });

  it.each([
    ["expires_in",{expires_in:"90000"}],
    ["expire_in",{expire_in:"90000"}],
    ["matching spellings",{expires_in:"90000",expire_in:90000}],
  ])("accepts provider access expiry via %s",async(_label,expiry)=>{
    let fetchCount=0;
    const fixture=await createFixture((input,init)=>{
      fetchCount+=1;
      expect(input).toBe(ZALO_OA_REFRESH_ENDPOINT);
      expect(init?.method).toBe("POST");
      expect(new Headers(init?.headers).get("secret_key")).toBe(APP_SECRET);
      if (typeof init?.body !== "string") throw new Error("expected encoded request body");
      expect(init.body).toContain("grant_type=refresh_token");
      return Promise.resolve(response({access_token:NEW_ACCESS,refresh_token:NEW_REFRESH,...expiry}));
    });
    await fixture.service.bootstrapInitial(fixture.context,bootstrapInput(1));
    await expect(fixture.service.getValidZaloOaAccessToken(fixture.context,NOW)).resolves.toBe(NEW_ACCESS);
    expect(fetchCount).toBe(1);
    const state=await fixture.store.read();
    expect(state).toMatchObject({status:"ACTIVE",tokenVersion:2,refreshLeaseId:null});
    await expect(fixture.cipher.decrypt(state!.refreshToken,"refresh",fixture.store.integrationKey)).resolves.toBe(NEW_REFRESH);
    expect(state!.accessExpiresAt).toBe("2026-08-25T03:00:00.000Z");
  });

  it("forces leased refresh after provider token rejection despite a future stored expiry",async()=>{
    let fetchCount=0;
    const fixture=await createFixture(()=>{
      fetchCount+=1;
      return Promise.resolve(response({access_token:NEW_ACCESS,refresh_token:NEW_REFRESH,expires_in:90000}));
    });
    await fixture.service.bootstrapInitial(fixture.context,bootstrapInput(60));
    await expect(fixture.service.refreshAfterProviderTokenRejection(fixture.context,NOW)).resolves.toBe(NEW_ACCESS);
    expect(fetchCount).toBe(1);
    expect(await fixture.store.read()).toMatchObject({status:"ACTIVE",tokenVersion:2,refreshLeaseId:null});
    const audit=await env.DB.prepare(`SELECT action,payload_json FROM audit_events
      WHERE action='integration.zalo_oa_token_refreshed' AND json_extract(payload_json,'$.integrationKey')=?`)
      .bind(fixture.store.integrationKey).first<{action:string;payload_json:string}>();
    expect(audit?.action).toBe("integration.zalo_oa_token_refreshed");
    expect(audit?.payload_json).not.toContain(ACCESS);
    expect(audit?.payload_json).not.toContain(REFRESH);
    expect(audit?.payload_json).not.toContain(NEW_ACCESS);
    expect(audit?.payload_json).not.toContain(NEW_REFRESH);
  });

  it("permits only one concurrent forced refresh for a rejected token version",async()=>{
    let fetchCount=0;
    let releaseProvider:undefined|(()=>void);
    const gate=new Promise<void>(resolve=>{releaseProvider=resolve;});
    const fixture=await createFixture(async()=>{fetchCount+=1;await gate;return response({access_token:NEW_ACCESS,refresh_token:NEW_REFRESH,expires_in:90000});});
    await fixture.service.bootstrapInitial(fixture.context,bootstrapInput(60));
    const winner=fixture.service.refreshAfterProviderTokenRejection(fixture.context,NOW);
    await waitUntil(async()=>Boolean((await fixture.store.read())?.refreshLeaseId));
    const loser=fixture.service.refreshAfterProviderTokenRejection(fixture.context,NOW);
    await Promise.resolve();
    expect(fetchCount).toBe(1);
    releaseProvider!();
    await expect(winner).resolves.toBe(NEW_ACCESS);
    await expect(loser).resolves.toBe(NEW_ACCESS);
    expect(fetchCount).toBe(1);
  });

  it.each([
    ["contradictory expiry",response({access_token:NEW_ACCESS,refresh_token:NEW_REFRESH,expires_in:90000,expire_in:89999})],
    ["missing expiry",response({access_token:NEW_ACCESS,refresh_token:NEW_REFRESH})],
    ["missing access token",response({refresh_token:NEW_REFRESH,expires_in:90000})],
    ["missing refresh token",response({access_token:NEW_ACCESS,expires_in:90000})],
    ["HTTP provider error",response({error:-1,message:"rejected"},{status:400})],
    ["HTTP 200 error payload",response({error:-1,message:"rejected"})],
    ["HTTP 200 error payload with an apparent token pair",response({error:0,access_token:NEW_ACCESS,refresh_token:NEW_REFRESH,expires_in:90000})],
    ["malformed JSON",new Response("not-json",{status:200,headers:{"content-type":"application/json"}})],
  ])("fails closed after dispatched %s",async(_label,providerResponse)=>{
    let fetchCount=0;
    const fixture=await createFixture(()=>{fetchCount+=1;return Promise.resolve(providerResponse);});
    await fixture.service.bootstrapInitial(fixture.context,bootstrapInput(1));
    await expect(fixture.service.getValidZaloOaAccessToken(fixture.context,NOW)).rejects.toMatchObject({code:"ZALO_OA_REFRESH_OUTCOME_UNCERTAIN"});
    expect(fetchCount).toBe(1);
    expect(await fixture.store.read()).toMatchObject({status:"REAUTH_REQUIRED",tokenVersion:1,refreshLeaseId:null,reauthReasonCode:"REFRESH_OUTCOME_UNCERTAIN"});
    await expect(fixture.service.getValidZaloOaAccessToken(fixture.context,NOW)).rejects.toMatchObject({code:"ZALO_OA_REAUTH_REQUIRED"});
    expect(fetchCount).toBe(1);
  });

  it("fails closed after a dispatched network failure without retry",async()=>{
    let fetchCount=0;
    const fixture=await createFixture(()=>{fetchCount+=1;return Promise.reject(new Error("dummy network detail"));});
    await fixture.service.bootstrapInitial(fixture.context,bootstrapInput(1));
    await expect(fixture.service.getValidZaloOaAccessToken(fixture.context,NOW)).rejects.toMatchObject({code:"ZALO_OA_REFRESH_OUTCOME_UNCERTAIN"});
    expect(fetchCount).toBe(1);
    expect(await fixture.store.read()).toMatchObject({status:"REAUTH_REQUIRED"});
  });

  it("keeps the timeout active while reading the provider response body",async()=>{
    let fetchCount=0;
    const cipher=await ZaloOaTokenCipher.fromBase64UrlKey(KEY);
    const store=new ZaloOaTokenStore(env.DB,nextTestIntegrationKey());
    const client=new ZaloOaRefreshClient({appId:"123456",appSecret:APP_SECRET,timeoutMs:100},(_input,init)=>{
      fetchCount+=1;
      return Promise.resolve(new Response(new ReadableStream({
      start(controller) { init?.signal?.addEventListener("abort",()=>controller.error(new Error("aborted")),{once:true}); },
      })));
    });
    const service=new ZaloOaTokenService(store,cipher,client,()=>new Date(NOW));
    const context=createRequestContext("development");
    await service.bootstrapInitial(context,bootstrapInput(1));
    await expect(service.getValidZaloOaAccessToken(context,NOW)).rejects.toMatchObject({code:"ZALO_OA_REFRESH_OUTCOME_UNCERTAIN"});
    expect(fetchCount).toBe(1);
    expect(await store.read()).toMatchObject({status:"REAUTH_REQUIRED"});
  });

  it("keeps the credential ACTIVE when local configuration fails before dispatch",async()=>{
    let fetchCount=0;
    const cipher=await ZaloOaTokenCipher.fromBase64UrlKey(KEY);
    const store=new ZaloOaTokenStore(env.DB,nextTestIntegrationKey());
    const client=new ZaloOaRefreshClient({appId:"",appSecret:APP_SECRET},()=>{fetchCount+=1;return Promise.resolve(response({}));});
    const service=new ZaloOaTokenService(store,cipher,client,()=>new Date(NOW));
    await service.bootstrapInitial(createRequestContext("development"),bootstrapInput(1));
    await expect(service.getValidZaloOaAccessToken(createRequestContext("development"),NOW)).rejects.toMatchObject({code:"ZALO_OA_PRE_DISPATCH_FAILURE"});
    expect(fetchCount).toBe(0);
    expect(await store.read()).toMatchObject({status:"ACTIVE",tokenVersion:1,refreshLeaseId:null});
  });

  it("permits only one concurrent provider refresh for a token version",async()=>{
    let fetchCount=0;
    let releaseProvider:undefined|(()=>void);
    const gate=new Promise<void>(resolve=>{releaseProvider=resolve;});
    const fixture=await createFixture(async()=>{fetchCount+=1;await gate;return response({access_token:NEW_ACCESS,refresh_token:NEW_REFRESH,expires_in:90000});});
    await fixture.service.bootstrapInitial(fixture.context,bootstrapInput(1));
    const winner=fixture.service.getValidZaloOaAccessToken(fixture.context,NOW);
    await waitUntil(async()=>Boolean((await fixture.store.read())?.refreshLeaseId));
    const loser=fixture.service.getValidZaloOaAccessToken(fixture.context,NOW);
    await Promise.resolve();
    expect(fetchCount).toBe(1);
    releaseProvider!();
    await expect(winner).resolves.toBe(NEW_ACCESS);
    await expect(loser).resolves.toBe(NEW_ACCESS);
    expect(fetchCount).toBe(1);
  });

  it("allows lease recovery after an abandoned pre-dispatch lease expires",async()=>{
    const fixture=await createFixture(()=>Promise.resolve(response({})));
    await fixture.service.bootstrapInitial(fixture.context,bootstrapInput(1));
    expect(await fixture.store.acquireRefreshLease(1,"018f0000-0000-7000-8000-000000000001",NOW,"2026-08-24T02:00:15.000Z")).toBe(true);
    expect(await fixture.store.acquireRefreshLease(1,"018f0000-0000-7000-8000-000000000002","2026-08-24T02:00:10.000Z","2026-08-24T02:00:25.000Z")).toBe(false);
    expect(await fixture.store.acquireRefreshLease(1,"018f0000-0000-7000-8000-000000000003","2026-08-24T02:00:15.000Z","2026-08-24T02:00:30.000Z")).toBe(true);
  });

  it("marks reauthorization required when provider rotation succeeds but replacement persistence fails",async()=>{
    let fetchCount=0;
    const cipher=await ZaloOaTokenCipher.fromBase64UrlKey(KEY);
    const store=new FailingReplacementStore(env.DB,nextTestIntegrationKey());
    const client=new ZaloOaRefreshClient({appId:"123456",appSecret:APP_SECRET},()=>{fetchCount+=1;return Promise.resolve(response({access_token:NEW_ACCESS,refresh_token:NEW_REFRESH,expires_in:90000}));});
    const service=new ZaloOaTokenService(store,cipher,client,()=>new Date(NOW));
    const context=createRequestContext("development");
    await service.bootstrapInitial(context,bootstrapInput(1));
    await expect(service.getValidZaloOaAccessToken(context,NOW)).rejects.toMatchObject({code:"ZALO_OA_PERSISTENCE_UNCERTAIN"});
    expect(fetchCount).toBe(1);
    expect(await store.read()).toMatchObject({status:"REAUTH_REQUIRED",tokenVersion:1});
  });

  it("requires an explicit guarded reauthorization to replace a failed state",async()=>{
    const fixture=await createFixture(()=>Promise.resolve(response({error:"unknown"})));
    await fixture.service.bootstrapInitial(fixture.context,bootstrapInput(1));
    await expect(fixture.service.getValidZaloOaAccessToken(fixture.context,NOW)).rejects.toBeInstanceOf(ZaloOaTokenError);
    const previous=await fixture.store.read();
    await fixture.service.reauthorize(fixture.context,{accessToken:NEW_ACCESS,refreshToken:NEW_REFRESH,accessExpiresAt:"2026-08-25T02:00:00.000Z"});
    const current=await fixture.store.read();
    expect(current).toMatchObject({status:"ACTIVE",tokenVersion:2,reauthRequiredAt:null});
    expect(current!.accessToken.iv).not.toBe(previous!.accessToken.iv);
    await expect(fixture.service.getValidZaloOaAccessToken(fixture.context,NOW)).resolves.toBe(NEW_ACCESS);
    await expect(fixture.service.reauthorize(fixture.context,bootstrapInput(60))).rejects.toMatchObject({code:"ZALO_OA_BOOTSTRAP_CONFLICT"});
  });

  it("rejects decryption with the wrong key without revealing token material",async()=>{
    const fixture=await createFixture(()=>Promise.resolve(response({})));
    await fixture.service.bootstrapInitial(fixture.context,bootstrapInput(60));
    const wrong=await ZaloOaTokenCipher.fromBase64UrlKey(encodeBase64Url(new Uint8Array(32).fill(9)));
    const state=(await fixture.store.read())!;
    await expect(wrong.decrypt(state.accessToken,"access",fixture.store.integrationKey)).rejects.toMatchObject({code:"ZALO_OA_PRE_DISPATCH_FAILURE"});
  });
});

class FailingReplacementStore extends ZaloOaTokenStore {
  override replaceAfterRefresh():Promise<boolean> { return Promise.reject(new Error("simulated durable write failure")); }
}

async function createFixture(fetcher:typeof fetch,wait?:(milliseconds:number)=>Promise<void>) {
  const cipher=await ZaloOaTokenCipher.fromBase64UrlKey(KEY);
  const store=new ZaloOaTokenStore(env.DB,nextTestIntegrationKey());
  const client=new ZaloOaRefreshClient({appId:"123456",appSecret:APP_SECRET},fetcher);
  const context=createRequestContext("development");
  const service=new ZaloOaTokenService(store,cipher,client,()=>new Date(NOW),wait);
  return {cipher,store,client,context,service};
}

function bootstrapInput(minutes:number) {
  return {accessToken:ACCESS,refreshToken:REFRESH,accessExpiresAt:new Date(Date.parse(NOW)+minutes*60_000).toISOString()};
}

function response(value:unknown,init?:ResponseInit):Response {
  return new Response(JSON.stringify(value),{status:init?.status??200,headers:{"content-type":"application/json"}});
}

function nextTestIntegrationKey():string { fixtureOrdinal+=1;return `${PINO_ZALO_OA_INTEGRATION_KEY}_TEST_${fixtureOrdinal}`; }
function rawRow(integrationKey:string):Promise<Record<string,unknown>|null> { return env.DB.prepare(`SELECT * FROM zalo_oa_token_states WHERE integration_key=?`).bind(integrationKey).first<Record<string,unknown>>(); }
async function auditPayloads():Promise<string> { return JSON.stringify((await env.DB.prepare(`SELECT payload_json FROM audit_events WHERE action LIKE 'integration.zalo_oa_%'`).all()).results); }
async function waitUntil(predicate:()=>Promise<boolean>):Promise<void> {
  for(let attempt=0;attempt<20;attempt+=1){if(await predicate())return;await new Promise(resolve=>setTimeout(resolve,1));}
  throw new Error("condition not observed");
}
