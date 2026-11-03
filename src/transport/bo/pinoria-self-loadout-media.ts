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
