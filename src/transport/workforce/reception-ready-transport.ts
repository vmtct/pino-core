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
  if(path!=="reception/ready") return null;
  if(method!=="GET"&&method!=="POST")
    throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Unsupported READY method",category:"validation",httpStatus:405});
  if(Object.keys(input).some(k=>!["centerId","workDate","shiftTemplateId",...(method==="POST"?["photo"]:[])].includes(k))) invalid("Unexpected READY field");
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
  if(method==="GET"){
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
    return {data:{state:receipt?"READY":"NOT_READY",receipt,canConfirm}};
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
