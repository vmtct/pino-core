import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { loadWishRules } from "./wish-rules-registry";
import { buildWishBannerSnapshot } from "./wish-banner-snapshot";
import { hashWishBannerSnapshot, parseWishBannerSnapshot, serializeWishBannerSnapshot, type WishBannerExperience } from "../domain/wish-banner-snapshot";
import { parseWishBannerExperienceJson, serializeWishBannerExperience } from "../domain/wish-presentation-config";
import type { WishRules } from "../domain/wish-types";

export interface WishBannerPoolDraftItem {
  wearableId: CanonicalId<"pinoria_wearable_item">;
  weight?: number;
}
export interface CreateWishBannerDraftInput {
  bannerKey:string; familyKey:string; bearerId:CanonicalId<"pinoria_wish_bearer">;
  signatureSetId:CanonicalId<"pinoria_wearable_set">; rulesVersion:string;
  startsAt:string; endsAt:string; displayName:string; storyHook:string; heroAssetKey:string; regionKey:string; presentation?:WishBannerExperience|undefined;
  pools:{offBannerMythic:readonly WishBannerPoolDraftItem[];rare:readonly WishBannerPoolDraftItem[];common:readonly WishBannerPoolDraftItem[]};
}
export type UpdateWishBannerDraftInput=Omit<CreateWishBannerDraftInput,"bannerKey">;

interface BannerAdminRow {
  id:string;banner_key:string;family_key:string;bearer_id:string;signature_set_id:string;rules_version:string;
  status:"DRAFT"|"SCHEDULED"|"ACTIVE"|"RETIRED";starts_at:string;ends_at:string;display_name:string|null;
  story_hook:string|null;hero_asset_key:string|null;region_key:string|null;presentation_json:string;definition_snapshot_json:string|null;
  definition_hash:string|null;release_phase_id:string|null;featured_slot:number|null;release_role:"NEW"|"RERUN"|"SEASONAL"|null;created_at:string;updated_at:string;version:number;
}

interface WearableCatalogRow { id:string;key:string;displayName:string;slot:string;rarity:string;setId:string|null;metadataJson:string;status:string;version:number }

type LifecycleAction="EDIT"|"SCHEDULE"|"ACTIVATE"|"RETIRE";

export class FounderWishBannerService {
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}

  async list(){
    const rows=(await this.db.prepare(`SELECT id,banner_key,family_key,bearer_id,signature_set_id,rules_version,status,
      starts_at,ends_at,display_name,story_hook,hero_asset_key,region_key,presentation_json,definition_snapshot_json,definition_hash,release_phase_id,featured_slot,release_role,
      created_at,updated_at,version FROM pinoria_wish_banners ORDER BY starts_at DESC,id DESC LIMIT 200`)
      .all<BannerAdminRow>()).results;
    return rows.map(projectAdminRow);
  }

  async catalog(){
    const [bearers,sets,wearables,variants]=await Promise.all([
      this.db.prepare(`SELECT id,bearer_key key,display_name displayName,title,status,version FROM pinoria_wish_bearers ORDER BY display_name,id`).all(),
      this.db.prepare(`SELECT id,set_key key,bearer_id bearerId,display_name displayName,status,version FROM pinoria_wearable_sets ORDER BY display_name,id`).all(),
      this.db.prepare(`SELECT id,wearable_key key,display_name displayName,slot,rarity,set_id setId,metadata_json metadataJson,status,version FROM pinoria_wearable_items ORDER BY rarity DESC,display_name,id`).all<WearableCatalogRow>(),
      this.db.prepare(`SELECT id,wearable_id wearableId,variant_key key,display_name displayName,status FROM pinoria_wearable_variants ORDER BY wearable_id,variant_key,id`).all(),
    ]);
    return {bearers:bearers.results,sets:sets.results,wearables:wearables.results.map((row)=>{const {metadataJson,...item}=row;return {...item,metadata:JSON.parse(metadataJson) as unknown};}),variants:variants.results};
  }

  async get(bannerId:CanonicalId<"pinoria_wish_banner">){
    const row=await this.row(bannerId);if(!row)notFound();
    return {...projectAdminRow(row),snapshot:row.definition_snapshot_json?parseWishBannerSnapshot(row.definition_snapshot_json):null};
  }
  async createDraft(context:RequestContext,input:CreateWishBannerDraftInput){
    validateDraftInput(input);await loadWishRules(this.db,input.rulesVersion);
    const bannerId=createCanonicalId<"pinoria_wish_banner">(),at=this.clock().toISOString();
    const statements:D1PreparedStatement[]=[this.db.prepare(`INSERT INTO pinoria_wish_banners(
      id,banner_key,family_key,bearer_id,signature_set_id,rules_version,status,starts_at,ends_at,
      created_at,updated_at,version,display_name,story_hook,hero_asset_key,region_key,presentation_json
    ) VALUES(?,?,?,?,?,?,'DRAFT',?,?,?,?,1,?,?,?,?,?)`).bind(
      bannerId,input.bannerKey,input.familyKey,input.bearerId,input.signatureSetId,input.rulesVersion,
      input.startsAt,input.endsAt,at,at,input.displayName,input.storyHook,input.heroAssetKey,input.regionKey,serializeWishBannerExperience(input.presentation),
    )];
    for(const [kind,items] of poolGroups(input))for(const item of items)statements.push(this.db.prepare(`
      INSERT INTO pinoria_wish_banner_pool_entries(id,banner_id,wearable_id,pool_kind,weight) VALUES(?,?,?,?,?)
    `).bind(createCanonicalId<"pinoria_wish_pool_entry">(),bannerId,item.wearableId,kind,item.weight??1));
    statements.push(new AuditRepository(this.db).prepareAppend(createAuditEvent(
      context,"PINORIA_WISH_BANNER_DRAFT_CREATED","pinoria_wish_banner",bannerId,
      {bannerKey:input.bannerKey,familyKey:input.familyKey,rulesVersion:input.rulesVersion},undefined,at,
    )));
    try{await this.db.batch(statements);}catch(error){mapWriteError(error);}
    return this.get(bannerId);
  }

  async updateDraft(context:RequestContext,bannerId:CanonicalId<"pinoria_wish_banner">,expectedVersion:number,input:UpdateWishBannerDraftInput){
    const row=await this.requireVersion(bannerId,expectedVersion,"DRAFT");if(row.release_phase_id)invalidState("Release-phase assigned Wish banner must be replaced, not edited");const full={bannerKey:row.banner_key,...input};
    validateDraftInput(full);await loadWishRules(this.db,input.rulesVersion);
    const at=this.clock().toISOString(),statements:D1PreparedStatement[]=[
      this.lifecycleGuard(bannerId,"EDIT",expectedVersion,null,at),
      this.db.prepare(`DELETE FROM pinoria_wish_banner_pool_entries WHERE banner_id=?`).bind(bannerId),
      this.db.prepare(`UPDATE pinoria_wish_banners SET family_key=?,bearer_id=?,signature_set_id=?,rules_version=?,starts_at=?,ends_at=?,display_name=?,story_hook=?,hero_asset_key=?,region_key=?,presentation_json=?,updated_at=?,version=version+1 WHERE id=? AND status='DRAFT' AND version=?`).bind(input.familyKey,input.bearerId,input.signatureSetId,input.rulesVersion,input.startsAt,input.endsAt,input.displayName,input.storyHook,input.heroAssetKey,input.regionKey,serializeWishBannerExperience(input.presentation),at,bannerId,expectedVersion),
    ];
    for(const [kind,items] of poolGroups(input))for(const item of items)statements.push(this.db.prepare(`INSERT INTO pinoria_wish_banner_pool_entries(id,banner_id,wearable_id,pool_kind,weight) VALUES(?,?,?,?,?)`).bind(createCanonicalId<"pinoria_wish_pool_entry">(),bannerId,item.wearableId,kind,item.weight??1));
    statements.push(new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_WISH_BANNER_DRAFT_EDITED","pinoria_wish_banner",bannerId,{expectedVersion,nextVersion:expectedVersion+1},undefined,at)));
    try{await this.db.batch(statements);}catch(error){mapEditError(error);}
    return this.get(bannerId);
  }

  async validateDraft(bannerId:CanonicalId<"pinoria_wish_banner">){
    const row=await this.row(bannerId);if(!row)notFound();
    if(row.status!=="DRAFT")invalidState("Only DRAFT banners can be validated against live catalog state");
    try{
      const snapshot=await buildWishBannerSnapshot(this.db,bannerId),hash=await hashWishBannerSnapshot(snapshot);
      const rules=await loadWishRules(this.db,row.rules_version);
      return {valid:true,definitionHash:hash,snapshot,rules:rulesPreview(rules),issues:[] as string[]};
    }catch(error){
      if(error instanceof DomainError)return {valid:false,definitionHash:null,snapshot:null,rules:null,issues:[error.message]};
      throw error;
    }
  }
  async schedule(context:RequestContext,bannerId:CanonicalId<"pinoria_wish_banner">,expectedVersion:number){
    const row=await this.requireVersion(bannerId,expectedVersion,"DRAFT");
    if(Date.parse(row.ends_at)<=this.clock().getTime())invalidState("Cannot schedule a Wish banner whose window has already ended");
    const snapshot=await buildWishBannerSnapshot(this.db,bannerId),hash=await hashWishBannerSnapshot(snapshot);
    const at=this.clock().toISOString(),event=this.lifecycleGuard(bannerId,"SCHEDULE",expectedVersion,hash,at);
    const update=this.db.prepare(`UPDATE pinoria_wish_banners SET status='SCHEDULED',definition_snapshot_json=?,definition_hash=?,
      updated_at=?,version=version+1 WHERE id=? AND status='DRAFT' AND version=?`)
      .bind(serializeWishBannerSnapshot(snapshot),hash,at,bannerId,expectedVersion);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(
      context,"PINORIA_WISH_BANNER_SCHEDULED","pinoria_wish_banner",bannerId,
      {definitionHash:hash,startsAt:row.starts_at,endsAt:row.ends_at,rulesVersion:row.rules_version},undefined,at,
    ));
    try{await this.db.batch([event,update,audit]);}catch(error){mapLifecycleError(error);}
    return this.get(bannerId);
  }

  async activate(context:RequestContext,bannerId:CanonicalId<"pinoria_wish_banner">,expectedVersion:number){
    const row=await this.requireVersion(bannerId,expectedVersion,"SCHEDULED"),now=this.clock();
    if(now.getTime()<Date.parse(row.starts_at)||now.getTime()>=Date.parse(row.ends_at))invalidState("Wish banner can activate only inside its scheduled window");
    const hash=requiredHash(row),at=now.toISOString();
    await this.commitSimpleLifecycle(context,row,"ACTIVATE","ACTIVE",expectedVersion,hash,at);
    return this.get(bannerId);
  }

  async retire(context:RequestContext,bannerId:CanonicalId<"pinoria_wish_banner">,expectedVersion:number){
    const row=await this.row(bannerId);if(!row)notFound();
    if(row.version!==expectedVersion)stale();
    if(row.status!=="SCHEDULED"&&row.status!=="ACTIVE")invalidState("Only SCHEDULED or ACTIVE Wish banners can retire");
    const hash=requiredHash(row),at=this.clock().toISOString();
    await this.commitSimpleLifecycle(context,row,"RETIRE","RETIRED",expectedVersion,hash,at);
    return this.get(bannerId);
  }
  private async commitSimpleLifecycle(
    context:RequestContext,row:BannerAdminRow,action:LifecycleAction,nextStatus:"ACTIVE"|"RETIRED",
    expectedVersion:number,hash:string,at:string,
  ):Promise<void>{
    const guard=this.lifecycleGuard(row.id as CanonicalId<"pinoria_wish_banner">,action,expectedVersion,hash,at);
    const update=this.db.prepare(`UPDATE pinoria_wish_banners SET status=?,updated_at=?,version=version+1
      WHERE id=? AND version=?`).bind(nextStatus,at,row.id,expectedVersion);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(
      context,`PINORIA_WISH_BANNER_${action}D`,"pinoria_wish_banner",row.id as CanonicalId<"pinoria_wish_banner">,
      {definitionHash:hash,fromStatus:row.status,toStatus:nextStatus},undefined,at,
    ));
    try{await this.db.batch([guard,update,audit]);}catch(error){mapLifecycleError(error);}
  }

  private lifecycleGuard(
    bannerId:CanonicalId<"pinoria_wish_banner">,action:LifecycleAction,expectedVersion:number,hash:string|null,at:string,
  ){
    return this.db.prepare(`INSERT INTO pinoria_wish_banner_lifecycle_events(
      id,banner_id,action,expected_version,definition_hash,created_at
    ) VALUES(?,?,?,?,?,?)`).bind(
      createCanonicalId<"pinoria_wish_banner_lifecycle_event">(),bannerId,action,expectedVersion,hash,at,
    );
  }

  private async requireVersion(
    bannerId:CanonicalId<"pinoria_wish_banner">,expectedVersion:number,status:BannerAdminRow["status"],
  ):Promise<BannerAdminRow>{
    const row=await this.row(bannerId);if(!row)notFound();
    if(row.version!==expectedVersion)stale();
    if(row.status!==status)invalidState(`Wish banner must be ${status}`);
    return row;
  }
  private row(bannerId:CanonicalId<"pinoria_wish_banner">):Promise<BannerAdminRow|null>{
    return this.db.prepare(`SELECT id,banner_key,family_key,bearer_id,signature_set_id,rules_version,status,
      starts_at,ends_at,display_name,story_hook,hero_asset_key,region_key,presentation_json,definition_snapshot_json,definition_hash,release_phase_id,featured_slot,release_role,
      created_at,updated_at,version FROM pinoria_wish_banners WHERE id=?`).bind(bannerId).first<BannerAdminRow>();
  }
}

function projectAdminRow(row:BannerAdminRow){
  return {
    id:row.id,key:row.banner_key,familyKey:row.family_key,bearerId:row.bearer_id,signatureSetId:row.signature_set_id,
    rulesVersion:row.rules_version,status:row.status,startsAt:row.starts_at,endsAt:row.ends_at,
    displayName:row.display_name,storyHook:row.story_hook,heroAssetKey:row.hero_asset_key,regionKey:row.region_key,
    presentation:parseWishBannerExperienceJson(row.presentation_json),definitionHash:row.definition_hash,releasePhaseId:row.release_phase_id,featuredSlot:row.featured_slot,releaseRole:row.release_role,version:row.version,createdAt:row.created_at,updatedAt:row.updated_at,
  };
}

function poolGroups(input:Pick<CreateWishBannerDraftInput,"pools">){
  return [
    ["OFF_BANNER",input.pools.offBannerMythic],
    ["RARE_POOL",input.pools.rare],
    ["COMMON_POOL",input.pools.common],
  ] as const;
}
function validateDraftInput(input:CreateWishBannerDraftInput):void{
  for(const [label,value,max] of [
    ["bannerKey",input.bannerKey,120],["familyKey",input.familyKey,80],["displayName",input.displayName,160],
    ["storyHook",input.storyHook,500],["heroAssetKey",input.heroAssetKey,220],["regionKey",input.regionKey,100],
  ] as const)if(!value.trim()||value.trim().length>max)invalid(`${label} is invalid`);
  const start=Date.parse(input.startsAt),end=Date.parse(input.endsAt);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)invalid("Wish banner schedule is invalid");
  const all=poolGroups(input).flatMap(([,items])=>items);
  if(poolGroups(input).some(([,items])=>items.length===0))invalid("Every Wish reward pool must contain at least one wearable");
  if(new Set(all.map((item)=>item.wearableId)).size!==all.length)invalid("A wearable can appear only once in a Wish banner pool");
  if(all.some((item)=>item.weight!==undefined&&(!Number.isFinite(item.weight)||item.weight<=0)))invalid("Wish pool weight must be positive");
}

function rulesPreview(rules:WishRules){
  return {
    version:rules.version,rareBaseRate:rules.rareBaseRate,rareHardPity:rules.rareHardPity,
    mythicBaseRate:rules.mythicBaseRate,mythicSoftPity:rules.mythicSoftPity,mythicHardPity:rules.mythicHardPity,
    mythicRateByPity:rules.mythicRateByPity,featuredMythicRate:rules.featuredMythicRate,
    perfectMemoryRate:rules.perfectMemoryRate,echoByRarity:rules.echoByRarity,
  };
}

function requiredHash(row:BannerAdminRow):string{
  if(!row.definition_hash||!row.definition_snapshot_json)invalidState("Published Wish banner snapshot is missing");
  return row.definition_hash;
}
function invalid(message:string):never{
  throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});
}
function notFound():never{
  throw new DomainError({code:ErrorCode.PinoriaWishBannerUnavailable,message:"Wish banner was not found",category:"not_found",httpStatus:404});
}
function invalidState(message:string):never{
  throw new DomainError({code:ErrorCode.PinoriaWishBannerInvalidState,message,category:"conflict",httpStatus:409});
}
function stale():never{
  throw new DomainError({code:ErrorCode.PinoriaWishBannerStaleVersion,message:"Wish banner version is stale",category:"conflict",httpStatus:409});
}
function overlap():never{
  throw new DomainError({code:ErrorCode.PinoriaWishBannerOverlap,message:"Wish banner window overlaps another scheduled or active banner in the same family",category:"conflict",httpStatus:409});
}
function mapWriteError(error:unknown):never{
  const text=String(error);
  if(text.includes("UNIQUE constraint failed: pinoria_wish_banners.banner_key"))invalid("Wish banner key already exists");
  if(text.includes("PINORIA_WISH_SIGNATURE_BEARER_MISMATCH"))invalid("Signature set does not belong to the selected bearer");
  if(text.includes("PINORIA_WISH_POOL_RARITY_MISMATCH"))invalid("Wish pool rarity does not match its pool type");
  throw error;
}
function mapEditError(error:unknown):never{
  const text=String(error);
  if(text.includes("PINORIA_WISH_BANNER_STALE_OR_INVALID_STATE"))stale();
  if(text.includes("PINORIA_WISH_SIGNATURE_BEARER_MISMATCH")||text.includes("PINORIA_WISH_POOL_RARITY_MISMATCH"))mapWriteError(error);
  throw error;
}
function mapLifecycleError(error:unknown):never{
  const text=String(error);
  if(text.includes("PINORIA_WISH_BANNER_WINDOW_OVERLAP"))overlap();if(text.includes("PINORIA_WISH_BANNER_PHASE_MISMATCH"))invalidState("Wish banner does not match its release phase");if(text.includes("PINORIA_WISH_BANNER_PHASE_SLOT_OCCUPIED"))throw new DomainError({code:ErrorCode.PinoriaWishReleasePhaseSlotOccupied,message:"Wish release phase featured slot is already occupied",category:"conflict",httpStatus:409});
  if(text.includes("PINORIA_WISH_BANNER_STALE_OR_INVALID_STATE"))stale();
  if(text.includes("PINORIA_WISH_BANNER_INVALID_TRANSITION")||text.includes("PINORIA_WISH_SCHEDULED_BANNER_IMMUTABLE")||text.includes("PINORIA_WISH_ACTIVE_BANNER_IMMUTABLE"))invalidState("Wish banner lifecycle transition is invalid");
  throw error;
}
