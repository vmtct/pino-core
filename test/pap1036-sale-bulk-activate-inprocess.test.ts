/**
 * PAP-1036 G4 deterministic rehearsal: actual Core services + isolated
 * cloudflare:test D1. NOT a live Staging write or substitute for browser G4.
 */
import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { BillingService } from "../src/modules/billing/application/billing-service";
import { PathProgramService } from "../src/modules/catalog/application/path-program-service";
import { LearningSpaceService } from "../src/modules/delivery/application/learning-space-service";
import { RunningClassService } from "../src/modules/delivery/application/running-class-service";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { EnrollmentService } from "../src/modules/membership/application/enrollment-service";
import { SubscriptionService } from "../src/modules/membership/application/subscription-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const clock = () => new Date("2026-09-23T05:00:00.000Z");
const ctx = () => createRequestContext("development");
const billing = new BillingService(db, clock);
const subscriptions = new SubscriptionService(db, clock);
const enrollments = new EnrollmentService(db, clock);
const classes = new RunningClassService(db, clock);
const spaces = new LearningSpaceService(db, clock);
const students = new StudentProfileService(db, clock);
const paths = new PathProgramService(db, clock);
const start = "2026-10-01";
const end = "2026-12-24";
const customerPaths = ["artchitect", "pianohouse", "little-piner-art", "little-piner-piano"] as const;
type PathCode = typeof customerPaths[number];

let userId: CanonicalId<"access_user">;
let parentId: CanonicalId<"parent_user">;
let centerId: CanonicalId<"center">;
const classByPath = new Map<PathCode, CanonicalId<"running_class">[]>();
const pathByCode = new Map<PathCode, CanonicalId<"path_program">>();

beforeAll(async () => {
  const at = clock().toISOString();
  userId = createCanonicalId<"access_user">();
  parentId = createCanonicalId<"parent_user">();
  centerId = createCanonicalId<"center">();
  await db.batch([
    db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId, at, at),
    db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,'PAP1036 synthetic Parent','ACTIVE',?,?,1)").bind(parentId, at, at),
    db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
      .bind(centerId, "pap1036-" + centerId.slice(-8), "PAP1036 isolated Center", at, at),
  ]);
  // Future reservation policy is a legitimate fixture, scoped to this local test Center.
  const stream = createCanonicalId<"policy_stream">();
  const version = createCanonicalId<"policy_version">();
  await db.batch([
    db.prepare("INSERT INTO policy_streams(id,domain,policy_key,target_type,target_id,revision,created_at,created_by_user_id) VALUES(?,'delivery','future_reservation.v1','CENTER',?,1,?,?)")
      .bind(stream, centerId, at, userId),
    db.prepare("INSERT INTO policy_versions(id,stream_id,version,stored_state,effective_from,effective_until,payload_json,created_by_user_id,created_at,change_reason,publish_mutation_id) VALUES(?,?,1,'PUBLISHED',?,NULL,?,?,?,'PAP1036 isolated rehearsal',?)")
      .bind(version, stream, at, JSON.stringify({maxDaysAhead:365}), userId, at, createCanonicalId<"policy_publish_mutation">()),
  ]);
  for (const code of customerPaths) {
    const existing = await db.prepare("SELECT id FROM path_programs WHERE code=?").bind(code).first<{ id:string }>();
    const pathId = existing?.id as CanonicalId<"path_program"> | undefined
      ?? (await paths.create(ctx(), { code, displayName: code })).id;
    pathByCode.set(code, pathId);
    const space = await spaces.create(ctx(), {
      centerId, code: "pap1036-" + createCanonicalId().slice(-8),
      displayName: "PAP1036 synthetic " + code, optimalConcurrentCapacity: 12,
      hardConcurrentCapacity: 15,
    });
    const classIds: CanonicalId<"running_class">[] = [];
    for (const [index, weekdayIso] of [1,3,5].entries()) {
      const run = await classes.create(ctx(), {
        centerId, pathProgramId: pathId, learningSpaceId: space.id,
        operationalName: "PAP1036 " + code + " " + (index + 1),
        weekdayIso, windowStartsLocal:"18:00", windowEndsLocal:"19:30",
        deliveryTopology:"FIXED_COHORT", defaultParticipationMinutes:null,
        optimalConcurrentCapacity:10, hardConcurrentCapacity:15, status:"ACTIVE",
      });
      classIds.push(run.id);
    }
    classByPath.set(code, classIds);
  }
});

async function syntheticStudent(seed: string) {
  const s = await students.create(ctx(), {
    displayName:"PAP1036 " + seed, birthYear:2018, birthMonth:null, birthDay:null,
    birthPrecision:"YEAR_ONLY",
  });
  const at=clock().toISOString();
  await db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'PARENT',0,'ACTIVE',?,?,?,1)")
    .bind(createCanonicalId<"guardian_relationship">(),s.id,parentId,at,at,at).run();
  return s.id;
}
function hash(seed:string) {
  return Array.from({length:64},(_,i)=>"0123456789abcdef"[(seed.charCodeAt(i%seed.length)+i)%16]).join("");
}
async function count(table:string,column:string,value:string) {
  const row=await db.prepare("SELECT count(*) count FROM "+table+" WHERE "+column+"=?").bind(value).first<{count:number}>();
  return Number(row?.count??0);
}

describe("PAP-1036: 4 paths x 1/2/3 cadence, isolated D1 Golden Journey", () => {
  it("executes 12 real domain Sale -> DRAFT -> atomic Bulk -> ACTIVE journeys, preserving money, units and idempotency", async () => {
    const plans = await billing.listProductPlans();
    let completed = 0;
    for (const code of customerPaths) for (const cadence of [1,2,3] as const) {
      const seed = "pap1036-" + code + "-" + cadence;
      const student = await syntheticStudent(seed);
      const plan = plans.find(p=>p.termWeeks===12 && p.cadence===cadence && p.enabled);
      expect(plan, seed).toBeDefined();
      const pathProgramId=pathByCode.get(code)!;
      const saleInput = {
        payerParentUserId:parentId, studentProfileId:student, pathProgramId,
        productPlanId:plan!.id, contractualStartsOn:start, contractualEndsOn:end,
        deferActivation:true, itemDiscountMinor:100_000, billDiscountMinor:50_000,
        campaignReference:"PAP1036_INPROCESS_" + seed,
        createdByUserId:userId, idempotencyKeyHash:hash(seed+"-sale"),
        requestFingerprint:hash(seed+"-sale-payload"),
      };
      const sale=await billing.createSale(ctx(), saleInput);
      const repeat=await billing.createSale(ctx(), saleInput);
      expect(repeat.subscriptionId).toBe(sale.subscriptionId);
      expect(repeat.bill.bill.id).toBe(sale.bill.bill.id);
      expect(sale.purchasedUnits).toBe(cadence*12);
      const bill=await billing.billSummary(sale.bill.bill.id,start);
      expect(bill.items).toHaveLength(1);
      expect(bill.items[0]?.productPlanId).toBe(plan!.id);
      expect(bill.items[0]?.subscriptionId).toBe(sale.subscriptionId);
      expect(bill.netAmountMinor).toBe(plan!.listPriceMinor-150_000);
      expect(bill.collectedAmountMinor).toBe(0);
      expect((await subscriptions.get(sale.subscriptionId))?.lifecycle).toBe("DRAFT");
      expect(await subscriptions.historicalBalance(sale.subscriptionId)).toBe(cadence*12);
      expect(await count("bills","id",sale.bill.bill.id)).toBe(1);
      expect(await count("bill_items","subscription_id",sale.subscriptionId)).toBe(1);
      await expect(subscriptions.activateDraft(ctx(),sale.subscriptionId,{
        serviceStartsOn:start,expectedVersion:1,activatedByUserId:userId,
      })).rejects.toBeDefined();
      const selected=classByPath.get(code)!.slice(0,cadence);
      const command={
        subscriptions:[{subscriptionId:sale.subscriptionId,expectedPathProgramId:pathProgramId,
          expectedWeeklyCommitment:cadence,
          placements:selected.map(runningClassId=>({runningClassId,effectiveFromLocalDate:start}))}],
        pendingSubscriptions:[],
        commandEffectiveLocalDate:"2026-09-23",policyEffectiveAt:clock().toISOString(),
        createdByUserId:userId,idempotencyKeyHash:hash(seed+"-bulk"),
        requestFingerprint:hash(seed+"-bulk-payload"),
      };
      const preflight=await enrollments.preflightBulk(command);
      expect(preflight).toMatchObject({placedSubscriptions:1,enrollments:cadence,missing:cadence,reused:0});
      const placed=await enrollments.placeBulk(ctx(),command);
      expect(placed).toMatchObject({created:cadence,reused:0,enrollments:cadence});
      expect(await enrollments.placeBulk(ctx(),command)).toEqual(placed);
      expect(await enrollments.listForSubscription(sale.subscriptionId)).toHaveLength(cadence);
      expect(await enrollments.resolvePlacementState(sale.subscriptionId,start))
        .toMatchObject({subscriptionLifecycle:"DRAFT",placementState:"PLACED",
          effectiveEnrollmentCount:cadence,weeklySessionCommitment:cadence});
      const beforeActivation=await subscriptions.get(sale.subscriptionId);
      const active=await subscriptions.activateDraft(ctx(),sale.subscriptionId,{
        serviceStartsOn:start,expectedVersion:beforeActivation!.version,activatedByUserId:userId,
      });
      expect(active.lifecycle).toBe("ACTIVE");
      expect(await enrollments.resolvePlacementState(sale.subscriptionId,start))
        .toMatchObject({subscriptionLifecycle:"ACTIVE",placementState:"PLACED",
          effectiveEnrollmentCount:cadence});
      expect(await subscriptions.historicalBalance(sale.subscriptionId)).toBe(cadence*12);
      expect(await count("bill_items","subscription_id",sale.subscriptionId)).toBe(1);
      expect(await count("audit_events","subject_id",sale.subscriptionId)).toBeGreaterThan(0);
      completed++;
    }
    expect(completed).toBe(12);
  }, 60_000);
  it("denies wrong Path before bulk writes without changing Enrollment or financial history", async()=>{
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===1&&p.termWeeks===12)!;
    const student=await syntheticStudent("negative-wrong-path");
    const path=pathByCode.get("artchitect")!;
    const sale=await billing.createSale(ctx(),{
      payerParentUserId:parentId,studentProfileId:student,pathProgramId:path,
      productPlanId:plan.id,contractualStartsOn:start,contractualEndsOn:end,deferActivation:true,
      createdByUserId:userId,idempotencyKeyHash:hash("pap1036-neg-sale"),
      requestFingerprint:hash("pap1036-neg-sale-payload"),
    });
    const body={
      subscriptions:[{subscriptionId:sale.subscriptionId,expectedPathProgramId:path,
        expectedWeeklyCommitment:1,
        placements:[{runningClassId:classByPath.get("pianohouse")![0]!,effectiveFromLocalDate:start}]}],
      pendingSubscriptions:[],
      commandEffectiveLocalDate:"2026-09-23",policyEffectiveAt:clock().toISOString(),
      createdByUserId:userId,idempotencyKeyHash:hash("pap1036-neg-bulk"),
      requestFingerprint:hash("pap1036-neg-bulk-payload"),
    };
    await expect(enrollments.placeBulk(ctx(),body)).rejects.toBeDefined();
    expect(await enrollments.listForSubscription(sale.subscriptionId)).toHaveLength(0);
    expect((await subscriptions.get(sale.subscriptionId))?.lifecycle).toBe("DRAFT");
    expect(await count("bill_items","subscription_id",sale.subscriptionId)).toBe(1);
  });
});
