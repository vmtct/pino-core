// PAP-2240 / Participation-specific Core access boundary; no live grants.
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId,parseCanonicalId} from "../../platform/ids/canonical-id";
import type {ParticipationAuthority,ParticipationCaller} from "../../modules/learning-mission/application/mytime-workshop-participation-service";

export const WORKSHOP_PARTICIPATION_ACCESS={
  HO_VIEW:"learning.mytime_workshop.ho_view",
  BO_VIEW:"learning.mytime_workshop.bo_view",
  BO_MANAGE:"learning.mytime_workshop_participation.bo_manage",
} as const;
function deny():never{
  throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Participation action denied",category:"forbidden",httpStatus:403});
}
export class WorkshopParticipationAccessAdapter implements ParticipationAuthority {
  constructor(private readonly access:AccessService,private readonly principal:AccessPrincipal){}
  async authorizeHoRead(caller:ParticipationCaller):Promise<void>{
    if(caller.surface!=="HO"||caller.actorId!==this.principal.userId||
      caller.context.actor?.actorType!=="founder"||caller.context.actor.subject!==this.principal.userId) deny();
    await this.access.authorizeFounderHo(this.principal);
    await this.access.authorize(this.principal,WORKSHOP_PARTICIPATION_ACCESS.HO_VIEW,{});
  }
  private async authorizeCenter(caller:ParticipationCaller,permission:string,centerId:string):Promise<void>{
    const actor=caller.context.actor;
    if(caller.surface!=="BO"||caller.actorId!==this.principal.userId||actor?.actorType!=="user"||
      actor.actorId!==this.principal.userId||actor.support||this.principal.externalProvider==="support"||!isCanonicalId(centerId)) deny();
    const id=parseCanonicalId<"center">(centerId);
    await this.access.validatePrincipal(this.principal);
    await this.access.authorizeSurface(this.principal,"BO",{centerId:id});
    const now=new Date().toISOString();
    const scope=await this.access.getAuthorizedBoFeatureCenterScope(this.principal,permission,now);
    const direct=await this.access.getAuthorizedCenterScope(this.principal,permission,now);
    if(!scope.global&&!scope.centerIds.includes(id)) deny();
    if(direct.global&&!(await this.access.hasFounderCenterAuthority(this.principal,id))) deny();
    await this.access.authorize(this.principal,permission,{centerId:id},now);
  }
  async authorizeBoRead(caller:ParticipationCaller,centerId:string):Promise<void>{
    await this.authorizeCenter(caller,WORKSHOP_PARTICIPATION_ACCESS.BO_VIEW,centerId);
  }
  async authorizeBoManage(caller:ParticipationCaller,centerId:string):Promise<void>{
    await this.authorizeCenter(caller,WORKSHOP_PARTICIPATION_ACCESS.BO_MANAGE,centerId);
  }
}