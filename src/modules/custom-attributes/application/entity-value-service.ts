/** PAP-1668 / PAP-1665 PLT-ATTR: authorized service, not mounted in transport.
 * All identity, surface, action and actor inputs come from the server boundary.
 */
import { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { planValueMutation, parseValueCommand } from "../domain/attribute-value-command";
import { authorizeEntityValueAction } from "./entity-value-authority";
import { prepareEntityValueMutation } from "./entity-value-persistence";
import { loadEntityValueMutationSnapshot } from "./entity-value-snapshot";
import type { EntityValueTarget, EntityScopeTarget } from "./entity-value-scope";
import { readScopedEntityValues } from "./entity-value-read";

export type ValueServiceTarget=Omit<EntityValueTarget,"actorUserId"|"effectiveAt">;
function missing():never{
 throw new DomainError({code:ErrorCode.NotFound,message:"Applicable custom attribute not found in authorized scope",category:"not_found",httpStatus:404});
}
function conflict():never{
 throw new DomainError({code:ErrorCode.Conflict,message:"Custom attribute changed or is no longer writable",category:"conflict",httpStatus:409});
}

export class EntityValueService {
 private readonly access:AccessService;
 private readonly writer:D1AtomicWriter;
 constructor(private readonly db:D1Database){
  this.access=new AccessService(db);
  this.writer=new D1AtomicWriter(db);
 }

 async list(principal:AccessPrincipal,target:Omit<EntityScopeTarget,"actorUserId"|"effectiveAt">,page:{limit:number;afterDefinitionId?:string}){
  const at=new Date().toISOString();
  await authorizeEntityValueAction(this.access,principal,target,"READ",at);
  let writable=true;
  try{await authorizeEntityValueAction(this.access,principal,target,"WRITE",at);}
  catch(error){if(error instanceof DomainError&&error.httpStatus===403)writable=false;else throw error;}
  return readScopedEntityValues(this.db,{...target,actorUserId:principal.userId,effectiveAt:at},writable,page);
 }

 async mutate(principal:AccessPrincipal,target:ValueServiceTarget,raw:unknown){
  const at=new Date().toISOString();
  await authorizeEntityValueAction(this.access,principal,target,"WRITE",at);
  const command=parseValueCommand(raw);
  const scoped:EntityValueTarget={...target,actorUserId:principal.userId,effectiveAt:at};
  const current=await loadEntityValueMutationSnapshot(this.db,scoped);
  if(!current)missing();
  const plan=planValueMutation(current.definition,current.storedRevision,command);
  // Recheck effective native action after snapshot; live business predicates
  // and CAS are checked by SQL in the subsequent atomic batch. This is not
  // a claim of atomic protection against a simultaneous ACL revocation.
  const writeAt=new Date().toISOString();
  await authorizeEntityValueAction(this.access,principal,target,"WRITE",writeAt);
  const auditEventId=createCanonicalId<"attribute_audit_event">();
  const results=await this.writer.commit(prepareEntityValueMutation(this.db,{
   ...scoped,effectiveAt:writeAt,newValueId:createCanonicalId<"entity_attribute_value">(),auditEventId,
  },current.definition,current.storedRevision,command));
  if(results.length===2&&results.every(r=>r.meta.changes===0))conflict();
  if(results.length!==2||results.some(r=>r.meta.changes!==1))
   throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"Custom attribute outcome requires verification",category:"infrastructure",httpStatus:503});
  // Read the immutable audit receipt, not a potentially superseded value.
  const receipt=await this.db.prepare("SELECT entity_value_id,resulting_version FROM attribute_audit_events WHERE id=? AND definition_id=? AND actor_user_id=? AND center_id=? AND action=? AND occurred_at=?")
   .bind(auditEventId,target.definitionId,principal.userId,target.centerId,plan.action,writeAt)
   .first<{entity_value_id:string;resulting_version:number}>();
  if(!receipt||receipt.resulting_version!==plan.nextRevision)
   throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"Custom attribute receipt unavailable",category:"infrastructure",httpStatus:503});
  return {valueId:receipt.entity_value_id,revision:receipt.resulting_version,definitionRevision:current.definition.revision,auditEventId};
 }
}
