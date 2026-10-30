import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal,AccessResourceContext} from "../../modules/access-control/domain/types";
import type {CanonicalId} from "../../platform/ids/canonical-id";

/** Class-scoped read grants: all three permissions must cover the resolved class resource. */
export function runningClassEnrollmentReadScope(current:{
  id:CanonicalId<"running_class">;
  centerId:CanonicalId<"center">;
  pathProgramId:CanonicalId<"path_program">;
}):AccessResourceContext{
  return {centerId:current.centerId,pathId:current.pathProgramId,runningClassId:current.id};
}

/** One BO surface entitlement + three canonical feature grants for the same class scope. */
export async function authorizeRunningClassEnrollmentRead(
  access:AccessService,
  principal:AccessPrincipal,
  scope:AccessResourceContext
):Promise<void>{
  await access.authorizeSurface(principal,"BO",scope);
  await access.authorize(principal,"delivery.schedule.manage",scope);
  await access.authorize(principal,"membership.subscription.view",scope);
  await access.authorize(principal,"student.profile.view",scope);
}
