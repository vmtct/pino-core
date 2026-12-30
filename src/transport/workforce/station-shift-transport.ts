import type {RequestContext} from "../../app/request-context";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {AccessService} from "../../modules/access-control/application/access-service";
import {StaffCenterAssignmentReader} from "../../modules/access-control/application/staff-center-assignment";
import {STATION_SHIFT_KEYS} from "../../modules/access-control/domain/station-shift-permissions";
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

/** Internal Staging adapter. No public mount before role rollout and source qualification. */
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
