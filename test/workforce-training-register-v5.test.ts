
import {env} from "cloudflare:test";
import {beforeAll,beforeEach,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import type {InternalTrainingAuthorizer} from "../src/modules/workforce/application/internal-training-service";
import {TrainingCatalogV5Service} from "../src/modules/workforce/application/training-catalog-v5-service";
import {TrainingRegisterV5Service} from "../src/modules/workforce/application/training-register-v5-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";

const db=env.DB;
const ctx=()=>createRequestContext("development");
let staff:AccessPrincipal,other:AccessPrincipal,manager:AccessPrincipal;
let perms=new Set<string>();
let n=0;
const auth:InternalTrainingAuthorizer={
  authorize:(_p,p)=>perms.has(p)?Promise.resolve():
    Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Denied",category:"forbidden",httpStatus:403})),
};
const register=()=>new TrainingRegisterV5Service(db,auth,()=>new Date("2026-10-21T09:00:00Z"));
const catalog=()=>new TrainingCatalogV5Service(db,auth,()=>new Date("2026-10-21T09:00:00Z"));
const replay=()=>{const k=++n;return{idempotencyKeyHash:k.toString(16).padStart(64,"0"),
  requestFingerprint:(10000+k).toString(16).padStart(64,"0")}};
async function seedUser(name:string){
  const s=createCanonicalId<"staff_member">(),u=createCanonicalId<"access_user">(),time="2026-10-21T09:00:00Z";
  await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)")
    .bind(s,name,time,time).run();
  await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)")
    .bind(u,s,time,time).run();
  return {userId:u,staffMemberId:s,externalProvider:"local_password" as const,externalSubject:u,email:name+"@pino.test"};
}
async function course(opts:Partial<{minHours:number;prerequisiteModuleIds:CanonicalId<"workforce_training_module">[];popular:boolean}>={}){
  const code="REG"+(++n);
  return catalog().create(ctx(),manager,{catalog:{
    code,title:"Training "+code,path:"Reception",track:"FD",
    popular:opts.popular??true,minHours:opts.minHours??0,
    ...(opts.prerequisiteModuleIds?{prerequisiteModuleIds:opts.prerequisiteModuleIds}:{})
  },replay:replay()});
}

describe("PAP-849 Core Registration V5",()=>{
  beforeAll(async()=>{
    staff=await seedUser("Student");other=await seedUser("Different");manager=await seedUser("Manager");
  });
  beforeEach(()=>perms=new Set([
    "workforce.training.view","workforce.training.manage",
    "workforce.training.view_self","workforce.training.progress_self",
  ]));
  it("creates one requested self registration with idempotent replay",async()=>{
    const c=await course();
    const cmd=replay();
    const a=await register().register(ctx(),staff,{moduleId:c.moduleId,replay:cmd});
    expect(a.status).toBe("REQUESTED");
    expect(a.staffMemberId).toBe(staff.staffMemberId);
    const again=await register().register(ctx(),staff,{moduleId:c.moduleId,replay:cmd});
    expect(again.id).toBe(a.id);
    await expect(register().register(ctx(),staff,{moduleId:c.moduleId,replay:replay()}))
      .rejects.toMatchObject({httpStatus:409});
    expect((await register().listSelf(staff)).some(r=>r.id===a.id)).toBe(true);
  });
  it("Staff can cancel before starting, not another Staff's entry, and re-register",async()=>{
    const c=await course();
    const a=await register().register(ctx(),staff,{moduleId:c.moduleId,replay:replay()});
    await expect(register().cancel(ctx(),other,a.id,{expectedRevision:1,replay:replay()}))
      .rejects.toMatchObject({httpStatus:404});
    await expect(register().cancel(ctx(),staff,a.id,{expectedRevision:2,replay:replay()}))
      .rejects.toMatchObject({httpStatus:409});
    const evidence=replay();
    const done=await register().cancel(ctx(),staff,a.id,{expectedRevision:1,replay:evidence});
    expect(done.status).toBe("CANCELLED");
    expect(done.revision).toBe(2);
    expect((await register().cancel(ctx(),staff,a.id,{expectedRevision:1,replay:evidence})).id).toBe(a.id);
    const newRequest=await register().register(ctx(),staff,{moduleId:c.moduleId,replay:replay()});
    expect(newRequest.id).not.toBe(a.id);
    expect(newRequest.status).toBe("REQUESTED");
  });
  it("does not count draft attendance or unfinalized hours towards min-hours",async()=>{
    const c=await course({minHours:1});
    const eligibility=await register().eligibility(staff,c.moduleId);
    expect(eligibility.reason).toBe("INSUFFICIENT_HOURS");
    expect(eligibility.confirmedHours).toBe(0);
    expect(eligibility.missingHours).toBe(1);
    await expect(register().register(ctx(),staff,{moduleId:c.moduleId,replay:replay()}))
      .rejects.toMatchObject({httpStatus:409});
  });
  it("requires certified prerequisite and honors genuine V5 completed registration",async()=>{
    const parent=await course();
    const child=await course({prerequisiteModuleIds:[parent.moduleId]});
    const fail=await register().eligibility(staff,child.moduleId);
    expect(fail.reason).toBe("MISSING_PREREQUISITES");
    await expect(register().register(ctx(),staff,{moduleId:child.moduleId,replay:replay()}))
      .rejects.toMatchObject({httpStatus:409});
    const prerequisite=await register().register(ctx(),staff,{moduleId:parent.moduleId,replay:replay()});
    // A BO completion recorded by PAP-850 will use this canonical same-row state.
    await db.prepare("UPDATE workforce_training_registrations_v5 SET status='COMPLETED',completed_at=? WHERE id=?")
      .bind("2026-10-21T09:30:00Z",prerequisite.id).run();
    expect((await register().eligibility(staff,child.moduleId)).eligible).toBe(true);
    expect((await register().register(ctx(),staff,{moduleId:child.moduleId,replay:replay()})).status).toBe("REQUESTED");
  });
  it("denies cancellation after training actually started",async()=>{
    const c=await course(),a=await register().register(ctx(),staff,{moduleId:c.moduleId,replay:replay()});
    await db.prepare("UPDATE workforce_training_registrations_v5 SET status='IN_TRAINING' WHERE id=?").bind(a.id).run();
    await expect(register().cancel(ctx(),staff,a.id,{expectedRevision:1,replay:replay()}))
      .rejects.toMatchObject({httpStatus:409});
  });
  it("self catalogue defaults to popular and BO may list registrations",async()=>{
    const c=await course({popular:true}),hidden=await course({popular:false});
    const all=await register().listCatalogSelf(staff,{popularOnly:true,limit:100,query:c.code});
    expect(all.total).toBe(1);
    expect(all.items[0]?.moduleId).toBe(c.moduleId);
    const notPopular=await register().listCatalogSelf(staff,{popularOnly:true,query:hidden.code});
    expect(notPopular.total).toBe(0);
    expect((await register().listForBo(manager,100)).items.length).toBeGreaterThan(0);
  });
  it("enforces self permissions and disallows identity-less writes",async()=>{
    const c=await course();
    perms.clear();
    await expect(register().listSelf(staff)).rejects.toMatchObject({httpStatus:403});
    await expect(register().register(ctx(),staff,{moduleId:c.moduleId,replay:replay()}))
      .rejects.toMatchObject({httpStatus:403});
    perms.add("workforce.training.progress_self");
    await expect(register().register(ctx(),{...staff,staffMemberId:null},{moduleId:c.moduleId,replay:replay()}))
      .rejects.toMatchObject({httpStatus:403});
  });
});
