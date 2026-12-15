import "./helpers/enable-legacy-person-actor-fixture-views";
import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {PathProgramService} from "../src/modules/catalog/application/path-program-service";
import {SpecialtyCatalogService} from "../src/modules/catalog/application/specialty-catalog-service";
import {SessionService} from "../src/modules/delivery/application/session-service";
import {StudentProfileService} from "../src/modules/identity/application/student-profile-service";
import {SpecialtyFoundationService} from "../src/modules/membership/application/specialty-foundation-service";
import {CommercialOverlayService} from "../src/modules/membership/application/commercial-overlay-service";
import {SubscriptionService} from "../src/modules/membership/application/subscription-service";
import {ErrorCode} from "../src/platform/errors/error-codes";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";

const db=env.DB;
const now="2026-09-30T05:00:00.000Z";
const clock=()=>new Date(now);
const context=()=>createRequestContext("development");
const students=new StudentProfileService(db,clock);
const paths=new PathProgramService(db,clock);
const specialties=new SpecialtyCatalogService(db,clock);
const subscriptions=new SubscriptionService(db,clock);
const sessions=new SessionService(db,undefined,clock);
const foundation=new SpecialtyFoundationService(db,clock);
const overlays=new CommercialOverlayService(db,clock);

let actor:CanonicalId<"access_user">;
let parent:CanonicalId<"parent_user">;
let student:CanonicalId<"student_profile">;
let pathId:CanonicalId<"path_program">;
let moduleId:CanonicalId<"specialty_module">;
let center:CanonicalId<"center">;

beforeAll(async()=>{  const at="2026-01-01T00:00:00.000Z";
  actor=createCanonicalId<"access_user">();
  parent=createCanonicalId<"parent_user">();
  center=createCanonicalId<"center">();
  await db.batch([
    db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actor,at,at),
    db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,'Specialty Parent','ACTIVE',?,?,1)").bind(parent,at,at),
    db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(center,"specialty-v1","Specialty V1",at,at),
  ]);
  student=(await students.create(context(),{displayName:"Specialty Learner",birthYear:2018,birthMonth:null,birthDay:null,birthPrecision:"YEAR_ONLY"})).id;
  pathId=(await paths.create(context(),{code:"specialty-v1-path",displayName:"Specialty V1 Path"})).id;
  const family=await specialties.createFamily(context(),{pathProgramId:pathId,code:"ghibli",displayName:"Ghibli Piano"});
  moduleId=(await specialties.createModule(context(),{familyId:family.id,code:"ghibli-l1",displayName:"Level 1",level:1})).id;
  await db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'PARENT',1,'ACTIVE',?,?,?,1)")
    .bind(createCanonicalId<"guardian_relationship">(),student,parent,at,at,at).run();
});

describe("Specialty Foundation V1 catalog and permissive policy",()=>{
  it("keeps archived Path definitions editable while sales stay closed and existing effect facts settle",async()=>{
    const path=await paths.create(context(),{code:"specialty-archive-boundary",displayName:"Specialty Archive Boundary"});
    const family=await specialties.createFamily(context(),{pathProgramId:path.id,code:"archive-family",displayName:"Archive Family"});
    const module=await specialties.createModule(context(),{familyId:family.id,code:"archive-module",displayName:"Archive Module",level:1});
    const offer=await foundation.createOffer(context(),{
      specialtyModuleId:module.id,offerCode:"archive-offer",offerMode:"STANDALONE",
      listPriceMinor:100000,currency:"VND",nominalUnits:1,createdByUserId:actor,
    });
    const physicalReward=await foundation.createRewardDefinition(context(),{
      specialtyModuleId:module.id,rewardCode:"archive-physical",rewardKind:"PHYSICAL",displayName:"Archive Physical",createdByUserId:actor,
    });
    const relic=await foundation.createRelic(context(),{relicKey:"archive-relic",displayName:"Archive Relic",createdByUserId:actor});
    const relicReward=await foundation.createRewardDefinition(context(),{
      specialtyModuleId:module.id,rewardCode:"archive-relic",rewardKind:"PINORIA_RELIC",displayName:"Archive Relic",
      pinoriaRelicId:relic.id,createdByUserId:actor,
    });
    expect(await foundation.catalog(path.id)).toMatchObject({
      families:[{id:family.id}],modules:[{id:module.id}],offers:[{id:offer.id}],rewards:[{id:physicalReward.id},{id:relicReward.id}],
    });

    const purchase=await foundation.purchase(context(),purchaseInput("archive-boundary",offer.id,null));
    const entitlementRow=await db.prepare("SELECT id FROM specialty_entitlements WHERE student_profile_id=? AND specialty_module_id=? AND revoked_at IS NULL").bind(student,module.id).first<{id:string}>();
    expect(entitlementRow?.id).toBeTruthy();
    const entitlementId=entitlementRow!.id as CanonicalId<"specialty_entitlement">;
    const staleEntitlementRevoke=db.prepare("UPDATE specialty_entitlements SET revoked_by_user_id=?,revoked_at=?,revoke_reason=? WHERE id=? AND revoked_at IS NULL").bind(actor,now,"stale revoke",entitlementId);
    const claimSession=await session("2026-11-06",path.id);

    await paths.update(context(),path.id,{code:path.code,displayName:path.displayName,status:"ARCHIVED",expectedVersion:path.version});

    expect(await specialties.getFamily(family.id)).toMatchObject({status:"ACTIVE"});
    expect(await specialties.getModule(module.id)).toMatchObject({status:"ACTIVE"});
    expect(await foundation.catalog(path.id)).toMatchObject({
      families:[{id:family.id}],modules:[{id:module.id}],offers:[{id:offer.id}],rewards:[{id:physicalReward.id},{id:relicReward.id}],
    });
    const globalCatalog=await foundation.catalog();
    expect(globalCatalog.families.some(item=>item.id===family.id)).toBe(false);
    expect(globalCatalog.modules.some(item=>item.id===module.id)).toBe(false);

    // Definition/configuration stays editable after Path archive; commercial/right issuance stays fenced.
    const staleFamilyId=createCanonicalId<"specialty_family">();
    const directRelicId=createCanonicalId<"pinoria_relic">();
    await expect(db.batch([
      db.prepare("INSERT INTO pinoria_relics(id,relic_key,display_name,metadata_json,status,created_at,updated_at,version) VALUES(?,?,?,'{}','ACTIVE',?,?,1)").bind(directRelicId,"archive-definition-relic","Definition marker",now,now),
      db.prepare("INSERT INTO specialty_families(id,path_program_id,code,display_name,sort_order,status,created_at,updated_at,version) VALUES(?,?,?,?,0,'ACTIVE',?,?,1)").bind(staleFamilyId,path.id,"archive-direct-family","Direct definition",now,now),
    ])).resolves.toHaveLength(2);
    expect(await db.prepare("SELECT id FROM pinoria_relics WHERE id=?").bind(directRelicId).first()).not.toBeNull();
    await expect(staleEntitlementRevoke.run()).rejects.toThrow("SPECIALTY_PATH_ARCHIVED");
    expect((await overlays.getSpecialtyEntitlement(entitlementId))?.revokedAt).toBeNull();
    await expect(overlays.revokeSpecialtyEntitlement(context(),entitlementId,{revokedByUserId:actor,reason:"Blocked after archive"}))
      .rejects.toMatchObject({code:ErrorCode.Conflict,message:"Archived Path cannot mutate Specialty descendants"});

    const updatedFamily=await specialties.updateFamily(context(),family.id,{code:family.code,displayName:"Archive Family Edited",sortOrder:family.sortOrder,status:"ACTIVE",expectedVersion:family.version});
    const updatedModule=await specialties.updateModule(context(),module.id,{familyId:family.id,code:module.code,displayName:"Archive Module Edited",level:module.level,sortOrder:module.sortOrder,status:"ACTIVE",expectedVersion:module.version});
    await specialties.setPrerequisites(context(),module.id,[]);
    const addedFamily=await specialties.createFamily(context(),{pathProgramId:path.id,code:"after-archive-family",displayName:"Added Later"});
    const addedModule=await specialties.createModule(context(),{familyId:addedFamily.id,code:"after-archive-module",displayName:"Added Later",level:2});
    const updatedOffer=await foundation.updateOffer(context(),offer.id,{listPriceMinor:110000,currency:"VND",nominalUnits:2,enabled:true,expectedVersion:offer.version,updatedByUserId:actor});
    const addedOffer=await foundation.createOffer(context(),{specialtyModuleId:addedModule.id,offerCode:"after-archive",offerMode:"STANDALONE",listPriceMinor:120000,currency:"VND",nominalUnits:2,createdByUserId:actor});
    const addedReward=await foundation.createRewardDefinition(context(),{specialtyModuleId:addedModule.id,rewardCode:"after-archive-reward",rewardKind:"PHYSICAL",displayName:"Archive Reward",createdByUserId:actor});
    expect(updatedFamily.displayName).toBe("Archive Family Edited");
    expect(updatedModule.displayName).toBe("Archive Module Edited");
    expect(updatedOffer.listPriceMinor).toBe(110000);
    expect(addedOffer.specialtyModuleId).toBe(addedModule.id);
    expect(addedReward.specialtyModuleId).toBe(addedModule.id);
    const refreshedCatalog=await foundation.catalog(path.id);
    expect(refreshedCatalog.families.map(item=>item.id)).toEqual(expect.arrayContaining([family.id,addedFamily.id,staleFamilyId]));
    expect(refreshedCatalog.modules.map(item=>item.id)).toEqual(expect.arrayContaining([module.id,addedModule.id]));
    expect(refreshedCatalog.offers.map(item=>item.id)).toEqual(expect.arrayContaining([offer.id,addedOffer.id]));
    expect(refreshedCatalog.rewards.map(item=>item.id)).toEqual(expect.arrayContaining([physicalReward.id,relicReward.id,addedReward.id]));

    // Path archive is decoupled, but local definition lifecycle integrity remains enforced.
    const archivedModule=await specialties.updateModule(context(),addedModule.id,{familyId:addedFamily.id,code:addedModule.code,displayName:addedModule.displayName,level:addedModule.level,sortOrder:addedModule.sortOrder,status:"ARCHIVED",expectedVersion:addedModule.version});
    await expect(foundation.createOffer(context(),{specialtyModuleId:archivedModule.id,offerCode:"archived-module-offer",offerMode:"STANDALONE",listPriceMinor:120000,currency:"VND",nominalUnits:1,createdByUserId:actor}))
      .rejects.toMatchObject({code:ErrorCode.Conflict,message:"Specialty Module is not active"});
    await expect(foundation.createRewardDefinition(context(),{specialtyModuleId:archivedModule.id,rewardCode:"archived-module-reward",rewardKind:"PHYSICAL",displayName:"Blocked Reward",createdByUserId:actor}))
      .rejects.toMatchObject({code:ErrorCode.Conflict,message:"Specialty Module is not active"});
    await db.prepare("UPDATE pinoria_relics SET status='ARCHIVED',updated_at=?,version=version+1 WHERE id=?").bind(now,directRelicId).run();
    await expect(foundation.createRewardDefinition(context(),{specialtyModuleId:module.id,rewardCode:"archived-relic-reward",rewardKind:"PINORIA_RELIC",displayName:"Blocked Relic Reward",pinoriaRelicId:directRelicId,createdByUserId:actor}))
      .rejects.toMatchObject({code:ErrorCode.Conflict,message:"Pinoria Relic is not active"});

    await expect(foundation.evaluatePurchase({studentProfileId:student,offerId:offer.id,centerId:center,effectiveAt:now}))
      .rejects.toThrow("Specialty Module is not active");

    const archiveTriggerRows=(await db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE '%_active_path_%' ORDER BY name").all<{name:string}>()).results.map(row=>row.name);
    expect(archiveTriggerRows).not.toEqual(expect.arrayContaining([
      "specialty_family_active_path_insert","specialty_family_active_path_update",
      "specialty_module_active_path_insert","specialty_module_active_path_update",
      "specialty_prerequisite_active_path_insert","specialty_prerequisite_active_path_delete",
      "specialty_offer_active_path_insert","specialty_offer_active_path_update",
      "specialty_reward_active_path_insert","specialty_reward_active_path_update",
      "specialty_claim_active_path_insert","specialty_completion_active_path_insert",
      "specialty_physical_reward_active_path_insert","specialty_physical_reward_active_path_update",
      "pinoria_student_relic_active_path_insert",
    ]));
    expect(archiveTriggerRows).toEqual(expect.arrayContaining([
      "specialty_purchase_active_path_insert","specialty_entitlement_active_path_insert",
      "specialty_entitlement_active_path_update",
    ]));

    // Existing purchased/allocation truth keeps settling against local FACT physics after archive.
    const claim=await foundation.claim(context(),purchase.allocation.id,claimInput("archive-boundary",claimSession));
    expect(claim).toMatchObject({allocationId:purchase.allocation.id,sessionId:claimSession,quantity:1});
    const completed=await foundation.complete(context(),purchase.allocation.id,completionInput("archive-boundary"));
    expect(completed.completion.allocationId).toBe(purchase.allocation.id);
    expect(completed.physicalRewards).toHaveLength(1);
    expect(completed.physicalRewards[0]).toMatchObject({rewardDefinitionId:physicalReward.id,status:"PENDING"});
    expect(completed.pinoriaRelics).toHaveLength(1);
    expect(completed.pinoriaRelics[0]).toMatchObject({reward_definition_id:relicReward.id,pinoria_relic_id:relic.id});
    const fulfilled=await foundation.fulfillPhysicalReward(context(),completed.physicalRewards[0]!.id,{fulfilledByUserId:actor});
    expect(fulfilled).toMatchObject({status:"FULFILLED",rewardDefinitionId:physicalReward.id});

    // Local FACT guards still prevent replay/over-consumption and preserve exact completion identity.
    const replayed=await foundation.claim(context(),purchase.allocation.id,claimInput("archive-boundary",claimSession));
    expect(replayed.id).toBe(claim.id);
    await expect(foundation.claim(context(),purchase.allocation.id,claimInput("archive-boundary-second",claimSession)))
      .rejects.toMatchObject({code:ErrorCode.Conflict});
    const replayedCompletion=await foundation.complete(context(),purchase.allocation.id,completionInput("archive-boundary"));
    expect(replayedCompletion.completion.id).toBe(completed.completion.id);
  });

  it("SPF-001/002 keeps offer economics configurable and defaults to permissive purchase",async()=>{
    const offer=await foundation.createOffer(context(),{
      specialtyModuleId:moduleId,offerCode:"upgrade-8",offerMode:"UPGRADE",
      listPriceMinor:690000,currency:"VND",nominalUnits:8,createdByUserId:actor,
    });
    expect(offer).toMatchObject({offerMode:"UPGRADE",listPriceMinor:690000,nominalUnits:8,enabled:true});
    const subscription=await subscriptions.createAndActivate(context(),subscriptionInput("permissive",2));
    const decision=await foundation.evaluatePurchase({
      studentProfileId:student,offerId:offer.id,sourceSubscriptionId:subscription.id,centerId:center,effectiveAt:now,
    });
    expect(decision).toMatchObject({allowed:true,reasons:[],policySource:"BUILTIN_PERMISSIVE_V1",sourceAvailableUnits:2});
  });  it("lets an effective Policy Center override tighten purchase without schema changes",async()=>{
    const offer=await foundation.createOffer(context(),{
      specialtyModuleId:moduleId,offerCode:"strict-8",offerMode:"UPGRADE",
      listPriceMinor:790000,currency:"VND",nominalUnits:8,createdByUserId:actor,
    });
    const subscription=await subscriptions.createAndActivate(context(),subscriptionInput("strict",2));
    await seedPolicy("purchase.v1",{
      allowPurchase:true,
      requireSourceSubscriptionModes:["UPGRADE"],
      requireActiveSourceSubscription:true,
      requireSufficientSourceUnits:true,
    });
    const decision=await foundation.evaluatePurchase({
      studentProfileId:student,offerId:offer.id,sourceSubscriptionId:subscription.id,centerId:center,effectiveAt:now,
    });
    expect(decision.allowed).toBe(false);
    expect(decision.reasons).toContain("SOURCE_SUBSCRIPTION_UNITS_INSUFFICIENT");
    expect(decision.policySource).toBe("POLICY_CENTER");
  });
});

describe("Specialty Foundation V1 commercial, claims and rewards",()=>{
  it("SPF-003 upgrade snapshots purchase without adding regular Service Units",async()=>{
    const offer=await foundation.createOffer(context(),{
      specialtyModuleId:moduleId,offerCode:"upgrade-commercial",offerMode:"UPGRADE",
      listPriceMinor:690000,currency:"VND",nominalUnits:8,createdByUserId:actor,
    });
    const subscription=await subscriptions.createAndActivate(context(),subscriptionInput("upgrade-commercial",10));
    const before=await subscriptions.historicalBalance(subscription.id);
    const result=await foundation.purchase(context(),purchaseInput("upgrade-commercial",offer.id,subscription.id));
    expect(result.purchase).toMatchObject({offerMode:"UPGRADE",priceMinor:690000,nominalUnits:8,sourceSubscriptionId:subscription.id});
    expect(result.allocation).toMatchObject({allocatedUnits:8,sourceSubscriptionId:subscription.id});
    expect(result.bill).toMatchObject({grossAmountMinor:690000,netAmountMinor:690000});
    expect(result.bill.specialtyItems).toHaveLength(1);
    expect(await subscriptions.historicalBalance(subscription.id)).toBe(before);
    const entitlement=await db.prepare("SELECT source_type,source_subscription_id FROM specialty_entitlements WHERE student_profile_id=? AND specialty_module_id=? AND revoked_at IS NULL").bind(student,moduleId).first<{source_type:string;source_subscription_id:string|null}>();
    expect(entitlement).toEqual({source_type:"PURCHASED",source_subscription_id:subscription.id});
  });  it("SPF-004 standalone creates an independent allocation and entitlement",async()=>{
    const offer=await foundation.createOffer(context(),{
      specialtyModuleId:moduleId,offerCode:"standalone",offerMode:"STANDALONE",
      listPriceMinor:2290000,currency:"VND",nominalUnits:8,createdByUserId:actor,
    });
    const result=await foundation.purchase(context(),purchaseInput("standalone",offer.id,null));
    expect(result.purchase).toMatchObject({offerMode:"STANDALONE",priceMinor:2290000,sourceSubscriptionId:null});
    expect(result.allocation).toMatchObject({allocatedUnits:8,sourceSubscriptionId:null});
    expect(result.bill.specialtyItems[0]).toMatchObject({unitPriceMinor:2290000});
  });

  it("SPF-005/006 claims non-consecutive sessions and only UPGRADE consumes regular units",async()=>{
    const upgradeOffer=await foundation.createOffer(context(),{
      specialtyModuleId:moduleId,offerCode:"claim-upgrade",offerMode:"UPGRADE",
      listPriceMinor:690000,currency:"VND",nominalUnits:8,createdByUserId:actor,
    });
    const standaloneOffer=await foundation.createOffer(context(),{
      specialtyModuleId:moduleId,offerCode:"claim-standalone",offerMode:"STANDALONE",
      listPriceMinor:2290000,currency:"VND",nominalUnits:8,createdByUserId:actor,
    });
    const subscription=await subscriptions.createAndActivate(context(),subscriptionInput("claim-upgrade",10));
    const upgrade=await foundation.purchase(context(),purchaseInput("claim-upgrade",upgradeOffer.id,subscription.id));
    const standalone=await foundation.purchase(context(),purchaseInput("claim-standalone",standaloneOffer.id,null));
    const first=await session("2026-10-02"),middle=await session("2026-10-09"),second=await session("2026-10-16");
    const otherCenter=createCanonicalId<"center">();
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
      .bind(otherCenter,"specialty-other-center","Specialty Other Center",now,now).run();
    await expect(foundation.claim(context(),upgrade.allocation.id,{...claimInput("wrong-center",first),centerId:otherCenter}))
      .rejects.toThrow("Specialty claim Center does not match Session Center");
    const before=await subscriptions.historicalBalance(subscription.id);
    const claimA=await foundation.claim(context(),upgrade.allocation.id,claimInput("upgrade-a",first));
    await subscriptions.consumeForSession(context(),subscription.id,middle,actor);
    const claimB=await foundation.claim(context(),upgrade.allocation.id,claimInput("upgrade-b",second));
    expect(claimA.sourceServiceUnitMovementId).not.toBeNull();
    expect(claimB.sourceServiceUnitMovementId).not.toBeNull();
    expect(await subscriptions.historicalBalance(subscription.id)).toBe(before-3);
    const standaloneSession=await session("2026-10-23");
    const standaloneBefore=await subscriptions.historicalBalance(subscription.id);
    const standaloneClaim=await foundation.claim(context(),standalone.allocation.id,claimInput("standalone",standaloneSession));
    expect(standaloneClaim.sourceServiceUnitMovementId).toBeNull();
    expect(await subscriptions.historicalBalance(subscription.id)).toBe(standaloneBefore);
    const replay=await foundation.claim(context(),standalone.allocation.id,claimInput("standalone",standaloneSession));
    expect(replay.id).toBe(standaloneClaim.id);
  });

  it("PAP-2794 fences only unit-dependent legacy V1 transactions and retains independent claims and rights",async()=>{
    const upgradeOffer=await foundation.createOffer(context(),{specialtyModuleId:moduleId,offerCode:"pap2794-upgrade",offerMode:"UPGRADE",listPriceMinor:690000,currency:"VND",nominalUnits:8,createdByUserId:actor});
    const standaloneOffer=await foundation.createOffer(context(),{specialtyModuleId:moduleId,offerCode:"pap2794-standalone",offerMode:"STANDALONE",listPriceMinor:2290000,currency:"VND",nominalUnits:8,createdByUserId:actor});
    const source=await subscriptions.createAndActivate(context(),subscriptionInput("pap2794-source",10));
    const purchaseKey=purchaseInput("pap2794-original-upgrade",upgradeOffer.id,source.id);
    const old=await foundation.purchase(context(),purchaseKey);
    const independent=await foundation.purchase(context(),purchaseInput("pap2794-original-standalone",standaloneOffer.id,null));
    const first=await session("2026-12-01"),used=await session("2026-12-02"),missing=await session("2026-12-03"),free=await session("2026-12-04");
    const oldClaimKey=claimInput("pap2794-original-claim",first),oldClaim=await foundation.claim(context(),old.allocation.id,oldClaimKey);
    const existingMovement=await subscriptions.consumeForSession(context(),source.id,used,actor);
    const tables=["subscriptions","service_unit_movements","bills","specialty_bill_items","specialty_purchases","specialty_allocations","specialty_unit_claims","specialty_entitlements","audit_events","command_receipts"];
    const snapshot=()=>Promise.all(tables.map(async t=>(await db.prepare("SELECT * FROM "+t+" ORDER BY 1").all()).results));
    const before=await snapshot(),beforeSubscription=await subscriptions.get(source.id);
    const guarded={prepare:(sql:string)=>{if(/sum\s*\(\s*quantity_delta\s*\)|INSERT\s+INTO\s+service_unit_movements/i.test(sql))throw new Error("Retired mode must not consult or produce regular units");return db.prepare(sql);},batch:db.batch.bind(db)} as unknown as D1Database;
    const retired=new SpecialtyFoundationService(guarded,clock,"RETIRED");
    const evaluation=await retired.evaluatePurchase(purchaseInput("pap2794-new-upgrade",upgradeOffer.id,source.id));
    expect(evaluation).toMatchObject({allowed:false,sourceAvailableUnits:null,reasons:["SOURCE_SUBSCRIPTION_UNITS_RETIRED"]});
    expect(await retired.purchase(context(),purchaseKey)).toEqual(old);
    expect(await retired.claim(context(),old.allocation.id,oldClaimKey)).toEqual(oldClaim);
    await expect(retired.purchase(context(),purchaseInput("pap2794-new-upgrade",upgradeOffer.id,source.id))).rejects.toThrow("SOURCE_SUBSCRIPTION_UNITS_RETIRED");
    await expect(retired.claim(context(),old.allocation.id,claimInput("pap2794-needs-new-movement",missing))).rejects.toThrow("retired source Subscription unit movement");
    expect(await snapshot()).toEqual(before);
    const linked=await retired.claim(context(),old.allocation.id,claimInput("pap2794-historical-link",used));
    expect(linked.sourceServiceUnitMovementId).toBe(existingMovement.id);
    const independentClaim=await retired.claim(context(),independent.allocation.id,claimInput("pap2794-independent",free));
    expect(independentClaim.sourceServiceUnitMovementId).toBeNull();
    const after=await snapshot();
    for(const idx of [0,1,2,3,4,5,7])expect(after[idx]).toEqual(before[idx]);
    expect(await subscriptions.get(source.id)).toEqual(beforeSubscription);
    expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
    expect(await retired.claim(context(),old.allocation.id,claimInput("pap2794-historical-link",used))).toEqual(linked);
    expect(await snapshot()).toEqual(after);
  });

  it("SPF-007/008 manual completion grants physical and Pinoria rewards exactly once",async()=>{
    const offer=await foundation.createOffer(context(),{
      specialtyModuleId:moduleId,offerCode:"reward-standalone",offerMode:"STANDALONE",
      listPriceMinor:2290000,currency:"VND",nominalUnits:8,createdByUserId:actor,
    });
    const relic=await foundation.createRelic(context(),{relicKey:"forest-spirit-lantern",displayName:"Forest Spirit Lantern",createdByUserId:actor});
    await foundation.createRewardDefinition(context(),{
      specialtyModuleId:moduleId,rewardCode:"pin-l1",rewardKind:"PHYSICAL",displayName:"Ghibli Pin L1",createdByUserId:actor,
    });
    await foundation.createRewardDefinition(context(),{
      specialtyModuleId:moduleId,rewardCode:"relic-l1",rewardKind:"PINORIA_RELIC",displayName:"Forest Spirit Lantern",
      pinoriaRelicId:relic.id,createdByUserId:actor,
    });
    const purchase=await foundation.purchase(context(),purchaseInput("reward",offer.id,null));    const input=completionInput("reward");
    const completed=await foundation.complete(context(),purchase.allocation.id,input);
    const replay=await foundation.complete(context(),purchase.allocation.id,input);
    expect(replay.completion.id).toBe(completed.completion.id);
    expect(completed.physicalRewards).toHaveLength(1);
    expect(completed.pinoriaRelics).toHaveLength(1);
    const otherStudent=(await students.create(context(),{displayName:"Reward Lineage Other",birthYear:2019,birthMonth:null,birthDay:null,birthPrecision:"YEAR_ONLY"})).id;
    const latePhysical=await foundation.createRewardDefinition(context(),{
      specialtyModuleId:moduleId,rewardCode:"late-pin",rewardKind:"PHYSICAL",displayName:"Late Pin",createdByUserId:actor,
    });
    await expect(db.prepare("INSERT INTO specialty_physical_reward_grants(id,specialty_completion_id,reward_definition_id,student_profile_id,granted_at) VALUES(?,?,?,?,?)")
      .bind(createCanonicalId<"specialty_physical_reward_grant">(),completed.completion.id,latePhysical.id,otherStudent,now).run())
      .rejects.toThrow(/SPECIALTY_PHYSICAL_REWARD_LINEAGE_INVALID/);
    const relicA=await foundation.createRelic(context(),{relicKey:"lineage-a",displayName:"Lineage A",createdByUserId:actor});
    const relicB=await foundation.createRelic(context(),{relicKey:"lineage-b",displayName:"Lineage B",createdByUserId:actor});
    const lateRelic=await foundation.createRewardDefinition(context(),{
      specialtyModuleId:moduleId,rewardCode:"late-relic",rewardKind:"PINORIA_RELIC",displayName:"Late Relic",pinoriaRelicId:relicA.id,createdByUserId:actor,
    });
    await expect(db.prepare("INSERT INTO pinoria_student_relic_grants(id,student_profile_id,pinoria_relic_id,specialty_completion_id,reward_definition_id,granted_by_user_id,granted_at) VALUES(?,?,?,?,?,?,?)")
      .bind(createCanonicalId<"pinoria_student_relic_grant">(),student,relicB.id,completed.completion.id,lateRelic.id,actor,now).run())
      .rejects.toThrow(/PINORIA_RELIC_GRANT_LINEAGE_INVALID/);
    const physical=completed.physicalRewards[0]!;
    expect(physical.status).toBe("PENDING");
    const fulfilled=await foundation.fulfillPhysicalReward(context(),physical.id,{fulfilledByUserId:actor});
    expect(fulfilled.status).toBe("FULFILLED");
    const summary=await foundation.studentSummary(student);
    expect(summary.allocations.some(item=>String(item.id)===purchase.allocation.id)).toBe(true);
  });
});

function subscriptionInput(seed:string,units:number){
  return{
    studentProfileId:student,pathProgramId:pathId,serviceStartsOn:"2026-10-01",contractualEndsOn:"2027-01-01",
    weeklyCommitment:2,purchasedUnits:units,commercialReference:seed,createdByUserId:actor,
    idempotencyKeyHash:hash(seed+"-sub-key"),requestFingerprint:hash(seed+"-sub-fp"),
  };
}
function purchaseInput(seed:string,offerId:CanonicalId<"specialty_offer">,sourceSubscriptionId:CanonicalId<"subscription">|null){
  return{
    payerParentUserId:parent,studentProfileId:student,offerId,sourceSubscriptionId,centerId:center,effectiveAt:now,
    purchasedByUserId:actor,idempotencyKeyHash:hash(seed+"-purchase-key"),requestFingerprint:hash(seed+"-purchase-fp"),
  };
}function claimInput(seed:string,sessionId:CanonicalId<"session">){
  return{
    sessionId,centerId:center,effectiveAt:now,claimedByUserId:actor,
    idempotencyKeyHash:hash(seed+"-claim-key"),requestFingerprint:hash(seed+"-claim-fp"),
  };
}
function completionInput(seed:string){
  return{
    centerId:center,effectiveAt:now,evidence:{note:"manual V1"},completedByUserId:actor,
    idempotencyKeyHash:hash(seed+"-complete-key"),requestFingerprint:hash(seed+"-complete-fp"),
  };
}
async function session(localDate:string,pathProgramId:CanonicalId<"path_program">=pathId){
  return(await sessions.createStandalone(context(),{
    centerId:center,pathProgramId,localDate,windowStartsLocal:"18:00",windowEndsLocal:"19:00",createdByUserId:actor,
  })).id;
}
async function seedPolicy(key:string,value:unknown){
  const stream=createCanonicalId<"policy_stream">(),version=createCanonicalId<"policy_version">(),mutation=createCanonicalId<"policy_publish_mutation">();
  await db.batch([
    db.prepare("INSERT INTO policy_streams(id,domain,policy_key,target_type,target_id,revision,created_at,created_by_user_id) VALUES(?,'specialty',?,'GLOBAL',NULL,1,?,?)").bind(stream,key,now,actor),
    db.prepare("INSERT INTO policy_versions(id,stream_id,version,stored_state,effective_from,effective_until,payload_json,created_by_user_id,created_at,change_reason,publish_mutation_id) VALUES(?,?,1,'PUBLISHED','2026-09-30T00:00:00.000Z',NULL,?,?,?,'test override',?)").bind(version,stream,JSON.stringify(value),actor,now,mutation),
  ]);
}
function hash(seed:string){
  return Array.from({length:64},(_,i)=>"0123456789abcdef"[(seed.charCodeAt(i%seed.length)+i)%16]).join("");
}
