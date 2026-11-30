/** PAP-2439 / PAP-761, Epic PAP-759.
 * Pure Core domain policy for the canonical class-opening transaction.
 * Repository inputs (catalog revisions, assignment, occurrence and verified private
 * photo receipts) MUST be loaded under real authorization. This module neither
 * authorizes a principal, proves R2 bytes, nor creates an OPEN receipt.
 */
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import {canonicalLocalDate} from "./calendar-exclusion";
import {canonicalInstant,type ProjectedOccurrence} from "./occurrence";
import type {PrivateOpeningPhotoReceipt} from "./opening-evidence-contract";

export type ChecklistMode="CHECK"|"CHECK_PHOTO";
export type ChecklistStatus="DRAFT"|"PUBLISHED"|"RETIRED";
export type ChecklistItemRevision=Readonly<{
  itemId:string;version:number;label:string;mode:ChecklistMode;status:ChecklistStatus;
}>;
export type ChecklistAssignment=Readonly<{
  centerId:string;runningClassId:string;version:number;itemIds:readonly string[];
}>;
export type ChecklistRequirement=Readonly<{
  itemId:string;itemVersion:number;label:string;mode:ChecklistMode;
}>;
export type ChecklistOccurrence=Pick<ProjectedOccurrence,"status"|"centerId"|"runningClassId"|"localDate"|"occurrenceKey"|"runningClassVersion">;
export type ChecklistSnapshot=Readonly<{
  centerId:string;runningClassId:string;localDate:string;occurrenceKey:string;
  runningClassVersion:number;assignmentVersion:number;
  requirements:readonly ChecklistRequirement[];fingerprint:string;
}>;
/** Only IDs and answers are accepted from the command; photo records come from the verified repository. */
export type ChecklistAnswerInput=Readonly<{itemId:string;checked:boolean;photoReceiptId?:string}>;
export type VerifiedChecklistPhoto=Readonly<{itemId:string;receipt:PrivateOpeningPhotoReceipt}>;
export type ChecklistSubmission=Readonly<{
  openingReceiptId:string;staffId:string;openedAt:string;snapshot:ChecklistSnapshot;
  answers:readonly Readonly<{itemId:string;itemVersion:number;checked:true;photo:PrivateOpeningPhotoReceipt|null}>[];
}>;

export class OpeningChecklistError extends Error {
  constructor(public readonly code:string){super(code);this.name="OpeningChecklistError";}
}
function requireValue(value:unknown,code:string):asserts value{if(!value)throw new OpeningChecklistError(code);}
function version(value:number,allowZero=false){return Number.isSafeInteger(value)&&value>=(allowZero?0:1);}
function validMode(value:unknown):value is ChecklistMode{return value==="CHECK"||value==="CHECK_PHOTO";}
function validStatus(value:unknown):value is ChecklistStatus{return value==="DRAFT"||value==="PUBLISHED"||value==="RETIRED";}
function labelValue(value:string):string{
  requireValue(typeof value==="string","INVALID_ITEM_LABEL");
  const label=value.trim();requireValue(label.length>0&&label.length<=200,"INVALID_ITEM_LABEL");return label;
}
function validateItem(row:ChecklistItemRevision){
  requireValue(isCanonicalId(row.itemId)&&version(row.version)&&validMode(row.mode)&&validStatus(row.status),"INVALID_CATALOG_REVISION");
  requireValue(labelValue(row.label)===row.label,"INVALID_CATALOG_REVISION");
}
function catalogById(catalog:readonly ChecklistItemRevision[]){
  const rows=new Map<string,ChecklistItemRevision>();
  for(const row of catalog){validateItem(row);requireValue(!rows.has(row.itemId),"AMBIGUOUS_CATALOG_REVISION");rows.set(row.itemId,row);}
  return rows;
}
function validateAssignment(row:ChecklistAssignment){
  requireValue(isCanonicalId(row.centerId)&&isCanonicalId(row.runningClassId)&&version(row.version,true),"INVALID_ASSIGNMENT");
  requireValue(row.version!==0||row.itemIds.length===0,"INVALID_ASSIGNMENT");
  requireValue(row.itemIds.every(isCanonicalId)&&new Set(row.itemIds).size===row.itemIds.length,"INVALID_ASSIGNMENT_ITEMS");
}

/** Caller persists the new immutable revision with CAS against the old head. */
export function nextChecklistRevision(prior:ChecklistItemRevision|null,input:Omit<ChecklistItemRevision,"version">,expectedVersion:number):ChecklistItemRevision{
  requireValue(isCanonicalId(input.itemId)&&validMode(input.mode)&&validStatus(input.status),"INVALID_ITEM");
  const label=labelValue(input.label);
  if(prior){
    validateItem(prior);
    requireValue(prior.itemId===input.itemId,"WRONG_ITEM");
    requireValue(prior.version===expectedVersion,"STALE_ITEM");
    requireValue(prior.status!=="RETIRED","RETIRED_ITEM");
    requireValue(prior.status!=="PUBLISHED"||input.status!=="DRAFT","INVALID_ITEM_LIFECYCLE");
  }else{
    requireValue(expectedVersion===0,"STALE_ITEM");
    requireValue(input.status!=="RETIRED","INVALID_ITEM_LIFECYCLE");
  }
  requireValue(version(expectedVersion+1),"INVALID_ITEM_VERSION");
  return Object.freeze({itemId:input.itemId,label,mode:input.mode,status:input.status,version:expectedVersion+1});
}

/** New selections must be published. Previously assigned retired items may remain in
 * the list until removed but are never requirements for a future opening. */
export function replaceChecklistAssignment(prior:ChecklistAssignment,expectedVersion:number,itemIds:readonly string[],catalog:readonly ChecklistItemRevision[]):ChecklistAssignment{
  validateAssignment(prior);requireValue(prior.version===expectedVersion,"STALE_ASSIGNMENT");
  requireValue(version(prior.version+1),"INVALID_ASSIGNMENT_VERSION");
  requireValue(itemIds.every(isCanonicalId)&&new Set(itemIds).size===itemIds.length,"DUPLICATE_OR_INVALID_ITEM");
  const rows=catalogById(catalog);
  for(const id of itemIds){
    const row=rows.get(id);
    requireValue(row&&(row.status==="PUBLISHED"||(row.status==="RETIRED"&&prior.itemIds.includes(id))),"UNAVAILABLE_ITEM");
  }
  requireValue(itemIds.filter(id=>rows.get(id)?.status==="PUBLISHED"&&rows.get(id)?.mode==="CHECK_PHOTO").length<=10,"CHECKLIST_PHOTO_CAPACITY_EXCEEDED");
  return Object.freeze({...prior,version:prior.version+1,itemIds:Object.freeze([...itemIds])});
}

function fingerprintFor(s:Omit<ChecklistSnapshot,"fingerprint">):string{
  // Canonical ordered serialization, not a credential or a client-supplied authority.
  return JSON.stringify([s.centerId,s.runningClassId,s.localDate,s.runningClassVersion,s.assignmentVersion,
    s.requirements.map(r=>[r.itemId,r.itemVersion,r.label,r.mode])]);
}

/** Resolve current applicable requirements only for an actual projected occurrence.
 * Null/absent data must be resolved by the repository as a verified empty assignment,
 * version zero. Never interpret a failed read as an empty checklist. */
export function resolveChecklistSnapshot(occurrence:ChecklistOccurrence,assignment:ChecklistAssignment,catalog:readonly ChecklistItemRevision[]):ChecklistSnapshot{
  validateAssignment(assignment);
  requireValue(occurrence.status==="PROJECTED"&&isCanonicalId(occurrence.centerId)&&isCanonicalId(occurrence.runningClassId)&&
    version(occurrence.runningClassVersion)&&occurrence.occurrenceKey===occurrence.runningClassId+":"+occurrence.localDate,"INVALID_OCCURRENCE");
  canonicalLocalDate(occurrence.localDate);
  requireValue(assignment.centerId===occurrence.centerId&&assignment.runningClassId===occurrence.runningClassId,"ASSIGNMENT_SCOPE_MISMATCH");
  const rows=catalogById(catalog),requirements:ChecklistRequirement[]=[];
  for(const id of assignment.itemIds){
    const row=rows.get(id);requireValue(row,"MISSING_CATALOG_REVISION");
    requireValue(row.status!=="DRAFT","DRAFT_ASSIGNED");
    if(row.status==="PUBLISHED")requirements.push(Object.freeze({itemId:id,itemVersion:row.version,label:row.label,mode:row.mode}));
  }
  requireValue(requirements.filter(r=>r.mode==="CHECK_PHOTO").length<=10,"CHECKLIST_PHOTO_CAPACITY_EXCEEDED");
  const snapshot={centerId:occurrence.centerId,runningClassId:occurrence.runningClassId,localDate:occurrence.localDate,
    occurrenceKey:occurrence.occurrenceKey,runningClassVersion:occurrence.runningClassVersion,assignmentVersion:assignment.version,
    requirements:Object.freeze(requirements)};
  return Object.freeze({...snapshot,fingerprint:fingerprintFor(snapshot)});
}

/** Validate a new submission against the freshly resolved trusted snapshot. The
 * persistence layer must compare the same versions atomically with the OPEN write.
 * An existing receipt must be returned via the authorized replay path, not revalidated
 * against new configuration. Bypass never invokes this operation. */
export function validateChecklistSubmission(snapshot:ChecklistSnapshot,scope:Readonly<{openingReceiptId:string;staffId:string;openedAt:string}>,
  input:Readonly<{fingerprint:string;answers:readonly ChecklistAnswerInput[]}>,verifiedPhotos:readonly VerifiedChecklistPhoto[]):ChecklistSubmission{
  requireValue(isCanonicalId(scope.openingReceiptId)&&isCanonicalId(scope.staffId),"INVALID_OPENING_SCOPE");
  canonicalInstant(scope.openedAt,"openedAt");
  requireValue(input.fingerprint===snapshot.fingerprint&&snapshot.fingerprint===fingerprintFor(snapshot),"STALE_REQUIREMENTS");
  requireValue(input.answers.length===snapshot.requirements.length&&new Set(input.answers.map(a=>a.itemId)).size===input.answers.length,"INCOMPLETE_OR_DUPLICATE_ANSWERS");
  const answersById=new Map(input.answers.map(a=>[a.itemId,a])),photosByItem=new Map<string,PrivateOpeningPhotoReceipt>();
  const photoReceipts=new Set<string>(),assets=new Set<string>();
  for(const {itemId,receipt:r} of verifiedPhotos){
    requireValue(isCanonicalId(itemId)&&!photosByItem.has(itemId),"DUPLICATE_ITEM_PHOTO");
    requireValue(r.kind==="OPENING_PHOTO_CONFIRMED"&&r.source==="PRIVATE_MEDIA_REPOSITORY"&&
      r.centerId===snapshot.centerId&&r.firstOpeningReceiptId===scope.openingReceiptId&&r.submittedByStaffId===scope.staffId&&
      isCanonicalId(r.receiptId)&&isCanonicalId(r.privateAssetId),"PHOTO_SCOPE_MISMATCH");
    canonicalInstant(r.submittedAt,"submittedAt");
    requireValue(r.submittedAt<=scope.openedAt,"PHOTO_AFTER_OPENING");
    requireValue(!photoReceipts.has(r.receiptId)&&!assets.has(r.privateAssetId),"DUPLICATE_PHOTO");
    photoReceipts.add(r.receiptId);assets.add(r.privateAssetId);photosByItem.set(itemId,Object.freeze({...r}));
  }
  let used=0;
  const answers=snapshot.requirements.map(item=>{
    const answer=answersById.get(item.itemId);requireValue(answer?.checked===true,"UNCHECKED_OR_FOREIGN_ITEM");
    const photo=photosByItem.get(item.itemId);
    if(item.mode==="CHECK_PHOTO"){
      requireValue(photo&&answer.photoReceiptId===photo.receiptId,"REQUIRED_ITEM_PHOTO");
      used++;
    }else requireValue(!photo&&answer.photoReceiptId===undefined,"UNEXPECTED_ITEM_PHOTO");
    return Object.freeze({itemId:item.itemId,itemVersion:item.itemVersion,checked:true as const,photo:photo??null});
  });
  requireValue(used===photosByItem.size,"UNEXPECTED_ITEM_PHOTO");
  return Object.freeze({...scope,snapshot,answers:Object.freeze(answers)});
}
