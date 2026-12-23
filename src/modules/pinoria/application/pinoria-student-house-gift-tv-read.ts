import {validateHeadwearLayers,type HeadwearLayers,type PinoriaItemAsset} from "./pinoria-item-service";
/** PAP-2768/PAP-650: canonical Student Visit TV Wearing, read-only.
 * A receipt changes ritual phase, NEVER the selected slot projection.
 * Media is fetched for one equipped immutable revision to avoid repeatedly
 * transporting the entire sprite during ambient polling. */
import { isCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { PINORIA_SELF_LOADOUT_SLOTS, type PinoriaSelfLoadoutSlot } from "./pinoria-self-loadout-service";
import { SELF_COMPOSITE_LAYER_ORDER } from "../domain/pinoria-self-loadout-rules";
import { parseHouseAmbientInstanceRef } from "../domain/house-ambient-instance-ref";

export type GiftTvScope=Readonly<{centerId:CanonicalId<"center">;visitId:CanonicalId<"student_visit">;visitVersion:number;policyRef:string}>;
// Viewer discovers the current open Visit revision on Wearing GET only.
export type GiftTvReadScope=Omit<GiftTvScope,"visitVersion">&Readonly<{visitVersion?:number}>;
type Phase="UNRESOLVED"|"AMBIENT";
type ItemRow={slot:PinoriaSelfLoadoutSlot;item_id:string;item_revision:number;loadout_version:number;asset_key_snapshot:string;
 asset_mime_type_snapshot:"image/png"|"image/webp";asset_sha256_snapshot:string;position_x_snapshot:number;
 position_y_snapshot:number;scale_snapshot:number;rotation_degrees_snapshot:number|null;owned:number;catalog_slot:string};
type Row={self_id:string;visit_version:number;wearing_version:number|null;active_set_id:string|null;job_state:string|null;slots_json:string};
type Layer={slot:PinoriaSelfLoadoutSlot;itemId:CanonicalId<"pinoria_item">;revision:number;positionX:number;positionY:number;scale:number;rotationDegrees:number|null;mediaSha256:string};
type Internal={projection:{centerId:GiftTvScope["centerId"];visitId:GiftTvScope["visitId"];visitVersion:number;policyRef:string;phase:Phase;
 wearing:{selfId:CanonicalId<"pinoria_self">;version:number;slots:Record<PinoriaSelfLoadoutSlot,string|null>};renderStack:typeof SELF_COMPOSITE_LAYER_ORDER;layers:Layer[]};rows:ItemRow[]};
const SQL="SELECT s.self_id,s.visit_version,l.version wearing_version,a.set_item_id active_set_id,j.state job_state,\n COALESCE((SELECT json_group_array(json_object(\n  'slot',x.slot,'item_id',x.item_id,'item_revision',x.item_revision,'loadout_version',x.loadout_version,\n  'asset_key_snapshot',x.asset_key_snapshot,'asset_mime_type_snapshot',x.asset_mime_type_snapshot,\n  'asset_sha256_snapshot',x.asset_sha256_snapshot,'position_x_snapshot',x.position_x_snapshot,\n  'position_y_snapshot',x.position_y_snapshot,'scale_snapshot',x.scale_snapshot,\n  'rotation_degrees_snapshot',x.rotation_degrees_snapshot,\n  'owned',EXISTS(SELECT 1 FROM pinoria_self_item_ownership o WHERE o.self_id=x.self_id AND o.item_id=x.item_id AND o.status='ACTIVE'),\n  'catalog_slot',(SELECT i.slot FROM pinoria_items i WHERE i.id=x.item_id)\n )) FROM (SELECT * FROM pinoria_self_loadout_slots WHERE self_id=s.self_id ORDER BY slot) x),'[]') slots_json\nFROM pinoria_student_house_gift_subjects s\nLEFT JOIN pinoria_self_loadouts l ON l.self_id=s.self_id\nLEFT JOIN pinoria_self_active_sets a ON a.self_id=s.self_id\nLEFT JOIN pinoria_student_house_gift_jobs j ON j.visit_id=s.visit_id AND j.center_id=s.center_id AND j.self_id=s.self_id AND j.visit_version=s.visit_version\nWHERE s.center_id=? AND s.visit_id=? AND s.visit_version=COALESCE(?,s.visit_version)\n AND (SELECT count(*) FROM pinoria_student_house_gift_subjects x WHERE x.visit_id=s.visit_id)=1";
const HASH=/^[a-f0-9]{64}$/;
const safeScope=(s:GiftTvReadScope)=>isCanonicalId(s.centerId)&&isCanonicalId(s.visitId)&&(s.visitVersion===undefined||Number.isSafeInteger(s.visitVersion)&&s.visitVersion>0)&&parseHouseAmbientInstanceRef(s.policyRef)?.centerId===s.centerId;
const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
function validLayer(r:ItemRow,version:number){
 return isCanonicalId(r.item_id)&&r.loadout_version===version&&Number.isSafeInteger(r.item_revision)&&r.item_revision>0&&
 PINORIA_SELF_LOADOUT_SLOTS.includes(r.slot)&&r.catalog_slot===r.slot&&r.owned===1&&
 /^pinoria\/item\/uploads\/.+/.test(r.asset_key_snapshot)&&["image/png","image/webp"].includes(r.asset_mime_type_snapshot)&&HASH.test(r.asset_sha256_snapshot)&&
 Number.isFinite(r.position_x_snapshot)&&Math.abs(r.position_x_snapshot)<=1&&Number.isFinite(r.position_y_snapshot)&&Math.abs(r.position_y_snapshot)<=1&&
 Number.isFinite(r.scale_snapshot)&&r.scale_snapshot>0&&r.scale_snapshot<=10&&
 (r.rotation_degrees_snapshot===null||Number.isFinite(r.rotation_degrees_snapshot)&&Math.abs(r.rotation_degrees_snapshot)<=360);
}
function encode(bytes:Uint8Array){let binary="";for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(binary);}
async function digest(bytes:ArrayBuffer){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");}
export class StudentHouseGiftTvReadService {
 constructor(private readonly db:Pick<D1Database,"prepare">,private readonly bucket:Pick<R2Bucket,"get">){}
 private async snapshot(s:GiftTvReadScope):Promise<Internal|null>{
  const row=await this.db.prepare(SQL).bind(s.centerId,s.visitId,s.visitVersion??null).first<Row>();
  if(!row||!isCanonicalId(row.self_id)||!Number.isSafeInteger(row.visit_version)||row.visit_version<1||(s.visitVersion!==undefined&&row.visit_version!==s.visitVersion)||row.active_set_id!==null||
    row.wearing_version===null||!Number.isSafeInteger(row.wearing_version)||row.wearing_version<1||
    ![null,"PENDING","COMMITTED","FAILED","SKIPPED"].includes(row.job_state))return null;
  const version=row.wearing_version,rows=JSON.parse(row.slots_json) as ItemRow[];
  if(!Array.isArray(rows)||rows.length>8||!rows.every(r=>validLayer(r,version))||new Set(rows.map(r=>r.slot)).size!==rows.length||new Set(rows.map(r=>r.item_id)).size!==rows.length)return null;
  const slots=Object.fromEntries(PINORIA_SELF_LOADOUT_SLOTS.map(slot=>[slot,null])) as Record<PinoriaSelfLoadoutSlot,string|null>;
  const layers=rows.map(r=>{slots[r.slot]=r.item_id;return{slot:r.slot,itemId:parseCanonicalId<"pinoria_item">(r.item_id),revision:r.item_revision,positionX:r.position_x_snapshot,positionY:r.position_y_snapshot,scale:r.scale_snapshot,rotationDegrees:r.rotation_degrees_snapshot,mediaSha256:r.asset_sha256_snapshot};});
  if(!slots.HAIR||!slots.FACE||!slots.OUTFIT)return null;
  return {projection:{centerId:s.centerId,visitId:s.visitId,visitVersion:row.visit_version,policyRef:s.policyRef,phase:row.job_state===null?"UNRESOLVED":"AMBIENT",wearing:{selfId:parseCanonicalId<"pinoria_self">(row.self_id),version,slots},renderStack:SELF_COMPOSITE_LAYER_ORDER,layers},rows};
 }
 /** Authorize is bound by the trusted TOS caller to the exact Center,
  * published logical policy and active Staff. No operator resolve grant required. */
 async read(scope:GiftTvReadScope,authorize:(scope:GiftTvReadScope)=>Promise<void>){
  const s=Object.freeze({...scope});if(!safeScope(s))return null;
  await authorize(s);const before=await this.snapshot(s);await authorize(s);const after=await this.snapshot(s);
  if(!before||!after||!equal(before,after))return null;return after.projection;
 }
 /** Only the currently worn, actively owned immutable Item snapshot returns bytes.
  * Never accepts a raw key, arbitrary Self or catalog lookup. */
 async media(scope:GiftTvScope,request:{wearingVersion:number;itemId:CanonicalId<"pinoria_item">;itemRevision:number},authorize:(scope:GiftTvScope)=>Promise<void>){
  const s=Object.freeze({...scope});const q=Object.freeze({...request});
  if(!safeScope(s)||!Number.isSafeInteger(s.visitVersion)||s.visitVersion<1||!isCanonicalId(q.itemId)||!Number.isSafeInteger(q.wearingVersion)||q.wearingVersion<1||!Number.isSafeInteger(q.itemRevision)||q.itemRevision<1)return null;
  await authorize(s);const before=await this.snapshot(s);
  if(!before||before.projection.wearing.version!==q.wearingVersion)return null;
  const row=before.rows.find(r=>r.item_id===q.itemId&&r.item_revision===q.itemRevision);
  if(!row)return null;
  const object=await this.bucket.get(row.asset_key_snapshot);
  if(!object||!Number.isSafeInteger(object.size)||object.size<1||object.size>10*1024*1024||object.httpMetadata?.contentType!==row.asset_mime_type_snapshot||
    object.customMetadata?.source!=="PNR-ITEM/V1"||object.customMetadata?.contentSha256!==row.asset_sha256_snapshot)return null;
  const bytes=await object.arrayBuffer();
  if(bytes.byteLength!==object.size||await digest(bytes)!==row.asset_sha256_snapshot)return null;
  let parts;
  if(row.slot==="HEADWEAR"){
   const revision=await this.db.prepare("SELECT snapshot_json FROM pinoria_item_revisions WHERE item_id=? AND revision<=? AND action='PUBLISHED' ORDER BY revision DESC LIMIT 1")
    .bind(row.item_id,row.item_revision).first<{snapshot_json:string}>();
   if(revision){
    const saved=JSON.parse(revision.snapshot_json) as {slot:string;asset:PinoriaItemAsset;headwearLayers?:HeadwearLayers};
    const pair=saved.headwearLayers;
    if(pair){
     if(saved.slot!==row.slot||saved.asset?.key!==row.asset_key_snapshot||saved.asset.sha256!==row.asset_sha256_snapshot)return null;
     validateHeadwearLayers(saved.slot,saved.asset,pair);
     const read=async(a:PinoriaItemAsset)=>{
      const part=await this.bucket.get(a.key);
      if(!part||part.size!==a.byteSize||part.httpMetadata?.contentType!=="image/png"||
       part.customMetadata?.source!=="PNR-ITEM/V1"||part.customMetadata?.contentSha256!==a.sha256)return null;
      const data=await part.arrayBuffer();
      if(data.byteLength!==a.byteSize||await digest(data)!==a.sha256)return null;
      return {sha256:a.sha256,image:{mimeType:a.mimeType,bytesBase64:encode(new Uint8Array(data))}};
     };
     const [front,back]=await Promise.all([read(pair.front),read(pair.back)]);
     if(!front||!back)return null;
     parts={front,back};
    }
   }
  }
  await authorize(s);const after=await this.snapshot(s);
  if(!after||!equal(before,after))return null;
  return {...(parts?{parts}:{}),centerId:s.centerId,visitId:s.visitId,visitVersion:s.visitVersion,wearingVersion:q.wearingVersion,itemId:q.itemId,itemRevision:q.itemRevision,sha256:row.asset_sha256_snapshot,image:{mimeType:row.asset_mime_type_snapshot,bytesBase64:encode(new Uint8Array(bytes))}};
 }
}
