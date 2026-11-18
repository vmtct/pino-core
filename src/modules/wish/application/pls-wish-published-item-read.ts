/** PAP-2087 / PAP-2030 — read only the authoritative Item revision ledger for Wish. */
import {readCanonicalSnapshotRarity} from "../../pinoria/application/pinoria-item-rarity";
import type {PinoriaItemInput} from "../../pinoria/application/pinoria-item-service";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
const absent=()=>new DomainError({code:ErrorCode.NotFound,message:"Published Item revision unavailable",category:"not_found",httpStatus:404});
type Row={item_id:string;revision:number;snapshot_json:string;item_type:string};
function project(row:Row){
 let raw:unknown;try{raw=JSON.parse(row.snapshot_json);}catch{return null;}
 if(!raw||typeof raw!=="object"||Array.isArray(raw))return null;
 const s=raw as Partial<PinoriaItemInput>&{status?:string};
 const rarity=readCanonicalSnapshotRarity(raw);
 if(s.status!=="PUBLISHED"||(s.type!=="WEARABLE"&&s.type!=="ACCESSORY")||s.type!==row.item_type||typeof s.displayName!=="string"||!s.displayName.trim())return null;
 return {itemId:row.item_id,revision:row.revision,name:s.displayName,itemType:s.type,status:"PUBLISHED" as const,rarity,asset:s.asset};
}
export class PlsWishPublishedItemRead{
 constructor(private readonly db:D1Database,private readonly bucket:R2Bucket){}
 async choices(){
  const rows=await this.db.prepare(`SELECT r.item_id,r.revision,r.snapshot_json,i.item_type FROM pinoria_items i
   JOIN pinoria_item_revisions r ON r.item_id=i.id AND r.revision=i.revision
   WHERE i.status='PUBLISHED' AND i.item_type IN ('WEARABLE','ACCESSORY') AND r.action='PUBLISHED'
   ORDER BY i.display_name,i.id`).all<Row>();
  return rows.results.flatMap(r=>{const v=project(r);if(!v||v.rarity===null)return [];const {asset: _asset,...choice}=v;void _asset;return [choice];});
 }
 async preview(itemId:string,revision:number){
  const row=await this.db.prepare(`SELECT r.item_id,r.revision,r.snapshot_json,i.item_type FROM pinoria_item_revisions r
   JOIN pinoria_items i ON i.id=r.item_id WHERE r.item_id=? AND r.revision=? AND r.action='PUBLISHED'
   AND i.item_type IN ('WEARABLE','ACCESSORY')`).bind(itemId,revision).first<Row>();
  const v=row?project(row):null,a=v?.asset;
  if(!v||!a||typeof a.key!=="string"||!/^pinoria\/item\/uploads\/[a-f0-9]{64}\.(png|webp)$/.test(a.key)||!["image/png","image/webp"].includes(a.mimeType)||!Number.isSafeInteger(a.byteSize)||a.byteSize<1||a.byteSize>10*1024*1024||typeof a.sha256!=="string"||!/^[a-f0-9]{64}$/.test(a.sha256))throw absent();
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
