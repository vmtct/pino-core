import "./helpers/enable-legacy-person-actor-fixture-views";
import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {PathProgramService} from "../src/modules/catalog/application/path-program-service";
import {SpecialtyCatalogService} from "../src/modules/catalog/application/specialty-catalog-service";
import {SessionService} from "../src/modules/delivery/application/session-service";
import {StudentProfileService} from "../src/modules/identity/application/student-profile-service";
import {SubscriptionService} from "../src/modules/membership/application/subscription-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {executeBoAccessAsPrincipal,type BoAccessRequest} from "../src/transport/bo/bo-transport";

const db=env.DB;
const at="2026-09-30T05:00:00.000Z";
const context=()=>createRequestContext("development");
let founder:AccessPrincipal;
let actorId:CanonicalId<"access_user">;
let centerId:CanonicalId<"center">;
let pathId:CanonicalId<"path_program">;
let moduleId:CanonicalId<"specialty_module">;
let studentId:CanonicalId<"student_profile">;
let parentId:CanonicalId<"parent_user">;
let subscriptionId:CanonicalId<"subscription">;
beforeAll(async()=>{
  const bootstrap=await ensureFounderBootstrap(db,context(),"specialty-founder@pino.invalid");
  await ensurePermissionRegistry(db,context());
  actorId=bootstrap.founderUserId;
  founder={userId:actorId,staffMemberId:null,externalProvider:"local_password",externalSubject:"specialty-founder",email:bootstrap.normalizedEmail};
  centerId=createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
    .bind(centerId,"specialty-bo","Specialty BO",at,at).run();
  const paths=new PathProgramService(db,()=>new Date(at)),specialties=new SpecialtyCatalogService(db,()=>new Date(at));
  pathId=(await paths.create(context(),{code:"specialty-bo",displayName:"Specialty BO"})).id;
  const family=await specialties.createFamily(context(),{pathProgramId:pathId,code:"bo-family",displayName:"BO Family"});
  moduleId=(await specialties.createModule(context(),{familyId:family.id,code:"bo-l1",displayName:"BO Level 1",level:1})).id;
  studentId=(await new StudentProfileService(db,()=>new Date(at)).create(context(),{displayName:"BO Specialty Learner",birthYear:2018,birthMonth:null,birthDay:null,birthPrecision:"YEAR_ONLY"})).id;
  parentId=createCanonicalId<"parent_user">();
  await db.batch([
    db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,'BO Parent','ACTIVE',?,?,1)").bind(parentId,at,at),
    db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'PARENT',1,'ACTIVE','2026-01-01T00:00:00.000Z',?,?,1)")
      .bind(createCanonicalId<"guardian_relationship">(),studentId,parentId,at,at),
  ]);
  subscriptionId=(await new SubscriptionService(db,()=>new Date(at)).createAndActivate(context(),{
    studentProfileId:studentId,pathProgramId:pathId,serviceStartsOn:"2026-09-30",contractualEndsOn:"2026-12-31",
    weeklyCommitment:2,purchasedUnits:2,createdByUserId:actorId,
    idempotencyKeyHash:"1".repeat(64),requestFingerprint:"2".repeat(64),
  })).id;
});
describe("Specialty Foundation V1 BO transport",()=>{
  it("SPF-009 creates and reads configurable offer through canonical BO auth",async()=>{
    const created=await call({method:"POST",path:"specialty/offers",body:{
      specialtyModuleId:moduleId,offerCode:"bo-upgrade",offerMode:"UPGRADE",
      listPriceMinor:690000,currency:"VND",nominalUnits:8,
    }});
    expect(created.status).toBe(201);
    const offer=data<{id:string;offerMode:string;nominalUnits:number}>(created);
    expect(offer).toMatchObject({offerMode:"UPGRADE",nominalUnits:8});
    const catalog=await call({method:"GET",path:"specialty/catalog",body:{pathProgramId:pathId}});
    expect(catalog.status).toBe(200);
    expect(data<{offers:Array<{id:string}>}>(catalog).offers.some(item=>item.id===offer.id)).toBe(true);
  });

  it("rejects split BO-surface and Specialty feature grants across different Paths",async()=>{
    const paths=new PathProgramService(db,()=>new Date(at));
    const otherPathId=(await paths.create(context(),{code:"specialty-bo-other",displayName:"Specialty BO Other"})).id;
    const access=new AccessService(db),userId=createCanonicalId<"access_user">();
    await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at).run();
    const boRole=await access.createRole(context(),founder,{
      roleKey:"specialty-split-bo",displayName:"Specialty split BO",permissionKeys:["team.bo.access"],
    });
    const featureRole=await access.createRole(context(),founder,{
      roleKey:"specialty-split-feature",displayName:"Specialty split feature",
      permissionKeys:["catalog.learning.view","catalog.learning.manage"],
    });
    await access.assignRole(context(),founder,{userId,roleId:boRole,scopeType:"PATH",scopeId:otherPathId});
    await access.assignRole(context(),founder,{userId,roleId:featureRole,scopeType:"PATH",scopeId:pathId});
    const principal:AccessPrincipal={
      userId,staffMemberId:null,externalProvider:"local_password",
      externalSubject:"specialty-split",email:"specialty-split@pino.invalid",
    };
    expect((await executeBoAccessAsPrincipal(env,{method:"GET",path:"specialty/catalog",body:{pathProgramId:pathId}},principal)).status).toBe(403);
    expect((await executeBoAccessAsPrincipal(env,{method:"POST",path:"specialty/offers",body:{
      specialtyModuleId:moduleId,offerCode:"split-denied",offerMode:"UPGRADE",
      listPriceMinor:690000,currency:"VND",nominalUnits:8,
    }},principal)).status).toBe(403);
  });

  it("SPF-010 runs purchase, nonconsecutive-ready claim and manual completion through BO",async()=>{
    const offerCreated=await call({method:"POST",path:"specialty/offers",body:{
      specialtyModuleId:moduleId,offerCode:"bo-flow",offerMode:"UPGRADE",
      listPriceMinor:690000,currency:"VND",nominalUnits:8,
    }});
    const offerId=data<{id:string}>(offerCreated).id;
    const before=await new SubscriptionService(db).historicalBalance(subscriptionId);
    const preflight=await call({method:"POST",path:"specialty/purchases/evaluate",body:{
      studentProfileId:studentId,offerId,sourceSubscriptionId:subscriptionId,centerId,effectiveAt:at,
    }});
    expect(preflight).toMatchObject({status:200,body:{data:{allowed:true,policySource:"BUILTIN_PERMISSIVE_V1",sourceAvailableUnits:2}}});
    const purchase=await call({method:"POST",path:"specialty/purchases",idempotencyKey:"bo-specialty-purchase",body:{
      payerParentUserId:parentId,studentProfileId:studentId,offerId,sourceSubscriptionId:subscriptionId,centerId,effectiveAt:at,
    }});
    expect(purchase.status).toBe(201);
    const allocationId=data<{allocation:{id:string}}>(purchase).allocation.id;
    expect(await new SubscriptionService(db).historicalBalance(subscriptionId)).toBe(before);

    const sessionId=(await new SessionService(db,undefined,()=>new Date(at)).createStandalone(context(),{
      centerId,pathProgramId:pathId,localDate:"2026-10-02",windowStartsLocal:"18:00",windowEndsLocal:"19:00",createdByUserId:actorId,
    })).id;
    const claim=await call({method:"POST",path:"specialty/allocations/"+allocationId+"/claims",idempotencyKey:"bo-specialty-claim",body:{
      sessionId,centerId,effectiveAt:at,
    }});
    expect(claim.status).toBe(201);
    const claimed=data<{sessionId:string;sourceServiceUnitMovementId:string|null}>(claim);
    expect(claimed.sessionId).toBe(sessionId);
    expect(typeof claimed.sourceServiceUnitMovementId).toBe("string");
    expect(await new SubscriptionService(db).historicalBalance(subscriptionId)).toBe(before-1);

    const reward=await call({method:"POST",path:"specialty/rewards",body:{
      specialtyModuleId:moduleId,rewardCode:"bo-pin",rewardKind:"PHYSICAL",displayName:"BO Pin",
    }});
    expect(reward.status).toBe(201);
    const completed=await call({method:"POST",path:"specialty/allocations/"+allocationId+"/complete",idempotencyKey:"bo-specialty-complete",body:{
      centerId,effectiveAt:at,evidence:{source:"BO_TEST"},
    }});
    expect(completed).toMatchObject({status:200,body:{data:{completion:{allocationId},physicalRewards:[{status:"PENDING"}]}}});
    const grantId=data<{physicalRewards:Array<{id:string}>}>(completed).physicalRewards[0]!.id;
    expect((await call({method:"POST",path:"specialty/physical-rewards/"+grantId+"/fulfill",body:{}}))).toMatchObject({status:200,body:{data:{status:"FULFILLED"}}});
  });
});
async function call(request:BoAccessRequest){return executeBoAccessAsPrincipal(env,request,founder);}
function data<T>(response:Awaited<ReturnType<typeof executeBoAccessAsPrincipal>>):T{return(response.body as{data:T}).data;}
