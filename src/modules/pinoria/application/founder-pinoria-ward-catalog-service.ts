import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {wardRenderMetadataValidationIssue,wardRenderValidationIssue,type WardRenderMode} from "../domain/ward-render-contract";
export type {WardRenderMode} from "../domain/ward-render-contract";

export type WardCatalogStatus="DRAFT"|"ACTIVE"|"ARCHIVED";
export type WardGender="ALL"|"FEMALE"|"MALE";
export type WardItemType="WEARABLE"|"ACCESSORY";
export type WardWearableKind="STANDARD"|"AURA_BACK"|"AURA_GROUND"|"PATH_MARK";
export type WardSlot="HEAD/HAIR"|"FACE"|"HEADWEAR"|"OUTFIT"|"BACK"|"AURA_BACK"|"AURA_GROUND"|"PATH_MARK";
type JsonObject=Record<string,unknown>;

export interface WardItemDraftInput{
  key:string;displayName:string;descriptionText:string;itemType:WardItemType;wearableKind:WardWearableKind|null;slot:WardSlot|null;collectionKey:string|null;
  seasonKey:string|null;gender:WardGender;rarityStars:number;tags:string[];metadata?:JsonObject|undefined;
}
export interface WardItemEditInput extends Omit<WardItemDraftInput,"key">{
  status:WardCatalogStatus;defaultVariantId:CanonicalId<"pinoria_wearable_variant">|null;
}
export interface WardVariantDraftInput{
  key:string;wearableId:CanonicalId<"pinoria_wearable_item">;displayName:string;renderMode:WardRenderMode;
  assetKey:string|null;posterAssetKey:string|null;renderMetadata?:JsonObject|undefined;
  assetRevision:string|null;assetChecksum:string|null;metadata?:JsonObject|undefined;
}
export interface WardVariantEditInput extends Omit<WardVariantDraftInput,"key"|"wearableId">{
  status:WardCatalogStatus;
}

type ItemRow={id:string;key:string;displayName:string;descriptionText:string;itemType:WardItemType;wearableKind:WardWearableKind|null;slot:WardSlot|null;collectionKey:string|null;seasonKey:string|null;gender:WardGender;rarityStars:number;tagsJson:string;status:WardCatalogStatus;version:number;defaultVariantId:string|null;metadataJson:string;variantCount:number;wishBannerCount:number;ownerCount:number};
type VariantRow={id:string;wearableId:string;key:string;displayName:string;renderMode:WardRenderMode;assetKey:string|null;posterAssetKey:string|null;renderMetadataJson:string;assetRevision:string|null;assetChecksum:string|null;metadataJson:string;status:WardCatalogStatus;version:number};

export class FounderPinoriaWardCatalogService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}

  async catalog(){
    const [items,variants]=await Promise.all([
      this.db.prepare(`SELECT w.id,w.wearable_key key,w.display_name displayName,w.description_text descriptionText,w.item_type itemType,w.wearable_kind wearableKind,w.slot,w.collection_key collectionKey,w.season_key seasonKey,w.gender,w.rarity_stars rarityStars,w.tags_json tagsJson,w.status,w.version,w.default_variant_id defaultVariantId,w.metadata_json metadataJson,(SELECT COUNT(*) FROM pinoria_wearable_variants v WHERE v.wearable_id=w.id) variantCount,(SELECT COUNT(DISTINCT p.banner_id) FROM pinoria_wish_banner_pool_entries p WHERE p.wearable_id=w.id) wishBannerCount,(SELECT COUNT(DISTINCT o.student_profile_id) FROM (SELECT student_profile_id,variant_id FROM pinoria_student_wearable_variants UNION ALL SELECT student_profile_id,variant_id FROM pinoria_manual_wearable_variant_grants UNION ALL SELECT student_profile_id,variant_id FROM pinoria_shop_purchases) o JOIN pinoria_wearable_variants ov ON ov.id=o.variant_id WHERE ov.wearable_id=w.id) ownerCount FROM pinoria_wearable_items w ORDER BY CASE w.status WHEN 'ACTIVE' THEN 0 WHEN 'DRAFT' THEN 1 ELSE 2 END,w.display_name,w.id`).all<ItemRow>(),
      this.db.prepare(`SELECT id,wearable_id wearableId,variant_key key,display_name displayName,render_mode renderMode,asset_key assetKey,poster_asset_key posterAssetKey,render_metadata_json renderMetadataJson,asset_revision assetRevision,asset_checksum assetChecksum,metadata_json metadataJson,status,version FROM pinoria_wearable_variants ORDER BY wearable_id,display_name,id`).all<VariantRow>(),
    ]);
    return{items:items.results.map(projectItem),variants:variants.results.map(projectVariant)};
  }
  async createItem(context:RequestContext,input:WardItemDraftInput){
    validateItem(input);const id=createCanonicalId<"pinoria_wearable_item">(),at=this.clock().toISOString();
    const write=this.db.prepare(`INSERT INTO pinoria_wearable_items(id,wearable_key,display_name,item_type,wearable_kind,slot,rarity,set_id,metadata_json,status,created_at,updated_at,version,description_text,collection_key,season_key,gender,rarity_stars,tags_json,default_variant_id) VALUES(?,?,?,?,?,?, 'COMMON',NULL,?,'DRAFT',?,?,1,?,?,?,?,?,?,NULL)`).bind(id,input.key,input.displayName,input.itemType,input.wearableKind,input.slot,metadataJson(input.metadata),at,at,input.descriptionText,input.collectionKey,input.seasonKey,input.gender,input.rarityStars,JSON.stringify(input.tags));
    await this.commit(context,"PINORIA_WARD_CATALOG_ITEM_CREATED","pinoria_wearable_item",id,write,{key:input.key,itemType:input.itemType,wearableKind:input.wearableKind,slot:input.slot,gender:input.gender,rarityStars:input.rarityStars});
    return this.item(id);
  }

  async updateItem(context:RequestContext,id:CanonicalId<"pinoria_wearable_item">,expectedVersion:number,input:WardItemEditInput){
    validateItem(input);validateStatus(input.status);const current=await this.item(id);validateTransition(current.status,input.status);if(input.status==="ACTIVE"&&!input.defaultVariantId)invalid("ACTIVE wearable requires a default ACTIVE variant");if(input.defaultVariantId)await this.requireVariantForItem(input.defaultVariantId,id,input.status==="ACTIVE");
    const at=this.clock().toISOString(),write=this.db.prepare(`UPDATE pinoria_wearable_items SET display_name=?,description_text=?,item_type=?,wearable_kind=?,slot=?,collection_key=?,season_key=?,gender=?,rarity_stars=?,tags_json=?,default_variant_id=?,metadata_json=?,status=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND status<>'ARCHIVED'`).bind(input.displayName,input.descriptionText,input.itemType,input.wearableKind,input.slot,input.collectionKey,input.seasonKey,input.gender,input.rarityStars,JSON.stringify(input.tags),input.defaultVariantId,metadataJson(input.metadata),input.status,at,id,expectedVersion);
    await this.commitVersioned(context,"PINORIA_WARD_CATALOG_ITEM_EDITED","pinoria_wearable_item",id,write,expectedVersion,{status:input.status,itemType:input.itemType,wearableKind:input.wearableKind,slot:input.slot,gender:input.gender,rarityStars:input.rarityStars});
    return this.item(id);
  }
  async createVariant(context:RequestContext,input:WardVariantDraftInput){
    validateVariant(input);await this.requireItem(input.wearableId);const id=createCanonicalId<"pinoria_wearable_variant">(),at=this.clock().toISOString();
    const write=this.db.prepare(`INSERT INTO pinoria_wearable_variants(id,wearable_id,variant_key,display_name,status,created_at,updated_at,metadata_json,version,render_mode,asset_key,poster_asset_key,render_metadata_json,asset_revision,asset_checksum) VALUES(?,?,?,?,'DRAFT',?,?,?,1,?,?,?,?,?,?)`).bind(id,input.wearableId,input.key,input.displayName,at,at,metadataJson(input.metadata),input.renderMode,input.assetKey,input.posterAssetKey,metadataJson(input.renderMetadata),input.assetRevision,input.assetChecksum);
    await this.commit(context,"PINORIA_WARD_CATALOG_VARIANT_CREATED","pinoria_wearable_variant",id,write,{key:input.key,wearableId:input.wearableId,renderMode:input.renderMode});
    return this.variant(id);
  }

  async updateVariant(context:RequestContext,id:CanonicalId<"pinoria_wearable_variant">,expectedVersion:number,input:WardVariantEditInput){
    validateVariant(input);validateStatus(input.status);const current=await this.variant(id);validateTransition(current.status,input.status);await this.requireItem(current.wearableId as CanonicalId<"pinoria_wearable_item">);
    const at=this.clock().toISOString(),write=this.db.prepare(`UPDATE pinoria_wearable_variants SET display_name=?,render_mode=?,asset_key=?,poster_asset_key=?,render_metadata_json=?,asset_revision=?,asset_checksum=?,metadata_json=?,status=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND status<>'ARCHIVED'`).bind(input.displayName,input.renderMode,input.assetKey,input.posterAssetKey,metadataJson(input.renderMetadata),input.assetRevision,input.assetChecksum,metadataJson(input.metadata),input.status,at,id,expectedVersion);
    await this.commitVersioned(context,"PINORIA_WARD_CATALOG_VARIANT_EDITED","pinoria_wearable_variant",id,write,expectedVersion,{status:input.status,renderMode:input.renderMode});
    return this.variant(id);
  }
  private async item(id:CanonicalId<"pinoria_wearable_item">){
    const row=await this.db.prepare(`SELECT w.id,w.wearable_key key,w.display_name displayName,w.description_text descriptionText,w.item_type itemType,w.wearable_kind wearableKind,w.slot,w.collection_key collectionKey,w.season_key seasonKey,w.gender,w.rarity_stars rarityStars,w.tags_json tagsJson,w.status,w.version,w.default_variant_id defaultVariantId,w.metadata_json metadataJson,(SELECT COUNT(*) FROM pinoria_wearable_variants v WHERE v.wearable_id=w.id) variantCount,(SELECT COUNT(DISTINCT p.banner_id) FROM pinoria_wish_banner_pool_entries p WHERE p.wearable_id=w.id) wishBannerCount,(SELECT COUNT(DISTINCT o.student_profile_id) FROM (SELECT student_profile_id,variant_id FROM pinoria_student_wearable_variants UNION ALL SELECT student_profile_id,variant_id FROM pinoria_manual_wearable_variant_grants UNION ALL SELECT student_profile_id,variant_id FROM pinoria_shop_purchases) o JOIN pinoria_wearable_variants ov ON ov.id=o.variant_id WHERE ov.wearable_id=w.id) ownerCount FROM pinoria_wearable_items w WHERE w.id=?`).bind(id).first<ItemRow>();
    if(!row)notFound();return projectItem(row);
  }
  private async variant(id:CanonicalId<"pinoria_wearable_variant">){
    const row=await this.db.prepare(`SELECT id,wearable_id wearableId,variant_key key,display_name displayName,render_mode renderMode,asset_key assetKey,poster_asset_key posterAssetKey,render_metadata_json renderMetadataJson,asset_revision assetRevision,asset_checksum assetChecksum,metadata_json metadataJson,status,version FROM pinoria_wearable_variants WHERE id=?`).bind(id).first<VariantRow>();
    if(!row)notFound();return projectVariant(row);
  }
  private async requireItem(id:CanonicalId<"pinoria_wearable_item">){
    const row=await this.db.prepare(`SELECT status FROM pinoria_wearable_items WHERE id=?`).bind(id).first<{status:WardCatalogStatus}>();
    if(!row||row.status==="ARCHIVED")notFound();
  }
  private async requireVariantForItem(variantId:CanonicalId<"pinoria_wearable_variant">,itemId:CanonicalId<"pinoria_wearable_item">,activeRequired=false){
    const row=await this.db.prepare(`SELECT status FROM pinoria_wearable_variants WHERE id=? AND wearable_id=? AND status<>'ARCHIVED'`).bind(variantId,itemId).first<{status:WardCatalogStatus}>();
    if(!row)invalid("Default variant must belong to the item and remain available");
    if(activeRequired&&row.status!=="ACTIVE")invalid("ACTIVE wearable requires a default ACTIVE variant");
  }
  private async commit(context:RequestContext,action:string,subjectType:string,subjectId:string,write:D1PreparedStatement,payload:JsonObject){
    const at=this.clock().toISOString();
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,action,subjectType,subjectId as never,payload,undefined,at));
    try{await this.db.batch([write,audit]);}catch(error){mapWriteError(error);}
  }
  private async commitVersioned(context:RequestContext,action:string,subjectType:string,subjectId:string,write:D1PreparedStatement,expectedVersion:number,payload:JsonObject){
    const at=this.clock().toISOString(),catalogType=subjectType==="pinoria_wearable_item"?"ITEM":"VARIANT";
    const guard=this.db.prepare(`INSERT INTO pinoria_ward_catalog_lifecycle_events(id,subject_type,subject_id,action,expected_version,created_at) VALUES(?,?,?,'EDIT',?,?)`).bind(createCanonicalId<"pinoria_ward_catalog_lifecycle_event">(),catalogType,subjectId,expectedVersion,at);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,action,subjectType,subjectId as never,{...payload,expectedVersion,nextVersion:expectedVersion+1},undefined,at));
    try{await this.db.batch([guard,write,audit]);}catch(error){mapWriteError(error);}
  }
}

function projectItem(row:ItemRow){
  const{tagsJson,metadataJson,...rest}=row;
  return{...rest,tags:JSON.parse(tagsJson) as string[],metadata:JSON.parse(metadataJson) as JsonObject};
}
function projectVariant(row:VariantRow){
  const{renderMetadataJson,metadataJson,...rest}=row;
  return{...rest,renderMetadata:JSON.parse(renderMetadataJson) as JsonObject,metadata:JSON.parse(metadataJson) as JsonObject};
}
function validateItem(input:WardItemDraftInput|WardItemEditInput){
  if("key" in input)validateKey(input.key,120);validateText(input.displayName,140,"Wearable name");
  validateContent(input.descriptionText,4000,"Wearable description");
  validateClassification(input.itemType,input.wearableKind,input.slot);
  if(!["ALL","FEMALE","MALE"].includes(input.gender))invalid("Wearable gender is invalid");
  if(!Number.isSafeInteger(input.rarityStars)||input.rarityStars<1||input.rarityStars>5)invalid("Wearable rarityStars must be 1..5");
  validateOptionalKey(input.collectionKey,120,"Collection key");validateOptionalKey(input.seasonKey,120,"Season key");
  if(!Array.isArray(input.tags)||input.tags.length>32||input.tags.some(tag=>typeof tag!=="string"||!tag.trim()||tag.length>80))invalid("Wearable tags are invalid");
  metadataJson(input.metadata);
}
function validateClassification(itemType:WardItemType,wearableKind:WardWearableKind|null,slot:WardSlot|null){
  if(!["WEARABLE","ACCESSORY"].includes(itemType))invalid("Ward item type is invalid");
  if(itemType==="ACCESSORY"){if(wearableKind!==null||slot!==null)invalid("ACCESSORY must not declare wearable kind or equip slot");return;}
  if(!wearableKind||!["STANDARD","AURA_BACK","AURA_GROUND","PATH_MARK"].includes(wearableKind))invalid("Wearable kind is invalid");
  if(wearableKind==="STANDARD"){
    if(!slot||!["HEAD/HAIR","FACE","HEADWEAR","OUTFIT","BACK"].includes(slot))invalid("STANDARD wearable requires one of the five body equip slots");
   }else if(slot!==wearableKind)invalid("Aura and path wearable slot must match its render channel");
}
function validateVariant(input:WardVariantDraftInput|WardVariantEditInput){
  if("key" in input)validateKey(input.key,100);validateText(input.displayName,140,"Variant name");
  if(!["LAYER","STANDALONE","WEBM"].includes(input.renderMode))invalid("Variant render mode is invalid");
  validateNullableAsset(input.assetKey,"Asset key");validateNullableAsset(input.posterAssetKey,"Poster asset key");
  validateNullableAsset(input.assetRevision,"Asset revision");validateNullableAsset(input.assetChecksum,"Asset checksum");
  const renderMetadata=input.renderMetadata??{};metadataJson(renderMetadata);metadataJson(input.metadata);
  const metadataIssue=wardRenderMetadataValidationIssue(renderMetadata);if(metadataIssue)invalid(metadataIssue);
  if((input as WardVariantEditInput).status==="ACTIVE"){
    const issue=wardRenderValidationIssue({renderMode:input.renderMode,assetKey:input.assetKey,posterAssetKey:input.posterAssetKey,renderMetadata,assetRevision:input.assetRevision,assetChecksum:input.assetChecksum});
    if(issue)invalid(issue);
  }
}
function validateStatus(value:WardCatalogStatus){if(!["DRAFT","ACTIVE","ARCHIVED"].includes(value))invalid("Ward catalog status is invalid");}
function validateTransition(current:WardCatalogStatus,next:WardCatalogStatus){if(current==="ARCHIVED")stale();if(current==="ACTIVE"&&next==="DRAFT")invalid("ACTIVE Ward catalog entry cannot return to DRAFT");}
function validateKey(value:string,max:number){if(!value||value!==value.trim()||value!==value.toLowerCase()||value.length>max)invalid("Ward catalog key is invalid");}
function validateText(value:string,max:number,label:string){if(!value?.trim()||value.trim().length>max)invalid(`${label} is invalid`);}
function validateContent(value:string,max:number,label:string){if(typeof value!=="string"||value.length>max)invalid(`${label} is invalid`);}
function validateOptionalKey(value:string|null,max:number,label:string){if(value!==null&&(!value.trim()||value.length>max))invalid(`${label} is invalid`);}
function validateNullableAsset(value:string|null,label:string){if(value!==null&&(!value.trim()||value.length>300))invalid(`${label} is invalid`);}
function metadataJson(value:JsonObject|undefined){const json=JSON.stringify(value??{});if(json.length>8000)invalid("Ward catalog metadata is too large");return json;}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function notFound():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeCatalogUnavailable,message:"Ward catalog entry was not found",category:"not_found",httpStatus:404});}
function stale():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeStaleVersion,message:"Ward catalog version is stale or archived",category:"conflict",httpStatus:409});}
function mapWriteError(error:unknown):never{
  const text=String(error);
  if(text.includes("PINORIA_WARD_CATALOG_STALE_OR_ARCHIVED"))stale();
  if(text.includes("PINORIA_WARD_CATALOG_RENDER_INVALID"))invalid("Ward variant render configuration is incomplete");
  if(text.includes("PINORIA_WARD_CATALOG_DEFAULT_VARIANT_INVALID"))invalid("Default variant is invalid");
  if(text.includes("PINORIA_WARD_CATALOG_DEFAULT_VARIANT_IN_USE"))throw new DomainError({code:ErrorCode.PinoriaWishCatalogInUse,message:"ACTIVE default Ward variant cannot be archived or reassigned",category:"conflict",httpStatus:409});
  if(text.includes("PINORIA_ACCESSORY_CATALOG_IN_USE"))throw new DomainError({code:ErrorCode.PinoriaWishCatalogInUse,message:"Equipped accessory catalog entry cannot be archived or reassigned",category:"conflict",httpStatus:409});if(text.includes("PINORIA_WARDROBE_CATALOG_IN_USE"))throw new DomainError({code:ErrorCode.PinoriaWishCatalogInUse,message:"Referenced Ward catalog entry cannot be made unavailable or slot-incompatible",category:"conflict",httpStatus:409});
  if(text.includes("UNIQUE constraint failed"))invalid("Ward catalog key already exists");
  throw error;
}
