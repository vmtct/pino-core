import {env} from "cloudflare:test";
import {canonicalParentFixtureStatements} from "./helpers/canonical-person-actor-fixtures";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {PathProgramService} from "../src/modules/catalog/application/path-program-service";
import {LearningSpaceService} from "../src/modules/delivery/application/learning-space-service";
import {RunningClassService} from "../src/modules/delivery/application/running-class-service";
import {StudentProfileService} from "../src/modules/identity/application/student-profile-service";
import {EnrollmentService} from "../src/modules/membership/application/enrollment-service";
import {SubscriptionNeutralizationService} from "../src/modules/membership/application/subscription-neutralization-service";
import {BillingService} from "../src/modules/billing/application/billing-service";
import {SubscriptionService} from "../src/modules/membership/application/subscription-service";
import {LearnerLifecycleReadService} from "../src/modules/membership/application/learner-lifecycle-read-service";
import {ErrorCode} from "../src/platform/errors/error-codes";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {executeBoAccessAsPrincipal} from "../src/transport/bo/bo-transport";

const db=env.DB;
const clock=()=>new Date("2026-09-23T05:00:00.000Z");
const context=()=>createRequestContext("development");
const billing=new BillingService(db,clock);
const subscriptions=new SubscriptionService(db,clock);
const enrollments=new EnrollmentService(db,clock);
const neutralizations=new SubscriptionNeutralizationService(db,clock);
const spaces=new LearningSpaceService(db,clock);
const runningClasses=new RunningClassService(db,clock);
const lifecycleReads=new LearnerLifecycleReadService(db);
const students=new StudentProfileService(db,clock);
const paths=new PathProgramService(db,clock);

let actorId:CanonicalId<"access_user">;
let centerId:CanonicalId<"center">; // PAP-1350 authorized Sale Center fixture
let parentId:CanonicalId<"parent_user">;
let otherParentId:CanonicalId<"parent_user">;
let studentId:CanonicalId<"student_profile">;
let pathId:CanonicalId<"path_program">;

beforeAll(async()=>{
  const at="2026-01-01T00:00:00.000Z";
  actorId=createCanonicalId<"access_user">();
  parentId=createCanonicalId<"parent_user">();
  otherParentId=createCanonicalId<"parent_user">();
  await db.batch([
    db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actorId,at,at),
    ...canonicalParentFixtureStatements(db,{parentUserId:parentId,fullName:"Billing Parent",createdAt:at}).statements,
    ...canonicalParentFixtureStatements(db,{parentUserId:otherParentId,fullName:"Other Parent",createdAt:at}).statements,
  ]);
  studentId=(await students.create(context(),{displayName:"Billing Student",birthYear:2018,birthMonth:null,birthDay:null,birthPrecision:"YEAR_ONLY"})).id;
  pathId=(await paths.create(context(),{code:"billing-path",displayName:"Billing Path"})).id;
  centerId=createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
    .bind(centerId,"pap1350-billing-center","PAP-1350 Billing Test Center",at,at).run();
  await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)")
    .bind(studentId,centerId,"PAP-1350-Billing-Test",at,actorId).run();
  const guardianId=createCanonicalId<"guardian_relationship">();
  await db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'PARENT',0,'ACTIVE',?,?,?,1)")
    .bind(guardianId,studentId,parentId,at,at,at).run();
});

describe("PLT-BILLING Product Plan matrix",()=>{
  it("seeds all 18 configurable path-independent plans with Entry and Hero anchors",async()=>{
    const plans=await billing.listProductPlans();
    expect(plans).toHaveLength(18);
    expect(plans.find(p=>p.cadence===1&&p.termWeeks===12)).toMatchObject({
      listPriceMinor:1990000,badge:"ENTRY",purchasedUnits:12,enabled:true,currency:"VND",
    });
    expect(plans.find(p=>p.cadence===2&&p.termWeeks===12)).toMatchObject({
      listPriceMinor:3900000,badge:"HERO",purchasedUnits:24,enabled:true,currency:"VND",
    });
    expect(await columnExists("product_plans","path_program_id")).toBe(false);
  });
  it("keeps the legacy price/availability update scoped and seed identity immutable",async()=>{
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===3&&p.termWeeks===24)!;
    const updated=await billing.updateProductPlan(context(),plan.id,{
      listPriceMinor:10100000,enabled:false,badge:"STANDARD",expectedVersion:plan.version,actorUserId:actorId,
    });
    expect(updated).toMatchObject({listPriceMinor:10100000,enabled:false,cadence:3,termWeeks:24,version:plan.version+1});
    await expect(db.prepare("UPDATE product_plans SET seed_cadence=4 WHERE id=?").bind(plan.id).run()).rejects.toThrow(/IDENTITY_IMMUTABLE/);
  });

  it("rejects a concurrent Product Plan CAS loser without a false success audit",async()=>{
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===3&&p.termWeeks===48)!;
    const before=await auditCount("billing.product_plan_updated",plan.id);
    const guarded=billingWithPreCommitMutation(()=>db.prepare("UPDATE product_plans SET version=version+1 WHERE id=? AND version=?").bind(plan.id,plan.version).run());
    await expect(guarded.updateProductPlan(context(),plan.id,{
      listPriceMinor:plan.listPriceMinor+1000,enabled:plan.enabled,badge:plan.badge,expectedVersion:plan.version,actorUserId:actorId,
    })).rejects.toMatchObject({code:ErrorCode.BillingStaleVersion});
    expect(await auditCount("billing.product_plan_updated",plan.id)).toBe(before);
  });
});

describe("PLT-BILLING atomic sale",()=>{
  it("snapshots plan economics and contractual dates atomically and replays idempotently",async()=>{
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===2&&p.termWeeks===12)!;
    const input=saleInput("hero-sale",plan.id);
    const sale=await billing.createSale(context(),input);
    const replay=await billing.createSale(context(),input);
    expect(replay.subscriptionId).toBe(sale.subscriptionId);
    expect(replay.bill.bill.id).toBe(sale.bill.bill.id);
    expect(sale).toMatchObject({purchasedUnits:24,contractualStartsOn:"2026-10-01",contractualEndsOn:"2026-12-24"});
    expect(sale.bill).toMatchObject({grossAmountMinor:3900000,itemDiscountMinor:100000,netAmountMinor:3700000,collectedAmountMinor:0,balanceMinor:3700000,paymentState:"OPEN"});
    const subscription=await subscriptions.get(sale.subscriptionId);
    expect(subscription?.centerId).toBe(centerId); // PAP-1350 immutable Center projection
    await expect(db.prepare("UPDATE subscriptions SET center_id=? WHERE id=?").bind(createCanonicalId<"center">(),sale.subscriptionId).run())
      .rejects.toThrow(/SUBSCRIPTION_CENTER_IMMUTABLE/);
    const running=await db.prepare("SELECT COUNT(*) n FROM running_classes WHERE center_id=? AND path_program_id=?").bind(centerId,pathId).first<{n:number}>();
    expect(Number(running?.n??0)).toBe(0); // PAP-1350 Sale independent of RunningClass/Enrollment
    expect(subscription).toMatchObject({
      lifecycle:"ACTIVE",serviceStartsOn:"2026-10-01",contractualStartsOn:"2026-10-01",contractualEndsOn:"2026-12-24",
      weeklyCommitment:2,productPlanId:plan.id,termWeeks:12,
    });
    expect(await columnExists("subscriptions","contractual_starts_on")).toBe(true);
    await expect(db.prepare("UPDATE subscriptions SET contractual_starts_on=?,contractual_ends_on=? WHERE id=?").bind("2026-10-02","2026-12-25",sale.subscriptionId).run())
      .rejects.toThrow(/CONTRACT_START_IMMUTABLE/);
    expect(await subscriptions.historicalBalance(sale.subscriptionId)).toBe(24);
    expect(await countWhere("bill_items","subscription_id",sale.subscriptionId)).toBe(1);
    const lifecycle=await lifecycleReads.lifecycle(studentId);
    expect(lifecycle.subscriptions.find((entry)=>entry.subscription.id===sale.subscriptionId)?.subscription).toMatchObject({
      productPlanId:plan.id,termWeeks:12,contractualStartsOn:"2026-10-01",contractualEndsOn:"2026-12-24",weeklyCommitment:2,
    });
  });

  it("PAP-2794 replays original terms without consulting the historical Service Unit ledger",async()=>{
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===2&&p.termWeeks===12)!;
    const input=saleInput("pap2794-contract-replay",plan.id,0,0);
    const original=await billing.createSale(context(),input);
    expect(original.saleContract).toEqual({cadence:2,termWeeks:12,plannedSessions:24,contractualStartsOn:"2026-10-01",contractualEndsOn:"2026-12-24"});
    await db.prepare("UPDATE subscriptions SET contractual_ends_on=?,version=version+1 WHERE id=?").bind("2027-01-07",original.subscriptionId).run();
    const readsOnly={prepare:(sql:string)=>{
      if(/service_unit_movements|^\s*(INSERT|UPDATE|DELETE)/i.test(sql))throw new Error("Replay must not use unit history or write");
      return db.prepare(sql);
    },batch:()=>{throw new Error("Replay must not batch writes");}} as unknown as D1Database;
    const replay=await new BillingService(readsOnly,clock).createSale(context(),input);
    expect(replay.subscriptionId).toBe(original.subscriptionId);
    expect(replay.billItem).toEqual(original.billItem);
    expect(replay.saleContract).toEqual(original.saleContract);
    expect(replay.contractualEndsOn).toBe("2026-12-24");
    expect(replay.purchasedUnits).toBe(24);
    expect((await subscriptions.get(original.subscriptionId))?.contractualEndsOn).toBe("2027-01-07");
    expect(await countWhere("bill_items","subscription_id",original.subscriptionId)).toBe(1);
    expect(await auditCount("billing.sale_created",original.bill.bill.id)).toBe(1);
  });

  it("PAP-1350 denies sale for unrelated active Center with no Student affiliation and no writes",async()=>{
    const unrelated=createCanonicalId<"center">(),at="2026-01-01T00:00:00.000Z";
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
      .bind(unrelated,"pap1350-unrelated-"+unrelated.slice(0,8),"Unrelated Center",at,at).run();
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===2&&p.termWeeks===12)!;
    const sale={...saleInput("pap1350-wrong-center",plan.id),centerId:unrelated};
    await expect(billing.createSale(context(),sale)).rejects.toMatchObject({code:ErrorCode.AccessPermissionDenied});
    expect(await countWhere("bills","campaign_reference",sale.campaignReference)).toBe(0);
  });

  it("PAP-1350 fails atomically when Student Center affiliation is removed after preflight",async()=>{
    const at="2026-01-01T00:00:00.000Z",payer=createCanonicalId<"parent_user">();
    await db.batch(canonicalParentFixtureStatements(db,{parentUserId:payer,fullName:"Race Center Parent",createdAt:at}).statements);
    const learner=(await students.create(context(),{displayName:"Race Center Learner",birthYear:2018,birthMonth:null,birthDay:null,birthPrecision:"YEAR_ONLY"})).id;
    await db.batch([
      db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'PARENT',0,'ACTIVE',?,?,?,1)")
        .bind(createCanonicalId<"guardian_relationship">(),learner,payer,at,at,at),
      db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)")
        .bind(learner,centerId,"PAP1350-TOCTOU",at,actorId),
    ]);
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===2&&p.termWeeks===12)!;
    const sale={...saleInput("pap1350-affiliation-race",plan.id,0,0),payerParentUserId:payer,studentProfileId:learner};
    const guarded=billingWithPreCommitMutation(()=>db.prepare("DELETE FROM student_center_affiliations WHERE student_profile_id=?").bind(learner).run());
    await expect(guarded.createSale(context(),sale)).rejects.toMatchObject({code:ErrorCode.AccessPermissionDenied});
    expect(await countWhere("bills","campaign_reference",sale.campaignReference)).toBe(0);
  });

  it("does not reprice historical sale snapshots after Product Plan changes",async()=>{
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===1&&p.termWeeks===12)!;
    const sale=await billing.createSale(context(),saleInput("entry-history",plan.id,0,0));
    const before=sale.bill.items[0]!.unitPriceMinor;
    await billing.updateProductPlan(context(),plan.id,{
      listPriceMinor:2190000,enabled:true,badge:"ENTRY",expectedVersion:plan.version,actorUserId:actorId,
    });
    const after=await billing.billSummary(sale.bill.bill.id,"2026-10-01");
    expect(before).toBe(1990000);
    expect(after.items[0]!.unitPriceMinor).toBe(1990000);
    expect((await subscriptions.get(sale.subscriptionId))?.weeklyCommitment).toBe(1);
    expect((await subscriptions.get(sale.subscriptionId))?.termWeeks).toBe(12);
  });

  it("rejects payer without Guardian authority and discounts beyond the sold value",async()=>{
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===2&&p.termWeeks===24)!;
    await expect(billing.createSale(context(),{...saleInput("wrong-parent",plan.id),payerParentUserId:otherParentId}))
      .rejects.toMatchObject({code:ErrorCode.BillingPayerStudentMismatch});
    await expect(billing.createSale(context(),saleInput("over-discount",plan.id,7300000,0)))
      .rejects.toMatchObject({code:ErrorCode.BillingFinancialConflict});
  });

  it("fails closed when Product Plan economics change after sale preflight",async()=>{
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===5&&p.termWeeks===48)!;
    const originalPrice=plan.listPriceMinor,at=clock().toISOString();
    const guarded=billingWithPreCommitMutation(async()=>{
      await db.prepare("UPDATE product_plans SET list_price_minor=?,updated_at=?,version=version+1 WHERE id=?")
        .bind(originalPrice+1000,at,plan.id).run();
    });
    const input=saleInput("stale-plan-commit",plan.id,0,0);
    try {
      await expect(guarded.createSale(context(),input)).rejects.toMatchObject({code:ErrorCode.BillingProductPlanUnavailable});
      expect(await countWhere("bills","campaign_reference",input.campaignReference)).toBe(0);
    } finally {
      await db.prepare("UPDATE product_plans SET list_price_minor=?,updated_at=?,version=version+1 WHERE id=?")
        .bind(originalPrice,at,plan.id).run();
    }
  });

  it("fails closed when Guardian authority is revoked after sale preflight",async()=>{
    const at="2026-01-01T00:00:00.000Z",commitAt=clock().toISOString();
    const payer=createCanonicalId<"parent_user">(),guardianId=createCanonicalId<"guardian_relationship">();
    await db.batch(canonicalParentFixtureStatements(db,{parentUserId:payer,fullName:"Race Parent",createdAt:at}).statements);
    const learner=(await students.create(context(),{displayName:"Race Student",birthYear:2019,birthMonth:null,birthDay:null,birthPrecision:"YEAR_ONLY"})).id;
    // PAP-1350: independent Sale may race Guardian changes but requires a real Center affiliation.
    await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)")
      .bind(learner,centerId,"PAP1350-race-student",at,actorId).run();
    await db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'PARENT',0,'ACTIVE',?,?,?,1)")
      .bind(guardianId,learner,payer,at,at,at).run();
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===6&&p.termWeeks===24)!;
    const guarded=billingWithPreCommitMutation(async()=>{
      await db.prepare("UPDATE guardian_relationships SET status='ENDED',effective_until_exclusive=?,updated_at=?,version=version+1 WHERE id=?")
        .bind(commitAt,commitAt,guardianId).run();
    });
    const input={...saleInput("stale-guardian-commit",plan.id,0,0),payerParentUserId:payer,studentProfileId:learner};
    await expect(guarded.createSale(context(),input)).rejects.toMatchObject({code:ErrorCode.BillingPayerStudentMismatch});
    expect(await countWhere("bills","campaign_reference",input.campaignReference)).toBe(0);
  });
});

describe("PAP-624 independent LP Paths and deferred sale",()=>{
  it("preserves Little Piner Art and Little Piner Piano without a merged LP identity",async()=>{
    const rows=(await db.prepare("SELECT code FROM path_programs WHERE code IN ('little-piner','little-piner-art','little-piner-piano') ORDER BY code").all<{code:string}>()).results;
    expect(rows.map(row=>row.code)).toEqual(["little-piner-art","little-piner-piano"]);
  });
  it("keeps a new subscription DRAFT with null contractual end, rejects premature activation",async()=>{
    const plan=(await billing.listProductPlans()).find(item=>item.cadence===1&&item.termWeeks===12)!;
    const input={...saleInput("pap624-deferred",plan.id,0,0),deferActivation:true,contractualEndsOn:null};
    const sale=await billing.createSale(context(),input);
    expect(sale.contractualEndsOn).toBeNull();
    expect(await subscriptions.get(sale.subscriptionId)).toMatchObject({lifecycle:"DRAFT",contractualEndsOn:null,weeklyCommitment:1});
    expect(await auditCount("membership.subscription_activated",sale.subscriptionId)).toBe(0);
    await expect(subscriptions.activateDraft(context(),sale.subscriptionId,{serviceStartsOn:"2026-10-01",expectedVersion:1,activatedByUserId:actorId})).rejects.toBeDefined();
    await expect(db.prepare("UPDATE subscriptions SET lifecycle='ACTIVE' WHERE id=?").bind(sale.subscriptionId).run()).rejects.toThrow(/MEMBERSHIP_ENROLLMENT_COMMITMENT_EXCEEDED/);
    expect((await subscriptions.get(sale.subscriptionId))?.lifecycle).toBe("DRAFT");
  });
});

describe("JCS-03 Subscription / Enrollment neutralization",()=>{
  it("JCS03-TC01..04 closes sale + exact-N placement without rewriting commercial history",async()=>{
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===2&&p.termWeeks===12)!;
    const centerId=createCanonicalId<"center">(),at=clock().toISOString();
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
      .bind(centerId,"jcs03-"+centerId.slice(-8),"JCS03 Center",at,at).run();
    const space=await spaces.create(context(),{centerId,code:"jcs03-"+createCanonicalId().slice(-8),displayName:"JCS03 Room",optimalConcurrentCapacity:3,hardConcurrentCapacity:4});
    const classA=await runningClasses.create(context(),{centerId,pathProgramId:pathId,learningSpaceId:space.id,operationalName:"JCS03 A",weekdayIso:4,windowStartsLocal:"09:00",windowEndsLocal:"11:00",deliveryTopology:"FIXED_COHORT",defaultParticipationMinutes:null,optimalConcurrentCapacity:2,hardConcurrentCapacity:3,status:"ACTIVE"});
    const classB=await runningClasses.create(context(),{centerId,pathProgramId:pathId,learningSpaceId:space.id,operationalName:"JCS03 B",weekdayIso:4,windowStartsLocal:"14:00",windowEndsLocal:"16:00",deliveryTopology:"FIXED_COHORT",defaultParticipationMinutes:null,optimalConcurrentCapacity:2,hardConcurrentCapacity:3,status:"ACTIVE"});
    const stream=createCanonicalId<"policy_stream">(),version=createCanonicalId<"policy_version">(),mutation=createCanonicalId<"policy_publish_mutation">();
    await db.batch([
      db.prepare("INSERT INTO policy_streams(id,domain,policy_key,target_type,target_id,revision,created_at,created_by_user_id) VALUES(?,'delivery','future_reservation.v1','CENTER',?,1,?,?)").bind(stream,centerId,at,actorId),
      db.prepare("INSERT INTO policy_versions(id,stream_id,version,stored_state,effective_from,effective_until,payload_json,created_by_user_id,created_at,change_reason,publish_mutation_id) VALUES(?,?,1,'PUBLISHED',?,NULL,?, ?,?,'JCS03 policy',?)").bind(version,stream,at,JSON.stringify({maxDaysAhead:365}),actorId,at,mutation),
    ]);

    const sale=await billing.createSale(context(),saleInput("jcs03-neutralize",plan.id,0,0));
    await billing.recordTransaction(context(),sale.bill.bill.id,transactionInput("jcs03-payment","PAYMENT",500000));
    const preCapacity=await enrollments.resolveRunningClassRecurringCapacity(classA.id,"2026-10-01");
    const preCapacityB=await enrollments.resolveRunningClassRecurringCapacity(classB.id,"2026-10-01");
    const placementCommand={
      subscriptions:[{subscriptionId:sale.subscriptionId,expectedPathProgramId:pathId,expectedWeeklyCommitment:2,placements:[
        {runningClassId:classA.id,effectiveFromLocalDate:"2026-10-01"},
        {runningClassId:classB.id,effectiveFromLocalDate:"2026-10-01"},
      ]}],
      pendingSubscriptions:[],
      commandEffectiveLocalDate:"2026-09-23",
      policyEffectiveAt:at,
      createdByUserId:actorId,
      idempotencyKeyHash:hash("jcs03-placement-key"),
      requestFingerprint:hash("jcs03-placement-fingerprint"),
    };
    expect(await enrollments.preflightBulk(placementCommand)).toMatchObject({placedSubscriptions:1,enrollments:2,missing:2,reused:0});
    await enrollments.placeBulk(context(),placementCommand);
    expect(await enrollments.resolvePlacementState(sale.subscriptionId,"2026-10-01")).toMatchObject({placementState:"PLACED",effectiveEnrollmentCount:2});
    expect((await enrollments.resolveRunningClassRecurringCapacity(classA.id,"2026-10-01")).runningClass?.occupancyBefore).toBe(preCapacity.runningClass!.occupancyBefore+1);

    const sessionId=createCanonicalId<"session">();
    await db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,learning_space_id,running_class_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,delivery_topology,primary_syllabus_id,running_class_version,resolver_version,calendar_provenance_json,optimal_concurrent_capacity,hard_concurrent_capacity,learning_space_optimal_concurrent_capacity,learning_space_hard_concurrent_capacity,replacement_for_session_id,status,version,created_by_user_id,created_at,updated_at)
      VALUES(?,?,?,?,?,'2026-10-01','2026-10-01T09:00','2026-10-01T11:00','2026-10-01T02:00:00.000Z','2026-10-01T04:00:00.000Z','Asia/Ho_Chi_Minh','FIXED_COHORT',NULL,1,'jcs03-test','[]',2,3,3,4,NULL,'SCHEDULED',1,?,?,?)`)
      .bind(sessionId,centerId,pathId,space.id,classA.id,actorId,at,at).run();
    expect(await datedDemandCount(sessionId)).toBe(1);

    const billBefore=await billing.billSummary(sale.bill.bill.id,"2026-10-01");
    const historyBefore={
      billId:billBefore.bill.id,netAmountMinor:billBefore.netAmountMinor,collectedAmountMinor:billBefore.collectedAmountMinor,
      itemIds:billBefore.items.map(item=>item.id),transactionIds:billBefore.transactions.map(item=>item.id),
      productPlanId:(await subscriptions.get(sale.subscriptionId))!.productPlanId,
      historicalBalance:await subscriptions.historicalBalance(sale.subscriptionId),
    };
    const neutralizeInput={expectedVersion:(await subscriptions.get(sale.subscriptionId))!.version,releaseLocalDate:"2026-10-01",reason:"Journey cleanup",cancelledByUserId:actorId,idempotencyKeyHash:hash("jcs03-neutralize-key"),requestFingerprint:hash("jcs03-neutralize-fingerprint")};
    const neutralized=await neutralizations.neutralize(context(),sale.subscriptionId,neutralizeInput);
    expect(neutralized.subscription.lifecycle).toBe("CANCELLED");
    expect(neutralized.releasedEnrollmentCount).toBe(2);
    expect(neutralized.enrollments).toHaveLength(2);
    expect(neutralized.enrollments.every(item=>item.effectiveUntilExclusiveLocalDate==="2026-10-02")).toBe(true);
    const endedRows=await db.prepare("SELECT count(*) count FROM enrollments WHERE subscription_id=? AND ended_at IS NOT NULL").bind(sale.subscriptionId).first<{count:number}>();
    expect(Number(endedRows?.count??0)).toBe(2);
    expect(await enrollments.resolvePlacementState(sale.subscriptionId,"2026-10-01")).toMatchObject({subscriptionLifecycle:"CANCELLED",placementState:"PENDING_PLACEMENT",effectiveEnrollmentCount:0});
    expect((await enrollments.resolveRunningClassRecurringCapacity(classA.id,"2026-10-01")).runningClass?.occupancyBefore).toBe(preCapacity.runningClass!.occupancyBefore);
    expect((await enrollments.resolveRunningClassRecurringCapacity(classB.id,"2026-10-01")).runningClass?.occupancyBefore).toBe(preCapacityB.runningClass!.occupancyBefore);
    expect(await datedDemandCount(sessionId)).toBe(0);
    const staleEnrollmentId=createCanonicalId<"enrollment">(),staleContinuity=createCanonicalId<"seat_continuity">();
    await expect(db.prepare(`INSERT INTO enrollments(id,subscription_id,running_class_id,effective_from_local_date,effective_until_exclusive_local_date,planned_entry_local_time,planned_duration_minutes,predecessor_enrollment_id,seat_continuity_key,transition_kind,created_at,updated_at,version)
      SELECT ?,subscription_id,running_class_id,effective_from_local_date,effective_until_exclusive_local_date,planned_entry_local_time,planned_duration_minutes,NULL,?,NULL,created_at,updated_at,1 FROM enrollments WHERE id=?`)
      .bind(staleEnrollmentId,staleContinuity,neutralized.enrollments[0]!.id).run()).rejects.toThrow("MEMBERSHIP_SUBSCRIPTION_INVALID_STATE");
    await expect(neutralizations.neutralize(context(),sale.subscriptionId,neutralizeInput)).resolves.toMatchObject({releasedEnrollmentCount:2});

    const billAfter=await billing.billSummary(sale.bill.bill.id,"2026-10-01");
    expect({
      billId:billAfter.bill.id,netAmountMinor:billAfter.netAmountMinor,collectedAmountMinor:billAfter.collectedAmountMinor,
      itemIds:billAfter.items.map(item=>item.id),transactionIds:billAfter.transactions.map(item=>item.id),
      productPlanId:(await subscriptions.get(sale.subscriptionId))!.productPlanId,
      historicalBalance:await subscriptions.historicalBalance(sale.subscriptionId),
    }).toEqual(historyBefore);
    expect(await auditCount("membership.subscription_cancelled",sale.subscriptionId)).toBe(1);
    const endedAudits=await db.prepare("SELECT count(*) count FROM audit_events WHERE action='membership.enrollment_ended' AND json_extract(payload_json,'$.subscriptionId')=?").bind(sale.subscriptionId).first<{count:number}>();
    expect(Number(endedAudits?.count??0)).toBe(2);
  });
  it("keeps DRAFT placement capacity-bearing until the commercial lifecycle becomes terminal",async()=>{
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===1&&p.termWeeks===12)!;
    const at=clock().toISOString(),centerId=createCanonicalId<"center">();
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
      .bind(centerId,"jcs03-draft-"+centerId.slice(-6),"JCS03 Draft Center",at,at).run();
    const space=await spaces.create(context(),{centerId,code:"jcs03-draft-"+createCanonicalId().slice(-6),displayName:"JCS03 Draft Room",optimalConcurrentCapacity:1,hardConcurrentCapacity:1});
    const running=await runningClasses.create(context(),{centerId,pathProgramId:pathId,learningSpaceId:space.id,operationalName:"JCS03 Draft Capacity",weekdayIso:5,windowStartsLocal:"09:00",windowEndsLocal:"10:00",deliveryTopology:"FIXED_COHORT",defaultParticipationMinutes:null,optimalConcurrentCapacity:1,hardConcurrentCapacity:1,status:"ACTIVE"});
    const stream=createCanonicalId<"policy_stream">(),version=createCanonicalId<"policy_version">(),mutation=createCanonicalId<"policy_publish_mutation">();
    await db.batch([
      db.prepare("INSERT INTO policy_streams(id,domain,policy_key,target_type,target_id,revision,created_at,created_by_user_id) VALUES(?,'delivery','future_reservation.v1','CENTER',?,1,?,?)").bind(stream,centerId,at,actorId),
      db.prepare("INSERT INTO policy_versions(id,stream_id,version,stored_state,effective_from,effective_until,payload_json,created_by_user_id,created_at,change_reason,publish_mutation_id) VALUES(?,?,1,'PUBLISHED',?,NULL,?, ?,?,'JCS03 draft policy',?)").bind(version,stream,at,JSON.stringify({maxDaysAhead:365}),actorId,at,mutation),
    ]);
    const predecessorA=await billing.createSale(context(),saleInput("jcs03-draft-a",plan.id,0,0));
    const predecessorB=await billing.createSale(context(),saleInput("jcs03-draft-b",plan.id,0,0));
    const renewalInput=(predecessorSubscriptionId:CanonicalId<"subscription">,seed:string)=>({
      predecessorSubscriptionId,serviceStartsOn:"2026-10-02",contractualEndsOn:"2026-12-25",weeklyCommitment:1,purchasedUnits:12,
      commercialReference:"jcs03:"+seed,createdByUserId:actorId,idempotencyKeyHash:hash(seed+"-key"),requestFingerprint:hash(seed+"-fingerprint"),
    });
    const draftA=await subscriptions.createRenewal(context(),renewalInput(predecessorA.subscriptionId,"draft-a"));
    const draftB=await subscriptions.createRenewal(context(),renewalInput(predecessorB.subscriptionId,"draft-b"));
    const place=(subscriptionId:CanonicalId<"subscription">,seed:string)=>enrollments.place(context(),{
      subscriptionId,runningClassId:running.id,effectiveFromLocalDate:"2026-10-02",commandEffectiveLocalDate:"2026-09-23",policyEffectiveAt:at,
      createdByUserId:actorId,idempotencyKeyHash:hash(seed+"-key"),requestFingerprint:hash(seed+"-fingerprint"),
    });
    await place(draftA.id,"draft-place-a");
    expect(await enrollments.resolvePlacementState(draftA.id,"2026-10-02")).toMatchObject({subscriptionLifecycle:"DRAFT",placementState:"PLACED",effectiveEnrollmentCount:1});
    await expect(place(draftB.id,"draft-place-b")).rejects.toMatchObject({code:ErrorCode.DeliveryHardCapacityBlocked});
  });

  it("fails closed when the neutralization candidate set changes before atomic commit",async()=>{
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===2&&p.termWeeks===12)!;
    const at=clock().toISOString(),centerId=createCanonicalId<"center">();
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
      .bind(centerId,"jcs03-race-"+centerId.slice(-6),"JCS03 Race Center",at,at).run();
    const space=await spaces.create(context(),{centerId,code:"jcs03-race-"+createCanonicalId().slice(-6),displayName:"JCS03 Race Room",optimalConcurrentCapacity:2,hardConcurrentCapacity:2});
    const classA=await runningClasses.create(context(),{centerId,pathProgramId:pathId,learningSpaceId:space.id,operationalName:"JCS03 Race A",weekdayIso:4,windowStartsLocal:"09:00",windowEndsLocal:"10:00",deliveryTopology:"FIXED_COHORT",defaultParticipationMinutes:null,optimalConcurrentCapacity:1,hardConcurrentCapacity:1,status:"ACTIVE"});
    const classB=await runningClasses.create(context(),{centerId,pathProgramId:pathId,learningSpaceId:space.id,operationalName:"JCS03 Race B",weekdayIso:4,windowStartsLocal:"11:00",windowEndsLocal:"12:00",deliveryTopology:"FIXED_COHORT",defaultParticipationMinutes:null,optimalConcurrentCapacity:1,hardConcurrentCapacity:1,status:"ACTIVE"});
    const stream=createCanonicalId<"policy_stream">(),version=createCanonicalId<"policy_version">(),mutation=createCanonicalId<"policy_publish_mutation">();
    await db.batch([
      db.prepare("INSERT INTO policy_streams(id,domain,policy_key,target_type,target_id,revision,created_at,created_by_user_id) VALUES(?,'delivery','future_reservation.v1','CENTER',?,1,?,?)").bind(stream,centerId,at,actorId),
      db.prepare("INSERT INTO policy_versions(id,stream_id,version,stored_state,effective_from,effective_until,payload_json,created_by_user_id,created_at,change_reason,publish_mutation_id) VALUES(?,?,1,'PUBLISHED',?,NULL,?, ?,?,'JCS03 race policy',?)").bind(version,stream,at,JSON.stringify({maxDaysAhead:365}),actorId,at,mutation),
    ]);
    const sale=await billing.createSale(context(),saleInput("jcs03-neutralize-race",plan.id,0,0));
    const place=(runningClassId:CanonicalId<"running_class">,seed:string)=>enrollments.place(context(),{
      subscriptionId:sale.subscriptionId,runningClassId,effectiveFromLocalDate:"2026-10-01",commandEffectiveLocalDate:"2026-09-23",policyEffectiveAt:at,
      createdByUserId:actorId,idempotencyKeyHash:hash(seed+"-key"),requestFingerprint:hash(seed+"-fingerprint"),
    });
    await place(classA.id,"race-place-a");
    const expectedVersion=(await subscriptions.get(sale.subscriptionId))!.version;
    const guarded=neutralizationWithPreCommitMutation(()=>place(classB.id,"race-place-b"));
    const command={expectedVersion,releaseLocalDate:"2026-10-01",reason:"Race fence",cancelledByUserId:actorId,idempotencyKeyHash:hash("race-neutralize-key"),requestFingerprint:hash("race-neutralize-fingerprint")};
    await expect(guarded.neutralize(context(),sale.subscriptionId,command)).rejects.toMatchObject({code:ErrorCode.MembershipSubscriptionInvalidState});
    expect((await subscriptions.get(sale.subscriptionId))!.lifecycle).toBe("ACTIVE");
    expect(await auditCount("membership.subscription_cancelled",sale.subscriptionId)).toBe(0);
    const completed=await neutralizations.neutralize(context(),sale.subscriptionId,command);
    expect(completed.releasedEnrollmentCount).toBe(2);
    const endedAudits=await db.prepare("SELECT count(*) count FROM audit_events WHERE action='membership.enrollment_ended' AND json_extract(payload_json,'$.subscriptionId')=?").bind(sale.subscriptionId).first<{count:number}>();
    expect(Number(endedAudits?.count??0)).toBe(2);
  });
});
describe("PLT-BILLING payments, refunds and voids",()=>{
  it("derives partial/paid state and reopens after refund without negative transaction amounts",async()=>{
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===1&&p.termWeeks===24)!;
    const sale=await billing.createSale(context(),saleInput("payments",plan.id,0,0));
    const first=await billing.recordTransaction(context(),sale.bill.bill.id,transactionInput("pay-a","PAYMENT",1000000));
    expect((await billing.billSummary(sale.bill.bill.id,"2026-10-01")).paymentState).toBe("PARTIALLY_PAID");
    await billing.recordTransaction(context(),sale.bill.bill.id,transactionInput("pay-b","PAYMENT",2900000));
    expect((await billing.billSummary(sale.bill.bill.id,"2026-10-01")).paymentState).toBe("PAID");
    const refund=await billing.recordTransaction(context(),sale.bill.bill.id,transactionInput("refund-a","REFUND",500000));
    let summary=await billing.billSummary(sale.bill.bill.id,"2026-10-01");
    expect(summary).toMatchObject({collectedAmountMinor:3400000,balanceMinor:500000,paymentState:"PARTIALLY_PAID"});
    await expect(billing.recordTransaction(context(),sale.bill.bill.id,transactionInput("overpay","PAYMENT",600000)))
      .rejects.toMatchObject({code:ErrorCode.BillingFinancialConflict});
    await expect(billing.recordTransaction(context(),sale.bill.bill.id,transactionInput("over-refund","REFUND",3500000)))
      .rejects.toMatchObject({code:ErrorCode.BillingFinancialConflict});
    await billing.voidTransaction(context(),refund.id,{expectedVersion:refund.version,reason:"Refund entered in error",voidedByUserId:actorId});
    summary=await billing.billSummary(sale.bill.bill.id,"2026-10-01");
    expect(summary).toMatchObject({collectedAmountMinor:3900000,balanceMinor:0,paymentState:"PAID"});
    expect(first.amountMinor).toBeGreaterThan(0);
  });

  it("rejects voiding a payment when a later refund depends on it",async()=>{
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===1&&p.termWeeks===12)!;
    const sale=await billing.createSale(context(),saleInput("void-payment-after-refund",plan.id,0,0));
    const payment=await billing.recordTransaction(context(),sale.bill.bill.id,transactionInput("dependent-payment","PAYMENT",1000000));
    await billing.recordTransaction(context(),sale.bill.bill.id,transactionInput("dependent-refund","REFUND",500000));
    await expect(billing.voidTransaction(context(),payment.id,{expectedVersion:payment.version,reason:"Entered in error",voidedByUserId:actorId}))
      .rejects.toMatchObject({code:ErrorCode.BillingFinancialConflict});
    expect(await billing.billSummary(sale.bill.bill.id,"2026-10-01")).toMatchObject({
      collectedAmountMinor:500000,balanceMinor:sale.bill.netAmountMinor-500000,paymentState:"PARTIALLY_PAID",
    });
  });

  it("serializes concurrent payments against the same remaining balance",async()=>{
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===1&&p.termWeeks===12)!;
    const sale=await billing.createSale(context(),saleInput("concurrent-payment",plan.id,0,0));
    const results=await Promise.allSettled([
      billing.recordTransaction(context(),sale.bill.bill.id,transactionInput("concurrent-a","PAYMENT",1200000)),
      billing.recordTransaction(context(),sale.bill.bill.id,transactionInput("concurrent-b","PAYMENT",1200000)),
    ]);
    expect(results.filter(item=>item.status==="fulfilled")).toHaveLength(1);
    expect(results.filter(item=>item.status==="rejected")).toHaveLength(1);
    expect(await billing.billSummary(sale.bill.bill.id,"2026-10-01")).toMatchObject({
      collectedAmountMinor:1200000,balanceMinor:sale.bill.netAmountMinor-1200000,paymentState:"PARTIALLY_PAID",
    });
  });


  it("serializes Bill void against a concurrent confirmed payment",async()=>{
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===6&&p.termWeeks===48)!;
    const sale=await billing.createSale(context(),saleInput("concurrent-bill-void",plan.id,0,0));
    const results=await Promise.allSettled([
      billing.recordTransaction(context(),sale.bill.bill.id,transactionInput("void-race-payment","PAYMENT",1000000)),
      billing.voidBill(context(),sale.bill.bill.id,{expectedVersion:sale.bill.bill.version,reason:"Concurrent duplicate sale",voidedByUserId:actorId}),
    ]);
    expect(results.filter(item=>item.status==="fulfilled")).toHaveLength(1);
    expect(results.filter(item=>item.status==="rejected")).toHaveLength(1);
    const rejected=results.find(item=>item.status==="rejected");
    expect(rejected).toMatchObject({status:"rejected",reason:{code:ErrorCode.BillingFinancialConflict}});
    const summary=await billing.billSummary(sale.bill.bill.id,"2026-10-01");
    expect(summary.bill.voidedAt!==null&&summary.transactions.some(item=>item.status==="CONFIRMED")).toBe(false);
  });

  it("rejects concurrent void CAS losers without false success audits",async()=>{
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===2&&p.termWeeks===48)!;
    const transactionSale=await billing.createSale(context(),saleInput("void-transaction-cas-loser",plan.id,0,0));
    const payment=await billing.recordTransaction(context(),transactionSale.bill.bill.id,transactionInput("void-transaction-cas-loser-payment","PAYMENT",1000000));
    const transactionAuditBefore=await auditCount("billing.transaction_voided",payment.id);
    const transactionGuarded=billingWithPreCommitMutation(()=>db.prepare("UPDATE payment_transactions SET status='VOID',voided_by_user_id=?,voided_at=?,void_reason=?,updated_at=?,version=version+1 WHERE id=? AND status='CONFIRMED' AND version=?")
      .bind(actorId,clock().toISOString(),"Concurrent winner",clock().toISOString(),payment.id,payment.version).run());
    await expect(transactionGuarded.voidTransaction(context(),payment.id,{expectedVersion:payment.version,reason:"Losing void",voidedByUserId:actorId}))
      .rejects.toMatchObject({code:ErrorCode.BillingStaleVersion});
    expect(await auditCount("billing.transaction_voided",payment.id)).toBe(transactionAuditBefore);

    const billSale=await billing.createSale(context(),saleInput("void-bill-cas-loser",plan.id,0,0));
    const billAuditBefore=await auditCount("billing.bill_voided",billSale.bill.bill.id);
    const billGuarded=billingWithPreCommitMutation(()=>db.prepare("UPDATE bills SET voided_by_user_id=?,voided_at=?,void_reason=?,updated_at=?,version=version+1 WHERE id=? AND voided_at IS NULL AND version=?")
      .bind(actorId,clock().toISOString(),"Concurrent winner",clock().toISOString(),billSale.bill.bill.id,billSale.bill.bill.version).run());
    await expect(billGuarded.voidBill(context(),billSale.bill.bill.id,{expectedVersion:billSale.bill.bill.version,reason:"Losing void",voidedByUserId:actorId}))
      .rejects.toMatchObject({code:ErrorCode.BillingStaleVersion});
    expect(await auditCount("billing.bill_voided",billSale.bill.bill.id)).toBe(billAuditBefore);
  });

  it("voids only unpaid Bills and preserves history",async()=>{
    const plan=(await billing.listProductPlans()).find(p=>p.cadence===4&&p.termWeeks===12)!;
    const sale=await billing.createSale(context(),saleInput("void-bill",plan.id,0,0));
    const voided=await billing.voidBill(context(),sale.bill.bill.id,{
      expectedVersion:sale.bill.bill.version,reason:"Duplicate commercial sale",voidedByUserId:actorId,
    });
    expect(voided.paymentState).toBe("VOID");
    expect(voided.bill.voidedAt).not.toBeNull();
    await expect(db.prepare("DELETE FROM bills WHERE id=?").bind(sale.bill.bill.id).run()).rejects.toThrow(/HISTORY_IMMUTABLE/);
  });
});

describe("PAP-1868 / PAP-1350 — Center-scoped Sale payer options",()=>{
  it("returns only active linked guardians without contacts, and denies unowned Center",async()=>{
    const choices=await billing.eligibleSalePayers(centerId,studentId);
    expect(choices).toEqual([{id:parentId,displayName:"Billing Parent"}]);
    expect(Object.keys(choices[0]!)).toEqual(["id","displayName"]);
    const otherCenter=createCanonicalId<"center">(),at="2026-01-01T00:00:00.000Z";
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
      .bind(otherCenter,"pap1868-unowned-"+otherCenter.slice(-8),"Unowned Payer Center",at,at).run();
    await expect(billing.eligibleSalePayers(otherCenter,studentId))
      .rejects.toMatchObject({code:ErrorCode.AccessPermissionDenied});
    const emptyStudent=(await students.create(context(),{displayName:"PAP1868 no guardian",birthYear:2018,birthMonth:null,birthDay:null,birthPrecision:"YEAR_ONLY"})).id;
    await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)")
      .bind(emptyStudent,centerId,"PAP1868-NO-GUARDIAN",at,actorId).run();
    expect(await billing.eligibleSalePayers(centerId,emptyStudent)).toEqual([]);
  });

  it("authorizes own Center and Founder but rejects wrong role, Center and unscoped bypass",async()=>{
    const bootstrap=await ensureFounderBootstrap(db,context(),"pap1868-founder@pino.invalid");
    await ensurePermissionRegistry(db,context());
    const access=new AccessService(db);
    const founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"local_password" as const,
      externalSubject:`local-password:${bootstrap.founderUserId}`,email:bootstrap.normalizedEmail};
    const at=clock().toISOString();
    const makeActor=async(suffix:string,keys:string[])=>{
      const uid=createCanonicalId<"access_user">();
      await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(uid,at,at).run();
      const role=await access.createRole(context(),founder,{roleKey:`pap1868-${suffix}-${uid.slice(-8)}`,displayName:suffix,permissionKeys:keys});
      await access.assignRole(context(),founder,{userId:uid,roleId:role,scopeType:"CENTER",scopeId:centerId});
      return {userId:uid,staffMemberId:null,externalProvider:"local_password" as const,
        externalSubject:`local-password:${uid}`,email:`pap1868-${uid.slice(-8)}@pino.invalid`};
    };
    const manager=await makeActor("manager",["team.bo.access","billing.manage","student.profile.view"]);
    const noManage=await makeActor("reader",["team.bo.access","student.profile.view"]);
    const path="billing/sales/eligible-payers",body={centerId,studentProfileId:studentId};
    const request={method:"GET" as const,path,body,resource:{centerId}};
    expect(await executeBoAccessAsPrincipal(env,request,manager))
      .toMatchObject({status:200,body:{data:[{id:parentId,displayName:"Billing Parent"}]}});
    expect((await executeBoAccessAsPrincipal(env,request,founder)).status).toBe(200);
    // Real HTTP GET carries parameters in request.path, never relies on GET body.
    const queryPath=`${path}?centerId=${centerId}&studentProfileId=${studentId}`;
    const getQuery={method:"GET" as const,path:queryPath,resource:{centerId}};
    expect(await executeBoAccessAsPrincipal(env,getQuery,manager))
      .toMatchObject({status:200,body:{data:[{id:parentId,displayName:"Billing Parent"}]}});
    expect((await executeBoAccessAsPrincipal(env,{...getQuery,path:queryPath+`&centerId=${centerId}`},manager)).status).toBe(400);
    expect((await executeBoAccessAsPrincipal(env,{...getQuery,path:queryPath+"&secret=1"},manager)).status).toBe(400);
    expect((await executeBoAccessAsPrincipal(env,{...getQuery,body:{centerId}},manager)).status).toBe(400);
    expect((await executeBoAccessAsPrincipal(env,request,noManage)).status).toBe(403);
    expect((await executeBoAccessAsPrincipal(env,{...request,body:{studentProfileId:studentId}},manager)).status).toBe(400);
    const otherCenter=createCanonicalId<"center">();
    expect((await executeBoAccessAsPrincipal(env,{...request,body:{...body,centerId:otherCenter},
      resource:{centerId:otherCenter}},manager)).status).toBe(403);
    expect((await executeBoAccessAsPrincipal(env,{...request,resource:{centerId:otherCenter}},manager)).status).toBe(400);
  });
});

describe("PAP-1424 / PLT-BILL-HO — HO-only Subscription Bill void",()=>{
  it("rejects BO Manager and Founder without mutating the Bill or audit",async()=>{
    const bootstrap=await ensureFounderBootstrap(db,context(),"pap1424-founder@pino.invalid");
    await ensurePermissionRegistry(db,context());
    const access=new AccessService(db);
    const founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"local_password" as const,externalSubject:`local-password:${bootstrap.founderUserId}`,email:bootstrap.normalizedEmail};
    const managerId=createCanonicalId<"access_user">(),at=clock().toISOString();
    const email=`pap1424-manager-${managerId.slice(-8)}@pino.invalid`;
    await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(managerId,at,at).run();
    const role=await access.createRole(context(),founder,{roleKey:`pap1424-manager-${managerId.slice(-8)}`,displayName:"PAP-1424 Manager",permissionKeys:["team.bo.access","billing.manage"]});
    await access.assignRole(context(),founder,{userId:managerId,roleId:role,scopeType:"GLOBAL",scopeId:null});
    const manager={userId:managerId,staffMemberId:null,externalProvider:"local_password" as const,externalSubject:`local-password:${managerId}`,email};
    await expect(access.authorize(manager,"billing.manage",{})).resolves.toBeUndefined();
    const plan=(await billing.listProductPlans()).find(x=>x.enabled&&x.cadence===2&&x.termWeeks===12)!;
    const sale=await billing.createSale(context(),saleInput("pap1424-manager-void",plan.id,0,0));
    const before=await auditCount("billing.bill_voided",sale.bill.bill.id);
    const response=await executeBoAccessAsPrincipal(env,{
      method:"POST",path:`billing/bills/${sale.bill.bill.id}/void`,body:{expectedVersion:sale.bill.bill.version,reason:"Disallowed manager void"},
    },manager);
    expect(response.status).toBe(403);
    expect((await billing.billSummary(sale.bill.bill.id)).bill.voidedAt).toBeNull();
    expect(await auditCount("billing.bill_voided",sale.bill.bill.id)).toBe(before);
    // Founder identity alone must not turn the BO surface into a Void channel.
    const deniedFounder=await executeBoAccessAsPrincipal(env,{
      method:"POST",path:`billing/bills/${sale.bill.bill.id}/void`,body:{expectedVersion:sale.bill.bill.version,reason:"Forbidden on BO"},
    },founder);
    expect(deniedFounder.status).toBe(403);
    expect((await billing.billSummary(sale.bill.bill.id)).bill.voidedAt).toBeNull();
    expect(await auditCount("billing.bill_voided",sale.bill.bill.id)).toBe(before);
  });
});

describe("PAP-2806 independent Sale Bill read scope",()=>{
  it("authorizes assigned Center read without granting cross-Center or write access",async()=>{
    const bootstrap=await ensureFounderBootstrap(db,context(),"pap2806-founder@pino.invalid");
    await ensurePermissionRegistry(db,context());
    const access=new AccessService(db);
    const founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"local_password" as const,externalSubject:`local-password:${bootstrap.founderUserId}`,email:bootstrap.normalizedEmail};
    const otherCenter=createCanonicalId<"center">(),at=clock().toISOString();
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(otherCenter,"pap2806-other","Other",at,at).run();
    const actor=async(c:CanonicalId<"center">,keys:string[])=>{
      const uid=createCanonicalId<"access_user">();
      await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(uid,at,at).run();
      const role=await access.createRole(context(),founder,{roleKey:"pap2806-"+uid,displayName:"Synthetic read",permissionKeys:keys});
      await access.assignRole(context(),founder,{userId:uid,roleId:role,scopeType:"CENTER",scopeId:c});
      return {userId:uid,staffMemberId:null,externalProvider:"local_password" as const,externalSubject:"local-password:"+uid,email:"pap2806@pino.invalid"};
    };
    const reader=await actor(centerId,["team.bo.access","billing.view","membership.subscription.view"]);
    const foreign=await actor(otherCenter,["team.bo.access","billing.view","membership.subscription.view"]);
    const noBilling=await actor(centerId,["team.bo.access"]);
    const plan=(await billing.listProductPlans()).find(x=>x.enabled&&x.cadence===2&&x.termWeeks===12)!;
    const sale=await billing.createSale(context(),saleInput("pap2806-scope-read",plan.id,0,0));
    const p=`billing/bills/${sale.bill.bill.id}`;
    const req={method:"GET" as const,path:p,resource:{centerId}};
    expect(await executeBoAccessAsPrincipal(env,req,reader)).toMatchObject({status:200,body:{data:{bill:{id:sale.bill.bill.id}}}});
    expect((await executeBoAccessAsPrincipal(env,req,foreign)).status).toBe(403);
    expect((await executeBoAccessAsPrincipal(env,req,noBilling)).status).toBe(403);
    expect((await executeBoAccessAsPrincipal(env,{...req,resource:{centerId:otherCenter}},reader)).status).toBe(400);
    const table={method:"GET" as const,path:`billing/issued-bill-table/center/${centerId}?limit=100`,resource:{centerId}};
    const listed=await executeBoAccessAsPrincipal(env,table,reader);
    expect(listed.status).toBe(200);
    const data=(listed.body as {data?:{coverage?:unknown;items?:unknown[]}}).data;
    expect(data?.coverage).toBe("CENTER_BOUND_ISSUED_SUBSCRIPTION_BILLS");
    const listedBill=data?.items?.find(row=>typeof row==="object"&&row!==null&&"billId" in row&&row.billId===sale.bill.bill.id);
    expect(listedBill).toMatchObject({billId:sale.bill.bill.id,draftId:null,creationSource:"INDEPENDENT_SALE",payerDisplay:{state:"REDACTED",label:null},collectedAmountMinor:0});
    expect((await executeBoAccessAsPrincipal(env,table,foreign)).status).toBe(403);
    expect((await executeBoAccessAsPrincipal(env,table,noBilling)).status).toBe(403);
    const exact={method:"GET" as const,path:`billing/issued-bill-table/center/${centerId}/bill/${sale.bill.bill.id}`,resource:{centerId}};
    expect(await executeBoAccessAsPrincipal(env,exact,reader)).toMatchObject({status:200,body:{data:{billId:sale.bill.bill.id,draftId:null,centerId}}});
    expect((await executeBoAccessAsPrincipal(env,exact,foreign)).status).toBe(403);
    expect((await executeBoAccessAsPrincipal(env,{...exact,path:exact.path+"?limit=1"},reader)).status).toBe(400);
    const exactItem=sale.bill.items[0]!;
    const reverse={method:"GET" as const,path:`billing/subscription-bills/center/${centerId}/subscription/${exactItem.subscriptionId}`,resource:{centerId}};
    expect(await executeBoAccessAsPrincipal(env,reverse,reader)).toMatchObject({status:200,body:{data:{subscriptionId:exactItem.subscriptionId,scopeCenterId:centerId,items:[{itemId:exactItem.id,billId:sale.bill.bill.id,subscriptionId:exactItem.subscriptionId}]}}});
    expect((await executeBoAccessAsPrincipal(env,reverse,foreign)).status).toBe(403);
    expect((await executeBoAccessAsPrincipal(env,reverse,noBilling)).status).toBe(403);
    const billOnly=await actor(centerId,["team.bo.access","billing.view"]);
    expect((await executeBoAccessAsPrincipal(env,reverse,billOnly)).status).toBe(403);

    expect((await executeBoAccessAsPrincipal(env,{method:"POST",path:p+"/void",body:{expectedVersion:sale.bill.bill.version,reason:"denied"}},reader)).status).toBe(403);
  });
});

function saleInput(seed:string,productPlanId:CanonicalId<"product_plan">,itemDiscountMinor=100000,billDiscountMinor=100000){
  return {
    centerId,payerParentUserId:parentId,
    studentProfileId:studentId,
    pathProgramId:pathId,
    productPlanId,
    contractualStartsOn:"2026-10-01",
    itemDiscountMinor,
    billDiscountMinor,
    dueOn:"2026-10-15",
    campaignReference:"campaign:"+seed,
    createdByUserId:actorId,
    idempotencyKeyHash:hash(seed+"-key"),
    requestFingerprint:hash(seed+"-fingerprint"),
  };
}
function transactionInput(seed:string,transactionKind:"PAYMENT"|"REFUND",amountMinor:number){
  return {
    transactionKind,amountMinor,occurredAt:"2026-09-23T06:00:00.000Z",method:"BANK_TRANSFER" as const,
    reference:"ref-"+seed,createdByUserId:actorId,
    idempotencyKeyHash:hash(seed+"-key"),requestFingerprint:hash(seed+"-fingerprint"),
  };
}
function hash(seed:string){
  return Array.from({length:64},(_,i)=>"0123456789abcdef"[(seed.charCodeAt(i%seed.length)+i)%16]).join("");
}
function billingWithPreCommitMutation(mutate:()=>Promise<unknown>){
  let pending=true;
  const intercepted={
    prepare:db.prepare.bind(db),
    batch:async(statements:D1PreparedStatement[])=>{
      if(pending){pending=false;await mutate();}
      return db.batch(statements);
    },
  } as unknown as D1Database;
  return new BillingService(intercepted,clock);
}
function neutralizationWithPreCommitMutation(mutate:()=>Promise<unknown>){
  let pending=true;
  const intercepted={
    prepare:db.prepare.bind(db),
    batch:async(statements:D1PreparedStatement[])=>{
      if(pending){pending=false;await mutate();}
      return db.batch(statements);
    },
  } as unknown as D1Database;
  return new SubscriptionNeutralizationService(intercepted,clock);
}
async function datedDemandCount(sessionId:string){
  const row=await db.prepare("SELECT count(*) count FROM dated_physical_demands WHERE session_id=? AND demand_type='ENROLLMENT'").bind(sessionId).first<{count:number}>();
  return Number(row?.count??0);
}
async function auditCount(action:string,subjectId:string){
  const row=await db.prepare("SELECT count(*) count FROM audit_events WHERE action=? AND subject_id=?").bind(action,subjectId).first<{count:number}>();
  return Number(row?.count??0);
}
async function countWhere(table:string,column:string,value:string){
  const row=await db.prepare(`SELECT count(*) count FROM ${table} WHERE ${column}=?`).bind(value).first<{count:number}>();
  return Number(row?.count??0);
}
async function columnExists(table:string,column:string){
  const rows=await db.prepare(`PRAGMA table_info(${table})`).all<{name:string}>();
  return rows.results.some(row=>row.name===column);
}
