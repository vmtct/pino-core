/** PAP-2381 — explicit BO Post action authority; no grant or route mount. */
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal} from "../../access-control/domain/types";
import type {AccessService} from "../../access-control/application/access-service";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {isCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import type {PostSubmitAuthority} from "./post-draft-service";
import type {PostDiarySelectionAuthority} from "./post-diary-selection-service";

type Scope={centerId:string;postId:string};
type DiaryScope=Parameters<PostDiarySelectionAuthority["authorizeDiary"]>[2];
export const POST_WORKFLOW_ACTIONS={SUBMIT:"piner.post.submit",COMPOSE:"piner.post.diary.compose"} as const;
type Access=Pick<AccessService,"validatePrincipal"|"authorizeSurface"|"authorizeSurfaceEntry"|"authorize"|"getAuthorizedBoFeatureCenterScope"|"getAuthorizedCenterScope"|"hasFounderCenterAuthority">;
function deny():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Post workflow action denied",category:"forbidden",httpStatus:403});}
export class PostWorkflowAuthority implements PostSubmitAuthority,PostDiarySelectionAuthority {
 constructor(private readonly db:D1Database,private readonly access:Access,private readonly clock=()=>new Date()){}
 private actor(ctx:RequestContext,p:AccessPrincipal){
  if(ctx.actor?.actorType!=="user"||ctx.actor.actorId!==p.userId||ctx.actor.subject!==p.externalSubject||ctx.actor.support||p.externalProvider==="support")deny();
 }
 private async check(ctx:RequestContext,p:AccessPrincipal,scope:Scope,permission:string){
  this.actor(ctx,p);
  if(!isCanonicalId(scope.centerId)||!isCanonicalId(scope.postId))deny();
  const centerId=parseCanonicalId<"center">(scope.centerId),at=this.clock().toISOString();
  await this.access.validatePrincipal(p);
  for(const key of ["piner.post.view",permission]){
   const scoped=await this.access.getAuthorizedBoFeatureCenterScope(p,key,at),direct=await this.access.getAuthorizedCenterScope(p,key,at);
   if(!scoped.global&&!scoped.centerIds.includes(centerId))deny();
   if(direct.global&&!await this.access.hasFounderCenterAuthority(p,centerId))deny();
   await this.access.authorizeSurface(p,"BO",{centerId});
   await this.access.authorize(p,key,{centerId},at);
  }
  if(!await this.db.prepare("SELECT 1 FROM centers WHERE id=? AND status='active'").bind(centerId).first())deny();
 }
 authorizeSubmit(ctx:RequestContext,p:AccessPrincipal,scope:Scope){return this.check(ctx,p,scope,POST_WORKFLOW_ACTIONS.SUBMIT);}
 authorizePost(ctx:RequestContext,p:AccessPrincipal,scope:Scope){return this.check(ctx,p,scope,POST_WORKFLOW_ACTIONS.COMPOSE);}
 async authorizeDiary(ctx:RequestContext,p:AccessPrincipal,scope:DiaryScope){
  this.actor(ctx,p);
  if(![scope.centerId,scope.studentId,scope.diaryId,scope.pathKey].every(isCanonicalId)||(scope.runningClassId!==null&&!isCanonicalId(scope.runningClassId)))deny();
  await this.access.validatePrincipal(p);
  const centerId=parseCanonicalId<"center">(scope.centerId),pathId=parseCanonicalId<"path_program">(scope.pathKey),runningClassId=scope.runningClassId?parseCanonicalId<"running_class">(scope.runningClassId):undefined;
  await this.access.authorizeSurfaceEntry(p,"BO");
  await this.access.authorizeSurface(p,"BO",{centerId});
  await this.access.authorize(p,"session.roster.view",{centerId,pathId,...(runningClassId?{runningClassId}:{})},this.clock().toISOString());
 }
}
