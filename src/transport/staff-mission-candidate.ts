import type {RequestContext} from '../app/request-context';
import {createStaffMissionAdmissionCandidate} from '../app/staff-mission-admission-candidate';
import {createStaffMissionReadCandidate} from '../app/staff-mission-read-candidate';
import {AccessService} from '../modules/access-control/application/access-service';
import {PinoriaPlsLedgerService} from '../modules/pinoria/application/pinoria-pls-ledger-service';
import type {AccessPrincipal} from '../modules/access-control/domain/types';
import {WorkforceStaffMemberAccessProofProvider} from '../modules/workforce/application/staff-member-access-proof-provider';
import {StaffMissionRegistrationCandidate} from '../modules/learning-mission/application/staff-mission-registration-candidate';
import {StaffMissionLifecycleCandidate} from '../modules/learning-mission/application/staff-mission-lifecycle-candidate';
import {StaffMissionAssignmentError} from '../modules/learning-mission/domain/staff-mission-assignment';
import {DomainError} from '../platform/errors/domain-error';
import {ErrorCode} from '../platform/errors/error-codes';
import {parseCanonicalId} from '../platform/ids/canonical-id';

type Surface='TOS'|'BO';
interface Request {method:string;path:string;body?:unknown;resource?:unknown;idempotencyKey?:string}
const invalid=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,message:'Invalid Staff Mission request',category:'validation',httpStatus:400});};
const absent=():never=>{throw new DomainError({code:ErrorCode.NotFound,message:'Staff Mission route not found',category:'not_found',httpStatus:404});};
const forbidden=():never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'Staff Mission access denied',category:'forbidden',httpStatus:403});};
function object(value:unknown,keys:readonly string[]){
 if(!value||typeof value!=='object'||Array.isArray(value))return invalid();
 const row=value as Record<string,unknown>;
 if(Object.keys(row).some(k=>!keys.includes(k)))return invalid();
 return row;
}
function id<K extends string>(v:unknown){if(typeof v!=='string')return invalid();try{return parseCanonicalId<K>(v);}catch{return invalid();}}
const prefix='learning/staff-mission-assignments',catalog='learning/staff-mission-catalog';
export function decodeStaffMissionRequest(surface:Surface,r:Request){
 const path=r.path;
 if(path!==catalog&&path!==prefix&&!path.startsWith(prefix+'/')&&!path.startsWith(catalog+'/'))return null;
 if(surface!=='TOS'&&surface!=='BO')return forbidden();
 const match=/^learning\/staff-mission-assignments(?:\/([0-9a-f-]{36})(?:\/(cancel|complete|reopen))?)?$/.exec(path);
 if(path!==catalog&&!match)return absent();
 const assignmentId=match?.[1]===undefined?undefined:id<'staff_mission_assignment'>(match[1]),action=match?.[2];
 if(path===catalog&&surface!=='TOS'||action==='cancel'&&surface!=='TOS'||(action==='complete'||action==='reopen')&&surface!=='BO')return absent();
 const op=path===catalog?'CATALOG':action==='cancel'?'CANCEL':action==='complete'?'COMPLETE':action==='reopen'?'REOPEN':r.method==='POST'&&!assignmentId&&surface==='TOS'?'REGISTER':'LIST';
 const write=op==='REGISTER'||op==='CANCEL'||op==='COMPLETE'||op==='REOPEN';
 if(r.method!==(write?'POST':'GET'))throw new DomainError({code:ErrorCode.MethodNotAllowed,message:'Unsupported Staff Mission method',category:'validation',httpStatus:405});
 const keys=op==='REGISTER'?['missionId']:write?['expectedVersion',...(op==='REOPEN'?['reason']:[])]:assignmentId?[]:['afterId','limit'];
 const body=object(r.body??{},surface==='TOS'?['centerId',...keys]:keys);
 const centerId=surface==='TOS'?id<'center'>(body.centerId):id<'center'>(object(r.resource,['centerId']).centerId);
 if(surface==='TOS'&&r.resource!==undefined)return invalid();
 if(!write){
  if(r.idempotencyKey!==undefined)return invalid();
  const limit=body.limit??50;
  if(typeof limit!=='number'||!Number.isSafeInteger(limit)||limit<1||limit>100)return invalid();
  const afterId=body.afterId===undefined?undefined:id(body.afterId);
  return {op,centerId,limit,...(assignmentId===undefined?{}:{assignmentId}),...(afterId===undefined?{}:{afterId})} as const;
 }
 const key=r.idempotencyKey;
 if(typeof key!=='string'||!/^[A-Za-z0-9._:-]{8,160}$/.test(key))return invalid();
 if(op==='REGISTER')return {op,centerId,missionId:id<'learning_mission'>(body.missionId),idempotencyKey:key} as const;
 const expectedVersion=body.expectedVersion;
 if(!assignmentId||typeof expectedVersion!=='number'||!Number.isSafeInteger(expectedVersion)||expectedVersion<1)return invalid();
 const reason=body.reason;
 if(op==='REOPEN'&&(typeof reason!=='string'||reason.trim().length<10||reason.trim().length>500))return invalid();
 return {op,centerId,assignmentId,expectedVersion,idempotencyKey:key,...(typeof reason==='string'?{reason:reason.trim()}:{})} as const;
}
function mapBusinessError(e:unknown):never{
 if(!(e instanceof StaffMissionAssignmentError))throw e;
 const code=e.code;
 if(['STAFF_MISSION_ADMISSION_DENIED','STAFF_MISSION_READ_DENIED','STAFF_MISSION_IDENTITY_PROOF_UNAVAILABLE','STAFF_MISSION_AFFILIATION_REQUIRED','STAFF_MISSION_DIRECT_ACTOR_REQUIRED','STAFF_MISSION_ACTOR_DENIED','STAFF_MISSION_SCOPE_DENIED','STAFF_MISSION_SCOPE_CHANGED','STAFF_MISSION_SELF_REQUIRED','STAFF_MISSION_NOT_FOUND'].includes(code))return forbidden();
 if(['STAFF_MISSION_DEFINITION_UNAVAILABLE','STAFF_MISSION_PREREQUISITE_UNRESOLVED','STAFF_MISSION_PREREQUISITE_REQUIRED','STAFF_MISSION_PREREQUISITES_REQUIRED','STAFF_MISSION_CANCEL_WINDOW_CLOSED','STAFF_MISSION_VERSION_CONFLICT','STAFF_MISSION_TERMINAL','STAFF_MISSION_ALREADY_COMPLETED','STAFF_MISSION_NOT_COMPLETED','STAFF_MISSION_UNAVAILABLE'].includes(code))throw new DomainError({code:ErrorCode.Conflict,message:code,category:'conflict',httpStatus:409});
 throw e;
}
/** Unmounted candidate. Surface/principal/context supplied only by authenticated server.
 * Never register this dispatcher before provider and migration admission. */
export async function dispatchStaffMissionCandidate(db:D1Database,ctx:RequestContext,principal:AccessPrincipal,surface:Surface,r:Request){
 const command=decodeStaffMissionRequest(surface,r);if(!command)return null;
 if(principal.externalProvider==='support'||ctx.actor?.actorType!=='user'||ctx.actor.support||ctx.actor.actorId!==principal.userId||ctx.actor.subject!==principal.externalSubject)return forbidden();
 const access=new AccessService(db);
 await access.validatePrincipal(principal);
 const proof=surface==='TOS'&&principal.staffMemberId?await new WorkforceStaffMemberAccessProofProvider(db).getProof(principal.staffMemberId):null;
 await access.authorizeSurface(principal,surface,{centerId:command.centerId,...(surface==='TOS'&&principal.staffMemberId?{targetStaffMemberId:principal.staffMemberId}:{})},proof);
 const read=createStaffMissionReadCandidate(db,ctx,principal),admission=createStaffMissionAdmissionCandidate(db,ctx,principal);
 try{
  if(command.op==='CATALOG'||command.op==='LIST'){
   if(!('limit' in command))return invalid();
   const data=command.op==='CATALOG'?await read.listCatalog(command):await read.listAssignments({...command,surface});
   if(command.op==='LIST'&&command.assignmentId!==undefined&&!data.items.length)return absent();
   return {status:200,body:{data}};
  }
  if(command.op==='REGISTER'&&'missionId' in command){
   const a=await new StaffMissionRegistrationCandidate(db,admission.registration).register(ctx,command);
   const data={id:a.id,centerId:a.centerId,missionId:a.missionId,staffMemberId:a.staffMemberId,missionVersion:a.missionVersion,plsValueSnapshot:a.plsValueSnapshot,assignedAt:a.assignedAt,missionCode:a.missionCode,missionName:a.missionName};
   return {status:200,body:{data}};
  }
  if((command.op==='CANCEL'||command.op==='COMPLETE'||command.op==='REOPEN')&&'expectedVersion' in command){
   const data=await new StaffMissionLifecycleCandidate(db,admission.lifecycle).execute(ctx,{...command,action:command.op,source:surface});
   return {status:200,body:{data}};
  }
  return invalid();
 }catch(e){return mapBusinessError(e);}
}

/** Mode-fenced provider for the authenticated BO/TOS parents; no standalone public entry. */
export async function dispatchStaffMissionRuntime(db:D1Database,ctx:RequestContext,principal:AccessPrincipal,surface:Surface,r:Request){
 if(!decodeStaffMissionRequest(surface,r))return null;
 if(ctx.environment!=='staging'&&ctx.environment!=='development')return forbidden();
 if(await new PinoriaPlsLedgerService(db).cutoverMode()!=='PERSON')throw new DomainError({code:ErrorCode.Conflict,message:'Staff Mission economy mode unavailable',category:'conflict',httpStatus:409});
 return dispatchStaffMissionCandidate(db,ctx,principal,surface,r);
}
