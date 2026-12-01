/** PAP-1574: unmounted Guest House admission preflight.
 * Not a grant, route or commit-time authorization. Unknown registry keys fail closed.
 */
import {permitsGuestHouseEnvironment,type GuestHouseRuntimeMode} from "./guest-house-visit-runtime-mode";
import type {RequestContext} from "../../../app/request-context";
import {AccessService} from "../../access-control/application/access-service";
import {StaffCenterAssignmentReader} from "../../access-control/application/staff-center-assignment";
import type {AccessPrincipal,StaffMemberAccessProof} from "../../access-control/domain/types";
import {D1CenterRepository} from "../../center/infrastructure/d1/center-repository";
import {WorkforceStaffMemberAccessProofProvider} from "../../workforce/application/staff-member-access-proof-provider";
import {isCanonicalId,parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
export const GUEST_HOUSE_VISIT_PERMISSIONS=Object.freeze({READ:"pinoria.guest_house_visit.view",TRANSITION:"pinoria.guest_house_visit.manage",REPLAY:"pinoria.guest_house_visit.manage"} as const);
export type GuestVisitOperation=keyof typeof GUEST_HOUSE_VISIT_PERMISSIONS;
type Dependencies={
 access:Pick<AccessService,"validatePrincipal"|"authorizeSurface"|"authorize"|"hasFounderCenterAuthority">;
 activeCenter:(id:CanonicalId<"center">)=>Promise<boolean>;
 staffProof:(id:CanonicalId<"staff_member">)=>Promise<StaffMemberAccessProof|null>;
 assignments:Pick<StaffCenterAssignmentReader,"require">;
};
const denied=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,category:"forbidden",httpStatus:403,message:"Guest House Visit requires current scoped authority"});
export class GuestHouseVisitAdmissionCandidate{
 constructor(private readonly deps:Dependencies,private readonly clock:()=>Date=()=>new Date(),private readonly mode:GuestHouseRuntimeMode="DEVELOPMENT"){}
 async authorize(context:RequestContext,principal:AccessPrincipal,center:string,operation:GuestVisitOperation):Promise<void>{
  if(!permitsGuestHouseEnvironment(context.environment,this.mode)||context.actor?.actorType!=="user"||context.actor.support||
   principal.externalProvider==="support"||context.actor.actorId!==principal.userId||
   context.actor.subject!==principal.externalSubject||!principal.externalSubject||
   !isCanonicalId(principal.userId)||!isCanonicalId(context.requestId)||
   !isCanonicalId(center)||(principal.staffMemberId!==null&&!isCanonicalId(principal.staffMemberId))||
   !Object.hasOwn(GUEST_HOUSE_VISIT_PERMISSIONS,operation))throw denied();
  const centerId=parseCanonicalId<"center">(center),at=this.clock().toISOString();
  await this.deps.access.validatePrincipal(principal);
  if(!await this.deps.activeCenter(centerId))throw denied();
  if(await this.deps.access.hasFounderCenterAuthority(principal,centerId)){
   await this.deps.access.authorizeSurface(principal,"TOS",{centerId},null,at);
   return; // Explicit Guest-only Founder opt-in. Store rechecks exact identity, Center and registry metadata atomically.
  }
  const staffId=principal.staffMemberId;
  if(!staffId)throw denied();
  const proof=await this.deps.staffProof(staffId);
  if(!proof?.active||proof.staffMemberId!==staffId)throw denied();
  await this.deps.assignments.require(staffId,centerId,at);
  const resource={centerId,targetStaffMemberId:staffId};
  await this.deps.access.authorizeSurface(principal,"TOS",resource,proof,at);
  await this.deps.access.authorize(principal,GUEST_HOUSE_VISIT_PERMISSIONS[operation],resource,at);
 }
}
export function createGuestHouseVisitAdmissionCandidate(db:D1Database,mode:GuestHouseRuntimeMode="DEVELOPMENT"):GuestHouseVisitAdmissionCandidate{
 const centers=new D1CenterRepository(db),staff=new WorkforceStaffMemberAccessProofProvider(db);
 return new GuestHouseVisitAdmissionCandidate({
  access:new AccessService(db),
  activeCenter:async id=>(await centers.findById(id))?.status==="active",
  staffProof:id=>staff.getProof(id),
  assignments:new StaffCenterAssignmentReader(db),
 },()=>new Date(),mode);
}
