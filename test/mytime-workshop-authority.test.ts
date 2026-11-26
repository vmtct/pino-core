import {applyMissionCategoryRehearsal} from "./helpers/pap2394-mission-category-rehearsal";
// PAP-2171 / PAP-2163: isolated real D1 canonical access and global Staff lookup.
import {env} from "cloudflare:test";
import {beforeAll,describe,it,expect} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createFounderRequestContext,createRequestContext} from "../src/app/request-context";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import type {WorkshopCaller} from "../src/modules/learning-mission/application/mytime-workshop-service";
import {WorkshopAccessAdapter,WorkshopReferenceAdapter,workshopFounderPrincipal,WORKSHOP_ACCESS} from "../src/transport/ho/mytime-workshop-authority";
const db=env.DB,access=new AccessService(db),ctx=()=>createRequestContext("development"),at="2026-11-18T00:00:00.000Z";
let founder:AccessPrincipal,ho:WorkshopCaller,a:ReturnType<typeof createCanonicalId<"center">>,b:typeof a,staff:ReturnType<typeof createCanonicalId<"staff_member">>;
async function center(){const id=createCanonicalId<"center">();await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,id,"QA Center",at,at).run();return id;}
async function manager(keys:string[],scope:typeof a|null){
 const userId=createCanonicalId<"access_user">();await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at).run();
 const role=await access.createRole(ctx(),founder,{roleKey:"workshop-"+userId.slice(-12),displayName:"QA Workshop Role",permissionKeys:keys});
 await access.assignRole(ctx(),founder,{userId,roleId:role,scopeType:scope?"CENTER":"GLOBAL",scopeId:scope});
 const principal:AccessPrincipal={userId,staffMemberId:null,externalProvider:"local_password",externalSubject:"qa",email:"qa@pino.invalid"};
 const caller:WorkshopCaller={surface:"BO",actorId:userId,context:{...ctx(),actor:{actorType:"user",actorId:userId,subject:"qa"}}};
 return {principal,caller,adapter:new WorkshopAccessAdapter(access,principal)};
}
beforeAll(async()=>{await applyMissionCategoryRehearsal(db);
 const boot=await ensureFounderBootstrap(db,ctx(),"qa-workshop-authority@pino.invalid");await ensurePermissionRegistry(db,ctx());
 ho={surface:"HO",actorId:boot.founderUserId,context:createFounderRequestContext("development",{actorType:"founder",subject:boot.founderUserId})};
 founder=await workshopFounderPrincipal(db,ho);a=await center();b=await center();staff=createCanonicalId<"staff_member">();
 await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'QA Workshop Global Staff','active',?,?)").bind(staff,at,at).run();
});
describe("PAP-2171 actual canonical Workshop authority",()=>{
 it("actual Founder HO global grants and minimal unassigned global Staff lookup",async()=>{
  const authority=new WorkshopAccessAdapter(access,founder);await authority.authorizeHo(ho,"manage");
  const refs=new WorkshopReferenceAdapter(db,access,founder,authority);await refs.requireActiveCenter(ho,b);await refs.requireActiveStaff(ho,staff);
  expect(await refs.lookup(ho,"staff","QA Workshop Global Staff",20,0)).toEqual([{id:staff,label:"QA Workshop Global Staff"}]);
  expect(await refs.lookup(ho,"centers","QA Center",20,0)).toEqual(expect.arrayContaining([{id:a,label:"QA Center"},{id:b,label:"QA Center"}]));
 });
 it("BO Center permission intersection and no Manager global or impersonated HO authority",async()=>{
  const m=await manager(["team.bo.access",WORKSHOP_ACCESS.BO_VIEW],a);
  await expect(m.adapter.authorizeBoRead(m.caller,a)).resolves.toBeUndefined();
  await expect(m.adapter.authorizeBoRead(m.caller,b)).rejects.toThrow();
  await expect(m.adapter.authorizeHo({...m.caller,surface:"HO"},"manage")).rejects.toThrow();
  const g=await manager(["team.bo.access",WORKSHOP_ACCESS.BO_VIEW],null);
  await expect(g.adapter.authorizeBoRead(g.caller,a)).rejects.toThrow();
  const no=await manager(["team.bo.access"],a);await expect(no.adapter.authorizeBoRead(no.caller,a)).rejects.toThrow();
  const refs=new WorkshopReferenceAdapter(db,access,m.principal,m.adapter);await expect(refs.lookup(m.caller,"staff","",20,0)).rejects.toThrow();
 });
});
