import {lessonRegistry} from './lesson-registry';
import {readNativeLesson} from './native-lesson-content';
import type {RequestContext} from '../../../app/request-context';
import type {AccessService} from '../../access-control/application/access-service';
import type {AccessPrincipal,StaffMemberAccessProof} from '../../access-control/domain/types';
import {TosMissionAssignmentAuthority,type TosAssignmentScope,type AssignmentClassroomProjector} from './tos-mission-assignment-authority';
import {StudentMissionAssignmentService} from './student-mission-assignment-service';
import {parseCanonicalId} from '../../../platform/ids/canonical-id';
import {DomainError} from '../../../platform/errors/domain-error';
import {ErrorCode} from '../../../platform/errors/error-codes';
import {verifyLessonAssignment,createMissionLessonAuthority,createMissionLessonService,type Mapping,type Principal,type LessonContext,type ProviderClient} from './mission-lesson-service';

type NativeRequest = {ctx:RequestContext;principal:AccessPrincipal;scope:TosAssignmentScope;assignmentId:string;missionId:string};
type InternalContext = LessonContext & {native:NativeRequest};
export interface NativeLessonDependencies {
 db:D1Database; access:AccessService; projector?:AssignmentClassroomProjector;
 getProof:(staffId:NonNullable<AccessPrincipal['staffMemberId']>)=>Promise<StaffMemberAccessProof|null>;
 // Feature-owned ACL: separately admitted real permission, not a roster or generic catalog grant.
 authorizeLessonRead:(principal:AccessPrincipal,scope:TosAssignmentScope,missionId:string)=>Promise<void>;
 getEditorialMapping:(missionId:string)=>Promise<Mapping|null>;
 allowedRoots:readonly string[]; client:ProviderClient; allowedMediaHosts?:readonly string[];
 fetchMedia?:typeof fetch; ttlMs?:number;
}
function deny():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'LESSON_FORBIDDEN',category:'forbidden',httpStatus:403});}
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:'LESSON_REQUEST_INVALID',category:'validation',httpStatus:400});}
function validate(r:NativeRequest):InternalContext{
 const {ctx,principal:p,scope:s}=r;
 if(ctx.environment==='production'||ctx.actor?.actorType!=='user'||ctx.actor.actorId!==p.userId||ctx.actor.support||!p.staffMemberId)deny();
 try{for(const v of [p.userId,p.staffMemberId,s.centerId,s.studentId,s.runningClassId,r.assignmentId,r.missionId])parseCanonicalId(v);}
 catch{return invalid();}
 if(!/^\d{4}-\d{2}-\d{2}$/.test(s.localDate)||s.teachingContextKey!==s.runningClassId+':'+s.localDate)return invalid();
 return {principal:{surface:'TOS',userId:p.userId,staffMemberId:p.staffMemberId},scope:s,assignmentId:r.assignmentId,missionId:r.missionId,native:r};
}
/** Each authorization pass uses the actual occurrence authority, canonical Core Assignment service and fresh Staff proof. */
type Shared=Pick<NativeLessonDependencies,'db'|'access'|'projector'|'getProof'|'authorizeLessonRead'>;
function checks(deps:Shared,c:InternalContext,singlePass=false){
  const {ctx,principal:p,scope:s,missionId}=c.native;
  const resolveOccurrence=async()=>{
   if(!p.staffMemberId)deny();
   const proof=await deps.getProof(p.staffMemberId);
   const authority=new TosMissionAssignmentAuthority(deps.db,deps.access,p,proof,deps.projector);
   await authority.authorize(ctx,s,{operation:'READ'});
  };
  // One proof for the same principal and scope within this single authorization pass.
  // readNativeLesson constructs new checks before and after loading the document.
  let occurrence:Promise<void>|undefined;
  const requireOccurrence=()=>singlePass?(occurrence??=resolveOccurrence()):resolveOccurrence();
  // Published reads have independent lesson and occurrence checks. Each
  // pass owns its promises; never share them across a document read.
  let permission:Promise<void>|undefined;
  const checkLesson=()=>deps.authorizeLessonRead(p,s,missionId);
  const requireLesson=()=>singlePass?(permission??=checkLesson()):checkLesson();
  return {
   authorizeOccurrence:async()=>{
    if(singlePass)await Promise.all([requireOccurrence(),requireLesson()]);
    else await requireOccurrence();
    return true;
   },
   authorizeLessonRead:async()=>{await requireLesson();return true;},
   getAssignment:async(_p:Principal,centerId:string,assignmentId:string)=>{
    const native=new StudentMissionAssignmentService(deps.db,{authorize:async(permission,actor,center)=>{
     if(permission!=='READ'||actor!==p.userId||center!==s.centerId||center!==centerId)deny();
     await requireOccurrence();
    }});
    return await native.get(ctx,centerId,assignmentId);
   },
  };
}
export function createPublishedLessonReader(deps:Shared,bucket:Pick<R2Bucket,'get'>,pin:{missionId:string;code:string;version:number;revision:number;sha256:string}){
 return {
  async read(r:NativeRequest){
   if(r.ctx.environment!=='staging'||r.missionId!==pin.missionId)deny();
   const c=validate(r);
   const document=await readNativeLesson(bucket,async()=>{
    const [a,row,registry]=await Promise.all([
     verifyLessonAssignment(c,checks(deps,c,true)),
     deps.db.prepare("SELECT name FROM learning_missions WHERE id=? AND code=? AND version=? AND status='ACTIVE'")
     .bind(pin.missionId,pin.code,pin.version).first<{name:string}>(),
     lessonRegistry(bucket),
    ]);
    if(!row)return null;
    const current=registry.entries.get(pin.missionId);
    if(!current||current.sha256!==pin.sha256||current.revision!==pin.revision)return null;
    return {...pin,title:row.name,assignmentId:r.assignmentId,assignmentVersion:a.version,admitted:true};
   });
   return {document,headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff'}};
  },
  media:():Promise<never>=>Promise.reject(Object.assign(new Error('LESSON_MEDIA_UNAVAILABLE'),{code:'LESSON_MEDIA_UNAVAILABLE'})),
 };
}
export function createCoreMissionLessonReader(deps:NativeLessonDependencies){
 const authorize=async(c:InternalContext)=>createMissionLessonAuthority<InternalContext>({
  ...checks(deps,c),allowedRoots:deps.allowedRoots,getEditorialMapping:deps.getEditorialMapping,
 })(c);
 const svc=createMissionLessonService<InternalContext>({
  authorize,client:deps.client,
  ...(deps.allowedMediaHosts?{allowedMediaHosts:deps.allowedMediaHosts}:{}),
  ...(deps.fetchMedia?{fetchMedia:deps.fetchMedia}:{}),
  ...(deps.ttlMs!==undefined?{ttlMs:deps.ttlMs}:{}),
 });
 return {
  read:(r:NativeRequest)=>svc.read(validate(r)),
  media:(r:NativeRequest,blockId:string)=>svc.media(validate(r),blockId),
 };
}
export type CoreMissionLessonReader=ReturnType<typeof createCoreMissionLessonReader>;

/** Native route candidate; caller must already resolve real TOS actor and apply global transport guards.
 * The reverse proxy must preserve private/no-store headers and the binary body. No mount in this slice.
 */
export async function dispatchCoreMissionLessonCandidate(reader:CoreMissionLessonReader|ReturnType<typeof createPublishedLessonReader>,ctx:RequestContext,principal:AccessPrincipal,request:{method:string;path:string;body?:unknown}):Promise<Response|null>{
 const url=new URL(request.path.replace(/^\/+/,''),'https://local.invalid/');
 const match=/^\/learning\/mission-assignments\/([0-9a-f-]{36})\/lesson-plan(?:\/media\/([0-9a-f-]{36}))?$/.exec(url.pathname);
 if(!match)return null;
 if(request.method.toUpperCase()!=='GET'||request.body!==undefined&&request.body!==null)return invalid();
 const allowed=['centerId','studentId','runningClassId','localDate','teachingContextKey','missionId'];
 if([...url.searchParams.keys()].some(k=>!allowed.includes(k))||allowed.some(k=>url.searchParams.getAll(k).length!==1||!url.searchParams.get(k)))return invalid();
 const value=(k:string)=>url.searchParams.get(k)!;
 const r:NativeRequest={ctx,principal,assignmentId:match[1]!,missionId:value('missionId'),scope:{centerId:value('centerId'),studentId:value('studentId'),runningClassId:value('runningClassId'),localDate:value('localDate'),teachingContextKey:value('teachingContextKey')}};
 try{
  if(match[2]){const result=await reader.media(r,match[2]);return new Response(new Uint8Array(result.bytes).buffer,{status:200,headers:result.headers});}
  const result=await reader.read(r);return new Response(JSON.stringify({data:result.document}),{status:200,headers:{...result.headers,'content-type':'application/json; charset=utf-8'}});
 }catch(e){
  if(e instanceof DomainError)throw e;
  const code=e instanceof Error&&'code' in e?String(e.code):'LESSON_UNAVAILABLE';
  // Only fixed diagnostic categories; never emit the raw exception, URL, payload or token.
  const known=new Set(['LESSON_FORBIDDEN','LESSON_AUTHORITY_CHANGED','LESSON_MEDIA_UNAVAILABLE','LESSON_SOURCE_UNAVAILABLE','LESSON_RATE_LIMITED','LESSON_PROVIDER_BUSY','LESSON_PROVIDER_UNAVAILABLE','LESSON_INVALID_PROVIDER_RESPONSE','LESSON_COMPLEXITY_LIMIT','LESSON_SIZE_LIMIT','LESSON_PROVIDER_NOT_CONFIGURED','LESSON_NOT_CONFIGURED','LESSON_REFERENCE_INVALID']);
  if(ctx.environment==='staging')console.warn('PAP2524_PRIVATE_READ_FAILURE',match[2]?'media':'document',known.has(code)?code:'UNCLASSIFIED');
  const status=code==='LESSON_FORBIDDEN'||code==='LESSON_AUTHORITY_CHANGED'?403:code==='LESSON_MEDIA_UNAVAILABLE'||code==='LESSON_SOURCE_UNAVAILABLE'?404:code==='LESSON_RATE_LIMITED'||code==='LESSON_PROVIDER_BUSY'?429:503;
  // No provider URL, token, raw response/exception or media byte leakage in errors.
  return new Response(JSON.stringify({error:{code:status===403?'LESSON_FORBIDDEN':status===404?'LESSON_UNAVAILABLE':status===429?'LESSON_RATE_LIMITED':'LESSON_UNAVAILABLE'}}),{status,headers:{'cache-control':'private, no-store','content-type':'application/json; charset=utf-8','x-content-type-options':'nosniff'}});
 }
}

/** Explicit candidate ABI over existing JSON TOS service binding. No provider URLs/secret headers.
 * A 2 MiB transfer cap is below the internal reader limit; larger media remains unavailable pending streaming.
 */
export async function dispatchCoreMissionLessonRpcCandidate(reader:CoreMissionLessonReader|ReturnType<typeof createPublishedLessonReader>,ctx:RequestContext,principal:AccessPrincipal,request:{method:string;path:string;body?:unknown}){
 const response=await dispatchCoreMissionLessonCandidate(reader,ctx,principal,request);if(!response)return null;
 const contentType=response.headers.get('content-type')?.split(';')[0]??'';
 if(contentType==='application/json')return {status:response.status,body:await response.json(),requestId:ctx.requestId};
 if(response.status!==200||!['image/png','image/jpeg','image/gif','image/webp','application/pdf'].includes(contentType))
  return {status:404,body:{error:{code:'LESSON_UNAVAILABLE'}},requestId:ctx.requestId};
 const bytes=new Uint8Array(await response.arrayBuffer());
 if(!bytes.length||bytes.length>2*1024*1024)return {status:413,body:{error:{code:'LESSON_MEDIA_TOO_LARGE'}},requestId:ctx.requestId};
 let binary='';for(let offset=0;offset<bytes.length;offset+=16384)binary+=String.fromCharCode(...bytes.subarray(offset,offset+16384));
 return {status:200,body:{kind:'PAP2524_PRIVATE_MEDIA_V1',contentType,base64:btoa(binary)},requestId:ctx.requestId};
}
