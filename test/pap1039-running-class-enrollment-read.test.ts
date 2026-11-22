import {describe, expect, it, vi} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {LearnerLifecycleReadService} from "../src/modules/membership/application/learner-lifecycle-read-service";
import {runningClassEnrollmentReadScope,authorizeRunningClassEnrollmentRead} from "../src/transport/bo/running-class-enrollment-auth";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import {evaluateFeatureAuthorization,evaluateSurfaceEntitlement} from "../src/modules/access-control/domain/authorization";
import type {AccessPrincipal,AccessScopeType,EffectiveGrant} from "../src/modules/access-control/domain/types";

const runningClassId=createCanonicalId<"running_class">();
const pathProgramId=createCanonicalId<"path_program">();
const subscriptionId=createCanonicalId<"subscription">();
const studentProfileId=createCanonicalId<"student_profile">();
const id1=createCanonicalId<"enrollment">();
const id2=createCanonicalId<"enrollment">();
const id3=createCanonicalId<"enrollment">();
const row=(id:string,from:string,until:string|null,rank=0)=>({
  id,running_class_id:runningClassId,subscription_id:subscriptionId,
  student_profile_id:studentProfileId,student_display_name:"Học viên mẫu",
  effective_from_local_date:from,effective_until_exclusive_local_date:until,status_rank:rank,
});

function fixture(results: ReturnType<typeof row>[]) {
  const all=vi.fn(()=>Promise.resolve({results}));
  const bind=vi.fn((...args:unknown[])=>{expect(args.length).toBeGreaterThan(0);return {all};});
  const prepare=vi.fn((sql:string)=>{expect(sql).toContain("enrollments");return {bind};});
  const service=new LearnerLifecycleReadService({prepare} as unknown as D1Database);
  return {service,prepare,bind};
}

describe("PAP-1039 Running Class learner Enrollment read",()=>{
  it("uses a single bounded class+path query with stable descending cursor and truthful dates",async()=>{
    const {service,prepare,bind}=fixture([
      row(id1,"2026-10-25",null),
      row(id2,"2026-10-20","2026-10-25"),
      row(id3,"2026-10-05","2026-10-20"),
    ]);
    const page=await service.runningClassEnrollments({runningClassId,pathProgramId,asOfLocalDate:"2026-10-20",limit:2});
    expect(page.items).toHaveLength(2);
    expect(page.items[0]).toMatchObject({id:id1,studentProfileId,subscriptionId,studentDisplayName:"Học viên mẫu",effectiveUntilExclusiveLocalDate:null});
    expect(page.items[1]).toMatchObject({id:id2,effectiveUntilExclusiveLocalDate:"2026-10-25"});
    expect(page.nextCursor).toEqual({statusRank:0,effectiveFromLocalDate:"2026-10-20",id:id2,asOfLocalDate:"2026-10-20"});
    expect(prepare).toHaveBeenCalledTimes(1);
    const sql=String(prepare.mock.calls[0]?.[0]);
    expect(sql).toContain("e.running_class_id=? AND s.path_program_id=?");
    expect(sql).toContain("JOIN subscriptions s ON s.id=e.subscription_id");
    expect(sql).toContain("JOIN student_profile_identity_view sp ON sp.id=s.student_profile_id");
    expect(sql).toContain("ORDER BY status_rank ASC,effective_from_local_date DESC,id DESC LIMIT ?");
    expect(bind).toHaveBeenCalledWith("2026-10-20","2026-10-20",runningClassId,pathProgramId,null,null,null,null,null,null,3);
  });

  it("completes empty and final pages without inventing student identity or dates",async()=>{
    const empty=await fixture([]).service.runningClassEnrollments({runningClassId,pathProgramId,asOfLocalDate:"2026-10-20"});
    expect(empty).toEqual({items:[],limit:50,asOfLocalDate:"2026-10-20",nextCursor:null});
    const one=await fixture([row(id1,"2026-10-05",null)]).service.runningClassEnrollments({
      runningClassId,pathProgramId,asOfLocalDate:"2026-10-20",limit:2,beforeRank:0,beforeFrom:"2026-10-20",beforeId:id2
    });
    expect(one.items).toHaveLength(1);
    expect(one.nextCursor).toBeNull();
  });

  it("rejects incomplete, invalid, and oversized cursor and paging inputs",async()=>{
    const {service}=fixture([]);
    await expect(service.runningClassEnrollments({runningClassId,pathProgramId,asOfLocalDate:"2026-10-20",limit:101})).rejects.toMatchObject({httpStatus:400});
    await expect(service.runningClassEnrollments({runningClassId,pathProgramId,asOfLocalDate:"2026-10-20",limit:0})).rejects.toMatchObject({httpStatus:400});
    await expect(service.runningClassEnrollments({runningClassId,pathProgramId,asOfLocalDate:"2026-10-20",beforeFrom:"2026-10-20"})).rejects.toMatchObject({httpStatus:400});
    await expect(service.runningClassEnrollments({runningClassId,pathProgramId,asOfLocalDate:"2026-10-20",beforeId:id1})).rejects.toMatchObject({httpStatus:400});
    await expect(service.runningClassEnrollments({runningClassId,pathProgramId,asOfLocalDate:"2026-10-20",beforeRank:0,beforeFrom:"20/10/2026",beforeId:id1})).rejects.toMatchObject({httpStatus:400});
  });
});

describe("PAP-1039 R1 remediation — class-context ACL",()=>{
  const centerA=createCanonicalId<"center">(),centerB=createCanonicalId<"center">(),pathA=createCanonicalId<"path_program">(),pathB=createCanonicalId<"path_program">();
  const allowedClass=createCanonicalId<"running_class">(),foreignClass=createCanonicalId<"running_class">();
  const principal:AccessPrincipal={userId:createCanonicalId<"access_user">(),staffMemberId:null,externalProvider:"local_password",externalSubject:"test",email:"manager@pino.invalid"};
  const makeGrant=(permissionKey:string,scopeType:AccessScopeType,scopeId:EffectiveGrant["scopeId"]):EffectiveGrant=>({
    roleId:createCanonicalId<"access_role">(),roleKey:"pap1039-test",roleType:"custom",
    permissionKey,scopeType,scopeId,surfaceApplicability:"BO",contextualPolicy:null
  });
  const permissions=["delivery.schedule.manage","membership.subscription.view","student.profile.view"];
  const scope=runningClassEnrollmentReadScope({id:allowedClass,centerId:centerA,pathProgramId:pathA});
  it("permits a Center A Manager for class in A; rejects foreign Center and missing grant",()=>{
    const grants=[makeGrant("team.bo.access","CENTER",centerA),...permissions.map(p=>makeGrant(p,"CENTER",centerA))];
    expect(scope).toEqual({centerId:centerA,pathId:pathA,runningClassId:allowedClass});
    expect(evaluateSurfaceEntitlement(principal,"BO",scope,grants).allowed).toBe(true);
    for(const permission of permissions)expect(evaluateFeatureAuthorization(principal,permission,scope,grants).allowed).toBe(true);
    const foreign=runningClassEnrollmentReadScope({id:foreignClass,centerId:centerB,pathProgramId:pathB});
    expect(evaluateSurfaceEntitlement(principal,"BO",foreign,grants).allowed).toBe(false);
    for(const permission of permissions)expect(evaluateFeatureAuthorization(principal,permission,foreign,grants).allowed).toBe(false);
    expect(evaluateFeatureAuthorization(principal,"student.profile.view",scope,grants.filter(x=>x.permissionKey!=="student.profile.view")).allowed).toBe(false);
  });
  it("honors Path-scoped and Class-scoped permission grants with the full Class resource",()=>{
    const pathGrants=[makeGrant("team.bo.access","PATH",pathA),...permissions.map(p=>makeGrant(p,"PATH",pathA))];
    expect(evaluateSurfaceEntitlement(principal,"BO",scope,pathGrants).allowed).toBe(true);
    for(const permission of permissions)expect(evaluateFeatureAuthorization(principal,permission,scope,pathGrants).allowed).toBe(true);
    const byClass=[makeGrant("team.bo.access","RUNNING_CLASS",allowedClass),...permissions.map(p=>makeGrant(p,"RUNNING_CLASS",allowedClass))];
    expect(evaluateSurfaceEntitlement(principal,"BO",scope,byClass).allowed).toBe(true);
    for(const permission of permissions)expect(evaluateFeatureAuthorization(principal,permission,scope,byClass).allowed).toBe(true);
    const foreign=runningClassEnrollmentReadScope({id:foreignClass,centerId:centerA,pathProgramId:pathA});
    expect(evaluateSurfaceEntitlement(principal,"BO",foreign,byClass).allowed).toBe(false);
    expect(evaluateFeatureAuthorization(principal,"student.profile.view",foreign,byClass).allowed).toBe(false);
  });
});

describe("PAP-1039 R1 exact class-bound authorize helper",()=>{
  it("invokes BO surface and all feature permissions with the exact same resolved class scope",async()=>{
    const centerId=createCanonicalId<"center">(),pathProgramId=createCanonicalId<"path_program">(),classId=createCanonicalId<"running_class">();
    const target=runningClassEnrollmentReadScope({id:classId,centerId,pathProgramId});
    const authorizeSurface=vi.fn(()=>Promise.resolve(undefined)),authorize=vi.fn(()=>Promise.resolve(undefined));
    await authorizeRunningClassEnrollmentRead({authorizeSurface,authorize} as unknown as AccessService,{
      userId:createCanonicalId<"access_user">(),staffMemberId:null,externalProvider:"local_password",externalSubject:"test",email:"manager@pino.invalid"
    },target);
    expect(authorizeSurface).toHaveBeenCalledTimes(1);
    expect(authorizeSurface).toHaveBeenCalledWith(expect.objectContaining({email:"manager@pino.invalid"}),"BO",target);
    for(const permission of ["delivery.schedule.manage","membership.subscription.view","student.profile.view"])
      expect(authorize).toHaveBeenCalledWith(expect.objectContaining({email:"manager@pino.invalid"}),permission,target);
    expect(authorize).toHaveBeenCalledTimes(3);
  });
});
