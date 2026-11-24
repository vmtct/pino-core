/** PAP-1668 / PAP-1665 PLT-ATTR: internal, closed entity-scope adapter.
 * Membership is not an ACL grant. No route may use this without the separate
 * native feature/action admission and trusted server context.
 */
import { isCanonicalId } from "../../../platform/ids/canonical-id";
import { AttributeContractError, type EntityType, type Surface } from "../domain/attribute-definition-contract";

export interface EntityValueTarget {
 definitionId:string; entityType:EntityType; entityId:string; centerId:string;
 actorUserId:string; surface:Surface; effectiveAt:string;
}

export type EntityScopeTarget=Omit<EntityValueTarget,"definitionId">;
type EntityScope = { sql:string; args:string[] };
const studentScope = (t:EntityScopeTarget):EntityScope => ({
 sql:"EXISTS(SELECT 1 FROM student_profile_identity_view s JOIN student_center_affiliations a ON a.student_profile_id=s.id WHERE s.id=? AND s.status='ACTIVE' AND a.center_id=?)",
 args:[t.entityId,t.centerId],
});
const parentScope = (t:EntityScopeTarget):EntityScope => {
 // Same eligibility as ParentCenterMembershipReadService, evaluated in the
 // atomic statement rather than trusting a previously read membership.
 const localDate=new Intl.DateTimeFormat("en-CA",{
  timeZone:"Asia/Ho_Chi_Minh",year:"numeric",month:"2-digit",day:"2-digit",
 }).format(new Date(t.effectiveAt));
 return {
  sql:"EXISTS(SELECT 1 FROM parent_user_identity_view p WHERE p.id=? AND p.status='ACTIVE' AND ("+
   "EXISTS(SELECT 1 FROM parent_center_affiliations pa WHERE pa.parent_user_id=p.id AND pa.status='ACTIVE' AND pa.center_id=?) "+
   "OR EXISTS(SELECT 1 FROM guardian_relationships gr JOIN student_profile_identity_view sp ON sp.id=gr.student_id AND sp.status='ACTIVE' "+
   "WHERE gr.parent_user_id=p.id AND gr.status='ACTIVE' AND gr.effective_from<=? AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?) AND ("+
   "EXISTS(SELECT 1 FROM student_center_affiliations sa WHERE sa.student_profile_id=sp.id AND sa.center_id=?) "+
   "OR EXISTS(SELECT 1 FROM subscriptions sb JOIN enrollments en ON en.subscription_id=sb.id JOIN running_classes rc ON rc.id=en.running_class_id "+
   "WHERE sb.student_profile_id=sp.id AND sb.lifecycle='ACTIVE' AND en.effective_from_local_date<=? AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>?) AND rc.center_id=?)))))",
  args:[t.entityId,t.centerId,t.effectiveAt,t.effectiveAt,t.centerId,localDate,localDate,t.centerId],
 };
};
const adapters:Readonly<Partial<Record<EntityType,(target:EntityScopeTarget)=>EntityScope>>>=Object.freeze({
 Student:studentScope,Parent:parentScope,
});

/** Static SQL only; every input is bound. No client-provided predicate,
 * permission, role, adapter or alternate surface is accepted.
 */
export function resolveEntityScope(t:EntityScopeTarget):EntityScope {
 if(![t.entityId,t.centerId,t.actorUserId].every(v=>typeof v==="string"&&isCanonicalId(v))||
    typeof t.effectiveAt!=="string"||!Number.isFinite(Date.parse(t.effectiveAt))||
    new Date(t.effectiveAt).toISOString()!==t.effectiveAt)
  throw new AttributeContractError("ATTRIBUTE_VALUE_TARGET_INVALID",400);
 if(t.surface!=="BO"||!Object.prototype.hasOwnProperty.call(adapters,t.entityType))
  throw new AttributeContractError("ATTRIBUTE_VALUE_ADAPTER_UNAVAILABLE",422);
 const adapter=adapters[t.entityType];
 if(!adapter)throw new AttributeContractError("ATTRIBUTE_VALUE_ADAPTER_UNAVAILABLE",422);
 const scope=adapter(t);
 return {
  sql:"EXISTS(SELECT 1 FROM centers c WHERE c.id=? AND c.status='active') AND "+
   "EXISTS(SELECT 1 FROM access_users u WHERE u.id=? AND u.status='active') AND "+scope.sql,
  args:[t.centerId,t.actorUserId,...scope.args],
 };
}

/** Definition identity remains mandatory for all single-value commands. */
export function resolveEntityValueScope(t:EntityValueTarget):EntityScope {
 if(typeof t.definitionId!=="string"||!isCanonicalId(t.definitionId))
  throw new AttributeContractError("ATTRIBUTE_VALUE_TARGET_INVALID",400);
 return resolveEntityScope(t);
}
