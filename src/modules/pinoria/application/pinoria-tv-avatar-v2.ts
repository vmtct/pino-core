/** PAP-2936: opt-in published alternate on the existing authorized TV frame.
 * Worn Default is frozen; only a currently published FACE pair with the exact
 * same Default key/hash/MIME may add blink. No geometry or equipment changes.
 * Caller must authorize the exact active TV presence before every state read.
 */
import type {PinoriaSelfSetService} from "./pinoria-self-set-service";
import type {PinoriaItemAsset,PinoriaItemService} from "./pinoria-item-service";
import {describeWorldFrameSnapshot,type WorldFrameDescriptor} from "./world-avatar-stable-frame";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
type State=Awaited<ReturnType<PinoriaSelfSetService["read"]>>;
type Item=Awaited<ReturnType<PinoriaItemService["get"]>>;
export type TvAvatarV2Capture=Readonly<{frame:WorldFrameDescriptor;fingerprint:string;closeEye:PinoriaItemAsset|null;headwear?:{front:PinoriaItemAsset;back:PinoriaItemAsset}}>;
function safe(a:PinoriaItemAsset|undefined|null):a is PinoriaItemAsset{
 return !!a&&/^pinoria\/item\/uploads\/[0-9a-f]{64}\.(png|webp)$/.test(a.key)&&/^[0-9a-f]{64}$/.test(a.sha256)&&["image/png","image/webp"].includes(a.mimeType)&&Number.isSafeInteger(a.byteSize)&&a.byteSize>0&&a.byteSize<=10485760;
}
async function hash(value:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,"0")).join("");}
export async function captureTvAvatarV2(state:State,centerId:string,readItem:(id:string)=>Promise<Item|null>):Promise<TvAvatarV2Capture|null>{
 const frame=await describeWorldFrameSnapshot(state,centerId);
 if(!frame?.ready||!["FACE","HAIR","OUTFIT"].every(slot=>frame.layers.some(l=>l.target.slot===slot)))return null;
 const target=frame.layers.find(l=>l.target.slot==="FACE")!.target;
 const worn=target.kind==="slot"?state.base.slots.FACE:state.members[target.index];
 if(!worn||worn.itemId!==target.itemId||worn.slot!=="FACE")return null;
 const item=await readItem(target.itemId);
 let closeEye:PinoriaItemAsset|null=null;
 if(item?.id===target.itemId&&item.status==="PUBLISHED"&&item.slot==="FACE"&&item.type!=="SET"&&
 item.asset&&item.asset.key===worn.assetKey&&item.asset.sha256===worn.assetSha256&&item.asset.mimeType===worn.assetMimeType&&safe(item.closeEyeAsset)){
  const a=item.closeEyeAsset;closeEye={key:a.key,sha256:a.sha256,mimeType:a.mimeType,byteSize:a.byteSize};
 }
 let headwear:TvAvatarV2Capture["headwear"];
 const hat=frame.layers.find(l=>l.target.slot==="HEADWEAR")?.target;
 if(hat){
  const wornHat=hat.kind==="slot"?state.base.slots.HEADWEAR:state.members[hat.index];
  const source=await readItem(hat.itemId);
  const pair=source?.headwearLayers;
  if(source?.id===hat.itemId&&source.status==="PUBLISHED"&&source.slot==="HEADWEAR"&&
     wornHat?.itemId===hat.itemId&&wornHat.slot==="HEADWEAR"&&source.asset&&
     source.asset.key===wornHat.assetKey&&source.asset.sha256===wornHat.assetSha256&&
     pair&&pair.sourceSha256===wornHat.assetSha256&&safe(pair.front)&&safe(pair.back)){
    headwear={front:pair.front,back:pair.back};
  }
 }
 const fingerprint=await hash(JSON.stringify(["PNR-TV/AVATAR/V2",frame.fingerprint,closeEye,...(headwear?[headwear]:[])]));
 return {frame,fingerprint,closeEye,...(headwear?{headwear}:{})};
}
export async function readStableTvAvatarV2(read:()=>Promise<TvAvatarV2Capture|null>):Promise<TvAvatarV2Capture|null>{
 const first=await read();if(!first)return null;
 const last=await read();return last&&last.fingerprint===first.fingerprint?last:null;
}
function unavailable():never{throw new DomainError({code:ErrorCode.NotFound,message:"Current TV avatar unavailable",category:"not_found",httpStatus:404});}
export async function readAuthorizedTvCloseEye(binding:TvAvatarV2Capture,read:()=>Promise<TvAvatarV2Capture|null>,authorize:()=>Promise<void>,bucket:Pick<R2Bucket,"get">){
 return readBoundAlternate(binding,read,authorize,bucket,"closeEye");
}
export async function readBoundAlternate(binding:TvAvatarV2Capture,read:()=>Promise<TvAvatarV2Capture|null>,authorize:()=>Promise<void>,bucket:Pick<R2Bucket,"get">,side:"closeEye"|"front"|"back"){
 const pick=(c:TvAvatarV2Capture)=>side==="closeEye"?c.closeEye:c.headwear?.[side];
 const a=pick(binding);if(!a)return unavailable();
 await authorize();const first=await read();if(first?.fingerprint!==binding.fingerprint||pick(first)?.sha256!==a.sha256)return unavailable();
 const o=await bucket.get(a.key);
 if(!o||o.size!==a.byteSize||o.httpMetadata?.contentType!==a.mimeType||o.customMetadata?.source!=="PNR-ITEM/V1"||o.customMetadata?.contentSha256!==a.sha256)return unavailable();
 const bytes=await o.arrayBuffer();if(bytes.byteLength!==a.byteSize)return unavailable();
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
 if(digest!==a.sha256)return unavailable();
 const last=await read();if(last?.fingerprint!==binding.fingerprint)return unavailable();
 await authorize();const view=new Uint8Array(bytes);let binary="";for(let i=0;i<view.length;i+=16384)binary+=String.fromCharCode(...view.subarray(i,i+16384));
 return {mimeType:a.mimeType,byteSize:a.byteSize,bytesBase64:btoa(binary)};
}
