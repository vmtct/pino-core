/** PAP-1668 / PAP-1665 PLT-ATTR: internal Student BO mutation snapshot.
 * Not a route or authorization grant. Callers must establish feature authority
 * first. The atomic writer must recheck live scope and CAS after this read.
 */
import { isCanonicalId } from "../../../platform/ids/canonical-id";
import { AttributeContractError, parseAttributeDefinitionDraft } from "../domain/attribute-definition-contract";

type Row = {
 display_name:string; attribute_key:string; entity_type:string; value_type:string;
 scope:string; center_id:string|null; status:string; required:number;
 visibility_json:string; options_json:string; definition_revision:number;
 value_revision:number|null;
};

export async function loadStudentValueMutationSnapshot(
 db:D1Database, target:{definitionId:string;studentId:string;centerId:string;actorUserId:string}
) {
 const {definitionId,studentId,centerId,actorUserId}=target;
 if(![definitionId,studentId,centerId,actorUserId].every(isCanonicalId))
  throw new AttributeContractError("ATTRIBUTE_VALUE_TARGET_INVALID",400);
 // One read statement: absent value is distinguishable only inside admitted scope.
 // Never return stored PII or an out-of-scope definition.
 const row=await db.prepare(
  "SELECT d.display_name,d.attribute_key,d.entity_type,d.value_type,d.scope,d.center_id,d.status,d.required,"+
  "d.visibility_json,d.options_json,d.version AS definition_revision,v.version AS value_revision "+
  "FROM attribute_definitions d "+
  "LEFT JOIN entity_attribute_values v ON v.definition_id=d.id AND v.entity_type='Student' AND v.entity_id=? AND v.center_id=? "+
  "WHERE d.id=? AND d.entity_type='Student' AND d.status IN ('PILOT','ACTIVE') "+
  "AND (d.scope='GLOBAL' OR d.center_id=?) AND EXISTS(SELECT 1 FROM json_each(d.visibility_json) WHERE value='BO') "+
  "AND EXISTS(SELECT 1 FROM student_profiles s JOIN student_center_affiliations a ON a.student_profile_id=s.id JOIN centers c ON c.id=a.center_id WHERE s.id=? AND s.status='ACTIVE' AND a.center_id=? AND c.status='active') "+
  "AND EXISTS(SELECT 1 FROM access_users u WHERE u.id=? AND u.status='active')"
 ).bind(studentId,centerId,definitionId,centerId,studentId,centerId,actorUserId).first<Row>();
 if(!row)return null;
 if(!Number.isSafeInteger(row.definition_revision)||row.definition_revision<1||
    (row.value_revision!==null&&(!Number.isSafeInteger(row.value_revision)||row.value_revision<1))||
    (row.required!==0&&row.required!==1))
  throw new AttributeContractError("ATTRIBUTE_VALUE_SNAPSHOT_INVALID",409);
 const mapped=parseAttributeDefinitionDraft({
  displayName:row.display_name,attributeKey:row.attribute_key,entityType:row.entity_type,
  valueType:row.value_type,scope:row.scope,centerId:row.center_id,required:row.required===1,
  visibility:JSON.parse(row.visibility_json) as unknown,options:JSON.parse(row.options_json) as unknown
 });
 return {definition:{valueType:mapped.valueType,required:mapped.required,options:mapped.options,
  revision:row.definition_revision,status:row.status},storedRevision:row.value_revision};
}
