import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {PathProgramService} from "../src/modules/catalog/application/path-program-service";
import {StudentProfileService} from "../src/modules/identity/application/student-profile-service";
import {LearnerLifecycleReadService} from "../src/modules/membership/application/learner-lifecycle-read-service";
import {SubscriptionService} from "../src/modules/membership/application/subscription-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";

const db=env.DB,context=()=>createRequestContext("development");
let actor:CanonicalId<"access_user">,student:CanonicalId<"student_profile">,pathA:CanonicalId<"path_program">,pathB:CanonicalId<"path_program">;
let clockTick=0;
const clock=()=>new Date(Date.UTC(2026,9,16,12,0,0)+clockTick++*1000);
const students=new StudentProfileService(db,clock),paths=new PathProgramService(db,clock),subscriptions=new SubscriptionService(db,clock),reads=new LearnerLifecycleReadService(db);
const hash=(s:string)=>Array.from(new TextEncoder().encode(s)).reduce((a,b)=>a+b,0).toString(16).padStart(64,"0");
beforeAll(async()=>{
  actor=createCanonicalId<"access_user">();const at=clock().toISOString();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actor,at,at).run();
  student=(await students.create(context(),{displayName:"LP Directory Student",birthYear:2020,birthMonth:2,birthDay:null,birthPrecision:"YEAR_MONTH"})).id;
  pathA=(await paths.create(context(),{code:"lp-directory-path-a",displayName:"Little Piner"})).id;
  pathB=(await paths.create(context(),{code:"lp-directory-path-b",displayName:"Other Path"})).id;
  for(const [i,path,lifecycle] of [[1,pathA,"active"],[2,pathB,"active"],[3,pathA,"cancelled"]] as const){
    const input={studentProfileId:student,pathProgramId:path,serviceStartsOn:"2026-10-01",contractualEndsOn:i===2?null:"2027-01-01",weeklyCommitment:i,purchasedUnits:12,commercialReference:"directory-case-"+i,createdByUserId:actor,idempotencyKeyHash:hash("directory-k-"+i),requestFingerprint:hash("directory-f-"+i)};
    const sub=await subscriptions.createAndActivate(context(),input);
    if(lifecycle==="cancelled")await subscriptions.cancel(context(),sub.id,{expectedVersion:sub.version,reason:"Test cancellation",cancelledByUserId:actor});
  }
});
describe("Subscription directory read model",()=>{
  it("provides stable keyset pagination, total count, search and filters without mutating facts",async()=>{
    const before=await db.prepare("SELECT count(*) total FROM audit_events").first<{total:number}>();
    const first=await reads.subscriptionsDirectory({limit:2});
    expect(first).toMatchObject({limit:2,total:3});
    expect(first.items).toHaveLength(2);
    expect(typeof first.nextCursor?.createdAt).toBe("string");expect(typeof first.nextCursor?.id).toBe("string");
    const second=await reads.subscriptionsDirectory({limit:2,beforeCreatedAt:first.nextCursor!.createdAt,beforeSubscriptionId:first.nextCursor!.id});
    expect(second.total).toBe(3);
    expect(second.items).toHaveLength(1);
    expect(new Set([...first.items,...second.items].map(item=>item.id)).size).toBe(3);
    expect(await reads.subscriptionsDirectory({query:"LP Directory Student",lifecycle:"ACTIVE"})).toMatchObject({total:2});
    expect(await reads.subscriptionsDirectory({pathProgramId:pathB})).toMatchObject({total:1});
    expect((await reads.subscriptionsDirectory({lifecycle:"CANCELLED"})).items[0]).toMatchObject({lifecycle:"CANCELLED",effectiveAvailableUnits:0});
    const after=await db.prepare("SELECT count(*) total FROM audit_events").first<{total:number}>();
    expect(after?.total).toBe(before?.total);
  });
  it("PAP-2794 retired projections return null, preserving legacy history and dates",async()=>{
    const retired=new LearnerLifecycleReadService(db,"RETIRED");
    const before=await db.prepare("SELECT count(*) total FROM service_unit_movements").first<{total:number}>();
    const page=await retired.subscriptionsDirectory({query:"LP Directory Student"});
    expect(page.total).toBe(3);
    expect(page.items.every(item=>item.historicalBalance===null&&item.effectiveAvailableUnits===null)).toBe(true);
    expect(page.items.map(item=>item.contractualEndsOn)).toContain("2027-01-01");
    const detail=await retired.lifecycle(student);
    expect(detail.subscriptions).toHaveLength(3);
    expect(detail.subscriptions.every(({subscription})=>subscription.historicalBalance===null&&subscription.effectiveAvailableUnits===null)).toBe(true);
    const legacy=await reads.subscriptionsDirectory({lifecycle:"ACTIVE"});
    expect(legacy.items.every(item=>item.historicalBalance===12&&item.effectiveAvailableUnits===12)).toBe(true);
    expect(await db.prepare("SELECT count(*) total FROM service_unit_movements").first<{total:number}>()).toEqual(before);
  });
  it("rejects incomplete cursor pairs and clamps requested page size",async()=>{
    await expect(reads.subscriptionsDirectory({beforeCreatedAt:"2026-10-16T00:00:00.000Z"})).rejects.toMatchObject({code:"PLATFORM_INVALID_INPUT"});
    expect((await reads.subscriptionsDirectory({limit:1000})).limit).toBe(100);
  });
});
