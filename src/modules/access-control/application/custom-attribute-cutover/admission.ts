// PAP-2098 / PLT-ATTR. Server-owned fixed admission. A separately reviewed
// successor must supply the exact approved receipt; request bodies cannot open it.
import type { AccessPrincipal } from "../../domain/types";
import type { RequestContext } from "../../../../app/request-context";
import { DomainError } from "../../../../platform/errors/domain-error";
import { ErrorCode } from "../../../../platform/errors/error-codes";
export const CUTOVER_POLICY = "PAP-2098-ONE-SHOT-STAGING-CUSTOM-ATTRIBUTE";
export interface ReviewedCutoverAdmission {
  policy: typeof CUTOVER_POLICY;
  digest: string;
  founderUserId: string;
  approvalReceipt: string;
  approvedAt: string;
  expiresAt: string;
}
export function currentCutoverAdmission(): ReviewedCutoverAdmission | null { return null; }
export function requireReviewedCutoverAdmission(context: RequestContext, principal: AccessPrincipal,
  requestedDigest: unknown, admission: ReviewedCutoverAdmission | null, now: string): ReviewedCutoverAdmission {
  const start=Date.parse(admission?.approvedAt??""),end=Date.parse(admission?.expiresAt??""),at=Date.parse(now);
  if(context.environment!=="staging"||context.actor?.actorType!=="user"||context.actor.support
    ||principal.externalProvider==="support"||context.actor.actorId!==principal.userId||context.actor.subject!==principal.externalSubject
    ||!admission||admission.policy!==CUTOVER_POLICY||admission.founderUserId!==principal.userId
    ||!/^PAP-2098#[0-9]+$/.test(admission.approvalReceipt)
    ||typeof requestedDigest!=="string"||!/^[a-f0-9]{64}$/.test(requestedDigest)||requestedDigest!==admission.digest
    ||!Number.isFinite(start)||!Number.isFinite(end)||!Number.isFinite(at)||at<start||at>=end||end-start>15*60*1000) {
    throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Exact Staging cutover admission required",category:"forbidden",httpStatus:403});
  }
  return admission;
}
