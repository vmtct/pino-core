/** PAP-2186: pure, unmounted World Avatar frame revision binding.
 * This is NOT an authorization decision or a media route. The existing Center,
 * learner and private snapshot authorization must run before and after media reads.
 */
import type { PinoriaSelfSetService } from "./pinoria-self-set-service";
import { SELF_EQUIPMENT_SLOTS } from "../domain/pinoria-self-loadout-rules";
type State = Awaited<ReturnType<PinoriaSelfSetService["read"]>>;
type Slot = typeof SELF_EQUIPMENT_SLOTS[number];
export type WorldFrameRevision = Readonly<{
  selfId:string; centerId:string; selfVersion:number; loadoutVersion:number;
  setVersion:number; setItemId:string|null; membershipRevision:number|null;
}>;
export type WorldFrameMediaTarget = Readonly<
  {kind:"slot";slot:Slot;itemId:string} |
  {kind:"setMember";index:number;slot:Slot;itemId:string}
>;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const id=(x:unknown):x is string=>typeof x==="string"&&UUID.test(x);
const rev=(x:unknown,min=0):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min;
const slot=(x:unknown):x is Slot=>typeof x==="string"&&(SELF_EQUIPMENT_SLOTS as readonly string[]).includes(x);

/** No storage keys, asset hashes, credentials, catalog choices or ownership facts are returned. */
export function captureWorldFrameRevision(state:State,centerId:string):WorldFrameRevision|null {
  if(!id(centerId)||!id(state.selfId)||state.base.selfId!==state.selfId||
     !rev(state.selfVersion,1)||!rev(state.base.version)||!rev(state.version))return null;
  if(!state.base.slots||Object.keys(state.base.slots).length!==SELF_EQUIPMENT_SLOTS.length||
    SELF_EQUIPMENT_SLOTS.some(k=>!Object.hasOwn(state.base.slots,k)))return null;
  for(const k of SELF_EQUIPMENT_SLOTS){const m=state.base.slots[k];if(m!==null&&(!m||m.slot!==k||!id(m.itemId)))return null;}
  if(!Array.isArray(state.members))return null;
  if(state.setItemId===null){
    if(state.membershipRevision!==null||state.members.length!==0)return null;
  }else{
    if(!id(state.setItemId)||!rev(state.membershipRevision,1)||state.members.length<1||
       state.members.length>SELF_EQUIPMENT_SLOTS.length||
       state.members.some(m=>!m||!id(m.itemId)||!slot(m.slot))||
       new Set(state.members.map(m=>m.slot)).size!==state.members.length||
       new Set(state.members.map(m=>m.itemId)).size!==state.members.length)return null;
  }
  return Object.freeze({selfId:state.selfId,centerId,selfVersion:state.selfVersion,
    loadoutVersion:state.base.version,setVersion:state.version,setItemId:state.setItemId,
    membershipRevision:state.membershipRevision});
}

export function sameWorldFrameRevision(a:WorldFrameRevision,b:WorldFrameRevision):boolean{
  return a.selfId===b.selfId&&a.centerId===b.centerId&&a.selfVersion===b.selfVersion&&
    a.loadoutVersion===b.loadoutVersion&&a.setVersion===b.setVersion&&
    a.setItemId===b.setItemId&&a.membershipRevision===b.membershipRevision;
}

/** Invoke with the current authorized snapshot BEFORE and AFTER R2 access.
 * Existing unpinned Wardrobe readers are unaffected. World Set frames are opaque:
 * a caller may not mix base slots with active Set members even at the same revision.
 */
export function matchesWorldFrameMedia(state:State,centerId:string,expected:WorldFrameRevision,target:WorldFrameMediaTarget):boolean{
  const current=captureWorldFrameRevision(state,centerId);
  if(!current||!sameWorldFrameRevision(current,expected)||!slot(target.slot)||!id(target.itemId))return false;
  if(target.kind==="slot"){
    return current.setItemId===null&&state.base.slots[target.slot]?.itemId===target.itemId;
  }
  if(target.kind!=="setMember"||current.setItemId===null||!rev(target.index)||target.index>=state.members.length)return false;
  const member=state.members[target.index];
  return member?.itemId===target.itemId&&member.slot===target.slot;
}
