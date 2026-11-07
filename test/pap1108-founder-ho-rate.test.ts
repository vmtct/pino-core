import {env} from "cloudflare:test";
import {beforeAll,beforeEach,describe,expect,it} from "vitest";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {createFounderRequestContext,createRequestContext} from "../src/app/request-context";
import {executeFounderRequest} from "../src/transport/founder/founder-transport";
import {dispatchFounderStaffRate} from "../src/transport/founder/founder-staff-rate";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {StaffPrivateDataService} from "../src/app/staff-private-data-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {StaffCompensationService} from "../src/modules/workforce/application/staff-compensation-service";

const staging={...env,APP_ENV:"staging"} as Env;
const production={...env,APP_ENV:"production"} as Env;
let staffId:CanonicalId<"staff_member">;
let userId:CanonicalId<"access_user">;
const actor=()=>({actorType:"founder" as const,subject:userId,email:"founder-fixture@example.invalid"});
const path=()=>`workforce/staff/${staffId}/compensation`;
const request=(method:string,body?:unknown,extraPath="")=>({method,path:path()+extraPath,body,idempotencyKey:"pap1108-isolated-test"});

// PAP-1595 / Epic PAP-1063: inspect only audit content, excluding opaque
// identity fields. A random Staff UUID can legitimately contain rate digits.
function auditWithoutOpaqueIdentities(payloadJson:string):Record<string,unknown>{
 const parsed:unknown=JSON.parse(payloadJson);
 if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))throw new Error("INVALID_AUDIT_PAYLOAD");
 const content={...parsed} as Record<string,unknown>;
 delete content.staffMemberId;
 delete content.actorSubject;
 return content;
}
describe("PAP-1108 founder HO Staff rate isolated Core transport",()=>{
 beforeAll(async()=>{
   staffId=createCanonicalId<"staff_member">();userId=createCanonicalId<"access_user">();
   const time=new Date().toISOString();
   await env.DB.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'PAP1108 HO Rate Test','active',?,?)")
    .bind(staffId,time,time).run();
   await env.DB.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)")
    .bind(userId,staffId,time,time).run();
 });
 beforeEach(async()=>{await env.DB.prepare("DELETE FROM workforce_staff_compensation_history WHERE staff_member_id=?").bind(staffId).run()});
 it("blocks production even for Founder; does not expose a salary writer on BO",async()=>{
  const response=await dispatchFounderStaffRate(production,request("GET"),actor(),createFounderRequestContext("production",actor()));
  expect(response?.status).toBe(404);
 });
 it("requires explicit reason and valid input, accepts one legitimate effective rate",async()=>{
  const empty=await executeFounderRequest(staging,request("POST",{effectiveFrom:"2026-12-01",amountMinor:32000,note:""}),actor());
  expect(empty.status).toBe(400);
  const valid=await executeFounderRequest(staging,request("POST",{effectiveFrom:"2026-12-01",amountMinor:32000,note:"Annual adjustment"}),actor());
  expect(valid.status).toBe(201);
  const data=(valid.body as {data:{amountMinor:number;effectiveFrom:string;id:string}}).data;
  expect(data).toMatchObject({amountMinor:32000,effectiveFrom:"2026-12-01"});
  const view=await executeFounderRequest(staging,request("GET"),actor());
  expect(view.status).toBe(200);
  expect((view.body as {data:unknown[]}).data).toHaveLength(1);
  const duplicate=await executeFounderRequest(staging,request("POST",{effectiveFrom:"2026-12-01",amountMinor:33000,note:"Duplicate"}),actor());
  expect(duplicate.status).toBe(409);
 });
 it("creates audit and supports versioned correction with CAS",async()=>{
  const created=await executeFounderRequest(staging,request("POST",{effectiveFrom:"2026-08-01",amountMinor:26000,note:"Initial"}),actor());
  expect(created.status).toBe(201);
  const id=(created.body as {data:{id:string}}).data.id;
  const patch=await executeFounderRequest(staging,request("PATCH",{amountMinor:27500,expectedVersion:1,note:"Correction"}, "/"+id),actor());
  expect(patch.status).toBe(200);
  const conflict=await executeFounderRequest(staging,request("PATCH",{amountMinor:28000,expectedVersion:1,note:"Stale"},"/"+id),actor());
  expect(conflict.status).toBe(409);
  const audit=await env.DB.prepare("SELECT action,payload_json FROM audit_events WHERE subject_id=?").bind(id).all<{action:string;payload_json:string}>();
  expect(audit.results.map(x=>x.action).sort()).toEqual(["WORKFORCE_STAFF_COMPENSATION_CORRECTED","WORKFORCE_STAFF_COMPENSATION_CREATED"]);
  for(const record of audit.results)
   expect(JSON.stringify(auditWithoutOpaqueIdentities(record.payload_json))).not.toContain("27500");
 });
 it("PAP-1595 protects monetary audit fields without false-positive on opaque Staff UUID",()=>{
  const identity="01a1b45f-39db-75f5-9e03-f5a12227500f";
  const safe=JSON.stringify({staffMemberId:identity,actorSubject:identity,effectiveFrom:"2026-08-01"});
  expect(JSON.stringify(auditWithoutOpaqueIdentities(safe))).not.toContain("27500");
  const leaked=JSON.stringify({staffMemberId:identity,effectiveFrom:"2026-08-01",amountMinor:27500});
  expect(JSON.stringify(auditWithoutOpaqueIdentities(leaked))).toContain("27500");
  const leakedText=JSON.stringify({staffMemberId:identity,privateNote:"Corrected to 27500"});
  expect(JSON.stringify(auditWithoutOpaqueIdentities(leakedText))).toContain("27500");
 });
 it("rejects a non-Founder rate writer even when private Staff read is permitted",async()=>{
  const staffPrincipal={userId,staffMemberId:staffId,externalProvider:"local_password",externalSubject:"fixture",email:"fixture@example.invalid"} as AccessPrincipal;
  const readable={authorize:async()=>{}} as unknown as Pick<StaffPrivateDataService,"authorize">;
  const noCompensationGrant={authorize:()=>Promise.reject(new Error("COMPENSATION_DENIED"))} as unknown as Pick<AccessService,"authorize">;
  const service=new StaffCompensationService(env.DB,readable,noCompensationGrant);
  await expect(service.create(createRequestContext("staging"),staffPrincipal,staffId,{effectiveFrom:"2026-12-05",amountMinor:32000,note:"Unauthorized"})).rejects.toThrow("COMPENSATION_DENIED");
  const persisted=await env.DB.prepare("SELECT COUNT(*) AS count FROM workforce_staff_compensation_history WHERE staff_member_id=?").bind(staffId).first<{count:number}>();
  expect(persisted?.count).toBe(0);
 });
 it("derives effective rate intervals from one truth, without overwriting earlier rates",async()=>{
  const first=await executeFounderRequest(staging,request("POST",{effectiveFrom:"2026-06-01",amountMinor:26000,note:"Base"}),actor());
  const second=await executeFounderRequest(staging,request("POST",{effectiveFrom:"2026-09-01",amountMinor:33000,note:"Increase"}),actor());
  expect(first.status).toBe(201);
  expect(second.status).toBe(201);
  const response=await executeFounderRequest(staging,request("GET"),actor());
  expect(response.status).toBe(200);
  const records=(response.body as {data:Array<{effectiveFrom:string;periodUntilExclusive:string|null;amountMinor:number}>}).data;
  expect(records.map(x=>({effectiveFrom:x.effectiveFrom,until:x.periodUntilExclusive,amount:x.amountMinor}))).toEqual([
   {effectiveFrom:"2026-09-01",until:null,amount:33000},
   {effectiveFrom:"2026-06-01",until:"2026-09-01",amount:26000}
  ]);
  const persisted=await env.DB.prepare("SELECT effective_from,amount_minor FROM workforce_staff_compensation_history WHERE staff_member_id=? ORDER BY effective_from DESC").bind(staffId).all<{effective_from:string;amount_minor:number}>();
  expect(persisted.results).toEqual([
   {effective_from:"2026-09-01",amount_minor:33000},
   {effective_from:"2026-06-01",amount_minor:26000}
  ]);
 });
 it("does not interpret a mismatched Founder context as authorization",async()=>{
  const staffPrincipal={userId,staffMemberId:staffId,externalProvider:"local_password",externalSubject:"fixture",email:"fixture@example.invalid"} as AccessPrincipal;
  const forbidden={authorize:()=>Promise.reject(new Error("PRIVATE_DENIED"))} as unknown as Pick<StaffPrivateDataService,"authorize">;
  const deniedAccess={authorize:()=>Promise.reject(new Error("BO_DENIED"))} as unknown as Pick<AccessService,"authorize">;
  const s=new StaffCompensationService(env.DB,forbidden,deniedAccess);
  const forged={...createRequestContext("staging"),actor:{actorType:"founder" as const,subject:createCanonicalId<"access_user">()}};
  await expect(s.create(forged,staffPrincipal,staffId,{effectiveFrom:"2026-11-01",amountMinor:32000,note:"Rejected"})).rejects.toThrow("PRIVATE_DENIED");
 });
});
