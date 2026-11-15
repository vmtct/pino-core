/** PAP-1668 / PAP-1665 PLT-ATTR: Student BO sidecar persistence preparation.
 * Internal only. This is NOT authorization: no transport may call this until
 * canonical feature/role/selected-Center authority has been admitted and checked.
 * Both statements must execute together, in order, in one D1AtomicWriter batch.
 */
import { isCanonicalId } from "../../../platform/ids/canonical-id";
import { AttributeContractError, type DefinitionDraft } from "../domain/attribute-definition-contract";
import { planValueMutation, type ValueCommand } from "../domain/attribute-value-command";

type DefinitionSnapshot = Pick<DefinitionDraft,"valueType"|"required"|"options"> & {
 revision:number; status:string;
};
type StudentValueTarget = {
 definitionId:string; studentId:string; centerId:string; actorUserId:string;
 newValueId:string; auditEventId:string; occurredAt:string;
};

/** IDs, definition snapshot and stored revision must come from trusted Core,
 * not directly from request payload. Live entity/scope/version predicates are
 * independently rechecked within the eventual atomic batch.
 */
export function prepareStudentValueMutation(
 db:D1Database, target:StudentValueTarget, definition:DefinitionSnapshot,
 storedRevision:number|null, command:ValueCommand
):[D1PreparedStatement,D1PreparedStatement] {
 const {definitionId,studentId,centerId,actorUserId,newValueId,auditEventId,occurredAt}=target;
 if(![definitionId,studentId,centerId,actorUserId,newValueId,auditEventId].every(isCanonicalId)||
    !Number.isFinite(Date.parse(occurredAt))||new Date(occurredAt).toISOString()!==occurredAt)
  throw new AttributeContractError("ATTRIBUTE_VALUE_TARGET_INVALID",400);
 const plan=planValueMutation(definition,storedRevision,command);
 const expected=command.expectedValueRevision;
 const guard="EXISTS(SELECT 1 FROM attribute_definitions d WHERE d.id=? AND d.version=? AND d.entity_type='Student' AND d.status IN ('PILOT','ACTIVE') AND (d.scope='GLOBAL' OR d.center_id=?) AND EXISTS(SELECT 1 FROM json_each(d.visibility_json) WHERE value='BO')) "+
 "AND EXISTS(SELECT 1 FROM student_profiles s JOIN student_center_affiliations a ON a.student_profile_id=s.id JOIN centers c ON c.id=a.center_id WHERE s.id=? AND s.status='ACTIVE' AND a.center_id=? AND c.status='active') "+
 "AND EXISTS(SELECT 1 FROM access_users u WHERE u.id=? AND u.status='active')";
 const guardArgs=[definitionId,definition.revision,centerId,studentId,centerId,actorUserId];
 const change=expected===0?
 db.prepare("INSERT INTO entity_attribute_values(id,definition_id,entity_type,entity_id,center_id,value_json,version,created_at,updated_at,created_by_user_id,updated_by_user_id) SELECT ?,?,'Student',?,?,?,1,?,?,?,? WHERE "+guard+" AND NOT EXISTS(SELECT 1 FROM entity_attribute_values WHERE definition_id=? AND entity_type='Student' AND entity_id=? AND center_id=?)")
 .bind(newValueId,definitionId,studentId,centerId,plan.valueJson,occurredAt,occurredAt,actorUserId,actorUserId,...guardArgs,definitionId,studentId,centerId):
 db.prepare("UPDATE entity_attribute_values SET value_json=?,version=version+1,updated_at=?,updated_by_user_id=? WHERE definition_id=? AND entity_type='Student' AND entity_id=? AND center_id=? AND version=? AND "+guard)
 .bind(plan.valueJson,occurredAt,actorUserId,definitionId,studentId,centerId,expected,...guardArgs);
 const audit=db.prepare("INSERT INTO attribute_audit_events(id,definition_id,entity_value_id,action,resulting_version,actor_user_id,center_id,payload_json,occurred_at) SELECT ?,definition_id,id,?,version,updated_by_user_id,center_id,?,? FROM entity_attribute_values WHERE changes()=1 AND definition_id=? AND entity_type='Student' AND entity_id=? AND center_id=? AND version=? AND updated_by_user_id=? AND updated_at=?")
 .bind(auditEventId,plan.action,JSON.stringify({previousRevision:expected,definitionRevision:definition.revision}),occurredAt,definitionId,studentId,centerId,plan.nextRevision,actorUserId,occurredAt);
 return [change,audit];
}
