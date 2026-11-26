import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId,parseCanonicalId} from "../../platform/ids/canonical-id";
import type {RunningClassInput,RunningClassInlineUpdate} from "../../modules/delivery/application/running-class-service";
import type {DeliveryStatus,DeliveryTopology} from "../../modules/delivery/domain/topology";

const EDIT=["operationalName","weekdayIso","windowStartsLocal","windowEndsLocal","optimalConcurrentCapacity","hardConcurrentCapacity","defaultParticipationMinutes","status","pathProgramId","learningSpaceId"] as const;
function invalid(field:string):never{
 throw new DomainError({code:ErrorCode.InvalidInput,message:"Running Class command field is invalid",category:"validation",httpStatus:400,details:{field}});
}
function exact(body:Record<string,unknown>,allowed:readonly string[]):void{
 for(const key of Object.keys(body))if(!allowed.includes(key))invalid(key);
}
function id<T extends string>(v:unknown,field:string){if(typeof v!=="string"||!isCanonicalId(v))invalid(field);return parseCanonicalId<T>(v);}
function text(v:unknown,field:string){if(typeof v!=="string"||!v.trim())invalid(field);return v.trim();}
function integer(v:unknown,field:string){if(typeof v!=="number"||!Number.isSafeInteger(v)||v<1)invalid(field);return v;}
function nullable(v:unknown,field:string){return v===null?null:integer(v,field);}
function status(v:unknown):DeliveryStatus{if(v!=="ACTIVE"&&v!=="INACTIVE"&&v!=="ARCHIVED")invalid("status");return v;}
function topology(v:unknown):DeliveryTopology{if(v!=="FIXED_COHORT"&&v!=="FLEXIBLE_STUDIO"&&v!=="OVERLAPPING_COHORT")invalid("deliveryTopology");return v;}

export function parseRunningClassCreate(body:Record<string,unknown>):RunningClassInput{
 exact(body,[...EDIT,"centerId","deliveryTopology"]);
 if(body.status!=="INACTIVE")invalid("status");
 return {centerId:id<"center">(body.centerId,"centerId"),pathProgramId:id<"path_program">(body.pathProgramId,"pathProgramId"),learningSpaceId:id<"learning_space">(body.learningSpaceId,"learningSpaceId"),
 operationalName:text(body.operationalName,"operationalName"),weekdayIso:integer(body.weekdayIso,"weekdayIso"),
 windowStartsLocal:text(body.windowStartsLocal,"windowStartsLocal"),windowEndsLocal:text(body.windowEndsLocal,"windowEndsLocal"),
 deliveryTopology:topology(body.deliveryTopology),optimalConcurrentCapacity:integer(body.optimalConcurrentCapacity,"optimalConcurrentCapacity"),
 ...(body.hardConcurrentCapacity===undefined?{}:{hardConcurrentCapacity:nullable(body.hardConcurrentCapacity,"hardConcurrentCapacity")}),
 ...(body.defaultParticipationMinutes===undefined?{}:{defaultParticipationMinutes:nullable(body.defaultParticipationMinutes,"defaultParticipationMinutes")}),status:"INACTIVE"};
}
export function parseRunningClassInline(body:Record<string,unknown>):RunningClassInlineUpdate{
 exact(body,[...EDIT,"expectedVersion"]);
 const patch:RunningClassInlineUpdate={expectedVersion:integer(body.expectedVersion,"expectedVersion")};
 for(const field of EDIT){
  if(!Object.hasOwn(body,field))continue;
  const v=body[field];
  switch(field){
   case "operationalName":case "windowStartsLocal":case "windowEndsLocal":patch[field]=text(v,field);break;
   case "weekdayIso":case "optimalConcurrentCapacity":patch[field]=integer(v,field);break;
   case "hardConcurrentCapacity":case "defaultParticipationMinutes":patch[field]=nullable(v,field);break;
   case "status":patch.status=status(v);break;
   case "pathProgramId":patch.pathProgramId=id<"path_program">(v,field);break;
   case "learningSpaceId":patch.learningSpaceId=id<"learning_space">(v,field);break;
  }
 }
 if(Object.keys(patch).length===1)invalid("changes");
 return patch;
}
