import type { AccessService } from "../../modules/access-control/application/access-service";
import { StaffCenterAssignmentReader } from "../../modules/access-control/application/staff-center-assignment";
import { lookupOnReceptionShift } from "../../modules/acquisition/application/reception-shift-lookup";
import { WorkforceStaffMemberAccessProofProvider } from "../../modules/workforce/application/staff-member-access-proof-provider";

type ShiftContext = Parameters<typeof lookupOnReceptionShift>[1];

// Internal transport binding. Only the contact and consent come from the body.
export function lookupStaffedReceptionContact(
  db: D1Database,
  access: AccessService,
  context: Omit<ShiftContext, "canLookupReceptionContact">,
  body: unknown,
) {
  return lookupOnReceptionShift(db, {
    ...context,
    async canLookupReceptionContact(actor, centerId) {
      const current = await access.validatePrincipal(actor);
      const staffId = current.staffMemberId;
      if (!staffId || staffId !== actor.staffMemberId || current.userId !== actor.userId) return false;
      const proof = await new WorkforceStaffMemberAccessProofProvider(db).getProof(staffId);
      if (!proof?.active) return false;
      await new StaffCenterAssignmentReader(db).require(staffId, centerId, new Date().toISOString());
      const resource = {centerId, targetStaffMemberId: staffId};
      await access.authorizeSurface(current, "TOS", resource, proof);
      await access.authorize(current, "workforce.reception.intake.lookup_self", resource);
      return true;
    },
  }, body);
}
