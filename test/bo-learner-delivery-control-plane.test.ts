import "./helpers/enable-legacy-person-actor-fixture-views";
import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it,vi} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {EnrollmentService} from "../src/modules/membership/application/enrollment-service";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal,AccessScopeType} from "../src/modules/access-control/domain/types";
import {GuardianRelationshipService} from "../src/modules/identity/application/guardian-relationship-service";
import {ParentUserService} from "../src/modules/identity/application/parent-user-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {openShiftPlan} from "./helpers/workforce-center-fixture";
import {executeBoAccessAsPrincipal,type BoAccessRequest} from "../src/transport/bo/bo-transport";

const db=env.DB,at="2026-08-23T00:00:00.000Z";
let access:AccessService,founder:AccessPrincipal,centerA:CanonicalId<"center">,centerB:CanonicalId<"center">;
let policyCommandSequence=0;

beforeAll(async()=>{const bootstrap=await ensureFounderBootstrap(db,createRequestContext("development"),"f1b1-founder@pino.invalid");await ensurePermissionRegistry(db,createRequestContext("development"));access=new AccessService(db);founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"f1b1-founder",email:bootstrap.normalizedEmail};centerA=await seedCenter("f1b1-a");centerB=await seedCenter("f1b1-b");});

describe("F1B1 private BO learner/delivery control plane",()=>{
  it("PAP-1183 fails closed when Student and Subscription grants have disjoint Centers",async()=>{
    const actor=await user("pap1183-disjoint",["team.bo.access","student.profile.view"],"CENTER",centerA);
    const roleId=await access.createRole(createRequestContext("development"),founder,{roleKey:`pap1183-sub-${actor.userId.slice(-8)}`,displayName:"PAP1183 other Center",permissionKeys:["membership.subscription.view"]});
    await access.assignRole(createRequestContext("development"),founder,{userId:actor.userId,roleId,scopeType:"CENTER",scopeId:centerB});
    expect((await call(actor,{method:"GET",path:"learners"})).status).toBe(403);
    expect((await call(actor,{method:"GET",path:"subscriptions"})).status).toBe(403);
  });
  it("PAP-1451: Manager reads Subscription directory only within explicit authorized Center",async()=>{
    const manager=await user("pap1451-center-manager",["team.bo.access","student.profile.view","membership.subscription.view"],"CENTER",centerA);
    const own=await call(manager,{method:"GET",path:"subscriptions",body:{centerId:centerA,limit:2}});
    expect(own.status).toBe(200);
    const wrong=await call(manager,{method:"GET",path:"subscriptions",body:{centerId:centerB,limit:2}});
    expect(wrong.status).toBe(403);
    const unscoped=await call(manager,{method:"GET",path:"subscriptions",body:{limit:2}});
    expect(unscoped.status).toBe(403);
    const missingSubscriptionPermission=await user("pap1451-entry-only",["team.bo.access","student.profile.view"],"CENTER",centerA);
    expect((await call(missingSubscriptionPermission,{method:"GET",path:"subscriptions",body:{centerId:centerA}})).status).toBe(403);
    // Global Founder authorization remains unchanged; the legacy fixture
    // cannot guarantee an unscoped directory SQL projection during this test.
    await expect(access.authorizeSurface(founder,"BO",{})).resolves.toBeUndefined();
    await expect(access.authorize(founder,"membership.subscription.view",{})).resolves.toBeUndefined();
  });

  it("PAP-1334 / PAP-1491: BO Subscription Center Detail checks immutable owner, selected Center, role and Founder",async()=>{
    const managerA=await user("pap1334-center-a",["team.bo.access","membership.subscription.view"],"CENTER",centerA);
    const managerB=await user("pap1334-center-b",["team.bo.access","membership.subscription.view"],"CENTER",centerB);
    const noPermission=await user("pap1334-no-view",["team.bo.access"],"CENTER",centerA);
    const studentId=await seedStudent("PAP1334 scoped Subscription");
    const pathId=await seedPath("pap1334-scoped-subscription");
    const subscriptionId=createCanonicalId<"subscription">();
    const legacyId=createCanonicalId<"subscription">();
    await db.batch([
      db.prepare(`INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,center_id,created_at,updated_at,version)
        VALUES(?,?,?,'DRAFT','2026-11-10',1,?,?,?,1)`).bind(subscriptionId,studentId,pathId,centerA,at,at),
      db.prepare(`INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,created_at,updated_at,version)
        VALUES(?,?,?,'DRAFT','2026-11-10',1,?,?,1)`).bind(legacyId,studentId,pathId,at,at)
    ]);
    const path=`subscriptions/${subscriptionId}/center-detail`;
    const own=await call(managerA,{method:"GET",path,resource:{centerId:centerA}});
    expect(own).toMatchObject({status:200,body:{data:{id:subscriptionId,centerId:centerA,pathProgramId:pathId,
      pathDisplayName:"pap1334-scoped-subscription",effectiveAvailableUnits:0}}});
    // PAP-1858: live detail must reflect the same source-backed unit balance as Directory.
    await db.batch([
      db.prepare(`INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,created_at)
        VALUES(?,?,'PURCHASED',4,?)`).bind(createCanonicalId<"service_unit_movement">(),subscriptionId,at),
      db.prepare(`UPDATE subscriptions SET lifecycle='ACTIVE',activated_at=?,updated_at=?,version=2 WHERE id=?`)
        .bind(at,at,subscriptionId),
    ]);
    const active=await call(managerA,{method:"GET",path,resource:{centerId:centerA}});
    expect(active).toMatchObject({status:200,body:{data:{
      pathDisplayName:"pap1334-scoped-subscription",effectiveAvailableUnits:4,lifecycle:"ACTIVE",
    }}});
    expect((await executeBoAccessAsPrincipal(env,{method:"GET",path,resource:{centerId:centerA}},founder)).status).toBe(200);
    expect((await call(managerA,{method:"GET",path})).status).toBe(400);
    expect((await call(managerB,{method:"GET",path,resource:{centerId:centerB}})).status).toBe(404);
    expect((await executeBoAccessAsPrincipal(env,{method:"GET",path,resource:{centerId:centerB}},founder)).status).toBe(404);
    expect((await call(noPermission,{method:"GET",path,resource:{centerId:centerA}})).status).toBe(403);
    expect((await call(managerA,{method:"GET",path:`subscriptions/${legacyId}/center-detail`,resource:{centerId:centerA}})).status).toBe(404);
  });

  it("PAP-1035: Enrollment read binds immutable owner Center and existing permission",async()=>{
    const managerA=await user("pap1035-own",["team.bo.access","membership.subscription.view"],"CENTER",centerA);
    const managerB=await user("pap1035-foreign",["team.bo.access","membership.subscription.view"],"CENTER",centerB);
    const denied=await user("pap1035-no-view",["team.bo.access"],"CENTER",centerA);
    const studentId=await seedStudent("PAP1035 Enrollment owner"),pathId=await seedPath("pap1035-owner");
    const owned=createCanonicalId<"subscription">(),legacy=createCanonicalId<"subscription">();
    await db.batch([
      db.prepare("INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,center_id,created_at,updated_at,version) VALUES(?,?,?,'DRAFT','2026-11-10',2,?,?,?,1)").bind(owned,studentId,pathId,centerA,at,at),
      db.prepare("INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,created_at,updated_at,version) VALUES(?,?,?,'DRAFT','2026-11-10',2,?,?,1)").bind(legacy,studentId,pathId,at,at)
    ]);
    for(const action of ["enrollments","placement"]){
      const req:BoAccessRequest={method:"GET",path:"subscriptions/"+owned+"/"+action,body:action==="placement"?{targetLocalDate:"2026-11-18"}:{}};
      const own=await call(managerA,req);
      expect(own.status).toBe(200);
      if(action==="enrollments")expect(data(own)).toEqual([]);
      else expect(data(own)).toMatchObject({subscriptionId:owned,placementState:"PENDING_PLACEMENT",effectiveEnrollmentCount:0,weeklySessionCommitment:2});
      expect((await call(managerB,req)).status).toBe(403);
      expect((await call(denied,req)).status).toBe(403);
      expect((await call(managerA,{...req,resource:{centerId:centerB}})).status).toBe(404);
      expect((await call(managerA,{...req,path:"subscriptions/"+legacy+"/"+action})).status).toBe(404);
    }
    const ownClass=await seedClass(centerA,pathId,await seedSpace(centerA,"pap1035-own"),"PAP1035 owned");
    const foreignClass=await seedClass(centerB,pathId,await seedSpace(centerB,"pap1035-foreign"),"PAP1035 foreign");
    const ownEnrollment=createCanonicalId<"enrollment">(), foreignEnrollment=createCanonicalId<"enrollment">();
    const insert=(enrollmentId:string,runningClassId:string)=>db.prepare("INSERT INTO enrollments(id,subscription_id,running_class_id,effective_from_local_date,seat_continuity_key,created_at,updated_at,version) VALUES(?,?,?,'2026-11-18',?,?,?,1)")
      .bind(enrollmentId,owned,runningClassId,createCanonicalId<"seat_continuity">(),at,at);
    await insert(ownEnrollment,ownClass).run();
    const path="subscriptions/"+owned;
    expect(await call(managerA,{method:"GET",path:path+"/enrollments"})).toMatchObject({status:200,body:{data:[{id:ownEnrollment,runningClassId:ownClass}]}});
    expect(await call(managerA,{method:"GET",path:path+"/placement",body:{targetLocalDate:"2026-11-18"}})).toMatchObject({status:200,body:{data:{placementState:"PARTIALLY_PLACED",effectiveEnrollmentCount:1}}});
    expect(await call(managerA,{method:"GET",path:path+"/placement",body:{targetLocalDate:"2026-11-17"}})).toMatchObject({status:200,body:{data:{placementState:"PENDING_PLACEMENT",effectiveEnrollmentCount:0}}});
    // Local disposable D1 simulates pre-existing historical ownership debt, never patch it.
    await insert(foreignEnrollment,foreignClass).run();
    expect((await call(managerA,{method:"GET",path:path+"/enrollments"})).status).toBe(409);
    expect((await call(managerA,{method:"GET",path:path+"/placement",body:{targetLocalDate:"2026-11-18"}})).status).toBe(409);
  });

  it("PAP-1035: scoped Attach, Transfer and capacity require durable owner and existing permission",async()=>{
    const actor=await user("pap1035-write-own",["team.bo.access","membership.subscription.view","membership.subscription.manage"],"CENTER",centerA);
    const observer=await user("pap1035-write-view",["team.bo.access","membership.subscription.view"],"CENTER",centerA);
    const foreign=await user("pap1035-write-foreign",["team.bo.access","membership.subscription.view","membership.subscription.manage"],"CENTER",centerB);
    const studentId=await seedStudent("PAP1035 attach owner"),pathId=await seedPath("pap1035-attach-path"),subscriptionId=createCanonicalId<"subscription">();
    const sourceClass=await seedClass(centerA,pathId,await seedSpace(centerA,"pap1035-src"),"PAP1035 source");
    const targetClass=await seedClass(centerA,pathId,await seedSpace(centerA,"pap1035-dst"),"PAP1035 destination");
    const foreignClass=await seedClass(centerB,pathId,await seedSpace(centerB,"pap1035-cross"),"PAP1035 foreign");
    await db.batch([
      db.prepare("INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,center_id,created_at,updated_at,version) VALUES(?,?,?,'DRAFT','2026-11-10',1,?,?,?,1)").bind(subscriptionId,studentId,pathId,centerA,at,at),
      db.prepare("INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,created_at) VALUES(?,?,'PURCHASED',4,?)").bind(createCanonicalId<"service_unit_movement">(),subscriptionId,at),
      db.prepare("UPDATE subscriptions SET lifecycle='ACTIVE',activated_at=?,updated_at=?,version=2 WHERE id=?").bind(at,at,subscriptionId)
    ]);
    const attach={subscriptionId,runningClassId:sourceClass,effectiveFromLocalDate:"2026-11-18",commandEffectiveLocalDate:"2026-11-18",policyEffectiveAt:at};
    const req:BoAccessRequest={method:"POST",path:"enrollments",body:attach,idempotencyKey:"pap1035-attach-owned"};
    expect((await call(observer,req)).status).toBe(403);
    expect((await call(foreign,{...req,body:{...attach,runningClassId:foreignClass}})).status).toBe(404);
    expect((await call(actor,{...req,resource:{centerId:centerB}})).status).toBe(404);
    const wrongPath=await seedPath("pap1035-wrong-path"),wrongClass=await seedClass(centerA,wrongPath,await seedSpace(centerA,"pap1035-wrong"),"PAP1035 wrong Path");
    expect((await call(actor,{...req,body:{...attach,runningClassId:wrongClass}})).status).toBe(400);
    const legacyId=createCanonicalId<"subscription">(),legacyStudent=await seedStudent("PAP1035 legacy-null Attach");
    await db.prepare("INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,created_at,updated_at,version) VALUES(?,?,?,'DRAFT','2026-11-10',1,?,?,1)").bind(legacyId,legacyStudent,pathId,at,at).run();
    expect((await call(actor,{...req,body:{...attach,subscriptionId:legacyId}})).status).toBe(404);
    expect((await call(actor,{method:"GET",path:"enrollments/capacity",body:{subscriptionId:legacyId,runningClassId:sourceClass,targetLocalDate:"2026-11-18"}})).status).toBe(404);
    const count=async()=>Number((await db.prepare("SELECT count(*) count FROM enrollments WHERE subscription_id=?").bind(subscriptionId).first<{count:number}>())?.count??0);
    expect(await count()).toBe(0);
    expect((await call(foreign,{method:"GET",path:"enrollments/capacity",body:{subscriptionId,runningClassId:foreignClass,targetLocalDate:"2026-11-18"}})).status).toBe(404);
    const capacity=await call(actor,{method:"GET",path:"enrollments/capacity",body:{subscriptionId,runningClassId:sourceClass,targetLocalDate:"2026-11-18"}});
    expect(capacity.status).toBe(200);
    const placed=await call(actor,req);expect(placed.status).toBe(201);
    const enrollmentId=data<{enrollment:{id:CanonicalId<"enrollment">}}>(placed).enrollment.id;
    expect(await call(actor,req)).toMatchObject({status:201,body:{data:{enrollment:{id:enrollmentId}}}});
    expect(await count()).toBe(1);
    const transfer={destinationRunningClassId:targetClass,transferLocalDate:"2026-11-25",commandEffectiveLocalDate:"2026-11-18",policyEffectiveAt:at,reason:"QA schedule"};
    const move:BoAccessRequest={method:"POST",path:"enrollments/"+enrollmentId+"/transfer",body:transfer,idempotencyKey:"pap1035-transfer-owned"};
    expect((await call(actor,{...move,body:{...transfer,destinationRunningClassId:foreignClass}})).status).toBe(404);
    expect((await call(observer,move)).status).toBe(403);
    expect(await count()).toBe(1);
    // Move an empty destination to a different Center after preflight, before
    // the real atomic batch. Source end, successor, audit and receipt must roll back.
    const originalTarget=await db.prepare("SELECT learning_space_id FROM running_classes WHERE id=?").bind(targetClass).first<{learning_space_id:string}>();
    const changedSpace=await seedSpace(centerB,"pap1035-race");
    expect(originalTarget).not.toBeNull();
    const sourceBefore=await db.prepare("SELECT version,effective_until_exclusive_local_date FROM enrollments WHERE id=?").bind(enrollmentId).first();
    const receiptCount=async()=>Number((await db.prepare("SELECT count(*) count FROM command_receipts WHERE command_scope='membership.enrollment.transfer' AND idempotency_key_hash=?").bind("a".repeat(64)).first<{count:number}>())?.count??0);
    const auditCount=async()=>Number((await db.prepare("SELECT count(*) count FROM audit_events").first<{count:number}>())?.count??0);
    const auditBefore=await auditCount();
    let intercepted=false;
    const racedDb=new Proxy(db,{get(target,property,receiver){
      if(property==="batch"){
        const batch:D1Database["batch"]=async(statements)=>{
          if(!intercepted){
            intercepted=true;
            await db.prepare("UPDATE running_classes SET center_id=?,learning_space_id=?,version=version+1 WHERE id=?").bind(centerB,changedSpace,targetClass).run();
          }
          return target.batch(statements);
        };
        return batch;
      }
      return Reflect.get(target,property,receiver) as unknown;
    }});
    try{
      await expect(new EnrollmentService(racedDb).transfer(createRequestContext("development"),{
        owner:{centerId:centerA,pathId},sourceEnrollmentId:enrollmentId,destinationRunningClassId:targetClass,
        transferLocalDate:"2026-11-25",commandEffectiveLocalDate:"2026-11-18",policyEffectiveAt:at,
        reason:"QA atomic ownership race",transferredByUserId:actor.userId,
        idempotencyKeyHash:"a".repeat(64),requestFingerprint:"b".repeat(64)
      })).rejects.toThrow("Enrollment requires the active owning Subscription Center and Path");
      expect(intercepted).toBe(true);
      expect(await count()).toBe(1);
      expect(await db.prepare("SELECT version,effective_until_exclusive_local_date FROM enrollments WHERE id=?").bind(enrollmentId).first()).toEqual(sourceBefore);
      expect(await receiptCount()).toBe(0);
      expect(await auditCount()).toBe(auditBefore);
    }finally{
      await db.prepare("UPDATE running_classes SET center_id=?,learning_space_id=?,version=version+1 WHERE id=?").bind(centerA,originalTarget!.learning_space_id,targetClass).run();
    }
    const moved=await call(actor,move);expect(moved.status).toBe(201);
    const nextId=data<{enrollment:{id:string}}>(moved).enrollment.id;
    expect(await call(actor,move)).toMatchObject({status:201,body:{data:{enrollment:{id:nextId}}}});
    expect(await count()).toBe(2);
    expect(await call(actor,{method:"GET",path:"subscriptions/"+subscriptionId+"/enrollments"})).toMatchObject({status:200,body:{data:[
      {id:enrollmentId,effectiveUntilExclusiveLocalDate:"2026-11-25"},
      {id:nextId,effectiveFromLocalDate:"2026-11-25",effectiveUntilExclusiveLocalDate:null}
    ]}});
  });

  it("PAP-1334 / PAP-1491: owned Directory excludes affiliated legacy-null and other Center subscriptions",async()=>{
    const managerA=await user("pap1334-owner-directory-a",["team.bo.access","student.profile.view","membership.subscription.view"],"CENTER",centerA);
    const managerB=await user("pap1334-owner-directory-b",["team.bo.access","membership.subscription.view"],"CENTER",centerB);
    const denied=await user("pap1334-owner-directory-denied",["team.bo.access"],"CENTER",centerA);
    const studentId=await seedStudent("PAP1334 same student legacy Center affiliation");
    const pathId=await seedPath("pap1334-owner-directory");
    const ownedA=createCanonicalId<"subscription">(),ownedB=createCanonicalId<"subscription">(),
      legacy=createCanonicalId<"subscription">();
    await db.batch([
      db.prepare(`INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id)
        VALUES(?,?,'FOUNDER_LEGACY','PAP-1334-contract',?,NULL)`).bind(studentId,centerA,at),
      ...[[ownedA,centerA],[ownedB,centerB],[legacy,null]].map(([id,center])=>
        db.prepare(`INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,center_id,created_at,updated_at,version)
          VALUES(?,?,?,'DRAFT','2026-11-10',1,?,?,?,1)`).bind(id,studentId,pathId,center,at,at))
    ]);
    const path="subscriptions/center-directory";
    const response=await call(managerA,{method:"GET",path,resource:{centerId:centerA},body:{centerId:centerA,limit:100}});
    expect(response.status).toBe(200);
    const data=(response.body as {data?:{items?:Array<{id:string;centerId:string}>}}).data;
    const ids=(data?.items??[]).map(item=>item.id);
    expect(ids).toContain(ownedA);expect(ids).not.toContain(ownedB);expect(ids).not.toContain(legacy);
    expect(data?.items?.every(item=>item.centerId===centerA)).toBe(true);
    const old=await call(managerA,{method:"GET",path:"subscriptions",body:{centerId:centerA,limit:100}});
    expect((old.body as {data?:{items?:Array<{id:string}>}}).data?.items?.some(item=>item.id===legacy)).toBe(true);
    expect((await call(managerA,{method:"GET",path,body:{centerId:centerA}})).status).toBe(400);
    expect((await call(managerA,{method:"GET",path,resource:{centerId:centerA},body:{centerId:centerB}})).status).toBe(400);
    expect((await call(managerB,{method:"GET",path,resource:{centerId:centerA}})).status).toBe(403);
    expect((await call(denied,{method:"GET",path,resource:{centerId:centerA}})).status).toBe(403);
    const fromB=await call(managerB,{method:"GET",path,resource:{centerId:centerB}});
    expect((fromB.body as {data?:{items?:Array<{id:string}>}}).data?.items?.some(item=>item.id===ownedB)).toBe(true);
    const fromFounder=await executeBoAccessAsPrincipal(env,{method:"GET",path,resource:{centerId:centerA}},founder);
    expect(fromFounder.status).toBe(200);
    expect((fromFounder.body as {data?:{items?:Array<{id:string}>}}).data?.items?.some(item=>item.id===ownedA)).toBe(true);
  });

  it("keeps Center reference data read-only and permission bounded",async()=>{const reader=await user("center-reader",["team.bo.access","bo.operations.view"]),entryOnly=await user("center-entry",["team.bo.access"]),listed=await call(reader,{method:"GET",path:"centers"});expect(listed.status).toBe(200);expect(data<Array<{id:string}>>(listed).some(center=>center.id===centerA)).toBe(true);expect(await call(reader,{method:"GET",path:`centers/${centerA}`})).toMatchObject({status:200,body:{data:{id:centerA}}});expect((await call(entryOnly,{method:"GET",path:"centers"})).status).toBe(403);expect((await call(reader,{method:"POST",path:"centers",body:{centerKey:"forbidden"}})).status).toBe(404);});

  it("allows a CENTER-scoped BO Manager to list only assigned Centers without granting global BO operations",async()=>{
    const reader=await user("pap1143-center-manager",["team.bo.access","payroll.period.view"],"CENTER",centerA);
    const listed=await call(reader,{method:"GET",path:"centers"});
    expect(listed.status).toBe(200);
    expect(data<Array<{id:string}>>(listed).map(center=>center.id)).toEqual([centerA]);
    expect(await call(reader,{method:"GET",path:"centers/"+centerA})).toMatchObject({status:200,body:{data:{id:centerA}}});
    expect((await call(reader,{method:"GET",path:"centers/"+centerB})).status).toBe(403);
    const globalWithoutDirectory=await user("pap1143-global-entry-only",["team.bo.access"]);
    expect((await call(globalWithoutDirectory,{method:"GET",path:"centers"})).status).toBe(403);
  });

  it("creates and publishes only registered typed Policy streams with protected idempotent commands",async()=>{
    const operator=await user("policy",["team.bo.access","learning.policy.manage"]),draftRequest=policyDraft("delivery","materialization.v1",{horizonDays:1}),delivery=await call(operator,draftRequest),replayedDraft=await call(operator,draftRequest);
    expect(delivery.status).toBe(201);expect(data<{versionId:string}>(replayedDraft).versionId).toBe(data<{versionId:string}>(delivery).versionId);
    const versionId=data<{versionId:string}>(delivery).versionId;
    expect((await call(operator,{...draftRequest,body:{targetType:"GLOBAL",targetId:null,value:{horizonDays:2},changeReason:"F1B1 test"}})).status).toBe(409);
    const publishRequest:BoAccessRequest={method:"POST",path:`policies/delivery/materialization.v1/versions/${versionId}/publish`,idempotencyKey:`policy-publish-${++policyCommandSequence}`,body:{targetType:"GLOBAL",targetId:null,effectiveFrom:"2026-09-01T00:00:00.000Z",expectedRevision:1}};
    expect((await call(operator,publishRequest)).status).toBe(200);expect((await call(operator,publishRequest)).status).toBe(200);
    expect((await call(operator,{method:"POST",path:"policies/delivery/future_reservation.v1/versions",body:{targetType:"GLOBAL",targetId:null,value:{maxDaysAhead:1},changeReason:"missing replay"}})).status).toBe(400);
    const missingCenter=createCanonicalId<"center">();expect((await call(operator,{method:"POST",path:"policies/delivery/future_reservation.v1/versions",idempotencyKey:`policy-missing-center-${++policyCommandSequence}`,body:{targetType:"CENTER",targetId:missingCenter,value:{maxDaysAhead:1},changeReason:"missing center"}})).status).toBe(400);
    expect((await call(operator,policyDraft("delivery","future_reservation.v1",{maxDaysAhead:-1}))).status).toBe(400);expect((await call(operator,policyDraft("membership","renewal_grace.v1",{maxOccurrences:2,maxCalendarDays:14}))).status).toBe(201);expect((await call(operator,policyDraft("open_studio","cancellation.v1",{passReleaseCutoffMinutesBeforeStart:60}))).status).toBe(201);expect((await call(operator,policyDraft("delivery","unknown.v1",{}))).status).toBe(400);expect((await call(operator,{...policyDraft("membership","renewal_grace.v1",{maxOccurrences:1,maxCalendarDays:1}),body:{targetType:"PATH",targetId:createCanonicalId<"path_program">(),value:{maxOccurrences:1,maxCalendarDays:1},changeReason:"bad"}})).status).toBe(400);
    const denied=await user("policy-denied",["team.bo.access"]);expect((await call(denied,draftRequest)).status).toBe(403);
    const audit=await db.prepare(`SELECT actor_type,actor_id FROM audit_events WHERE subject_id=? AND action='POLICY_VERSION_CREATED'`).bind(versionId).first<{actor_type:string;actor_id:string}>();expect(audit).toEqual({actor_type:"user",actor_id:operator.userId});expect((await db.prepare(`SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='POLICY_VERSION_PUBLISHED'`).bind(versionId).first<{count:number}>())?.count).toBe(1);
  });

  it("derives CENTER delivery authorization from canonical targets",async()=>{const operator=await user("center-scope",["team.bo.access","delivery.schedule.manage"],"CENTER",centerA),input={code:"room-a",displayName:"Room A",optimalConcurrentCapacity:4};expect((await call(operator,{method:"POST",path:"delivery/learning-spaces",body:{...input,centerId:centerA}})).status).toBe(201);expect((await call(operator,{method:"POST",path:"delivery/learning-spaces",body:{...input,code:"room-b",centerId:centerB}})).status).toBe(403);});

  it("creates replay-safe Terms and TermWeeks through dedicated Center-scoped Operating Cycle authority",async()=>{
    const operator=await user("term-week",["team.bo.access","operating_cycle.manage"],"CENTER",centerA);
    const termRequest:BoAccessRequest={method:"POST",path:"delivery/terms",idempotencyKey:"term-create-one",body:{centerId:centerA,code:"FALL-2026",displayName:"Fall 2026",startDate:"2026-09-01",endDate:"2026-11-30"}};
    const termCreated=await call(operator,termRequest),termReplay=await call(operator,termRequest);
    expect(termCreated.status).toBe(201);
    expect(data<{id:string}>(termReplay).id).toBe(data<{id:string}>(termCreated).id);
    expect((await call(operator,{...termRequest,body:{centerId:centerA,code:"FALL-2026",displayName:"Different",startDate:"2026-09-01",endDate:"2026-11-30"}})).status).toBe(409);
    const termId=data<{id:CanonicalId<"term">}>(termCreated).id;
    const termAudit=await db.prepare(`SELECT actor_type,actor_id FROM audit_events WHERE subject_id=? AND action='OPERATING_CYCLE_TERM_CREATED'`).bind(termId).first<{actor_type:string;actor_id:string}>();
    expect(termAudit).toEqual({actor_type:"user",actor_id:operator.userId});

    const weekRequest:BoAccessRequest={method:"POST",path:"delivery/term-weeks",idempotencyKey:"term-week-one",body:{centerId:centerA,termId,code:"W01",ordinal:1,startDate:"2026-09-01",endDate:"2026-09-07",rhythmKey:"BUILD"}};
    const created=await call(operator,weekRequest),replayed=await call(operator,weekRequest);
    expect(created).toMatchObject({status:201,body:{data:{termId,code:"W01",ordinal:1,startDate:"2026-09-01",endDate:"2026-09-07",rhythmKey:"BUILD"}}});
    expect(data<{id:string}>(replayed).id).toBe(data<{id:string}>(created).id);
    expect((await call(operator,{...weekRequest,body:{centerId:centerA,termId,code:"W01",ordinal:1,startDate:"2026-09-01",endDate:"2026-09-07",rhythmKey:"OPENING"}})).status).toBe(409);
    const createdId=data<{id:string}>(created).id;
    const audit=await db.prepare(`SELECT actor_type,actor_id,action,subject_type,subject_id,payload_json FROM audit_events WHERE subject_id=? AND action='OPERATING_CYCLE_TERM_WEEK_CREATED'`).bind(createdId).first<{actor_type:string;actor_id:string;action:string;subject_type:string;subject_id:string;payload_json:string}>();
    expect(audit).toMatchObject({actor_type:"user",actor_id:operator.userId,action:"OPERATING_CYCLE_TERM_WEEK_CREATED",subject_type:"term_week",subject_id:createdId});
    expect(JSON.parse(audit!.payload_json)).toMatchObject({termId,code:"W01",ordinal:1,rhythmKey:"BUILD"});

    const createdWeek=data<{id:string;updatedAt:string}>(created);
    const updateBody={centerId:centerA,expectedUpdatedAt:createdWeek.updatedAt,code:"W01-EDIT",ordinal:1,startDate:"2026-09-01",endDate:"2026-09-07",rhythmKey:"OPENING"};
    const updateRequest:BoAccessRequest={method:"POST",path:`delivery/term-weeks/${createdId}/update`,idempotencyKey:"term-week-update-one",body:updateBody};
    const updated=await call(operator,updateRequest),updatedReplay=await call(operator,updateRequest);
    expect(updated).toMatchObject({status:200,body:{data:{id:createdId,code:"W01-EDIT",rhythmKey:"OPENING"}}});
    expect(updatedReplay.body).toEqual(updated.body);
    const updatedWeek=data<{updatedAt:string}>(updated);
    expect((await call(operator,{...updateRequest,idempotencyKey:"term-week-update-stale",body:{...updateBody,code:"STALE"}})).status).toBe(409);
    expect((await db.prepare(`SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='OPERATING_CYCLE_TERM_WEEK_UPDATED'`).bind(createdId).first<{count:number}>())?.count).toBe(1);

    const disposable=await call(operator,{method:"POST",path:"delivery/term-weeks",idempotencyKey:"term-week-disposable",body:{centerId:centerA,termId,code:"W02",ordinal:2,startDate:"2026-09-08",endDate:"2026-09-14",rhythmKey:"BUILD"}});
    const disposableWeek=data<{id:string;updatedAt:string}>(disposable);
    const deleteRequest:BoAccessRequest={method:"POST",path:`delivery/term-weeks/${disposableWeek.id}/delete`,idempotencyKey:"term-week-delete-one",body:{centerId:centerA,expectedUpdatedAt:disposableWeek.updatedAt}};
    const deleted=await call(operator,deleteRequest),deletedReplay=await call(operator,deleteRequest);
    expect(deleted).toMatchObject({status:200,body:{data:{termWeekId:disposableWeek.id,deleted:true}}});
    expect(deletedReplay.body).toEqual(deleted.body);
    expect(await db.prepare(`SELECT id FROM term_weeks WHERE id=?`).bind(disposableWeek.id).first()).toBeNull();
    expect((await db.prepare(`SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='OPERATING_CYCLE_TERM_WEEK_DELETED'`).bind(disposableWeek.id).first<{count:number}>())?.count).toBe(1);

    const referenced=await call(operator,{method:"POST",path:"delivery/term-weeks",idempotencyKey:"term-week-referenced",body:{centerId:centerA,termId,code:"W02-REF",ordinal:2,startDate:"2026-09-08",endDate:"2026-09-14",rhythmKey:"BUILD"}});
    const referencedWeek=data<{id:string;updatedAt:string}>(referenced);
    const staffId=createCanonicalId<"staff_member">(),submissionId=createCanonicalId<"availability_submission">(),mutationId=createCanonicalId<"mutation">();
    await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(staffId,"Referenced Week Staff",at,at).run();
    await openShiftPlan(db,centerA,referencedWeek.id,operator.userId);
    await db.prepare(`INSERT INTO workforce_availability_submissions(id,staff_member_id,center_id,term_week_id,status,version,last_mutation_id,submitted_at,created_at,updated_at) VALUES(?,?,?,?,'DRAFT',1,?,NULL,?,?)`).bind(submissionId,staffId,centerA,referencedWeek.id,mutationId,at,at).run();
    const referencedDelete=await call(operator,{method:"POST",path:`delivery/term-weeks/${referencedWeek.id}/delete`,idempotencyKey:"term-week-delete-referenced",body:{centerId:centerA,expectedUpdatedAt:referencedWeek.updatedAt}});
    expect(referencedDelete.status).toBe(409);
    expect(await db.prepare(`SELECT id FROM term_weeks WHERE id=?`).bind(referencedWeek.id).first()).toMatchObject({id:referencedWeek.id});
    expect((await db.prepare(`SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='OPERATING_CYCLE_TERM_WEEK_DELETED'`).bind(referencedWeek.id).first<{count:number}>())?.count).toBe(0);

    const denied=await user("term-week-denied",["team.bo.access","operating_cycle.manage"],"CENTER",centerB);
    expect((await call(denied,{method:"POST",path:"delivery/term-weeks",idempotencyKey:"term-week-denied",body:{centerId:centerA,termId,code:"W03",ordinal:3,startDate:"2026-09-15",endDate:"2026-09-21",rhythmKey:"BUILD"}})).status).toBe(403);
    expect((await call(denied,{method:"POST",path:`delivery/term-weeks/${createdId}/update`,idempotencyKey:"term-week-update-denied",body:{centerId:centerA,expectedUpdatedAt:updatedWeek.updatedAt,code:"DENIED",ordinal:1,startDate:"2026-09-01",endDate:"2026-09-07",rhythmKey:"BUILD"}})).status).toBe(403);
    expect((await call(operator,{method:"POST",path:"delivery/term-weeks",idempotencyKey:"term-week-outside",body:{centerId:centerA,termId,code:"OUT",ordinal:3,startDate:"2026-11-29",endDate:"2026-12-05",rhythmKey:"BUILD"}})).status).toBe(409);
  });

  it("authorizes both current and proposed scope on structural moves",async()=>{const spaceId=await seedSpace(centerA,"scope-move"),operator=await user("scope-move",["team.bo.access","delivery.schedule.manage"],"CENTER",centerA);expect((await call(operator,{method:"PATCH",path:`delivery/learning-spaces/${spaceId}`,body:{centerId:centerB,code:"scope-move",displayName:"Scope Move",optimalConcurrentCapacity:5,expectedVersion:1}})).status).toBe(403);});

  it("derives PATH catalog authorization and rejects unrelated Path scope",async()=>{const pathA=await seedPath("scope-a"),pathB=await seedPath("scope-b"),operator=await user("path-scope",["team.bo.access","catalog.learning.manage"],"PATH",pathA),input={code:"family",displayName:"Family"};expect((await call(operator,{method:"POST",path:"catalog/specialty-families",body:{...input,pathProgramId:pathA}})).status).toBe(201);expect((await call(operator,{method:"POST",path:"catalog/specialty-families",body:{...input,code:"other",pathProgramId:pathB}})).status).toBe(403);});

  it("derives RUNNING_CLASS authorization from the stored class rather than caller context",async()=>{const pathId=await seedPath("class-scope"),spaceA=await seedSpace(centerA,"class-a"),spaceB=await seedSpace(centerB,"class-b"),classA=await seedClass(centerA,pathId,spaceA,"class-a"),classB=await seedClass(centerB,pathId,spaceB,"class-b"),operator=await user("class-scope",["team.bo.access","delivery.schedule.manage"],"RUNNING_CLASS",classA);expect((await call(operator,{method:"GET",path:`delivery/running-classes/${classA}`,resource:{runningClassId:classB}})).status).toBe(200);expect((await call(operator,{method:"GET",path:`delivery/running-classes/${classB}`,resource:{runningClassId:classA}})).status).toBe(403);});
  it("returns canonical lowercase active Centers and referentially closed calendar scope",async()=>{const centerId=await seedCenter("calendar-scope-active"),pathId=await seedPath("calendar-scope-active"),spaceId=await seedSpace(centerId,"calendar-scope-active"),classId=await seedClass(centerId,pathId,spaceId,"Calendar Scope Active"),operator=await user("calendar-scope-active",["team.bo.access","delivery.schedule.manage"],"RUNNING_CLASS",classId),result=await call(operator,{method:"GET",path:"delivery/calendar-scope"});expect(result.status).toBe(200);const scope=data<{centers:Array<{id:string;status:string}>;paths:Array<{id:string}>;runningClasses:Array<{id:string;centerId:string;pathProgramId:string}>}>(result),centerIds=new Set(scope.centers.map(center=>center.id)),pathIds=new Set(scope.paths.map(path=>path.id));expect(scope.centers).toEqual(expect.arrayContaining([expect.objectContaining({id:centerId,status:"active"})]));expect(scope.runningClasses).toEqual(expect.arrayContaining([expect.objectContaining({id:classId,centerId,pathProgramId:pathId})]));for(const runningClass of scope.runningClasses){expect(centerIds.has(runningClass.centerId)).toBe(true);expect(pathIds.has(runningClass.pathProgramId)).toBe(true);}});

  it("fails closed instead of returning a class whose Center is no longer active",async()=>{const centerId=await seedCenter("calendar-scope-inactive"),pathId=await seedPath("calendar-scope-inactive"),spaceId=await seedSpace(centerId,"calendar-scope-inactive"),classId=await seedClass(centerId,pathId,spaceId,"Calendar Scope Inactive"),operator=await user("calendar-scope-inactive",["team.bo.access","delivery.schedule.manage"],"RUNNING_CLASS",classId);await db.prepare(`UPDATE centers SET status='inactive',updated_at=? WHERE id=?`).bind(at,centerId).run();const result=await call(operator,{method:"GET",path:"delivery/calendar-scope"});expect(result.status).toBe(200);const scope=data<{centers:Array<{id:string}>;runningClasses:Array<{id:string}>}>(result);expect(scope.centers.some(center=>center.id===centerId)).toBe(false);expect(scope.runningClasses.some(runningClass=>runningClass.id===classId)).toBe(false);});

  it("rejects a calendar class scope that belongs to another Center",async()=>{const pathId=await seedPath("calendar-fence"),spaceA=await seedSpace(centerA,"calendar-fence"),classA=await seedClass(centerA,pathId,spaceA,"calendar-fence"),operator=await user("calendar-fence",["team.bo.access","delivery.schedule.manage"],"RUNNING_CLASS",classA),result=await call(operator,{method:"GET",path:"delivery/calendar-exclusions/preview",body:{centerId:centerB,scopeType:"RUNNING_CLASS",runningClassId:classA,startsOnLocalDate:"2030-09-04",endsBeforeLocalDate:"2030-09-05",effectiveAt:"2029-12-01T00:00:00.000Z"}});expect(result.status).toBe(400);});

  it("adapts Catalog and Delivery setup without accepting a forged actor",async()=>{const operator=await user("setup",["team.bo.access","catalog.learning.manage","delivery.schedule.manage"]),fake=createCanonicalId<"access_user">(),pathResponse=await call(operator,{method:"POST",path:"catalog/paths",body:{code:"setup-path",displayName:"Setup Path",createdByUserId:fake}});expect(pathResponse.status).toBe(201);const pathId=data<{id:CanonicalId<"path_program">}>(pathResponse).id,family=data<{id:CanonicalId<"specialty_family">}>(await call(operator,{method:"POST",path:"catalog/specialty-families",body:{pathProgramId:pathId,code:"core",displayName:"Core"}})),module=data<{id:CanonicalId<"specialty_module">}>(await call(operator,{method:"POST",path:"catalog/specialty-modules",body:{familyId:family.id,code:"module",displayName:"Module",level:1}})),syllabus=data<{id:CanonicalId<"syllabus">}>(await call(operator,{method:"POST",path:"catalog/syllabi",body:{pathProgramId:pathId,title:"Syllabus",specialtyModuleId:module.id,publicationStatus:"PUBLISHED"}})),space=data<{id:CanonicalId<"learning_space">}>(await call(operator,{method:"POST",path:"delivery/learning-spaces",body:{centerId:centerA,code:"setup-room",displayName:"Setup Room",optimalConcurrentCapacity:5}})),runningClass=data<{id:CanonicalId<"running_class">}>(await call(operator,{method:"POST",path:"delivery/running-classes",body:{centerId:centerA,pathProgramId:pathId,learningSpaceId:space.id,operationalName:"Wednesday",weekdayIso:3,windowStartsLocal:"09:00",windowEndsLocal:"10:00",deliveryTopology:"FIXED_COHORT",defaultParticipationMinutes:60,optimalConcurrentCapacity:5}}));expect((await call(operator,{method:"POST",path:"delivery/running-class-blocks",body:{runningClassId:runningClass.id,blockKind:"LEARNING",startsOffsetMinutes:0,endsOffsetMinutes:60}})).status).toBe(201);expect((await call(operator,{method:"POST",path:"delivery/calendar-exclusions",idempotencyKey:"setup-calendar-exclusion",body:{centerId:centerA,scopeType:"PATH",pathProgramId:pathId,startsOnLocalDate:"2026-09-03",endsBeforeLocalDate:"2026-09-04",reason:"ACADEMIC_BREAK"}})).status).toBe(201);expect(syllabus.id).toBeTruthy();const audit=await db.prepare(`SELECT actor_id FROM audit_events WHERE subject_id=? AND action='catalog.path_program_created'`).bind(pathId).first<{actor_id:string}>();expect(audit?.actor_id).toBe(operator.userId);});

  it("materializes and reads Sessions through Delivery Policy authority",async()=>{const operator=await user("materialize",["team.bo.access","delivery.schedule.manage"]),pathId=await seedPath("materialize"),spaceId=await seedSpace(centerA,"materialize"),runningClassId=await seedClass(centerA,pathId,spaceId,"Materialize Wednesday");await db.prepare(`INSERT INTO running_class_blocks(id,running_class_id,block_kind,starts_offset_minutes,ends_offset_minutes,created_at,updated_at) VALUES(?,?,'LEARNING',0,60,?,?)`).bind(createCanonicalId(),runningClassId,at,at).run();const result=await call(operator,{method:"POST",path:"delivery/materializations",body:{centerId:centerA,startsOnLocalDate:"2026-09-02",effectiveAt:"2026-09-02T00:00:00.000Z"}});expect(result.status).toBe(200);expect(data<{materialized:number}>(result).materialized).toBeGreaterThan(0);const found=await call(operator,{method:"GET",path:`delivery/running-classes/${runningClassId}/sessions`,body:{localDate:"2026-09-02"}});expect(found).toMatchObject({status:200,body:{data:{runningClassId,localDate:"2026-09-02"}}});const sessionId=data<{id:CanonicalId<"session">}>(found).id;expect((await call(operator,{method:"GET",path:`delivery/sessions/${sessionId}`})).status).toBe(200);});

  it("PAP-1338 materializes only the requested RunningClass and preserves Center ACL", async () => {
    const operator = await user("pap1338-targeted", ["team.bo.access", "delivery.schedule.manage"], "CENTER", centerA);
    const noGrant = await user("pap1338-denied", ["team.bo.access"], "CENTER", centerA);
    const pathId = await seedPath("pap1338");
    const spaceId = await seedSpace(centerA, "pap1338");
    const target = await seedClass(centerA, pathId, spaceId, "PAP1338 target Wednesday");
    const extra = await seedClass(centerA, pathId, spaceId, "PAP1338 unrelated Wednesday");
    for (const runningClassId of [target, extra]) {
      await db.prepare(`INSERT INTO running_class_blocks(id,running_class_id,block_kind,starts_offset_minutes,ends_offset_minutes,created_at,updated_at) VALUES(?,?,'LEARNING',0,60,?,?)`)
        .bind(createCanonicalId(), runningClassId, at, at).run();
    }
    const body = { centerId: centerA, runningClassId: target, startsOnLocalDate: "2026-09-02", effectiveAt: "2026-09-02T00:00:00.000Z" };
    expect((await call(noGrant, { method: "POST", path: "delivery/materializations/targeted", body })).status).toBe(403);
    expect((await call(operator, { method: "POST", path: "delivery/materializations", body })).status).toBe(400);
    expect((await call(operator, { method: "POST", path: "delivery/materializations/targeted",
      body: { ...body, centerId: centerB } })).status).toBe(403);
    expect((await call(operator, { method: "POST", path: "delivery/materializations/targeted",
      body: { ...body, runningClassId: createCanonicalId<"running_class">() } })).status).toBe(404);
    const first = await call(operator, { method: "POST", path: "delivery/materializations/targeted", body });
    expect(first).toMatchObject({ status: 200, body: { data: { attempted: 1, materialized: 1 } } });
    const replay = await call(operator, { method: "POST", path: "delivery/materializations/targeted", body });
    // Exact idempotency-key replay preserves the original MATERIALIZED receipt, not an EXISTING projection.
    expect(replay).toMatchObject({ status: 200, body: { data: { attempted: 1, materialized: 1 } } });
    const exactCount = await db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE running_class_id=? AND local_date=?")
      .bind(target, "2026-09-02").first<{ n: number }>();
    const unrelatedCount = await db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE running_class_id=? AND local_date=?")
      .bind(extra, "2026-09-02").first<{ n: number }>();
    expect(exactCount?.n).toBe(1);
    expect(unrelatedCount?.n).toBe(0);
  });

  it("binds exact shared Syllabus through persisted Session scope instead of caller owner claims",async()=>{const pathId=await seedPath("shared-binding"),fixture=await seedOpenStudioFixtureForPath("shared-binding",pathId),versionId=await seedPublishedLearningSyllabus(pathId,"shared-binding"),operator=await user("shared-binding",["team.bo.access","delivery.schedule.manage"],"PATH",pathId),otherPath=await seedPath("shared-binding-other"),denied=await user("shared-binding-denied",["team.bo.access","delivery.schedule.manage"],"PATH",otherPath),initial=await call(operator,{method:"GET",path:`delivery/sessions/${fixture.sessionId}/syllabus-binding`});expect(initial).toMatchObject({status:200,body:{data:{sessionId:fixture.sessionId,pathProgramId:pathId,sessionVersion:1,bindingState:"UNBOUND",learningSyllabusVersionId:null,candidates:[expect.objectContaining({learningSyllabusVersionId:versionId,owner:{type:"HOUSE_PATH",id:pathId}})]}}});expect((await call(denied,{method:"GET",path:`delivery/sessions/${fixture.sessionId}/syllabus-binding`,body:{pathProgramId:otherPath}})).status).toBe(403);const request={method:"POST",path:`delivery/sessions/${fixture.sessionId}/syllabus-binding`,idempotencyKey:`shared-binding-${fixture.sessionId}`,body:{learningSyllabusVersionId:versionId,expectedSessionVersion:1,ownerType:"TOPPI_PROGRAM",ownerId:createCanonicalId<"toppi_program">()}} satisfies BoAccessRequest,bound=await call(operator,request),replay=await call(operator,request);expect(bound).toMatchObject({status:200,body:{data:{sessionId:fixture.sessionId,learningSyllabusVersionId:versionId,sessionVersion:2,owner:{type:"HOUSE_PATH",id:pathId}}}});expect(replay.body).toEqual(bound.body);expect((await call(operator,{method:"GET",path:`delivery/sessions/${fixture.sessionId}`}))).toMatchObject({status:200,body:{data:{learningSyllabusVersionId:versionId,version:2}}});});

  it("preserves Piano catalog relations and canonical media references",async()=>{const operator=await user("piano",["team.bo.access","catalog.learning.manage"]),left=data<{id:CanonicalId<"path_program">}>(await call(operator,{method:"POST",path:"catalog/paths",body:{code:"piano-left",displayName:"Piano Left"}})).id,right=data<{id:CanonicalId<"path_program">}>(await call(operator,{method:"POST",path:"catalog/paths",body:{code:"piano-right",displayName:"Piano Right"}})).id,leftFamily=data<{id:CanonicalId<"specialty_family">}>(await call(operator,{method:"POST",path:"catalog/specialty-families",body:{pathProgramId:left,code:"left-family",displayName:"Left"}})),rightFamily=data<{id:CanonicalId<"specialty_family">}>(await call(operator,{method:"POST",path:"catalog/specialty-families",body:{pathProgramId:right,code:"right-family",displayName:"Right"}})),leftModule=data<{id:CanonicalId<"specialty_module">}>(await call(operator,{method:"POST",path:"catalog/specialty-modules",body:{familyId:leftFamily.id,code:"left-module",displayName:"Left",level:1}})),rightModule=data<{id:CanonicalId<"specialty_module">}>(await call(operator,{method:"POST",path:"catalog/specialty-modules",body:{familyId:rightFamily.id,code:"right-module",displayName:"Right",level:1}}));expect((await call(operator,{method:"PUT",path:`catalog/specialty-modules/${leftModule.id}/prerequisites`,body:{prerequisites:[{kind:"MODULE",requiredSpecialtyModuleId:rightModule.id}]}})).status).toBe(409);const profiles=data<Array<{id:CanonicalId<"piano_progression_profile">;code:string;milestones:Array<{id:CanonicalId<"piano_progression_milestone">}>}>>(await call(operator,{method:"GET",path:"catalog/piano/progression-profiles"})),profile=profiles.find(value=>value.code==="KHOI_HANH_V1")!,item=data<{id:CanonicalId<"piano_repertoire_item">}>(await call(operator,{method:"POST",path:"catalog/piano/repertoire-items",body:{pathProgramId:left,code:"starter",title:"Starter",repertoireClass:"KHOI_HANH",progressionProfileId:profile.id,status:"PUBLISHED"}})),syllabus=data<{id:CanonicalId<"syllabus">}>(await call(operator,{method:"POST",path:"catalog/syllabi",body:{pathProgramId:left,title:"Piano Syllabus",pianoRepertoireItemId:item.id,publicationStatus:"PUBLISHED"}})),mediaId=await seedMedia("bo-piano");expect((await call(operator,{method:"POST",path:"catalog/piano/milestone-specs",body:{pianoRepertoireItemId:item.id,progressionMilestoneId:profile.milestones[0]!.id,specificationText:"Canonical milestone evidence"}})).status).toBe(201);expect((await call(operator,{method:"POST",path:"catalog/piano/practice-pages",body:{syllabusId:syllabus.id,pageNumber:1,sheetMediaAssetId:mediaId,layoutProfile:"PIANO_176_250_8_ROWS"}})).status).toBe(404);});

  it("runs the bounded Open Studio listing lifecycle with application idempotency",async()=>{const operator=await user("listing",["team.bo.access","open_studio.manage"]),fixture=await seedOpenStudioFixture("listing");const request:BoAccessRequest={method:"POST",path:"open-studio/listings",idempotencyKey:"listing-one",body:{sessionId:fixture.sessionId,syllabusId:fixture.syllabusId,experienceType:"KHAM_PHA"}},first=await call(operator,request),replayed=await call(operator,request);expect(first.status).toBe(201);expect(data<{id:string}>(replayed).id).toBe(data<{id:string}>(first).id);expect((await call(operator,{...request,idempotencyKey:"listing-two"})).status).toBe(409);const listingId=data<{id:CanonicalId<"open_studio_listing">}>(first).id,edited=await call(operator,{method:"PATCH",path:`open-studio/listings/${listingId}`,body:{expectedVersion:1,experienceType:"CAO_CAP",bookingOpensAt:"2026-08-22T00:00:00.000Z",bookingClosesAt:"2026-08-24T00:00:00.000Z"}});expect(edited).toMatchObject({status:200,body:{data:{status:"DRAFT",version:2,experienceType:"CAO_CAP",bookingOpensAt:"2026-08-22T00:00:00.000Z",bookingClosesAt:"2026-08-24T00:00:00.000Z"}}});expect((await call(operator,{method:"POST",path:`open-studio/listings/${listingId}/publish`,body:{expectedVersion:2,publishedAt:"2026-08-23T01:00:00.000Z"}})).status).toBe(200);expect((await call(operator,{method:"POST",path:`open-studio/listings/${listingId}/close`,body:{expectedVersion:3,closedAt:"2026-08-23T02:00:00.000Z",reason:"Normal close"}})).status).toBe(200);const cancelFixture=await seedOpenStudioFixture("cancel"),cancelDraft=await call(operator,{method:"POST",path:"open-studio/listings",idempotencyKey:"cancel-listing",body:{sessionId:cancelFixture.sessionId,syllabusId:cancelFixture.syllabusId,experienceType:"CAO_CAP"}}),cancelId=data<{id:CanonicalId<"open_studio_listing">}>(cancelDraft).id;await call(operator,{method:"POST",path:`open-studio/listings/${cancelId}/publish`,body:{expectedVersion:1,publishedAt:"2026-08-23T01:00:00.000Z"}});const cancelled=await call(operator,{method:"POST",path:`open-studio/listings/${cancelId}/cancel`,idempotencyKey:"cancel-final",body:{expectedVersion:2,cancelledAt:"2026-08-23T02:00:00.000Z",reason:"Offering withdrawn"}});expect(cancelled).toMatchObject({status:200,body:{data:{status:"CANCELLED"}}});const unauthorized=await user("listing-denied",["team.bo.access"]);expect((await call(unauthorized,{method:"GET",path:`open-studio/listings/${listingId}`})).status).toBe(403);});

  it("projects the dedicated Open Studio listing catalog and learner reads",async()=>{const operator=await user("open-studio-config-read",["team.bo.access","open_studio.manage","student.profile.view","membership.subscription.view"]),fixture=await seedOpenStudioFixture("listing-catalog"),member=await seedHouseMembership("open-studio-directory"),catalog=await call(operator,{method:"GET",path:"open-studio/listing-catalog",body:{centerId:centerA,effectiveAt:"2026-09-01T00:00:00.000Z"}});expect(catalog.status).toBe(200);const catalogData=data<{sessions:Array<{id:string;pathProgramId:string;status:string}>;syllabi:Array<{id:string;pathProgramId:string;publicationStatus:string}>}>(catalog);expect(catalogData.sessions.some((session)=>session.id===fixture.sessionId&&session.pathProgramId===fixture.pathId&&session.status==="SCHEDULED")).toBe(true);expect(catalogData.syllabi.some((syllabus)=>syllabus.id===fixture.syllabusId&&syllabus.pathProgramId===fixture.pathId&&syllabus.publicationStatus==="PUBLISHED")).toBe(true);const directory=await call(operator,{method:"GET",path:"open-studio/learners",body:{query:"open-studio-directory",limit:10}});expect(directory.status).toBe(200);expect(data<Array<{id:string}>>(directory)).toEqual(expect.arrayContaining([expect.objectContaining({id:member.studentId})]));expect(await call(operator,{method:"GET",path:`open-studio/students/${member.studentId}/lifecycle`})).toMatchObject({status:200,body:{data:{student:{id:member.studentId}}}});const denied=await user("open-studio-config-denied",["team.bo.access","student.profile.view","membership.subscription.view"]);expect((await call(denied,{method:"GET",path:"open-studio/listing-catalog"})).status).toBe(403);expect((await call(denied,{method:"GET",path:"open-studio/learners"})).status).toBe(403);});

  it("derives Open Studio Pass Center and quantity from assignments and typed Policy",async()=>{const policyOperator=await user("pass-policy",["team.bo.access","learning.policy.manage"]);await publishPolicy(policyOperator,"monthly_path_pass.v1",{quantityPerPath:1,periodKind:"CALENDAR_MONTH",carryForwardPeriods:0,allowedParticipantModes:["OWNER","SIBLING"],allowedExperienceTypes:["KHAM_PHA"]});await publishPolicy(policyOperator,"bring_a_friend.v1",{enabled:true,allowedExperienceTypes:["KHAM_PHA"],cadence:"MONTHLY",quantityPerPeriod:1,validityMode:"CALENDAR_PERIOD",carryUnused:false});const operator=await user("passes",["team.bo.access","open_studio.manage"]),fixture=await seedHouseMembership("passes"),pathAssignment={method:"POST",path:"open-studio/member-path-centers/assign",idempotencyKey:"member-path-center",body:{houseMembershipId:fixture.houseId,pathProgramId:fixture.pathId,centerId:centerA,effectiveFrom:"2026-08-01T00:00:00.000Z"}} satisfies BoAccessRequest;expect((await call(operator,pathAssignment)).status).toBe(200);expect((await call(operator,pathAssignment)).status).toBe(200);expect((await call(operator,{method:"POST",path:"open-studio/member-centers/assign",idempotencyKey:"member-center",body:{houseMembershipId:fixture.houseId,centerId:centerA,effectiveFrom:"2026-08-01T00:00:00.000Z"}})).status).toBe(200);const issued=await call(operator,{method:"POST",path:"open-studio/passes/issue-monthly-path",idempotencyKey:"monthly-pass",body:{houseMembershipId:fixture.houseId,pathProgramId:fixture.pathId,effectiveAt:"2026-08-23T03:00:00.000Z",centerId:centerB,quantity:12}}),monthly=data<Array<{id:CanonicalId<"open_studio_pass">;issuanceCenterId:string}>>(issued);expect(monthly).toHaveLength(1);expect(monthly[0]!.issuanceCenterId).toBe(centerA);expect(data<Array<{id:string}>>(await call(operator,{method:"POST",path:"open-studio/passes/issue-monthly-path",idempotencyKey:"different-key",body:{houseMembershipId:fixture.houseId,pathProgramId:fixture.pathId,effectiveAt:"2026-08-23T03:00:00.000Z"}}))).toHaveLength(1);expect(data<Array<unknown>>(await call(operator,{method:"POST",path:"open-studio/passes/issue-bring-a-friend",idempotencyKey:"friend-pass",body:{houseMembershipId:fixture.houseId,effectiveAt:"2026-08-23T03:00:00.000Z",quantity:12}}))).toHaveLength(1);expect((await call(operator,{method:"POST",path:`open-studio/passes/${monthly[0]!.id}/revoke`,body:{revokedAt:"2026-08-23T04:00:00.000Z",reason:"Administrative correction"}})).status).toBe(200);});

  it("ends Open Studio Center authority through bounded replay-safe BO commands",async()=>{const operator=await user("center-end",["team.bo.access","open_studio.manage"]),fixture=await seedHouseMembership("center-end"),pathAssign={method:"POST",path:"open-studio/member-path-centers/assign",idempotencyKey:"center-end-path-assign",body:{houseMembershipId:fixture.houseId,pathProgramId:fixture.pathId,centerId:centerA,effectiveFrom:"2026-08-01T00:00:00.000Z"}} satisfies BoAccessRequest;expect((await call(operator,pathAssign)).status).toBe(200);expect((await call(operator,{method:"POST",path:"open-studio/member-centers/assign",idempotencyKey:"center-end-member-assign",body:{houseMembershipId:fixture.houseId,centerId:centerA,effectiveFrom:"2026-08-01T00:00:00.000Z"}})).status).toBe(200);const wrong=await call(operator,{method:"POST",path:"open-studio/member-path-centers/end",idempotencyKey:"center-end-path-wrong",body:{houseMembershipId:fixture.houseId,pathProgramId:fixture.pathId,centerId:centerB,effectiveUntilExclusive:"2026-08-23T03:00:00.000Z",reason:"Cleanup"}});expect(wrong.status).toBe(409);const pathEnd={method:"POST",path:"open-studio/member-path-centers/end",idempotencyKey:"center-end-path",body:{houseMembershipId:fixture.houseId,pathProgramId:fixture.pathId,centerId:centerA,effectiveUntilExclusive:"2026-08-23T03:00:00.000Z",reason:"Cleanup"}} satisfies BoAccessRequest,ended=await call(operator,pathEnd),replayed=await call(operator,pathEnd);expect(ended).toMatchObject({status:200,body:{data:{centerId:centerA,effectiveUntilExclusive:"2026-08-23T03:00:00.000Z",endReason:"Cleanup"}}});expect(replayed.body).toEqual(ended.body);const memberEnd=await call(operator,{method:"POST",path:"open-studio/member-centers/end",idempotencyKey:"center-end-member",body:{houseMembershipId:fixture.houseId,centerId:centerA,effectiveUntilExclusive:"2026-08-23T03:00:00.000Z",reason:"Cleanup"}});expect(memberEnd).toMatchObject({status:200,body:{data:{centerId:centerA,effectiveUntilExclusive:"2026-08-23T03:00:00.000Z"}}});const denied=await user("center-end-denied",["team.bo.access"]);expect((await call(denied,{method:"POST",path:"open-studio/member-centers/end",idempotencyKey:"center-end-denied",body:{houseMembershipId:fixture.houseId,centerId:centerA,effectiveUntilExclusive:"2026-08-23T04:00:00.000Z",reason:"Denied"}})).status).toBe(403);});

  it("exposes bounded Student reads without a direct Student creation route",async()=>{const fixture=await seedHouseMembership("student-read"),reader=await user("student-reader",["team.bo.access","student.profile.view"]),unrelatedPath=await seedPath("student-unrelated"),unrelated=await user("student-unrelated",["team.bo.access","student.profile.view"],"PATH",unrelatedPath),response=await call(reader,{method:"GET",path:`students/${fixture.studentId}`,body:{effectiveAt:at}});expect(response).toMatchObject({status:200,body:{data:{student:{id:fixture.studentId},houseMembership:{id:fixture.houseId}}}});expect((await call(unrelated,{method:"GET",path:`students/${fixture.studentId}`,body:{effectiveAt:at}})).status).toBe(403);expect((await call(reader,{method:"POST",path:"students",body:{displayName:"Forbidden"}})).status).toBe(404);});

  it("adapts Subscription acquisition with replay and authenticated actor provenance",async()=>{const operator=await user("subscription-manage",["team.bo.access","membership.subscription.manage"]),viewOnly=await user("subscription-view",["team.bo.access","membership.subscription.view"]),studentId=await seedStudent("subscription"),pathId=await seedPath("subscription"),request={method:"POST",path:"subscriptions",idempotencyKey:"subscription-acquisition",body:{studentProfileId:studentId,pathProgramId:pathId,serviceStartsOn:"2026-09-01",contractualEndsOn:"2026-12-31",weeklyCommitment:1,purchasedUnits:12,createdByUserId:createCanonicalId<"access_user">()}} satisfies BoAccessRequest,first=await call(operator,request),replayed=await call(operator,request);expect(first.status).toBe(201);expect(data<{id:string}>(replayed).id).toBe(data<{id:string}>(first).id);expect((await call(viewOnly,{...request,idempotencyKey:"view-cannot-write"})).status).toBe(403);expect((await call(operator,{method:"POST",path:"service-unit-movements",body:{quantity:1}})).status).toBe(404);const subscriptionId=data<{id:string}>(first).id,audit=await db.prepare(`SELECT actor_id FROM audit_events WHERE subject_id=? AND action='membership.subscription_created'`).bind(subscriptionId).first<{actor_id:string}>();expect(audit?.actor_id).toBe(operator.userId);});

  it("bulk preflight ignores legacy reservation policy without mutating and preserves ACL",async()=>{
    const manager=await user("bulk-preflight-manager",["team.bo.access","membership.subscription.manage"]);
    const reader=await user("bulk-preflight-reader",["team.bo.access","membership.subscription.view"]);
    const studentId=await seedStudent("bulk-preflight"),pathId=await seedPath("bulk-preflight"),spaceId=await seedSpace(centerA,"bulk-preflight"),runningClassId=await seedClass(centerA,pathId,spaceId,"Bulk preflight Wednesday");
    const created=await call(manager,{method:"POST",path:"subscriptions",idempotencyKey:"bulk-preflight-sub",body:{studentProfileId:studentId,pathProgramId:pathId,serviceStartsOn:"2026-09-01",weeklyCommitment:1,purchasedUnits:12}}),subscriptionId=data<{id:CanonicalId<"subscription">}>(created).id;
    const before=Number((await db.prepare(`SELECT count(*) count FROM enrollments WHERE subscription_id=?`).bind(subscriptionId).first<{count:number}>())?.count??0);
    const body={subscriptions:[{subscriptionId,expectedPathProgramId:pathId,expectedWeeklyCommitment:1,placements:[{runningClassId,effectiveFromLocalDate:"2026-09-01"}]}],pendingSubscriptions:[],commandEffectiveLocalDate:"2026-08-23",policyEffectiveAt:at};
    const missing=await call(reader,{method:"POST",path:"enrollments/bulk-preflight",body});
    expect(missing).toMatchObject({status:200,body:{data:{placedSubscriptions:1,pendingSubscriptions:0,enrollments:1,missing:1,reused:0}}});
    const denied=await user("bulk-preflight-no-read",["team.bo.access"]);
    expect((await call(denied,{method:"POST",path:"enrollments/bulk-preflight",body})).status).toBe(403);
    expect(Number((await db.prepare(`SELECT count(*) count FROM enrollments WHERE subscription_id=?`).bind(subscriptionId).first<{count:number}>())?.count??0)).toBe(before);
    const stream=createCanonicalId<"policy_stream">(),version=createCanonicalId<"policy_version">(),mutation=createCanonicalId();
    await db.batch([
      db.prepare(`INSERT INTO policy_streams(id,domain,policy_key,target_type,target_id,revision,created_at,created_by_user_id) VALUES(?,'delivery','future_reservation.v1','CENTER',?,1,?,?)`).bind(stream,centerA,at,manager.userId),
      db.prepare(`INSERT INTO policy_versions(id,stream_id,version,stored_state,effective_from,effective_until,payload_json,created_by_user_id,created_at,change_reason,publish_mutation_id) VALUES(?,?,1,'PUBLISHED',?,NULL,?, ?,?,'bulk preflight test',?)`).bind(version,stream,at,JSON.stringify({maxDaysAhead:0}),manager.userId,at,mutation),
    ]);
    const response=await call(reader,{method:"POST",path:"enrollments/bulk-preflight",body});
    expect(response).toMatchObject({status:200,body:{data:{placedSubscriptions:1,pendingSubscriptions:0,enrollments:1,missing:1,reused:0}}});
    expect(Number((await db.prepare(`SELECT count(*) count FROM enrollments WHERE subscription_id=?`).bind(subscriptionId).first<{count:number}>())?.count??0)).toBe(before);
  });
  it("preserves Registration DOB precision and confirms without Student promotion",async()=>{const operator=await user("registration-manage",["team.bo.access","session.participation.manage"]),fixture=await seedOpenStudioFixture("registration"),before=Number((await db.prepare(`SELECT count(*) count FROM student_profiles`).first<{count:number}>())?.count??0),request={method:"POST",path:"registrations",idempotencyKey:"registration-create",body:{sessionId:fixture.sessionId,displayName:"Month Year Learner",birthYear:2018,birthMonth:7,birthPrecision:"YEAR_MONTH",contactType:"PHONE",contactValue:"0901234567",sourceType:"STAFF_INTAKE"}} satisfies BoAccessRequest,created=await call(operator,request),registration=data<{id:CanonicalId<"registration">;version:number;birthDay:number|null;birthPrecision:string}>(created);expect(created.status).toBe(201);expect(registration).toMatchObject({birthDay:null,birthPrecision:"YEAR_MONTH"});const listed=data<Array<{id:string;displayName:string}>>(await call(operator,{method:"GET",path:`sessions/${fixture.sessionId}/registrations`}));expect(listed).toEqual(expect.arrayContaining([expect.objectContaining({id:registration.id,displayName:"Month Year Learner"})]));expect((await call(operator,{method:"POST",path:`registrations/${registration.id}/confirm`,idempotencyKey:"registration-confirm",body:{expectedVersion:registration.version}})).status).toBe(200);expect(Number((await db.prepare(`SELECT count(*) count FROM student_profiles`).first<{count:number}>())?.count??0)).toBe(before);expect((await call(operator,{...request,idempotencyKey:"public-forbidden",body:{...request.body,sourceType:"PUBLIC_ACQUISITION"}})).status).toBe(400);});

  it("transports exact Booking basis and occurrence-swap source before capacity confirmation",async()=>{const operator=await user("booking-manage",["team.bo.access","session.participation.manage"]),studentId=await seedStudent("booking"),target=await seedOpenStudioFixture("booking-target"),source=await seedOpenStudioFixture("booking-source"),created=await call(operator,{method:"POST",path:"bookings",idempotencyKey:"booking-create",body:{studentProfileId:studentId,sessionId:target.sessionId,bookingBasis:"OCCURRENCE_SWAP",sourceSessionId:source.sessionId}}),booking=data<{id:CanonicalId<"booking">;version:number;sourceSessionId:string}>(created);expect(created.status).toBe(201);expect(booking.sourceSessionId).toBe(source.sessionId);expect((await call(operator,{method:"POST",path:`bookings/${booking.id}/confirm`,idempotencyKey:"booking-confirm",body:{expectedVersion:booking.version}})).status).toBe(200);expect((await call(operator,{method:"POST",path:"bookings",idempotencyKey:"bad-basis",body:{studentProfileId:studentId,sessionId:target.sessionId,bookingBasis:"TRIAL"}})).status).toBe(400);});

  it("maps E1A OWNER eligibility and atomic Pass admission without exposing settlement",async()=>{const operator=await user("admission",["team.bo.access","open_studio.manage","session.participation.manage"]),member=await seedHouseMembership("admission"),fixture=await seedOpenStudioFixtureForPath("admission",member.pathId);await call(operator,{method:"POST",path:"open-studio/member-path-centers/assign",idempotencyKey:"admission-center",body:{houseMembershipId:member.houseId,pathProgramId:member.pathId,centerId:centerA,effectiveFrom:"2026-08-01T00:00:00.000Z"}});const passes=data<Array<{id:CanonicalId<"open_studio_pass">}>>(await call(operator,{method:"POST",path:"open-studio/passes/issue-monthly-path",idempotencyKey:"admission-pass",body:{houseMembershipId:member.houseId,pathProgramId:member.pathId,effectiveAt:"2026-08-23T03:00:00.000Z"}})),listing=data<{id:CanonicalId<"open_studio_listing">}>(await call(operator,{method:"POST",path:"open-studio/listings",idempotencyKey:"admission-listing",body:{sessionId:fixture.sessionId,syllabusId:fixture.syllabusId,experienceType:"KHAM_PHA"}}));await call(operator,{method:"POST",path:`open-studio/listings/${listing.id}/publish`,body:{expectedVersion:1,publishedAt:"2026-08-23T02:00:00.000Z"}});expect(await call(operator,{method:"GET",path:`open-studio/passes/${passes[0]!.id}/claim-eligibility`,body:{listingId:listing.id,participantMode:"OWNER",studentProfileId:member.studentId,effectiveAt:"2026-08-23T03:00:00.000Z"}})).toMatchObject({status:200,body:{data:{eligible:true}}});const admitted=await call(operator,{method:"POST",path:"open-studio/admission",idempotencyKey:"admission-owner",body:{passId:passes[0]!.id,listingId:listing.id,participantMode:"OWNER",studentProfileId:member.studentId,effectiveAt:"2026-08-23T03:00:00.000Z"}});expect(admitted).toMatchObject({status:201,body:{data:{claim:{status:"RESERVED"},reservationType:"BOOKING"}}});const operations=data<{listings:Array<{id:string;claimCount:number}>;claims:Array<{listingId:string;studentProfileId:string;settlementState:string}>}>(await call(operator,{method:"GET",path:"open-studio/operations"}));expect(operations.listings).toEqual(expect.arrayContaining([expect.objectContaining({id:listing.id,claimCount:1})]));expect(operations.claims).toEqual(expect.arrayContaining([expect.objectContaining({listingId:listing.id,studentProfileId:member.studentId,settlementState:"RESERVED_PENDING_OUTCOME"})]));expect((await call(operator,{method:"POST",path:"open-studio/settlement",body:{}})).status).toBe(503);});

  it("searches active Parents and accepts explicit existing Parent selection",async()=>{
    const operator=await user("student-intake-picker",["team.bo.access","student.profile.manage"]);
    const created=await call(operator,{method:"POST",path:"student-intakes",idempotencyKey:"student-picker-parent-create",body:{displayName:"Picker Original",birthYear:2018,birthMonth:6,birthDay:12,birthPrecision:"FULL_DATE",existingParentUserId:null,guardianDisplayName:"Picker Parent",contactType:"EMAIL",contactValue:"picker.parent@example.com",relationshipType:"PARENT",effectiveFrom:"2026-08-23T00:00:00.000Z"}});
    expect(created.status).toBe(201);
    const first=data<{parentUserId:CanonicalId<"parent_user">}>(created);
    const search=await call(operator,{method:"GET",path:"identity/parents",body:{query:"picker.parent@example.com",limit:10}});
    expect(search.status).toBe(200);
    const parents=data<Array<{parent:{id:string;displayName:string|null}}>>(search);
    expect(parents.some((item)=>item.parent.id===first.parentUserId&&item.parent.displayName==="Picker Parent")).toBe(true);
    const linked=await call(operator,{method:"POST",path:"student-intakes",idempotencyKey:"student-picker-sibling-create",body:{displayName:"Picker Sibling",birthYear:2020,birthMonth:7,birthDay:13,birthPrecision:"FULL_DATE",existingParentUserId:first.parentUserId,relationshipType:"PARENT",effectiveFrom:"2026-08-23T00:00:00.000Z"}});
    expect(linked.status).toBe(201);
    expect(data<{parentUserId:string;parentReused:boolean}>(linked)).toMatchObject({parentUserId:first.parentUserId,parentReused:true});
    const ambiguous=await call(operator,{method:"POST",path:"student-intakes",idempotencyKey:"student-picker-ambiguous",body:{displayName:"Ambiguous Sibling",birthYear:2020,birthMonth:7,birthDay:13,birthPrecision:"FULL_DATE",existingParentUserId:first.parentUserId,guardianDisplayName:"Should fail",contactType:"EMAIL",contactValue:"ambiguous@example.com",relationshipType:"PARENT",effectiveFrom:"2026-08-23T00:00:00.000Z"}});
    expect(ambiguous.status).toBe(400);
  });

  it("exposes replay-safe Student Intake void only through student.profile.manage",async()=>{
    const operator=await user("student-intake-void",["team.bo.access","student.profile.manage"]);
    const created=await call(operator,{method:"POST",path:"student-intakes",idempotencyKey:"student-intake-void-create",body:{displayName:"Transport Void Student",birthYear:2018,birthMonth:6,birthDay:12,birthPrecision:"FULL_DATE",guardianDisplayName:"Transport Void Parent",contactType:"EMAIL",contactValue:"transport-void@example.com",relationshipType:"PARENT",effectiveFrom:"2026-08-23T00:00:00.000Z"}});
    expect(created.status).toBe(201);
    const studentId=data<{studentProfileId:CanonicalId<"student_profile">}>(created).studentProfileId;
    expect((await call(operator,{method:"POST",path:`student-intakes/${studentId}/void`,body:{expectedStudentVersion:1,reason:"Missing replay"}})).status).toBe(400);
    const command={method:"POST",path:`student-intakes/${studentId}/void`,idempotencyKey:"student-intake-void-command",body:{expectedStudentVersion:1,reason:"Erroneous intake"}} satisfies BoAccessRequest;
    const first=await call(operator,command),replay=await call(operator,command);
    expect(first).toMatchObject({status:200,body:{data:{studentProfileId:studentId,studentStatus:"ARCHIVED",guardianStatus:"ENDED",parentDisposition:"ARCHIVED"}}});
    expect(replay.body).toEqual(first.body);
    const denied=await user("student-intake-void-denied",["team.bo.access"]);
    expect((await call(denied,{method:"POST",path:`student-intakes/${studentId}/void`,idempotencyKey:"student-intake-void-denied",body:{expectedStudentVersion:2,reason:"Denied"}})).status).toBe(403);
  });
  it("projects canonical Learner directory and lifecycle for BO",async()=>{const operator=await user("learner-lifecycle",["team.bo.access","student.profile.view","membership.subscription.view","membership.subscription.manage"]),studentId=await seedStudent("Learner Projection"),pathId=await seedPath("learner-projection"),created=await call(operator,{method:"POST",path:"subscriptions",idempotencyKey:"learner-projection-sub",body:{studentProfileId:studentId,pathProgramId:pathId,serviceStartsOn:"2026-09-01",contractualEndsOn:"2026-12-31",weeklyCommitment:2,purchasedUnits:16}}),subscriptionId=data<{id:string}>(created).id,directory=await call(operator,{method:"GET",path:"learners",body:{query:"learner projection",limit:10}});expect(directory.status).toBe(200);expect(data<Array<{id:string;activeSubscriptions:number;activePaths:Array<{id:string}>}>>(directory)).toEqual(expect.arrayContaining([expect.objectContaining({id:studentId,activeSubscriptions:1,activePaths:[expect.objectContaining({id:pathId})]})]));const lifecycle=await call(operator,{method:"GET",path:`students/${studentId}/lifecycle`});expect(lifecycle).toMatchObject({status:200,body:{data:{student:{id:studentId,displayName:"Learner Projection"},subscriptions:[{subscription:{id:subscriptionId,pathProgramId:pathId,lifecycle:"ACTIVE",contractualEndsOn:"2026-12-31",historicalBalance:16,effectiveAvailableUnits:16},enrollments:[]}]}}});const denied=await user("learner-lifecycle-denied",["team.bo.access","student.profile.view"]);expect((await call(denied,{method:"GET",path:"learners"})).status).toBe(403);});
  it("keeps Center-scoped Learner directory and lifecycle detail inside the authorized Center",async()=>{
    const manager=await user("learner-center-scope",["team.bo.access","student.profile.view","membership.subscription.view"],"CENTER",centerA),openStudioManager=await user("open-studio-learner-center-scope",["team.bo.access","open_studio.manage","student.profile.view","membership.subscription.view"],"CENTER",centerA),studentId=await seedStudent("Center scoped learner"),pathA=await seedPath("learner-center-a"),pathB=await seedPath("learner-center-b"),spaceA=await seedSpace(centerA,"learner-center-a"),spaceB=await seedSpace(centerB,"learner-center-b"),classA=await seedClass(centerA,pathA,spaceA,"Center A class"),classB=await seedClass(centerB,pathB,spaceB,"Center B class"),subscriptionA=createCanonicalId<"subscription">(),subscriptionB=createCanonicalId<"subscription">(),movementA=createCanonicalId<"service_unit_movement">(),movementB=createCanonicalId<"service_unit_movement">(),enrollmentA=createCanonicalId<"enrollment">(),enrollmentB=createCanonicalId<"enrollment">(),continuityA=createCanonicalId<"seat_continuity">(),continuityB=createCanonicalId<"seat_continuity">();
    await db.batch([
      db.prepare(`INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,created_at,updated_at,version) VALUES(?,?,?,'DRAFT','2026-09-01',2,?,?,1)`).bind(subscriptionA,studentId,pathA,at,at),
      db.prepare(`INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,created_at,updated_at,version) VALUES(?,?,?,'DRAFT','2026-09-01',1,?,?,1)`).bind(subscriptionB,studentId,pathB,at,at),
      db.prepare(`INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,created_at) VALUES(?,?,'PURCHASED',4,?)`).bind(movementA,subscriptionA,at),
      db.prepare(`INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,created_at) VALUES(?,?,'PURCHASED',4,?)`).bind(movementB,subscriptionB,at),
      db.prepare(`UPDATE subscriptions SET lifecycle='ACTIVE',activated_at=?,updated_at=?,version=2 WHERE id IN (?,?)`).bind(at,at,subscriptionA,subscriptionB),
      db.prepare(`INSERT INTO enrollments(id,subscription_id,running_class_id,effective_from_local_date,seat_continuity_key,created_at,updated_at,version) VALUES(?,?,?,'2026-09-01',?,?,?,1)`).bind(enrollmentA,subscriptionA,classA,continuityA,at,at),
      db.prepare(`INSERT INTO enrollments(id,subscription_id,running_class_id,effective_from_local_date,seat_continuity_key,created_at,updated_at,version) VALUES(?,?,?,'2026-09-01',?,?,?,1)`).bind(enrollmentB,subscriptionB,classB,continuityB,at,at),
    ]);
    const directory=await call(manager,{method:"GET",path:"learners",resource:{centerId:centerA},body:{query:"center scoped learner",limit:10}});
    expect(directory).toMatchObject({status:200,body:{data:[{id:studentId,activeSubscriptions:1,activePaths:[{id:pathA}]}]}});
    const inferredDirectory=await call(manager,{method:"GET",path:"learners",body:{query:"center scoped learner",limit:10}});
    expect(inferredDirectory).toMatchObject({status:200,body:{data:[{id:studentId,activeSubscriptions:1,activePaths:[{id:pathA}]}]}});
    const openStudioDirectory=await call(openStudioManager,{method:"GET",path:"open-studio/learners",resource:{centerId:centerA},body:{query:"center scoped learner",limit:10}});
    expect(openStudioDirectory).toMatchObject({status:200,body:{data:[{id:studentId,activeSubscriptions:1,activePaths:[{id:pathA}]}]}});
    expect((await call(openStudioManager,{method:"GET",path:"open-studio/learners",resource:{centerId:centerB},body:{query:"center scoped learner",limit:10}})).status).toBe(403);
    const lifecycle=await call(manager,{method:"GET",path:`students/${studentId}/lifecycle`,resource:{centerId:centerA}});
    expect(lifecycle.status).toBe(200);
    const inferredLifecycle=await call(manager,{method:"GET",path:`students/${studentId}/lifecycle`});
    expect(inferredLifecycle.status).toBe(200);
    const inferredScoped=data<{subscriptions:Array<{subscription:{id:string;pathProgramId:string};enrollments:Array<{id:string;runningClassId:string}>}>}>(inferredLifecycle);
    expect(inferredScoped.subscriptions).toHaveLength(1);expect(inferredScoped.subscriptions[0]?.subscription.id).toBe(subscriptionA);expect(JSON.stringify(inferredScoped)).not.toContain(subscriptionB);
    const scoped=data<{subscriptions:Array<{subscription:{id:string;pathProgramId:string};enrollments:Array<{id:string;runningClassId:string}>}>}>(lifecycle);
    expect(scoped.subscriptions).toHaveLength(1); expect(scoped.subscriptions[0]?.subscription.id).toBe(subscriptionA); expect(scoped.subscriptions[0]?.subscription.pathProgramId).toBe(pathA); expect(scoped.subscriptions[0]?.enrollments).toHaveLength(1); expect(scoped.subscriptions[0]?.enrollments[0]?.id).toBe(enrollmentA); expect(scoped.subscriptions[0]?.enrollments[0]?.runningClassId).toBe(classA);
    expect(scoped.subscriptions[0]?.enrollments[0]).toMatchObject({weekdayIso:3,scheduleStartsLocal:'09:00',scheduleEndsLocal:'10:00',createdAt:at,updatedAt:at});
    expect(JSON.stringify(scoped)).not.toContain(subscriptionB);expect(JSON.stringify(scoped)).not.toContain(enrollmentB);expect(JSON.stringify(scoped)).not.toContain(classB);
    const flexClass=createCanonicalId<"running_class">(),flexEnrollment=createCanonicalId<"enrollment">(),flexContinuity=createCanonicalId<"seat_continuity">();
    await db.batch([
      db.prepare(`INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,5,'12:00','15:00','FLEXIBLE_STUDIO',45,5,'ACTIVE',1,?,?)`).bind(flexClass,centerA,pathA,spaceA,"Flexible projected schedule",at,at),
      db.prepare(`INSERT INTO enrollments(id,subscription_id,running_class_id,effective_from_local_date,planned_entry_local_time,planned_duration_minutes,seat_continuity_key,created_at,updated_at,version) VALUES(?,?,?,'2026-09-01','12:30',45,?,?,?,1)`).bind(flexEnrollment,subscriptionA,flexClass,flexContinuity,at,at),
    ]);
    const flex=await call(manager,{method:"GET",path:`students/${studentId}/lifecycle`,resource:{centerId:centerA}});
    expect(flex.status).toBe(200);
    expect(data<{subscriptions:Array<{enrollments:Array<{id:string}>}>}>(flex).subscriptions[0]?.enrollments).toEqual(expect.arrayContaining([expect.objectContaining({id:flexEnrollment,weekdayIso:5,scheduleStartsLocal:"12:30",scheduleEndsLocal:"13:15",createdAt:at,updatedAt:at})]));
    expect(JSON.stringify(flex.body)).not.toContain(enrollmentB);
    expect((await call(manager,{method:"GET",path:`students/${studentId}/lifecycle`,resource:{centerId:centerB}})).status).toBe(403);
    const otherStudent=await seedStudent("Other Center only"),otherSubscription=createCanonicalId<"subscription">(),otherMovement=createCanonicalId<"service_unit_movement">(),otherEnrollment=createCanonicalId<"enrollment">(),otherContinuity=createCanonicalId<"seat_continuity">();
    await db.batch([db.prepare(`INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,created_at,updated_at,version) VALUES(?,?,?,'DRAFT','2026-09-01',1,?,?,1)`).bind(otherSubscription,otherStudent,pathB,at,at),db.prepare(`INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,created_at) VALUES(?,?,'PURCHASED',4,?)`).bind(otherMovement,otherSubscription,at),db.prepare(`UPDATE subscriptions SET lifecycle='ACTIVE',activated_at=?,updated_at=?,version=2 WHERE id=?`).bind(at,at,otherSubscription),db.prepare(`INSERT INTO enrollments(id,subscription_id,running_class_id,effective_from_local_date,seat_continuity_key,created_at,updated_at,version) VALUES(?,?,?,'2026-09-01',?,?,?,1)`).bind(otherEnrollment,otherSubscription,classB,otherContinuity,at,at)]);
    expect((await call(manager,{method:"GET",path:`students/${otherStudent}/lifecycle`,resource:{centerId:centerA}})).status).toBe(404);
    expect((await call(manager,{method:"GET",path:`students/${otherStudent}/lifecycle`})).status).toBe(404);
  });

  it("pages the canonical Learner directory beyond 200 rows with descending keysets",async()=>{
    const operator=await user("learner-pagination",["team.bo.access","student.profile.view","membership.subscription.view"]),prefix="F2 Pagination";
    const originalIds=Array.from({length:201},()=>createCanonicalId<"student_profile">());
    const statements=originalIds.map((studentId,index)=>db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,6,'YEAR_MONTH','ACTIVE',?,?,1)`).bind(studentId,`${prefix} ${String(index).padStart(3,"0")}`,at,at));
    for(let offset=0;offset<statements.length;offset+=50)await db.batch(statements.slice(offset,offset+50));
    const first=data<Array<{id:string}>>(await call(operator,{method:"GET",path:"learners",body:{query:prefix,limit:200}}));expect(first).toHaveLength(200);
    const beforeStudentId=first.at(-1)!.id,second=data<Array<{id:string}>>(await call(operator,{method:"GET",path:"learners",body:{query:prefix,limit:200,beforeStudentId}}));
    expect(second).toHaveLength(1);const traversed=[...first,...second].map(row=>row.id);expect(new Set(traversed)).toEqual(new Set(originalIds));expect(traversed).toEqual([...traversed].sort().reverse());
  });
  it("filters lifecycle Guardians at trusted server time and ignores caller effectiveAt",async()=>{
    const operator=await user("learner-guardian-time",["team.bo.access","student.profile.view","membership.subscription.view"],"GLOBAL",null,"2026-01-01T00:00:00.000Z"),studentId=await seedStudent("Guardian Window"),parents=new ParentUserService(db),guardianService=new GuardianRelationshipService(db),ctx=createRequestContext("development"),past=await parents.create(ctx,{contacts:[{identifierType:"EMAIL",value:"past@example.com"}]}),current=await parents.create(ctx,{contacts:[{identifierType:"EMAIL",value:"current@example.com"}]}),future=await parents.create(ctx,{contacts:[{identifierType:"EMAIL",value:"future@example.com"}]});
    await guardianService.create(ctx,{studentId,parentUserId:past.id,relationshipType:"PARENT",isPrimaryGuardian:false,effectiveFrom:"2026-01-01T00:00:00.000Z",effectiveUntilExclusive:"2026-08-01T00:00:00.000Z"});
    await guardianService.create(ctx,{studentId,parentUserId:current.id,relationshipType:"PARENT",isPrimaryGuardian:true,effectiveFrom:"2026-08-01T00:00:00.000Z",effectiveUntilExclusive:"2026-10-01T00:00:00.000Z"});
    await guardianService.create(ctx,{studentId,parentUserId:future.id,relationshipType:"GUARDIAN",isPrimaryGuardian:false,effectiveFrom:"2026-10-01T00:00:00.000Z"});
    vi.useFakeTimers();vi.setSystemTime(new Date("2026-09-15T00:00:00.000Z"));
    try{
      const lifecycle=data<{guardians:Array<{parent:{id:string;contacts:Array<{value:string}>}}>}>(await call(operator,{method:"GET",path:`students/${studentId}/lifecycle`,body:{effectiveAt:"2026-07-01T00:00:00.000Z"}}));
      expect(lifecycle.guardians).toHaveLength(1);expect(lifecycle.guardians[0]!.parent.id).toBe(current.id);expect(lifecycle.guardians[0]!.parent.contacts.map(contact=>contact.value)).toContain("current@example.com");
    }finally{vi.useRealTimers();}
  });
  it("JCS05 neutralizes disposable delivery config while preserving referenced Session truth",async()=>{
    const operator=await user("jcs05",["team.bo.access","operating_cycle.manage","delivery.schedule.manage","bo.operations.view"]);
    const termCreated=await call(operator,{method:"POST",path:"delivery/terms",idempotencyKey:"jcs05-term",body:{centerId:centerA,code:"JCS05-T",displayName:"JCS05 Term",startDate:"2027-01-01",endDate:"2027-01-31"}});
    const term=data<{id:string;updatedAt:string}>(termCreated);
    const weekCreated=await call(operator,{method:"POST",path:"delivery/term-weeks",idempotencyKey:"jcs05-week",body:{centerId:centerA,termId:term.id,code:"W01",ordinal:1,startDate:"2027-01-01",endDate:"2027-01-07",rhythmKey:"BUILD"}});
    const week=data<{id:string;updatedAt:string}>(weekCreated);
    expect((await call(operator,{method:"POST",path:"delivery/term-weeks/"+week.id+"/delete",idempotencyKey:"jcs05-week-delete",body:{centerId:centerA,expectedUpdatedAt:week.updatedAt}})).status).toBe(200);
    expect((await call(operator,{method:"POST",path:"delivery/terms/"+term.id+"/neutralize",idempotencyKey:"jcs05-term-neutralize",body:{centerId:centerA,expectedUpdatedAt:term.updatedAt}})).status).toBe(200);

    const pathId=await seedPath("jcs05-path");
    const spaceCreated=await call(operator,{method:"POST",path:"delivery/learning-spaces",body:{centerId:centerA,code:"jcs05-room",displayName:"JCS05 Room",optimalConcurrentCapacity:4}});
    expect(spaceCreated.status).toBe(201);
    const space=data<{id:string;version:number}>(spaceCreated);
    const classCreated=await call(operator,{method:"POST",path:"delivery/running-classes",body:{centerId:centerA,pathProgramId:pathId,learningSpaceId:space.id,operationalName:"JCS05 Class",weekdayIso:2,windowStartsLocal:"18:00",windowEndsLocal:"19:00",deliveryTopology:"FLEXIBLE_STUDIO",defaultParticipationMinutes:60,optimalConcurrentCapacity:4}});
    expect(classCreated).toMatchObject({status:201});
    const runningClass=data<{id:string;version:number}>(classCreated);
    const sessionId=createCanonicalId<"session">();
    await db.prepare("INSERT INTO sessions(id,center_id,path_program_id,learning_space_id,running_class_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,delivery_topology,running_class_version,resolver_version,calendar_provenance_json,optimal_concurrent_capacity,hard_concurrent_capacity,learning_space_optimal_concurrent_capacity,learning_space_hard_concurrent_capacity,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,'2027-01-05','2027-01-05T18:00','2027-01-05T19:00','2027-01-05T11:00:00.000Z','2027-01-05T12:00:00.000Z','Asia/Ho_Chi_Minh','FLEXIBLE_STUDIO',1,'JCS05_TEST_V1','[]',4,NULL,4,NULL,'SCHEDULED',1,?,?,?)").bind(sessionId,centerA,pathId,space.id,runningClass.id,operator.userId,at,at).run();
    expect((await call(operator,{method:"POST",path:"delivery/learning-spaces/"+space.id+"/lifecycle",body:{status:"ARCHIVED",expectedVersion:space.version}})).status).toBe(409);
    const archived=await call(operator,{method:"POST",path:"delivery/running-classes/"+runningClass.id+"/lifecycle",body:{status:"ARCHIVED",expectedVersion:runningClass.version}});
    expect(archived).toMatchObject({status:200,body:{data:{id:runningClass.id,status:"ARCHIVED",version:runningClass.version+1}}});
    const inactive=await call(operator,{method:"POST",path:"delivery/learning-spaces/"+space.id+"/lifecycle",body:{status:"INACTIVE",expectedVersion:space.version}});
    expect(inactive).toMatchObject({status:200,body:{data:{id:space.id,status:"INACTIVE",version:space.version+1}}});

    const rejectedNewClass=await call(operator,{method:"POST",path:"delivery/running-classes",body:{centerId:centerA,pathProgramId:pathId,learningSpaceId:space.id,operationalName:"Must fail",weekdayIso:3,windowStartsLocal:"18:00",windowEndsLocal:"19:00",deliveryTopology:"FLEXIBLE_STUDIO",defaultParticipationMinutes:60,optimalConcurrentCapacity:4}});
    expect(rejectedNewClass.status).toBe(409);
    const historical=await db.prepare("SELECT learning_space_id learningSpaceId,running_class_id runningClassId FROM sessions WHERE id=?").bind(sessionId).first<{learningSpaceId:string;runningClassId:string}>();
    expect(historical).toEqual({learningSpaceId:space.id,runningClassId:runningClass.id});

    const guardSpace=data<{id:string}>(await call(operator,{method:"POST",path:"delivery/learning-spaces",body:{centerId:centerA,code:"jcs05-guard-room",displayName:"JCS05 Guard Room",optimalConcurrentCapacity:4}}));
    const guardClass=data<{id:string}>(await call(operator,{method:"POST",path:"delivery/running-classes",body:{centerId:centerA,pathProgramId:pathId,learningSpaceId:guardSpace.id,operationalName:"JCS05 Guard Class",weekdayIso:4,windowStartsLocal:"18:00",windowEndsLocal:"19:00",deliveryTopology:"FLEXIBLE_STUDIO",defaultParticipationMinutes:60,optimalConcurrentCapacity:4}}));
    await db.prepare("UPDATE learning_spaces SET status='INACTIVE' WHERE id=?").bind(guardSpace.id).run();
    const snapshot=data<{terms:Array<{id:string}>;learningSpaces:Array<{id:string;status:string}>;activeLearningSpaces:Array<{id:string}>;runningClasses:Array<{id:string;status:string}>;activeRunningClasses:Array<{id:string}>}>(await call(operator,{method:"GET",path:"delivery/bootstrap-state"}));
    expect(snapshot.terms.some(item=>item.id===term.id)).toBe(false);
    expect(snapshot.learningSpaces).toEqual(expect.arrayContaining([expect.objectContaining({id:space.id,status:"INACTIVE"})]));
    expect(snapshot.runningClasses).toEqual(expect.arrayContaining([expect.objectContaining({id:runningClass.id,status:"ARCHIVED"})]));
    expect(snapshot.activeLearningSpaces.some(item=>item.id===space.id)).toBe(false);
    expect(snapshot.activeRunningClasses.some(item=>item.id===runningClass.id)).toBe(false);
    expect(snapshot.runningClasses).toEqual(expect.arrayContaining([expect.objectContaining({id:guardClass.id,status:"ACTIVE"})]));
    expect(snapshot.activeRunningClasses.some(item=>item.id===guardClass.id)).toBe(false);
  });

  it("PAP-1042/PAP-2225 exact BO commands retain canonical ACL and replay",async()=>{
    const a=await seedCenter("rc-command-a"),b=await seedCenter("rc-command-b"),p=await seedPath("rc-command-path"),target=await seedPath("rc-command-target"),space=await seedSpace(a,"rc-command-space"),foreignSpace=await seedSpace(b,"rc-command-foreign");
    const operator=await user("rc-command-own",["team.bo.access","delivery.schedule.manage"],"CENTER",a);
    const other=await user("rc-command-other",["team.bo.access","delivery.schedule.manage"],"CENTER",b);
    const observer=await user("rc-command-observer",["team.bo.access"],"CENTER",a);
    const pathScoped=await user("rc-command-path-only",["team.bo.access","delivery.schedule.manage"],"PATH",p);
    const body={centerId:a,pathProgramId:p,learningSpaceId:space,operationalName:"RC command",weekdayIso:3,windowStartsLocal:"18:00",windowEndsLocal:"19:30",deliveryTopology:"FIXED_COHORT",optimalConcurrentCapacity:5,status:"INACTIVE"};
    const req:BoAccessRequest={method:"POST",path:"delivery/running-classes/create-inactive",body,idempotencyKey:"rc-command-"+createCanonicalId()};
    expect((await call(other,req)).status).toBe(403);
    expect((await call(observer,req)).status).toBe(403);
    expect((await call(operator,{...req,resource:{centerId:b}})).status).toBe(404);
    expect((await call(operator,{...req,body:{...body,learningSpaceId:foreignSpace}})).status).toBe(409);
    const {idempotencyKey,...missingKey}=req;void idempotencyKey;
    expect((await call(operator,missingKey)).status).toBe(400);
    expect((await call(operator,{...req,body:{...body,status:"ACTIVE"}})).status).toBe(400);
    const [left,right]=await Promise.all([call(operator,req),call(operator,req)]);
    expect(left.status).toBe(201);expect(right.status).toBe(201);expect(data(right)).toEqual(data(left));
    const record=data<{id:string;version:number;status:string}>(left);expect(record).toMatchObject({version:1,status:"INACTIVE"});
    expect((await call(operator,{...req,body:{...body,operationalName:"Mismatch"}})).status).toBe(409);
    const patch:BoAccessRequest={method:"PATCH",path:"delivery/running-classes/"+record.id+"/inline",body:{expectedVersion:1,operationalName:"RC updated"}};
    expect((await call(other,patch)).status).toBe(403);
    expect((await call(observer,patch)).status).toBe(403);
    expect((await call(operator,{...patch,resource:{centerId:b}})).status).toBe(404);
    expect((await call(operator,{...patch,body:{expectedVersion:1,centerId:b}})).status).toBe(400);
    expect((await call(pathScoped,{...patch,body:{expectedVersion:1,pathProgramId:target}})).status).toBe(403);
    expect((await call(operator,{...patch,body:{expectedVersion:1,learningSpaceId:foreignSpace}})).status).toBe(409);
    expect(await call(operator,patch)).toMatchObject({status:200,body:{data:{id:record.id,version:2,operationalName:"RC updated"}}});
    expect((await call(operator,patch)).status).toBe(409);
    expect(data(await call(operator,req))).toEqual(data(left));
    expect(await call(operator,{...patch,body:{expectedVersion:2,pathProgramId:target,status:"ACTIVE"}})).toMatchObject({status:200,body:{data:{id:record.id,version:3,pathProgramId:target,status:"ACTIVE"}}});
    const counts=await db.prepare("SELECT count(*) count FROM running_classes WHERE center_id=?").bind(a).first<{count:number}>();expect(counts?.count).toBe(1);
    const audits=await db.prepare("SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='delivery.running_class_created'").bind(record.id).first<{count:number}>();expect(audits?.count).toBe(1);
    expect((await executeBoAccessAsPrincipal({...env,APP_ENV:"production"},req,operator.identity)).status).toBe(404);
  });

  it("PAP-1042 denies original create replay after the class moves outside the current Path grant",async()=>{
    const center=await seedCenter("rc-replay-scope"),path=await seedPath("rc-replay-origin"),target=await seedPath("rc-replay-target"),space=await seedSpace(center,"rc-replay-space");
    const creator=await user("rc-replay-path",["team.bo.access","delivery.schedule.manage"],"PATH",path);
    const operator=await user("rc-replay-center",["team.bo.access","delivery.schedule.manage"],"CENTER",center);
    const req:BoAccessRequest={method:"POST",path:"delivery/running-classes/create-inactive",body:{centerId:center,pathProgramId:path,learningSpaceId:space,operationalName:"Replay scope",weekdayIso:3,windowStartsLocal:"18:00",windowEndsLocal:"19:30",deliveryTopology:"FIXED_COHORT",optimalConcurrentCapacity:5,status:"INACTIVE"},idempotencyKey:"rc-replay-scope-"+createCanonicalId()};
    const first=await call(creator,req);expect(first.status).toBe(201);
    const record=data<{id:string;version:number}>(first);
    const replay=await call(creator,req);expect(replay.status).toBe(201);expect(data(replay)).toEqual(data(first));
    expect((await call(operator,{method:"PATCH",path:"delivery/running-classes/"+record.id+"/inline",body:{expectedVersion:1,pathProgramId:target}})).status).toBe(200);
    expect((await call(creator,req)).status).toBe(403);
    expect((await db.prepare("SELECT path_program_id,version FROM running_classes WHERE id=?").bind(record.id).first())).toEqual({path_program_id:target,version:2});
    expect((await db.prepare("SELECT count(*) count FROM running_classes WHERE center_id=?").bind(center).first<{count:number}>())?.count).toBe(1);
    expect((await db.prepare("SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='delivery.running_class_created'").bind(record.id).first<{count:number}>())?.count).toBe(1);
    expect((await db.prepare("SELECT count(*) count FROM command_receipts WHERE subject_id=? AND command_scope='delivery.running_class.create'").bind(record.id).first<{count:number}>())?.count).toBe(1);
  });
  it("keeps F1B2B and F1C operations explicitly unavailable",async()=>{const operator=await user("deferred",["team.bo.access","bo.operations.view"]);for(const path of ["attendance","visits","first-attendance/promote","open-studio/settlement","open-studio/public-acquisition","member-content/library"])expect((await call(operator,{method:"POST",path})).status).toBe(503);});
});

function policyDraft(domain:string,key:string,value:unknown):BoAccessRequest{return{method:"POST",path:`policies/${domain}/${key}/versions`,idempotencyKey:`policy-draft-${++policyCommandSequence}`,body:{targetType:"GLOBAL",targetId:null,value,changeReason:"F1B1 test"}};}
async function publishPolicy(operator:Awaited<ReturnType<typeof user>>,key:string,value:unknown){const draft=await call(operator,policyDraft("open_studio",key,value)),versionId=data<{versionId:string}>(draft).versionId;expect(draft.status).toBe(201);expect((await call(operator,{method:"POST",path:`policies/open_studio/${key}/versions/${versionId}/publish`,idempotencyKey:`policy-publish-${++policyCommandSequence}`,body:{targetType:"GLOBAL",targetId:null,effectiveFrom:"2026-08-01T00:00:00.000Z",expectedRevision:1}})).status).toBe(200);}
async function call(operator:Awaited<ReturnType<typeof user>>,request:BoAccessRequest){return executeBoAccessAsPrincipal(env,request,operator.identity);}
function data<T>(response:Awaited<ReturnType<typeof executeBoAccessAsPrincipal>>):T{return(response.body as{data:T}).data;}
async function user(prefix:string,permissionKeys:string[],scopeType:AccessScopeType="GLOBAL",scopeId:CanonicalId|null=null,effectiveFrom?:string){const userId=createCanonicalId<"access_user">(),subject=`${prefix}-${userId}`,email=`${prefix}-${userId.slice(-8)}@pino.invalid`;await db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(userId,at,at).run();const roleId=await access.createRole(createRequestContext("development"),founder,{roleKey:`${prefix}-${userId.slice(-8)}`,displayName:prefix,permissionKeys});await access.assignRole(createRequestContext("development"),founder,{userId,roleId,scopeType,scopeId,...(effectiveFrom===undefined?{}:{effectiveFrom})});return{userId,identity:identity(userId,subject,email)};}
function identity(userId:CanonicalId<"access_user">,subject:string,email:string):AccessPrincipal{return{userId,staffMemberId:null,externalProvider:"local_password",externalSubject:subject,email};}
async function seedCenter(key:string){const id=createCanonicalId<"center">();await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(id,`${key}-${id.slice(-6)}`,key,at,at).run();return id;}
async function seedPath(code:string){const id=createCanonicalId<"path_program">();await db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)`).bind(id,`${code}-${id.slice(-6)}`,code,at,at).run();return id;}
async function seedSpace(centerId:CanonicalId<"center">,code:string){const id=createCanonicalId<"learning_space">();await db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,5,'ACTIVE',1,?,?)`).bind(id,centerId,`${code}-${id.slice(-6)}`,code,at,at).run();return id;}
async function seedClass(centerId:CanonicalId<"center">,pathId:CanonicalId<"path_program">,spaceId:CanonicalId<"learning_space">,name:string){const id=createCanonicalId<"running_class">();await db.prepare(`INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,3,'09:00','10:00','FIXED_COHORT',60,5,'ACTIVE',1,?,?)`).bind(id,centerId,pathId,spaceId,name,at,at).run();return id;}
async function seedMedia(prefix:string){const id=createCanonicalId<"media_asset">();await db.prepare(`INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,status,delivery_class,created_at,updated_at) VALUES(?,'r2','pino-member-media-test',?,'image/webp','ready','PROTECTED_MEMBER',?,?)`).bind(id,`${prefix}/${id}.webp`,at,at).run();return id;}
async function seedOpenStudioFixture(prefix:string){const pathId=await seedPath(`${prefix}-path`),syllabusId=createCanonicalId<"syllabus">(),sessionId=createCanonicalId<"session">();await db.batch([db.prepare(`INSERT INTO syllabi(id,path_program_id,title,publication_status,sort_order,version,created_at,updated_at) VALUES(?,?,?,'PUBLISHED',0,1,?,?)`).bind(syllabusId,pathId,prefix,at,at),db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,calendar_provenance_json,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,'2026-09-10','2026-09-10T09:00','2026-09-10T10:00','2026-09-10T02:00:00.000Z','2026-09-10T03:00:00.000Z','Asia/Ho_Chi_Minh','[]','SCHEDULED',1,?,?,?)`).bind(sessionId,centerA,pathId,founder.userId,at,at)]);return{pathId,syllabusId,sessionId};}
async function seedOpenStudioFixtureForPath(prefix:string,pathId:CanonicalId<"path_program">){const syllabusId=createCanonicalId<"syllabus">(),sessionId=createCanonicalId<"session">();await db.batch([db.prepare(`INSERT INTO syllabi(id,path_program_id,title,publication_status,sort_order,version,created_at,updated_at) VALUES(?,?,?,'PUBLISHED',0,1,?,?)`).bind(syllabusId,pathId,prefix,at,at),db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,calendar_provenance_json,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,'2026-08-25','2026-08-25T09:00','2026-08-25T10:00','2026-08-25T02:00:00.000Z','2026-08-25T03:00:00.000Z','Asia/Ho_Chi_Minh','[]','SCHEDULED',1,?,?,?)`).bind(sessionId,centerA,pathId,founder.userId,at,at)]);return{syllabusId,sessionId};}

async function seedPublishedLearningSyllabus(pathId:CanonicalId<"path_program">,prefix:string){const syllabusId=createCanonicalId<"learning_syllabus">(),versionId=createCanonicalId<"learning_syllabus_version">();await db.batch([db.prepare(`INSERT INTO learning_syllabi(id,owner_type,owner_id,code,lifecycle,revision,created_by_user_id,created_at) VALUES(?,'HOUSE_PATH',?,?,'ACTIVE',1,?,?)`).bind(syllabusId,pathId,`${prefix}-${syllabusId.slice(-6)}`.toLowerCase(),founder.userId,at),db.prepare(`INSERT INTO learning_syllabus_versions(id,syllabus_id,version_number,state,title,tags_json,revision,created_by_user_id,created_at,updated_at,published_by_user_id,published_at) VALUES(?,?,1,'PUBLISHED',?,'[]',1,?,?,?,?,?)`).bind(versionId,syllabusId,prefix,founder.userId,at,at,founder.userId,at)]);return versionId;}
async function seedStudent(prefix:string){const studentId=createCanonicalId<"student_profile">();await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,6,'YEAR_MONTH','ACTIVE',?,?,1)`).bind(studentId,prefix,at,at).run();return studentId;}
async function seedHouseMembership(prefix:string){const pathId=await seedPath(`${prefix}-path`),studentId=await seedStudent(prefix),sessionId=createCanonicalId<"session">(),participationId=createCanonicalId<"session_participation">(),attendanceId=createCanonicalId<"attendance">(),houseId=createCanonicalId<"house_membership">();await db.batch([db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,calendar_provenance_json,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,'2026-08-20','2026-08-20T10:00','2026-08-20T11:00','2026-08-20T03:00:00.000Z','2026-08-20T04:00:00.000Z','Asia/Ho_Chi_Minh','[]','SCHEDULED',1,?,?,?)`).bind(sessionId,centerA,pathId,founder.userId,at,at),db.prepare(`INSERT INTO session_participations(id,student_profile_id,session_id,participation_basis,commercial_consequence,authorized_by_user_id,authorization_reason,settled_at,created_at) VALUES(?,?,?,'AUTHORIZED_EXCEPTION','NO_SERVICE_UNIT',?,'F1B1 fixture','2026-08-20T04:00:00.000Z',?)`).bind(participationId,studentId,sessionId,founder.userId,at),db.prepare(`INSERT INTO attendance_records(id,session_participation_id,status,recorded_at,recorded_by_user_id,created_at,updated_at,version) VALUES(?,?,'PRESENT','2026-08-20T04:00:00.000Z',?,?,?,1)`).bind(attendanceId,participationId,founder.userId,at,at),db.prepare(`INSERT INTO house_memberships(id,student_id,joined_at,source_attendance_id,created_at) VALUES(?,?,?,?,?)`).bind(houseId,studentId,at,attendanceId,at)]);return{houseId,pathId,studentId};}
