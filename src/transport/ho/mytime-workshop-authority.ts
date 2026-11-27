// PAP-2171 / PAP-2163. Explicit Workshop-only access and canonical reference ports. No live grants.
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {CenterService} from "../../modules/center/application/center-service";
import {D1CenterRepository} from "../../modules/center/infrastructure/d1/center-repository";
import {MissionCatalogService} from "../../modules/learning-mission/application/mission-catalog-service";
import {SpecialtyV2CatalogReader} from "../../modules/catalog/application/specialty-v2-catalog-reader";
import {StaffMemberService} from "../../modules/workforce/application/staff-member-service";
import {StaffRecordsService} from "../../modules/workforce/application/staff-records-service";
import type {WorkshopAuthority,WorkshopCaller,WorkshopReferences} from "../../modules/learning-mission/application/mytime-workshop-service";
import {parseCanonicalId,isCanonicalId} from "../../platform/ids/canonical-id";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
export const WORKSHOP_ACCESS={HO_VIEW:"learning.mytime_workshop.ho_view",HO_MANAGE:"learning.mytime_workshop.ho_manage",BO_VIEW:"learning.mytime_workshop.bo_view"} as const;
function deny():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Workshop action denied",category:"forbidden",httpStatus:403});}
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Workshop reference is invalid or inactive",category:"validation",httpStatus:400});}
export class WorkshopAccessAdapter implements WorkshopAuthority{
 constructor(private readonly access:AccessService,private readonly principal:AccessPrincipal){}
 async authorizeHo(caller:WorkshopCaller,action:"read"|"manage"){
  if(caller.surface!=="HO"||caller.actorId!==this.principal.userId||caller.context.actor?.actorType!=="founder"||caller.context.actor.subject!==this.principal.userId)deny();
  await this.access.authorizeFounderHo(this.principal);
  await this.access.authorize(this.principal,WORKSHOP_ACCESS.HO_VIEW,{});
  if(action==="manage")await this.access.authorize(this.principal,WORKSHOP_ACCESS.HO_MANAGE,{});
 }
 async authorizeBoRead(caller:WorkshopCaller,id:string){
  if(caller.surface!=="BO"||caller.actorId!==this.principal.userId||caller.context.actor?.actorType!=="user"||caller.context.actor.actorId!==this.principal.userId||caller.context.actor.support||this.principal.externalProvider==="support"||!isCanonicalId(id))deny();
  const centerId=parseCanonicalId<"center">(id);
  await this.access.validatePrincipal(this.principal);
  await this.access.authorizeSurface(this.principal,"BO",{centerId});
  const at=new Date().toISOString();
  const scope=await this.access.getAuthorizedBoFeatureCenterScope(this.principal,WORKSHOP_ACCESS.BO_VIEW,at);
  const direct=await this.access.getAuthorizedCenterScope(this.principal,WORKSHOP_ACCESS.BO_VIEW,at);
  if(!scope.global&&!scope.centerIds.includes(centerId))deny();
  if(direct.global&&!(await this.access.hasFounderCenterAuthority(this.principal,centerId)))deny();
  await this.access.authorize(this.principal,WORKSHOP_ACCESS.BO_VIEW,{centerId},at);
 }
}
export async function workshopFounderPrincipal(db:D1Database,caller:WorkshopCaller):Promise<AccessPrincipal>{
 if(caller.surface!=="HO"||caller.context.actor?.actorType!=="founder"||caller.context.actor.subject!==caller.actorId||!isCanonicalId(caller.actorId))deny();
 // Same live protected Founder proof as the existing private HO Mission transport.
 const now=new Date().toISOString();
 const row=await db.prepare(`SELECT u.staff_member_id FROM access_users u
 JOIN access_role_assignments a ON a.user_id=u.id JOIN access_roles r ON r.id=a.role_id
 WHERE u.id=? AND u.status='active' AND a.status='active' AND r.status='active'
 AND r.role_key='founder' AND r.role_type='system' AND a.scope_type='GLOBAL' AND a.scope_id IS NULL
 AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?) LIMIT 1`).bind(caller.actorId,now,now).first<{staff_member_id:string|null}>();
 if(!row)deny();
 return {userId:parseCanonicalId<"access_user">(caller.actorId),staffMemberId:row.staff_member_id?parseCanonicalId<"staff_member">(row.staff_member_id):null,externalProvider:"support",externalSubject:caller.actorId,email:""};
}
export class WorkshopReferenceAdapter implements WorkshopReferences{
 private readonly centers:CenterService;
 private readonly missions:MissionCatalogService;
 private readonly specialties:SpecialtyV2CatalogReader;
 private readonly staff:StaffMemberService;
 private readonly staffRecords:StaffRecordsService;
 constructor(db:D1Database,private readonly access:AccessService,private readonly principal:AccessPrincipal,private readonly authority:WorkshopAccessAdapter){
  this.centers=new CenterService(new D1CenterRepository(db));
  this.missions=new MissionCatalogService(db,{authorize:(permission,actor)=>{
   if(permission!=="READ"||actor!==principal.userId)deny();
   return access.authorize(principal,"catalog.learning.view",{});
  }});
  this.specialties=new SpecialtyV2CatalogReader(db);
  this.staff=new StaffMemberService(db);
  this.staffRecords=new StaffRecordsService(db,{authorize:(p,k,r)=>access.authorize(p,k,r),authorizeInternalDirectoryRead:()=>Promise.reject(new Error("Workshop does not expose internal directory"))});
 }
 private async ctx(caller:WorkshopCaller):Promise<RequestContext>{
  await this.authority.authorizeHo(caller,"read");
  return {...caller.context,actor:{actorType:"user",actorId:this.principal.userId,subject:caller.actorId}};
 }
 async requireActiveCenter(caller:WorkshopCaller,id:string){
  await this.ctx(caller);await this.centers.requireActiveCenter(parseCanonicalId<"center">(id));
 }
 async requireActiveMission(caller:WorkshopCaller,id:string){
  const r=await this.missions.get(await this.ctx(caller),parseCanonicalId<"learning_mission">(id));
  if(!r||r.status!=="ACTIVE"||(r.category!==null&&r.category!=="MyTime"))invalid();
 }
 async requireActiveSpecialty(caller:WorkshopCaller,id:string){
  await this.ctx(caller);await this.access.authorize(this.principal,"catalog.learning.view",{});
  const r=await this.specialties.get(id);if(!r||r.status!=="ACTIVE")invalid();
 }
 async requireActiveStaff(caller:WorkshopCaller,id:string){
  await this.ctx(caller);await this.access.authorize(this.principal,"staff.record.view",{});
  await this.staff.requireStatus(parseCanonicalId<"staff_member">(id),"active");
 }
 async lookup(caller:WorkshopCaller,kind:"centers"|"missions"|"specialties"|"staff",search:string,limit:number,offset:number){
  const ctx=await this.ctx(caller);
  if(search.length>100||!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0)invalid();
  const q=search.trim().toLocaleLowerCase("vi"),matches=(x:string)=>x.toLocaleLowerCase("vi").includes(q);
  let rows:{id:string;label:string}[];
  switch(kind){
   case "centers":rows=(await this.centers.listActiveCenters()).filter(x=>matches(x.displayName)).map(x=>({id:x.id,label:x.displayName})).slice(offset,offset+limit);break;
   case "missions":rows=(await this.missions.list(ctx,limit,offset,{search,status:"ACTIVE",consumerCategory:"MyTime"})).map(x=>({id:x.id,label:x.name}));break;
   case "specialties":await this.access.authorize(this.principal,"catalog.learning.view",{});rows=(await this.specialties.list({search,status:"ACTIVE",limit,offset})).map(x=>({id:x.id,label:x.name}));break;
   case "staff":rows=(await this.staffRecords.listAdminBroad(this.principal)).filter(x=>x.status==="active"&&matches(x.displayLabel)).map(x=>({id:x.id,label:x.displayLabel})).slice(offset,offset+limit);break;
  }
  await this.authority.authorizeHo(caller,"read");
  return rows;
 }
}
