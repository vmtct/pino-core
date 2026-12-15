/** PAP-2186: strict internal read binding; no caller-supplied media key or ACL context. */
import {SELF_EQUIPMENT_SLOTS} from "../../modules/pinoria/domain/pinoria-self-loadout-rules";
import type {WorldFrameMediaTarget,WorldFrameRevision} from "../../modules/pinoria/application/world-avatar-frame-binding";
import type {WorldMediaBinding} from "./world-avatar-preview-media";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
type Slot=typeof SELF_EQUIPMENT_SLOTS[number];
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid World Avatar media binding",category:"validation",httpStatus:400});}
function record(x:unknown,keys:readonly string[]):Record<string,unknown>{
 if(!x||typeof x!=="object"||Array.isArray(x)||Object.keys(x).sort().join(",")!==[...keys].sort().join(","))invalid();
 return x as Record<string,unknown>;
}
function id(x:unknown):string{if(typeof x!=="string"||!UUID.test(x))invalid();return x;}
function version(x:unknown,min=0):number{if(typeof x!=="number"||!Number.isSafeInteger(x)||x<min)invalid();return x;}
function slot(x:unknown):Slot{if(typeof x!=="string"||!(SELF_EQUIPMENT_SLOTS as readonly string[]).includes(x))invalid();return x as Slot;}
export function parseWorldMediaBinding(input:unknown,selfId:string,centerId:string):WorldMediaBinding{
 const x=record(input,["revision","fingerprint","target"]);
 const r=record(x.revision,["selfId","centerId","selfVersion","loadoutVersion","setVersion","setItemId","membershipRevision"]);
 if(id(r.selfId)!==selfId||id(r.centerId)!==centerId||typeof x.fingerprint!=="string"||!/^[0-9a-f]{64}$/.test(x.fingerprint))invalid();
 const setItemId=r.setItemId===null?null:id(r.setItemId);
 const membershipRevision=r.membershipRevision===null?null:version(r.membershipRevision,1);
 if((setItemId===null)!==(membershipRevision===null))invalid();
 const revision:WorldFrameRevision={selfId,centerId,selfVersion:version(r.selfVersion,1),loadoutVersion:version(r.loadoutVersion),setVersion:version(r.setVersion),setItemId,membershipRevision};
 if(!x.target||typeof x.target!=="object"||Array.isArray(x.target))invalid();
 const kind=(x.target as Record<string,unknown>).kind;
 let target:WorldFrameMediaTarget;
 if(kind==="slot"&&setItemId===null){
  const t=record(x.target,["kind","slot","itemId"]);target={kind,slot:slot(t.slot),itemId:id(t.itemId)};
 }else if(kind==="setMember"&&setItemId!==null){
  const t=record(x.target,["kind","index","slot","itemId"]),index=version(t.index);
  if(index>=SELF_EQUIPMENT_SLOTS.length)invalid();
  target={kind,index,slot:slot(t.slot),itemId:id(t.itemId)};
 }else invalid();
 return {revision,fingerprint:x.fingerprint,target};
}
