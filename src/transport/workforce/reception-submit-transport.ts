import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { WorkforceEffectiveWorkWindowService } from "../../modules/workforce/application/effective-work-window-service";
import { ReceptionScheduledSlotReader } from "../../modules/workforce/application/reception-scheduled-slot-reader";
import type { WorkforceShiftOperationsService } from "../../modules/workforce/application/shift-operations-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId } from "../../platform/ids/canonical-id";
import type { RequestContext } from "../../app/request-context";
import { submitReceptionIntake } from "../../modules/acquisition/application/reception-intake-command";
import { hasCurrentReceptionWindow } from "../../modules/workforce/application/reception-intake-window";
import { StaffCenterAssignmentReader } from "../../modules/access-control/application/staff-center-assignment";
import { WorkforceStaffMemberAccessProofProvider } from "../../modules/workforce/application/staff-member-access-proof-provider";

function invalid(): never {
  throw new DomainError({code:ErrorCode.InvalidInput, message:"Invalid reception submission", category:"validation", httpStatus:400});
}

// The VN pilot uses local civil time. Re-read the clock after resolving the assignment.
function localMinute() {
  return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 16);
}

export async function dispatchReceptionSubmit(
  env: Env & { RECEPTION_CONFIRMATION_SECRET?: string },
  access: AccessService, principal: AccessPrincipal,
  shifts: Pick<WorkforceShiftOperationsService,"listOwnAssignments">,
  method: string, input: Record<string,unknown>,
  context: RequestContext,
) {
  const secret = env.RECEPTION_CONFIRMATION_SECRET;
  if ((env.APP_ENV !== "staging" && env.APP_ENV !== "development") ||
      typeof secret !== "string" || secret.trim().length < 32) {
    throw new DomainError({code:ErrorCode.NotFound, message:"Reception unavailable", category:"not_found", httpStatus:404});
  }
  if (method !== "POST") {
    throw new DomainError({code:ErrorCode.MethodNotAllowed, message:"POST required", category:"validation", httpStatus:405});
  }
  const {centerId, shiftTemplateId, assignmentId, workDate, phone, consent} = input;
  if (Object.keys(input).length !== 9 || typeof centerId !== "string" || !isCanonicalId(centerId) ||
      typeof shiftTemplateId !== "string" || !isCanonicalId(shiftTemplateId) ||
      typeof assignmentId !== "string" || !isCanonicalId(assignmentId) ||
      workDate !== localMinute().slice(0,10) || typeof workDate !== "string" ||
      consent !== true || typeof phone !== "string" || phone.length > 15 ||
      !/^0[35789][0-9]{8}$/.test(phone)) invalid();
  const scope = {
    centerId: parseCanonicalId<"center">(centerId), workDate,
    shiftTemplateId: parseCanonicalId<"shift_template">(shiftTemplateId),
    assignmentId: parseCanonicalId<"shift_assignment">(assignmentId),
  };
  const {name,token,interest,requestId}=input;
  if (typeof requestId!=="string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(requestId) ||
      (interest!=="TRIAL" && interest!=="ADVICE" && interest!=="GENERAL")) invalid();
  const identity = typeof name==="string" && name.trim() && name.length<=80 && token===undefined
    ? {name:name.trim()} : typeof token==="string" && /^[0-9]{1,16}\.[a-f0-9]{64}$/.test(token) && name===undefined
      ? {token} : invalid();
  function denied():never {
    throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Reception unavailable",category:"forbidden",httpStatus:403});
  }
  const staffId=principal.staffMemberId;
  if (!staffId || principal.externalProvider==="support" || context.environment!==env.APP_ENV ||
      (context.actor && (context.actor.actorType!=="user" || context.actor.support || context.actor.actorId!==principal.userId))) denied();
  const slots=new ReceptionScheduledSlotReader(env.DB,shifts);
  const work=new WorkforceEffectiveWorkWindowService(env.DB);
  const authorize=async()=>{
    const current=await access.validatePrincipal(principal);
    if (current.staffMemberId!==staffId || current.userId!==principal.userId) denied();
    const proof=await new WorkforceStaffMemberAccessProofProvider(env.DB).getProof(staffId);
    if (!proof?.active) denied();
    await new StaffCenterAssignmentReader(env.DB).require(staffId,scope.centerId,new Date().toISOString());
    const resource={centerId:scope.centerId,targetStaffMemberId:staffId};
    await access.authorizeSurface(current,"TOS",resource,proof);
    await access.authorize(current,"workforce.reception.intake.submit_self",resource);
    if (!await hasCurrentReceptionWindow(slots,work,current,scope,localMinute)) denied();
  };
  const actor={actorType:"user" as const,actorId:principal.userId,subject:principal.externalSubject};
  try {
    const data=await submitReceptionIntake(env.DB,{...context,actor},
      {centerId:scope.centerId,assignmentId:scope.assignmentId,staffId},
      {phone,consent,requestId,interest,...identity},secret,authorize);
    return {data};
  } catch(error) {
    if (error instanceof DomainError) throw error;
    throw new DomainError({code:ErrorCode.Conflict,message:"Reception submission unavailable",category:"conflict",httpStatus:409});
  }
}
