import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { IapAdmissionRpc, iapAdmissionForEnv } from "../src/transport/integrations/iap-admission-rpc";
import { IAP_STAGING_ORIGIN as origin, IapApplicationAdmission } from "../src/modules/access-control/application/iap-application-admission";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { DomainError } from "../src/platform/errors/domain-error";

const payload={origin,email:"founder@example.invalid",password:"synthetic-fixture"};
const value={userId:"fixture",email:payload.email,expiresAt:"2030-01-01T00:00:00.000Z",session:"iap1.synthetic.envelope"};
function fixture(error?: Error){
  const calls:string[]=[];
  const fake={login(){calls.push("login");return error ? Promise.reject(error) : Promise.resolve(value);},status(){calls.push("status");return error ? Promise.reject(error) : Promise.resolve({userId:value.userId,email:value.email,expiresAt:value.expiresAt});},logout(){calls.push("logout");return error ? Promise.reject(error) : Promise.resolve({revoked:true});}};
  return {calls,rpc:new IapAdmissionRpc(()=>Promise.resolve(fake as unknown as IapApplicationAdmission))};
}
describe("PAP-2831 private IAP RPC contract",()=>{
  it("validates host, exact payload and bounds before authority calls",async()=>{
    const f=fixture();
    for(const bad of [{...payload,origin:"https://founder.pinohouse.art"},{...payload,actor:"forged"},null,{...payload,password:"a".repeat(257)}]) expect(await f.rpc.login(bad)).toEqual({ok:false,code:"invalid"});
    expect(await f.rpc.status({origin,session:"x",actor:"forged"})).toEqual({ok:false,code:"invalid"});
    expect(f.calls).toEqual([]);
  });
  it("sanitized success and strict status/logout",async()=>{
    const f=fixture();expect(await f.rpc.login(payload)).toEqual({ok:true,value});
    expect(await f.rpc.status({origin,session:value.session})).toEqual({ok:true,value:{userId:value.userId,email:value.email,expiresAt:value.expiresAt}});
    expect(await f.rpc.logout({origin,session:value.session})).toEqual({ok:true,value:{revoked:true}});
    expect(f.calls).toEqual(["login","status","logout"]);
  });
  it("maps known domain failures without leaking exception details",async()=>{
    for(const [code,expected] of [[ErrorCode.AccessStaffPasswordInvalidCredentials,"invalid"],[ErrorCode.AccessStaffPasswordChangeRequired,"change"],[ErrorCode.AccessPermissionDenied,"denied"],[ErrorCode.AccessStaffPasswordLocked,"rate"],[ErrorCode.AccessStaffPasswordSessionInvalid,"invalid"]] as const){
      const f=fixture(new DomainError({code,message:"must never appear on wire",category:"forbidden",httpStatus:403}));
      expect(await f.rpc.login(payload)).toEqual({ok:false,code:expected});
    }
    expect(await fixture(new Error("secret")).rpc.login(payload)).toEqual({ok:false,code:"unavailable"});
  });
  it("no key or wrong environment fails closed before any database work",async()=>{
    const cfg: Parameters<typeof iapAdmissionForEnv>[0]={DB:env.DB,APP_ENV:"staging",STAFF_PASSWORD_PEPPER:"local-synthetic-iap-contract-pepper-not-a-real-secret"};
    for(const c of [cfg,{...cfg,APP_ENV:"production" as const,IAP_SESSION_ENVELOPE_KEY:"A".repeat(43)},{...cfg,IAP_SESSION_ENVELOPE_KEY:"wrong"},{...cfg,STAFF_PASSWORD_PEPPER:"",IAP_SESSION_ENVELOPE_KEY:"A".repeat(43)}]) expect(await iapAdmissionForEnv(c)).toBeNull();
    expect(await new IapAdmissionRpc(()=>Promise.resolve(null)).login(payload)).toEqual({ok:false,code:"unavailable"});
    expect(await iapAdmissionForEnv({...cfg,IAP_SESSION_ENVELOPE_KEY:"A".repeat(43)})).toBeInstanceOf(IapApplicationAdmission);
  });
});
