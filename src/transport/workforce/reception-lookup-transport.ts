import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { receptionConfirmation } from "../../modules/acquisition/application/reception-confirmation";
import { WorkforceEffectiveWorkWindowService } from "../../modules/workforce/application/effective-work-window-service";
import { ReceptionScheduledSlotReader } from "../../modules/workforce/application/reception-scheduled-slot-reader";
import type { WorkforceShiftOperationsService } from "../../modules/workforce/application/shift-operations-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId } from "../../platform/ids/canonical-id";
import { lookupStaffedReceptionContact } from "./reception-contact-lookup";

function invalid(): never {
  throw new DomainError({code:ErrorCode.InvalidInput, message:"Invalid reception lookup", category:"validation", httpStatus:400});
}

// The VN pilot uses local civil time. Re-read the clock after resolving the assignment.
function localMinute() {
  return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 16);
}

export async function dispatchReceptionLookup(
  env: Env & { RECEPTION_CONFIRMATION_SECRET?: string },
  access: AccessService, principal: AccessPrincipal,
  shifts: Pick<WorkforceShiftOperationsService,"listOwnAssignments">,
  method: string, input: Record<string,unknown>,
  lookup: typeof lookupStaffedReceptionContact = lookupStaffedReceptionContact,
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
  if (Object.keys(input).length !== 6 || typeof centerId !== "string" || !isCanonicalId(centerId) ||
      typeof shiftTemplateId !== "string" || !isCanonicalId(shiftTemplateId) ||
      typeof assignmentId !== "string" || !isCanonicalId(assignmentId) ||
      workDate !== localMinute().slice(0,10) || typeof workDate !== "string" ||
      consent !== true || typeof phone !== "string" || phone.length > 15 ||
      !/^0[35789][0-9]{8}$/.test(phone.replace(/[ .-]/g,""))) invalid();
  const scope = {
    centerId: parseCanonicalId<"center">(centerId), workDate,
    shiftTemplateId: parseCanonicalId<"shift_template">(shiftTemplateId),
    assignmentId: parseCanonicalId<"shift_assignment">(assignmentId),
  };
  try {
    const data = await lookup(env.DB, access, {
      principal, scope, centerLocalMinute:localMinute, proof:receptionConfirmation(secret),
      slots:new ReceptionScheduledSlotReader(env.DB, shifts),
      work:new WorkforceEffectiveWorkWindowService(env.DB),
    }, {phone, consent});
    return {data};
  } catch (error) {
    if (error instanceof Error && error.message === "Reception unavailable") {
      throw new DomainError({code:ErrorCode.AccessPermissionDenied, message:"Reception unavailable", category:"forbidden", httpStatus:403});
    }
    throw error;
  }
}
