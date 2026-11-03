import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {OpenStudioWalkinPassService} from "../../modules/open-studio/application/open-studio-walkin-pass-service";
import {OpenStudioWalkinEvidenceService} from "../../modules/open-studio/application/open-studio-walkin-evidence-service";
import {WorkforceStaffMemberAccessProofProvider} from "../../modules/workforce/application/staff-member-access-proof-provider";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId} from "../../platform/ids/canonical-id";
import type {TosLearningRequest} from "./tos-transport";

function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400})}
function forbidden():never{throw new DomainError({code:ErrorCode.AccessSurfaceDenied,message:"Reception staff scope required",category:"forbidden",httpStatus:403})}
function string(v:unknown):string{return typeof v==="string"&&v.trim().length>0&&v.length<=160?v.trim():invalid("Required field missing")}
function id(v:unknown):string{try{return parseCanonicalId(string(v))}catch{return invalid("Canonical ID required")}}
export async function dispatchTosOpenStudioWalkin(env:Env,access:AccessService,principal:AccessPrincipal,request:TosLearningRequest):Promise<{status:number;body:{data:unknown}}|null>{
 const path=request.path.replace(/^\/+|\/+$/g,"");
 if(!path.startsWith("open-studio/walkin/"))return null;
 if(!principal.staffMemberId)return forbidden();
 const data=request.body;
 if(!data||typeof data!=="object"||Array.isArray(data))return invalid("JSON object required");
 const body=data as Record<string,unknown>,action=path.slice("open-studio/walkin/".length);
 const method=request.method.toUpperCase();
 const centerId=id(body.centerId);
 const proof=await new WorkforceStaffMemberAccessProofProvider(env.DB).getProof(principal.staffMemberId);
 await access.authorizeSurface(principal,"TOS",{centerId:parseCanonicalId<"center">(centerId)},proof);
 const service=new OpenStudioWalkinPassService(env.DB);
 if(action==="lookup"&&method==="GET"){
  if(Object.keys(body).some(k=>!["centerId","code"].includes(k)))invalid("Unknown lookup field");
  await access.authorize(principal,"open_studio.walkin_pass.view",{centerId:parseCanonicalId<"center">(centerId)});
  return{status:200,body:{data:await service.lookup({code:string(body.code),centerId})}};
 }
 if(action==="evidence"&&method==="POST"){
  if(Object.keys(body).some(k=>!["centerId","code","mimeType","base64","capturedWithConsent"].includes(k)))invalid("Unknown e-pass evidence field");
  await access.authorize(principal,"open_studio.walkin_pass.consume",{centerId:parseCanonicalId<"center">(centerId)});
  return{status:201,body:{data:await new OpenStudioWalkinEvidenceService(env.DB,env.MEMBER_MEDIA).store({
   centerId,code:string(body.code),actorId:principal.userId,staffMemberId:principal.staffMemberId,
   capturedWithConsent:body.capturedWithConsent===true,mimeType:body.mimeType,base64:body.base64
  })}};
 }
 if(action==="consume"&&method==="POST"){
  if(Object.keys(body).some(k=>!["centerId","code","shiftId","confirmedHolder","studentId","manualChildName","evidenceReceiptId"].includes(k)))invalid("Unknown consume field");
  if(body.confirmedHolder!==true)invalid("Holder must be verified");
  await access.authorize(principal,"open_studio.walkin_pass.consume",{centerId:parseCanonicalId<"center">(centerId)});
  return{status:200,body:{data:await service.consume({
   code:string(body.code),centerId,shiftId:body.shiftId===undefined||body.shiftId===null?null:id(body.shiftId),staffMemberId:principal.staffMemberId,actorId:principal.userId,
   confirmedHolder:true,evidenceReceiptId:id(body.evidenceReceiptId),studentId:body.studentId===undefined||body.studentId===null?null:id(body.studentId),
   manualChildName:body.manualChildName===undefined||body.manualChildName===null?null:string(body.manualChildName)
  })}};
 }
 return invalid("Unknown walk-in action");
}
