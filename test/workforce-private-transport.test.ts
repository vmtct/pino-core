import{env,SELF}from"cloudflare:test";
import{describe,expect,it}from"vitest";
import type{AccessPrincipal}from"../src/modules/access-control/domain/types";
import{createCanonicalId}from"../src/platform/ids/canonical-id";
import{executeWorkforceAsPrincipal}from"../src/transport/workforce/workforce-transport";

const unknown:AccessPrincipal={userId:createCanonicalId<"access_user">(),staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:unknown-workforce",email:"unknown-workforce@pino.invalid"};

describe("private Workforce transport",()=>{
  it("is not exposed through public fetch",async()=>{for(const method of["GET","POST"])expect((await SELF.fetch("https://core.test/internal/workforce/profile",{method})).status).toBe(404);});
  it("does not let client Staff targets establish canonical identity",async()=>{
    const result=await executeWorkforceAsPrincipal(env,{method:"GET",path:"profile",body:{t:"legacy-mobile",username:"legacy",targetStaffMemberId:"01900000-0000-7000-8000-000000000000"}},unknown);
    expect(result.status).toBe(403);
    expect(result.body).toMatchObject({error:{code:"ACCESS_PRINCIPAL_UNKNOWN"}});
    expect((await env.DB.prepare("SELECT count(*) count FROM access_users WHERE id NOT IN (SELECT founder_user_id FROM access_bootstrap_state)").first<{count:number}>())?.count).toBe(0);
  });

});