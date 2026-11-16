/** PAP-1668 compatibility wrapper around the shared internal snapshot. */
import { loadEntityValueMutationSnapshot } from "./entity-value-snapshot";

export async function loadStudentValueMutationSnapshot(
 db:D1Database,t:{definitionId:string;studentId:string;centerId:string;actorUserId:string},
){
 return loadEntityValueMutationSnapshot(db,{
  definitionId:t.definitionId,entityType:"Student",entityId:t.studentId,centerId:t.centerId,
  actorUserId:t.actorUserId,surface:"BO",effectiveAt:new Date().toISOString(),
 });
}
