/** PAP-1428 / PAP-1097 S5 — private Self-equipped media read; never a generic R2 key proxy. */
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
