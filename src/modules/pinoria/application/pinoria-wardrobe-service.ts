import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";

const GRANT_SCOPE="pinoria.wardrobe.grant";
const APPLY_SCOPE="pinoria.wardrobe.loadout.apply";
const REVOKE_SCOPE="pinoria.wardrobe.revoke";
const HASH=/^[0-9a-f]{64}$/;
export const PINORIA_WARDROBE_SLOTS=["HEAD/HAIR","FACE","HEADWEAR","OUTFIT","BACK","AURA_BACK","AURA_GROUND","PATH_MARK"] as const;
export const PINORIA_WARDROBE_STANDARD_SLOTS=["HEAD/HAIR","FACE","HEADWEAR","OUTFIT","BACK"] as const;

type ManualProvenance="MVP_SEED"|"STAFF_GRANT";
export type PinoriaWardrobeSlot=(typeof PINORIA_WARDROBE_SLOTS)[number];
type VariantId=CanonicalId<"pinoria_wearable_variant">;
type TransitionalWearableSlot=PinoriaWardrobeSlot|"WINGS";
type SlotSelection=Record<PinoriaWardrobeSlot,VariantId|null>;
export type PinoriaWardrobeSlotSelection=SlotSelection;

export interface WardrobeReplayEvidence{idempotencyKeyHash:string;requestFingerprint:string}
export interface GrantWardrobeVariantInput extends WardrobeReplayEvidence{
  studentProfileId:CanonicalId<"student_profile">;variantId:VariantId;provenance:ManualProvenance;
  sourceReference:string;grantedByUserId:CanonicalId<"access_user">;grantPolicy?:"MVP_BOUNDED"|"CATALOG_ACTIVE";
}
export interface RevokeWardrobeVariantInput extends WardrobeReplayEvidence{
  studentProfileId:CanonicalId<"student_profile">;variantId:VariantId;reason:string;revokedByUserId:CanonicalId<"access_user">;
}
export interface ApplyWardrobeLoadoutInput extends WardrobeReplayEvidence{
  studentProfileId:CanonicalId<"student_profile">;expectedVersion:number;slots:SlotSelection;
  appliedByUserId:CanonicalId<"access_user">;
}
interface OwnedVariantRow{
  variant_id:string;variant_key:string;variant_name:string;variant_metadata_json:string;
  wearable_id:string;wearable_key:string;wearable_name:string;slot:TransitionalWearableSlot|null;rarity:string;
  wearable_metadata_json:string;acquisition_provenance:string;source_reference:string|null;acquired_at:string;
}
interface OwnershipRow{acquisition_provenance:string;source_reference:string|null;acquired_at:string}
interface VariantRow{id:string;slot:TransitionalWearableSlot;rarity:string;variant_status:string;wearable_status:string;variant_metadata_json:string}
interface CharacterRow{id:string;pinoria_self_id:string|null}
interface LoadoutRow{character_id:string;student_profile_id:string|null;pinoria_self_id:string|null;last_command_key_hash:string;version:number}
interface LoadoutSlotRow{slot:TransitionalWearableSlot;variant_id:string;loadout_version:number}

type GrantResult={studentProfileId:CanonicalId<"student_profile">;variantId:VariantId;alreadyOwned:boolean;provenance:string;sourceReference:string|null;acquiredAt:string};
type RevokeResult={studentProfileId:CanonicalId<"student_profile">;variantId:VariantId;revokedAt:string;reason:string};
export type LoadoutProjection={characterId:CanonicalId<"pinoria_character">;studentProfileId:CanonicalId<"student_profile">;version:number;slots:SlotSelection};
export interface PreparedWardrobeLoadoutApply{result:LoadoutProjection;statements:D1PreparedStatement[]}
export type WardrobeRenderProjection={mode:"LAYERED"|"SET_WEBM";webmAssetKey:string|null;activeSetId:CanonicalId<"pinoria_ward_set">|null;slots:SlotSelection;effectSlots:Pick<SlotSelection,"AURA_BACK"|"AURA_GROUND"|"PATH_MARK">;suppressedStandardSlots:readonly PinoriaWardrobeSlot[]};

export class PinoriaWardrobeService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
  async learners(){
    const rows=(await this.db.prepare(`SELECT s.id,s.display_name,c.id character_id,COALESCE((SELECT COUNT(*) FROM (SELECT o.variant_id FROM pinoria_student_wearable_variants o WHERE o.student_profile_id=s.id UNION SELECT g.variant_id FROM pinoria_manual_wearable_variant_grants g WHERE g.student_profile_id=s.id UNION SELECT p.variant_id FROM pinoria_shop_purchases p WHERE p.student_profile_id=s.id) owned WHERE NOT EXISTS(SELECT 1 FROM pinoria_wearable_variant_revocations r WHERE r.student_profile_id=s.id AND r.variant_id=owned.variant_id)),0) owned_count,COALESCE((SELECT COUNT(*) FROM pinoria_character_loadout_slots ls WHERE ls.character_id=c.id),0) equipped_count FROM student_profile_identity_view s LEFT JOIN pinoria_characters c ON c.student_profile_id=s.id WHERE s.status='ACTIVE' ORDER BY s.display_name,s.id`).all<{id:string;display_name:string;character_id:string|null;owned_count:number;equipped_count:number}>()).results;
    return{learners:rows.map(row=>({studentProfileId:parseCanonicalId<"student_profile">(row.id),displayName:row.display_name,characterId:row.character_id?parseCanonicalId<"pinoria_character">(row.character_id):null,ownedCount:Number(row.owned_count),equippedCount:Number(row.equipped_count)}))};
  }
  async inventory(studentProfileId:CanonicalId<"student_profile">){
    await this.requireLearner(studentProfileId);const character=await this.character(studentProfileId);
    const owned=(await this.db.prepare(`WITH owned AS (SELECT student_profile_id,variant_id,'WISH_DRAW' acquisition_provenance,source_draw_id source_reference,acquired_at FROM pinoria_student_wearable_variants UNION ALL SELECT student_profile_id,variant_id,acquisition_provenance,source_reference,granted_at acquired_at FROM pinoria_manual_wearable_variant_grants UNION ALL SELECT student_profile_id,variant_id,'SHOP_PURCHASE' acquisition_provenance,id source_reference,purchased_at acquired_at FROM pinoria_shop_purchases) SELECT v.id variant_id,v.variant_key,v.display_name variant_name,v.metadata_json variant_metadata_json,w.id wearable_id,w.wearable_key,w.display_name wearable_name,w.slot,w.rarity,w.metadata_json wearable_metadata_json,o.acquisition_provenance,o.source_reference,o.acquired_at FROM owned o JOIN pinoria_wearable_variants v ON v.id=o.variant_id JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE o.student_profile_id=? AND NOT EXISTS(SELECT 1 FROM pinoria_wearable_variant_revocations r WHERE r.student_profile_id=o.student_profile_id AND r.variant_id=o.variant_id) AND v.status='ACTIVE' AND w.status='ACTIVE' ORDER BY w.slot,w.rarity,w.display_name,v.display_name,v.id`).bind(studentProfileId).all<OwnedVariantRow>()).results;
    return{studentProfileId,characterId:character?parseCanonicalId<"pinoria_character">(character.id):null,
      ownedVariants:owned.map(row=>({id:parseCanonicalId<"pinoria_wearable_variant">(row.variant_id),key:row.variant_key,displayName:row.variant_name,slot:row.slot===null?null:canonicalWardrobeSlot(row.slot),rarity:row.rarity,wearable:{id:parseCanonicalId<"pinoria_wearable_item">(row.wearable_id),key:row.wearable_key,displayName:row.wearable_name},metadata:{wearable:parseJson(row.wearable_metadata_json),variant:parseJson(row.variant_metadata_json)},acquisition:{provenance:row.acquisition_provenance,sourceReference:row.source_reference,acquiredAt:row.acquired_at}})),
      loadout:character?await this.loadout(parseCanonicalId<"pinoria_character">(character.id),studentProfileId):null};
  }
  async applyAccessories(context:RequestContext,input:WardrobeReplayEvidence & {studentProfileId:CanonicalId<"student_profile">;expectedVersion:number;slots:(VariantId|null)[];appliedByUserId:CanonicalId<"access_user">}){
    validateReplay(input);
    if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<0)invalid("Invalid accessory version");
    if(!Array.isArray(input.slots)||input.slots.length!==8)invalid("Exactly eight accessory slots are required");
    const chosen=input.slots.filter((v):v is VariantId=>v!==null);
    if(chosen.some(v=>typeof v!=="string")||new Set(chosen).size!==chosen.length)invalid("Invalid or duplicate accessory variant");
    const scope="pinoria.wardrobe.accessories.apply";
    const replayed=await this.replay<Awaited<ReturnType<PinoriaWardrobeService["accessoryLoadout"]>>>(scope,input);
    if(replayed)return replayed;
    const current=await this.accessoryLoadout(input.studentProfileId);
    if(current.version!==input.expectedVersion)stale();
    const at=this.clock().toISOString(),nextVersion=current.version+1;
    const result={studentProfileId:input.studentProfileId,version:nextVersion,slots:[...input.slots]};
    const existingHeader=await this.db.prepare(`SELECT version FROM pinoria_accessory_loadouts WHERE student_profile_id=?`).bind(input.studentProfileId).first<{version:number}>();
    const header=!existingHeader?this.db.prepare(`INSERT INTO pinoria_accessory_loadouts(student_profile_id,version,last_command_key_hash,updated_at,updated_by_user_id) SELECT ?,1,?,?,? WHERE NOT EXISTS(SELECT 1 FROM pinoria_accessory_loadouts WHERE student_profile_id=?)`).bind(input.studentProfileId,input.idempotencyKeyHash,at,input.appliedByUserId,input.studentProfileId):this.db.prepare(`UPDATE pinoria_accessory_loadouts SET version=version+1,last_command_key_hash=?,updated_at=?,updated_by_user_id=? WHERE student_profile_id=? AND version=?`).bind(input.idempotencyKeyHash,at,input.appliedByUserId,input.studentProfileId,current.version);
    const statements:D1PreparedStatement[]=[header,this.db.prepare(`DELETE FROM pinoria_accessory_loadout_slots WHERE student_profile_id=? AND EXISTS(SELECT 1 FROM pinoria_accessory_loadouts WHERE student_profile_id=? AND version=? AND last_command_key_hash=?)`).bind(input.studentProfileId,input.studentProfileId,nextVersion,input.idempotencyKeyHash)];
    for(let i=0;i<8;i++)if(input.slots[i])statements.push(this.db.prepare(`INSERT INTO pinoria_accessory_loadout_slots(student_profile_id,slot_index,variant_id) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM pinoria_accessory_loadouts WHERE student_profile_id=? AND version=? AND last_command_key_hash=?)`).bind(input.studentProfileId,i+1,input.slots[i],input.studentProfileId,nextVersion,input.idempotencyKeyHash));
    const audit=createAuditEvent(context,"PINORIA_ACCESSORY_LOADOUT_CHANGED","student_profile",input.studentProfileId,{before:current.slots,after:result.slots,beforeVersion:current.version,afterVersion:nextVersion,idempotencyKeyHash:input.idempotencyKeyHash},undefined,at);
    statements.push(new AuditRepository(this.db).prepareAppend(audit));
    statements.push(this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`).bind(createCanonicalId<"command_receipt">(),scope,input.idempotencyKeyHash,input.requestFingerprint,createCanonicalId<"command_receipt">(),JSON.stringify(result),at));
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(error){const raced=await this.replay<typeof result>(scope,input);if(raced)return raced;mapPinoriaWardrobePersistenceError(error);}
    const committed=await this.replay<typeof result>(scope,input);if(!committed)stale();return committed;
  }
  async accessoryLoadout(studentProfileId:CanonicalId<"student_profile">){
    await this.requireLearner(studentProfileId);
    const header=await this.db.prepare(`SELECT version FROM pinoria_accessory_loadouts WHERE student_profile_id=?`).bind(studentProfileId).first<{version:number}>();
    const rows=(await this.db.prepare(`SELECT slot_index,variant_id FROM pinoria_accessory_loadout_slots WHERE student_profile_id=? ORDER BY slot_index`).bind(studentProfileId).all<{slot_index:number;variant_id:string}>()).results;
    const slots:(VariantId|null)[]=Array.from({length:8},()=>null);
    for(const row of rows)slots[row.slot_index-1]=parseCanonicalId<"pinoria_wearable_variant">(row.variant_id);
    return{studentProfileId,version:header?.version??0,slots};
  }
  async projection(studentProfileId:CanonicalId<"student_profile">):Promise<LoadoutProjection|null>{
    const character=await this.character(studentProfileId);if(!character)return null;
    return this.loadout(parseCanonicalId<"pinoria_character">(character.id),studentProfileId);
  }
  async renderProjection(studentProfileId:CanonicalId<"student_profile">):Promise<WardrobeRenderProjection|null>{const loadout=await this.projection(studentProfileId);if(!loadout)return null;const active=await this.resolveActiveSet(loadout.slots);const effectSlots={AURA_BACK:loadout.slots.AURA_BACK,AURA_GROUND:loadout.slots.AURA_GROUND,PATH_MARK:loadout.slots.PATH_MARK};return active?{mode:"SET_WEBM",webmAssetKey:active.webmAssetKey,activeSetId:active.id,slots:loadout.slots,effectSlots,suppressedStandardSlots:[...PINORIA_WARDROBE_STANDARD_SLOTS]}:{mode:"LAYERED",webmAssetKey:null,activeSetId:null,slots:loadout.slots,effectSlots,suppressedStandardSlots:[]};}
  async grant(context:RequestContext,input:GrantWardrobeVariantInput):Promise<GrantResult>{
    validateReplay(input);const source=sourceReference(input.sourceReference);
    const replayed=await this.replay<GrantResult>(GRANT_SCOPE,input);if(replayed)return replayed;
    await this.requireLearner(input.studentProfileId);const existing=await this.ownership(input.studentProfileId,input.variantId);
    if(existing)return this.recordExistingGrant(input,existing);if(await this.revocation(input.studentProfileId,input.variantId))revocationConflict("Previously revoked ownership requires an explicit restore flow");
    const variant=await this.activeVariant(input.variantId);if(!variant)catalogUnavailable();if((input.grantPolicy??"MVP_BOUNDED")==="MVP_BOUNDED"&&!mvpGrantable(variant))grantNotAllowed();
    const state=await this.db.prepare(`SELECT version FROM pinoria_wardrobe_state WHERE student_profile_id=?`).bind(input.studentProfileId).first<{version:number}>();
    const wardrobeVersion=state?.version??0,at=this.clock().toISOString();
    const result:GrantResult={studentProfileId:input.studentProfileId,variantId:input.variantId,alreadyOwned:false,provenance:input.provenance,sourceReference:source,acquiredAt:at};
    const audit=createAuditEvent(context,"PINORIA_WARDROBE_VARIANT_GRANTED","pinoria_wearable_variant",input.variantId,{studentProfileId:input.studentProfileId,provenance:input.provenance,sourceReference:source,grantPolicy:input.grantPolicy??"MVP_BOUNDED",wardrobeVersionBefore:wardrobeVersion,idempotencyKeyHash:input.idempotencyKeyHash},undefined,at);
    const stateMutation=wardrobeVersion===0?this.db.prepare(`INSERT INTO pinoria_wardrobe_state(student_profile_id,version,created_at,updated_at) VALUES(?,1,?,?)`).bind(input.studentProfileId,at,at):this.db.prepare(`UPDATE pinoria_wardrobe_state SET version=version+1,updated_at=? WHERE student_profile_id=? AND version=?`).bind(at,input.studentProfileId,wardrobeVersion);
    try{await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`INSERT INTO pinoria_manual_wearable_variant_grants(student_profile_id,variant_id,acquisition_provenance,source_reference,granted_by_user_id,granted_at,wardrobe_version_before,grant_policy) VALUES(?,?,?,?,?,?,?,?)`).bind(input.studentProfileId,input.variantId,input.provenance,source,input.grantedByUserId,at,wardrobeVersion,input.grantPolicy??"MVP_BOUNDED"),stateMutation,new AuditRepository(this.db).prepareAppend(audit),this.receipt(GRANT_SCOPE,input,input.variantId,result,at),
    ]);return result;}catch(error){const raced=await this.replay<GrantResult>(GRANT_SCOPE,input);if(raced)return raced;const acquired=await this.ownership(input.studentProfileId,input.variantId);if(acquired)return this.recordExistingGrant(input,acquired);mapPinoriaWardrobePersistenceError(error);}
  }
  async revoke(context:RequestContext,input:RevokeWardrobeVariantInput):Promise<RevokeResult>{
    validateReplay(input);const reason=revokeReason(input.reason);const replayed=await this.replay<RevokeResult>(REVOKE_SCOPE,input);if(replayed)return replayed;
    await this.requireLearner(input.studentProfileId);const existing=await this.ownership(input.studentProfileId,input.variantId);if(!existing)revocationConflict("Learner does not currently own this wearable variant");
    const equipped=await this.db.prepare(`SELECT 1 present FROM pinoria_character_loadouts l JOIN pinoria_character_loadout_slots s ON s.character_id=l.character_id WHERE l.student_profile_id=? AND s.variant_id=? LIMIT 1`).bind(input.studentProfileId,input.variantId).first<{present:number}>();if(equipped)revocationConflict("Unequip this wearable before revoking ownership");
    const state=await this.db.prepare(`SELECT version FROM pinoria_wardrobe_state WHERE student_profile_id=?`).bind(input.studentProfileId).first<{version:number}>(),wardrobeVersion=state?.version??0,at=this.clock().toISOString();
    const result:RevokeResult={studentProfileId:input.studentProfileId,variantId:input.variantId,revokedAt:at,reason};
    const audit=createAuditEvent(context,"PINORIA_WARDROBE_VARIANT_REVOKED","pinoria_wearable_variant",input.variantId,{studentProfileId:input.studentProfileId,reason,wardrobeVersionBefore:wardrobeVersion,idempotencyKeyHash:input.idempotencyKeyHash},undefined,at);
    const stateMutation=wardrobeVersion===0?this.db.prepare(`INSERT INTO pinoria_wardrobe_state(student_profile_id,version,created_at,updated_at) VALUES(?,1,?,?)`).bind(input.studentProfileId,at,at):this.db.prepare(`UPDATE pinoria_wardrobe_state SET version=version+1,updated_at=? WHERE student_profile_id=? AND version=?`).bind(at,input.studentProfileId,wardrobeVersion);
    try{await new D1AtomicWriter(this.db).commit([this.db.prepare(`INSERT INTO pinoria_wearable_variant_revocations(student_profile_id,variant_id,revoked_by_user_id,reason,revoked_at,wardrobe_version_before) VALUES(?,?,?,?,?,?)`).bind(input.studentProfileId,input.variantId,input.revokedByUserId,reason,at,wardrobeVersion),stateMutation,new AuditRepository(this.db).prepareAppend(audit),this.receipt(REVOKE_SCOPE,input,input.variantId,result,at)]);}catch(error){const raced=await this.replay<RevokeResult>(REVOKE_SCOPE,input);if(raced)return raced;mapPinoriaWardrobePersistenceError(error);}return result;
  }
  async apply(context:RequestContext,input:ApplyWardrobeLoadoutInput):Promise<LoadoutProjection>{
    validateReplay(input);const replayed=await this.replay<LoadoutProjection>(APPLY_SCOPE,input);if(replayed)return replayed;
    const prepared=await this.prepareApply(context,input);
    try{await new D1AtomicWriter(this.db).commit(prepared.statements);}catch(error){const raced=await this.replay<LoadoutProjection>(APPLY_SCOPE,input);if(raced)return raced;mapPinoriaWardrobePersistenceError(error);}
    const committed=await this.replay<LoadoutProjection>(APPLY_SCOPE,input);if(!committed)stale();return committed;
  }
  async prepareApply(context:RequestContext,input:ApplyWardrobeLoadoutInput):Promise<PreparedWardrobeLoadoutApply>{
    return this.prepareApplyValidated(context,input,null);
  }
  /** Shop-only preparation: purchase INSERT must precede these statements in the SAME atomic batch. */
  async prepareApplyForShopPurchase(context:RequestContext,input:ApplyWardrobeLoadoutInput,purchasedVariantId:VariantId):Promise<PreparedWardrobeLoadoutApply>{
    if(!Object.values(input.slots).includes(purchasedVariantId))invalid("Purchased variant must be selected in the loadout");
    return this.prepareApplyValidated(context,input,purchasedVariantId);
  }
  private async prepareApplyValidated(context:RequestContext,input:ApplyWardrobeLoadoutInput,purchasedVariantId:VariantId|null):Promise<PreparedWardrobeLoadoutApply>{
    validateReplay(input);validateSlots(input.slots);if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<0)invalid("expectedVersion must be a non-negative integer");
    await this.requireLearner(input.studentProfileId);const character=await this.character(input.studentProfileId);if(!character)characterRequired();
    const characterId=parseCanonicalId<"pinoria_character">(character.id),current=await this.loadoutRow(characterId),currentVersion=current?.version??0;if(currentVersion!==input.expectedVersion)stale();
    for(const slot of PINORIA_WARDROBE_SLOTS){
      const variantId=input.slots[slot];
      if(variantId&&variantId===purchasedVariantId){
        const candidate=await this.activeVariant(variantId);
        if(!candidate)catalogUnavailable();
        if(canonicalWardrobeSlot(candidate.slot)!==slot)slotMismatch();
      }else await this.validateSelection(input.studentProfileId,variantId,slot);
    }
    const at=this.clock().toISOString(),nextVersion=currentVersion+1,result:LoadoutProjection={characterId,studentProfileId:input.studentProfileId,version:nextVersion,slots:copySlots(input.slots)};
    const before=current?(await this.loadout(characterId,input.studentProfileId)).slots:emptySlots();
    const event=createAuditEvent(context,"PINORIA_WARDROBE_LOADOUT_CHANGED","pinoria_character",characterId,{studentProfileId:input.studentProfileId,before,after:result.slots,beforeVersion:currentVersion,afterVersion:nextVersion,idempotencyKeyHash:input.idempotencyKeyHash},undefined,at);
    const header=current?this.db.prepare(`UPDATE pinoria_character_loadouts SET last_command_key_hash=?,updated_at=?,version=version+1 WHERE character_id=? AND student_profile_id=? AND version=?`).bind(input.idempotencyKeyHash,at,characterId,input.studentProfileId,currentVersion):this.db.prepare(`INSERT INTO pinoria_character_loadouts(character_id,student_profile_id,pinoria_self_id,last_command_key_hash,version,created_at,updated_at) SELECT ?,?,?,?,1,?,? WHERE NOT EXISTS(SELECT 1 FROM pinoria_character_loadouts WHERE character_id=?)`).bind(characterId,input.studentProfileId,character.pinoria_self_id,input.idempotencyKeyHash,at,at,characterId);
    const slots:D1PreparedStatement[]=[];if(current)slots.push(this.db.prepare(`DELETE FROM pinoria_character_loadout_slots WHERE character_id=?`).bind(characterId));
    for(const slot of PINORIA_WARDROBE_SLOTS){const variantId=input.slots[slot];if(variantId)slots.push(this.db.prepare(`INSERT INTO pinoria_character_loadout_slots(character_id,slot,variant_id,loadout_version) VALUES(?,?,?,?)`).bind(characterId,slot,variantId,nextVersion));}
    return{result,statements:[header,this.conditionalReceipt(APPLY_SCOPE,input,characterId,result,at,nextVersion),...slots,this.projectionReconcile(input.studentProfileId,characterId,nextVersion,input.idempotencyKeyHash,at),this.conditionalAudit(event,characterId,nextVersion,input.idempotencyKeyHash)]};
  }
  private async loadout(characterId:CanonicalId<"pinoria_character">,studentProfileId:CanonicalId<"student_profile">):Promise<LoadoutProjection>{
    const row=await this.loadoutRow(characterId);if(!row)return{characterId,studentProfileId,version:0,slots:emptySlots()};
    const selected=(await this.db.prepare(`SELECT slot,variant_id,loadout_version FROM pinoria_character_loadout_slots WHERE character_id=? ORDER BY slot`).bind(characterId).all<LoadoutSlotRow>()).results;
    return{characterId,studentProfileId,version:row.version,slots:slotRows(selected)};
  }
  private loadoutRow(characterId:CanonicalId<"pinoria_character">){return this.db.prepare(`SELECT character_id,student_profile_id,pinoria_self_id,last_command_key_hash,version FROM pinoria_character_loadouts WHERE character_id=?`).bind(characterId).first<LoadoutRow>();}
  private character(studentProfileId:CanonicalId<"student_profile">){return this.db.prepare(`SELECT id,pinoria_self_id FROM pinoria_characters WHERE student_profile_id=?`).bind(studentProfileId).first<CharacterRow>();}
  private async requireLearner(studentProfileId:CanonicalId<"student_profile">){const row=await this.db.prepare(`SELECT id FROM student_profile_identity_view WHERE id=? AND status='ACTIVE'`).bind(studentProfileId).first<{id:string}>();if(!row)learnerUnavailable();}
  private activeVariant(variantId:VariantId){return this.db.prepare(`SELECT v.id,w.slot,w.rarity,v.status variant_status,w.status wearable_status,v.metadata_json variant_metadata_json FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE v.id=? AND v.status='ACTIVE' AND w.status='ACTIVE'`).bind(variantId).first<VariantRow>();}
  private ownership(studentProfileId:CanonicalId<"student_profile">,variantId:VariantId){return this.db.prepare(`SELECT acquisition_provenance,source_reference,acquired_at FROM (SELECT student_profile_id,variant_id,'WISH_DRAW' acquisition_provenance,source_draw_id source_reference,acquired_at FROM pinoria_student_wearable_variants UNION ALL SELECT student_profile_id,variant_id,acquisition_provenance,source_reference,granted_at acquired_at FROM pinoria_manual_wearable_variant_grants UNION ALL SELECT student_profile_id,variant_id,'SHOP_PURCHASE' acquisition_provenance,id source_reference,purchased_at acquired_at FROM pinoria_shop_purchases) owned WHERE student_profile_id=? AND variant_id=? AND NOT EXISTS(SELECT 1 FROM pinoria_wearable_variant_revocations r WHERE r.student_profile_id=owned.student_profile_id AND r.variant_id=owned.variant_id)`).bind(studentProfileId,variantId).first<OwnershipRow>();}
  private revocation(studentProfileId:CanonicalId<"student_profile">,variantId:VariantId){return this.db.prepare(`SELECT revoked_at FROM pinoria_wearable_variant_revocations WHERE student_profile_id=? AND variant_id=?`).bind(studentProfileId,variantId).first<{revoked_at:string}>();}
  private async validateSelection(studentProfileId:CanonicalId<"student_profile">,variantId:VariantId|null,expectedSlot:PinoriaWardrobeSlot){
    if(!variantId)return;const row=await this.db.prepare(`SELECT v.id,w.slot,w.rarity,v.status variant_status,w.status wearable_status,v.metadata_json variant_metadata_json FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE v.id=? AND (EXISTS(SELECT 1 FROM pinoria_student_wearable_variants o WHERE o.student_profile_id=? AND o.variant_id=v.id) OR EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants g WHERE g.student_profile_id=? AND g.variant_id=v.id) OR EXISTS(SELECT 1 FROM pinoria_shop_purchases p WHERE p.student_profile_id=? AND p.variant_id=v.id)) AND NOT EXISTS(SELECT 1 FROM pinoria_wearable_variant_revocations r WHERE r.student_profile_id=? AND r.variant_id=v.id)`).bind(variantId,studentProfileId,studentProfileId,studentProfileId,studentProfileId).first<VariantRow>();
    if(!row)unownedVariant();if(canonicalWardrobeSlot(row.slot)!==expectedSlot)slotMismatch();if(row.variant_status!=="ACTIVE"||row.wearable_status!=="ACTIVE")catalogUnavailable();
  }
  private async resolveActiveSet(slots:SlotSelection){const equipped=new Set(PINORIA_WARDROBE_SLOTS.map(slot=>slots[slot]).filter((id):id is VariantId=>Boolean(id)));const sets=(await this.db.prepare(`SELECT id,webm_asset_key FROM pinoria_ward_sets WHERE status='ACTIVE' AND webm_asset_key IS NOT NULL ORDER BY set_key`).all<{id:string;webm_asset_key:string}>()).results;for(const set of sets){const members=(await this.db.prepare(`SELECT variant_id FROM pinoria_ward_set_members WHERE set_id=? ORDER BY sort_order,variant_id`).bind(set.id).all<{variant_id:string}>()).results;if(members.length>0&&members.every(member=>equipped.has(parseCanonicalId<"pinoria_wearable_variant">(member.variant_id))))return{id:parseCanonicalId<"pinoria_ward_set">(set.id),webmAssetKey:set.webm_asset_key};}return null;}
  private async recordExistingGrant(input:GrantWardrobeVariantInput,existing:OwnershipRow):Promise<GrantResult>{
    const result:GrantResult={studentProfileId:input.studentProfileId,variantId:input.variantId,alreadyOwned:true,provenance:existing.acquisition_provenance,sourceReference:existing.source_reference,acquiredAt:existing.acquired_at},at=this.clock().toISOString();
    try{await new D1AtomicWriter(this.db).commit([this.receipt(GRANT_SCOPE,input,input.variantId,result,at)]);}catch(error){const replayed=await this.replay<GrantResult>(GRANT_SCOPE,input);if(replayed)return replayed;mapPinoriaWardrobePersistenceError(error);}return result;
  }
  private receipt(scope:string,input:WardrobeReplayEvidence,subjectId:CanonicalId,result:unknown,at:string){return this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`).bind(createCanonicalId<"command_receipt">(),scope,input.idempotencyKeyHash,input.requestFingerprint,subjectId,JSON.stringify(result),at);}
  private projectionReconcile(studentProfileId:CanonicalId<"student_profile">,characterId:CanonicalId<"pinoria_character">,version:number,keyHash:string,at:string){
    return this.db.prepare(`INSERT INTO pinoria_house_projection_stream(center_id,stream_kind,house_event_id,student_profile_id,visit_id,character_id,occurred_at,payload_json,created_at) SELECT v.center_id,'RECONCILE_REQUIRED',NULL,v.student_profile_id,v.id,c.id,?,json_object('reason','LOADOUT_CHANGED','loadoutVersion',l.version,'slots',json(COALESCE((SELECT json_group_object(s.slot,s.variant_id) FROM pinoria_character_loadout_slots s WHERE s.character_id=c.id),'{}'))),? FROM student_visits v JOIN pinoria_characters c ON c.student_profile_id=v.student_profile_id JOIN pinoria_character_loadouts l ON l.character_id=c.id WHERE v.student_profile_id=? AND v.checked_out_at IS NULL AND c.id=? AND l.version=? AND l.last_command_key_hash=?`).bind(at,at,studentProfileId,characterId,version,keyHash);
  }
  private conditionalAudit(event:ReturnType<typeof createAuditEvent>,characterId:CanonicalId<"pinoria_character">,version:number,keyHash:string){return this.db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM pinoria_character_loadouts WHERE character_id=? AND version=? AND last_command_key_hash=?)`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,characterId,version,keyHash);}
  private conditionalReceipt(scope:string,input:WardrobeReplayEvidence,characterId:CanonicalId<"pinoria_character">,result:LoadoutProjection,at:string,version:number){return this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM pinoria_character_loadouts WHERE character_id=? AND version=? AND last_command_key_hash=?)`).bind(createCanonicalId<"command_receipt">(),scope,input.idempotencyKeyHash,input.requestFingerprint,characterId,JSON.stringify(result),at,characterId,version,input.idempotencyKeyHash);}
  private async replay<T>(scope:string,input:WardrobeReplayEvidence):Promise<T|null>{const row=await this.db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(scope,input.idempotencyKeyHash).first<{request_fingerprint:string;result_json:string}>();if(!row)return null;if(row.request_fingerprint!==input.requestFingerprint)idempotencyConflict();return JSON.parse(row.result_json) as T;}
}
function emptySlots():SlotSelection{return{"HEAD/HAIR":null,FACE:null,HEADWEAR:null,OUTFIT:null,BACK:null,AURA_BACK:null,AURA_GROUND:null,PATH_MARK:null};}
function copySlots(value:SlotSelection):SlotSelection{return{"HEAD/HAIR":value["HEAD/HAIR"],FACE:value.FACE,HEADWEAR:value.HEADWEAR,OUTFIT:value.OUTFIT,BACK:value.BACK,AURA_BACK:value.AURA_BACK,AURA_GROUND:value.AURA_GROUND,PATH_MARK:value.PATH_MARK};}
function slotRows(rows:readonly LoadoutSlotRow[]):SlotSelection{const result=emptySlots();for(const row of rows)result[canonicalWardrobeSlot(row.slot)]=parseCanonicalId<"pinoria_wearable_variant">(row.variant_id);return result;}
export function canonicalWardrobeSlot(slot:TransitionalWearableSlot):PinoriaWardrobeSlot{return slot==="WINGS"?"BACK":slot;}
function validateSlots(value:SlotSelection){if(!value||typeof value!=="object")invalid("Wardrobe slots are invalid");const keys=Object.keys(value).sort(),expected=[...PINORIA_WARDROBE_SLOTS].sort();if(keys.length!==expected.length||keys.some((key,index)=>key!==expected[index]))invalid("Wardrobe slots must contain the canonical eight-slot taxonomy");}
function parseJson(value:string):unknown{return JSON.parse(value) as unknown;}
function mvpGrantable(variant:VariantRow):boolean{if(variant.rarity!=="COMMON")return false;const metadata=parseJson(variant.variant_metadata_json);return typeof metadata==="object"&&metadata!==null&&"wardrobeMvpGrantable" in metadata&&(metadata as {wardrobeMvpGrantable?:unknown}).wardrobeMvpGrantable===true;}
function validateReplay(input:WardrobeReplayEvidence){if(!HASH.test(input.idempotencyKeyHash)||!HASH.test(input.requestFingerprint))invalid("Wardrobe idempotency values must be lowercase SHA-256 hashes");}
function sourceReference(value:string){const result=value.trim();if(!result||result.length>160)invalid("Wardrobe sourceReference is invalid");return result;}
function revokeReason(value:string){const result=value.trim();if(!result||result.length>240)invalid("Wardrobe revoke reason is invalid");return result;}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function learnerUnavailable():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeLearnerUnavailable,message:"Active learner is unavailable for Wardrobe",category:"not_found",httpStatus:404});}
function characterRequired():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeCharacterRequired,message:"A canonical Pinoria character is required before applying a loadout",category:"conflict",httpStatus:409});}
function catalogUnavailable():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeCatalogUnavailable,message:"Wearable variant is unavailable in the active canonical catalog",category:"conflict",httpStatus:409});}
function grantNotAllowed():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeGrantNotAllowed,message:"This wearable variant is outside the bounded Wardrobe MVP grant policy",category:"forbidden",httpStatus:403});}
function unownedVariant():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeUnownedVariant,message:"Learner does not own the selected wearable variant",category:"forbidden",httpStatus:403});}
function slotMismatch():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeSlotMismatch,message:"Wearable variant is incompatible with the selected loadout slot",category:"conflict",httpStatus:409});}
function stale():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeStaleVersion,message:"Wardrobe loadout changed before this command could commit",category:"conflict",httpStatus:409});}
function idempotencyConflict():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeIdempotencyConflict,message:"Wardrobe idempotency key was reused with a different request",category:"conflict",httpStatus:409});}
function revocationConflict(message:string):never{throw new DomainError({code:ErrorCode.PinoriaWardrobeRevocationConflict,message,category:"conflict",httpStatus:409});}
export function mapPinoriaWardrobePersistenceError(error:unknown):never{const text=String(error);if(text.includes("PINORIA_ACCESSORY_STALE_VERSION"))stale();if(text.includes("PINORIA_ACCESSORY_CATALOG_UNAVAILABLE")||text.includes("PINORIA_ACCESSORY_CATALOG_IN_USE"))catalogUnavailable();if(text.includes("PINORIA_ACCESSORY_UNOWNED_VARIANT"))unownedVariant();if(text.includes("PINORIA_ACCESSORY_VARIANT_EQUIPPED"))revocationConflict("Unequip this accessory before revoking ownership");if(text.includes("PINORIA_ACCESSORY_LEARNER_UNAVAILABLE"))learnerUnavailable();if(text.includes("PINORIA_WARDROBE_STATE_CONFLICT"))stale();if(text.includes("PINORIA_WARDROBE_GRANT_NOT_ALLOWED"))grantNotAllowed();if(text.includes("PINORIA_WARDROBE_CATALOG_UNAVAILABLE"))catalogUnavailable();if(text.includes("PINORIA_WARDROBE_LEARNER_UNAVAILABLE")||text.includes("PINORIA_WARDROBE_SUBJECT_UNAVAILABLE"))learnerUnavailable();if(text.includes("PINORIA_WARDROBE_SLOT_MISMATCH"))slotMismatch();if(text.includes("PINORIA_WARDROBE_UNOWNED_VARIANT"))unownedVariant();if(text.includes("PINORIA_WARDROBE_CHARACTER_MISMATCH"))characterRequired();if(text.includes("PINORIA_WARDROBE_VARIANT_EQUIPPED"))revocationConflict("Unequip this wearable before revoking ownership");if(text.includes("UNIQUE constraint failed: pinoria_wearable_variant_revocations"))revocationConflict("Wearable ownership is already revoked");if(text.includes("UNIQUE constraint failed: command_receipts"))stale();throw error;}
