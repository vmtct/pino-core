import type { AccessService } from "../../modules/access-control/application/access-service";
import { StaffCenterAssignmentReader } from "../../modules/access-control/application/staff-center-assignment";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import type { CenterId } from "../../modules/center/domain/center";
import { validateIsoDate } from "../../modules/operating-cycle/domain/operating-cycle";
import { ReceptionReadyCommand } from "../../modules/workforce/application/reception-ready-command";
import { ReceptionScheduledSlotReader } from "../../modules/workforce/application/reception-scheduled-slot-reader";
import { ReceptionReadyReceiptStore } from "../../modules/workforce/infrastructure/reception-ready-receipt-store";
import { WorkforceStaffMemberAccessProofProvider } from "../../modules/workforce/application/staff-member-access-proof-provider";
import type { WorkforceShiftOperationsService } from "../../modules/workforce/application/shift-operations-service";
import {OpeningEvidenceCommand} from "../../modules/delivery/application/opening-evidence-command";
import {OpeningEvidenceEventStore,type EvidenceScope} from "../../modules/delivery/application/opening-evidence-event-store";
import {resolvePayrollVerifiedNames} from "../../modules/workforce/application/payroll-verified-name";
import {openingReviewAccountRecorded} from "../../modules/delivery/application/opening-review-attribution";
import type { OpeningPhotoUpload } from "../../modules/delivery/application/private-opening-photo-producer";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { createCanonicalId,isCanonicalId, parseCanonicalId } from "../../platform/ids/canonical-id";

function invalid(message:string):never {
  throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});
}
function denied():never {
  throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Reception READY requires active own Center access",category:"forbidden",httpStatus:403});
}
function conflict():never {
  throw new DomainError({code:ErrorCode.Conflict,message:"RECEPTION_READY_NOT_ELIGIBLE_OR_PHOTO_UNCONFIRMED",category:"conflict",httpStatus:409});
}
export function decodeReceptionPhoto(value:unknown):OpeningPhotoUpload {
  if(!value || typeof value!=="object" || Array.isArray(value)) invalid("Invalid setup photo");
  const input=value as Record<string,unknown>;
  if(Object.keys(input).some(k=>k!=="mimeType"&&k!=="base64")) invalid("Unexpected photo field");
  const {mimeType,base64}=input;
  if(mimeType!=="image/jpeg"&&mimeType!=="image/png"&&mimeType!=="image/webp") invalid("Unsupported photo MIME");
  if(typeof base64!=="string" || base64.length<4 || base64.length>Math.ceil(2*1024*1024/3)*4 ||
     !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) invalid("Malformed photo");
  let bytes:Uint8Array;
  try {bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));} catch {return invalid("Malformed photo");}
  if(bytes.byteLength<1||bytes.byteLength>2*1024*1024) invalid("Invalid photo size");
  return {mimeType,bytes};
}

/** PAP-763: authenticated Workforce RPC, separate from timekeeping or schedule writes.
 * Permission definitions do not create grants. Missing private binding fails closed.
 */
export async function dispatchReceptionReady(
  env:Env, access:AccessService, principal:AccessPrincipal,
  shifts:Pick<WorkforceShiftOperationsService,"listOwnAssignments">,
  method:string,path:string,input:Record<string,unknown>,
):Promise<{data:unknown}|null> {
  if(!["reception/ready","reception/ready/append","reception/ready/photo"].includes(path)) return null;
  if(!(path==="reception/ready"&&(method==="GET"||method==="POST"))&&!(path==="reception/ready/append"&&method==="POST")&&!(path==="reception/ready/photo"&&method==="GET"))
    throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Unsupported READY method",category:"validation",httpStatus:405});
  if(Object.keys(input).some(k=>!["centerId","workDate","shiftTemplateId",...(path==="reception/ready/append"?["openingReceiptId","expectedVersion","requestKey","photos","note"]:path==="reception/ready/photo"?["openingReceiptId","assetId"]:method==="POST"?["photo"]:[])].includes(k))) invalid("Unexpected READY field");
  const {centerId:rawCenter,workDate,shiftTemplateId:rawTemplate}=input;
  if(typeof rawCenter!=="string"||!isCanonicalId(rawCenter)||typeof rawTemplate!=="string"||!isCanonicalId(rawTemplate)||
      typeof workDate!=="string") invalid("Invalid READY scope");
  try{validateIsoDate(workDate,"workDate");}catch{return invalid("Invalid workDate");}
  const centerId=parseCanonicalId<"center">(rawCenter), shiftTemplateId=parseCanonicalId<"shift_template">(rawTemplate);
  const authorize=async(actor:AccessPrincipal,center:CenterId,permission:string)=>{
    const current=await access.validatePrincipal(actor);
    const staffId=current.staffMemberId;
    if(!staffId||staffId!==actor.staffMemberId) denied();
    const proof=await new WorkforceStaffMemberAccessProofProvider(env.DB).getProof(staffId);
    if(!proof?.active) denied();
    await new StaffCenterAssignmentReader(env.DB).require(staffId,center,new Date().toISOString());
    const resource={centerId:center,targetStaffMemberId:staffId};
    await access.authorizeSurface(current,"TOS",resource,proof);
    await access.authorize(current,permission,resource);
  };
  const reader=new ReceptionScheduledSlotReader(env.DB,shifts);
  const store=new ReceptionReadyReceiptStore(env.DB,env.MEMBER_MEDIA??null,env.MEMBER_MEDIA_BUCKET_IDENTITY??null);
  const bucket=env.MEMBER_MEDIA??null,identity=env.MEMBER_MEDIA_BUCKET_IDENTITY??null;
  const events=new OpeningEvidenceEventStore(env.DB,bucket,identity);
  const scopedRead=async(actor:AccessPrincipal,permission:string,scope?:EvidenceScope)=>{
    await authorize(actor,centerId,permission);
    const resolved=await reader.resolveOwnFrontDeskAssignment(actor,centerId,workDate,shiftTemplateId);
    const staffId=actor.staffMemberId;
    if(!resolved||!staffId)denied();
    const receipt=await store.readAdmitted(resolved.slot,resolved.assignmentId,staffId);
    if(scope&&(scope.subjectType!=="RECEPTION"||scope.centerId!==centerId||scope.openingReceiptId!==receipt?.receipt_id))denied();
    return {resolved,staffId,receipt};
  };
  const evidence=new OpeningEvidenceCommand(async(actor,scope,operation)=>{
    if(operation==="REVIEW")denied();
    const a=await scopedRead(actor,operation==="APPEND"?"workforce.reception.ready.append_self":"workforce.reception.ready.view_self",scope);
    return {staffId:a.staffId,effectiveCenterId:centerId};
  },events,bucket,identity);
  const getSnapshot=async()=>{
    await authorize(principal,centerId,"workforce.reception.ready.view_self");
    const resolved=await reader.resolveOwnFrontDeskAssignment(principal,centerId,workDate,shiftTemplateId);
    const staffId=principal.staffMemberId;
    if(!resolved||!staffId) denied();
    const receipt=await store.readAdmitted(resolved.slot,resolved.assignmentId,staffId);
    let canConfirm=false;
    if(!receipt && env.MEMBER_MEDIA && env.MEMBER_MEDIA_BUCKET_IDENTITY?.trim()){
      try{
        await authorize(principal,centerId,"workforce.reception.ready.confirm_self");
        canConfirm=await store.canPersistAdmitted({slot:resolved.slot,assignmentId:resolved.assignmentId,staffId,
          receiptId:createCanonicalId(),confirmedAt:new Date().toISOString()});
      }catch(error){
        if(!(error instanceof DomainError) || error.httpStatus!==403)throw error;
      }
    }
    const scope:EvidenceScope|null=receipt?{subjectType:"RECEPTION",openingReceiptId:receipt.receipt_id,centerId}:null;
    const history=scope?await evidence.history(principal,scope):[];
    if(!history)conflict();
    let canAppend=false;
    if(scope&&bucket&&identity?.trim()){
      try{await scopedRead(principal,"workforce.reception.ready.append_self",scope);canAppend=true;}
      catch(error){if(!(error instanceof DomainError)||error.httpStatus!==403)throw error;}
    }
    const names=await resolvePayrollVerifiedNames(env.DB,[...new Set(history.flatMap(e=>e.actor_staff_id?[e.actor_staff_id]:[]))],[]);
    return {centerId,workDate,shiftTemplateId,state:receipt?"READY":"NOT_READY",receipt,canConfirm,canAppend,
      history:history.map(e=>({eventId:e.event_id,roundId:e.round_id,version:e.version,kind:e.kind,actorLegalFullName:e.actor_staff_id?names.staff.get(e.actor_staff_id)??null:null,...openingReviewAccountRecorded(e),
        occurredAt:e.occurred_at,privateAssetId:e.private_asset_id,privateAssetIds:e.private_asset_ids,note:e.submission_note,verdict:e.verdict,reason:e.reason}))};
  };
  if(path==="reception/ready"&&method==="GET")return {data:await getSnapshot()};
  if(path!=="reception/ready"){
    if(typeof input.openingReceiptId!=="string"||!isCanonicalId(input.openingReceiptId))invalid("Invalid READY receipt");
    const scope:EvidenceScope={subjectType:"RECEPTION",openingReceiptId:input.openingReceiptId,centerId};
    await scopedRead(principal,"workforce.reception.ready.view_self",scope);
    if(path==="reception/ready/photo"){
      if(typeof input.assetId!=="string"||!isCanonicalId(input.assetId))invalid("Invalid asset");
      const photo=await evidence.privatePhoto(principal,scope,input.assetId);
      if(!photo)throw new DomainError({code:ErrorCode.NotFound,message:"Private setup photo unavailable",category:"not_found",httpStatus:404});
      const bytes=new Uint8Array(photo.bytes);let binary="";
      for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
      return {data:{mimeType:photo.mimeType,base64:btoa(binary)}};
    }
    await scopedRead(principal,"workforce.reception.ready.append_self",scope);
    if(typeof input.expectedVersion!=="number"||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||
       typeof input.requestKey!=="string"||!isCanonicalId(input.requestKey)||!Array.isArray(input.photos)||input.photos.length<1||input.photos.length>10||
       (input.note!==undefined&&(typeof input.note!=="string"||input.note.trim().length>1000)))invalid("Invalid READY correction");
    const photos=input.photos.map(decodeReceptionPhoto);
    try{
      if(!await evidence.append(principal,scope,{expectedVersion:input.expectedVersion,requestKey:input.requestKey,photo:photos[0]!,
        additionalPhotos:photos.slice(1),...(typeof input.note==="string"?{note:input.note}:{})}))conflict();
    }catch(error){if(error instanceof Error&&["EVIDENCE_IDEMPOTENCY_CONFLICT","EVIDENCE_VERSION_CONFLICT"].includes(error.message))conflict();throw error;}
    return {data:await getSnapshot()};
  }
  // Authorize before decoding untrusted media. Command rechecks before and after I/O.
  await authorize(principal,centerId,"workforce.reception.ready.confirm_self");
  const photo=input.photo===undefined?undefined:decodeReceptionPhoto(input.photo);
  const command=new ReceptionReadyCommand((actor,center)=>authorize(actor,center,"workforce.reception.ready.confirm_self"),
    reader,store,env.MEMBER_MEDIA??null,env.MEMBER_MEDIA_BUCKET_IDENTITY??null);
  const result=await command.confirm(principal,{centerId,workDate,shiftTemplateId,...(photo?{photo}:{})});
  if(!result) conflict();
  return {data:result};
}
