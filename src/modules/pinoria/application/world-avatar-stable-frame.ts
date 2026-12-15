/** PAP-2186 unmounted stable snapshot preparation. The caller must supply the
 * canonical, authorized World learner + Self Set read. This is not an ACL or a route.
 * A frame is never emitted from two different revisions or from a changed snapshot.
 */
import type { PinoriaSelfSetService } from "./pinoria-self-set-service";
import { SELF_COMPOSITE_LAYER_ORDER, SELF_EQUIPMENT_SLOTS } from "../domain/pinoria-self-loadout-rules";
import { captureWorldFrameRevision, sameWorldFrameRevision, type WorldFrameRevision, type WorldFrameMediaTarget } from "./world-avatar-frame-binding";
type State = Awaited<ReturnType<PinoriaSelfSetService["read"]>>;
type Slot = typeof SELF_EQUIPMENT_SLOTS[number];
type Layer = Readonly<{target:WorldFrameMediaTarget;displayName:string;positionX:number;positionY:number;scale:number;rotationDegrees:number|null}>;
export type WorldFrameDescriptor = Readonly<{revision:WorldFrameRevision;ready:boolean;layers:readonly Layer[];renderStack:readonly string[];fingerprint:string}>;
const finite=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v);
function snapshot(m:Record<string,unknown>,target:WorldFrameMediaTarget){
  const {displayName,positionX,positionY,scale,rotationDegrees,itemRevision,assetKey,assetSha256,assetMimeType}=m;
  if(typeof displayName!=="string"||!displayName.trim()||
    !finite(positionX)||!finite(positionY)||!finite(scale)||scale<=0||
    (rotationDegrees!==null&&!finite(rotationDegrees))||
    typeof itemRevision!=="number"||!Number.isSafeInteger(itemRevision)||itemRevision<1||
    typeof assetKey!=="string"||!assetKey||
    typeof assetSha256!=="string"||!/^[0-9a-f]{64}$/.test(assetSha256)||
    (assetMimeType!=="image/png"&&assetMimeType!=="image/webp"))return null;
  const layer:Layer=Object.freeze({target:Object.freeze(target),displayName,positionX,positionY,scale,rotationDegrees});
  // Private equality fingerprint stays internal, never included in the returned descriptor.
  return {layer,stamp:JSON.stringify([layer,itemRevision,assetKey,assetSha256,assetMimeType])};
}
function capture(s:State,centerId:string){
  const revision=captureWorldFrameRevision(s,centerId);
  if(!revision||typeof s.ready!=="boolean"||typeof s.base.ready!=="boolean"||
    !Array.isArray(s.base.renderStack)||s.base.renderStack.join("|")!==SELF_COMPOSITE_LAYER_ORDER.join("|"))return null;
  const base:Layer[]=[],members:Layer[]=[],baseStamps:string[]=[],memberStamps:string[]=[];
  for(const slot of SELF_EQUIPMENT_SLOTS){
    const m=s.base.slots[slot];if(m===null){baseStamps.push("null");continue;}
    const entry=snapshot(m,{kind:"slot",slot,itemId:m.itemId});if(!entry)return null;
    base.push(entry.layer);baseStamps.push(entry.stamp);
  }
  for(let index=0;index<s.members.length;index++){
    const m=s.members[index]!;
    const entry=snapshot(m,{kind:"setMember",index,slot:m.slot as Slot,itemId:m.itemId});if(!entry)return null;
    members.push(entry.layer);memberStamps.push(entry.stamp);
  }
  const active=revision.setItemId!==null;
  const ordered=(active?members:base).sort((a,b)=>SELF_COMPOSITE_LAYER_ORDER.indexOf(a.target.slot)-SELF_COMPOSITE_LAYER_ORDER.indexOf(b.target.slot));
  const descriptor=Object.freeze({revision,ready:s.ready,layers:Object.freeze(ordered),renderStack:Object.freeze([...SELF_COMPOSITE_LAYER_ORDER])});
  return {descriptor,stamp:JSON.stringify([s.ready,s.base.ready,baseStamps,memberStamps])};
}
/** The fingerprint is an opaque consistency validator, NOT an authorization token.
 * It covers the complete persisted snapshot including private media provenance, but
 * exposes only a SHA-256 digest, never storage keys or raw asset hashes.
 */
async function seal(captured:NonNullable<ReturnType<typeof capture>>):Promise<WorldFrameDescriptor>{
 const bytes=new TextEncoder().encode(JSON.stringify([captured.descriptor.revision,captured.stamp]));
 const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
 return Object.freeze({...captured.descriptor,fingerprint});
}
export async function describeWorldFrameSnapshot(state:State,centerId:string):Promise<WorldFrameDescriptor|null>{
 const captured=capture(state,centerId);return captured?seal(captured):null;
}
/** Exactly two bounded reads; on drift the caller returns stale/unavailable and
 * refreshes explicitly, never retries automatically or returns partial media.
 */
export async function readStableWorldFrame(readAuthorized:()=>Promise<State>,centerId:string):Promise<WorldFrameDescriptor|null>{
  const first=capture(await readAuthorized(),centerId);
  if(!first)return null;
  const last=capture(await readAuthorized(),centerId);
  if(!last||!sameWorldFrameRevision(first.descriptor.revision,last.descriptor.revision)||first.stamp!==last.stamp)return null;
  return seal(last);
}
