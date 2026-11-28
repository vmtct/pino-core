import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal,StaffMemberAccessProof} from "../../modules/access-control/domain/types";
import {CenterService} from "../../modules/center/application/center-service";
import {D1CenterRepository} from "../../modules/center/infrastructure/d1/center-repository";
import {OperatingCycleService} from "../../modules/operating-cycle/application/operating-cycle-service";
import {D1OperatingCycleRepository} from "../../modules/operating-cycle/infrastructure/d1/operating-cycle-repository";
import {PolicyResolver} from "../../modules/policy-center/application/policy-resolver";
import {PolicyCenterAvailabilityGate} from "../../modules/workforce/application/policy-center-adapters";
import {WorkforceShiftOperationsService} from "../../modules/workforce/application/shift-operations-service";
import {WorkforceStaffMemberAccessProofProvider} from "../../modules/workforce/application/staff-member-access-proof-provider";
import {ReceptionScheduledSlotReader} from "../../modules/workforce/application/reception-scheduled-slot-reader";
import {WorkforceEffectiveWorkWindowService} from "../../modules/workforce/application/effective-work-window-service";
import {PlsWishEventReadRepository} from "../../modules/wish/application/pls-wish-event-read-repository";
import {localWindowToUtc} from "../../modules/delivery/domain/occurrence";
import {validateIsoDate} from "../../modules/operating-cycle/domain/operating-cycle";
import {parseCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import type {TosLearningRequest} from "./tos-transport";

type Scope={centerId:CanonicalId<"center">;workDate:string};
type Window={startsAt:string;endsAt:string};
type Dependencies={access:Pick<AccessService,"authorizeSurface"|"authorize">;windows:(principal:AccessPrincipal,scope:Scope)=>Promise<Window[]|null>;count:Pick<PlsWishEventReadRepository,"countReceptionSupported">};
const denied=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Wish requires an authorized Staff session",category:"forbidden",httpStatus:403});
const invalid=()=>new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Reception Wish scope",category:"validation",httpStatus:400});

export async function readReceptionWishCount(deps:Dependencies,context:RequestContext,principal:AccessPrincipal,proof:StaffMemberAccessProof|null,request:TosLearningRequest){
 if(context.environment!=="staging"&&context.environment!=="development")throw denied();
 if(context.actor?.actorType!=="user"||context.actor.actorId!==principal.userId||context.actor.support||principal.externalProvider==="support"||!principal.staffMemberId||!proof?.active||proof.staffMemberId!==principal.staffMemberId)throw denied();
 if(request.method.toUpperCase()!=="GET")throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Unsupported Reception Wish method",category:"validation",httpStatus:405});
 const b=request.body;
 if(!b||typeof b!=="object"||Array.isArray(b))throw invalid();
 const body=b as Record<string,unknown>;
 if(Object.keys(body).length!==2||typeof body.centerId!=="string"||typeof body.workDate!=="string")throw invalid();
 let scope:Scope;
 try{scope={centerId:parseCanonicalId<"center">(body.centerId),workDate:validateIsoDate(body.workDate)};}catch{throw invalid();}
 const resource={centerId:scope.centerId,targetStaffMemberId:principal.staffMemberId};
 await deps.access.authorizeSurface(principal,"TOS",resource,proof);
 await deps.access.authorize(principal,"pinoria.wish.view",{centerId:scope.centerId});
 const windows=await deps.windows(principal,scope);
 const supportedCount=windows?.length?await deps.count.countReceptionSupported(scope.centerId,windows):null;
 return {status:200,body:{data:{...scope,supportedCount}}};
}

export function receptionWishDependencies(db:D1Database,access:AccessService):Dependencies{
 const centers=new D1CenterRepository(db),cycles=new OperatingCycleService(new D1OperatingCycleRepository(db),new CenterService(centers)),provider=new WorkforceStaffMemberAccessProofProvider(db);
 const shifts=new WorkforceShiftOperationsService(db,access,cycles,new PolicyCenterAvailabilityGate(new PolicyResolver(db)),{getAccessProof:async id=>{const proof=await provider.getProof(id);if(!proof)throw denied();return proof;}});
 const slots=new ReceptionScheduledSlotReader(db,shifts),effective=new WorkforceEffectiveWorkWindowService(db);
 return {access,count:new PlsWishEventReadRepository(db),windows:async(principal,scope)=>{
  const own=await shifts.listOwnAssignments(principal,{centerId:scope.centerId,startDate:scope.workDate,endDate:scope.workDate});
  const center=await centers.findById(scope.centerId);if(!center||center.status!=="active")return null;
  const windows:Window[]=[];
  for(const template of new Set(own.filter(a=>a.status==="ACTIVE").map(a=>a.shiftTemplateId))){
   const resolved=await slots.resolveOwnFrontDeskAssignment(principal,scope.centerId,scope.workDate,template);if(!resolved)continue;
   const projected=await effective.resolve(parseCanonicalId<"shift_assignment">(resolved.assignmentId));
   if(projected.reconciliationRequired||!projected.windows.length)return null;
   for(const w of projected.windows){
    const start=shiftMinute(scope.workDate,w.startsLocal),end=shiftMinute(scope.workDate,w.endsLocal);
    if(!start||!end||end<=start)return null;
    windows.push(localWindowToUtc(scope.workDate,start,end,center.timeZone).utcInterval);
   }
  }
  return windows.length&&windows.length<=100?windows:null;
 }};
}
export function shiftMinute(date:string,value:string):string|null{
 if(!value.startsWith(date+"T"))return null;
 const time=value.slice(date.length+1);
 return /^(?:[01]\d|2[0-3]):[0-5]\d(?::00(?:\.000)?)?$/.test(time)?time.slice(0,5):null;
}
