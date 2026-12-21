import { hasCurrentReceptionWindow } from "../../workforce/application/reception-intake-window";
import { normalizeAcquisitionPhone } from "../domain/acquisition";
import { lookupReceptionContact } from "./reception-contact-lookup";
import type { receptionConfirmation } from "./reception-confirmation";

type WindowArgs = Parameters<typeof hasCurrentReceptionWindow>;
interface ReceptionContext {
  principal: WindowArgs[2];
  scope: WindowArgs[3];
  slots: WindowArgs[0];
  work: WindowArgs[1];
  centerLocalMinute: WindowArgs[4];
  canLookupReceptionContact(principal: WindowArgs[2], center: WindowArgs[3]["centerId"]): Promise<boolean>;
  proof: ReturnType<typeof receptionConfirmation>;
}

// Server composition only. Never derive principal, permission or clock from the body.
export async function lookupOnReceptionShift(db: D1Database, context: ReceptionContext, body: unknown) {
  const { principal, scope, slots, work, centerLocalMinute, proof } = context;
  const actorId = principal.staffMemberId;
  if (!actorId) throw new Error("Reception unavailable");
  const input = body && typeof body === "object" ? { ...body } : null;
  if (!input || Array.isArray(body) || !("phone" in input) || typeof input.phone !== "string") {
    throw new TypeError("Invalid reception lookup");
  }
  const phone = input.phone;
  return lookupReceptionContact(db, {
    async requireCurrentCenter() {
      if (await context.canLookupReceptionContact(principal, scope.centerId) !== true ||
          !await hasCurrentReceptionWindow(slots, work, principal, scope, centerLocalMinute)) {
        throw new Error("Reception unavailable");
      }
      return scope.centerId;
    },
    issueConfirmation(match) {
      return proof.issue({
        ...match, actorId, assignmentId: scope.assignmentId,
        normalizedPhone: normalizeAcquisitionPhone(phone),
      });
    },
  }, input);
}
