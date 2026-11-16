/** PAP-1668 / PAP-1665 PLT-ATTR: generic internal CAS + audit preparation.
 * No transport or live authority. The approved entity/action ACL must be
 * established first; both statements must run in one D1AtomicWriter batch.
 */
import { isCanonicalId } from "../../../platform/ids/canonical-id";
import { AttributeContractError, type DefinitionDraft } from "../domain/attribute-definition-contract";
import { planValueMutation, type ValueCommand } from "../domain/attribute-value-command";
import { resolveEntityValueScope, type EntityValueTarget } from "./entity-value-scope";

export type DefinitionSnapshot=Pick<DefinitionDraft,"valueType"|"required"|"options">&{revision:number;status:string};
export type ValueMutationTarget=EntityValueTarget&{newValueId:string;auditEventId:string};

export function prepareEntityValueMutation(
 db:D1Database,t:ValueMutationTarget,definition:DefinitionSnapshot,storedRevision:number|null,command:ValueCommand,
):[D1PreparedStatement,D1PreparedStatement] {
 const scope=resolveEntityValueScope(t);
 const {definitionId,entityType,entityId,centerId,actorUserId,newValueId,auditEventId,effectiveAt}=t;
 if(![newValueId,auditEventId].every(v=>typeof v==="string"&&isCanonicalId(v)))
  throw new AttributeContractError("ATTRIBUTE_VALUE_TARGET_INVALID",400);
 const plan=planValueMutation(definition,storedRevision,command);
 const expected=command.expectedValueRevision;
 const guard="EXISTS(SELECT 1 FROM attribute_definitions d WHERE d.id=? AND d.version=? AND d.entity_type=? AND d.status IN ('PILOT','ACTIVE') AND (d.scope='GLOBAL' OR d.center_id=?) AND EXISTS(SELECT 1 FROM json_each(d.visibility_json) WHERE value=?)) AND "+scope.sql;
 const guardArgs=[definitionId,definition.revision,entityType,centerId,t.surface,...scope.args];
 const key=[definitionId,entityType,entityId,centerId];
 const change=expected===0?
  db.prepare("INSERT INTO entity_attribute_values(id,definition_id,entity_type,entity_id,center_id,value_json,version,created_at,updated_at,created_by_user_id,updated_by_user_id) SELECT ?,?,?,?,?,?,1,?,?,?,? WHERE "+guard+" AND NOT EXISTS(SELECT 1 FROM entity_attribute_values WHERE definition_id=? AND entity_type=? AND entity_id=? AND center_id=?)")
  .bind(newValueId,...key,plan.valueJson,effectiveAt,effectiveAt,actorUserId,actorUserId,...guardArgs,...key):
  db.prepare("UPDATE entity_attribute_values SET value_json=?,version=version+1,updated_at=?,updated_by_user_id=? WHERE definition_id=? AND entity_type=? AND entity_id=? AND center_id=? AND version=? AND "+guard)
  .bind(plan.valueJson,effectiveAt,actorUserId,...key,expected,...guardArgs);
 const audit=db.prepare("INSERT INTO attribute_audit_events(id,definition_id,entity_value_id,action,resulting_version,actor_user_id,center_id,payload_json,occurred_at) SELECT ?,definition_id,id,?,version,updated_by_user_id,center_id,?,? FROM entity_attribute_values WHERE changes()=1 AND definition_id=? AND entity_type=? AND entity_id=? AND center_id=? AND version=? AND updated_by_user_id=? AND updated_at=?")
  .bind(auditEventId,plan.action,JSON.stringify({previousRevision:expected,definitionRevision:definition.revision}),effectiveAt,...key,plan.nextRevision,actorUserId,effectiveAt);
 return [change,audit];
}
