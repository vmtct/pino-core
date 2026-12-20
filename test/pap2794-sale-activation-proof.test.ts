import {dispatchBillingTransport} from "../src/transport/bo/billing-transport";
import {readSubscriptionUnitWriteMode} from "../src/modules/membership/application/subscription-unit-runtime-mode";
// Stage 1 is installed by the real numbered migration in test/setup.ts.
import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";

import {serviceUnitWriteFenceDraft,serviceUnitWriteFenceRollbackDraft} from "../ops/pap2796-service-unit-write-fence-draft";
import {SessionService} from "../src/modules/delivery/application/session-service";
import {createRequestContext} from "../src/app/request-context";
import {BillingService} from "../src/modules/billing/application/billing-service";
import {SubscriptionContractEndService} from "../src/modules/membership/application/subscription-contract-end-service";
import {dispatchLearnerLifecycleTransport} from "../src/transport/bo/learner-lifecycle-transport";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import type {BoAccessRequest} from "../src/transport/bo/bo-transport";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";
import {StudentProfileService} from "../src/modules/identity/application/student-profile-service";
import {PathProgramService} from "../src/modules/catalog/application/path-program-service";
import {canonicalParentFixtureStatements} from "./helpers/canonical-person-actor-fixtures";
import {AuditRepository} from "../src/platform/audit/audit-repository";
import {createAuditEvent} from "../src/platform/audit/audit-factory";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import type {ProductPlan} from "../src/modules/billing/domain/billing";

const db=env.DB,at="2026-09-23T05:00:00.000Z",clock=()=>new Date(at),ctx=()=>createRequestContext("development");
const actor=createCanonicalId<"access_user">(),center=createCanonicalId<"center">(),parent=createCanonicalId<"parent_user">();
const starts="2026-10-01",ends="2026-12-24";
let student:CanonicalId<"student_profile">,path:CanonicalId<"path_program">,plan:ProductPlan;
let legacyId:CanonicalId<"subscription">;
const billing=new BillingService(db,clock);
const legacyInput=(key:string)=>({centerId:center,payerParentUserId:parent,studentProfileId:student,pathProgramId:path,productPlanId:plan.id,contractualStartsOn:starts,createdByUserId:actor,idempotencyKeyHash:key.repeat(64),requestFingerprint:"a".repeat(64)});
const counts=async()=>Promise.all(["subscriptions","bills","bill_items","service_unit_movements","audit_events","command_receipts","payment_transactions"].map(async table=>Number((await db.prepare("SELECT count(*) AS n FROM "+table).first<{n:number}>())?.n)));

beforeAll(async()=>{
  await db.batch([db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actor,at,at),...canonicalParentFixtureStatements(db,{parentUserId:parent,fullName:"PAP2794 Synthetic Parent",createdAt:at}).statements]);
  student=(await new StudentProfileService(db,clock).create(ctx(),{displayName:"PAP2794 Synthetic Student",birthYear:2018,birthMonth:null,birthDay:null,birthPrecision:"YEAR_ONLY"})).id;
  path=(await new PathProgramService(db,clock).create(ctx(),{code:"pap2794-activation-path",displayName:"PAP2794 Synthetic Path"})).id;
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(center,"pap2794-activation-center","PAP2794 Synthetic Center",at,at).run();
  await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").bind(student,center,"PAP2794-LOCAL",at,actor).run();
  await db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'PARENT',0,'ACTIVE',?,?,?,1)").bind(createCanonicalId<"guardian_relationship">(),student,parent,at,at,at).run();
  plan=(await billing.listProductPlans()).find(x=>x.cadence===2&&x.termWeeks===12)!;
  legacyId=(await billing.createSale(ctx(),legacyInput("1"))).subscriptionId;
  const before=await counts();
  expect((await db.prepare("SELECT sql FROM sqlite_schema WHERE name='subscription_activate_guard'").first<{sql:string}>())?.sql).toContain("MEMBERSHIP_SUBSCRIPTION_ACTIVATION_PROOF_REQUIRED");
  expect(await counts()).toEqual(before);
  expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
},120_000);

type Fault="missing-audit"|"missing-receipt"|"wrong-center"|"wrong-student"|"wrong-path"|"wrong-plan"|"wrong-price"|"wrong-receipt"|"unit-claim"|"missing-end"|"duplicate-audit"|"void-bill";
function candidate(fault?:Fault){
  const billId=createCanonicalId<"bill">(),subscriptionId=createCanonicalId<"subscription">(),itemId=createCanonicalId<"bill_item">();
  const audit={centerId:center,payerParentUserId:parent,studentProfileId:student,pathProgramId:path,productPlanId:plan.id,subscriptionId,listPriceMinor:plan.listPriceMinor,itemDiscountMinor:0,billDiscountMinor:0,cadence:plan.cadence,termWeeks:plan.termWeeks,purchasedUnits:null as number|null,contractualStartsOn:starts,contractualEndsOn:fault==="missing-end"?null:ends};
  if(fault==="wrong-center")audit.centerId=createCanonicalId<"center">();
  if(fault==="wrong-student")audit.studentProfileId=createCanonicalId<"student_profile">();
  if(fault==="wrong-path")audit.pathProgramId=createCanonicalId<"path_program">();
  if(fault==="wrong-plan")audit.productPlanId=createCanonicalId<"product_plan">();
  if(fault==="wrong-price")audit.listPriceMinor++;
  if(fault==="unit-claim")audit.purchasedUnits=24;
  const ar=new AuditRepository(db);
  const event=()=>ar.prepareAppend(createAuditEvent(ctx(),"billing.sale_created","bill",billId,audit,undefined,at));
  const receiptId=createCanonicalId<"command_receipt">();
  const key=(receiptId.replace(/-/g,"")+"0".repeat(64)).slice(0,64),fingerprint="b".repeat(64);
  const statements=[db.prepare("INSERT INTO bills(id,payer_parent_user_id,currency,bill_discount_minor,created_at,updated_at,version) VALUES(?,?,?,0,?,?,1)").bind(billId,parent,plan.currency,at,at),
    db.prepare("INSERT INTO subscriptions(id,center_id,student_profile_id,path_program_id,lifecycle,service_starts_on,contractual_starts_on,contractual_ends_on,weekly_session_commitment,commercial_reference,product_plan_id,term_weeks,activation_requires_placement,created_at,updated_at,version) VALUES(?,?,?,?,'DRAFT',?,?,?,?,?,?,?,0,?,?,1)").bind(subscriptionId,center,student,path,starts,starts,audit.contractualEndsOn,plan.cadence,"bill:"+billId,plan.id,plan.termWeeks,at,at),
    db.prepare("INSERT INTO bill_items(id,bill_id,product_plan_id,student_profile_id,subscription_id,quantity,unit_price_minor,discount_amount_minor,description_snapshot,created_at) VALUES(?,?,?,?,?,1,?,0,?,?)").bind(itemId,billId,plan.id,student,subscriptionId,plan.listPriceMinor,"PAP2794 original contract",at),
    ...(fault==="missing-audit"?[]:[event()]),...(fault==="duplicate-audit"?[event()]:[]),
    ...(fault==="missing-receipt"?[]:[db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,'billing.sale.create',?,?,?,?,?)").bind(receiptId,key,fingerprint,billId,JSON.stringify({billId,subscriptionId:fault==="wrong-receipt"?createCanonicalId<"subscription">():subscriptionId}),at)]),
    ...(fault==="void-bill"?[db.prepare("UPDATE bills SET voided_by_user_id=?,voided_at=?,void_reason='QA void',updated_at=?,version=version+1 WHERE id=?").bind(actor,at,at,billId)]:[]),
    db.prepare("UPDATE subscriptions SET lifecycle='ACTIVE',activated_at=?,updated_at=?,version=version+1 WHERE id=? AND lifecycle='DRAFT'").bind(at,at,subscriptionId)];
  return {billId,subscriptionId,key,fingerprint,statements};
}

describe("PAP-2794 MIG-TBD no-unit independent Sale activation proof",()=>{
  it("keeps populated legacy Sale and exact replay unchanged",async()=>{
    expect((await billing.createSale(ctx(),legacyInput("1"))).subscriptionId).toBe(legacyId);
    expect((await db.prepare("SELECT count(*) n FROM service_unit_movements WHERE subscription_id=?").bind(legacyId).first<{n:number}>())?.n).toBe(1);
    const sale=await billing.createSale(ctx(),legacyInput("2"));
    expect(sale.purchasedUnits).toBe(24);
  });
  it("PAP-1351 keeps explicit sessions independent of compatibility units",async()=>{
    const input={...legacyInput("2"),idempotencyKeyHash:"d5".repeat(32),purchasedSessions:19};
    await expect(billing.createSale(ctx(),{...input,purchasedSessions:0})).rejects.toThrow("positive contractual count");
    const sale=await billing.createSale(ctx(),input);
    expect(sale.purchasedUnits).toBe(24);
    expect((await billing.createSale(ctx(),input)).subscriptionId).toBe(sale.subscriptionId);
    expect(await db.prepare("SELECT purchased_sessions,consumed_sessions,remaining_sessions FROM subscription_diary_usage WHERE id=?")
      .bind(sale.subscriptionId).first()).toMatchObject({purchased_sessions:19,consumed_sessions:0,remaining_sessions:19});
  });
  it("admits atomic exact contract, audit and receipt with zero unit writes and exact replay",async()=>{
    const c=candidate(),before=await counts();
    await db.batch(c.statements);
    const after=await counts();
    expect(after).toEqual(before.map((n,i)=>n+([0,1,2,4,5].includes(i)?1:0)));
    const row=await db.prepare("SELECT lifecycle,contractual_starts_on,contractual_ends_on FROM subscriptions WHERE id=?").bind(c.subscriptionId).first();
    expect(row).toMatchObject({lifecycle:"ACTIVE",contractual_starts_on:starts,contractual_ends_on:ends});
    expect((await db.prepare("SELECT count(*) n FROM service_unit_movements WHERE subscription_id=?").bind(c.subscriptionId).first<{n:number}>())?.n).toBe(0);
    const replay=await billing.createSale(ctx(),{...legacyInput("3"),idempotencyKeyHash:c.key,requestFingerprint:c.fingerprint});
    expect(replay).toMatchObject({subscriptionId:c.subscriptionId,purchasedUnits:null,saleContract:{cadence:2,termWeeks:12,plannedSessions:24},bill:{collectedAmountMinor:0}});
    expect(await counts()).toEqual(after);
  });
  it("PAP-1351 snapshots actual purchased sessions independently from schedule and replay",async()=>{
    const input={...legacyInput("c"),idempotencyKeyHash:"c5".repeat(32),purchasedSessions:19};
    for(const purchasedSessions of [0,-1,1.5,Number.MAX_SAFE_INTEGER+1]){
      await expect(billing.createContractualSale(ctx(),{...input,purchasedSessions})).rejects.toThrow("positive contractual count");
    }
    const sale=await billing.createContractualSale(ctx(),input);
    expect(sale).toMatchObject({purchasedUnits:null,saleContract:{plannedSessions:24}});
    expect(await billing.createContractualSale(ctx(),input)).toEqual(sale);
    expect(await db.prepare("SELECT purchased_sessions,lifecycle FROM subscriptions WHERE id=?")
      .bind(sale.subscriptionId).first()).toMatchObject({purchased_sessions:19,lifecycle:"ACTIVE"});
  });
  it("service candidate creates one independent Sale and replays without any new unit movement",async()=>{
    const input={...legacyInput("4"),itemDiscountMinor:100000,billDiscountMinor:100000};
    const before=await counts();
    const sale=await billing.createContractualSale(ctx(),input);
    expect(sale).toMatchObject({purchasedUnits:null,saleContract:{cadence:2,termWeeks:12,plannedSessions:24},bill:{grossAmountMinor:plan.listPriceMinor,netAmountMinor:plan.listPriceMinor-200000,collectedAmountMinor:0}});
    const after=await counts();
    expect(after.slice(0,4)).toEqual([before[0]!+1,before[1]!+1,before[2]!+1,before[3]]);
    expect(after[4]).toBe(before[4]!+3);
    expect(after[5]).toBe(before[5]!+1);
    expect(after[6]).toBe(before[6]);
    expect(await db.prepare("SELECT lifecycle,center_id,contractual_ends_on FROM subscriptions WHERE id=?").bind(sale.subscriptionId).first()).toMatchObject({lifecycle:"ACTIVE",center_id:center,contractual_ends_on:ends});
    expect((await db.prepare("SELECT count(*) n FROM enrollments WHERE subscription_id=?").bind(sale.subscriptionId).first<{n:number}>())?.n).toBe(0);
    expect(await billing.createContractualSale(ctx(),input)).toEqual(sale);
    await expect(billing.createContractualSale(ctx(),{...input,requestFingerprint:"e".repeat(64)})).rejects.toThrow("Idempotency key was reused");
    expect(await counts()).toEqual(after);
  });
  it("keeps exact legacy replay across the internal cutover",async()=>{
    const before=await counts();
    const old=await billing.createContractualSale(ctx(),legacyInput("1"));
    expect(old).toMatchObject({subscriptionId:legacyId,purchasedUnits:24});
    expect(await counts()).toEqual(before);
  });
  it("does not fabricate a date, allow deferred placement, or bypass commercial authority",async()=>{
    const before=await counts();
    await expect(billing.createContractualSale(ctx(),{...legacyInput("5"),contractualEndsOn:null})).rejects.toThrow("Contractual Sale requires");
    await expect(billing.createContractualSale(ctx(),{...legacyInput("6"),deferActivation:true})).rejects.toThrow("Contractual Sale requires");
    await expect(billing.createContractualSale(ctx(),{...legacyInput("7"),centerId:createCanonicalId<"center">()})).rejects.toBeDefined();
    await expect(billing.createContractualSale(ctx(),{...legacyInput("8"),payerParentUserId:createCanonicalId<"parent_user">()})).rejects.toBeDefined();
    expect(await counts()).toEqual(before);
  });
  it("rejects stale catalog CAS and rolls back the candidate Sale",async()=>{
    const before=await counts();
    let pending=true;
    const intercepted={prepare:db.prepare.bind(db),batch:async(statements:D1PreparedStatement[])=>{
      if(pending){pending=false;await db.prepare("UPDATE product_plans SET version=version+1 WHERE id=?").bind(plan.id).run();}
      return db.batch(statements);
    }} as unknown as D1Database;
    await expect(new BillingService(intercepted,clock).createContractualSale(ctx(),legacyInput("9"))).rejects.toThrow();
    expect(await counts()).toEqual(before);
  });
  it.each(["missing-audit","missing-receipt","wrong-center","wrong-student","wrong-path","wrong-plan","wrong-price","wrong-receipt","unit-claim","missing-end","duplicate-audit","void-bill"] as const)("rejects %s and rolls back every fact",async fault=>{
    const c=candidate(fault),before=await counts();
    await expect(db.batch(c.statements)).rejects.toThrow(/MEMBERSHIP_SUBSCRIPTION_ACTIVATION_PROOF_REQUIRED/);
    expect(await counts()).toEqual(before);
    expect(await db.prepare("SELECT id FROM bills WHERE id=?").bind(c.billId).first()).toBeNull();
    expect(await db.prepare("SELECT id FROM subscriptions WHERE id=?").bind(c.subscriptionId).first()).toBeNull();
  });
});

describe("PAP-2796 local-only historical ledger write fence",()=>{
  it("preserves exact populated rows and replay, rejects all four fresh movement types, and admits independent Sale",async()=>{
    const tables=["subscriptions","bills","bill_items","payment_transactions","service_unit_movements","specialty_unit_claims","audit_events","command_receipts","toppi_service_unit_movements"];
    const snapshot=()=>Promise.all(tables.map(async table=>(await db.prepare("SELECT * FROM "+table+" ORDER BY 1").all()).results));
    const schema=()=>db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND (tbl_name IN ('service_unit_movements','toppi_service_unit_movements','specialty_unit_claims') OR name='subscription_activate_guard') ORDER BY type,name").all();
    const session=(await new SessionService(db,undefined,clock).createStandalone(ctx(),{centerId:center,pathProgramId:path,localDate:"2026-10-02",windowStartsLocal:"18:00",windowEndsLocal:"19:00",createdByUserId:actor})).id;
    const oldSale=await billing.createContractualSale(ctx(),legacyInput("1"));
    const original=await snapshot(),originalSchema=(await schema()).results;
    const oldMovement=await db.prepare("SELECT id FROM service_unit_movements WHERE subscription_id=? AND movement_type='PURCHASED'").bind(legacyId).first<{id:string}>();
    expect(oldMovement?.id).toBeTruthy();
    await db.prepare(serviceUnitWriteFenceDraft).run();
    try{
      expect(await snapshot()).toEqual(original);
      expect(await billing.createContractualSale(ctx(),legacyInput("1"))).toEqual(oldSale);
      const movement=(type:string,id:string,delta:number,source:string|null=null,sessionId:string|null=null,reason:string|null=null)=>db.prepare("INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,source_subscription_id,session_id,reason_code,actor_user_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(createCanonicalId<"service_unit_movement">(),id,type,delta,source,sessionId,reason,actor,at);
      const draftId=createCanonicalId<"subscription">();
      const draft=db.prepare("INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,contractual_ends_on,weekly_session_commitment,created_at,updated_at,version) VALUES(?,?,?,'DRAFT',?,?,2,?,?,1)").bind(draftId,student,path,starts,ends,at,at);
      const successorId=createCanonicalId<"subscription">();
      const successor=db.prepare("INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,contractual_ends_on,weekly_session_commitment,predecessor_subscription_id,transition_kind,created_at,updated_at,version) VALUES(?,?,?,'DRAFT',?,?,2,?,'UPGRADE',?,?,1)").bind(successorId,student,path,starts,ends,legacyId,at,at);
      await expect(db.batch([draft,movement("PURCHASED",draftId,24)])).rejects.toThrow(/MEMBERSHIP_SERVICE_UNIT_WRITES_RETIRED/);
      await expect(db.batch([successor,movement("CARRY_IN",successorId,24,legacyId)])).rejects.toThrow(/MEMBERSHIP_SERVICE_UNIT_WRITES_RETIRED/);
      await expect(movement("SERVICE_GRANT",legacyId,1,null,null,"SERVICE_RECOVERY").run()).rejects.toThrow(/MEMBERSHIP_SERVICE_UNIT_WRITES_RETIRED/);
      await expect(movement("CONSUME",legacyId,-1,null,session).run()).rejects.toThrow(/MEMBERSHIP_SERVICE_UNIT_WRITES_RETIRED/);
      await expect(db.prepare("UPDATE service_unit_movements SET quantity_delta=25 WHERE id=?").bind(oldMovement!.id).run()).rejects.toThrow(/MEMBERSHIP_SERVICE_UNIT_HISTORY_IMMUTABLE/);
      await expect(db.prepare("DELETE FROM service_unit_movements WHERE id=?").bind(oldMovement!.id).run()).rejects.toThrow(/MEMBERSHIP_SERVICE_UNIT_HISTORY_IMMUTABLE/);
      await expect(billing.createSale(ctx(),legacyInput("a"))).rejects.toThrow("Legacy Service Unit writes are retired");
      expect(await snapshot()).toEqual(original);
      const fresh=await billing.createContractualSale(ctx(),legacyInput("b"));
      expect(fresh).toMatchObject({purchasedUnits:null,saleContract:{cadence:2,termWeeks:12,plannedSessions:24}});
      expect(await billing.createContractualSale(ctx(),legacyInput("b"))).toEqual(fresh);
      const after=await snapshot();
      for(const i of [3,4,5,8])expect(after[i]).toEqual(original[i]);
      expect((await db.prepare("SELECT lifecycle FROM subscriptions WHERE id=?").bind(fresh.subscriptionId).first())?.lifecycle).toBe("ACTIVE");
      expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
      expect((await schema()).results.filter((r:Record<string,unknown>)=>r.name!=="service_unit_retired_insert_guard")).toEqual(originalSchema);
    }finally{await db.prepare(serviceUnitWriteFenceRollbackDraft).run();}
    expect((await schema()).results).toEqual(originalSchema);
    expect((await db.prepare("SELECT * FROM service_unit_movements ORDER BY 1").all()).results).toEqual(original[4]);
    expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
    const resumed=await billing.createSale(ctx(),legacyInput("a"));
    expect(resumed.purchasedUnits).toBe(24);
  },120_000);
});

describe("PAP-1352 audited same-record contract end edit",()=>{
  it("preserves financial and placement truth, historical original Sale and exact replay across repeated date edits",async()=>{
    const key=()=>createCanonicalId().replace(/-/g,"").repeat(2);
    const saleInput={...legacyInput("d"),idempotencyKeyHash:key()};
    const sale=await billing.createContractualSale(ctx(),saleInput);
    const operator={...ctx(),actor:{actorType:"user" as const,actorId:actor,subject:"pap1352-local-operator"}};
    const current=()=>db.prepare("SELECT * FROM subscriptions WHERE id=?").bind(sale.subscriptionId).first<Record<string,unknown>>();
    const tables=["bills","bill_items","payment_transactions","service_unit_movements","enrollments","learning_path_diaries","session_participations","specialty_entitlements"];
    const snapshot=()=>Promise.all(tables.map(async table=>(await db.prepare("SELECT * FROM "+table+" ORDER BY 1").all()).results));
    const original=await current(),protectedBefore=await snapshot();
    const writer=new SubscriptionContractEndService(db,clock);
    const input={subscriptionId:sale.subscriptionId,centerId:center,expectedVersion:Number(original!.version),contractualEndsOn:"2027-01-15",reason:"Agreed contract extension",idempotencyKeyHash:key(),requestFingerprint:key()};
    const result=await writer.edit(operator,input);
    expect(result).toMatchObject({subscriptionId:sale.subscriptionId,centerId:center,previousContractualEndsOn:original!.contractual_ends_on,contractualEndsOn:input.contractualEndsOn,version:input.expectedVersion+1,editedAt:at});
    expect(await current()).toEqual({...original,contractual_ends_on:input.contractualEndsOn,version:result.version,updated_at:at});
    const auditRows=()=>db.prepare("SELECT actor_id,payload_json FROM audit_events WHERE subject_id=? AND action='membership.subscription_contractual_end_changed' ORDER BY id").bind(sale.subscriptionId).all<{actor_id:string;payload_json:string}>();
    const first=(await auditRows()).results;
    expect(first).toHaveLength(1);expect(first[0]?.actor_id).toBe(actor);expect(JSON.parse(first[0]!.payload_json)).toMatchObject({...result,reason:input.reason,previousVersion:input.expectedVersion});
    expect(await writer.edit(operator,input)).toEqual(result);
    const subsequent={...input,expectedVersion:result.version,contractualEndsOn:"2027-02-01",idempotencyKeyHash:key(),requestFingerprint:key()};
    const next=await writer.edit(operator,subsequent);
    expect(next.version).toBe(result.version+1);
    expect(await writer.edit(operator,input)).toEqual(result);
    expect((await auditRows()).results).toHaveLength(2);
    expect(await snapshot()).toEqual(protectedBefore);
    expect(await current()).toEqual({...original,contractual_ends_on:next.contractualEndsOn,version:next.version,updated_at:at});
    expect((await billing.createContractualSale(ctx(),saleInput)).saleContract).toEqual(sale.saleContract);
    const before=await counts();
    const fresh={...subsequent,expectedVersion:next.version,contractualEndsOn:"2027-03-01",idempotencyKeyHash:key(),requestFingerprint:key()};
    await expect(writer.edit(operator,{...fresh,centerId:createCanonicalId<"center">()})).rejects.toMatchObject({httpStatus:404});
    await expect(writer.edit(ctx(),fresh)).rejects.toMatchObject({httpStatus:403});
    await expect(writer.edit(operator,{...fresh,expectedVersion:result.version})).rejects.toMatchObject({httpStatus:409});
    await expect(writer.edit(operator,{...fresh,contractualEndsOn:"2027-02-30"})).rejects.toMatchObject({httpStatus:400});
    await expect(writer.edit(operator,{...fresh,contractualEndsOn:"2026-09-30"})).rejects.toMatchObject({httpStatus:400});
    await expect(writer.edit(operator,{...fresh,idempotencyKeyHash:input.idempotencyKeyHash})).rejects.toMatchObject({httpStatus:409});
    await expect(new SubscriptionContractEndService(db,()=>new Date("2027-02-02T00:00:00.000Z")).edit(operator,fresh)).rejects.toMatchObject({httpStatus:409});
    expect(await counts()).toEqual(before);
    expect(await snapshot()).toEqual(protectedBefore);
    expect((await auditRows()).results).toHaveLength(2);
    // Two different exact commands racing for one version: one succeeds, one stale.
    const competing={...fresh,contractualEndsOn:"2027-04-01",idempotencyKeyHash:key(),requestFingerprint:key()};
    const race=await Promise.allSettled([writer.edit(operator,fresh),writer.edit(operator,competing)]);
    expect(race.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    expect(race.filter(r=>r.status==="rejected")).toHaveLength(1);
    expect((await auditRows()).results).toHaveLength(3);
    expect(await snapshot()).toEqual(protectedBefore);
    expect((await current())?.version).toBe(next.version+1);
  },120_000);
});

describe("PAP-1351 / PAP-1352 Center-owned BO transport integration",()=>{
  it("uses exact durable Center/Path and the existing read/manage permissions, including replay",async()=>{
    const sale=await billing.createContractualSale(ctx(),{...legacyInput("e"),idempotencyKeyHash:createCanonicalId().replace(/-/g,"").repeat(2),contractualEndsOn:"2099-12-31"});
    const original=await db.prepare("SELECT version FROM subscriptions WHERE id=?").bind(sale.subscriptionId).first<{version:number}>();
    const operator={...ctx(),actor:{actorType:"user" as const,actorId:actor,subject:"pap1352-transport-operator"}};
    const principal={userId:actor} as AccessPrincipal;
    const authorizations:Array<{permission:string;resource:unknown}>=[];
    let deny:string|null=null;
    const access={authorizeSurface:(_principal:unknown,surface:string,resource:unknown)=>{expect(surface).toBe("BO");expect(resource).toEqual({centerId:center,pathId:path});return Promise.resolve();},
      authorize:(_principal:unknown,permission:string,resource:unknown)=>{authorizations.push({permission,resource});if(deny===permission)return Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Denied fixture",category:"forbidden",httpStatus:403}));return Promise.resolve();}} as unknown as AccessService;
    const call=(request:BoAccessRequest)=>dispatchLearnerLifecycleTransport(env,operator,access,principal,request);
    const read:BoAccessRequest={method:"GET",path:"subscriptions/"+sale.subscriptionId+"/diary-consumption",resource:{centerId:center}};
    const patch:BoAccessRequest={method:"PATCH",path:"subscriptions/"+sale.subscriptionId+"/contractual-end",resource:{centerId:center},idempotencyKey:createCanonicalId(),body:{contractualEndsOn:"2099-12-30",expectedVersion:original!.version,reason:"Transport integration fixture"}};
    const before=await counts();
    expect(await call(read)).toMatchObject({status:200,body:{data:{status:"AVAILABLE",subscriptionId:sale.subscriptionId,consumedSessions:0}}});
    expect(authorizations).toEqual([{permission:"membership.subscription.view",resource:{centerId:center,pathId:path}}]);
    authorizations.length=0;
    await expect(call({method:read.method,path:read.path})).rejects.toMatchObject({httpStatus:400});
    await expect(call({...read,path:"subscriptions/not-a-canonical-id/diary-consumption"})).rejects.toMatchObject({httpStatus:400});
    await expect(call({...read,resource:{centerId:createCanonicalId<"center">()}})).rejects.toMatchObject({httpStatus:404});
    await expect(call({...patch,resource:{centerId:center,pathId:createCanonicalId<"path_program">()}})).rejects.toMatchObject({httpStatus:404});
    expect(authorizations).toHaveLength(0);
    deny="membership.subscription.view";await expect(call(read)).rejects.toMatchObject({httpStatus:403});
    deny="membership.subscription.manage";await expect(call(patch)).rejects.toMatchObject({httpStatus:403});
    deny=null;
    await expect(call({method:"PATCH",path:patch.path,resource:{centerId:center},body:patch.body})).rejects.toMatchObject({httpStatus:400});
    await expect(call({...patch,body:{...(patch.body as Record<string,unknown>),purchasedUnits:1}})).rejects.toMatchObject({httpStatus:400});
    expect(await counts()).toEqual(before);
    authorizations.length=0;
    const response=await call(patch);
    expect(response).toMatchObject({status:200,body:{data:{subscriptionId:sale.subscriptionId,centerId:center,previousContractualEndsOn:"2099-12-31",contractualEndsOn:"2099-12-30",version:original!.version+1}}});
    expect(authorizations).toEqual([{permission:"membership.subscription.view",resource:{centerId:center,pathId:path}},{permission:"membership.subscription.manage",resource:{centerId:center,pathId:path}}]);
    const after=await counts();expect(after).toEqual(before.map((n,i)=>n+([4,5].includes(i)?1:0)));
    expect(await call(patch)).toEqual(response);
    const stateRequest:BoAccessRequest={method:"GET",path:patch.path,resource:{centerId:center}};
    expect(await call(stateRequest)).toMatchObject({status:200,body:{data:{subscriptionId:sale.subscriptionId,centerId:center,canEdit:true,version:original!.version+1,contractualEndsOn:"2099-12-30",history:[{previousContractualEndsOn:"2099-12-31",contractualEndsOn:"2099-12-30",actorLabel:"STAFF",reason:"Transport integration fixture"}],historyTruncated:false}}});
    deny="membership.subscription.manage";await expect(call(patch)).rejects.toMatchObject({httpStatus:403});
    expect(await call(stateRequest)).toMatchObject({status:200,body:{data:{canEdit:false,history:[{reason:null,previousContractualEndsOn:"2099-12-31",contractualEndsOn:"2099-12-30"}]}}});
    expect(await counts()).toEqual(after);
    deny="membership.subscription.view";await expect(call(stateRequest)).rejects.toMatchObject({httpStatus:403});
    deny=null;
    await db.batch([new AuditRepository(db).prepareAppend(createAuditEvent(operator,"membership.subscription_contractual_end_changed","subscription",sale.subscriptionId,{centerId:createCanonicalId<"center">(),subscriptionId:sale.subscriptionId,previousContractualEndsOn:"2099-12-31",contractualEndsOn:"2099-12-29",version:2,reason:"FOREIGN CENTER"},undefined,at))]);
    const readback=await call(stateRequest);
    expect(readback).toMatchObject({status:200,body:{data:{history:[{contractualEndsOn:"2099-12-30"}]}}});
    expect(JSON.stringify(readback)).not.toContain("FOREIGN CENTER");
    expect(JSON.stringify(readback)).not.toContain(actor);
    const expired=await new SubscriptionContractEndService(db,()=>new Date("2100-01-01T00:00:00Z")).read(operator,{subscriptionId:sale.subscriptionId,centerId:center},true);
    expect(expired.canEdit).toBe(false);
  },120_000);
});

describe("PAP-2794 composed BO Sale cutover",()=>{
 it("uses real schema guards and authenticated Sale, preserves exact pre-cutover replay and emits no new units",async()=>{
  const operator={...ctx(),actor:{actorType:"user" as const,actorId:actor,subject:"pap2794-composed-sale"}};
  const principal={userId:actor} as AccessPrincipal;
  let denied=false;
  const access={authorizeSurfaceEntry:(_principal:unknown,surface:string)=>{expect(surface).toBe("BO");return Promise.resolve();},
   authorize:(_principal:unknown,permission:string,scope:unknown)=>{expect(permission).toBe("billing.manage");expect(scope).toEqual({centerId:center,pathId:path});if(denied)return Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Fixture denied",category:"forbidden",httpStatus:403}));return Promise.resolve();}} as unknown as AccessService;
  const request:BoAccessRequest={method:"POST",path:"billing/sales",idempotencyKey:createCanonicalId(),body:{payerParentUserId:parent,studentProfileId:student,centerId:center,pathProgramId:path,productPlanId:plan.id,contractualStartsOn:starts,contractualEndsOn:ends}};
  const call=(input:BoAccessRequest)=>dispatchBillingTransport(env,operator,access,principal,input);
  expect(await readSubscriptionUnitWriteMode(db,"development")).toBe("LEGACY_COMPATIBILITY");
  const oldSale=await call(request);expect(oldSale).toMatchObject({status:201,body:{data:{purchasedUnits:24}}});
  // Exercise the actual migrated schema, then install the local-only Stage 2 marker.
  expect((await db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name IN ('participation_contractual_recurring_guard','participation_contractual_swap_guard')").first<{n:number}>())?.n).toBe(2);
  await db.prepare(serviceUnitWriteFenceDraft).run();
  try{
   expect(await readSubscriptionUnitWriteMode(db,"development")).toBe("RETIRED");
   const before=await counts();
   expect(await call(request)).toEqual(oldSale);
   expect(await counts()).toEqual(before);
   const fresh={...request,idempotencyKey:createCanonicalId()};
   denied=true;await expect(call(fresh)).rejects.toMatchObject({httpStatus:403});denied=false;
   expect(await counts()).toEqual(before);
   const created=await call(fresh);
   expect(created).toMatchObject({status:201,body:{data:{purchasedUnits:null,saleContract:{contractualStartsOn:starts,contractualEndsOn:ends}}}});
   const after=await counts();
   expect(after[0]).toBe(before[0]!+1);expect(after[1]).toBe(before[1]!+1);expect(after[2]).toBe(before[2]!+1);
   expect(after[3]).toBe(before[3]);expect(after[6]).toBe(before[6]);
   expect(await call(fresh)).toEqual(created);expect(await counts()).toEqual(after);
   // Mounted reads must follow the same durable cutover marker, without
   // deleting historical movements or widening the selected Center boundary.
   const oldId=(oldSale!.body as {data:{subscriptionId:string}}).data.subscriptionId;
   const newId=(created!.body as {data:{subscriptionId:string}}).data.subscriptionId;
   let denyRead=false;
   const readAccess={
    hasFounderCenterAuthority:()=>Promise.resolve(false),
    authorizeSurface:()=>Promise.resolve(),
    authorize:(_principal:unknown,permission:string)=>{expect(permission).toBe("membership.subscription.view");if(denyRead)return Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Fixture read denied",category:"forbidden",httpStatus:403}));return Promise.resolve();},
   } as unknown as AccessService;
   const read=(input:BoAccessRequest)=>dispatchLearnerLifecycleTransport(env,operator,readAccess,principal,input);
   const directory=await read({method:"GET",path:"subscriptions/center-directory",resource:{centerId:center}});
   expect(directory?.status).toBe(200);
   const rows=(directory!.body as {data:{items:{id:string;historicalBalance:number|null;effectiveAvailableUnits:number|null;contractualEndsOn:string|null}[]}}).data.items;
   expect(rows.find(row=>row.id===oldId)).toMatchObject({id:oldId,historicalBalance:null,effectiveAvailableUnits:null});
   expect(rows.find(row=>row.id===newId)).toMatchObject({id:newId,historicalBalance:null,effectiveAvailableUnits:null,contractualEndsOn:ends,diaryUsage:{purchasedSessions:null,consumedSessions:0,remainingSessions:null}});
   const detail:BoAccessRequest={method:"GET",path:"subscriptions/"+oldId+"/center-detail",resource:{centerId:center}};
   expect(await read(detail)).toMatchObject({status:200,body:{data:{id:oldId,effectiveAvailableUnits:null}}});
   await expect(read({...detail,resource:{centerId:createCanonicalId<"center">()}})).rejects.toMatchObject({httpStatus:404});
   denyRead=true;await expect(read(detail)).rejects.toMatchObject({httpStatus:403});denyRead=false;
   expect(await read({method:"GET",path:"subscriptions/"+oldId+"/summary",body:{localDate:starts}})).toMatchObject({
    status:200,body:{data:{historicalLedgerBalance:24,effectiveAvailableUnits:null,movements:[expect.objectContaining({movementType:"PURCHASED",quantity:24})]}},
   });
   expect(await counts()).toEqual(after);
  }finally{await db.prepare(serviceUnitWriteFenceRollbackDraft).run();}
 },120_000);
});
