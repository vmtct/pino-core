import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {BillingService} from "../../billing/application/billing-service";
import type {Subscription,SubscriptionId} from "../domain/commercial";
import type {
  PinoriaRelicId,SpecialtyAllocationId,SpecialtyOffer,SpecialtyOfferId,
  SpecialtyPhysicalRewardGrantId,SpecialtyRewardDefinitionId,
} from "../domain/specialty";
import {SpecialtyPolicyService} from "./specialty-policy-service";
import {SubscriptionService,type SubscriptionUnitWriteMode} from "./subscription-service";

interface OfferRow{
  id:string;specialty_module_id:string;offer_code:string;offer_mode:string;list_price_minor:number;
  currency:string;nominal_units:number;enabled:number;metadata_json:string;created_at:string;updated_at:string;version:number;
}
interface ModuleRow{id:string;family_id:string;path_program_id:string;display_name:string;level:number;status:string;path_status:string}
interface RelicRow{id:string;relic_key:string;display_name:string;metadata_json:string;status:string;created_at:string;updated_at:string;version:number}
interface RewardRow{id:string;specialty_module_id:string;reward_code:string;reward_kind:"PHYSICAL"|"PINORIA_RELIC";display_name:string;pinoria_relic_id:string|null;metadata_json:string;status:string;created_at:string;updated_at:string;version:number}
interface AllocationRow{id:string;specialty_purchase_id:string;student_profile_id:string;specialty_module_id:string;source_subscription_id:string|null;allocated_units:number;created_at:string}
interface PurchaseRow{id:string;student_profile_id:string;specialty_module_id:string;specialty_offer_id:string;offer_mode_snapshot:string;price_minor_snapshot:number;currency_snapshot:string;nominal_units_snapshot:number;source_subscription_id:string|null;bill_id:string;policy_source:"BUILTIN_PERMISSIVE_V1"|"POLICY_CENTER";policy_version_id:string|null;purchased_by_user_id:string;purchased_at:string}interface ClaimRow{id:string;specialty_allocation_id:string;session_id:string;quantity:number;source_service_unit_movement_id:string|null;claimed_by_user_id:string;claimed_at:string}
interface CompletionRow{id:string;specialty_allocation_id:string;completed_by_user_id:string;policy_source:"BUILTIN_PERMISSIVE_V1"|"POLICY_CENTER";policy_version_id:string|null;evidence_json:string;completed_at:string}
interface PhysicalRow{id:string;specialty_completion_id:string;reward_definition_id:string;student_profile_id:string;status:"PENDING"|"FULFILLED";granted_at:string;fulfilled_by_user_id:string|null;fulfilled_at:string|null;version:number}
interface ReceiptRow{request_fingerprint:string;result_json:string}

export interface PurchaseEvaluationInput{
  studentProfileId:CanonicalId<"student_profile">;
  offerId:SpecialtyOfferId;
  sourceSubscriptionId?:SubscriptionId|null;
  centerId?:CanonicalId<"center">|null;
  effectiveAt:string;
}
export interface SpecialtyPurchaseInput extends PurchaseEvaluationInput{
  payerParentUserId:CanonicalId<"parent_user">;
  itemDiscountMinor?:number;
  billDiscountMinor?:number;
  dueOn?:string|null;
  campaignReference?:string|null;
  purchasedByUserId:CanonicalId<"access_user">;
  idempotencyKeyHash:string;
  requestFingerprint:string;
}
export interface SpecialtyClaimInput{
  sessionId:CanonicalId<"session">;
  centerId?:CanonicalId<"center">|null;
  effectiveAt:string;
  claimedByUserId:CanonicalId<"access_user">;
  idempotencyKeyHash:string;
  requestFingerprint:string;
}export interface SpecialtyCompletionInput{
  centerId?:CanonicalId<"center">|null;
  effectiveAt:string;
  evidence?:Record<string,unknown>;
  completedByUserId:CanonicalId<"access_user">;
  idempotencyKeyHash:string;
  requestFingerprint:string;
}

export class SpecialtyFoundationService{
  private readonly policies:SpecialtyPolicyService;
  private readonly subscriptions:SubscriptionService;
  private readonly billing:BillingService;
  // Internal cutover composition only; public transport still uses legacy mode.
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date(),private readonly unitWriteMode:SubscriptionUnitWriteMode="LEGACY_COMPATIBILITY"){
    this.policies=new SpecialtyPolicyService(db);
    this.subscriptions=new SubscriptionService(db,clock,unitWriteMode);
    this.billing=new BillingService(db,clock);
  }

  async catalog(pathProgramId?:CanonicalId<"path_program">){
    const pathFilter=pathProgramId?" AND f.path_program_id=?":"";
    const pathVisibility=pathProgramId?"":" AND p.status='ACTIVE'";
    const params=pathProgramId?[pathProgramId]:[];
    const batch=await this.db.batch([
      this.db.prepare("SELECT f.* FROM specialty_families f JOIN path_programs p ON p.id=f.path_program_id WHERE 1=1"+pathVisibility+pathFilter+" ORDER BY f.path_program_id,f.sort_order,f.code").bind(...params),
      this.db.prepare("SELECT m.*,f.path_program_id FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id JOIN path_programs p ON p.id=f.path_program_id WHERE 1=1"+pathVisibility+pathFilter+" ORDER BY f.path_program_id,m.level,m.sort_order,m.code").bind(...params),
      this.db.prepare("SELECT o.* FROM specialty_offers o JOIN specialty_modules m ON m.id=o.specialty_module_id JOIN specialty_families f ON f.id=m.family_id JOIN path_programs p ON p.id=f.path_program_id WHERE 1=1"+pathVisibility+pathFilter+" ORDER BY o.specialty_module_id,o.offer_code").bind(...params),
      this.db.prepare("SELECT r.* FROM specialty_reward_definitions r JOIN specialty_modules m ON m.id=r.specialty_module_id JOIN specialty_families f ON f.id=m.family_id JOIN path_programs p ON p.id=f.path_program_id WHERE 1=1"+pathVisibility+pathFilter+" ORDER BY r.specialty_module_id,r.reward_code").bind(...params),
      this.db.prepare("SELECT * FROM pinoria_relics ORDER BY relic_key"),
    ]);
    const families=batch[0] as D1Result<Record<string,unknown>>,modules=batch[1] as D1Result<Record<string,unknown>>,offers=batch[2] as D1Result<OfferRow>,rewards=batch[3] as D1Result<RewardRow>,relics=batch[4] as D1Result<RelicRow>;
    return{families:families.results.map(mapFamily),modules:modules.results.map(mapModuleCatalog),offers:offers.results.map(mapOffer),rewards:rewards.results.map(mapReward),relics:relics.results.map(mapRelic)};
  }  async createOffer(context:RequestContext,input:{specialtyModuleId:CanonicalId<"specialty_module">;offerCode:string;offerMode:string;listPriceMinor:number;currency:string;nominalUnits:number;metadata?:Record<string,unknown>;createdByUserId:CanonicalId<"access_user">}):Promise<SpecialtyOffer>{
    await this.requireActiveDefinitionModule(input.specialtyModuleId);
    const id=createCanonicalId<"specialty_offer">(),at=this.clock().toISOString(),offerCodeValue=code(input.offerCode),mode=upperCode(input.offerMode),currencyValue=currency(input.currency),price=money(input.listPriceMinor),units=nonNegativeInteger(input.nominalUnits,"nominalUnits"),metadata=input.metadata??{};
    try{await new D1AtomicWriter(this.db).commit([
      this.db.prepare("INSERT INTO specialty_offers(id,specialty_module_id,offer_code,offer_mode,list_price_minor,currency,nominal_units,enabled,metadata_json,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,1,?,?,?,1)").bind(id,input.specialtyModuleId,offerCodeValue,mode,price,currencyValue,units,JSON.stringify(metadata),at,at),
      audit(this.db,context,"specialty.offer_created","specialty_offer",id,{specialtyModuleId:input.specialtyModuleId,offerCode:offerCodeValue,offerMode:mode,listPriceMinor:price,nominalUnits:units,createdByUserId:input.createdByUserId},at),
    ]);}catch(error){mapSpecialtyError(error);}
    return this.requireOffer(id);
  }

  async updateOffer(context:RequestContext,id:SpecialtyOfferId,input:{listPriceMinor:number;currency:string;nominalUnits:number;enabled:boolean;metadata?:Record<string,unknown>;expectedVersion:number;updatedByUserId:CanonicalId<"access_user">}):Promise<SpecialtyOffer>{
    const current=await this.requireOffer(id);await this.requireActiveDefinitionModule(current.specialtyModuleId);if(current.version!==input.expectedVersion)stale();
    const at=this.clock().toISOString(),price=money(input.listPriceMinor),units=nonNegativeInteger(input.nominalUnits,"nominalUnits"),ccy=currency(input.currency);
    const result=await new D1AtomicWriter(this.db).commit([
      this.db.prepare("UPDATE specialty_offers SET list_price_minor=?,currency=?,nominal_units=?,enabled=?,metadata_json=?,updated_at=?,version=version+1 WHERE id=? AND version=?").bind(price,ccy,units,input.enabled?1:0,JSON.stringify(input.metadata??current.metadata),at,id,input.expectedVersion),
      conditionalAudit(this.db,context,"specialty.offer_updated","specialty_offer",id,{listPriceMinor:price,nominalUnits:units,enabled:input.enabled,updatedByUserId:input.updatedByUserId},at),
    ]);if(Number(result[0]?.meta.changes??0)!==1)stale();
    return this.requireOffer(id);
  }  async createRelic(context:RequestContext,input:{relicKey:string;displayName:string;metadata?:Record<string,unknown>;createdByUserId:CanonicalId<"access_user">}){
    const id=createCanonicalId<"pinoria_relic">(),at=this.clock().toISOString(),key=code(input.relicKey),name=text(input.displayName,"displayName",160);
    try{await new D1AtomicWriter(this.db).commit([
      this.db.prepare("INSERT INTO pinoria_relics(id,relic_key,display_name,metadata_json,status,created_at,updated_at,version) VALUES(?,?,?,?,'ACTIVE',?,?,1)").bind(id,key,name,JSON.stringify(input.metadata??{}),at,at),
      audit(this.db,context,"pinoria.relic_created","pinoria_relic",id,{relicKey:key,createdByUserId:input.createdByUserId},at),
    ]);}catch(error){mapSpecialtyError(error);}
    return this.requireRelic(id);
  }

  async createRewardDefinition(context:RequestContext,input:{specialtyModuleId:CanonicalId<"specialty_module">;rewardCode:string;rewardKind:"PHYSICAL"|"PINORIA_RELIC";displayName:string;pinoriaRelicId?:PinoriaRelicId|null;metadata?:Record<string,unknown>;createdByUserId:CanonicalId<"access_user">}){
    await this.requireActiveDefinitionModule(input.specialtyModuleId);
    const relic=input.pinoriaRelicId??null;if(input.rewardKind==="PINORIA_RELIC"){if(!relic)invalid("Pinoria Relic reward requires pinoriaRelicId");await this.requireActiveRelic(relic);}else if(relic)invalid("Physical reward cannot reference a Pinoria Relic");
    const id=createCanonicalId<"specialty_reward_definition">(),at=this.clock().toISOString(),rewardCode=code(input.rewardCode),displayName=text(input.displayName,"displayName",160);
    try{await new D1AtomicWriter(this.db).commit([
      this.db.prepare("INSERT INTO specialty_reward_definitions(id,specialty_module_id,reward_code,reward_kind,display_name,pinoria_relic_id,metadata_json,status,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,'ACTIVE',?,?,1)").bind(id,input.specialtyModuleId,rewardCode,input.rewardKind,displayName,relic,JSON.stringify(input.metadata??{}),at,at),
      audit(this.db,context,"specialty.reward_definition_created","specialty_reward_definition",id,{specialtyModuleId:input.specialtyModuleId,rewardCode,rewardKind:input.rewardKind,createdByUserId:input.createdByUserId},at),
    ]);}catch(error){mapSpecialtyError(error);}
    return this.requireReward(id);
  }  async evaluatePurchase(input:PurchaseEvaluationInput){
    canonicalInstant(input.effectiveAt);
    const offer=await this.requireOffer(input.offerId);if(!offer.enabled)conflict("Specialty offer is disabled");
    const module=await this.requireActiveModule(offer.specialtyModuleId);
    await this.requireActiveStudent(input.studentProfileId);
    const source=input.sourceSubscriptionId?await this.requireSubscription(input.sourceSubscriptionId):null;
    if(source&&(source.studentProfileId!==input.studentProfileId||source.pathProgramId!==module.path_program_id))conflict("Source Subscription does not match Student and Specialty Path");
    const policy=await this.policies.purchase(input.centerId??null,input.effectiveAt),reasons:string[]=[];
    if(!policy.value.allowPurchase)reasons.push("POLICY_PURCHASE_DISABLED");
    if(policy.value.requireSourceSubscriptionModes.includes(offer.offerMode)&&!source)reasons.push("SOURCE_SUBSCRIPTION_REQUIRED");
    if(policy.value.requireActiveSourceSubscription&&source&&source.lifecycle!=="ACTIVE")reasons.push("SOURCE_SUBSCRIPTION_NOT_ACTIVE");
    // Do not fabricate a zero/remaining balance in retired mode or sell an
    // allocation whose approved policy would require future regular-unit writes.
    const available=source&&this.unitWriteMode==="LEGACY_COMPATIBILITY"?await this.subscriptions.effectiveAvailableUnits(source.id):null;
    if(source&&this.unitWriteMode==="RETIRED"){
      const sessionPolicy=await this.policies.session(input.centerId??null,input.effectiveAt);
      if(policy.value.requireSufficientSourceUnits||sessionPolicy.value.consumeSourceSubscriptionUnitModes.includes(offer.offerMode))reasons.push("SOURCE_SUBSCRIPTION_UNITS_RETIRED");
    }else if(policy.value.requireSufficientSourceUnits&&source&&available!==null&&available<offer.nominalUnits)reasons.push("SOURCE_SUBSCRIPTION_UNITS_INSUFFICIENT");
    return{allowed:reasons.length===0,reasons,offer,studentProfileId:input.studentProfileId,sourceSubscription:source,sourceAvailableUnits:available,policySource:policy.source,policyVersionId:policy.versionId,policy:policy.value};
  }

  async purchase(context:RequestContext,input:SpecialtyPurchaseInput){
    validateReplay(input);
    const replay=await this.replay("specialty.purchase.create",input.idempotencyKeyHash,input.requestFingerprint);
    if(replay)return this.purchaseProjection(parseCanonicalId<"specialty_purchase">(receiptValue(replay,"purchaseId")));
    const decision=await this.evaluatePurchase(input);if(!decision.allowed)conflict("Specialty purchase is denied: "+decision.reasons.join(","));
    await this.requirePayer(input.payerParentUserId,input.studentProfileId,input.effectiveAt);
    const itemDiscount=money(input.itemDiscountMinor??0),billDiscount=money(input.billDiscountMinor??0);
    if(itemDiscount>decision.offer.listPriceMinor)conflict("Specialty item discount exceeds price");
    if(billDiscount>decision.offer.listPriceMinor-itemDiscount)conflict("Bill discount exceeds Specialty net amount");
    if(input.dueOn!==undefined&&input.dueOn!==null)localDate(input.dueOn,"dueOn");
    const at=this.clock().toISOString(),billId=createCanonicalId<"bill">(),purchaseId=createCanonicalId<"specialty_purchase">(),billItemId=createCanonicalId<"specialty_bill_item">(),allocationId=createCanonicalId<"specialty_allocation">(),entitlementId=createCanonicalId<"specialty_entitlement">();
    const description=await this.specialtyDescription(decision.offer.specialtyModuleId),source=decision.sourceSubscription?.id??null;
    const entitlementExists=await this.db.prepare("SELECT 1 present FROM specialty_entitlements WHERE student_profile_id=? AND specialty_module_id=? AND revoked_at IS NULL").bind(input.studentProfileId,decision.offer.specialtyModuleId).first<{present:number}>();
    const statements:D1PreparedStatement[]=[      this.db.prepare("INSERT INTO bills(id,payer_parent_user_id,currency,bill_discount_minor,due_on,campaign_reference,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,?,1)").bind(billId,input.payerParentUserId,decision.offer.currency,billDiscount,input.dueOn??null,optionalText(input.campaignReference,200),at,at),
      this.db.prepare("INSERT INTO specialty_purchases(id,student_profile_id,specialty_module_id,specialty_offer_id,offer_mode_snapshot,price_minor_snapshot,currency_snapshot,nominal_units_snapshot,source_subscription_id,bill_id,policy_source,policy_version_id,purchased_by_user_id,purchased_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(purchaseId,input.studentProfileId,decision.offer.specialtyModuleId,decision.offer.id,decision.offer.offerMode,decision.offer.listPriceMinor,decision.offer.currency,decision.offer.nominalUnits,source,billId,decision.policySource,decision.policyVersionId,input.purchasedByUserId,at),
      this.db.prepare("INSERT INTO specialty_bill_items(id,bill_id,specialty_purchase_id,specialty_offer_id,student_profile_id,quantity,unit_price_minor,discount_amount_minor,description_snapshot,created_at) VALUES(?,?,?,?,?,1,?,?,?,?)").bind(billItemId,billId,purchaseId,decision.offer.id,input.studentProfileId,decision.offer.listPriceMinor,itemDiscount,description,at),
      this.db.prepare("INSERT INTO specialty_allocations(id,specialty_purchase_id,student_profile_id,specialty_module_id,source_subscription_id,allocated_units,created_at) VALUES(?,?,?,?,?,?,?)").bind(allocationId,purchaseId,input.studentProfileId,decision.offer.specialtyModuleId,source,decision.offer.nominalUnits,at),
    ];
    if(!entitlementExists)statements.push(this.db.prepare("INSERT INTO specialty_entitlements(id,student_profile_id,specialty_module_id,source_type,source_subscription_id,commercial_reference,granted_at,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(entitlementId,input.studentProfileId,decision.offer.specialtyModuleId,"PURCHASED",source,"specialty_purchase:"+purchaseId,at,at));
    statements.push(
      audit(this.db,context,"specialty.purchase_created","specialty_purchase",purchaseId,{studentProfileId:input.studentProfileId,specialtyModuleId:decision.offer.specialtyModuleId,offerId:decision.offer.id,offerMode:decision.offer.offerMode,priceMinor:decision.offer.listPriceMinor,nominalUnits:decision.offer.nominalUnits,sourceSubscriptionId:source,policySource:decision.policySource,policyVersionId:decision.policyVersionId},at),
      audit(this.db,context,"specialty.allocation_created","specialty_allocation",allocationId,{purchaseId,allocatedUnits:decision.offer.nominalUnits},at),
      receipt(this.db,"specialty.purchase.create",input.idempotencyKeyHash,input.requestFingerprint,purchaseId,{purchaseId},at),
    );
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(error){const raced=await this.replay("specialty.purchase.create",input.idempotencyKeyHash,input.requestFingerprint);if(raced)return this.purchaseProjection(parseCanonicalId<"specialty_purchase">(receiptValue(raced,"purchaseId")));mapSpecialtyError(error);}
    return this.purchaseProjection(purchaseId);
  }  async claim(context:RequestContext,allocationId:SpecialtyAllocationId,input:SpecialtyClaimInput){
    validateReplay(input);canonicalInstant(input.effectiveAt);
    const replay=await this.replay("specialty.claim.create",input.idempotencyKeyHash,input.requestFingerprint);
    if(replay)return this.requireClaim(parseCanonicalId<"specialty_unit_claim">(receiptValue(replay,"claimId")));
    const allocation=await this.requireAllocation(allocationId),purchase=await this.requirePurchase(parseCanonicalId<"specialty_purchase">(allocation.specialty_purchase_id));
    const session=await this.db.prepare("SELECT id,center_id,path_program_id FROM sessions WHERE id=?").bind(input.sessionId).first<{id:string;center_id:string;path_program_id:string}>();if(!session)notFound("Session");
    const sessionCenterId=parseCanonicalId<"center">(session.center_id);
    if(input.centerId&&input.centerId!==sessionCenterId)conflict("Specialty claim Center does not match Session Center");
    const policy=await this.policies.session(sessionCenterId,input.effectiveAt);
    if(!policy.value.allowClaim)conflict("Specialty Session claim is disabled by policy");
    const claimed=await this.claimedUnits(allocationId);if(claimed>=allocation.allocated_units)conflict("Specialty allocation is exhausted");
    const at=this.clock().toISOString(),claimId=createCanonicalId<"specialty_unit_claim">(),statements:D1PreparedStatement[]=[];
    let movementId:CanonicalId<"service_unit_movement">|null=null;
    if(allocation.source_subscription_id&&policy.value.consumeSourceSubscriptionUnitModes.includes(purchase.offer_mode_snapshot)){
      const existing=await this.db.prepare("SELECT id FROM service_unit_movements WHERE subscription_id=? AND session_id=? AND movement_type='CONSUME'").bind(allocation.source_subscription_id,input.sessionId).first<{id:string}>();
      if(existing)movementId=parseCanonicalId<"service_unit_movement">(existing.id);
      else{
        if(this.unitWriteMode==="RETIRED")conflict("Specialty claim requires a retired source Subscription unit movement; reconcile the legacy allocation without changing its entitlement");
        const plan=await this.subscriptions.planConsumptions(context,parseCanonicalId<"subscription">(allocation.source_subscription_id),[input.sessionId],input.claimedByUserId,at);
        statements.push(...plan.statements);movementId=plan.movementIds[0]??null;
      }
    }
    statements.push(
      this.db.prepare("INSERT INTO specialty_unit_claims(id,specialty_allocation_id,session_id,quantity,source_service_unit_movement_id,claimed_by_user_id,claimed_at) VALUES(?,?,?,1,?,?,?)").bind(claimId,allocationId,input.sessionId,movementId,input.claimedByUserId,at),
      audit(this.db,context,"specialty.unit_claimed","specialty_unit_claim",claimId,{allocationId,sessionId:input.sessionId,sourceServiceUnitMovementId:movementId,policySource:policy.source,policyVersionId:policy.versionId},at),
      receipt(this.db,"specialty.claim.create",input.idempotencyKeyHash,input.requestFingerprint,claimId,{claimId},at),
    );
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(error){const raced=await this.replay("specialty.claim.create",input.idempotencyKeyHash,input.requestFingerprint);if(raced)return this.requireClaim(parseCanonicalId<"specialty_unit_claim">(receiptValue(raced,"claimId")));mapSpecialtyError(error);}
    return this.requireClaim(claimId);
  }  async complete(context:RequestContext,allocationId:SpecialtyAllocationId,input:SpecialtyCompletionInput){
    validateReplay(input);canonicalInstant(input.effectiveAt);
    const replay=await this.replay("specialty.completion.create",input.idempotencyKeyHash,input.requestFingerprint);
    if(replay)return this.completionProjection(parseCanonicalId<"specialty_completion">(receiptValue(replay,"completionId")));
    const allocation=await this.requireAllocation(allocationId),completionPolicy=await this.policies.completion(input.centerId??null,input.effectiveAt);
    if(!completionPolicy.value.manualCompletionAllowed)conflict("Manual Specialty completion is disabled by policy");
    const claimed=await this.claimedUnits(allocationId);
    if(claimed<completionPolicy.value.minimumClaimedUnits)conflict("Specialty completion requires more claimed units");
    const rewardPolicy=await this.policies.reward(input.centerId??null,input.effectiveAt),at=this.clock().toISOString(),completionId=createCanonicalId<"specialty_completion">();
    const rewards=rewardPolicy.value.grantConfiguredRewardsOnCompletion?(await this.db.prepare("SELECT * FROM specialty_reward_definitions WHERE specialty_module_id=? AND status='ACTIVE' ORDER BY reward_code").bind(allocation.specialty_module_id).all<RewardRow>()).results:[];
    for(const reward of rewards)if(reward.reward_kind==="PINORIA_RELIC"&&reward.pinoria_relic_id)await this.requireActiveRelic(parseCanonicalId<"pinoria_relic">(reward.pinoria_relic_id));
    const statements:D1PreparedStatement[]=[
      this.db.prepare("INSERT INTO specialty_completions(id,specialty_allocation_id,completed_by_user_id,policy_source,policy_version_id,evidence_json,completed_at) VALUES(?,?,?,?,?,?,?)").bind(completionId,allocationId,input.completedByUserId,completionPolicy.source,completionPolicy.versionId,JSON.stringify(input.evidence??{}),at),
      audit(this.db,context,"specialty.completed","specialty_completion",completionId,{allocationId,claimedUnits:claimed,policySource:completionPolicy.source,policyVersionId:completionPolicy.versionId},at),
    ];
    for(const reward of rewards){
      if(reward.reward_kind==="PHYSICAL"){
        const grantId=createCanonicalId<"specialty_physical_reward_grant">();
        statements.push(this.db.prepare("INSERT INTO specialty_physical_reward_grants(id,specialty_completion_id,reward_definition_id,student_profile_id,status,granted_at,version) VALUES(?,?,?,?,'PENDING',?,1)").bind(grantId,completionId,reward.id,allocation.student_profile_id,at),audit(this.db,context,"specialty.physical_reward_granted","specialty_physical_reward_grant",grantId,{completionId,rewardDefinitionId:reward.id},at));
      }else{
        const grantId=createCanonicalId<"pinoria_student_relic_grant">();
        statements.push(this.db.prepare("INSERT INTO pinoria_student_relic_grants(id,student_profile_id,pinoria_relic_id,specialty_completion_id,reward_definition_id,granted_by_user_id,granted_at) VALUES(?,?,?,?,?,?,?)").bind(grantId,allocation.student_profile_id,reward.pinoria_relic_id,completionId,reward.id,input.completedByUserId,at),audit(this.db,context,"pinoria.relic_granted","pinoria_student_relic_grant",grantId,{completionId,rewardDefinitionId:reward.id,pinoriaRelicId:reward.pinoria_relic_id},at));
      }
    }
    statements.push(receipt(this.db,"specialty.completion.create",input.idempotencyKeyHash,input.requestFingerprint,completionId,{completionId},at));
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(error){const raced=await this.replay("specialty.completion.create",input.idempotencyKeyHash,input.requestFingerprint);if(raced)return this.completionProjection(parseCanonicalId<"specialty_completion">(receiptValue(raced,"completionId")));mapSpecialtyError(error);}
    return this.completionProjection(completionId);
  }  async fulfillPhysicalReward(context:RequestContext,id:SpecialtyPhysicalRewardGrantId,input:{fulfilledByUserId:CanonicalId<"access_user">}){
    const current=await this.requirePhysicalReward(id);if(current.status==="FULFILLED")return current;
    const at=this.clock().toISOString(),results=await new D1AtomicWriter(this.db).commit([
      this.db.prepare("UPDATE specialty_physical_reward_grants SET status='FULFILLED',fulfilled_by_user_id=?,fulfilled_at=?,version=version+1 WHERE id=? AND status='PENDING' AND version=?").bind(input.fulfilledByUserId,at,id,current.version),
      conditionalAudit(this.db,context,"specialty.physical_reward_fulfilled","specialty_physical_reward_grant",id,{fulfilledByUserId:input.fulfilledByUserId},at),
    ]);if(Number(results[0]?.meta.changes??0)!==1)stale();
    return this.requirePhysicalReward(id);
  }

  async studentSummary(studentProfileId:CanonicalId<"student_profile">){
    await this.requireActiveStudent(studentProfileId);
    const rows=await this.db.prepare("SELECT a.*,p.offer_mode_snapshot,p.price_minor_snapshot,p.currency_snapshot,p.bill_id,p.purchased_at,o.offer_code,m.display_name specialty_name,m.level FROM specialty_allocations a JOIN specialty_purchases p ON p.id=a.specialty_purchase_id JOIN specialty_offers o ON o.id=p.specialty_offer_id JOIN specialty_modules m ON m.id=a.specialty_module_id WHERE a.student_profile_id=? ORDER BY p.purchased_at,a.id").bind(studentProfileId).all<Record<string,unknown>>();
    const allocations=[] as Array<Record<string,unknown>>;
    for(const row of rows.results){
      const id=String(row.id),claimed=await this.claimedUnits(parseCanonicalId<"specialty_allocation">(id)),completion=await this.db.prepare("SELECT * FROM specialty_completions WHERE specialty_allocation_id=?").bind(id).first<CompletionRow>(),physical=completion?await this.db.prepare("SELECT g.*,d.display_name FROM specialty_physical_reward_grants g JOIN specialty_reward_definitions d ON d.id=g.reward_definition_id WHERE g.specialty_completion_id=? ORDER BY g.granted_at,g.id").bind(completion.id).all():{results:[]},relics=completion?await this.db.prepare("SELECT g.*,r.relic_key,r.display_name FROM pinoria_student_relic_grants g JOIN pinoria_relics r ON r.id=g.pinoria_relic_id WHERE g.specialty_completion_id=? ORDER BY g.granted_at,g.id").bind(completion.id).all():{results:[]};
      allocations.push({id:String(row.id),purchaseId:String(row.specialty_purchase_id),studentProfileId:String(row.student_profile_id),specialtyModuleId:String(row.specialty_module_id),sourceSubscriptionId:nullableStringValue(row.source_subscription_id),allocatedUnits:Number(row.allocated_units),createdAt:String(row.created_at),offerMode:String(row.offer_mode_snapshot),priceMinor:Number(row.price_minor_snapshot),currency:String(row.currency_snapshot),billId:String(row.bill_id),purchasedAt:String(row.purchased_at),offerCode:String(row.offer_code),specialtyName:String(row.specialty_name),level:Number(row.level),claimedUnits:claimed,remainingUnits:Number(row.allocated_units)-claimed,completion:completion?mapCompletion(completion):null,physicalRewards:physical.results,pinoriaRelics:relics.results});
    }
    return{studentProfileId,allocations};
  }

  async purchaseProjection(id:CanonicalId<"specialty_purchase">){
    const purchase=await this.requirePurchase(id),allocation=await this.db.prepare("SELECT * FROM specialty_allocations WHERE specialty_purchase_id=?").bind(id).first<AllocationRow>();if(!allocation)notFound("Specialty Allocation");
    const bill=await this.billing.billSummary(parseCanonicalId<"bill">(purchase.bill_id));
    return{purchase:mapPurchase(purchase),allocation:mapAllocation(allocation),bill};
  }  private async completionProjection(id:CanonicalId<"specialty_completion">){
    const completion=await this.requireCompletion(id),allocation=await this.requireAllocation(parseCanonicalId<"specialty_allocation">(completion.specialty_allocation_id));
    const physical=await this.db.prepare("SELECT * FROM specialty_physical_reward_grants WHERE specialty_completion_id=? ORDER BY granted_at,id").bind(id).all<PhysicalRow>();
    const relics=await this.db.prepare("SELECT g.*,r.relic_key,r.display_name FROM pinoria_student_relic_grants g JOIN pinoria_relics r ON r.id=g.pinoria_relic_id WHERE g.specialty_completion_id=? ORDER BY g.granted_at,g.id").bind(id).all();
    return{completion:mapCompletion(completion),allocation:mapAllocation(allocation),physicalRewards:physical.results.map(mapPhysical),pinoriaRelics:relics.results};
  }
  private async requireOffer(id:SpecialtyOfferId){const row=await this.db.prepare("SELECT * FROM specialty_offers WHERE id=?").bind(id).first<OfferRow>();if(!row)notFound("Specialty Offer");return mapOffer(row);}
  private async requireModule(id:CanonicalId<"specialty_module">){const row=await this.db.prepare("SELECT m.*,f.path_program_id,p.status path_status FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id JOIN path_programs p ON p.id=f.path_program_id WHERE m.id=?").bind(id).first<ModuleRow>();if(!row)notFound("Specialty Module");return row;}
  private async requireActiveDefinitionModule(id:CanonicalId<"specialty_module">){const row=await this.requireModule(id);if(row.status!=="ACTIVE")conflict("Specialty Module is not active");return row;}
  private async requireActiveModule(id:CanonicalId<"specialty_module">){const row=await this.requireModule(id);if(row.status!=="ACTIVE"||row.path_status!=="ACTIVE")conflict("Specialty Module is not active");return row;}
  private async requireRelic(id:PinoriaRelicId){const row=await this.db.prepare("SELECT * FROM pinoria_relics WHERE id=?").bind(id).first<RelicRow>();if(!row)notFound("Pinoria Relic");return mapRelic(row);}
  private async requireActiveRelic(id:PinoriaRelicId){const row=await this.requireRelic(id);if(row.status!=="ACTIVE")conflict("Pinoria Relic is not active");return row;}
  private async requireReward(id:SpecialtyRewardDefinitionId){const row=await this.db.prepare("SELECT * FROM specialty_reward_definitions WHERE id=?").bind(id).first<RewardRow>();if(!row)notFound("Specialty Reward Definition");return mapReward(row);}
  private async requirePurchase(id:CanonicalId<"specialty_purchase">){const row=await this.db.prepare("SELECT * FROM specialty_purchases WHERE id=?").bind(id).first<PurchaseRow>();if(!row)notFound("Specialty Purchase");return row;}
  private async requireAllocation(id:SpecialtyAllocationId){const row=await this.db.prepare("SELECT * FROM specialty_allocations WHERE id=?").bind(id).first<AllocationRow>();if(!row)notFound("Specialty Allocation");return row;}
  private async requireClaim(id:CanonicalId<"specialty_unit_claim">){const row=await this.db.prepare("SELECT * FROM specialty_unit_claims WHERE id=?").bind(id).first<ClaimRow>();if(!row)notFound("Specialty Unit Claim");return mapClaim(row);}
  private async requireCompletion(id:CanonicalId<"specialty_completion">){const row=await this.db.prepare("SELECT * FROM specialty_completions WHERE id=?").bind(id).first<CompletionRow>();if(!row)notFound("Specialty Completion");return row;}
  private async requirePhysicalReward(id:SpecialtyPhysicalRewardGrantId){const row=await this.db.prepare("SELECT * FROM specialty_physical_reward_grants WHERE id=?").bind(id).first<PhysicalRow>();if(!row)notFound("Physical Reward Grant");return mapPhysical(row);}
  private async requireSubscription(id:SubscriptionId):Promise<Subscription>{const row=await this.subscriptions.get(id);if(!row)notFound("Subscription");return row;}
  private async requireActiveStudent(id:CanonicalId<"student_profile">){const row=await this.db.prepare("SELECT id FROM student_profile_identity_view WHERE id=? AND status='ACTIVE'").bind(id).first();if(!row)notFound("Active Student");}
  private async claimedUnits(id:SpecialtyAllocationId){const row=await this.db.prepare("SELECT COALESCE(SUM(quantity),0) value FROM specialty_unit_claims WHERE specialty_allocation_id=?").bind(id).first<{value:number}>();return Number(row?.value??0);}
  private async specialtyDescription(moduleId:CanonicalId<"specialty_module">){const row=await this.db.prepare("SELECT f.display_name family_name,m.display_name module_name,m.level FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id WHERE m.id=?").bind(moduleId).first<{family_name:string;module_name:string;level:number}>();if(!row)notFound("Specialty Module");return row.family_name+" · "+row.module_name+" · Level "+row.level;}
  private async requirePayer(parentId:CanonicalId<"parent_user">,studentId:CanonicalId<"student_profile">,effectiveAt:string){    const parent=await this.db.prepare("SELECT id FROM parent_user_identity_view WHERE id=? AND status='ACTIVE'").bind(parentId).first();if(!parent)conflict("Payer Parent is not active");
    const guardian=await this.db.prepare("SELECT id FROM guardian_relationships WHERE parent_user_id=? AND student_id=? AND status='ACTIVE' AND effective_from<=? AND (effective_until_exclusive IS NULL OR ?<effective_until_exclusive) LIMIT 1").bind(parentId,studentId,effectiveAt,effectiveAt).first();if(!guardian)conflict("Payer Parent has no active Guardian relationship to Student");
  }
  private async replay(scope:string,key:string,fingerprint:string):Promise<Record<string,string>|null>{
    const row=await this.db.prepare("SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?").bind(scope,key).first<ReceiptRow>();if(!row)return null;
    if(row.request_fingerprint!==fingerprint)conflict("Idempotency key was reused with a different request");
    return JSON.parse(row.result_json) as Record<string,string>;
  }
}

function mapFamily(row:Record<string,unknown>){return{id:String(row.id),pathProgramId:String(row.path_program_id),code:String(row.code),displayName:String(row.display_name),sortOrder:Number(row.sort_order??0),status:String(row.status),version:Number(row.version),createdAt:String(row.created_at),updatedAt:String(row.updated_at)};}
function mapModuleCatalog(row:Record<string,unknown>){return{id:String(row.id),familyId:String(row.family_id),pathProgramId:String(row.path_program_id),code:String(row.code),displayName:String(row.display_name),level:Number(row.level),sortOrder:Number(row.sort_order??0),status:String(row.status),version:Number(row.version),createdAt:String(row.created_at),updatedAt:String(row.updated_at)};}
function mapOffer(row:OfferRow):SpecialtyOffer{return{id:parseCanonicalId<"specialty_offer">(row.id),specialtyModuleId:parseCanonicalId<"specialty_module">(row.specialty_module_id),offerCode:row.offer_code,offerMode:row.offer_mode,listPriceMinor:row.list_price_minor,currency:row.currency,nominalUnits:row.nominal_units,enabled:row.enabled===1,metadata:parseObject(row.metadata_json),createdAt:row.created_at,updatedAt:row.updated_at,version:row.version};}
function mapRelic(row:RelicRow){return{id:parseCanonicalId<"pinoria_relic">(row.id),relicKey:row.relic_key,displayName:row.display_name,metadata:parseObject(row.metadata_json),status:row.status,createdAt:row.created_at,updatedAt:row.updated_at,version:row.version};}
function mapReward(row:RewardRow){return{id:parseCanonicalId<"specialty_reward_definition">(row.id),specialtyModuleId:parseCanonicalId<"specialty_module">(row.specialty_module_id),rewardCode:row.reward_code,rewardKind:row.reward_kind,displayName:row.display_name,pinoriaRelicId:row.pinoria_relic_id?parseCanonicalId<"pinoria_relic">(row.pinoria_relic_id):null,metadata:parseObject(row.metadata_json),status:row.status,createdAt:row.created_at,updatedAt:row.updated_at,version:row.version};}
function mapPurchase(row:PurchaseRow){return{id:parseCanonicalId<"specialty_purchase">(row.id),studentProfileId:parseCanonicalId<"student_profile">(row.student_profile_id),specialtyModuleId:parseCanonicalId<"specialty_module">(row.specialty_module_id),specialtyOfferId:parseCanonicalId<"specialty_offer">(row.specialty_offer_id),offerMode:row.offer_mode_snapshot,priceMinor:row.price_minor_snapshot,currency:row.currency_snapshot,nominalUnits:row.nominal_units_snapshot,sourceSubscriptionId:row.source_subscription_id?parseCanonicalId<"subscription">(row.source_subscription_id):null,billId:parseCanonicalId<"bill">(row.bill_id),policySource:row.policy_source,policyVersionId:row.policy_version_id?parseCanonicalId<"policy_version">(row.policy_version_id):null,purchasedAt:row.purchased_at};}
function mapAllocation(row:AllocationRow){return{id:parseCanonicalId<"specialty_allocation">(row.id),purchaseId:parseCanonicalId<"specialty_purchase">(row.specialty_purchase_id),studentProfileId:parseCanonicalId<"student_profile">(row.student_profile_id),specialtyModuleId:parseCanonicalId<"specialty_module">(row.specialty_module_id),sourceSubscriptionId:row.source_subscription_id?parseCanonicalId<"subscription">(row.source_subscription_id):null,allocatedUnits:row.allocated_units,createdAt:row.created_at};}
function mapClaim(row:ClaimRow){return{id:parseCanonicalId<"specialty_unit_claim">(row.id),allocationId:parseCanonicalId<"specialty_allocation">(row.specialty_allocation_id),sessionId:parseCanonicalId<"session">(row.session_id),quantity:row.quantity,sourceServiceUnitMovementId:row.source_service_unit_movement_id?parseCanonicalId<"service_unit_movement">(row.source_service_unit_movement_id):null,claimedAt:row.claimed_at};}function mapCompletion(row:CompletionRow){return{id:parseCanonicalId<"specialty_completion">(row.id),allocationId:parseCanonicalId<"specialty_allocation">(row.specialty_allocation_id),completedByUserId:parseCanonicalId<"access_user">(row.completed_by_user_id),policySource:row.policy_source,policyVersionId:row.policy_version_id?parseCanonicalId<"policy_version">(row.policy_version_id):null,evidence:parseObject(row.evidence_json),completedAt:row.completed_at};}
function mapPhysical(row:PhysicalRow){return{id:parseCanonicalId<"specialty_physical_reward_grant">(row.id),completionId:parseCanonicalId<"specialty_completion">(row.specialty_completion_id),rewardDefinitionId:parseCanonicalId<"specialty_reward_definition">(row.reward_definition_id),studentProfileId:parseCanonicalId<"student_profile">(row.student_profile_id),status:row.status,grantedAt:row.granted_at,fulfilledByUserId:row.fulfilled_by_user_id?parseCanonicalId<"access_user">(row.fulfilled_by_user_id):null,fulfilledAt:row.fulfilled_at,version:row.version};}
function audit(db:D1Database,context:RequestContext,action:string,type:string,id:CanonicalId,payload:Record<string,unknown>,at:string){return new AuditRepository(db).prepareAppend(createAuditEvent(context,action,type,id,payload,undefined,at));}
function conditionalAudit(db:D1Database,context:RequestContext,action:string,type:string,id:CanonicalId,payload:Record<string,unknown>,at:string){const event=createAuditEvent(context,action,type,id,payload,undefined,at);return db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE changes()=1").bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion);}
function receipt(db:D1Database,scope:string,key:string,fingerprint:string,subjectId:CanonicalId,result:Record<string,unknown>,at:string){return db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)").bind(createCanonicalId<"command_receipt">(),scope,key,fingerprint,subjectId,JSON.stringify(result),at);}
function receiptValue(value:Record<string,string>,key:string):string{const result=value[key];if(!result)conflict("Command receipt result is incomplete");return result;}
function validateReplay(value:{idempotencyKeyHash:string;requestFingerprint:string}){if(!/^[0-9a-f]{64}$/.test(value.idempotencyKeyHash)||!/^[0-9a-f]{64}$/.test(value.requestFingerprint))invalid("Idempotency values must be lowercase SHA-256 hashes");}
function nullableStringValue(value:unknown):string|null{return typeof value==="string"?value:null;}
function parseObject(value:string):Record<string,unknown>{try{const parsed:unknown=JSON.parse(value);return parsed&&typeof parsed==="object"&&!Array.isArray(parsed)?parsed as Record<string,unknown>:{};}catch{return{};}}
function code(value:string){const result=value.trim().toLowerCase();if(!result||result.length>96||!/^[a-z0-9][a-z0-9._-]*$/.test(result))invalid("Code is invalid");return result;}
function upperCode(value:string){const result=value.trim().toUpperCase();if(!result||result.length>64||!/^[A-Z0-9][A-Z0-9._-]*$/.test(result))invalid("Offer mode is invalid");return result;}
function currency(value:string){const result=value.trim().toUpperCase();if(!/^[A-Z]{3}$/.test(result))invalid("Currency is invalid");return result;}
function money(value:number){if(!Number.isSafeInteger(value)||value<0)invalid("Money amount is invalid");return value;}
function nonNegativeInteger(value:number,field:string){if(!Number.isSafeInteger(value)||value<0)invalid(field+" must be a non-negative integer");return value;}
function text(value:string,field:string,max:number){const result=value.trim();if(!result||result.length>max)invalid(field+" is invalid");return result;}
function optionalText(value:string|null|undefined,max:number){if(value==null)return null;return text(value,"text",max);}
function localDate(value:string,field:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||Number.isNaN(Date.parse(value+"T00:00:00.000Z")))invalid(field+" must be an ISO local date");return value;}
function canonicalInstant(value:string){const parsed=Date.parse(value);if(!Number.isFinite(parsed)||new Date(parsed).toISOString()!==value)invalid("effectiveAt must be a canonical UTC instant");return value;}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function notFound(subject:string):never{throw new DomainError({code:ErrorCode.NotFound,message:subject+" was not found",category:"not_found",httpStatus:404});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
function stale():never{throw new DomainError({code:ErrorCode.Conflict,message:"Specialty record version is stale",category:"conflict",httpStatus:409});}
function mapSpecialtyError(error:unknown):never{const value=String(error);if(value.includes("SPECIALTY_PATH_ARCHIVED"))conflict("Archived Path cannot mutate Specialty descendants");if(value.includes("FOREIGN KEY"))conflict("Specialty reference is unavailable");if(value.includes("SPECIALTY_")||value.includes("PINORIA_RELIC")||value.includes("UNIQUE"))conflict("Specialty fact conflicts with canonical history");throw error;}