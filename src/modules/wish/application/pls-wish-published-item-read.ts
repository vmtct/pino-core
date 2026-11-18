/** PAP-2087 / PAP-2030 — read only the authoritative Item revision ledger for Wish. */
import {readCanonicalSnapshotRarity} from "../../pinoria/application/pinoria-item-rarity";
import type {PinoriaItemInput} from "../../pinoria/application/pinoria-item-service";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
const absent=()=>new DomainError({code:ErrorCode.NotFound,message:"Published Item revision unavailable",category:"not_found",httpStatus:404});
type Row={item_id:string;revision:number;snapshot_json:string;item_type:string};
type PublishedRow=Row&{created_at:string;published_at:string};
function project(row:Row){
 let raw:unknown;try{raw=JSON.parse(row.snapshot_json);}catch{return null;}
 if(!raw||typeof raw!=="object"||Array.isArray(raw))return null;
 const s=raw as Partial<PinoriaItemInput>&{status?:string};
 const rarity=readCanonicalSnapshotRarity(raw);
 if(s.status!=="PUBLISHED"||(s.type!=="WEARABLE"&&s.type!=="ACCESSORY")||s.type!==row.item_type||typeof s.displayName!=="string"||!s.displayName.trim())return null;
 return {itemId:row.item_id,revision:row.revision,name:s.displayName,itemType:s.type,status:"PUBLISHED" as const,rarity,asset:s.asset};
}
function validAsset(a:PinoriaItemInput["asset"]){return typeof a.key==="string"&&typeof a.sha256==="string"&&/^[a-f0-9]{64}$/.test(a.sha256)&&((a.mimeType==="image/png"&&/^pinoria\/item\/uploads\/[a-f0-9]{64}\.png$/.test(a.key))||(a.mimeType==="image/webp"&&/^pinoria\/item\/uploads\/[a-f0-9]{64}\.webp$/.test(a.key)))&&Number.isSafeInteger(a.byteSize)&&a.byteSize>0&&a.byteSize<=10*1024*1024;}
export class PlsWishPublishedItemRead{
 constructor(private readonly db:D1Database,private readonly bucket:R2Bucket){}
 async choices(){
  const rows=await this.db.prepare(`SELECT r.item_id,r.revision,r.snapshot_json,i.item_type FROM pinoria_items i
   JOIN pinoria_item_revisions r ON r.item_id=i.id AND r.revision=i.revision
   WHERE i.status='PUBLISHED' AND i.item_type IN ('WEARABLE','ACCESSORY') AND r.action='PUBLISHED'
   ORDER BY i.display_name,i.id`).all<Row>();
  return rows.results.flatMap(r=>{const v=project(r);if(!v||v.rarity===null)return [];const {asset: _asset,...choice}=v;void _asset;return [choice];});
 }
 private published(itemId:string,revision:number){
  return this.db.prepare(`SELECT r.item_id,r.revision,r.snapshot_json,i.item_type,i.created_at,r.created_at published_at FROM pinoria_item_revisions r
   JOIN pinoria_items i ON i.id=r.item_id WHERE r.item_id=? AND r.revision=? AND r.action='PUBLISHED'
   AND i.item_type IN ('WEARABLE','ACCESSORY')`).bind(itemId,revision).first<PublishedRow>();
 }
 /** Native Item projection pinned to the immutable published ledger row. */
 async record(itemId:string,revision:number){
  const row=await this.published(itemId,revision),v=row?project(row):null;
  if(!row||!v)throw absent();
  const s=JSON.parse(row.snapshot_json) as Partial<PinoriaItemInput>,a=v.asset;
  if(typeof s.key!=="string"||!/^[a-z0-9][a-z0-9._-]{0,119}$/.test(s.key)||!s.slot||!["HAIR","FACE","HEADWEAR","OUTFIT","BACK","AURA_BACK","AURA_GROUND","PATH_MARK"].includes(s.slot)||!a||!validAsset(a)||typeof s.positionX!=="number"||!Number.isFinite(s.positionX)||Math.abs(s.positionX)>1||typeof s.positionY!=="number"||!Number.isFinite(s.positionY)||Math.abs(s.positionY)>1||typeof s.scale!=="number"||!Number.isFinite(s.scale)||s.scale<=0||s.scale>10||(s.rotationDegrees!==null&&(typeof s.rotationDegrees!=="number"||!Number.isFinite(s.rotationDegrees)||Math.abs(s.rotationDegrees)>360))||(s.checkInItem!==undefined&&typeof s.checkInItem!=="boolean")||(s.variantOfItemId!=null&&(typeof s.variantOfItemId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s.variantOfItemId)))||!Number.isFinite(Date.parse(row.created_at))||!Number.isFinite(Date.parse(row.published_at)))throw absent();
  return {id:itemId,key:s.key,displayName:v.name,type:v.itemType,slot:s.slot,status:"PUBLISHED" as const,asset:{key:a.key,mimeType:a.mimeType,byteSize:a.byteSize,sha256:a.sha256},positionX:s.positionX,positionY:s.positionY,scale:s.scale,rotationDegrees:s.rotationDegrees,revision,createdAt:row.created_at,updatedAt:row.published_at,publishedAt:row.published_at,unpublishedAt:null,variantOfItemId:s.variantOfItemId??null,checkInItem:s.checkInItem===true,rarity:v.rarity};
 }
 async preview(itemId:string,revision:number){
  const row=await this.published(itemId,revision);
  const v=row?project(row):null,a=v?.asset;
  if(!v||!a||!validAsset(a))throw absent();
  const o=await this.bucket.get(a.key);
  if(!o||o.size!==a.byteSize||o.httpMetadata?.contentType!==a.mimeType||o.customMetadata?.source!=="PNR-ITEM/V1"||o.customMetadata?.contentSha256!==a.sha256)throw absent();
  const bytes=new Uint8Array(await o.arrayBuffer());
  if(bytes.length!==a.byteSize)throw absent();
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
  if(hash!==a.sha256)throw absent();
  let binary="";for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
  const {asset: _asset,...metadata}=v;void _asset;
  return {...metadata,mimeType:a.mimeType,sha256:a.sha256,byteSize:a.byteSize,bytesBase64:btoa(binary)};
 }
}
