import type {AccessPrincipal} from "../../access-control/domain/types";
import {createCanonicalId,isCanonicalId} from "../../../platform/ids/canonical-id";
import type {OpeningEvidenceEventStore,EvidenceScope} from "./opening-evidence-event-store";
import {putAdmittedOpeningPhoto,type OpeningPhotoUpload} from "./private-opening-photo-producer";
import {verifyPrivateOpeningPhoto,type ChecklistPhotoBinding} from "./private-opening-photo";

type Operation="READ"|"APPEND"|"REVIEW";
type Admission=Readonly<{staffId:string;effectiveCenterId:string}>;
type Request=Readonly<{expectedVersion:number;requestKey:string}>;
const maxBytes=2*1024*1024;
async function sha256(bytes:Uint8Array):Promise<string>{
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",Uint8Array.from(bytes))),
    b=>b.toString(16).padStart(2,"0")).join("");
}

/** Server composition. Admission is mandatory and operation-specific, never
 * inferred from roster access. Transport must supply trusted authorizer.
 * The only public-facing projection is a scoped history or private bytes;
 * no raw R2 key, signed bearer token or guessed Staff identity is returned.
 */
export class OpeningEvidenceCommand{
  constructor(
    private readonly authorize:(principal:AccessPrincipal,scope:EvidenceScope,operation:Operation)=>Promise<Admission>,
    private readonly store:OpeningEvidenceEventStore,
    private readonly bucket:Pick<R2Bucket,"put"|"head"|"get">|null,
    private readonly bucketIdentity:string|null,
    private readonly clock:()=>Date=()=>new Date(),
  ){}
  private async admit(principal:AccessPrincipal,scope:EvidenceScope,op:Operation):Promise<Admission>{
    const actor=await this.authorize(principal,scope,op);
    if(!actor||actor.staffId!==principal.staffMemberId||actor.effectiveCenterId!==scope.centerId||
       ![actor.staffId,scope.centerId,scope.openingReceiptId].every(isCanonicalId))throw new Error("EVIDENCE_ADMISSION_DENIED");
    return Object.freeze({...actor});
  }
  private valid(req:Request){
    if(!Number.isSafeInteger(req.expectedVersion)||req.expectedVersion<0||req.expectedVersion>=Number.MAX_SAFE_INTEGER||
      !isCanonicalId(req.requestKey))throw new TypeError("INVALID_EVIDENCE_REQUEST");
  }
  async history(principal:AccessPrincipal,scope:EvidenceScope){
    const actor=await this.admit(principal,scope,"READ");
    if(!await this.store.subjectExistsAdmitted(scope,actor))return null;
    return this.store.historyAdmitted(scope,actor);
  }
  async append(principal:AccessPrincipal,scope:EvidenceScope,req:Request&Readonly<{photo:OpeningPhotoUpload;additionalPhotos?:readonly OpeningPhotoUpload[];note?:string}>){
    const actor=await this.admit(principal,scope,"APPEND");
    this.valid(req);
    if(!await this.store.subjectExistsAdmitted(scope,actor)||!this.bucket||!this.bucketIdentity?.trim()||
            !(req.photo.bytes instanceof Uint8Array)||req.photo.bytes.length<1||req.photo.bytes.length>maxBytes)return null;
    const uploads=[req.photo,...(req.additionalPhotos??[])],note=(req.note??"").trim();
    if(uploads.length>10||note.length>1000||uploads.some(p=>!(p.bytes instanceof Uint8Array)||p.bytes.length<1||p.bytes.length>maxBytes)||uploads.reduce((n,p)=>n+p.bytes.length,0)>10*1024*1024)return null;
    const copies=uploads.map(p=>({mimeType:p.mimeType,bytes:Uint8Array.from(p.bytes)}));
    const extra=copies.slice(1);
    const extraContents=await Promise.all(extra.map(async p=>({mimeType:p.mimeType,byteSize:p.bytes.length,sha256:await sha256(p.bytes)})));
    const photo=copies[0]!;
    const content={mimeType:photo.mimeType,byteSize:photo.bytes.length,sha256:await sha256(photo.bytes),additional:extraContents,note};
    const prior=await this.store.replaySubmissionAdmitted(scope,actor,{...req,occurredAt:this.clock().toISOString()},content);
    if(prior){await this.admit(principal,scope,"APPEND");return prior;}
    const history=await this.store.historyAdmitted(scope,actor);
    if((history.at(-1)?.version??0)!==req.expectedVersion)return null;
        const occurredAt=this.clock().toISOString();
    const proofs=[];
    for(const upload of copies){
      const proof=await putAdmittedOpeningPhoto({centerId:scope.centerId,openingReceiptId:scope.openingReceiptId,staffId:actor.staffId,
        photoReceiptId:createCanonicalId(),privateAssetId:createCanonicalId()},upload,this.bucket,this.bucketIdentity,()=>new Date(occurredAt));
      if(!proof)return null;
      proofs.push(proof);
    }
    const current=await this.admit(principal,scope,"APPEND");
    return this.store.appendAdmitted(scope,current,{expectedVersion:req.expectedVersion,requestKey:req.requestKey,photo:proofs[0]!,additionalPhotos:proofs.slice(1),note,occurredAt});
  }
  async review(principal:AccessPrincipal,scope:EvidenceScope,req:Request&Readonly<{
    roundId:string;verdict:"APPROVED"|"REJECTED";reason?:string;
  }>){
    const actor=await this.admit(principal,scope,"REVIEW");
    this.valid(req);
    return this.store.reviewAdmitted(scope,actor,{...req,occurredAt:this.clock().toISOString()});
  }
  /** Authorize on every read. Never fall back to a public asset URL. */
  async privatePhoto(principal:AccessPrincipal,scope:EvidenceScope,assetId:string,checklistBinding?:ChecklistPhotoBinding):Promise<Readonly<{mimeType:string;bytes:ArrayBuffer}>|null>{
    const actor=await this.admit(principal,scope,"READ");
    const row=await this.store.photoRecordAdmitted(scope,actor,assetId);
    if(!row||!this.bucket||row.byteSize>maxBytes)return null;
    const receipt=row.receipt;
    if(!await verifyPrivateOpeningPhoto(row,{centerId:scope.centerId,openingReceiptId:scope.openingReceiptId,
      staffId:receipt.submittedByStaffId,...(checklistBinding?{checklistBinding}:{})},this.bucket,this.bucketIdentity))return null;
    const object=await this.bucket.get(row.objectKey,{onlyIf:{etagMatches:row.etag}});
    if(!object||!("arrayBuffer" in object)||object.version!==row.version||object.size!==row.byteSize||
      object.httpMetadata?.contentType!==row.mimeType)return null;
    const bytes=await object.arrayBuffer();
    if(bytes.byteLength!==row.byteSize||await sha256(new Uint8Array(bytes))!==row.checksumSha256)return null;
    await this.admit(principal,scope,"READ");
    return Object.freeze({mimeType:row.mimeType,bytes});
  }
}
