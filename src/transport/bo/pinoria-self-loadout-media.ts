/** PAP-1428 / PAP-1097 S5 — private Self-equipped media read; never a generic R2 key proxy. */
import type { HeadwearLayers } from "../../modules/pinoria/application/pinoria-item-service";
import type { SelfLoadoutResult, PinoriaSelfLoadoutSlot } from "../../modules/pinoria/application/pinoria-self-loadout-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";

const MAX_ITEM_BYTES = 10 * 1024 * 1024;
type MediaResult = { mimeType:"image/png"|"image/webp"; byteSize:number; bytesBase64:string };

function unavailable():never {
  throw new DomainError({code:ErrorCode.NotFound,message:"Self Item media unavailable",category:"not_found",httpStatus:404});
}
function hex(buffer:ArrayBuffer):string {
  return Array.from(new Uint8Array(buffer), b=>b.toString(16).padStart(2,"0")).join("");
}
function safe(snapshot:NonNullable<SelfLoadoutResult["slots"][PinoriaSelfLoadoutSlot]>):boolean {
  return !!snapshot.assetKey && /^([0-9a-f]{64})$/.test(snapshot.assetSha256)
    && (snapshot.assetMimeType==="image/png" || snapshot.assetMimeType==="image/webp");
}
export async function readAuthorizedSelfLoadoutMedia(
  slot:PinoriaSelfLoadoutSlot,
  read:()=>Promise<SelfLoadoutResult>,
  authorize:()=>Promise<void>,
  bucket:Pick<R2Bucket,"get">,
):Promise<MediaResult> {
  await authorize();
  const first=await read();
  const chosen=first.slots[slot];
  if(!chosen || !safe(chosen)) unavailable();
  // Bucket key comes ONLY from Core's persisted equipped snapshot, never from caller.
  const object=await bucket.get(chosen.assetKey);
  if(!object || object.size<1 || object.size>MAX_ITEM_BYTES ||
    object.httpMetadata?.contentType!==chosen.assetMimeType ||
    object.customMetadata?.source!=="PNR-ITEM/V1" ||
    object.customMetadata?.contentSha256!==chosen.assetSha256) unavailable();
  const bytes=await object.arrayBuffer();
  if(bytes.byteLength!==object.size || bytes.byteLength>MAX_ITEM_BYTES) unavailable();
  if(hex(await crypto.subtle.digest("SHA-256",bytes))!==chosen.assetSha256) unavailable();
  // A concurrent revoke/unequip or scope/role change must not leak the previous asset.
  const final=await read();
  const now=final.slots[slot];
  if(!now || now.itemId!==chosen.itemId || now.assetKey!==chosen.assetKey || now.assetSha256!==chosen.assetSha256) unavailable();
  await authorize();
  const view=new Uint8Array(bytes);
  let binary="";
  for(let i=0;i<view.length;i+=16384)binary+=String.fromCharCode(...view.subarray(i,i+16384));
  return {mimeType:chosen.assetMimeType,byteSize:view.byteLength,bytesBase64:btoa(binary)};
}

// PAP-1484 S6: serve one member of the persisted, authorized active Set.
// Never accept a raw storage key or reconstruct media from mutable catalog data.
type SetMember = {itemId:string;slot:string;[key:string]:unknown};
type SetRead = {setItemId:string|null;version:number;members:SetMember[]};
function memberAt(state:SetRead,index:number):{itemId:string;slot:string;key:string;sha:string;mimeType:MediaResult["mimeType"]} {
  if(!state.setItemId || !Number.isInteger(index) || index<0 || index>7 ||
    state.members.length<1 || state.members.length>8) unavailable();
  const m=state.members[index];
  if(!m || typeof m.itemId!=="string" || typeof m.assetKey!=="string" ||
    typeof m.assetSha256!=="string" || !/^[0-9a-f]{64}$/.test(m.assetSha256) ||
    (m.assetMimeType!=="image/png" && m.assetMimeType!=="image/webp")) unavailable();
  return {itemId:m.itemId,slot:m.slot,key:m.assetKey,sha:m.assetSha256,mimeType:m.assetMimeType};
}
export async function readAuthorizedSelfSetMemberMedia(
  index:number,read:()=>Promise<SetRead>,authorize:()=>Promise<void>,bucket:Pick<R2Bucket,"get">,
):Promise<MediaResult> {
  await authorize();
  const first=await read();
  const member=memberAt(first,index);
  const object=await bucket.get(member.key);
  if(!object || object.size<1 || object.size>MAX_ITEM_BYTES ||
    object.httpMetadata?.contentType!==member.mimeType ||
    object.customMetadata?.source!=="PNR-ITEM/V1" ||
    object.customMetadata?.contentSha256!==member.sha) unavailable();
  const bytes=await object.arrayBuffer();
  if(bytes.byteLength!==object.size || bytes.byteLength>MAX_ITEM_BYTES ||
    hex(await crypto.subtle.digest("SHA-256",bytes))!==member.sha) unavailable();
  const final=await read();
  const latest=memberAt(final,index);
  if(first.version!==final.version || first.setItemId!==final.setItemId ||
    member.itemId!==latest.itemId || member.slot!==latest.slot ||
    member.key!==latest.key || member.sha!==latest.sha || member.mimeType!==latest.mimeType) unavailable();
  await authorize();
  const view=new Uint8Array(bytes);
  let binary="";
  for(let i=0;i<view.length;i+=16384)binary+=String.fromCharCode(...view.subarray(i,i+16384));
  return {mimeType:member.mimeType,byteSize:view.byteLength,bytesBase64:btoa(binary)};
}

/** Only a published revision already captured by this Self can supply an alternate. */
type Worn = {itemId:string;slot:string;itemRevision?:unknown;assetKey?:unknown;assetSha256?:unknown};
export async function frozenHeadwear(db:D1Database, worn:Worn|null|undefined){
  if(!worn || worn.slot!=="HEADWEAR" || typeof worn.itemRevision!=="number" || !Number.isSafeInteger(worn.itemRevision))return null;
  const row=await db.prepare(`SELECT snapshot_json FROM pinoria_item_revisions
    WHERE item_id=? AND revision<=? AND action='PUBLISHED' ORDER BY revision DESC LIMIT 1`)
    .bind(worn.itemId,worn.itemRevision).first<{snapshot_json:string}>();
  if(!row)return null;
  const saved=JSON.parse(row.snapshot_json) as {slot:string;asset?:{key:string;sha256:string};headwearLayers?:HeadwearLayers};
  const pair=saved.headwearLayers;
  if(!pair||saved.slot!=="HEADWEAR"||!saved.asset||saved.asset.key!==worn.assetKey||
    saved.asset.sha256!==worn.assetSha256||pair.sourceSha256!==worn.assetSha256)return null;
  for(const a of [pair.front,pair.back]){
    if(!a||a.mimeType!=="image/png"||!/^pinoria\/item\/uploads\/[0-9a-f]{64}\.png$/.test(a.key)||!/^[0-9a-f]{64}$/.test(a.sha256))unavailable();
  }
  return pair;
}
export async function scopedHeadwear<T extends Worn>(db:D1Database,worn:T|null|undefined,body:unknown,version:number){
  if(!body||typeof body!=="object"||Object.keys(body).length!==2||!("layer" in body)||!("version" in body)||
     body.version!==version||(body.layer!=="front"&&body.layer!=="back"))unavailable();
  const pair=await frozenHeadwear(db,worn);
  if(!worn||!pair)unavailable();
  const a=pair[body.layer];
  return {...worn,assetKey:a.key,assetSha256:a.sha256,assetMimeType:a.mimeType};
}
