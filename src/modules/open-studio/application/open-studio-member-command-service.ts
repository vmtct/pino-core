import type {RequestContext} from "../../../app/request-context";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {CanonicalId} from "../../../platform/ids/canonical-id";
import type {ParentStudentAccessService} from "../../identity/application/parent-student-access-service";
import type {ParentUserId} from "../../identity/domain/parent-user";
import type {StudentProfileId} from "../../identity/domain/student-profile";
import type {HouseMembershipService} from "../../membership/application/house-membership-service";
import type {RegistrationDetails} from "../../participation/application/open-studio-admission-planner";
import type {OpenStudioParticipantMode} from "../domain/open-studio";
import type {OpenStudioClaimAdmissionService} from "./open-studio-claim-admission-service";
import type {OpenStudioClaimSettlementService} from "./open-studio-claim-settlement-service";

interface MemberTarget{parentUserId:ParentUserId;sponsorStudentId:StudentProfileId;passId:CanonicalId<"open_studio_pass">;listingId:CanonicalId<"open_studio_listing">;effectiveAt:string}
interface MemberCommand extends MemberTarget{idempotencyKeyHash:string}
export interface ExistingSiblingMemberCommand extends MemberCommand{siblingStudentId:StudentProfileId;registrationDetails:RegistrationDetails}
export interface PrecanonicalMemberCommand extends MemberCommand{registrationDetails:RegistrationDetails}
export interface CancelMemberOpenStudioReservationInput{parentUserId:ParentUserId;claimId:CanonicalId<"open_studio_pass_claim">;effectiveAt:string;reason:string;idempotencyKeyHash:string}
export interface EvaluateMemberClaimEligibilityInput extends MemberTarget{participantMode:OpenStudioParticipantMode;siblingStudentId?:StudentProfileId|null}

export class OpenStudioMemberCommandService{
  constructor(
    private readonly students:Pick<ParentStudentAccessService,"requireParentCanAccessStudent">,
    private readonly memberships:Pick<HouseMembershipService,"get"|"getForStudent">,
    private readonly admissions:Pick<OpenStudioClaimAdmissionService,"getPassSponsorContext"|"resolveOpenStudioClaimEligibility"|"admitWithPass">,
    private readonly settlements:Pick<OpenStudioClaimSettlementService,"getClaimSettlementSummary"|"cancelReservation">,
  ){}

  async evaluateMemberClaimEligibility(input:EvaluateMemberClaimEligibilityInput){
    await this.authorizeTarget(input);
    if(input.participantMode==="SIBLING"&&input.siblingStudentId)await this.students.requireParentCanAccessStudent(input.parentUserId,input.siblingStudentId,input.effectiveAt);
    const result=await this.admissions.resolveOpenStudioClaimEligibility({passId:input.passId,listingId:input.listingId,participantMode:input.participantMode,effectiveAt:input.effectiveAt,studentProfileId:input.participantMode==="OWNER"?input.sponsorStudentId:input.siblingStudentId??null});
    return{participantMode:input.participantMode,eligible:result.eligible,reasons:result.reasons};
  }

  admitOwner(context:RequestContext,input:MemberCommand){return this.admit(context,input,"OWNER",input.sponsorStudentId);}

  async admitExistingSibling(context:RequestContext,input:ExistingSiblingMemberCommand){
    this.requireParentActor(context,input.parentUserId);
    await this.students.requireParentCanAccessStudent(input.parentUserId,input.siblingStudentId,input.effectiveAt);
    return this.admit(context,input,"SIBLING",input.siblingStudentId,input.registrationDetails);
  }

  admitPrecanonicalSibling(context:RequestContext,input:PrecanonicalMemberCommand){return this.admit(context,input,"SIBLING",null,input.registrationDetails);}

  admitGuest(context:RequestContext,input:PrecanonicalMemberCommand){return this.admit(context,input,"GUEST",null,input.registrationDetails);}

  async cancelMemberOpenStudioReservation(context:RequestContext,input:CancelMemberOpenStudioReservationInput){
    this.requireParentActor(context,input.parentUserId);
    const summary=await this.settlements.getClaimSettlementSummary(input.claimId),pass=await this.admissions.getPassSponsorContext(summary.claim.passId);
    if(!pass)denied();
    const membership=await this.memberships.get(pass.houseMembershipId);
    if(!membership)denied();
    await this.students.requireParentCanAccessStudent(input.parentUserId,membership.studentId,input.effectiveAt);
    const requestFingerprint=await fingerprint({operation:"CANCEL",parentUserId:input.parentUserId,sponsorStudentId:membership.studentId,passId:summary.claim.passId,listingId:summary.claim.listingId,claimId:input.claimId,effectiveAt:input.effectiveAt,reason:input.reason});
    const result=await this.settlements.cancelReservation(context,input.claimId,{idempotencyKeyHash:input.idempotencyKeyHash,requestFingerprint,actor:{type:"PARENT_USER",id:input.parentUserId},reason:input.reason,effectiveAt:input.effectiveAt});
    return bounded(result);
  }

  private async admit(context:RequestContext,input:MemberCommand,participantMode:OpenStudioParticipantMode,studentProfileId:StudentProfileId|null,registrationDetails?:RegistrationDetails){
    this.requireParentActor(context,input.parentUserId);
    await this.authorizeTarget(input);
    const requestFingerprint=await fingerprint({operation:"RESERVE",parentUserId:input.parentUserId,sponsorStudentId:input.sponsorStudentId,passId:input.passId,listingId:input.listingId,participantMode,participantStudentId:studentProfileId,registrationDetails:registrationDetails??null,effectiveAt:input.effectiveAt});
    const result=await this.admissions.admitWithPass(context,{idempotencyKeyHash:input.idempotencyKeyHash,requestFingerprint,passId:input.passId,listingId:input.listingId,participantMode,effectiveAt:input.effectiveAt,actor:{type:"PARENT_USER",id:input.parentUserId},studentProfileId,...(registrationDetails?{registrationDetails}:{})});
    return{claimId:result.claim.id,reservation:{id:result.reservationId,type:result.reservationType,status:"CONFIRMED" as const},status:result.claim.status,listingId:result.claim.listingId,sessionId:(await this.settlements.getClaimSettlementSummary(result.claim.id)).reservation.sessionId,participantMode};
  }

  private async authorizeTarget(input:MemberTarget){
    await this.students.requireParentCanAccessStudent(input.parentUserId,input.sponsorStudentId,input.effectiveAt);
    const [membership,pass]=await Promise.all([this.memberships.getForStudent(input.sponsorStudentId),this.admissions.getPassSponsorContext(input.passId)]);
    if(!membership||!pass||membership.id!==pass.houseMembershipId||pass.passClass==="MONTHLY_PATH"&&pass.ownerStudentProfileId!==input.sponsorStudentId)denied();
  }

  private requireParentActor(context:RequestContext,parentUserId:ParentUserId){if(context.actor?.actorType!=="parent_user"||context.actor.actorId!==parentUserId)denied();}
}

function bounded(result:Awaited<ReturnType<OpenStudioClaimSettlementService["getClaimSettlementSummary"]>>){return{claimId:result.claim.id,reservation:{id:result.reservation.id,type:result.reservation.type,status:result.reservation.status},status:result.claim.status,listingId:result.listing.id,sessionId:result.listing.sessionId,participantMode:result.claim.participantMode,cancellationResult:result.settlementState};}
async function fingerprint(value:Record<string,unknown>){const bytes=new TextEncoder().encode(JSON.stringify(value)),digest=await crypto.subtle.digest("SHA-256",bytes);return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");}
function denied():never{throw new DomainError({code:ErrorCode.ParentStudentAccessDenied,message:"Parent is not authorized for the requested Open Studio action",category:"forbidden",httpStatus:403});}
