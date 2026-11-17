/** PAP-1668 / PAP-1665: scoped, bounded internal read projection. */
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { isCanonicalId } from "../../../platform/ids/canonical-id";
import { parseAttributeDefinitionDraft } from "../domain/attribute-definition-contract";
import { resolveEntityScope, type EntityScopeTarget } from "./entity-value-scope";

type Row={
 id:string;display_name:string;attribute_key:string;entity_type:string;value_type:string;
 scope:string;center_id:string|null;status:string;required:number;visibility_json:string;
 options_json:string;definition_revision:number;value_revision:number|null;value_json:string|null;
 value_id:string|null;updated_at:string|null;
};

export async function readScopedEntityValues(db:D1Database,target:EntityScopeTarget,
 writable:boolean,page:{limit:number;afterDefinitionId?:string}){
 if(!Number.isSafeInteger(page.limit)||page.limit<1||page.limit>100||
    (page.afterDefinitionId!==undefined&&!isCanonicalId(page.afterDefinitionId)))
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid attribute page",category:"validation",httpStatus:400});
 const scope=resolveEntityScope(target);
 const member=await db.prepare("SELECT 1 AS present WHERE "+scope.sql).bind(...scope.args).first<{present:number}>();
 if(!member)
  throw new DomainError({code:ErrorCode.NotFound,message:"Entity not found in authorized scope",category:"not_found",httpStatus:404});
 const cursor=page.afterDefinitionId??"";
 const result=await db.prepare(
  "SELECT d.id,d.display_name,d.attribute_key,d.entity_type,d.value_type,d.scope,d.center_id,d.status,d.required,"+
  "d.visibility_json,d.options_json,d.version AS definition_revision,v.version AS value_revision,"+
  "v.value_json,v.id AS value_id,v.updated_at "+
  "FROM attribute_definitions d LEFT JOIN entity_attribute_values v "+
  "ON v.definition_id=d.id AND v.entity_type=? AND v.entity_id=? AND v.center_id=? "+
  "WHERE d.entity_type=? AND (d.scope='GLOBAL' OR d.center_id=?) "+
  "AND EXISTS(SELECT 1 FROM json_each(d.visibility_json) WHERE value=?) "+
  "AND (d.status IN ('PILOT','ACTIVE') OR (d.status IN ('DEPRECATED','ARCHIVED') AND v.id IS NOT NULL)) "+
  "AND d.id>? AND "+scope.sql+" ORDER BY d.id LIMIT ?"
 ).bind(target.entityType,target.entityId,target.centerId,target.entityType,target.centerId,target.surface,
  cursor,...scope.args,page.limit+1).all<Row>();
 const rows=result.results;
 const items=rows.slice(0,page.limit).map(row=>{
  const definition=parseAttributeDefinitionDraft({
   displayName:row.display_name,attributeKey:row.attribute_key,entityType:row.entity_type,
   valueType:row.value_type,scope:row.scope,centerId:row.center_id,required:row.required===1,
   visibility:JSON.parse(row.visibility_json) as unknown,options:JSON.parse(row.options_json) as unknown,
  });
  return {definitionId:row.id,...definition,status:row.status,definitionRevision:row.definition_revision,
   valueId:row.value_id,value:row.value_json===null?null:JSON.parse(row.value_json) as unknown,
   valueRevision:row.value_revision??0,updatedAt:row.updated_at,
   writable:writable&&(row.status==="PILOT"||row.status==="ACTIVE")};
 });
 return {items,nextAfterDefinitionId:rows.length>page.limit?items[items.length-1]!.definitionId:null};
}
