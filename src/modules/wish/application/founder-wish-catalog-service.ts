import type {RequestContext} from"../../../app/request-context";
import{AuditRepository}from"../../../platform/audit/audit-repository";
import{createAuditEvent}from"../../../platform/audit/audit-factory";
import{DomainError}from"../../../platform/errors/domain-error";
import{ErrorCode}from"../../../platform/errors/error-codes";
import{createCanonicalId,type CanonicalId}from"../../../platform/ids/canonical-id";

type CatalogStatus="DRAFT"|"ACTIVE"|"ARCHIVED";
type JsonObject=Record<string,unknown>;
export interface BearerDraftInput{key:string;displayName:string;title:string;loreText:string;regionKey:string;heroAssetKey:string;metadata?:JsonObject|undefined}
export interface BearerEditInput extends Omit<BearerDraftInput,"key">{status:CatalogStatus}
export interface SetDraftInput{key:string;bearerId:CanonicalId<"pinoria_wish_bearer">;displayName:string;descriptionText:string;metadata?:JsonObject|undefined}
export interface SetEditInput extends Omit<SetDraftInput,"key">{status:CatalogStatus}
export interface WishWearableProjectionInput{rarity:"COMMON"|"RARE"|"MYTHIC";setId:CanonicalId<"pinoria_wearable_set">|null}

type SubjectType="BEARER"|"SET";
export class FounderWishCatalogService{
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
 async catalog(){
  const [bearers,sets,wearables,variants]=await Promise.all([
   this.db.prepare(`SELECT id,bearer_key key,display_name displayName,title,status,version,lore_text loreText,region_key regionKey,hero_asset_key heroAssetKey,metadata_json metadataJson FROM pinoria_wish_bearers ORDER BY display_name,id`).all<Record<string,unknown>&{metadataJson:string}>(),
   this.db.prepare(`SELECT id,set_key key,bearer_id bearerId,display_name displayName,status,version,description_text descriptionText,metadata_json metadataJson FROM pinoria_wearable_sets ORDER BY display_name,id`).all<Record<string,unknown>&{metadataJson:string}>(),
   this.db.prepare(`SELECT id,wearable_key key,display_name displayName,slot,rarity,set_id setId,status,version,metadata_json metadataJson FROM pinoria_wearable_items ORDER BY rarity DESC,display_name,id`).all<Record<string,unknown>&{metadataJson:string}>(),
   this.db.prepare(`SELECT id,wearable_id wearableId,variant_key key,display_name displayName,status,version,metadata_json metadataJson FROM pinoria_wearable_variants ORDER BY wearable_id,variant_key,id`).all<Record<string,unknown>&{metadataJson:string}>(),
  ]);
  return {bearers:bearers.results.map(projectMetadata),sets:sets.results.map(projectMetadata),wearables:wearables.results.map(projectMetadata),variants:variants.results.map(projectMetadata)};
 }
 async createBearer(context:RequestContext,input:BearerDraftInput){
  validateKey(input.key,80);validateText(input.displayName,120,"Bearer name");validateText(input.title,180,"Bearer title");validateContent(input.loreText,4000,"Bearer lore");validateOptionalKey(input.regionKey,100,"Region key");validateContent(input.heroAssetKey,220,"Bearer hero asset");
  const id=createCanonicalId<"pinoria_wish_bearer">(),at=this.clock().toISOString(),metadata=metadataJson(input.metadata);
  await this.commitCreate(context,"PINORIA_WISH_BEARER_CREATED","pinoria_wish_bearer",id,
   this.db.prepare(`INSERT INTO pinoria_wish_bearers(id,bearer_key,display_name,title,status,created_at,updated_at,version,lore_text,region_key,hero_asset_key,metadata_json) VALUES(?,?,?,?,'DRAFT',?,?,1,?,?,?,?)`).bind(id,input.key,input.displayName,input.title,at,at,input.loreText,input.regionKey,input.heroAssetKey,metadata),{key:input.key});
  return this.bearer(id);
 }
 async createSet(context:RequestContext,input:SetDraftInput){
  validateKey(input.key,100);validateText(input.displayName,140,"Set name");validateContent(input.descriptionText,4000,"Set description");await this.requireParent("BEARER",input.bearerId);
  const id=createCanonicalId<"pinoria_wearable_set">(),at=this.clock().toISOString(),metadata=metadataJson(input.metadata);
  await this.commitCreate(context,"PINORIA_WEARABLE_SET_CREATED","pinoria_wearable_set",id,
   this.db.prepare(`INSERT INTO pinoria_wearable_sets(id,set_key,bearer_id,display_name,status,created_at,updated_at,version,description_text,metadata_json) VALUES(?,?,?,?,'DRAFT',?,?,1,?,?)`).bind(id,input.key,input.bearerId,input.displayName,at,at,input.descriptionText,metadata),{key:input.key,bearerId:input.bearerId});
  return this.set(id);
 }
 async updateBearer(context:RequestContext,id:CanonicalId<"pinoria_wish_bearer">,expectedVersion:number,input:BearerEditInput){
  validateText(input.displayName,120,"Bearer name");validateText(input.title,180,"Bearer title");validateContent(input.loreText,4000,"Bearer lore");validateOptionalKey(input.regionKey,100,"Region key");validateContent(input.heroAssetKey,220,"Bearer hero asset");validateStatus(input.status);
  return this.commitEdit(context,"BEARER","PINORIA_WISH_BEARER_EDITED","pinoria_wish_bearer",id,expectedVersion,
   this.db.prepare(`UPDATE pinoria_wish_bearers SET display_name=?,title=?,lore_text=?,region_key=?,hero_asset_key=?,metadata_json=?,status=?,updated_at=?,version=version+1 WHERE id=? AND version=?`).bind(input.displayName,input.title,input.loreText,input.regionKey,input.heroAssetKey,metadataJson(input.metadata),input.status,this.clock().toISOString(),id,expectedVersion),()=>this.bearer(id),input.status);
 }
 async updateSet(context:RequestContext,id:CanonicalId<"pinoria_wearable_set">,expectedVersion:number,input:SetEditInput){
  validateText(input.displayName,140,"Set name");validateContent(input.descriptionText,4000,"Set description");validateStatus(input.status);await this.requireParent("BEARER",input.bearerId,input.status==="ACTIVE");
  return this.commitEdit(context,"SET","PINORIA_WEARABLE_SET_EDITED","pinoria_wearable_set",id,expectedVersion,
   this.db.prepare(`UPDATE pinoria_wearable_sets SET bearer_id=?,display_name=?,description_text=?,metadata_json=?,status=?,updated_at=?,version=version+1 WHERE id=? AND version=?`).bind(input.bearerId,input.displayName,input.descriptionText,metadataJson(input.metadata),input.status,this.clock().toISOString(),id,expectedVersion),()=>this.set(id),input.status);
 }
 async configureWearableProjection(context:RequestContext,id:CanonicalId<"pinoria_wearable_item">,input:WishWearableProjectionInput):Promise<void>{
  validateWishRarity(input.rarity);if(input.setId)await this.requireParent("SET",input.setId,true);
  const item=await this.db.prepare(`SELECT status FROM pinoria_wearable_items WHERE id=?`).bind(id).first<{status:CatalogStatus}>();
  if(!item||item.status==="ARCHIVED")invalid("Ward item is unavailable for Wish projection");
  const at=this.clock().toISOString();
  const write=this.db.prepare(`UPDATE pinoria_wearable_items SET rarity=?,set_id=? WHERE id=? AND status<>'ARCHIVED'`).bind(input.rarity,input.setId,id);
  const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_WISH_WEARABLE_PROJECTION_CONFIGURED","pinoria_wearable_item",id,{rarity:input.rarity,setId:input.setId},undefined,at));
  try{await this.db.batch([write,audit]);}catch(error){mapCatalogWriteError(error);}
 }
 private async commitCreate(context:RequestContext,action:string,subjectType:string,subjectId:string,write:D1PreparedStatement,details:JsonObject){
  const at=this.clock().toISOString(),audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,action,subjectType,subjectId as never,details,undefined,at));
  try{await this.db.batch([write,audit]);}catch(error){mapCatalogWriteError(error);}
 }
 private async commitEdit<T>(context:RequestContext,type:SubjectType,action:string,subjectType:string,subjectId:string,expectedVersion:number,write:D1PreparedStatement,read:()=>Promise<T>,status:CatalogStatus):Promise<T>{
  const at=this.clock().toISOString();
  const guard=this.db.prepare(`INSERT INTO pinoria_wish_catalog_lifecycle_events(id,subject_type,subject_id,action,expected_version,created_at) VALUES(?,?,?,'EDIT',?,?)`).bind(createCanonicalId<"pinoria_wish_catalog_lifecycle_event">(),type,subjectId,expectedVersion,at);
  const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,action,subjectType,subjectId as never,{expectedVersion,nextVersion:expectedVersion+1,status},undefined,at));
  try{await this.db.batch([guard,write,audit]);}catch(error){mapCatalogWriteError(error);}
  return read();
 }
 private async requireParent(type:"BEARER"|"SET",id:string,active=false){
  const row=type==="BEARER"
   ?await this.db.prepare(`SELECT status FROM pinoria_wish_bearers WHERE id=?`).bind(id).first<{status:CatalogStatus}>()
   :await this.db.prepare(`SELECT status FROM pinoria_wearable_sets WHERE id=?`).bind(id).first<{status:CatalogStatus}>();
  if(!row||row.status==="ARCHIVED")invalid(`${type} parent is unavailable`);if(active&&row.status!=="ACTIVE")invalid(`${type} parent must be ACTIVE`);
 }
 private async bearer(id:string){
  const row=await this.db.prepare(`SELECT id,bearer_key key,display_name displayName,title,status,version,lore_text loreText,region_key regionKey,hero_asset_key heroAssetKey,metadata_json metadataJson FROM pinoria_wish_bearers WHERE id=?`).bind(id).first<Record<string,unknown>&{metadataJson:string}>();if(!row)notFound();return projectMetadata(row);
 }
 private async set(id:string){
  const row=await this.db.prepare(`SELECT id,set_key key,bearer_id bearerId,display_name displayName,status,version,description_text descriptionText,metadata_json metadataJson FROM pinoria_wearable_sets WHERE id=?`).bind(id).first<Record<string,unknown>&{metadataJson:string}>();if(!row)notFound();return projectMetadata(row);
 }

}
function validateStatus(value:CatalogStatus){if(!["DRAFT","ACTIVE","ARCHIVED"].includes(value))invalid("Catalog status is invalid");}
function validateWishRarity(value:string){if(!["COMMON","RARE","MYTHIC"].includes(value))invalid("Wish wearable rarity is invalid");}
function validateKey(value:string,max:number){if(!value||value!==value.trim()||value!==value.toLowerCase()||value.length>max)invalid("Catalog key is invalid");}
function validateOptionalKey(value:string,max:number,label:string){if(value&&(!value.trim()||value.length>max))invalid(`${label} is invalid`);}
function validateText(value:string,max:number,label:string){if(!value?.trim()||value.trim().length>max)invalid(`${label} is invalid`);}
function validateContent(value:string,max:number,label:string){if(typeof value!=="string"||value.length>max)invalid(`${label} is invalid`);}
function metadataJson(value:JsonObject|undefined){
 const json=JSON.stringify(value??{});if(json.length>8000)invalid("Catalog metadata is too large");return json;
}
function projectMetadata<T extends Record<string,unknown>&{metadataJson:string}>(row:T){const{metadataJson,...rest}=row;return{...rest,metadata:JSON.parse(metadataJson) as JsonObject};}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function notFound():never{throw new DomainError({code:ErrorCode.PinoriaWishBannerUnavailable,message:"Pinoria Wish catalog entry was not found",category:"not_found",httpStatus:404});}
function mapCatalogWriteError(error:unknown):never{
 const text=String(error);if(text.includes("PINORIA_WARDROBE_CATALOG_IN_USE"))throw new DomainError({code:ErrorCode.PinoriaWishCatalogInUse,message:"Equipped wearable catalog entries cannot be made unavailable or slot-incompatible",category:"conflict",httpStatus:409});if(text.includes("PINORIA_WISH_CATALOG_STALE_OR_ARCHIVED"))throw new DomainError({code:ErrorCode.PinoriaWishBannerStaleVersion,message:"Pinoria Wish catalog version is stale or archived",category:"conflict",httpStatus:409});
 if(text.includes("UNIQUE constraint failed"))invalid("Pinoria Wish catalog key already exists");throw error;
}
