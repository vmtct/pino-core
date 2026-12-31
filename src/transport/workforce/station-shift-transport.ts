import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import type {RequestContext} from "../../app/request-context";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {AccessService} from "../../modules/access-control/application/access-service";
import {StaffCenterAssignmentReader} from "../../modules/access-control/application/staff-center-assignment";
import {STATION_SHIFT_KEYS,STATION_SHIFT_WORKSPACE_KEY} from "../../modules/access-control/domain/station-shift-permissions";
import {WorkforceStaffMemberAccessProofProvider} from "../../modules/workforce/application/staff-member-access-proof-provider";
import {StationShiftCommandStore} from "../../modules/workforce/application/station-shift-command-store";
import {StationShiftRuleError} from "../../modules/workforce/domain/station-shift";
import {validateIsoDate} from "../../modules/operating-cycle/domain/operating-cycle";
import {isCanonicalId,parseCanonicalId} from "../../platform/ids/canonical-id";

const invalid=():never=>{throw new StationShiftRuleError("INVALID_COMMAND");};
const deny=():never=>{throw new StationShiftRuleError("LEADER_CONTEXT_REQUIRED");};
export function stationInput(method:string,input:Record<string,unknown>){
 const base=["centerId","workDate","sessionId","assignmentId"];
 const fields=method==="GET"?base:[...base,"phase","expectedStateVersion","expectedConfigId","expectedConfigVersion","checkedItemIds","idempotencyKey"];
 if(!["GET","POST"].includes(method)||Object.keys(input).some(k=>!fields.includes(k))||fields.some(k=>!Object.hasOwn(input,k)))return invalid();
 const {centerId,workDate,sessionId,assignmentId}=input;
 if(typeof centerId!=="string"||!isCanonicalId(centerId)||typeof sessionId!=="string"||!isCanonicalId(sessionId)||typeof assignmentId!=="string"||!isCanonicalId(assignmentId)||typeof workDate!=="string")return invalid();
 validateIsoDate(workDate,"workDate");
 const slot={centerId:parseCanonicalId<"center">(centerId),workDate,sessionId,assignmentId};
 if(method==="GET")return {...slot,command:null};
 const {phase,expectedStateVersion,expectedConfigId,expectedConfigVersion,checkedItemIds,idempotencyKey}=input;
 if((phase!=="OPEN"&&phase!=="CLOSE")||typeof expectedStateVersion!=="number"||expectedStateVersion!==(phase==="OPEN"?0:1)||
 typeof expectedConfigId!=="string"||!isCanonicalId(expectedConfigId)||typeof expectedConfigVersion!=="number"||!Number.isSafeInteger(expectedConfigVersion)||expectedConfigVersion<1||
 typeof idempotencyKey!=="string"||!idempotencyKey.trim()||idempotencyKey.length>200||!Array.isArray(checkedItemIds)||checkedItemIds.length>100||
 !checkedItemIds.every((x:unknown)=>typeof x==="string"&&x.length>0&&x.length<=200)||new Set(checkedItemIds).size!==checkedItemIds.length)return invalid();
 return {...slot,command:{phase,expectedStateVersion,expectedConfigId,expectedConfigVersion,checkedItemIds:checkedItemIds as string[],idempotencyKey} as const};
}

/** Read-only role admission. Never reads a shift/session or authorizes a lifecycle command. */
export async function stationWorkspaceAdmission(env:Env,context:RequestContext,principal:AccessPrincipal,
 method:string,input:Record<string,unknown>,key?:string){
 if(method!=="GET"||key!==undefined||Object.keys(input).length!==1||typeof input.centerId!=="string"||!isCanonicalId(input.centerId))
  throw new DomainError({code:ErrorCode.InvalidInput,httpStatus:400,category:"validation",message:"Invalid workspace admission request"});
 const staffId=principal.staffMemberId;
 const denied=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,httpStatus:403,category:"forbidden",message:"Shift Leader workspace permission required"});
 if(env.APP_ENV!=="staging"||context.environment!=="staging"||principal.externalProvider==="support"||!staffId||
  (context.actor&&(context.actor.actorType!=="user"||context.actor.support||context.actor.actorId!==principal.userId)))throw denied();
 const db=env.DB,access=new AccessService(db),user=await access.validatePrincipal(principal);
 const centerId=parseCanonicalId<"center">(input.centerId),now=new Date(),at=now.toISOString();
 const proof=await new WorkforceStaffMemberAccessProofProvider(db).getProof(staffId);
 if(!proof?.active)throw denied();
 // Protected Founder is not an actual Staff TOS actor even if it has a linked StaffMember.
 const founder=await db.prepare("SELECT 1 present FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id WHERE a.user_id=? AND a.status='active' AND r.status='active' AND r.role_key='founder' AND r.role_type='system' AND a.scope_type='GLOBAL' AND a.scope_id IS NULL AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?) LIMIT 1").bind(principal.userId,at,at).first();
 if(founder)throw denied();
 await new StaffCenterAssignmentReader(db).require(staffId,centerId,at);
 const resource={centerId,targetStaffMemberId:staffId};
 await access.authorizeSurface(user,"TOS",resource,proof);
 await access.authorize(user,STATION_SHIFT_WORKSPACE_KEY,resource);
 const center=await db.prepare("SELECT time_zone FROM centers WHERE id=? AND status='active'").bind(centerId).first<{time_zone:string}>();
 if(!center)throw denied();
 const parts=new Intl.DateTimeFormat("en-CA",{timeZone:center.time_zone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
 const part=(type:string)=>parts.find(p=>p.type===type)?.value;
 const workDate=[part("year"),part("month"),part("day")].join("-");
 validateIsoDate(workDate,"workDate");
 return {data:{userId:principal.userId,staffMemberId:staffId,centerId,workDate}};
}
/** Internal request validator. The Staging transport supplies the idempotency header. */
export async function stationRequest(env:Env,context:RequestContext,principal:AccessPrincipal,method:string,input:Record<string,unknown>){
 if(env.APP_ENV!=="staging"||context.environment!=="staging"||principal.externalProvider==="support"||
 (context.actor&&(context.actor.actorType!=="user"||context.actor.support||context.actor.actorId!==principal.userId)))return deny();
 const slot=stationInput(method,input),staffId=principal.staffMemberId;
 if(!staffId)return deny();
 const {centerId,workDate,sessionId,assignmentId,command}=slot;
 const current={...context,actor:{actorType:"user" as const,actorId:principal.userId,subject:principal.externalSubject}};
 const authorize=async(db:D1Database)=>{
  const access=new AccessService(db),user=await access.validatePrincipal(principal);
  const proof=await new WorkforceStaffMemberAccessProofProvider(db).getProof(staffId);
  if(!proof?.active)return deny();
  await new StaffCenterAssignmentReader(db).require(staffId,centerId,new Date().toISOString());
  const resource={centerId,targetStaffMemberId:staffId};
  await access.authorizeSurface(user,"TOS",resource,proof);
  await access.authorize(user,STATION_SHIFT_KEYS[0],resource);
  if(command)await access.authorize(user,STATION_SHIFT_KEYS[1],resource);
 };
 await authorize(env.DB);
 const assignment=await env.DB.prepare("SELECT shift_template_id FROM workforce_shift_assignments WHERE id=? AND staff_member_id=? AND center_id=? AND work_date=? AND status='ACTIVE'").bind(assignmentId,staffId,centerId,workDate).first<{shift_template_id:string}>();
 if(!assignment)return deny();
 const scope={centerId,workDate,shiftTemplateId:assignment.shift_template_id};
 const store=new StationShiftCommandStore(env.DB,()=>new Date(),async db=>{
  await authorize(db);
  const matching=await db.prepare("SELECT id FROM workforce_timekeeping_sessions WHERE id=? AND assignment_id=? AND staff_member_id=? AND status='OPEN'").bind(sessionId,assignmentId,staffId).first();
  if(!matching)return deny();
 });
 const actor=await store.resolveLeader(env.DB,current,staffId,scope);
 if(actor.sessionId!==sessionId)return deny();
 return command?store.execute(current,actor,{...command,scope}):store.review(current,staffId,scope);
}

/** PAP-3177. Draft Staging boundary. Keep deployment on hold until role and source qualification. */
export async function stationOperation(env:Env,context:RequestContext,principal:AccessPrincipal,
 method:"GET"|"POST",input:Record<string,unknown>,key?:string){
 try{
  if(Object.hasOwn(input,"idempotencyKey") || (method==="GET"?key!==undefined:!key?.trim()||key.trim()!==key))return invalid();
  const data=await stationRequest(env,context,principal,method,method==="POST"?{...input,idempotencyKey:key}:input);
  return {data};
 }catch(error){
  if(error instanceof DomainError)throw error;
  if(error instanceof StationShiftRuleError){
   const reason=error.code;
   if(reason==="LEADER_CONTEXT_REQUIRED")throw new DomainError({code:ErrorCode.AccessPermissionDenied,
    httpStatus:403,category:"forbidden",message:"Active shift leader required"});
   if(["INVALID_COMMAND","INVALID_MANUAL_ANSWERS","INVALID_PHASE"].includes(reason))
    throw new DomainError({code:ErrorCode.InvalidInput,httpStatus:400,category:"validation",
     message:"Invalid station request",details:{reason}});
   if(["STALE_STATE","STALE_CONFIG","CONFIG_UNAVAILABLE","INVALID_TRANSITION","IDEMPOTENCY_CONFLICT",
    "CHECKLIST_NOT_READY","STATION_OBSERVATION_EXPIRED"].includes(reason))
    throw new DomainError({code:ErrorCode.Conflict,httpStatus:409,category:"conflict",
     message:"Review the current station checklist",details:{reason}});
  }
  // Never return D1 errors, raw source rows or an unverified success after a failed batch.
  throw new DomainError({code:ErrorCode.DatabaseUnavailable,httpStatus:503,category:"infrastructure",
   message:"Station evidence unavailable",details:{reason:"STATION_UNAVAILABLE"},cause:error});
 }
}
