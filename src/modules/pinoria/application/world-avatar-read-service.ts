/** PAP-2153: selected-Center World read model, never legacy Character. Call only after scoped ACL admission. */
import {PinoriaWorldService} from "./pinoria-world-service";
import {PinoriaSelfSetService} from "./pinoria-self-set-service";
import {projectWorldManagementLoadout} from "./world-avatar-composition";
import {projectAvatarInstanceAudit} from "./world-avatar-instance-audit";
import {resolveAvatarWorldLearner,type AvatarWorldSubject} from "./world-avatar-learner-eligibility";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
export async function readAvatarWorld(db:D1Database,subject:AvatarWorldSubject,authorize:()=>Promise<void>){
 const assertScope=async()=>{await authorize();const s=await resolveAvatarWorldLearner(db,subject.selfId,subject.centerId);
  if(s.studentProfileId!==subject.studentProfileId||s.personId!==subject.personId||s.selfVersion!==subject.selfVersion||s.affiliationVersion!==subject.affiliationVersion)throw new DomainError({code:ErrorCode.Conflict,message:"Avatar scope changed; refresh",category:"conflict",httpStatus:409});
 };
 await assertScope();
 const worlds=new PinoriaWorldService(db);
 const [catalog,instances,set]=await Promise.all([worlds.catalog(),worlds.studentInstances(subject.studentProfileId),new PinoriaSelfSetService(db).read(subject.selfId,subject.centerId)]);
 const audited=await projectAvatarInstanceAudit(db,subject.studentProfileId,instances.instances);
 await assertScope();
 const existing=new Set(instances.instances.filter(i=>i.status!=="REVOKED").map(i=>i.worldId));
 return {selfId:subject.selfId,centerId:subject.centerId,studentProfileId:subject.studentProfileId,grantableWorlds:catalog.worlds.filter(w=>w.status==="ACTIVE"&&!existing.has(w.id)),instances:audited,...projectWorldManagementLoadout(set)};
}
