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
/** Only the protected Staging release controller may set this binding on an exact
 * verified source version. No configuration is committed; absent/malformed is denied.
 * Cloudflare metadata tag is a release marker, not by itself proof of source SHA.
 * The controller must independently verify the uploaded version and 100% serving.
 */
export interface CutoverBinding {
  APP_ENV: string;
  PAP2098_STAGING_CUTOVER_ADMISSION?: unknown;
  CF_VERSION_METADATA?: {id?:string;tag?:string};
}
export function currentCutoverAdmission(env?: CutoverBinding): ReviewedCutoverAdmission | null {
  if(env?.APP_ENV!=="staging"||typeof env.PAP2098_STAGING_CUTOVER_ADMISSION!=="string"
    ||!env.CF_VERSION_METADATA?.id||!env.CF_VERSION_METADATA.tag)return null;
  try {
    const value:unknown=JSON.parse(env.PAP2098_STAGING_CUTOVER_ADMISSION);
    if(!value||typeof value!=="object"||Array.isArray(value))return null;
    const a=value as Record<string,unknown>;
    const keys=["policy","digest","founderUserId","approvalReceipt","approvedAt","expiresAt","sourceSha","versionTag"];
    if(Object.keys(a).length!==keys.length||keys.some(k=>typeof a[k]!=="string"))return null;
    const {policy,digest,founderUserId,approvalReceipt,approvedAt,expiresAt,sourceSha,versionTag}=a as Record<typeof keys[number],string>;
    if(policy!==CUTOVER_POLICY||!/^[a-f0-9]{64}$/.test(digest!)||!/^[a-f0-9]{40}$/.test(sourceSha!)
      ||!/^PAP-2098#[0-9]+$/.test(approvalReceipt!)||!founderUserId
      ||versionTag!=="pap2098-cutover-"+sourceSha!.slice(0,12)+"-"+approvalReceipt!.split("#")[1]
      ||versionTag!==env.CF_VERSION_METADATA.tag||!approvedAt||!expiresAt)return null;
    return {policy,digest:digest!,founderUserId,approvalReceipt:approvalReceipt!,approvedAt,expiresAt};
  }catch{return null;}
}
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
