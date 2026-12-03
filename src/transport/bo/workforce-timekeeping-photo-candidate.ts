import type {RequestContext} from "../../app/request-context";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import type {BoTimekeepingPhotoReader} from "../../modules/workforce/application/bo-timekeeping-photo-reader";
import type {CameraEvidencePhase} from "../../modules/workforce/application/timekeeping-photo-softgate-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId} from "../../platform/ids/canonical-id";
import type {BoAccessRequest} from "./bo-transport";

/** Unmounted candidate: caller must supply an independently authorized, audited reader. */
export async function dispatchBoTimekeepingPhotoCandidate(context:RequestContext,principal:AccessPrincipal,request:BoAccessRequest,readerForPhase:(phase:CameraEvidencePhase)=>Pick<BoTimekeepingPhotoReader,"metadata"|"media">){
 const [path,raw,...rest]=request.path.split("?");
 const match=/^workforce\/timekeeping\/([0-9a-f-]{36})\/photo\/([0-9a-f-]{36})\/(status|media)$/.exec(path!);
 if(!match)return null;
 if(request.method!=="GET")throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"GET required",category:"validation",httpStatus:405});
 if(request.body!==undefined||request.idempotencyKey!==undefined||!request.resource||Object.keys(request.resource).length!==1||!request.resource.centerId)invalid();
 let scope;
 try{scope={sessionId:parseCanonicalId<"timekeeping_session">(match[1]!),staffMemberId:parseCanonicalId<"staff_member">(match[2]!),centerId:parseCanonicalId<"center">(request.resource.centerId)};}catch{invalid();}
 if(rest.length||(raw!==undefined&&raw!=="phase=CHECK_IN"&&raw!=="phase=CHECK_OUT"))invalid();
 const phase:CameraEvidencePhase=raw==="phase=CHECK_OUT"?"CHECK_OUT":"CHECK_IN";
 const reader=readerForPhase(phase);
 if(match[3]==="status")return {status:200,body:{data:await reader.metadata(principal,scope)}};
 const media=await reader.media(context,principal,scope);
 if(media.sessionId!==scope.sessionId||!(media.mimeType==="image/jpeg"||media.mimeType==="image/webp")||media.bytes.byteLength<128||media.bytes.byteLength>358400)throw new DomainError({code:ErrorCode.WorkforceTimekeepingPolicyUnavailable,message:"Photo evidence unavailable",category:"infrastructure",httpStatus:503});
 const bytes=new Uint8Array(media.bytes);let binary="";
 for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
 return {status:200,body:{data:{sessionId:scope.sessionId,mimeType:media.mimeType,byteSize:bytes.length,bytesBase64:btoa(binary)}}};
}
function invalid():never{throw new DomainError({code:ErrorCode.WorkforceTimekeepingInvalidInput,message:"Exact session, Staff and Center required",category:"validation",httpStatus:400});}
