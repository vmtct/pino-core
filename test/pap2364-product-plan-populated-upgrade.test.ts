/// <reference types="vite/client" />
import {applyD1Migrations,env} from "cloudflare:test";
import type {D1Migration} from "@cloudflare/vitest-pool-workers";
const e=env as Cloudflare.Env&{TEST_MIGRATIONS:D1Migration[];MIGRATION_REHEARSAL_DB:D1Database};
const migrationName="0209_product_plan_catalog.sql";
const candidate=e.TEST_MIGRATIONS.find(m=>m.name===migrationName);
if(!candidate)throw Error("Missing numbered Product Plan catalog migration");
const predecessorMigrations=e.TEST_MIGRATIONS.filter(m=>m.name!==migrationName);
import {canonicalParentFixtureStatements} from "./helpers/canonical-person-actor-fixtures";
import {beforeAll,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {PathProgramService} from "../src/modules/catalog/application/path-program-service";
import {StudentProfileService} from "../src/modules/identity/application/student-profile-service";
import {ProductPlanRelatedRead} from "../src/modules/billing/application/product-plan-related-read";
import {ErrorCode} from "../src/platform/errors/error-codes";
import {BillIssueService} from "../src/modules/billing/application/bill-issue-service";
import {BillDraftService} from "../src/modules/billing/application/bill-draft-service";
import {BillingService} from "../src/modules/billing/application/billing-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";

const db=e.MIGRATION_REHEARSAL_DB;
const clock=()=>new Date("2026-09-23T05:00:00.000Z");
const context=()=>createRequestContext("development");
const billing=new BillingService(db,clock);
const students=new StudentProfileService(db,clock);
const paths=new PathProgramService(db,clock);

let actorId:CanonicalId<"access_user">;
let centerId:CanonicalId<"center">; // PAP-1350 authorized Sale Center fixture
let parentId:CanonicalId<"parent_user">;
let otherParentId:CanonicalId<"parent_user">;
let studentId:CanonicalId<"student_profile">;
let pathId:CanonicalId<"path_program">;

beforeAll(async()=>{
  await applyD1Migrations(db,predecessorMigrations);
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
},120_000);


/** PAP-2396 — exact numbered upgrade of populated predecessor D1, no parent-table rebuild. */
it("preserves populated plan foreign keys and purchased economics while enabling duplicate current terms",async()=>{
  const original=await billing.listProductPlans();
  const plan=original.find(p=>p.cadence===2&&p.termWeeks===12)!;
  const input={centerId,payerParentUserId:parentId,studentProfileId:studentId,pathProgramId:pathId,
    productPlanId:plan.id,contractualStartsOn:"2026-10-01",createdByUserId:actorId,
    idempotencyKeyHash:"a".repeat(64),requestFingerprint:"b".repeat(64)};
  const sale=await billing.createSale(context(),input);
  // An actual unissued Draft line must keep its commercial snapshot across the upgrade.
  const draftSubscription=createCanonicalId<"subscription">(),draftAt=clock().toISOString();
  await db.prepare("INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,contractual_starts_on,contractual_ends_on,weekly_session_commitment,commercial_reference,product_plan_id,term_weeks,activation_requires_placement,center_id,created_at,updated_at,version) VALUES(?,?,?,'DRAFT',?,?,?,?,?,?,?,?,?,?,?,1)")
    .bind(draftSubscription,studentId,pathId,"2026-10-01","2026-10-01","2026-12-24",2,"qa-draft:"+draftSubscription,plan.id,12,1,centerId,draftAt,draftAt).run();
  const drafts=new BillDraftService(db,clock);
  const draft=await drafts.create(context(),{centerId,payerParentUserId:parentId,billDiscountMinor:10000,dueOn:"2026-10-01",note:"QA populated upgrade",actorUserId:actorId,idempotencyKeyHash:"1".repeat(64),requestFingerprint:"2".repeat(64)});
  await drafts.addLine(context(),draft.id,centerId,{subscriptionId:draftSubscription,expectedVersion:draft.version,unitPriceMinor:plan.listPriceMinor,discountAmountMinor:100000,descriptionSnapshot:"Original 12-week contract",actorUserId:actorId,idempotencyKeyHash:"3".repeat(64),requestFingerprint:"4".repeat(64)});
  const tables=["subscriptions","bills","bill_items","service_unit_movements","bill_drafts","bill_draft_items","audit_events","command_receipts"];
  expect((await db.prepare("SELECT COUNT(*) AS n FROM bill_draft_items").first<{n:number}>())?.n).toBe(1);
  const snapshot=()=>Promise.all(tables.map(async t=>(await db.prepare("SELECT * FROM "+t+" ORDER BY 1").all()).results));
  const before=await snapshot();
  await applyD1Migrations(db,[candidate]);
  expect(await billing.listProductPlans()).toEqual(original);
  expect(await snapshot()).toEqual(before);
  expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
  await db.prepare("UPDATE product_plans SET cadence=3,term_weeks=24,display_name='QA duplicate',updated_by_user_id=?,version=version+1 WHERE id=?").bind(actorId,plan.id).run();
  expect(await billing.getProductPlan(plan.id)).toMatchObject({id:plan.id,cadence:3,termWeeks:24,purchasedUnits:72});
  expect((await db.prepare("SELECT COUNT(*) n FROM product_plans WHERE cadence=3 AND term_weeks=24").first<{n:number}>())?.n).toBe(2);
  await expect(db.prepare("UPDATE product_plans SET cadence=7 WHERE id=?").bind(plan.id).run()).rejects.toThrow();
  await expect(db.prepare("UPDATE product_plans SET term_weeks=13 WHERE id=?").bind(plan.id).run()).rejects.toThrow();
  await expect(db.prepare("UPDATE product_plans SET seed_cadence=5 WHERE id=?").bind(plan.id).run()).rejects.toThrow(/IDENTITY_IMMUTABLE/);
  await expect(db.prepare("UPDATE product_plans SET currency='USD' WHERE id=?").bind(plan.id).run()).rejects.toThrow(/IDENTITY_IMMUTABLE/);
  await expect(db.prepare("DELETE FROM product_plans WHERE id=?").bind(plan.id).run()).rejects.toThrow(/HISTORY_IMMUTABLE/);
  expect(await snapshot()).toEqual(before);
  const replay=await billing.createSale(context(),input);
  expect(replay.subscriptionId).toBe(sale.subscriptionId);
  expect(replay.purchasedUnits).toBe(24);
  expect(replay.contractualEndsOn).toBe("2026-12-24");
  expect(await snapshot()).toEqual(before);
  const newSale=await billing.createSale(context(),{...input,idempotencyKeyHash:"c".repeat(64),requestFingerprint:"d".repeat(64)});
  expect(newSale).toMatchObject({purchasedUnits:72,contractualEndsOn:"2027-03-18"});
  // Race after sale preflight, with unchanged price: neither version-only nor terms
  // changes may commit any bill, subscription, movement, audit or receipt.
  const beforeRace=await snapshot();
  for(const [sql,key] of [
    ["UPDATE product_plans SET version=version+1 WHERE id=?","e"],
    ["UPDATE product_plans SET cadence=4,term_weeks=48,version=version+1 WHERE id=?","f"]
  ] as const){
    let pending=true;
    const intercepted={prepare:db.prepare.bind(db),batch:async(statements:D1PreparedStatement[])=>{
      if(pending){pending=false;await db.prepare(sql).bind(plan.id).run();}
      return db.batch(statements);
    }} as unknown as D1Database;
    const raced=new BillingService(intercepted,clock);
    await expect(raced.createSale(context(),{...input,idempotencyKeyHash:key.repeat(64),requestFingerprint:key.repeat(64)}))
      .rejects.toMatchObject({code:ErrorCode.BillingProductPlanUnavailable});
    expect(await snapshot()).toEqual(beforeRace);
  }
  const actorContext={...context(),actor:{actorType:"user" as const,actorId,subject:"synthetic-catalog-founder"}};
  const target=(await billing.getProductPlan(plan.id))!;
  const changed=await billing.updateProductPlanCatalog(actorContext,plan.id,target.version,{displayName:"  Independent plan  ",cadence:2,termWeeks:24});
  expect(changed).toMatchObject({displayName:"Independent plan",cadence:2,termWeeks:24,updatedByUserId:actorId,createdByUserId:null,version:target.version+1});
  const auditAfter=(await db.prepare("SELECT actor_id,payload_json FROM audit_events WHERE subject_id=? AND action='billing.product_plan_updated' ORDER BY id").bind(plan.id).all<{actor_id:string;payload_json:string}>()).results;
  expect(auditAfter).toHaveLength(1);
  expect(auditAfter[0]?.actor_id).toBe(actorId);
  expect(JSON.parse(auditAfter[0]!.payload_json)).toMatchObject({previous:{displayName:"QA duplicate",version:target.version},next:{displayName:"Independent plan",cadence:2,termWeeks:24,version:changed.version}});
  const next=await billing.updateProductPlanCatalog(actorContext,plan.id,changed.version,{cadence:1});
  expect(next.displayName).toBe("Independent plan");
  const beforeInvalid=await snapshot();
  for(const patch of [{cadence:7},{termWeeks:13},{displayName:" "},{badge:"ENTRY" as const}]){
    await expect(billing.updateProductPlanCatalog(actorContext,plan.id,next.version,patch)).rejects.toThrow();
  }
  await expect(billing.updateProductPlanCatalog(actorContext,plan.id,changed.version,{cadence:2})).rejects.toMatchObject({code:ErrorCode.BillingStaleVersion});
  await expect(billing.updateProductPlanCatalog(context(),plan.id,next.version,{cadence:2})).rejects.toMatchObject({code:ErrorCode.AccessPermissionDenied});
  expect(await snapshot()).toEqual(beforeInvalid);
  expect(await billing.getProductPlan(plan.id)).toEqual(next);
  const read=new ProductPlanRelatedRead(db);
  const related=await read.subscriptions(plan.id,{after:null,limit:2});
  expect(related?.items).toHaveLength(2);
  expect(related?.nextAfter).not.toBeNull();
  const second=await read.subscriptions(plan.id,{after:related?.nextAfter??null,limit:1});
  const items=[...(related?.items??[]),...(second?.items??[])];
  expect(items.map(x=>x.id).sort()).toEqual([sale.subscriptionId,newSale.subscriptionId,draftSubscription].sort());
  expect(items.find(x=>x.id===sale.subscriptionId)).toMatchObject({centerId,studentProfileId:studentId,contractualEndsOn:"2026-12-24",updatedByUserId:null});
  expect(items.find(x=>x.id===newSale.subscriptionId)?.contractualEndsOn).toBe("2027-03-18");
  const unrelated=original.find(x=>x.id!==plan.id)!;
  expect(await read.subscriptions(unrelated.id,{after:null,limit:25})).toEqual({items:[],nextAfter:null});
  await expect(read.subscriptions(unrelated.id,{after:sale.subscriptionId,limit:25})).rejects.toMatchObject({httpStatus:400});
  const history=await read.history(plan.id,{after:null,limit:1});
  expect(history?.items).toHaveLength(1);
  expect(history?.items[0]).toMatchObject({actorId,action:"billing.product_plan_updated",next:{displayName:"Independent plan",cadence:1}});
  expect(history?.items[0]).not.toHaveProperty("payloadJson");
  expect(history?.nextAfter).not.toBeNull();
  expect((await read.history(plan.id,{after:history?.nextAfter??null,limit:1}))?.items).toHaveLength(1);
  expect(await snapshot()).toEqual(beforeInvalid);
  // Another CAS writer wins after preflight but before the original atomic batch.
  let pendingUpdate=true;
  const racedDb={prepare:db.prepare.bind(db),batch:async(statements:D1PreparedStatement[])=>{
    if(pendingUpdate){pendingUpdate=false;await billing.updateProductPlanCatalog(actorContext,plan.id,next.version,{displayName:"Concurrent winner",listPriceMinor:plan.listPriceMinor+123000});}
    return db.batch(statements);
  }} as unknown as D1Database;
  const racedCatalog=new BillingService(racedDb,clock);
  await expect(racedCatalog.updateProductPlanCatalog(actorContext,plan.id,next.version,{displayName:"Stale loser"})).rejects.toMatchObject({code:ErrorCode.BillingStaleVersion});
  expect(await billing.getProductPlan(plan.id)).toMatchObject({displayName:"Concurrent winner",version:next.version+1});
  const lastHistory=await read.history(plan.id,{after:null,limit:100});
  expect(lastHistory?.items).toHaveLength(3);
  expect(lastHistory?.items[0]).toMatchObject({next:{displayName:"Concurrent winner",version:next.version+1}});
  expect(lastHistory?.items.some(x=>x.next?.displayName==="Stale loser")).toBe(false);
  const final=await snapshot();
  for(let i=0;i<tables.length;i++)if(tables[i]!=="audit_events")expect(final[i]).toEqual(beforeInvalid[i]);
  // Issue the exact pre-upgrade Draft at its saved price, not the edited catalog.
  const savedDraft=await drafts.getByCenter(draft.id,centerId);
  const issueInput={draftId:draft.id,centerId,expectedVersion:savedDraft.version,actorUserId:actorId,idempotencyKeyHash:"5".repeat(64),requestFingerprint:"6".repeat(64)};
  const issuer=new BillIssueService(db,clock);
  expect((await billing.getProductPlan(plan.id))?.listPriceMinor).toBe(plan.listPriceMinor+123000);
  const issued=await issuer.issue(actorContext,issueInput);
  expect(issued.draft).toMatchObject({status:"ISSUED",issuedBillId:issued.bill.bill.id});
  expect(issued.bill.items).toMatchObject([{subscriptionId:draftSubscription,productPlanId:plan.id,unitPriceMinor:plan.listPriceMinor,discountAmountMinor:100000,descriptionSnapshot:"Original 12-week contract"}]);
  expect(issued.bill.netAmountMinor).toBe(plan.listPriceMinor-110000);
  const afterIssue=await snapshot();
  expect(afterIssue[0]).toEqual(final[0]);
  expect(afterIssue[3]).toEqual(final[3]);
  expect((await issuer.issue(actorContext,issueInput)).bill.bill.id).toBe(issued.bill.bill.id);
  expect(await snapshot()).toEqual(afterIssue);
  expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
},120_000);

it("rehearses exact numbered SQL in the fresh default migration chain and repeat is a no-op",async()=>{
  const fresh=e.DB;
  const svc=new BillingService(fresh,clock);
  const original=await svc.listProductPlans();
  expect(original).toHaveLength(18);
  expect(original.find(p=>p.cadence===2&&p.termWeeks===12)).toMatchObject({purchasedUnits:24,listPriceMinor:3900000});
  await applyD1Migrations(fresh,e.TEST_MIGRATIONS);
  expect(await svc.listProductPlans()).toEqual(original);
  expect((await fresh.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
  const indexes=(await fresh.prepare("PRAGMA index_list('subscriptions')").all<{name:string}>()).results;
  expect(indexes.some(i=>i.name==="idx_subscriptions_product_plan_relation")).toBe(true);
  await applyD1Migrations(fresh,[candidate]);
  expect(await svc.listProductPlans()).toEqual(original);
},120_000);
