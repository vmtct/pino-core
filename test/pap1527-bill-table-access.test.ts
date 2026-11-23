// PAP-1527 / PAP-1362: native BO/HO control planes and live Access kernel.
import "./helpers/enable-legacy-person-actor-fixture-views";
import {env} from "cloudflare:test";
import {beforeAll,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {BillDraftService} from "../src/modules/billing/application/bill-draft-service";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {executeBoAccessAsPrincipal} from "../src/transport/bo/bo-transport";
import {executeFounderRequest} from "../src/transport/founder/founder-transport";

const db=env.DB,center=createCanonicalId<"center">(),other=createCanonicalId<"center">(),
 payer=createCanonicalId<"parent_user">(),context=()=>createRequestContext("development");
let founder:AccessPrincipal;
const access=new AccessService(db);
beforeAll(async()=>{
 const boot=await ensureFounderBootstrap(db,context(),"pap1527-founder@pino.invalid");
 await ensurePermissionRegistry(db,context());
 founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",
  externalSubject:`local-password:${boot.founderUserId}`,email:boot.normalizedEmail};
 const at=new Date().toISOString();
 for(const c of [center,other])await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
  .bind(c,"pap1527-"+c,"Synthetic Center",at,at).run();
 await db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,'Do not disclose','ACTIVE',?,?,1)").bind(payer,at,at).run();
 await new BillDraftService(db).create(context(),{centerId:center,payerParentUserId:payer,
  billDiscountMinor:0,dueOn:null,note:"",actorUserId:founder.userId,
  idempotencyKeyHash:"a".repeat(64),requestFingerprint:"b".repeat(64)});
});
async function user(keys:string[]){
 const userId=createCanonicalId<"access_user">(),at=new Date().toISOString();
 await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at).run();
 const role=await access.createRole(context(),founder,{roleKey:"pap1527-"+userId,displayName:"Synthetic billing reader",permissionKeys:keys});
 await access.assignRole(context(),founder,{userId,roleId:role,scopeType:"CENTER",scopeId:center});
 return {userId,staffMemberId:null,externalProvider:"local_password",externalSubject:`local-password:${userId}`,email:"synthetic@pino.invalid"} as AccessPrincipal;
}
const read=(principal:AccessPrincipal,c=center)=>executeBoAccessAsPrincipal(env,{method:"GET",path:`billing/bill-table/center/${c}`},principal);
it("billing-only Center reader sees financial references and explicit redaction",async()=>{
 const reader=await user(["team.bo.access","billing.view"]);
 const result=await read(reader);expect(result.status).toBe(200);
 expect(result.body).toMatchObject({data:{scopeCenterId:center,items:[{
  payerParentUserId:payer,payerDisplay:{state:"REDACTED",label:null},status:"DRAFT",
  financialSource:"DRAFT_SNAPSHOT",collectedAmountMinor:0,
 }]}});
 expect(JSON.stringify(result.body)).not.toContain("Do not disclose");
 expect((await read(reader,other)).status).toBe(403);
 await db.prepare("UPDATE access_users SET status='suspended' WHERE id=?").bind(reader.userId).run();
 expect((await read(reader)).status).toBe(403);
});
it("BO entry and billing grant are independent, no job-title shortcut",async()=>{
 expect((await read(await user(["team.bo.access"]))).status).toBe(403);
 expect((await read(await user(["billing.view"]))).status).toBe(403);
 expect((await read(founder)).status).toBe(200);
});
it("HO denies a BO billing reader even with spoofed Founder actor type",async()=>{
 const reader=await user(["team.bo.access","billing.view"]);
 const request={method:"GET",path:`billing/bill-table/center/${center}?limit=1`};
 expect((await executeFounderRequest(env,request,{actorType:"founder",subject:reader.userId})).status).toBe(403);
 const result=await executeFounderRequest(env,request,{actorType:"founder",subject:founder.userId});
 expect(result.status).toBe(200);
 expect(result.body).toMatchObject({data:{scopeCenterId:center,items:[{payerDisplay:{state:"REDACTED",label:null}}]}});
});
