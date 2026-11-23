import "./helpers/enable-legacy-person-actor-fixture-views";
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { LearnerLifecycleReadService } from "../src/modules/membership/application/learner-lifecycle-read-service";
import { SubscriptionService } from "../src/modules/membership/application/subscription-service";
import { createCanonicalId, parseCanonicalId } from "../src/platform/ids/canonical-id";

const db=env.DB;
const now="2026-10-27T08:00:00.000Z";
const read=new LearnerLifecycleReadService(db);
const subs=new SubscriptionService(db,()=>new Date(now));

async function fixture(){
  const studentId=createCanonicalId<"student_profile">();
  const centerA=createCanonicalId<"center">(),centerB=createCanonicalId<"center">();
  const userId=createCanonicalId<"access_user">();
  for(const [id,key] of [[centerA,"pino-cantho"],[centerB,"other-center"]] as const){
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
      .bind(id,key+"-"+id.slice(-6),key,now,now).run();
  }
  await db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,6,'YEAR_MONTH','ACTIVE',?,?,1)")
    .bind(studentId,"PAP1020 synthetic unplaced learner "+studentId.slice(-4),now,now).run();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)")
    .bind(userId,now,now).run();
  const path=await db.prepare("SELECT id FROM path_programs WHERE code='pianohouse'").first<{id:string}>();
  if(!path)throw Error("Seed path not found");
  const subscription=await subs.createAndActivate(createRequestContext("development"),{
    studentProfileId:studentId,pathProgramId:parseCanonicalId<"path_program">(path.id),
    serviceStartsOn:"2026-10-01",weeklyCommitment:2,purchasedUnits:12,createdByUserId:userId,
    idempotencyKeyHash:"a".repeat(64),requestFingerprint:"b".repeat(64),
  });
  return{studentId,centerA,centerB,subscription};
}

describe("PAP-1020 Learner administrative Center attribution",()=>{
  it("preserves unplaced entitlement while denying unrelated Center access",async()=>{
    const f=await fixture();
    const before=await read.directory({centerIds:[f.centerA]});
    expect(before.some(s=>s.id===f.studentId)).toBe(false);
    await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id) VALUES(?,? ,'FOUNDER_LEGACY',?,?,?)")
      .bind(f.studentId,f.centerA,"PAP-1020-fixture",now,null).run();
    const a=await read.directory({centerIds:[f.centerA]});
    expect(a.some(s=>s.id===f.studentId)).toBe(true);
    expect(a.find(s=>s.id===f.studentId)?.activeSubscriptions).toBe(1);
    expect((await read.directory({centerIds:[f.centerB]})).some(s=>s.id===f.studentId)).toBe(false);
    expect((await read.directory({centerIds:[]})).some(s=>s.id===f.studentId)).toBe(false);
    expect((await read.directory()).some(s=>s.id===f.studentId)).toBe(true);
    const inA=await read.subscriptionsDirectory({centerIds:[f.centerA]});
    expect(inA.items.some(x=>x.id===f.subscription.id)).toBe(true);
    expect(inA.items.find(x=>x.id===f.subscription.id)?.effectiveAvailableUnits).toBe(12);
    const inB=await read.subscriptionsDirectory({centerIds:[f.centerB]});
    expect(inB.items.some(x=>x.id===f.subscription.id)).toBe(false);
    expect((await read.subscriptionsDirectory({centerIds:[]})).items.some(x=>x.id===f.subscription.id)).toBe(false);
    const detail=await read.lifecycle(f.studentId,now,f.centerA);
    expect(detail.subscriptions.map(x=>x.subscription.id)).toContain(f.subscription.id);
    expect(detail.subscriptions[0]?.enrollments).toEqual([]);
    await expect(read.lifecycle(f.studentId,now,f.centerB)).rejects.toThrow();
    const n=await db.prepare("SELECT COUNT(*) n FROM enrollments WHERE subscription_id=?").bind(f.subscription.id).first<{n:number}>();
    expect(n?.n).toBe(0);
  });
});