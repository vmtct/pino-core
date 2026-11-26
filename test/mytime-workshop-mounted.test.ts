import {applyMissionCategoryRehearsal} from "./helpers/pap2394-mission-category-rehearsal";
// PAP-2163 / PAP-2171: actual mounted HO and BO transports on local migrated D1 only.
import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {executeFounderRequest,type FounderRequest} from "../src/transport/founder/founder-transport";
import {executeBoAccessAsPrincipal} from "../src/transport/bo/bo-transport";
import {WORKSHOP_ACCESS} from "../src/transport/ho/mytime-workshop-authority";
const db=env.DB,ctx=()=>createRequestContext("development"),at="2026-11-18T00:00:00.000Z",base="learning/mytime-workshops";
let founder:AccessPrincipal,a:ReturnType<typeof createCanonicalId<"center">>,b:typeof a,mission:string,staff:string,manager:AccessPrincipal;
const ho=(req:FounderRequest)=>executeFounderRequest(env,req,{actorType:"founder",subject:founder.userId});
const bo=(method:string,path:string,body?:unknown)=>executeBoAccessAsPrincipal(env,{method,path,...(body===undefined?{}:{body})},manager);
async function center(){const id=createCanonicalId<"center">();await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,id,"Workshop Center "+id.slice(-5),at,at).run();return id;}
beforeAll(async()=>{await applyMissionCategoryRehearsal(db);
 const boot=await ensureFounderBootstrap(db,ctx(),"qa-mounted-workshop@pino.invalid");await ensurePermissionRegistry(db,ctx());
 founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:boot.founderUserId,email:boot.normalizedEmail};
 a=await center();b=await center();mission=createCanonicalId();staff=createCanonicalId();
 await db.batch([
  db.prepare("INSERT INTO learning_missions(id,code,name,level,status,reconciliation_status,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES(?,?,?,1,'ACTIVE','READY',?,?,?,?)").bind(mission,mission,"Workshop Mission",at,at,founder.userId,founder.userId),
  db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Workshop Global Staff','active',?,?)").bind(staff,at,at)
 ]);
 const access=new AccessService(db),userId=createCanonicalId<"access_user">();
 await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at).run();
 const role=await access.createRole(ctx(),founder,{roleKey:"workshop-test-"+userId.slice(-8),displayName:"QA Workshop Manager",permissionKeys:["team.bo.access",WORKSHOP_ACCESS.BO_VIEW]});
 await access.assignRole(ctx(),founder,{userId,roleId:role,scopeType:"CENTER",scopeId:a});
 manager={userId,staffMemberId:null,externalProvider:"local_password",externalSubject:"qa",email:"qa@pino.invalid"};
});
const data=()=>({name:"QA Mounted Workshop",centerId:a,startAt:"2026-11-29T14:00:00+07:00",endAt:"2026-11-29T17:00:00+07:00",missionIds:[mission],eventLeadStaffId:staff,otherStaffIds:[staff],facebookUrl:"https://www.facebook.com/events/123"});
describe("PAP-2163 mounted Workshop",()=>{
 it("HO create, actual lookup, BO scoped labels, patch and cancel, audit/receipt",async()=>{
  const lookup=await ho({method:"GET",path:base+"/lookup/staff?search=Workshop%20Global"});expect(lookup).toMatchObject({status:200,body:{data:[{id:staff,label:"Workshop Global Staff"}]}});
  const k=createCanonicalId(),first=await ho({method:"POST",path:base,body:data(),idempotencyKey:k});expect(first.status).toBe(201);
  const id=(first.body as {data:{event:{id:string}}}).data.event.id;
  expect(first.body).toMatchObject({data:{event:{id,version:1,references:{eventLead:{id:staff,label:"Workshop Global Staff"},missions:[{id:mission,label:"Workshop Mission"}]}}}});
  expect(await ho({method:"POST",path:base,body:data(),idempotencyKey:k})).toMatchObject({status:200,body:{data:{replayed:true}}});
  const path=base+"/"+id+"?centerId="+a;
  expect(await bo("GET",path)).toMatchObject({status:200,body:{data:{id,references:{eventLead:{label:"Workshop Global Staff"}}}}});
  expect((await bo("GET",base+"/"+id+"?centerId="+b)).status).toBe(403);
  expect((await bo("GET",base+"/lookup/staff?centerId="+a)).status).toBe(405);
  expect((await bo("PATCH",path,{name:"Denied",expectedVersion:1})).status).toBe(405);
  expect((await bo("POST",base+"?centerId="+a,data())).status).toBe(405);
  expect(await ho({method:"PATCH",path:base+"/"+id,body:{name:"Updated",expectedVersion:1},idempotencyKey:createCanonicalId()})).toMatchObject({status:200,body:{data:{event:{name:"Updated",version:2}}}});
  expect(await ho({method:"POST",path:base+"/"+id+"/cancel",body:{expectedVersion:2},idempotencyKey:createCanonicalId()})).toMatchObject({status:200,body:{data:{event:{status:"CANCELLED",version:3}}}});
  const history=await bo("GET",base+"/"+id+"/history?centerId="+a);
  expect(history.status).toBe(200);expect((history.body as {data:{events:unknown[]}}).data.events).toHaveLength(3);
  expect(JSON.stringify(history.body)).not.toContain("facebook.com/events/123");
 },30000);

 it("PAP-2394 mounted lookup filters before pagination and rejects new incompatible Mission",async()=>{
  const refs:string[]=[];
  for(const [i,category] of ["Staff Training",null,"PINO Afterschool","MyTime"].entries()){
   const id=createCanonicalId();
   await db.prepare("INSERT INTO learning_missions(id,code,name,level,status,reconciliation_status,created_at,updated_at,created_by_user_id,updated_by_user_id,category) VALUES(?,?,?,1,'ACTIVE','READY',?,?,?,?,?)").bind(id,"QA-CATEGORY-"+i,"QA Category Mission "+i,at,at,founder.userId,founder.userId,category).run();
   refs.push(id);
  }
  const lookup=await ho({method:"GET",path:base+"/lookup/missions?search=QA%20Category%20Mission&limit=1&offset=1"});
  expect(lookup).toMatchObject({status:200,body:{data:[{id:refs[3],label:"QA Category Mission 3"}]}});
  for(const id of [refs[0],refs[2]])expect((await ho({method:"POST",path:base,body:{...data(),missionIds:[id]},idempotencyKey:createCanonicalId()})).status).toBe(400);
  expect((await ho({method:"POST",path:base,body:{...data(),missionIds:[refs[3]]},idempotencyKey:createCanonicalId()})).status).toBe(201);
 },30000);
 it("Center move excludes previous history for BO and denies former Center",async()=>{
  const first=await ho({method:"POST",path:base,body:{...data(),centerId:b,name:"Private other Center"},idempotencyKey:createCanonicalId()});expect(first.status).toBe(201);
  const id=(first.body as {data:{event:{id:string}}}).data.event.id;
  expect((await bo("GET",base+"/"+id+"?centerId="+a)).status).toBe(404);
  const move=await ho({method:"PATCH",path:base+"/"+id,body:{centerId:a,name:"Visible only now",expectedVersion:1},idempotencyKey:createCanonicalId()});expect(move.status).toBe(200);
  const history=await bo("GET",base+"/"+id+"/history?centerId="+a);
  expect(history.status).toBe(200);expect((history.body as {data:{events:unknown[]}}).data.events).toHaveLength(1);
  expect(JSON.stringify(history.body)).not.toContain("Private other Center");
  expect((await bo("GET",base+"/"+id+"?centerId="+a+"&centerId="+b)).status).toBe(400);
 },30000);
});
