/** PAP-2439 / PAP-761: unmounted HO/BO configuration transport.
 * Requires migration and registry integration before parent route activation.
 * The actor and resource are authorized here, never accepted from the body. */
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {OpeningChecklistConfigurationStore} from "../../modules/delivery/application/opening-checklist-configuration-store";
import {checklistRuntimeMode} from "../../modules/delivery/application/checklist-runtime-mode";
import {OpeningChecklistError} from "../../modules/delivery/domain/opening-checklist-contract";
import {isCanonicalId,parseCanonicalId} from "../../platform/ids/canonical-id";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import type {BoAccessRequest} from "../bo/bo-transport";
import {commandReplayEvidence} from "../command-replay-evidence";
export const checklistPermissions=Object.freeze({catalogView:"delivery.checklist.ho_view",catalogManage:"delivery.checklist.ho_manage",assignmentView:"delivery.class_checklist.view",assignmentManage:"delivery.class_checklist.manage"});
type Access=Pick<AccessService,"validatePrincipal"|"authorizeSurfaceEntry"|"authorizeFounderHo"|"authorizeSurface"|"authorize"|"hasFounderCenterAuthority">;
const ok=(data:unknown)=>({status:200,body:{data}});
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid checklist configuration",category:"validation",httpStatus:400});}
function denied():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Checklist configuration denied",category:"forbidden",httpStatus:403});}
function missing():never{throw new DomainError({code:ErrorCode.NotFound,message:"Checklist configuration unavailable",category:"not_found",httpStatus:404});}
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"CHECKLIST_CONFIGURATION_CONFLICT",category:"conflict",httpStatus:409});}
function id(x:unknown){if(typeof x!=="string"||!isCanonicalId(x))invalid();return x;}
function version(x:unknown,min:number){if(typeof x!=="number"||!Number.isSafeInteger(x)||x<min||x>=Number.MAX_SAFE_INTEGER)invalid();return x;}
function fields(x:unknown,keys:readonly string[]){if(!x||typeof x!=="object"||Array.isArray(x)||Object.keys(x).length!==keys.length||Object.keys(x).some(k=>!keys.includes(k)))invalid();return x as Record<string,unknown>;}
/** Recheck protected Founder or exact effective role grants inside the write
 * batch. Match AccessRepository time/status semantics, never a client grant. */
function commitGuard(db:D1Database,user:string,center:string|null,manage:boolean){
 const effective="a.status='active' AND r.status='active' AND julianday(a.effective_from)<=julianday('now') AND (a.effective_until IS NULL OR julianday(a.effective_until)>julianday('now'))";
 const founder="EXISTS(SELECT 1 FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id WHERE a.user_id=u.id AND "+effective+" AND r.role_key='founder' AND r.role_type='system' AND a.scope_type='GLOBAL' AND a.scope_id IS NULL)";
 const grant=(scope:string)=>"EXISTS(SELECT 1 FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id JOIN access_role_permissions rp ON rp.role_id=r.id JOIN access_permissions p ON p.id=rp.permission_id WHERE a.user_id=u.id AND "+effective+" AND "+scope+" AND p.permission_key=?)";
 const surface=grant("((a.scope_type='GLOBAL' AND a.scope_id IS NULL) OR (a.scope_type='CENTER' AND a.scope_id=?))");
 const centerGrant=grant("(a.scope_type='CENTER' AND a.scope_id=?)");
 const check=center===null?founder:"EXISTS(SELECT 1 FROM centers WHERE id=? AND status='active') AND ("+founder+" OR ("+surface+" AND "+centerGrant+(manage?" AND "+centerGrant:"")+"))";
 const args=center===null?[user]:[user,center,center,"team.bo.access",center,checklistPermissions.assignmentView,...(manage?[center,checklistPermissions.assignmentManage]:[])];
 return db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM access_users u WHERE u.id=? AND u.status='active' AND ("+check+")) THEN 1 ELSE abs(-9223372036854775808) END AS checklist_commit_guard").bind(...args);
}
/** A capability receipt describes current effective authority, not a grant.
 * A denial of manage alone permits an already-authorized read-only view.
 * Any other authorization or infrastructure failure is not a read-only proof. */
async function manageAllowed(check:()=>Promise<unknown>):Promise<boolean>{
 try{await check();return true;}
 catch(error){if(error instanceof DomainError&&error.code===ErrorCode.AccessPermissionDenied&&error.httpStatus===403)return false;throw error;}
}
export async function dispatchChecklistConfiguration(env:Pick<Env,"DB">,context:RequestContext,access:Access,principal:AccessPrincipal,req:BoAccessRequest,surface:"HO"|"BO",passwordSession:boolean){
 const path=req.path.replace(/^\/+/,""),ho=surface==="HO"&&(path==="ho/checklist"||path.startsWith("ho/checklist/")),
 boMatch=surface==="BO"?/^running-classes\/([^/]+)\/checklist(?:\/(capabilities))?$/.exec(path):null;
 if(!ho&&!boMatch)return null;
 if(!["development","staging"].includes(context.environment)||!passwordSession||principal.externalProvider!=="local_password")missing();
 if(context.actor?.actorType!=="user"||context.actor.actorId!==principal.userId||context.actor.support)denied();
 const method=req.method.toUpperCase(),read=method==="GET",create=ho&&path==="ho/checklist"&&method==="POST",capabilities=ho&&path==="ho/checklist/capabilities"||boMatch?.[2]==="capabilities";
 if(capabilities&&!read||!read&&method!=="PATCH"&&!create)missing();
 if(create?typeof req.idempotencyKey!=="string"||req.idempotencyKey.length<8||req.idempotencyKey.length>160||req.idempotencyKey.trim()!==req.idempotencyKey:req.idempotencyKey!==undefined)invalid();
 const current=await access.validatePrincipal(principal);
 if(current.userId!==principal.userId||current.externalProvider!=="local_password")denied();
 const store=new OpeningChecklistConfigurationStore(env.DB);
 const admitHo=async()=>{
  const actor=await access.validatePrincipal(current);
  if(actor.userId!==current.userId||actor.externalProvider!=="local_password")denied();
  await access.authorizeSurfaceEntry(actor,"BO");await access.authorizeFounderHo(actor);
  await access.authorize(actor,checklistPermissions.catalogView,{});
  if(!read)await access.authorize(actor,checklistPermissions.catalogManage,{});
  return actor;
 };
 const itemId=ho&&!capabilities&&path!=="ho/checklist"?id(path.slice("ho/checklist/".length)):null;
 try{
  if(ho){
   if(req.resource!==undefined||(!read&&!create&&!itemId)||(read&&req.body!==undefined))invalid();
   await admitHo();
   if(!read&&checklistRuntimeMode(env)!=="CHECKLIST_V1")conflict();
   if(create){
    const scoped=typeof req.body==="object"&&req.body!==null&&Object.hasOwn(req.body,"qaOnly");
    const body=fields(req.body,scoped?["label","mode","status","qaOnly"]:["label","mode","status"]);
    const {label,mode,status}=body;
    let qaCenterId:string|undefined;
    if(scoped){
     if(body.qaOnly!==true||context.environment!=="staging")invalid();
     const qaCenter=await env.DB.prepare("SELECT id FROM centers WHERE center_key='qa' AND status='active'").first<{id:string}>();
     if(!qaCenter||!isCanonicalId(qaCenter.id))missing();
     qaCenterId=qaCenter.id;
    }
    if(typeof label!=="string"||!label.trim()||label.trim().length>200||[...label].some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127)||!(mode==="CHECK"||mode==="CHECK_PHOTO")||!(status==="DRAFT"||status==="PUBLISHED"))invalid();
    const evidence=await commandReplayEvidence({method,path,idempotencyKey:req.idempotencyKey,body:{actorId:current.userId,label:label.trim(),mode,status,...(qaCenterId?{qaCenterId}:{})}});
    await admitHo();
    const result=await store.createItem({label,mode,status},{userId:current.userId,changedAt:new Date().toISOString()},evidence,commitGuard(env.DB,current.userId,null,true),qaCenterId);
    return {status:201,body:{data:result.item}};
   }
   const rows=await store.readCatalog();
   if(read){
    if(capabilities){
     const actor=await admitHo(),manage=await manageAllowed(()=>access.authorize(actor,checklistPermissions.catalogManage,{}));
     await admitHo();
     return ok({surface:"HO",actorId:actor.userId,environment:context.environment,mode:checklistRuntimeMode(env),permissionKeys:[checklistPermissions.catalogView,...(manage?[checklistPermissions.catalogManage]:[])]});
    }
    const value=itemId?rows.find(r=>r.itemId===itemId):rows;if(!value)missing();await admitHo();return ok(value);
   }
   const prior=rows.find(r=>r.itemId===itemId);if(!prior)missing();
   const body=fields(req.body,["label","mode","status","expectedVersion"]),label=body.label,mode=body.mode,status=body.status;
   if(typeof label!=="string"||!label.trim()||label.trim().length>200||[...label].some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127)||!(mode==="CHECK"||mode==="CHECK_PHOTO")||!(status==="DRAFT"||status==="PUBLISHED"||status==="RETIRED"))invalid();
   const expected=version(body.expectedVersion,1);if(prior.version!==expected)conflict();
   await admitHo();
   return ok(await store.saveItem({itemId:prior.itemId,label,mode,status},expected,{userId:current.userId,changedAt:new Date().toISOString()},[commitGuard(env.DB,current.userId,null,true)]));
  }
  if(!boMatch||!req.resource||Object.keys(req.resource).some(k=>k!=="centerId")||(read&&req.body!==undefined))invalid();
  const centerId=parseCanonicalId<"center">(id(req.resource.centerId)),runningClassId=id(boMatch[1]);
  const admitBo=async()=>{
   const actor=await access.validatePrincipal(current);
   if(actor.userId!==current.userId||actor.externalProvider!=="local_password")denied();
   await access.authorizeSurface(actor,"BO",{centerId});
   const founder=await access.hasFounderCenterAuthority(actor,centerId);
   if(!founder){
    await access.authorize(actor,checklistPermissions.assignmentView,{centerId});
    if(!read)await access.authorize(actor,checklistPermissions.assignmentManage,{centerId});
   }
   return {actor,founder};
  };
  await admitBo();
  if(!read&&checklistRuntimeMode(env)!=="CHECKLIST_V1")conflict();
  const prior=await store.readAssignmentConfiguration(centerId,runningClassId);
  if(read){
   if(capabilities){
    const {actor,founder}=await admitBo(),manage=founder||await manageAllowed(()=>access.authorize(actor,checklistPermissions.assignmentManage,{centerId}));
    const verified=await admitBo();
    // If the Founder admission changed while checking, require a fresh read.
    if(verified.founder!==founder)denied();
    return ok({surface:"BO",actorId:actor.userId,environment:context.environment,mode:checklistRuntimeMode(env),permissionKeys:[checklistPermissions.assignmentView,...(manage?[checklistPermissions.assignmentManage]:[])],scope:{centerId,runningClassId}});
   }
   await admitBo();return ok(prior);
  }
  const body=fields(req.body,["itemIds","expectedVersion"]);
  if(!Array.isArray(body.itemIds)||body.itemIds.some((v:unknown)=>typeof v!=="string"||!isCanonicalId(v))||new Set(body.itemIds).size!==body.itemIds.length)invalid();
  const expected=version(body.expectedVersion,0);if(expected!==prior.assignment.version)conflict();
  await admitBo();
  return ok(await store.saveAssignment(centerId,runningClassId,body.itemIds as string[],expected,{userId:current.userId,changedAt:new Date().toISOString()},[commitGuard(env.DB,current.userId,centerId,true)]));
 }catch(error){
  if(error instanceof OpeningChecklistError){
   if(error.code==="CHECKLIST_CLASS_SCOPE_INVALID")missing();
   if(["STALE_ITEM","STALE_ASSIGNMENT","UNAVAILABLE_ITEM","RETIRED_ITEM","INVALID_ITEM_LIFECYCLE","DUPLICATE_OR_INVALID_ITEM","CHECKLIST_CREATE_REPLAY_CONFLICT","CHECKLIST_PHOTO_CAPACITY_EXCEEDED"].includes(error.code))conflict();
  }
  if(error instanceof Error&&/integer overflow/i.test(error.message))denied();
  if(error instanceof Error&&/CHECKLIST_(ITEM_STALE|ITEM_LIFECYCLE|ASSIGNMENT_STALE|ASSIGNMENT_UNAVAILABLE_ITEM|PHOTO_CAPACITY_EXCEEDED|QA_SCOPE_INVALID)/.test(error.message))conflict();
  throw error;
 }
}
