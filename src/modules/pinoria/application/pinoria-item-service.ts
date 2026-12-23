import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import {isPinoriaItemRarity,resolveItemRarity,type PinoriaItemRarity} from "./pinoria-item-rarity";
import { assertAcyclicVariantLink, ItemRelationError, type ItemRelation } from "../domain/pinoria-item-s2-relations";

export type PinoriaItemStatus = "DRAFT" | "PUBLISHED" | "UNPUBLISHED";
export type PinoriaItemAsset = {key:string;mimeType:"image/png"|"image/webp";byteSize:number;sha256:string};
export type HeadwearLayers = {sourceSha256:string;front:PinoriaItemAsset;back:PinoriaItemAsset};
export interface PinoriaItemInput { key:string; displayName:string; type:"WEARABLE"|"ACCESSORY"; slot:"HAIR"|"FACE"|"HEADWEAR"|"OUTFIT"|"BACK"|"AURA_BACK"|"AURA_GROUND"|"PATH_MARK"; asset:PinoriaItemAsset; headwearLayers?:HeadwearLayers|null; closeEyeAsset?:PinoriaItemAsset|null; positionX:number;positionY:number;scale:number;rotationDegrees:number|null; variantOfItemId?:string|null; checkInItem?:boolean; rarity?:PinoriaItemRarity|null }
export interface CommandEvidence { idempotencyKeyHash:string; requestFingerprint:string }
type Row={id:string;item_key:string;display_name:string;item_type:"WEARABLE"|"ACCESSORY"|"SET";slot:string|null;status:PinoriaItemStatus;asset_key:string|null;asset_mime_type:"image/png"|"image/webp"|null;asset_byte_size:number|null;asset_sha256:string|null;position_x:number;position_y:number;scale:number;rotation_degrees:number|null;revision:number;created_at:string;updated_at:string;published_at:string|null;unpublished_at:string|null;variant_of_item_id:string|null;check_in_item:number;effective_rarity?:unknown;effective_headwear?:string|null;effective_close_eye?:string|null};
type Receipt={request_fingerprint:string;result_json:string};

export class PinoriaItemService {
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()) {}
  async list(){
    const rows=await this.db.prepare(`SELECT i.*,
      ${effectiveRaritySql} effective_rarity,
      ${effectiveHeadwearSql} effective_headwear,${effectiveCloseEyeSql} effective_close_eye,
      CASE WHEN i.item_type='SET' THEN (SELECT count(*) FROM pinoria_item_set_members m WHERE m.set_item_id=i.id AND m.set_revision=CASE WHEN i.status='DRAFT' THEN i.revision ELSE i.published_membership_revision END) END member_count,
      (SELECT actor_user_id FROM pinoria_item_revisions r WHERE r.item_id=i.id ORDER BY revision DESC LIMIT 1) updated_by_user_id
      FROM pinoria_items i WHERE NOT EXISTS(SELECT 1 FROM pinoria_item_revisions tomb WHERE tomb.item_id=i.id AND tomb.revision=i.revision AND json_extract(tomb.snapshot_json,'$.deletedDraft')=1) ORDER BY display_name,id`).all<Row&{starter_eligible:number;member_count:number|null;created_by_user_id:string;updated_by_user_id:string|null}>();
    return rows.results.map(row=>({...project(row),...(row.item_type==="SET"?{starterEligible:row.starter_eligible===1,memberCount:row.member_count,createdByUserId:row.created_by_user_id,updatedByUserId:row.updated_by_user_id}:{})}));
  }
  async get(id:CanonicalId<"pinoria_item">):Promise<ReturnType<typeof project>&{pendingDraft?:PinoriaItemInput&{revision:number}}>{
    const row=await this.db.prepare(`SELECT i.*,${effectiveRaritySql} effective_rarity,${effectiveHeadwearSql} effective_headwear,${effectiveCloseEyeSql} effective_close_eye FROM pinoria_items i WHERE i.id=? AND NOT EXISTS(SELECT 1 FROM pinoria_item_revisions tomb WHERE tomb.item_id=i.id AND tomb.revision=i.revision AND json_extract(tomb.snapshot_json,'$.deletedDraft')=1)`).bind(id).first<Row>();
    if(!row)notFound();
    const current=project(row);
    // When Published, the latest UPDATED revision can carry a pending DRAFT.
    // The published projection stays immutable until an explicit CAS Publish.
    if(row.status!=="PUBLISHED")return current;
    const pending=await this.db.prepare(`SELECT action,snapshot_json FROM pinoria_item_revisions WHERE item_id=? AND revision=?`).bind(id,row.revision).first<{action:string;snapshot_json:string}>();
    if(!pending||pending.action!=="UPDATED")return current;
    const parsed=JSON.parse(pending.snapshot_json) as PinoriaItemInput&{status:string;pending?:boolean};
    if(parsed.status!=="DRAFT"||parsed.pending!==true)throw new Error("Invalid published Item draft revision");
    return {...current,pendingDraft:{...parsed,rarity:isPinoriaItemRarity(parsed.rarity)?parsed.rarity:null,checkInItem:parsed.checkInItem===true,revision:row.revision}};
  }
  async create(context:RequestContext,actor:CanonicalId<"access_user">,evidence:CommandEvidence,input:PinoriaItemInput){
    validate(input);const replay=await this.receipt("CREATE",evidence);if(replay)return this.get(replay.id);
    const id=createCanonicalId<"pinoria_item">(),at=this.clock().toISOString();
    await this.checkVariantLink(id,input.variantOfItemId??null);
    const result={id,key:input.key,revision:1,status:"DRAFT" as const};
    const write=this.db.prepare(`INSERT INTO pinoria_items(id,item_key,display_name,item_type,slot,status,asset_key,asset_mime_type,asset_byte_size,asset_sha256,position_x,position_y,scale,rotation_degrees,variant_of_item_id,check_in_item,revision,created_by_user_id,created_at,updated_at,published_at,unpublished_at) VALUES(?,?,?,?,?,'DRAFT',?,?,?,?,?,?,?,?,?,?,1,?,?,?,NULL,NULL)`).bind(id,input.key,input.displayName,input.type,input.slot,input.asset.key,input.asset.mimeType,input.asset.byteSize,input.asset.sha256,input.positionX,input.positionY,input.scale,input.rotationDegrees,input.variantOfItemId??null,input.checkInItem===true?1:0,actor,at,at);
    await this.commit(context,actor,"CREATED",id,1,"CREATE",evidence,result,write,{...input,rarity:resolveItemRarity(input.rarity),checkInItem:input.checkInItem===true,status:"DRAFT"},at);return this.get(id);
  }
  async update(context:RequestContext,actor:CanonicalId<"access_user">,id:CanonicalId<"pinoria_item">,expectedRevision:number,evidence:CommandEvidence,input:PinoriaItemInput){
    validate(input);const replay=await this.receipt("UPDATE",evidence);if(replay)return this.get(replay.id);
    const current=await this.get(id);if(current.status==="UNPUBLISHED")conflict("Unpublished Item cannot be edited");
    const previous=current.pendingDraft??current;
    const eye=resolveCloseEyeAsset(input,previous);
    const layers=resolveHeadwearLayers(input,previous);
    const effective:PinoriaItemInput={...input,...(layers!==undefined?{headwearLayers:layers}:{}),...(eye!==undefined?{closeEyeAsset:eye}:{}),rarity:resolveItemRarity(input.rarity,current.pendingDraft?current.pendingDraft.rarity??null:current.rarity??null),checkInItem:input.checkInItem??(current.pendingDraft?.checkInItem??current.checkInItem??false),variantOfItemId:input.variantOfItemId===undefined?(current.pendingDraft?.variantOfItemId!==undefined?current.pendingDraft.variantOfItemId:current.variantOfItemId):input.variantOfItemId};
    await this.checkVariantLink(id,effective.variantOfItemId??null);
    const at=this.clock().toISOString(),next=expectedRevision+1;
    const published=current.status==="PUBLISHED";
    const result={id,revision:next,status:current.status};
    // Published image and calibration fields NEVER change during draft edits.
    // Only the revision counter advances while the pending draft sits in the existing revision ledger.
    const write=published
      ? this.db.prepare(`UPDATE pinoria_items SET revision=revision+1,updated_at=? WHERE id=? AND revision=? AND status='PUBLISHED'`).bind(at,id,expectedRevision)
      : this.db.prepare(`UPDATE pinoria_items SET item_key=?,display_name=?,item_type=?,slot=?,asset_key=?,asset_mime_type=?,asset_byte_size=?,asset_sha256=?,position_x=?,position_y=?,scale=?,rotation_degrees=?,variant_of_item_id=?,check_in_item=?,revision=revision+1,updated_at=? WHERE id=? AND revision=? AND status='DRAFT'`).bind(input.key,input.displayName,input.type,input.slot,input.asset.key,input.asset.mimeType,input.asset.byteSize,input.asset.sha256,input.positionX,input.positionY,input.scale,input.rotationDegrees,effective.variantOfItemId??null,effective.checkInItem===true?1:0,at,id,expectedRevision);
    await this.commit(context,actor,"UPDATED",id,next,"UPDATE",evidence,result,write,{...effective,status:"DRAFT",...(published?{pending:true}:{})},at);
    return this.get(id);
  }
  async transition(context:RequestContext,actor:CanonicalId<"access_user">,id:CanonicalId<"pinoria_item">,expectedRevision:number,evidence:CommandEvidence,action:"PUBLISH"|"UNPUBLISH"){
    const replay=await this.receipt(action,evidence);if(replay)return this.get(replay.id);
    const current=await this.get(id),target=action==="PUBLISH"?"PUBLISHED":"UNPUBLISHED";
    if(action==="PUBLISH"&&current.status!=="DRAFT"&&!(current.status==="PUBLISHED"&&current.pendingDraft))conflict("No publishable draft revision");
    if(action==="UNPUBLISH"&&(current.status!=="PUBLISHED"||current.pendingDraft))conflict("Published Item with pending draft must publish revision before unpublishing");
    const at=this.clock().toISOString(),next=expectedRevision+1,result={id,revision:next,status:target};
    const input=current.status==="PUBLISHED"&&current.pendingDraft?current.pendingDraft:null;
    if(input)await this.checkVariantLink(id,input.variantOfItemId??null);
    const write=input
      ? this.db.prepare(`UPDATE pinoria_items SET item_key=?,display_name=?,item_type=?,slot=?,asset_key=?,asset_mime_type=?,asset_byte_size=?,asset_sha256=?,position_x=?,position_y=?,scale=?,rotation_degrees=?,variant_of_item_id=?,check_in_item=?,revision=revision+1,updated_at=?,published_at=?,unpublished_at=NULL WHERE id=? AND revision=? AND status='PUBLISHED'`).bind(input.key,input.displayName,input.type,input.slot,input.asset.key,input.asset.mimeType,input.asset.byteSize,input.asset.sha256,input.positionX,input.positionY,input.scale,input.rotationDegrees,input.variantOfItemId??null,input.checkInItem===true?1:0,at,at,id,expectedRevision)
      : this.db.prepare(`UPDATE pinoria_items SET status=?,revision=revision+1,updated_at=?,published_at=?,unpublished_at=? WHERE id=? AND revision=? AND status=?`).bind(target,at,target==="PUBLISHED"?at:null,target==="UNPUBLISHED"?at:null,id,expectedRevision,current.status);
    await this.commit(context,actor,target==="PUBLISHED"?"PUBLISHED":"UNPUBLISHED",id,next,action,evidence,result,write,{...(input??current),status:target},at);
    return this.get(id);
  }
  private async checkVariantLink(itemId:string,targetId:string|null){
    try{
      await assertAcyclicVariantLink(itemId,targetId,async(id):Promise<ItemRelation|null>=>{
        const row=await this.db.prepare(`SELECT id,item_type,status,slot,asset_key,variant_of_item_id FROM pinoria_items WHERE id=? AND NOT EXISTS(SELECT 1 FROM pinoria_item_revisions tomb WHERE tomb.item_id=pinoria_items.id AND tomb.revision=pinoria_items.revision AND json_extract(tomb.snapshot_json,'$.deletedDraft')=1)`).bind(id).first<Pick<Row,"id"|"item_type"|"status"|"slot"|"asset_key"|"variant_of_item_id">>();
        return row?{id:row.id,type:row.item_type,status:row.status,slot:row.slot as ItemRelation["slot"],assetKey:row.asset_key,variantOfItemId:row.variant_of_item_id}:null;
      });
    }catch(error){if(error instanceof ItemRelationError){if(error.kind==="INVALID")invalid();conflict(error.message);}throw error;}
  }
  private async receipt(scope:string,evidence:CommandEvidence){const row=await this.db.prepare(`SELECT request_fingerprint,result_json FROM pinoria_item_command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(scope,evidence.idempotencyKeyHash).first<Receipt>();if(!row)return null;if(row.request_fingerprint!==evidence.requestFingerprint)conflict("Idempotency key was reused with different input");return JSON.parse(row.result_json) as {id:CanonicalId<"pinoria_item">};}
  private async commit(context:RequestContext,actor:CanonicalId<"access_user">,action:"CREATED"|"UPDATED"|"PUBLISHED"|"UNPUBLISHED",id:CanonicalId<"pinoria_item">,revision:number,scope:string,evidence:CommandEvidence,result:unknown,write:D1PreparedStatement,snapshot:unknown,at:string){
    const revisionWrite=this.db.prepare(`INSERT INTO pinoria_item_revisions(id,item_id,revision,action,snapshot_json,actor_user_id,request_id,created_at) VALUES(?,?,?,?,CASE WHEN EXISTS(SELECT 1 FROM pinoria_items target JOIN pinoria_item_revisions tomb ON tomb.item_id=target.id AND tomb.revision=target.revision WHERE target.id=json_extract(?,'$.variantOfItemId') AND json_extract(tomb.snapshot_json,'$.deletedDraft')=1) THEN NULL ELSE ? END,?,?,?)`).bind(createCanonicalId<"pinoria_item_revision">(),id,revision,action,JSON.stringify(snapshot),JSON.stringify(snapshot),actor,context.requestId,at);
    const receipt=this.db.prepare(`INSERT INTO pinoria_item_command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,result_json,actor_user_id,request_id,created_at) VALUES(?,?,?,?,?,?,?,?)`).bind(createCanonicalId<"pinoria_item_command_receipt">(),scope,evidence.idempotencyKeyHash,evidence.requestFingerprint,JSON.stringify(result),actor,context.requestId,at);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,`PINORIA_ITEM_${action}`,"pinoria_item",id,{revision,commandScope:scope}, {type:"user",id:actor},at));
    try { await this.db.batch([write,revisionWrite,receipt,audit]); } catch(error) { if(String(error).includes("NOT NULL constraint failed: pinoria_item_revisions.snapshot_json")) conflict("Variant target has been deleted"); if(String(error).includes("PINORIA_ITEM_STALE_REVISION")) conflict("Item revision is stale"); if(String(error).includes("PINORIA_ITEM_VARIANT_CYCLE"))conflict("Variant relations cannot contain cycles"); if(String(error).includes("PINORIA_ITEM_VARIANT_SELF"))invalid();if(String(error).includes("FOREIGN KEY constraint failed"))invalid(); if(String(error).includes("UNIQUE constraint failed")) conflict("Item key or command already exists"); throw error; }
  }
}
// PAP-2087: single canonical ledger source; do not infer rarity from a pending draft or legacy catalog.
const effectiveRaritySql=`(SELECT json_extract(r.snapshot_json,'$.rarity') FROM pinoria_item_revisions r WHERE r.item_id=i.id AND r.revision<=i.revision AND (i.status<>'PUBLISHED' OR r.action='PUBLISHED') ORDER BY r.revision DESC LIMIT 1)`;
const effectiveHeadwearSql=(`(SELECT json_extract(r.snapshot_json,'$.headwearLayers') FROM pinoria_item_revisions r WHERE r.item_id=i.id AND r.revision<=i.revision AND (i.status<>'PUBLISHED' OR r.action='PUBLISHED') ORDER BY r.revision DESC LIMIT 1)`);
export function resolveHeadwearLayers(input:PinoriaItemInput,previous:{asset:PinoriaItemAsset|null;headwearLayers?:HeadwearLayers|null}){
  if(input.headwearLayers!==undefined)return input.headwearLayers;
  if(!previous.headwearLayers)return previous.headwearLayers;
  return input.slot==="HEADWEAR" && previous.asset?.key===input.asset.key &&
    previous.headwearLayers.sourceSha256===input.asset.sha256 ? previous.headwearLayers : null;
}
export function validateHeadwearLayers(slot:string,base:PinoriaItemAsset,pair?:HeadwearLayers|null){
  if(pair==null)return;
  if(slot!=="HEADWEAR" || pair.sourceSha256!==base.sha256)invalid();
  for(const a of [pair.front,pair.back]){
    if(!a || !/^pinoria\/item\/uploads\/[a-f0-9]{64}\.png$/.test(a.key) ||
      !/^[a-f0-9]{64}$/.test(a.sha256) || a.mimeType!=="image/png" ||
      !Number.isSafeInteger(a.byteSize)||a.byteSize<1||a.byteSize>10485760)invalid();
  }
  for(const field of ["key","sha256"] as const){
    if(new Set([base[field],pair.front[field],pair.back[field]]).size!==3)invalid();
  }
}
const effectiveCloseEyeSql=`(SELECT json_extract(r.snapshot_json,'$.closeEyeAsset') FROM pinoria_item_revisions r WHERE r.item_id=i.id AND r.revision<=i.revision AND (i.status<>'PUBLISHED' OR r.action='PUBLISHED') ORDER BY r.revision DESC LIMIT 1)`;
/** Existing clients omit this field. Preserve on geometry-only edits; never reuse an eye from a different base. */
export function resolveCloseEyeAsset(input:PinoriaItemInput,previous:{asset:PinoriaItemAsset|null;closeEyeAsset?:PinoriaItemAsset|null}):PinoriaItemAsset|null|undefined{
  if(input.closeEyeAsset!==undefined)return input.closeEyeAsset;
  if(previous.closeEyeAsset==null)return previous.closeEyeAsset;
  return input.slot==="FACE"&&previous.asset?.key===input.asset.key&&previous.asset.sha256===input.asset.sha256?previous.closeEyeAsset:null;
}
function project(row:Row){return{id:row.id,key:row.item_key,displayName:row.display_name,type:row.item_type,slot:row.slot,status:row.status,asset:row.asset_key===null?null:{key:row.asset_key,mimeType:row.asset_mime_type!,byteSize:row.asset_byte_size!,sha256:row.asset_sha256!},positionX:row.position_x,positionY:row.position_y,scale:row.scale,rotationDegrees:row.rotation_degrees,revision:row.revision,createdAt:row.created_at,updatedAt:row.updated_at,publishedAt:row.published_at,unpublishedAt:row.unpublished_at,variantOfItemId:row.variant_of_item_id,...(row.item_type==="SET"?{}:{checkInItem:row.check_in_item===1,rarity:isPinoriaItemRarity(row.effective_rarity)?row.effective_rarity:null,...(row.slot==="HEADWEAR"&&row.effective_headwear?{headwearLayers:JSON.parse(row.effective_headwear) as HeadwearLayers}:{}),...(row.slot==="FACE"&&row.effective_close_eye?{closeEyeAsset:JSON.parse(row.effective_close_eye) as PinoriaItemAsset}:{})})};}
function validate(i:PinoriaItemInput){validateHeadwearLayers(i.slot,i.asset,i.headwearLayers);if(i.closeEyeAsset!=null){const a=i.closeEyeAsset;if(i.slot!=="FACE"||!/^pinoria\/item\/uploads\/[a-f0-9]{64}\.(png|webp)$/.test(a.key)||! /^[a-f0-9]{64}$/.test(a.sha256)||!["image/png","image/webp"].includes(a.mimeType)||!Number.isInteger(a.byteSize)||a.byteSize<1||a.byteSize>10485760)invalid();}if(i.rarity!==undefined&&i.rarity!==null&&!isPinoriaItemRarity(i.rarity))invalid();if(i.checkInItem!==undefined&&typeof i.checkInItem!=="boolean")invalid();if(!["WEARABLE","ACCESSORY"].includes(i.type)||!["HAIR","FACE","HEADWEAR","OUTFIT","BACK","AURA_BACK","AURA_GROUND","PATH_MARK"].includes(i.slot))invalid();if(!/^[a-z0-9][a-z0-9._-]{0,119}$/.test(i.key)||!i.displayName.trim()||i.displayName.length>160)invalid();if(!i.asset.key.startsWith("pinoria/item/uploads/")||!/^\w+\/.+/.test(i.asset.key)||!/[0-9a-f]{64}/.test(i.asset.sha256)||i.asset.byteSize<1||i.asset.byteSize>10485760)invalid();if(!Number.isFinite(i.positionX)||i.positionX<-1||i.positionX>1||!Number.isFinite(i.positionY)||i.positionY<-1||i.positionY>1||!Number.isFinite(i.scale)||i.scale<=0||i.scale>10||(i.rotationDegrees!==null&&(!Number.isFinite(i.rotationDegrees)||i.rotationDegrees<-360||i.rotationDegrees>360)))invalid();}
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Pinoria Item input",category:"validation",httpStatus:400});}function notFound():never{throw new DomainError({code:ErrorCode.NotFound,message:"Pinoria Item not found",category:"not_found",httpStatus:404});}function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
