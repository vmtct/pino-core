/** PAP-761 / PAP-2439: feature-local boundary after real CLASS scope admission.
 * Deploy only with the checklist migrations. A failed lookup is never legacy.
 * Used before generic photo upload and before reading any private photo bytes. */
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import {OriginalClassChecklistReader} from "./original-class-checklist-reader";
import {ClassChecklistHistoryReader} from "./class-checklist-history-reader";
import type {ChecklistPhotoBinding} from "./private-opening-photo";

type Scope=Readonly<{subjectType:"CLASS";centerId:string;openingReceiptId:string}>;
type PhotoAdmission=Readonly<{kind:"LEGACY"}>|Readonly<{kind:"CHECKLIST";binding:ChecklistPhotoBinding}>;
export class ClassChecklistMediaPolicy{
 constructor(private readonly db:D1Database){}
 private valid(scope:Scope){
  if(scope.subjectType!=="CLASS"||![scope.centerId,scope.openingReceiptId].every(isCanonicalId))
   throw new Error("CHECKLIST_MEDIA_SCOPE_DENIED");
 }
 async requireLegacyAppend(scope:Scope):Promise<void>{
  this.valid(scope);
  const original=await new OriginalClassChecklistReader(this.db).readAdmitted(scope.centerId,scope.openingReceiptId);
  if(original?.kind!=="LEGACY")throw new Error("CHECKLIST_ITEM_BOUND_APPEND_REQUIRED");
 }
 async photoAdmitted(scope:Scope,assetId:string):Promise<PhotoAdmission|null>{
  this.valid(scope);
  if(!isCanonicalId(assetId))return null;
  const history=await new ClassChecklistHistoryReader(this.db).readAdmitted(scope.centerId,scope.openingReceiptId);
  if(!history)return null;
  if(history.kind==="LEGACY"){
   const row=await this.db.prepare("SELECT private_asset_id FROM delivery_opening_evidence_photos WHERE subject_type='CLASS' AND center_id=? AND opening_receipt_id=? AND private_asset_id=?").bind(scope.centerId,scope.openingReceiptId,assetId).first<{private_asset_id:string}>();
   return row?.private_asset_id===assetId?Object.freeze({kind:"LEGACY"}):null;
  }
  const matches=history.history.flatMap(e=>e.kind==="SUBMISSION"?e.items.filter(i=>i.privateAssetId===assetId):[]);
  if(matches.length===0)return null;
  const item=matches[0];
  if(matches.length!==1||!item)throw new Error("CHECKLIST_MEDIA_BINDING_CONFLICT");
  return Object.freeze({kind:"CHECKLIST",binding:Object.freeze({occurrenceKey:history.original.runningClassId+":"+history.original.localDate,itemId:item.itemId,itemVersion:item.itemVersion})});
 }
}
