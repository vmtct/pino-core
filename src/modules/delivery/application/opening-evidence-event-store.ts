import {createCanonicalId,isCanonicalId} from "../../../platform/ids/canonical-id";
import {canonicalInstant} from "../domain/occurrence";
import {verifyPrivateOpeningPhoto,type OpeningPhotoStorageRecord} from "./private-opening-photo";

export type EvidenceScope=Readonly<{subjectType:"CLASS"|"RECEPTION";openingReceiptId:string;centerId:string}>;
type AdmittedActor=Readonly<{staffId:string;effectiveCenterId:string}>;
type ReviewActor=Readonly<{staffId:string|null;userId?:string;effectiveCenterId:string}>;
type Attachment={photo_receipt_id:string;private_asset_id:string;bucket_identity:string;object_key:string;mime_type:string;byte_size:number;etag:string;object_version:string;sha256:string};
type Content={sha256:string;mimeType:string;byteSize:number};
const attachment=(p:OpeningPhotoStorageRecord):Attachment=>({photo_receipt_id:p.receipt.receiptId,private_asset_id:p.receipt.privateAssetId,bucket_identity:p.bucketIdentity,object_key:p.objectKey,mime_type:p.mimeType,byte_size:p.byteSize,etag:p.etag,object_version:p.version,sha256:p.checksumSha256});
const attachments=(r:EventRow)=>JSON.parse(r.additional_photos_json) as Attachment[];
const contentMatch=(a:Attachment,c:Content)=>a.sha256===c.sha256&&a.mime_type===c.mimeType&&a.byte_size===c.byteSize;
type EventRow={
  event_id:string;version:number;request_key:string|null;kind:"SUBMISSION"|"REVIEW";round_id:string;
  actor_staff_id:string|null;actor_user_id:string|null;occurred_at:string;additional_photos_json:string;submission_note:string;photo_receipt_id:string|null;private_asset_id:string|null;
  bucket_identity:string|null;object_key:string|null;mime_type:string|null;byte_size:number|null;
  etag:string|null;object_version:string|null;sha256:string|null;verdict:"APPROVED"|"REJECTED"|null;reason:string|null;
};
export type EvidenceHistoryItem=Readonly<Pick<EventRow,"event_id"|"version"|"kind"|"round_id"|"actor_staff_id"|"actor_user_id"|"occurred_at"|"private_asset_id"|"verdict"|"reason"> & {private_asset_ids:readonly string[];submission_note:string}>;
type WriteRequest=Readonly<{expectedVersion:number;requestKey:string;occurredAt:string}>;
type AppendRequest=WriteRequest & Readonly<{photo:OpeningPhotoStorageRecord;additionalPhotos?:readonly OpeningPhotoStorageRecord[];note?:string}>;
type ReviewRequest=WriteRequest & Readonly<{roundId:string;verdict:"APPROVED"|"REJECTED";reason?:string}>;
export type EvidenceSaveResult=Readonly<{outcome:"CREATED"|"REPLAYED";event:EvidenceHistoryItem}>;
const scopeSql="subject_type=? AND opening_receipt_id=? AND center_id=?";
const safeVersion=(version:number)=>Number.isSafeInteger(version)&&version>=0&&version<Number.MAX_SAFE_INTEGER;
const project=(r:EventRow):EvidenceHistoryItem=>Object.freeze({
  event_id:r.event_id,version:r.version,kind:r.kind,round_id:r.round_id,actor_staff_id:r.actor_staff_id,actor_user_id:r.actor_user_id,
  occurred_at:r.occurred_at,private_asset_id:r.private_asset_id,verdict:r.verdict,reason:r.reason,private_asset_ids:Object.freeze(r.private_asset_id?[r.private_asset_id,...attachments(r).map(a=>a.private_asset_id)]:[]),submission_note:r.submission_note,
});

/** Server-only persistence. Caller must resolve an authenticated actor and
 * authorize scope/operation; this repository cannot grant a role.
 * Public responses exclude bucket metadata and raw object keys.
 */
export class OpeningEvidenceEventStore {
  constructor(private readonly db:D1Database,private readonly bucket:Pick<R2Bucket,"head">|null,
    private readonly bucketIdentity:string|null){}
  private args(scope:EvidenceScope,actor:ReviewActor){
    if(!["CLASS","RECEPTION"].includes(scope.subjectType) ||
              ![scope.centerId,scope.openingReceiptId].every(isCanonicalId)||
       (actor.staffId!==null&&!isCanonicalId(actor.staffId))||
       (actor.userId!==undefined&&!isCanonicalId(actor.userId))||
       (actor.staffId===null&&!actor.userId)||
       actor.effectiveCenterId!==scope.centerId)throw new Error("EVIDENCE_SCOPE_DENIED");
    return [scope.subjectType,scope.openingReceiptId,scope.centerId];
  }
  private validate(req:WriteRequest){
    if(!safeVersion(req.expectedVersion)||!isCanonicalId(req.requestKey))throw new TypeError("INVALID_EVIDENCE_REQUEST");
    canonicalInstant(req.occurredAt);
  }
  private async replay(args:string[],actor:ReviewActor,req:WriteRequest,match:(r:EventRow)=>boolean):Promise<EvidenceSaveResult|null>{
    const row=await this.db.prepare("SELECT * FROM delivery_opening_evidence_timeline WHERE "+scopeSql+" AND request_key=?")
      .bind(...args,req.requestKey).first<EventRow>();
    if(!row)return null;
    if(row.actor_staff_id!==actor.staffId||row.actor_user_id!==(actor.userId??null)||row.version!==req.expectedVersion+1||!match(row))throw new Error("EVIDENCE_IDEMPOTENCY_CONFLICT");
    return Object.freeze({outcome:"REPLAYED",event:project(row)});
  }
  async subjectExistsAdmitted(scope:EvidenceScope,actor:AdmittedActor):Promise<boolean>{
    this.args(scope,actor);
    const table=scope.subjectType==="CLASS"?"delivery_class_opening_receipts":"workforce_reception_ready_receipts";
    return Boolean(await this.db.prepare("SELECT 1 present FROM "+table+" WHERE receipt_id=? AND center_id=?").bind(scope.openingReceiptId,scope.centerId).first());
  }
  async replaySubmissionAdmitted(scope:EvidenceScope,actor:AdmittedActor,req:WriteRequest,
    content:Readonly<Content & {additional?:readonly Content[];note?:string}>):Promise<EvidenceSaveResult|null>{
    const args=this.args(scope,actor);
    this.validate(req);
    return this.replay(args,actor,req,row=>row.kind==="SUBMISSION"&&row.sha256===content.sha256&&
      row.mime_type===content.mimeType&&row.byte_size===content.byteSize&&row.submission_note===(content.note??"")&&attachments(row).length===(content.additional?.length??0)&&attachments(row).every((a,i)=>contentMatch(a,content.additional![i]!)));
  }
  async photoRecordAdmitted(scope:EvidenceScope,actor:AdmittedActor,assetId:string):Promise<OpeningPhotoStorageRecord|null>{
    this.args(scope,actor);
    return this.photoRecordForAuthorizedCenter(scope,assetId);
  }
  /** Internal BO read after actual selected-Center permission admission; no
   * invented Staff ID for a Founder with no Staff linkage. */
  async photoRecordForAuthorizedCenter(scope:EvidenceScope,assetId:string):Promise<OpeningPhotoStorageRecord|null>{
    if(!["CLASS","RECEPTION"].includes(scope.subjectType)||![scope.centerId,scope.openingReceiptId].every(isCanonicalId))return null;
    const args=[scope.subjectType,scope.openingReceiptId,scope.centerId];
    if(!isCanonicalId(assetId))return null;
    const row=await this.db.prepare("SELECT * FROM delivery_opening_evidence_photos WHERE "+scopeSql+
      " AND private_asset_id=?").bind(...args,assetId).first<EventRow>();
    if(!row?.actor_staff_id||!row.photo_receipt_id||!row.private_asset_id||!row.bucket_identity||!row.object_key||
      !row.mime_type||!row.byte_size||!row.etag||!row.object_version||!row.sha256)return null;
    return Object.freeze({
      receipt:Object.freeze({kind:"OPENING_PHOTO_CONFIRMED",source:"PRIVATE_MEDIA_REPOSITORY",
        receiptId:row.photo_receipt_id,firstOpeningReceiptId:scope.openingReceiptId,centerId:scope.centerId,
        submittedByStaffId:row.actor_staff_id,privateAssetId:row.private_asset_id,submittedAt:row.occurred_at}),
      bucketIdentity:row.bucket_identity,objectKey:row.object_key,mimeType:row.mime_type,byteSize:row.byte_size,
      etag:row.etag,version:row.object_version,checksumSha256:row.sha256,
    });
  }
  async historyAdmitted(scope:EvidenceScope,actor:AdmittedActor):Promise<readonly EvidenceHistoryItem[]>{
    const args=this.args(scope,actor);
    const rows=await this.db.prepare("SELECT * FROM delivery_opening_evidence_timeline WHERE "+scopeSql+" ORDER BY version")
      .bind(...args).all<EventRow>();
    if(!rows.success)throw new Error("EVIDENCE_HISTORY_READ_FAILED");
    return Object.freeze(rows.results.map(project));
  }
  async appendAdmitted(scope:EvidenceScope,actor:AdmittedActor,req:AppendRequest):Promise<EvidenceSaveResult|null>{
    const args=this.args(scope,actor);
    this.validate(req);
        const p=req.photo,r=p.receipt,extra=req.additionalPhotos??[],note=(req.note??"").trim();
    if(extra.length>9||note.length>1000||[p,...extra].reduce((sum,v)=>sum+v.byteSize,0)>10485760)throw new TypeError("INVALID_EVIDENCE_ATTACHMENTS");
    const manifest=JSON.stringify(extra.map(attachment));
    const match=(row:EventRow)=>row.kind==="SUBMISSION"&&row.photo_receipt_id===r.receiptId&&
      row.private_asset_id===r.privateAssetId&&row.bucket_identity===p.bucketIdentity&&row.object_key===p.objectKey&&
      row.mime_type===p.mimeType&&row.byte_size===p.byteSize&&row.etag===p.etag&&row.object_version===p.version&&row.sha256===p.checksumSha256&&row.additional_photos_json===manifest&&row.submission_note===note;
    if(r.submittedAt!==req.occurredAt)return null;
        for(const item of [p,...extra]){
      if(item.receipt.submittedAt!==req.occurredAt||!await verifyPrivateOpeningPhoto(item,{centerId:scope.centerId,openingReceiptId:scope.openingReceiptId,staffId:actor.staffId},this.bucket,this.bucketIdentity))return null;
    }
    const prior=await this.replay(args,actor,req,match);
    if(prior)return prior;
    const id=createCanonicalId();
    return this.write(scope,actor,req,id,id,"SUBMISSION",[r.receiptId,r.privateAssetId,p.bucketIdentity,p.objectKey,p.mimeType,p.byteSize,p.etag,p.version,p.checksumSha256,null,null,manifest,note],match);
  }
  async reviewAdmitted(scope:EvidenceScope,actor:ReviewActor,req:ReviewRequest):Promise<EvidenceSaveResult|null>{
    const args=this.args(scope,actor);
    this.validate(req);
    const reason=(req.reason??"").trim();
    if(!isCanonicalId(req.roundId)||!["APPROVED","REJECTED"].includes(req.verdict)||reason.length>1000||
      (req.verdict==="REJECTED"&&reason.length<8))throw new TypeError("INVALID_EVIDENCE_REVIEW");
    const match=(row:EventRow)=>row.kind==="REVIEW"&&row.round_id===req.roundId&&row.verdict===req.verdict&&row.reason===reason;
    const prior=await this.replay(args,actor,req,match);
    if(prior)return prior;
    return this.write(scope,actor,req,createCanonicalId(),req.roundId,"REVIEW",[null,null,null,null,null,null,null,null,null,req.verdict,reason,"[]",""],match);
  }
  private async write(scope:EvidenceScope,actor:ReviewActor,req:WriteRequest,id:string,roundId:string,
    kind:"SUBMISSION"|"REVIEW",payload:readonly (string|number|null)[],match:(r:EventRow)=>boolean):Promise<EvidenceSaveResult|null>{
    const args=this.args(scope,actor);
    const parent=scope.subjectType==="CLASS"?"delivery_class_opening_receipts":"workforce_reception_ready_receipts";
    const statement=this.db.prepare(`
      INSERT INTO delivery_opening_evidence_events(event_id,subject_type,opening_receipt_id,class_receipt_id,reception_receipt_id,
        center_id,version,request_key,kind,round_id,actor_staff_id,occurred_at,actor_user_id,
        photo_receipt_id,private_asset_id,bucket_identity,object_key,mime_type,byte_size,etag,object_version,sha256,verdict,reason,additional_photos_json,submission_note)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?
      WHERE EXISTS(SELECT 1 FROM ${parent} p WHERE p.receipt_id=? AND p.center_id=? AND p.opened_at<=?)
        AND COALESCE((SELECT MAX(version) FROM delivery_opening_evidence_timeline WHERE ${scopeSql}),0)=?
        AND NOT EXISTS(SELECT 1 FROM delivery_opening_evidence_timeline WHERE ${scopeSql} AND request_key=?)
        AND NOT EXISTS(SELECT 1 FROM delivery_opening_evidence_timeline WHERE ${scopeSql} AND occurred_at>?)
        AND (? IS NULL OR EXISTS(SELECT 1 FROM access_users u WHERE u.id=? AND u.status='active' AND u.staff_member_id IS ?))
        AND (?='SUBMISSION' OR EXISTS(SELECT 1 FROM delivery_opening_evidence_timeline WHERE ${scopeSql}
          AND version=? AND kind='SUBMISSION' AND round_id=? AND actor_staff_id IS NOT ?))
    `).bind(id,scope.subjectType,scope.openingReceiptId,scope.subjectType==="CLASS"?scope.openingReceiptId:null,
      scope.subjectType==="RECEPTION"?scope.openingReceiptId:null,scope.centerId,req.expectedVersion+1,req.requestKey,kind,
      roundId,actor.staffId,req.occurredAt,actor.userId??null,...payload,scope.openingReceiptId,scope.centerId,req.occurredAt,
      ...args,req.expectedVersion,...args,req.requestKey,...args,req.occurredAt,actor.userId??null,actor.userId??null,actor.staffId,kind,...args,req.expectedVersion,roundId,actor.staffId);
    const read=this.db.prepare("SELECT * FROM delivery_opening_evidence_timeline WHERE "+scopeSql+" AND request_key=?").bind(...args,req.requestKey);
    const [written,readback]=await this.db.batch<EventRow>([statement,read]);
    if(!written?.success||!readback?.success||![0,1].includes(written.meta.changes))throw new Error("EVIDENCE_PERSISTENCE_FAILED");
    if(!written.meta.changes&&!readback.results.length)return null;
    const row=readback.results[0];
    if(readback.results.length!==1||!row||row.actor_staff_id!==actor.staffId||row.actor_user_id!==(actor.userId??null)||row.version!==req.expectedVersion+1||
       !match(row)||(written.meta.changes===1&&row.event_id!==id))throw new Error("EVIDENCE_IDEMPOTENCY_CONFLICT");
    return Object.freeze({outcome:written.meta.changes===1?"CREATED":"REPLAYED",event:project(row)});
  }
}
