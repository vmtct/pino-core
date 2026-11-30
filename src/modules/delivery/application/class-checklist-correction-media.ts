/** PAP-761 / PAP-2439. Unmounted correction-round media contract.
 * Supplementary photos are mapped to the original checklist, not live config.
 * The existing whole-round review, authorization and CAS remain separate.
 * Empty/photo-free correction policy is intentionally not selected here. */
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import type {OriginalClassChecklist} from "./original-class-checklist-reader";
import {canonicalInstant} from "../domain/occurrence";
import type {OpeningPhotoStorageRecord,ChecklistPhotoBinding} from "./private-opening-photo";
import type {OpeningPhotoUpload} from "./private-opening-photo-producer";
type Snapshot=Extract<OriginalClassChecklist,{kind:"CHECKLIST"}>;
type Scope=Readonly<{centerId:string;openingReceiptId:string;staffId:string}>;
type Input=Readonly<{itemId:string;itemVersion:number;upload:OpeningPhotoUpload}>;
export type PlannedCorrectionPhoto=Readonly<{binding:ChecklistPhotoBinding;upload:OpeningPhotoUpload}>;
type Proof=Readonly<{binding:ChecklistPhotoBinding;record:OpeningPhotoStorageRecord}>;
export type CorrectionPhotoMapping=Readonly<{itemId:string;itemVersion:number;photoReceiptId:string;privateAssetId:string}>;
const validScope=(s:Snapshot,scope:Scope)=>s.centerId===scope.centerId&&s.openingReceiptId===scope.openingReceiptId&&
 [scope.centerId,scope.openingReceiptId,scope.staffId,s.runningClassId].every(isCanonicalId);
const sameBinding=(a:ChecklistPhotoBinding,b:ChecklistPhotoBinding)=>a.occurrenceKey===b.occurrenceKey&&a.itemId===b.itemId&&a.itemVersion===b.itemVersion;
const maxBytes=2097152,maxRoundBytes=10485760;
function requireValid(v:unknown):asserts v {if(!v)throw new Error("INVALID_CHECKLIST_CORRECTION_MEDIA");}
export function planCorrectionPhotos(snapshot:Snapshot,scope:Scope,input:readonly Input[]):readonly PlannedCorrectionPhoto[]{
 requireValid(validScope(snapshot,scope)&&input.length>0&&input.length<=10&&new Set(input.map(x=>x.itemId)).size===input.length);
 const byId=new Map(input.map(x=>[x.itemId,x])),plan:PlannedCorrectionPhoto[]=[];
 let total=0;
 for(const item of snapshot.items){
  const p=byId.get(item.itemId);
  if(!p)continue;
  requireValid(item.mode==="CHECK_PHOTO"&&p.itemVersion===item.itemVersion&&p.upload.bytes instanceof Uint8Array&&
    p.upload.bytes.length>0&&p.upload.bytes.length<=maxBytes&&["image/jpeg","image/png","image/webp"].includes(p.upload.mimeType));
  total+=p.upload.bytes.length;
  requireValid(total<=maxRoundBytes);
  plan.push(Object.freeze({binding:Object.freeze({occurrenceKey:snapshot.runningClassId+":"+snapshot.localDate,itemId:item.itemId,itemVersion:item.itemVersion}),
    upload:Object.freeze({mimeType:p.upload.mimeType,bytes:Uint8Array.from(p.upload.bytes)})}));
 }
 requireValid(plan.length===input.length);
 return Object.freeze(plan);
}
/** Caller verifies each actual R2 HEAD against the server-issued binding before
 * this projection. Never trust a client-declared binding or storage record. */
export function mapVerifiedCorrectionPhotos(snapshot:Snapshot,scope:Scope,occurredAt:string,
 plan:readonly PlannedCorrectionPhoto[],proofs:readonly Proof[]):readonly CorrectionPhotoMapping[]{
 requireValid(validScope(snapshot,scope)&&plan.length>0&&plan.length===proofs.length&&plan.length<=10);
 canonicalInstant(occurredAt);
 requireValid(occurredAt>=snapshot.openedAt);
 const assets=new Set<string>(snapshot.items.flatMap(i=>i.privateAssetId?[i.privateAssetId]:[])),receipts=new Set<string>(),ids=new Set<string>();
 const mapped:CorrectionPhotoMapping[]=[];
 let total=0,previous=-1;
 for(let i=0;i<plan.length;i++){
  const p=plan[i],proof=proofs[i];
  requireValid(p&&proof&&sameBinding(p.binding,proof.binding)&&!ids.has(p.binding.itemId));
  const index=snapshot.items.findIndex(x=>x.itemId===p.binding.itemId),item=snapshot.items[index];
  requireValid(index>previous&&item?.mode==="CHECK_PHOTO"&&item.itemVersion===p.binding.itemVersion&&p.binding.occurrenceKey===snapshot.runningClassId+":"+snapshot.localDate);
  previous=index;ids.add(item.itemId);
  const record=proof.record,r=record.receipt;
  requireValid(r.kind==="OPENING_PHOTO_CONFIRMED"&&r.source==="PRIVATE_MEDIA_REPOSITORY"&&r.centerId===scope.centerId&&
   r.firstOpeningReceiptId===scope.openingReceiptId&&r.submittedByStaffId===scope.staffId&&r.submittedAt===occurredAt&&
   isCanonicalId(r.receiptId)&&isCanonicalId(r.privateAssetId)&&!assets.has(r.privateAssetId)&&!receipts.has(r.receiptId)&&
   record.mimeType===p.upload.mimeType&&record.byteSize===p.upload.bytes.length&&record.byteSize>0&&record.byteSize<=maxBytes);
  total+=record.byteSize;requireValid(total<=maxRoundBytes);
  assets.add(r.privateAssetId);receipts.add(r.receiptId);
  mapped.push(Object.freeze({itemId:item.itemId,itemVersion:item.itemVersion,photoReceiptId:r.receiptId,privateAssetId:r.privateAssetId}));
 }
 return Object.freeze(mapped);
}
