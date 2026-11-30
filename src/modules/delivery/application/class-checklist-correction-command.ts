/** PAP-761 / PAP-2439: unmounted correction command over the same immutable evidence ledger.
 * The transport must inject actual operation-specific APPEND authorization.
 * R2 orphans from failed/racing requests remain unbound; no OPEN is created here. */
import type {AccessPrincipal} from "../../access-control/domain/types";
import {createCanonicalId,isCanonicalId} from "../../../platform/ids/canonical-id";
import {canonicalInstant} from "../domain/occurrence";
import {OriginalClassChecklistReader} from "./original-class-checklist-reader";
import {planCorrectionPhotos,mapVerifiedCorrectionPhotos,type PlannedCorrectionPhoto,type CorrectionPhotoMapping} from "./class-checklist-correction-media";
import {putAdmittedOpeningPhoto,type OpeningPhotoUpload} from "./private-opening-photo-producer";
import {verifyPrivateOpeningPhoto,type OpeningPhotoStorageRecord} from "./private-opening-photo";
type Scope=Readonly<{subjectType:"CLASS";openingReceiptId:string;centerId:string}>;
type Admission=Readonly<{staffId:string;effectiveCenterId:string}>;
type Request=Readonly<{expectedVersion:number;requestKey:string;note?:string;photos:readonly Readonly<{itemId:string;itemVersion:number;upload:OpeningPhotoUpload}>[]}>;
type Content={mime_type:string;byte_size:number;sha256:string};
type Attachment=Content&{photo_receipt_id:string;private_asset_id:string;bucket_identity:string;object_key:string;etag:string;object_version:string};
type Row=Attachment&{event_id:string;subject_type:string;opening_receipt_id:string;center_id:string;version:number;request_key:string;kind:string;round_id:string;actor_staff_id:string;actor_user_id:string|null;occurred_at:string;submission_note:string;additional_photos_json:string;checklist_correction_json:string};
const attachment=(p:OpeningPhotoStorageRecord):Attachment=>({photo_receipt_id:p.receipt.receiptId,private_asset_id:p.receipt.privateAssetId,bucket_identity:p.bucketIdentity,object_key:p.objectKey,mime_type:p.mimeType,byte_size:p.byteSize,etag:p.etag,object_version:p.version,sha256:p.checksumSha256});
const digest=async(bytes:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",Uint8Array.from(bytes))),b=>b.toString(16).padStart(2,"0")).join("");
const conflict=()=>new Error("CHECKLIST_CORRECTION_IDEMPOTENCY_CONFLICT");
export class ClassChecklistCorrectionCommand{
 constructor(private readonly authorize:(principal:AccessPrincipal,scope:Scope,operation:"APPEND")=>Promise<Admission>,
 private readonly db:D1Database,private readonly bucket:Pick<R2Bucket,"put"|"head">|null,
 private readonly bucketIdentity:string|null,private readonly clock:()=>Date=()=>new Date()){}
 private async admit(principal:AccessPrincipal,scope:Scope){
  const a=await this.authorize(principal,scope,"APPEND");
  if(!a||a.staffId!==principal.staffMemberId||a.effectiveCenterId!==scope.centerId||scope.subjectType!=="CLASS"||
    ![a.staffId,scope.centerId,scope.openingReceiptId].every(isCanonicalId))throw new Error("EVIDENCE_ADMISSION_DENIED");
  return Object.freeze({...a});
 }
 private read(scope:Scope,key:string){
  return this.db.prepare("SELECT * FROM delivery_opening_evidence_events WHERE subject_type='CLASS' AND opening_receipt_id=? AND center_id=? AND request_key=?").bind(scope.openingReceiptId,scope.centerId,key);
 }
 private result(row:Row,scope:Scope,actor:Admission,req:Request,note:string,plan:readonly PlannedCorrectionPhoto[],content:readonly Content[],outcome:"CREATED"|"REPLAYED"){
  if(row.kind!=="SUBMISSION"||row.subject_type!=="CLASS"||row.opening_receipt_id!==scope.openingReceiptId||row.center_id!==scope.centerId||
    row.request_key!==req.requestKey||row.actor_staff_id!==actor.staffId||row.actor_user_id!==null||row.version!==req.expectedVersion+1||
    row.event_id!==row.round_id||!isCanonicalId(row.event_id)||row.submission_note!==note)throw conflict();
  canonicalInstant(row.occurred_at);
  const extra=JSON.parse(row.additional_photos_json) as Attachment[],mapping=JSON.parse(row.checklist_correction_json) as CorrectionPhotoMapping[];
  const records=[row,...extra];
  if(!Array.isArray(extra)||!Array.isArray(mapping)||records.length!==plan.length||mapping.length!==plan.length)throw conflict();
  const ids=new Set<string>(),assets=new Set<string>();
  const mapped=mapping.map((m,i)=>{
   const p=plan[i],r=records[i],c=content[i];
   if(!p||!r||!c||m.itemId!==p.binding.itemId||m.itemVersion!==p.binding.itemVersion||
    m.photoReceiptId!==r.photo_receipt_id||m.privateAssetId!==r.private_asset_id||!isCanonicalId(m.photoReceiptId)||!isCanonicalId(m.privateAssetId)||
    ids.has(m.photoReceiptId)||assets.has(m.privateAssetId)||c.mime_type!==r.mime_type||c.byte_size!==r.byte_size||c.sha256!==r.sha256)throw conflict();
   ids.add(m.photoReceiptId);assets.add(m.privateAssetId);
   return Object.freeze({itemId:m.itemId,itemVersion:m.itemVersion,privateAssetId:m.privateAssetId});
  });
  return Object.freeze({outcome,event:Object.freeze({eventId:row.event_id,roundId:row.round_id,version:row.version,occurredAt:row.occurred_at,staffId:row.actor_staff_id,note,items:Object.freeze(mapped)})});
 }
 async append(principal:AccessPrincipal,scope:Scope,req:Request){
  const actor=await this.admit(principal,scope);
  if(!Number.isSafeInteger(req.expectedVersion)||req.expectedVersion<1||req.expectedVersion>=Number.MAX_SAFE_INTEGER||!isCanonicalId(req.requestKey))throw new TypeError("INVALID_EVIDENCE_REQUEST");
  const note=(req.note??"").trim();
  if(note.length>1000)return null;
  const snapshot=await new OriginalClassChecklistReader(this.db).readAdmitted(scope.centerId,scope.openingReceiptId);
  if(snapshot?.kind!=="CHECKLIST")return null;
  const bound={centerId:scope.centerId,openingReceiptId:scope.openingReceiptId,staffId:actor.staffId};
  const plan=planCorrectionPhotos(snapshot,bound,req.photos);
  const content=await Promise.all(plan.map(async p=>({mime_type:p.upload.mimeType,byte_size:p.upload.bytes.length,sha256:await digest(p.upload.bytes)})));
  const prior=await this.read(scope,req.requestKey).first<Row>();
  if(prior){await this.admit(principal,scope);return this.result(prior,scope,actor,req,note,plan,content,"REPLAYED");}
  const latest=await this.db.prepare("SELECT MAX(version) version FROM delivery_opening_evidence_timeline WHERE subject_type='CLASS' AND opening_receipt_id=? AND center_id=?").bind(scope.openingReceiptId,scope.centerId).first<{version:number|null}>();
  if(latest?.version!==req.expectedVersion||!this.bucket||!this.bucketIdentity?.trim())return null;
  const occurredAt=this.clock().toISOString(),proofs:{binding:PlannedCorrectionPhoto["binding"];record:OpeningPhotoStorageRecord}[]=[];
  for(const p of plan){
   const record=await putAdmittedOpeningPhoto({...bound,photoReceiptId:createCanonicalId(),privateAssetId:createCanonicalId(),checklistBinding:p.binding},p.upload,this.bucket,this.bucketIdentity,()=>new Date(occurredAt));
   if(!record)return null;
   proofs.push({binding:p.binding,record});
  }
  for(const p of proofs)if(!await verifyPrivateOpeningPhoto(p.record,{...bound,checklistBinding:p.binding},this.bucket,this.bucketIdentity))return null;
  const mapping=mapVerifiedCorrectionPhotos(snapshot,bound,occurredAt,plan,proofs);
  const [first,...extra]=proofs.map(p=>attachment(p.record));
  if(!first)throw new Error("CHECKLIST_CORRECTION_PROOF_MISSING");
  await this.admit(principal,scope);
  const eventId=createCanonicalId();
  const statement=this.db.prepare(
   "INSERT INTO delivery_opening_evidence_events(event_id,subject_type,opening_receipt_id,class_receipt_id,reception_receipt_id,center_id,version,request_key,kind,round_id,actor_staff_id,occurred_at,actor_user_id,photo_receipt_id,private_asset_id,bucket_identity,object_key,mime_type,byte_size,etag,object_version,sha256,verdict,reason,additional_photos_json,submission_note,checklist_correction_json) "+
   "SELECT ?,'CLASS',?,?,NULL,?,?,?,'SUBMISSION',?,?,?,NULL,?,?,?,?,?,?,?,?,?,NULL,NULL,?,?,? "+
   "WHERE EXISTS(SELECT 1 FROM delivery_class_checklist_snapshots s WHERE s.opening_receipt_id=? AND s.center_id=?) "+
   "AND EXISTS(SELECT 1 FROM workforce_staff_members s WHERE s.id=? AND s.status='active') "+
   "AND (SELECT MAX(version) FROM delivery_opening_evidence_timeline WHERE subject_type='CLASS' AND opening_receipt_id=? AND center_id=?)=? "+
   "AND NOT EXISTS(SELECT 1 FROM delivery_opening_evidence_events WHERE subject_type='CLASS' AND opening_receipt_id=? AND center_id=? AND request_key=?) "+
   "AND NOT EXISTS(SELECT 1 FROM delivery_opening_evidence_timeline WHERE subject_type='CLASS' AND opening_receipt_id=? AND center_id=? AND occurred_at>?)"
  ).bind(eventId,scope.openingReceiptId,scope.openingReceiptId,scope.centerId,req.expectedVersion+1,req.requestKey,eventId,actor.staffId,occurredAt,
   first.photo_receipt_id,first.private_asset_id,first.bucket_identity,first.object_key,first.mime_type,first.byte_size,first.etag,first.object_version,first.sha256,JSON.stringify(extra),note,JSON.stringify(mapping),
   scope.openingReceiptId,scope.centerId,actor.staffId,scope.openingReceiptId,scope.centerId,req.expectedVersion,
   scope.openingReceiptId,scope.centerId,req.requestKey,scope.openingReceiptId,scope.centerId,occurredAt);
  const [written,readback]=await this.db.batch<Row>([statement,this.read(scope,req.requestKey)]);
  if(!written?.success||!readback?.success||![0,1].includes(written.meta.changes))throw new Error("CHECKLIST_CORRECTION_PERSISTENCE_FAILED");
  if(!written.meta.changes&&!readback.results.length)return null;
  const row=readback.results[0];
  if(readback.results.length!==1||!row||(written.meta.changes===1&&row.event_id!==eventId))throw conflict();
  return this.result(row,scope,actor,req,note,plan,content,written.meta.changes===1?"CREATED":"REPLAYED");
 }
}
