/** PAP-1668 compatibility wrapper around the shared internal engine. */
import { prepareEntityValueMutation, type DefinitionSnapshot } from "./entity-value-persistence";
import type { ValueCommand } from "../domain/attribute-value-command";

type StudentValueTarget={
 definitionId:string;studentId:string;centerId:string;actorUserId:string;
 newValueId:string;auditEventId:string;occurredAt:string;
};
export function prepareStudentValueMutation(
 db:D1Database,t:StudentValueTarget,definition:DefinitionSnapshot,storedRevision:number|null,command:ValueCommand,
):[D1PreparedStatement,D1PreparedStatement]{
 return prepareEntityValueMutation(db,{
  definitionId:t.definitionId,entityType:"Student",entityId:t.studentId,centerId:t.centerId,
  actorUserId:t.actorUserId,surface:"BO",effectiveAt:t.occurredAt,newValueId:t.newValueId,auditEventId:t.auditEventId,
 },definition,storedRevision,command);
}
