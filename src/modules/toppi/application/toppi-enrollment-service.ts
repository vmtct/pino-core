import type { RequestContext } from "../../../app/request-context";
import type { CenterService } from "../../center/application/center-service";
import type { ToppiLearnerEligibility, ToppiLearnerEligibilityReader } from "../../identity/application/toppi-learner-eligibility-reader";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { CommandReplayEvidence } from "../../../transport/command-replay-evidence";
import type { ToppiEnrollmentRecord, ToppiEnrollmentRepository } from "./toppi-enrollment-repository";
import {
  canonicalToppiInstant,
  canonicalToppiLocalDate,
  deriveToppiInstructionalBand,
  deriveToppiProgramStage,
  successorToppiLevel,
  type ToppiDeliverySlot,
  type ToppiDeliverySlotId,
  type ToppiEnrollmentId,
  type ToppiEnrollmentPlacementId,
  type ToppiEnrollmentProjection,
  type ToppiLevel,
  type ToppiProgramCode,
} from "../domain/toppi-enrollment";

interface CommandInput extends CommandReplayEvidence { actorUserId:CanonicalId<"access_user"> }

export class ToppiEnrollmentService {
  constructor(
    private readonly repository:ToppiEnrollmentRepository,
    private readonly learners:ToppiLearnerEligibilityReader,
    private readonly centers:CenterService,
    private readonly clock:()=>Date=()=>new Date(),
  ){}

  async searchLearners(centerId:CanonicalId<"center">,query:string,effectiveAtValue?:string):Promise<ToppiLearnerEligibility[]>{
    await this.centers.requireActiveCenter(centerId);const effectiveAt=canonicalToppiInstant(effectiveAtValue??this.clock().toISOString(),"effectiveAt");return this.learners.search(query,effectiveAt);
  }
  async listSlots(centerId:CanonicalId<"center">,onLocalDateValue:string):Promise<ToppiDeliverySlot[]>{await this.centers.requireActiveCenter(centerId);return this.repository.listSlots(centerId,canonicalToppiLocalDate(onLocalDateValue,"onLocalDate"));}
  async getSlot(id:ToppiDeliverySlotId,onLocalDateValue:string):Promise<ToppiDeliverySlot>{const value=await this.repository.getSlot(id,canonicalToppiLocalDate(onLocalDateValue,"onLocalDate"));if(!value)notFound("Toppi Delivery Slot");return value;}
  async listEnrollments(centerId:CanonicalId<"center">,onLocalDateValue:string,effectiveAtValue?:string):Promise<ToppiEnrollmentProjection[]>{await this.centers.requireActiveCenter(centerId);const date=canonicalToppiLocalDate(onLocalDateValue,"onLocalDate"),effectiveAt=canonicalToppiInstant(effectiveAtValue??this.clock().toISOString(),"effectiveAt"),records=await this.repository.listEnrollments(centerId,date);return Promise.all(records.map(record=>this.project(record,effectiveAt)));}
  async getEnrollment(id:ToppiEnrollmentId,onLocalDateValue:string,effectiveAtValue?:string):Promise<ToppiEnrollmentProjection>{const date=canonicalToppiLocalDate(onLocalDateValue,"onLocalDate"),record=await this.repository.getEnrollment(id,date);if(!record)notFound("Toppi Enrollment");return this.project(record,canonicalToppiInstant(effectiveAtValue??this.clock().toISOString(),"effectiveAt"));}
  async listRenewals(centerId:CanonicalId<"center">,onLocalDateValue:string,effectiveAtValue?:string):Promise<ToppiEnrollmentProjection[]>{const values=await this.listEnrollments(centerId,onLocalDateValue,effectiveAtValue);return values.filter(value=>value.lifecycle==="ACTIVE"||value.lifecycle==="COMPLETED"||value.renewalState==="DRAFT_PREPARED");}

  async createSlot(context:RequestContext,input:CommandInput&{centerId:CanonicalId<"center">;displayName:string;weekdayIso:number;startsLocal:string;endsLocal:string;capacity:number},onLocalDate:string):Promise<ToppiDeliverySlot>{
    const date=canonicalToppiLocalDate(onLocalDate,"onLocalDate"),replayed=await this.repository.replaySlotCreate(input,date);if(replayed)return replayed;await this.centers.requireActiveCenter(input.centerId);const displayName=requiredText(input.displayName,"displayName",160);if(!Number.isInteger(input.weekdayIso)||input.weekdayIso<1||input.weekdayIso>7)invalid("Toppi slot weekday is invalid");if(!time(input.startsLocal)||!time(input.endsLocal)||input.startsLocal>=input.endsLocal)invalid("Toppi slot time window is invalid");if(!Number.isInteger(input.capacity)||input.capacity<1||input.capacity>100)invalid("Toppi slot capacity is invalid");
    return this.repository.createSlot({...input,context,displayName},date);
  }

  async createEnrollment(context:RequestContext,input:CommandInput&{studentProfileId:CanonicalId<"student_profile">;centerId:CanonicalId<"center">;program:ToppiProgramCode;level:ToppiLevel;commercialReference?:string|null;placement?:{deliverySlotId:ToppiDeliverySlotId;effectiveFromLocalDate:string}|null},onLocalDate:string):Promise<ToppiEnrollmentProjection>{
    const date=canonicalToppiLocalDate(onLocalDate,"onLocalDate"),replayed=await this.repository.replayEnrollmentCommand("CREATE",input,date);if(replayed)return this.project(replayed,this.clock().toISOString());await this.centers.requireActiveCenter(input.centerId);const eligibilityCheckedAt=canonicalToppiInstant(this.clock().toISOString(),"eligibilityCheckedAt"),eligibility=await this.requireEligible(input.studentProfileId,eligibilityCheckedAt);let placement:null|{deliverySlotId:ToppiDeliverySlotId;effectiveFromLocalDate:string}=null;if(input.placement){const slot=await this.requireAvailableSlot(input.placement.deliverySlotId,input.centerId,input.placement.effectiveFromLocalDate);if(slot.status!=="ACTIVE")placementInvalid();placement={deliverySlotId:slot.id,effectiveFromLocalDate:canonicalToppiLocalDate(input.placement.effectiveFromLocalDate,"effectiveFromLocalDate")};}
    const record=await this.repository.createEnrollment({...input,context,eligibilityCheckedAt,commercialReference:optionalText(input.commercialReference,200),placement},date);return this.project(record,eligibilityCheckedAt,eligibility);
  }

  async activateEnrollment(context:RequestContext,input:CommandInput&{enrollmentId:ToppiEnrollmentId;expectedRevision:number;serviceStartsOnLocalDate:string},onLocalDate:string):Promise<ToppiEnrollmentProjection>{
    const date=canonicalToppiLocalDate(onLocalDate,"onLocalDate"),replayed=await this.repository.replayEnrollmentCommand("ACTIVATE",input,date);if(replayed)return this.project(replayed,this.clock().toISOString());const current=await this.requiredRecord(input.enrollmentId,date);if(current.predecessorEnrollmentId)mandatoryBreak();if(current.lifecycle!=="DRAFT")packageTransition();if(current.revision!==input.expectedRevision)stale();const record=await this.repository.activateEnrollment({...input,context,packageId:current.package.id,centerId:current.centerId,studentProfileId:current.studentProfileId,program:current.program,level:current.level,serviceStartsOnLocalDate:canonicalToppiLocalDate(input.serviceStartsOnLocalDate,"serviceStartsOnLocalDate")},date);return this.project(record,this.clock().toISOString());
  }

  async placeEnrollment(context:RequestContext,input:CommandInput&{enrollmentId:ToppiEnrollmentId;enrollmentExpectedRevision:number;deliverySlotId:ToppiDeliverySlotId;effectiveFromLocalDate:string},onLocalDate:string):Promise<ToppiEnrollmentProjection>{
    const date=canonicalToppiLocalDate(onLocalDate,"onLocalDate"),replayed=await this.repository.replayEnrollmentCommand("PLACE",input,date);if(replayed)return this.project(replayed,this.clock().toISOString());const current=await this.requiredRecord(input.enrollmentId,date);if(current.revision!==input.enrollmentExpectedRevision)stale();await this.requireAvailableSlot(input.deliverySlotId,current.centerId,input.effectiveFromLocalDate);const record=await this.repository.placeEnrollment({...input,context,centerId:current.centerId,studentProfileId:current.studentProfileId,program:current.program,level:current.level,effectiveFromLocalDate:canonicalToppiLocalDate(input.effectiveFromLocalDate,"effectiveFromLocalDate")},date);return this.project(record,this.clock().toISOString());
  }

  async transferPlacement(context:RequestContext,input:CommandInput&{enrollmentId:ToppiEnrollmentId;sourcePlacementId:ToppiEnrollmentPlacementId;sourceExpectedRevision:number;destinationSlotId:ToppiDeliverySlotId;transferLocalDate:string;reason:string},onLocalDate:string):Promise<ToppiEnrollmentProjection>{
    canonicalToppiLocalDate(onLocalDate,"onLocalDate");const transferDate=canonicalToppiLocalDate(input.transferLocalDate,"transferLocalDate"),replayed=await this.repository.replayEnrollmentCommand("TRANSFER",input,transferDate);if(replayed)return this.project(replayed,this.clock().toISOString());const current=await this.requiredRecord(input.enrollmentId,transferDate);if(!current.currentPlacement||current.currentPlacement.id!==input.sourcePlacementId)placementInvalid();if(current.currentPlacement.revision!==input.sourceExpectedRevision)stale();await this.requireAvailableSlot(input.destinationSlotId,current.centerId,transferDate);const record=await this.repository.transferPlacement({...input,context,centerId:current.centerId,studentProfileId:current.studentProfileId,program:current.program,level:current.level,transferLocalDate:transferDate,reason:requiredText(input.reason,"reason",500)},transferDate);return this.project(record,this.clock().toISOString());
  }

  async prepareRenewal(context:RequestContext,input:CommandInput&{predecessorEnrollmentId:ToppiEnrollmentId;predecessorExpectedRevision:number;commercialReference?:string|null},onLocalDate:string):Promise<ToppiEnrollmentProjection>{
    const date=canonicalToppiLocalDate(onLocalDate,"onLocalDate"),replayed=await this.repository.replayEnrollmentCommand("RENEW",input,date);if(replayed)return this.project(replayed,this.clock().toISOString());const predecessor=await this.requiredRecord(input.predecessorEnrollmentId,date);if(predecessor.revision!==input.predecessorExpectedRevision)stale();const successor=successorToppiLevel(predecessor.level);if(successor===null)successorInvalid();if(predecessor.lifecycle!=="ACTIVE"&&predecessor.lifecycle!=="COMPLETED")successorInvalid();const eligibilityCheckedAt=canonicalToppiInstant(this.clock().toISOString(),"eligibilityCheckedAt"),eligibility=await this.requireEligible(predecessor.studentProfileId,eligibilityCheckedAt);const record=await this.repository.prepareRenewal({...input,context,studentProfileId:predecessor.studentProfileId,centerId:predecessor.centerId,program:predecessor.program,successorLevel:successor,predecessorPackageId:predecessor.package.id,eligibilityCheckedAt,commercialReference:optionalText(input.commercialReference,200)},date);return this.project(record,eligibilityCheckedAt,eligibility);
  }

  private async requiredRecord(id:ToppiEnrollmentId,date:string):Promise<ToppiEnrollmentRecord>{const value=await this.repository.getEnrollment(id,date);if(!value)notFound("Toppi Enrollment");return value;}
  private async requireAvailableSlot(id:ToppiDeliverySlotId,centerId:CanonicalId<"center">,dateValue:string):Promise<ToppiDeliverySlot>{const slot=await this.repository.getSlot(id,canonicalToppiLocalDate(dateValue,"effectiveFromLocalDate"));if(!slot)notFound("Toppi Delivery Slot");if(slot.centerId!==centerId||slot.status!=="ACTIVE")placementInvalid();return slot;}
  private async requireEligible(studentProfileId:CanonicalId<"student_profile">,effectiveAtValue:string):Promise<ToppiLearnerEligibility>{const effectiveAt=canonicalToppiInstant(effectiveAtValue,"effectiveAt"),value=await this.learners.getEligibility(studentProfileId,effectiveAt);if(!value||value.student.status!=="ACTIVE")studentIneligible();if(value.activeGuardianCount<1)guardianRequired();return value;}
  private async project(record:ToppiEnrollmentRecord,effectiveAt:string,known?:ToppiLearnerEligibility):Promise<ToppiEnrollmentProjection>{const learner=known??await this.learners.getEligibility(record.studentProfileId,canonicalToppiInstant(effectiveAt,"effectiveAt"));if(!learner)studentIneligible();const next=record.lifecycle==="ACTIVE"||record.lifecycle==="COMPLETED"?successorToppiLevel(record.level):null,renewalState=record.successorEnrollmentId?"DRAFT_PREPARED":record.level===10&&record.lifecycle==="COMPLETED"?"PROGRAM_COMPLETE":next?"ELIGIBLE":"NOT_ELIGIBLE";return{id:record.id,student:{id:learner.student.id,displayName:learner.student.displayName,birthYear:learner.student.birthYear,birthMonth:learner.student.birthMonth,birthPrecision:learner.student.birthPrecision,guardianSummary:{activeCount:learner.activeGuardianCount,primaryDisplayName:learner.primaryGuardianDisplayName}},centerId:record.centerId,program:record.program,stage:deriveToppiProgramStage(record.program,record.level),instructionalBand:deriveToppiInstructionalBand(record.level),level:record.level,lifecycle:record.lifecycle,serviceStartsOnLocalDate:record.serviceStartsOnLocalDate,revision:record.revision,package:{...record.package,unitProgress:Math.min(12,Math.max(0,record.package.consumedUnits))},currentPlacement:record.currentPlacement,predecessorEnrollmentId:record.predecessorEnrollmentId,successorEnrollmentId:record.successorEnrollmentId,nextEligibleLevel:next,renewalState,projectedCompletionLocalDate:null,createdAt:record.createdAt,updatedAt:record.updatedAt};}
}

function time(value:string):boolean{return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);}
function requiredText(value:string,field:string,max:number):string{const result=value.trim();if(!result||result.length>max)invalid(`Toppi ${field} is invalid`);return result;}
function optionalText(value:string|null|undefined,max:number):string|null{if(value==null||!value.trim())return null;return requiredText(value,"text",max);}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function notFound(subject:string):never{throw new DomainError({code:ErrorCode.NotFound,message:`${subject} was not found`,category:"not_found",httpStatus:404});}
function studentIneligible():never{throw new DomainError({code:ErrorCode.ToppiStudentIneligible,message:"Student is not eligible for Toppi enrollment",category:"conflict",httpStatus:409});}
function guardianRequired():never{throw new DomainError({code:ErrorCode.ToppiGuardianRequired,message:"An active Guardian relationship is required",category:"conflict",httpStatus:409});}
function stale():never{throw new DomainError({code:ErrorCode.ToppiStaleRevision,message:"Toppi revision is stale",category:"conflict",httpStatus:409});}
function packageTransition():never{throw new DomainError({code:ErrorCode.ToppiPackageTransitionInvalid,message:"Toppi package transition is invalid",category:"conflict",httpStatus:409});}
function placementInvalid():never{throw new DomainError({code:ErrorCode.ToppiPlacementIntervalInvalid,message:"Toppi placement is invalid",category:"conflict",httpStatus:409});}
function successorInvalid():never{throw new DomainError({code:ErrorCode.ToppiSuccessorInvalid,message:"Toppi successor Level is invalid",category:"conflict",httpStatus:409});}
function mandatoryBreak():never{throw new DomainError({code:ErrorCode.ToppiMandatoryBreakRequired,message:"Successor activation requires the mandatory operating-week break",category:"conflict",httpStatus:409});}
